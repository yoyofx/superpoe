use crate::{
    bind,
    campaign_timer::{self, CampaignTimer},
    client_log::{self, POLL, Tail, generated_area},
    story_guide::StoryLocation,
};
use nsh_engine::{HostCall, HostChannel};
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

const FALLBACK: Duration = Duration::from_secs(5);

enum Command {
    Select(PathBuf, mpsc::Sender<Result<(), String>>),
    Campaign(campaign_timer::Action, HostCall),
    Stop,
}

pub struct MapTimer {
    commands: mpsc::Sender<Command>,
    worker: Option<thread::JoinHandle<()>>,
}

impl MapTimer {
    pub fn start(
        data: &Path,
        host: &HostChannel,
        dialog: Arc<Mutex<()>>,
        story: StoryLocation,
    ) -> Self {
        let settings = data.join("map-timer.json");
        let state = Arc::new(Mutex::new(State::default()));
        let campaign = Arc::new(Mutex::new(CampaignTimer::open(
            data.join("campaign-timer-v1.json"),
        )));
        let campaign_snapshot = campaign.clone();
        host.handle("campaignTimer.read", move |call| {
            let timer = campaign_snapshot
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            call.resolve(timer.snapshot(campaign_timer::now_ms()));
        });
        let completed = campaign.clone();
        bind(host, "campaignTimer.completedRuns", move |_| {
            completed
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .completed_runs()
        });
        let (commands, receiver) = mpsc::channel();
        let campaign_action = commands.clone();
        host.handle("campaignTimer.action", move |mut call| {
            let Ok(action) = serde_json::from_value(call.take_data()) else {
                return call.reject("Invalid campaign timer action");
            };
            if let Err(mpsc::SendError(Command::Campaign(_, call))) =
                campaign_action.send(Command::Campaign(action, call))
            {
                call.reject("Campaign timer is unavailable");
            }
        });
        let snapshot = state.clone();
        host.handle("mapTimer.read", move |call| {
            let state = snapshot.lock().unwrap_or_else(|error| error.into_inner());
            call.resolve(state.snapshot(Instant::now()));
        });
        let select = commands.clone();
        bind(host, "mapTimer.pick", move |_| {
            let _guard = dialog.lock().map_err(|error| error.to_string())?;
            let Some(path) = client_log::pick_file() else {
                return Ok(json!(false));
            };
            let (reply, result) = mpsc::channel();
            select
                .send(Command::Select(path, reply))
                .map_err(|_| "Map timer is unavailable")?;
            result.recv().map_err(|_| "Map timer is unavailable")??;
            Ok(json!(true))
        });
        let worker = thread::spawn(move || run(receiver, state, settings, campaign, story));
        Self {
            commands,
            worker: Some(worker),
        }
    }
}

impl Drop for MapTimer {
    fn drop(&mut self) {
        let _ = self.commands.send(Command::Stop);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn run(
    receiver: mpsc::Receiver<Command>,
    state: Arc<Mutex<State>>,
    settings: PathBuf,
    campaign: Arc<Mutex<CampaignTimer>>,
    story: StoryLocation,
) {
    let mut path = client_log::saved_path(&settings);
    let mut tail = Tail::default();
    let mut parser = State::default();
    loop {
        if let Some(path) = &path {
            parser.source = match poll(path, &mut tail, &mut parser, |area| {
                story.entered(area);
                let mut timer = campaign.lock().unwrap_or_else(|error| error.into_inner());
                timer.area_entered(area, campaign_timer::now_ms());
            }) {
                Ok(()) => "ready",
                Err(_) => "unavailable",
            };
            parser.tick(Instant::now());
        }
        *state.lock().unwrap_or_else(|error| error.into_inner()) = parser.clone();
        let command = if path.is_some() {
            match receiver.recv_timeout(POLL) {
                Ok(command) => command,
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        } else {
            let Ok(command) = receiver.recv() else { break };
            command
        };
        let (selected, reply) = match command {
            Command::Stop => break,
            Command::Campaign(action, call) => {
                let mut timer = campaign.lock().unwrap_or_else(|error| error.into_inner());
                let now = campaign_timer::now_ms();
                call.reply(timer.apply(action, now).map(|()| timer.snapshot(now)));
                continue;
            }
            Command::Select(selected, reply) => (selected, reply),
        };
        if path.as_ref() == Some(&selected) {
            let _ = reply.send(Ok(()));
            continue;
        }
        let result = client_log::select(&selected, &settings).map(|next| {
            tail = next;
            path = Some(selected);
            parser = State::default();
            story.reset();
            campaign
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .forget_area();
        });
        let _ = reply.send(result.map_err(|error| format!("Could not watch Client.txt: {error}")));
    }
}

#[derive(Clone)]
struct State {
    source: &'static str,
    pending: Option<(String, Instant)>,
    visit: Option<Visit>,
}

#[derive(Clone)]
struct Visit {
    area: String,
    started: Instant,
    elapsed: Option<Duration>,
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
            });
        }
    }

    fn finish(&mut self, now: Instant) {
        if let Some(visit) = &mut self.visit {
            visit
                .elapsed
                .get_or_insert_with(|| now.saturating_duration_since(visit.started));
        }
    }

    fn snapshot(&self, now: Instant) -> serde_json::Value {
        let (phase, area, seconds) = match &self.visit {
            Some(visit) => (
                if visit.elapsed.is_some() {
                    "finished"
                } else {
                    "running"
                },
                Some(visit.area.as_str()),
                visit
                    .elapsed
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
        state.pending = None;
        state.visit = None;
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
