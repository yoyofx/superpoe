//! Read a closed Electron campaign database into the independent NSH history archive.
#[cfg(test)]
mod headless;
mod sqlite;

use crate::{bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
#[cfg(target_os = "macos")]
use std::os::{
    fd::AsRawFd,
    unix::fs::{MetadataExt, OpenOptionsExt},
};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
#[cfg(windows)]
use {
    std::os::windows::fs::OpenOptionsExt, windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ,
};

pub const COMMANDS: [&str; 2] = ["campaignHistory.read", "campaignHistory.import"];
const HISTORY: &str = "campaign-history-v1.json";
const MAX_DATABASE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_HISTORY_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Completed,
    Paused,
    Running,
}

impl Status {
    fn parse(status: &str) -> Result<Self, String> {
        match status {
            "completed" => Ok(Self::Completed),
            "paused" => Ok(Self::Paused),
            "running" => Ok(Self::Running),
            _ => Err("Unknown campaign SQLite run status".into()),
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Segment {
    Act1,
    Act2,
    Act3,
    Act4,
    Act5,
    Act6,
    Interlude,
}

impl Segment {
    fn parse(key: &str) -> Result<Self, String> {
        match key {
            "act1" => Ok(Self::Act1),
            "act2" => Ok(Self::Act2),
            "act3" => Ok(Self::Act3),
            "act4" => Ok(Self::Act4),
            "act5" => Ok(Self::Act5),
            "act6" => Ok(Self::Act6),
            "interlude" => Ok(Self::Interlude),
            _ => Err("Unknown campaign SQLite segment".into()),
        }
    }

    fn chapter_index(self) -> Option<usize> {
        match self {
            Self::Act1 => Some(0),
            Self::Act2 => Some(1),
            Self::Act3 => Some(2),
            Self::Act4 => Some(3),
            Self::Act5 => Some(4),
            Self::Act6 => Some(5),
            Self::Interlude => None,
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    id: u64,
    status: Status,
    started_at: u64,
    completed_at: Option<u64>,
    last_checkpoint_at: u64,
    total_elapsed_ms: u64,
    current_segment: Option<Segment>,
    // Electron chapter order. A recorded zero is distinct from a missing row.
    segments: [Option<u64>; 6],
    #[serde(default)]
    legacy_interlude_ms: Option<u64>,
}

#[derive(Deserialize, Serialize)]
struct Archive {
    version: u8,
    runs: Vec<Run>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyRun {
    id: u64,
    status: Status,
    started_at: u64,
    completed_at: Option<u64>,
    last_checkpoint_at: u64,
    total_elapsed_ms: u64,
    current_segment: Option<Segment>,
    segments: [Option<u64>; 5],
}

#[derive(Deserialize)]
struct LegacyArchive {
    version: u8,
    runs: Vec<LegacyRun>,
}

impl LegacyArchive {
    fn migrate(self) -> Result<Archive, String> {
        if self.version != 1 {
            return Err("Invalid campaign history records".into());
        }
        let runs = self
            .runs
            .into_iter()
            .map(|old| {
                let mut segments = [None; 6];
                segments[..4].copy_from_slice(&old.segments[..4]);
                let mut run = Run {
                    id: old.id,
                    status: old.status,
                    started_at: old.started_at,
                    completed_at: old.completed_at,
                    last_checkpoint_at: old.last_checkpoint_at,
                    total_elapsed_ms: old.total_elapsed_ms,
                    current_segment: old.current_segment,
                    segments,
                    legacy_interlude_ms: old.segments[4],
                };
                run.close_legacy_interlude(false);
                run
            })
            .collect();
        Ok(Archive { version: 2, runs })
    }
}

impl Run {
    fn close_legacy_interlude(&mut self, progress_is_interlude: bool) {
        if (matches!(self.current_segment, Some(Segment::Interlude)) || progress_is_interlude)
            && self.status != Status::Completed
        {
            self.status = Status::Completed;
            self.completed_at = Some(self.last_checkpoint_at);
        }
    }
}

fn read_archive(raw: &str) -> Result<Archive, String> {
    let document: Value =
        serde_json::from_str(raw).map_err(|error| format!("Invalid campaign history: {error}"))?;
    let archive = match document.get("version").and_then(Value::as_u64) {
        Some(1) => serde_json::from_value::<LegacyArchive>(document)
            .map_err(|error| format!("Invalid campaign history: {error}"))?
            .migrate()?,
        Some(2) => serde_json::from_value(document)
            .map_err(|error| format!("Invalid campaign history: {error}"))?,
        _ => return Err("Invalid campaign history records".into()),
    };
    archive.validate()?;
    Ok(archive)
}

impl Archive {
    fn validate(&self) -> Result<(), String> {
        if self.runs.is_empty() {
            return Err("No campaign runs found".into());
        }
        if self.version != 2
            || self.runs.windows(2).any(|pair| pair[0].id <= pair[1].id)
            || self.runs.iter().any(|run| {
                run.id == 0
                    || run.completed_at.is_some() != (run.status == Status::Completed)
                    || run
                        .segments
                        .iter()
                        .flatten()
                        .try_fold(run.legacy_interlude_ms.unwrap_or(0), |sum, &ms| {
                            sum.checked_add(ms)
                        })
                        .is_none_or(|total| total > run.total_elapsed_ms)
            })
        {
            return Err("Invalid campaign history records".into());
        }
        Ok(())
    }
}

fn require_no_journal(source: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sidecar = source.as_os_str().to_owned();
        sidecar.push(suffix);
        if Path::new(&sidecar)
            .try_exists()
            .map_err(|error| error.to_string())?
        {
            return Err(
                "Close Electron and select a checkpointed campaign.sqlite without journal files"
                    .into(),
            );
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn lock_sqlite_for_copy(input: &File) -> io::Result<()> {
    // SQLite's POSIX VFS uses these 512 bytes for pending, reserved and shared locks.
    // A shared lock across them permits readers and excludes rollback writers.
    let lock = libc::flock {
        l_start: 0x4000_0000,
        l_len: 512,
        l_pid: 0,
        l_type: libc::F_RDLCK as _,
        l_whence: libc::SEEK_SET as _,
    };
    // The descriptor is open read-only and the lock is released when it closes.
    if unsafe { libc::fcntl(input.as_raw_fd(), libc::F_SETLK, &lock) } == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn snapshot_file(source: &Path, destination: &Path) -> Result<(), String> {
    let read_error =
        |error| format!("Could not read campaign SQLite. Close Electron and try again: {error}");
    let mut options = OpenOptions::new();
    options.read(true);
    // The open handle denies writes and replacement on Windows.
    #[cfg(windows)]
    options.share_mode(FILE_SHARE_READ);
    #[cfg(target_os = "macos")]
    options.custom_flags(libc::O_NONBLOCK);
    let input = options.open(source).map_err(read_error)?;
    let metadata = input.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_DATABASE_BYTES {
        return Err("Invalid campaign SQLite file or size".into());
    }
    #[cfg(target_os = "macos")]
    lock_sqlite_for_copy(&input).map_err(read_error)?;
    require_no_journal(source)?;
    let mut output = File::create_new(destination).map_err(|error| error.to_string())?;
    let copied = io::copy(&mut (&input).take(MAX_DATABASE_BYTES + 1), &mut output)
        .map_err(|error| error.to_string())?;
    if copied != metadata.len() {
        return Err("Campaign SQLite changed while reading".into());
    }
    #[cfg(target_os = "macos")]
    {
        // Detect replacement and changes from writers outside SQLite's POSIX lock protocol.
        let latest = source.metadata().map_err(read_error)?;
        if latest.dev() != metadata.dev()
            || latest.ino() != metadata.ino()
            || latest.len() != metadata.len()
            || (latest.mtime(), latest.mtime_nsec()) != (metadata.mtime(), metadata.mtime_nsec())
            || (latest.ctime(), latest.ctime_nsec()) != (metadata.ctime(), metadata.ctime_nsec())
        {
            return Err("Campaign SQLite changed while reading".into());
        }
    }
    require_no_journal(source)
}

fn read_electron(source: &Path) -> Result<Archive, String> {
    // Only the private, checkpointed copy is opened by SQLite.
    let directory = tempfile::tempdir().map_err(|error| error.to_string())?;
    let copy = directory.path().join("campaign.sqlite");
    snapshot_file(source, &copy)?;
    let db = sqlite::Connection::open_copy(&copy)?;
    db.prepare(c"PRAGMA trusted_schema = OFF")?.next()?;
    let mut tables = db.prepare(
        c"SELECT count(*) FROM sqlite_master
        WHERE type = 'table' AND sql LIKE 'CREATE TABLE %'
            AND name IN ('campaign_runs', 'campaign_segments')",
    )?;
    if !tables.next()? || tables.number(0)? != 2 {
        return Err("This SQLite file has no Electron campaign timer tables".into());
    }
    drop(tables);
    let mut integrity = db.prepare(c"PRAGMA quick_check(1)")?;
    if !integrity.next()? || integrity.text(0)? != "ok" {
        return Err("Campaign SQLite integrity check failed".into());
    }
    drop(integrity);

    let mut runs = Vec::new();
    let mut index = HashMap::new();
    let mut records = db.prepare(
        c"SELECT id, status, started_at, completed_at,
        last_checkpoint_at, total_elapsed_ms, current_segment FROM campaign_runs ORDER BY id DESC",
    )?;
    while records.next()? {
        let id = records.number(0)?;
        if index.insert(id, runs.len()).is_some() {
            return Err("Duplicate campaign SQLite run ID".into());
        }
        runs.push(Run {
            id,
            status: Status::parse(records.text(1)?)?,
            started_at: records.number(2)?,
            completed_at: records.optional_number(3)?,
            last_checkpoint_at: records.number(4)?,
            total_elapsed_ms: records.number(5)?,
            current_segment: records.optional_text(6)?.map(Segment::parse).transpose()?,
            segments: [None; 6],
            legacy_interlude_ms: None,
        });
    }
    let mut segments =
        db.prepare(c"SELECT run_id, segment_key, elapsed_ms FROM campaign_segments")?;
    while segments.next()? {
        let run = *index
            .get(&segments.number(0)?)
            .ok_or("Campaign segment refers to a missing run")?;
        let key = Segment::parse(segments.text(1)?)?;
        let slot = match key.chapter_index() {
            Some(index) => &mut runs[run].segments[index],
            None => &mut runs[run].legacy_interlude_ms,
        };
        if slot.replace(segments.number(2)?).is_some() {
            return Err("Duplicate campaign SQLite run segment".into());
        }
    }
    let mut progress_table = db.prepare(
        c"SELECT count(*) FROM sqlite_master WHERE type = 'table'
        AND sql LIKE 'CREATE TABLE %' AND name = 'campaign_progress'",
    )?;
    let has_progress = progress_table.next()? && progress_table.number(0)? == 1;
    drop(progress_table);
    if has_progress {
        let mut progress = db
            .prepare(c"SELECT run_id FROM campaign_progress WHERE current_segment = 'interlude'")?;
        while progress.next()? {
            if let Some(&run) = index.get(&progress.number(0)?) {
                runs[run].close_legacy_interlude(true);
            }
        }
    }
    for run in &mut runs {
        run.close_legacy_interlude(false);
    }
    let archive = Archive { version: 2, runs };
    archive.validate()?;
    Ok(archive)
}

pub fn register(host: &HostChannel, profile: &Path, dialog: Arc<Mutex<()>>) {
    register_with_picker(host, profile, dialog, || {
        rfd::FileDialog::new()
            .add_filter("Electron campaign SQLite", &["sqlite"])
            .set_file_name("campaign.sqlite")
            .pick_file()
    });
}

fn register_with_picker(
    host: &HostChannel,
    profile: &Path,
    dialog: Arc<Mutex<()>>,
    pick: impl Fn() -> Option<PathBuf> + Send + Sync + 'static,
) {
    let path = profile.join(HISTORY);
    let reader = path.clone();
    bind(host, COMMANDS[0], move |_| {
        if !reader.try_exists().map_err(|error| error.to_string())? {
            return Ok(json!([]));
        }
        let archive = read_archive(&library::read_text(&reader, MAX_HISTORY_BYTES)?)?;
        serde_json::to_value(archive.runs).map_err(|error| error.to_string())
    });
    bind(host, COMMANDS[1], move |_| {
        let _dialog = dialog.lock().map_err(|error| error.to_string())?;
        let Some(selected) = pick() else {
            return Ok(Value::Null);
        };
        let source = selected.canonicalize().map_err(|error| error.to_string())?;
        if path.canonicalize().is_ok_and(|archive| archive == source) {
            return Err("Select an Electron campaign SQLite file outside the NSH archive".into());
        }
        let archive = read_electron(&selected)?;
        let content = serde_json::to_string(&archive).map_err(|error| error.to_string())?;
        if content.len() as u64 > MAX_HISTORY_BYTES {
            return Err("Campaign history exceeds the supported size".into());
        }
        let runs = serde_json::to_value(archive.runs).map_err(|error| error.to_string())?;
        if !library::read_text(&path, MAX_HISTORY_BYTES).is_ok_and(|saved| saved == content) {
            library::write_atomic(&path, content.as_bytes()).map_err(|error| error.to_string())?;
        }
        Ok(runs)
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_archive_keeps_interlude_separately_and_closes_active_interlude() {
        let raw = json!({"version": 1, "runs": [
            {"id": 2, "status": "running", "startedAt": 1000, "completedAt": null,
             "lastCheckpointAt": 6000, "totalElapsedMs": 5000, "currentSegment": "interlude",
             "segments": [1000, 1000, 1000, 1000, 1000]},
            {"id": 1, "status": "completed", "startedAt": 0, "completedAt": 4000,
             "lastCheckpointAt": 4000, "totalElapsedMs": 4000, "currentSegment": "act4",
             "segments": [1000, 1000, 1000, 1000, null]}
        ]})
        .to_string();
        let migrated = read_archive(&raw).unwrap();
        let value = serde_json::to_value(&migrated).unwrap();
        assert_eq!(value["version"], 2);
        assert_eq!(value["runs"][0]["status"], "completed");
        assert_eq!(value["runs"][0]["completedAt"], 6000);
        assert_eq!(
            value["runs"][0]["segments"],
            json!([1000, 1000, 1000, 1000, null, null])
        );
        assert_eq!(value["runs"][0]["legacyInterludeMs"], 1000);
        assert_eq!(value["runs"][1]["legacyInterludeMs"], Value::Null);
        assert!(read_archive(&serde_json::to_string(&migrated).unwrap()).is_ok());
    }

    #[test]
    fn legacy_progress_interlude_closes_only_incomplete_runs() {
        let raw = json!({"version": 2, "runs": [
            {"id": 2, "status": "running", "startedAt": 1000, "completedAt": null,
             "lastCheckpointAt": 6000, "totalElapsedMs": 5000, "currentSegment": "act4",
             "segments": [1000, 1000, 1000, 1000, null, null], "legacyInterludeMs": 1000},
            {"id": 1, "status": "completed", "startedAt": 0, "completedAt": 4500,
             "lastCheckpointAt": 4000, "totalElapsedMs": 4000, "currentSegment": "act4",
             "segments": [1000, 1000, 1000, 1000, null, null], "legacyInterludeMs": null}
        ]})
        .to_string();
        let mut archive = read_archive(&raw).unwrap();
        archive.runs[0].close_legacy_interlude(true);
        archive.runs[1].close_legacy_interlude(true);
        let value = serde_json::to_value(&archive).unwrap();
        assert_eq!(value["runs"][0]["status"], "completed");
        assert_eq!(value["runs"][0]["completedAt"], 6000);
        assert_eq!(value["runs"][0]["currentSegment"], "act4");
        assert_eq!(value["runs"][1]["completedAt"], 4500);
    }

    #[test]
    fn six_chapter_history_accepts_current_act_five_and_six() {
        let raw = json!({"version": 2, "runs": [{"id": 1, "status": "completed", "startedAt": 0,
            "completedAt": 6000, "lastCheckpointAt": 6000, "totalElapsedMs": 6000,
            "currentSegment": "act6", "segments": [1000,1000,1000,1000,1000,1000],
            "legacyInterludeMs": null}]})
        .to_string();
        assert_eq!(
            serde_json::to_value(read_archive(&raw).unwrap()).unwrap()["runs"][0]["segments"],
            json!([1000, 1000, 1000, 1000, 1000, 1000])
        );
        assert_eq!(Segment::parse("act5").unwrap().chapter_index(), Some(4));
        assert_eq!(Segment::parse("act6").unwrap().chapter_index(), Some(5));
    }
}
