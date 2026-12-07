//! Persisted Live intent only. Runtime session and listing state stay in the realm view.
use crate::{
    library::{Profile, ProfileState},
    live_batches::LiveBatchStore,
    market_realm::Realm,
    market_search::{ElectronSearchReference, SavedSearch, SearchStore, query, valid_league},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

const FORMAT: &str = "superpoe-nsh-live-targets";
const MAX_TARGETS_PER_REALM: usize = 32;
// Match the Electron limit across both realms, including connecting and retrying targets.
const MAX_ACTIVE_TARGETS: usize = 5;

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LivePriority {
    High,
    #[default]
    Normal,
    Low,
}

impl LivePriority {
    fn is_normal(&self) -> bool {
        *self == Self::Normal
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LiveTarget {
    realm: String,
    pub league: String,
    pub body: Value,
    #[serde(default, skip_serializing_if = "LivePriority::is_normal")]
    pub priority: LivePriority,
}

impl LiveTarget {
    pub fn id(&self) -> String {
        // Preserve the original hash input, including field order. Priority is editable metadata.
        #[derive(Serialize)]
        struct Identity<'a> {
            realm: &'a str,
            league: &'a str,
            body: &'a Value,
        }
        let identity = Identity {
            realm: &self.realm,
            league: &self.league,
            body: &self.body,
        };
        format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&identity).expect("Live target contains only JSON"))
        )
    }

    pub fn label(&self) -> String {
        crate::market_search::search_label(&self.body)
    }

    pub fn belongs_to(&self, realm: Realm) -> bool {
        self.validated_realm().is_ok_and(|target| target == realm)
    }

    fn from_search(realm: Realm, search: SavedSearch) -> Self {
        Self {
            realm: realm.profile().into(),
            league: search.league,
            body: search.body,
            priority: LivePriority::Normal,
        }
    }

    fn validated_realm(&self) -> Result<Realm, String> {
        let realm = match self.realm.as_str() {
            "cn" => Realm::Cn,
            "global" => Realm::Global,
            _ => return Err("Invalid Live target realm".into()),
        };
        if !valid_league(&self.league) || query(&self.body.to_string()).as_ref() != Some(&self.body)
        {
            return Err("Invalid Live target search conditions".into());
        }
        Ok(realm)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LiveBackup {
    format: String,
    schema_version: u8,
    targets: Vec<LiveTarget>,
}

impl LiveBackup {
    pub fn validate(&self) -> Result<(), String> {
        let per_realm = match self.schema_version {
            1 => 1,
            2 => MAX_TARGETS_PER_REALM,
            _ => return Err("Unsupported Live target backup".into()),
        };
        if self.format != FORMAT || self.targets.len() > 2 * per_realm {
            return Err("Unsupported Live target backup".into());
        }
        let mut seen = HashSet::new();
        let mut counts = [0, 0];
        for target in &self.targets {
            let realm = target.validated_realm()?;
            let count = &mut counts[usize::from(realm == Realm::Global)];
            *count += 1;
            if *count > per_realm || !seen.insert(target.id()) {
                return Err("Duplicate or excess Live targets in backup".into());
            }
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
pub enum LiveRestore {
    Nsh(LiveBackup),
    Electron(ElectronLiveBackup),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElectronLiveBackup {
    format: Option<String>,
    schema_version: u8,
    purchase_targets: Vec<Value>,
}

#[derive(Deserialize)]
struct ElectronLiveTarget {
    search: ElectronSearchReference,
    #[serde(default)]
    priority: LivePriority,
}

impl ElectronLiveTarget {
    fn into_target(self) -> Option<LiveTarget> {
        let (realm, _, search) = self.search.into_snapshot()?;
        let mut target = LiveTarget::from_search(realm, search);
        target.validated_realm().ok()?;
        target.priority = self.priority;
        Some(target)
    }
}

impl LiveRestore {
    pub fn prepare(self) -> Result<(LiveBackup, usize), String> {
        let (backup, skipped) = match self {
            Self::Nsh(backup) => (backup, 0),
            Self::Electron(backup) => {
                if backup.format.is_some() || !matches!(backup.schema_version, 1 | 2) {
                    return Err("Unsupported Electron Live target backup".into());
                }
                let count = backup.purchase_targets.len();
                let mut seen = HashSet::new();
                let targets: Vec<_> = backup
                    .purchase_targets
                    .into_iter()
                    .filter_map(|entry| serde_json::from_value::<ElectronLiveTarget>(entry).ok())
                    .filter_map(ElectronLiveTarget::into_target)
                    .filter(|target| seen.insert(target.id()))
                    .collect();
                let skipped = count - targets.len();
                (
                    LiveBackup {
                        format: FORMAT.into(),
                        schema_version: 2,
                        targets,
                    },
                    skipped,
                )
            }
        };
        backup.validate()?;
        Ok((backup, skipped))
    }
}

pub struct LiveTargetStore {
    profile: Arc<Profile>,
    legacy: SearchStore,
    active: Arc<AtomicUsize>,
    pub batches: LiveBatchStore,
}

pub struct ActiveTargetSlot(Arc<AtomicUsize>);

impl Drop for ActiveTargetSlot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

impl LiveTargetStore {
    pub fn new(profile: Arc<Profile>, legacy_root: PathBuf) -> Self {
        Self {
            profile,
            batches: LiveBatchStore::new(legacy_root.with_file_name("live-batches")),
            legacy: SearchStore::new(legacy_root),
            active: Arc::new(AtomicUsize::new(0)),
        }
    }

    pub fn try_activate(&self) -> Option<ActiveTargetSlot> {
        self.active
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |count| {
                (count < MAX_ACTIVE_TARGETS).then_some(count + 1)
            })
            .ok()?;
        Some(ActiveTargetSlot(self.active.clone()))
    }

    pub fn read(&self, realm: Realm) -> Result<Vec<LiveTarget>, String> {
        self.find(&self.profile.read()?, realm)
    }

    fn find(&self, state: &ProfileState, realm: Realm) -> Result<Vec<LiveTarget>, String> {
        let targets = state
            .live_targets
            .iter()
            .filter(|target| target.realm == realm.profile())
            .map(|target| {
                target.validated_realm()?;
                Ok(target.clone())
            })
            .collect::<Result<Vec<_>, String>>()?;
        if !targets.is_empty() {
            return Ok(targets);
        }
        self.legacy
            .read_optional(realm)
            .and_then(|search| {
                search
                    .into_iter()
                    .map(|search| {
                        let target = LiveTarget::from_search(realm, search);
                        target.validated_realm().map_err(|_| ())?;
                        Ok(target)
                    })
                    .collect()
            })
            .map_err(|_| "Could not read legacy Live target".into())
    }

    pub fn create(&self, realm: Realm, search: SavedSearch) -> Result<LiveTarget, String> {
        if !search.belongs_to(realm) {
            return Err("Live search belongs to a different realm".into());
        }
        let target = LiveTarget::from_search(realm, search);
        target.validated_realm()?;
        self.profile.update(|state| {
            self.append(state, realm, target.clone(), false)?;
            Ok(())
        })?;
        Ok(target)
    }

    pub fn set_priority(
        &self,
        realm: Realm,
        id: &str,
        priority: LivePriority,
    ) -> Result<(), String> {
        self.profile.update(|state| {
            if let Some(target) = state
                .live_targets
                .iter_mut()
                .find(|target| target.realm == realm.profile() && target.id() == id)
            {
                target.validated_realm()?;
                target.priority = priority;
                return Ok(());
            }
            let mut target = self
                .find(state, realm)?
                .into_iter()
                .find(|target| target.id() == id)
                .ok_or("No saved Live target in this realm")?;
            // A legacy file is read-only. Promote only the edited target into the profile.
            if target.priority != priority {
                target.priority = priority;
                state.live_targets.push(target);
            }
            Ok(())
        })
    }

    pub fn backup(&self, state: &ProfileState) -> Result<Option<LiveBackup>, String> {
        let mut targets = self.find(state, Realm::Cn)?;
        let global = self.find(state, Realm::Global)?;
        let schema_version = if targets.len() > 1 || global.len() > 1 {
            2
        } else {
            1
        };
        targets.extend(global);
        Ok((!targets.is_empty()).then_some(LiveBackup {
            format: FORMAT.into(),
            schema_version,
            targets,
        }))
    }

    pub fn merge(
        &self,
        state: &mut ProfileState,
        backup: LiveBackup,
    ) -> Result<(usize, usize), String> {
        let count = backup.targets.len();
        let mut added = 0;
        for target in backup.targets {
            let realm = target.validated_realm()?;
            added += usize::from(self.append(state, realm, target, backup.schema_version == 1)?);
        }
        Ok((added, count - added))
    }

    fn append(
        &self,
        state: &mut ProfileState,
        realm: Realm,
        target: LiveTarget,
        legacy_backup: bool,
    ) -> Result<bool, String> {
        let mut existing = self.find(state, realm)?;
        if (legacy_backup && !existing.is_empty())
            || existing
                .iter()
                .any(|entry| entry.league == target.league && entry.body == target.body)
        {
            return Ok(false);
        }
        if existing.len() >= MAX_TARGETS_PER_REALM {
            return Err("Too many saved Live targets in this realm".into());
        }
        if !state
            .live_targets
            .iter()
            .any(|entry| entry.realm == realm.profile())
        {
            // Promote a file-backed legacy target before appending its first sibling.
            state.live_targets.append(&mut existing);
        }
        state.live_targets.push(target);
        Ok(true)
    }
}
