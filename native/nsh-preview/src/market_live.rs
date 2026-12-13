//! Shared Live expression and bounded listing summaries for both browser hosts.
use crate::{
    live_batches::{BatchArchive, BatchUpdate, Listing, LiveListing, OpportunitySummary},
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
    sync_revision: Option<String>,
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
    source_status: Value,
    diagnostics: Option<LiveDiagnostics>,
    running: Option<RunningTarget>,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LiveDiagnostics {
    transport: LiveTransport,
    authentication: LiveAuthentication,
    frame_count: u32,
    last_frame_at: Option<u64>,
    events: Vec<LiveDiagnosticEvent>,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum LiveTransport {
    Closed,
    Connecting,
    Open,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum LiveAuthentication {
    Unknown,
    Pending,
    Authenticated,
    Rejected,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct LiveDiagnosticEvent {
    code: LiveDiagnosticCode,
    at: u64,
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum LiveDiagnosticCode {
    Connecting,
    Open,
    Authenticated,
    AuthRejected,
    Reconnecting,
    FetchComplete,
    FetchFailed,
    Stopped,
}

impl LiveDiagnostics {
    fn valid(&self) -> bool {
        const MAX_JS_INTEGER: u64 = 9_007_199_254_740_991;
        self.events.len() <= 30
            && self.last_frame_at.is_none_or(|at| at <= MAX_JS_INTEGER)
            && self.events.iter().all(|event| event.at <= MAX_JS_INTEGER)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeletedTargetHistory {
    id: String,
    label: String,
    league: String,
    opportunities: Vec<OpportunitySummary>,
    batch_error: bool,
}

#[derive(Default)]
pub struct Sessions {
    targets: Vec<LiveSession>,
    deleted_targets: Vec<DeletedTargetHistory>,
    generation: u32,
    notice: Option<&'static str>,
}

pub struct EndedSession {
    pub id: String,
    pub resume_previous: bool,
    #[cfg(windows)]
    pub context: Option<u64>,
}

impl EndedSession {
    fn new(id: &str, _run: &RunningTarget, resume_previous: bool) -> Self {
        Self {
            id: id.into(),
            resume_previous,
            #[cfg(windows)]
            context: _run.context,
        }
    }
}

impl RunningTarget {
    pub fn snapshot_script(&self) -> String {
        let generation = self.generation;
        let receipt = self.batch_receipt;
        let committed = self.sync_revision.is_none();
        format!(
            "globalThis.superpoeLiveSession?.generation === {generation} ? globalThis.superpoeLiveSession.snapshot({receipt}, {committed}) : null"
        )
    }
}

pub struct SyncLaunch {
    pub previous: (u32, EndedSession),
    pub generation: u32,
    pub expression: String,
}

impl Sessions {
    pub fn create_target(
        &mut self,
        store: &LiveTargetStore,
        searches: &SearchStore,
        realm: Realm,
        args: &Value,
    ) {
        let Ok(_guard) = searches.writer.lock() else {
            self.notice = Some("target-save-failed");
            return;
        };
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
                session.label = target.label();
                session.target = target;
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
                source_status: Value::Null,
                diagnostics: None,
                running: None,
            });
        }
    }

    pub fn read_targets(&mut self, store: &LiveTargetStore, realm: Realm) {
        if let Ok((targets, deleted)) = store.read_with_deleted(realm) {
            self.refresh(targets);
            for session in &mut self.targets {
                match store.batches.archive(realm, &session.id) {
                    Ok(archive) => session.archive = archive,
                    Err(()) => session.batch_error = true,
                }
            }
            self.deleted_targets = deleted
                .into_iter()
                .filter_map(|(id, target)| {
                    let (opportunities, batch_error) = match store.batches.archive(realm, &id) {
                        Ok(archive) if archive.opportunities.is_empty() => return None,
                        Ok(archive) => (archive.opportunities, false),
                        Err(()) => (Vec::new(), true),
                    };
                    Some(DeletedTargetHistory {
                        id,
                        label: target.label,
                        league: target.league,
                        opportunities,
                        batch_error,
                    })
                })
                .collect();
        }
    }

    pub fn read_view(&mut self, store: &LiveTargetStore, searches: &SearchStore, realm: Realm) {
        self.read_targets(store, realm);
        let sources = searches.read_collection(realm).ok();
        for session in &mut self.targets {
            session.source_status = session.target.source_status(sources.as_deref());
        }
    }

    pub fn set_priority(&mut self, store: &LiveTargetStore, realm: Realm, args: &Value) {
        self.notice = command_id(args, realm)
            .zip(LivePriority::deserialize(&args["priority"]).ok())
            .and_then(|(id, priority)| store.set_priority(realm, id, priority).ok())
            .is_none()
            .then_some("target-priority-failed");
    }

    pub fn complete_target(
        &mut self,
        store: &LiveTargetStore,
        realm: Realm,
        args: &Value,
    ) -> Option<u32> {
        let id = command_id(args, realm).filter(|id| store.complete(realm, id).is_ok());
        self.notice = id.is_none().then_some("target-complete-failed");
        let id = id?;
        let session = self.targets.iter_mut().find(|session| session.id == id)?;
        session.target.completed = true;
        session.rows.clear();
        session.running.as_ref().map(|run| run.generation)
    }

    pub fn delete_target(
        &mut self,
        store: &LiveTargetStore,
        realm: Realm,
        args: &Value,
    ) -> Option<(u32, EndedSession)> {
        let id = command_id(args, realm).filter(|id| store.delete(realm, id).is_ok());
        self.notice = id.is_none().then_some("target-delete-failed");
        let id = id?;
        let ended = self.generation(id).and_then(|generation| {
            self.finish(generation, "paused")
                .map(|ended| (generation, ended))
        });
        self.targets.retain(|session| session.id != id);
        ended
    }

    pub fn sync_target(
        &mut self,
        store: &LiveTargetStore,
        searches: &SearchStore,
        routes: &Routes,
        page: Option<String>,
        args: &Value,
    ) -> Option<SyncLaunch> {
        self.notice = Some("target-sync-failed");
        let id = command_id(args, routes.realm)?;
        let revision = args["revision"].as_str()?;
        let session = self.targets.iter_mut().find(|session| session.id == id)?;
        let Some(running) = &session.running else {
            let target = store
                .commit_sync(searches, routes.realm, id, revision)
                .ok()?;
            session.label = target.label();
            session.target = target;
            session.rows.clear();
            session.phase = "paused";
            self.notice = Some("target-synced");
            return None;
        };
        if running.sync_revision.is_some() {
            self.notice = None;
            return None;
        }
        let page = page.filter(|page| page == &running.page)?;
        let target = store
            .prepare_sync(searches, routes.realm, id, revision)
            .ok()?;
        let generation = self.generation.wrapping_add(1);
        let expression = launch_expression(routes, &page, generation, &target, true)?;
        let batch_run_id = new_batch_run_id()?;
        let previous = session.running.take()?;
        let ended = EndedSession::new(id, &previous, false);
        self.generation = generation;
        // Keep the same active slot, and keep the old saved conditions until the new socket authenticates.
        session.running = Some(RunningTarget {
            _slot: previous._slot,
            generation,
            page,
            evaluating: false,
            batch_run_id,
            batch_receipt: 0,
            sync_revision: Some(revision.into()),
            #[cfg(windows)]
            context: None,
        });
        session.rows.clear();
        session.phase = "connecting";
        session.diagnostics = None;
        self.notice = None;
        Some(SyncLaunch {
            previous: (previous.generation, ended),
            generation,
            expression,
        })
    }

    pub fn state(&self, realm: Realm) -> Value {
        let targets: Vec<_> = self
            .targets
            .iter()
            .map(|session| {
                let phase = if session.target.completed { "completed" } else { session.phase };
                let (phase, rate_limit) = reported_status(phase);
                let rows: Vec<_> = session.rows.iter().map(|listing| {
                    let batch = session.running.as_ref().and_then(|run| session.archive.batch_for_listing(&run.batch_run_id, &listing.id));
                    LiveListing { listing, batch_id: batch.map(|(id, _)| id), detected_at: batch.map(|(_, detected_at)| detected_at) }
                }).collect();
                json!({ "id": session.id, "label": session.label, "league": session.target.league,
                "phase": phase, "priority": session.target.priority, "rateLimit": rate_limit, "rows": rows,
                "diagnostics": session.diagnostics,
                "source": session.source_status, "syncing": session.running.as_ref().is_some_and(|run| run.sync_revision.is_some()),
                "historyLeague": session.target.history_league(),
                "batches": session.archive.batches, "opportunities": session.archive.opportunities, "batchError": session.batch_error })
            })
            .collect();
        json!({ "realm": realm, "targets": targets, "deletedTargets": self.deleted_targets, "notice": self.notice })
    }

    pub fn begin(
        &mut self,
        id: &str,
        page: Option<String>,
        routes: &Routes,
        store: &LiveTargetStore,
    ) -> Option<(u32, String)> {
        self.notice = None;
        let session = self.targets.iter_mut().find(|session| {
            session.id == id && !session.target.completed && session.running.is_none()
        })?;
        let generation = self.generation.wrapping_add(1);
        let Some(page) = page else {
            session.phase = "page-unavailable";
            return None;
        };
        let Some(expression) = expression(routes, &page, generation, &session.target) else {
            session.phase = "invalid-search";
            return None;
        };
        let Some(batch_run_id) = new_batch_run_id() else {
            session.batch_error = true;
            return None;
        };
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
            batch_run_id,
            batch_receipt: 0,
            sync_revision: None,
            #[cfg(windows)]
            context: None,
        });
        session.phase = "connecting";
        session.rows.clear();
        session.diagnostics = None;
        Some((generation, expression))
    }

    pub fn resume_after_sync(
        &mut self,
        id: &str,
        page: Option<String>,
        routes: &Routes,
        store: &LiveTargetStore,
    ) -> Option<(u32, String)> {
        let started = self.begin(id, page, routes, store);
        self.notice = Some("target-sync-failed");
        started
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

    pub fn receive_snapshot(
        &mut self,
        generation: u32,
        value: &Value,
        realm: Realm,
        store: &LiveTargetStore,
        searches: &SearchStore,
    ) -> Option<(&'static str, bool)> {
        let session = self.session_mut(generation)?;
        let run = session.running.as_mut()?;
        if let Some(revision) = &run.sync_revision {
            if value["phase"] != "connected" {
                let (phase, _) = snapshot(value);
                return Some((
                    if phase == "reconnecting" {
                        "connection-failed"
                    } else {
                        phase
                    },
                    false,
                ));
            }
            let Ok(target) = store.commit_sync(searches, realm, &session.id, revision) else {
                return Some(("connection-failed", false));
            };
            run.sync_revision = None;
            session.target = target;
            session.label = session.target.label();
            session.source_status = Value::Null;
            self.notice = Some("target-synced");
        }
        self.update(generation, value, realm, store)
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
        if let Ok(diagnostics) =
            serde_json::from_value::<LiveDiagnostics>(value["diagnostics"].clone())
            && diagnostics.valid()
        {
            changed |= session.diagnostics.as_ref() != Some(&diagnostics);
            session.diagnostics = Some(diagnostics);
        }
        if !value["batch"].is_null() {
            let run = session.running.as_mut()?;
            let result = BatchUpdate::deserialize(&value["batch"])
                .ok()
                .filter(|update| Some(update.receipt) == run.batch_receipt.checked_add(1))
                .ok_or(())
                .and_then(|update| {
                    let receipt = update.receipt;
                    let archive = store.batches.record(
                        realm,
                        &session.id,
                        &run.batch_run_id,
                        &session.target.league,
                        update,
                    )?;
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
        let run = session.running.take()?;
        if let Some(diagnostics) = session.diagnostics.as_mut() {
            diagnostics.transport = LiveTransport::Closed;
            if matches!(phase, "paused" | "completed") {
                diagnostics.authentication = LiveAuthentication::Unknown;
            }
        }
        let syncing = run.sync_revision.is_some();
        let resume_previous = syncing
            && matches!(
                phase,
                "connection-failed" | "invalid-search" | "fetch-failed"
            );
        session.phase = phase;
        let ended = EndedSession::new(&session.id, &run, resume_previous);
        if syncing && !matches!(phase, "paused" | "completed") {
            self.notice = Some("target-sync-failed");
        }
        Some(ended)
    }
}

fn new_batch_run_id() -> Option<String> {
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).ok()?;
    Some(random.iter().map(|byte| format!("{byte:02x}")).collect())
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
    launch_expression(routes, page, generation, target, false)
}

fn launch_expression(
    routes: &Routes,
    page: &str,
    generation: u32,
    target: &LiveTarget,
    sync_trial: bool,
) -> Option<String> {
    if !routes.in_market(page) || !target.belongs_to(routes.realm) {
        return None;
    }
    let path = Url::parse(page).ok()?;
    let input = json!({"origin":routes.origin(), "pagePath":path.path(), "generation":generation,
        "league":target.league, "body":target.body, "searchPath":routes.search_path(&target.league),
        "fetchPrefix":routes.fetch_prefix(), "livePrefix":routes.live_prefix(&target.league), "syncTrial":sync_trial});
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
    fn connection_diagnostics_accept_only_bounded_known_events() {
        let valid = json!({"transport":"open", "authentication":"authenticated", "frameCount":3,
            "lastFrameAt":123, "events":[{"code":"authenticated", "at":122}]});
        assert!(
            serde_json::from_value::<LiveDiagnostics>(valid.clone())
                .is_ok_and(|value| value.valid())
        );
        let mut secret = valid.clone();
        secret["events"][0]["payload"] = json!("sensitive");
        assert!(serde_json::from_value::<LiveDiagnostics>(secret).is_err());
        let mut unknown = valid.clone();
        unknown["events"][0]["code"] = json!("unexpected");
        assert!(serde_json::from_value::<LiveDiagnostics>(unknown).is_err());
        let mut too_many = valid.clone();
        too_many["events"] = json!(vec![json!({"code":"open", "at":1}); 31]);
        assert!(
            serde_json::from_value::<LiveDiagnostics>(too_many).is_ok_and(|value| !value.valid())
        );
        let mut too_large = valid;
        too_large["lastFrameAt"] = json!(9_007_199_254_740_992u64);
        assert!(
            serde_json::from_value::<LiveDiagnostics>(too_large).is_ok_and(|value| !value.valid())
        );
    }

    #[test]
    fn explicit_sync_rolls_back_a_failed_connection_and_commits_an_authenticated_one() {
        let root = tempfile::tempdir().unwrap();
        let profile = Arc::new(Profile::new(root.path()));
        let search_root = root.path().join("market-searches");
        let store = LiveTargetStore::new(profile.clone(), search_root.join("live-targets"));
        let searches = SearchStore::with_profile(search_root.clone(), profile);
        let realm = Realm::Global;
        let saved = |league, id, name| {
            serde_json::from_value::<crate::market_search::SavedSearch>(json!({
            "schemaVersion":1, "realm":realm, "league":league, "id":id, "body":{"query":{"name":name}},
        })).unwrap()
        };
        let original = saved("Original League", "original", "Original target");
        let replacement = saved("New League", "replacement", "Updated target");
        searches.save(&original, realm).unwrap();
        searches
            .save(&saved("Other League", "original", "Other target"), realm)
            .unwrap();
        let id = store.create(realm, original.clone()).unwrap().id();
        store.set_priority(realm, &id, LivePriority::High).unwrap();
        let mut sessions = Sessions::default();
        sessions.read_view(&store, &searches, realm);
        let routes = Routes::new(realm, None);
        let page = Some(routes.result_url("New League", "replacement").to_string());
        let (old, _) = sessions.begin(&id, page.clone(), &routes, &store).unwrap();
        let snapshot = |query, listing| {
            let row = json!({"id":listing, "name":"Verified", "amount":1, "currency":"exalted"});
            json!({"phase":"connected", "rows":[row], "batch":{
                "receipt":1, "sequence":1, "queryId":query, "listingIds":[listing], "listings":[row]
            }})
        };
        let mut first = snapshot("old-query", "old-listing");
        first["diagnostics"] = json!({"transport":"open", "authentication":"authenticated", "frameCount":3,
            "lastFrameAt":123, "events":[{"code":"authenticated", "at":122}]});
        sessions.update(old, &first, realm, &store).unwrap();
        assert_eq!(
            sessions.state(realm)["targets"][0]["diagnostics"],
            first["diagnostics"]
        );
        first["batch"] = Value::Null;
        first["diagnostics"]["events"][0]["payload"] = json!("sensitive");
        sessions.update(old, &first, realm, &store).unwrap();
        assert!(
            sessions.state(realm)["targets"][0]["diagnostics"]["events"][0]["payload"].is_null()
        );
        let old_opportunity = sessions.state(realm)["targets"][0]["opportunities"][0]["id"].clone();
        let batch = search_root
            .join("live-batches/global")
            .join(format!("{id}.json"));
        let mut legacy: Value = serde_json::from_slice(&std::fs::read(&batch).unwrap()).unwrap();
        legacy["batches"][0]
            .as_object_mut()
            .unwrap()
            .remove("league");
        std::fs::write(&batch, serde_json::to_vec(&legacy).unwrap()).unwrap();

        let search_args = json!({"realm":realm, "league":original.league, "id":original.id, "revision":original.revision()});
        searches
            .save_current_page(
                realm,
                "New League",
                "replacement",
                Some(&replacement),
                Some(&search_args),
            )
            .unwrap();
        sessions.read_view(&store, &searches, realm);
        let state = sessions.state(realm);
        assert_eq!(state["targets"][0]["league"], "Original League");
        assert_eq!(state["targets"][0]["source"]["league"], "New League");
        let args = json!({"realm":realm, "targetId":id, "revision":state["targets"][0]["source"]["revision"]});
        let profile_path = root.path().join("build-library.v1.json");
        let before = std::fs::read(&profile_path).unwrap();
        assert!(
            sessions
                .sync_target(
                    &store,
                    &searches,
                    &routes,
                    page.clone(),
                    &json!({"realm":realm,"targetId":id,"revision":"stale"})
                )
                .is_none()
        );
        assert_eq!(sessions.generation(&id), Some(old));

        let trial = sessions
            .sync_target(&store, &searches, &routes, page.clone(), &args)
            .unwrap();
        assert_eq!(trial.previous.0, old);
        assert!(trial.expression.contains("Updated target"));
        assert!(
            sessions
                .update(old, &snapshot("old-query", "late"), realm, &store)
                .is_none()
        );
        let phase = sessions
            .receive_snapshot(
                trial.generation,
                &json!({"phase":"rate-limited-search"}),
                realm,
                &store,
                &searches,
            )
            .unwrap()
            .0;
        assert!(
            !sessions
                .finish(trial.generation, phase)
                .unwrap()
                .resume_previous
        );
        assert_eq!(std::fs::read(&profile_path).unwrap(), before);

        sessions.begin(&id, page.clone(), &routes, &store).unwrap();
        let trial = sessions
            .sync_target(&store, &searches, &routes, page.clone(), &args)
            .unwrap();
        assert!(
            sessions
                .finish(trial.generation, "invalid-search")
                .unwrap()
                .resume_previous
        );
        let (_, retry) = sessions
            .resume_after_sync(&id, page.clone(), &routes, &store)
            .unwrap();
        assert!(retry.contains("Original target"));
        assert_eq!(std::fs::read(&profile_path).unwrap(), before);

        let trial = sessions
            .sync_target(&store, &searches, &routes, page, &args)
            .unwrap();
        assert_eq!(std::fs::read(&profile_path).unwrap(), before);
        sessions
            .receive_snapshot(
                trial.generation,
                &snapshot("new-query", "new-listing"),
                realm,
                &store,
                &searches,
            )
            .unwrap();
        let mut cold = Sessions::default();
        cold.read_view(&store, &searches, realm);
        let state = cold.state(realm);
        assert_eq!(state["targets"][0]["id"], id);
        assert_eq!(state["targets"][0]["league"], "New League");
        assert_eq!(state["targets"][0]["priority"], "high");
        assert_eq!(state["targets"][0]["phase"], "paused");
        assert_eq!(
            state["targets"][0]["opportunities"][0]["league"],
            "New League"
        );
        assert!(state["targets"][0]["source"].is_null());
        let visit_args = json!({"targetId":id, "opportunityId":old_opportunity});
        let visit =
            crate::market_visit::Visit::prepare(&store, &routes, "/trade2", &visit_args).unwrap();
        assert!(
            visit.expression.contains("Original League") && visit.expression.contains("old-query")
        );
    }

    #[test]
    fn deleting_an_active_target_releases_its_slot_but_keeps_read_only_history() {
        let root = tempfile::tempdir().unwrap();
        let store = LiveTargetStore::new(
            Arc::new(Profile::new(root.path())),
            root.path().join("legacy"),
        );
        let realm = Realm::Global;
        let search = serde_json::from_value(json!({"schemaVersion":1, "realm":realm,
            "league":"Fixture", "id":"original", "body":{"query":{"name":"Fixture target"}}}))
        .unwrap();
        let id = store.create(realm, search).unwrap().id();
        let mut sessions = Sessions::default();
        sessions.read_targets(&store, realm);
        let routes = Routes::new(realm, None);
        let page = Some(routes.result_url("Fixture", "original").to_string());
        let (generation, _) = sessions.begin(&id, page.clone(), &routes, &store).unwrap();
        let other_slots = (0..4)
            .map(|_| store.try_activate().unwrap())
            .collect::<Vec<_>>();
        let row = json!({"id":"existing", "name":"Verified", "amount":1, "currency":"exalted"});
        let snapshot = json!({"phase":"connected", "rows":[row], "batch":{
            "receipt":1, "sequence":1, "queryId":"original", "listingIds":["existing"], "listings":[row]
        }});
        sessions
            .update(generation, &snapshot, realm, &store)
            .unwrap();
        let history = sessions.state(realm)["targets"][0]["opportunities"].clone();
        let args = json!({"realm":realm, "targetId":id});
        let path = root.path().join("build-library.v1.json");
        let original = std::fs::read(&path).unwrap();
        assert!(
            sessions
                .delete_target(&store, realm, &json!({"realm":"cn", "targetId":id}))
                .is_none()
        );
        assert_eq!(std::fs::read(&path).unwrap(), original);
        // Simulate an inaccessible profile. The in-flight run still owns its slot.
        let held = path.with_extension("held");
        std::fs::rename(&path, &held).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(sessions.delete_target(&store, realm, &args).is_none());
        assert_eq!(sessions.state(realm)["notice"], "target-delete-failed");
        assert_eq!(sessions.generation(&id), Some(generation));
        assert!(store.try_activate().is_none());
        std::fs::remove_dir(&path).unwrap();
        std::fs::rename(held, &path).unwrap();

        assert_eq!(
            sessions.delete_target(&store, realm, &args).unwrap().0,
            generation
        );
        let freed = store.try_activate().unwrap();
        assert!(store.try_activate().is_none());
        drop((freed, other_slots));
        assert!(sessions.begin(&id, page, &routes, &store).is_none());
        assert!(
            sessions
                .update(generation, &snapshot, realm, &store)
                .is_none()
        );
        let mut cold = Sessions::default();
        cold.read_targets(&store, realm);
        let state = cold.state(realm);
        assert_eq!(state["targets"], json!([]));
        assert_eq!(state["deletedTargets"][0]["id"], id);
        assert_eq!(state["deletedTargets"][0]["opportunities"], history);
        let visit = json!({"targetId":id, "opportunityId":history[0]["id"]});
        assert!(crate::market_visit::Visit::prepare(&store, &routes, "/trade2", &visit).is_err());
    }

    #[test]
    fn completing_a_legacy_target_commits_first_and_keeps_its_history_with_the_same_id() {
        let root = tempfile::tempdir().unwrap();
        let legacy = root.path().join("legacy");
        let profile = Arc::new(Profile::new(root.path()));
        let store = LiveTargetStore::new(profile, legacy.clone());
        let realm = Realm::Global;
        let search = serde_json::from_value(json!({"schemaVersion":1, "realm":realm,
            "league":"Fixture", "id":"old-code", "body":{"query":{"name":"Legacy"}}}))
        .unwrap();
        SearchStore::new(legacy.clone())
            .save(&search, realm)
            .unwrap();
        let legacy_file = legacy.join("global.json");
        let legacy_bytes = std::fs::read(&legacy_file).unwrap();
        let id = store.read(realm).unwrap()[0].id();
        let mut sessions = Sessions::default();
        sessions.read_targets(&store, realm);
        let routes = Routes::new(realm, None);
        let page = Some(routes.result_url("Fixture", "old-code").to_string());
        let (generation, _) = sessions.begin(&id, page.clone(), &routes, &store).unwrap();
        let args = json!({"realm":realm, "targetId":id});
        let row = json!({"id":"existing", "name":"Verified", "amount":1, "currency":"exalted"});
        let snapshot = json!({"phase":"connected", "rows":[row], "batch":{
            "receipt":1, "sequence":1, "queryId":"old-code", "listingIds":["existing"], "listings":[row]
        }});
        sessions
            .update(generation, &snapshot, realm, &store)
            .unwrap();
        let archive = sessions.state(realm)["targets"][0]["opportunities"].clone();
        let batch_file = legacy
            .with_file_name("live-batches")
            .join("global")
            .join(format!("{id}.json"));
        let batch_bytes = std::fs::read(&batch_file).unwrap();

        let profile_path = root.path().join("build-library.v1.json");
        assert!(
            sessions
                .complete_target(&store, realm, &json!({"realm":"cn", "targetId":id}))
                .is_none()
        );
        assert!(!profile_path.exists());
        std::fs::create_dir(&profile_path).unwrap();
        assert!(sessions.complete_target(&store, realm, &args).is_none());
        assert_eq!(sessions.state(realm)["notice"], "target-complete-failed");
        assert_eq!(sessions.generation(&id), Some(generation));
        assert_eq!(sessions.state(realm)["targets"][0]["phase"], "connected");
        std::fs::remove_dir(&profile_path).unwrap();

        assert_eq!(
            sessions.complete_target(&store, realm, &args),
            Some(generation)
        );
        assert!(sessions.finish(generation, "completed").is_some());
        assert!(
            sessions
                .update(generation, &snapshot, realm, &store)
                .is_none()
        );
        assert!(sessions.begin(&id, page.clone(), &routes, &store).is_none());
        let completed = sessions.state(realm);
        assert_eq!(completed["targets"][0]["phase"], "completed");
        assert_eq!(completed["targets"][0]["opportunities"], archive);
        let bytes = std::fs::read(&profile_path).unwrap();
        store.complete(realm, &id).unwrap();
        assert_eq!(std::fs::read(&profile_path).unwrap(), bytes);

        let new_id = store.create(realm, search.clone()).unwrap().id();
        assert_ne!(new_id, id);
        assert_eq!(store.create(realm, search).unwrap().id(), new_id);
        let mut cold = Sessions::default();
        cold.read_targets(&store, realm);
        assert_eq!(cold.state(realm)["targets"][0], completed["targets"][0]);
        assert_eq!(cold.state(realm)["targets"][1]["phase"], "paused");
        assert_eq!(cold.state(realm)["targets"][1]["opportunities"], json!([]));
        assert!(cold.begin(&new_id, page, &routes, &store).is_some());
        assert_eq!(std::fs::read(batch_file).unwrap(), batch_bytes);
        assert_eq!(std::fs::read(legacy_file).unwrap(), legacy_bytes);
    }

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
