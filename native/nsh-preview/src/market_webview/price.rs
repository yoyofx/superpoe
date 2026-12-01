use super::*;
use crate::price_check::{
    AffixDraft, PriceRequest, PriceStat, quote_expression, quote_response, rarity_header,
};

impl Market {
    pub(super) fn start_price_check(
        self: &Rc<Self>,
        core: &ICoreWebView2,
        args: &Value,
        prepare_affixes: bool,
    ) {
        let request = match PriceRequest::parse(args, self.realm) {
            Ok(request) => request,
            Err(state) => return self.say(state),
        };
        if prepare_affixes
            && rarity_header(&request.text).is_some_and(|(_, _, localized)| localized)
        {
            self.affix_draft.take();
            return self.say("price-localized-affixes-unavailable");
        }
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
                    page,
                    league: request.league,
                    identity,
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
        prepare_affixes: bool,
    ) {
        if !prepare_affixes {
            return self.search_price(page, league, identity, Vec::new());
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
        let Some((draft, stats)) = confirmed else {
            return self.say("price-affixes-invalid");
        };
        self.set_busy(true);
        self.search_price(draft.page, draft.league, draft.identity, stats);
    }

    fn search_price(
        self: &Rc<Self>,
        page: String,
        league: String,
        identity: PriceIdentity,
        stats: Vec<PriceStat>,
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
        let expression = quote_expression(&self.routes, url.path(), &league, &identity, &stats);
        let affix_count = stats.len();
        self.say("price-searching");
        self.evaluate_market(
            &core,
            page,
            expression,
            "price-page",
            move |market, _, value| {
                let (state, result) =
                    quote_response(value, market.realm, &league, &identity.base, affix_count);
                if let Some(result) = result {
                    market.context.emit("priceResult", result);
                }
                market.finish_market(state);
            },
        );
    }
}
