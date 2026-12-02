//! Preview price check: parsed equipment identity, scoped to the active marketplace realm.
use crate::{
    LuaRuntime,
    market_realm::Realm,
    market_search::{Routes, page_expression, valid_league},
    run_lua,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        OnceLock,
        atomic::{AtomicU32, Ordering},
    },
};

#[derive(Deserialize)]
struct BaseCatalog {
    china: HashMap<String, String>,
    canonical: HashMap<String, String>,
}

fn base_catalog() -> &'static BaseCatalog {
    static BASES: OnceLock<BaseCatalog> = OnceLock::new();
    BASES.get_or_init(|| {
        serde_json::from_str(include_str!(concat!(
            env!("OUT_DIR"),
            "/price-check-cn.json"
        )))
        .expect("build produced the item name maps")
    })
}

pub(crate) fn rarity_header(text: &str) -> Option<(usize, &str, bool)> {
    text.trim_start_matches('\u{feff}')
        .trim_start()
        .lines()
        .take(3)
        .enumerate()
        .find_map(|(index, line)| {
            let (label, value) = line.split_once([':', '：'])?;
            let value = value.trim();
            if value.is_empty() {
                return None;
            }
            match label.trim() {
                "Rarity" => Some((index, value, false)),
                "稀有度" => Some((index, value, true)),
                _ => None,
            }
        })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PriceRequest {
    realm: String,
    pub league: String,
    pub text: String,
}

impl PriceRequest {
    pub fn parse(args: &Value, realm: Realm) -> Result<Self, &'static str> {
        let mut request: Self =
            serde_json::from_value(args.clone()).map_err(|_| "price-invalid-item")?;
        if request.realm != realm.profile() {
            return Err("price-wrong-realm");
        }
        request.league = request.league.trim().to_owned();
        if !valid_league(&request.league) {
            return Err("price-invalid-league");
        }
        request.text = request
            .text
            .trim_start_matches('\u{feff}')
            .trim()
            .to_owned();
        if request.text.len() > 100_000 || rarity_header(&request.text).is_none() {
            return Err("price-invalid-item");
        }
        Ok(request)
    }
}

pub struct PriceCheck {
    repo: PathBuf,
    runtime: LuaRuntime,
}

pub struct PriceIdentity {
    pub base: String,
    pub rarity: &'static str,
    pub canonical_base: String,
    pub item_class: String,
    pub modifiers: Vec<PriceModifier>,
}

#[derive(Serialize)]
pub struct PriceModifier {
    pub text: String,
    pub min: Option<f64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PriceSelection {
    pub index: usize,
    pub id: String,
}

pub struct AffixDraft {
    id: u32,
    realm: Realm,
    pub page: String,
    pub league: String,
    pub identity: PriceIdentity,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AffixRequest {
    id: u32,
    realm: String,
    selections: Vec<PriceSelection>,
}

impl AffixDraft {
    pub fn new(realm: Realm, page: String, league: String, identity: PriceIdentity) -> Self {
        // A new pane or a different realm cannot reuse another review's identifier.
        static NEXT_DRAFT: AtomicU32 = AtomicU32::new(1);
        Self {
            id: NEXT_DRAFT.fetch_add(1, Ordering::Relaxed),
            realm,
            page,
            league,
            identity,
        }
    }

    pub fn review(&self) -> Value {
        json!({"realm":self.realm.profile(), "id":self.id, "base":self.identity.canonical_base,
            "itemClass":self.identity.item_class, "rarity":self.identity.rarity, "modifiers":self.identity.modifiers})
    }

    pub fn confirm(self, args: &Value, realm: Realm, page: &str) -> Option<(Self, Vec<PriceStat>)> {
        let request: AffixRequest = serde_json::from_value(args.clone()).ok()?;
        if self.id != request.id
            || self.realm != realm
            || request.realm != realm.profile()
            || self.page != page
        {
            return None;
        }
        let stats = self.identity.stats(request.selections)?;
        Some((self, stats))
    }
}

#[derive(Serialize)]
pub struct PriceStat {
    id: String,
    value: PriceMinimum,
}

#[derive(Serialize)]
struct PriceMinimum {
    min: f64,
}

impl PriceIdentity {
    pub fn query(&self, stats: &[PriceStat]) -> Value {
        let group = if stats.is_empty() {
            json!([])
        } else {
            json!([{"type":"and", "filters":stats}])
        };
        json!({"query": {
            "status": {"option":"securable"}, "type":self.base, "stats":group,
            "filters": {
                "type_filters": {"disabled":false,"filters":{"rarity":{"option":self.rarity}}},
                "trade_filters": {"disabled":false,"filters":{"sale_type":{"option":"priced"}}},
            },
        }, "sort":{"price":"asc"}})
    }

    pub fn stats(&self, selections: Vec<PriceSelection>) -> Option<Vec<PriceStat>> {
        if !(1..=20).contains(&selections.len()) {
            return None;
        }
        let mut ids = HashSet::new();
        let mut indices = HashSet::new();
        selections
            .into_iter()
            .map(|selection| {
                let code = selection.id.strip_prefix("explicit.stat_")?;
                if code.is_empty()
                    || code.len() > 16
                    || !code.bytes().all(|b| b.is_ascii_digit())
                    || !indices.insert(selection.index)
                    || !ids.insert(selection.id.clone())
                {
                    return None;
                }
                let min = self.modifiers.get(selection.index)?.min?;
                Some(PriceStat {
                    id: selection.id,
                    value: PriceMinimum { min },
                })
            })
            .collect()
    }
}

fn modifier_minimum(modifier: &Value, text: &str) -> Option<f64> {
    if modifier["group"] != "explicit"
        || modifier["unsupported"] != false
        || !modifier["sourceTags"].as_array().is_some_and(Vec::is_empty)
    {
        return None;
    }
    let mut values = text
        .split(|c: char| !c.is_ascii_digit() && !matches!(c, '+' | '-' | '.'))
        .filter(|part| part.bytes().any(|b| b.is_ascii_digit()));
    let value = values.next()?.parse::<f64>().ok()?;
    (values.next().is_none() && value.is_finite() && value >= 0.0 && value <= 1_000_000.0)
        .then_some(value)
}

impl PriceCheck {
    pub fn new(repo: PathBuf, runtime: LuaRuntime) -> Self {
        Self { repo, runtime }
    }

    pub fn parse_item(&self, raw: &str, realm: Realm) -> Result<PriceIdentity, &'static str> {
        if let Some((line, rarity, true)) = rarity_header(raw) {
            return localized_identity(raw, line, rarity, realm);
        }
        let item = run_lua(&self.repo, &self.runtime, false, |lua| {
            lua.normalize_item(raw)
        })
        .map_err(|_| "price-invalid-item")?;
        let view = &item["view"];
        let base = view["baseType"]
            .as_str()
            .filter(|base| {
                !base.is_empty()
                    && base.len() <= 160
                    && base.is_ascii()
                    && !base.chars().any(char::is_control)
            })
            .ok_or("price-invalid-item")?;
        let rarity = match view["rarity"].as_str() {
            Some("NORMAL") => "normal",
            Some("MAGIC") => "magic",
            Some("RARE") => "rare",
            _ => return Err("price-unsupported-item"),
        };
        Ok(PriceIdentity {
            base: realm_base(base, realm)?.to_owned(),
            rarity,
            canonical_base: base.to_owned(),
            item_class: view["itemClass"].as_str().unwrap_or_default().to_owned(),
            modifiers: view["modifiers"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|modifier| {
                    let text = modifier["text"].as_str()?.to_owned();
                    (text.len() <= 512).then(|| PriceModifier {
                        min: modifier_minimum(modifier, &text),
                        text,
                    })
                })
                .take(64)
                .collect(),
        })
    }
}

fn realm_base(base: &str, realm: Realm) -> Result<&str, &'static str> {
    match realm {
        Realm::Global => Ok(base),
        Realm::Cn => base_catalog()
            .china
            .get(base)
            .map(String::as_str)
            .filter(|name| !name.is_ascii())
            .ok_or("price-unsupported-item"),
    }
}

fn localized_identity(
    raw: &str,
    header: usize,
    rarity: &str,
    realm: Realm,
) -> Result<PriceIdentity, &'static str> {
    let rarity = match rarity {
        "普通" => "normal",
        "魔法" => "magic",
        "稀有" => "rare",
        _ => return Err("price-unsupported-item"),
    };
    let names: Vec<_> = raw
        .trim_start_matches('\u{feff}')
        .trim_start()
        .lines()
        .skip(header + 1)
        .map(str::trim)
        .take_while(|line| !line.starts_with("--------"))
        .filter(|line| !line.is_empty())
        .take(3)
        .collect();
    let base = match names.as_slice() {
        [base] if rarity != "rare" => *base,
        [_, base] if rarity != "normal" => *base,
        _ => return Err("price-invalid-item"),
    };
    let canonical_base = base_catalog()
        .canonical
        .get(base)
        .ok_or("price-unsupported-item")?;
    Ok(PriceIdentity {
        base: realm_base(canonical_base, realm)?.to_owned(),
        rarity,
        canonical_base: canonical_base.clone(),
        item_class: String::new(),
        modifiers: Vec::new(),
    })
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PriceResult {
    pub total: u64,
    pub listings: Vec<PriceListing>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PriceListing {
    pub id: String,
    pub amount: f64,
    pub currency: String,
}

impl PriceResult {
    pub fn valid(&self) -> bool {
        self.listings.len() <= 10
            && self.total >= self.listings.len() as u64
            && self.listings.iter().all(|listing| {
                crate::market_search::valid_id(&listing.id, 160)
                    && listing.amount.is_finite()
                    && listing.amount >= 0.0
                    && crate::market_search::valid_id(&listing.currency, 32)
            })
    }
}

pub fn quote_expression(
    routes: &Routes,
    page: &str,
    league: &str,
    identity: &PriceIdentity,
    stats: &[PriceStat],
) -> String {
    let input = json!({"origin":routes.origin(), "pagePath":page, "league":league,
        "leaguesPath":routes.reference_path("leagues"), "itemsPath":routes.reference_path("items"), "statsPath":routes.reference_path("stats"),
        "searchPath":routes.search_path(league), "fetchPrefix":routes.fetch_prefix(),
        "rarity":identity.rarity, "body":identity.query(stats)});
    page_expression(include_str!("market_price_check.js"), &input)
}

pub fn quote_response(
    mut value: Value,
    realm: Realm,
    league: &str,
    base: &str,
    affix_count: usize,
) -> (&'static str, Option<Value>) {
    let status = match value["state"].as_str() {
        Some("price-page") => "price-page",
        Some("price-invalid-league") => "price-invalid-league",
        Some("price-leagues-failed") => "price-leagues-failed",
        Some("price-items-failed") => "price-items-failed",
        Some("price-affixes-unavailable") => "price-affixes-unavailable",
        Some("price-unsupported-item") => "price-unsupported-item",
        Some("price-fetch-failed") => "price-fetch-failed",
        Some(state @ ("price-empty" | "price-ready")) => {
            let (status, result) = if state == "price-empty" {
                (
                    "price-empty",
                    PriceResult {
                        total: 0,
                        listings: vec![],
                    },
                )
            } else {
                let Ok(result) = serde_json::from_value::<PriceResult>(value["result"].take())
                else {
                    return ("price-fetch-failed", None);
                };
                if !result.valid() || result.listings.is_empty() {
                    return ("price-fetch-failed", None);
                }
                ("price-ready", result)
            };
            return (
                status,
                Some(
                    json!({"realm":realm.profile(), "league":league, "affixCount":affix_count,
                "base":base, "total":result.total, "listings":result.listings}),
                ),
            );
        }
        _ => "price-search-failed",
    };
    (status, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_rejects_cross_realm_and_invalid_league_before_parsing() {
        let args = json!({"realm":"global", "league":"Fixture + 赛季", "text":"Rarity: Rare\nAmethyst Ring"});
        assert!(PriceRequest::parse(&args, Realm::Global).is_ok());
        assert_eq!(
            PriceRequest::parse(&args, Realm::Cn).err(),
            Some("price-wrong-realm")
        );
        let mut bad = args;
        bad["league"] = json!("League/Other");
        assert_eq!(
            PriceRequest::parse(&bad, Realm::Global).err(),
            Some("price-invalid-league")
        );
    }

    #[test]
    fn native_quote_and_affix_review_use_same_realm_search_fetch_offline() {
        use std::{
            io::Write,
            process::{Command, Stdio},
            sync::{Arc, Mutex},
        };
        let app = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let repo = app.parent().unwrap().parent().unwrap().to_owned();
        let price_check = PriceCheck::new(repo, Arc::new(Mutex::new(None)));
        let text = "Rarity: RARE\nVerified global item\nAmethyst Ring\nItem Level: 75\nLevelReq: 20\nImplicits: 0\n+20 to maximum Mana";
        let league = "Fixture + 赛季";
        for (realm, wrong_realm, base, amount) in [
            (Realm::Cn, Realm::Global, "紫晶戒指", 7),
            (Realm::Global, Realm::Cn, "Amethyst Ring", 11),
        ] {
            let draft = json!({"realm":realm.profile(),"league":league,"text":text});
            assert_eq!(
                PriceRequest::parse(&draft, wrong_realm).err(),
                Some("price-wrong-realm")
            );
            let request = PriceRequest::parse(&draft, realm).unwrap();
            let identity = price_check
                .parse_item(&request.text, realm)
                .expect("locked PoB parses the fixture item");
            assert_eq!(identity.base, base);
            assert_eq!(identity.rarity, "rare");
            let routes = Routes::new(realm, None);
            let page = format!("{}/trade2", routes.origin());
            let fixture = |identity: &PriceIdentity, stats: &[PriceStat], stat_id: Option<&str>| {
                let affix_count = stats.len();
                let script = quote_expression(&routes, "/trade2", league, identity, stats);
                let mut fixture = Command::new("node")
                    .arg(app.join("smoke-market-price.mjs"))
                    .args([realm.profile(), league])
                    .args(stat_id)
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .unwrap();
                fixture
                    .stdin
                    .take()
                    .unwrap()
                    .write_all(script.as_bytes())
                    .unwrap();
                let output = fixture.wait_with_output().unwrap();
                assert!(
                    output.status.success(),
                    "{}",
                    String::from_utf8_lossy(&output.stderr)
                );
                let value = serde_json::from_slice(&output.stdout).unwrap();
                let (status, event) =
                    quote_response(value, realm, &request.league, &identity.base, affix_count);
                assert_eq!(status, "price-ready");
                assert_eq!(
                    event.unwrap(),
                    json!({"realm":realm.profile(), "league":league, "base":base,
                    "affixCount":affix_count, "total":1, "listings":[{"id":format!("{}-listing", realm.profile()), "amount":amount as f64, "currency":"exalted"}]})
                );
            };
            fixture(&identity, &[], None);
            let stat = "explicit.stat_1050105434";
            let make_draft = || {
                AffixDraft::new(
                    realm,
                    page.clone(),
                    league.into(),
                    price_check.parse_item(&request.text, realm).unwrap(),
                )
            };
            let confirm = |draft: &AffixDraft, confirm_realm: Realm, id: &str| {
                json!({
                    "id":draft.review()["id"], "realm":confirm_realm.profile(), "selections":[{"id":id,"index":0}]
                })
            };
            let draft = make_draft();
            let args = confirm(&draft, wrong_realm, stat);
            assert!(draft.confirm(&args, realm, &page).is_none());
            let draft = make_draft();
            let args = confirm(&draft, realm, "invalid-id");
            assert!(draft.confirm(&args, realm, &page).is_none());
            let draft = make_draft();
            let args = confirm(&draft, realm, stat);
            assert!(
                draft
                    .confirm(&args, realm, "https://invalid.test/trade2")
                    .is_none()
            );
            let draft = make_draft();
            let args = confirm(&draft, realm, stat);
            assert!(
                make_draft().confirm(&args, realm, &page).is_none(),
                "stale identifiers are rejected"
            );
            let (draft, stats) = draft
                .confirm(&args, realm, &page)
                .expect("valid current review");
            fixture(&draft.identity, &stats, Some(stat));
        }
    }

    #[test]
    fn affix_stat_bounds_come_from_parsed_item_and_reject_invalid_choices() {
        let mut modifier = json!({"group":"explicit", "unsupported":false, "sourceTags":[]});
        assert_eq!(
            modifier_minimum(&modifier, "+20 to maximum Mana"),
            Some(20.0)
        );
        assert_eq!(
            modifier_minimum(&modifier, "Adds 1 to 3 Physical Damage to Attacks"),
            None
        );
        assert_eq!(modifier_minimum(&modifier, "-20 to maximum Mana"), None);
        modifier["sourceTags"] = json!(["fractured"]);
        assert_eq!(modifier_minimum(&modifier, "+20 to maximum Mana"), None);
        let item = PriceIdentity {
            base: "Amethyst Ring".into(),
            rarity: "rare",
            canonical_base: "Amethyst Ring".into(),
            item_class: "Ring".into(),
            modifiers: vec![
                PriceModifier {
                    text: "Mana".into(),
                    min: Some(20.0),
                },
                PriceModifier {
                    text: "Other".into(),
                    min: None,
                },
            ],
        };
        let choice = |index| PriceSelection {
            index,
            id: "explicit.stat_1050105434".into(),
        };
        let stats = item
            .stats(vec![choice(0)])
            .expect("eligible parsed modifier");
        assert_eq!(
            item.query(&stats)["query"]["stats"][0]["filters"][0]["value"]["min"],
            json!(20.0)
        );
        assert!(item.stats(vec![choice(1)]).is_none());
        assert!(item.stats(vec![choice(0), choice(0)]).is_none());
    }
}
