use std::{
    collections::HashSet,
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

use crate::{preferences::Preferences, reference_sites::Site};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MAX_BUILD_BYTES: u64 = 30_000_000;
const MAX_LIBRARY_BYTES: u64 = 128_000_000;

pub fn read_text(path: &Path, limit: u64) -> Result<String, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(limit + 1).read_to_end(&mut bytes))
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
    #[cfg(all(windows, feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub market_favorites: Vec<crate::market_favorites::MarketSource>,
    #[cfg(not(all(windows, feature = "market")))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    market_favorites: Vec<Value>,
    #[cfg(all(windows, feature = "market"))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub live_targets: Vec<crate::live_targets::LiveTarget>,
    #[cfg(not(all(windows, feature = "market")))]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    live_targets: Vec<Value>,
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
        let path = self.root.join("build-library.v1.json");
        if !path.try_exists().map_err(|error| error.to_string())? {
            return Ok(ProfileState {
                schema_version: 1,
                builds: vec![],
                settings: None,
                reference_sites: None,
                market_favorites: vec![],
                live_targets: vec![],
            });
        }
        let state: ProfileState = serde_json::from_str(&read_text(&path, MAX_LIBRARY_BYTES)?)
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
        let mut state = self.read()?;
        let result = edit(&mut state)?;
        let bytes = serde_json::to_vec(&state).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_LIBRARY_BYTES {
            return Err("The preview profile exceeds the supported size".into());
        }
        write_atomic(&self.root.join("build-library.v1.json"), &bytes)
            .map_err(|error| error.to_string())?;
        Ok(result)
    }
}

impl ProfileState {
    pub fn save_build(&mut self, record: Value) -> Result<(), String> {
        let id = record_id(&record)?;
        if let Some(index) = self
            .builds
            .iter()
            .position(|entry| entry["id"].as_str() == Some(id))
        {
            self.builds[index] = record;
        } else {
            self.builds.push(record);
        }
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
