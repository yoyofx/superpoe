//! Independent Live targets in isolated worlds of this realm's marketplace view.
use super::{search::devtools, *};
use crate::market_live;

impl Market {
    fn emit_live(&self) {
        self.context
            .emit("liveState", self.live.borrow().state(self.realm));
    }

    pub(super) fn read_live(&self) {
        self.live
            .borrow_mut()
            .read_view(&self.live_targets, &self.searches, self.realm);
        self.emit_live();
    }

    pub(super) fn monitor_filter(self: &Rc<Self>, core: &ICoreWebView2) {
        let Some(since) = self
            .filter_submission
            .get()
            .filter(|at| at.elapsed().as_secs() < 60 && self.window.0.shown.get())
        else {
            return self.say("no-captured-search");
        };
        let Some((league, id)) = source_url(core).ok().and_then(|url| self.routes.page(&url))
        else {
            return self.say("no-captured-search");
        };
        let Some(search) = self
            .capture
            .borrow()
            .submitted_after(self.realm, &league, &id, since)
            .cloned()
        else {
            return self.say("no-captured-search");
        };
        let Ok(target) = self.live_targets.create_from_filter(self.realm, search) else {
            return self.say("filter-monitor-failed");
        };
        self.filter_submission.set(None);
        self.read_live();
        self.start_live(
            core,
            &json!({"realm": self.realm.profile(), "targetId": target.id()}),
        );
        self.say("filter-monitor-created");
    }

    pub(super) fn create_live_target(&self, args: &Value) {
        self.live
            .borrow_mut()
            .create_target(&self.live_targets, &self.searches, self.realm, args);
        self.read_live();
    }

    pub(super) fn set_live_priority(&self, args: &Value) {
        self.live
            .borrow_mut()
            .set_priority(&self.live_targets, self.realm, args);
        self.read_live();
    }

    pub(super) fn pause_live(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let generation = market_live::command_id(args, self.realm)
            .and_then(|id| self.live.borrow().generation(id));
        if let Some(generation) = generation {
            self.finish_live(core, generation, "paused");
        }
    }

    pub(super) fn complete_live(&self, core: &ICoreWebView2, args: &Value) {
        let generation =
            self.live
                .borrow_mut()
                .complete_target(&self.live_targets, self.realm, args);
        if let Some(generation) = generation {
            let _ = self.end_live(core, generation, "completed");
        }
        self.read_live();
    }

    pub(super) fn delete_live(&self, core: &ICoreWebView2, args: &Value) {
        let ended = self
            .live
            .borrow_mut()
            .delete_target(&self.live_targets, self.realm, args);
        if let Some((generation, ended)) = ended {
            Self::stop_live_script(core, generation, &ended);
        }
        self.read_live();
    }

    pub(super) fn sync_live(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let started = self.live.borrow_mut().sync_target(
            &self.live_targets,
            &self.searches,
            &self.routes,
            source_url(core).ok(),
            args,
        );
        if let Some(next) = &started {
            Self::stop_live_script(core, next.previous.0, &next.previous.1);
        }
        self.read_live();
        if let Some(next) = started {
            self.launch_live(core, &next.previous.1.id, next.generation, next.expression);
        }
    }

    pub(super) fn stop_live(&self, core: &ICoreWebView2, phase: &'static str) {
        let running = self.live.borrow().running();
        for generation in running {
            let _ = self.end_live(core, generation, phase);
        }
        self.emit_live();
    }

    fn finish_live(self: &Rc<Self>, core: &ICoreWebView2, generation: u32, phase: &'static str) {
        let Some(ended) = self.end_live(core, generation, phase) else {
            return;
        };
        if market_live::realm_rate_limited(phase) {
            self.stop_live(core, "paused");
            return;
        }
        if ended.resume_previous {
            let restarted = self.live.borrow_mut().resume_after_sync(
                &ended.id,
                source_url(core).ok(),
                &self.routes,
                &self.live_targets,
            );
            self.read_live();
            if let Some((generation, expression)) = restarted {
                self.launch_live(core, &ended.id, generation, expression);
            }
            return;
        }
        self.emit_live();
    }

    fn end_live(
        &self,
        core: &ICoreWebView2,
        generation: u32,
        phase: &'static str,
    ) -> Option<market_live::EndedSession> {
        let ended = self.live.borrow_mut().finish(generation, phase)?;
        Self::stop_live_script(core, generation, &ended);
        Some(ended)
    }

    fn stop_live_script(core: &ICoreWebView2, generation: u32, ended: &market_live::EndedSession) {
        if let Some(context) = ended.context {
            let _ = devtools(
                core,
                "Runtime.evaluate",
                json!({
                    "contextId": context, "expression": market_live::stop_script(generation)
                }),
                |_| {},
            );
        }
    }

    pub(super) fn start_live(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let Some(id) = market_live::command_id(args, self.realm) else {
            return;
        };
        let page = source_url(core)
            .ok()
            .filter(|page| self.routes.in_market(page));
        let started = self
            .live
            .borrow_mut()
            .begin(id, page, &self.routes, &self.live_targets);
        self.emit_live();
        let Some((generation, expression)) = started else {
            return;
        };
        self.launch_live(core, id, generation, expression);
    }

    fn launch_live(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        id: &str,
        generation: u32,
        expression: String,
    ) {
        let world = market_live::world_name(id);
        let weak = Rc::downgrade(self);
        let view = core.clone();
        if devtools(core, "Page.getFrameTree", json!({}), move |result| {
            let Some(market) = weak.upgrade() else {
                return;
            };
            if !market.live_matches(&view, generation) {
                return;
            }
            let result = result.unwrap_or(Value::Null);
            let Some(frame) = result["frameTree"]["frame"]["id"].as_str() else {
                return market.finish_live(&view, generation, "connection-failed");
            };
            market.create_live_world(&view, frame, world, generation, expression);
        })
        .is_err()
        {
            self.finish_live(core, generation, "connection-failed");
        }
    }

    fn create_live_world(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        frame: &str,
        world: String,
        generation: u32,
        expression: String,
    ) {
        let weak = Rc::downgrade(self);
        let view = core.clone();
        if devtools(core, "Page.createIsolatedWorld", json!({"frameId": frame, "worldName": world}), move |result| {
            let Some(market) = weak.upgrade() else { return; };
            if !market.live_matches(&view, generation) { return; }
            let Some(context) = result.ok().and_then(|value| value["executionContextId"].as_u64()) else {
                return market.finish_live(&view, generation, "connection-failed");
            };
            {
                let mut live = market.live.borrow_mut();
                let Some((_, run)) = live.poll(generation) else { return; };
                run.context = Some(context);
                run.evaluating = true;
            }
            let weak = Rc::downgrade(&market);
            let response = view.clone();
            if devtools(&view, "Runtime.evaluate", json!({"contextId": context,
                "expression": market_live::start_script(generation, &expression), "returnByValue": true}), move |result| {
                let Some(market) = weak.upgrade() else { return; };
                if !market.live_matches(&response, generation) { return; }
                if !result.is_ok_and(|value| value["result"]["value"] == true) {
                    return market.finish_live(&response, generation, "connection-failed");
                }
                if let Some((_, run)) = market.live.borrow_mut().poll(generation) { run.evaluating = false; }
            }).is_err() {
                market.finish_live(&view, generation, "connection-failed");
            }
        }).is_err() {
            self.finish_live(core, generation, "connection-failed");
        }
    }

    fn live_matches(&self, core: &ICoreWebView2, generation: u32) -> bool {
        self.live
            .borrow()
            .matches_page(generation, source_url(core).ok().as_deref())
    }

    pub(super) fn poll_live(self: &Rc<Self>, core: &ICoreWebView2) {
        let running = self.live.borrow().running();
        for generation in running {
            self.poll_target(core, generation);
        }
    }

    fn poll_target(self: &Rc<Self>, core: &ICoreWebView2, generation: u32) {
        if !self.live_matches(core, generation) {
            return self.finish_live(core, generation, "paused");
        }
        let (context, expression) = {
            let mut live = self.live.borrow_mut();
            let Some((_, run)) = live.poll(generation) else {
                return;
            };
            let Some(context) = run.context.filter(|_| !run.evaluating) else {
                return;
            };
            run.evaluating = true;
            (context, run.snapshot_script())
        };
        let weak = Rc::downgrade(self);
        let view = core.clone();
        if devtools(
            core,
            "Runtime.evaluate",
            json!({"contextId": context, "expression": expression, "returnByValue": true}),
            move |result| {
                let Some(market) = weak.upgrade() else {
                    return;
                };
                if !market.live_matches(&view, generation) {
                    return;
                }
                let Ok(mut result) = result else {
                    return market.finish_live(&view, generation, "connection-failed");
                };
                let value = result["result"]["value"].take();
                if value.is_null() {
                    return market.finish_live(&view, generation, "connection-failed");
                }
                let updated = {
                    let mut live = market.live.borrow_mut();
                    let Some((_, run)) = live.poll(generation) else {
                        return;
                    };
                    run.evaluating = false;
                    live.receive_snapshot(
                        generation,
                        &value,
                        market.realm,
                        &market.live_targets,
                        &market.searches,
                    )
                };
                let Some((phase, changed)) = updated else {
                    return;
                };
                if !market_live::active(phase) {
                    market.finish_live(&view, generation, phase);
                } else if changed {
                    market.emit_live();
                }
            },
        )
        .is_err()
        {
            self.finish_live(core, generation, "connection-failed");
        }
    }
}
