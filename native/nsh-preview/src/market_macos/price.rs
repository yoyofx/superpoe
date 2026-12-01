//! Parse the draft off the UI thread, then quote in the originating marketplace document.
use super::*;
use crate::price_check::{
    PriceIdentity, PriceRequest, PriceStat, quote_expression, quote_response, rarity_header,
};
use dispatch2::{DispatchQueue, MainThreadBound};
use url::Url;

impl Delegate {
    pub(super) fn start_price_check(&self, view: &WKWebView, args: &Value, prepare_affixes: bool) {
        let state = self.ivars();
        let request = match PriceRequest::parse(args, state.realm) {
            Ok(request) => request,
            Err(status) => return self.say(status),
        };
        state.affix_draft.take();
        if prepare_affixes
            && rarity_header(&request.text).is_some_and(|(_, _, localized)| localized)
        {
            return self.say("price-localized-affixes-unavailable");
        }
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
                        Ok(identity) => {
                            delegate.search_price(&view, page, request.league, identity, Vec::new())
                        }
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
        let Some((draft, stats)) = confirmed else {
            return self.say("price-affixes-invalid");
        };
        self.search_price(view, draft.page, draft.league, draft.identity, stats);
    }

    fn search_price(
        &self,
        view: &WKWebView,
        page: String,
        league: String,
        identity: PriceIdentity,
        stats: Vec<PriceStat>,
    ) {
        let state = self.ivars();
        let url = Url::parse(&page).expect("validated marketplace page");
        let expression = quote_expression(&state.routes, url.path(), &league, &identity, &stats);
        let affix_count = stats.len();
        let script = format!("return JSON.stringify(await ({expression}));");
        let world = unsafe { WKContentWorld::defaultClientWorld(self.mtm()) };
        self.evaluate_market(
            view,
            page,
            &script,
            &world,
            Some("price-searching"),
            "price-page",
            16_000,
            move |delegate, _, value| {
                let Ok(value) = serde_json::from_str(&value) else {
                    return Some("price-fetch-failed");
                };
                let state = delegate.ivars();
                let (status, event) =
                    quote_response(value, state.realm, &league, &identity.base, affix_count);
                if let Some(event) = event {
                    state.context.emit("priceResult", event);
                }
                Some(status)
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
