//! Read-only third-party currency quotes scoped to the realm and verified league.
mod http;
mod icons;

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
const MAX_LEAGUES: usize = 128;
const INVALID_DATA: &str = "Currency provider returned invalid or empty quotes";
const SCOUT_HOST: &str = "api.poe2scout.com";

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
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    realm: Realm,
    #[serde(default)]
    force: bool,
    selection: Option<Selection>,
}

#[derive(Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase", deny_unknown_fields)]
enum Selection {
    Auto,
    Manual { slug: String },
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScoutLeague {
    name: String,
    slug: String,
    current: bool,
    divine_in_exalted: Option<f64>,
}

#[derive(Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct GlobalState {
    selected: Option<String>,
    leagues: Vec<ScoutLeague>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Snapshot {
    version: u8,
    realm: Realm,
    league: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    league_slug: Option<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source_details: Option<SourceDetails>,
}

#[derive(Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum SourceDetails {
    Cn {
        updated_at: Option<String>,
        latest_buy: Option<f64>,
        latest_sell: Option<f64>,
        average_buy: Option<f64>,
        average_sell: Option<f64>,
        average_12h_buy: Option<f64>,
        average_12h_sell: Option<f64>,
        average_24h_buy: Option<f64>,
        average_24h_sell: Option<f64>,
        average_yesterday_buy: Option<f64>,
        average_yesterday_sell: Option<f64>,
        buy_change_percent: Option<f64>,
        sell_change_percent: Option<f64>,
        previous_buy: Option<f64>,
        previous_buy_at: Option<String>,
        anomaly_count: Option<f64>,
        error_info: Option<String>,
    },
    Scout {
        pair: Option<String>,
        value_traded: Option<f64>,
        volume_traded: Option<f64>,
        stock_value: Option<f64>,
        highest_stock: Option<f64>,
    },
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
    bind(host, "currencyMarket.icon", move |args| {
        icons::read(args, fixture_port)
    });
    let directory = data.join("currency-market-v1");
    let locks = [Mutex::new(()), Mutex::new(())];
    bind(host, "currencyMarket.read", move |args| {
        let request: Request =
            serde_json::from_value(args).map_err(|_| "Invalid currency market request")?;
        let _guard = locks[usize::from(request.realm == Realm::Global)]
            .lock()
            .map_err(|e| e.to_string())?;
        match request.realm {
            Realm::Cn if request.selection.is_none() => {
                let path = directory.join(Realm::Cn.cache());
                let now = now_ms();
                state(
                    &path,
                    snapshot_at(&path, Realm::Cn, None, now),
                    request.force,
                    now,
                    || fetch_snapshot(Realm::Cn, None, fixture_port),
                )
            }
            Realm::Cn => Err("Season selection is only available for global quotes".into()),
            Realm::Global => read_global(&directory, request, fixture_port),
        }
    });
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn snapshot_at(
    path: &Path,
    realm: Realm,
    league: Option<(&ScoutLeague, bool)>,
    now: u64,
) -> Option<Snapshot> {
    library::read_text(path, MAX_CACHE_BYTES)
        .ok()
        .and_then(|text| serde_json::from_str::<Snapshot>(&text).ok())
        .filter(|snapshot| {
            snapshot.valid(realm)
                && match league {
                    Some((league, legacy)) => {
                        snapshot.league.as_deref() == Some(&league.name)
                            && (snapshot.league_slug.as_deref() == Some(&league.slug)
                                || (legacy && snapshot.league_slug.is_none()))
                    }
                    None => snapshot.league.is_none() && snapshot.league_slug.is_none(),
                }
                && now
                    .checked_sub(snapshot.fetched_at_ms)
                    .is_some_and(|age| age <= MAX_STALE_MS)
        })
}

fn state(
    path: &Path,
    cache: Option<Snapshot>,
    force: bool,
    now: u64,
    fetch: impl FnOnce() -> Result<Snapshot, &'static str>,
) -> Result<Value, String> {
    if let Some(snapshot) = cache
        .as_ref()
        .filter(|snapshot| !force && now - snapshot.fetched_at_ms < FRESH_MS)
    {
        return Ok(json!({"snapshot":snapshot,"status":"cached"}));
    }
    match fetch() {
        Ok(snapshot) if snapshot.valid(snapshot.realm) => {
            let saved = serde_json::to_vec(&snapshot).is_ok_and(|bytes| {
                bytes.len() as u64 <= MAX_CACHE_BYTES && library::write_atomic(path, &bytes).is_ok()
            });
            Ok(json!({"snapshot":snapshot,"status":"fresh","cacheWriteFailed":!saved}))
        }
        result => {
            let error = result.err().unwrap_or(INVALID_DATA);
            cache
                .map(|snapshot| json!({"snapshot":snapshot,"status":"stale","error":error}))
                .ok_or_else(|| error.into())
        }
    }
}

fn get(realm: Realm, host: &str, path: &str, fixture: Option<u16>) -> Result<Value, &'static str> {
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
}

fn fetch_snapshot(
    realm: Realm,
    league: Option<&ScoutLeague>,
    fixture: Option<u16>,
) -> Result<Snapshot, &'static str> {
    let (divine, rows) = match realm {
        Realm::Cn => {
            let raw = get(realm, "poecurrency.top", "/api/summary?version=2", fixture)?;
            normalize_cn(&raw)?
        }
        Realm::Global => {
            let league = league.ok_or("Current standard league is unavailable")?;
            let base = format!("/poe2/Leagues/{}", league.slug);
            let references = get(
                realm,
                SCOUT_HOST,
                &format!("{base}/ReferenceCurrencies"),
                fixture,
            )?;
            let pairs = get(realm, SCOUT_HOST, &format!("{base}/SnapshotPairs"), fixture)?;
            normalize_scout(&references, &pairs, league.divine_in_exalted)?
        }
    };
    Ok(Snapshot {
        version: 1,
        realm,
        league: league.map(|league| league.name.clone()),
        league_slug: league.map(|league| league.slug.clone()),
        fetched_at_ms: now_ms(),
        divine_in_exalted: divine,
        rows,
    })
}

impl GlobalState {
    fn league(&self) -> Option<&ScoutLeague> {
        match &self.selected {
            Some(slug) => self.leagues.iter().find(|league| &league.slug == slug),
            None => self.leagues.iter().find(|league| league.current),
        }
    }
}

fn global_cache(
    directory: &Path,
    league: &ScoutLeague,
    legacy: bool,
    now: u64,
) -> Option<Snapshot> {
    snapshot_at(
        &directory.join(format!("global.{}.json", league.slug)),
        Realm::Global,
        Some((league, false)),
        now,
    )
    .or_else(|| {
        if !legacy {
            return None;
        }
        snapshot_at(
            &directory.join(Realm::Global.cache()),
            Realm::Global,
            Some((league, true)),
            now,
        )
    })
}

fn read_global(directory: &Path, request: Request, fixture: Option<u16>) -> Result<Value, String> {
    let settings_path = directory.join("global-selection.v1.json");
    let mut settings = if settings_path.try_exists().map_err(|e| e.to_string())? {
        let value: GlobalState = serde_json::from_str(
            &library::read_text(&settings_path, 128 * 1024).map_err(|e| e.to_string())?,
        )
        .map_err(|_| "Invalid global currency season settings")?;
        if !valid_directory(&value.leagues)
            || value
                .selected
                .as_deref()
                .is_some_and(|slug| !valid_slug(slug))
        {
            return Err("Invalid global currency season settings".into());
        }
        value
    } else {
        GlobalState::default()
    };
    let next = match request.selection {
        Some(Selection::Auto) => None,
        Some(Selection::Manual { slug }) => {
            if !settings.leagues.iter().any(|league| league.slug == slug) {
                return Err("This currency season is not in the provider directory".into());
            }
            Some(slug)
        }
        None => settings.selected.clone(),
    };
    let mut changed = settings.selected != next;
    settings.selected = next;
    let now = now_ms();
    // Discover current ordinary leagues before fetching or falling back in automatic mode.
    let directory_error = if settings.selected.is_none()
        && (request.force
            || settings
                .league()
                .and_then(|league| global_cache(directory, league, true, now))
                .is_none_or(|cache| now - cache.fetched_at_ms >= FRESH_MS))
    {
        match get(Realm::Global, SCOUT_HOST, "/poe2/Leagues", fixture)
            .and_then(|raw| scout_leagues(&raw))
        {
            Ok(leagues) => {
                changed |= settings.leagues != leagues;
                settings.leagues = leagues;
                None
            }
            Err(error) => Some(error),
        }
    } else {
        None
    };
    if changed {
        library::write_atomic(
            &settings_path,
            &serde_json::to_vec(&settings).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
    }
    let quotes = if let Some(league) = settings.league() {
        let cache = global_cache(directory, league, settings.selected.is_none(), now);
        let path = directory.join(format!("global.{}.json", league.slug));
        state(
            &path,
            cache,
            request.force || directory_error.is_some(),
            now,
            || match directory_error {
                Some(error) => Err(error),
                None => fetch_snapshot(Realm::Global, Some(league), fixture),
            },
        )
    } else {
        Err(directory_error
            .unwrap_or("Current standard league is unavailable")
            .into())
    };
    let mut result =
        quotes.unwrap_or_else(|error| json!({"snapshot":null,"status":"failed","error":error}));
    result["leagues"] = json!(settings.leagues);
    result["selectedLeague"] = json!(settings.selected);
    Ok(result)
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
        let anomaly_count = item["anomaly_count"]
            .as_f64()
            .filter(|&count| count.is_finite() && count >= 0.0);
        rows.entry(id.clone()).or_insert_with(|| Quote {
            id,
            name: name.into(),
            category: category.into(),
            exalted,
            original,
            unit,
            anomalous: item["error"] == true || anomaly_count.is_some_and(|count| count > 0.0),
            source_details: Some(SourceDetails::Cn {
                updated_at: text(&item["latest_datetime"]).map(str::to_owned),
                latest_buy: positive(&item["latest_buy1"]),
                latest_sell: positive(&item["latest_sell1"]),
                average_buy: positive(&item["buy_avg"]),
                average_sell: positive(&item["sell_avg"]),
                average_12h_buy: positive(&item["buy_avg_12h"]),
                average_12h_sell: positive(&item["sell_avg_12h"]),
                average_24h_buy: positive(&item["buy_avg_24h"]),
                average_24h_sell: positive(&item["sell_avg_24h"]),
                average_yesterday_buy: positive(&item["buy_avg_yesterday"]),
                average_yesterday_sell: positive(&item["sell_avg_yesterday"]),
                buy_change_percent: item["buy_avg_ratio"].as_f64(),
                sell_change_percent: item["sell_avg_ratio"].as_f64(),
                previous_buy: positive(&item["prev_buy1"]),
                previous_buy_at: text(&item["prev_buy1_datetime"]).map(str::to_owned),
                anomaly_count,
                error_info: text(&item["error_info"]).map(str::to_owned),
            }),
        });
        if rows.len() > MAX_ROWS {
            return Err(INVALID_DATA);
        }
    }
    Ok((divine, rows.into_values().collect()))
}

fn valid_slug(short: &str) -> bool {
    (1..=40).contains(&short.len())
        && short
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn standard_league(name: &str, slug: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let slug = slug.to_ascii_lowercase();
    valid_slug(&slug)
        && !slug.ends_with("hc")
        && slug != "hardcore"
        && name != "hardcore"
        && !name.starts_with("hardcore ")
        && !name.starts_with("hc ")
}

fn valid_directory(leagues: &[ScoutLeague]) -> bool {
    let mut slugs = std::collections::HashSet::new();
    let mut names = std::collections::HashSet::new();
    (1..=MAX_LEAGUES).contains(&leagues.len())
        && leagues.iter().all(|league| {
            standard_league(&league.name, &league.slug)
                && valid_text(&league.name)
                && slugs.insert(league.slug.to_ascii_lowercase())
                && names.insert(league.name.to_lowercase())
        })
}

fn scout_leagues(leagues: &Value) -> Result<Vec<ScoutLeague>, &'static str> {
    let choices: Vec<_> = leagues
        .as_array()
        .ok_or(INVALID_DATA)?
        .iter()
        .filter_map(|league| {
            let name = text(&league["Value"])?;
            let short = text(&league["ShortName"])?;
            (standard_league(name, short)
                && (league["BaseCurrencyApiId"].is_null()
                    || league["BaseCurrencyApiId"] == "exalted"))
                .then(|| ScoutLeague {
                    name: name.into(),
                    slug: short.into(),
                    current: league["IsCurrent"] == true,
                    divine_in_exalted: positive(&league["DivinePrice"]),
                })
        })
        .collect();
    valid_directory(&choices)
        .then_some(choices)
        .ok_or("Currency season directory is unavailable")
}

fn observation(currency: &Value, data: &Value, pair: Option<&str>) -> Option<Quote> {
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
        source_details: Some(SourceDetails::Scout {
            pair: pair.map(str::to_owned),
            value_traded: positive(&data["ValueTraded"]),
            volume_traded: positive(&data["VolumeTraded"]),
            stock_value: data["StockValue"].as_f64(),
            highest_stock: data["HighestStock"].as_f64(),
        }),
    })
}

fn normalize_scout(
    references: &Value,
    pairs: &Value,
    divine: Option<f64>,
) -> Result<(Option<f64>, Vec<Quote>), &'static str> {
    let mut best: BTreeMap<String, (f64, Quote)> = BTreeMap::new();
    for pair in pairs.as_array().ok_or(INVALID_DATA)? {
        let left = text(&pair["CurrencyOne"]["Text"]).unwrap_or("?");
        let right = text(&pair["CurrencyTwo"]["Text"]).unwrap_or("?");
        let label = format!("{left} / {right}");
        for (currency, data) in [
            ("CurrencyOne", "CurrencyOneData"),
            ("CurrencyTwo", "CurrencyTwoData"),
        ] {
            let Some(quote) = observation(&pair[currency], &pair[data], Some(&label)) else {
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
        let Some(quote) = observation(reference, reference, None) else {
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
    #[ignore = "requires the captured currency response replay server"]
    fn replay_saved_quotes_through_host() {
        use nsh_core::{ApproxTextEngine, MountBatch, access::Capabilities};
        use nsh_engine::{Bundle, Engine, EngineConfig, MountSink};
        use std::{path::PathBuf, sync::mpsc, time::Duration};

        struct NoWindows;
        impl MountSink for NoWindows {
            fn submit(&self, _: MountBatch) {}
        }

        let port = std::env::var("SUPERPOE_CURRENCY_REPLAY_PORT")
            .unwrap()
            .parse::<u16>()
            .unwrap();
        assert!(port >= 1024);
        let data = PathBuf::from(std::env::var_os("SUPERPOE_CURRENCY_REPLAY_DATA").unwrap());
        assert!(data.is_absolute() && !data.join("currency-market-v1").exists());
        let host = HostChannel::new();
        bind_quotes(&host, &data, Some(port));
        let (send, receive) = mpsc::channel();
        host.handle("fixture.currencyResult", move |mut call| {
            let _ = send.send(call.take_data());
        });

        let mut bundle = Bundle::source(r#"
            import { host } from 'nsh';
            const equivalent = (left, right) => {
                if (left === right) return true;
                if (typeof left === 'number' && typeof right === 'number') {
                    return Math.abs(left - right) <= 1e-12 * Math.max(Math.abs(left), Math.abs(right));
                }
                if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object'
                    || Array.isArray(left) !== Array.isArray(right)) return false;
                const keys = Object.keys(left);
                return keys.length === Object.keys(right).length && keys.every(key =>
                    Object.prototype.hasOwnProperty.call(right, key) && equivalent(left[key], right[key]));
            };
            (async () => {
                for (const realm of ['cn', 'global']) {
                    try {
                        const fresh = await host.call('currencyMarket.read', { realm, force: true }, { timeout: 0 });
                        const cached = await host.call('currencyMarket.read', { realm }, { timeout: 0 });
                        host.post('fixture.currencyResult', {
                            realm, fresh: fresh.status, cached: cached.status,
                            equivalentSnapshot: equivalent(fresh.snapshot, cached.snapshot),
                            wroteCache: fresh.cacheWriteFailed === false,
                        });
                    } catch (error) {
                        host.post('fixture.currencyResult', { realm, error: String(error) });
                    }
                }
            })();
        "#.to_owned());
        bundle.policy.declared = Some(
            Capabilities::from_json(&json!({
                "host": ["currencyMarket.read", "fixture.currencyResult"],
            }))
            .unwrap(),
        );
        let mut config = EngineConfig::new(bundle);
        config.host = host;
        let _engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();
        for realm in ["cn", "global"] {
            let result = receive
                .recv_timeout(Duration::from_secs(40))
                .expect("no headless currency IPC result");
            assert_eq!(
                result,
                json!({"realm":realm,"fresh":"fresh","cached":"cached","equivalentSnapshot":true,"wroteCache":true})
            );
        }
        println!(
            "PASS headless currencyMarket.read: fresh and cached quotes match in both realms (relative tolerance 1e-12)"
        );
    }

    #[test]
    fn global_cache_requires_both_season_identifiers_and_manual_mode_never_uses_legacy() {
        let dir = tempfile::tempdir().unwrap();
        let league = ScoutLeague {
            name: "Target season".into(),
            slug: "target".into(),
            current: true,
            divine_in_exalted: None,
        };
        let mut snapshot = json!({"version":1,"realm":"global","league":"Target season","fetchedAtMs":1000,
            "divineInExalted":null,"rows":[{"id":"orb","name":"Orb","category":"Currency",
            "exalted":2,"original":2,"unit":"e","anomalous":false}]});
        let legacy = dir.path().join(Realm::Global.cache());
        let partition = dir.path().join("global.target.json");
        let save = |path: &Path, snapshot: &Value| {
            library::write_atomic(path, &serde_json::to_vec(snapshot).unwrap()).unwrap();
        };
        save(&legacy, &snapshot);
        assert!(global_cache(dir.path(), &league, false, 2000).is_none());
        assert!(global_cache(dir.path(), &league, true, 2000).is_some());
        snapshot["leagueSlug"] = json!("other");
        save(&partition, &snapshot);
        assert!(global_cache(dir.path(), &league, false, 2000).is_none());
        snapshot["leagueSlug"] = json!("target");
        snapshot["league"] = json!("Other season");
        save(&partition, &snapshot);
        assert!(global_cache(dir.path(), &league, false, 2000).is_none());
        snapshot["league"] = json!("Target season");
        save(&partition, &snapshot);
        assert!(global_cache(dir.path(), &league, false, 2000).is_some());
    }

    #[test]
    fn wrong_realm_expired_and_invalid_quotes_cannot_replace_a_valid_cache() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cn.json");
        let request = Request {
            realm: Realm::Cn,
            force: true,
            selection: None,
        };
        let snapshot = Snapshot {
            version: 1,
            realm: Realm::Cn,
            league: None,
            league_slug: None,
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
                source_details: None,
            }],
        };
        assert_eq!(
            state(&path, None, request.force, 1000, || Ok(snapshot)).unwrap()["status"],
            "fresh"
        );
        assert_eq!(
            state(
                &path,
                snapshot_at(&path, request.realm, None, 2000),
                request.force,
                2000,
                || Err(INVALID_DATA)
            )
            .unwrap()["status"],
            "stale"
        );
        assert_eq!(
            state(
                &path,
                snapshot_at(&path, Realm::Global, None, 2000),
                request.force,
                2000,
                || Err(INVALID_DATA)
            ),
            Err(INVALID_DATA.into())
        );
        assert_eq!(
            state(
                &path,
                snapshot_at(&path, Realm::Cn, None, MAX_STALE_MS + 1001),
                request.force,
                MAX_STALE_MS + 1001,
                || Err(INVALID_DATA)
            ),
            Err(INVALID_DATA.into())
        );
        let (_, rows) = normalize_cn(
            &json!([{"items":[{"item_name":"Bad quote", "buy_avg":-2, "sell_avg":0}]}]),
        )
        .unwrap();
        assert_eq!(rows[0].exalted, None);
    }
}
