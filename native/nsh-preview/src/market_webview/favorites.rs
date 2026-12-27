use super::*;
use crate::market_favorites::{
    FavoriteScope, ListingRef, ListingSnapshot, PageListing, listing_expression, page_listings,
};

pub(super) use crate::market_favorites::ListingSelection as Selection;

impl Market {
    pub(super) fn open_favorite_source(&self, core: &ICoreWebView2, args: &Value) {
        let target = self.equipment.favorite_source_url(&self.routes, args);
        let Some(target) = target.filter(|_| self.window.0.shown.get()) else {
            return self.say("favorite-source-unavailable");
        };
        if navigate(core, target.as_str()).is_err() {
            return self.say("navigation-failed");
        }
        self.clear_price_listings();
        self.say("favorite-source-opened");
    }

    pub(super) fn reset_listing_selection(&self) {
        if self.listing_selection.take().is_some() {
            self.context.emit(
                "listingOptions",
                json!({"realm":self.realm.profile(), "options":[]}),
            );
        }
    }

    pub(super) fn publish_listings(&self, page: String, listings: Vec<PageListing>) {
        self.context.emit(
            "listingOptions",
            json!({"realm":self.realm.profile(),"options":listings}),
        );
        self.listing_selection
            .replace(Some(Selection { page, listings }));
    }

    pub(super) fn read_listings(self: &Rc<Self>, core: &ICoreWebView2) {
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
                let Some(listings) = page_listings(value, market.realm, &query) else {
                    return market.finish_market("favorite-page");
                };
                let state = if listings.is_empty() {
                    "favorite-no-listings"
                } else {
                    "listing-options"
                };
                market.publish_listings(selection_page, listings);
                market.finish_market(state);
            },
        );
    }

    pub(super) fn focus_listing(self: &Rc<Self>, core: &ICoreWebView2, key: &Value) {
        let Ok(page) = source_url(core) else {
            return self.say("favorite-page");
        };
        let Some((_, query)) = self.routes.page(&page) else {
            return self.say("favorite-page");
        };
        let Some(listing) = self
            .listing_selection
            .borrow()
            .as_ref()
            .and_then(|s| s.get(&page, self.realm, &query, key))
        else {
            return self.say("favorite-page");
        };
        let Some(mut input) = self.listing_input(&page, &query) else {
            return self.say("favorite-page");
        };
        input["focusListingId"] = json!(listing.listing_id);
        self.set_busy(true);
        self.evaluate_market(
            core,
            page,
            listing_expression(&input),
            "favorite-page",
            |market, _, value| {
                market.finish_market(if value == true {
                    "listing-focused"
                } else {
                    "favorite-page"
                });
            },
        );
    }

    pub(super) fn favorite_listing(self: &Rc<Self>, core: &ICoreWebView2, index: &Value) {
        let Ok(page) = source_url(core) else {
            return self.say("favorite-page");
        };
        let Some((league, query)) = self.routes.page(&page) else {
            return self.say("favorite-page");
        };
        let Some(listing) = self
            .listing_selection
            .borrow()
            .as_ref()
            .and_then(|s| s.get(&page, self.realm, &query, index))
        else {
            return self.say("favorite-page");
        };
        self.save_listing(core, page, league, listing, None);
    }

    pub(super) fn save_listing(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        page: String,
        league: String,
        listing: ListingRef,
        scope: Option<FavoriteScope>,
    ) {
        let Some(mut input) = self.listing_input(&page, &listing.query_id) else {
            return self.finish_market("favorite-page");
        };
        // A compressed result route identifies the page, but Fetch expects the
        // matching Search response ID. Price and weighted drafts own their IDs.
        if scope.is_none() {
            if let Some(search) = self
                .capture
                .borrow()
                .find(self.realm, &league, &listing.query_id)
            {
                input["queryId"] = json!(search.id);
            }
        }
        input["listingId"] = json!(listing.listing_id);
        input["fetchPrefix"] = json!(self.routes.fetch_prefix());
        input["favoriteScope"] = json!(scope);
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
        match self.equipment.favorite_library(self.realm) {
            Ok(library) => self.context.emit("favorites", json!(library)),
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
