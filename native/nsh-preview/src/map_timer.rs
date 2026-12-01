//! Tail only new PoE2 Client.txt data and time the current map visit.
use crate::{
    bind,
    campaign_timer::{self, CampaignTimer},
    library,
};
use nsh_engine::{HostCall, HostChannel};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    os::windows::io::AsRawHandle,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
};

const POLL: Duration = Duration::from_millis(350);
const FALLBACK: Duration = Duration::from_secs(5);
const MAX_LINE: usize = 16 * 1024;

#[derive(Deserialize, Serialize)]
struct Settings {
    version: u8,
    path: PathBuf,
}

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
    pub fn start(data: &Path, host: &HostChannel, dialog: Arc<Mutex<()>>) -> Self {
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
            let Some(path) = rfd::FileDialog::new()
                .add_filter("Client.txt", &["txt"])
                .set_title("Select PoE2 Client.txt")
                .set_file_name("Client.txt")
                .pick_file()
            else {
                return Ok(json!(false));
            };
            if !valid_path(&path) {
                return Err("Select the PoE2 logs/Client.txt file.".into());
            }
            let (reply, result) = mpsc::channel();
            select
                .send(Command::Select(path, reply))
                .map_err(|_| "Map timer is unavailable")?;
            result.recv().map_err(|_| "Map timer is unavailable")??;
            Ok(json!(true))
        });
        let worker = thread::spawn(move || run(receiver, state, settings, campaign));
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

fn valid_path(path: &Path) -> bool {
    path.is_absolute()
        && path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("Client.txt"))
}

fn run(
    receiver: mpsc::Receiver<Command>,
    state: Arc<Mutex<State>>,
    settings: PathBuf,
    campaign: Arc<Mutex<CampaignTimer>>,
) {
    let mut path = library::read_text(&settings, 32 * 1024)
        .ok()
        .and_then(|raw| serde_json::from_str::<Settings>(&raw).ok())
        .filter(|entry| entry.version == 1 && valid_path(&entry.path))
        .map(|entry| entry.path);
    let mut cursor = None;
    let mut parser = State::default();
    loop {
        if let Some(path) = &path {
            parser.source = if poll(path, &mut cursor, &mut parser, |area| {
                let mut timer = campaign.lock().unwrap_or_else(|error| error.into_inner());
                timer.area_entered(area, campaign_timer::now_ms());
            })
            .is_ok()
            {
                "ready"
            } else {
                "unavailable"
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
        let result = (|| {
            let (mut file, identity, len) = open_log(&selected)?;
            let next_cursor = Cursor::at_end(&mut file, identity, len)?;
            let entry = Settings {
                version: 1,
                path: selected.clone(),
            };
            library::write_atomic(&settings, &serde_json::to_vec(&entry)?)?;
            cursor = Some(next_cursor);
            path = Some(selected);
            parser = State::default();
            campaign
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .forget_area();
            Ok::<_, io::Error>(())
        })();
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

fn generated_area(line: &str) -> Option<&str> {
    let (_, area) = line.split_once("Generating level ")?;
    let (level, area) = area.split_once(" area \"")?;
    let (area, _) = area.split_once('"')?;
    (!level.is_empty()
        && level.bytes().all(|byte| byte.is_ascii_digit())
        && (1..=128).contains(&area.len())
        && area
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_'))
    .then_some(area)
}

type FileIdentity = (u32, u32, u32);

fn open_log(path: &Path) -> io::Result<(File, FileIdentity, u64)> {
    let file = File::open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let len = u64::from(info.nFileSizeHigh) << 32 | u64::from(info.nFileSizeLow);
    Ok((
        file,
        (
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        ),
        len,
    ))
}

struct Cursor {
    identity: FileIdentity,
    offset: u64,
    remainder: Vec<u8>,
    discard_line: bool,
}

impl Cursor {
    fn at_end(file: &mut File, identity: FileIdentity, len: u64) -> io::Result<Self> {
        let mut last = [b'\n'];
        if len > 0 {
            file.seek(SeekFrom::Start(len - 1))?;
            file.read_exact(&mut last)?;
        }
        Ok(Self {
            identity,
            offset: len,
            remainder: Vec::new(),
            discard_line: last != [b'\n'],
        })
    }

    fn consume(&mut self, data: &[u8], state: &mut State, on_area: &mut impl FnMut(&str)) {
        for &byte in data {
            if byte == b'\n' {
                if !self.discard_line {
                    if let Ok(line) = std::str::from_utf8(&self.remainder) {
                        if let Some(area) =
                            state.consume(line.trim_end_matches('\r'), Instant::now())
                        {
                            on_area(area);
                        }
                    }
                }
                self.discard_line = false;
                self.remainder.clear();
            } else if !self.discard_line {
                if self.remainder.len() == MAX_LINE {
                    self.discard_line = true;
                } else {
                    self.remainder.push(byte);
                }
            }
        }
    }
}

fn poll(
    path: &Path,
    cursor: &mut Option<Cursor>,
    state: &mut State,
    mut on_area: impl FnMut(&str),
) -> io::Result<()> {
    let (mut file, identity, len) = open_log(path)?;
    let Some(current) = cursor
        .as_mut()
        .filter(|current| current.identity == identity && current.offset <= len)
    else {
        *cursor = Some(Cursor::at_end(&mut file, identity, len)?);
        state.pending = None;
        state.visit = None;
        return Ok(());
    };
    if current.offset < len {
        file.seek(SeekFrom::Start(current.offset))?;
        let mut chunk = [0; 64 * 1024];
        let limit = (len - current.offset).min(chunk.len() as u64) as usize;
        let read = file.read(&mut chunk[..limit])?;
        current.offset += read as u64;
        current.consume(&chunk[..read], state, &mut on_area);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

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
        let mut cursor = None;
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
