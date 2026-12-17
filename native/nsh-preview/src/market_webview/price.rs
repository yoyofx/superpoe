use super::*;
use crate::find_better::{Paging, Reply, Search};
use crate::market_favorites::FavoriteScope;
use crate::price_check::{AffixDraft, PriceListingBatch, PriceRequest, quote_expression};
use crate::{market_visit::visit_status, price_hotkey::opposite_game_client};

impl Market {
    fn trade_visible(&self) -> bool {
        self.trade_active.get() || self.window.0.shown.get()
    }

    pub(super) fn price_leagues(self: &Rc<Self>, core: &ICoreWebView2) {
        let Some(page) = source_url(core)
            .ok()
            .filter(|url| self.trade_visible() && self.routes.in_market(url))
        else {
            return self.say("price-page");
        };
        let input = json!({"origin":self.routes.origin(), "path":self.routes.reference_path("leagues"), "realm":self.realm.profile()});
        let script = crate::market_search::page_expression(
            r#"(async (input, request) => {
            if (location.origin !== input.origin) return []
            const data = await request(input.path, undefined, 256000)
            if (data.realm != null && data.realm !== 'poe2' && data.realm !== input.realm) return []
            return Array.isArray(data.result) ? data.result.slice(0, 100).map(row => row?.id) : []
        })"#,
            &input,
        );
        self.set_busy(true);
        self.say("price-searching");
        self.evaluate_market(
            core,
            page,
            script,
            "price-leagues-failed",
            |market, _, value| {
                let ids: Vec<_> = value
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .filter(|id| crate::market_search::valid_league(id))
                    .take(100)
                    .collect();
                if ids.is_empty() || !market.trade_visible() {
                    return market.finish_market("price-leagues-failed");
                }
                market.context.emit(
                    "priceLeagues",
                    json!({"realm":market.realm.profile(), "ids":ids}),
                );
                market.finish_market("ready");
            },
        );
    }

    pub(super) fn clear_price_listings(&self) {
        self.price_epoch.set(self.price_epoch.get().wrapping_add(1));
        self.price_listings.take();
    }

    pub(super) fn find_better_search(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let Some(page) = source_url(core)
            .ok()
            .filter(|url| self.routes.in_market(url))
        else {
            return self.say("find-better-failed");
        };
        let (Ok(url), Some(search)) = (Url::parse(&page), Search::parse(args, &self.routes)) else {
            return self.say("find-better-failed");
        };
        let expression = search.expression(&self.routes, url.path());
        let generation = self.find_better.borrow_mut().clear();
        let cursor_url = page.clone();
        self.evaluate_find_better(
            core,
            page,
            expression,
            "find-better-failed",
            move |paging, value| paging.finish_search(generation, &cursor_url, &search, value),
        );
    }

    pub(super) fn find_better_next(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let Ok(page) = source_url(core) else {
            return self.say("find-better-page-failed");
        };
        let (Ok(url), Some(request)) = (
            Url::parse(&page),
            self.find_better.borrow().next(args, &page),
        ) else {
            return self.say("find-better-page-failed");
        };
        let expression = request.expression(&self.routes, url.path());
        self.evaluate_find_better(
            core,
            page,
            expression,
            "find-better-page-failed",
            move |paging, value| paging.finish_page(&request, value),
        );
    }

    pub(super) fn visit_find_better_listing(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        if opposite_game_client(self.realm) {
            return self.say("hideout-wrong-client");
        }
        let Some(page) = source_url(core).ok().filter(|_| self.trade_visible()) else {
            return self.say("find-better-hideout-stale");
        };
        let Some((expression, visit)) =
            self.find_better
                .borrow_mut()
                .begin_visit(args, &self.routes, &page)
        else {
            return self.say("find-better-hideout-stale");
        };
        self.set_busy(true);
        self.say("visiting-hideout");
        self.evaluate_market(
            core,
            page,
            expression,
            "hideout-unconfirmed",
            move |market, _, value| {
                let result = value.as_str().unwrap_or_default();
                market.find_better.borrow_mut().finish_visit(&visit, result);
                market.finish_market(visit_status(result));
            },
        );
    }

    fn evaluate_find_better(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        page: String,
        expression: String,
        failure: &'static str,
        receive: impl FnOnce(&mut Paging, Value) -> Reply + 'static,
    ) {
        self.set_busy(true);
        self.say(if failure == "find-better-page-failed" {
            "find-better-fetching-page"
        } else {
            "find-better-searching"
        });
        self.evaluate_market(core, page, expression, failure, move |market, _, value| {
            let (status, event) = receive(&mut market.find_better.borrow_mut(), value);
            if let Some(result) = event {
                market.context.emit("findBetterResult", result);
            }
            market.finish_market(status);
        });
    }

    pub(super) fn start_price_check(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        args: &Value,
        prepare_affixes: bool,
    ) {
        self.clear_price_listings();
        let epoch = self.price_epoch.get();
        let request = match PriceRequest::parse(args, self.realm) {
            Ok(request) => request,
            Err(state) => return self.say(state),
        };
        let Some(page) = source_url(core)
            .ok()
            .filter(|url| self.routes.in_market(url))
        else {
            return self.say("price-page");
        };
        self.affix_draft.take();
        let realm = self.realm;
        let parser = self.price_check.clone();
        self.set_busy(true);
        self.say("price-parsing");
        if self
            .run_worker(move || match parser.parse_item(&request.text, realm) {
                Ok(identity) => MarketCompletion::Price {
                    epoch,
                    page,
                    league: request.league,
                    identity,
                    criteria: PriceQueryFilters {
                        item_states: request.item_states,
                        trade_filters: request.trade_filters,
                        ..Default::default()
                    },
                    prepare_affixes,
                },
                Err(state) => MarketCompletion::Status(state),
            })
            .is_err()
        {
            self.finish_market("price-invalid-item");
        }
    }

    pub(super) fn finish_price_parse(
        self: &Rc<Self>,
        page: String,
        league: String,
        identity: PriceIdentity,
        criteria: PriceQueryFilters,
        prepare_affixes: bool,
    ) {
        if !prepare_affixes {
            return self.search_price(page, league, identity, criteria);
        }
        let Ok(core) = self.window.0.core() else {
            return self.finish_market("price-page");
        };
        if !source_url(&core).is_ok_and(|current| current == page) {
            return self.finish_market("price-page");
        }
        let draft = AffixDraft::new(self.realm, page, league, identity);
        self.context.emit("priceAffixDraft", draft.review());
        self.affix_draft.replace(Some(draft));
        self.finish_market("price-affixes-ready");
    }

    pub(super) fn submit_price_affixes(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let confirmed = self.affix_draft.take().and_then(|draft| {
            let page = source_url(core).ok()?;
            draft.confirm(args, self.realm, &page)
        });
        let Some((draft, criteria)) = confirmed else {
            return self.say("price-affixes-invalid");
        };
        self.clear_price_listings();
        let (next, event) = draft.renew();
        self.affix_draft.replace(Some(next));
        self.context.emit("priceAffixDraft", event);
        self.set_busy(true);
        self.search_price(draft.page, draft.league, draft.identity, criteria);
    }

    fn search_price(
        self: &Rc<Self>,
        page: String,
        league: String,
        identity: PriceIdentity,
        criteria: PriceQueryFilters,
    ) {
        let Ok(core) = self.window.0.core() else {
            return self.finish_market("price-page");
        };
        if !source_url(&core).is_ok_and(|source| source == page) {
            return self.finish_market("price-page");
        }
        let Ok(url) = Url::parse(&page) else {
            return self.finish_market("price-page");
        };
        let expression = quote_expression(&self.routes, url.path(), &league, &identity, &criteria);
        let epoch = self.price_epoch.get();
        self.say("price-searching");
        let selection_page = page.clone();
        self.evaluate_market(
            &core,
            page,
            expression,
            "price-page",
            move |market, _, value| {
                if market.price_epoch.get() != epoch || !market.trade_visible() {
                    return market.finish_market("price-page");
                }
                let (state, event, batch) = PriceListingBatch::start(
                    value,
                    market.realm,
                    selection_page,
                    league,
                    identity,
                    criteria,
                );
                market.price_listings.replace(batch);
                if let Some(event) = event {
                    market.context.emit("priceResult", event);
                }
                market.finish_market(state);
            },
        );
    }

    pub(super) fn price_page(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let Some(page) = source_url(core).ok().filter(|_| self.trade_visible()) else {
            return self.say("price-page");
        };
        let Some((index, script)) = self
            .price_listings
            .borrow()
            .as_ref()
            .and_then(|batch| batch.page_expression(args, &self.routes, &page))
        else {
            return self.say("price-page-stale");
        };
        let epoch = self.price_epoch.get();
        self.set_busy(true);
        self.say("price-searching");
        self.evaluate_market(core, page, script, "price-page", move |market, _, value| {
            if market.price_epoch.get() != epoch || !market.trade_visible() {
                return market.finish_market("price-page");
            }
            let event = market
                .price_listings
                .borrow_mut()
                .as_mut()
                .and_then(|batch| batch.finish_page(index, value));
            if let Some(event) = event {
                market.context.emit("priceResult", event);
                market.finish_market("price-ready");
            } else {
                market.finish_market("price-fetch-failed");
            }
        });
    }
    pub(super) fn favorite_find_better_listing(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        args: &Value,
    ) {
        let Some(page) = source_url(core).ok().filter(|_| self.trade_visible()) else {
            return self.say("find-better-favorite-stale");
        };
        let Some((listing, league)) = self
            .find_better
            .borrow()
            .resolve_listing(args, self.realm, &page)
        else {
            return self.say("find-better-favorite-stale");
        };
        let scope = FavoriteScope {
            league: league.clone(),
            exact_item: None,
        };
        self.save_listing(core, page, league, listing, Some(scope));
    }

    pub(super) fn favorite_price_listing(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        let selection = source_url(core).ok().and_then(|page| {
            let (listing, scope) = self
                .price_listings
                .borrow()
                .as_ref()?
                .resolve(args, self.realm, &page)?;
            Some((page, listing, scope))
        });
        let Some((page, listing, scope)) = selection.filter(|_| self.trade_visible()) else {
            return self.say("price-favorite-stale");
        };
        self.save_listing(core, page, scope.league.clone(), listing, Some(scope));
    }

    pub(super) fn open_price_listing(&self, core: &ICoreWebView2, args: &Value) {
        let target = source_url(core).ok().and_then(|page| {
            self.price_listings
                .borrow()
                .as_ref()?
                .market_url(args, &self.routes, &page)
        });
        let Some(target) = target.filter(|_| self.trade_visible()) else {
            return self.say("price-market-stale");
        };
        self.open_listing_result(core, target, "price-market-opened");
    }

    pub(super) fn open_find_better_listing(&self, core: &ICoreWebView2, args: &Value) {
        let target = source_url(core).ok().and_then(|page| {
            self.find_better
                .borrow()
                .market_url(args, &self.routes, &page)
        });
        let Some(target) = target.filter(|_| self.trade_visible()) else {
            return self.say("find-better-market-stale");
        };
        self.open_listing_result(core, target, "find-better-market-opened");
    }

    fn open_listing_result(&self, core: &ICoreWebView2, target: Url, opened: &'static str) {
        if navigate(core, target.as_str()).is_err() {
            return self.say("price-market-open-failed");
        }
        self.clear_price_listings();
        self.find_better.borrow_mut().clear();
        self.say(opened);
    }

    pub(super) fn visit_price_listing(self: &Rc<Self>, core: &ICoreWebView2, args: &Value) {
        if opposite_game_client(self.realm) {
            return self.say("hideout-wrong-client");
        }
        let Some(page) = source_url(core).ok().filter(|_| self.trade_visible()) else {
            return self.say("price-hideout-stale");
        };
        let expression = self
            .price_listings
            .borrow_mut()
            .as_mut()
            .and_then(|batch| batch.begin_visit(args, &self.routes, &page));
        let Some(expression) = expression else {
            return self.say("price-hideout-stale");
        };
        let selection = args.clone();
        let selected_page = page.clone();
        self.set_busy(true);
        self.say("visiting-hideout");
        self.evaluate_market(
            core,
            page,
            expression,
            "hideout-unconfirmed",
            move |market, _, value| {
                let result = value.as_str().unwrap_or_default();
                if let Some(batch) = market.price_listings.borrow_mut().as_mut() {
                    batch.finish_visit(&selection, market.realm, &selected_page, result);
                }
                market.finish_market(visit_status(result));
            },
        );
    }
}
