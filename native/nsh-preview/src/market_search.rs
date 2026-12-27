//! Validation and storage of saved official searches, partitioned by realm.
pub use crate::market_realm::{valid_id, valid_league};
use crate::{
    bind,
    library::{self, Profile, ProfileState},
    market_realm::Realm,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    io::Read,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use url::Url;

pub const MAX_QUERY_BYTES: usize = 500_000;
pub const MAX_RESULT_BYTES: usize = 256_000;
const CAPTURE_AGE: Duration = Duration::from_secs(120);
const MAX_CAPTURES: usize = 12;
const BACKUP_FORMAT: &str = "superpoe-nsh-market-searches";
const MAX_REALM_SEARCHES: usize = 32;
const MAX_REALM_FOLDERS: usize = 32;
const MAX_NAME: usize = 160;
const MAX_NOTE: usize = 4_000;
const MAX_SEARCH_FILE_BYTES: u64 = (MAX_REALM_SEARCHES
    * (MAX_QUERY_BYTES + 35_000 + (MAX_NAME + MAX_NOTE) * 4)
    + MAX_REALM_FOLDERS * 512) as u64;
const SEARCH_READ_ERROR: &str = "Could not read this realm's saved searches.";
const SEARCH_CHANGED: &str = "The saved search changed. Reopen it and try again.";

enum SearchChange {
    Metadata,
    Replace,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedSearch {
    schema_version: u8,
    realm: String,
    pub league: String,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    search_code: Option<String>,
    pub body: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

impl SavedSearch {
    pub(crate) fn key(&self) -> (&str, &str) {
        (&self.league, &self.id)
    }

    pub fn belongs_to(&self, realm: Realm) -> bool {
        self.realm == realm.profile()
    }

    pub fn code_only(realm: Realm, league: String, id: String) -> Self {
        Self {
            schema_version: 1,
            realm: realm.profile().into(),
            league,
            id,
            search_code: None,
            body: Value::Null,
            name: None,
            note: None,
        }
    }

    pub fn has_conditions(&self) -> bool {
        !self.body.is_null()
    }

    pub(crate) fn code(&self) -> &str {
        self.search_code.as_deref().unwrap_or(&self.id)
    }

    pub(crate) fn revision(&self) -> String {
        let bytes = serde_json::to_vec(self).expect("saved search contains only JSON");
        format!("{:x}", Sha256::digest(bytes))
    }

    fn valid_identity(&self, realm: Realm) -> bool {
        self.schema_version == 1
            && self.belongs_to(realm)
            && valid_league(&self.league)
            && valid_id(&self.id, 8192)
            && self
                .search_code
                .as_ref()
                .is_none_or(|code| valid_id(code, 8192))
            && self
                .name
                .as_deref()
                .is_none_or(|name| search_name(name) == Some(name))
            && self
                .note
                .as_deref()
                .is_none_or(|note| !note.is_empty() && search_note(note) == Some(note))
    }

    fn validated(mut self, realm: Realm) -> Result<Self, ()> {
        if !self.valid_identity(realm) {
            return Err(());
        }
        if self.has_conditions() {
            self.body = query(&self.body.to_string()).ok_or(())?;
        }
        Ok(self)
    }
}

pub type ImportedSearches = BTreeMap<Realm, SavedSearch>;
pub type SearchCollections = BTreeMap<Realm, Vec<SavedSearch>>;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchFileV2 {
    schema_version: u8,
    searches: Vec<SavedSearch>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchFolder {
    id: String,
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent_id: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchMembership {
    league: String,
    search_id: String,
    folder_id: String,
}

impl SearchMembership {
    fn matches(&self, search: &SavedSearch) -> bool {
        self.league == search.league && self.search_id == search.id
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchCardOrder {
    league: String,
    search_id: String,
    sort_order: u8,
}

impl SearchCardOrder {
    fn key(&self) -> (&str, &str) {
        (&self.league, &self.search_id)
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchGrouping {
    folders: Vec<SearchFolder>,
    memberships: Vec<SearchMembership>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    card_orders: Vec<SearchCardOrder>,
}

impl SearchGrouping {
    fn valid(&self) -> bool {
        let mut parents = HashMap::new();
        let mut names = HashSet::new();
        let mut members = HashMap::new();
        let mut ordered_cards = HashSet::new();
        let mut ranks = HashSet::new();
        self.folders.len() <= MAX_REALM_FOLDERS
            && self.memberships.len() <= MAX_REALM_SEARCHES
            && self.card_orders.len() <= MAX_REALM_SEARCHES
            && self.folders.iter().all(|folder| {
                folder.id.len() == 32
                    && folder.id.bytes().all(|byte| byte.is_ascii_hexdigit())
                    && valid_folder_name(&folder.name)
                    && parents
                        .insert(folder.id.as_str(), folder.parent_id.as_deref())
                        .is_none()
                    && names.insert((folder.parent_id.as_deref(), folder.name.to_lowercase()))
            })
            && self.folders.iter().all(|folder| {
                let mut parent = folder.parent_id.as_deref();
                // At most one visit per folder on a valid path to the root.
                for _ in 0..self.folders.len() {
                    let Some(id) = parent else { return true };
                    let Some(next) = parents.get(id) else {
                        return false;
                    };
                    parent = *next;
                }
                parent.is_none()
            })
            && self.memberships.iter().all(|entry| {
                valid_league(&entry.league)
                    && valid_id(&entry.search_id, 8192)
                    && parents.contains_key(entry.folder_id.as_str())
                    && members
                        .insert(
                            (entry.league.as_str(), entry.search_id.as_str()),
                            entry.folder_id.as_str(),
                        )
                        .is_none()
            })
            && self.card_orders.iter().all(|entry| {
                let key = entry.key();
                valid_league(key.0)
                    && valid_id(key.1, 8192)
                    && usize::from(entry.sort_order) < MAX_REALM_SEARCHES
                    && ordered_cards.insert(key)
                    && ranks.insert((members.get(&key).copied(), entry.sort_order))
            })
    }

    fn has_metadata(&self) -> bool {
        !self.folders.is_empty() || !self.card_orders.is_empty()
    }

    fn sort_order(&self, search: &SavedSearch) -> Option<u8> {
        self.card_orders
            .iter()
            .find(|entry| entry.key() == search.key())
            .map(|entry| entry.sort_order)
    }

    fn folder(&self, search: &SavedSearch) -> Option<&str> {
        self.memberships
            .iter()
            .find(|entry| entry.matches(search))
            .map(|entry| entry.folder_id.as_str())
    }

    fn assign(&mut self, search: &SavedSearch, folder: Option<String>) {
        self.memberships.retain(|entry| !entry.matches(search));
        if let Some(folder_id) = folder {
            self.memberships.push(SearchMembership {
                league: search.league.clone(),
                search_id: search.id.clone(),
                folder_id,
            });
        }
    }

    fn retain_cards(&mut self, searches: &[SavedSearch]) {
        self.memberships
            .retain(|entry| searches.iter().any(|search| entry.matches(search)));
        self.card_orders
            .retain(|entry| searches.iter().any(|search| entry.key() == search.key()));
    }

    fn require_unique_name(
        &self,
        name: &str,
        parent_id: Option<&str>,
        except: Option<&str>,
    ) -> Result<(), String> {
        let key = name.to_lowercase();
        if self.folders.iter().any(|folder| {
            folder.parent_id.as_deref() == parent_id
                && Some(folder.id.as_str()) != except
                && folder.name.to_lowercase() == key
        }) {
            return Err("A search folder already has this name at this level.".into());
        }
        Ok(())
    }
}

fn valid_folder_name(name: &str) -> bool {
    !name.is_empty()
        && name == name.trim()
        && name.chars().count() <= 80
        && !name.chars().any(char::is_control)
}

fn folder_name_arg(args: &Value) -> Result<&str, String> {
    args["name"]
        .as_str()
        .map(str::trim)
        .filter(|name| valid_folder_name(name))
        .ok_or_else(|| "Enter a folder name of up to 80 characters.".into())
}

fn search_folder_order_ids<'a>(args: &'a Value, key: &str) -> Result<Vec<&'a str>, String> {
    args[key]
        .as_array()
        .filter(|ids| (2..=MAX_REALM_FOLDERS).contains(&ids.len()))
        .and_then(|ids| ids.iter().map(Value::as_str).collect())
        .ok_or_else(|| format!("Invalid {key} for the search folder order."))
}

fn search_card_order_ids<'a>(
    args: &'a Value,
    key: &str,
) -> Result<Vec<(&'a str, &'a str)>, String> {
    args[key]
        .as_array()
        .filter(|ids| (2..=MAX_REALM_SEARCHES).contains(&ids.len()))
        .and_then(|ids| {
            ids.iter()
                .map(|entry| {
                    let [league, id] = entry.as_array()?.as_slice() else {
                        return None;
                    };
                    Some((
                        league.as_str().filter(|league| valid_league(league))?,
                        id.as_str().filter(|id| valid_id(id, 8192))?,
                    ))
                })
                .collect()
        })
        .ok_or_else(|| format!("Invalid {key} for the saved search order."))
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchFileV3 {
    schema_version: u8,
    realm: Realm,
    searches: Vec<SavedSearch>,
    grouping: SearchGrouping,
}

#[derive(Default)]
struct LocalSearches {
    searches: Vec<SavedSearch>,
    grouping: SearchGrouping,
    uses_folder_schema: bool,
    stored_in_profile: bool,
}

impl LocalSearches {
    fn into_folder_file(self, realm: Realm) -> SearchFileV3 {
        SearchFileV3 {
            schema_version: 3,
            realm,
            searches: self.searches,
            grouping: self.grouping,
        }
    }

    // Use only with the merged collection. A deleted or replaced imported search
    // must not reappear from the legacy copies after the next read.
    fn store_collection(self, state: &mut ProfileState, realm: Realm) {
        state
            .market_search_files
            .insert(realm, self.into_folder_file(realm));
        state.imported_market_searches.remove(&realm);
        state.imported_market_search_collections.remove(&realm);
        state.imported_market_search_groupings.remove(&realm);
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum SearchFile {
    V1(SavedSearch),
    V2(SearchFileV2),
    V3(SearchFileV3),
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchBackup {
    format: String,
    schema_version: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    snapshots: Option<ImportedSearches>,
    #[serde(skip_serializing_if = "Option::is_none")]
    collections: Option<SearchCollections>,
    #[serde(skip_serializing_if = "Option::is_none")]
    groupings: Option<BTreeMap<Realm, SearchGrouping>>,
}

#[derive(Default)]
pub struct SearchBackupParts {
    pub snapshots: ImportedSearches,
    pub collections: SearchCollections,
    pub groupings: BTreeMap<Realm, SearchGrouping>,
}

impl SearchBackup {
    pub fn into_parts(self) -> Result<SearchBackupParts, String> {
        if self.format != BACKUP_FORMAT {
            return Err("Unsupported marketplace search backup".into());
        }
        let (collections, groupings) = match (
            self.schema_version,
            self.snapshots,
            self.collections,
            self.groupings,
        ) {
            (1, Some(snapshots), None, None) => {
                for (&realm, search) in &snapshots {
                    if !valid_backup_search(search, realm) {
                        return Err("Invalid saved marketplace search in backup".into());
                    }
                }
                return Ok(SearchBackupParts {
                    snapshots,
                    ..Default::default()
                });
            }
            (2, None, Some(collections), None) => (collections, BTreeMap::new()),
            (3, None, Some(collections), Some(groupings)) if !groupings.is_empty() => {
                (collections, groupings)
            }
            _ => return Err("Unsupported marketplace search backup".into()),
        };
        for (&realm, searches) in &collections {
            if (searches.is_empty() && !groupings.contains_key(&realm))
                || searches.len() > MAX_REALM_SEARCHES
                || searches.iter().enumerate().any(|(index, search)| {
                    !valid_backup_search(search, realm)
                        || searches[..index]
                            .iter()
                            .any(|prior| same_search(search, prior))
                })
            {
                return Err("Invalid saved marketplace search collection in backup".into());
            }
        }
        for (realm, grouping) in &groupings {
            let searches = collections
                .get(realm)
                .ok_or("Missing search folder collection in backup")?;
            if !grouping.has_metadata()
                || !grouping.valid()
                || !grouping
                    .memberships
                    .iter()
                    .all(|entry| searches.iter().any(|search| entry.matches(search)))
                || !grouping
                    .card_orders
                    .iter()
                    .all(|entry| searches.iter().any(|search| entry.key() == search.key()))
            {
                return Err("Invalid saved marketplace search folders in backup".into());
            }
        }
        Ok(SearchBackupParts {
            collections,
            groupings,
            ..Default::default()
        })
    }
}

fn valid_backup_search(search: &SavedSearch, realm: Realm) -> bool {
    search.valid_identity(realm)
        && (!search.has_conditions()
            || query(&search.body.to_string()).as_ref() == Some(&search.body))
}

fn same_reference(left: &SavedSearch, right: &SavedSearch) -> bool {
    left.league == right.league
        && (left.code() == right.code() || (left.has_conditions() && left.body == right.body))
}

fn same_search(left: &SavedSearch, right: &SavedSearch) -> bool {
    left.key() == right.key() || same_reference(left, right)
}

fn new_local_id() -> Result<String, getrandom::Error> {
    let mut random = [0u8; 16];
    getrandom::fill(&mut random)?;
    Ok(format!("{:032x}", u128::from_be_bytes(random)))
}

fn search_name(text: &str) -> Option<&str> {
    let text = text.trim();
    (!text.is_empty()
        && text.encode_utf16().count() <= MAX_NAME
        && !text.chars().any(char::is_control))
    .then_some(text)
}

fn search_note(text: &str) -> Option<&str> {
    let text = text.trim();
    (text.encode_utf16().count() <= MAX_NOTE
        && !text
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t')))
    .then_some(text)
}

fn search_key_arg(realm: Realm, args: &Value) -> Option<(&str, &str)> {
    if args["realm"].as_str() != Some(realm.profile()) {
        return None;
    }
    let league = args["league"]
        .as_str()
        .filter(|league| valid_league(league))?;
    let id = args["id"].as_str().filter(|id| valid_id(id, 8192))?;
    Some((league, id))
}

pub fn search_label(body: &Value) -> String {
    let criteria = &body["query"];
    criteria["name"]
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .or_else(|| criteria["type"].as_str())
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(80)
        .collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElectronSearch {
    #[serde(flatten)]
    reference: ElectronSearchReference,
    validity: String,
    #[serde(default)]
    folder_id: Value,
    #[serde(default)]
    sort_order: Value,
    #[serde(default)]
    name: Value,
    #[serde(default)]
    note: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ElectronSearchReference {
    realm: Realm,
    league_id: String,
    search_code: String,
    canonical_url: String,
    capture_source: String,
    query_snapshot: ElectronQuerySnapshot,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElectronQuerySnapshot {
    source: String,
    body: Value,
    captured_at: String,
}

impl ElectronSearchReference {
    /// Check the source and capture metadata. Callers validate the request body for their workflow.
    pub(crate) fn into_snapshot(
        self,
    ) -> Option<(Realm, chrono::DateTime<chrono::FixedOffset>, SavedSearch)> {
        if !matches!(
            self.capture_source.as_str(),
            "official-page" | "superpoe-query"
        ) || self.query_snapshot.source != self.capture_source
            || self.query_snapshot.body.is_null()
            || self.canonical_url.len() > 16_384
        {
            return None;
        }
        let (league, id) = Routes::new(self.realm, None).page(&self.canonical_url)?;
        if league != self.league_id || id != self.search_code {
            return None;
        }
        let captured_at =
            chrono::DateTime::parse_from_rfc3339(&self.query_snapshot.captured_at).ok()?;
        let search = SavedSearch {
            schema_version: 1,
            realm: self.realm.profile().into(),
            league,
            id,
            search_code: None,
            body: self.query_snapshot.body,
            name: None,
            note: None,
        };
        Some((self.realm, captured_at, search))
    }
}

struct ElectronSearchEntry {
    search: SavedSearch,
    folder_id: Option<String>,
    captured_at: chrono::DateTime<chrono::FixedOffset>,
    sort_order: u64,
}

impl ElectronSearch {
    fn into_entry(self) -> Option<(Realm, ElectronSearchEntry)> {
        if !matches!(
            self.validity.as_str(),
            "valid" | "unknown" | "needs-refresh"
        ) {
            return None;
        }
        let (realm, captured_at, mut search) = self.reference.into_snapshot()?;
        search.name = self.name.as_str().and_then(search_name).map(str::to_owned);
        search.note = self
            .note
            .as_str()
            .and_then(search_note)
            .filter(|text| !text.is_empty())
            .map(str::to_owned);
        Some((
            realm,
            ElectronSearchEntry {
                search: search.validated(realm).ok()?,
                folder_id: self
                    .folder_id
                    .as_str()
                    .filter(|id| valid_id(id, 160))
                    .map(str::to_owned),
                captured_at,
                sort_order: self.sort_order.as_u64().unwrap_or(u64::MAX),
            },
        ))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElectronSearchFolder {
    id: String,
    name: String,
    parent_id: Option<String>,
    #[serde(default)]
    sort_order: Value,
}

#[derive(Default)]
pub struct ElectronSearchRestore {
    collections: BTreeMap<Realm, Vec<ElectronSearchEntry>>,
    folders: Vec<ElectronSearchFolder>,
    input_searches: usize,
    input_folders: usize,
}

#[derive(Default)]
pub struct ElectronSearchMerge {
    pub added: usize,
    pub kept: usize,
    pub skipped: usize,
    pub added_folders: usize,
    pub skipped_folders: usize,
}

impl ElectronSearchRestore {
    pub fn prepare(entries: Vec<Value>, folders: Vec<Value>) -> Result<Self, String> {
        if entries.len() > 5_000 || folders.len() > 1_000 {
            return Err("The Electron search backup exceeds the supported size".into());
        }
        let mut source = Self {
            input_searches: entries.len(),
            input_folders: folders.len(),
            ..Self::default()
        };
        for (realm, entry) in entries.into_iter().filter_map(|entry| {
            serde_json::from_value::<ElectronSearch>(entry)
                .ok()?
                .into_entry()
        }) {
            source.collections.entry(realm).or_default().push(entry);
        }
        for entries in source.collections.values_mut() {
            // Keep the newest valid capture of each search, then restore the Electron card order.
            entries.sort_by_key(|entry| std::cmp::Reverse(entry.captured_at));
            let mut unique: Vec<ElectronSearchEntry> = Vec::new();
            for entry in std::mem::take(entries) {
                if !unique
                    .iter()
                    .any(|prior| same_search(&prior.search, &entry.search))
                {
                    if unique.len() == MAX_REALM_SEARCHES {
                        return Err(
                            "The saved marketplace search collection exceeds the realm limit"
                                .into(),
                        );
                    }
                    unique.push(entry);
                }
            }
            unique.sort_by_key(|entry| entry.sort_order);
            *entries = unique;
        }
        let mut seen = HashSet::new();
        source.folders = folders
            .into_iter()
            .filter(|folder| folder["collectionRoot"].is_null())
            .filter_map(|folder| serde_json::from_value::<ElectronSearchFolder>(folder).ok())
            .filter(|folder| {
                valid_id(&folder.id, 160)
                    && valid_folder_name(&folder.name)
                    && folder
                        .parent_id
                        .as_deref()
                        .is_none_or(|id| valid_id(id, 160))
                    && seen.insert(folder.id.clone())
            })
            .collect();
        source
            .folders
            .sort_by_key(|folder| folder.sort_order.as_u64().unwrap_or(u64::MAX));
        Ok(source)
    }

    fn merge_folders(
        &self,
        grouping: &mut SearchGrouping,
    ) -> Result<HashMap<&str, String>, String> {
        let mut children = HashMap::<Option<&str>, Vec<&ElectronSearchFolder>>::new();
        for folder in &self.folders {
            children
                .entry(folder.parent_id.as_deref())
                .or_default()
                .push(folder);
        }
        let mut destinations = HashMap::new();
        let mut parents = VecDeque::from([(None, None)]);
        while let Some((source_parent, parent_id)) = parents.pop_front() {
            // Walking from the root leaves cyclic or missing parent branches unfiled.
            for folder in children.remove(&source_parent).unwrap_or_default() {
                let hash = format!(
                    "{:x}",
                    Sha256::digest(format!("electron-search-folder:{}", folder.id))
                );
                let id = &hash[..32];
                let existing = grouping
                    .folders
                    .iter()
                    .find(|local| local.id == id)
                    .or_else(|| {
                        let name = folder.name.to_lowercase();
                        grouping.folders.iter().find(|local| {
                            local.parent_id == parent_id && local.name.to_lowercase() == name
                        })
                    });
                let destination = if let Some(local) = existing {
                    local.id.clone()
                } else {
                    if grouping.folders.len() == MAX_REALM_FOLDERS {
                        return Err(
                            "The saved marketplace search folders exceed the realm limit".into(),
                        );
                    }
                    grouping.folders.push(SearchFolder {
                        id: id.into(),
                        name: folder.name.clone(),
                        parent_id: parent_id.clone(),
                    });
                    id.into()
                };
                destinations.insert(folder.id.as_str(), destination.clone());
                parents.push_back((Some(folder.id.as_str()), Some(destination)));
            }
        }
        Ok(destinations)
    }
}

pub struct Routes {
    pub realm: Realm,
    origin: Url,
    prefix: String,
}

impl Routes {
    pub fn new(realm: Realm, smoke: Option<u16>) -> Self {
        let (origin, prefix) = match smoke {
            Some(port) => (
                format!("http://localhost:{port}/"),
                format!("/{}", realm.profile()),
            ),
            None => (format!("https://{}/", realm.host()), String::new()),
        };
        Self {
            realm,
            origin: Url::parse(&origin).expect("fixed market origin"),
            prefix,
        }
    }

    pub fn origin(&self) -> String {
        self.origin.origin().ascii_serialization()
    }

    pub fn trade_path(&self) -> String {
        format!("{}/trade2", self.prefix)
    }

    fn suffix(&self, value: &str) -> Option<String> {
        let url = Url::parse(value).ok()?;
        if url.origin() != self.origin.origin()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return None;
        }
        url.path().strip_prefix(&self.prefix).map(str::to_owned)
    }

    pub fn in_market(&self, value: &str) -> bool {
        if !self.prefix.is_empty() && value == format!("{}/start{}", self.origin(), self.prefix) {
            return true;
        }
        self.suffix(value)
            .is_some_and(|path| path == "/trade2" || path.starts_with("/trade2/"))
    }

    #[cfg(windows)]
    pub fn same_filter_form(&self, before: &str, rendered: &str, current: &str) -> bool {
        // The site encodes edits in the last path segment. A later history change
        // must not deliver the previous snapshot, even in the same league.
        rendered == current
            && self
                .page(before)
                .zip(self.page(current))
                .is_some_and(|((league, _), (next, _))| league == next)
    }

    pub fn request_league(&self, value: &str) -> Option<String> {
        let suffix = self.suffix(value)?;
        league_segment(suffix.strip_prefix("/api/trade2/search/poe2/")?)
    }

    pub fn page(&self, value: &str) -> Option<(String, String)> {
        let suffix = self.suffix(value)?;
        let (league, id) = suffix
            .strip_prefix("/trade2/search/poe2/")?
            .trim_end_matches('/')
            .split_once('/')?;
        Some((
            league_segment(league)?,
            valid_id(id, 8192).then_some(id.to_owned())?,
        ))
    }

    pub fn search_path(&self, league: &str) -> String {
        format!(
            "{}/api/trade2/search/poe2/{}",
            self.prefix,
            encode_league(league)
        )
    }

    pub fn fetch_prefix(&self) -> String {
        format!("{}/api/trade2/fetch/", self.prefix)
    }

    pub fn hideout_path(&self) -> String {
        format!("{}/api/trade2/whisper", self.prefix)
    }

    pub fn live_prefix(&self, league: &str) -> String {
        format!(
            "{}/api/trade2/live/poe2/{}/",
            self.prefix,
            encode_league(league)
        )
    }

    pub fn reference_path(&self, resource: &str) -> String {
        format!("{}/api/trade2/data/{resource}", self.prefix)
    }

    pub fn result_url(&self, league: &str, id: &str) -> Url {
        let mut url = self.origin.clone();
        url.set_path(&format!(
            "{}/trade2/search/poe2/{}/{id}",
            self.prefix,
            encode_league(league)
        ));
        url
    }
}

fn encode_league(league: &str) -> String {
    // A path uses %20 for spaces; literal '+' was already encoded as %2B.
    url::form_urlencoded::byte_serialize(league.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}

fn league_segment(path: &str) -> Option<String> {
    // URL form parsing decodes a percent-encoded path segment; '+' is literal in paths.
    let escaped = path
        .replace('+', "%2B")
        .replace('&', "%26")
        .replace('=', "%3D");
    let wrapped = format!("league={escaped}");
    let (_, league) = url::form_urlencoded::parse(wrapped.as_bytes()).next()?;
    valid_league(&league).then(|| league.into_owned())
}

pub fn query(raw: &str) -> Option<Value> {
    if raw.len() > MAX_QUERY_BYTES {
        return None;
    }
    let mut body: Value = serde_json::from_str(raw).ok()?;
    let root = body.as_object_mut()?;
    if !root.get("query").is_some_and(Value::is_object) {
        return None;
    }
    root.retain(|key, _| matches!(key.as_str(), "query" | "sort"));
    fn sanitize(value: &mut Value, budget: &mut usize, depth: u8) -> Option<()> {
        *budget = budget.checked_sub(1)?;
        if depth > 16 {
            return None;
        }
        match value {
            Value::Object(fields) => {
                fields.retain(|key, _| {
                    !key.is_empty()
                        && key.len() <= 128
                        && !matches!(
                            key.to_ascii_lowercase().as_str(),
                            "cookie"
                                | "cookies"
                                | "authorization"
                                | "header"
                                | "headers"
                                | "password"
                                | "token"
                                | "csrf"
                                | "session"
                                | "poesessid"
                                | "sessionid"
                                | "session_id"
                                | "logintoken"
                                | "login_token"
                                | "accesstoken"
                                | "access_token"
                                | "refreshtoken"
                                | "refresh_token"
                                | "__proto__"
                                | "constructor"
                                | "prototype"
                        )
                });
                for child in fields.values_mut() {
                    sanitize(child, budget, depth + 1)?;
                }
            }
            Value::Array(items) => {
                for child in items {
                    sanitize(child, budget, depth + 1)?;
                }
            }
            _ => {}
        }
        Some(())
    }
    sanitize(&mut body, &mut 20_000, 0)?;
    Some(body)
}

pub struct SearchStore {
    root: PathBuf,
    profile: Option<Arc<Profile>>,
    pub(crate) writer: Mutex<()>,
}

impl SearchStore {
    pub fn new(path: PathBuf) -> Self {
        Self {
            root: path,
            profile: None,
            writer: Mutex::new(()),
        }
    }

    pub fn with_profile(path: PathBuf, profile: Arc<Profile>) -> Self {
        Self {
            profile: Some(profile),
            ..Self::new(path)
        }
    }
    fn path(&self, realm: Realm) -> PathBuf {
        self.root.join(format!("{}.json", realm.profile()))
    }
    pub fn save(&self, search: &SavedSearch, realm: Realm) -> Result<(), ()> {
        let mut search = search.clone().validated(realm)?;
        let _guard = self.writer.lock().map_err(|_| ())?;
        let state = self
            .profile
            .as_ref()
            .map(|profile| profile.read())
            .transpose()
            .map_err(|_| ())?;
        let (mut local, imported) = self.search_sources(state.as_ref(), realm)?;
        let duplicates = local
            .searches
            .iter()
            .chain(imported.iter())
            .filter(|prior| same_reference(&search, prior));
        if !search.has_conditions() && duplicates.clone().next().is_some() {
            return Ok(());
        }
        let previous = duplicates
            .clone()
            .find(|prior| {
                prior.search_code.is_some() || prior.name.is_some() || prior.note.is_some()
            })
            .map(|prior| (prior.id.clone(), prior.name.clone(), prior.note.clone()));
        let folder = duplicates
            .clone()
            .find_map(|prior| local.grouping.folder(prior))
            .map(str::to_owned);
        let sort_order = duplicates
            .clone()
            .filter(|prior| local.grouping.folder(prior) == folder.as_deref())
            .find_map(|prior| local.grouping.sort_order(prior));
        local
            .grouping
            .memberships
            .retain(|entry| !duplicates.clone().any(|prior| entry.matches(prior)));
        local
            .grouping
            .card_orders
            .retain(|entry| !duplicates.clone().any(|prior| entry.key() == prior.key()));
        local
            .searches
            .retain(|prior| !same_reference(&search, prior));
        if let Some((stable_id, name, note)) = previous {
            let code = search.code();
            search.search_code = (code != stable_id).then(|| code.to_owned());
            search.id = stable_id;
            search.name = name;
            search.note = note;
        } else {
            let id_in_use = |id: &str| {
                local.searches.iter().chain(&imported).any(|prior| {
                    prior.key() == (search.league.as_str(), id) && !same_reference(&search, prior)
                })
            };
            // After a replacement, the old code can still be the record ID. Saving
            // that official result again must create a separate card in this realm.
            if id_in_use(&search.id) {
                let id = new_local_id().map_err(|_| ())?;
                if id_in_use(&id) {
                    return Err(());
                }
                search.search_code = Some(search.code().to_owned());
                search.id = id;
            }
        }
        local.grouping.assign(&search, folder);
        if let Some(sort_order) = sort_order {
            local.grouping.card_orders.push(SearchCardOrder {
                league: search.league.clone(),
                search_id: search.id.clone(),
                sort_order,
            });
        }
        local.searches.insert(0, search);
        let extra = imported
            .iter()
            .filter(|entry| !local.searches.iter().any(|prior| same_search(entry, prior)))
            .count();
        if local.searches.len() + extra > MAX_REALM_SEARCHES {
            return Err(());
        }
        self.write_file(realm, local)
    }

    fn write_file(&self, realm: Realm, local: LocalSearches) -> Result<(), ()> {
        let bytes = if local.uses_folder_schema || local.grouping.has_metadata() {
            if !local.grouping.valid() {
                return Err(());
            }
            let stored_in_profile = local.stored_in_profile;
            let file = local.into_folder_file(realm);
            if stored_in_profile {
                return self
                    .profile
                    .as_ref()
                    .ok_or(())?
                    .update(|state| {
                        state.market_search_files.insert(realm, file);
                        Ok(())
                    })
                    .map_err(|_| ());
            }
            serde_json::to_vec(&file)
        } else if local.searches.len() == 1 {
            serde_json::to_vec(&local.searches[0])
        } else {
            serde_json::to_vec(&SearchFileV2 {
                schema_version: 2,
                searches: local.searches,
            })
        }
        .map_err(|_| ())?;
        if bytes.len() as u64 > MAX_SEARCH_FILE_BYTES {
            return Err(());
        }
        let path = self.path(realm);
        if std::fs::read(&path).ok().as_deref() != Some(&bytes) {
            library::write_atomic(&path, &bytes).map_err(|_| ())?;
        }
        Ok(())
    }
    pub fn read(&self, realm: Realm) -> Result<SavedSearch, ()> {
        self.read_optional(realm)?.ok_or(())
    }

    fn read_file(&self, realm: Realm) -> Result<LocalSearches, ()> {
        let path = self.path(realm);
        if !path.try_exists().map_err(|_| ())? {
            return Ok(LocalSearches::default());
        }
        let content = library::read_text(&path, MAX_SEARCH_FILE_BYTES).map_err(|_| ())?;
        let searches = match serde_json::from_str(&content).map_err(|_| ())? {
            SearchFile::V1(search) => vec![search],
            SearchFile::V2(file) if file.schema_version == 2 && !file.searches.is_empty() => {
                file.searches
            }
            SearchFile::V3(file) => return Self::validate_folder_file(file, realm, false),
            _ => return Err(()),
        };
        Ok(LocalSearches {
            searches: Self::validate_collection(searches, realm)?,
            ..Default::default()
        })
    }

    fn validate_folder_file(
        file: SearchFileV3,
        realm: Realm,
        stored_in_profile: bool,
    ) -> Result<LocalSearches, ()> {
        if file.schema_version != 3 || file.realm != realm || !file.grouping.valid() {
            return Err(());
        }
        Ok(LocalSearches {
            searches: Self::validate_collection(file.searches, realm)?,
            grouping: file.grouping,
            uses_folder_schema: true,
            stored_in_profile,
        })
    }

    fn validate_collection(
        searches: Vec<SavedSearch>,
        realm: Realm,
    ) -> Result<Vec<SavedSearch>, ()> {
        if searches.len() > MAX_REALM_SEARCHES {
            return Err(());
        }
        let mut validated = Vec::with_capacity(searches.len());
        for search in searches {
            let search = search.validated(realm)?;
            if validated.iter().any(|prior| same_search(&search, prior)) {
                return Err(());
            }
            validated.push(search);
        }
        Ok(validated)
    }

    fn local_with_grouping(
        &self,
        state: Option<&ProfileState>,
        realm: Realm,
    ) -> Result<LocalSearches, ()> {
        if let Some(file) = state.and_then(|state| state.market_search_files.get(&realm)) {
            return Self::validate_folder_file(file.clone(), realm, true);
        }
        let mut local = self.read_file(realm)?;
        // A local v3 file supersedes the restored tree, even after all folders are deleted.
        if !local.uses_folder_schema
            && let Some(grouping) =
                state.and_then(|state| state.imported_market_search_groupings.get(&realm))
        {
            if !grouping.valid() {
                return Err(());
            }
            local.grouping = grouping.clone();
            local.uses_folder_schema = true;
        }
        Ok(local)
    }

    fn editable_file(&self, realm: Realm) -> Result<LocalSearches, String> {
        let state = self
            .profile
            .as_ref()
            .map(|profile| profile.read())
            .transpose()?;
        self.local_with_grouping(state.as_ref(), realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    fn search_sources(
        &self,
        state: Option<&ProfileState>,
        realm: Realm,
    ) -> Result<(LocalSearches, Vec<SavedSearch>), ()> {
        let mut local = self.local_with_grouping(state, realm)?;
        if local.searches.is_empty()
            && let Some(search) = state.and_then(|state| state.imported_market_searches.get(&realm))
        {
            local.searches.push(search.clone().validated(realm)?);
        }
        let imported = state
            .and_then(|state| state.imported_market_search_collections.get(&realm))
            .cloned()
            .unwrap_or_default();
        Ok((local, Self::validate_collection(imported, realm)?))
    }

    fn merged_collection(
        &self,
        state: Option<&ProfileState>,
        realm: Realm,
    ) -> Result<LocalSearches, ()> {
        let (mut local, imported) = self.search_sources(state, realm)?;
        for search in imported {
            if !local
                .searches
                .iter()
                .any(|prior| same_search(&search, prior))
            {
                local.searches.push(search);
            }
        }
        if local.searches.len() > MAX_REALM_SEARCHES {
            return Err(());
        }
        Ok(local)
    }

    pub(crate) fn collection(
        &self,
        state: Option<&ProfileState>,
        realm: Realm,
    ) -> Result<Vec<SavedSearch>, ()> {
        Ok(self.merged_collection(state, realm)?.searches)
    }

    pub(crate) fn read_collection(&self, realm: Realm) -> Result<Vec<SavedSearch>, ()> {
        let state = self
            .profile
            .as_ref()
            .map(|profile| profile.read())
            .transpose()
            .map_err(|_| ())?;
        self.collection(state.as_ref(), realm)
    }

    pub fn read_optional(&self, realm: Realm) -> Result<Option<SavedSearch>, ()> {
        Ok(self.read_collection(realm)?.into_iter().next())
    }

    pub fn select(&self, realm: Realm, args: &Value) -> Result<SavedSearch, ()> {
        if args.is_null() {
            return self.read(realm);
        }
        let key = search_key_arg(realm, args).ok_or(())?;
        self.read_collection(realm)?
            .into_iter()
            .find(|search| search.key() == key)
            .ok_or(())
    }

    fn change_search(
        &self,
        realm: Realm,
        args: &Value,
        kind: SearchChange,
        change: impl FnOnce(&mut LocalSearches, usize) -> Result<bool, &'static str>,
    ) -> Result<(), String> {
        let key = search_key_arg(realm, args).ok_or(SEARCH_CHANGED)?;
        let revision = args["revision"].as_str().ok_or(SEARCH_CHANGED)?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let state = self
            .profile
            .as_ref()
            .map(|profile| profile.read())
            .transpose()?;
        let mut local = self
            .merged_collection(state.as_ref(), realm)
            .map_err(|_| SEARCH_READ_ERROR)?;
        let index = local
            .searches
            .iter()
            .position(|search| search.key() == key)
            .ok_or(SEARCH_CHANGED)?;
        if local.searches[index].revision() != revision {
            return Err(SEARCH_CHANGED.into());
        }
        local.grouping.retain_cards(&local.searches);
        let prior =
            (!matches!(kind, SearchChange::Metadata)).then(|| local.searches[index].clone());
        if change(&mut local, index)? {
            if let Some(profile) = &self.profile {
                profile.update(|state| {
                    if let Some(prior) = &prior {
                        let updated =
                            matches!(kind, SearchChange::Replace).then(|| &local.searches[index]);
                        crate::live_targets::saved_search_changed(
                            state,
                            &self.root.join("live-targets"),
                            realm,
                            prior,
                            updated,
                        );
                    }
                    local.store_collection(state, realm);
                    Ok(())
                })?;
            } else {
                local.uses_folder_schema = true;
                self.write_file(realm, local)
                    .map_err(|_| "Could not save the marketplace search change.")?;
            }
        }
        Ok(())
    }

    fn edit_search(&self, realm: Realm, args: &Value) -> Result<(), String> {
        let name = args["name"]
            .as_str()
            .and_then(search_name)
            .ok_or("Enter a search name of up to 160 characters.")?;
        let note = args["note"]
            .as_str()
            .and_then(search_note)
            .ok_or("Enter a note of up to 4,000 characters.")?;
        let note = (!note.is_empty()).then_some(note);
        self.change_search(realm, args, SearchChange::Metadata, |local, index| {
            let search = &mut local.searches[index];
            if search.name.as_deref() == Some(name) && search.note.as_deref() == note {
                return Ok(false);
            }
            search.name = Some(name.to_owned());
            search.note = note.map(str::to_owned);
            Ok(true)
        })
    }

    fn delete_search(&self, realm: Realm, args: &Value) -> Result<(), String> {
        self.change_search(realm, args, SearchChange::Delete, |local, index| {
            let search = local.searches.remove(index);
            local.grouping.assign(&search, None);
            local
                .grouping
                .card_orders
                .retain(|entry| entry.key() != search.key());
            Ok(true)
        })
    }

    fn replace_search(
        &self,
        realm: Realm,
        args: &Value,
        current: &SavedSearch,
    ) -> Result<(), String> {
        let mut replacement = current
            .clone()
            .validated(realm)
            .map_err(|_| "Invalid current marketplace search.")?;
        self.change_search(realm, args, SearchChange::Replace, |local, index| {
            let prior = &local.searches[index];
            if prior.league == replacement.league
                && prior.code() == replacement.code()
                && prior.body == replacement.body
            {
                return Ok(false);
            }
            let code = replacement.code();
            replacement.search_code = (code != prior.id).then(|| code.to_owned());
            replacement.id.clone_from(&prior.id);
            replacement.name = prior.name.clone().or_else(|| {
                let label = search_label(&prior.body);
                search_name(&label).map(str::to_owned)
            });
            replacement.note.clone_from(&prior.note);
            if local
                .searches
                .iter()
                .enumerate()
                .any(|(other, search)| other != index && same_search(&replacement, search))
            {
                return Err("This search is already saved in this realm.");
            }
            for entry in local
                .grouping
                .memberships
                .iter_mut()
                .filter(|entry| entry.matches(prior))
            {
                entry.league.clone_from(&replacement.league);
            }
            for entry in local
                .grouping
                .card_orders
                .iter_mut()
                .filter(|entry| entry.key() == prior.key())
            {
                entry.league.clone_from(&replacement.league);
            }
            local.searches[index] = replacement;
            Ok(true)
        })
    }

    pub fn save_current_page(
        &self,
        realm: Realm,
        league: &str,
        id: &str,
        captured: Option<&SavedSearch>,
        replacement: Option<&Value>,
    ) -> Result<&'static str, &'static str> {
        if let Some(target) = replacement {
            let fallback;
            let search = match captured {
                Some(search) => search,
                None => {
                    fallback = SavedSearch::code_only(realm, league.to_owned(), id.to_owned());
                    &fallback
                }
            };
            self.replace_search(realm, target, search)
                .map_err(|_| "replace-search-failed")?;
            return Ok(if search.has_conditions() {
                "search-replaced"
            } else {
                "search-replaced-code-only"
            });
        }
        let search = captured.ok_or("search-conditions-unavailable")?;
        self.save(search, realm).map_err(|_| "save-search-failed")?;
        Ok("search-saved")
    }

    pub fn refresh_code(&self, realm: Realm, expected: &SavedSearch, id: &str) -> Result<(), ()> {
        if !expected.valid_identity(realm) || !expected.has_conditions() || !valid_id(id, 8192) {
            return Err(());
        }
        let _guard = self.writer.lock().map_err(|_| ())?;
        let state = self
            .profile
            .as_ref()
            .map(|profile| profile.read())
            .transpose()
            .map_err(|_| ())?;
        let mut local = self.merged_collection(state.as_ref(), realm)?;
        let index = local
            .searches
            .iter()
            .position(|search| search == expected)
            .ok_or(())?;
        if id == expected.code() {
            return Ok(());
        }
        if local.searches.iter().enumerate().any(|(other, search)| {
            other != index && search.league == expected.league && search.code() == id
        }) {
            return Err(());
        }
        // Keep the record ID stable, so folder membership and imported-record deduplication survive a refresh.
        local.searches[index].search_code = Some(id.to_owned());
        self.write_file(realm, local)
    }

    pub fn replay_result<'a>(
        &self,
        realm: Realm,
        search: &SavedSearch,
        refresh: bool,
        value: &'a Value,
    ) -> Result<(&'a str, &'static str), &'static str> {
        let status = match value["state"].as_str() {
            Some("restore-page") => return Err("restore-page"),
            Some("restore-fetch-failed") => return Err("restore-fetch-failed"),
            Some("restored") => "restored",
            Some("restored-empty") => "restored-empty",
            _ => return Err("restore-search-failed"),
        };
        let id = value["id"]
            .as_str()
            .filter(|id| valid_id(id, 8192))
            .ok_or("restore-search-failed")?;
        if refresh {
            self.refresh_code(realm, search, id)
                .map_err(|_| "refresh-search-code-failed")?;
            return Ok((id, "search-code-refreshed"));
        }
        Ok((id, status))
    }

    pub fn summaries(&self, realm: Realm) -> Result<Value, ()> {
        let state = self
            .profile
            .as_ref()
            .map(|profile| profile.read())
            .transpose()
            .map_err(|_| ())?;
        let collection = self.merged_collection(state.as_ref(), realm)?;
        let summaries = collection.searches.iter()
            .map(|search| {
                let label = search_label(&search.body);
                json!({ "id": search.id, "searchCode": search.code(), "league": search.league, "label": label,
                    "name": search.name, "note": search.note, "revision": search.revision(),
                    "folderId": collection.grouping.folder(search), "hasConditions": search.has_conditions(),
                    "sortOrder": collection.grouping.sort_order(search) })
            })
            .collect::<Vec<_>>();
        Ok(json!({ "realm": realm, "searches": summaries, "folders": collection.grouping.folders }))
    }

    fn create_folder(&self, realm: Realm, args: &Value) -> Result<Value, String> {
        let name = folder_name_arg(args)?;
        const MISSING: &str = "Choose a parent search folder in this realm.";
        let parent_id = match args.get("parentId") {
            None | Some(Value::Null) => None,
            Some(Value::String(parent)) => Some(parent),
            _ => return Err(MISSING.into()),
        };
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let mut local = self.editable_file(realm)?;
        if parent_id.is_some_and(|id| !local.grouping.folders.iter().any(|folder| &folder.id == id))
        {
            return Err(MISSING.into());
        }
        local
            .grouping
            .require_unique_name(name, parent_id.map(String::as_str), None)?;
        if local.grouping.folders.len() >= MAX_REALM_FOLDERS {
            return Err("This realm has 32 search folders.".into());
        }
        let id = new_local_id().map_err(|error| error.to_string())?;
        local.grouping.folders.push(SearchFolder {
            id,
            name: name.into(),
            parent_id: parent_id.cloned(),
        });
        self.write_file(realm, local)
            .map_err(|_| "Could not save the search folder.")?;
        self.summaries(realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    fn rename_folder(&self, realm: Realm, args: &Value) -> Result<Value, String> {
        const MISSING: &str = "Choose a search folder in this realm.";
        let id = args["folderId"].as_str().ok_or(MISSING)?;
        let name = folder_name_arg(args)?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let mut local = self.editable_file(realm)?;
        let index = local
            .grouping
            .folders
            .iter()
            .position(|folder| folder.id == id)
            .ok_or(MISSING)?;
        if local.grouping.folders[index].name != name {
            let parent = local.grouping.folders[index].parent_id.as_deref();
            local.grouping.require_unique_name(name, parent, Some(id))?;
            local.grouping.folders[index].name = name.into();
            self.write_file(realm, local)
                .map_err(|_| "Could not rename the search folder.")?;
        }
        self.summaries(realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    fn delete_folder(&self, realm: Realm, args: &Value) -> Result<Value, String> {
        const MISSING: &str = "Choose a search folder in this realm.";
        let id = args["folderId"].as_str().ok_or(MISSING)?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let mut local = self.editable_file(realm)?;
        let index = local
            .grouping
            .folders
            .iter()
            .position(|folder| folder.id == id)
            .ok_or(MISSING)?;
        let removed = local.grouping.folders.remove(index);
        let mut sibling_names = local
            .grouping
            .folders
            .iter()
            .filter(|folder| folder.parent_id == removed.parent_id)
            .map(|folder| folder.name.to_lowercase())
            .collect::<HashSet<_>>();
        for folder in &mut local.grouping.folders {
            if folder.parent_id.as_deref() == Some(id) {
                if !sibling_names.insert(folder.name.to_lowercase()) {
                    return Err(
                        "Rename conflicting child search folders before deleting this folder."
                            .into(),
                    );
                }
                folder.parent_id.clone_from(&removed.parent_id);
            }
        }
        // No membership means unfiled. The saved searches and their order are left as-is.
        local.grouping.card_orders.retain(|order| {
            !local.grouping.memberships.iter().any(|entry| {
                entry.folder_id == id
                    && (entry.league.as_str(), entry.search_id.as_str()) == order.key()
            })
        });
        local
            .grouping
            .memberships
            .retain(|entry| entry.folder_id != id);
        self.write_file(realm, local)
            .map_err(|_| "Could not delete the search folder.")?;
        self.summaries(realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    fn move_folder(&self, realm: Realm, args: &Value) -> Result<Value, String> {
        let id = args["folderId"]
            .as_str()
            .ok_or("Choose a search folder in this realm.")?;
        const DESTINATION: &str = "Choose a destination in this realm.";
        let parent_id = match args.get("parentId") {
            Some(Value::Null) => None,
            Some(Value::String(parent)) => Some(parent.as_str()),
            _ => return Err(DESTINATION.into()),
        };
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let mut local = self.editable_file(realm)?;
        let folders = &local.grouping.folders;
        let index = folders
            .iter()
            .position(|folder| folder.id == id)
            .ok_or("Choose a search folder in this realm.")?;
        if folders[index].parent_id.as_deref() != parent_id {
            // read_file has already validated that parent links terminate at the root.
            let mut ancestor = parent_id;
            while let Some(current) = ancestor {
                if current == id {
                    return Err("A search folder cannot move into itself or a descendant.".into());
                }
                let folder = folders
                    .iter()
                    .find(|folder| folder.id == current)
                    .ok_or(DESTINATION)?;
                ancestor = folder.parent_id.as_deref();
            }
            local
                .grouping
                .require_unique_name(&folders[index].name, parent_id, Some(id))?;
            local.grouping.folders[index].parent_id = parent_id.map(str::to_owned);
            self.write_file(realm, local)
                .map_err(|_| "Could not move the search folder.")?;
        }
        self.summaries(realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    fn reorder_folders(&self, realm: Realm, args: &Value) -> Result<Value, String> {
        const PARENT: &str = "Choose a parent search folder in this realm.";
        let parent = match args.get("parentId") {
            Some(Value::Null) => None,
            Some(Value::String(id)) => Some(id.as_str()),
            _ => return Err(PARENT.into()),
        };
        let before = search_folder_order_ids(args, "beforeIds")?;
        let ordered = search_folder_order_ids(args, "orderedIds")?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let mut local = self.editable_file(realm)?;
        let folders = &mut local.grouping.folders;
        if parent.is_some_and(|id| !folders.iter().any(|folder| folder.id == id)) {
            return Err(PARENT.into());
        }
        let siblings = folders
            .iter()
            .enumerate()
            .filter(|(_, folder)| folder.parent_id.as_deref() == parent);
        let current = || siblings.clone().map(|(_, folder)| folder.id.as_str());
        // Retrying the same request after a successful write needs no second write.
        if !current().eq(ordered.iter().copied()) {
            if !current().eq(before.iter().copied()) {
                return Err(
                    "The sibling search folders changed before the order was saved.".into(),
                );
            }
            let mut by_id: HashMap<_, _> = siblings
                .clone()
                .map(|(_, folder)| (folder.id.as_str(), folder))
                .collect();
            const IDS: &str = "Search folder order must contain each sibling exactly once.";
            let reordered = ordered
                .into_iter()
                .map(|id| by_id.remove(id).cloned().ok_or(IDS))
                .collect::<Result<Vec<_>, _>>()?;
            if !by_id.is_empty() {
                return Err(IDS.into());
            }
            let slots: Vec<_> = siblings.map(|(index, _)| index).collect();
            // Only sibling slots change. Other folders and all memberships keep their positions.
            for (index, folder) in slots.into_iter().zip(reordered) {
                folders[index] = folder;
            }
            self.write_file(realm, local)
                .map_err(|_| "Could not save the search folder order.")?;
        }
        self.summaries(realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    fn move_search(&self, realm: Realm, args: &Value) -> Result<Value, String> {
        let folder = match args.get("folderId") {
            Some(Value::Null) => None,
            Some(Value::String(id)) => Some(id),
            _ => return Err("Choose a search folder in this realm.".into()),
        };
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let search = self
            .select(realm, args)
            .map_err(|_| "Could not find the saved search in this realm.")?;
        let mut local = self.editable_file(realm)?;
        if folder.is_some_and(|id| !local.grouping.folders.iter().any(|folder| &folder.id == id)) {
            return Err("Choose a search folder in this realm.".into());
        }
        if local.grouping.folder(&search) != folder.map(String::as_str) {
            local
                .grouping
                .card_orders
                .retain(|entry| entry.key() != search.key());
            local.grouping.assign(&search, folder.cloned());
            self.write_file(realm, local)
                .map_err(|_| "Could not move the saved search.")?;
        }
        self.summaries(realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    fn reorder_searches(&self, realm: Realm, args: &Value) -> Result<Value, String> {
        const FOLDER: &str = "Choose a search folder in this realm.";
        let folder = match args.get("folderId") {
            Some(Value::Null) => None,
            Some(Value::String(id)) => Some(id.as_str()),
            _ => return Err(FOLDER.into()),
        };
        let before = search_card_order_ids(args, "beforeIds")?;
        let ordered = search_card_order_ids(args, "orderedIds")?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let state = self
            .profile
            .as_ref()
            .map(|profile| profile.read())
            .transpose()?;
        let collection = self
            .merged_collection(state.as_ref(), realm)
            .map_err(|_| "Could not read this realm's saved searches.")?;
        if folder.is_some_and(|id| {
            !collection
                .grouping
                .folders
                .iter()
                .any(|entry| entry.id == id)
        }) {
            return Err(FOLDER.into());
        }
        let mut cards: Vec<_> = collection
            .searches
            .iter()
            .filter(|search| collection.grouping.folder(search) == folder)
            .collect();
        // Old files and newly added cards use the save order as their fallback.
        cards.sort_by_key(|search| collection.grouping.sort_order(search).unwrap_or(u8::MAX));
        let current = || cards.iter().map(|search| search.key());
        if !current().eq(ordered.iter().copied()) {
            if !current().eq(before.iter().copied()) {
                return Err("The saved searches changed before the order was saved.".into());
            }
            let keys: HashSet<_> = current().collect();
            if ordered.len() != keys.len()
                || ordered.iter().copied().collect::<HashSet<_>>() != keys
            {
                return Err("Include each saved search in this folder exactly once.".into());
            }
            let mut local = self
                .local_with_grouping(state.as_ref(), realm)
                .map_err(|_| "Could not read this realm's saved searches.")?;
            local
                .grouping
                .card_orders
                .retain(|entry| !keys.contains(&entry.key()));
            local
                .grouping
                .card_orders
                .extend(
                    ordered
                        .into_iter()
                        .enumerate()
                        .map(|(index, (league, search_id))| SearchCardOrder {
                            league: league.into(),
                            search_id: search_id.into(),
                            sort_order: index as u8,
                        }),
                );
            self.write_file(realm, local)
                .map_err(|_| "Could not save the search order.")?;
        }
        self.summaries(realm)
            .map_err(|_| "Could not read this realm's saved searches.".into())
    }

    pub fn backup(&self, state: &ProfileState) -> Result<Option<SearchBackup>, String> {
        let mut collections = SearchCollections::new();
        let mut groupings = BTreeMap::new();
        for realm in [Realm::Cn, Realm::Global] {
            let LocalSearches {
                searches,
                mut grouping,
                ..
            } = self
                .merged_collection(Some(state), realm)
                .map_err(|_| "Could not read the saved marketplace search")?;
            grouping.retain_cards(&searches);
            if grouping.has_metadata() {
                groupings.insert(realm, grouping);
            }
            if !searches.is_empty() || groupings.contains_key(&realm) {
                collections.insert(realm, searches);
            }
        }
        if collections.is_empty() {
            return Ok(None);
        }
        let backup = if !groupings.is_empty() {
            SearchBackup {
                format: BACKUP_FORMAT.into(),
                schema_version: 3,
                snapshots: None,
                collections: Some(collections),
                groupings: Some(groupings),
            }
        } else if collections.values().any(|searches| searches.len() > 1) {
            SearchBackup {
                format: BACKUP_FORMAT.into(),
                schema_version: 2,
                snapshots: None,
                collections: Some(collections),
                groupings: None,
            }
        } else {
            let snapshots = collections
                .into_iter()
                .filter_map(|(realm, searches)| {
                    searches.into_iter().next().map(|search| (realm, search))
                })
                .collect();
            SearchBackup {
                format: BACKUP_FORMAT.into(),
                schema_version: 1,
                snapshots: Some(snapshots),
                collections: None,
                groupings: None,
            }
        };
        Ok(Some(backup))
    }

    // The restore caller holds writer through the profile transaction; a manual capture takes precedence.
    pub fn merge_imported(
        &self,
        state: &mut ProfileState,
        incoming: ImportedSearches,
    ) -> Result<(usize, usize), String> {
        let count = incoming.len();
        let mut added = 0;
        for (realm, search) in incoming {
            if !state.imported_market_searches.contains_key(&realm)
                && !state
                    .imported_market_search_collections
                    .contains_key(&realm)
                && self
                    .local_with_grouping(Some(state), realm)
                    .is_ok_and(|local| local.searches.is_empty())
            {
                state.imported_market_searches.insert(realm, search);
                added += 1;
            }
        }
        Ok((added, count - added))
    }

    pub fn merge_collections(
        &self,
        state: &mut ProfileState,
        collections: SearchCollections,
        mut groupings: BTreeMap<Realm, SearchGrouping>,
    ) -> Result<(usize, usize, usize, usize), String> {
        let mut added = 0;
        let mut kept = 0;
        let mut added_folders = 0;
        let mut skipped_folders = 0;
        for (realm, searches) in collections {
            let mut current = self
                .merged_collection(Some(state), realm)
                .map_err(|_| "Could not read the saved marketplace searches")?;
            let mut grouping = groupings.remove(&realm);
            if current.uses_folder_schema
                && let Some(skipped) = grouping.take()
            {
                skipped_folders += skipped.folders.len();
            }
            for search in searches {
                if current
                    .searches
                    .iter()
                    .any(|entry| same_search(entry, &search))
                {
                    // Conflicting searches keep their existing classification, including Unfiled.
                    if let Some(grouping) = &mut grouping {
                        grouping.memberships.retain(|entry| !entry.matches(&search));
                        grouping
                            .card_orders
                            .retain(|entry| entry.key() != search.key());
                    }
                    kept += 1;
                    continue;
                }
                if current.searches.len() == MAX_REALM_SEARCHES {
                    return Err(
                        "The saved marketplace search collection exceeds the realm limit".into(),
                    );
                }
                current.searches.push(search.clone());
                state
                    .imported_market_search_collections
                    .entry(realm)
                    .or_default()
                    .push(search);
                added += 1;
            }
            if let Some(grouping) = grouping.filter(SearchGrouping::has_metadata) {
                added_folders += grouping.folders.len();
                state
                    .imported_market_search_groupings
                    .insert(realm, grouping);
            }
        }
        Ok((added, kept, added_folders, skipped_folders))
    }

    pub fn merge_electron(
        &self,
        state: &mut ProfileState,
        mut source: ElectronSearchRestore,
    ) -> Result<ElectronSearchMerge, String> {
        let mut counts = ElectronSearchMerge::default();
        let mut collections = std::mem::take(&mut source.collections);
        for realm in [Realm::Cn, Realm::Global] {
            let entries = collections.remove(&realm).unwrap_or_default();
            if entries.is_empty() && source.folders.is_empty() {
                continue;
            }
            let mut current = self
                .merged_collection(Some(state), realm)
                .map_err(|_| "Could not read the saved marketplace searches")?;
            let previous_searches = current.searches.len();
            let previous_folders = current.grouping.folders.len();
            let folders = source.merge_folders(&mut current.grouping)?;
            let added_folders = current.grouping.folders.len() - previous_folders;
            let mut grouping_changed = added_folders > 0;
            for entry in entries {
                if current
                    .searches
                    .iter()
                    .any(|local| same_search(local, &entry.search))
                {
                    counts.kept += 1;
                    continue;
                }
                if current.searches.len() == MAX_REALM_SEARCHES {
                    return Err(
                        "The saved marketplace search collection exceeds the realm limit".into(),
                    );
                }
                let folder = entry
                    .folder_id
                    .as_deref()
                    .and_then(|id| folders.get(id))
                    .cloned();
                grouping_changed |= folder.is_some()
                    || current.grouping.folder(&entry.search).is_some()
                    || current.grouping.sort_order(&entry.search).is_some();
                current
                    .grouping
                    .card_orders
                    .retain(|order| order.key() != entry.search.key());
                current.grouping.assign(&entry.search, folder);
                current.searches.push(entry.search);
            }
            let added = current.searches.len() - previous_searches;
            counts.added += added;
            counts.added_folders += added_folders;
            if grouping_changed {
                // Commit the merged realm with the backup. The original search file is left alone;
                // subsequent saves and folder edits use the same profile-backed realm.
                if !current.grouping.valid() {
                    return Err("Invalid saved marketplace search folders in backup".into());
                }
                current.store_collection(state, realm);
            } else if added > 0 {
                state
                    .imported_market_search_collections
                    .entry(realm)
                    .or_default()
                    .extend(current.searches.into_iter().skip(previous_searches));
            }
        }
        counts.skipped = source.input_searches - counts.added - counts.kept;
        counts.skipped_folders = source.input_folders * 2 - counts.added_folders;
        Ok(counts)
    }
}

pub fn bind_search_library(host: &nsh_engine::HostChannel, searches: Arc<SearchStore>) {
    fn realm(args: &Value) -> Result<Realm, String> {
        serde_json::from_value(args["realm"].clone())
            .map_err(|_| "Invalid marketplace realm.".into())
    }
    let creator = searches.clone();
    bind(host, "market.searches.createFolder", move |args| {
        creator.create_folder(realm(&args)?, &args)
    });
    let renamer = searches.clone();
    bind(host, "market.searches.renameFolder", move |args| {
        renamer.rename_folder(realm(&args)?, &args)
    });
    let deleter = searches.clone();
    bind(host, "market.searches.deleteFolder", move |args| {
        deleter.delete_folder(realm(&args)?, &args)
    });
    let mover = searches.clone();
    bind(host, "market.searches.moveFolder", move |args| {
        mover.move_folder(realm(&args)?, &args)
    });
    let orderer = searches.clone();
    bind(host, "market.searches.reorderFolders", move |args| {
        orderer.reorder_folders(realm(&args)?, &args)
    });
    let orderer = searches.clone();
    bind(host, "market.searches.reorderCards", move |args| {
        orderer.reorder_searches(realm(&args)?, &args)
    });
    let mover = searches.clone();
    bind(host, "market.searches.move", move |args| {
        mover.move_search(realm(&args)?, &args)
    });
    let editor = searches.clone();
    bind(host, "market.searches.edit", move |args| {
        let realm = realm(&args)?;
        editor.edit_search(realm, &args)?;
        editor
            .summaries(realm)
            .map_err(|_| SEARCH_READ_ERROR.into())
    });
    bind(host, "market.searches.delete", move |args| {
        let realm = realm(&args)?;
        searches.delete_search(realm, &args)?;
        searches
            .summaries(realm)
            .map_err(|_| SEARCH_READ_ERROR.into())
    });
}

pub struct PendingSearch {
    league: String,
    body: Value,
    accepted: bool,
    captured: Instant,
}

#[derive(Default)]
pub struct Capture {
    pending: HashMap<String, PendingSearch>,
    completed: Vec<(Instant, SavedSearch)>,
}

impl Capture {
    pub fn begin(&mut self, request: &str, league: String, body: Value) {
        self.pending
            .retain(|_, item| item.captured.elapsed() <= CAPTURE_AGE);
        if self.pending.len() < MAX_CAPTURES && !request.is_empty() && request.len() <= 128 {
            self.pending.insert(
                request.to_owned(),
                PendingSearch {
                    league,
                    body,
                    accepted: false,
                    captured: Instant::now(),
                },
            );
        }
    }
    pub fn response(
        &mut self,
        request: &str,
        league: Option<&str>,
        status: Option<u64>,
        mime: Option<&str>,
    ) {
        if let Some(pending) = self.pending.get_mut(request) {
            pending.accepted = league == Some(&pending.league)
                && status == Some(200)
                && mime == Some("application/json");
        }
    }
    pub fn end(&mut self, request: &str, bytes: Option<u64>) -> Option<PendingSearch> {
        let pending = self.pending.remove(request)?;
        (pending.accepted && bytes.is_some_and(|bytes| bytes <= MAX_RESULT_BYTES as u64))
            .then_some(pending)
    }
    pub fn discard(&mut self, request: &str) {
        self.pending.remove(request);
    }
    pub fn complete(&mut self, pending: PendingSearch, reply: &Value, realm: Realm) {
        if pending.captured.elapsed() > CAPTURE_AGE || reply["base64Encoded"] != false {
            return;
        }
        let Some(raw) = reply["body"]
            .as_str()
            .filter(|text| text.len() <= MAX_RESULT_BYTES)
        else {
            return;
        };
        let Ok(body) = serde_json::from_str::<Value>(raw) else {
            return;
        };
        let Some(id) = body["id"].as_str().filter(|id| valid_id(id, 8192)) else {
            return;
        };
        if body["result"].is_array() {
            self.record(realm, pending.league, id, pending.body, pending.captured);
        }
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn observe_webkit(&mut self, realm: Realm, routes: &Routes, candidates: &str) {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Candidate<'a> {
            path: &'a str,
            body: String,
            id: &'a str,
        }
        if candidates.len() > 2_000_000 {
            return;
        }
        let Ok(items) = serde_json::from_str::<Vec<Candidate<'_>>>(candidates) else {
            return;
        };
        if items.len() > MAX_CAPTURES {
            return;
        }
        for item in items {
            if !item.path.starts_with("/api/trade2/search/poe2/") || item.path.contains(['?', '#'])
            {
                continue;
            }
            let Some(league) = routes.request_league(&format!("{}{}", routes.origin(), item.path))
            else {
                continue;
            };
            if let Some(body) = query(&item.body) {
                self.record(realm, league, item.id, body, Instant::now());
            }
        }
    }

    fn record(&mut self, realm: Realm, league: String, id: &str, body: Value, captured: Instant) {
        if !valid_id(id, 8192) {
            return;
        }
        self.completed.retain(|(at, item)| {
            at.elapsed() <= CAPTURE_AGE && (item.league != league || item.id != id)
        });
        if self.completed.len() == MAX_CAPTURES {
            self.completed.remove(0);
        }
        self.completed.push((
            captured,
            SavedSearch {
                schema_version: 1,
                realm: realm.profile().into(),
                league: league,
                id: id.into(),
                search_code: None,
                body: body,
                name: None,
                note: None,
            },
        ));
    }
    #[cfg(any(windows, test))]
    pub fn remember_replay(&mut self, realm: Realm, search: &SavedSearch, id: &str) {
        if search.valid_identity(realm) && search.has_conditions() {
            self.record(
                realm,
                search.league.clone(),
                id,
                search.body.clone(),
                Instant::now(),
            );
        }
    }

    #[cfg(any(windows, test))]
    pub fn submitted_after(
        &self,
        realm: Realm,
        league: &str,
        id: &str,
        since: Instant,
    ) -> Option<&SavedSearch> {
        self.find_since(realm, league, id, Some(since))
    }

    pub fn find(&self, realm: Realm, league: &str, id: &str) -> Option<&SavedSearch> {
        self.find_since(realm, league, id, None)
    }

    fn find_since(
        &self,
        realm: Realm,
        league: &str,
        id: &str,
        since: Option<Instant>,
    ) -> Option<&SavedSearch> {
        let same_realm_league = self.completed.iter().rev().filter_map(|(at, item)| {
            (since.is_none_or(|minimum| *at >= minimum)
                && at.elapsed() <= CAPTURE_AGE
                && item.realm == realm.profile()
                && item.league == league)
                .then_some(item)
        });
        if let Some(exact) = same_realm_league.clone().find(|item| item.id == id) {
            return Some(exact);
        }
        // Official SPAs can put gzip/base64url-encoded query criteria in the
        // result route while the API returns a short ID for the same Search.
        let criteria = compressed_criteria(id)?;
        same_realm_league
            .filter(|item| item.body["query"] == criteria)
            .next()
    }
}

fn compressed_criteria(code: &str) -> Option<Value> {
    if !valid_id(code, 8192) {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(code).ok()?;
    if !bytes.starts_with(&[0x1f, 0x8b]) {
        return None;
    }
    let mut raw = Vec::new();
    GzDecoder::new(bytes.as_slice())
        .take(MAX_QUERY_BYTES as u64 + 1)
        .read_to_end(&mut raw)
        .ok()?;
    if raw.len() > MAX_QUERY_BYTES {
        return None;
    }
    let criteria: Value = serde_json::from_slice(&raw).ok()?;
    let mut wrapper = query(&json!({"query": criteria}).to_string())?;
    Some(wrapper["query"].take())
}

// The expression is installed only for an explicit restore, runs in the current
// realm's main page, and never returns headers, cookies or listing contents.
pub fn replay_expression(routes: &Routes, search: &SavedSearch, page_path: &str) -> String {
    let input = json!({"origin":routes.origin(),"pagePath":page_path,"searchPath":routes.search_path(&search.league),"fetchPrefix":routes.fetch_prefix(),"body":search.body});
    page_expression(include_str!("market_search_replay.js"), &input)
}

pub fn page_expression(script: &str, input: &Value) -> String {
    let request = include_str!("market_request.js").trim_end();
    format!(
        "{}({input}, {request}({}))",
        script.trim_end(),
        input["origin"]
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::GzEncoder};
    use std::io::Write;

    fn search_args(realm: Realm, search: &SavedSearch) -> Value {
        json!({"realm": realm, "league": search.league, "id": search.id, "revision": search.revision()})
    }

    #[test]
    fn editing_and_deleting_an_imported_search_preserves_independent_state() {
        use crate::live_targets::LiveTargetStore;

        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("market-searches");
        let profile = Arc::new(Profile::new(temp.path()));
        let store = SearchStore::with_profile(root.clone(), profile.clone());
        let global = Realm::Global;
        let imported = SavedSearch {
            body: json!({"query":{"name":"Imported conditions"}}),
            ..SavedSearch::code_only(global, "Old League".into(), "shared-id".into())
        };
        let neighbor = SavedSearch::code_only(global, "Other League".into(), imported.id.clone());
        let china = SavedSearch::code_only(Realm::Cn, imported.league.clone(), imported.id.clone());
        store.save(&neighbor, global).unwrap();
        store.save(&china, Realm::Cn).unwrap();
        profile
            .update(|state| {
                state
                    .imported_market_searches
                    .insert(global, imported.clone());
                state
                    .imported_market_search_collections
                    .insert(global, vec![imported.clone()]);
                Ok(())
            })
            .unwrap();
        let targets = LiveTargetStore::new(profile.clone(), root.join("live-targets"));
        targets.create(global, imported.clone()).unwrap();
        let mut live_before = serde_json::to_value(&profile.read().unwrap().live_targets).unwrap();
        let global_before = std::fs::read(store.path(global)).unwrap();
        let china_before = std::fs::read(store.path(Realm::Cn)).unwrap();

        let mut args = search_args(global, &imported);
        args["name"] = json!("  我的收藏  ");
        args["note"] = json!("一行\n  保留缩进");
        store.edit_search(global, &args).unwrap();
        let edited = store.select(global, &args).unwrap();
        assert_eq!(edited.name.as_deref(), Some("我的收藏"));
        assert_eq!(edited.note.as_deref(), Some("一行\n  保留缩进"));
        assert_eq!(edited.body, imported.body);
        assert!(store.delete_search(global, &args).is_err());
        assert!(store.delete_search(Realm::Cn, &args).is_err());
        let snapshot = store
            .backup(&profile.read().unwrap())
            .unwrap()
            .unwrap()
            .into_parts()
            .unwrap();
        assert_eq!(
            snapshot.collections[&global],
            [neighbor.clone(), edited.clone()]
        );

        let reopened = SearchStore::with_profile(root, profile.clone());
        reopened
            .delete_search(global, &search_args(global, &edited))
            .unwrap();
        assert_eq!(
            reopened.read_collection(global).unwrap(),
            [neighbor.clone()]
        );
        reopened
            .delete_search(global, &search_args(global, &neighbor))
            .unwrap();
        let cold_profile = Arc::new(Profile::new(temp.path()));
        let cold =
            SearchStore::with_profile(temp.path().join("market-searches"), cold_profile.clone());
        assert!(cold.read_collection(global).unwrap().is_empty());
        assert_eq!(cold.read(Realm::Cn).unwrap(), china);
        assert_eq!(std::fs::read(cold.path(global)).unwrap(), global_before);
        assert_eq!(std::fs::read(cold.path(Realm::Cn)).unwrap(), china_before);
        live_before[0]["source"] = json!({"state":"removed"});
        assert_eq!(
            serde_json::to_value(&cold_profile.read().unwrap().live_targets).unwrap(),
            live_before
        );
    }

    #[test]
    fn replacing_search_conditions_keeps_card_identity_folder_and_order() {
        let temp = tempfile::tempdir().unwrap();
        let realm = Realm::Global;
        let store = SearchStore::new(temp.path().into());
        let old = SavedSearch {
            body: json!({"query":{"name":"Original item"}}),
            name: Some("Named card".into()),
            note: Some("Keep me".into()),
            ..SavedSearch::code_only(realm, "Old League".into(), "old-code".into())
        };
        let peer = SavedSearch::code_only(realm, old.league.clone(), "peer-code".into());
        store.save(&old, realm).unwrap();
        store.save(&peer, realm).unwrap();
        let folder = store
            .create_folder(realm, &json!({"name":"Folder"}))
            .unwrap()["folders"][0]["id"]
            .clone();
        for item in [&old, &peer] {
            store.move_search(realm, &json!({"realm": realm, "league": item.league, "id": item.id, "folderId": folder})).unwrap();
        }
        store
            .reorder_searches(
                realm,
                &json!({"folderId":folder,
            "beforeIds":[peer.key(),old.key()],"orderedIds":[old.key(),peer.key()]}),
            )
            .unwrap();
        let original = std::fs::read(store.path(realm)).unwrap();
        let args = search_args(realm, &old);
        assert!(store.replace_search(realm, &args, &peer).is_err());
        assert!(
            store
                .save_current_page(Realm::Cn, &old.league, &old.id, None, Some(&args))
                .is_err()
        );
        assert_eq!(std::fs::read(store.path(realm)).unwrap(), original);
        let current = SavedSearch {
            body: json!({"query":{"name":"New item"}}),
            ..SavedSearch::code_only(realm, "New League".into(), "new-code".into())
        };
        assert_eq!(
            store.save_current_page(
                realm,
                &current.league,
                &current.id,
                Some(&current),
                Some(&args)
            ),
            Ok("search-replaced")
        );
        assert!(store.delete_search(realm, &args).is_err());
        let view = store.summaries(realm).unwrap();
        let replaced = &view["searches"][1];
        assert_eq!(replaced["id"], old.id);
        assert_eq!(replaced["league"], current.league);
        assert_eq!(replaced["searchCode"], current.id);
        assert_eq!(replaced["name"], "Named card");
        assert_eq!(replaced["note"], "Keep me");
        assert_eq!(replaced["folderId"], folder);
        assert_eq!(replaced["sortOrder"], 0);
        let target = json!({"realm":realm,"id":old.id,"league":current.league,"revision":replaced["revision"]});
        let selected = store.select(realm, &target).unwrap();
        assert_eq!(selected.body, current.body);
        assert_eq!(
            store.save_current_page(realm, &current.league, "code-only", None, Some(&target)),
            Ok("search-replaced-code-only")
        );
        let cold = SearchStore::new(temp.path().into())
            .select(realm, &target)
            .unwrap();
        assert_eq!(cold.code(), "code-only");
        assert!(!cold.has_conditions());
        assert_eq!(cold.name, old.name);
        assert_eq!(cold.note, old.note);
        let earlier_code = SavedSearch::code_only(realm, current.league.clone(), old.id.clone());
        store.save(&earlier_code, realm).unwrap();
        let saved = store.read_collection(realm).unwrap();
        assert_eq!(saved.len(), 3);
        assert_eq!(saved[0].code(), earlier_code.code());
        assert_ne!(saved[0].id, cold.id);
        assert!(saved.contains(&cold));
    }

    #[test]
    fn card_order_uses_league_and_id_and_keeps_rank_on_recapture_in_the_same_folder() {
        let temp = tempfile::tempdir().unwrap();
        let realm = Realm::Global;
        let store = SearchStore::new(temp.path().into());
        let search = |league: &str, name: &str| -> SavedSearch {
            serde_json::from_value(
                json!({"schemaVersion":1,"realm":realm,"league":league,"id":"shared-id",
                "body":{"query":{"name":name}}}),
            )
            .unwrap()
        };
        let first = search("League A", "First");
        let mut second = search("League B", "Second");
        let outside = search("League C", "Outside");
        for item in [&first, &second, &outside] {
            store.save(item, realm).unwrap();
        }
        store
            .create_folder(realm, &json!({"name":"Folder"}))
            .unwrap();
        let view = store
            .create_folder(realm, &json!({"name":"Other"}))
            .unwrap();
        let folder = &view["folders"][0]["id"];
        let other = &view["folders"][1]["id"];
        for (item, destination) in [(&first, folder), (&second, folder), (&outside, other)] {
            store.move_search(realm, &json!({"realm":realm,"league":item.league,"id":item.id,"folderId":destination})).unwrap();
        }
        let args =
            |before, ordered| json!({"folderId":folder,"beforeIds":before,"orderedIds":ordered});
        let original = [second.key(), first.key()];
        let reversed = [first.key(), second.key()];
        let file = store.path(realm);
        let before = std::fs::read(&file).unwrap();
        for invalid in [
            args(original, [first.key(), outside.key()]),
            args(original, [first.key(), first.key()]),
            args(reversed, reversed),
        ] {
            assert!(store.reorder_searches(realm, &invalid).is_err());
        }
        assert_eq!(std::fs::read(&file).unwrap(), before);
        let order = args(original, reversed);
        let result = store.reorder_searches(realm, &order).unwrap();
        assert_eq!(result["searches"][0]["league"], outside.league);
        assert_eq!(result["searches"][1]["sortOrder"], 1);
        assert_eq!(result["searches"][2]["sortOrder"], 0);
        let after = std::fs::read(&file).unwrap();
        store.reorder_searches(realm, &order).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), after);

        second.id = "recaptured".into();
        store.save(&second, realm).unwrap();
        let result = store.summaries(realm).unwrap();
        assert_eq!(result["searches"][0]["id"], "recaptured");
        assert_eq!(result["searches"][0]["sortOrder"], 1);
        assert_eq!(&result["searches"][0]["folderId"], folder);
        let result = store
            .move_search(
                realm,
                &json!({"realm":realm,"league":second.league,"id":second.id,"folderId":other}),
            )
            .unwrap();
        assert!(result["searches"][0]["sortOrder"].is_null());
        let result = store
            .delete_folder(realm, &json!({"folderId":folder}))
            .unwrap();
        assert!(result["searches"][2]["folderId"].is_null());
        assert!(result["searches"][2]["sortOrder"].is_null());
    }

    #[test]
    fn unfiled_card_order_round_trips_without_changing_search_save_order() {
        let source = tempfile::tempdir().unwrap();
        let realm = Realm::Cn;
        let store = SearchStore::new(source.path().into());
        for id in ["first", "second"] {
            let search = serde_json::from_value(
                json!({"schemaVersion":1,"realm":realm,"league":"Fixture","id":id,
                "body":{"query":{"name":id}}}),
            )
            .unwrap();
            store.save(&search, realm).unwrap();
        }
        let view = store
            .reorder_searches(
                realm,
                &json!({"folderId":null,"beforeIds":[["Fixture","second"],["Fixture","first"]],
            "orderedIds":[["Fixture","first"],["Fixture","second"]]}),
            )
            .unwrap();
        assert_eq!(store.read(realm).unwrap().id, "second");
        let backup = store
            .backup(&Profile::new(source.path()).read().unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(backup.schema_version, 3);
        let parts = backup.into_parts().unwrap();
        let target = tempfile::tempdir().unwrap();
        let profile = Arc::new(Profile::new(target.path().into()));
        let restored =
            SearchStore::with_profile(target.path().join("market-searches"), profile.clone());
        profile
            .update(|state| restored.merge_collections(state, parts.collections, parts.groupings))
            .unwrap();
        assert_eq!(restored.summaries(realm).unwrap(), view);
    }

    #[test]
    fn refreshing_a_restored_search_keeps_its_identity_and_rejects_stale_or_conflicting_results() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("market-searches");
        let profile = Arc::new(Profile::new(temp.path().into()));
        let store = SearchStore::with_profile(root.clone(), profile.clone());
        let saved = SavedSearch {
            body: json!({"query":{"name":"Saved conditions"}}),
            ..SavedSearch::code_only(Realm::Global, "Past League".into(), "old-code".into())
        };
        let other =
            SavedSearch::code_only(Realm::Global, saved.league.clone(), "other-code".into());
        let mut capture = Capture::default();
        capture.remember_replay(Realm::Global, &saved, "restored-id");
        capture.remember_replay(Realm::Global, &other, "code-only-id");
        capture.remember_replay(Realm::Cn, &saved, "wrong-realm");
        assert_eq!(
            capture
                .find(Realm::Global, &saved.league, "restored-id")
                .unwrap()
                .body,
            saved.body
        );
        assert!(
            capture
                .find(Realm::Global, &saved.league, "code-only-id")
                .is_none()
        );
        assert!(
            capture
                .find(Realm::Cn, &saved.league, "wrong-realm")
                .is_none()
        );
        profile
            .update(|state| {
                state
                    .imported_market_search_collections
                    .insert(Realm::Global, vec![other.clone(), saved.clone()]);
                Ok(())
            })
            .unwrap();
        assert!(
            store
                .refresh_code(Realm::Global, &saved, "other-code")
                .is_err()
        );
        assert!(
            store
                .refresh_code(Realm::Global, &other, "new-other-code")
                .is_err()
        );
        assert!(store.refresh_code(Realm::Cn, &saved, "new-code").is_err());
        assert!(!store.path(Realm::Global).exists());

        store
            .refresh_code(Realm::Global, &saved, "new-code")
            .unwrap();
        let file = store.path(Realm::Global);
        let before = std::fs::read(&file).unwrap();
        assert!(
            store
                .refresh_code(Realm::Global, &saved, "late-code")
                .is_err()
        );
        assert_eq!(std::fs::read(&file).unwrap(), before);
        let reopened = SearchStore::with_profile(root, profile);
        let records = reopened.read_collection(Realm::Global).unwrap();
        assert_eq!(
            records,
            vec![
                other,
                SavedSearch {
                    search_code: Some("new-code".into()),
                    ..saved
                }
            ]
        );
        let backup = reopened
            .backup(&reopened.profile.as_ref().unwrap().read().unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(
            backup.into_parts().unwrap().collections[&Realm::Global],
            records
        );
    }

    #[test]
    fn grouped_search_keeps_its_folder_on_recapture_and_rejects_foreign_folders() {
        let temp = tempfile::tempdir().unwrap();
        let store = SearchStore::new(temp.path().into());
        let mut cn = SavedSearch {
            schema_version: 1,
            realm: "cn".into(),
            league: "Fixture".into(),
            id: "shared-id".into(),
            search_code: None,
            body: json!({"query":{"name":"China search"}}),
            name: None,
            note: None,
        };
        let global = SavedSearch {
            realm: "global".into(),
            body: json!({"query":{"name":"Global search"}}),
            ..cn.clone()
        };
        store.save(&cn, Realm::Cn).unwrap();
        store.save(&global, Realm::Global).unwrap();
        let cn_view = store
            .create_folder(Realm::Cn, &json!({"name":"Folder"}))
            .unwrap();
        let global_view = store
            .create_folder(Realm::Global, &json!({"name":"Folder"}))
            .unwrap();
        let cn_folder = &cn_view["folders"][0]["id"];
        let global_before = std::fs::read(store.path(Realm::Global)).unwrap();
        let cn_before = std::fs::read(store.path(Realm::Cn)).unwrap();
        assert!(
            store
                .move_search(
                    Realm::Cn,
                    &json!({"realm":"cn", "league":cn.league, "id":cn.id,
            "folderId":global_view["folders"][0]["id"]})
                )
                .is_err()
        );
        assert_eq!(std::fs::read(store.path(Realm::Cn)).unwrap(), cn_before);
        store
            .move_search(
                Realm::Cn,
                &json!({"realm":"cn", "league":cn.league, "id":cn.id, "folderId":cn_folder}),
            )
            .unwrap();

        cn.id = "recaptured".into();
        store.save(&cn, Realm::Cn).unwrap();
        let rename = |name: &str| json!({"folderId":cn_folder, "name":name});
        assert!(
            store
                .rename_folder(Realm::Global, &rename("Foreign"))
                .is_err()
        );
        let before = std::fs::read(store.path(Realm::Cn)).unwrap();
        store.rename_folder(Realm::Cn, &rename("Folder")).unwrap();
        assert_eq!(std::fs::read(store.path(Realm::Cn)).unwrap(), before);
        store.rename_folder(Realm::Cn, &rename("folder")).unwrap();
        let reopened = SearchStore::new(temp.path().into());
        let view = reopened.summaries(Realm::Cn).unwrap();
        assert_eq!(view["folders"][0], json!({"id":cn_folder, "name":"folder"}));
        assert_eq!(view["searches"].as_array().unwrap().len(), 1);
        assert_eq!(view["searches"][0]["id"], "recaptured");
        assert_eq!(&view["searches"][0]["folderId"], cn_folder);
        assert_eq!(reopened.read(Realm::Cn).unwrap().body, cn.body);
        assert_eq!(
            std::fs::read(reopened.path(Realm::Global)).unwrap(),
            global_before
        );
    }

    #[test]
    fn deleting_the_last_folder_keeps_an_imported_search_unfiled_without_promoting_it() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("market-searches");
        let profile = Arc::new(Profile::new(temp.path().into()));
        let search = SavedSearch {
            schema_version: 1,
            realm: "cn".into(),
            league: "Fixture".into(),
            id: "imported".into(),
            search_code: None,
            body: json!({"query":{"name":"Imported search"}}),
            name: None,
            note: None,
        };
        profile
            .update(|state| {
                state
                    .imported_market_search_collections
                    .insert(Realm::Cn, vec![search.clone()]);
                Ok(())
            })
            .unwrap();
        let store = SearchStore::with_profile(root.clone(), profile.clone());
        let view = store
            .create_folder(Realm::Cn, &json!({"name":"Imported searches"}))
            .unwrap();
        let folder_id = &view["folders"][0]["id"];
        store.move_search(Realm::Cn, &json!({"realm":"cn", "league":search.league, "id":search.id, "folderId":folder_id})).unwrap();
        let delete = json!({"folderId":folder_id});
        assert!(store.delete_folder(Realm::Global, &delete).is_err());
        assert!(!store.path(Realm::Global).exists());
        let view = store.delete_folder(Realm::Cn, &delete).unwrap();
        assert_eq!(view["folders"], json!([]));
        assert_eq!(view["searches"][0]["folderId"], Value::Null);

        let reopened = SearchStore::with_profile(root, profile);
        let local = reopened.read_file(Realm::Cn).unwrap();
        assert!(local.uses_folder_schema && local.searches.is_empty());
        assert_eq!(reopened.read(Realm::Cn).unwrap().body, search.body);
        assert_eq!(reopened.summaries(Realm::Cn).unwrap(), view);
    }

    #[test]
    fn editing_a_restored_tree_persists_locally_and_deletion_survives_reimport() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("market-searches");
        let profile = Arc::new(Profile::new(temp.path().into()));
        let store = SearchStore::with_profile(root.clone(), profile.clone());
        let folder = "a".repeat(32);
        let search: SavedSearch = serde_json::from_value(json!({
            "schemaVersion":1, "realm":"cn", "league":"Fixture", "id":"imported",
            "body":{"query":{"name":"Imported search"}}
        }))
        .unwrap();
        let restore = || {
            profile
                .update(|state| {
                    store.merge_collections(
                        state,
                        BTreeMap::from([(Realm::Cn, vec![search.clone()])]),
                        BTreeMap::from([(
                            Realm::Cn,
                            SearchGrouping {
                                folders: vec![SearchFolder {
                                    id: folder.clone(),
                                    name: "Restored".into(),
                                    parent_id: None,
                                }],
                                memberships: vec![SearchMembership {
                                    league: search.league.clone(),
                                    search_id: search.id.clone(),
                                    folder_id: folder.clone(),
                                }],
                                ..Default::default()
                            },
                        )]),
                    )
                })
                .unwrap()
        };
        restore();
        assert!(!store.path(Realm::Cn).exists());
        let view = store
            .rename_folder(Realm::Cn, &json!({"folderId":folder,"name":"Edited"}))
            .unwrap();
        assert_eq!(view["folders"][0]["name"], "Edited");
        assert_eq!(view["searches"][0]["folderId"], folder);
        store
            .delete_folder(Realm::Cn, &json!({"folderId":folder}))
            .unwrap();
        let (_, _, added_folders, skipped_folders) = restore();
        assert_eq!((added_folders, skipped_folders), (0, 1));
        let reopened = SearchStore::with_profile(root, profile);
        let view = reopened.summaries(Realm::Cn).unwrap();
        assert_eq!(view["folders"], json!([]));
        assert_eq!(view["searches"][0]["folderId"], Value::Null);
    }

    #[test]
    fn editing_a_migrated_electron_folder_survives_a_cold_reopen_and_retry() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("market-searches");
        let profile = Arc::new(Profile::new(temp.path().into()));
        let store = SearchStore::with_profile(root.clone(), profile.clone());
        let source = || {
            ElectronSearchRestore::prepare(vec![json!({
            "realm": "cn", "leagueId": "Fixture", "searchCode": "electron-search",
            "canonicalUrl": "https://poe.game.qq.com/trade2/search/poe2/Fixture/electron-search",
            "captureSource": "official-page", "validity": "valid", "folderId": "root",
            "querySnapshot": {"source": "official-page", "capturedAt": "2026-12-07T00:00:00Z",
                "body": {"query": {"name": "Electron search"}}}
        })], vec![json!({"id": "root", "name": "Original", "sortOrder": 0})]).unwrap()
        };
        profile
            .update(|state| store.merge_electron(state, source()))
            .unwrap();
        let view = store.summaries(Realm::Cn).unwrap();
        let id = &view["folders"][0]["id"];
        let edited = store
            .rename_folder(Realm::Cn, &json!({"folderId":id,"name":"Edited"}))
            .unwrap();
        assert_eq!(edited["folders"][0]["name"], "Edited");
        assert_eq!(&edited["searches"][0]["folderId"], id);
        let reopened = SearchStore::with_profile(root, profile.clone());
        let repeated = profile
            .update(|state| reopened.merge_electron(state, source()))
            .unwrap();
        assert_eq!((repeated.added, repeated.added_folders), (0, 0));
        assert_eq!(reopened.summaries(Realm::Cn).unwrap(), edited);
        assert_eq!(
            reopened.summaries(Realm::Global).unwrap()["folders"][0]["name"],
            "Original"
        );
        assert!(!reopened.path(Realm::Cn).exists());
    }

    #[test]
    fn search_folders_require_a_same_realm_parent_and_preserve_children_on_delete() {
        let temp = tempfile::tempdir().unwrap();
        let store = SearchStore::new(temp.path().into());
        let cn = store
            .create_folder(Realm::Cn, &json!({"name":"China"}))
            .unwrap();
        let global = store
            .create_folder(Realm::Global, &json!({"name":"Parent"}))
            .unwrap();
        let parent = &global["folders"][0]["id"];
        let global = store
            .create_folder(Realm::Global, &json!({"name":"Child"}))
            .unwrap();
        let root_child = &global["folders"][1]["id"];
        assert!(
            store
                .create_folder(
                    Realm::Global,
                    &json!({"name":"Invalid", "parentId":cn["folders"][0]["id"]})
                )
                .is_err()
        );
        let global = store
            .create_folder(Realm::Global, &json!({"name":"Child", "parentId":parent}))
            .unwrap();
        let nested_child = &global["folders"][2]["id"];
        assert_eq!(&global["folders"][2]["parentId"], parent);
        assert!(
            store
                .create_folder(Realm::Global, &json!({"name":"child", "parentId":parent}))
                .is_err()
        );

        let before = std::fs::read(store.path(Realm::Global)).unwrap();
        let delete = json!({"folderId":parent});
        assert!(store.delete_folder(Realm::Global, &delete).is_err());
        assert_eq!(std::fs::read(store.path(Realm::Global)).unwrap(), before);
        store
            .rename_folder(
                Realm::Global,
                &json!({"folderId":root_child, "name":"Other"}),
            )
            .unwrap();
        let view = store.delete_folder(Realm::Global, &delete).unwrap();
        assert_eq!(
            view["folders"][1],
            json!({"id": nested_child, "name":"Child"})
        );
        assert_eq!(
            SearchStore::new(temp.path().into())
                .summaries(Realm::Global)
                .unwrap(),
            view
        );
    }

    #[test]
    fn search_folder_storage_rejects_orphans_and_cycles() {
        let mut grouping = SearchGrouping::default();
        let parent = "a".repeat(32);
        let child = "b".repeat(32);
        grouping.folders.push(SearchFolder {
            id: child.clone(),
            name: "Child".into(),
            parent_id: Some(parent.clone()),
        });
        assert!(!grouping.valid());
        grouping.folders.push(SearchFolder {
            id: parent,
            name: "Parent".into(),
            parent_id: None,
        });
        assert!(grouping.valid());
        grouping.folders[1].parent_id = Some(child);
        assert!(!grouping.valid());
    }

    #[test]
    fn moving_a_search_folder_rejects_invalid_destinations_and_changes_only_its_parent() {
        let temp = tempfile::tempdir().unwrap();
        let store = SearchStore::new(temp.path().into());
        let create = |realm, name, parent: Option<&str>| {
            let view = store
                .create_folder(realm, &json!({"name":name, "parentId":parent}))
                .unwrap();
            view["folders"].as_array().unwrap().last().unwrap()["id"]
                .as_str()
                .unwrap()
                .to_owned()
        };
        let source = create(Realm::Global, "Source", None);
        let child = create(Realm::Global, "Child", Some(&source));
        let grandchild = create(Realm::Global, "Grandchild", Some(&child));
        let destination = create(Realm::Global, "Destination", None);
        let conflict = create(Realm::Global, "Conflict", None);
        create(Realm::Global, "source", Some(&conflict));
        let foreign = create(Realm::Cn, "China", None);
        let file = store.path(Realm::Global);
        let before = std::fs::read(&file).unwrap();
        let china = std::fs::read(store.path(Realm::Cn)).unwrap();
        let move_to = |parent: Option<&str>| {
            store.move_folder(
                Realm::Global,
                &json!({"folderId":source, "parentId":parent}),
            )
        };

        for invalid in [&source, &child, &grandchild, &conflict, &foreign] {
            assert!(
                move_to(Some(invalid)).is_err(),
                "invalid destination {invalid}"
            );
            assert_eq!(std::fs::read(&file).unwrap(), before);
        }
        move_to(None).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), before);
        move_to(Some(&destination)).unwrap();
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["grouping"]["folders"][0]["parentId"] = json!(destination);
        assert_eq!(
            serde_json::from_slice::<Value>(&std::fs::read(&file).unwrap()).unwrap(),
            expected
        );

        move_to(None).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), before);
        assert_eq!(std::fs::read(store.path(Realm::Cn)).unwrap(), china);
    }

    #[test]
    fn search_folder_order_requires_the_current_siblings_and_accepts_an_exact_retry() {
        let temp = tempfile::tempdir().unwrap();
        let store = SearchStore::new(temp.path().into());
        let create = |realm, name, parent: Option<&str>| {
            let view = store
                .create_folder(realm, &json!({"name":name, "parentId":parent}))
                .unwrap();
            view["folders"].as_array().unwrap().last().unwrap()["id"]
                .as_str()
                .unwrap()
                .to_owned()
        };
        let parent = create(Realm::Global, "Parent", None);
        let first = create(Realm::Global, "First", Some(&parent));
        let unrelated = create(Realm::Global, "Unrelated", None);
        let second = create(Realm::Global, "Second", Some(&parent));
        let foreign = create(Realm::Cn, "China", None);
        let file = store.path(Realm::Global);
        let before = std::fs::read(&file).unwrap();
        let china = std::fs::read(store.path(Realm::Cn)).unwrap();
        let request = |parent: &str, before: [&str; 2], ordered: [&str; 2]| {
            json!({
                "parentId":parent, "beforeIds":before, "orderedIds":ordered,
            })
        };
        let invalid = [
            request(&parent, [&first, &second], [&first, &unrelated]),
            request(&parent, [&first, &second], [&first, &first]),
            request(&parent, [&second, &first], [&second, &first]),
            request(&foreign, [&first, &second], [&second, &first]),
        ];
        for args in invalid {
            assert!(store.reorder_folders(Realm::Global, &args).is_err());
            assert_eq!(std::fs::read(&file).unwrap(), before);
        }
        let args = request(&parent, [&first, &second], [&second, &first]);
        store.reorder_folders(Realm::Global, &args).unwrap();
        let after = std::fs::read(&file).unwrap();
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["grouping"]["folders"]
            .as_array_mut()
            .unwrap()
            .swap(1, 3);
        assert_eq!(serde_json::from_slice::<Value>(&after).unwrap(), expected);
        store.reorder_folders(Realm::Global, &args).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), after);
        assert_eq!(std::fs::read(store.path(Realm::Cn)).unwrap(), china);
    }

    #[test]
    fn compressed_result_route_requires_matching_captured_criteria_realm_and_league() {
        let encode = |criteria: Value| {
            let mut gzip = GzEncoder::new(Vec::new(), Compression::default());
            gzip.write_all(criteria.to_string().as_bytes()).unwrap();
            URL_SAFE_NO_PAD.encode(gzip.finish().unwrap())
        };
        let criteria = json!({"status":{"option":"securable"}, "stats":[]});
        let mut capture = Capture::default();
        capture.begin(
            "request",
            "League".into(),
            json!({"query":criteria, "sort":{"price":"asc"}}),
        );
        capture.response(
            "request",
            Some("League"),
            Some(200),
            Some("application/json"),
        );
        let pending = capture.end("request", Some(32)).unwrap();
        capture.complete(
            pending,
            &json!({"base64Encoded":false,"body":json!({"id":"short-id","result":[]}).to_string()}),
            Realm::Cn,
        );
        let code = encode(criteria);
        let captured_at = capture.completed.last().unwrap().0;
        for id in [code.as_str(), "short-id"] {
            assert!(
                capture
                    .submitted_after(Realm::Cn, "League", id, captured_at)
                    .is_some()
            );
            assert!(
                capture
                    .submitted_after(
                        Realm::Cn,
                        "League",
                        id,
                        captured_at + std::time::Duration::from_millis(1)
                    )
                    .is_none()
            );
        }
        assert_eq!(
            capture.find(Realm::Cn, "League", &code).unwrap().id,
            "short-id"
        );
        assert!(capture.find(Realm::Global, "League", &code).is_none());
        assert!(capture.find(Realm::Cn, "Other", &code).is_none());
        assert!(
            capture
                .find(Realm::Cn, "League", &encode(json!({"stats":[]})))
                .is_none()
        );
    }

    #[test]
    fn webkit_candidates_round_trip_only_matching_sanitized_searches() {
        let temp = tempfile::tempdir().unwrap();
        let store = SearchStore::new(temp.path().into());
        let league = "Fixture + 赛季";
        for (realm, id) in [(Realm::Cn, "cn-id"), (Realm::Global, "global-id")] {
            let routes = Routes::new(realm, None);
            let mut capture = Capture::default();
            let body = json!({"query":{"name":realm.profile(), "cookie":"sentinel"}, "sort":{"price":"asc"}, "token":"sentinel"});
            capture.observe_webkit(realm, &routes, &json!([
                {"path":routes.search_path(league), "body":body.to_string(), "id":id},
                {"path":"/api/trade2/search/poe2/%2E%2E", "body":body.to_string(), "id":"wrong-league"},
                {"path":routes.search_path(league), "body":body.to_string(), "id":"invalid/id"},
            ]).to_string());
            assert!(capture.find(realm, league, "other-result").is_none());
            assert!(capture.find(realm, league, "invalid/id").is_none());
            assert!(capture.find(realm, "..", "wrong-league").is_none());
            let (league, id) = routes.page(routes.result_url(league, id).as_str()).unwrap();
            let search = capture.find(realm, &league, &id).unwrap();
            assert_eq!(
                search.body,
                json!({"query":{"name":realm.profile()}, "sort":{"price":"asc"}})
            );
            store.save(search, realm).unwrap();
        }
        let reopened = SearchStore::new(temp.path().into());
        let cn = reopened.read(Realm::Cn).unwrap();
        let global = reopened.read(Realm::Global).unwrap();
        assert_eq!((cn.id.as_str(), global.id.as_str()), ("cn-id", "global-id"));
        assert!(reopened.save(&cn, Realm::Global).is_err());
        std::fs::copy(reopened.path(Realm::Cn), reopened.path(Realm::Global)).unwrap();
        assert!(reopened.read(Realm::Global).is_err());
        assert!(
            !std::fs::read_to_string(reopened.path(Realm::Cn))
                .unwrap()
                .contains("sentinel")
        );
    }

    #[cfg(windows)]
    #[test]
    fn filter_edits_stay_on_the_same_realm_and_league() {
        let routes = Routes::new(Realm::Cn, None);
        let start = routes.result_url("Fixture + 赛季", "old");
        let form = start.as_str().strip_suffix("old").unwrap();
        let edited = format!("{form}draft");
        assert!(routes.same_filter_form(start.as_str(), &edited, &edited));
        assert!(!routes.same_filter_form(start.as_str(), &edited, &format!("{form}new")));
        for other in [
            Routes::new(Realm::Global, None)
                .result_url("Fixture + 赛季", "old")
                .to_string(),
            routes.result_url("Other", "old").to_string(),
            routes.result_url("Other", "").to_string(),
            form.to_string(),
            format!("{form}old/live"),
            Realm::Cn.login().to_owned(),
        ] {
            assert!(!routes.same_filter_form(start.as_str(), &other, &other));
        }
    }

    #[test]
    fn external_pages_are_limited_to_the_current_market() {
        for realm in [Realm::Global, Realm::Cn] {
            let routes = Routes::new(realm, None);
            let origin = routes.origin();
            assert!(routes.in_market(&format!("{origin}/trade2")));
            assert!(routes.in_market(routes.result_url("Fixture + 赛季", "id-1").as_str()));
            for url in [
                "about:blank",
                realm.login(),
                "https://steamcommunity.com/login",
                "https://wegame.com.cn/trade2",
                "https://www.pathofexile.com.evil.test/trade2",
                "https://user@poe.game.qq.com/trade2",
                "https://www.pathofexile.com:444/trade2",
                "http://poe.game.qq.com/trade2",
                &format!("{origin}/trade20"),
                &format!("{origin}/trade2/../login"),
            ] {
                assert!(!routes.in_market(url));
            }
        }
        let smoke = Routes::new(Realm::Cn, Some(54321));
        assert!(smoke.in_market("http://localhost:54321/cn/trade2"));
        assert!(!smoke.in_market("http://localhost:54321/global/trade2"));
        assert!(!smoke.in_market("http://localhost:54322/cn/trade2"));
    }

    #[test]
    fn official_routes_encode_leagues_and_reject_other_realms() {
        let global = Routes::new(Realm::Global, None);
        let china = Routes::new(Realm::Cn, None);
        let league = "Fixture + 赛季";
        let path = "/api/trade2/search/poe2/Fixture%20%2B%20%E8%B5%9B%E5%AD%A3";
        let request = format!("https://www.pathofexile.com{path}");
        assert_eq!(global.search_path(league), path);
        assert_eq!(global.request_league(&request).as_deref(), Some(league));
        assert!(china.request_league(&request).is_none());
        assert!(
            global
                .request_league(&format!("{request}%2Fnested"))
                .is_none()
        );
        let result = global.result_url(league, "search_id-1");
        assert_eq!(
            global.page(result.as_str()),
            Some((league.into(), "search_id-1".into()))
        );
        assert!(china.page(result.as_str()).is_none());
    }
}
