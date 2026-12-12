//! Native listing selection. The isolated world returns references or a verified Fetch snapshot.
use super::*;
use crate::market_favorites::{FavoriteScope, ListingRef, ListingSnapshot, listing_expression};
use std::collections::HashSet;
use url::Url;

pub(super) struct Selection {
    page: String,
    listings: Vec<ListingRef>,
}

impl Delegate {
    pub(super) fn open_favorite_source(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(target) = state.equipment.favorite_source_url(&state.routes, args) else {
            return self.say("favorite-source-unavailable");
        };
        if load(view, target.as_str()).is_none() {
            return self.say("navigation-failed");
        }
        self.clear_price_listings();
        self.say("favorite-source-opened");
    }

    pub(super) fn reset_listing_selection(&self) {
        let state = self.ivars();
        if state.selection.take().is_some() {
            state.context.emit(
                "listingOptions",
                json!({"realm":state.realm.profile(),"options":[]}),
            );
        }
    }

    fn listing_input(&self, page: &str, query: &str) -> Value {
        let state = self.ivars();
        let page = Url::parse(page).expect("validated market result URL");
        json!({"origin":state.routes.origin(),"pagePath":page.path(),"realm":state.realm.profile(),"queryId":query})
    }

    pub(super) fn read_listings(&self, view: &WKWebView) {
        self.reset_listing_selection();
        let state = self.ivars();
        let Some(page) = self.market_page(view) else {
            return self.say("favorite-page");
        };
        let Some((_, query)) = state.routes.page(&page) else {
            return self.say("favorite-page");
        };
        let expression = listing_expression(&self.listing_input(&page, &query));
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page.clone(),
            &script,
            &world,
            Some("reading-listings"),
            "favorite-page",
            1_000_000,
            move |delegate, _, value| {
                let state = delegate.ivars();
                let Ok(mut listings) = serde_json::from_str::<Vec<ListingRef>>(&value) else {
                    return Some("favorite-page");
                };
                let mut seen = HashSet::new();
                listings.retain(|listing| {
                    listing.position.is_some()
                        && listing.matches(state.realm, &query)
                        && seen.insert(listing.listing_id.clone())
                });
                state.context.emit(
                    "listingOptions",
                    json!({"realm":state.realm.profile(),"options":listings}),
                );
                let status = if listings.is_empty() {
                    "favorite-no-listings"
                } else {
                    "listing-options"
                };
                state.selection.replace(Some(Selection {
                    page: page.clone(),
                    listings,
                }));
                Some(status)
            },
        );
    }

    pub(super) fn favorite_listing(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(position) = args.as_u64() else {
            return self.say("favorite-page");
        };
        let Some(page) = self.market_page(view) else {
            return self.say("favorite-page");
        };
        let Some((league, query)) = state.routes.page(&page) else {
            return self.say("favorite-page");
        };
        let listing = state
            .selection
            .borrow()
            .as_ref()
            .filter(|selection| selection.page == page)
            .and_then(|selection| {
                selection
                    .listings
                    .iter()
                    .find(|listing| listing.position.map(u64::from) == Some(position))
            })
            .filter(|listing| listing.matches(state.realm, &query))
            .cloned();
        let Some(listing) = listing else {
            return self.say("favorite-page");
        };
        self.save_listing(view, page, league, listing, None);
    }

    pub(super) fn save_listing(
        &self,
        view: &WKWebView,
        page: String,
        league: String,
        listing: ListingRef,
        scope: Option<FavoriteScope>,
    ) {
        let state = self.ivars();
        let mut input = self.listing_input(&page, &listing.query_id);
        input["listingId"] = json!(listing.listing_id);
        input["fetchPrefix"] = json!(state.routes.fetch_prefix());
        input["favoriteScope"] = json!(scope);
        let source: String = state.routes.result_url(&league, &listing.query_id).into();
        let expression = listing_expression(&input);
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("favorite-fetching"),
            "favorite-fetch-failed",
            512_000,
            move |delegate, _, value| {
                let Ok(snapshot) = serde_json::from_str::<ListingSnapshot>(&value) else {
                    return Some("favorite-fetch-failed");
                };
                delegate.say("favorite-normalizing");
                let state = delegate.ivars();
                let (realm, equipment, context, operating) = (
                    state.realm,
                    state.equipment.clone(),
                    state.context.clone(),
                    state.operating.clone(),
                );
                let (league, listing, source) = (league.clone(), listing.clone(), source.clone());
                // The repository may invoke LuaJIT; do not block the AppKit event loop.
                let worker = std::thread::Builder::new()
                    .name("market-favorite".into())
                    .spawn(move || {
                        let status = match equipment
                            .save_market_source(realm, league, listing, source, snapshot)
                        {
                            Ok(true) => "favorite-normalized",
                            Ok(false) => "favorite-saved",
                            Err(status) => status,
                        };
                        operating.store(false, Ordering::Release);
                        say_status(&context, realm, status, false);
                    });
                worker.err().map(|_| "favorite-write-failed")
            },
        );
    }

    pub(super) fn list_favorites(&self) {
        let state = self.ivars();
        match state.equipment.favorite_library(state.realm) {
            Ok(library) => state.context.emit("favorites", json!(library)),
            Err(()) => self.say("favorite-read-failed"),
        }
    }
}
