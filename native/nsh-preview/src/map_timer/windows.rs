use super::{State, bind_snapshot};
use crate::{
    bind,
    campaign_timer::{self, CampaignTimer},
    client_log::{self, POLL, Tail},
    story_guide::StoryLocation,
};
use nsh_engine::HostChannel;
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
};

enum Command {
    Select(PathBuf, mpsc::Sender<Result<(), String>>),
    Campaign(campaign_timer::Request),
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
        let state = bind_snapshot(host);
        let (commands, receiver) = mpsc::channel();
        let campaign_action = commands.clone();
        let campaign = campaign_timer::register(host, data, move |request| {
            if let Err(mpsc::SendError(Command::Campaign(request))) =
                campaign_action.send(Command::Campaign(request))
            {
                request.unavailable();
            }
        });
        let select = commands.clone();
        bind(host, super::COMMANDS[1], move |_| {
            let _guard = dialog.lock().map_err(|error| error.to_string())?;
            let Some(path) = client_log::pick_file() else {
                return Ok(json!(false));
            };
            select_log(&select, path)?;
            Ok(json!(true))
        });
        let worker = thread::spawn(move || run(receiver, state, settings, campaign, story));
        Self {
            commands,
            worker: Some(worker),
        }
    }
    #[cfg(feature = "market")]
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
        .map_err(|_| "Map timer is unavailable")?;
    result.recv().map_err(|_| "Map timer is unavailable")?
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
            parser.update(path, &mut tail, |area| {
                story.entered(area);
                let mut timer = campaign.lock().unwrap_or_else(|error| error.into_inner());
                timer.area_entered(area, campaign_timer::now_ms());
            });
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
            Command::Campaign(request) => {
                request.apply(&campaign);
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
