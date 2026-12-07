//! Independent Live targets in isolated WKContentWorlds of this realm's marketplace view.
use super::*;
use crate::market_live;
use nsh_platform_macos::objc2::runtime::AnyObject;

impl Delegate {
    fn emit_live(&self) {
        let state = self.ivars();
        state
            .context
            .emit("liveState", state.live.borrow().state(state.realm));
    }

    pub(super) fn read_live(&self) {
        let state = self.ivars();
        state
            .live
            .borrow_mut()
            .read_targets(&state.live_targets, state.realm);
        self.emit_live();
    }

    pub(super) fn create_live_target(&self, args: &Value) {
        let state = self.ivars();
        state.live.borrow_mut().create_target(
            &state.live_targets,
            &state.searches,
            state.realm,
            args,
        );
        self.read_live();
    }

    pub(super) fn set_live_priority(&self, args: &Value) {
        let state = self.ivars();
        state
            .live
            .borrow_mut()
            .set_priority(&state.live_targets, state.realm, args);
        self.read_live();
    }

    pub(super) fn start_live(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(id) = market_live::command_id(args, state.realm) else {
            return;
        };
        let started = state.live.borrow_mut().begin(
            id,
            self.market_page(view),
            &state.routes,
            &state.live_targets,
        );
        self.emit_live();
        let Some((generation, expression)) = started else {
            return;
        };
        let script = format!(
            "({}) ? 'started' : ''",
            market_live::start_script(generation, &expression)
        );
        self.evaluate_live(view, generation, &script, move |delegate, view, reply| {
            if reply.as_deref() != Some("started") {
                delegate.finish_live(view, generation, "connection-failed");
            }
        });
    }

    pub(super) fn pause_live(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let generation = market_live::command_id(args, state.realm)
            .and_then(|id| state.live.borrow().generation(id));
        if let Some(generation) = generation {
            self.finish_live(view, generation, "paused");
        }
    }

    pub(super) fn stop_live(&self, view: &WKWebView, phase: &'static str) {
        let running = self.ivars().live.borrow().running();
        for generation in running {
            self.end_live(view, generation, phase);
        }
        self.emit_live();
    }

    fn finish_live(&self, view: &WKWebView, generation: u32, phase: &'static str) {
        self.end_live(view, generation, phase);
        if market_live::realm_rate_limited(phase) {
            self.stop_live(view, "paused");
        } else {
            self.emit_live();
        }
    }

    fn end_live(&self, view: &WKWebView, generation: u32, phase: &'static str) {
        let ended = self.ivars().live.borrow_mut().finish(generation, phase);
        if let Some(ended) = ended {
            unsafe {
                view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(&market_live::stop_script(generation)),
                    None,
                    &self.live_world(&ended.id),
                    None,
                );
            }
        }
    }

    pub(super) fn poll_live(&self, view: &WKWebView) {
        let running = self.ivars().live.borrow().running();
        for generation in running {
            let Some(receipt) = self
                .ivars()
                .live
                .borrow_mut()
                .poll(generation)
                .map(|(_, run)| run.batch_receipt)
            else {
                continue;
            };
            let script = format!(
                "globalThis.superpoeLiveSession?.generation === {generation} ? JSON.stringify(globalThis.superpoeLiveSession.snapshot({receipt})) : ''"
            );
            self.evaluate_live(view, generation, &script, move |delegate, view, reply| {
                let Some(value) = reply.and_then(|text| serde_json::from_str::<Value>(&text).ok())
                else {
                    return delegate.finish_live(view, generation, "connection-failed");
                };
                let state = delegate.ivars();
                let Some((phase, changed)) = state.live.borrow_mut().update(
                    generation,
                    &value,
                    state.realm,
                    &state.live_targets,
                ) else {
                    return;
                };
                if !market_live::active(phase) {
                    delegate.finish_live(view, generation, phase);
                } else if changed {
                    delegate.emit_live();
                }
            });
        }
    }

    fn live_world(&self, id: &str) -> Retained<WKContentWorld> {
        unsafe {
            WKContentWorld::worldWithName(
                &NSString::from_str(&market_live::world_name(id)),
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
        let mut live = self.ivars().live.borrow_mut();
        if !live.matches_page(generation, self.market_page(view).as_deref()) {
            drop(live);
            return self.finish_live(view, generation, "paused");
        }
        let Some((id, run)) = live.poll(generation) else {
            return;
        };
        if run.evaluating {
            return;
        }
        run.evaluating = true;
        let world = self.live_world(id);
        drop(live);
        let delegate = Weak::from(self);
        let webview = Weak::from(view);
        let callback = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let (Some(delegate), Some(view)) = (delegate.load(), webview.load()) else {
                return;
            };
            let mut live = delegate.ivars().live.borrow_mut();
            let Some((_, run)) = live.poll(generation) else {
                return;
            };
            run.evaluating = false;
            if !live.matches_page(generation, delegate.market_page(&view).as_deref()) {
                drop(live);
                return delegate.finish_live(&view, generation, "paused");
            }
            drop(live);
            let reply = if error.is_null() {
                unsafe { Retained::retain(value) }
                    .and_then(|value| value.downcast::<NSString>().ok())
                    .filter(|text| text.length() <= 64_000)
                    .map(|text| text.to_string())
                    .filter(|text| text.len() <= 64_000)
            } else {
                None
            };
            complete(&delegate, &view, reply);
        });
        unsafe {
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(script),
                None,
                &world,
                Some(&callback),
            );
        }
    }
}
