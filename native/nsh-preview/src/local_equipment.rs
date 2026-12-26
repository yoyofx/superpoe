//! Local PoB equipment, kept separate from verified marketplace listings.
use crate::{
    LuaRuntime, bind,
    library::{ArchivedBuildEquipment, EquipmentNotes, EquipmentTags, Profile, ProfileState},
    market_item::{CanonicalItem, canonical_item, fingerprint, replay_canonical_item},
    market_realm::valid_id,
    required_string, run_lua,
};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    cmp::Ordering,
    collections::{BTreeSet, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
};

const MAX_ITEMS: usize = 5000;
const MAX_FOLDERS: usize = 1000;
const MAX_MARKET_FOLDER_DEPTH: usize = 3;

const MAX_BUILD_SOURCES: usize = 1000;
const MAX_TAGS: usize = 32;
const MAX_TAG_LENGTH: usize = 64;
const MAX_NOTE_LENGTH: usize = 4_000;

fn valid_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag == tag.trim()
        && tag.encode_utf16().count() <= MAX_TAG_LENGTH
        && !tag.chars().any(char::is_control)
}

pub fn normalize_tags(value: &Value) -> Result<Vec<String>, String> {
    let input = value.as_array().ok_or("Equipment tags must be an array")?;
    let mut tags = Vec::new();
    let mut seen = HashSet::new();
    for value in input {
        let tag = value.as_str().ok_or("Equipment tags must be text")?.trim();
        if tag.is_empty() || !seen.insert(tag) {
            continue;
        }
        if tags.len() == MAX_TAGS || !valid_tag(tag) {
            return Err("Invalid equipment tag or too many tags".into());
        }
        tags.push(tag.to_owned());
    }
    Ok(tags)
}

pub fn normalize_note(note: &str) -> Result<String, String> {
    let normalized = note.replace("\r\n", "\n").replace('\r', "\n");
    let note = normalized.trim();
    if note.encode_utf16().count() > MAX_NOTE_LENGTH
        || note
            .chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\n' | '\t'))
    {
        return Err("Invalid equipment note".into());
    }
    Ok(note.to_owned())
}

pub fn valid_tags(tags: &[String]) -> bool {
    !tags.is_empty()
        && tags.len() <= MAX_TAGS
        && tags.iter().all(|tag| valid_tag(tag))
        && tags.iter().collect::<HashSet<_>>().len() == tags.len()
}

pub fn validate_local_metadata(
    items: &[LocalEquipment],
    tags: &EquipmentTags,
    notes: &EquipmentNotes,
    archived: &BTreeSet<String>,
    scope: &str,
) -> Result<(), String> {
    if tags.is_empty() && notes.is_empty() && archived.is_empty() {
        return Ok(());
    }
    let ids: HashSet<_> = items.iter().map(|item| item.id.as_str()).collect();
    for (id, tags) in tags {
        if !ids.contains(id.as_str()) || !valid_tags(tags) {
            return Err(format!("Invalid {scope} equipment tags in backup"));
        }
    }
    for (id, note) in notes {
        if !ids.contains(id.as_str()) || note.is_empty() || normalize_note(note)? != *note {
            return Err(format!("Invalid {scope} equipment note in backup"));
        }
    }
    if archived.iter().any(|id| !ids.contains(id.as_str())) {
        return Err(format!("Invalid archived {scope} equipment in backup"));
    }
    Ok(())
}

#[derive(Clone, Deserialize, Serialize, Hash, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum BuildSource {
    PobImport {
        build_id: String,
        pob_item_id: String,
    },
    EquipmentFavorite {
        build_id: String,
        equipment_set_id: String,
        item_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        slot_name: Option<String>,
    },
}

impl BuildSource {
    pub fn from_electron(source: &Value) -> Option<Self> {
        let text = |key: &str| source[key].as_str().map(str::to_owned);
        let source = match source["kind"].as_str()? {
            "pob-import" => Self::PobImport {
                build_id: text("buildId")?,
                pob_item_id: text("pobItemId")?,
            },
            "equipment-favorite" => Self::EquipmentFavorite {
                build_id: text("buildId")?,
                equipment_set_id: text("equipmentSetId")?,
                item_id: text("itemId")?,
                slot_name: text("slotName"),
            },
            _ => return None,
        };
        source.valid().then_some(source)
    }

    fn build_id(&self) -> &str {
        match self {
            Self::PobImport { build_id, .. } | Self::EquipmentFavorite { build_id, .. } => build_id,
        }
    }

    fn valid(&self) -> bool {
        let text = |value: &str| {
            !value.trim().is_empty()
                && value.encode_utf16().count() <= 128
                && !value.chars().any(char::is_control)
        };
        text(self.build_id())
            && match self {
                Self::PobImport { pob_item_id, .. } => text(pob_item_id),
                Self::EquipmentFavorite {
                    equipment_set_id,
                    item_id,
                    slot_name,
                    ..
                } => {
                    text(equipment_set_id) && text(item_id) && slot_name.as_deref().is_none_or(text)
                }
            }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalEquipment {
    id: String,
    name: String,
    base_type: String,
    rarity: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    folder_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    build_sources: Vec<BuildSource>,
    item: CanonicalItem,
}

impl LocalEquipment {
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn from_electron(
        entry: &Value,
        build_sources: Vec<BuildSource>,
        repo: &Path,
        runtime: &LuaRuntime,
    ) -> Result<Option<Self>, String> {
        let Some(id) = entry["id"].as_str() else {
            return Ok(None);
        };
        let Some(raw) = entry["item"]["raw"]
            .as_str()
            .filter(|raw| raw.len() <= 100_000)
        else {
            return Ok(None);
        };
        if entry["item"]["format"] != "pob2-item" || entry["fingerprint"] != fingerprint(raw) {
            return Ok(None);
        }
        let folder_id = entry["folderId"].as_str().map(str::to_owned);
        Self::replay(id, raw, folder_id, build_sources, repo, runtime)
    }

    fn replay(
        id: &str,
        raw: &str,
        folder_id: Option<String>,
        build_sources: Vec<BuildSource>,
        repo: &Path,
        runtime: &LuaRuntime,
    ) -> Result<Option<Self>, String> {
        if !valid_id(id, 160) || build_sources.len() > MAX_BUILD_SOURCES {
            return Ok(None);
        }
        let Some(reply) = replay_canonical_item(raw, repo, runtime)? else {
            return Ok(None);
        };
        let view = &reply["view"];
        let safe_text = |value: &Value| {
            value
                .as_str()
                .filter(|text| text.len() <= 512 && !text.chars().any(char::is_control))
                .map(str::to_owned)
        };
        let (Some(name), Some(base_type), Some(rarity)) = (
            safe_text(&view["name"]),
            safe_text(&view["baseType"]),
            safe_text(&view["rarity"]),
        ) else {
            return Ok(None);
        };
        let support = &reply["item"]["modifierSupport"];
        let supported = support
            .as_array()
            .is_some_and(|lines| lines.iter().all(|line| line["supported"] == true))
            || support.as_object().is_some_and(|lines| lines.is_empty());
        if base_type.is_empty() || rarity.is_empty() || !supported {
            return Ok(None);
        }
        let item =
            canonical_item(raw.into(), repo).ok_or("Could not identify the pinned PoB runtime")?;
        Ok(Some(Self {
            id: id.into(),
            name,
            base_type,
            rarity,
            folder_id,
            build_sources,
            item,
        }))
    }

    fn summary(&self, archived: bool) -> Value {
        json!({"id":self.id, "name":self.name, "baseType":self.base_type, "rarity":self.rarity, "folderId":self.folder_id, "archived":archived})
    }
}

fn item_text_lines(raw: &str) -> Vec<&str> {
    let mut lines: Vec<_> = raw
        .split(['\r', '\n'])
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    lines.sort_unstable();
    lines
}

// Lua may add base stats/requirements and reorder modifier tags. Never accept a
// dropped line (including duplicate socket effects) or a new modifier.
fn clipboard_round_trips(raw: &str, canonical: &str) -> bool {
    fn lines(raw: &str) -> Vec<String> {
        let mut rows: Vec<_> = item_text_lines(raw)
            .into_iter()
            .map(|mut line| {
                let mut tags = Vec::new();
                while line.starts_with('{')
                    && let Some((tag, rest)) = line.split_once('}')
                {
                    tags.push(tag);
                    line = rest;
                }
                tags.sort_unstable();
                let mut row = String::new();
                for tag in tags {
                    row.push_str(tag);
                    row.push('}');
                }
                row.push_str(line);
                row
            })
            .collect();
        rows.sort_unstable();
        rows
    }
    let input = lines(raw);
    let mut expected = input.iter().peekable();
    for row in lines(canonical) {
        if expected.peek() == Some(&&row) {
            expected.next();
        } else if !matches!(
            row.split_once(": "),
            Some((
                "Armour"
                    | "Evasion"
                    | "Energy Shield"
                    | "Ward"
                    | "LevelReq"
                    | "Quality"
                    | "Sockets"
                    | "Spirit",
                _
            ))
        ) {
            return false;
        }
    }
    expected.next().is_none()
}

fn preview_custom_equipment(
    repo: &Path,
    runtime: &LuaRuntime,
    args: &Value,
) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let raw = required_string(args, "raw", 100_000)?.trim();
    let normalized = run_lua(repo, runtime, false, |lua| lua.normalize_item(raw))?;
    let canonical = normalized["item"]["raw"]
        .as_str()
        .ok_or("PoB could not read the equipment text")?;
    let valid = if args["clipboard"] == true {
        clipboard_round_trips(raw, canonical)
    } else {
        item_text_lines(raw) == item_text_lines(canonical)
    };
    if !valid {
        return Err("The equipment text did not survive PoB normalization. Check the PoB item headers and modifiers.".into());
    }
    let item = LocalEquipment::replay(id, canonical, None, vec![], repo, runtime)?
        .ok_or("The equipment is not supported by the pinned PoB runtime")?;
    Ok(json!({"summary": item.summary(false), "raw": item.item.raw()}))
}

fn save_custom_equipment(
    profile: &Profile,
    repo: &Path,
    runtime: &LuaRuntime,
    args: &Value,
) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let raw = required_string(args, "raw", 100_000)?;
    let target = &args["target"];
    if target["root"] != "custom" {
        return Err("Custom equipment must be saved to the custom equipment library".into());
    }
    let folder_id = folder_destination_id(target)?.map(str::to_owned);
    let item = LocalEquipment::replay(id, raw, folder_id, vec![], repo, runtime)?
        .ok_or("The equipment is not supported by the pinned PoB runtime")?;
    persist_custom_equipment(profile, item)
}

fn update_custom_equipment(
    profile: &Profile,
    repo: &Path,
    runtime: &LuaRuntime,
    args: &Value,
) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let raw = required_string(args, "raw", 100_000)?;
    let expected = required_string(args, "expectedFingerprint", 64)?;
    if expected.len() != 64 || !expected.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Invalid equipment fingerprint".into());
    }
    let item = LocalEquipment::replay(id, raw, None, vec![], repo, runtime)?
        .ok_or("The equipment is not supported by the pinned PoB runtime")?;
    persist_custom_equipment_edit(profile, item, expected)
}

fn persist_custom_equipment_edit(
    profile: &Profile,
    item: LocalEquipment,
    expected_fingerprint: &str,
) -> Result<Value, String> {
    profile.update(|state| {
        let index = state
            .custom_equipment
            .iter()
            .position(|entry| entry.id == item.id)
            .ok_or("Equipment is not in the custom equipment library")?;
        let current = state.custom_equipment[index].item.fingerprint();
        let next = item.item.fingerprint();
        if current == next {
            return Ok(custom_equipment_result(
                state,
                &state.custom_equipment[index],
                "unchanged",
            ));
        }
        if current != expected_fingerprint {
            return Err("The equipment changed. Reopen it before saving.".into());
        }
        if state
            .custom_equipment
            .iter()
            .any(|entry| entry.item.fingerprint() == next)
        {
            return Err("Another custom equipment entry already has this PoB text.".into());
        }
        let saved = &mut state.custom_equipment[index];
        saved.name = item.name;
        saved.base_type = item.base_type;
        saved.rarity = item.rarity;
        saved.item = item.item;
        Ok(custom_equipment_result(
            state,
            &state.custom_equipment[index],
            "updated",
        ))
    })
}

fn custom_equipment_detail(state: &ProfileState, item: &LocalEquipment) -> Value {
    let archived = state.archived_custom_equipment.contains(&item.id);
    let tags = state
        .custom_equipment_tags
        .get(&item.id)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let note = state
        .custom_equipment_notes
        .get(&item.id)
        .map(String::as_str)
        .unwrap_or_default();
    json!({
        "summary": item.summary(archived), "raw": item.item.raw(), "fingerprint": item.item.fingerprint(),
        "sources": [], "tags": tags, "note": note,
    })
}

fn custom_equipment_result(state: &ProfileState, item: &LocalEquipment, status: &str) -> Value {
    json!({
        "status": status,
        "detail": custom_equipment_detail(state, item),
        "library": library_snapshot(&state.custom_equipment, &state.custom_folders, &state.archived_custom_equipment),
    })
}

fn persist_custom_equipment(profile: &Profile, item: LocalEquipment) -> Result<Value, String> {
    profile.update(|state| {
        if let Some(folder_id) = &item.folder_id
            && !state
                .custom_folders
                .iter()
                .any(|folder| &folder.id == folder_id)
        {
            return Err("Destination folder is not in the custom equipment library".into());
        }
        let hash = item.item.fingerprint();
        let (status, saved) = if let Some(existing) = state
            .custom_equipment
            .iter()
            .find(|entry| entry.item.fingerprint() == hash)
        {
            ("existing", existing)
        } else {
            if state
                .custom_equipment
                .iter()
                .any(|entry| entry.id == item.id)
            {
                return Err("The equipment ID is already in use".into());
            }
            if state.custom_equipment.len() >= MAX_ITEMS {
                return Err("The equipment library exceeds the supported size".into());
            }
            state.custom_equipment.push(item);
            ("saved", state.custom_equipment.last().expect("just saved"))
        };
        Ok(custom_equipment_result(state, saved, status))
    })
}

fn persist_slot_favorite(profile: &Profile, favorite: LocalEquipment) -> Result<Value, String> {
    profile.update(|state| {
        let source = favorite.build_sources.first().ok_or("Missing equipment favorite source")?;
        let hash = favorite.item.fingerprint();
        if state.build_equipment.iter().any(|entry| entry.item.fingerprint() != hash && entry.build_sources.contains(source)) {
            return Err("This equipment source is already associated with different PoB item text".into());
        }
        if let Some(entry) = state.build_equipment.iter_mut().find(|entry| entry.item.fingerprint() == hash) {
            let status = if entry.build_sources.contains(source) {
                "unchanged"
            } else {
                if entry.build_sources.len() >= MAX_BUILD_SOURCES {
                    return Err("The equipment entry has too many sources".into());
                }
                entry.build_sources.push(source.clone());
                "source-added"
            };
            return Ok(json!({"status":status, "archived":state.archived_build_equipment.contains(&entry.id)}));
        }
        if state.build_equipment.len() >= MAX_ITEMS {
            return Err("The equipment library exceeds the supported size".into());
        }
        if state.build_equipment.iter().any(|entry| entry.id == favorite.id) {
            return Err("The equipment ID is already in use".into());
        }
        state.build_equipment.push(favorite);
        Ok(json!({"status":"saved", "archived":false}))
    })
}

fn favorite_build_slot(
    profile: &Profile,
    repo: &Path,
    runtime: &LuaRuntime,
    args: &Value,
) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let raw = required_string(args, "raw", 100_000)?;
    let source: BuildSource = serde_json::from_value(args["source"].clone())
        .map_err(|_| "Invalid equipment favorite source")?;
    if !matches!(
        &source,
        BuildSource::EquipmentFavorite {
            slot_name: Some(_),
            item_id,
            ..
        } if item_id != "0"
    ) || !source.valid()
    {
        return Err("Invalid equipment favorite source".into());
    }
    let favorite = normalize_build_favorite(id, raw, source, repo, runtime, false)?;
    persist_slot_favorite(profile, favorite)
}

fn favorite_build_jewel(
    profile: &Profile,
    repo: &Path,
    runtime: &LuaRuntime,
    args: &Value,
) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let raw = required_string(args, "raw", 100_000)?;
    let source: BuildSource = serde_json::from_value(args["source"].clone())
        .map_err(|_| "Invalid jewel favorite source")?;
    if !matches!(
        &source,
        BuildSource::PobImport { pob_item_id, .. } if pob_item_id.trim() != "0"
    ) || !source.valid()
    {
        return Err("Invalid jewel favorite source".into());
    }
    let favorite = normalize_build_favorite(id, raw, source, repo, runtime, true)?;
    persist_slot_favorite(profile, favorite)
}

fn normalize_build_favorite(
    id: &str,
    raw: &str,
    source: BuildSource,
    repo: &Path,
    runtime: &LuaRuntime,
    jewel: bool,
) -> Result<LocalEquipment, String> {
    let normalized = run_lua(repo, runtime, false, |lua| lua.normalize_item(raw))?;
    if jewel && normalized["view"]["itemClass"] != "Jewel" {
        return Err("Only PoB jewel items can be saved from a jewel socket".into());
    }
    let canonical = normalized["item"]["raw"].as_str().ok_or(if jewel {
        "PoB could not read the jewel"
    } else {
        "PoB could not read the slot equipment"
    })?;
    // Imported jewel text may omit generated properties such as LevelReq.
    // Slot favorites retain their original stricter line-for-line validation.
    let intact = if jewel {
        clipboard_round_trips(raw, canonical)
    } else {
        item_text_lines(raw) == item_text_lines(canonical)
    };
    if !intact {
        return Err(if jewel {
            "The jewel text did not survive PoB normalization"
        } else {
            "The slot equipment text did not survive PoB normalization"
        }
        .into());
    }
    LocalEquipment::replay(id, canonical, None, vec![source], repo, runtime)?.ok_or_else(|| {
        if jewel {
            "The jewel is not supported by the pinned PoB runtime"
        } else {
            "The slot equipment is not supported by the pinned PoB runtime"
        }
        .into()
    })
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalFolder {
    id: String,
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent_id: Option<String>,
    sort_order: u32,
}

impl LocalFolder {
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn from_electron(value: &Value) -> Option<Self> {
        let folder = Self {
            id: value["id"].as_str()?.into(),
            name: value["name"].as_str()?.into(),
            parent_id: match &value["parentId"] {
                Value::Null => None,
                Value::String(id) => Some(id.clone()),
                _ => return None,
            },
            sort_order: u32::try_from(value["sortOrder"].as_u64()?).ok()?,
        };
        folder.valid().then_some(folder)
    }

    fn valid(&self) -> bool {
        valid_id(&self.id, 160)
            && valid_folder_name(&self.name)
            && self
                .parent_id
                .as_ref()
                .is_none_or(|id| *id != self.id && valid_id(id, 160))
    }
}

fn valid_folder_name(name: &str) -> bool {
    !name.trim().is_empty()
        && name.encode_utf16().count() <= 120
        && !name.chars().any(char::is_control)
}

fn folder_name(args: &Value) -> Result<&str, String> {
    let name = required_string(args, "name", 480)?.trim();
    valid_folder_name(name)
        .then_some(name)
        .ok_or_else(|| "Invalid folder name".into())
}

#[derive(Default)]
pub struct FolderMerge {
    pub added: usize,
    pub kept: usize,
    pub skipped: usize,
}

pub fn merge_folders(
    local: &mut Vec<LocalFolder>,
    mut pending: Vec<LocalFolder>,
) -> Result<FolderMerge, String> {
    if pending.len() > MAX_FOLDERS {
        return Err("The equipment folder backup exceeds the supported size".into());
    }
    let mut known: HashSet<_> = local.iter().map(|folder| folder.id.clone()).collect();
    let mut counts = FolderMerge::default();
    // Parents may follow their children in a backup. Process only folders reachable from the root
    // or from an existing local folder; any cycle or missing parent is left in pending.
    while !pending.is_empty() {
        let previous = pending.len();
        let mut waiting = Vec::new();
        for folder in pending {
            if !folder.valid() {
                counts.skipped += 1;
            } else if known.contains(&folder.id) {
                counts.kept += 1;
            } else if folder
                .parent_id
                .as_ref()
                .is_some_and(|parent| !known.contains(parent))
            {
                waiting.push(folder);
            } else {
                if local.len() >= MAX_FOLDERS {
                    return Err("The equipment folder library exceeds the supported size".into());
                }
                known.insert(folder.id.clone());
                local.push(folder);
                counts.added += 1;
            }
        }
        if waiting.len() == previous {
            counts.skipped += waiting.len();
            break;
        }
        pending = waiting;
    }
    Ok(counts)
}

pub fn validate_folders(folders: Vec<LocalFolder>) -> Result<Vec<LocalFolder>, String> {
    let mut validated = Vec::new();
    let counts = merge_folders(&mut validated, folders)?;
    if counts.kept != 0 || counts.skipped != 0 {
        return Err("Invalid equipment folder hierarchy".into());
    }
    Ok(validated)
}

pub fn validate_backup(
    items: Vec<LocalEquipment>,
    folders: &[LocalFolder],
    build_root: bool,
    repo: &Path,
    runtime: &LuaRuntime,
) -> Result<Vec<LocalEquipment>, String> {
    if items.len() > MAX_ITEMS {
        return Err("The equipment backup exceeds the supported size".into());
    }
    let mut ids = HashSet::new();
    let mut hashes = HashSet::new();
    let folder_ids: HashSet<_> = folders.iter().map(|folder| &folder.id).collect();
    let mut validated = Vec::new();
    for item in items {
        let sources_valid = if build_root {
            !item.build_sources.is_empty()
                && item.build_sources.iter().all(BuildSource::valid)
                && item.build_sources.iter().collect::<HashSet<_>>().len()
                    == item.build_sources.len()
        } else {
            item.build_sources.is_empty()
        };
        if !sources_valid
            || item
                .folder_id
                .as_ref()
                .is_some_and(|id| !folder_ids.contains(id))
            || !item.item.valid()
            || !ids.insert(item.id.clone())
            || !hashes.insert(item.item.fingerprint().to_owned())
        {
            return Err("Invalid or duplicate equipment".into());
        }
        let recovered = LocalEquipment::replay(
            &item.id,
            item.item.raw(),
            item.folder_id,
            item.build_sources,
            repo,
            runtime,
        )?
        .ok_or("Equipment did not survive PoB validation")?;
        validated.push(recovered);
    }
    Ok(validated)
}

fn merge(
    local: &mut Vec<LocalEquipment>,
    incoming: Vec<LocalEquipment>,
    folders: &[LocalFolder],
) -> Result<(usize, usize), String> {
    let mut ids: HashSet<_> = local.iter().map(|item| item.id.clone()).collect();
    let mut hashes: HashSet<_> = local
        .iter()
        .map(|item| item.item.fingerprint().to_owned())
        .collect();
    let folder_ids: HashSet<_> = folders.iter().map(|folder| &folder.id).collect();
    let before = local.len();
    let mut reset_memberships = 0;
    for mut item in incoming {
        if !ids.contains(&item.id) && !hashes.contains(item.item.fingerprint()) {
            if local.len() >= MAX_ITEMS {
                return Err("The equipment library exceeds the supported size".into());
            }
            ids.insert(item.id.clone());
            hashes.insert(item.item.fingerprint().to_owned());
            if item
                .folder_id
                .as_ref()
                .is_some_and(|id| !folder_ids.contains(id))
            {
                item.folder_id = None;
                reset_memberships += 1;
            }
            local.push(item);
        }
    }
    Ok((local.len() - before, reset_memberships))
}

pub fn merge_custom_equipment(
    state: &mut ProfileState,
    incoming: Vec<LocalEquipment>,
    mut tags: EquipmentTags,
    mut notes: EquipmentNotes,
    mut archived: BTreeSet<String>,
) -> Result<(usize, usize), String> {
    let before = state.custom_equipment.len();
    let result = merge(&mut state.custom_equipment, incoming, &state.custom_folders)?;
    for item in &state.custom_equipment[before..] {
        if let Some(tags) = tags.remove(&item.id) {
            state.custom_equipment_tags.insert(item.id.clone(), tags);
        }
        if let Some(note) = notes.remove(&item.id) {
            state.custom_equipment_notes.insert(item.id.clone(), note);
        }
        if archived.remove(&item.id) {
            state.archived_custom_equipment.insert(item.id.clone());
        }
    }
    Ok(result)
}

fn equipment_move_target<'a>(target: &'a Value, root: &str) -> Result<Option<&'a str>, String> {
    // Folder IDs are scoped to their roots and may be shared by different roots.
    if target["root"] != root {
        return Err("Equipment cannot be moved between source roots".into());
    }
    folder_destination_id(target)
}

pub(crate) fn folder_destination_id(target: &Value) -> Result<Option<&str>, String> {
    match target.get("folderId") {
        Some(Value::Null) => Ok(None),
        Some(Value::String(id)) if valid_id(id, 160) => Ok(Some(id)),
        _ => Err("Invalid destination folder".into()),
    }
}

fn move_equipment(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let root = if build_root { "build" } else { "custom" };
    let folder_id = equipment_move_target(&args["target"], root)?;
    profile.update(|state| {
        let (items, folders, archived) = if build_root {
            (
                &mut state.build_equipment,
                &state.build_folders,
                &state.archived_build_equipment,
            )
        } else {
            (
                &mut state.custom_equipment,
                &state.custom_folders,
                &state.archived_custom_equipment,
            )
        };
        if let Some(folder_id) = folder_id
            && !folders.iter().any(|folder| folder.id == folder_id)
        {
            return Err(format!(
                "Destination folder is not in the {root} equipment library"
            ));
        }
        let item = items
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or_else(|| format!("Equipment is not in the {root} equipment library"))?;
        item.folder_id = folder_id.map(str::to_owned);
        Ok(item.summary(archived.contains(id)))
    })
}

pub fn merge_build_equipment(
    state: &mut ProfileState,
    incoming: Vec<LocalEquipment>,
    mut tags: EquipmentTags,
    mut notes: EquipmentNotes,
    mut archived: ArchivedBuildEquipment,
) -> Result<(usize, usize), String> {
    let before = state.build_equipment.len();
    let result = merge(&mut state.build_equipment, incoming, &state.build_folders)?;
    for item in &state.build_equipment[before..] {
        if let Some(tags) = tags.remove(&item.id) {
            state.build_equipment_tags.insert(item.id.clone(), tags);
        }
        if let Some(note) = notes.remove(&item.id) {
            state.build_equipment_notes.insert(item.id.clone(), note);
        }
        if archived.remove(&item.id) {
            state.archived_build_equipment.insert(item.id.clone());
        }
    }
    Ok(result)
}

fn save_equipment_tags(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let tags = normalize_tags(&args["tags"])?;
    profile.update(|state| {
        let (items, stored, scope) = if build_root {
            (
                &state.build_equipment,
                &mut state.build_equipment_tags,
                "build",
            )
        } else {
            (
                &state.custom_equipment,
                &mut state.custom_equipment_tags,
                "custom",
            )
        };
        if !items.iter().any(|item| item.id == id) {
            return Err(format!("Equipment is not in the {scope} equipment library"));
        }
        let reply = json!(tags);
        if tags.is_empty() {
            stored.remove(id);
        } else {
            stored.insert(id.into(), tags);
        }
        Ok(reply)
    })
}

fn save_equipment_note(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let note = normalize_note(args["note"].as_str().ok_or("Equipment note must be text")?)?;
    profile.update(|state| {
        let (items, stored, scope) = if build_root {
            (
                &state.build_equipment,
                &mut state.build_equipment_notes,
                "build",
            )
        } else {
            (
                &state.custom_equipment,
                &mut state.custom_equipment_notes,
                "custom",
            )
        };
        if !items.iter().any(|item| item.id == id) {
            return Err(format!("Equipment is not in the {scope} equipment library"));
        }
        let reply = json!(note);
        if note.is_empty() {
            stored.remove(id);
        } else {
            stored.insert(id.into(), note);
        }
        Ok(reply)
    })
}

fn create_folder(folders: &mut Vec<LocalFolder>, args: &Value) -> Result<LocalFolder, String> {
    let id = required_string(args, "id", 160)?;
    let name = folder_name(args)?;
    let parent_id = match args.get("parentId") {
        Some(Value::Null) => None,
        Some(Value::String(id)) => Some(id.clone()),
        _ => return Err("Invalid parent folder".into()),
    };
    if let Some(existing) = folders.iter().find(|folder| folder.id == id) {
        // An interrupted UI request can be retried with the same ID and payload.
        if existing.name == name && existing.parent_id == parent_id {
            return Ok(existing.clone());
        }
        return Err("The equipment folder ID is already in use".into());
    }
    let sort_order = folders
        .iter()
        .filter(|folder| folder.parent_id == parent_id)
        .map(|folder| folder.sort_order)
        .max()
        .map_or(0, |order| order.saturating_add(1));
    let folder = LocalFolder {
        id: id.into(),
        name: name.into(),
        parent_id,
        sort_order,
    };
    let merged = merge_folders(folders, vec![folder.clone()])?;
    if merged.added != 1 {
        return Err("Invalid folder name or parent".into());
    }
    Ok(folder)
}

fn create_local_folder(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    profile.update(|state| {
        let folders = if build_root {
            &mut state.build_folders
        } else {
            &mut state.custom_folders
        };
        create_folder(folders, args).map(|folder| json!(folder))
    })
}

fn market_folder_realm(args: &Value) -> Result<crate::market_realm::Realm, String> {
    serde_json::from_value(args["realm"].clone()).map_err(|_| "Invalid marketplace realm".into())
}

fn market_folder_depth(folders: &[LocalFolder], id: &str) -> Result<usize, String> {
    let root = folders
        .iter()
        .find(|folder| folder.id == id)
        .ok_or("Folder not found")?;
    let mut parent = root.parent_id.as_deref();
    let mut ancestors = HashSet::new();
    let mut depth = 1;
    while let Some(parent_id) = parent {
        if !ancestors.insert(parent_id) {
            return Err("Invalid equipment folder hierarchy".into());
        }
        let folder = folders
            .iter()
            .find(|folder| folder.id == parent_id)
            .ok_or("Invalid parent folder")?;
        depth += 1;
        parent = folder.parent_id.as_deref();
    }
    let mut pending = vec![(id, depth)];
    let mut seen = HashSet::new();
    let mut maximum = depth;
    while let Some((current, current_depth)) = pending.pop() {
        if !seen.insert(current) {
            return Err("Invalid equipment folder hierarchy".into());
        }
        maximum = maximum.max(current_depth);
        pending.extend(
            folders
                .iter()
                .filter(|folder| folder.parent_id.as_deref() == Some(current))
                .map(|folder| (folder.id.as_str(), current_depth + 1)),
        );
    }
    Ok(maximum)
}

fn create_market_folder(profile: &Profile, args: &Value) -> Result<Value, String> {
    let realm = market_folder_realm(args)?;
    profile.update(|state| {
        let folders = state.market_folders.entry(realm).or_default();
        let existing = folders
            .iter()
            .any(|folder| Some(folder.id.as_str()) == args["id"].as_str());
        let folder = create_folder(folders, args)?;
        if !existing && market_folder_depth(folders, &folder.id)? > MAX_MARKET_FOLDER_DEPTH {
            return Err("Market favorite folders support up to three levels".into());
        }
        Ok(json!(folder))
    })
}

fn set_equipment_archived(
    profile: &Profile,
    args: &Value,
    build_root: bool,
) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let archived = args["archived"]
        .as_bool()
        .ok_or("Archive state must be a boolean")?;
    profile.update(|state| {
        let (items, archive_ids) = if build_root {
            (&state.build_equipment, &mut state.archived_build_equipment)
        } else {
            (
                &state.custom_equipment,
                &mut state.archived_custom_equipment,
            )
        };
        let item = items
            .iter()
            .find(|item| item.id == id)
            .ok_or("Equipment is not in this equipment library")?;
        if archived {
            archive_ids.insert(id.into());
        } else {
            archive_ids.remove(id);
        }
        Ok(item.summary(archived))
    })
}

fn delete_equipment(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    profile.update(|state| {
        let (items, tags, notes, archived, scope) = if build_root {
            (
                &mut state.build_equipment,
                &mut state.build_equipment_tags,
                &mut state.build_equipment_notes,
                &mut state.archived_build_equipment,
                "build",
            )
        } else {
            (
                &mut state.custom_equipment,
                &mut state.custom_equipment_tags,
                &mut state.custom_equipment_notes,
                &mut state.archived_custom_equipment,
                "custom",
            )
        };
        let index = items
            .iter()
            .position(|item| item.id == id)
            .ok_or_else(|| format!("Equipment is not in the {scope} equipment library"))?;
        items.remove(index);
        tags.remove(id);
        notes.remove(id);
        archived.remove(id);
        Ok(Value::Null)
    })
}

fn build_source_details(item: &LocalEquipment, builds: &[Value]) -> Vec<Value> {
    let names: HashMap<_, _> = builds
        .iter()
        .filter_map(|build| Some((build["id"].as_str()?, build["metadata"]["name"].as_str()?)))
        .collect();
    item.build_sources
        .iter()
        .map(|source| json!({"reference": source, "buildName": names.get(source.build_id())}))
        .collect()
}

fn remove_build_source(profile: &Profile, args: &Value) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let reference: BuildSource = serde_json::from_value(args["reference"].clone())
        .map_err(|_| "Invalid equipment source reference")?;
    if !reference.valid() {
        return Err("Invalid equipment source reference".into());
    }
    profile.update(|state| {
        let item = state
            .build_equipment
            .iter_mut()
            .find(|item| item.id == id)
            .ok_or("Equipment is not in the build equipment library")?;
        let index = item
            .build_sources
            .iter()
            .position(|source| source == &reference)
            .ok_or("Equipment source is not on this entry")?;
        if item.build_sources.len() <= 1 {
            return Err("Build equipment must keep at least one source".into());
        }
        item.build_sources.remove(index);
        Ok(json!(build_source_details(item, &state.builds)))
    })
}

fn rename_folder<'a>(
    folders: &'a mut [LocalFolder],
    args: &Value,
    missing: &str,
) -> Result<&'a LocalFolder, String> {
    let id = required_string(args, "id", 160)?;
    let name = folder_name(args)?;
    let folder = folders
        .iter_mut()
        .find(|folder| folder.id == id)
        .ok_or(missing)?;
    folder.name = name.into();
    Ok(folder)
}

fn rename_local_folder(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    profile.update(|state| {
        let (folders, missing) = if build_root {
            (
                &mut state.build_folders,
                "Folder is not in the build equipment library",
            )
        } else {
            (
                &mut state.custom_folders,
                "Folder is not in the custom equipment library",
            )
        };
        rename_folder(folders, args, missing).map(|folder| json!(folder))
    })
}

fn rename_market_folder(profile: &Profile, args: &Value) -> Result<Value, String> {
    let realm = market_folder_realm(args)?;
    profile.update(|state| {
        let missing = "Folder is not in this marketplace realm";
        let folders = state.market_folders.get_mut(&realm).ok_or(missing)?;
        rename_folder(folders, args, missing)?;
        Ok(json!(sorted_folders(folders)))
    })
}

pub(crate) fn folder_order(a: &LocalFolder, b: &LocalFolder) -> Ordering {
    (a.sort_order, &a.name, &a.id).cmp(&(b.sort_order, &b.name, &b.id))
}

fn sorted_siblings<'a>(
    folders: &'a mut [LocalFolder],
    parent_id: Option<&str>,
) -> Vec<&'a mut LocalFolder> {
    let mut siblings: Vec<_> = folders
        .iter_mut()
        .filter(|folder| folder.parent_id.as_deref() == parent_id)
        .collect();
    siblings.sort_by(|a, b| folder_order(a, b));
    siblings
}

fn normalize_sibling_order(
    folders: &mut [LocalFolder],
    parent_id: Option<&str>,
    last: Option<&str>,
) {
    let mut siblings = sorted_siblings(folders, parent_id);
    if let Some(last) = last
        && let Some(index) = siblings.iter().position(|folder| folder.id == last)
    {
        siblings[index..].rotate_left(1);
    }
    for (order, folder) in siblings.into_iter().enumerate() {
        folder.sort_order = order as u32;
    }
}

fn library_snapshot(
    items: &[LocalEquipment],
    folders: &[LocalFolder],
    archived: &BTreeSet<String>,
) -> Value {
    let folders = sorted_folders(folders);
    let mut items: Vec<_> = items.iter().collect();
    items.sort_by(|a, b| (&a.name, &a.base_type, &a.id).cmp(&(&b.name, &b.base_type, &b.id)));
    let items: Vec<_> = items
        .into_iter()
        .map(|item| item.summary(archived.contains(&item.id)))
        .collect();
    json!({"items":items, "folders":folders})
}

pub(crate) fn search_fields(
    state: &ProfileState,
    build_root: bool,
    ids: &BTreeSet<&str>,
) -> Vec<Value> {
    let (items, tags, notes) = if build_root {
        (
            &state.build_equipment,
            &state.build_equipment_tags,
            &state.build_equipment_notes,
        )
    } else {
        (
            &state.custom_equipment,
            &state.custom_equipment_tags,
            &state.custom_equipment_notes,
        )
    };
    items
        .iter()
        .filter(|item| ids.contains(item.id()))
        .map(|item| {
            json!({
                "id": item.id(), "raw": item.item.raw(),
                "tags": tags.get(item.id()).map(Vec::as_slice).unwrap_or_default(),
                "note": notes.get(item.id()).map(String::as_str).unwrap_or_default(),
            })
        })
        .collect()
}

fn sorted_folders(folders: &[LocalFolder]) -> Vec<&LocalFolder> {
    let mut sorted: Vec<_> = folders.iter().collect();
    sorted.sort_by(|a, b| folder_order(a, b));
    sorted
}

fn move_folder(
    folders: &mut [LocalFolder],
    id: &str,
    parent_id: Option<&str>,
    missing: &str,
    missing_destination: &str,
) -> Result<(), String> {
    if let Some(parent_id) = parent_id
        && !folders.iter().any(|folder| folder.id == parent_id)
    {
        return Err(missing_destination.into());
    }
    let folder = folders
        .iter_mut()
        .find(|folder| folder.id == id)
        .ok_or(missing)?;
    if folder.parent_id.as_deref() != parent_id {
        let previous_parent =
            std::mem::replace(&mut folder.parent_id, parent_id.map(str::to_owned));
        validate_folders(folders.to_vec())?;
        normalize_sibling_order(folders, previous_parent.as_deref(), None);
        normalize_sibling_order(folders, parent_id, Some(id));
    }
    Ok(())
}

fn move_local_folder(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    let root = if build_root { "build" } else { "custom" };
    let parent_id = equipment_move_target(&args["target"], root)?;
    profile.update(|state| {
        let (folders, items, archived) = if build_root {
            (
                &mut state.build_folders,
                &state.build_equipment,
                &state.archived_build_equipment,
            )
        } else {
            (
                &mut state.custom_folders,
                &state.custom_equipment,
                &state.archived_custom_equipment,
            )
        };
        move_folder(
            folders,
            id,
            parent_id,
            &format!("Folder is not in the {root} equipment library"),
            &format!("Destination folder is not in the {root} equipment library"),
        )?;
        Ok(library_snapshot(items, folders, archived))
    })
}

fn move_market_folder(profile: &Profile, args: &Value) -> Result<Value, String> {
    let realm = market_folder_realm(args)?;
    let id = required_string(args, "id", 160)?;
    let target = &args["target"];
    if target["realm"] != realm.profile() {
        return Err("Folders cannot move between marketplace realms".into());
    }
    let parent_id = folder_destination_id(target)?;
    profile.update(|state| {
        let missing = "Folder is not in this marketplace realm";
        let folders = state.market_folders.get_mut(&realm).ok_or(missing)?;
        let previous_parent = folders
            .iter()
            .find(|folder| folder.id == id)
            .map(|folder| folder.parent_id.clone());
        let previous_depth = market_folder_depth(folders, id)?;
        move_folder(
            folders,
            id,
            parent_id,
            missing,
            "Destination folder is not in this marketplace realm",
        )?;
        if previous_parent.is_some_and(|previous| previous.as_deref() != parent_id) {
            let depth = market_folder_depth(folders, id)?;
            if depth > MAX_MARKET_FOLDER_DEPTH && depth >= previous_depth {
                return Err("Market favorite folders support up to three levels".into());
            }
        }
        Ok(json!(sorted_folders(folders)))
    })
}

fn folder_order_ids(args: &Value, key: &str) -> Result<Vec<String>, String> {
    serde_json::from_value(args[key].clone())
        .ok()
        .filter(|ids: &Vec<String>| (2..=MAX_FOLDERS).contains(&ids.len()))
        .ok_or_else(|| format!("Invalid {key}"))
}

fn reorder_siblings(
    folders: &mut [LocalFolder],
    parent_id: Option<&str>,
    before: &[String],
    ordered: &[String],
    missing_parent: &str,
) -> Result<(), String> {
    if let Some(parent_id) = parent_id
        && !folders.iter().any(|folder| folder.id == parent_id)
    {
        return Err(missing_parent.into());
    }
    let siblings = sorted_siblings(folders, parent_id);
    let current_ids = || siblings.iter().map(|folder| &folder.id);
    // An exact retry has already achieved the requested order.
    if current_ids().eq(ordered.iter()) {
        return Ok(());
    }
    if !current_ids().eq(before.iter()) {
        return Err("The sibling folders changed before the order was saved".into());
    }
    let ranks: HashMap<_, _> = ordered
        .iter()
        .enumerate()
        .map(|(rank, id)| (id, rank as u32))
        .collect();
    if ranks.len() != ordered.len()
        || ranks.len() != siblings.len()
        || !current_ids().all(|id| ranks.contains_key(id))
    {
        return Err("Folder order must contain each sibling exactly once".into());
    }
    for folder in siblings {
        folder.sort_order = ranks[&folder.id];
    }
    Ok(())
}

fn reorder_local_folders(
    profile: &Profile,
    args: &Value,
    build_root: bool,
) -> Result<Value, String> {
    let root = if build_root { "build" } else { "custom" };
    let parent_id = equipment_move_target(&args["target"], root)?;
    let before = folder_order_ids(args, "beforeIds")?;
    let ordered = folder_order_ids(args, "orderedIds")?;
    profile.update(|state| {
        let (folders, items, archived) = if build_root {
            (
                &mut state.build_folders,
                &state.build_equipment,
                &state.archived_build_equipment,
            )
        } else {
            (
                &mut state.custom_folders,
                &state.custom_equipment,
                &state.archived_custom_equipment,
            )
        };
        reorder_siblings(
            folders,
            parent_id,
            &before,
            &ordered,
            &format!("Parent folder is not in the {root} equipment library"),
        )?;
        Ok(library_snapshot(items, folders, archived))
    })
}

fn list_market_folders(profile: &Profile, args: &Value) -> Result<Value, String> {
    let realm = market_folder_realm(args)?;
    let state = profile.read()?;
    let folders = state
        .market_folders
        .get(&realm)
        .map(Vec::as_slice)
        .unwrap_or_default();
    Ok(json!(sorted_folders(folders)))
}

fn reorder_market_folders(profile: &Profile, args: &Value) -> Result<Value, String> {
    let realm = market_folder_realm(args)?;
    let target = &args["target"];
    if target["realm"] != realm.profile() {
        return Err("Folders cannot be reordered across marketplace realms".into());
    }
    let parent_id = folder_destination_id(target)?;
    let before = folder_order_ids(args, "beforeIds")?;
    let ordered = folder_order_ids(args, "orderedIds")?;
    profile.update(|state| {
        let folders = state
            .market_folders
            .get_mut(&realm)
            .ok_or("No folders in this marketplace realm")?;
        reorder_siblings(
            folders,
            parent_id,
            &before,
            &ordered,
            "Parent folder is not in this marketplace realm",
        )?;
        Ok(json!(sorted_folders(folders)))
    })
}

fn delete_folder(
    folders: &mut Vec<LocalFolder>,
    id: &str,
    missing: &str,
) -> Result<Option<String>, String> {
    let index = folders
        .iter()
        .position(|folder| folder.id == id)
        .ok_or(missing)?;
    let parent_id = folders.remove(index).parent_id;
    for child in folders
        .iter_mut()
        .filter(|folder| folder.parent_id.as_deref() == Some(id))
    {
        child.parent_id = parent_id.clone();
    }
    // As in Electron, normalize the destination siblings after promotion.
    normalize_sibling_order(folders, parent_id.as_deref(), None);
    Ok(parent_id)
}

fn delete_local_folder(profile: &Profile, args: &Value, build_root: bool) -> Result<Value, String> {
    let id = required_string(args, "id", 160)?;
    profile.update(|state| {
        let (folders, items, archived, missing) = if build_root {
            (
                &mut state.build_folders,
                &mut state.build_equipment,
                &state.archived_build_equipment,
                "Folder is not in the build equipment library",
            )
        } else {
            (
                &mut state.custom_folders,
                &mut state.custom_equipment,
                &state.archived_custom_equipment,
                "Folder is not in the custom equipment library",
            )
        };
        let parent_id = delete_folder(folders, id, missing)?;
        for item in items
            .iter_mut()
            .filter(|item| item.folder_id.as_deref() == Some(id))
        {
            item.folder_id = parent_id.clone();
        }
        Ok(library_snapshot(items, folders, archived))
    })
}

fn delete_market_folder(profile: &Profile, args: &Value) -> Result<Value, String> {
    let realm = market_folder_realm(args)?;
    let id = required_string(args, "id", 160)?;
    profile.update(|state| {
        let missing = "Folder is not in this marketplace realm";
        let folders = state.market_folders.get_mut(&realm).ok_or(missing)?;
        let parent_id = delete_folder(folders, id, missing)?;
        let response = json!({"folders":sorted_folders(folders), "parentId":parent_id});
        if folders.is_empty() {
            state.market_folders.remove(&realm);
        }
        if let std::collections::btree_map::Entry::Occupied(mut entries) = state
            .market_folder_memberships
            .entry(realm.profile().into())
        {
            if let Some(parent_id) = parent_id {
                for folder in entries
                    .get_mut()
                    .values_mut()
                    .filter(|folder| folder.as_str() == id)
                {
                    *folder = parent_id.clone();
                }
            } else {
                entries.get_mut().retain(|_, folder| folder != id);
                if entries.get().is_empty() {
                    entries.remove();
                }
            }
        }
        Ok(response)
    })
}

pub fn register(host: &HostChannel, profile: Arc<Profile>, repo: PathBuf, runtime: LuaRuntime) {
    let writer = profile.clone();
    bind(host, "equipment.market.createFolder", move |args| {
        create_market_folder(&writer, &args)
    });
    let writer = profile.clone();
    bind(host, "equipment.market.renameFolder", move |args| {
        rename_market_folder(&writer, &args)
    });
    let writer = profile.clone();
    bind(host, "equipment.market.deleteFolder", move |args| {
        delete_market_folder(&writer, &args)
    });
    let writer = profile.clone();
    bind(host, "equipment.market.moveFolder", move |args| {
        move_market_folder(&writer, &args)
    });
    let reader = profile.clone();
    bind(host, "equipment.market.listFolders", move |args| {
        list_market_folders(&reader, &args)
    });
    let writer = profile.clone();
    bind(host, "equipment.market.reorderFolders", move |args| {
        reorder_market_folders(&writer, &args)
    });
    for (
        list,
        read,
        save_tags,
        save_note,
        set_archived,
        move_item,
        create_dir,
        rename_dir,
        delete_dir,
        delete_item,
        move_dir,
        reorder_dirs,
        build_root,
    ) in [
        (
            "equipment.custom.list",
            "equipment.custom.read",
            "equipment.custom.saveTags",
            "equipment.custom.saveNote",
            "equipment.custom.setArchived",
            "equipment.custom.move",
            "equipment.custom.createFolder",
            "equipment.custom.renameFolder",
            "equipment.custom.deleteFolder",
            "equipment.custom.deleteItem",
            "equipment.custom.moveFolder",
            "equipment.custom.reorderFolders",
            false,
        ),
        (
            "equipment.build.list",
            "equipment.build.read",
            "equipment.build.saveTags",
            "equipment.build.saveNote",
            "equipment.build.setArchived",
            "equipment.build.move",
            "equipment.build.createFolder",
            "equipment.build.renameFolder",
            "equipment.build.deleteFolder",
            "equipment.build.deleteItem",
            "equipment.build.moveFolder",
            "equipment.build.reorderFolders",
            true,
        ),
    ] {
        let reader = profile.clone();
        bind(host, list, move |_| {
            let state = reader.read()?;
            let (items, folders, archive_ids) = if build_root {
                (
                    &state.build_equipment,
                    &state.build_folders,
                    &state.archived_build_equipment,
                )
            } else {
                (
                    &state.custom_equipment,
                    &state.custom_folders,
                    &state.archived_custom_equipment,
                )
            };
            Ok(library_snapshot(items, folders, archive_ids))
        });
        let reader = profile.clone();
        bind(host, read, move |args| {
            let id = required_string(&args, "id", 160)?;
            let state = reader.read()?;
            let items = if build_root {
                &state.build_equipment
            } else {
                &state.custom_equipment
            };
            let item = items
                .iter()
                .find(|item| item.id == id && item.item.valid())
                .ok_or("Equipment is not available")?;
            if !build_root {
                return Ok(custom_equipment_detail(&state, item));
            }
            let sources = build_source_details(item, &state.builds);
            let tags = state
                .build_equipment_tags
                .get(id)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let note = state
                .build_equipment_notes
                .get(id)
                .map(String::as_str)
                .unwrap_or_default();
            let archived = state.archived_build_equipment.contains(id);
            Ok(
                json!({"summary":item.summary(archived), "raw":item.item.raw(), "sources":sources, "tags":tags, "note":note}),
            )
        });
        let writer = profile.clone();
        bind(host, save_tags, move |args| {
            save_equipment_tags(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, save_note, move |args| {
            save_equipment_note(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, set_archived, move |args| {
            set_equipment_archived(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, move_item, move |args| {
            move_equipment(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, create_dir, move |args| {
            create_local_folder(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, rename_dir, move |args| {
            rename_local_folder(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, delete_dir, move |args| {
            delete_local_folder(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, delete_item, move |args| {
            delete_equipment(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, move_dir, move |args| {
            move_local_folder(&writer, &args, build_root)
        });
        let writer = profile.clone();
        bind(host, reorder_dirs, move |args| {
            reorder_local_folders(&writer, &args, build_root)
        });
    }
    let writer = profile.clone();
    bind(host, "equipment.build.removeSource", move |args| {
        remove_build_source(&writer, &args)
    });
    let preview_repo = repo.clone();
    let preview_runtime = runtime.clone();
    bind(host, "equipment.custom.preview", move |args| {
        preview_custom_equipment(&preview_repo, &preview_runtime, &args)
    });
    let writer = profile.clone();
    let custom_repo = repo.clone();
    let custom_runtime = runtime.clone();
    bind(host, "equipment.custom.save", move |args| {
        save_custom_equipment(&writer, &custom_repo, &custom_runtime, &args)
    });
    let writer = profile.clone();
    let custom_repo = repo.clone();
    let custom_runtime = runtime.clone();
    bind(host, "equipment.custom.update", move |args| {
        update_custom_equipment(&writer, &custom_repo, &custom_runtime, &args)
    });
    let writer = profile.clone();
    let slot_repo = repo.clone();
    let slot_runtime = runtime.clone();
    bind(host, "equipment.build.favoriteSlot", move |args| {
        favorite_build_slot(&writer, &slot_repo, &slot_runtime, &args)
    });
    bind(host, "equipment.build.favoriteJewel", move |args| {
        favorite_build_jewel(&profile, &repo, &runtime, &args)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const CLIPBOARD_BONDED_ITEM: &str = "Rarity: RARE\nOnslaught Relic\nWarmonger Bow\nItem Level: 81\nSockets: S S S\nRune: Unknown\nRune: Unknown\nRune: Unknown\nImplicits: 2\n{tags:clipboard_rune}{enchant}{unscalable}Adds 9 to 15 Cold Damage\n{tags:clipboard_rune}{enchant}{unscalable}Bonded: 30% increased Freeze Buildup";

    #[test]
    fn clipboard_preview_keeps_runes_through_lua_and_rejects_changed_modifiers() {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let raw = CLIPBOARD_BONDED_ITEM;
        let args = json!({"id":"clipboard", "raw":raw, "clipboard":true});
        let preview = preview_custom_equipment(&repo, &Default::default(), &args).unwrap();
        let text = preview["raw"].as_str().unwrap();
        assert_eq!(text.matches("Rune: Unknown").count(), 3);
        assert!(text.contains("Bonded: 30% increased Freeze Buildup"));
        assert!(!clipboard_round_trips(
            raw,
            &text.replacen("Rune: Unknown", "", 1)
        ));
        assert!(!clipboard_round_trips(raw, &text.replace("30%", "20%")));
    }

    #[test]
    fn clipboard_preview_replays_multiple_bonded_modifiers_and_rejects_untrusted_ones() {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let preview = |raw: &str| {
            preview_custom_equipment(
                &repo,
                &Default::default(),
                &json!({"id":"clipboard", "raw":raw, "clipboard":true}),
            )
        };
        let multiple = format!(
            "{}\n{{tags:clipboard_rune}}{{enchant}}{{unscalable}}Bonded: 20% increased Cold Damage",
            CLIPBOARD_BONDED_ITEM.replace("Implicits: 2", "Implicits: 3")
        );
        let replayed = preview(&multiple).unwrap();
        let text = replayed["raw"].as_str().unwrap();
        assert!(text.contains("Bonded: 30% increased Freeze Buildup"));
        assert!(text.contains("Bonded: 20% increased Cold Damage"));
        assert!(clipboard_round_trips(&multiple, text));

        let unknown = CLIPBOARD_BONDED_ITEM.replace(
            "30% increased Freeze Buildup",
            "30% increased Imaginary Unicorn Power",
        );
        assert!(preview(&unknown).is_err());
        let untagged = CLIPBOARD_BONDED_ITEM.replace(
            "{tags:clipboard_rune}{enchant}{unscalable}Bonded:",
            "{enchant}{unscalable}Bonded:",
        );
        assert!(preview(&untagged).is_err());
        let no_unknown_rune = CLIPBOARD_BONDED_ITEM.replace("Rune: Unknown", "Rune: None");
        assert!(preview(&no_unknown_rune).is_err());
    }

    fn equipment_fixture(id: &str, raw: &str, folder_id: Option<&str>) -> LocalEquipment {
        serde_json::from_value(json!({
            "id":id, "name":"Fixture", "baseType":"Amethyst Ring", "rarity":"RARE", "folderId":folder_id,
            "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(raw), "pobVersion":"test", "gameDataVersion":"test"},
        })).unwrap()
    }

    #[test]
    fn custom_save_checks_destination_and_preserves_existing_entries() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let item = equipment_fixture;
        profile
            .update(|state| {
                state.build_folders = serde_json::from_value(
                    json!([{"id":"build-only","name":"Build","sortOrder":0}]),
                )
                .unwrap();
                state
                    .build_equipment
                    .push(item("build", "same raw", Some("build-only")));
                state.custom_folders = serde_json::from_value(
                    json!([{"id":"custom-folder","name":"Custom","sortOrder":0}]),
                )
                .unwrap();
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        assert!(
            persist_custom_equipment(&profile, item("new", "same raw", Some("build-only")))
                .is_err()
        );
        assert_eq!(fs::read(&file).unwrap(), before);
        let saved =
            persist_custom_equipment(&profile, item("new", "same raw", Some("custom-folder")))
                .unwrap();
        assert_eq!(saved["status"], "saved");
        assert_eq!(saved["detail"]["summary"]["folderId"], "custom-folder");
        let after = fs::read(&file).unwrap();
        let duplicate =
            persist_custom_equipment(&profile, item("duplicate", "same raw", None)).unwrap();
        assert_eq!(duplicate["status"], "existing");
        assert_eq!(duplicate["detail"]["summary"]["id"], "new");
        assert_eq!(duplicate["detail"]["summary"]["folderId"], "custom-folder");
        assert!(persist_custom_equipment(&profile, item("new", "different raw", None)).is_err());
        assert_eq!(fs::read(&file).unwrap(), after);
        assert_eq!(profile.read().unwrap().build_equipment.len(), 1);
    }

    #[test]
    fn custom_edit_keeps_id_and_folder_and_rejects_stale_or_duplicate_content() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let item = equipment_fixture;
        profile
            .update(|state| {
                state.custom_folders = serde_json::from_value(
                    json!([{"id":"custom-folder","name":"Custom","sortOrder":0}]),
                )
                .unwrap();
                state.custom_equipment = vec![
                    item("shared", "original", Some("custom-folder")),
                    item("peer", "duplicate", None),
                ];
                state.build_equipment = vec![
                    item("shared", "original", None),
                    item("build-only", "build", None),
                ];
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let expected = fingerprint("original");
        assert!(
            persist_custom_equipment_edit(
                &profile,
                item("build-only", "new", None),
                &fingerprint("build")
            )
            .is_err()
        );
        assert!(
            persist_custom_equipment_edit(&profile, item("shared", "duplicate", None), &expected)
                .is_err()
        );
        assert_eq!(fs::read(&file).unwrap(), before);

        let mut candidate = item("shared", "new", None);
        candidate.name = "Edited".into();
        let updated =
            persist_custom_equipment_edit(&profile, candidate.clone(), &expected).unwrap();
        assert_eq!(updated["status"], "updated");
        assert_eq!(updated["detail"]["summary"]["id"], "shared");
        assert_eq!(updated["detail"]["summary"]["folderId"], "custom-folder");
        assert_eq!(updated["detail"]["summary"]["name"], "Edited");
        let saved = fs::read(&file).unwrap();
        let mut expected_state: Value = serde_json::from_slice(&before).unwrap();
        candidate.folder_id = Some("custom-folder".into());
        expected_state["customEquipment"][0] = json!(candidate);
        assert_eq!(
            serde_json::from_slice::<Value>(&saved).unwrap(),
            expected_state
        );

        assert!(
            persist_custom_equipment_edit(
                &profile,
                item("shared", "another edit", None),
                &expected
            )
            .is_err()
        );
        let retried = persist_custom_equipment_edit(&profile, candidate, &expected).unwrap();
        assert_eq!(retried["status"], "unchanged");
        assert_eq!(fs::read(&file).unwrap(), saved);
    }

    #[test]
    fn market_folder_order_is_atomic_and_requires_current_siblings_in_the_same_realm() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile.update(|state| {
            state.market_folders = serde_json::from_value(json!({
                "cn":[{"id":"parent","name":"China parent","sortOrder":0},
                      {"id":"a","name":"China A","parentId":"parent","sortOrder":0},
                      {"id":"b","name":"China B","parentId":"parent","sortOrder":1},
                      {"id":"cn-only","name":"China only","sortOrder":1}],
                "global":[{"id":"parent","name":"Global parent","sortOrder":0},
                          {"id":"b","name":"Z","parentId":"parent","sortOrder":7},
                          {"id":"a","name":"A","parentId":"parent","sortOrder":7},
                          {"id":"deep","name":"Deep","parentId":"a","sortOrder":2}],
            })).unwrap();
            state.market_folder_memberships = serde_json::from_value(json!({
                "cn":{"shared-listing":"a"}, "global":{"shared-listing":"a","nested-listing":"deep"},
            })).unwrap();
            Ok(())
        }).unwrap();
        let order = |folders: Value| {
            folders
                .as_array()
                .unwrap()
                .iter()
                .filter(|entry| entry["parentId"] == "parent")
                .map(|entry| entry["id"].as_str().unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            order(list_market_folders(&profile, &json!({"realm":"global"})).unwrap()),
            ["a", "b"]
        );
        let request = |target_realm, parent: Value, before: Value, ordered: Value| {
            json!({"realm":"global",
            "target":{"realm":target_realm,"folderId":parent}, "beforeIds":before, "orderedIds":ordered})
        };
        let original = json!(["a", "b"]);
        let changed = json!(["b", "a"]);
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_time = mtime();
        for args in [
            request("cn", json!("parent"), original.clone(), changed.clone()),
            request("cn", Value::Null, original.clone(), changed.clone()),
            request(
                "global",
                json!("cn-only"),
                original.clone(),
                changed.clone(),
            ),
            request(
                "global",
                json!("parent"),
                changed.clone(),
                json!(["a", "deep"]),
            ),
            request(
                "global",
                json!("parent"),
                original.clone(),
                json!(["a", "a"]),
            ),
            request(
                "global",
                json!("parent"),
                original.clone(),
                json!(["a", "cn-only"]),
            ),
            request(
                "global",
                json!("parent"),
                original.clone(),
                json!(["a", "deep"]),
            ),
        ] {
            assert!(reorder_market_folders(&profile, &args).is_err(), "{args}");
        }
        reorder_market_folders(
            &profile,
            &request(
                "global",
                json!("parent"),
                original.clone(),
                original.clone(),
            ),
        )
        .unwrap();
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_time);

        let reorder = request("global", json!("parent"), original.clone(), changed);
        assert_eq!(
            order(reorder_market_folders(&profile, &reorder).unwrap()),
            ["b", "a"]
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["marketFolders"]["global"][1]["sortOrder"] = json!(0);
        expected["marketFolders"]["global"][2]["sortOrder"] = json!(1);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_time = mtime();
        reorder_market_folders(&profile, &reorder).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_time);
    }

    #[test]
    fn market_folder_move_rejects_cross_realm_and_cyclic_targets_and_keeps_memberships() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile.update(|state| {
            state.market_folders = serde_json::from_value(json!({
                "cn":[{"id":"destination","name":"China destination","sortOrder":0},
                      {"id":"moving","name":"China folder","parentId":"destination","sortOrder":0},
                      {"id":"foreign-only","name":"China only","sortOrder":1}],
                "global":[{"id":"parent","name":"Global parent","sortOrder":0},
                          {"id":"destination","name":"Global destination","sortOrder":6},
                          {"id":"moving","name":"Move this","parentId":"parent","sortOrder":1},
                          {"id":"old-sibling","name":"Old sibling","parentId":"parent","sortOrder":7},
                          {"id":"child","name":"Child","parentId":"moving","sortOrder":2},
                          {"id":"deep","name":"Deep","parentId":"moving","sortOrder":3},
                          {"id":"new-sibling","name":"New sibling","parentId":"destination","sortOrder":5}],
            })).unwrap();
            state.market_folder_memberships = serde_json::from_value(json!({
                "cn":{"same-listing":"moving"},
                "global":{"same-listing":"moving","deep-listing":"deep"},
            })).unwrap();
            Ok(())
        }).unwrap();

        let request = |id, realm, destination: Value| {
            json!({"realm":"global", "id":id,
            "target":{"realm":realm,"folderId":destination}})
        };
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_time = mtime();
        for args in [
            request("moving", "cn", json!("destination")),
            request("moving", "cn", Value::Null),
            request("moving", "global", json!("foreign-only")),
            request("foreign-only", "global", json!("destination")),
            request("moving", "global", json!("moving")),
            request("moving", "global", json!("child")),
            request("moving", "global", json!("deep")),
        ] {
            assert!(move_market_folder(&profile, &args).is_err(), "{args}");
        }
        move_market_folder(&profile, &request("moving", "global", json!("parent"))).unwrap();
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_time);

        let change = request("moving", "global", json!("destination"));
        let response = move_market_folder(&profile, &change).unwrap();
        let ids: Vec<_> = response
            .as_array()
            .unwrap()
            .iter()
            .filter(|folder| folder["parentId"] == "destination")
            .map(|folder| folder["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["new-sibling", "moving"]);
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["marketFolders"]["global"][2]["parentId"] = json!("destination");
        expected["marketFolders"]["global"][3]["sortOrder"] = json!(0);
        expected["marketFolders"]["global"][6]["sortOrder"] = json!(0);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_time = mtime();
        move_market_folder(&profile, &change).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_time);

        move_market_folder(&profile, &request("moving", "global", Value::Null)).unwrap();
        expected["marketFolders"]["global"][2]
            .as_object_mut()
            .unwrap()
            .remove("parentId");
        expected["marketFolders"]["global"][2]["sortOrder"] = json!(2);
        expected["marketFolders"]["global"][1]["sortOrder"] = json!(1);
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
            expected
        );
    }

    #[test]
    fn market_folder_deletion_promotes_direct_content_in_only_one_realm() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let path = directory.path().join("build-library.v1.json");
        profile
            .update(|state| {
                state.market_folders = serde_json::from_value(json!({
                "cn":[{"id":"shared","name":"China","sortOrder":0},
                      {"id":"foreign-only","name":"China child","parentId":"shared","sortOrder":0}],
                "global":[{"id":"parent","name":"Global parent","sortOrder":0},
                          {"id":"shared","name":"Global folder","parentId":"parent","sortOrder":1},
                          {"id":"child","name":"Child","parentId":"shared","sortOrder":4},
                          {"id":"deep","name":"Deep","parentId":"child","sortOrder":2},
                          {"id":"sibling","name":"Sibling","parentId":"parent","sortOrder":0}],
            })).unwrap();
                state.market_folder_memberships = serde_json::from_value(json!({
                    "cn":{"same-listing":"shared"},
                    "global":{"same-listing":"shared","deep-listing":"deep"},
                }))
                .unwrap();
                Ok(())
            })
            .unwrap();
        let before = fs::read(&path).unwrap();
        let mtime = || fs::metadata(&path).unwrap().modified().unwrap();
        let before_time = mtime();
        for args in [
            json!({"realm":"global", "id":"foreign-only"}),
            json!({"realm":"unknown", "id":"shared"}),
            json!({"realm":"global", "id":null}),
        ] {
            assert!(delete_market_folder(&profile, &args).is_err(), "{args}");
        }
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(mtime(), before_time);

        let nested = json!({"realm":"global", "id":"shared"});
        assert_eq!(
            delete_market_folder(&profile, &nested).unwrap()["parentId"],
            "parent"
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        let folders = expected["marketFolders"]["global"].as_array_mut().unwrap();
        folders.remove(1);
        folders[1]["parentId"] = json!("parent");
        folders[1]["sortOrder"] = json!(1);
        expected["marketFolderMemberships"]["global"]["same-listing"] = json!("parent");
        let saved = fs::read(&path).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_time = mtime();
        assert!(delete_market_folder(&profile, &nested).is_err());
        assert_eq!(fs::read(&path).unwrap(), saved);
        assert_eq!(mtime(), saved_time);

        assert_eq!(
            delete_market_folder(&profile, &json!({"realm":"global", "id":"parent"})).unwrap()["parentId"],
            Value::Null
        );
        let folders = expected["marketFolders"]["global"].as_array_mut().unwrap();
        folders.remove(0);
        for index in [0, 2] {
            folders[index].as_object_mut().unwrap().remove("parentId");
        }
        expected["marketFolderMemberships"]["global"]
            .as_object_mut()
            .unwrap()
            .remove("same-listing");
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&path).unwrap()).unwrap(),
            expected
        );
    }

    #[test]
    fn market_folder_rename_updates_only_the_selected_realm_and_name() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile.update(|state| {
            state.market_folders = serde_json::from_value(json!({
                "cn":[{"id":"shared","name":"China","sortOrder":0},
                      {"id":"cn-only","name":"China child","parentId":"shared","sortOrder":0}],
                "global":[{"id":"shared","name":"Z Global","sortOrder":0},
                          {"id":"global-sibling","name":"M Global","sortOrder":0},
                          {"id":"global-only","name":"Global child","parentId":"shared","sortOrder":1}],
            })).unwrap();
            Ok(())
        }).unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_time = mtime();
        for args in [
            json!({"realm":"global", "id":"cn-only", "name":"Foreign"}),
            json!({"realm":"other", "id":"shared", "name":"Unknown realm"}),
            json!({"realm":"global", "id":null, "name":"Fixed root"}),
            json!({"realm":"global", "id":"shared", "name":"  "}),
            json!({"realm":"global", "id":"shared", "name":"x".repeat(121)}),
        ] {
            assert!(rename_market_folder(&profile, &args).is_err(), "{args}");
        }
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_time);

        let rename = json!({"realm":"global", "id":"shared", "name":"  A Global  "});
        let folders = rename_market_folder(&profile, &rename).unwrap();
        assert_eq!(folders[0]["id"], "shared");
        assert_eq!(folders[1]["id"], "global-sibling");
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["marketFolders"]["global"][0]["name"] = json!("A Global");
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_time = mtime();
        rename_market_folder(&profile, &rename).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_time);
    }

    #[test]
    fn market_folders_resolve_parents_only_in_the_requested_realm() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let path = directory.path().join("build-library.v1.json");
        let request = |realm, id, name, parent: Value| {
            json!({
                "realm": realm, "id": id, "name": name, "parentId": parent,
            })
        };
        let cn = request("cn", "parent", "China", Value::Null);
        create_market_folder(&profile, &cn).unwrap();
        let before = fs::read(&path).unwrap();
        let mtime = fs::metadata(&path).unwrap().modified().unwrap();
        for args in [
            request("global", "child", "Foreign parent", json!("parent")),
            request("other", "parent", "Unknown realm", Value::Null),
            request("cn", "parent", "Conflicting retry", Value::Null),
        ] {
            assert!(create_market_folder(&profile, &args).is_err());
        }
        create_market_folder(&profile, &cn).unwrap();
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), mtime);

        create_market_folder(
            &profile,
            &request("global", "parent", "Global", Value::Null),
        )
        .unwrap();
        create_market_folder(
            &profile,
            &request("cn", "child", "China child", json!("parent")),
        )
        .unwrap();
        let reopened = Profile::new(directory.path()).read().unwrap();
        assert_eq!(
            json!(reopened.market_folders),
            json!({
                "cn": [{"id":"parent", "name":"China", "sortOrder":0},
                       {"id":"child", "name":"China child", "parentId":"parent", "sortOrder":0}],
                "global": [{"id":"parent", "name":"Global", "sortOrder":0}],
            })
        );
    }

    #[test]
    fn market_folders_limit_depth_without_losing_existing_data() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let create =
            |id, parent: Value| json!({"realm":"global", "id":id, "name":id, "parentId":parent});
        let move_to = |id, parent: Value| json!({"realm":"global", "id":id, "target":{"realm":"global", "folderId":parent}});
        for request in [
            create("root", Value::Null),
            create("child", json!("root")),
            create("leaf", json!("child")),
            create("other", Value::Null),
        ] {
            create_market_folder(&profile, &request).unwrap();
        }
        let before = fs::read(&file).unwrap();
        assert!(create_market_folder(&profile, &create("fourth", json!("leaf"))).is_err());
        assert!(move_market_folder(&profile, &move_to("child", json!("leaf"))).is_err());
        assert!(move_market_folder(&profile, &move_to("root", json!("other"))).is_err());
        assert_eq!(fs::read(&file).unwrap(), before);
        create_market_folder(&profile, &create("leaf", json!("child"))).unwrap();
        assert_eq!(fs::read(&file).unwrap(), before);
        move_market_folder(&profile, &move_to("child", json!("other"))).unwrap();
        assert_eq!(
            profile.read().unwrap().market_folders[&crate::market_realm::Realm::Global].len(),
            4
        );
    }

    #[test]
    fn legacy_deep_market_folders_remain_readable_and_can_move_up() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile
            .update(|state| {
                state.market_folders = serde_json::from_value(json!({"global":[
                    {"id":"a","name":"a","sortOrder":0},
                    {"id":"b","name":"b","parentId":"a","sortOrder":0},
                    {"id":"c","name":"c","parentId":"b","sortOrder":0},
                    {"id":"d","name":"d","parentId":"c","sortOrder":0},
                    {"id":"e","name":"e","parentId":"d","sortOrder":0},
                    {"id":"other","name":"other","sortOrder":1}
                ]}))
                .unwrap();
                state.market_folder_memberships =
                    serde_json::from_value(json!({"global":{"listing":"e"}})).unwrap();
                Ok(())
            })
            .unwrap();
        let create =
            |id, parent: Value| json!({"realm":"global", "id":id, "name":id, "parentId":parent});
        let move_to = |id, parent: Value| json!({"realm":"global", "id":id, "target":{"realm":"global", "folderId":parent}});
        let before = fs::read(&file).unwrap();
        assert_eq!(
            list_market_folders(&profile, &json!({"realm":"global"}))
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            6
        );
        create_market_folder(&profile, &create("e", json!("d"))).unwrap();
        move_market_folder(&profile, &move_to("b", json!("a"))).unwrap();
        assert!(create_market_folder(&profile, &create("f", json!("e"))).is_err());
        assert!(move_market_folder(&profile, &move_to("a", json!("other"))).is_err());
        assert_eq!(fs::read(&file).unwrap(), before);
        move_market_folder(&profile, &move_to("b", Value::Null)).unwrap();
        move_market_folder(&profile, &move_to("c", Value::Null)).unwrap();
        let state = profile.read().unwrap();
        assert_eq!(
            state.market_folders[&crate::market_realm::Realm::Global].len(),
            6
        );
        assert_eq!(state.market_folder_memberships["global"]["listing"], "e");
    }

    #[test]
    fn folder_creation_validates_hierarchy_and_retries_without_writing() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let request = |id, name, parent_id| json!({"id": id, "name": name, "parentId": parent_id});
        profile
            .update(|state| {
                state.custom_folders.push(LocalFolder {
                    id: "custom-only".into(),
                    name: "Custom".into(),
                    parent_id: None,
                    sort_order: 0,
                });
                Ok(())
            })
            .unwrap();
        let parent = create_local_folder(
            &profile,
            &request("new-root", "  New root  ", Value::Null),
            true,
        )
        .unwrap();
        assert_eq!(
            parent,
            json!({"id":"new-root", "name":"New root", "sortOrder":0})
        );
        let child_request = request("new-child", "Child", json!("new-root"));
        let child = create_local_folder(&profile, &child_request, true).unwrap();
        assert_eq!(
            child,
            json!({"id":"new-child", "name":"Child", "parentId":"new-root", "sortOrder":0})
        );
        let sibling = create_local_folder(
            &profile,
            &request("sibling", "Another child", json!("new-root")),
            true,
        )
        .unwrap();
        assert_eq!(sibling["sortOrder"], 1);

        let saved = fs::read(&file).unwrap();
        let mtime = fs::metadata(&file).unwrap().modified().unwrap();
        let long_name = "🙂".repeat(61);
        for args in [
            request("a", "  ", Value::Null),
            request("a", "A\nB", Value::Null),
            request("a", &long_name, Value::Null),
            request("a", "A", json!("missing")),
            request("a", "A", json!("custom-only")),
            request("a", "A", json!("a")),
            request("new-child", "Conflicting name", json!("new-root")),
            request("new-child", "Child", Value::Null),
            json!({"id":"a", "name":"Missing parent field"}),
        ] {
            assert!(
                create_local_folder(&profile, &args, true).is_err(),
                "{args}"
            );
        }
        assert!(create_local_folder(&profile, &child_request, false).is_err());
        assert_eq!(
            create_local_folder(&profile, &child_request, true).unwrap(),
            child
        );
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(fs::metadata(&file).unwrap().modified().unwrap(), mtime);
        let custom_request = request("new-child", "Custom child", json!("custom-only"));
        let custom = create_local_folder(&profile, &custom_request, false).unwrap();
        assert_eq!(
            custom,
            json!({"id":"new-child", "name":"Custom child", "parentId":"custom-only", "sortOrder":0})
        );
        let with_custom = fs::read(&file).unwrap();
        let with_custom_mtime = fs::metadata(&file).unwrap().modified().unwrap();
        assert_eq!(
            create_local_folder(&profile, &custom_request, false).unwrap(),
            custom
        );
        assert_eq!(fs::read(&file).unwrap(), with_custom);
        assert_eq!(
            fs::metadata(&file).unwrap().modified().unwrap(),
            with_custom_mtime
        );
        let state = Profile::new(directory.path()).read().unwrap();
        assert_eq!(
            serde_json::to_value(state.build_folders).unwrap(),
            json!([parent, child, sibling])
        );
        assert_eq!(state.custom_folders.len(), 2);
    }

    #[test]
    fn folder_rename_only_changes_its_name_in_the_selected_root() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile
            .update(|state| {
                state.build_folders = serde_json::from_value(json!([
                    {"id":"shared", "name":"Build parent", "sortOrder":3},
                    {"id":"child", "name":"Build child", "parentId":"shared", "sortOrder":2},
                ]))
                .unwrap();
                state.custom_folders = serde_json::from_value(json!([
                    {"id":"shared", "name":"Custom parent", "sortOrder":7},
                    {"id":"custom-only", "name":"Custom child", "parentId":"shared", "sortOrder":8},
                ]))
                .unwrap();
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        for args in [
            json!({"id":"shared", "name":"  "}),
            json!({"id":"shared", "name":"Invalid\nname"}),
            json!({"id":"shared", "name":"🙂".repeat(61)}),
            json!({"id":"custom-only", "name":"Rename custom"}),
            json!({"id":"missing", "name":"Missing"}),
            json!({"id":null, "name":"Rename root"}),
        ] {
            assert!(
                rename_local_folder(&profile, &args, true).is_err(),
                "{args}"
            );
        }
        assert!(
            rename_local_folder(
                &profile,
                &json!({"id":"child", "name":"Build-only target"}),
                false
            )
            .is_err()
        );
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let request = json!({"id":"shared", "name":"  New Name  "});
        assert_eq!(
            rename_local_folder(&profile, &request, true).unwrap(),
            json!({"id":"shared", "name":"New Name", "sortOrder":3})
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildFolders"][0]["name"] = json!("New Name");
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_mtime = mtime();
        rename_local_folder(&profile, &request, true).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);

        let custom_request = json!({"id":"shared", "name":"  New custom name  "});
        assert_eq!(
            rename_local_folder(&profile, &custom_request, false).unwrap(),
            json!({"id":"shared", "name":"New custom name", "sortOrder":7})
        );
        expected["customFolders"][0]["name"] = json!("New custom name");
        let saved_custom = fs::read(&file).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&saved_custom).unwrap(),
            expected
        );
        let custom_mtime = mtime();
        rename_local_folder(&profile, &custom_request, false).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved_custom);
        assert_eq!(mtime(), custom_mtime);
    }

    #[test]
    fn folder_delete_promotes_direct_children_and_preserves_other_roots() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile
            .update(|state| {
                state.build_folders = serde_json::from_value(json!([
                    {"id":"root-child", "name":"Parent", "sortOrder":9},
                    {"id":"selected", "name":"Selected", "parentId":"root-child", "sortOrder":8},
                    {"id":"promoted", "name":"Promoted", "parentId":"selected", "sortOrder":3},
                    {"id":"grandchild", "name":"Grandchild", "parentId":"promoted", "sortOrder":7},
                    {"id":"sibling", "name":"Sibling", "parentId":"root-child", "sortOrder":6},
                ]))
                .unwrap();
                state.custom_folders = serde_json::from_value(json!([
                {"id":"selected", "name":"Custom folder with same ID", "sortOrder":4},
                {"id":"custom-only", "name":"Custom child", "parentId":"selected", "sortOrder":5},
            ])).unwrap();
                state.custom_equipment = vec![
                    equipment_fixture("direct", "Direct item", Some("selected")),
                    equipment_fixture("nested", "Nested item", Some("custom-only")),
                ];
                state.archived_custom_equipment.insert("direct".into());
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        for id in [Value::Null, json!("custom-only"), json!("missing")] {
            assert!(delete_local_folder(&profile, &json!({"id":id}), true).is_err());
        }
        assert!(delete_local_folder(&profile, &json!({"id":"root-child"}), false).is_err());
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let request = json!({"id":"selected"});
        let response = delete_local_folder(&profile, &request, true).unwrap();
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildFolders"] = json!([
            {"id":"root-child", "name":"Parent", "sortOrder":9},
            {"id":"promoted", "name":"Promoted", "parentId":"root-child", "sortOrder":0},
            {"id":"grandchild", "name":"Grandchild", "parentId":"promoted", "sortOrder":7},
            {"id":"sibling", "name":"Sibling", "parentId":"root-child", "sortOrder":1},
        ]);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        assert_eq!(
            response["folders"],
            json!([
                expected["buildFolders"][1],
                expected["buildFolders"][3],
                expected["buildFolders"][2],
                expected["buildFolders"][0],
            ])
        );
        let saved_mtime = mtime();
        assert!(delete_local_folder(&profile, &request, true).is_err());
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);

        let response = delete_local_folder(&profile, &request, false).unwrap();
        expected["customFolders"] =
            json!([{"id":"custom-only", "name":"Custom child", "sortOrder":0}]);
        expected["customEquipment"][0]
            .as_object_mut()
            .unwrap()
            .remove("folderId");
        let saved_custom = fs::read(&file).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&saved_custom).unwrap(),
            expected
        );
        assert_eq!(response["folders"], expected["customFolders"]);
        assert_eq!(response["items"][0]["folderId"], Value::Null);
        assert_eq!(response["items"][0]["archived"], true);
        let custom_mtime = mtime();
        assert!(delete_local_folder(&profile, &request, false).is_err());
        assert_eq!(fs::read(&file).unwrap(), saved_custom);
        assert_eq!(mtime(), custom_mtime);
    }

    #[test]
    fn build_tags_write_only_metadata_and_reject_invalid_requests() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let raw = "Rarity: RARE\nFixture Ring\nAmethyst Ring";
        let item = json!({"id":"ring", "name":"Fixture Ring", "baseType":"Amethyst Ring", "rarity":"RARE",
            "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(raw), "pobVersion":"test", "gameDataVersion":"test"}});
        profile.update(|state| {
            state.build_equipment = vec![serde_json::from_value(item.clone()).unwrap()];
            state.custom_equipment = vec![serde_json::from_value(item.clone()).unwrap(),
                serde_json::from_value(json!({"id":"custom-only", "name":"Other", "baseType":"Amethyst Ring", "rarity":"RARE", "item":item["item"]})).unwrap()];
            Ok(())
        }).unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        for request in [
            json!({"id":"custom-only", "tags":["foreign"]}),
            json!({"id":"ring", "tags":[true]}),
            json!({"id":"ring", "tags":["bad\u{0000}tag"]}),
            json!({"id":"ring", "tags":["🙂".repeat(33)]}),
            json!({"id":"ring", "tags":(0..33).map(|n| n.to_string()).collect::<Vec<_>>()}),
        ] {
            assert!(
                save_equipment_tags(&profile, &request, true).is_err(),
                "{request}"
            );
        }
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let request = json!({"id":"ring", "tags":["  Mana, budget  ", "", "Spark", "Spark"]});
        let expected_tags = json!(["Mana, budget", "Spark"]);
        assert_eq!(
            save_equipment_tags(&profile, &request, true).unwrap(),
            expected_tags
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildEquipmentTags"] = json!({"ring":expected_tags});
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let state = profile.read().unwrap();
        validate_local_metadata(
            &state.build_equipment,
            &state.build_equipment_tags,
            &state.build_equipment_notes,
            &state.archived_build_equipment,
            "build",
        )
        .unwrap();
        assert!(
            validate_local_metadata(
                &state.custom_equipment,
                &EquipmentTags::from([("missing".into(), vec!["tag".into()]),]),
                &EquipmentNotes::new(),
                &ArchivedBuildEquipment::new(),
                "custom",
            )
            .is_err()
        );
        let saved_mtime = mtime();
        assert_eq!(
            save_equipment_tags(&profile, &request, true).unwrap(),
            expected_tags
        );
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);
        assert_eq!(
            save_equipment_tags(&profile, &json!({"id":"ring", "tags":[]}), true).unwrap(),
            json!([])
        );
        assert_eq!(fs::read(&file).unwrap(), before);
    }

    #[test]
    fn build_note_changes_only_its_metadata_and_can_be_cleared() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let raw = "Rarity: RARE\nFixture Ring\nAmethyst Ring";
        profile.update(|state| {
            state.build_equipment = serde_json::from_value(json!([
                {"id":"ring", "name":"Fixture Ring", "baseType":"Amethyst Ring", "rarity":"RARE",
                 "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(raw), "pobVersion":"test", "gameDataVersion":"test"}},
            ])).unwrap();
            state.build_equipment_tags.insert("ring".into(), vec!["Existing tag".into()]);
            Ok(())
        }).unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        for request in [
            json!({"id":"missing", "note":"Unknown equipment"}),
            json!({"id":"ring", "note":null}),
            json!({"id":"ring", "note":"Bad\u{0000}note"}),
            json!({"id":"ring", "note":"🙂".repeat(2001)}),
        ] {
            assert!(
                save_equipment_note(&profile, &request, true).is_err(),
                "{request}"
            );
        }
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let request = json!({"id":"ring", "note":"  Opening\r\n\tIndented detail\r\n\r\n  "});
        let note = "Opening\n\tIndented detail";
        assert_eq!(save_equipment_note(&profile, &request, true).unwrap(), note);
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildEquipmentNotes"] = json!({"ring":note});
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_mtime = mtime();
        assert_eq!(save_equipment_note(&profile, &request, true).unwrap(), note);
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);
        assert_eq!(
            save_equipment_note(&profile, &json!({"id":"ring", "note":" \r\n "}), true).unwrap(),
            ""
        );
        assert_eq!(fs::read(&file).unwrap(), before);
    }

    #[test]
    fn archive_status_changes_only_its_own_metadata() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let raw = "Rarity: RARE\nFixture Ring\nAmethyst Ring";
        profile.update(|state| {
            state.build_equipment = serde_json::from_value(json!([
                {"id":"ring", "name":"Fixture Ring", "baseType":"Amethyst Ring", "rarity":"RARE",
                 "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(raw), "pobVersion":"test", "gameDataVersion":"test"}},
            ])).unwrap();
            state.build_equipment_tags.insert("ring".into(), vec!["Existing tag".into()]);
            state.build_equipment_notes.insert("ring".into(), "Existing note".into());
            Ok(())
        }).unwrap();
        let before = fs::read(&file).unwrap();
        assert!(
            set_equipment_archived(&profile, &json!({"id":"missing", "archived":true}), true)
                .is_err()
        );
        assert!(
            set_equipment_archived(&profile, &json!({"id":"ring", "archived":"true"}), true)
                .is_err()
        );
        assert_eq!(fs::read(&file).unwrap(), before);
        let archive = json!({"id":"ring", "archived":true});
        assert_eq!(
            set_equipment_archived(&profile, &archive, true).unwrap()["archived"],
            true
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["archivedBuildEquipment"] = json!(["ring"]);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let state = profile.read().unwrap();
        assert!(
            validate_local_metadata(
                &state.build_equipment,
                &state.build_equipment_tags,
                &state.build_equipment_notes,
                &ArchivedBuildEquipment::from(["missing".into()]),
                "build",
            )
            .is_err()
        );
        let saved_mtime = fs::metadata(&file).unwrap().modified().unwrap();
        set_equipment_archived(&profile, &archive, true).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(
            fs::metadata(&file).unwrap().modified().unwrap(),
            saved_mtime
        );
        assert_eq!(
            set_equipment_archived(&profile, &json!({"id":"ring", "archived":false}), true)
                .unwrap()["archived"],
            false
        );
        assert_eq!(fs::read(&file).unwrap(), before);
    }

    #[test]
    fn deleting_local_equipment_only_removes_its_own_entry_and_metadata() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let item = |id: &str, name: &str| {
            let raw = format!("Rarity: RARE\n{name}\nAmethyst Ring");
            serde_json::from_value::<LocalEquipment>(json!({"id":id, "name":name, "baseType":"Amethyst Ring", "rarity":"RARE",
                "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(&raw), "pobVersion":"test", "gameDataVersion":"test"}})).unwrap()
        };
        profile
            .update(|state| {
                state.build_equipment = vec![item("selected", "Selected"), item("keep", "Keep")];
                state.custom_equipment =
                    vec![item("selected", "Selected"), item("custom-only", "Custom")];
                for id in ["selected", "keep"] {
                    state
                        .build_equipment_tags
                        .insert(id.into(), vec![format!("Tag {id}")]);
                    state
                        .build_equipment_notes
                        .insert(id.into(), format!("Note {id}"));
                    state.archived_build_equipment.insert(id.into());
                }
                for id in ["selected", "custom-only"] {
                    state
                        .custom_equipment_tags
                        .insert(id.into(), vec![format!("Custom tag {id}")]);
                    state
                        .custom_equipment_notes
                        .insert(id.into(), format!("Custom note {id}"));
                    state.archived_custom_equipment.insert(id.into());
                }
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        assert!(delete_equipment(&profile, &json!({"id":"custom-only"}), true).is_err());
        assert!(delete_equipment(&profile, &json!({"id":"keep"}), false).is_err());
        assert_eq!(fs::read(&file).unwrap(), before);

        let request = json!({"id":"selected"});
        delete_equipment(&profile, &request, true).unwrap();
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildEquipment"].as_array_mut().unwrap().remove(0);
        expected["buildEquipmentTags"]
            .as_object_mut()
            .unwrap()
            .remove("selected");
        expected["buildEquipmentNotes"]
            .as_object_mut()
            .unwrap()
            .remove("selected");
        expected["archivedBuildEquipment"] = json!(["keep"]);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_mtime = fs::metadata(&file).unwrap().modified().unwrap();
        assert!(delete_equipment(&profile, &request, true).is_err());
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(
            fs::metadata(&file).unwrap().modified().unwrap(),
            saved_mtime
        );

        delete_equipment(&profile, &request, false).unwrap();
        expected["customEquipment"]
            .as_array_mut()
            .unwrap()
            .remove(0);
        expected["customEquipmentTags"]
            .as_object_mut()
            .unwrap()
            .remove("selected");
        expected["customEquipmentNotes"]
            .as_object_mut()
            .unwrap()
            .remove("selected");
        expected["archivedCustomEquipment"] = json!(["custom-only"]);
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
            expected
        );
    }

    #[test]
    fn removing_one_source_requires_its_full_reference_and_keeps_the_entry() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let favorite = |slot| json!({"kind":"equipment-favorite", "buildId":"source", "equipmentSetId":"1", "itemId":"3", "slotName":slot});
        let imported = json!({"kind":"pob-import", "buildId":"source", "pobItemId":"4"});
        let item = |id: &str, sources: Value| {
            let raw = format!("Rarity: RARE\n{id}\nAmethyst Ring");
            serde_json::from_value::<LocalEquipment>(json!({"id":id, "name":id, "baseType":"Amethyst Ring", "rarity":"RARE",
                "buildSources":sources,
                "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(&raw), "pobVersion":"test", "gameDataVersion":"test"}})).unwrap()
        };
        profile
            .update(|state| {
                state.build_equipment = vec![
                    item(
                        "selected",
                        json!([favorite("Ring 1"), favorite("Ring 2"), imported]),
                    ),
                    item("single", json!([imported])),
                ];
                state.custom_equipment = vec![item("selected", json!([]))];
                state
                    .build_equipment_tags
                    .insert("selected".into(), vec!["Tag".into()]);
                state
                    .build_equipment_notes
                    .insert("selected".into(), "Note".into());
                state.archived_build_equipment.insert("selected".into());
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        let request = |id, reference| json!({"id":id, "reference":reference});
        for args in [
            request("missing", favorite("Ring 2")),
            request("selected", favorite("Ring 3")),
            request(
                "selected",
                json!({"kind":"equipment-favorite", "buildId":"source"}),
            ),
            request("single", imported.clone()),
        ] {
            assert!(remove_build_source(&profile, &args).is_err(), "{args}");
        }
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let remove = request("selected", favorite("Ring 2"));
        assert_eq!(
            remove_build_source(&profile, &remove).unwrap(),
            json!([
                {"reference":favorite("Ring 1"), "buildName":null}, {"reference":imported, "buildName":null},
            ])
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildEquipment"][0]["buildSources"]
            .as_array_mut()
            .unwrap()
            .remove(1);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_mtime = mtime();
        assert!(remove_build_source(&profile, &remove).is_err());
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);
    }

    #[test]
    fn jewel_favorite_requires_an_exact_nonempty_pob_import_source() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let repo = Path::new("unused-before-source-validation");
        let runtime = LuaRuntime::default();
        let raw = "Rarity: RARE\nMemory Eye\nSapphire";
        for source in [
            Value::Null,
            json!({"kind":"manual", "buildId":"build", "pobItemId":"7"}),
            json!({"kind":"equipment-favorite", "buildId":"build", "equipmentSetId":"2", "itemId":"7", "slotName":"Ring 1"}),
            json!({"kind":"pob-import", "buildId":"build"}),
            json!({"kind":"pob-import", "buildId":" ", "pobItemId":"7"}),
            json!({"kind":"pob-import", "buildId":"build", "pobItemId":""}),
            json!({"kind":"pob-import", "buildId":"build", "pobItemId":"0"}),
            json!({"kind":"pob-import", "buildId":"build", "pobItemId":" 0 "}),
            json!({"kind":"pob-import", "buildId":"build", "pobItemId":"7\n"}),
            json!({"kind":"pob-import", "buildId":"build", "pobItemId":"7", "unexpected":true}),
        ] {
            let request = json!({"id":"favorite", "raw":raw, "source":source});
            assert_eq!(
                favorite_build_jewel(&profile, repo, &runtime, &request),
                Err("Invalid jewel favorite source".into()),
                "{request}"
            );
        }
        let slot_request = json!({"id":"favorite", "raw":raw,
            "source":{"kind":"pob-import", "buildId":"build", "pobItemId":"7"}});
        assert_eq!(
            favorite_build_slot(&profile, repo, &runtime, &slot_request),
            Err("Invalid equipment favorite source".into())
        );
        assert!(!directory.path().join("build-library.v1.json").exists());
    }

    #[test]
    fn jewel_favorite_replays_pob_identity_and_deduplicates_with_build_sources() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let runtime = LuaRuntime::default();
        let raw = "Rarity: RARE\nMemory Eye\nSapphire\nItem Level: 75\nImplicits: 0\nRecover 2% of maximum Mana on Kill";
        let request = |id: &str, build: &str, item: &str, raw: &str| {
            json!({
                "id":id, "raw":raw, "source":{"kind":"pob-import", "buildId":build, "pobItemId":item}
            })
        };
        let first = request("jewel", "build", "7", raw);
        assert_eq!(
            favorite_build_jewel(&profile, &repo, &runtime, &first).unwrap(),
            json!({"status":"saved", "archived":false})
        );
        let saved = profile.read().unwrap();
        assert_eq!(saved.build_equipment.len(), 1);
        assert_eq!(saved.build_equipment[0].base_type, "Sapphire");
        assert!(saved.build_equipment[0].item.raw().contains("LevelReq: 0"));
        assert_eq!(
            serde_json::to_value(&saved.build_equipment[0].build_sources).unwrap(),
            json!([{"kind":"pob-import", "buildId":"build", "pobItemId":"7"}])
        );
        profile
            .update(|state| {
                state.archived_build_equipment.insert("jewel".into());
                Ok(())
            })
            .unwrap();
        let file = directory.path().join("build-library.v1.json");
        let before = fs::read(&file).unwrap();
        assert_eq!(
            favorite_build_jewel(&profile, &repo, &runtime, &first).unwrap(),
            json!({"status":"unchanged", "archived":true})
        );
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(
            favorite_build_jewel(
                &profile,
                &repo,
                &runtime,
                &request("unused", "other", "8", raw)
            )
            .unwrap(),
            json!({"status":"source-added", "archived":true})
        );
        let saved = profile.read().unwrap();
        assert_eq!(saved.build_equipment.len(), 1);
        assert_eq!(saved.build_equipment[0].build_sources.len(), 2);
        let before = fs::read(&file).unwrap();
        let altered = raw.replace("Sapphire", "Ruby");
        assert!(
            favorite_build_jewel(
                &profile,
                &repo,
                &runtime,
                &request("different", "build", "7", &altered)
            )
            .is_err()
        );
        let ring = "Rarity: NORMAL\nGold Ring";
        assert_eq!(
            favorite_build_jewel(
                &profile,
                &repo,
                &runtime,
                &request("ring", "build", "9", ring)
            ),
            Err("Only PoB jewel items can be saved from a jewel socket".into())
        );
        let unsupported = raw.replace(
            "Recover 2% of maximum Mana on Kill",
            "Gain 5 Imaginary Unicorns",
        );
        assert!(
            favorite_build_jewel(
                &profile,
                &repo,
                &runtime,
                &request("bad", "build", "10", &unsupported)
            )
            .is_err()
        );
        assert_eq!(fs::read(&file).unwrap(), before);

        // Allowing generated jewel properties must not weaken slot favorites.
        let slot = json!({"id":"slot", "raw":raw, "source":{"kind":"equipment-favorite",
            "buildId":"build", "equipmentSetId":"1", "itemId":"7", "slotName":"Ring 1"}});
        assert_eq!(
            favorite_build_slot(&profile, &repo, &runtime, &slot),
            Err("The slot equipment text did not survive PoB normalization".into())
        );
        assert_eq!(fs::read(&file).unwrap(), before);
    }

    #[test]
    fn favorite_slots_deduplicate_content_without_rewriting_existing_entries() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let source = |slot: &str| json!({"kind":"equipment-favorite", "buildId":"build", "equipmentSetId":"2", "itemId":"7", "slotName":slot});
        let item = |id: &str, name: &str, sources: Value| {
            let raw = format!("Rarity: RARE\n{name}\nAmethyst Ring");
            serde_json::from_value::<LocalEquipment>(json!({"id":id, "name":name, "baseType":"Amethyst Ring", "rarity":"RARE",
                "buildSources":sources,
                "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(&raw), "pobVersion":"test", "gameDataVersion":"test"}})).unwrap()
        };
        profile
            .update(|state| {
                state.custom_equipment = vec![item("saved", "Fixture Ring", json!([]))];
                Ok(())
            })
            .unwrap();
        assert_eq!(
            persist_slot_favorite(
                &profile,
                item("saved", "Fixture Ring", json!([source("Ring 1")]))
            )
            .unwrap()["status"],
            "saved"
        );
        profile
            .update(|state| {
                state
                    .build_equipment_tags
                    .insert("saved".into(), vec!["Existing tag".into()]);
                state
                    .build_equipment_notes
                    .insert("saved".into(), "Existing note".into());
                state.archived_build_equipment.insert("saved".into());
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let original_mtime = mtime();
        assert_eq!(
            persist_slot_favorite(
                &profile,
                item("unused", "Fixture Ring", json!([source("Ring 1")]))
            )
            .unwrap(),
            json!({"status":"unchanged", "archived":true})
        );
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), original_mtime);

        assert_eq!(
            persist_slot_favorite(
                &profile,
                item("unused", "Fixture Ring", json!([source("Ring 2")]))
            )
            .unwrap(),
            json!({"status":"source-added", "archived":true})
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildEquipment"][0]["buildSources"] = json!([source("Ring 1"), source("Ring 2")]);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_mtime = mtime();
        assert!(
            persist_slot_favorite(
                &profile,
                item("different", "Other ring", json!([source("Ring 1")]))
            )
            .is_err()
        );
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);
    }

    #[test]
    fn folder_order_updates_only_current_siblings_and_rejects_stale_or_foreign_orders() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile
            .update(|state| {
                state.build_folders = serde_json::from_value(json!([
                    {"id":"parent", "name":"Parent", "sortOrder":4},
                    {"id":"b", "name":"B", "parentId":"parent", "sortOrder":9},
                    {"id":"z", "name":"Z", "parentId":"parent", "sortOrder":5},
                    {"id":"a", "name":"A", "parentId":"parent", "sortOrder":5},
                    {"id":"child", "name":"Child", "parentId":"a", "sortOrder":7},
                ]))
                .unwrap();
                state.custom_folders = serde_json::from_value(json!([
                    {"id":"parent", "name":"Custom parent", "sortOrder":0},
                    {"id":"custom-only", "name":"Custom child", "parentId":"parent", "sortOrder":0},
                    {"id":"custom-other", "name":"Custom sibling", "parentId":"parent", "sortOrder":5},
                    {"id":"custom-descendant", "name":"Custom descendant", "parentId":"custom-only", "sortOrder":7},
                ]))
                .unwrap();
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        let request = |root, parent, before, ordered| json!({"target":{"root":root, "folderId":parent}, "beforeIds":before, "orderedIds":ordered});
        let current = json!(["a", "z", "b"]);
        let desired = json!(["b", "a", "z"]);
        for args in [
            request("custom", "parent", current.clone(), desired.clone()),
            request("build", "custom-only", current.clone(), desired.clone()),
            request("build", "parent", json!(["z", "a", "b"]), desired.clone()),
            request("build", "parent", current.clone(), json!(["a", "a", "z"])),
            request(
                "build",
                "parent",
                current.clone(),
                json!(["a", "child", "z"]),
            ),
            request(
                "build",
                "parent",
                current.clone(),
                json!(["a", "custom-only", "z"]),
            ),
            request("build", "parent", current.clone(), json!(["a", "z"])),
        ] {
            assert!(
                reorder_local_folders(&profile, &args, true).is_err(),
                "{args}"
            );
        }
        reorder_local_folders(
            &profile,
            &request("build", "parent", current.clone(), current.clone()),
            true,
        )
        .unwrap();
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let change = request("build", "parent", current.clone(), desired);
        let response = reorder_local_folders(&profile, &change, true).unwrap();
        assert_eq!(
            response["folders"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|folder| folder["parentId"] == "parent")
                .map(|folder| folder["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["b", "a", "z"]
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildFolders"][1]["sortOrder"] = json!(0);
        expected["buildFolders"][2]["sortOrder"] = json!(2);
        expected["buildFolders"][3]["sortOrder"] = json!(1);
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_mtime = mtime();
        assert!(
            reorder_local_folders(
                &profile,
                &request("build", "parent", current, json!(["z", "a", "b"])),
                true,
            )
            .is_err()
        );
        reorder_local_folders(&profile, &change, true).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);

        let current = json!(["custom-only", "custom-other"]);
        let desired = json!(["custom-other", "custom-only"]);
        for args in [
            request("build", "parent", current.clone(), desired.clone()),
            request("custom", "a", current.clone(), desired.clone()),
            request("custom", "parent", desired.clone(), desired.clone()),
            request(
                "custom",
                "parent",
                current.clone(),
                json!(["custom-only", "custom-only"]),
            ),
            request(
                "custom",
                "parent",
                current.clone(),
                json!(["custom-only", "custom-descendant"]),
            ),
            request(
                "custom",
                "parent",
                current.clone(),
                json!(["custom-only", "a"]),
            ),
        ] {
            assert!(
                reorder_local_folders(&profile, &args, false).is_err(),
                "{args}"
            );
        }
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);

        let custom_change = request("custom", "parent", current, desired);
        reorder_local_folders(&profile, &custom_change, false).unwrap();
        expected["customFolders"][1]["sortOrder"] = json!(1);
        expected["customFolders"][2]["sortOrder"] = json!(0);
        let saved_custom = fs::read(&file).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&saved_custom).unwrap(),
            expected
        );
        let custom_mtime = mtime();
        reorder_local_folders(&profile, &custom_change, false).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved_custom);
        assert_eq!(mtime(), custom_mtime);
    }

    #[test]
    fn moving_local_folders_keeps_the_subtree_and_rejects_foreign_or_cyclic_parents() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile.update(|state| {
            state.build_folders = serde_json::from_value(json!([
                {"id":"parent", "name":"Parent", "sortOrder":3},
                {"id":"moved", "name":"Moved", "parentId":"parent", "sortOrder":0},
                {"id":"sibling", "name":"Sibling", "parentId":"parent", "sortOrder":4},
                {"id":"child", "name":"Child", "parentId":"moved", "sortOrder":0},
                {"id":"grandchild", "name":"Grandchild", "parentId":"child", "sortOrder":2},
                {"id":"shared", "name":"Build destination", "sortOrder":8},
                {"id":"dest-child", "name":"Existing destination child", "parentId":"shared", "sortOrder":6},
            ])).unwrap();
            state.custom_folders = serde_json::from_value(json!([
                {"id":"shared", "name":"Custom destination", "sortOrder":0},
                {"id":"custom-only", "name":"Custom child", "parentId":"shared", "sortOrder":1},
                {"id":"custom-descendant", "name":"Descendant", "parentId":"custom-only", "sortOrder":2},
                {"id":"custom-target", "name":"Custom target", "sortOrder":1},
            ])).unwrap();
            Ok(())
        }).unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        let request =
            |root, folder_id| json!({"id":"moved", "target":{"root":root, "folderId":folder_id}});
        for (args, error) in [
            (
                request("custom", json!("shared")),
                "Equipment cannot be moved between source roots",
            ),
            (
                request("custom", Value::Null),
                "Equipment cannot be moved between source roots",
            ),
            (
                request("build", json!("custom-only")),
                "Destination folder is not in the build equipment library",
            ),
            (
                request("build", json!("moved")),
                "Invalid equipment folder hierarchy",
            ),
            (
                request("build", json!("child")),
                "Invalid equipment folder hierarchy",
            ),
            (
                request("build", json!("grandchild")),
                "Invalid equipment folder hierarchy",
            ),
        ] {
            assert_eq!(move_local_folder(&profile, &args, true), Err(error.into()));
        }
        move_local_folder(&profile, &request("build", json!("parent")), true).unwrap();
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let destination = request("build", json!("shared"));
        move_local_folder(&profile, &destination, true).unwrap();
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildFolders"][1]["parentId"] = json!("shared");
        expected["buildFolders"][1]["sortOrder"] = json!(1);
        expected["buildFolders"][2]["sortOrder"] = json!(0);
        expected["buildFolders"][6]["sortOrder"] = json!(0);
        let moved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&moved).unwrap(), expected);
        let moved_mtime = mtime();
        move_local_folder(&profile, &destination, true).unwrap();
        assert_eq!(fs::read(&file).unwrap(), moved);
        assert_eq!(mtime(), moved_mtime);

        move_local_folder(&profile, &request("build", Value::Null), true).unwrap();
        expected["buildFolders"][1]
            .as_object_mut()
            .unwrap()
            .remove("parentId");
        expected["buildFolders"][1]["sortOrder"] = json!(2);
        expected["buildFolders"][0]["sortOrder"] = json!(0);
        expected["buildFolders"][5]["sortOrder"] = json!(1);
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
            expected
        );

        let custom_request = |root, folder_id| json!({"id":"custom-only", "target":{"root":root, "folderId":folder_id}});
        let before_custom = fs::read(&file).unwrap();
        let before_custom_mtime = mtime();
        for args in [
            custom_request("build", "shared"),
            custom_request("custom", "parent"),
            custom_request("custom", "custom-only"),
            custom_request("custom", "custom-descendant"),
        ] {
            assert!(move_local_folder(&profile, &args, false).is_err(), "{args}");
        }
        assert_eq!(fs::read(&file).unwrap(), before_custom);
        assert_eq!(mtime(), before_custom_mtime);

        let custom_destination = custom_request("custom", "custom-target");
        move_local_folder(&profile, &custom_destination, false).unwrap();
        expected["customFolders"][1]["parentId"] = json!("custom-target");
        expected["customFolders"][1]["sortOrder"] = json!(0);
        let moved_custom = fs::read(&file).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&moved_custom).unwrap(),
            expected
        );
        let moved_custom_mtime = mtime();
        move_local_folder(&profile, &custom_destination, false).unwrap();
        assert_eq!(fs::read(&file).unwrap(), moved_custom);
        assert_eq!(mtime(), moved_custom_mtime);
    }

    #[test]
    fn build_move_rejects_foreign_roots_and_changes_only_membership() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        let raw = "Rarity: RARE\nFixture Ring\nAmethyst Ring";
        let item = json!({"id":"ring", "name":"Fixture Ring", "baseType":"Amethyst Ring", "rarity":"RARE",
            "folderId":"origin", "buildSources":[{"kind":"pob-import", "buildId":"source", "pobItemId":"17"}],
            "item":{"format":"pob2-item", "raw":raw, "fingerprint":fingerprint(raw), "pobVersion":"test", "gameDataVersion":"test"}});
        let folder = |id| LocalFolder {
            id: String::from(id),
            name: String::from(id),
            parent_id: None,
            sort_order: 0,
        };
        profile
            .update(|state| {
                state.build_equipment = vec![serde_json::from_value(item.clone()).unwrap()];
                state.build_folders = vec![folder("origin"), folder("shared")];
                state.custom_folders = vec![folder("custom-only"), folder("shared")];
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let original_mtime = mtime();
        let request =
            |root, folder_id| json!({"id":"ring", "target":{"root":root, "folderId":folder_id}});
        for (args, error) in [
            (
                request("custom", json!("shared")),
                "Equipment cannot be moved between source roots",
            ),
            (
                request("custom", Value::Null),
                "Equipment cannot be moved between source roots",
            ),
            (
                request("build", json!("custom-only")),
                "Destination folder is not in the build equipment library",
            ),
            (
                request("build", json!("removed")),
                "Destination folder is not in the build equipment library",
            ),
            (
                json!({"id":"ring", "target":{"root":"build"}}),
                "Invalid destination folder",
            ),
            (
                json!({"id":"missing", "target":{"root":"build", "folderId":null}}),
                "Equipment is not in the build equipment library",
            ),
        ] {
            assert_eq!(move_equipment(&profile, &args, true), Err(error.into()));
        }
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), original_mtime);

        let move_to_shared = request("build", json!("shared"));
        assert_eq!(
            move_equipment(&profile, &move_to_shared, true).unwrap()["folderId"],
            "shared"
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["buildEquipment"][0]["folderId"] = json!("shared");
        let moved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&moved).unwrap(), expected);
        let moved_mtime = mtime();
        move_equipment(&profile, &move_to_shared, true).unwrap();
        assert_eq!(fs::read(&file).unwrap(), moved);
        assert_eq!(mtime(), moved_mtime);
    }

    #[test]
    fn custom_move_validates_its_source_and_destination_and_preserves_archive() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let file = directory.path().join("build-library.v1.json");
        profile
            .update(|state| {
                state.custom_equipment =
                    vec![equipment_fixture("ring", "same ring", Some("custom-only"))];
                state.build_equipment = vec![
                    equipment_fixture("ring", "same ring", Some("shared")),
                    equipment_fixture("build-only-item", "other ring", None),
                ];
                state.custom_folders = serde_json::from_value(json!([
                    {"id":"custom-only","name":"Custom source","sortOrder":0},
                    {"id":"shared","name":"Custom destination","sortOrder":1},
                ]))
                .unwrap();
                state.build_folders = serde_json::from_value(json!([
                    {"id":"build-only","name":"Build source","sortOrder":0},
                    {"id":"shared","name":"Build destination with same ID","sortOrder":1},
                ]))
                .unwrap();
                state.archived_custom_equipment.insert("ring".into());
                Ok(())
            })
            .unwrap();
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_mtime = mtime();
        for args in [
            json!({"id":"ring","target":{"root":"build","folderId":"shared"}}),
            json!({"id":"ring","target":{"root":"market","folderId":null}}),
            json!({"id":"ring","target":{"root":"custom","folderId":"build-only"}}),
            json!({"id":"build-only-item","target":{"root":"custom","folderId":null}}),
        ] {
            assert!(move_equipment(&profile, &args, false).is_err());
        }
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_mtime);

        let request = json!({"id":"ring","target":{"root":"custom","folderId":"shared"}});
        let summary = move_equipment(&profile, &request, false).unwrap();
        assert_eq!(summary["archived"], true);
        assert_eq!(summary["folderId"], "shared");
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["customEquipment"][0]["folderId"] = json!("shared");
        let saved = fs::read(&file).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        let saved_mtime = mtime();
        move_equipment(&profile, &request, false).unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);
    }
}
