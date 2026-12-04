//! Read a closed Electron campaign database into the independent NSH history archive.
mod sqlite;

use crate::{bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{self, Read},
    os::windows::fs::OpenOptionsExt,
    path::Path,
    sync::{Arc, Mutex},
};
use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;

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
    Interlude,
}

impl Segment {
    fn parse(key: &str) -> Result<Self, String> {
        match key {
            "act1" => Ok(Self::Act1),
            "act2" => Ok(Self::Act2),
            "act3" => Ok(Self::Act3),
            "act4" => Ok(Self::Act4),
            "interlude" => Ok(Self::Interlude),
            _ => Err("Unknown campaign SQLite segment".into()),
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
    segments: [Option<u64>; 5],
}

#[derive(Deserialize, Serialize)]
struct Archive {
    version: u8,
    runs: Vec<Run>,
}

impl Archive {
    fn validate(&self) -> Result<(), String> {
        if self.runs.is_empty() {
            return Err("No campaign runs found".into());
        }
        if self.version != 1
            || self.runs.windows(2).any(|pair| pair[0].id <= pair[1].id)
            || self.runs.iter().any(|run| {
                run.id == 0
                    || run.completed_at.is_some() != (run.status == Status::Completed)
                    || run
                        .segments
                        .iter()
                        .flatten()
                        .try_fold(0u64, |sum, &ms| sum.checked_add(ms))
                        .is_none_or(|total| total > run.total_elapsed_ms)
            })
        {
            return Err("Invalid campaign history records".into());
        }
        Ok(())
    }
}

fn snapshot_file(source: &Path, destination: &Path) -> Result<(), String> {
    // Keep a read-sharing handle open throughout the copy. Windows refuses this
    // while another handle can write or replace the database.
    let input = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(source)
        .map_err(|error| {
            format!("Could not read campaign SQLite. Close Electron and try again: {error}")
        })?;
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
    let metadata = input.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_DATABASE_BYTES {
        return Err("Invalid campaign SQLite file or size".into());
    }
    let mut output = File::create_new(destination).map_err(|error| error.to_string())?;
    let copied = io::copy(&mut input.take(MAX_DATABASE_BYTES + 1), &mut output)
        .map_err(|error| error.to_string())?;
    if copied != metadata.len() {
        return Err("Campaign SQLite changed while reading".into());
    }
    Ok(())
}

fn read_electron(source: &Path) -> Result<Archive, String> {
    // SQLite can recover/read WAL bookkeeping next to the copy, never next to the source.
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
            segments: [None; 5],
        });
    }
    let mut segments =
        db.prepare(c"SELECT run_id, segment_key, elapsed_ms FROM campaign_segments")?;
    while segments.next()? {
        let run = *index
            .get(&segments.number(0)?)
            .ok_or("Campaign segment refers to a missing run")?;
        let key = Segment::parse(segments.text(1)?)?;
        if runs[run].segments[key as usize]
            .replace(segments.number(2)?)
            .is_some()
        {
            return Err("Duplicate campaign SQLite run segment".into());
        }
    }
    let archive = Archive { version: 1, runs };
    archive.validate()?;
    Ok(archive)
}

pub fn register(host: &HostChannel, profile: &Path, dialog: Arc<Mutex<()>>) {
    let path = profile.join("campaign-history-v1.json");
    let reader = path.clone();
    bind(host, "campaignHistory.read", move |_| {
        if !reader.try_exists().map_err(|error| error.to_string())? {
            return Ok(json!([]));
        }
        let archive: Archive =
            serde_json::from_str(&library::read_text(&reader, MAX_HISTORY_BYTES)?)
                .map_err(|error| format!("Invalid campaign history: {error}"))?;
        archive.validate()?;
        serde_json::to_value(archive.runs).map_err(|error| error.to_string())
    });
    bind(host, "campaignHistory.import", move |_| {
        let _dialog = dialog.lock().map_err(|error| error.to_string())?;
        let Some(selected) = rfd::FileDialog::new()
            .add_filter("Electron campaign SQLite", &["sqlite"])
            .set_file_name("campaign.sqlite")
            .pick_file()
        else {
            return Ok(Value::Null);
        };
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
