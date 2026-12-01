//! Validation and storage of a realm's latest saved official search.
use crate::{library, market_realm::Realm};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::Read,
    path::PathBuf,
    time::{Duration, Instant},
};
use url::Url;

pub const MAX_QUERY_BYTES: usize = 500_000;
pub const MAX_RESULT_BYTES: usize = 256_000;
const CAPTURE_AGE: Duration = Duration::from_secs(120);
const MAX_CAPTURES: usize = 12;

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

pub fn valid_league(league: &str) -> bool {
    !league.trim().is_empty()
        && league.encode_utf16().count() <= 128
        && !matches!(league, "." | "..")
        && !league
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | '?' | '#' | '\u{fffd}'))
}

pub fn valid_id(id: &str, max: usize) -> bool {
    !id.is_empty()
        && id.len() <= max
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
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

pub struct SearchStore(PathBuf);

impl SearchStore {
    pub fn new(path: PathBuf) -> Self {
        Self(path)
    }
    fn path(&self, realm: Realm) -> PathBuf {
        self.0.join(format!("{}.json", realm.profile()))
    }
    pub fn save(&self, search: &SavedSearch, realm: Realm) -> Result<(), ()> {
        if search.realm != realm.profile() {
            return Err(());
        }
        let bytes = serde_json::to_vec(search).map_err(|_| ())?;
        library::write_atomic(&self.path(realm), &bytes).map_err(|_| ())
    }
    pub fn read(&self, realm: Realm) -> Result<SavedSearch, ()> {
        let content = library::read_text(&self.path(realm), (MAX_QUERY_BYTES + 12_000) as u64)
            .map_err(|_| ())?;
        let mut search: SavedSearch = serde_json::from_str(&content).map_err(|_| ())?;
        if search.schema_version != 1
            || search.realm != realm.profile()
            || !valid_league(&search.league)
            || !valid_id(&search.id, 8192)
        {
            return Err(());
        }
        search.body = query(&search.body.to_string()).ok_or(())?;
        Ok(search)
    }

    pub fn read_optional(&self, realm: Realm) -> Result<Option<SavedSearch>, ()> {
        if !self.path(realm).try_exists().map_err(|_| ())? {
            return Ok(None);
        }
        self.read(realm).map(Some)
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
