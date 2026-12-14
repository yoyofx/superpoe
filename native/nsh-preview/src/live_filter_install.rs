//! Explicit filter installation. The Electron library is never an ownership record.
use crate::library;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

const MAX_FILTER_BYTES: usize = 16 * 1024 * 1024;
const MAX_RECORD_BYTES: u64 = 2 * 1024 * 1024;
const CONFIRMATION_TTL: Duration = Duration::from_secs(300);
const UNOWNED: &str = "The file is no longer owned by this NSH installation; it was kept.";
const COLLISION: &str = "A file already exists at the confirmed path; it was kept.";

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Identity {
    device: u64,
    file: u64,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Installation {
    id: String,
    path: PathBuf,
    directory: Identity,
    file: Identity,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    plan: Option<InstalledPlan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<RefreshSource>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pending_refresh: Option<RefreshWrite>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    sounds: Vec<InstalledSound>,
}

impl Installation {
    fn plan_key(&self) -> Option<String> {
        // Older priced records already carry the identity. Older static records have no scope.
        if let Some(source) = &self.source {
            return Some(source.key());
        }
        self.plan.as_ref().map(InstalledPlan::key)
    }

    fn apply_pending(&mut self) {
        let pending = self
            .pending_refresh
            .take()
            .expect("verified pending filter");
        self.file = pending.file;
        self.sha256 = pending.sha256;
        if let Some(replacement) = pending.replacement {
            (self.plan, self.source) = replacement.parts(pending.applied_at_ms);
        } else if let (Some(source), Some(quoted_at)) = (&mut self.source, pending.quoted_at) {
            source.quoted_at = quoted_at;
            source.applied_at_ms = pending.applied_at_ms;
        }
    }

    fn recover_regeneration(mut self) -> Self {
        // If the filter was replaced but its record was not finalized, use the source
        // paired with the verified replacement, including transitions to/from static.
        if self
            .pending_refresh
            .as_ref()
            .is_some_and(|pending| pending.replacement.is_some())
            && open_owned(&self, false).is_ok_and(|(_, _, _, pending)| pending)
        {
            self.apply_pending();
        }
        self
    }

    fn verified_file_updated_at(&self) -> Option<i64> {
        let (_folder, file, identity, _) = open_owned(self, false).ok()?;
        let modified = file.metadata().ok()?.modified().ok()?;
        check_current_file(&self.path, &file, identity).ok()?;
        // Refreshed quote state can advance even when no file was written.
        Some(chrono::DateTime::<chrono::Utc>::from(modified).timestamp_millis())
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InstalledSound {
    relative: String,
    directory: Identity,
    file: Identity,
    sha256: String,
}

pub struct SelectedSound {
    pub relative: String,
    pub bytes: Vec<u8>,
}

struct StagedSound {
    record: InstalledSound,
    parents: Vec<Folder>,
    path: PathBuf,
    temporary: Option<tempfile::NamedTempFile>,
}

struct OwnedSound {
    path: PathBuf,
    parents: Vec<Folder>,
    file: File,
    identity: Identity,
}

impl OwnedSound {
    fn check_path(&self, root: &Folder) -> Result<(), String> {
        root.check()?;
        for parent in &self.parents {
            parent.check()?;
        }
        check_current_file(&self.path, &self.file, self.identity)
    }

    fn remove(self, root: &Folder) -> Result<(), String> {
        // Deletion opens the file with exclusive sharing on Windows.
        root.check()?;
        for parent in &self.parents {
            parent.check()?;
        }
        delete_verified(&self.path, self.file, self.identity)
    }
}

#[derive(Clone, Copy)]
enum FileAccess {
    ReplaceFilter,
    KeepSound,
    Delete,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstalledPlan {
    pub library: PathBuf,
    pub realm: String,
    pub league: String,
    pub plan_id: String,
}

impl InstalledPlan {
    fn key(&self) -> String {
        plan_key(&self.library, &self.realm, &self.league, &self.plan_id)
    }

    fn valid(&self) -> bool {
        self.library.is_absolute() && matches!(self.realm.as_str(), "cn" | "global")
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum InstallSource {
    Static(InstalledPlan),
    Priced(RefreshSource),
}

impl InstallSource {
    fn key(&self) -> String {
        match self {
            Self::Static(plan) => plan.key(),
            Self::Priced(source) => source.key(),
        }
    }

    fn parts(self, applied_at_ms: Option<i64>) -> (Option<InstalledPlan>, Option<RefreshSource>) {
        match self {
            Self::Static(plan) => (Some(plan), None),
            Self::Priced(mut source) => {
                source.applied_at_ms = applied_at_ms;
                (None, Some(source))
            }
        }
    }

    fn valid(&self) -> bool {
        match self {
            Self::Static(plan) => plan.valid(),
            Self::Priced(source) => source.valid(),
        }
    }
}

#[derive(PartialEq, Eq)]
pub struct RegenerationInput {
    pub source: InstallSource,
    pub fingerprint: String,
    pub quote_key: Option<String>,
    pub revision: u64,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RefreshSource {
    pub library: PathBuf,
    /// Imported NSH plans use a separate library; Electron remains the external quote source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quote_library: Option<PathBuf>,
    pub realm: String,
    pub league: String,
    pub plan_id: String,
    pub fingerprint: String,
    pub quoted_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub applied_at_ms: Option<i64>,
}

impl RefreshSource {
    fn key(&self) -> String {
        plan_key(&self.library, &self.realm, &self.league, &self.plan_id)
    }

    fn valid(&self) -> bool {
        self.library.is_absolute()
            && self
                .quote_library
                .as_ref()
                .is_none_or(|path| path.is_absolute())
            && matches!(self.realm.as_str(), "cn" | "global")
            && is_hex(&self.fingerprint, 64)
            && quote_time(&self.quoted_at).is_some()
    }

    pub fn last_applied_ms(&self) -> i64 {
        self.applied_at_ms
            .max(quote_time(&self.quoted_at))
            .unwrap_or_default()
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RefreshWrite {
    file: Identity,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    quoted_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    applied_at_ms: Option<i64>,
    // Present only during a manual regeneration. The replacement may change the refresh source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    replacement: Option<InstallSource>,
}

impl RefreshWrite {
    fn valid_for(&self, entry: &Installation) -> bool {
        is_hex(&self.sha256, 64)
            && match &self.replacement {
                Some(source) => {
                    self.quoted_at.is_none()
                        && source.valid()
                        && entry.plan_key() == Some(source.key())
                }
                None => {
                    entry.source.is_some()
                        && self.quoted_at.as_deref().and_then(quote_time).is_some()
                }
            }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Records {
    schema_version: u8,
    installed: Vec<Installation>,
}

pub struct Installer {
    root: PathBuf,
    pending: Mutex<Option<Confirmation>>,
}

struct Folder {
    path: PathBuf,
    identity: Identity,
    // Windows keeps the directory open without FILE_SHARE_DELETE through confirmation.
    _handle: File,
}

struct Confirmation {
    id: String,
    created: Instant,
    action: RequestedAction,
}

enum RequestedAction {
    Install {
        folder: Folder,
        path: PathBuf,
        text: String,
        source: InstallSource,
        sounds: Vec<SelectedSound>,
    },
    Uninstall(Installation),
    Regenerate {
        record: Installation,
        text: String,
        input: RegenerationInput,
    },
}

enum FilterUpdate<'a> {
    Quote(&'a RefreshSource, &'a str),
    Regenerate(InstallSource),
}

fn id() -> Result<String, String> {
    let mut random = [0u8; 16];
    getrandom::fill(&mut random).map_err(|error| error.to_string())?;
    Ok(random.iter().map(|byte| format!("{byte:02x}")).collect())
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn plan_key(library: &Path, realm: &str, league: &str, plan_id: &str) -> String {
    let library: PathBuf = Path::new(&display(library)).components().collect();
    let identity = json!([library.to_string_lossy(), realm, league, plan_id]);
    digest(identity.to_string().as_bytes())
}

fn check_text(text: &str) -> Result<(), String> {
    if text.trim().is_empty() || text.len() > MAX_FILTER_BYTES || text.contains('\0') {
        return Err("Invalid filter preview text.".into());
    }
    Ok(())
}

pub fn quote_time(text: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(text)
        .ok()
        .map(|date| date.timestamp_millis())
}

fn is_hex(text: &str, length: usize) -> bool {
    text.len() == length && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn marker(id: &str) -> String {
    format!("# SuperPoE2 NSH managed filter {id}\n")
}

pub fn filename(name: &str) -> Result<String, String> {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let device = matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix).is_some_and(|number| {
            matches!(
                number,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    if name.is_empty()
        || name.trim() != name
        || name.ends_with('.')
        || device
        || name
            .chars()
            .any(|ch| ch.is_control() || "<>:\"/\\|?*".contains(ch))
    {
        return Err("The plan name cannot be used as a filter filename.".into());
    }
    Ok(format!("{name}.filter"))
}

fn validate_sound_path(relative: &str) -> Result<(), String> {
    if relative.len() > 960 || relative.split('/').any(|part| filename(part).is_err()) {
        return Err(format!("Invalid relative filter sound path: {relative}"));
    }
    Ok(())
}

pub fn sound_paths(text: &str, filter_name: &str) -> Result<Vec<String>, String> {
    check_text(text)?;
    let mut names = Vec::new();
    let mut seen = HashSet::new();
    for line in text.lines() {
        let line = line.trim_start();
        let Some((command, value)) = line.split_once(char::is_whitespace) else {
            continue;
        };
        if !(command.eq_ignore_ascii_case("CustomAlertSound")
            || command.eq_ignore_ascii_case("CustomAlertSoundOptional"))
        {
            continue;
        }
        let relative = value
            .trim_start()
            .strip_prefix('"')
            .and_then(|part| part.split_once('"'))
            .map(|(path, _)| path)
            .ok_or("Invalid filter sound directive.")?;
        validate_sound_path(relative)?;
        if seen.insert(relative) {
            names.push(relative.to_owned());
        }
    }
    if names.len() >= 64 {
        return Err("Select at most 63 filter sounds.".into());
    }
    let paths: HashSet<_> = std::iter::once(filter_name.to_uppercase())
        .chain(names.iter().map(|name| name.to_uppercase()))
        .collect();
    if paths.len() != names.len() + 1
        || paths.iter().any(|path| {
            path.match_indices('/')
                .any(|(index, _)| paths.contains(&path[..index]))
        })
    {
        return Err("Filter installation paths conflict.".into());
    }
    Ok(names)
}

fn display(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => rest.into(),
        _ => text.into_owned(),
    }
}

impl Folder {
    fn open(path: &Path) -> io::Result<Self> {
        let path = fs::canonicalize(path)?;
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::{
                FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
                FILE_SHARE_WRITE,
            };
            options
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE);
        }
        let handle = options.open(&path)?;
        if !handle.metadata()?.is_dir() || !plain_entry(&path)? {
            return Err(io::Error::other("Select an existing regular folder."));
        }
        let (identity, _) = identity(&handle)?;
        Ok(Self {
            path,
            identity,
            _handle: handle,
        })
    }

    fn check(&self) -> Result<(), String> {
        let actual = Self::open(&self.path).map_err(|error| error.to_string())?;
        if actual.path != self.path || actual.identity != self.identity {
            return Err("The confirmed folder changed. Select it again.".into());
        }
        Ok(())
    }
}

fn sound_parents(
    root: &Folder,
    relative: &str,
    create: bool,
) -> Result<Option<Vec<Folder>>, String> {
    let mut parents = Vec::new();
    let mut path = root.path.clone();
    if let Some((directories, _)) = relative.rsplit_once('/') {
        for name in directories.split('/') {
            path.push(name);
            if create {
                match fs::create_dir(&path) {
                    Ok(()) => (),
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
                    Err(error) => return Err(error.to_string()),
                }
            }
            match plain_entry(&path) {
                Ok(true) => (),
                Err(error) if !create && error.kind() == io::ErrorKind::NotFound => {
                    return Ok(None);
                }
                _ => {
                    return Err(format!(
                        "Use a regular folder for filter sound: {relative}."
                    ));
                }
            }
            let parent = Folder::open(&path).map_err(|error| error.to_string())?;
            if parent.path != path {
                return Err(format!("The filter sound folder changed: {relative}."));
            }
            parents.push(parent);
        }
    }
    Ok(Some(parents))
}

fn require_vacant(path: &Path, collision: &str) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(_) => Err(collision.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn stage_file(
    folder: &Folder,
    bytes: &[u8],
) -> Result<(tempfile::NamedTempFile, Identity), String> {
    folder.check()?;
    let mut temporary = tempfile::NamedTempFile::new_in(&folder.path).map_err(|e| e.to_string())?;
    temporary
        .write_all(bytes)
        .and_then(|_| temporary.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    let (file, _) = identity(temporary.as_file()).map_err(|e| e.to_string())?;
    Ok((temporary, file))
}

fn audio_collision(relative: &str) -> String {
    format!("A file already exists at the filter sound path; it was kept: {relative}.")
}

fn publish_file(
    temporary: tempfile::NamedTempFile,
    path: &Path,
    collision: &str,
) -> Result<(), String> {
    temporary
        .persist_noclobber(path)
        .map(|_| ())
        .map_err(|error| {
            if error.error.kind() == io::ErrorKind::AlreadyExists {
                collision.into()
            } else {
                error.error.to_string()
            }
        })
}

impl Installer {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            pending: Mutex::new(None),
        }
    }

    fn records_path(&self) -> PathBuf {
        self.root.join("live-filter-installations.v1.json")
    }

    fn read(&self) -> Result<Records, String> {
        let path = self.records_path();
        if !path.try_exists().map_err(|e| e.to_string())? {
            return Ok(Records {
                schema_version: 1,
                installed: Vec::new(),
            });
        }
        let content = library::read_text(&path, MAX_RECORD_BYTES)?;
        let records: Records = serde_json::from_str(&content)
            .map_err(|_| "Invalid NSH filter installation records.")?;
        if records.schema_version != 1
            || records.installed.iter().any(|entry| {
                !entry.path.is_absolute()
                    || !entry
                        .path
                        .extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("filter"))
                    || !is_hex(&entry.id, 32)
                    || !is_hex(&entry.sha256, 64)
                    || entry.sounds.len() >= 64
                    || entry.sounds.iter().any(|sound| {
                        validate_sound_path(&sound.relative).is_err() || !is_hex(&sound.sha256, 64)
                    })
                    || entry.plan.as_ref().is_some_and(|plan| !plan.valid())
                    || entry.source.as_ref().is_some_and(|source| !source.valid())
                    || entry
                        .pending_refresh
                        .as_ref()
                        .is_some_and(|pending| !pending.valid_for(entry))
            })
        {
            return Err("Invalid NSH filter installation records.".into());
        }
        Ok(records)
    }

    fn save(&self, records: &Records) -> Result<(), String> {
        let bytes = serde_json::to_vec(records).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_RECORD_BYTES {
            return Err("Too many NSH filter installation records.".into());
        }
        library::write_atomic(&self.records_path(), &bytes).map_err(|e| e.to_string())
    }

    fn lock_records(&self) -> Result<File, String> {
        fs::create_dir_all(&self.root).map_err(|e| e.to_string())?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.root.join("live-filter-installations.lock"))
            .map_err(|e| e.to_string())?;
        file.lock().map_err(|e| e.to_string())?;
        Ok(file)
    }

    pub fn list(&self) -> Result<Value, String> {
        let items: Vec<_> = self.read()?.installed.into_iter().map(Installation::recover_regeneration).map(|entry| {
            json!({
                "id": entry.id, "path": display(&entry.path), "name": entry.path.file_name(), "planKey": entry.plan_key(),
                "refreshRealm": entry.source.as_ref().map(|source| &source.realm),
            })
        }).collect();
        Ok(json!(items))
    }

    pub fn file_updated_times(
        &self,
        keys: HashSet<String>,
    ) -> Result<HashMap<String, Option<i64>>, String> {
        let mut times: HashMap<_, _> = keys.into_iter().map(|key| (key, None)).collect();
        if !times.is_empty() {
            for entry in self.read()?.installed {
                if let Some(key) = entry.plan_key()
                    && let Some(time) = times.get_mut(&key)
                {
                    *time = (*time).max(entry.verified_file_updated_at());
                }
            }
        }
        Ok(times)
    }

    pub fn prepare_install(
        &self,
        folder: &Path,
        filename: &str,
        text: &str,
        source: InstallSource,
        sounds: Vec<SelectedSound>,
    ) -> Result<Value, String> {
        check_text(text)?;
        let folder = Folder::open(folder).map_err(|error| error.to_string())?;
        let path = folder.path.join(filename);
        self.prepare(RequestedAction::Install {
            folder,
            path,
            text: text.to_owned(),
            source,
            sounds,
        })
    }

    pub fn prepare_uninstall(&self, id: &str) -> Result<Value, String> {
        let record = self
            .read()?
            .installed
            .into_iter()
            .find(|entry| entry.id == id)
            .ok_or("This filter is not in the NSH installation records.")?;
        let plan_key = record.plan_key();
        let mut confirmation = self.prepare(RequestedAction::Uninstall(record))?;
        confirmation["planKey"] = json!(plan_key);
        Ok(confirmation)
    }

    pub fn prepare_regenerate(
        &self,
        id: &str,
        text: &str,
        input: RegenerationInput,
    ) -> Result<Value, String> {
        check_text(text)?;
        let key = input.source.key();
        let record = self
            .read()?
            .installed
            .into_iter()
            .find(|entry| entry.id == id && entry.plan_key().as_deref() == Some(key.as_str()))
            .ok_or("This installation does not belong to the selected filter plan.")?;
        open_owned(&record, false)?;
        self.prepare(RequestedAction::Regenerate {
            record,
            text: text.into(),
            input,
        })
    }

    fn prepare(&self, action: RequestedAction) -> Result<Value, String> {
        let id = id()?;
        let (path, kind) = match &action {
            RequestedAction::Install { path, .. } => (path, "install"),
            RequestedAction::Uninstall(entry) => (&entry.path, "uninstall"),
            RequestedAction::Regenerate { record, .. } => (&record.path, "regenerate"),
        };
        let paths = match &action {
            RequestedAction::Install { sounds, .. } => sounds
                .iter()
                .map(|sound| sound.relative.as_str())
                .collect::<Vec<_>>(),
            RequestedAction::Uninstall(_) | RequestedAction::Regenerate { .. } => Vec::new(),
        };
        let response = json!({ "id": id, "path": display(path), "kind": kind, "sounds": paths });
        *self.pending.lock().map_err(|e| e.to_string())? = Some(Confirmation {
            id,
            created: Instant::now(),
            action,
        });
        Ok(response)
    }

    pub fn cancel(&self, id: &str) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|e| e.to_string())?;
        if pending.as_ref().is_some_and(|entry| entry.id == id) {
            *pending = None;
        }
        Ok(Value::Null)
    }

    pub fn confirm(
        &self,
        id: &str,
        regeneration: Option<RegenerationInput>,
    ) -> Result<Value, String> {
        let approval = {
            let mut pending = self.pending.lock().map_err(|e| e.to_string())?;
            if !pending.as_ref().is_some_and(|entry| entry.id == id) {
                return Err("The filter confirmation changed. Select the action again.".into());
            }
            pending.take().unwrap()
        };
        if approval.created.elapsed() >= CONFIRMATION_TTL {
            return Err("The filter confirmation expired. Select the action again.".into());
        }
        let _lock = self.lock_records()?;
        let mut records = self.read()?;
        match approval.action {
            RequestedAction::Install {
                folder,
                path,
                text,
                source,
                sounds,
            } => self.install(
                &mut records,
                &folder,
                path,
                text,
                source,
                approval.id,
                sounds,
            )?,
            RequestedAction::Uninstall(record) => self.uninstall(&mut records, record)?,
            RequestedAction::Regenerate {
                record,
                text,
                input,
            } => {
                if regeneration.as_ref() != Some(&input) {
                    return Err(
                        "The filter preview changed. Generate it again before updating.".into(),
                    );
                }
                let index = records
                    .installed
                    .iter()
                    .position(|entry| entry == &record)
                    .ok_or("The NSH installation record changed. Generate the preview again.")?;
                self.replace_filter(
                    &mut records,
                    index,
                    &text,
                    FilterUpdate::Regenerate(input.source),
                )?;
            }
        }
        self.list()
    }

    fn install(
        &self,
        records: &mut Records,
        folder: &Folder,
        path: PathBuf,
        text: String,
        source: InstallSource,
        id: String,
        sounds: Vec<SelectedSound>,
    ) -> Result<(), String> {
        folder.check()?;
        require_vacant(&path, COLLISION)?;
        if records.installed.iter().any(|entry| entry.path == path) {
            return Err("Uninstall the previous NSH record before installing here again.".into());
        }
        // Check every destination before creating any needed subdirectories.
        for sound in &sounds {
            if let Some(_parents) = sound_parents(folder, &sound.relative, false)? {
                require_vacant(
                    &folder.path.join(&sound.relative),
                    &audio_collision(&sound.relative),
                )?;
            }
        }
        let mut staged = Vec::new();
        for sound in sounds {
            let parents = sound_parents(folder, &sound.relative, true)?
                .ok_or("Missing filter sound folder.")?;
            let parent = parents.last().unwrap_or(folder);
            let (temporary, file) = stage_file(parent, &sound.bytes)?;
            let record = InstalledSound {
                relative: sound.relative,
                directory: parent.identity,
                file,
                sha256: digest(&sound.bytes),
            };
            staged.push(StagedSound {
                path: folder.path.join(&record.relative),
                record,
                parents,
                temporary: Some(temporary),
            });
        }
        let content = format!("{}{text}", marker(&id));
        let (temporary, file) = stage_file(folder, content.as_bytes())?;
        let (plan, source) = source.parts(Some(chrono::Utc::now().timestamp_millis()));
        // Reserve ownership before exposing the game file. If interrupted, a missing record target can be uninstalled.
        records.installed.push(Installation {
            id,
            path: path.clone(),
            directory: folder.identity,
            file,
            sha256: digest(content.as_bytes()),
            plan,
            source,
            pending_refresh: None,
            sounds: staged.iter().map(|sound| sound.record.clone()).collect(),
        });
        self.save(records)?;
        let mut published = 0;
        let result = (|| {
            for sound in &mut staged {
                folder.check()?;
                for parent in &sound.parents {
                    parent.check()?;
                }
                publish_file(
                    sound.temporary.take().unwrap(),
                    &sound.path,
                    &audio_collision(&sound.record.relative),
                )?;
                published += 1;
            }
            folder.check()?;
            publish_file(temporary, &path, COLLISION)
        })();
        if let Err(error) = result {
            for sound in &records.installed.last().unwrap().sounds[..published] {
                open_sound(folder, sound, FileAccess::Delete)
                    .and_then(|owned| match owned {
                        Some(owned) => owned.remove(folder),
                        None => Ok(()),
                    })
                    .map_err(|rollback| {
                        format!("{error} Could not roll back the installed sound: {rollback}")
                    })?;
            }
            records.installed.pop();
            self.save(records).map_err(|rollback| {
                format!("{error} The reservation could not be cleared: {rollback}")
            })?;
            return Err(error);
        }
        Ok(())
    }

    fn uninstall(&self, records: &mut Records, approved: Installation) -> Result<(), String> {
        let index = records
            .installed
            .iter()
            .position(|entry| {
                entry.id == approved.id
                    && entry.file == approved.file
                    && entry.path == approved.path
            })
            .ok_or("The NSH installation record changed. Select the action again.")?;
        let sounds = if approved.sounds.is_empty() {
            None
        } else {
            let parent = approved.path.parent().ok_or(UNOWNED)?;
            let folder = Folder::open(parent).map_err(|_| UNOWNED)?;
            if folder.path != parent || folder.identity != approved.directory {
                return Err(UNOWNED.into());
            }
            let mut files = Vec::new();
            for sound in &approved.sounds {
                if let Some(sound) = open_sound(&folder, sound, FileAccess::Delete)? {
                    files.push(sound);
                }
            }
            Some((folder, files))
        };
        match fs::symlink_metadata(&approved.path) {
            Ok(_) => remove_owned(&records.installed[index])?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
        if let Some((folder, sounds)) = sounds {
            for sound in sounds {
                sound.remove(&folder)?;
            }
        }
        records.installed.remove(index);
        self.save(records)
    }

    pub fn refresh_candidates(&self) -> Result<Vec<(String, RefreshSource)>, String> {
        Ok(self
            .read()?
            .installed
            .into_iter()
            .map(Installation::recover_regeneration)
            .filter_map(|entry| entry.source.map(|source| (entry.id, source)))
            .collect())
    }

    pub fn refresh_source(&self, id: &str) -> Result<RefreshSource, String> {
        self.read()?
            .installed
            .into_iter()
            .find(|entry| entry.id == id)
            .map(Installation::recover_regeneration)
            .and_then(|entry| entry.source)
            .ok_or_else(|| "This filter has no automatic refresh source.".into())
    }

    pub fn refresh(
        &self,
        id: &str,
        text: &str,
        source: &RefreshSource,
        quoted_at: &str,
    ) -> Result<Value, String> {
        check_text(text)?;
        let _lock = self.lock_records()?;
        let mut records = self.read()?;
        let index = records
            .installed
            .iter()
            .position(|entry| entry.id == id)
            .ok_or("This filter has no automatic refresh source.")?;
        Ok(json!(self.replace_filter(
            &mut records,
            index,
            text,
            FilterUpdate::Quote(source, quoted_at)
        )?))
    }

    fn replace_filter(
        &self,
        records: &mut Records,
        index: usize,
        text: &str,
        update: FilterUpdate<'_>,
    ) -> Result<bool, String> {
        let entry = &mut records.installed[index];
        let (folder, original, current, using_pending) = open_owned(entry, false)?;
        let name = entry
            .path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or(UNOWNED)?;
        for relative in sound_paths(text, name)? {
            if !entry.sounds.iter().any(|sound| sound.relative == relative) {
                return Err(format!(
                    "Updating the filter needs an uninstalled sound: {relative}. Reinstall to add it."
                ));
            }
        }
        // Keep read handles through the filter replacement. Windows allows other readers
        // (including the game) while denying writes, renames and deletes of these assets.
        let sounds = entry
            .sounds
            .iter()
            .map(|sound| {
                open_sound(&folder, sound, FileAccess::KeepSound)
                    .map_err(|_| changed_sound(sound))?
                    .ok_or_else(|| {
                        format!(
                            "Installed filter sound is missing: {}. The filter was kept.",
                            sound.relative
                        )
                    })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let had_pending = entry.pending_refresh.is_some();
        if using_pending {
            entry.apply_pending();
        } else {
            entry.pending_refresh = None;
        }
        let (quoted_at, replacement) = match update {
            FilterUpdate::Quote(expected, quoted_at) => {
                let source = entry
                    .source
                    .as_ref()
                    .ok_or("This filter has no automatic refresh source.")?;
                if source.fingerprint != expected.fingerprint
                    || source.key() != expected.key()
                    || source.quote_library != expected.quote_library
                {
                    return Err("The installed filter source changed during refresh. It will be checked again.".into());
                }
                let timestamp = quote_time(quoted_at).ok_or("Invalid filter quote time.")?;
                if quote_time(&source.quoted_at).is_none_or(|previous| timestamp <= previous) {
                    if had_pending {
                        self.save(records)?;
                    }
                    return Ok(false);
                }
                (Some(quoted_at.into()), None)
            }
            FilterUpdate::Regenerate(source) => (None, Some(source)),
        };
        let content = format!("{}{text}", marker(&entry.id));
        let mut pending = RefreshWrite {
            file: entry.file,
            sha256: digest(content.as_bytes()),
            quoted_at,
            applied_at_ms: Some(chrono::Utc::now().timestamp_millis()),
            replacement,
        };
        if pending.sha256 == entry.sha256 {
            folder.check()?;
            check_current_file(&entry.path, &original, current)?;
            entry.pending_refresh = Some(pending);
            entry.apply_pending();
            self.save(records)?;
            return Ok(false);
        }
        let path = entry.path.clone();
        let (temporary, file) = stage_file(&folder, content.as_bytes())?;
        // Keep both known identities across a crash between recording intent and replacing the file.
        pending.file = file;
        entry.pending_refresh = Some(pending);
        self.save(records)?;
        let replacement = (|| {
            folder.check()?;
            for (opened, sound) in sounds.iter().zip(&records.installed[index].sounds) {
                opened
                    .check_path(&folder)
                    .map_err(|_| changed_sound(sound))?;
                // Other platforms do not enforce Windows' sharing mode.
                #[cfg(not(windows))]
                check_sound_digest(&opened.file, sound).map_err(|_| changed_sound(sound))?;
            }
            replace_verified(temporary, &path, &original, current)
        })();
        if let Err(error) = replacement {
            records.installed[index].pending_refresh = None;
            if let Err(rollback) = self.save(records) {
                log::warn!("Could not clear failed NSH filter refresh record: {rollback}");
            }
            return Err(error);
        }
        let installed = File::open(&path).map_err(|error| error.to_string())?;
        if identity(&installed).map_err(|error| error.to_string())? != (file, 1) {
            return Err("The refreshed file could not be verified at the confirmed path.".into());
        }
        records.installed[index].apply_pending();
        if let Err(error) = self.save(records) {
            // The durable pending entry can still verify the new file on the next scan or uninstall.
            log::warn!("Could not finalize NSH filter refresh record: {error}");
        }
        Ok(true)
    }
}

fn plain_entry(path: &Path) -> io::Result<bool> {
    let metadata = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        Ok(metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0)
    }
    #[cfg(not(windows))]
    Ok(!metadata.file_type().is_symlink())
}

#[cfg(windows)]
fn identity(file: &File) -> io::Result<(Identity, u64)> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((
        Identity {
            device: info.dwVolumeSerialNumber.into(),
            file: (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
        },
        info.nNumberOfLinks.into(),
    ))
}

#[cfg(not(windows))]
fn identity(file: &File) -> io::Result<(Identity, u64)> {
    use std::os::unix::fs::MetadataExt;
    let info = file.metadata()?;
    Ok((
        Identity {
            device: info.dev(),
            file: info.ino(),
        },
        info.nlink(),
    ))
}

fn open_owned(
    record: &Installation,
    delete: bool,
) -> Result<(Folder, File, Identity, bool), String> {
    let path = &record.path;
    let parent = path.parent().ok_or(UNOWNED)?;
    let folder = Folder::open(parent).map_err(|_| UNOWNED)?;
    if folder.path != parent || folder.identity != record.directory {
        return Err(UNOWNED.into());
    }
    let access = if delete {
        FileAccess::Delete
    } else {
        FileAccess::ReplaceFilter
    };
    let (file, current) = open_regular(path, access)?;
    let pending = record
        .pending_refresh
        .as_ref()
        .filter(|pending| pending.file == current);
    if record.file != current && pending.is_none() {
        return Err(UNOWNED.into());
    }
    let mut bytes = Vec::new();
    let limit = MAX_FILTER_BYTES + 128;
    (&file)
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > limit
        || !bytes.starts_with(marker(&record.id).as_bytes())
        || digest(&bytes)
            != pending
                .map_or(&record.sha256, |value| &value.sha256)
                .as_str()
    {
        return Err(UNOWNED.into());
    }
    Ok((folder, file, current, pending.is_some()))
}

fn open_regular(path: &Path, access: FileAccess) -> Result<(File, Identity), String> {
    if !plain_entry(path).map_err(|_| UNOWNED)? {
        return Err(UNOWNED.into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            DELETE, FILE_FLAG_OPEN_REPARSE_POINT, FILE_GENERIC_READ, FILE_SHARE_DELETE,
            FILE_SHARE_READ,
        };
        let (mode, share) = match access {
            FileAccess::ReplaceFilter => (FILE_GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE),
            FileAccess::KeepSound => (FILE_GENERIC_READ, FILE_SHARE_READ),
            FileAccess::Delete => (FILE_GENERIC_READ | DELETE, 0),
        };
        options
            .access_mode(mode)
            .share_mode(share)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(not(windows))]
    let _ = access;
    let file = options.open(path).map_err(|error| error.to_string())?;
    let (current, links) = identity(&file).map_err(|_| UNOWNED)?;
    if !file.metadata().map_err(|_| UNOWNED)?.is_file() || links != 1 {
        return Err(UNOWNED.into());
    }
    Ok((file, current))
}

fn check_current_file(path: &Path, original: &File, expected: Identity) -> Result<(), String> {
    if !plain_entry(path).map_err(|_| UNOWNED)?
        || identity(original).map_err(|_| UNOWNED)? != (expected, 1)
    {
        return Err(UNOWNED.into());
    }
    let file = File::open(path).map_err(|_| UNOWNED)?;
    if identity(&file).map_err(|_| UNOWNED)? != (expected, 1) {
        return Err(UNOWNED.into());
    }
    Ok(())
}

#[cfg(windows)]
fn replace_verified(
    temporary: tempfile::NamedTempFile,
    path: &Path,
    original: &File,
    current: Identity,
) -> Result<(), String> {
    use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        DELETE, FILE_ATTRIBUTE_NORMAL, FILE_RENAME_INFO, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE, FileRenameInfoEx, SetFileAttributesW, SetFileInformationByHandle,
    };
    const REPLACE_IF_EXISTS: u32 = 1;
    const POSIX_SEMANTICS: u32 = 2;
    let temp_name: Vec<_> = temporary
        .path()
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect();
    if unsafe { SetFileAttributesW(temp_name.as_ptr(), FILE_ATTRIBUTE_NORMAL) } == 0 {
        return Err(io::Error::last_os_error().to_string());
    }
    let file = OpenOptions::new()
        .access_mode(DELETE)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .open(temporary.path())
        .map_err(|error| error.to_string())?;
    // The Win32 path conversion uses the terminating NUL even though FileNameLength excludes it.
    let target: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let filename_offset = std::mem::offset_of!(FILE_RENAME_INFO, FileName);
    let length = filename_offset + size_of_val(target.as_slice());
    let mut buffer = vec![
        0usize;
        length
            .max(size_of::<FILE_RENAME_INFO>())
            .div_ceil(size_of::<usize>())
    ];
    let info = buffer.as_mut_ptr().cast::<FILE_RENAME_INFO>();
    check_current_file(path, original, current)?;
    // POSIX rename replaces the directory entry atomically while the verified old file stays open.
    unsafe {
        (*info).Anonymous.Flags = POSIX_SEMANTICS | REPLACE_IF_EXISTS;
        (*info).FileNameLength = (size_of_val(target.as_slice()) - size_of::<u16>()) as u32;
        std::ptr::copy_nonoverlapping(
            target.as_ptr(),
            buffer
                .as_mut_ptr()
                .cast::<u8>()
                .add(filename_offset)
                .cast::<u16>(),
            target.len(),
        );
        if SetFileInformationByHandle(
            file.as_raw_handle(),
            FileRenameInfoEx,
            info.cast(),
            length as u32,
        ) == 0
        {
            return Err(format!(
                "Could not replace the installed filter: {}",
                io::Error::last_os_error()
            ));
        }
    }
    Ok(())
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ};

    #[test]
    fn replacement_writes_the_exact_path_at_every_buffer_alignment() {
        let dir = tempfile::tempdir().unwrap();
        let folder = Folder::open(dir.path()).unwrap();
        let names = ["短.filter", "短a.filter", "短ab.filter", "短abc.filter"];
        for name in names {
            let path = folder.path.join(name);
            fs::write(&path, b"old").unwrap();
            let original = OpenOptions::new()
                .read(true)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
                .open(&path)
                .unwrap();
            let (file, _) = identity(&original).unwrap();
            let mut temporary = tempfile::NamedTempFile::new_in(&folder.path).unwrap();
            temporary.write_all(b"new").unwrap();
            replace_verified(temporary, &path, &original, file).unwrap();
            assert_eq!(fs::read(path).unwrap(), b"new");
        }
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), names.len());
    }
}

#[cfg(not(windows))]
fn replace_verified(
    temporary: tempfile::NamedTempFile,
    path: &Path,
    original: &File,
    current: Identity,
) -> Result<(), String> {
    check_current_file(path, original, current)?;
    temporary
        .persist(path)
        .map(|_| ())
        .map_err(|error| error.error.to_string())
}

fn remove_owned(record: &Installation) -> Result<(), String> {
    let (folder, file, current, _) = open_owned(record, true)?;
    folder.check()?;
    delete_verified(&record.path, file, current)
}

fn changed_sound(sound: &InstalledSound) -> String {
    format!(
        "Installed filter sound changed or is unavailable: {}. The filter was kept.",
        sound.relative
    )
}

fn open_sound(
    root: &Folder,
    sound: &InstalledSound,
    access: FileAccess,
) -> Result<Option<OwnedSound>, String> {
    root.check()?;
    let Some(parents) = sound_parents(root, &sound.relative, false)? else {
        return Ok(None);
    };
    let parent = parents.last().unwrap_or(root);
    if parent.identity != sound.directory {
        return Err(UNOWNED.into());
    }
    let path = root.path.join(&sound.relative);
    match fs::symlink_metadata(&path) {
        Ok(_) => (),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    }
    let (file, current) = open_regular(&path, access)?;
    if sound.file != current {
        return Err(UNOWNED.into());
    }
    check_sound_digest(&file, sound)?;
    Ok(Some(OwnedSound {
        path,
        parents,
        file,
        identity: current,
    }))
}

fn check_sound_digest(mut file: &File, sound: &InstalledSound) -> Result<(), String> {
    let limit = nsh_core::audio::MAX_SOUND_BYTES;
    let mut bytes = Vec::new();
    file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > limit || digest(&bytes) != sound.sha256 {
        return Err(UNOWNED.into());
    }
    Ok(())
}

fn delete_verified(_path: &Path, file: File, _current: Identity) -> Result<(), String> {
    #[cfg(windows)]
    {
        // Delete the verified open file, with sharing denied throughout verification.
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_DISPOSITION_INFO, FileDispositionInfo, SetFileInformationByHandle,
        };
        let info = FILE_DISPOSITION_INFO { DeleteFile: true };
        if unsafe {
            SetFileInformationByHandle(
                file.as_raw_handle(),
                FileDispositionInfo,
                (&raw const info).cast(),
                size_of::<FILE_DISPOSITION_INFO>() as u32,
            )
        } == 0
        {
            return Err(io::Error::last_os_error().to_string());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        check_current_file(_path, &file, _current)?;
        fs::remove_file(_path).map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod sound_refresh_tests {
    use super::*;

    #[test]
    fn refresh_cannot_start_referencing_an_unmanaged_sound() {
        let fixture = tempfile::tempdir().unwrap();
        let game = fixture.path().join("game");
        fs::create_dir(&game).unwrap();
        let installer = Installer::new(fixture.path().join("profile"));
        let original = "Show\n    CustomAlertSound \"owned.ogg\"\n";
        let confirmation = installer
            .prepare_install(
                &game,
                "plan.filter",
                original,
                InstallSource::Priced(RefreshSource {
                    library: fixture.path().join("plans.json"),
                    quote_library: None,
                    realm: "global".into(),
                    league: "Fixture".into(),
                    plan_id: "default".into(),
                    fingerprint: digest(b"plan"),
                    quoted_at: "2026-01-01T00:00:00Z".into(),
                    applied_at_ms: None,
                }),
                vec![SelectedSound {
                    relative: "owned.ogg".into(),
                    bytes: b"fixture audio".to_vec(),
                }],
            )
            .unwrap();
        let id = confirmation["id"].as_str().unwrap();
        installer.confirm(id, None).unwrap();
        let record = fs::read(installer.records_path()).unwrap();
        fs::write(game.join("foreign.ogg"), b"unmanaged audio").unwrap();

        let error = installer
            .refresh(
                id,
                "Show\n    CustomAlertSoundOptional \"foreign.ogg\"\n",
                &installer.refresh_source(id).unwrap(),
                "2026-01-01T00:01:00Z",
            )
            .unwrap_err();
        assert!(error.contains("uninstalled sound: foreign.ogg"), "{error}");
        assert_eq!(
            fs::read_to_string(game.join("plan.filter")).unwrap(),
            format!("{}{original}", marker(id))
        );
        assert_eq!(fs::read(game.join("owned.ogg")).unwrap(), b"fixture audio");
        assert_eq!(
            fs::read(game.join("foreign.ogg")).unwrap(),
            b"unmanaged audio"
        );
        assert_eq!(fs::read(installer.records_path()).unwrap(), record);
    }
}

#[cfg(test)]
mod regeneration_tests {
    use super::*;

    #[test]
    fn interrupted_regeneration_recovers_the_source_that_matches_the_installed_file() {
        let fixture = tempfile::tempdir().unwrap();
        let game = fixture.path().join("game");
        fs::create_dir(&game).unwrap();
        let profile = fixture.path().join("profile");
        let installer = Installer::new(profile.clone());
        let plan = InstalledPlan {
            library: fixture.path().join("plans.json"),
            realm: "global".into(),
            league: "Fixture".into(),
            plan_id: "default".into(),
        };
        let filename = "plan.filter";
        let confirmation = installer
            .prepare_install(
                &game,
                filename,
                "Show\n",
                InstallSource::Static(plan.clone()),
                vec![],
            )
            .unwrap();
        let id = confirmation["id"].as_str().unwrap();
        installer.confirm(id, None).unwrap();

        let source = RefreshSource {
            library: plan.library.clone(),
            quote_library: None,
            realm: plan.realm.clone(),
            league: plan.league.clone(),
            plan_id: plan.plan_id.clone(),
            fingerprint: digest(b"priced plan"),
            quoted_at: "2026-01-01T00:00:00Z".into(),
            applied_at_ms: None,
        };
        let mut records = installer.read().unwrap();
        let record = &mut records.installed[0];
        let path = record.path.clone();
        let (folder, old, identity, _) = open_owned(record, false).unwrap();
        let text = "Hide\n";
        let bytes = format!("{}{text}", marker(id));
        let (temporary, file) = stage_file(&folder, bytes.as_bytes()).unwrap();
        record.pending_refresh = Some(RefreshWrite {
            file,
            sha256: digest(bytes.as_bytes()),
            quoted_at: None,
            applied_at_ms: Some(42),
            replacement: Some(InstallSource::Priced(source.clone())),
        });
        installer.save(&records).unwrap();
        assert!(installer.refresh_candidates().unwrap().is_empty());

        // Interruption after publishing the new file, before finalizing the record.
        replace_verified(temporary, &path, &old, identity).unwrap();
        let reopened = Installer::new(profile);
        assert_eq!(reopened.list().unwrap()[0]["refreshRealm"], "global");
        let recovered = reopened.refresh_source(id).unwrap();
        assert_eq!(recovered.fingerprint, source.fingerprint);
        assert_eq!(recovered.applied_at_ms, Some(42));

        let input = || RegenerationInput {
            source: InstallSource::Static(plan.clone()),
            fingerprint: digest(b"static plan"),
            quote_key: None,
            revision: 1,
        };
        let before = fs::metadata(&path).unwrap().modified().unwrap();
        let confirmation = reopened.prepare_regenerate(id, text, input()).unwrap();
        reopened
            .confirm(confirmation["id"].as_str().unwrap(), Some(input()))
            .unwrap();
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), before);
        assert_eq!(
            open_owned(&reopened.read().unwrap().installed[0], false)
                .unwrap()
                .2
                .file,
            file.file
        );
        assert!(reopened.refresh_candidates().unwrap().is_empty());
        assert!(
            reopened.read().unwrap().installed[0]
                .pending_refresh
                .is_none()
        );
    }
}
