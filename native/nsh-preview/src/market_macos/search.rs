//! Read bounded Search candidates and evaluate native marketplace commands.
use super::*;
use crate::market_search::{Capture, SavedSearch, replay_expression};
use nsh_platform_macos::objc2::runtime::AnyObject;
use url::Url;

pub(super) fn install_capture(config: &WKWebViewConfiguration, routes: &Routes) {
    let origin = json!(routes.origin());
    let script = include_str!("../market_search_capture.js").trim_end();
    let source = NSString::from_str(&format!("{script}({origin});"));
    unsafe {
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
            WKUserScript::alloc(config.mtm()),
            &source,
            WKUserScriptInjectionTime::AtDocumentStart,
            true,
            &WKContentWorld::pageWorld(config.mtm()),
        );
        config.userContentController().addUserScript(&script);
    }
}

impl Delegate {
    pub(super) fn market_page(&self, view: &WKWebView) -> Option<String> {
        if !self.is_main(view) || unsafe { view.isLoading() } {
            return None;
        }
        let page = unsafe { view.URL() }?.absoluteString()?.to_string();
        self.ivars().routes.in_market(&page).then_some(page)
    }

    pub(super) fn official_filter(&self, view: &WKWebView, args: &Value) {
        let Some(page) = self.market_page(view) else {
            return self.say("filter-unavailable");
        };
        let Some(mut request) =
            crate::market_filter::FilterRequest::new(args, self.ivars().realm, &page)
        else {
            return self.say("filter-rejected");
        };
        let script = format!(
            "return JSON.stringify(await ({}));",
            std::mem::take(&mut request.script)
        );
        let world = unsafe { WKContentWorld::pageWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("filter-updating"),
            "filter-unavailable",
            crate::market_filter::MAX_REPLY,
            move |delegate, _, reply| {
                let Some(event) = serde_json::from_str(&reply)
                    .ok()
                    .and_then(|value| request.event(value))
                else {
                    return Some("filter-rejected");
                };
                if request.search {
                    return Some("filter-submitted");
                }
                delegate.ivars().context.emit("filterView", event);
                Some("filter-ready")
            },
        );
    }
    pub(super) fn save_search(&self, view: &WKWebView, replacement: Option<&Value>) {
        let state = self.ivars();
        let Some((page, league, id)) = self.market_page(view).and_then(|page| {
            state
                .routes
                .page(&page)
                .map(|(league, id)| (page, league, id))
        }) else {
            return self.say("no-captured-search");
        };
        let failure = if replacement.is_some() {
            "replace-search-failed"
        } else {
            "search-conditions-unavailable"
        };
        let replacement = replacement.cloned();
        let world = unsafe { WKContentWorld::pageWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            "return window.__superpoeSearchCandidates?.() ?? '[]';",
            &world,
            None,
            failure,
            2_000_000,
            move |delegate, _, data| {
                let state = delegate.ivars();
                let mut capture = Capture::default();
                capture.observe_webkit(state.realm, &state.routes, &data);
                let captured = capture.find(state.realm, &league, &id);
                match state.searches.save_current_page(
                    state.realm,
                    &league,
                    &id,
                    captured,
                    replacement.as_ref(),
                ) {
                    Ok(status) => {
                        delegate.list_searches();
                        Some(status)
                    }
                    Err(status) => Some(status),
                }
            },
        );
    }

    pub(super) fn list_searches(&self) {
        let state = self.ivars();
        match state.searches.summaries(state.realm) {
            Ok(searches) => state.context.emit("savedSearches", searches),
            Err(()) => self.say("saved-search-list-failed"),
        }
    }

    pub(super) fn save_search_code(&self, view: &WKWebView) {
        let state = self.ivars();
        let Some((league, id)) = self
            .market_page(view)
            .and_then(|page| state.routes.page(&page))
        else {
            return self.say("no-captured-search");
        };
        if state
            .searches
            .save(
                &SavedSearch::code_only(state.realm, league, id),
                state.realm,
            )
            .is_err()
        {
            return self.say("save-search-failed");
        }
        self.list_searches();
        self.say("search-code-saved");
    }

    pub(super) fn restore_search(&self, view: &WKWebView, args: &Value, refresh: bool) {
        let state = self.ivars();
        let Ok(search) = state.searches.select(state.realm, args) else {
            return self.say("no-saved-search");
        };
        if !search.has_conditions() {
            return self.say("search-code-only");
        }
        let Some(page) = self.market_page(view) else {
            return self.say("restore-page");
        };
        let url = Url::parse(&page).expect("verified official marketplace URL");
        let expression = replay_expression(&state.routes, &search, url.path());
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("restoring-search"),
            "restore-search-failed",
            9_000,
            move |delegate, view, data| {
                let Ok(result) = serde_json::from_str::<Value>(&data) else {
                    return Some("restore-search-failed");
                };
                let state = delegate.ivars();
                let (id, status) =
                    match state
                        .searches
                        .replay_result(state.realm, &search, refresh, &result)
                    {
                        Ok(result) => result,
                        Err(status) => return Some(status),
                    };
                if refresh {
                    delegate.list_searches();
                }
                let url = state.routes.result_url(&search.league, id);
                Some(if load(view, url.as_str()).is_some() {
                    status
                } else {
                    "navigation-failed"
                })
            },
        );
    }

    pub(super) fn visit_live_opportunity(&self, view: &WKWebView, args: &Value) {
        use crate::market_visit::Visit;

        let state = self.ivars();
        let Some(page) = self.market_page(view) else {
            return self.say("restore-page");
        };
        let path = Url::parse(&page).expect("validated market URL");
        let Ok(visit) = Visit::prepare(&state.live_targets, &state.routes, path.path(), args)
        else {
            return self.say("hideout-selection-unavailable");
        };
        self.read_live();
        let script = format!("return await ({});", visit.expression);
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("visiting-hideout"),
            "hideout-unconfirmed",
            100,
            move |delegate, _, result| {
                let status = visit.finish(&delegate.ivars().live_targets, &result);
                delegate.read_live();
                Some(status)
            },
        );
    }

    /// Execute only in the current marketplace document; the page cannot initiate host calls.
    pub(super) fn evaluate_market(
        &self,
        view: &WKWebView,
        page: String,
        script: &str,
        world: &WKContentWorld,
        started: Option<&'static str>,
        failure: &'static str,
        limit: usize,
        receive: impl Fn(&Delegate, &WKWebView, String) -> Option<&'static str> + 'static,
    ) {
        let state = self.ivars();
        let document = state.document.get();
        state.operating.store(true, Ordering::Release);
        if let Some(started) = started {
            self.say(started);
        }
        let weak = Weak::from(self);
        let view = view.retain();
        let complete = RcBlock::new({
            let view = view.clone();
            move |value: *mut AnyObject, error: *mut NSError| {
                let Some(delegate) = weak.load() else {
                    return;
                };
                let state = delegate.ivars();
                let status = if state.shown.get()
                    && document == state.document.get()
                    && delegate.market_page(&view).as_deref() == Some(&page)
                    && error.is_null()
                {
                    unsafe { Retained::retain(value) }
                        .and_then(|value| value.downcast::<NSString>().ok())
                        .filter(|text| text.length() <= limit)
                        .map(|text| text.to_string())
                        .filter(|text| text.len() <= limit)
                        .map_or(Some(failure), |text| receive(&delegate, &view, text))
                } else {
                    Some(failure)
                };
                if let Some(status) = status {
                    state.operating.store(false, Ordering::Release);
                    delegate.say(status);
                }
            }
        });
        unsafe {
            view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(script),
                None,
                None,
                world,
                Some(&complete),
            );
        }
    }
}
