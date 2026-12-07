//! Electron filter plan reads, the NSH plan library, and native installation/refresh controls.
use crate::{
    bind, library,
    live_filter_install::{self, Installer, RefreshSource, SelectedSound, digest, quote_time},
    live_filter_quotes::{MAX_QUOTE_BYTES, Quotes},
    preferences::Language,
    required_string,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{self, Cursor, Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

#[path = "filter_sound_wav.rs"]
mod filter_sound_wav;

pub const COMMANDS: [&str; 25] = [
    "liveFilter.library",
    "liveFilter.inputs",
    "liveFilter.pickBase",
    "liveFilter.catalog",
    "liveFilter.listInstallations",
    "liveFilter.prepareInstall",
    "liveFilter.prepareUninstall",
    "liveFilter.confirm",
    "liveFilter.cancel",
    "liveFilter.refreshCandidates",
    "liveFilter.refreshInputs",
    "liveFilter.commitRefresh",
    "liveFilter.refreshTiming",
    "liveFilter.requestQuote",
    "liveFilter.saveQuote",
    "liveFilter.readRefreshSettings",
    "liveFilter.setRefreshPause",
    "liveFilter.setRefreshInterval",
    "liveFilter.importShare",
    "liveFilter.exportZip",
    "liveFilter.soundPreviewAudio",
    "liveFilter.pickSoundPreview",
    "liveFilter.saveDraft",
    "liveFilter.updateDraft",
    "liveFilter.deletePlan",
];
include!(concat!(env!("OUT_DIR"), "/filter-sounds.rs"));
const MAX_LIBRARY_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ZIP_BYTES: usize = 16 * 1024 * 1024;
pub(crate) const MAX_BASE_BYTES: u64 = 8 * 1024 * 1024;
const MINUTE_MS: i64 = 60_000;
const MIN_QUOTE_PULL_MINUTES: u16 = 45;
const MAX_REFRESH_MINUTES: u16 = 1440;

const fn default_interval() -> u16 {
    60
}

struct RefreshTiming {
    scan_ms: u64,
    minute_ms: i64,
    retries_ms: [i64; 2],
}

impl RefreshTiming {
    fn for_runtime(fixture: Option<u16>, scan_smoke: bool) -> Self {
        if fixture.is_some() {
            return Self {
                scan_ms: if scan_smoke { 3200 } else { 500 },
                minute_ms: 100,
                retries_ms: [60_000, 60_000],
            };
        }
        if cfg!(debug_assertions)
            && std::env::args().any(|arg| arg == "--live-filter-refresh-smoke")
        {
            return Self {
                scan_ms: 800,
                minute_ms: 0,
                retries_ms: [120_000, 300_000],
            };
        }
        Self {
            scan_ms: MINUTE_MS as u64,
            minute_ms: MINUTE_MS,
            retries_ms: [2 * MINUTE_MS, 5 * MINUTE_MS],
        }
    }

    fn minimum_pull_ms(&self, interval_minutes: u16) -> Option<i64> {
        (self.minute_ms > 0)
            .then(|| i64::from(interval_minutes.max(MIN_QUOTE_PULL_MINUTES)) * self.minute_ms)
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct RealmPause {
    paused: bool,
    #[serde(skip)]
    revision: u64,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RefreshSettings {
    schema_version: u8,
    #[serde(default = "default_interval")]
    interval_minutes: u16,
    cn: RealmPause,
    global: RealmPause,
}

impl RefreshSettings {
    fn load(path: &Path) -> Result<Self, String> {
        if !path.try_exists().map_err(|error| error.to_string())? {
            return Ok(Self {
                schema_version: 1,
                interval_minutes: default_interval(),
                cn: RealmPause::default(),
                global: RealmPause::default(),
            });
        }
        let value: Self = serde_json::from_str(&library::read_text(path, 4096)?)
            .map_err(|_| "Invalid live filter refresh settings.")?;
        if value.schema_version != 1 {
            return Err("Unsupported live filter refresh settings.".into());
        }
        Self::validate_interval(u64::from(value.interval_minutes))?;
        Ok(value)
    }

    fn realm(&mut self, realm: &str) -> Result<&mut RealmPause, String> {
        match realm {
            "cn" => Ok(&mut self.cn),
            "global" => Ok(&mut self.global),
            _ => Err("Invalid filter refresh realm.".into()),
        }
    }

    fn active(&mut self, realm: &str, args: &Value) -> Result<bool, String> {
        let setting = self.realm(realm)?;
        Ok(!setting.paused && args["revision"].as_u64() == Some(setting.revision))
    }

    fn public(&self) -> Value {
        json!({"intervalMinutes": self.interval_minutes, "paused": {"cn": self.cn.paused, "global": self.global.paused}})
    }

    fn validate_interval(minutes: u64) -> Result<u16, String> {
        if !(1..=u64::from(MAX_REFRESH_MINUTES)).contains(&minutes) {
            return Err("Enter a refresh interval from 1 to 1440 minutes.".into());
        }
        Ok(minutes as u16)
    }

    fn set_interval(&mut self, path: &Path, minutes: u64) -> Result<Value, String> {
        let interval_minutes = Self::validate_interval(minutes)?;
        if interval_minutes != self.interval_minutes {
            self.save(
                path,
                Self {
                    interval_minutes,
                    ..*self
                },
            )?;
        }
        Ok(self.public())
    }

    fn set_paused(&mut self, path: &Path, realm: &str, paused: bool) -> Result<Value, String> {
        let mut next = *self;
        let setting = next.realm(realm)?;
        if setting.paused != paused {
            setting.paused = paused;
            setting.revision += 1;
            self.save(path, next)?;
        }
        Ok(self.public())
    }

    fn save(&mut self, path: &Path, next: Self) -> Result<(), String> {
        let bytes = serde_json::to_vec(&next).map_err(|error| error.to_string())?;
        library::write_atomic(path, &bytes).map_err(|error| error.to_string())?;
        *self = next;
        Ok(())
    }
}

// Settings changes serialize with cache and filter commits. HTTP runs outside this lock.
type RefreshState = Mutex<Result<RefreshSettings, String>>;

fn with_refresh_settings<T>(
    state: &RefreshState,
    f: impl FnOnce(&mut RefreshSettings) -> Result<T, String>,
) -> Result<T, String> {
    f(state
        .lock()
        .map_err(|error| error.to_string())?
        .as_mut()
        .map_err(|error| error.clone())?)
}

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct SavedBase {
    name: String,
    text: String,
}

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    realm: String,
    league_id: String,
    #[serde(default)]
    plan_id: String,
    #[serde(default)]
    plan_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    base_path: Option<PathBuf>,
    // NSH saves a copy of the base text with the plan, without a dependency on the original file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    saved_base: Option<SavedBase>,
    #[serde(default)]
    plan: Value,
}

struct Library {
    source: PathBuf,
    imported_path: PathBuf,
    revision: u64,
    plans: Vec<Plan>,
    imported: Vec<Plan>,
}

impl Library {
    fn selected(&self, args: &Value) -> Result<(&Plan, bool), String> {
        let index = args["index"]
            .as_u64()
            .and_then(|index| usize::try_from(index).ok());
        index
            .and_then(|index| {
                if index < self.plans.len() {
                    self.plans.get(index).map(|plan| (plan, false))
                } else {
                    self.imported
                        .get(index - self.plans.len())
                        .map(|plan| (plan, true))
                }
            })
            .filter(|(plan, _)| {
                args["revision"].as_u64() == Some(self.revision)
                    && args["realm"].as_str() == Some(&plan.realm)
            })
            .ok_or_else(|| "The filter library selection changed; reopen the plan".into())
    }

    fn summary(&self, selected_index: Option<usize>) -> Value {
        let plans: Vec<_> = self.plans.iter().map(|plan| (plan, false))
            .chain(self.imported.iter().map(|plan| (plan, true)))
            .enumerate().map(|(index, (plan, local))| {
                let base = plan.saved_base.as_ref().map(|base| base.name.clone())
                    .or_else(|| plan.base_path.as_deref().map(base_name));
                json!({
                    "index": index, "realm": plan.realm, "league": plan.league_id, "name": plan.plan_name,
                    "baseName": base, "local": local,
                })
            }).collect();
        json!({ "revision": self.revision, "plans": plans, "selectedIndex": selected_index })
    }

    fn import_share(&mut self, request: ShareImport) -> Result<Value, String> {
        if self.revision == 0 || request.revision != self.revision {
            return Err("The filter library changed. Reopen the share-code import.".into());
        }
        self.save_local_plan(Plan {
            realm: request.realm,
            league_id: request.league,
            plan_id: String::new(),
            plan_name: request.name,
            base_path: None,
            saved_base: None,
            plan: request.plan,
        })
    }

    fn save_draft(&mut self, mut args: Value) -> Result<Value, String> {
        let (realm, league_id) = if args.get("index").is_some() {
            let (source, _) = self.selected(&args)?;
            (source.realm.clone(), source.league_id.clone())
        } else {
            if self.revision == 0 || args["revision"].as_u64() != Some(self.revision) {
                return Err("The filter library changed. Reopen the new plan draft.".into());
            }
            (
                required_string(&args, "realm", 6)?.to_owned(),
                required_string(&args, "league", 512)?.to_owned(),
            )
        };
        let candidate = Plan {
            realm,
            league_id,
            plan_id: String::new(),
            plan_name: required_string(&args, "name", 320)?.to_owned(),
            base_path: None,
            saved_base: serde_json::from_value(args["base"].take())
                .map_err(|_| "Invalid saved base filter.")?,
            plan: args["plan"].take(),
        };
        if candidate.plan["standalone"] == false && candidate.saved_base.is_none() {
            return Err("Choose a base filter before saving this draft.".into());
        }
        self.save_local_plan(candidate)
    }

    fn update_draft(&mut self, mut args: Value) -> Result<Value, String> {
        let (source, local) = self.selected(&args)?;
        if !local {
            return Err("Only NSH filter plans can be updated.".into());
        }
        let mut stored = read_imported_plans(&self.imported_path)?;
        let offset = stored.checked_index(source)?;
        let plan = &mut stored.plans[offset];
        plan.plan = args["plan"].take();
        if !args["base"].is_null() || plan.plan["standalone"] == true {
            plan.saved_base = serde_json::from_value(args["base"].take())
                .map_err(|_| "Invalid saved base filter.")?;
        }
        validate_local_plan(plan)?;
        let changed = &*plan != source;
        self.commit_local_plans(stored, Some(offset), changed)
    }

    fn delete_plan(&mut self, args: &Value) -> Result<Value, String> {
        let (source, local) = self.selected(args)?;
        if !local {
            return Err("Only NSH filter plans can be deleted.".into());
        }
        let mut stored = read_imported_plans(&self.imported_path)?;
        let offset = stored.checked_index(source)?;
        stored.plans.remove(offset);
        self.commit_local_plans(stored, None, true)
    }

    fn save_local_plan(&mut self, candidate: Plan) -> Result<Value, String> {
        validate_local_plan(&candidate)?;
        let mut stored = read_imported_plans(&self.imported_path)?;
        let name_key = candidate.plan_name.to_lowercase();
        let same_name = |plan: &Plan| {
            plan.realm == candidate.realm
                && plan.league_id == candidate.league_id
                && plan.plan_name.to_lowercase() == name_key
        };
        let (offset, changed) = if let Some(index) = stored.plans.iter().position(same_name) {
            let existing = &stored.plans[index];
            // A share code carries the rules but cannot replace the base of an existing plan.
            let different_base = candidate
                .saved_base
                .as_ref()
                .is_some_and(|base| existing.saved_base.as_ref() != Some(base));
            if existing.plan != candidate.plan || different_base {
                return Err(
                    "A plan with this name already exists in this realm and league.".into(),
                );
            }
            (index, false)
        } else {
            if self.plans.iter().any(same_name) {
                return Err(
                    "A plan with this name already exists in this realm and league.".into(),
                );
            }
            let index = stored.plans.len();
            let mut uuid = [0u8; 16];
            getrandom::fill(&mut uuid).map_err(|error| error.to_string())?;
            uuid[6] = (uuid[6] & 0x0f) | 0x40;
            uuid[8] = (uuid[8] & 0x3f) | 0x80;
            let hex: String = uuid.iter().map(|byte| format!("{byte:02x}")).collect();
            let plan_id = format!(
                "{}-{}-{}-{}-{}",
                &hex[..8],
                &hex[8..12],
                &hex[12..16],
                &hex[16..20],
                &hex[20..]
            );
            stored.plans.push(Plan {
                plan_id,
                ..candidate
            });
            (index, true)
        };
        self.commit_local_plans(stored, Some(offset), changed)
    }

    fn commit_local_plans(
        &mut self,
        stored: ImportedPlans,
        selected_offset: Option<usize>,
        changed: bool,
    ) -> Result<Value, String> {
        if changed {
            let bytes = serde_json::to_vec(&stored).map_err(|error| error.to_string())?;
            if bytes.len() as u64 > MAX_LIBRARY_BYTES {
                return Err("The NSH filter library exceeds the supported size.".into());
            }
            library::write_atomic(&self.imported_path, &bytes)
                .map_err(|error| error.to_string())?;
        }
        self.imported = stored.plans;
        self.revision += 1;
        Ok(self.summary(selected_offset.map(|offset| self.plans.len() + offset)))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ShareImport {
    revision: u64,
    realm: String,
    league: String,
    name: String,
    plan: Value,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportedPlans {
    schema_version: u8,
    plans: Vec<Plan>,
}

impl ImportedPlans {
    fn checked_index(&self, source: &Plan) -> Result<usize, String> {
        self.plans
            .iter()
            .position(|plan| {
                plan.plan_id == source.plan_id
                    && plan.realm == source.realm
                    && plan.league_id == source.league_id
            })
            .filter(|&index| &self.plans[index] == source)
            .ok_or_else(|| "The saved NSH filter changed. Reload the library and try again.".into())
    }
}

fn validate_local_plan(plan: &Plan) -> Result<(), String> {
    if !matches!(plan.realm.as_str(), "cn" | "global")
        || plan.league_id.trim().is_empty()
        || plan.league_id.trim() != plan.league_id
        || plan.league_id.encode_utf16().count() > 128
        || plan.league_id.chars().any(char::is_control)
    {
        return Err("Enter a valid realm and league for the filter plan.".into());
    }
    if plan.plan_name.encode_utf16().count() > 80 {
        return Err("The plan name exceeds 80 characters.".into());
    }
    live_filter_install::filename(&plan.plan_name)?;
    if plan.base_path.is_some()
        || plan.plan.as_object().is_none_or(|plan| {
            plan.len() != 3
                || !plan.get("standalone").is_some_and(Value::is_boolean)
                || !plan.get("excluded").is_some_and(Value::is_array)
                || !plan.get("rules").is_some_and(Value::is_array)
        })
    {
        return Err("Invalid NSH filter plan.".into());
    }
    if let Some(base) = &plan.saved_base {
        if plan.plan["standalone"] == true
            || base.name.trim().is_empty()
            || base.name.chars().any(char::is_control)
            || base.text.is_empty()
            || base.text.len() as u64 > MAX_BASE_BYTES
            || base.text.contains('\0')
        {
            return Err("Invalid saved base filter.".into());
        }
    }
    Ok(())
}

fn read_imported_plans(path: &Path) -> Result<ImportedPlans, String> {
    if !path.try_exists().map_err(|error| error.to_string())? {
        return Ok(ImportedPlans {
            schema_version: 1,
            plans: Vec::new(),
        });
    }
    let library: ImportedPlans = serde_json::from_str(&read_file(path, MAX_LIBRARY_BYTES)?)
        .map_err(|_| "Invalid NSH filter library.")?;
    if library.schema_version != 1
        || library.plans.iter().any(|plan| {
            plan.plan_id == "default"
                || !valid_id(&plan.plan_id)
                || validate_local_plan(plan).is_err()
        })
    {
        return Err("Invalid NSH filter library.".into());
    }
    Ok(library)
}

fn valid_id(id: &str) -> bool {
    id == "default"
        || (id.len() == 36
            && id.bytes().enumerate().all(|(index, byte)| {
                if matches!(index, 8 | 13 | 18 | 23) {
                    byte == b'-'
                } else {
                    byte.is_ascii_hexdigit()
                }
            }))
}

fn decode_library(raw: &str) -> Result<Vec<Plan>, String> {
    let mut data: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
        .map_err(|_| "Invalid Electron filter library JSON")?;
    let legacy = data.is_array();
    let rows = if legacy {
        std::mem::take(&mut data)
    } else if matches!(data["version"].as_u64(), Some(2..=4)) && data["selected"].is_array() {
        data["plans"].take()
    } else {
        Value::Null
    };
    let Value::Array(rows) = rows else {
        return Err("Unsupported Electron filter library".into());
    };
    let mut plans = Vec::new();
    let mut indices = HashMap::new();
    for row in rows {
        let Ok(mut plan) = serde_json::from_value::<Plan>(row) else {
            continue;
        };
        plan.saved_base = None;
        if legacy {
            plan.plan_id = "default".into();
            plan.plan_name = "默认方案".into();
        }
        if !matches!(plan.realm.as_str(), "cn" | "global")
            || !valid_id(&plan.plan_id)
            || plan.league_id.trim().is_empty()
            || plan.league_id.encode_utf16().count() > 128
            || plan.league_id.chars().any(char::is_control)
            || plan.plan_name.trim().is_empty()
            || plan.plan_name.encode_utf16().count() > 80
            || plan.plan_name.chars().any(char::is_control)
        {
            continue;
        }
        let key = (
            plan.realm.clone(),
            plan.league_id.clone(),
            plan.plan_id.clone(),
        );
        let index = *indices.entry(key).or_insert(plans.len());
        if index == plans.len() {
            plans.push(plan);
        } else {
            plans[index] = plan;
        }
    }
    Ok(plans)
}

fn read_file(path: &Path, limit: u64) -> Result<String, String> {
    if !fs::metadata(path)
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("Select a regular file".into());
    }
    library::read_text(path, limit)
}

fn read_base(path: &Path) -> Result<String, String> {
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("filter"))
    {
        return Err("Select an absolute .filter file".into());
    }
    read_file(path, MAX_BASE_BYTES).map(|text| text.trim_start_matches('\u{feff}').to_owned())
}

fn base_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

fn audio_extension(path: &Path) -> Result<&'static str, String> {
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default();
    match extension.to_ascii_lowercase().as_str() {
        "wav" => Ok("wav"),
        "ogg" => Ok("ogg"),
        "mp3" => Ok("mp3"),
        _ => return Err("Select a WAV, MP3, or Ogg Vorbis file.".into()),
    }
}

fn read_audio_file(path: &Path) -> Result<Vec<u8>, String> {
    if !fs::metadata(path)
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("Select a regular audio file.".into());
    }
    let limit = nsh_core::audio::MAX_SOUND_BYTES;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|error| error.to_string())?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.is_empty() || bytes.len() > limit {
        return Err("The audio file must be nonempty and at most 8 MiB.".into());
    }
    Ok(bytes)
}

fn read_sound_preview(path: &Path) -> Result<Value, String> {
    let extension = audio_extension(path)?;
    let mime = if extension == "mp3" {
        "audio/mpeg"
    } else {
        "audio/wav"
    };
    let mut bytes = read_audio_file(path)?;
    if extension == "ogg" {
        bytes = filter_sound_wav::vorbis_to_wav(
            Cursor::new(bytes),
            nsh_core::audio::MAX_SOUND_DURATION.as_secs() as u32,
        )?;
    }
    Ok(
        json!({"name": base_name(path), "audio": format!("data:{mime};base64,{}", STANDARD.encode(bytes))}),
    )
}

fn append_zip_sounds(archive: Vec<u8>, paths: &[Value]) -> Result<Option<Vec<u8>>, String> {
    let paths = paths
        .iter()
        .map(|path| {
            let name = path
                .as_str()
                .filter(|name| {
                    name.len() <= 960
                        && !name.chars().any(char::is_control)
                        && !name.contains(['\\', ':'])
                        && !name.split('/').any(|part| matches!(part, "" | "." | ".."))
                })
                .ok_or("Invalid filter ZIP audio path.")?;
            Ok(name.to_owned())
        })
        .collect::<Result<Vec<_>, String>>()?;
    let Some(sounds) = pick_filter_sounds(&paths, archive.len())? else {
        return Ok(None);
    };
    let mut zip =
        zip::ZipWriter::new_append(Cursor::new(archive)).map_err(|error| error.to_string())?;
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for sound in sounds {
        zip.start_file(sound.relative, options)
            .map_err(|error| error.to_string())?;
        zip.write_all(&sound.bytes)
            .map_err(|error| error.to_string())?;
    }
    let archive = zip
        .finish()
        .map_err(|error| error.to_string())?
        .into_inner();
    if archive.len() > MAX_ZIP_BYTES {
        return Err("Filter ZIP exceeds 16 MiB.".into());
    }
    Ok(Some(archive))
}

fn pick_filter_sounds(
    paths: &[String],
    mut total: usize,
) -> Result<Option<Vec<SelectedSound>>, String> {
    let entries = paths
        .iter()
        .map(|name| Ok((name, audio_extension(Path::new(name))?)))
        .collect::<Result<Vec<_>, String>>()?;
    let mut sounds = Vec::with_capacity(entries.len());
    for (name, extension) in entries {
        let Some(path) = rfd::FileDialog::new()
            .set_title(format!("Choose audio for {name}"))
            .add_filter("Filter sound", &[extension])
            .pick_file()
        else {
            return Ok(None);
        };
        if audio_extension(&path)? != extension {
            return Err(format!("Choose a .{extension} audio file for {name}."));
        }
        let bytes = read_audio_file(&path)?;
        let matches = match extension {
            "wav" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE"),
            "ogg" => bytes.starts_with(b"OggS"),
            "mp3" => {
                bytes.starts_with(b"ID3")
                    || matches!(bytes.as_slice(), [0xff, header, ..] if header & 0xe0 == 0xe0 && header & 0x06 != 0)
            }
            _ => false,
        };
        if !matches {
            return Err(format!(
                "The selected file is not a .{extension} audio file: {name}."
            ));
        }
        total += bytes.len();
        if total > MAX_ZIP_BYTES {
            return Err("Filter and sound files exceed the supported size of 16 MiB.".into());
        }
        sounds.push(SelectedSound {
            relative: name.clone(),
            bytes,
        });
    }
    Ok(Some(sounds))
}

fn read_quote(source: &Path, realm: &str, league: &str) -> Option<Value> {
    // Electron's per-league cache key; the season name never becomes a path component.
    let league_hash = Sha256::digest(league.as_bytes());
    let file = format!("{realm}.{league_hash:x}.v1.json");
    let path = source
        .parent()?
        .parent()?
        .join("currency-market")
        .join(file);
    let raw = read_file(&path, MAX_QUOTE_BYTES).ok()?;
    serde_json::from_str(&raw).ok()
}

fn inputs(plan: &Plan, quote: Option<Value>, local: bool) -> Value {
    let (base, base_error) = if let Some(base) = &plan.saved_base {
        (Some(base.text.clone()), None)
    } else {
        match plan.base_path.as_deref().map(read_base).transpose() {
            Ok(base) => (base, None),
            Err(error) => (None, Some(error)),
        }
    };
    let signature = json!([
        plan.plan,
        plan.base_path,
        base.as_ref().map(|text| digest(text.as_bytes()))
    ]);
    let fingerprint = digest(signature.to_string().as_bytes());
    json!({ "plan": plan.plan, "base": base, "baseError": base_error, "quote": quote, "fingerprint": fingerprint, "local": local })
}

fn gem_quotes_match_league(quote: &Value, league: &str) -> bool {
    let gems = &quote["gemQuotes"];
    if gems.is_null() {
        return true;
    }
    let Some(items) = gems["items"].as_array() else {
        return false;
    };
    // Electron can look up poe.ninja with the spaces removed from the official league name.
    let key = |text: &str| text.split_whitespace().collect::<String>().to_lowercase();
    items.is_empty()
        || gems["leagueId"]
            .as_str()
            .is_some_and(|name| key(name) == key(league))
}

fn scoped_quote_time(quote: &Value, realm: &str, league: &str) -> Result<i64, &'static str> {
    let quoted = quote["fetchedAt"]
        .as_str()
        .and_then(quote_time)
        .filter(|time| *time > 0 && *time <= chrono::Utc::now().timestamp_millis());
    const INVALID: &str = "No recent quote for the installed filter's realm and league.";
    if quote["realm"].as_str() != Some(realm)
        || quote["leagueId"].as_str() != Some(league)
        || quote["schemaVersion"] != 1
        || !quote["items"].is_array()
    {
        return Err(INVALID);
    }
    if !gem_quotes_match_league(quote, league) {
        return Err("Gem quotes are invalid or from another league.");
    }
    quoted.ok_or(INVALID)
}

fn latest_quote(quotes: &Quotes, source: &RefreshSource) -> Result<(i64, Value), &'static str> {
    let mut failure = "No readable quote cache for the installed filter's realm and league.";
    let mut latest = None;
    for quote in [
        read_quote(
            source.quote_library.as_deref().unwrap_or(&source.library),
            &source.realm,
            &source.league,
        ),
        quotes.read(&source.realm, &source.league),
    ]
    .into_iter()
    .flatten()
    {
        match scoped_quote_time(&quote, &source.realm, &source.league) {
            Ok(time) if latest.as_ref().is_none_or(|(previous, _)| time > *previous) => {
                latest = Some((time, quote))
            }
            Ok(_) => {}
            Err(error) => failure = error,
        }
    }
    latest.ok_or(failure)
}

fn refresh_inputs(
    quotes: &Quotes,
    source: &RefreshSource,
    interval_ms: i64,
) -> Result<Option<Value>, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let applied = quote_time(&source.quoted_at);
    // A newer external cache can be applied at the next due refresh without contacting a provider.
    if now.saturating_sub(source.last_applied_ms()) < interval_ms {
        return Ok(None);
    }
    let (quoted, quote) = latest_quote(quotes, source)?;
    if Some(quoted) <= applied {
        return Ok(None);
    }
    if now - quoted >= i64::from(MIN_QUOTE_PULL_MINUTES) * MINUTE_MS {
        return Err("No recent quote for the installed filter's realm and league.".into());
    }
    let local = source.quote_library.is_some();
    let plans = if local {
        read_imported_plans(&source.library)?.plans
    } else {
        decode_library(&read_file(&source.library, MAX_LIBRARY_BYTES)?)?
    };
    let plan = plans
        .iter()
        .find(|plan| {
            plan.realm == source.realm
                && plan.league_id == source.league
                && plan.plan_id == source.plan_id
        })
        .ok_or("The installed filter plan is no longer in its source library.")?;
    let quote_key = digest(quote.to_string().as_bytes());
    let input = inputs(plan, Some(quote), local);
    if input["fingerprint"].as_str() != Some(&source.fingerprint) {
        return Err(
            "The installed filter plan or base changed. Reinstall to use the new version.".into(),
        );
    }
    Ok(Some(
        json!({"input": input, "realm": source.realm, "league": source.league, "quoteKey": quote_key }),
    ))
}

pub fn register(host: &HostChannel, profile: &Path, dialog: Arc<Mutex<()>>, fixture: Option<u16>) {
    bind(host, COMMANDS[20], |args| {
        let wav = args["id"]
            .as_u64()
            .and_then(|id| id.checked_sub(1))
            .and_then(|index| usize::try_from(index).ok())
            .and_then(|index| FILTER_SOUND_WAV.get(index))
            .ok_or("Invalid built-in filter sound ID.")?;
        Ok(Value::String(STANDARD.encode(wav)))
    });
    let sound_dialog = dialog.clone();
    bind(host, COMMANDS[21], move |_| {
        let _guard = sound_dialog.lock().map_err(|error| error.to_string())?;
        let Some(path) = rfd::FileDialog::new()
            .add_filter("Drop sound (WAV, MP3, Ogg Vorbis)", &["wav", "mp3", "ogg"])
            .pick_file()
        else {
            return Ok(Value::Null);
        };
        read_sound_preview(&path)
    });
    let installer = Arc::new(Installer::new(profile.to_owned()));
    let quotes = Arc::new(Quotes::new(profile, fixture));
    let refresh_path = profile.join("live-filter-refresh.v1.json");
    let refresh_settings = Arc::new(Mutex::new(RefreshSettings::load(&refresh_path)));
    let scan_smoke = cfg!(debug_assertions)
        && fixture.is_some()
        && std::env::args().any(|arg| arg == "--live-filter-scan-smoke");
    let timing = Arc::new(RefreshTiming::for_runtime(fixture, scan_smoke));
    let state = Arc::new(Mutex::new(Library {
        source: profile
            .parent()
            .unwrap_or(profile)
            .join("SuperPoE2/live-filter/profiles.json"),
        imported_path: profile.join("live-filter-plans.v1.json"),
        revision: 0,
        plans: Vec::new(),
        imported: Vec::new(),
    }));
    let open_state = state.clone();
    let open_dialog = dialog.clone();
    bind(host, COMMANDS[0], move |args| {
        let path = if args["pick"] == true {
            let _guard = open_dialog.lock().map_err(|error| error.to_string())?;
            let Some(path) = rfd::FileDialog::new()
                .add_filter("Electron filter library", &["json"])
                .pick_file()
            else {
                return Ok(Value::Null);
            };
            if !path
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case("profiles.json"))
            {
                return Err("Select Electron's live-filter/profiles.json".into());
            }
            path
        } else {
            open_state
                .lock()
                .map_err(|error| error.to_string())?
                .source
                .clone()
        };
        let plans = if path.try_exists().map_err(|error| error.to_string())? {
            decode_library(&read_file(&path, MAX_LIBRARY_BYTES)?)?
        } else {
            Vec::new()
        };
        let mut state = open_state.lock().map_err(|error| error.to_string())?;
        let imported = read_imported_plans(&state.imported_path)?.plans;
        state.source = path;
        state.revision += 1;
        state.plans = plans;
        state.imported = imported;
        Ok(state.summary(None))
    });
    let importer = state.clone();
    bind(host, COMMANDS[18], move |args| {
        let request: ShareImport =
            serde_json::from_value(args).map_err(|_| "Invalid filter share import.")?;
        importer
            .lock()
            .map_err(|error| error.to_string())?
            .import_share(request)
    });
    let draft_state = state.clone();
    bind(host, COMMANDS[22], move |args| {
        draft_state
            .lock()
            .map_err(|error| error.to_string())?
            .save_draft(args)
    });
    let update_state = state.clone();
    bind(host, COMMANDS[23], move |args| {
        update_state
            .lock()
            .map_err(|error| error.to_string())?
            .update_draft(args)
    });
    let delete_state = state.clone();
    bind(host, COMMANDS[24], move |args| {
        delete_state
            .lock()
            .map_err(|error| error.to_string())?
            .delete_plan(&args)
    });
    let export_state = state.clone();
    let save_dialog = dialog.clone();
    bind(host, COMMANDS[19], move |args| {
        let name = {
            let state = export_state.lock().map_err(|error| error.to_string())?;
            let (plan, _) = state.selected(&args)?;
            match live_filter_install::filename(&plan.plan_name) {
                Ok(name) => Path::new(&name).with_extension("zip"),
                Err(_) => PathBuf::from("Filter plan.zip"),
            }
        };
        let encoded = required_string(&args, "archive", (MAX_ZIP_BYTES.div_ceil(3) * 4) as u64)?;
        let archive = STANDARD
            .decode(encoded)
            .map_err(|_| "Invalid filter ZIP.")?;
        if archive.len() > MAX_ZIP_BYTES || !archive.starts_with(b"PK\x03\x04") {
            return Err("Invalid filter ZIP.".into());
        }
        let sounds = match args.get("sounds") {
            None => &[][..],
            Some(value) => value
                .as_array()
                .filter(|paths| paths.len() < 64)
                .ok_or("Invalid filter ZIP audio paths.")?
                .as_slice(),
        };
        let _dialog = save_dialog.lock().map_err(|error| error.to_string())?;
        let archive = if sounds.is_empty() {
            archive
        } else {
            let Some(archive) = append_zip_sounds(archive, sounds)? else {
                return Ok(Value::Bool(false));
            };
            archive
        };
        let Some(path) = rfd::FileDialog::new()
            .set_title("Save filter ZIP")
            .add_filter("ZIP archive", &["zip"])
            .set_file_name(name.to_string_lossy())
            .save_file()
        else {
            return Ok(Value::Bool(false));
        };
        let path = match path.extension() {
            None => path.with_extension("zip"),
            Some(ext) if ext.eq_ignore_ascii_case("zip") => path,
            _ => return Err("Save the filter ZIP with the .zip extension.".into()),
        };
        let state = export_state.lock().map_err(|error| error.to_string())?;
        state.selected(&args)?;
        let folder = path.parent().ok_or("The ZIP destination has no folder.")?;
        let mut temporary =
            tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
        temporary
            .write_all(&archive)
            .and_then(|_| temporary.as_file().sync_all())
            .map_err(|error| error.to_string())?;
        temporary.persist_noclobber(path).map_err(|failure| {
            if failure.error.kind() == io::ErrorKind::AlreadyExists {
                "A file already exists at the ZIP destination. Choose a new filename.".into()
            } else {
                failure.error.to_string()
            }
        })?;
        Ok(Value::Bool(true))
    });
    let input_state = state.clone();
    bind(host, COMMANDS[1], move |args| {
        let state = input_state.lock().map_err(|error| error.to_string())?;
        let (plan, local) = state.selected(&args)?;
        Ok(inputs(
            plan,
            read_quote(&state.source, &plan.realm, &plan.league_id),
            local,
        ))
    });
    let base_dialog = dialog.clone();
    bind(host, COMMANDS[2], move |_| {
        let _guard = base_dialog.lock().map_err(|error| error.to_string())?;
        let Some(path) = rfd::FileDialog::new()
            .add_filter("Path of Exile filter", &["filter"])
            .pick_file()
        else {
            return Ok(Value::Null);
        };
        Ok(json!({ "name": base_name(&path), "text": read_base(&path)? }))
    });
    bind(host, COMMANDS[3], move |args| {
        let language: Language = serde_json::from_value(args["language"].clone())
            .map_err(|_| "Invalid filter catalog language")?;
        const ENGLISH: &str = include_str!("../../../public/data/xiletrade/en-US/CurrencyTwo.json");
        let localized = match language {
            Language::English => None,
            Language::SimplifiedChinese => Some(include_str!(
                "../../../public/data/xiletrade/zh-CN/CurrencyTwo.json"
            )),
            Language::TraditionalChinese => Some(include_str!(
                "../../../public/data/xiletrade/zh-TW/CurrencyTwo.json"
            )),
            Language::Korean => Some(include_str!(
                "../../../public/data/xiletrade/ko-KR/CurrencyTwo.json"
            )),
        };
        Ok(json!({ "english": ENGLISH, "localized": localized }))
    });
    let list = installer.clone();
    bind(host, COMMANDS[4], move |_| list.list());
    let commit_library = state.clone();
    let install = installer.clone();
    bind(host, COMMANDS[5], move |args| {
        let (filename, source) = {
            let library = state.lock().map_err(|e| e.to_string())?;
            let (plan, local) = library.selected(&args)?;
            let filename = live_filter_install::filename(&plan.plan_name)?;
            let source = if let Some(quoted_at) = args["quotedAt"].as_str() {
                let fingerprint = inputs(plan, None, local)["fingerprint"]
                    .as_str()
                    .unwrap()
                    .to_owned();
                if quote_time(quoted_at).is_none()
                    || args["fingerprint"].as_str() != Some(&fingerprint)
                {
                    return Err(
                        "The filter preview changed. Generate it again before installing.".into(),
                    );
                }
                Some(RefreshSource {
                    library: if local {
                        library.imported_path.clone()
                    } else {
                        library.source.clone()
                    },
                    quote_library: local.then(|| library.source.clone()),
                    realm: plan.realm.clone(),
                    league: plan.league_id.clone(),
                    plan_id: plan.plan_id.clone(),
                    fingerprint,
                    quoted_at: quoted_at.into(),
                    applied_at_ms: None,
                })
            } else {
                None
            };
            (filename, source)
        };
        let text = args["text"]
            .as_str()
            .ok_or("Invalid filter preview text.")?;
        let paths = live_filter_install::sound_paths(text, &filename)?;
        let _guard = dialog.lock().map_err(|e| e.to_string())?;
        let Some(folder) = rfd::FileDialog::new()
            .set_title("Choose the game filter folder")
            .pick_folder()
        else {
            return Ok(Value::Null);
        };
        let Some(sounds) = pick_filter_sounds(&paths, text.len())? else {
            return Ok(Value::Null);
        };
        state.lock().map_err(|e| e.to_string())?.selected(&args)?;
        install.prepare_install(&folder, &filename, text, source, sounds)
    });
    let uninstall = installer.clone();
    bind(host, COMMANDS[6], move |args| {
        uninstall.prepare_uninstall(
            args["id"]
                .as_str()
                .ok_or("Invalid filter installation ID.")?,
        )
    });
    let confirm = installer.clone();
    bind(host, COMMANDS[7], move |args| {
        confirm.confirm(
            args["id"]
                .as_str()
                .ok_or("Invalid filter confirmation ID.")?,
        )
    });
    let cancel = installer.clone();
    bind(host, COMMANDS[8], move |args| {
        cancel.cancel(
            args["id"]
                .as_str()
                .ok_or("Invalid filter confirmation ID.")?,
        )
    });
    let candidates = installer.clone();
    let schedule_quotes = quotes.clone();
    let scan_settings = refresh_settings.clone();
    let scan_timing = timing.clone();
    bind(host, COMMANDS[9], move |args| {
        let realm = args["realm"]
            .as_str()
            .ok_or("Invalid filter refresh realm.")?;
        let (setting, interval_minutes) = with_refresh_settings(&scan_settings, |state| {
            let setting = *state.realm(realm)?;
            if scan_smoke {
                eprintln!(
                    "filter-scan-smoke {realm} {} {}",
                    chrono::Utc::now().timestamp_millis(),
                    setting.paused
                );
            }
            Ok((setting, state.interval_minutes))
        })?;
        let pull_interval = scan_timing.minimum_pull_ms(interval_minutes);
        let interval_ms = i64::from(interval_minutes) * scan_timing.minute_ms;
        if setting.paused {
            return Ok(
                json!({"candidates": [], "pullInterval": pull_interval, "interval": interval_ms}),
            );
        }
        let items: Vec<_> = candidates.refresh_candidates()?.into_iter().filter(|(_, source)| source.realm == realm).map(|(id, source)| {
            let latest = latest_quote(&schedule_quotes, &source).ok().map(|(time, _)| time);
            let last_quote = latest.max(quote_time(&source.quoted_at));
            json!({"id": id, "realm": source.realm, "league": source.league, "lastQuote": last_quote,
                "lastApplied": source.last_applied_ms(), "revision": setting.revision })
        }).collect();
        Ok(json!({"candidates": items, "pullInterval": pull_interval, "interval": interval_ms}))
    });
    let read_refresh = installer.clone();
    let refresh_quotes = quotes.clone();
    let input_settings = refresh_settings.clone();
    let minute_ms = timing.minute_ms;
    bind(host, COMMANDS[10], move |args| {
        let id = args["id"]
            .as_str()
            .ok_or("Invalid filter installation ID.")?;
        let source = read_refresh.refresh_source(id)?;
        let interval = with_refresh_settings(&input_settings, |state| {
            Ok(state
                .active(&source.realm, &args)?
                .then_some(state.interval_minutes))
        })?;
        let Some(interval) = interval else {
            return Ok(Value::Null);
        };
        Ok(
            refresh_inputs(&refresh_quotes, &source, i64::from(interval) * minute_ms)?
                .unwrap_or(Value::Null),
        )
    });
    let commit = installer.clone();
    let commit_quotes = quotes.clone();
    let commit_settings = refresh_settings.clone();
    bind(host, COMMANDS[11], move |args| {
        let id = args["id"]
            .as_str()
            .ok_or("Invalid filter installation ID.")?;
        let text = args["text"]
            .as_str()
            .ok_or("Invalid filter preview text.")?;
        with_refresh_settings(&commit_settings, |state| {
            let source = commit.refresh_source(id)?;
            if !state.active(&source.realm, &args)? {
                return Ok(Value::Null);
            }
            // Local plan changes must not interleave between checking a fingerprint and writing the filter.
            let _library = if source.quote_library.is_some() {
                Some(commit_library.lock().map_err(|error| error.to_string())?)
            } else {
                None
            };
            let interval_ms = i64::from(state.interval_minutes) * minute_ms;
            let Some(current) = refresh_inputs(&commit_quotes, &source, interval_ms)? else {
                return Ok(Value::Null);
            };
            if current["quoteKey"] != args["quoteKey"] {
                return Err(
                    "The quote changed during filter refresh. It will be checked again.".into(),
                );
            }
            commit.refresh(
                id,
                text,
                current["input"]["quote"]["fetchedAt"].as_str().unwrap(),
            )
        })
    });
    bind(host, COMMANDS[12], move |_| {
        Ok(json!({"scan": timing.scan_ms, "retries": timing.retries_ms}))
    });
    let request = installer.clone();
    let request_quotes = quotes.clone();
    let request_settings = refresh_settings.clone();
    bind(host, COMMANDS[13], move |args| {
        let id = args["id"]
            .as_str()
            .ok_or("Invalid filter installation ID.")?;
        let source = request.refresh_source(id)?;
        let route = args["route"]
            .as_str()
            .ok_or("Invalid filter quote route.")?;
        let active = || {
            with_refresh_settings(&request_settings, |state| {
                state.active(&source.realm, &args)
            })
        };
        if !active()? {
            return Ok(Value::Null);
        }
        let result = request_quotes.request(&source.realm, route, args["selection"].as_str());
        if !active()? {
            return Ok(Value::Null);
        }
        Ok(json!({ "payload": result? }))
    });
    let save_settings = refresh_settings.clone();
    bind(host, COMMANDS[14], move |args| {
        let id = args["id"]
            .as_str()
            .ok_or("Invalid filter installation ID.")?;
        with_refresh_settings(&save_settings, |state| {
            let source = installer.refresh_source(id)?;
            if !state.active(&source.realm, &args)? {
                return Ok(Value::Null);
            }
            let quote = &args["quote"];
            let time = scoped_quote_time(quote, &source.realm, &source.league)?;
            if !latest_quote(&quotes, &source).is_ok_and(|(current, _)| current >= time) {
                quotes.save(&source.realm, &source.league, quote)?;
            }
            Ok(Value::Null)
        })
    });
    let read_settings = refresh_settings.clone();
    bind(host, COMMANDS[15], move |_| {
        with_refresh_settings(&read_settings, |state| Ok(state.public()))
    });
    let pause_settings = refresh_settings.clone();
    let pause_path = refresh_path.clone();
    bind(host, COMMANDS[16], move |args| {
        let realm = args["realm"]
            .as_str()
            .ok_or("Invalid filter refresh realm.")?;
        let paused = args["paused"]
            .as_bool()
            .ok_or("Invalid filter pause state.")?;
        with_refresh_settings(&pause_settings, |state| {
            state.set_paused(&pause_path, realm, paused)
        })
    });
    bind(host, COMMANDS[17], move |args| {
        let minutes = args["minutes"]
            .as_u64()
            .ok_or("Enter a refresh interval from 1 to 1440 minutes.")?;
        with_refresh_settings(&refresh_settings, |state| {
            state.set_interval(&refresh_path, minutes)
        })
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deleting_local_plans_rejects_a_stale_selection_and_can_leave_an_empty_library() {
        let dir = tempfile::tempdir().unwrap();
        let mut library = Library {
            source: dir.path().join("profiles.json"),
            imported_path: dir.path().join("live-filter-plans.v1.json"),
            revision: 1,
            plans: decode_library(r#"[{"realm":"cn","leagueId":"Fixture"}]"#).unwrap(),
            imported: Vec::new(),
        };
        for league in ["Fixture", "Another season"] {
            library
                .import_share(ShareImport {
                    revision: library.revision,
                    realm: "cn".into(),
                    league: league.into(),
                    name: "NSH plan".into(),
                    plan: json!({"standalone": true, "excluded": [], "rules": []}),
                })
                .unwrap();
        }
        let mut request = json!({"index": 0, "realm": "cn", "revision": library.revision});
        assert!(library.delete_plan(&request).is_err());
        request["index"] = json!(1);
        let after = library.delete_plan(&request).unwrap();
        assert!(after["selectedIndex"].is_null());
        let bytes = fs::read(&library.imported_path).unwrap();
        assert_eq!(library.imported.len(), 1);
        assert_eq!(library.imported[0].league_id, "Another season");
        assert!(library.delete_plan(&request).is_err());
        assert_eq!(fs::read(&library.imported_path).unwrap(), bytes);

        request["revision"] = after["revision"].clone();
        library.delete_plan(&request).unwrap();
        let reopened = read_imported_plans(&library.imported_path).unwrap();
        assert_eq!(reopened.schema_version, 1);
        assert!(reopened.plans.is_empty());
        assert_eq!(library.plans.len(), 1);
    }

    #[test]
    fn updating_an_imported_plan_keeps_its_scope_and_checks_the_current_library() {
        let dir = tempfile::tempdir().unwrap();
        let mut library = Library {
            source: dir.path().join("profiles.json"),
            imported_path: dir.path().join("live-filter-plans.v1.json"),
            revision: 1,
            plans: decode_library(r#"[{"realm":"cn","leagueId":"Fixture"}]"#).unwrap(),
            imported: Vec::new(),
        };
        let initial = json!({"standalone": false, "excluded": [], "rules": []});
        let saved = library
            .import_share(ShareImport {
                revision: 1,
                realm: "cn".into(),
                league: "Fixture".into(),
                name: "Local plan".into(),
                plan: initial.clone(),
            })
            .unwrap();
        let plan_id = library.imported[0].plan_id.clone();
        let mut request =
            json!({"index": 0, "realm": "cn", "revision": saved["revision"], "plan": initial});
        assert!(library.update_draft(request.clone()).is_err());
        request["index"] = saved["selectedIndex"].clone();
        request["plan"]["excluded"] = json!(["Currency:wisdom"]);
        let updated = library.update_draft(request.clone()).unwrap();
        assert!(library.update_draft(request.clone()).is_err());

        let mut stored = read_imported_plans(&library.imported_path).unwrap();
        let plan = &mut stored.plans[0];
        assert_eq!(stored.schema_version, 1);
        assert_eq!(plan.plan_id, plan_id);
        assert_eq!(plan.plan_name, "Local plan");
        assert_eq!(plan.realm, "cn");
        assert_eq!(plan.league_id, "Fixture");
        assert_eq!(plan.plan["excluded"], json!(["Currency:wisdom"]));
        assert!(plan.saved_base.is_none());

        request["revision"] = updated["revision"].clone();
        plan.plan["excluded"] = json!(["Currency:chaos"]);
        let changed_on_disk = serde_json::to_vec(&stored).unwrap();
        library::write_atomic(&library.imported_path, &changed_on_disk).unwrap();
        assert!(library.update_draft(request).is_err());
        assert_eq!(fs::read(&library.imported_path).unwrap(), changed_on_disk);
        assert!(!library.source.exists());
    }

    #[test]
    fn a_new_draft_checks_the_library_revision_and_requires_its_base() {
        let dir = tempfile::tempdir().unwrap();
        let mut library = Library {
            source: dir.path().join("profiles.json"),
            imported_path: dir.path().join("live-filter-plans.v1.json"),
            revision: 0,
            plans: Vec::new(),
            imported: Vec::new(),
        };
        let mut request = json!({
            "revision": 0, "realm": "cn", "league": "Fixture", "name": "First plan",
            "plan": {"standalone": false, "excluded": [], "rules": []},
            "base": {"name": "base.filter", "text": "Show\n"},
        });
        assert!(library.save_draft(request.clone()).is_err());
        library.revision = 1;
        assert!(library.save_draft(request.clone()).is_err());
        request["revision"] = json!(1);
        let mut missing_base = request.clone();
        missing_base["base"] = Value::Null;
        assert!(library.save_draft(missing_base).is_err());
        assert!(!library.imported_path.exists());

        let saved = library.save_draft(request).unwrap();
        assert_eq!(saved["selectedIndex"], 0);
        let reopened = read_imported_plans(&library.imported_path).unwrap();
        assert_eq!(reopened.plans.len(), 1);
        assert_eq!(reopened.plans[0].realm, "cn");
        assert_eq!(reopened.plans[0].league_id, "Fixture");
        assert_eq!(
            reopened.plans[0].saved_base.as_ref().unwrap().text,
            "Show\n"
        );
        assert!(!library.source.exists());
    }

    #[test]
    fn saving_a_draft_checks_its_selection_and_does_not_replace_a_saved_base() {
        let dir = tempfile::tempdir().unwrap();
        let mut library = Library {
            source: dir.path().join("profiles.json"),
            imported_path: dir.path().join("live-filter-plans.v1.json"),
            revision: 1,
            plans: decode_library(r#"[{"realm":"global","leagueId":"Fixture"}]"#).unwrap(),
            imported: Vec::new(),
        };
        let mut request = json!({
            "index": 0, "revision": 1, "realm": "cn", "name": "Snapshot",
            "plan": {"standalone": false, "excluded": [], "rules": []},
            "base": {"name": "original.filter", "text": "Show\n"},
        });
        assert!(library.save_draft(request.clone()).is_err());
        assert!(!library.imported_path.exists());

        request["realm"] = json!("global");
        let saved = library.save_draft(request.clone()).unwrap();
        assert_eq!(saved["selectedIndex"], 1);
        let original = fs::read(&library.imported_path).unwrap();
        assert!(library.save_draft(request.clone()).is_err());

        request["revision"] = saved["revision"].clone();
        let retried = library.save_draft(request.clone()).unwrap();
        assert_eq!(retried["selectedIndex"], 1);
        request["revision"] = retried["revision"].clone();
        request["base"]["text"] = json!("Hide\n");
        assert!(library.save_draft(request).is_err());
        let reimported = library
            .import_share(ShareImport {
                revision: library.revision,
                realm: "global".into(),
                league: "Fixture".into(),
                name: "Snapshot".into(),
                plan: json!({"standalone": false, "excluded": [], "rules": []}),
            })
            .unwrap();
        assert_eq!(reimported["selectedIndex"], 1);
        assert_eq!(fs::read(&library.imported_path).unwrap(), original);
    }

    #[test]
    fn realm_pause_survives_restart_and_invalidates_in_flight_revisions() {
        let profile = tempfile::tempdir().unwrap();
        let path = profile.path().join("live-filter-refresh.v1.json");
        let mut pause = RefreshSettings::load(&path).unwrap();
        let initial = json!({"revision": 0});
        assert!(pause.active("cn", &initial).unwrap());
        assert!(pause.active("global", &initial).unwrap());
        pause.set_paused(&path, "cn", true).unwrap();
        assert_eq!(
            RefreshSettings::load(&path).unwrap().public()["paused"],
            json!({"cn": true, "global": false})
        );
        assert!(!pause.active("cn", &initial).unwrap());
        assert!(pause.active("global", &initial).unwrap());
        pause.set_paused(&path, "cn", true).unwrap();
        pause.set_paused(&path, "cn", false).unwrap();
        assert!(!pause.active("cn", &initial).unwrap());
        assert!(pause.active("cn", &json!({"revision": 2})).unwrap());
        assert!(pause.active("global", &initial).unwrap());
        assert!(
            pause
                .set_paused(&path.join("unwritable.json"), "global", true)
                .is_err()
        );
        assert!(pause.active("global", &initial).unwrap());
    }

    #[test]
    fn interval_defaults_for_old_pause_files_and_keeps_the_network_floor() {
        let profile = tempfile::tempdir().unwrap();
        let path = profile.path().join("live-filter-refresh.v1.json");
        fs::write(
            &path,
            r#"{"schemaVersion":1,"cn":{"paused":false},"global":{"paused":true}}"#,
        )
        .unwrap();
        let mut settings = RefreshSettings::load(&path).unwrap();
        assert_eq!(settings.interval_minutes, 60);
        let timing = RefreshTiming {
            scan_ms: 60_000,
            minute_ms: MINUTE_MS,
            retries_ms: [120_000, 300_000],
        };
        settings.set_interval(&path, 1).unwrap();
        assert_eq!(
            timing.minimum_pull_ms(settings.interval_minutes),
            Some(45 * MINUTE_MS)
        );
        assert!(settings.set_interval(&path, 1441).is_err());
        assert!(settings.set_interval(&path, 0).is_err());
        assert_eq!(RefreshSettings::load(&path).unwrap().interval_minutes, 1);
        settings.set_interval(&path, 1440).unwrap();
        assert_eq!(
            timing.minimum_pull_ms(settings.interval_minutes),
            Some(1440 * MINUTE_MS)
        );
        let loaded = RefreshSettings::load(&path).unwrap();
        assert_eq!(loaded.interval_minutes, 1440);
        assert!(loaded.global.paused);
    }

    #[test]
    fn cached_refresh_waits_from_when_the_previous_quote_was_applied() {
        let profile = tempfile::tempdir().unwrap();
        let quotes = Quotes::new(profile.path(), None);
        let mut source = RefreshSource {
            library: profile.path().join("live-filter/profiles.json"),
            quote_library: None,
            realm: "cn".into(),
            league: "Fixture".into(),
            plan_id: "default".into(),
            fingerprint: "unused".into(),
            quoted_at: "2020-01-01T00:00:00Z".into(),
            applied_at_ms: Some(chrono::Utc::now().timestamp_millis()),
        };
        assert!(
            refresh_inputs(&quotes, &source, MINUTE_MS)
                .unwrap()
                .is_none()
        );
        source.applied_at_ms = None;
        assert!(refresh_inputs(&quotes, &source, MINUTE_MS).is_err());
    }

    #[test]
    fn imported_filter_refresh_reads_its_plan_locally_and_quotes_from_electron() {
        let root = tempfile::tempdir().unwrap();
        let profile = root.path().join("NSH");
        let electron = root.path().join("Electron");
        let electron_library = electron.join("live-filter/profiles.json");
        let mut library = Library {
            source: electron_library.clone(),
            imported_path: profile.join("live-filter-plans.v1.json"),
            revision: 1,
            plans: Vec::new(),
            imported: Vec::new(),
        };
        let plan = json!({"standalone": true, "excluded": [], "rules": []});
        library
            .import_share(ShareImport {
                revision: 1,
                realm: "global".into(),
                league: "Fixture".into(),
                name: "Imported".into(),
                plan: plan.clone(),
            })
            .unwrap();
        let imported = &library.imported[0];
        let source = RefreshSource {
            library: library.imported_path.clone(),
            quote_library: Some(electron_library.clone()),
            realm: imported.realm.clone(),
            league: imported.league_id.clone(),
            plan_id: imported.plan_id.clone(),
            fingerprint: inputs(imported, None, true)["fingerprint"]
                .as_str()
                .unwrap()
                .into(),
            quoted_at: "2020-01-01T00:00:00Z".into(),
            applied_at_ms: None,
        };
        let quote_path = electron
            .join("currency-market")
            .join(format!("global.{}.v1.json", digest(b"Fixture")));
        let quote = json!({"schemaVersion": 1, "realm": "global", "leagueId": "Fixture", "items": [],
            "fetchedAt": chrono::Utc::now().to_rfc3339()});
        library::write_atomic(&quote_path, &serde_json::to_vec(&quote).unwrap()).unwrap();
        let updated = refresh_inputs(&Quotes::new(&profile, None), &source, MINUTE_MS)
            .unwrap()
            .unwrap();
        assert_eq!(updated["input"]["plan"], plan);
        assert_eq!(updated["input"]["quote"], quote);
        assert_eq!(updated["input"]["local"], true);
        assert!(!electron_library.exists());
    }
}
