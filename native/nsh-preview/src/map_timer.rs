//! Shared in-memory map visit clock driven by newly appended Client.txt lines.
use crate::client_log::{Tail, generated_area};
use nsh_engine::HostChannel;
use serde_json::json;
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[cfg(test)]
mod headless;

pub const COMMANDS: [&str; 2] = ["mapTimer.read", "mapTimer.pick"];
const FALLBACK: Duration = Duration::from_secs(5);

pub fn bind_snapshot(host: &HostChannel) -> Arc<Mutex<State>> {
    let state = Arc::new(Mutex::new(State::default()));
    let snapshot = state.clone();
    host.handle(COMMANDS[0], move |call| {
        let state = snapshot.lock().unwrap_or_else(|error| error.into_inner());
        call.resolve(state.snapshot(Instant::now()));
    });
    state
}

#[derive(Clone)]
pub struct State {
    pub source: &'static str,
    pending: Option<(String, Instant)>,
    visit: Option<Visit>,
}

#[derive(Clone)]
struct Visit {
    area: String,
    started: Instant,
    elapsed: Option<Duration>,
    paused: Option<Duration>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            source: "unconfigured",
            pending: None,
            visit: None,
        }
    }
}

impl State {
    pub fn reset_visit(&mut self) {
        self.pending = None;
        self.visit = None;
    }

    pub fn update(&mut self, path: &Path, tail: &mut Tail, on_area: impl FnMut(&str)) {
        self.source = match poll(path, tail, self, on_area) {
            Ok(()) => "ready",
            Err(_) => "unavailable",
        };
        self.tick(Instant::now());
    }

    fn consume<'a>(&mut self, line: &'a str, now: Instant) -> Option<&'a str> {
        if let Some(area) = generated_area(line) {
            self.finish(now);
            self.pending = area
                .starts_with("Map")
                .then(|| (area.into(), now + FALLBACK));
            return Some(area);
        } else if line.contains("Closing game gracefully") {
            self.finish(now);
            self.pending = None;
        } else if line.contains("[LOADING SCREEN]") {
            self.start(now);
        }
        None
    }

    fn tick(&mut self, now: Instant) {
        if self
            .pending
            .as_ref()
            .is_some_and(|(_, deadline)| now >= *deadline)
        {
            self.start(now);
        }
    }

    fn start(&mut self, now: Instant) {
        if let Some((area, _)) = self.pending.take() {
            self.visit = Some(Visit {
                area,
                started: now,
                elapsed: None,
                paused: None,
            });
        }
    }

    fn finish(&mut self, now: Instant) {
        if let Some(visit) = &mut self.visit {
            visit.elapsed.get_or_insert_with(|| {
                visit
                    .paused
                    .unwrap_or_else(|| now.saturating_duration_since(visit.started))
            });
            visit.paused = None;
        }
    }

    pub fn pause(&mut self, now: Instant) {
        self.pending = None;
        if let Some(visit) = &mut self.visit {
            if visit.elapsed.is_none() && visit.paused.is_none() {
                visit.paused = Some(now.saturating_duration_since(visit.started));
            }
        }
    }

    fn snapshot(&self, now: Instant) -> serde_json::Value {
        let (phase, area, seconds) = match &self.visit {
            Some(visit) => (
                if visit.elapsed.is_some() {
                    "finished"
                } else if visit.paused.is_some() {
                    "paused"
                } else {
                    "running"
                },
                Some(visit.area.as_str()),
                visit
                    .elapsed
                    .or(visit.paused)
                    .unwrap_or_else(|| now.saturating_duration_since(visit.started))
                    .as_secs(),
            ),
            None => ("idle", None, 0),
        };
        json!({ "source": self.source, "phase": phase, "area": area, "seconds": seconds })
    }
}

fn poll(
    path: &Path,
    tail: &mut Tail,
    state: &mut State,
    mut on_area: impl FnMut(&str),
) -> std::io::Result<()> {
    if tail.poll(path, |line| {
        if let Some(area) = state.consume(line, Instant::now()) {
            on_area(area);
        }
    })? {
        state.reset_visit();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs::File,
        io::{self, Write},
    };

    #[test]
    fn map_visit_uses_area_id_loading_fallback_and_real_exit_events() {
        let now = Instant::now();
        let mut state = State::default();
        state.consume(
            r#"2025/04/26 19:47:52 Generating level 81 area "MapSavanna" with seed 1"#,
            now,
        );
        state.consume("[SCENE] Set Source [大草原]", now);
        state.tick(now + FALLBACK - Duration::from_millis(1));
        assert_eq!(state.snapshot(now)["phase"], "idle");
        state.tick(now + FALLBACK);
        state.consume(
            r#"Generating level 60 area "HideoutExample" with seed 2"#,
            now + Duration::from_secs(9),
        );
        assert_eq!(
            state.snapshot(now + Duration::from_secs(90)),
            json!({"source":"unconfigured","phase":"finished","area":"MapSavanna","seconds":4})
        );
        state.consume(
            r#"Generating level 79 area "MapAnother" with seed 3"#,
            now + Duration::from_secs(10),
        );
        state.consume("[LOADING SCREEN]", now + Duration::from_secs(11));
        assert_eq!(state.snapshot(now + Duration::from_secs(13))["seconds"], 2);
        state.consume("Closing game gracefully", now + Duration::from_secs(14));
        assert_eq!(state.snapshot(now + Duration::from_secs(20))["seconds"], 3);
    }

    #[test]
    fn disabling_tracking_pauses_without_faking_a_map_exit() {
        let now = Instant::now();
        let mut state = State::default();
        state.consume(r#"Generating level 80 area "MapLive" with seed 1"#, now);
        state.consume("[LOADING SCREEN]", now);
        state.pause(now + Duration::from_secs(3));
        assert_eq!(
            state.snapshot(now + Duration::from_secs(60)),
            json!({"source":"unconfigured","phase":"paused","area":"MapLive","seconds":3})
        );
        state.consume(
            r#"Generating level 40 area "G2_town" with seed 1"#,
            now + Duration::from_secs(61),
        );
        assert_eq!(
            state.snapshot(now + Duration::from_secs(90)),
            json!({"source":"unconfigured","phase":"finished","area":"MapLive","seconds":3})
        );
    }

    #[test]
    fn tail_does_not_replay_existing_bytes_after_replacement() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("Client.txt");
        std::fs::write(
            &path,
            "Generating level 80 area \"MapOld\"\n[LOADING SCREEN]\n",
        )?;
        let mut state = State::default();
        let mut cursor = Tail::default();
        poll(&path, &mut cursor, &mut state, |_| {})?;
        assert!(state.visit.is_none());
        let mut file = File::options().append(true).open(&path)?;
        file.write_all(b"Generating level 80 area \"MapLive\"\n[LOADING SCREEN]\n")?;
        poll(&path, &mut cursor, &mut state, |_| {})?;
        assert_eq!(state.snapshot(Instant::now())["area"], "MapLive");
        drop(file);
        std::fs::rename(&path, dir.path().join("Client.old"))?;
        std::fs::write(
            &path,
            "Generating level 80 area \"MapReplacement\"\n[LOADING SCREEN]\n",
        )?;
        poll(&path, &mut cursor, &mut state, |_| {})?;
        assert!(state.visit.is_none());
        Ok(())
    }
}
