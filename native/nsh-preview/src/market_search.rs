//! Validation and storage of a realm's latest saved official search.
pub use crate::market_realm::{valid_id, valid_league};
use crate::{
    library::{self, Profile, ProfileState},
    market_realm::Realm,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, btree_map::Entry},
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedSearch {
    schema_version: u8,
    realm: String,
    pub league: String,
    pub id: String,
    pub body: Value,
}

impl SavedSearch {
    pub fn belongs_to(&self, realm: Realm) -> bool {
        self.realm == realm.profile()
    }

    fn valid_identity(&self, realm: Realm) -> bool {
        self.schema_version == 1
            && self.belongs_to(realm)
            && valid_league(&self.league)
            && valid_id(&self.id, 8192)
    }

    fn validated(mut self, realm: Realm) -> Result<Self, ()> {
        if !self.valid_identity(realm) {
            return Err(());
        }
        self.body = query(&self.body.to_string()).ok_or(())?;
        Ok(self)
    }
}

pub type ImportedSearches = BTreeMap<Realm, SavedSearch>;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchBackup {
    format: String,
    schema_version: u8,
    snapshots: ImportedSearches,
}

impl SearchBackup {
    pub fn into_snapshots(self) -> Result<ImportedSearches, String> {
        if self.format != BACKUP_FORMAT || self.schema_version != 1 {
            return Err("Unsupported marketplace search backup".into());
        }
        for (&realm, search) in &self.snapshots {
            if !search.valid_identity(realm)
                || query(&search.body.to_string()).as_ref() != Some(&search.body)
            {
                return Err("Invalid saved marketplace search in backup".into());
            }
        }
        Ok(self.snapshots)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElectronSearch {
    realm: Realm,
    league_id: String,
    search_code: String,
    canonical_url: String,
    capture_source: String,
    validity: String,
    query_snapshot: ElectronQuerySnapshot,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElectronQuerySnapshot {
    source: String,
    body: Value,
    captured_at: String,
}

impl ElectronSearch {
    fn into_snapshot(self) -> Option<(Realm, chrono::DateTime<chrono::FixedOffset>, SavedSearch)> {
        if !matches!(
            self.capture_source.as_str(),
            "official-page" | "superpoe-query"
        ) || self.query_snapshot.source != self.capture_source
            || !matches!(
                self.validity.as_str(),
                "valid" | "unknown" | "needs-refresh"
            )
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
            body: self.query_snapshot.body,
        }
        .validated(self.realm)
        .ok()?;
        Some((self.realm, captured_at, search))
    }
}

pub fn prepare_electron_searches(entries: Vec<Value>) -> Result<(ImportedSearches, usize), String> {
    if entries.len() > 5_000 {
        return Err("The Electron search backup exceeds the supported size".into());
    }
    let count = entries.len();
    let mut latest = BTreeMap::new();
    for entry in entries {
        let Some((realm, captured_at, search)) = serde_json::from_value::<ElectronSearch>(entry)
            .ok()
            .and_then(ElectronSearch::into_snapshot)
        else {
            continue;
        };
        match latest.entry(realm) {
            Entry::Vacant(slot) => {
                slot.insert((captured_at, search));
            }
            Entry::Occupied(mut slot) if captured_at > slot.get().0 => {
                slot.insert((captured_at, search));
            }
            _ => {}
        }
    }
    let skipped = count - latest.len();
    Ok((
        latest
            .into_iter()
            .map(|(realm, (_, search))| (realm, search))
            .collect(),
        skipped,
    ))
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
        if search.realm != realm.profile() {
            return Err(());
        }
        let bytes = serde_json::to_vec(search).map_err(|_| ())?;
        let _guard = self.writer.lock().map_err(|_| ())?;
        library::write_atomic(&self.path(realm), &bytes).map_err(|_| ())
    }
    pub fn read(&self, realm: Realm) -> Result<SavedSearch, ()> {
        self.read_optional(realm)?.ok_or(())
    }

    fn read_file_optional(&self, realm: Realm) -> Result<Option<SavedSearch>, ()> {
        let path = self.path(realm);
        if path.try_exists().map_err(|_| ())? {
            let content =
                library::read_text(&path, (MAX_QUERY_BYTES + 12_000) as u64).map_err(|_| ())?;
            let search: SavedSearch = serde_json::from_str(&content).map_err(|_| ())?;
            return search.validated(realm).map(Some);
        }
        Ok(None)
    }

    fn from_profile(state: &ProfileState, realm: Realm) -> Result<Option<SavedSearch>, ()> {
        state
            .imported_market_searches
            .get(&realm)
            .cloned()
            .map(|search| search.validated(realm))
            .transpose()
    }

    pub fn read_optional(&self, realm: Realm) -> Result<Option<SavedSearch>, ()> {
        if let Some(search) = self.read_file_optional(realm)? {
            return Ok(Some(search));
        }
        let Some(profile) = &self.profile else {
            return Ok(None);
        };
        Self::from_profile(&profile.read().map_err(|_| ())?, realm)
    }

    pub fn backup(&self, state: &ProfileState) -> Result<Option<SearchBackup>, String> {
        let mut snapshots = ImportedSearches::new();
        for realm in [Realm::Cn, Realm::Global] {
            let search = self
                .read_file_optional(realm)
                .and_then(|local| match local {
                    Some(search) => Ok(Some(search)),
                    None => Self::from_profile(state, realm),
                })
                .map_err(|_| "Could not read the saved marketplace search")?;
            if let Some(search) = search {
                snapshots.insert(realm, search);
            }
        }
        Ok((!snapshots.is_empty()).then_some(SearchBackup {
            format: BACKUP_FORMAT.into(),
            schema_version: 1,
            snapshots,
        }))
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
            if let Entry::Vacant(slot) = state.imported_market_searches.entry(realm)
                && !self
                    .path(realm)
                    .try_exists()
                    .map_err(|error| error.to_string())?
            {
                slot.insert(search);
                added += 1;
            }
        }
        Ok((added, count - added))
    }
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
                body: body,
            },
        ));
    }
    pub fn find(&self, realm: Realm, league: &str, id: &str) -> Option<&SavedSearch> {
        let same_realm_league = self.completed.iter().rev().filter_map(|(at, item)| {
            (at.elapsed() <= CAPTURE_AGE && item.realm == realm.profile() && item.league == league)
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
