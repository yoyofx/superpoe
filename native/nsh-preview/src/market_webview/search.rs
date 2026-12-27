use super::*;
use crate::market_search::{MAX_QUERY_BYTES, SavedSearch, query, replay_expression};
use webview2_com::{
    CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler,
};

pub(super) fn devtools(
    core: &ICoreWebView2,
    method: &str,
    params: Value,
    done: impl FnOnce(Result<Value>) + 'static,
) -> Result<()> {
    unsafe {
        core.CallDevToolsProtocolMethod(
            &HSTRING::from(method),
            &HSTRING::from(params.to_string()),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, reply| {
                done(status.and_then(|()| serde_json::from_str(&reply).map_err(|_| missing())));
                Ok(())
            })),
        )
    }
}

impl Market {
    pub(super) fn observe_searches(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        for event in [
            "requestWillBeSent",
            "responseReceived",
            "loadingFinished",
            "loadingFailed",
        ] {
            let weak = Rc::downgrade(self);
            unsafe {
                core.GetDevToolsProtocolEventReceiver(&HSTRING::from(format!("Network.{event}")))?
                    .add_DevToolsProtocolEventReceived(
                        &DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                            move |sender, args| {
                                let (Some(market), Some(core), Some(args)) =
                                    (weak.upgrade(), sender, args)
                                else {
                                    return Ok(());
                                };
                                // Official form edits use form_busy: its Search must be captured for Save.
                                // Keep native lookups and background replays out of the capture history.
                                if market.busy.get() {
                                    return Ok(());
                                }
                                let mut raw = PWSTR::null();
                                args.ParameterObjectAsJson(&mut raw)?;
                                if let Ok(params) = serde_json::from_str::<Value>(&take_pwstr(raw))
                                {
                                    market.observe_event(&core, event, &params);
                                }
                                Ok(())
                            },
                        )),
                        &mut 0,
                    )?;
            }
        }
        devtools(
            core,
            "Network.enable",
            json!({
                "maxPostDataSize": MAX_QUERY_BYTES,
                "maxResourceBufferSize": 512_000,
                "maxTotalBufferSize": 4_000_000,
            }),
            |_| {},
        )
    }

    fn observe_event(self: &Rc<Self>, core: &ICoreWebView2, event: &str, params: &Value) {
        let Some(id) = params["requestId"].as_str() else {
            return;
        };
        let mut capture = self.capture.borrow_mut();
        match event {
            "requestWillBeSent" => {
                capture.discard(id);
                if params.get("redirectResponse").is_some()
                    || !matches!(params["type"].as_str(), Some("XHR" | "Fetch"))
                    || !params["documentURL"]
                        .as_str()
                        .is_some_and(|url| self.routes.in_market(url))
                {
                    return;
                }
                let request = &params["request"];
                if request["method"] != "POST" {
                    return;
                }
                let Some(league) = request["url"]
                    .as_str()
                    .and_then(|url| self.routes.request_league(url))
                else {
                    return;
                };
                if let Some(body) = request["postData"].as_str().and_then(query) {
                    capture.begin(id, league, body);
                }
            }
            "responseReceived" => {
                let response = &params["response"];
                let league = response["url"]
                    .as_str()
                    .and_then(|url| self.routes.request_league(url));
                capture.response(
                    id,
                    league.as_deref(),
                    response["status"].as_u64(),
                    response["mimeType"].as_str(),
                );
            }
            "loadingFailed" => capture.discard(id),
            "loadingFinished" => {
                let Some(pending) = capture.end(id, params["encodedDataLength"].as_u64()) else {
                    return;
                };
                drop(capture);
                if let Some(context) = self
                    .card_context
                    .get()
                    .filter(|_| self.window.0.shown.get())
                {
                    let _ = devtools(
                        core,
                        "Runtime.evaluate",
                        json!({
                            "expression":"globalThis.superpoeMarketSearchComplete?.()", "contextId":context
                        }),
                        |_| {},
                    );
                }
                let weak = Rc::downgrade(self);
                let _ = devtools(
                    core,
                    "Network.getResponseBody",
                    json!({"requestId": id}),
                    move |result| {
                        if let (Some(market), Ok(reply)) = (weak.upgrade(), result) {
                            if !market.busy.get() {
                                market
                                    .capture
                                    .borrow_mut()
                                    .complete(pending, &reply, market.realm);
                            }
                        }
                    },
                );
            }
            _ => {}
        }
    }

    pub(super) fn save_search(&self, core: &ICoreWebView2, replacement: Option<&Value>) {
        let Some((league, id)) = source_url(core).ok().and_then(|url| self.routes.page(&url))
        else {
            return self.say("no-captured-search");
        };
        let capture = self.capture.borrow();
        let captured = capture.find(self.realm, &league, &id);
        match self
            .searches
            .save_current_page(self.realm, &league, &id, captured, replacement)
        {
            Ok(status) => {
                self.list_searches();
                self.say(status);
            }
            Err(status) => self.say(status),
        }
    }

    pub(super) fn list_searches(&self) {
        match self.searches.summaries(self.realm) {
            Ok(searches) => self.context.emit("savedSearches", searches),
            Err(()) => self.say("saved-search-list-failed"),
        }
    }

    pub(super) fn save_search_code(&self, core: &ICoreWebView2) {
        let Some((league, id)) = source_url(core).ok().and_then(|url| self.routes.page(&url))
        else {
            return self.say("no-captured-search");
        };
        if self
            .searches
            .save(&SavedSearch::code_only(self.realm, league, id), self.realm)
            .is_err()
        {
            return self.say("save-search-failed");
        }
        self.list_searches();
        self.say("search-code-saved");
    }

    pub(super) fn official_filter(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let Some(page) = source_url(core)
            .ok()
            .filter(|url| self.window.0.shown.get() && self.routes.in_market(url))
        else {
            return self.say("filter-unavailable");
        };
        let Some(mut request) = crate::market_filter::FilterRequest::new(args, self.realm, &page)
        else {
            return self.say("filter-rejected");
        };
        let poll = request.poll;
        if !poll {
            self.filter_submission
                .set(request.search.then(std::time::Instant::now));
        }
        let document = self.document_epoch.get();
        let editing = !matches!(
            args["command"]["action"].as_str(),
            Some("poll" | "view" | "options" | "search")
        );
        if !poll {
            self.form_busy.set(true);
            self.say("filter-updating");
        }
        let weak = Rc::downgrade(self);
        let view = core.clone();
        let expression = format!(
            "(async()=>{{const snapshot=await ({});return {{snapshot,page:location.href}}}})()",
            std::mem::take(&mut request.script)
        );
        let started = devtools(
            core,
            "Runtime.evaluate",
            json!({
                "expression":expression, "awaitPromise":true, "returnByValue":true, "timeout":12000
            }),
            move |reply| {
                let Some(market) = weak.upgrade() else {
                    return;
                };
                let current = source_url(&view).ok();
                let mut value = reply
                    .ok()
                    .map(|mut data| data["result"]["value"].take())
                    .unwrap_or_default();
                let rendered = value["page"].as_str();
                let same = market.window.0.shown.get()
                    && market.document_epoch.get() == document
                    && current.as_deref().is_some_and(|url| {
                        (url == page && rendered == Some(url))
                            || (editing
                                && rendered.is_some_and(|end| {
                                    market.routes.same_filter_form(&page, end, url)
                                }))
                    });
                let event = request.event(value["snapshot"].take());
                let status = if request.search
                    && (event.is_some()
                        || current
                            .is_some_and(|url| market.routes.page(&url).is_some() && url != page))
                {
                    "filter-submitted"
                } else if let Some(event) = event.filter(|_| same) {
                    market.context.emit("filterView", event);
                    "filter-ready"
                } else if same {
                    "filter-rejected"
                } else {
                    "filter-unavailable"
                };
                if !poll {
                    market.form_busy.set(false);
                    market.say(status);
                }
            },
        );
        if started.is_err() && !poll {
            self.form_busy.set(false);
            self.say("filter-unavailable");
        }
    }

    pub(super) fn restore_search(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        args: &Value,
        refresh: bool,
    ) {
        let Ok(search) = self.searches.select(self.realm, args) else {
            return self.say("no-saved-search");
        };
        let Some(page) = source_url(core)
            .ok()
            .filter(|url| self.routes.in_market(url))
        else {
            return self.say("restore-page");
        };
        self.filter_submission.set(None);
        if !search.has_conditions() {
            if refresh {
                return self.say("search-code-only");
            }
            let url = self.routes.result_url(&search.league, search.code());
            return self.say(if navigate(core, url.as_str()).is_ok() {
                "search-code-opened"
            } else {
                "navigation-failed"
            });
        }
        self.set_busy(true);
        self.say("restoring-search");
        let path = Url::parse(&page).expect("validated market URL");
        let expression = replay_expression(&self.routes, &search, path.path());
        self.evaluate_market(
            core,
            page,
            expression,
            "restore-search-failed",
            move |market, view, value| {
                let (id, status) =
                    match market
                        .searches
                        .replay_result(market.realm, &search, refresh, &value)
                    {
                        Ok(result) => result,
                        Err(status) => return market.finish_market(status),
                    };
                if refresh {
                    market.list_searches();
                }
                let url = market.routes.result_url(&search.league, id);
                market.finish_market(if navigate(view, url.as_str()).is_ok() {
                    market
                        .capture
                        .borrow_mut()
                        .remember_replay(market.realm, &search, id);
                    status
                } else {
                    "navigation-failed"
                });
            },
        );
    }

    pub(super) fn visit_live_opportunity(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        use crate::{market_visit::Visit, price_hotkey::opposite_game_client};

        let Some(page) = source_url(core)
            .ok()
            .filter(|url| self.routes.in_market(url))
        else {
            return self.say("restore-page");
        };
        if opposite_game_client(self.realm) {
            return self.say("hideout-wrong-client");
        }
        let path = Url::parse(&page).expect("validated market URL");
        let Ok(visit) = Visit::prepare(&self.live_targets, &self.routes, path.path(), args) else {
            return self.say("hideout-selection-unavailable");
        };
        self.set_busy(true);
        self.say("visiting-hideout");
        self.read_live();
        self.evaluate_market(
            core,
            page,
            visit.expression.clone(),
            "hideout-unconfirmed",
            move |market, _, value| {
                let status = visit.finish(&market.live_targets, value.as_str().unwrap_or_default());
                market.read_live();
                market.finish_market(status);
            },
        );
    }

    pub(super) fn evaluate_market(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        page: String,
        expression: String,
        failure: &'static str,
        done: impl FnOnce(&Market, &ICoreWebView2, Value) + 'static,
    ) {
        let weak = Rc::downgrade(self);
        let view = core.clone();
        let started = devtools(core, "Page.getFrameTree", json!({}), move |result| {
            let Some(market) = weak.upgrade() else {
                return;
            };
            let frame = result.ok().and_then(|value| {
                value["frameTree"]["frame"]["id"]
                    .as_str()
                    .map(str::to_owned)
            });
            let Some(frame) = frame.filter(|_| source_url(&view).is_ok_and(|url| url == page))
            else {
                return market.finish_market(failure);
            };
            let weak = Rc::downgrade(&market);
            let evaluation = view.clone();
            let started = devtools(
                &view,
                "Page.createIsolatedWorld",
                json!({"frameId": frame}),
                move |result| {
                    let Some(market) = weak.upgrade() else {
                        return;
                    };
                    let Some(context) = result
                        .ok()
                        .and_then(|value| value["executionContextId"].as_u64())
                    else {
                        return market.finish_market(failure);
                    };
                    let weak = Rc::downgrade(&market);
                    let response = evaluation.clone();
                    let started = devtools(
                        &evaluation,
                        "Runtime.evaluate",
                        json!({
                            "expression": expression, "contextId": context, "awaitPromise": true, "returnByValue": true,
                        }),
                        move |result| {
                            let Some(market) = weak.upgrade() else {
                                return;
                            };
                            if !source_url(&response).is_ok_and(|url| url == page) {
                                return market.finish_market(failure);
                            }
                            match result {
                                Ok(mut reply) if reply.get("exceptionDetails").is_none() => {
                                    done(&market, &response, reply["result"]["value"].take())
                                }
                                _ => market.finish_market(failure),
                            }
                        },
                    );
                    if started.is_err() {
                        market.finish_market(failure);
                    }
                },
            );
            if started.is_err() {
                market.finish_market(failure);
            }
        });
        if started.is_err() {
            self.finish_market(failure);
        }
    }

    pub(super) fn finish_market(&self, state: &'static str) {
        self.set_busy(false);
        self.finish_card(state);
        self.say(state);
    }
}
