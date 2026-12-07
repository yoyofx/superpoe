//! Shared Live expression and bounded listing summaries for both browser hosts.
use crate::{
    live_batches::{BatchArchive, BatchUpdate, Listing, LiveListing},
    live_targets::{ActiveTargetSlot, LivePriority, LiveTarget, LiveTargetStore},
    market_realm::Realm,
    market_search::{Routes, SearchStore},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

#[cfg(test)]
#[path = "market_live/overlay_test.rs"]
mod overlay_test;

pub struct RunningTarget {
    _slot: ActiveTargetSlot,
    generation: u32,
    page: String,
    pub evaluating: bool,
    batch_run_id: String,
    pub batch_receipt: u32,
    #[cfg(windows)]
    pub context: Option<u64>,
}

struct LiveSession {
    id: String,
    label: String,
    target: LiveTarget,
    phase: &'static str,
    rows: Vec<Listing>,
    archive: BatchArchive,
    batch_error: bool,
    running: Option<RunningTarget>,
}

#[derive(Default)]
pub struct Sessions {
    targets: Vec<LiveSession>,
    generation: u32,
    notice: Option<&'static str>,
}

pub struct EndedSession {
    #[cfg(target_os = "macos")]
    pub id: String,
    #[cfg(windows)]
    pub context: Option<u64>,
}

impl Sessions {
    pub fn create_target(
        &mut self,
        store: &LiveTargetStore,
        searches: &SearchStore,
        realm: Realm,
        args: &Value,
    ) {
        self.notice = match searches.select(realm, args) {
            Ok(search) => store
                .create(realm, search)
                .err()
                .map(|_| "target-save-failed"),
            Err(()) => Some("no-saved-search"),
        };
    }

    pub fn refresh(&mut self, targets: Vec<LiveTarget>) {
        let targets: Vec<_> = targets
            .into_iter()
            .map(|target| (target.id(), target))
            .collect();
        self.targets.retain(|session| {
            session.running.is_some() || targets.iter().any(|(id, _)| id == &session.id)
        });
        for (id, target) in targets {
            if let Some(session) = self.targets.iter_mut().find(|session| session.id == id) {
                session.target.priority = target.priority;
                continue;
            }
            self.targets.push(LiveSession {
                id,
                label: target.label(),
                target,
                phase: "paused",
                rows: Vec::new(),
                archive: BatchArchive::default(),
                batch_error: false,
                running: None,
            });
        }
    }

    pub fn read_targets(&mut self, store: &LiveTargetStore, realm: Realm) {
        if let Ok(targets) = store.read(realm) {
            self.refresh(targets);
            for session in &mut self.targets {
                match store.batches.archive(realm, &session.id) {
                    Ok(archive) => session.archive = archive,
                    Err(()) => session.batch_error = true,
                }
            }
        }
    }

    pub fn set_priority(&mut self, store: &LiveTargetStore, realm: Realm, args: &Value) {
        self.notice = command_id(args, realm)
            .zip(LivePriority::deserialize(&args["priority"]).ok())
            .and_then(|(id, priority)| store.set_priority(realm, id, priority).ok())
            .is_none()
            .then_some("target-priority-failed");
    }

    pub fn state(&self, realm: Realm) -> Value {
        let targets: Vec<_> = self
            .targets
            .iter()
            .map(|session| {
                let (phase, rate_limit) = reported_status(session.phase);
                let rows: Vec<_> = session.rows.iter().map(|listing| {
                    let batch = session.running.as_ref().and_then(|run| session.archive.batch_for_listing(&run.batch_run_id, &listing.id));
                    LiveListing { listing, batch_id: batch.map(|(id, _)| id), detected_at: batch.map(|(_, detected_at)| detected_at) }
                }).collect();
                json!({ "id": session.id, "label": session.label, "league": session.target.league,
                "phase": phase, "priority": session.target.priority, "rateLimit": rate_limit, "rows": rows,
                "batches": session.archive.batches, "opportunities": session.archive.opportunities, "batchError": session.batch_error })
            })
            .collect();
        json!({ "realm": realm, "targets": targets, "notice": self.notice })
    }

    pub fn begin(
        &mut self,
        id: &str,
        page: Option<String>,
        routes: &Routes,
        store: &LiveTargetStore,
    ) -> Option<(u32, String)> {
        self.notice = None;
        let session = self
            .targets
            .iter_mut()
            .find(|session| session.id == id && session.running.is_none())?;
        let generation = self.generation.wrapping_add(1);
        let Some(page) = page else {
            session.phase = "page-unavailable";
            return None;
        };
        let Some(expression) = expression(routes, &page, generation, &session.target) else {
            session.phase = "invalid-search";
            return None;
        };
        let mut random = [0u8; 16];
        if getrandom::fill(&mut random).is_err() {
            session.batch_error = true;
            return None;
        }
        let Some(slot) = store.try_activate() else {
            self.notice = Some("target-limit");
            return None;
        };
        self.generation = generation;
        session.running = Some(RunningTarget {
            _slot: slot,
            generation,
            page,
            evaluating: false,
            batch_run_id: random.iter().map(|byte| format!("{byte:02x}")).collect(),
            batch_receipt: 0,
            #[cfg(windows)]
            context: None,
        });
        session.phase = "connecting";
        session.rows.clear();
        Some((generation, expression))
    }

    pub fn running(&self) -> Vec<u32> {
        self.targets
            .iter()
            .filter_map(|session| session.running.as_ref().map(|run| run.generation))
            .collect()
    }

    pub fn generation(&self, id: &str) -> Option<u32> {
        Some(
            self.targets
                .iter()
                .find(|session| session.id == id)?
                .running
                .as_ref()?
                .generation,
        )
    }

    pub fn matches_page(&self, generation: u32, page: Option<&str>) -> bool {
        self.targets.iter().any(|session| {
            session
                .running
                .as_ref()
                .is_some_and(|run| run.generation == generation && Some(run.page.as_str()) == page)
        })
    }

    pub fn poll(&mut self, generation: u32) -> Option<(&str, &mut RunningTarget)> {
        let session = self.session_mut(generation)?;
        Some((&session.id, session.running.as_mut()?))
    }

    fn session_mut(&mut self, generation: u32) -> Option<&mut LiveSession> {
        self.targets.iter_mut().find(|session| {
            session
                .running
                .as_ref()
                .is_some_and(|run| run.generation == generation)
        })
    }

    pub fn update(
        &mut self,
        generation: u32,
        value: &Value,
        realm: Realm,
        store: &LiveTargetStore,
    ) -> Option<(&'static str, bool)> {
        let session = self.session_mut(generation)?;
        let (phase, rows) = snapshot(value);
        let mut changed = session.phase != phase || session.rows != rows;
        session.phase = phase;
        session.rows = rows;
        if !value["batch"].is_null() {
            let run = session.running.as_mut()?;
            let result = BatchUpdate::deserialize(&value["batch"])
                .ok()
                .filter(|update| Some(update.receipt) == run.batch_receipt.checked_add(1))
                .ok_or(())
                .and_then(|update| {
                    let receipt = update.receipt;
                    let archive =
                        store
                            .batches
                            .record(realm, &session.id, &run.batch_run_id, update)?;
                    run.batch_receipt = receipt;
                    Ok(archive)
                });
            let failed = result.is_err();
            changed |= session.batch_error != failed;
            session.batch_error = failed;
            if let Ok(archive) = result {
                changed |= session.archive != archive;
                session.archive = archive;
            }
        }
        Some((phase, changed))
    }

    pub fn finish(&mut self, generation: u32, phase: &'static str) -> Option<EndedSession> {
        let session = self.session_mut(generation)?;
        let _run = session.running.take()?;
        session.phase = phase;
        Some(EndedSession {
            #[cfg(target_os = "macos")]
            id: session.id.clone(),
            #[cfg(windows)]
            context: _run.context,
        })
    }
}

pub fn command_id(args: &Value, realm: Realm) -> Option<&str> {
    (args["realm"].as_str()? == realm.profile()).then_some(())?;
    args["targetId"]
        .as_str()
        .filter(|id| id.len() == 64 && id.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

pub fn world_name(id: &str) -> String {
    format!("superpoe-market-live-{id}")
}

pub fn start_script(generation: u32, expression: &str) -> String {
    format!("(globalThis.superpoeLiveStoppedGeneration ?? 0) < {generation} && ({expression})")
}

pub fn stop_script(generation: u32) -> String {
    format!(
        "globalThis.superpoeLiveStoppedGeneration = Math.max(globalThis.superpoeLiveStoppedGeneration ?? 0, {generation}); if (globalThis.superpoeLiveSession?.generation === {generation}) globalThis.superpoeLiveSession.stop();"
    )
}

pub fn realm_rate_limited(phase: &str) -> bool {
    matches!(phase, "rate-limited-search" | "rate-limited-fetch")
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

fn snapshot(value: &Value) -> (&'static str, Vec<Listing>) {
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
    fn batch_receipts_retry_without_duplicates_and_late_receipts_do_not_cross_runs() {
        let root = tempfile::tempdir().unwrap();
        let store = LiveTargetStore::new(
            Arc::new(Profile::new(root.path())),
            root.path().join("legacy"),
        );
        let realm = Realm::Global;
        let target: LiveTarget =
            serde_json::from_value(json!({ "realm": realm, "league": "Fixture",
            "body": {"query":{"name":"Saved conditions"}} }))
            .unwrap();
        let id = target.id();
        let mut sessions = Sessions::default();
        sessions.refresh(vec![target]);
        let routes = Routes::new(realm, None);
        let page = Some(routes.result_url("Fixture", "id").to_string());
        let (old, _) = sessions.begin(&id, page.clone(), &routes, &store).unwrap();
        let snapshot = |receipt, listing| {
            let row = json!({"id":listing,"name":"Verified","amount":5,"currency":"exalted"});
            json!({"phase":"connected", "rows":[row], "batch": {
                    "receipt":receipt, "sequence":1, "queryId":"id", "listingIds":[listing], "listings":[row],
            }})
        };
        let batch_dir = root.path().join("live-batches");
        std::fs::write(&batch_dir, b"blocks storage").unwrap();
        sessions
            .update(old, &snapshot(1, "first"), realm, &store)
            .unwrap();
        assert!(
            sessions.state(realm)["targets"][0]["batchError"]
                .as_bool()
                .unwrap()
        );
        assert!(sessions.state(realm)["targets"][0]["rows"][0]["batchId"].is_null());
        assert_eq!(sessions.poll(old).unwrap().1.batch_receipt, 0);
        std::fs::remove_file(&batch_dir).unwrap();

        sessions
            .update(old, &snapshot(1, "first"), realm, &store)
            .unwrap();
        sessions
            .update(old, &snapshot(2, "second"), realm, &store)
            .unwrap();
        assert_eq!(sessions.poll(old).unwrap().1.batch_receipt, 2);
        let active = sessions.state(realm);
        assert_eq!(
            active["targets"][0]["rows"][0]["batchId"],
            active["targets"][0]["opportunities"][0]["batchId"]
        );
        assert!(active["targets"][0]["rows"][0]["batchId"].is_string());
        sessions.finish(old, "paused");
        assert!(sessions.state(realm)["targets"][0]["rows"][0]["batchId"].is_null());
        let (new, _) = sessions.begin(&id, page, &routes, &store).unwrap();
        assert!(
            sessions
                .update(old, &snapshot(3, "late"), realm, &store)
                .is_none()
        );
        sessions
            .update(new, &snapshot(1, "first"), realm, &store)
            .unwrap();
        let records: Value = serde_json::from_slice(
            &std::fs::read(batch_dir.join("global").join(format!("{id}.json"))).unwrap(),
        )
        .unwrap();
        assert_eq!(
            records["batches"][0]["listingIds"],
            json!(["first", "second"])
        );
        assert_eq!(records["batches"][1]["listingIds"], json!(["first"]));
        assert_ne!(records["batches"][0]["id"], records["batches"][1]["id"]);
    }

    #[test]
    fn editing_legacy_priority_preserves_identity_and_an_in_progress_session() {
        use sha2::{Digest, Sha256};

        let root = tempfile::tempdir().unwrap();
        let legacy = root.path().join("legacy");
        let profile = Arc::new(Profile::new(root.path()));
        let store = LiveTargetStore::new(profile.clone(), legacy.clone());
        let realm = Realm::Global;
        let search = serde_json::from_value(json!({"schemaVersion":1, "realm":realm,
            "league":"Fixture", "id":"old-code", "body":{"query":{"name":"Legacy"}}}))
        .unwrap();
        SearchStore::new(legacy.clone())
            .save(&search, realm)
            .unwrap();
        let legacy_file = legacy.join("global.json");
        let before = std::fs::read(&legacy_file).unwrap();
        let mut sessions = Sessions::default();
        sessions.refresh(store.read(realm).unwrap());
        let id = format!(
            "{:x}",
            Sha256::digest(
                br#"{"realm":"global","league":"Fixture","body":{"query":{"name":"Legacy"}}}"#
            )
        );
        let routes = Routes::new(realm, None);
        let page = Some(routes.result_url("Fixture", "old-code").to_string());
        let (generation, _) = sessions.begin(&id, page, &routes, &store).unwrap();

        for invalid in [
            json!({"realm":"cn", "targetId":id, "priority":"high"}),
            json!({"realm":realm, "targetId":id, "priority":"urgent"}),
        ] {
            sessions.set_priority(&store, realm, &invalid);
            assert_eq!(sessions.state(realm)["notice"], "target-priority-failed");
        }
        assert!(profile.read().unwrap().live_targets.is_empty());
        for priority in ["high", "normal"] {
            sessions.set_priority(
                &store,
                realm,
                &json!({"realm":realm,"targetId":id,"priority":priority}),
            );
            sessions.refresh(store.read(realm).unwrap());
            let state = sessions.state(realm);
            assert!(state["notice"].is_null());
            assert_eq!(state["targets"].as_array().unwrap().len(), 1);
            assert_eq!(state["targets"][0]["id"], id);
            assert_eq!(state["targets"][0]["priority"], priority);
            assert_eq!(sessions.generation(&id), Some(generation));
            assert_eq!(state["targets"][0]["phase"], "connecting");
        }
        assert_eq!(profile.read().unwrap().live_targets.len(), 1);
        assert_eq!(std::fs::read(legacy_file).unwrap(), before);
    }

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
            assert!(store.read(realm).unwrap()[0].belongs_to(realm));
        }
    }

    #[test]
    fn shared_active_limit_releases_only_the_stopped_target_and_ignores_stale_runs() {
        let root = tempfile::tempdir().unwrap();
        let store = LiveTargetStore::new(
            Arc::new(Profile::new(root.path())),
            root.path().join("legacy"),
        );
        let mut realms = [Realm::Cn, Realm::Global].map(|realm| {
            let routes = Routes::new(realm, None);
            let targets: Vec<LiveTarget> = (0..3).map(|number| serde_json::from_value(json!({
                "realm": realm, "league": "Fixture", "body": { "query": { "name": number.to_string() } }
            })).unwrap()).collect();
            let ids = targets.iter().map(LiveTarget::id).collect::<Vec<_>>();
            let mut sessions = Sessions::default();
            sessions.refresh(targets);
            (routes, ids, sessions)
        });
        let page = |routes: &Routes| Some(routes.result_url("Fixture", "id").to_string());
        for (routes, ids, sessions) in &mut realms {
            for id in &ids[..2] {
                assert!(sessions.begin(id, page(routes), routes, &store).is_some());
            }
        }
        let [(cn_routes, cn_ids, cn), (global_routes, global_ids, global)] = &mut realms;
        assert!(
            cn.begin(&cn_ids[2], page(cn_routes), cn_routes, &store)
                .is_some()
        );
        assert!(
            global
                .begin(&global_ids[2], page(global_routes), global_routes, &store)
                .is_none()
        );
        assert_eq!(global.notice, Some("target-limit"));
        let oldest = cn.generation(&cn_ids[0]).unwrap();
        assert!(cn.finish(oldest, "paused").is_some());
        assert!(
            global
                .begin(&global_ids[2], page(global_routes), global_routes, &store)
                .is_some()
        );
        assert!(cn.poll(oldest).is_none());
        assert_eq!(cn.running().len(), 2);
        assert_eq!(global.running().len(), 3);
    }
}
