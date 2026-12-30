//! Persistent campaign stopwatch. Only known story area IDs can advance a run.
use crate::{bind, library};
use nsh_engine::{HostCall, HostChannel};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_STORE_BYTES: u64 = 4 * 1024 * 1024;
const SEGMENTS: usize = 7; // Index zero records time before the first known chapter.
pub const COMMANDS: [&str; 3] = [
    "campaignTimer.read",
    "campaignTimer.action",
    "campaignTimer.completedRuns",
];
const STORE: &str = "campaign-timer-v1.json";

#[cfg(test)]
mod headless;

pub struct Request(Action, u64, HostCall);

impl Request {
    pub fn apply(self, timer: &Mutex<CampaignTimer>, tracking_enabled: bool) {
        let Self(action, pressed, call) = self;
        if !tracking_enabled && matches!(action, Action::Start | Action::Resume) {
            return call.reject("Enable campaign tracking before starting the timer");
        }
        let mut timer = timer.lock().unwrap_or_else(|error| error.into_inner());
        call.reply(timer.apply(action, pressed).map(|()| timer.snapshot(now_ms())));
    }

    pub fn unavailable(self) {
        self.2.reject("Campaign timer is unavailable");
    }
}

pub fn register(
    host: &HostChannel,
    profile: &Path,
    enqueue: impl Fn(Request) + Send + Sync + 'static,
) -> Arc<Mutex<CampaignTimer>> {
    let timer = Arc::new(Mutex::new(CampaignTimer::open(profile.join(STORE))));
    let snapshot = timer.clone();
    host.handle(COMMANDS[0], move |call| {
        let timer = snapshot.lock().unwrap_or_else(|error| error.into_inner());
        call.resolve(timer.snapshot(now_ms()));
    });
    host.handle(COMMANDS[1], move |mut call| {
        let Ok((action, delay)) = crate::campaign_log::timer_input(call.take_data()) else {
            return call.reject("Invalid campaign timer action");
        };
        enqueue(Request(action, now_ms().saturating_sub(delay), call));
    });
    let completed = timer.clone();
    bind(host, COMMANDS[2], move |_| {
        completed
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .completed_runs()
    });
    timer
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn campaign_area_index(world_areas: &str) -> HashMap<String, Option<usize>> {
    world_areas
        .split("worldAreas[\"")
        .skip(1)
        .filter_map(|entry| {
            let (id, fields) = entry.split_once("\"] = {")?;
            let (prefix, kind) = id.split_once('_')?;
            let segment = match prefix {
                "G1" => 1,
                "G2" => 2,
                "G3" => 3,
                "G4" => 4,
                "G5" => 5,
                "G6" => 6,
                _ => return None,
            };
            let non_story = kind.eq_ignore_ascii_case("WorldMap")
                || fields
                    .lines()
                    .any(|line| matches!(line.trim(), "isMap = true," | "isHideout = true,"));
            Some((id.to_owned(), (!non_story).then_some(segment)))
        })
        .collect()
}

fn chapter(area: &str) -> Option<usize> {
    static AREAS: OnceLock<HashMap<String, Option<usize>>> = OnceLock::new();
    AREAS
        .get_or_init(|| {
            campaign_area_index(include_str!("../../../public/pob-lua/Data/WorldAreas.lua"))
        })
        .get(area)
        .copied()
        .flatten()
}

#[derive(Clone, Deserialize, Serialize)]
struct Run {
    started_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    completed_at: Option<u64>,
    active_since: Option<u64>,
    current: usize,
    elapsed: [Option<u64>; SEGMENTS],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    legacy_interlude_ms: Option<u64>,
}

impl Run {
    fn elapsed_at(&self, now: u64) -> [Option<u64>; SEGMENTS] {
        let mut elapsed = self.elapsed;
        if let Some(since) = self.active_since {
            let current = elapsed[self.current].get_or_insert(0);
            *current = current.saturating_add(now.saturating_sub(since));
        }
        elapsed
    }

    fn checkpoint(&mut self, now: u64) {
        self.elapsed = self.elapsed_at(now);
        if self.active_since.is_some() {
            self.active_since = Some(now);
        }
    }
}

fn total_elapsed(elapsed: &[Option<u64>; SEGMENTS], legacy_interlude_ms: Option<u64>) -> u64 {
    elapsed
        .iter()
        .flatten()
        .copied()
        .fold(legacy_interlude_ms.unwrap_or(0), u64::saturating_add)
}

#[derive(Clone, Deserialize, Serialize)]
struct Store {
    version: u8,
    active: Option<Run>,
    completed: Vec<Run>,
    show_completed: bool,
}

#[derive(Deserialize)]
struct LegacyRun {
    started_at: u64,
    active_since: Option<u64>,
    current: usize,
    elapsed: [Option<u64>; 6],
}

#[derive(Deserialize)]
struct LegacyStore {
    version: u8,
    active: Option<LegacyRun>,
    completed: Vec<LegacyRun>,
    show_completed: bool,
}

impl LegacyRun {
    fn migrate(self) -> Run {
        let mut elapsed = [None; SEGMENTS];
        elapsed[..5].copy_from_slice(&self.elapsed[..5]);
        Run {
            started_at: self.started_at,
            completed_at: None,
            active_since: self.active_since,
            current: if self.current < 5 { self.current } else { 0 },
            elapsed,
            legacy_interlude_ms: self.elapsed[5],
        }
    }
}

fn migrate_legacy(legacy: LegacyStore) -> Result<Store, String> {
    if legacy.version != 1
        || legacy
            .active
            .iter()
            .chain(&legacy.completed)
            .any(|run| run.current >= 6)
        || legacy
            .completed
            .iter()
            .any(|run| run.active_since.is_some())
    {
        return Err("Invalid campaign timer records".into());
    }
    let mut completed: Vec<_> = legacy
        .completed
        .into_iter()
        .map(LegacyRun::migrate)
        .collect();
    let mut show_completed = legacy.show_completed;
    let active = match legacy.active {
        Some(run) if run.current == 5 => {
            let mut run = run.migrate();
            run.active_since = None;
            completed.push(run);
            show_completed = false;
            None
        }
        Some(run) => Some(run.migrate()),
        None => None,
    };
    Ok(Store {
        version: 2,
        active,
        completed,
        show_completed,
    })
}

pub struct CampaignTimer {
    path: PathBuf,
    store: Result<Store, String>,
    observed_chapter: usize,
    warning: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Start,
    Pause,
    Resume,
    Complete,
    Reset,
}

impl CampaignTimer {
    pub fn open(path: PathBuf) -> Self {
        let store = (|| {
            if !path.try_exists().map_err(|error| error.to_string())? {
                return Ok(Store {
                    version: 2,
                    active: None,
                    completed: Vec::new(),
                    show_completed: false,
                });
            }
            let raw = library::read_text(&path, MAX_STORE_BYTES)?;
            let document: Value = serde_json::from_str(&raw).map_err(|error| error.to_string())?;
            let store: Store = match document.get("version").and_then(Value::as_u64) {
                Some(1) => {
                    let legacy: LegacyStore =
                        serde_json::from_value(document).map_err(|error| error.to_string())?;
                    let migrated = migrate_legacy(legacy)?;
                    let bytes = serde_json::to_vec(&migrated).map_err(|error| error.to_string())?;
                    if bytes.len() as u64 > MAX_STORE_BYTES {
                        return Err("Campaign timer history exceeds the supported size".into());
                    }
                    library::write_atomic(&path, &bytes)
                        .map_err(|error| format!("Could not migrate campaign timer: {error}"))?;
                    migrated
                }
                Some(2) => serde_json::from_value(document).map_err(|error| error.to_string())?,
                _ => return Err("Invalid campaign timer records".into()),
            };
            if store
                .active
                .iter()
                .chain(&store.completed)
                .any(|run| run.current >= SEGMENTS)
                || store.completed.iter().any(|run| run.active_since.is_some())
            {
                return Err("Invalid campaign timer records".into());
            }
            Ok(store)
        })();
        Self {
            path,
            store,
            observed_chapter: 0,
            warning: None,
        }
    }

    pub fn forget_area(&mut self) {
        self.observed_chapter = 0;
    }

    pub fn area_entered(&mut self, area: &str, now: u64) {
        let Some(chapter) = chapter(area) else { return };
        self.observed_chapter = chapter;
        let Ok(store) = &self.store else { return };
        if !store
            .active
            .as_ref()
            .is_some_and(|run| chapter > run.current)
        {
            return;
        }
        let mut next = store.clone();
        if let Some(run) = next.active.as_mut() {
            run.checkpoint(now);
            run.current = chapter;
            run.elapsed[chapter].get_or_insert(0);
        }
        self.warning = self.save(next).err();
    }

    pub fn apply(&mut self, action: Action, now: u64) -> Result<(), String> {
        if matches!(action, Action::Pause) && self.store.is_err() {
            return Ok(());
        }
        let mut next = self.store.as_ref().map_err(Clone::clone)?.clone();
        match action {
            Action::Start if next.active.is_none() => {
                let mut elapsed = [None; SEGMENTS];
                elapsed[self.observed_chapter] = Some(0);
                next.active = Some(Run {
                    started_at: now,
                    completed_at: None,
                    active_since: Some(now),
                    current: self.observed_chapter,
                    elapsed,
                    legacy_interlude_ms: None,
                });
                next.show_completed = false;
            }
            Action::Pause => {
                let Some(run) = next
                    .active
                    .as_mut()
                    .filter(|run| run.active_since.is_some())
                else {
                    return Ok(());
                };
                run.checkpoint(now);
                run.active_since = None;
            }
            Action::Resume => {
                let Some(run) = next
                    .active
                    .as_mut()
                    .filter(|run| run.active_since.is_none())
                else {
                    return Ok(());
                };
                run.active_since = Some(now);
            }
            Action::Complete => {
                let Some(mut run) = next.active.take() else {
                    return Ok(());
                };
                run.checkpoint(now);
                run.active_since = None;
                run.completed_at = Some(now);
                next.completed.push(run);
                next.show_completed = true;
            }
            Action::Reset => {
                next.active = None;
                next.show_completed = false;
            }
            Action::Start => return Ok(()),
        }
        self.save(next)?;
        self.warning = None;
        Ok(())
    }

    fn save(&mut self, next: Store) -> Result<(), String> {
        let result = (|| {
            let bytes = serde_json::to_vec(&next)?;
            if bytes.len() as u64 > MAX_STORE_BYTES {
                return Err(io::Error::other(
                    "Campaign timer history exceeds the supported size",
                ));
            }
            library::write_atomic(&self.path, &bytes)
        })();
        result.map_err(|error| format!("Could not save campaign timer: {error}"))?;
        self.store = Ok(next);
        Ok(())
    }

    pub fn completed_runs(&self) -> Result<Value, String> {
        let store = self.store.as_ref().map_err(Clone::clone)?;
        let runs: Vec<_> = store.completed.iter().enumerate().rev().map(|(index, run)| {
            json!({ "id": index + 1, "status": "completed", "totalElapsedMs": total_elapsed(&run.elapsed, run.legacy_interlude_ms),
                "startedAt": run.started_at, "completedAt": run.completed_at,
                "segments": &run.elapsed[1..], "legacyInterludeMs": run.legacy_interlude_ms })
        }).collect();
        Ok(json!(runs))
    }

    pub fn snapshot(&self, now: u64) -> Value {
        let Ok(store) = &self.store else {
            return json!({"phase":"unavailable", "error":self.store.as_ref().err(), "chapter":0, "seconds":0, "segments":[null,null,null,null,null,null]});
        };
        let phase = match &store.active {
            Some(run) if run.active_since.is_some() => "running",
            Some(_) => "paused",
            None if store.show_completed => "finished",
            None => "idle",
        };
        let run = store.active.as_ref().or_else(|| {
            if store.show_completed {
                store.completed.last()
            } else {
                None
            }
        });
        let elapsed = run.map_or([None; SEGMENTS], |run| run.elapsed_at(now));
        let total = total_elapsed(&elapsed, run.and_then(|run| run.legacy_interlude_ms));
        json!({"phase":phase, "chapter":run.map_or(self.observed_chapter, |run| run.current), "seconds":total / 1000,
            "segments":elapsed[1..].iter().map(|value| value.map(|ms| ms / 1000)).collect::<Vec<_>>(), "error":self.warning})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_six_chapter_areas_exclude_legacy_maps_and_unknown_areas() {
        for (id, expected) in [
            ("G1_town", 1),
            ("G2_town", 2),
            ("G3_town", 3),
            ("G4_town", 4),
            ("G5_town", 5),
            ("G6_town", 6),
        ] {
            assert_eq!(chapter(id), Some(expected), "{id}");
        }
        for id in [
            "P1_Town",
            "P2_Town",
            "P3_Town",
            "G4_unknown",
            "G1_WorldMap",
            "G4_WorldMap",
            "G5_WorldMap",
            "G6_WorldMap",
            "MapSavanna",
        ] {
            assert_eq!(chapter(id), None, "{id}");
        }
        let areas = campaign_area_index(
            r#"
worldAreas["G5_1"] = {
    isMap = true,
}
worldAreas["G6_1"] = {
    isHideout = true,
}
worldAreas["G6_2"] = {
    isMap = false,
    isHideout = false,
}
"#,
        );
        assert_eq!(areas.get("G5_1"), Some(&None));
        assert_eq!(areas.get("G6_1"), Some(&None));
        assert_eq!(areas.get("G6_2"), Some(&Some(6)));
    }

    #[test]
    fn completed_runs_keep_millisecond_splits_and_exclude_current_run() -> Result<(), String> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE);
        let mut timer = CampaignTimer::open(path.clone());
        timer.apply(Action::Start, 1000)?;
        timer.area_entered("G1_town", 1250);
        timer.area_entered("G3_town", 2500);
        timer.apply(Action::Complete, 2500)?;
        timer.area_entered("G1_town", 3000);
        timer.apply(Action::Start, 3000)?;
        timer.apply(Action::Pause, 4001)?;
        timer.apply(Action::Complete, 4850)?;
        timer.apply(Action::Start, 5000)?;
        timer.apply(Action::Pause, 5500)?;
        assert_eq!(
            CampaignTimer::open(path).completed_runs()?,
            json!([
                {"id": 2, "status": "completed", "startedAt": 3000, "completedAt": 4850, "totalElapsedMs": 1001, "segments": [1001, null, null, null, null, null], "legacyInterludeMs": null},
                {"id": 1, "status": "completed", "startedAt": 1000, "completedAt": 2500, "totalElapsedMs": 1500, "segments": [1250, null, 0, null, null, null], "legacyInterludeMs": null}
            ])
        );
        Ok(())
    }

    #[test]
    fn chapters_are_ordered_and_timer_recovers_from_disk() -> Result<(), Box<dyn std::error::Error>>
    {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join(STORE);
        let mut timer = CampaignTimer::open(path.clone());
        timer.area_entered("G2_town", 1000);
        timer.apply(Action::Start, 1000)?;
        timer.area_entered("G4_unknown", 2000);
        timer.area_entered("MapSavanna", 2500);
        timer.area_entered("G1_town", 3000);
        assert_eq!(timer.snapshot(3000)["chapter"], 2);
        timer.area_entered("G3_14", 4000);
        timer.apply(Action::Pause, 6000)?;
        let mut timer = CampaignTimer::open(path.clone());
        assert_eq!(
            timer.snapshot(10_000)["segments"],
            json!([null, 3, 2, null, null, null])
        );
        timer.apply(Action::Resume, 10_000)?;
        let mut timer = CampaignTimer::open(path.clone());
        assert_eq!(timer.snapshot(14_000)["seconds"], 9);
        timer.area_entered("P1_Town", 14_000);
        assert_eq!(timer.snapshot(14_000)["chapter"], 3);
        timer.area_entered("G5_town", 14_000);
        timer.area_entered("G6_town", 15_000);
        timer.apply(Action::Complete, 17_000)?;
        let mut timer = CampaignTimer::open(path.clone());
        assert_eq!(timer.snapshot(90_000)["phase"], "finished");
        assert_eq!(
            timer.snapshot(90_000)["segments"],
            json!([null, 3, 6, null, 1, 2])
        );
        timer.apply(Action::Reset, 90_000)?;
        let store: Store = serde_json::from_str(&library::read_text(&path, MAX_STORE_BYTES)?)?;
        assert_eq!(store.completed.len(), 1);
        assert_eq!(timer.snapshot(90_000)["phase"], "idle");
        Ok(())
    }

    #[test]
    fn legacy_interlude_is_preserved_but_never_resumed_as_act_five()
    -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join(STORE);
        std::fs::write(
            &path,
            serde_json::to_vec(&json!({"version": 1,
            "active": {"started_at": 1000, "active_since": 3000, "current": 5,
                "elapsed": [null, 1000, 2000, null, null, 3000]},
            "completed": [], "show_completed": false}))?,
        )?;
        let timer = CampaignTimer::open(path.clone());
        assert_eq!(timer.snapshot(90_000)["phase"], "idle");
        assert_eq!(
            timer.completed_runs()?,
            json!([{"id": 1, "status": "completed", "startedAt": 1000, "completedAt": null, "totalElapsedMs": 6000,
            "segments": [1000, 2000, null, null, null, null], "legacyInterludeMs": 3000}])
        );
        let saved: Value = serde_json::from_slice(&std::fs::read(path)?)?;
        assert_eq!(saved["version"], 2);
        assert!(saved["active"].is_null());
        Ok(())
    }

    #[test]
    fn legacy_active_fourth_chapter_can_reach_fifth_and_sixth()
    -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join(STORE);
        std::fs::write(
            &path,
            serde_json::to_vec(&json!({"version": 1,
            "active": {"started_at": 1000, "active_since": null, "current": 4,
                "elapsed": [null, 500, 500, 500, 1500, null]},
            "completed": [], "show_completed": false}))?,
        )?;
        let mut timer = CampaignTimer::open(path.clone());
        assert_eq!(timer.snapshot(13000)["phase"], "paused");
        timer.apply(Action::Resume, 13000)?;
        timer.area_entered("G5_town", 14000);
        timer.area_entered("G6_town", 17000);
        timer.apply(Action::Complete, 21000)?;
        assert_eq!(
            timer.completed_runs()?,
            json!([{"id": 1, "status": "completed", "startedAt": 1000, "completedAt": 21000, "totalElapsedMs": 11000,
            "segments": [500, 500, 500, 2500, 3000, 4000], "legacyInterludeMs": null}])
        );
        Ok(())
    }
}
