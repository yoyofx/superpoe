use super::StoryLocation;
use crate::{
    bind,
    client_log::{self, POLL, Tail, generated_area},
};
use nsh_engine::HostChannel;
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
};

pub const COMMANDS: [&str; 2] = ["storyGuide.pickLog", "storyGuide.logStatus"];
pub(super) const SETTINGS: &str = "story-log.v1.json";

enum Command {
    Select(PathBuf, mpsc::Sender<Result<(), String>>),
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
        let status = Arc::new(Mutex::new("unconfigured"));
        let snapshot = status.clone();
        bind(host, COMMANDS[1], move |_| {
            Ok(json!(
                *snapshot.lock().unwrap_or_else(|error| error.into_inner())
            ))
        });
        let (commands, receiver) = mpsc::channel();
        let select = commands.clone();
        bind(host, COMMANDS[0], move |_| {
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
        let host = host.clone();
        let worker = thread::spawn(move || watch(receiver, settings, status, host, location));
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
    status: Arc<Mutex<&'static str>>,
    host: HostChannel,
    location: StoryLocation,
) {
    let mut path = client_log::saved_path(&settings);
    let mut tail = Tail::default();
    loop {
        let command = if let Some(path) = &path {
            let next = match tail.poll(path, |line| {
                if let Some(area) = generated_area(line) {
                    location.entered(area);
                }
            }) {
                Ok(_) => "ready",
                Err(_) => "unavailable",
            };
            {
                let mut status = status.lock().unwrap_or_else(|error| error.into_inner());
                if *status != next {
                    *status = next;
                    let _ = host.send(COMMANDS[1], json!(next));
                }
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
        let Command::Select(selected, reply) = command else {
            break;
        };
        let result = if path.as_ref() == Some(&selected) {
            Ok(())
        } else {
            client_log::select(&selected, &settings).map(|next| {
                path = Some(selected);
                tail = next;
                location.reset();
            })
        };
        let _ = reply.send(result.map_err(|error| format!("Could not watch Client.txt: {error}")));
    }
}
