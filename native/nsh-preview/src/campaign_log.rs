//! Shared Client.txt watcher for map and campaign timing.
use crate::{
    bind,
    campaign_timer::{self, Action, CampaignTimer},
    client_log::{self, POLL, Tail},
    library,
    map_timer::{self, State},
};
use nsh_engine::{HostCall, HostChannel};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

pub const COMMANDS: [&str; 2] = ["campaignTimer.tracking", "campaignTimer.setTracking"];
#[cfg(windows)]
pub(crate) const SETTINGS: &str = "map-timer.json";
#[cfg(target_os = "macos")]
pub(crate) const SETTINGS: &str = "story-log.v1.json";
pub(crate) const TRACKING: &str = "campaign-log-tracking-v1.json";

#[derive(Deserialize, Serialize)]
struct TrackingSettings {
    enabled: bool,
}

fn tracking_enabled(path: &Path) -> bool {
    library::read_text(path, 32 * 1024)
        .ok()
        .and_then(|raw| serde_json::from_str::<TrackingSettings>(&raw).ok())
        .map_or(true, |settings| settings.enabled)
}

fn save_tracking(path: &Path, enabled: bool) -> Result<(), String> {
    let bytes =
        serde_json::to_vec(&TrackingSettings { enabled }).map_err(|error| error.to_string())?;
    library::write_atomic(path, &bytes)
        .map_err(|error| format!("Could not save campaign tracking: {error}"))
}

enum Command {
    Select(PathBuf, mpsc::Sender<Result<(), String>>),
    Tracking(bool, mpsc::Sender<Result<bool, String>>),
    Campaign(campaign_timer::Request),
    Map(map_timer::Action, Instant, HostCall),
    Stop,
}

// Buttons act immediately. A pointer press waits for a possible double click in the UI.
#[derive(Deserialize)]
#[serde(untagged)]
enum TimerInput<T> {
    Button(T),
    Dial {
        action: T,
        #[serde(rename = "delayMs")]
        delay_ms: u16,
    },
}

pub fn timer_input<T: serde::de::DeserializeOwned>(
    data: serde_json::Value,
) -> Result<(T, u64), serde_json::Error> {
    Ok(match serde_json::from_value(data)? {
        TimerInput::Button(action) => (action, 0),
        TimerInput::Dial { action, delay_ms } => (action, u64::from(delay_ms)),
    })
}

pub struct CampaignLog {
    commands: mpsc::Sender<Command>,
    worker: Option<thread::JoinHandle<()>>,
}

impl CampaignLog {
    pub fn start(data: &Path, host: &HostChannel, dialog: Arc<Mutex<()>>) -> Self {
        let settings = data.join(SETTINGS);
        let tracking_path = data.join(TRACKING);
        let enabled = tracking_enabled(&tracking_path);
        let tracking = Arc::new(Mutex::new(enabled));
        let read_tracking = tracking.clone();
        bind(host, COMMANDS[0], move |_| {
            Ok(json!(
                *read_tracking
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
            ))
        });
        let state = map_timer::bind_snapshot(host);
        let (commands, receiver) = mpsc::channel();
        let map_action = commands.clone();
        host.handle(map_timer::COMMANDS[2], move |mut call| {
            let Ok((action, delay)) = timer_input(call.take_data()) else {
                return call.reject("Invalid map timer action");
            };
            let Some(pressed) = Instant::now().checked_sub(Duration::from_millis(delay)) else {
                return call.reject("Invalid map timer press time");
            };
            if let Err(mpsc::SendError(Command::Map(_, _, call))) =
                map_action.send(Command::Map(action, pressed, call))
            {
                call.reject("Map timer is unavailable");
            }
        });
        let campaign_action = commands.clone();
        let campaign = campaign_timer::register(host, data, move |request| {
            if let Err(mpsc::SendError(Command::Campaign(request))) =
                campaign_action.send(Command::Campaign(request))
            {
                request.unavailable();
            }
        });
        let set_tracking = commands.clone();
        bind(host, COMMANDS[1], move |value| {
            let enabled = value
                .as_bool()
                .ok_or("Expected a boolean campaign tracking state")?;
            let (reply, result) = mpsc::channel();
            set_tracking
                .send(Command::Tracking(enabled, reply))
                .map_err(|_| "Campaign log watcher is unavailable")?;
            Ok(json!(
                result
                    .recv()
                    .map_err(|_| "Campaign log watcher is unavailable")??
            ))
        });
        let select = commands.clone();
        bind(host, map_timer::COMMANDS[1], move |_| {
            let _guard = dialog.lock().map_err(|error| error.to_string())?;
            let Some(path) = client_log::pick_file() else {
                return Ok(json!(false));
            };
            select_log(&select, path)?;
            Ok(json!(true))
        });
        let worker = thread::spawn(move || {
            watch(receiver, settings, tracking_path, tracking, state, campaign)
        });
        Self {
            commands,
            worker: Some(worker),
        }
    }

    #[cfg(any(test, all(windows, feature = "market")))]
    pub fn log_selector(
        &self,
    ) -> impl Fn(PathBuf) -> Result<(), String> + Send + Sync + 'static + use<> {
        let commands = self.commands.clone();
        move |path| select_log(&commands, path)
    }
}

fn select_log(commands: &mpsc::Sender<Command>, path: PathBuf) -> Result<(), String> {
    let (reply, result) = mpsc::channel();
    commands
        .send(Command::Select(path, reply))
        .map_err(|_| "Campaign log watcher is unavailable")?;
    result
        .recv()
        .map_err(|_| "Campaign log watcher is unavailable")?
}

impl Drop for CampaignLog {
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
    tracking_path: PathBuf,
    tracking: Arc<Mutex<bool>>,
    state: Arc<Mutex<State>>,
    campaign: Arc<Mutex<CampaignTimer>>,
) {
    let mut path = client_log::saved_path(&settings);
    let mut tail = Tail::default();
    let mut timer = State::default();
    let mut enabled = *tracking.lock().unwrap_or_else(|error| error.into_inner());
    loop {
        if let Some(path) = &path {
            timer.update(path, &mut tail, |area| {
                if enabled {
                    campaign
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .area_entered(area, campaign_timer::now_ms());
                }
            });
            *state.lock().unwrap_or_else(|error| error.into_inner()) = timer.clone();
        }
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
        match command {
            Command::Stop => break,
            Command::Campaign(request) => request.apply(&campaign, enabled),
            Command::Map(action, pressed, call) => {
                timer.apply(action, pressed);
                *state.lock().unwrap_or_else(|error| error.into_inner()) = timer.clone();
                call.resolve(timer.snapshot(Instant::now()));
            }
            Command::Select(selected, reply) => {
                let result = if path.as_ref() == Some(&selected) {
                    Ok(())
                } else {
                    client_log::select(&selected, &settings).map(|next| {
                        tail = next;
                        path = Some(selected);
                        timer.reset_log();
                        campaign
                            .lock()
                            .unwrap_or_else(|error| error.into_inner())
                            .forget_area();
                    })
                };
                let _ = reply
                    .send(result.map_err(|error| format!("Could not watch Client.txt: {error}")));
            }
            Command::Tracking(next, reply) => {
                let result = (|| {
                    if next == enabled {
                        return Ok(enabled);
                    }
                    let now = campaign_timer::now_ms();
                    save_tracking(&tracking_path, next)?;
                    if next {
                        if let Some(path) = &path {
                            tail.mark_end(path);
                        }
                    } else {
                        let mut timer = campaign.lock().unwrap_or_else(|error| error.into_inner());
                        if let Err(error) = timer.apply(Action::Pause, now) {
                            save_tracking(&tracking_path, enabled)
                                .map_err(|rollback| format!("{error}; {rollback}"))?;
                            return Err(error);
                        }
                        timer.forget_area();
                    }
                    enabled = next;
                    *tracking.lock().unwrap_or_else(|error| error.into_inner()) = enabled;
                    Ok(enabled)
                })();
                let _ = reply.send(result);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracking_defaults_to_enabled_when_missing_or_corrupt() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join(TRACKING);
        assert!(tracking_enabled(&path));
        std::fs::write(&path, b"{invalid").unwrap();
        assert!(tracking_enabled(&path));
        save_tracking(&path, false).unwrap();
        assert!(!tracking_enabled(&path));
        save_tracking(&path, true).unwrap();
        assert!(tracking_enabled(&path));
    }
}
