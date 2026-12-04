//! Shared Live expression and bounded listing summaries for both browser hosts.
use crate::{
    live_targets::LiveTarget,
    market_search::{Routes, valid_id},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Listing {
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

pub fn expression(
    routes: &Routes,
    page: &str,
    generation: u32,
    target: &LiveTarget,
) -> Option<String> {
    if !routes.in_market(page) || !target.belongs_to(routes.realm) {
        return None;
    }
    let path = Url::parse(page).ok()?;
    let input = json!({"origin":routes.origin(), "pagePath":path.path(), "generation":generation,
        "league":target.league, "body":target.body, "searchPath":routes.search_path(&target.league),
        "fetchPrefix":routes.fetch_prefix(), "livePrefix":routes.live_prefix(&target.league)});
    Some(format!(
        "{}({input}, {})",
        include_str!("market_live.js").trim_end(),
        include_str!("market_request.js").trim_end()
    ))
}

pub fn snapshot(value: &Value) -> (&'static str, Vec<Listing>) {
    let phase = match value["phase"].as_str() {
        Some("connecting") => "connecting",
        Some("connected") => "connected",
        Some("reconnecting") => "reconnecting",
        Some("auth-required") => "auth-required",
        Some("invalid-search") => "invalid-search",
        Some("fetch-failed") => "fetch-failed",
        Some("rate-limited") => "rate-limited",
        Some("rate-limited-search") => "rate-limited-search",
        Some("rate-limited-fetch") => "rate-limited-fetch",
        Some("rate-limited-websocket") => "rate-limited-websocket",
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
    (phase, rows)
}

#[derive(Serialize)]
pub struct RateLimitStatus {
    source: &'static str,
    code: u16,
}

pub fn reported_status(phase: &'static str) -> (&'static str, Option<RateLimitStatus>) {
    let (source, code) = match phase {
        "rate-limited-search" => ("search", 429),
        "rate-limited-fetch" => ("fetch", 429),
        "rate-limited-websocket" => ("websocket", 1013),
        _ => return (phase, None),
    };
    ("rate-limited", Some(RateLimitStatus { source, code }))
}

pub fn active(phase: &str) -> bool {
    matches!(phase, "connecting" | "connected" | "reconnecting")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        library::Profile,
        live_targets::LiveTargetStore,
        market_realm::Realm,
        market_search::{Capture, SearchStore},
    };
    use std::sync::Arc;

    #[test]
    fn target_and_live_expression_reject_cross_realm_searches() {
        let root = tempfile::tempdir().unwrap();
        let store = LiveTargetStore::new(
            Arc::new(Profile::new(root.path())),
            root.path().join("legacy"),
        );
        let searches = SearchStore::new(root.path().join("searches"));
        for (realm, other) in [(Realm::Cn, Realm::Global), (Realm::Global, Realm::Cn)] {
            let routes = Routes::new(realm, None);
            let mut capture = Capture::default();
            capture.observe_webkit(realm, &routes, &json!([{"path":routes.search_path("Fixture"),
                "body":json!({"query":{"name":realm.profile()}}).to_string(),"id":"verified-query"}]).to_string());
            let search = capture.find(realm, "Fixture", "verified-query").unwrap();
            searches.save(search, realm).unwrap();
            assert!(store.create(other, searches.read(realm).unwrap()).is_err());
            let target = store.create(realm, searches.read(realm).unwrap()).unwrap();
            let page = routes.result_url("Fixture", "verified-query");
            assert!(expression(&routes, page.as_str(), 1, &target).is_some());
            let other_routes = Routes::new(other, None);
            let other_page = other_routes.result_url("Fixture", "verified-query");
            assert!(expression(&other_routes, other_page.as_str(), 1, &target).is_none());
            assert!(expression(&routes, other_page.as_str(), 1, &target).is_none());
            assert!(store.read(realm).unwrap().unwrap().belongs_to(realm));
        }
    }
}
