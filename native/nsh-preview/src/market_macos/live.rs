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
            .read_view(&state.live_targets, &state.searches, state.realm);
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
        self.launch_live(view, generation, expression);
    }

    fn launch_live(&self, view: &WKWebView, generation: u32, expression: String) {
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

    pub(super) fn complete_live(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let generation =
            state
                .live
                .borrow_mut()
                .complete_target(&state.live_targets, state.realm, args);
        if let Some(generation) = generation {
            let _ = self.end_live(view, generation, "completed");
        }
        self.read_live();
    }

    pub(super) fn delete_live(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let ended = state
            .live
            .borrow_mut()
            .delete_target(&state.live_targets, state.realm, args);
        if let Some((generation, ended)) = ended {
            self.stop_live_script(view, generation, &ended);
        }
        self.read_live();
    }

    pub(super) fn sync_live(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let started = state.live.borrow_mut().sync_target(
            &state.live_targets,
            &state.searches,
            &state.routes,
            self.market_page(view),
            args,
        );
        if let Some(next) = &started {
            self.stop_live_script(view, next.previous.0, &next.previous.1);
        }
        self.read_live();
        if let Some(next) = started {
            self.launch_live(view, next.generation, next.expression);
        }
    }

    pub(super) fn stop_live(&self, view: &WKWebView, phase: &'static str) {
        let running = self.ivars().live.borrow().running();
        for generation in running {
            let _ = self.end_live(view, generation, phase);
        }
        self.emit_live();
    }

    fn finish_live(&self, view: &WKWebView, generation: u32, phase: &'static str) {
        let Some(ended) = self.end_live(view, generation, phase) else {
            return;
        };
        if market_live::realm_rate_limited(phase) {
            self.stop_live(view, "paused");
            return;
        }
        if ended.resume_previous {
            let state = self.ivars();
            let restarted = state.live.borrow_mut().resume_after_sync(
                &ended.id,
                self.market_page(view),
                &state.routes,
                &state.live_targets,
            );
            self.read_live();
            if let Some((generation, expression)) = restarted {
                self.launch_live(view, generation, expression);
            }
            return;
        }
        self.emit_live();
    }

    fn end_live(
        &self,
        view: &WKWebView,
        generation: u32,
        phase: &'static str,
    ) -> Option<market_live::EndedSession> {
        let ended = self.ivars().live.borrow_mut().finish(generation, phase)?;
        self.stop_live_script(view, generation, &ended);
        Some(ended)
    }

    fn stop_live_script(
        &self,
        view: &WKWebView,
        generation: u32,
        ended: &market_live::EndedSession,
    ) {
        unsafe {
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&market_live::stop_script(generation)),
                None,
                &self.live_world(&ended.id),
                None,
            );
        }
    }

    pub(super) fn poll_live(&self, view: &WKWebView) {
        let running = self.ivars().live.borrow().running();
        for generation in running {
            let Some(snapshot) = self
                .ivars()
                .live
                .borrow_mut()
                .poll(generation)
                .map(|(_, run)| run.snapshot_script())
            else {
                continue;
            };
            let script = format!("JSON.stringify({snapshot})");
            self.evaluate_live(view, generation, &script, move |delegate, view, reply| {
                let Some(value) = reply
                    .and_then(|text| serde_json::from_str::<Value>(&text).ok())
                    .filter(|value| !value.is_null())
                else {
                    return delegate.finish_live(view, generation, "connection-failed");
                };
                let state = delegate.ivars();
                let Some((phase, changed)) = state.live.borrow_mut().receive_snapshot(
                    generation,
                    &value,
                    state.realm,
                    &state.live_targets,
                    &state.searches,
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
