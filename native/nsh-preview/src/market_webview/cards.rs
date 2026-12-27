//! A narrow CDP binding available only to our isolated, top-frame card adapter.
use super::{search::devtools, *};
use crate::market_favorites::{LISTING_REFS, ListingRef, page_listings};
use serde::Deserialize;
use webview2_com::DevToolsProtocolEventReceivedEventHandler;

const SCRIPT: &str = include_str!(concat!(env!("OUT_DIR"), "/market-cards.js"));
const WORLD: &str = "superpoe-market-cards";
const BINDING: &str = "superpoeMarketCard";

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Request {
    Favorite {
        realm: String,
        query_id: String,
        path: String,
        listing_id: String,
    },
    Lookup {
        realm: String,
        query_id: String,
        path: String,
        ids: Vec<String>,
    },
    Listings {
        realm: String,
        query_id: String,
        path: String,
        listings: Value,
    },
}

impl Request {
    fn route(&self) -> (&str, &str, &str) {
        match self {
            Self::Favorite {
                realm,
                query_id,
                path,
                ..
            }
            | Self::Lookup {
                realm,
                query_id,
                path,
                ..
            }
            | Self::Listings {
                realm,
                query_id,
                path,
                ..
            } => (realm, query_id, path),
        }
    }

    fn current_league(&self, routes: &Routes, realm: Realm, page: &str) -> Option<String> {
        let (requested_realm, requested_query, path) = self.route();
        let (league, query) = routes.page(page)?;
        (requested_realm == realm.profile()
            && requested_query == query
            && Url::parse(page).is_ok_and(|url| url.path() == path))
        .then_some(league)
    }
}

pub(super) struct CardTarget {
    context: u64,
    path: String,
    id: String,
}

impl Market {
    pub(super) fn start_card_adapter(self: &Rc<Self>, core: &ICoreWebView2) -> Result<()> {
        let weak = Rc::downgrade(self);
        unsafe {
            core.GetDevToolsProtocolEventReceiver(w!("Runtime.bindingCalled"))?
                .add_DevToolsProtocolEventReceived(
                    &DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                        move |sender, args| {
                            let (Some(market), Some(core), Some(args)) =
                                (weak.upgrade(), sender, args)
                            else {
                                return Ok(());
                            };
                            let mut raw = PWSTR::null();
                            args.ParameterObjectAsJson(&mut raw)?;
                            if let Ok(value) = serde_json::from_str(&take_pwstr(raw)) {
                                market.card_binding(&core, value);
                            }
                            Ok(())
                        },
                    )),
                    &mut 0,
                )?;
        }
        devtools(core, "Runtime.enable", json!({}), |_| {})?;
        let weak = Rc::downgrade(self);
        unsafe {
            core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                    let (Some(market), Some(core), Some(args)) = (weak.upgrade(), sender, args)
                    else {
                        return Ok(());
                    };
                    let mut success = BOOL::default();
                    args.IsSuccess(&mut success)?;
                    if success.as_bool() {
                        market.inject_card_adapter(&core);
                    }
                    Ok(())
                })),
                &mut 0,
            )?;
        }
        Ok(())
    }

    pub(super) fn set_affix_labels(&self, labels: &Value) {
        if *self.affix_labels.borrow() == *labels {
            return;
        }
        self.affix_labels.replace(labels.clone());
        if let (Some(context), Ok(core)) = (self.card_context.get(), self.window.0.core()) {
            let expression = format!("globalThis.superpoeMarketAffixLabels?.({labels})");
            let _ = devtools(
                &core,
                "Runtime.evaluate",
                json!({"expression":expression,"contextId":context}),
                |_| {},
            );
        }
    }

    fn inject_card_adapter(self: &Rc<Self>, core: &ICoreWebView2) {
        let Ok(page) = source_url(core) else {
            return;
        };
        if !self.routes.in_market(&page) {
            return;
        }
        let trade = self.routes.trade_path();
        let home = self.smoke.map_or_else(
            || trade.clone(),
            |_| format!("/start/{}", self.realm.profile()),
        );
        let labels = if self.realm == Realm::Cn && self.smoke.is_none() {
            json!({"idle":"收藏到装备仓库", "pending":"正在核验挂单…", "saved":"已收藏到装备仓库", "failed":"重试收藏挂单"})
        } else {
            json!({"idle":"Save listing to equipment library", "pending":"Verifying listing…",
                "saved":"Listing saved to equipment library", "failed":"Retry saving listing"})
        };
        let config = json!({"origin":self.routes.origin(), "realm":self.realm.profile(), "trade":trade, "home":home, "labels":labels});
        let weak = Rc::downgrade(self);
        let view = core.clone();
        let start = devtools(core, "Page.getFrameTree", json!({}), move |result| {
            let Some(market) = weak.upgrade() else {
                return;
            };
            if !source_url(&view).is_ok_and(|current| current == page) {
                return;
            }
            let Ok(frame_tree) = result else {
                return;
            };
            let Some(frame) = frame_tree["frameTree"]["frame"]["id"].as_str() else {
                return;
            };
            market.create_card_world(&view, frame, page, config);
        });
        if let Err(error) = start {
            log::warn!("Marketplace card frame unavailable: {:?}", error.code());
        }
    }

    fn create_card_world(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        frame: &str,
        page: String,
        config: Value,
    ) {
        let weak = Rc::downgrade(self);
        let view = core.clone();
        let result = devtools(
            core,
            "Page.createIsolatedWorld",
            json!({"frameId":frame,"worldName":WORLD}),
            move |result| {
                let Some(market) = weak.upgrade() else {
                    return;
                };
                if !source_url(&view).is_ok_and(|current| current == page) {
                    return;
                }
                let Ok(world) = result else {
                    return;
                };
                let Some(context) = world["executionContextId"].as_u64() else {
                    return;
                };
                let weak = Rc::downgrade(&market);
                let browser = view.clone();
                let start = devtools(
                    &view,
                    "Runtime.addBinding",
                    json!({"name":BINDING,"executionContextId":context}),
                    move |result| {
                        let Some(market) = weak.upgrade() else {
                            return;
                        };
                        if result.is_err()
                            || !source_url(&browser).is_ok_and(|current| current == page)
                        {
                            return;
                        }
                        market.card_context.set(Some(context));
                        let script = format!(
                            "{}\nmarketCards.install({config}, {}(), {})",
                            SCRIPT.trim_end(),
                            LISTING_REFS.trim_end(),
                            market.affix_labels.borrow()
                        );
                        let _ = devtools(
                            &browser,
                            "Runtime.evaluate",
                            json!({"expression":script,"contextId":context}),
                            |result| {
                                if !result
                                    .is_ok_and(|reply| reply.get("exceptionDetails").is_none())
                                {
                                    log::warn!("Marketplace card adapter could not run");
                                }
                            },
                        );
                    },
                );
                if let Err(error) = start {
                    log::warn!("Marketplace card binding unavailable: {:?}", error.code());
                }
            },
        );
        if let Err(error) = result {
            log::warn!("Marketplace card world unavailable: {:?}", error.code());
        }
    }

    fn card_binding(self: &Rc<Self>, core: &ICoreWebView2, value: Value) {
        if !self.ready.get() || value["name"] != BINDING {
            return;
        }
        let Some(context) = value["executionContextId"].as_u64() else {
            return;
        };
        if self.card_context.get() != Some(context) {
            return;
        }
        let Some(payload) = value["payload"].as_str() else {
            return;
        };
        // A page can contain 100 previews, each with an 8 KiB compressed query ID.
        if payload.len() > 1_500_000 {
            return;
        }
        let Ok(request) = serde_json::from_str::<Request>(payload) else {
            return;
        };
        if payload.len() > 48_000 && !matches!(request, Request::Listings { .. }) {
            return;
        }
        let Ok(page) = source_url(core) else {
            return;
        };
        let Some(league) = request.current_league(&self.routes, self.realm, &page) else {
            return;
        };
        match request {
            Request::Listings {
                listings, query_id, ..
            } => {
                if let Some(rows) = page_listings(listings, self.realm, &query_id) {
                    self.publish_listings(page, rows);
                }
            }
            Request::Favorite {
                listing_id: id,
                realm,
                query_id,
                path,
            } => {
                let listing = ListingRef {
                    position: None,
                    realm,
                    query_id: query_id.clone(),
                    listing_id: id.clone(),
                };
                if !listing.matches(self.realm, &query_id) {
                    return;
                }
                if self.is_busy() {
                    send_state(core, context, &path, vec![(id, "failed")], true);
                    return;
                }
                self.card_target
                    .replace(Some(CardTarget { context, path, id }));
                self.save_listing(core, page, league, listing, None);
            }
            Request::Lookup { ids, path, .. } => {
                if ids.len() > 100 {
                    return;
                }
                let entries = self
                    .equipment
                    .saved_market_ids(self.realm, &ids)
                    .into_iter()
                    .map(|id| (id, "saved"))
                    .collect();
                send_state(core, context, &path, entries, false);
            }
        }
    }

    pub(super) fn finish_card(&self, state: &'static str) {
        let Some(card) = self.card_target.take() else {
            return;
        };
        let Ok(core) = self.window.0.core() else {
            return;
        };
        if self.card_context.get() != Some(card.context) {
            return;
        }
        let state = if matches!(state, "favorite-saved" | "favorite-normalized") {
            "saved"
        } else {
            "failed"
        };
        send_state(
            &core,
            card.context,
            &card.path,
            vec![(card.id, state)],
            true,
        );
    }

    pub(super) fn reset_deleted_card(&self, core: &ICoreWebView2, args: &Value) {
        let Some(id) = args
            .as_str()
            .filter(|id| id.len() >= 4 && crate::market_realm::valid_id(id, 160))
        else {
            return;
        };
        let (Some(context), Ok(page)) = (self.card_context.get(), source_url(core)) else {
            return;
        };
        if self.routes.page(&page).is_none() {
            return;
        }
        let Ok(url) = Url::parse(&page) else { return };
        let ids = [id.to_owned()];
        if self.equipment.saved_market_ids(self.realm, &ids).is_empty() {
            send_state(
                core,
                context,
                url.path(),
                vec![(ids[0].clone(), "idle")],
                true,
            );
        }
    }
}

fn send_state(
    core: &ICoreWebView2,
    context: u64,
    path: &str,
    entries: Vec<(String, &str)>,
    operation: bool,
) {
    if entries.is_empty() {
        return;
    }
    let data = json!({"page":path,"entries":entries,"operation":operation});
    let expression = format!("globalThis.superpoeMarketCardStatus?.({data})");
    let _ = devtools(
        core,
        "Runtime.evaluate",
        json!({"expression":expression,"contextId":context}),
        |_| {},
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn card_refs_reject_foreign_routes_queries_and_extra_fields() {
        let routes = Routes::new(Realm::Global, None);
        let path = "/trade2/search/poe2/Test/current-id";
        let page = format!("https://www.pathofexile.com{path}?fixture=ignored");
        let payload = json!({"kind":"favorite", "realm":"global", "queryId":"current-id",
            "path":path, "listingId":"test-listing"});
        let request = serde_json::from_value::<Request>(payload.clone()).unwrap();
        assert_eq!(
            request
                .current_league(&routes, Realm::Global, &page)
                .as_deref(),
            Some("Test")
        );
        assert!(
            request
                .current_league(
                    &routes,
                    Realm::Global,
                    &format!("https://poe.game.qq.com{path}")
                )
                .is_none()
        );
        for (field, value) in [("realm", "cn"), ("queryId", "old-id"), ("path", "/login")] {
            let mut altered = payload.clone();
            altered[field] = json!(value);
            let request = serde_json::from_value::<Request>(altered).unwrap();
            assert!(
                request
                    .current_league(&routes, Realm::Global, &page)
                    .is_none()
            );
        }
        let mut extra = payload;
        extra["price"] = json!(1);
        assert!(serde_json::from_value::<Request>(extra).is_err());
        let snapshot = json!({"kind":"listings", "realm":"global", "path":path, "queryId":"current-id",
            "listings":[{"realm":"global", "queryId":"old-id", "listingId":"stale", "position":1}]});
        let request = serde_json::from_value::<Request>(snapshot).unwrap();
        assert!(
            request
                .current_league(&routes, Realm::Global, &page)
                .is_some()
        );
        assert!(
            request
                .current_league(
                    &routes,
                    Realm::Global,
                    &page.replace("current-id", "new-id")
                )
                .is_none()
        );
        let Request::Listings {
            listings, query_id, ..
        } = request
        else {
            panic!()
        };
        assert!(
            page_listings(listings, Realm::Global, &query_id)
                .unwrap()
                .is_empty()
        );
    }
}
