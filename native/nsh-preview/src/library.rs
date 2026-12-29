use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

use crate::{preferences::Preferences, reference_sites::Site};
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MAX_BUILD_BYTES: u64 = 30_000_000;
const MAX_LIBRARY_BYTES: u64 = 128_000_000;
const MAX_INDEX_BATCH: usize = 32;
const MAX_INDEX_BATCH_BYTES: usize = 4_000_000;
pub type EquipmentTags = BTreeMap<String, Vec<String>>;
pub type EquipmentNotes = BTreeMap<String, String>;
pub type ArchivedBuildEquipment = BTreeSet<String>;
pub type ArchivedMarketFavorites = BTreeMap<String, BTreeSet<String>>;
pub type MarketFavoriteTags = BTreeMap<String, BTreeMap<String, Vec<String>>>;
pub type MarketFavoriteNotes = BTreeMap<String, BTreeMap<String, String>>;
#[cfg(feature = "market")]
pub type MarketFolders =
    BTreeMap<crate::market_realm::Realm, Vec<crate::local_equipment::LocalFolder>>;
pub type MarketFolderMemberships = BTreeMap<String, BTreeMap<String, String>>;

pub fn read_text(path: &Path, limit: u64) -> Result<String, String> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    read_limited_text(file, limit)
}

pub fn read_limited_text(reader: impl Read, limit: u64) -> Result<String, String> {
    let mut bytes = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > limit {
        return Err("File exceeds the supported size".into());
    }
    String::from_utf8(bytes).map_err(|error| error.to_string())
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::other("Missing file directory"))?;
    fs::create_dir_all(dir)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileState {
    schema_version: u8,
    pub builds: Vec<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings: Option<Preferences>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference_sites: Option<Vec<Site>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference_defaults_version: Option<u8>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub reference_site_preferences: BTreeMap<String, crate::reference_sites::SitePreferences>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub market_favorites: Vec<crate::market_favorites::MarketSource>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    market_favorites: Vec<Value>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub deleted_legacy_market_favorites: BTreeMap<String, BTreeSet<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub archived_market_favorites: ArchivedMarketFavorites,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub market_favorite_tags: MarketFavoriteTags,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub market_favorite_notes: MarketFavoriteNotes,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub imported_market_searches: crate::market_search::ImportedSearches,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    imported_market_searches: BTreeMap<String, Value>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub imported_market_search_collections: crate::market_search::SearchCollections,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    imported_market_search_collections: BTreeMap<String, Vec<Value>>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub imported_market_search_groupings:
        BTreeMap<crate::market_realm::Realm, crate::market_search::SearchGrouping>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    imported_market_search_groupings: BTreeMap<String, Value>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub market_search_files:
        BTreeMap<crate::market_realm::Realm, crate::market_search::SearchFileV3>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    market_search_files: BTreeMap<String, Value>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub market_folders: MarketFolders,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    market_folders: BTreeMap<String, Vec<Value>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub market_folder_memberships: MarketFolderMemberships,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom_equipment: Vec<crate::local_equipment::LocalEquipment>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    custom_equipment: Vec<Value>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub build_equipment: Vec<crate::local_equipment::LocalEquipment>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    build_equipment: Vec<Value>,
    // Kept outside the PoB records so earlier preview versions can still read them.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub build_equipment_tags: EquipmentTags,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub custom_equipment_tags: EquipmentTags,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub build_equipment_notes: EquipmentNotes,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub custom_equipment_notes: EquipmentNotes,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub archived_build_equipment: ArchivedBuildEquipment,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub archived_custom_equipment: BTreeSet<String>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub build_folders: Vec<crate::local_equipment::LocalFolder>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    build_folders: Vec<Value>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub custom_folders: Vec<crate::local_equipment::LocalFolder>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    custom_folders: Vec<Value>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub live_targets: Vec<crate::live_targets::LiveTarget>,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    live_targets: Vec<Value>,
    #[cfg(feature = "market")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub deleted_live_targets: crate::live_targets::DeletedLiveTargets,
    #[cfg(not(feature = "market"))]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    deleted_live_targets: BTreeMap<String, Value>,
}

pub struct Profile {
    pub root: PathBuf,
    writer: Mutex<()>,
}

impl Profile {
    pub fn new(root: &Path) -> Self {
        Self {
            root: root.into(),
            writer: Mutex::new(()),
        }
    }

    pub fn read(&self) -> Result<ProfileState, String> {
        Self::decode(self.read_persisted()?.as_deref())
    }

    fn read_persisted(&self) -> Result<Option<String>, String> {
        let path = self.root.join("build-library.v1.json");
        if !path.try_exists().map_err(|error| error.to_string())? {
            return Ok(None);
        }
        read_text(&path, MAX_LIBRARY_BYTES).map(Some)
    }

    fn decode(raw: Option<&str>) -> Result<ProfileState, String> {
        let Some(raw) = raw else {
            return Ok(ProfileState {
                schema_version: 1,
                builds: vec![],
                settings: None,
                reference_sites: None,
                reference_defaults_version: None,
                reference_site_preferences: BTreeMap::new(),
                market_favorites: vec![],
                deleted_legacy_market_favorites: BTreeMap::new(),
                archived_market_favorites: BTreeMap::new(),
                market_favorite_tags: BTreeMap::new(),
                market_favorite_notes: BTreeMap::new(),
                imported_market_searches: BTreeMap::new(),
                imported_market_search_collections: BTreeMap::new(),
                imported_market_search_groupings: BTreeMap::new(),
                market_search_files: BTreeMap::new(),
                market_folders: BTreeMap::new(),
                market_folder_memberships: BTreeMap::new(),
                custom_equipment: vec![],
                build_equipment: vec![],
                build_equipment_tags: EquipmentTags::new(),
                custom_equipment_tags: EquipmentTags::new(),
                build_equipment_notes: EquipmentNotes::new(),
                custom_equipment_notes: EquipmentNotes::new(),
                archived_build_equipment: ArchivedBuildEquipment::new(),
                archived_custom_equipment: BTreeSet::new(),
                build_folders: vec![],
                custom_folders: vec![],
                live_targets: vec![],
                deleted_live_targets: BTreeMap::new(),
            });
        };
        let state: ProfileState = serde_json::from_str(raw)
            .map_err(|error| format!("Invalid preview profile: {error}"))?;
        if state.schema_version != 1 {
            return Err("Unsupported preview profile schema".into());
        }
        Ok(state)
    }

    pub fn update<T>(
        &self,
        edit: impl FnOnce(&mut ProfileState) -> Result<T, String>,
    ) -> Result<T, String> {
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let previous = self.read_persisted()?;
        let mut state = Self::decode(previous.as_deref())?;
        let result = edit(&mut state)?;
        let bytes = serde_json::to_vec(&state).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_LIBRARY_BYTES {
            return Err("The preview profile exceeds the supported size".into());
        }
        if !previous.as_ref().is_some_and(|raw| raw.as_bytes() == bytes) {
            write_atomic(&self.root.join("build-library.v1.json"), &bytes)
                .map_err(|error| error.to_string())?;
        }
        Ok(result)
    }
}

impl ProfileState {
    pub fn build_index_batch(&self, args: &Value) -> Result<Vec<Value>, String> {
        let ids = args["ids"]
            .as_array()
            .filter(|ids| !ids.is_empty() && ids.len() <= MAX_INDEX_BATCH)
            .ok_or("Invalid build index batch")?;
        let mut batch = Vec::with_capacity(ids.len());
        let mut bytes = 0;
        for id in ids {
            let id = id
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 384)
                .ok_or("Invalid build ID")?;
            let record = self
                .builds
                .iter()
                .find(|record| record["id"].as_str() == Some(id));
            let code = record
                .and_then(|record| record["pob"]["code"].as_str())
                .filter(|code| code.len() <= MAX_BUILD_BYTES as usize);
            bytes += code.map_or(0, str::len);
            // Return a prefix of the request; a supported large build travels alone.
            if bytes > MAX_INDEX_BATCH_BYTES && !batch.is_empty() {
                break;
            }
            batch.push(serde_json::json!({ "id": id, "code": code, "contentHash": record.map(|record| &record["pob"]["contentHash"]) }));
        }
        Ok(batch)
    }

    pub fn mark_build_opened(&mut self, id: &str) -> Result<String, String> {
        let record = self
            .builds
            .iter_mut()
            .find(|build| build["id"].as_str() == Some(id))
            .ok_or("Build not found")?;
        let metadata = record["metadata"]
            .as_object_mut()
            .ok_or("Invalid build metadata")?;
        let opened_at =
            DateTime::<Utc>::from(SystemTime::now()).to_rfc3339_opts(SecondsFormat::Millis, true);
        metadata.insert("lastOpenedAt".into(), Value::String(opened_at.clone()));
        Ok(opened_at)
    }

    pub fn save_build(&mut self, record: Value, expected: &Value) -> Result<(), String> {
        let id = record_id(&record)?;
        let revision = record["fileRevision"]
            .as_u64()
            .filter(|n| *n > 0)
            .ok_or("Invalid build revision")?;
        let existing = self
            .builds
            .iter_mut()
            .find(|entry| entry["id"].as_str() == Some(id));
        // Check under the profile writer lock. An imported file revision is not
        // proof that the user has seen (or agreed to overwrite) a local record.
        match existing {
            None if expected.is_null() => self.builds.push(record),
            Some(previous)
                if expected.is_object()
                    && previous["fileRevision"]
                        .as_u64()
                        .is_some_and(|n| n < revision)
                    && previous["fileRevision"] == expected["fileRevision"]
                    && previous["metadata"]["updatedAt"] == expected["updatedAt"]
                    && previous["pob"]["contentHash"] == expected["contentHash"] =>
            {
                *previous = record
            }
            _ => return Err("The saved build has changed. Reopen it before saving.".into()),
        }
        Ok(())
    }

    pub fn delete_build(&mut self, id: &str, revision: u64) -> Result<(), String> {
        let index = self
            .builds
            .iter()
            .position(|record| record["id"].as_str() == Some(id))
            .ok_or("Build not found")?;
        if self.builds[index]["fileRevision"].as_u64() != Some(revision) {
            return Err("The saved build has changed. Reopen it before deleting.".into());
        }
        self.builds.remove(index);
        Ok(())
    }

    pub fn merge_builds(&mut self, incoming: Vec<Value>) -> Result<usize, String> {
        let mut imported = HashSet::new();
        for record in &incoming {
            if !imported.insert(record_id(record)?) {
                return Err("Duplicate build ID in backup".into());
            }
        }
        let existing: HashSet<_> = self
            .builds
            .iter()
            .filter_map(|build| build["id"].as_str())
            .collect();
        let additions: Vec<_> = incoming
            .into_iter()
            .filter(|record| {
                !existing.contains(record["id"].as_str().expect("validated backup build ID"))
            })
            .collect();
        let count = additions.len();
        self.builds.extend(additions);
        Ok(count)
    }
}

fn record_id(record: &Value) -> Result<&str, String> {
    let id = record["id"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 384)
        .ok_or("Invalid build ID")?;
    if record["metadata"]["name"].as_str().is_none()
        || record["pob"]["code"]
            .as_str()
            .is_none_or(|code| code.len() > MAX_BUILD_BYTES as usize)
    {
        return Err("Invalid build record".into());
    }
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn build_index_returns_a_bounded_prefix_without_skipping_ids() {
        let mut state = Profile::decode(None).unwrap();
        let large_code = "a".repeat(MAX_INDEX_BATCH_BYTES + 1);
        state.builds = vec![
            json!({"id": "first", "pob": {"code": "first_code", "contentHash": "first_hash"}}),
            json!({"id": "large", "pob": {"code": large_code, "contentHash": "large_hash"}}),
        ];
        let first = state
            .build_index_batch(&json!({"ids": ["first", "large", "missing"]}))
            .unwrap();
        assert_eq!(
            first,
            vec![json!({"id": "first", "code": "first_code", "contentHash": "first_hash"})]
        );
        let second = state
            .build_index_batch(&json!({"ids": ["large", "missing"]}))
            .unwrap();
        assert_eq!(second.len(), 1);
        assert_eq!(second[0]["id"], "large");
        assert_eq!(
            second[0]["code"].as_str().unwrap().len(),
            MAX_INDEX_BATCH_BYTES + 1
        );
        let last = state
            .build_index_batch(&json!({"ids": ["missing"]}))
            .unwrap();
        assert_eq!(
            last,
            vec![json!({"id": "missing", "code": null, "contentHash": null})]
        );
    }

    #[test]
    fn replace_checks_the_local_version_and_never_recreates_a_deleted_build() {
        let dir = tempfile::tempdir().unwrap();
        let profile = Profile::new(dir.path());
        let record = |revision: u64, hash: &str| {
            json!({"id":"target", "fileRevision":revision,
            "metadata":{"name":"Build", "updatedAt":"today"}, "pob":{"code":"fixture", "contentHash":hash}})
        };
        let expected = json!({"fileRevision":2,"updatedAt":"today","contentHash":"old"});
        let save = |value, stamp: &Value| profile.update(|state| state.save_build(value, stamp));
        save(record(2, "old"), &Value::Null).unwrap();
        let before = profile.read_persisted().unwrap();
        assert!(save(record(9, "new"), &Value::Null).is_err());
        assert!(save(record(2, "new"), &expected).is_err());
        for key in ["fileRevision", "updatedAt", "contentHash"] {
            let mut mismatch = expected.clone();
            mismatch[key] = json!("changed");
            assert!(save(record(9, "new"), &mismatch).is_err());
        }
        assert_eq!(profile.read_persisted().unwrap(), before);
        save(record(9, "new"), &expected).unwrap();
        assert!(save(record(10, "stale"), &expected).is_err());
        assert_eq!(profile.read().unwrap().builds, vec![record(9, "new")]);
        profile
            .update(|state| state.delete_build("target", 9))
            .unwrap();
        assert!(save(record(10, "new"), &expected).is_err());
        assert!(profile.read().unwrap().builds.is_empty());
    }

    #[test]
    fn build_delete_rejects_stale_revision_and_keeps_other_records() {
        let dir = tempfile::tempdir().unwrap();
        let profile = Profile::new(dir.path());
        let updated = json!({"id": "target", "metadata": {"name": "Target"}, "pob": {"code": "fixture"}, "fileRevision": 2});
        let unrelated = json!({"id": "other", "metadata": {"name": "Other"}, "pob": {"code": "fixture"}, "fileRevision": 1});
        profile
            .update(|state| {
                state.save_build(updated.clone(), &Value::Null)?;
                state.save_build(unrelated.clone(), &Value::Null)
            })
            .unwrap();
        let before = profile.read_persisted().unwrap();
        assert!(
            profile
                .update(|state| state.delete_build("target", 1))
                .is_err()
        );
        assert_eq!(profile.read_persisted().unwrap(), before);

        profile
            .update(|state| state.delete_build("target", 2))
            .unwrap();
        assert_eq!(profile.read().unwrap().builds, vec![unrelated]);
        let after = profile.read_persisted().unwrap();
        assert!(
            profile
                .update(|state| state.delete_build("target", 2))
                .is_err()
        );
        assert_eq!(profile.read_persisted().unwrap(), after);
    }
}
