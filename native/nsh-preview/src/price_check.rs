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
    localized: bool,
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
            "itemClass":self.identity.item_class, "rarity":self.identity.rarity, "localized":self.identity.localized, "modifiers":self.identity.modifiers})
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
    single_value(text)
}

fn single_value(text: &str) -> Option<f64> {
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
            localized: false,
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
    let mut lines = raw
        .trim_start_matches('\u{feff}')
        .trim_start()
        .lines()
        .map(str::trim);
    let header_lines: Vec<_> = lines.by_ref().take(header).collect();
    let item_class = header_lines
        .into_iter()
        .find_map(|line| {
            let (key, value) = line.split_once([':', '：'])?;
            matches!(key, "物品类别" | "物品類別" | "物品種類").then(|| value.trim().to_owned())
        })
        .unwrap_or_default();
    lines.next(); // Rarity header.
    let mut lines = lines.filter(|line| !line.is_empty()).peekable();
    let mut names = Vec::new();
    while let Some(line) = lines.next_if(|line| !localized_section_boundary(line)) {
        names.push(line);
        if names.len() > 2 {
            return Err("price-invalid-item");
        }
    }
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
        item_class,
        localized: true,
        modifiers: localized_modifiers(lines),
    })
}

fn localized_section_boundary(line: &str) -> bool {
    line.starts_with("--------")
        || line.starts_with('{')
        || line.split_once([':', '：']).is_some_and(|(key, _)| {
            matches!(
                key,
                "需求"
                    | "插槽"
                    | "物品等级"
                    | "物品等級"
                    | "品质"
                    | "品質"
                    | "护甲"
                    | "護甲"
                    | "闪避值"
                    | "閃避值"
                    | "能量护盾"
                    | "能量護盾"
                    | "物理伤害"
                    | "物理傷害"
                    | "元素伤害"
                    | "元素傷害"
                    | "暴击率"
                    | "暴擊率"
                    | "每秒攻击次数"
                    | "每秒攻擊次數"
            )
        })
}

fn localized_modifiers<'a>(lines: impl Iterator<Item = &'a str>) -> Vec<PriceModifier> {
    // Without an explicit prefix/suffix heading a localized line can be an implicit, rune or property.
    let mut modifiers = Vec::new();
    let mut block = Vec::new();
    let mut explicit = false;
    let flush =
        |block: &mut Vec<&str>, modifiers: &mut Vec<PriceModifier>, explicit: bool| {
            let single_explicit = explicit && block.len() == 1;
            modifiers.extend(block.drain(..).take(64 - modifiers.len()).map(|text| {
                PriceModifier {
                    text: text.to_owned(),
                    min: single_explicit.then(|| localized_minimum(text)).flatten(),
                }
            }));
        };
    for line in lines {
        if matches!(
            line,
            "已腐化" | "已污染" | "被腐化" | "双重腐化" | "雙重腐化" | "圣化" | "聖化" | "分裂"
        ) {
            break;
        }
        if localized_section_boundary(line) {
            flush(&mut block, &mut modifiers, explicit);
            explicit = line
                .strip_prefix('{')
                .and_then(|line| line.strip_suffix('}'))
                .is_some_and(|heading| {
                    let heading = heading.trim_start();
                    ["前缀", "前綴", "后缀", "後綴"]
                        .iter()
                        .any(|prefix| heading.starts_with(prefix))
                        && ![
                            "亵渎", "褻瀆", "裂", "碎", "制作", "製作", "打造", "工艺", "工藝",
                            "精华", "精華", "强化", "強化", "符文",
                        ]
                        .iter()
                        .any(|tag| heading.contains(tag))
                });
        } else if line.len() <= 512 {
            block.push(line);
        } else {
            // A partially visible block is not a single known stat.
            explicit = false;
        }
    }
    flush(&mut block, &mut modifiers, explicit);
    modifiers
}

fn localized_minimum(text: &str) -> Option<f64> {
    if text.contains(['—', '（', '）']) || text.ends_with("(符文)") {
        return None;
    }
    if let Some((prefix, rest)) = text.split_once('(') {
        let (range, suffix) = rest.split_once(')')?;
        let (low, high) = range.split_once('-')?;
        let low = low.trim().parse::<f64>().ok()?;
        let high = high.trim().parse::<f64>().ok()?;
        let value = single_value(prefix)?;
        if suffix.bytes().any(|b| b.is_ascii_digit()) || !(low..=high).contains(&value) {
            return None;
        }
        Some(value)
    } else {
        single_value(text)
    }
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
    fn localized_advanced_clipboard_uses_only_plain_single_explicit_rolls() {
        let text = "物品类别：戒指\n稀有度：稀有\n风暴之环\n金光戒指\n物品等级：75\n+3 魔力上限\n{ 前缀属性 }\n+176(165-179) 魔力上限\n{ 后缀属性 }\n+99(1-2) 魔力上限\n{ 后缀属性（破碎） }\n+20 魔力上限\n{ 後綴屬性 }\n+5最大魔力\n+3最大生命";
        let (header, rarity, _) = rarity_header(text).unwrap();
        let item = localized_identity(text, header, rarity, Realm::Cn).unwrap();
        assert_eq!(item.base, "金光戒指");
        assert_eq!(item.canonical_base, "Gold Ring");
        assert_eq!(item.item_class, "戒指");
        assert_eq!(
            item.modifiers
                .iter()
                .map(|modifier| modifier.min)
                .collect::<Vec<_>>(),
            vec![None, Some(176.0), None, None, None, None]
        );
    }

    #[test]
    #[ignore = "driven by the localized affix CI smoke step"]
    fn localized_affixes_loopback() {
        use std::{
            io::{BufRead, BufReader, Write},
            process::{Command, Stdio},
        };
        const STAT: &str = "explicit.stat_1050105434";
        const LEAGUE: &str = "China Affix + 赛季";
        let app = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let mut fixture = Command::new("node")
            .arg(app.join("smoke-localized-affixes.mjs"))
            .arg(PathBuf::from(env!("OUT_DIR")).join("price-affixes.json"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut input = fixture.stdin.take().unwrap();
        let mut output = BufReader::new(fixture.stdout.take().unwrap());
        let mut receive = || {
            let mut line = String::new();
            output.read_line(&mut line).unwrap();
            serde_json::from_str::<Value>(&line).expect("fixture returned JSON")
        };
        let mut send = |value: Value| {
            writeln!(input, "{value}").unwrap();
            input.flush().unwrap();
        };
        let port = u16::try_from(receive()["port"].as_u64().unwrap()).unwrap();
        let routes = Routes::new(Realm::Cn, Some(port));
        let path = routes.trade_path();
        let page = format!("{}{path}", routes.origin());
        let header = "物品类别：戒指\n稀有度：稀有\n风暴之环\n金光戒指\n物品等级：75\n";
        let recognized = "{ 基底属性 }\n+17 魔力上限\n{ 前缀属性 }\n+176(165-179) 魔力上限\n";
        let unknown = "{ 后缀属性 }\n+9 虚构词缀";
        let parser = PriceCheck::new(
            app.parent().unwrap().parent().unwrap().into(),
            Default::default(),
        );
        let draft = |body: &str| {
            let args = json!({"realm":"cn", "league":LEAGUE, "text":format!("{header}{body}")});
            let request = PriceRequest::parse(&args, Realm::Cn).unwrap();
            AffixDraft::new(
                Realm::Cn,
                page.clone(),
                request.league,
                parser.parse_item(&request.text, Realm::Cn).unwrap(),
            )
        };
        let draft_with_known = draft(&format!("{recognized}{unknown}"));
        let unknown_only = draft(unknown);
        send(
            json!({ "draft":draft_with_known.review(), "unknown":unknown_only.review(), "league":LEAGUE, "page":page }),
        );
        let reviews = receive();
        assert_eq!(reviews["review"]["omitted"], 2);
        assert_eq!(reviews["unknown"]["omitted"], 1);
        assert_eq!(reviews["unknown"]["filters"], json!([]));
        let filters = reviews["review"]["filters"].as_array().unwrap();
        assert_eq!(
            filters,
            &[json!({"id":STAT, "index":1, "text":"+176(165-179) 魔力上限", "min":176})]
        );
        let selected = json!({ "id":reviews["review"]["id"], "realm":"cn", "selections":[{"id":filters[0]["id"], "index":filters[0]["index"]}] });
        let (draft, stats) = draft_with_known
            .confirm(&selected, Realm::Cn, &page)
            .expect("review confirms on originating page");
        send(json!({ "script":quote_expression(&routes, &path, LEAGUE, &draft.identity, &stats) }));
        let response = receive();
        assert!(fixture.wait().unwrap().success());
        assert_eq!(response["foreignPage"]["state"], "price-page");
        assert_eq!(
            response["missingStat"]["state"],
            "price-affixes-unavailable"
        );
        let (status, event) = quote_response(
            response["quote"].clone(),
            Realm::Cn,
            LEAGUE,
            &draft.identity.base,
            stats.len(),
        );
        assert_eq!(status, "price-ready");
        let event = event.unwrap();
        assert_eq!(
            event,
            json!({"realm":"cn", "league":LEAGUE,"base":"金光戒指","affixCount":1,"total":3,
            "listings":[{"id":"verified","amount":31.0,"currency":"chaos"}]})
        );
        let evidence = json!({ "platform":format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
            "ui":"not exercised", "transport":"loopback HTTP marketplace", "realm":event["realm"], "league":LEAGUE,
            "omitted":reviews["review"]["omitted"], "unknownOnlyFilters":reviews["unknown"]["filters"],
            "foreignPageRejected":true, "missingStatBlockedSearch":true, "wrongLeagueListingExcluded":true,
            "search":response["search"], "verifiedPrices":[event["listings"][0]["amount"].clone()], "currency":"chaos" });
        let evidence = serde_json::to_string_pretty(&evidence).unwrap();
        if let Some(path) = std::env::var_os("SUPERPOE_LOCALIZED_AFFIX_EVIDENCE") {
            std::fs::write(path, format!("{evidence}\n")).unwrap();
        }
        println!("{evidence}");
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
            localized: false,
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
