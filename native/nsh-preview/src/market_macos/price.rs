//! Parse the draft off the UI thread, then quote in the originating marketplace document.
use super::*;
use crate::find_better::{MAX_RESULT_BYTES, Paging, Reply, Search};
use crate::market_favorites::FavoriteScope;
use crate::market_visit::visit_status;
use crate::price_check::{
    PRICE_QUOTE_MAX_BYTES, PRICE_SEARCH_REPLY_MAX_BYTES, PriceIdentity, PriceListingBatch,
    PriceQueryFilters, PriceRequest, quote_expression,
};
use dispatch2::{DispatchQueue, MainThreadBound};
use url::Url;

impl Delegate {
    pub(super) fn clear_price_listings(&self) {
        let state = self.ivars();
        state
            .price_epoch
            .set(state.price_epoch.get().wrapping_add(1));
        state.price_listings.take();
    }

    pub(super) fn find_better_search(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let (Some(page), Some(search)) =
            (self.market_page(view), Search::parse(args, &state.routes))
        else {
            return self.say("find-better-failed");
        };
        let url = Url::parse(&page).expect("validated marketplace page");
        let expression = search.expression(&state.routes, url.path());
        let generation = state.find_better.borrow_mut().clear();
        let cursor_url = page.clone();
        self.evaluate_find_better(
            view,
            page,
            expression,
            "find-better-failed",
            move |paging, value| paging.finish_search(generation, &cursor_url, &search, value),
        );
    }

    pub(super) fn find_better_next(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(page) = self.market_page(view) else {
            return self.say("find-better-page-failed");
        };
        let Some(request) = state.find_better.borrow().next(args, &page) else {
            return self.say("find-better-page-failed");
        };
        let url = Url::parse(&page).expect("validated marketplace page");
        let expression = request.expression(&state.routes, url.path());
        self.evaluate_find_better(
            view,
            page,
            expression,
            "find-better-page-failed",
            move |paging, value| paging.finish_page(&request, value),
        );
    }

    pub(super) fn visit_find_better_listing(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(page) = self.market_page(view) else {
            return self.say("find-better-hideout-stale");
        };
        let Some((expression, visit)) =
            state
                .find_better
                .borrow_mut()
                .begin_visit(args, &state.routes, &page)
        else {
            return self.say("find-better-hideout-stale");
        };
        let script = format!("return await ({expression});");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("visiting-hideout"),
            "hideout-unconfirmed",
            100,
            move |delegate, _, result| {
                delegate
                    .ivars()
                    .find_better
                    .borrow_mut()
                    .finish_visit(&visit, &result);
                Some(visit_status(&result))
            },
        );
    }

    fn evaluate_find_better(
        &self,
        view: &WKWebView,
        page: String,
        expression: String,
        failure: &'static str,
        receive: impl Fn(&mut Paging, Value) -> Reply + 'static,
    ) {
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some(if failure == "find-better-page-failed" {
                "find-better-fetching-page"
            } else {
                "find-better-searching"
            }),
            failure,
            MAX_RESULT_BYTES,
            move |delegate, _, value| {
                let Ok(value) = serde_json::from_str(&value) else {
                    return Some(failure);
                };
                let state = delegate.ivars();
                let (status, event) = receive(&mut state.find_better.borrow_mut(), value);
                if let Some(result) = event {
                    state.context.emit("findBetterResult", result);
                }
                Some(status)
            },
        );
    }

    pub(super) fn start_price_check(&self, view: &WKWebView, args: &Value, prepare_affixes: bool) {
        let state = self.ivars();
        self.clear_price_listings();
        let epoch = state.price_epoch.get();
        let request = match PriceRequest::parse(args, state.realm) {
            Ok(request) => request,
            Err(status) => return self.say(status),
        };
        state.affix_draft.take();
        let Some(page) = self.market_page(view) else {
            return self.say("price-page");
        };
        let callbacks = MainThreadBound::new((Weak::from(self), Weak::from(view)), self.mtm());
        let (realm, document, parser) =
            (state.realm, state.document.get(), state.price_check.clone());
        state.operating.store(true, Ordering::Release);
        self.say("price-parsing");
        let worker = std::thread::Builder::new()
            .name("market-price".into())
            .spawn(move || {
                let result = parser.parse_item(&request.text, realm);
                DispatchQueue::main().exec_async(move || {
                    let mtm =
                        MainThreadMarker::new().expect("price callback runs on the main queue");
                    let (delegate, view) = callbacks.into_inner(mtm);
                    let (Some(delegate), Some(view)) = (delegate.load(), view.load()) else {
                        return;
                    };
                    let state = delegate.ivars();
                    if !state.shown.get()
                        || state.price_epoch.get() != epoch
                        || state.document.get() != document
                        || delegate.market_page(&view).as_deref() != Some(&page)
                    {
                        return delegate.finish_price("price-page");
                    }
                    match result {
                        Ok(identity) if prepare_affixes => {
                            let draft = AffixDraft::new(realm, page, request.league, identity);
                            state.context.emit("priceAffixDraft", draft.review());
                            state.affix_draft.replace(Some(draft));
                            delegate.finish_price("price-affixes-ready");
                        }
                        Ok(identity) => delegate.search_price(
                            &view,
                            page,
                            request.league,
                            identity,
                            PriceQueryFilters {
                                item_states: request.item_states,
                                trade_filters: request.trade_filters,
                                ..Default::default()
                            },
                        ),
                        Err(status) => delegate.finish_price(status),
                    }
                });
            });
        if worker.is_err() {
            self.finish_price("price-invalid-item");
        }
    }

    fn finish_price(&self, status: &str) {
        self.ivars().operating.store(false, Ordering::Release);
        self.say(status);
    }

    pub(super) fn submit_price_affixes(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let confirmed = state
            .affix_draft
            .take()
            .and_then(|draft| draft.confirm(args, state.realm, &self.market_page(view)?));
        let Some((draft, criteria)) = confirmed else {
            return self.say("price-affixes-invalid");
        };
        self.clear_price_listings();
        let (next, event) = draft.renew();
        state.affix_draft.replace(Some(next));
        state.context.emit("priceAffixDraft", event);
        self.search_price(view, draft.page, draft.league, draft.identity, criteria);
    }

    fn search_price(
        &self,
        view: &WKWebView,
        page: String,
        league: String,
        identity: PriceIdentity,
        criteria: PriceQueryFilters,
    ) {
        let state = self.ivars();
        let url = Url::parse(&page).expect("validated marketplace page");
        let expression = quote_expression(&state.routes, url.path(), &league, &identity, &criteria);
        let epoch = state.price_epoch.get();
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        let selection = std::cell::RefCell::new(Some((page.clone(), league, identity, criteria)));
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("price-searching"),
            "price-page",
            PRICE_SEARCH_REPLY_MAX_BYTES,
            move |delegate, _, value| {
                let Ok(value) = serde_json::from_str::<Value>(&value) else {
                    return Some("price-fetch-failed");
                };
                let state = delegate.ivars();
                if state.price_epoch.get() != epoch {
                    return Some("price-page");
                }
                let (selection_page, league, identity, criteria) = selection.take()?;
                let (status, event, batch) = PriceListingBatch::start(
                    value,
                    state.realm,
                    selection_page,
                    league,
                    identity,
                    criteria,
                );
                state.price_listings.replace(batch);
                if let Some(event) = event {
                    state.context.emit("priceResult", event);
                }
                Some(status)
            },
        );
    }

    pub(super) fn price_page(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(page) = self.market_page(view) else {
            return self.say("price-page");
        };
        let Some((index, expression)) = state
            .price_listings
            .borrow()
            .as_ref()
            .and_then(|batch| batch.page_expression(args, &state.routes, &page))
        else {
            return self.say("price-page-stale");
        };
        let epoch = state.price_epoch.get();
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("price-searching"),
            "price-page",
            PRICE_QUOTE_MAX_BYTES,
            move |delegate, _, value| {
                let state = delegate.ivars();
                if state.price_epoch.get() != epoch {
                    return Some("price-page");
                }
                let event = serde_json::from_str(&value).ok().and_then(|value| {
                    state
                        .price_listings
                        .borrow_mut()
                        .as_mut()?
                        .finish_page(index, value)
                });
                if let Some(event) = event {
                    state.context.emit("priceResult", event);
                    Some("price-ready")
                } else {
                    Some("price-fetch-failed")
                }
            },
        );
    }
    pub(super) fn favorite_find_better_listing(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(page) = self.market_page(view) else {
            return self.say("find-better-favorite-stale");
        };
        let Some((listing, league)) =
            state
                .find_better
                .borrow()
                .resolve_listing(args, state.realm, &page)
        else {
            return self.say("find-better-favorite-stale");
        };
        let scope = FavoriteScope {
            league: league.clone(),
            exact_item: None,
        };
        self.save_listing(view, page, league, listing, Some(scope));
    }

    pub(super) fn favorite_price_listing(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let selection = self.market_page(view).and_then(|page| {
            let (listing, scope) =
                state
                    .price_listings
                    .borrow()
                    .as_ref()?
                    .resolve(args, state.realm, &page)?;
            Some((page, listing, scope))
        });
        let Some((page, listing, scope)) = selection else {
            return self.say("price-favorite-stale");
        };
        self.save_listing(view, page, scope.league.clone(), listing, Some(scope));
    }

    pub(super) fn open_price_listing(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let target = self.market_page(view).and_then(|page| {
            state
                .price_listings
                .borrow()
                .as_ref()?
                .market_url(args, &state.routes, &page)
        });
        let Some(target) = target else {
            return self.say("price-market-stale");
        };
        self.open_listing_result(view, target, "price-market-opened");
    }

    pub(super) fn open_find_better_listing(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let target = self.market_page(view).and_then(|page| {
            state
                .find_better
                .borrow()
                .market_url(args, &state.routes, &page)
        });
        let Some(target) = target else {
            return self.say("find-better-market-stale");
        };
        self.open_listing_result(view, target, "find-better-market-opened");
    }

    fn open_listing_result(&self, view: &WKWebView, target: Url, opened: &'static str) {
        if load(view, target.as_str()).is_none() {
            return self.say("price-market-open-failed");
        }
        self.clear_price_listings();
        self.ivars().find_better.borrow_mut().clear();
        self.say(opened);
    }

    pub(super) fn visit_price_listing(&self, view: &WKWebView, args: &Value) {
        let state = self.ivars();
        let Some(page) = self.market_page(view) else {
            return self.say("price-hideout-stale");
        };
        let expression = state
            .price_listings
            .borrow_mut()
            .as_mut()
            .and_then(|batch| batch.begin_visit(args, &state.routes, &page));
        let Some(expression) = expression else {
            return self.say("price-hideout-stale");
        };
        let script = format!("return await ({expression});");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        let selection = args.clone();
        let selected_page = page.clone();
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("visiting-hideout"),
            "hideout-unconfirmed",
            100,
            move |delegate, _, result| {
                let state = delegate.ivars();
                if let Some(batch) = state.price_listings.borrow_mut().as_mut() {
                    batch.finish_visit(&selection, state.realm, &selected_page, &result);
                }
                Some(visit_status(&result))
            },
        );
    }

    pub(super) fn price_draft_from_favorite(&self, args: &Value) {
        let state = self.ivars();
        let Some(draft) = args
            .as_str()
            .and_then(|id| state.equipment.price_draft(state.realm, id))
        else {
            return self.say("favorite-price-unavailable");
        };
        state.affix_draft.take();
        state.context.emit("favoritePriceDraft", json!(draft));
        self.say("favorite-price-ready");
    }
}
