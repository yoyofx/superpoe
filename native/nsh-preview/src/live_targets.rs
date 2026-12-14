//! Persisted Live intent only. Runtime session and listing state stay in the realm view.
use crate::{
    library::{Profile, ProfileState},
    live_batches::{HISTORY_AGE_MS, LiveBatchStore, now_ms},
    market_realm::Realm,
    market_search::{
        ElectronSearchReference, SavedSearch, SearchStore, query, valid_id, valid_league,
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    path::{Path, PathBuf},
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

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "lowercase", deny_unknown_fields)]
enum SearchSource {
    Saved { league: String, id: String },
    Removed,
}

impl SearchSource {
    fn saved(search: &SavedSearch) -> Self {
        Self::Saved {
            league: search.league.clone(),
            id: search.id.clone(),
        }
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub completed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<SearchSource>,
    #[serde(
        rename = "historyLeague",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    history_league: Option<String>,
}

impl LiveTarget {
    pub fn id(&self) -> String {
        if let Some(id) = &self.id {
            return id.clone();
        }
        // Preserve the original ID for batch archives written before targets could be completed.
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

    pub fn history_league(&self) -> &str {
        self.history_league.as_deref().unwrap_or(&self.league)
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
            id: None,
            completed: false,
            source: None,
            history_league: None,
        }
    }

    fn same_conditions(&self, other: &Self) -> bool {
        self.realm == other.realm && self.league == other.league && self.body == other.body
    }

    fn same_source(&self, other: &Self) -> bool {
        self.realm == other.realm
            && matches!(self.source, Some(SearchSource::Saved { .. }))
            && self.source == other.source
    }

    fn conflicts_with(&self, other: &Self) -> bool {
        !self.completed
            && !other.completed
            && (self.same_conditions(other) || self.same_source(other))
    }

    fn matches_snapshot(&self, search: &SavedSearch) -> bool {
        self.league == search.league && self.body == search.body
    }

    fn source_search<'a>(&self, searches: &'a [SavedSearch]) -> Option<&'a SavedSearch> {
        let Some(SearchSource::Saved { league, id }) = &self.source else {
            return None;
        };
        searches
            .iter()
            .find(|search| search.key() == (league.as_str(), id.as_str()))
    }

    fn sync_revision(&self, search: &SavedSearch) -> String {
        let input = (
            &self.id,
            &self.realm,
            &self.league,
            &self.body,
            self.completed,
            &self.source,
            search.revision(),
        );
        format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&input).expect("Live sync contains only JSON"))
        )
    }

    pub fn source_status(&self, searches: Option<&[SavedSearch]>) -> Value {
        if self.source.is_none() {
            return Value::Null;
        }
        let Some(searches) = searches else {
            return json!({"status":"unavailable"});
        };
        let Some(search) = self.source_search(searches) else {
            return json!({"status":"missing"});
        };
        if !search.has_conditions() {
            return json!({"status":"code-only"});
        }
        if self.matches_snapshot(search) {
            return Value::Null;
        }
        json!({"status":"changed", "league":search.league, "label":crate::market_search::search_label(&search.body), "revision":self.sync_revision(search)})
    }

    fn assign_new_id(&mut self) -> Result<(), String> {
        let mut random = [0u8; 32];
        getrandom::fill(&mut random).map_err(|error| error.to_string())?;
        self.id = Some(random.iter().map(|byte| format!("{byte:02x}")).collect());
        Ok(())
    }

    fn validated_realm(&self) -> Result<Realm, String> {
        let realm = match self.realm.as_str() {
            "cn" => Realm::Cn,
            "global" => Realm::Global,
            _ => return Err("Invalid Live target realm".into()),
        };
        if self.id.as_ref().is_some_and(|id| {
            id.len() != 64
                || !id
                    .bytes()
                    .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        }) {
            return Err("Invalid Live target ID".into());
        }
        if let Some(SearchSource::Saved { league, id }) = &self.source {
            if !valid_league(league) || !valid_id(id, 8192) {
                return Err("Invalid saved search source for Live target".into());
            }
        }
        if !valid_league(&self.league)
            || self
                .history_league
                .as_deref()
                .is_some_and(|league| !valid_league(league))
            || query(&self.body.to_string()).as_ref() != Some(&self.body)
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
            2..=4 => MAX_TARGETS_PER_REALM,
            _ => return Err("Unsupported Live target backup".into()),
        };
        if self.format != FORMAT || self.targets.len() > 2 * per_realm {
            return Err("Unsupported Live target backup".into());
        }
        let mut seen = HashSet::new();
        let mut counts = [0, 0];
        for (index, target) in self.targets.iter().enumerate() {
            let realm = target.validated_realm()?;
            if (self.schema_version < 3 && (target.completed || target.id.is_some()))
                || (self.schema_version < 4
                    && (target.source.is_some() || target.history_league.is_some()))
            {
                return Err("Unsupported Live target backup".into());
            }
            let count = &mut counts[usize::from(realm == Realm::Global)];
            *count += 1;
            if *count > per_realm || !seen.insert((realm.profile(), target.id())) {
                return Err("Duplicate or excess Live targets in backup".into());
            }
            if self.targets[..index]
                .iter()
                .any(|entry| entry.conflicts_with(target))
            {
                return Err("Duplicate unfinished Live targets in backup".into());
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

// A deletion keeps the old ID reserved and enough metadata to present its existing history.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeletedLiveTarget {
    pub label: String,
    pub league: String,
    deleted_at: u64,
}

pub type DeletedLiveTargets = BTreeMap<String, BTreeMap<String, DeletedLiveTarget>>;

pub(crate) fn saved_search_changed(
    state: &mut ProfileState,
    legacy_root: &Path,
    realm: Realm,
    prior: &SavedSearch,
    replacement: Option<&SavedSearch>,
) {
    if replacement.is_some_and(|search| search.key() == prior.key() && search.body == prior.body) {
        return;
    }
    let old_source = Some(SearchSource::saved(prior));
    let new_source = Some(replacement.map_or(SearchSource::Removed, SearchSource::saved));
    let has_linked_unfinished = state.live_targets.iter().any(|target| {
        target.realm == realm.profile() && !target.completed && target.source == old_source
    });
    let mut realm_targets = state
        .live_targets
        .iter_mut()
        .filter(|target| target.realm == realm.profile())
        .peekable();
    if realm_targets.peek().is_none() && !state.deleted_live_targets.contains_key(realm.profile()) {
        let legacy = SearchStore::new(legacy_root.to_path_buf());
        if let Ok(Some(search)) = legacy.read_optional(realm) {
            let mut target = LiveTarget::from_search(realm, search);
            if target.matches_snapshot(prior) && target.validated_realm().is_ok() {
                target.source = new_source;
                state.live_targets.push(target);
            }
        }
        return;
    }
    for target in realm_targets {
        if target.source == old_source
            || (target.source.is_none()
                && target.matches_snapshot(prior)
                && (target.completed || !has_linked_unfinished))
        {
            target.source = new_source.clone();
        }
    }
}

fn is_deleted(state: &ProfileState, realm: Realm, id: &str) -> bool {
    state
        .deleted_live_targets
        .get(realm.profile())
        .is_some_and(|entries| entries.contains_key(id))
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

    pub fn read_with_deleted(
        &self,
        realm: Realm,
    ) -> Result<(Vec<LiveTarget>, BTreeMap<String, DeletedLiveTarget>), String> {
        let mut state = self.profile.read()?;
        let targets = self.find(&state, realm)?;
        let mut deleted = state
            .deleted_live_targets
            .remove(realm.profile())
            .unwrap_or_default();
        let cutoff = now_ms().unwrap_or_default().saturating_sub(HISTORY_AGE_MS);
        deleted.retain(|_, target| target.deleted_at >= cutoff);
        Ok((targets, deleted))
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
        if !targets.is_empty() || state.deleted_live_targets.contains_key(realm.profile()) {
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
        let source = SearchSource::saved(&search);
        let mut target = LiveTarget::from_search(realm, search);
        target.source = Some(source);
        self.insert_target(realm, target)
    }

    #[cfg(windows)]
    pub fn create_from_filter(
        &self,
        realm: Realm,
        search: SavedSearch,
    ) -> Result<LiveTarget, String> {
        if !search.belongs_to(realm) {
            return Err("Live search belongs to a different realm".into());
        }
        self.insert_target(realm, LiveTarget::from_search(realm, search))
    }

    fn insert_target(&self, realm: Realm, mut target: LiveTarget) -> Result<LiveTarget, String> {
        target.validated_realm()?;
        self.profile.update(|state| {
            let existing = self.find(state, realm)?;
            if let Some(entry) = existing.iter().find(|entry| entry.conflicts_with(&target)) {
                return Ok(entry.clone());
            }
            let original_id = target.id();
            if is_deleted(state, realm, &original_id)
                || existing
                    .iter()
                    .any(|entry| entry.same_conditions(&target) || entry.id() == original_id)
            {
                target.assign_new_id()?;
            }
            Self::append(state, realm, existing, target.clone())?;
            Ok(target)
        })
    }

    pub fn set_priority(
        &self,
        realm: Realm,
        id: &str,
        priority: LivePriority,
    ) -> Result<(), String> {
        self.edit_target(realm, id, |target| {
            let changed = target.priority != priority;
            target.priority = priority;
            changed
        })
    }

    pub fn complete(&self, realm: Realm, id: &str) -> Result<(), String> {
        self.edit_target(realm, id, |target| {
            let changed = !target.completed;
            target.completed = true;
            changed
        })
    }

    pub fn prepare_sync(
        &self,
        searches: &SearchStore,
        realm: Realm,
        id: &str,
        revision: &str,
    ) -> Result<LiveTarget, String> {
        let _guard = searches.writer.lock().map_err(|error| error.to_string())?;
        self.sync_candidate(&self.profile.read()?, searches, realm, id, revision)
    }

    pub fn commit_sync(
        &self,
        searches: &SearchStore,
        realm: Realm,
        id: &str,
        revision: &str,
    ) -> Result<LiveTarget, String> {
        let _guard = searches.writer.lock().map_err(|error| error.to_string())?;
        self.profile.update(|state| {
            let target = self.sync_candidate(state, searches, realm, id, revision)?;
            if let Some(entry) = state
                .live_targets
                .iter_mut()
                .find(|entry| entry.realm == realm.profile() && entry.id() == id)
            {
                *entry = target.clone();
            } else {
                state.live_targets.push(target.clone());
            }
            Ok(target)
        })
    }

    fn sync_candidate(
        &self,
        state: &ProfileState,
        searches: &SearchStore,
        realm: Realm,
        id: &str,
        revision: &str,
    ) -> Result<LiveTarget, String> {
        let targets = self.find(state, realm)?;
        let mut target = targets
            .iter()
            .find(|target| target.id() == id)
            .ok_or("No saved Live target in this realm")?
            .clone();
        let sources = searches
            .collection(Some(state), realm)
            .map_err(|_| "Could not read saved searches")?;
        let source = target
            .source_search(&sources)
            .ok_or("The source saved search is unavailable")?;
        if !source.has_conditions()
            || target.matches_snapshot(source)
            || target.sync_revision(source) != revision
        {
            return Err("The source search changed. Review it and try again.".into());
        }
        if target.league != source.league && target.history_league.is_none() {
            target.history_league = Some(target.league.clone());
        }
        target.id = Some(id.into());
        target.league.clone_from(&source.league);
        target.body.clone_from(&source.body);
        target.validated_realm()?;
        if targets
            .iter()
            .any(|entry| entry.id() != id && entry.conflicts_with(&target))
        {
            return Err("Another unfinished Live target already uses this search".into());
        }
        Ok(target)
    }

    pub fn delete(&self, realm: Realm, id: &str) -> Result<(), String> {
        self.profile.update(|state| {
            if is_deleted(state, realm, id) {
                return Ok(());
            }
            let target = self
                .find(state, realm)?
                .into_iter()
                .find(|target| target.id() == id)
                .ok_or("No saved Live target in this realm")?;
            let deleted = DeletedLiveTarget {
                label: target.label(),
                league: target.history_league().into(),
                deleted_at: now_ms().unwrap_or_default(),
            };
            state
                .live_targets
                .retain(|target| target.realm != realm.profile() || target.id() != id);
            state
                .deleted_live_targets
                .entry(realm.profile().into())
                .or_default()
                .insert(id.into(), deleted);
            Ok(())
        })
    }

    fn edit_target(
        &self,
        realm: Realm,
        id: &str,
        edit: impl FnOnce(&mut LiveTarget) -> bool,
    ) -> Result<(), String> {
        self.profile.update(|state| {
            if let Some(target) = state
                .live_targets
                .iter_mut()
                .find(|target| target.realm == realm.profile() && target.id() == id)
            {
                target.validated_realm()?;
                edit(target);
                return Ok(());
            }
            let mut target = self
                .find(state, realm)?
                .into_iter()
                .find(|target| target.id() == id)
                .ok_or("No saved Live target in this realm")?;
            // A legacy file is read-only. Promote only the edited target into the profile.
            if edit(&mut target) {
                state.live_targets.push(target);
            }
            Ok(())
        })
    }

    pub fn backup(&self, state: &ProfileState) -> Result<Option<LiveBackup>, String> {
        let mut targets = self.find(state, Realm::Cn)?;
        let global = self.find(state, Realm::Global)?;
        let schema_version = if targets
            .iter()
            .chain(&global)
            .any(|target| target.source.is_some() || target.history_league.is_some())
        {
            4
        } else if targets
            .iter()
            .chain(&global)
            .any(|target| target.completed || target.id.is_some())
        {
            3
        } else if targets.len() > 1 || global.len() > 1 {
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
        searches: &SearchStore,
        backup: LiveBackup,
    ) -> Result<(usize, usize), String> {
        let count = backup.targets.len();
        let mut added = 0;
        for mut target in backup.targets {
            let realm = target.validated_realm()?;
            let id = target.id();
            if is_deleted(state, realm, &id) {
                continue;
            }
            if matches!(target.source, Some(SearchSource::Saved { .. })) {
                let sources = searches
                    .collection(Some(state), realm)
                    .map_err(|_| "Could not read saved searches")?;
                if target.source_search(&sources).is_none() {
                    target.source = Some(SearchSource::Removed);
                }
            }
            let existing = self.find(state, realm)?;
            let conflict = match backup.schema_version {
                1 => !existing.is_empty(),
                2 => existing
                    .iter()
                    .any(|entry| entry.same_conditions(&target) || entry.id() == id),
                _ => existing
                    .iter()
                    .any(|entry| entry.id() == id || entry.conflicts_with(&target)),
            };
            if !conflict {
                Self::append(state, realm, existing, target)?;
                added += 1;
            }
        }
        Ok((added, count - added))
    }

    fn append(
        state: &mut ProfileState,
        realm: Realm,
        mut existing: Vec<LiveTarget>,
        target: LiveTarget,
    ) -> Result<(), String> {
        if existing.len() >= MAX_TARGETS_PER_REALM {
            return Err("Too many saved Live targets in this realm".into());
        }
        let id = target.id();
        if existing.iter().any(|entry| entry.id() == id) || is_deleted(state, realm, &id) {
            return Err("Duplicate Live target ID".into());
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
        Ok(())
    }
}
