use super::StoryLocation;
use crate::{
    bind,
    campaign_timer::{self, CampaignTimer},
    client_log::{self, POLL, Tail},
    map_timer::{self, State},
};
use nsh_engine::HostChannel;
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
};

pub const COMMANDS: [&str; 2] = ["storyGuide.pickLog", "storyGuide.logStatus"];
pub(crate) const SETTINGS: &str = "story-log.v1.json";

enum Command {
    Select(PathBuf, mpsc::Sender<Result<(), String>>),
    Campaign(campaign_timer::Request),
    Stop,
}

pub struct StoryLog {
    commands: mpsc::Sender<Command>,
    worker: Option<thread::JoinHandle<()>>,
}

impl StoryLog {
    pub fn start(
        profile: &Path,
        host: &HostChannel,
        dialog: Arc<Mutex<()>>,
        location: StoryLocation,
    ) -> Self {
        let settings = profile.join(SETTINGS);
        let state = map_timer::bind_snapshot(host);
        let snapshot = state.clone();
        bind(host, COMMANDS[1], move |_| {
            Ok(json!(
                snapshot
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .source
            ))
        });
        let (commands, receiver) = mpsc::channel();
        let action = commands.clone();
        let campaign = campaign_timer::register(host, profile, move |request| {
            if let Err(mpsc::SendError(Command::Campaign(request))) =
                action.send(Command::Campaign(request))
            {
                request.unavailable();
            }
        });
        for command in [COMMANDS[0], map_timer::COMMANDS[1]] {
            let select = commands.clone();
            let dialog = dialog.clone();
            bind(host, command, move |_| {
                let _guard = dialog.lock().map_err(|error| error.to_string())?;
                let Some(path) = client_log::pick_file() else {
                    return Ok(json!(false));
                };
                let (reply, result) = mpsc::channel();
                select
                    .send(Command::Select(path, reply))
                    .map_err(|_| "Story log watcher is unavailable")?;
                result
                    .recv()
                    .map_err(|_| "Story log watcher is unavailable")??;
                Ok(json!(true))
            });
        }
        let host = host.clone();
        let worker =
            thread::spawn(move || watch(receiver, settings, state, host, location, campaign));
        Self {
            commands,
            worker: Some(worker),
        }
    }
}

impl Drop for StoryLog {
    fn drop(&mut self) {
        let _ = self.commands.send(Command::Stop);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn watch(
    receiver: mpsc::Receiver<Command>,
    settings: PathBuf,
    state: Arc<Mutex<State>>,
    host: HostChannel,
    location: StoryLocation,
    campaign: Arc<Mutex<CampaignTimer>>,
) {
    let mut path = client_log::saved_path(&settings);
    let mut tail = Tail::default();
    let mut timer = State::default();
    loop {
        let command = if let Some(path) = &path {
            let previous = timer.source;
            timer.update(path, &mut tail, |area| {
                location.entered(area);
                campaign
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .area_entered(area, campaign_timer::now_ms());
            });
            *state.lock().unwrap_or_else(|error| error.into_inner()) = timer.clone();
            if timer.source != previous {
                let _ = host.send(COMMANDS[1], json!(timer.source));
            }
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
            Command::Campaign(request) => {
                request.apply(&campaign);
                continue;
            }
            Command::Select(selected, reply) => (selected, reply),
        };
        let result = if path.as_ref() == Some(&selected) {
            Ok(())
        } else {
            client_log::select(&selected, &settings).map(|next| {
                path = Some(selected);
                tail = next;
                timer.reset_visit();
                location.reset();
                campaign
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .forget_area();
            })
        };
        let _ = reply.send(result.map_err(|error| format!("Could not watch Client.txt: {error}")));
    }
}
