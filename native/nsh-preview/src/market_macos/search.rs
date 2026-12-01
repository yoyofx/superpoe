//! Read bounded Search candidates from the official main page and replay in a separate world.
use super::*;
use crate::market_search::{Capture, replay_expression, valid_id};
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
    fn market_page(&self, view: &WKWebView) -> Option<String> {
        if !self.is_main(view) || unsafe { view.isLoading() } {
            return None;
        }
        let page = unsafe { view.URL() }?.absoluteString()?.to_string();
        self.ivars().routes.in_market(&page).then_some(page)
    }

    pub(super) fn save_search(&self, view: &WKWebView) {
        let state = self.ivars();
        let Some((page, league, id)) = self.market_page(view).and_then(|page| {
            state
                .routes
                .page(&page)
                .map(|(league, id)| (page, league, id))
        }) else {
            return self.say("no-captured-search");
        };
        let world = unsafe { WKContentWorld::pageWorld(self.mtm()) };
        self.evaluate_search(
            view,
            page,
            "return window.__superpoeSearchCandidates?.() ?? '[]';",
            &world,
            "no-captured-search",
            2_000_000,
            move |delegate, _, data| {
                let state = delegate.ivars();
                let mut capture = Capture::default();
                capture.observe_webkit(state.realm, &state.routes, &data);
                let Some(search) = capture.find(state.realm, &league, &id) else {
                    return "no-captured-search";
                };
                if state.searches.save(search, state.realm).is_ok() {
                    "search-saved"
                } else {
                    "save-search-failed"
                }
            },
        );
    }

    pub(super) fn restore_search(&self, view: &WKWebView) {
        let state = self.ivars();
        let Ok(search) = state.searches.read(state.realm) else {
            return self.say("no-saved-search");
        };
        let Some(page) = self.market_page(view) else {
            return self.say("restore-page");
        };
        let url = Url::parse(&page).expect("verified official marketplace URL");
        let expression = replay_expression(&state.routes, &search, url.path());
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_search(
            view,
            page,
            &script,
            &world,
            "restore-search-failed",
            9_000,
            move |delegate, view, data| {
                let Ok(result) = serde_json::from_str::<Value>(&data) else {
                    return "restore-search-failed";
                };
                match result["state"].as_str() {
                    Some("restore-page") => "restore-page",
                    Some("restore-fetch-failed") => "restore-fetch-failed",
                    Some(status @ ("restored" | "restored-empty")) => {
                        let Some(id) = result["id"].as_str().filter(|id| valid_id(id, 8192)) else {
                            return "restore-search-failed";
                        };
                        let url = delegate.ivars().routes.result_url(&search.league, id);
                        if load(view, url.as_str()).is_none() {
                            "navigation-failed"
                        } else if status == "restored" {
                            "restored"
                        } else {
                            "restored-empty"
                        }
                    }
                    _ => "restore-search-failed",
                }
            },
        );
    }

    /// Execute only in the current marketplace document; the page cannot initiate host calls.
    fn evaluate_search(
        &self,
        view: &WKWebView,
        page: String,
        script: &str,
        world: &WKContentWorld,
        failure: &'static str,
        limit: usize,
        receive: impl Fn(&Delegate, &WKWebView, String) -> &'static str + 'static,
    ) {
        let state = self.ivars();
        let document = state.document.get();
        state.searching.set(true);
        if failure == "restore-search-failed" {
            self.say("restoring-search");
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
                        .map_or(failure, |text| receive(&delegate, &view, text))
                } else {
                    failure
                };
                state.searching.set(false);
                delegate.say(status);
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
