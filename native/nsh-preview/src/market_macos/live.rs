//! Live monitoring in its own WKContentWorld, using this realm's existing WKWebView.
use super::*;
use crate::{
    live_targets::LiveTarget,
    market_live::{self, Listing},
};
use nsh_platform_macos::objc2::runtime::AnyObject;

#[derive(Default)]
pub(super) struct Live {
    target: Option<LiveTarget>,
    generation: u32,
    page: Option<String>,
    phase: Option<&'static str>,
    evaluating: bool,
    rows: Vec<Listing>,
}

impl Delegate {
    fn emit_live(&self) {
        let state = self.ivars();
        let live = state.live.borrow();
        let phase = live.phase.unwrap_or(if live.target.is_some() {
            "paused"
        } else {
            "no-target"
        });
        let (phase, rate_limit) = market_live::reported_status(phase);
        state.context.emit(
            "liveState",
            json!({
                "realm": state.realm.profile(), "phase": phase, "rateLimit": rate_limit,
                "league": live.target.as_ref().map(|target| &target.league), "rows": live.rows,
            }),
        );
    }

    pub(super) fn read_live(&self) {
        self.refresh_live_target();
        self.emit_live();
    }

    fn refresh_live_target(&self) {
        let state = self.ivars();
        let mut live = state.live.borrow_mut();
        if live.page.is_some() {
            return;
        }
        let target = state.live_targets.read(state.realm).ok().flatten();
        if live.target != target {
            live.target = target;
            live.phase = None;
            live.rows.clear();
        }
    }

    pub(super) fn create_live_target(&self) {
        let state = self.ivars();
        let mut live = state.live.borrow_mut();
        if live.page.is_some() {
            return;
        }
        live.phase = Some(match state.searches.read(state.realm) {
            Ok(search) => match state.live_targets.create(state.realm, search) {
                Ok(target) => {
                    live.target = Some(target);
                    live.rows.clear();
                    "paused"
                }
                Err(_) => "target-save-failed",
            },
            Err(_) => "no-saved-search",
        });
        drop(live);
        self.emit_live();
    }

    pub(super) fn start_live(&self, view: &WKWebView) {
        self.refresh_live_target();
        let state = self.ivars();
        let mut live = state.live.borrow_mut();
        if live.page.is_some() {
            return;
        }
        let Some(target) = live.target.as_ref() else {
            return;
        };
        let Some(page) = self.market_page(view) else {
            live.phase = Some("page-unavailable");
            drop(live);
            return self.emit_live();
        };
        let generation = live.generation.wrapping_add(1);
        let Some(expression) = market_live::expression(&state.routes, &page, generation, target)
        else {
            live.phase = Some("invalid-search");
            drop(live);
            return self.emit_live();
        };
        live.generation = generation;
        live.page = Some(page);
        live.phase = Some("connecting");
        live.evaluating = true;
        live.rows.clear();
        drop(live);
        self.emit_live();
        let script = format!(
            "globalThis.superpoeLiveStoppedGeneration !== {generation} && ({expression}) ? 'started' : ''"
        );
        self.evaluate_live(view, generation, &script, |delegate, view, reply| {
            if reply.as_deref() != Some("started") {
                delegate.stop_live(view, "connection-failed");
            }
        });
    }

    pub(super) fn stop_live(&self, view: &WKWebView, phase: &'static str) {
        let mut live = self.ivars().live.borrow_mut();
        if live.page.take().is_none() {
            return;
        }
        let generation = live.generation;
        live.evaluating = false;
        live.phase = Some(phase);
        drop(live);
        let script = NSString::from_str(&format!(
            "globalThis.superpoeLiveStoppedGeneration = {generation}; if (globalThis.superpoeLiveSession?.generation === {generation}) globalThis.superpoeLiveSession.stop();"
        ));
        unsafe {
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &script,
                None,
                &self.live_world(),
                None,
            );
        }
        self.emit_live();
    }

    pub(super) fn poll_live(&self, view: &WKWebView) {
        let mut live = self.ivars().live.borrow_mut();
        let Some(page) = live.page.as_deref() else {
            return;
        };
        if self.market_page(view).as_deref() != Some(page) {
            drop(live);
            return self.stop_live(view, "paused");
        }
        if live.evaluating {
            return;
        }
        live.evaluating = true;
        let generation = live.generation;
        drop(live);
        let script = format!(
            "globalThis.superpoeLiveSession?.generation === {generation} ? JSON.stringify(globalThis.superpoeLiveSession.snapshot()) : ''"
        );
        self.evaluate_live(view, generation, &script, |delegate, view, reply| {
            let Some(value) = reply.and_then(|text| serde_json::from_str::<Value>(&text).ok())
            else {
                return delegate.stop_live(view, "connection-failed");
            };
            let (phase, rows) = market_live::snapshot(&value);
            let mut live = delegate.ivars().live.borrow_mut();
            let changed = live.phase != Some(phase) || live.rows != rows;
            live.phase = Some(phase);
            live.rows = rows;
            drop(live);
            if !market_live::active(phase) {
                delegate.stop_live(view, phase);
            } else if changed {
                delegate.emit_live();
            }
        });
    }

    fn live_world(&self) -> Retained<WKContentWorld> {
        unsafe {
            WKContentWorld::worldWithName(
                &NSString::from_str("SuperPoE2MarketplaceLive"),
                self.mtm(),
            )
        }
    }

    fn evaluate_live(
        &self,
        view: &WKWebView,
        generation: u32,
        script: &str,
        complete: impl Fn(&Delegate, &WKWebView, Option<String>) + 'static,
    ) {
        let delegate = Weak::from(self);
        let webview = Weak::from(view);
        let callback = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let (Some(delegate), Some(view)) = (delegate.load(), webview.load()) else {
                return;
            };
            let state = delegate.ivars();
            let mut live = state.live.borrow_mut();
            let Some(page) = live.page.as_deref() else {
                return;
            };
            if live.generation != generation {
                return;
            }
            if delegate.market_page(&view).as_deref() != Some(page) {
                drop(live);
                return delegate.stop_live(&view, "paused");
            }
            live.evaluating = false;
            drop(live);
            let reply = if error.is_null() {
                unsafe { Retained::retain(value) }
                    .and_then(|value| value.downcast::<NSString>().ok())
                    .filter(|text| text.length() <= 32_000)
                    .map(|text| text.to_string())
                    .filter(|text| text.len() <= 32_000)
            } else {
                None
            };
            complete(&delegate, &view, reply);
        });
        unsafe {
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(script),
                None,
                &self.live_world(),
                Some(&callback),
            );
        }
    }
}
