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
const SEGMENTS: usize = 6; // Index zero records time before the first known chapter.
pub const COMMANDS: [&str; 3] = [
    "campaignTimer.read",
    "campaignTimer.action",
    "campaignTimer.completedRuns",
];
const STORE: &str = "campaign-timer-v1.json";

#[cfg(test)]
mod headless;

pub struct Request(Action, HostCall);

impl Request {
    pub fn apply(self, timer: &Mutex<CampaignTimer>) {
        let Self(action, call) = self;
        let mut timer = timer.lock().unwrap_or_else(|error| error.into_inner());
        let now = now_ms();
        call.reply(timer.apply(action, now).map(|()| timer.snapshot(now)));
    }

    pub fn unavailable(self) {
        self.1.reject("Campaign timer is unavailable");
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
        let Ok(action) = serde_json::from_value(call.take_data()) else {
            return call.reject("Invalid campaign timer action");
        };
        enqueue(Request(action, call));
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

fn campaign_area_index(world_areas: &str, story_snapshot: &str) -> HashMap<String, Option<usize>> {
    let mut areas: HashMap<String, Option<usize>> = world_areas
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
                "P1" | "P2" | "P3" => 5,
                _ => return None,
            };
            let non_story = kind.eq_ignore_ascii_case("WorldMap")
                || fields
                    .lines()
                    .any(|line| matches!(line.trim(), "isMap = true," | "isHideout = true,"));
            Some((id.to_owned(), (!non_story).then_some(segment)))
        })
        .collect();

    // The 1.0 WorldAreas catalog no longer contains the former interlude, but
    // the verified story snapshot still identifies its historical areas.
    // Current catalog exclusions take precedence over this compatibility list.
    if let Ok(snapshot) = serde_json::from_str::<Value>(story_snapshot) {
        if let Some(entries) = snapshot.get("areas").and_then(Value::as_array) {
            for id in entries
                .iter()
                .filter_map(|entry| entry.get("areaId").and_then(Value::as_str))
                .filter(|id| {
                    matches!(id.split_once('_'), Some(("P1" | "P2" | "P3", kind)) if !kind.eq_ignore_ascii_case("WorldMap"))
                })
            {
                areas.entry(id.to_owned()).or_insert(Some(5));
            }
        }
    }
    areas
}

fn chapter(area: &str) -> Option<usize> {
    static AREAS: OnceLock<HashMap<String, Option<usize>>> = OnceLock::new();
    let areas = AREAS.get_or_init(|| {
        campaign_area_index(
            include_str!("../../../public/pob-lua/Data/WorldAreas.lua"),
            include_str!("../../../src/data/storyGuide/area-snapshot.json"),
        )
    });
    areas.get(area).copied().flatten()
}

#[derive(Clone, Deserialize, Serialize)]
struct Run {
    started_at: u64,
    active_since: Option<u64>,
    current: usize,
    elapsed: [Option<u64>; SEGMENTS],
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

fn total_elapsed(elapsed: &[Option<u64>; SEGMENTS]) -> u64 {
    elapsed
        .iter()
        .flatten()
        .copied()
        .fold(0, u64::saturating_add)
}

#[derive(Clone, Deserialize, Serialize)]
struct Store {
    version: u8,
    active: Option<Run>,
    completed: Vec<Run>,
    show_completed: bool,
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
                    version: 1,
                    active: None,
                    completed: Vec::new(),
                    show_completed: false,
                });
            }
            let store: Store = serde_json::from_str(&library::read_text(&path, MAX_STORE_BYTES)?)
                .map_err(|error| error.to_string())?;
            if store.version != 1
                || store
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
                    active_since: Some(now),
                    current: self.observed_chapter,
                    elapsed,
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
            json!({ "id": index + 1, "status": "completed", "totalElapsedMs": total_elapsed(&run.elapsed),
                "segments": &run.elapsed[1..] })
        }).collect();
        Ok(json!(runs))
    }

    pub fn snapshot(&self, now: u64) -> Value {
        let Ok(store) = &self.store else {
            return json!({"phase":"unavailable", "error":self.store.as_ref().err(), "chapter":0, "seconds":0, "segments":[null,null,null,null,null]});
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
        let total = total_elapsed(&elapsed);
        json!({"phase":phase, "chapter":run.map_or(self.observed_chapter, |run| run.current), "seconds":total / 1000,
            "segments":elapsed[1..].iter().map(|value| value.map(|ms| ms / 1000)).collect::<Vec<_>>(), "error":self.warning})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_legacy_interlude_areas_survive_world_area_updates() {
        for id in ["P1_Town", "P2_Town", "P3_Town", "P1_1", "P2_1", "P3_1"] {
            assert_eq!(chapter(id), Some(5), "{id}");
        }
        for id in [
            "P1_UnknownFixture",
            "P2_4",
            "P2_UnknownFixture",
            "P3_UnknownFixture",
            "G4_unknown",
            "G1_WorldMap",
            "G4_WorldMap",
            "G5_town",
            "G6_town",
            "MapSavanna",
        ] {
            assert_eq!(chapter(id), None, "{id}");
        }
    }

    #[test]
    fn current_catalog_exclusions_override_legacy_snapshot() {
        let world_areas = r#"
worldAreas["P1_1"] = {
    isMap = true,
}
worldAreas["P2_1"] = {
    isHideout = true,
}
worldAreas["P3_1"] = {
    isMap = false,
    isHideout = false,
}
"#;
        let snapshot = r#"{"areas":[{"areaId":"P1_1"},{"areaId":"P2_1"},
            {"areaId":"P3_1"},{"areaId":"P1_2"},{"areaId":"P1_WorldMap"},{"areaId":"G5_town"}]}"#;
        let areas = campaign_area_index(world_areas, snapshot);
        assert_eq!(areas.get("P1_1"), Some(&None));
        assert_eq!(areas.get("P2_1"), Some(&None));
        assert_eq!(areas.get("P3_1"), Some(&Some(5)));
        assert_eq!(areas.get("P1_2"), Some(&Some(5)));
        assert!(!areas.contains_key("P1_WorldMap"));
        assert!(!areas.contains_key("G5_town"));
    }

    #[test]
    fn completed_runs_keep_millisecond_splits_and_exclude_current_run() -> Result<(), String> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("campaign-timer-v1.json");
        let mut timer = CampaignTimer::open(path.clone());
        timer.apply(Action::Start, 1000)?;
        timer.area_entered("G1_town", 1250);
        timer.area_entered("G3_town", 2500);
        timer.apply(Action::Complete, 2500)?;
        timer.area_entered("G1_town", 3000);
        timer.apply(Action::Start, 3000)?;
        timer.apply(Action::Complete, 4001)?;
        timer.apply(Action::Start, 5000)?;
        timer.apply(Action::Pause, 5500)?;

        assert_eq!(
            CampaignTimer::open(path).completed_runs()?,
            json!([
                {"id": 2, "status": "completed", "totalElapsedMs": 1001, "segments": [1001, null, null, null, null]},
                {"id": 1, "status": "completed", "totalElapsedMs": 1500, "segments": [1250, null, 0, null, null]}
            ])
        );
        Ok(())
    }

    #[test]
    fn chapters_are_known_ordered_and_time_recovers_from_disk()
    -> Result<(), Box<dyn std::error::Error>> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("campaign-timer-v1.json");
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
            json!([null, 3, 2, null, null])
        );
        timer.apply(Action::Resume, 10_000)?;
        let mut timer = CampaignTimer::open(path.clone());
        assert_eq!(timer.snapshot(14_000)["seconds"], 9);
        timer.area_entered("P1_Town", 14_000);
        timer.area_entered("P2_Town", 15_000);
        timer.apply(Action::Complete, 17_000)?;
        let mut timer = CampaignTimer::open(path.clone());
        assert_eq!(timer.snapshot(90_000)["phase"], "finished");
        assert_eq!(
            timer.snapshot(90_000)["segments"],
            json!([null, 3, 6, null, 3])
        );
        timer.apply(Action::Reset, 90_000)?;
        let store: Store = serde_json::from_str(&library::read_text(&path, MAX_STORE_BYTES)?)?;
        assert_eq!(store.completed.len(), 1);
        assert!(!timer.snapshot(90_000)["phase"].eq("finished"));
        Ok(())
    }
}
