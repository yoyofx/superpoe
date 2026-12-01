//! Read-only third-party currency quotes and realm-specific last-success caches.
mod http;

use crate::{bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::Path,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const FRESH_MS: u64 = 10 * 60_000;
const MAX_STALE_MS: u64 = 24 * 60 * 60_000;
const MAX_CACHE_BYTES: u64 = 4_000_000;
const MAX_ROWS: usize = 4_000;
const INVALID_DATA: &str = "Currency provider returned invalid or empty quotes";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Realm {
    Cn,
    Global,
}

impl Realm {
    fn cache(self) -> &'static str {
        match self {
            Self::Cn => "cn.json",
            Self::Global => "global.json",
        }
    }

    fn source(self) -> &'static str {
        match self {
            Self::Cn => "poecurrency.top",
            Self::Global => "poe2scout",
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    realm: Realm,
    #[serde(default)]
    force: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Snapshot {
    version: u8,
    realm: Realm,
    league: Option<String>,
    fetched_at_ms: u64,
    divine_in_exalted: Option<f64>,
    rows: Vec<Quote>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Quote {
    id: String,
    name: String,
    category: String,
    exalted: Option<f64>,
    original: Option<f64>,
    unit: String,
    anomalous: bool,
}

impl Snapshot {
    fn valid(&self, realm: Realm) -> bool {
        self.version == 1
            && self.realm == realm
            && self.fetched_at_ms > 0
            && (realm != Realm::Global || self.league.as_deref().is_some_and(valid_text))
            && self.divine_in_exalted.is_none_or(valid_price)
            && (1..=MAX_ROWS).contains(&self.rows.len())
            && self.rows.iter().any(|quote| quote.exalted.is_some())
            && self.rows.iter().all(|quote| {
                valid_text(&quote.id)
                    && valid_text(&quote.name)
                    && valid_text(&quote.category)
                    && valid_text(&quote.unit)
                    && quote.exalted.is_none_or(valid_price)
                    && quote.original.is_none_or(valid_price)
            })
    }
}

pub fn bind_quotes(host: &HostChannel, data: &Path, fixture_port: Option<u16>) {
    let directory = data.join("currency-market-v1");
    let locks = [Mutex::new(()), Mutex::new(())];
    bind(host, "currencyMarket.read", move |args| {
        let request: Request =
            serde_json::from_value(args).map_err(|_| "Invalid currency market request")?;
        let _guard = locks[usize::from(request.realm == Realm::Global)]
            .lock()
            .map_err(|e| e.to_string())?;
        let path = directory.join(request.realm.cache());
        state(&path, request, now_ms(), || {
            fetch_snapshot(request.realm, fixture_port)
        })
    });
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn state(
    path: &Path,
    request: Request,
    now: u64,
    fetch: impl FnOnce() -> Result<Snapshot, &'static str>,
) -> Result<Value, String> {
    let realm = request.realm;
    let cache = library::read_text(path, MAX_CACHE_BYTES)
        .ok()
        .and_then(|text| serde_json::from_str::<Snapshot>(&text).ok())
        .filter(|snapshot| {
            snapshot.valid(realm)
                && now
                    .checked_sub(snapshot.fetched_at_ms)
                    .is_some_and(|age| age <= MAX_STALE_MS)
        });
    if let Some(snapshot) = cache
        .as_ref()
        .filter(|snapshot| !request.force && now - snapshot.fetched_at_ms < FRESH_MS)
    {
        return Ok(json!({"snapshot":snapshot,"source":realm.source(),"status":"cached"}));
    }
    match fetch() {
        Ok(snapshot) if snapshot.valid(realm) => {
            let saved = serde_json::to_vec(&snapshot).is_ok_and(|bytes| {
                bytes.len() as u64 <= MAX_CACHE_BYTES && library::write_atomic(path, &bytes).is_ok()
            });
            Ok(
                json!({"snapshot":snapshot,"source":realm.source(),"status":"fresh","cacheWriteFailed":!saved}),
            )
        }
        result => {
            let error = result.err().unwrap_or(INVALID_DATA);
            cache.map(|snapshot| json!({"snapshot":snapshot,"source":realm.source(),"status":"stale","error":error}))
                .ok_or_else(|| error.into())
        }
    }
}

fn fetch_snapshot(realm: Realm, fixture: Option<u16>) -> Result<Snapshot, &'static str> {
    let get = |host, path: &str| {
        // The only debug override is a localhost port; the renderer never supplies URLs.
        let path = if fixture.is_some() {
            format!(
                "/{}{path}",
                if realm == Realm::Cn { "cn" } else { "global" }
            )
        } else {
            path.to_owned()
        };
        http::get(host, &path, fixture)
    };
    let (league, divine, rows) = match realm {
        Realm::Cn => {
            let raw = get("poecurrency.top", "/api/summary?version=2")?;
            let (divine, rows) = normalize_cn(&raw)?;
            (None, divine, rows)
        }
        Realm::Global => {
            const HOST: &str = "api.poe2scout.com";
            let leagues = get(HOST, "/poe2/Leagues")?;
            let (league, route, divine) = current_league(&leagues)?;
            let references = get(HOST, &format!("/poe2/Leagues/{route}/ReferenceCurrencies"))?;
            let pairs = get(HOST, &format!("/poe2/Leagues/{route}/SnapshotPairs"))?;
            let (divine, rows) = normalize_scout(&references, &pairs, divine)?;
            (Some(league.into()), divine, rows)
        }
    };
    Ok(Snapshot {
        version: 1,
        realm,
        league,
        fetched_at_ms: now_ms(),
        divine_in_exalted: divine,
        rows,
    })
}

fn valid_text(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

fn text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|value| valid_text(value))
}

fn valid_price(price: f64) -> bool {
    price.is_finite() && price > 0.0
}
fn positive(value: &Value) -> Option<f64> {
    value.as_f64().filter(|&price| valid_price(price))
}

fn mean(a: Option<f64>, b: Option<f64>) -> Option<f64> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.sqrt() * b.sqrt()),
        _ => a.or(b),
    }
}

fn cn_price(item: &Value) -> Option<f64> {
    let avg = mean(positive(&item["buy_avg"]), positive(&item["sell_avg"]));
    let latest = mean(
        positive(&item["latest_buy1"]),
        positive(&item["latest_sell1"]),
    );
    if let (Some(a), Some(b)) = (avg, latest) {
        if a.max(b) / a.min(b) <= 5.0 {
            return mean(avg, latest);
        }
    }
    avg.or(latest)
}

fn cn_unit(item: &Value) -> String {
    text(&item["currency_unit"])
        .unwrap_or("e")
        .to_ascii_lowercase()
}

fn normalize_cn(raw: &Value) -> Result<(Option<f64>, Vec<Quote>), &'static str> {
    let groups = raw.as_array().ok_or(INVALID_DATA)?;
    let items = || {
        groups
            .iter()
            .filter_map(|group| group["items"].as_array().map(|items| (group, items)))
            .flat_map(|(group, items)| items.iter().map(move |item| (group, item)))
    };
    let find = |name: &str| {
        items().map(|(_, item)| item).find(|item| {
            text(&item["engname"]).is_some_and(|english| english.eq_ignore_ascii_case(name))
        })
    };
    let divine = find("Divine Orb")
        .filter(|item| cn_unit(item) == "e")
        .and_then(cn_price);
    let chaos = find("Chaos Orb").and_then(|item| match cn_unit(item).as_str() {
        "e" => cn_price(item),
        "d" => Some(cn_price(item)? * divine?),
        _ => None,
    });
    let mut rows = BTreeMap::new();
    for (group, item) in items() {
        let english = text(&item["engname"]);
        let Some(name) = text(&item["item_name"]).or(english) else {
            continue;
        };
        let id = english.unwrap_or(name).to_ascii_lowercase();
        let unit = cn_unit(item);
        let original = cn_price(item).filter(|&price| valid_price(price));
        let factor = match unit.as_str() {
            "e" => Some(1.0),
            "d" => divine,
            "c" => chaos,
            _ => None,
        };
        let exalted = original
            .zip(factor)
            .map(|(price, rate)| price * rate)
            .filter(|&price| valid_price(price));
        let category = text(&group["category_label"]).unwrap_or("其他");
        rows.entry(id.clone()).or_insert_with(|| Quote {
            id,
            name: name.into(),
            category: category.into(),
            exalted,
            original,
            unit,
            anomalous: item["error"] == true || positive(&item["anomaly_count"]).is_some(),
        });
        if rows.len() > MAX_ROWS {
            return Err(INVALID_DATA);
        }
    }
    Ok((divine, rows.into_values().collect()))
}

fn current_league(leagues: &Value) -> Result<(&str, &str, Option<f64>), &'static str> {
    leagues
        .as_array()
        .ok_or(INVALID_DATA)?
        .iter()
        .find_map(|league| {
            let name = text(&league["Value"])?;
            let short = text(&league["ShortName"])?;
            (league["IsCurrent"] == true
                && !name.to_ascii_lowercase().starts_with("hc ")
                && !short.to_ascii_lowercase().ends_with("hc")
                && (league["BaseCurrencyApiId"].is_null()
                    || league["BaseCurrencyApiId"] == "exalted")
                && short.len() <= 40
                && short
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'))
            .then(|| (name, short, positive(&league["DivinePrice"])))
        })
        .ok_or("Current standard league is unavailable")
}

fn observation(currency: &Value, data: &Value) -> Option<Quote> {
    let price = positive(&data["RelativePrice"])?;
    Some(Quote {
        id: text(&currency["ApiId"])?.into(),
        name: text(&currency["Text"])?.into(),
        category: text(&currency["CategoryApiId"])
            .unwrap_or("currency")
            .into(),
        exalted: Some(price),
        original: Some(price),
        unit: "e".into(),
        anomalous: false,
    })
}

fn normalize_scout(
    references: &Value,
    pairs: &Value,
    divine: Option<f64>,
) -> Result<(Option<f64>, Vec<Quote>), &'static str> {
    let mut best: BTreeMap<String, (f64, Quote)> = BTreeMap::new();
    for pair in pairs.as_array().ok_or(INVALID_DATA)? {
        for (currency, data) in [
            ("CurrencyOne", "CurrencyOneData"),
            ("CurrencyTwo", "CurrencyTwoData"),
        ] {
            let Some(quote) = observation(&pair[currency], &pair[data]) else {
                continue;
            };
            let traded = positive(&pair[data]["ValueTraded"]).unwrap_or(0.0);
            let better = best.get(&quote.id).is_none_or(|(previous, prior)| {
                traded > *previous || (traded == *previous && quote.exalted > prior.exalted)
            });
            if better {
                best.insert(quote.id.clone(), (traded, quote));
            }
        }
        if best.len() > MAX_ROWS {
            return Err(INVALID_DATA);
        }
    }
    for reference in references.as_array().ok_or(INVALID_DATA)? {
        let Some(quote) = observation(reference, reference) else {
            continue;
        };
        if quote.exalted == Some(1.0) || !best.contains_key(&quote.id) {
            best.insert(quote.id.clone(), (0.0, quote));
        }
        if best.len() > MAX_ROWS {
            return Err(INVALID_DATA);
        }
    }
    let divine = divine.or_else(|| best.get("divine").and_then(|(_, quote)| quote.exalted));
    Ok((divine, best.into_values().map(|(_, quote)| quote).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrong_realm_expired_and_invalid_quotes_cannot_replace_a_valid_cache() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cn.json");
        let request = Request {
            realm: Realm::Cn,
            force: true,
        };
        let snapshot = Snapshot {
            version: 1,
            realm: Realm::Cn,
            league: None,
            fetched_at_ms: 1000,
            divine_in_exalted: None,
            rows: vec![Quote {
                id: "chaos".into(),
                name: "Chaos Orb".into(),
                category: "Currency".into(),
                exalted: Some(3.0),
                original: Some(3.0),
                unit: "e".into(),
                anomalous: false,
            }],
        };
        assert_eq!(
            state(&path, request, 1000, || Ok(snapshot)).unwrap()["status"],
            "fresh"
        );
        assert_eq!(
            state(&path, request, 2000, || Err(INVALID_DATA)).unwrap()["status"],
            "stale"
        );
        assert_eq!(
            state(
                &path,
                Request {
                    realm: Realm::Global,
                    ..request
                },
                2000,
                || Err(INVALID_DATA)
            ),
            Err(INVALID_DATA.into())
        );
        assert_eq!(
            state(&path, request, MAX_STALE_MS + 1001, || Err(INVALID_DATA)),
            Err(INVALID_DATA.into())
        );
        let (_, rows) = normalize_cn(
            &json!([{"items":[{"item_name":"Bad quote", "buy_avg":-2, "sell_avg":0}]}]),
        )
        .unwrap();
        assert_eq!(rows[0].exalted, None);
    }
}
