//! A click identifies a verified listing. Only its realm WebView sees the fresh hideout token.
use crate::{
    live_batches::VisitState,
    live_targets::LiveTargetStore,
    market_favorites::{FavoriteItemIdentity, ITEM_IDENTITY},
    market_realm::Realm,
    market_search::{Routes, page_expression},
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Selection {
    target_id: String,
    opportunity_id: String,
}

pub struct Visit {
    realm: Realm,
    selection: Selection,
    pub expression: String,
}

pub fn visit_expression(
    routes: &Routes,
    path: &str,
    league: &str,
    query: &str,
    listing: &str,
    exact_item: Option<&FavoriteItemIdentity>,
) -> String {
    let input = json!({ "origin": routes.origin(), "pagePath": path, "fetchPrefix": routes.fetch_prefix(),
        "hideoutPath": routes.hideout_path(), "realm": routes.realm.profile(), "league": league,
        "queryId": query, "listingId": listing, "exactItem": exact_item });
    let script = format!(
        "((input, request) => {}(input, request, {}().matches))",
        include_str!("market_visit.js").trim_end(),
        ITEM_IDENTITY.trim_end()
    );
    page_expression(&script, &input)
}

pub fn visit_status(result: &str) -> &'static str {
    match result {
        "sent" => "hideout-sent",
        "unavailable" => "hideout-unavailable",
        "game-offline" => "hideout-game-offline",
        "auth-required" => "hideout-auth-required",
        "rate-limited" => "hideout-rate-limited",
        "failed" => "hideout-verify-failed",
        _ => "hideout-unconfirmed",
    }
}

pub fn can_retry_visit(result: &str) -> bool {
    // The service may have accepted a request whose completion was lost.
    matches!(
        result,
        "failed" | "auth-required" | "rate-limited" | "game-offline"
    )
}

impl Visit {
    pub fn prepare(
        store: &LiveTargetStore,
        routes: &Routes,
        path: &str,
        args: &Value,
    ) -> Result<Self, ()> {
        let selection = Selection::deserialize(args).map_err(|_| ())?;
        if [&selection.target_id, &selection.opportunity_id]
            .iter()
            .any(|id| id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()))
        {
            return Err(());
        }
        let realm = routes.realm;
        let target = store
            .read(realm)
            .map_err(|_| ())?
            .into_iter()
            .find(|target| target.id() == selection.target_id)
            .ok_or(())?;
        let reference =
            store
                .batches
                .reserve_visit(realm, &selection.target_id, &selection.opportunity_id)?;
        Ok(Self {
            realm,
            selection,
            expression: visit_expression(
                routes,
                path,
                reference
                    .league
                    .as_deref()
                    .unwrap_or(target.history_league()),
                &reference.query,
                &reference.listing,
                None,
            ),
        })
    }

    pub fn finish(&self, store: &LiveTargetStore, result: &str) -> &'static str {
        let mark = match result {
            "sent" => Some(VisitState::Sent),
            "unavailable" => Some(VisitState::Unavailable),
            "game-offline" | "auth-required" | "rate-limited" | "failed" => None,
            _ => return visit_status(result),
        };
        let _ = store.batches.complete_visit(
            self.realm,
            &self.selection.target_id,
            &self.selection.opportunity_id,
            mark,
        );
        visit_status(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{library::Profile, live_batches::BatchUpdate};
    use std::sync::Arc;

    #[test]
    fn visit_can_only_reserve_a_saved_match_and_ambiguous_delivery_cannot_be_repeated() {
        let root = tempfile::tempdir().unwrap();
        let store = LiveTargetStore::new(
            Arc::new(Profile::new(root.path())),
            root.path().join("legacy"),
        );
        let realm = Realm::Global;
        let target = store
            .create(
                realm,
                serde_json::from_value(json!({ "schemaVersion":1,"realm":realm,
            "id":"saved-search", "league":"Original League", "body":{"query":{"name":"Fixture"}} }))
                .unwrap(),
            )
            .unwrap();
        let target_id = target.id();
        let archive = store
            .batches
            .record(
                realm,
                &target_id,
                "run",
                "Original League",
                serde_json::from_value::<BatchUpdate>(json!({
                    "receipt":1,"sequence":1,"queryId":"live-query","listingIds":["listing"],
                    "listings":[{"id":"listing","name":"Fixture","amount":1,"currency":"exalted"}],
                }))
                .unwrap(),
            )
            .unwrap();
        let summary = json!(archive.opportunities[0]);
        let args = json!({ "targetId":target_id, "opportunityId":summary["id"] });
        let routes = Routes::new(realm, None);
        let path = "/trade2";
        let mut forged = args.clone();
        forged["queryId"] = json!("override");
        assert!(Visit::prepare(&store, &routes, path, &forged).is_err());
        assert!(Visit::prepare(&store, &Routes::new(Realm::Cn, None), path, &args).is_err());

        let visit = Visit::prepare(&store, &routes, path, &args).unwrap();
        assert!(visit.expression.contains("live-query"));
        assert!(visit.expression.contains("Original League"));
        assert!(Visit::prepare(&store, &routes, path, &args).is_err());
        assert_eq!(visit.finish(&store, "failed"), "hideout-verify-failed");
        let retry = Visit::prepare(&store, &routes, path, &args).unwrap();
        assert_eq!(retry.finish(&store, "unconfirmed"), "hideout-unconfirmed");
        assert!(Visit::prepare(&store, &routes, path, &args).is_err());
    }
}
