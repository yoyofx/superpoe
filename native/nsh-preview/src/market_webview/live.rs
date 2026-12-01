//! One explicitly enabled purchase target per realm, using the visible marketplace's session.
use super::{search::devtools, *};
use crate::{live_targets::LiveTarget, market_search::valid_id};
use serde::{Deserialize, Serialize};

const WORLD: &str = "superpoe-market-live";
const SCRIPT: &str = include_str!("../market_live.js");
const REQUEST: &str = include_str!("../market_request.js");

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Listing {
    id: String,
    name: String,
    amount: f64,
    currency: String,
}

impl Listing {
    fn valid(&self) -> bool {
        valid_id(&self.id, 128)
            && valid_id(&self.currency, 32)
            && self.amount.is_finite()
            && self.amount > 0.0
            && !self.name.trim().is_empty()
            && self.name.encode_utf16().count() <= 160
            && !self.name.chars().any(char::is_control)
    }
}

pub(super) struct Live {
    target: Option<LiveTarget>,
    generation: u32,
    context: Option<u64>,
    page: Option<String>,
    phase: &'static str,
    polling: bool,
    rows: Vec<Listing>,
}

impl Live {
    pub(super) fn new(target: Option<LiveTarget>) -> Self {
        let phase = if target.is_some() {
            "paused"
        } else {
            "no-target"
        };
        Self {
            target,
            generation: 0,
            context: None,
            page: None,
            phase,
            polling: false,
            rows: Vec::new(),
        }
    }
}

impl Market {
    pub(super) fn emit_live(&self) {
        let live = self.live.borrow();
        self.context.emit(
            "liveState",
            json!({
                "realm": self.realm.profile(), "phase": live.phase,
                "league": live.target.as_ref().map(|target| &target.league), "rows":live.rows,
            }),
        );
    }

    pub(super) fn read_live(&self) {
        self.refresh_live_target();
        self.emit_live();
    }

    fn refresh_live_target(&self) {
        let mut live = self.live.borrow_mut();
        if live.page.is_some() {
            return;
        }
        let target = self.live_targets.read(self.realm).ok().flatten();
        if live.target != target {
            live.phase = if target.is_some() {
                "paused"
            } else {
                "no-target"
            };
            live.target = target;
            live.rows.clear();
        }
    }

    pub(super) fn create_live_target(&self) {
        if self.live.borrow().page.is_some() {
            return;
        }
        let phase = match self.searches.read(self.realm) {
            Ok(search) => match self.live_targets.create(self.realm, search) {
                Ok(target) => {
                    let mut live = self.live.borrow_mut();
                    live.target = Some(target);
                    live.rows.clear();
                    "paused"
                }
                Err(_) => "target-save-failed",
            },
            Err(_) => "no-saved-search",
        };
        self.live.borrow_mut().phase = phase;
        self.emit_live();
    }

    pub(super) fn stop_live(self: &Rc<Self>, core: &ICoreWebView2, phase: &'static str) {
        let (context, generation) = {
            let mut live = self.live.borrow_mut();
            if live.page.take().is_none() {
                return;
            }
            let pair = (live.context.take(), live.generation);
            live.generation = live.generation.wrapping_add(1);
            live.polling = false;
            live.phase = phase;
            pair
        };
        if let Some(context) = context {
            let expression = format!(
                "if (globalThis.superpoeLiveSession?.generation === {generation}) globalThis.superpoeLiveSession.stop()"
            );
            let _ = devtools(
                core,
                "Runtime.evaluate",
                json!({"contextId":context,"expression":expression}),
                |_| {},
            );
        }
        self.emit_live();
    }

    pub(super) fn start_live(self: &Rc<Self>, core: &ICoreWebView2) {
        self.refresh_live_target();
        let mut live = self.live.borrow_mut();
        if live.page.is_some() {
            return;
        }
        let Some(target) = &live.target else {
            return;
        };
        let Some(page) = source_url(core)
            .ok()
            .filter(|page| self.routes.in_market(page))
        else {
            live.phase = "page-unavailable";
            drop(live);
            return self.emit_live();
        };
        let generation = live.generation.wrapping_add(1);
        let page_path = Url::parse(&page).expect("checked market page");
        let input = json!({"origin":self.routes.origin(),"pagePath":page_path.path(),"generation":generation,
            "league":target.league,"body":target.body,"searchPath":self.routes.search_path(&target.league),
            "fetchPrefix":self.routes.fetch_prefix(),"livePrefix":self.routes.live_prefix(&target.league)});
        live.generation = generation;
        live.page = Some(page);
        live.phase = "connecting";
        live.rows.clear();
        drop(live);
        self.emit_live();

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
                return market.stop_live(&view, "connection-failed");
            };
            market.create_live_world(
                &view,
                frame,
                generation,
                format!("{}({input}, {})", SCRIPT.trim_end(), REQUEST.trim_end()),
            );
        })
        .is_err()
        {
            self.stop_live(core, "connection-failed");
        }
    }

    fn create_live_world(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        frame: &str,
        generation: u32,
        expression: String,
    ) {
        let weak = Rc::downgrade(self);
        let view = core.clone();
        if devtools(
            core,
            "Page.createIsolatedWorld",
            json!({"frameId":frame,"worldName":WORLD}),
            move |result| {
                let Some(market) = weak.upgrade() else {
                    return;
                };
                if !market.live_matches(&view, generation) {
                    return;
                }
                let Some(context) = result
                    .ok()
                    .and_then(|value| value["executionContextId"].as_u64())
                else {
                    return market.stop_live(&view, "connection-failed");
                };
                let weak = Rc::downgrade(&market);
                let response = view.clone();
                market.live.borrow_mut().context = Some(context);
                if devtools(
                    &view,
                    "Runtime.evaluate",
                    json!({"contextId":context,"expression":expression,"returnByValue":true}),
                    move |result| {
                        let Some(market) = weak.upgrade() else {
                            return;
                        };
                        if market.live_matches(&response, generation)
                            && !result.is_ok_and(|value| value["result"]["value"] == true)
                        {
                            market.stop_live(&response, "connection-failed");
                        }
                    },
                )
                .is_err()
                {
                    market.stop_live(&view, "connection-failed");
                }
            },
        )
        .is_err()
        {
            self.stop_live(core, "connection-failed");
        }
    }

    fn live_matches(&self, core: &ICoreWebView2, generation: u32) -> bool {
        let live = self.live.borrow();
        live.generation == generation
            && live
                .page
                .as_ref()
                .is_some_and(|page| source_url(core).is_ok_and(|actual| &actual == page))
    }

    pub(super) fn poll_live(self: &Rc<Self>, core: &ICoreWebView2) {
        let mut live = self.live.borrow_mut();
        let Some(context) = live.context else {
            return;
        };
        if live.polling {
            return;
        }
        let generation = live.generation;
        live.polling = true;
        drop(live);
        let weak = Rc::downgrade(self);
        let view = core.clone();
        let expression = format!(
            "globalThis.superpoeLiveSession?.generation === {generation} ? globalThis.superpoeLiveSession.snapshot() : null"
        );
        if devtools(
            core,
            "Runtime.evaluate",
            json!({"contextId":context,"expression":expression,"returnByValue":true}),
            move |result| {
                let Some(market) = weak.upgrade() else {
                    return;
                };
                if !market.live_matches(&view, generation) {
                    return;
                }
                market.live.borrow_mut().polling = false;
                let Ok(mut result) = result else {
                    return market.stop_live(&view, "connection-failed");
                };
                let value = result["result"]["value"].take();
                if value.is_null() {
                    return;
                }
                let phase = match value["phase"].as_str() {
                    Some("connecting") => "connecting",
                    Some("connected") => "connected",
                    Some("reconnecting") => "reconnecting",
                    Some("auth-required") => "auth-required",
                    Some("invalid-search") => "invalid-search",
                    Some("fetch-failed") => "fetch-failed",
                    Some("rate-limited") => "rate-limited",
                    Some("paused") => "paused",
                    _ => "connection-failed",
                };
                let rows = value["rows"]
                    .as_array()
                    .filter(|rows| rows.len() <= 20)
                    .map(|rows| {
                        rows.iter()
                            .filter_map(|row| serde_json::from_value::<Listing>(row.clone()).ok())
                            .filter(Listing::valid)
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                let mut live = market.live.borrow_mut();
                let changed = live.phase != phase || live.rows != rows;
                live.rows = rows;
                live.phase = phase;
                drop(live);
                if matches!(phase, "connecting" | "connected" | "reconnecting") {
                    if changed {
                        market.emit_live();
                    }
                } else {
                    market.stop_live(&view, phase);
                }
            },
        )
        .is_err()
        {
            self.stop_live(core, "connection-failed");
        }
    }
}
