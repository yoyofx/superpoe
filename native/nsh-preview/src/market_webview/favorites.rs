use super::*;
use crate::{
    market_favorites::{ListingRef, ListingSnapshot},
    market_search::page_expression,
};

const SCRIPT: &str = include_str!("../market_favorites.js");

fn listing_expression(input: &Value) -> String {
    let script = format!(
        "((input, request) => {}(input, request, {}()))",
        SCRIPT.trim_end(),
        super::cards::REFS.trim_end()
    );
    page_expression(&script, input)
}

pub(super) struct Selection {
    page: String,
    listings: Vec<ListingRef>,
}

impl Market {
    pub(super) fn reset_listing_selection(&self) {
        if self.listing_selection.take().is_some() {
            self.context.emit(
                "listingOptions",
                json!({"realm":self.realm.profile(), "options":[]}),
            );
        }
    }

    pub(super) fn read_listings(self: &Rc<Self>, core: &ICoreWebView2) {
        self.reset_listing_selection();
        let Ok(page) = source_url(core) else {
            return self.say("favorite-page");
        };
        let Some((_, query)) = self.routes.page(&page) else {
            return self.say("favorite-page");
        };
        let Some(input) = self.listing_input(&page, &query) else {
            return self.say("favorite-page");
        };
        self.set_busy(true);
        self.say("reading-listings");
        let expression = listing_expression(&input);
        let selection_page = page.clone();
        self.evaluate_market(
            core,
            page,
            expression,
            "favorite-page",
            move |market, _, value| {
                let Ok(mut listings) = serde_json::from_value::<Vec<ListingRef>>(value) else {
                    return market.finish_market("favorite-page");
                };
                let mut seen = std::collections::HashSet::new();
                listings.retain(|listing| {
                    listing.matches(market.realm, &query) && seen.insert(listing.listing_id.clone())
                });
                let state = if listings.is_empty() {
                    "favorite-no-listings"
                } else {
                    "listing-options"
                };
                market.context.emit(
                    "listingOptions",
                    json!({"realm":market.realm.profile(),"options":listings}),
                );
                market.listing_selection.replace(Some(Selection {
                    page: selection_page,
                    listings,
                }));
                market.finish_market(state);
            },
        );
    }

    pub(super) fn favorite_listing(self: &Rc<Self>, core: &ICoreWebView2, index: &Value) {
        let Some(position) = index.as_u64() else {
            return self.say("favorite-page");
        };
        let Ok(page) = source_url(core) else {
            return self.say("favorite-page");
        };
        let Some((league, query)) = self.routes.page(&page) else {
            return self.say("favorite-page");
        };
        let listing = self
            .listing_selection
            .borrow()
            .as_ref()
            .filter(|selection| selection.page == page)
            .and_then(|selection| {
                selection
                    .listings
                    .iter()
                    .find(|listing| listing.position.map(u64::from) == Some(position))
            })
            .cloned();
        let Some(listing) = listing.filter(|listing| listing.matches(self.realm, &query)) else {
            return self.say("favorite-page");
        };
        self.save_listing(core, page, league, listing);
    }

    pub(super) fn save_listing(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        page: String,
        league: String,
        listing: ListingRef,
    ) {
        let Some(mut input) = self.listing_input(&page, &listing.query_id) else {
            return self.finish_market("favorite-page");
        };
        input["listingId"] = json!(listing.listing_id);
        input["fetchPrefix"] = json!(self.routes.fetch_prefix());
        // The stored source URL is reconstructed; no current page query string or fragment is retained.
        let source = self.routes.result_url(&league, &listing.query_id).into();
        let expression = listing_expression(&input);
        self.set_busy(true);
        self.say("favorite-fetching");
        self.evaluate_market(
            core,
            page,
            expression,
            "favorite-fetch-failed",
            move |market, _, value| {
                let Ok(snapshot) = serde_json::from_value::<ListingSnapshot>(value) else {
                    return market.finish_market("favorite-fetch-failed");
                };
                market.say("favorite-normalizing");
                let equipment = market.equipment.clone();
                let realm = market.realm;
                let started = market.run_worker(move || {
                    let state = match equipment
                        .save_market_source(realm, league, listing, source, snapshot)
                    {
                        Ok(true) => "favorite-normalized",
                        Ok(false) => "favorite-saved",
                        Err(state) => state,
                    };
                    MarketCompletion::Status(state)
                });
                if started.is_err() {
                    market.finish_market("favorite-write-failed");
                }
            },
        );
    }

    fn listing_input(&self, page: &str, query: &str) -> Option<Value> {
        Some(
            json!({"origin":self.routes.origin(), "pagePath":Url::parse(page).ok()?.path(),
            "queryId":query, "realm":self.realm.profile()}),
        )
    }

    pub(super) fn list_favorites(&self) {
        match self.equipment.list_market_sources(self.realm) {
            Ok(items) => self.context.emit(
                "favorites",
                json!({"realm":self.realm.profile(),"items":items}),
            ),
            Err(()) => self.say("favorite-read-failed"),
        }
    }

    pub(super) fn price_draft_from_favorite(&self, args: &Value) {
        let Some(draft) = args
            .as_str()
            .and_then(|id| self.equipment.price_draft(self.realm, id))
        else {
            return self.say("favorite-price-unavailable");
        };
        self.affix_draft.take();
        self.context.emit("favoritePriceDraft", json!(draft));
        self.say("favorite-price-ready");
    }
}
