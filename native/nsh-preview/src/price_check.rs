//! Preview price check: parsed equipment identity, scoped to the active marketplace realm.
use crate::{
    LuaRuntime,
    market_favorites::{FavoriteItemIdentity, FavoriteScope, ListingRef},
    market_realm::Realm,
    market_search::{Routes, page_expression, valid_id, valid_league},
    run_lua,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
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
    #[serde(default, rename = "itemStates")]
    pub item_states: PriceItemStates,
    #[serde(default, rename = "tradeFilters")]
    pub trade_filters: PriceTradeFilters,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(transparent)]
pub struct PriceItemStates(BTreeMap<PriceItemState, PriceStateOption>);

#[derive(Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all(deserialize = "camelCase", serialize = "snake_case"))]
enum PriceItemState {
    Mirrored,
    Corrupted,
    TwiceCorrupted,
    Identified,
    #[serde(rename(serialize = "fractured_item"))]
    Fractured,
    Crafted,
    Mutated,
    Desecrated,
    Veiled,
    Sanctified,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum PriceStateOption {
    True,
    False,
}

#[derive(Default)]
pub struct PriceQueryFilters {
    pub stats: Vec<PriceStat>,
    pub item_states: PriceItemStates,
    pub trade_filters: PriceTradeFilters,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PriceTradeFilters {
    price: Option<PriceBudget>,
    indexed: Option<PriceIndexed>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PriceBudget {
    min: Option<f64>,
    max: Option<f64>,
    currency: Option<String>,
}

#[derive(Deserialize, Serialize)]
enum PriceIndexed {
    #[serde(rename = "1day")]
    Day,
    #[serde(rename = "3days")]
    ThreeDays,
    #[serde(rename = "1week")]
    Week,
    #[serde(rename = "2weeks")]
    TwoWeeks,
}

impl PriceBudget {
    fn currency(&self) -> Option<&str> {
        self.currency
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
    }

    fn range(&self) -> PriceRange {
        PriceRange {
            min: self.min,
            max: self.max,
        }
    }
}

impl PriceTradeFilters {
    fn valid(&self) -> bool {
        self.price.as_ref().is_none_or(|price| {
            price.range().valid()
                && price.min.is_none_or(|min| min >= 0.0)
                && price.max.is_none_or(|max| max >= 0.0)
                && price
                    .currency()
                    .is_none_or(|currency| valid_id(currency, 64))
        })
    }

    fn query(&self) -> Value {
        let mut filters = json!({"sale_type":{"option":"priced"}});
        if let Some(price) = &self.price
            && (price.min.is_some() || price.max.is_some() || price.currency().is_some())
        {
            let mut value = json!(price.range());
            if let Some(currency) = price.currency() {
                value["option"] = json!(currency);
            }
            filters["price"] = value;
        }
        if let Some(indexed) = &self.indexed {
            filters["indexed"] = json!({"option":indexed});
        }
        json!({"disabled":false,"filters":filters})
    }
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
        if !request.trade_filters.valid() {
            return Err("price-invalid-trade-filters");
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
    range: Option<PriceRange>,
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
    #[serde(default, rename = "itemStates")]
    item_states: PriceItemStates,
    #[serde(default, rename = "tradeFilters")]
    trade_filters: PriceTradeFilters,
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
        json!({"realm":self.realm.profile(), "league":self.league, "id":self.id, "base":self.identity.canonical_base,
            "itemClass":self.identity.item_class, "rarity":self.identity.rarity, "localized":self.identity.localized, "modifiers":self.identity.modifiers})
    }

    pub fn confirm(
        self,
        args: &Value,
        realm: Realm,
        page: &str,
    ) -> Option<(Self, PriceQueryFilters)> {
        let request: AffixRequest = serde_json::from_value(args.clone()).ok()?;
        if self.id != request.id
            || self.realm != realm
            || request.realm != realm.profile()
            || self.page != page
            || !request.trade_filters.valid()
        {
            return None;
        }
        let stats = self.identity.stats(request.selections)?;
        Some((
            self,
            PriceQueryFilters {
                stats,
                item_states: request.item_states,
                trade_filters: request.trade_filters,
            },
        ))
    }
}

#[derive(Serialize)]
pub struct PriceStat {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<PriceRange>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PriceRange {
    #[serde(skip_serializing_if = "Option::is_none")]
    min: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max: Option<f64>,
}

impl PriceRange {
    fn valid(&self) -> bool {
        self.min.is_none_or(f64::is_finite)
            && self.max.is_none_or(f64::is_finite)
            && !matches!((self.min, self.max), (Some(min), Some(max)) if min > max)
    }
}

impl PriceIdentity {
    pub fn query(&self, criteria: &PriceQueryFilters) -> Value {
        let group = if criteria.stats.is_empty() {
            json!([])
        } else {
            json!([{"type":"and", "filters":criteria.stats}])
        };
        let mut filters = json!({
            "type_filters": {"disabled":false,"filters":{"rarity":{"option":self.rarity}}},
            "trade_filters": criteria.trade_filters.query(),
        });
        if let Value::Object(mut options) = json!(criteria.item_states)
            && !options.is_empty()
        {
            for option in options.values_mut() {
                *option = json!({"option": option});
            }
            filters["misc_filters"] = json!({"disabled":false,"filters":options});
        }
        json!({"query": {
            "status": {"option":"securable"}, "type":self.base, "stats":group,
            "filters": filters,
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
                let observed = self.modifiers.get(selection.index)?.min?;
                // An omitted range keeps the original observed-roll default. An explicit
                // empty range requests the stat with no numerical bound.
                let range = selection.range.unwrap_or(PriceRange {
                    min: Some(observed),
                    max: None,
                });
                if !range.valid() {
                    return None;
                }
                Some(PriceStat {
                    id: selection.id,
                    value: (range.min.is_some() || range.max.is_some()).then_some(range),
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    detail: Option<PriceListingDetail>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PriceListingDetail {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    base_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rarity: Option<PriceListingRarity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item_level: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    socket_count: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    indexed_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    corrupted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    identified: Option<bool>,
    properties: Vec<String>,
    requirements: Vec<String>,
    modifiers: Vec<PriceListingModGroup>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum PriceListingRarity {
    Normal,
    Magic,
    Rare,
    Unique,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PriceListingModGroup {
    kind: PriceListingModKind,
    lines: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum PriceListingModKind {
    Implicit,
    Enchant,
    Rune,
    Fractured,
    Explicit,
    Crafted,
    Desecrated,
    Mutated,
}

impl PriceListingDetail {
    pub fn valid(&self) -> bool {
        let safe =
            |text: &str| text.encode_utf16().count() <= 240 && !text.chars().any(char::is_control);
        let lines = |lines: &[String]| {
            lines.len() <= 24 && lines.iter().all(|text| !text.is_empty() && safe(text))
        };
        safe(&self.name)
            && self.base_type.as_deref().is_none_or(safe)
            && self.socket_count.is_none_or(|count| count <= 12)
            && self.indexed_at.as_deref().is_none_or(|date| {
                date.len() <= 40 && chrono::DateTime::parse_from_rfc3339(date).is_ok()
            })
            && lines(&self.properties)
            && lines(&self.requirements)
            && self.modifiers.len() <= 8
            && self.modifiers.iter().all(|group| lines(&group.lines))
    }
}

impl PriceResult {
    pub fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.listings.len() <= 10
            && self.total >= self.listings.len() as u64
            && self.listings.iter().all(|listing| {
                ids.insert(&listing.id)
                    && valid_id(&listing.id, 160)
                    && listing.amount.is_finite()
                    && listing.amount >= 0.0
                    && valid_id(&listing.currency, 32)
                    && listing.detail.as_ref().is_none_or(|detail| {
                        detail.valid()
                            && matches!(
                                detail.rarity,
                                Some(
                                    PriceListingRarity::Normal
                                        | PriceListingRarity::Magic
                                        | PriceListingRarity::Rare
                                )
                            )
                    })
            })
    }
}

pub const PRICE_QUOTE_MAX_BYTES: usize = 256_000;
pub const LISTING_DETAILS: &str = include_str!("market_listing_details.js");

pub fn quote_expression(
    routes: &Routes,
    page: &str,
    league: &str,
    identity: &PriceIdentity,
    criteria: &PriceQueryFilters,
) -> String {
    let input = json!({"origin":routes.origin(), "realm":routes.realm.profile(), "pagePath":page, "league":league,
        "leaguesPath":routes.reference_path("leagues"), "itemsPath":routes.reference_path("items"), "statsPath":routes.reference_path("stats"),
        "searchPath":routes.search_path(league), "fetchPrefix":routes.fetch_prefix(),
        "rarity":identity.rarity, "body":identity.query(criteria), "maxQuoteBytes":PRICE_QUOTE_MAX_BYTES});
    let script = format!(
        "((input, request) => {}(input, request, {}))",
        include_str!("market_price_check.js").trim_end(),
        LISTING_DETAILS.trim_end(),
    );
    page_expression(&script, &input)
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

pub struct PriceListingBatch {
    batch: u32,
    realm: Realm,
    page: String,
    query: String,
    scope: FavoriteScope,
    listing_ids: HashSet<String>,
    attempted_visits: HashSet<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PriceListingRequest {
    batch: u32,
    id: String,
}

impl PriceListingBatch {
    pub fn receive(
        query: String,
        event: &mut Value,
        realm: Realm,
        page: String,
        league: String,
        identity: &PriceIdentity,
    ) -> Option<Self> {
        if !valid_id(&query, 8192) {
            return None;
        }
        let listing_ids: HashSet<_> = event["listings"]
            .as_array()?
            .iter()
            .filter(|row| !row["detail"].is_null())
            .filter_map(|row| {
                row["id"]
                    .as_str()
                    .filter(|id| id.len() >= 4)
                    .map(str::to_owned)
            })
            .collect();
        if listing_ids.is_empty() {
            return None;
        }
        static NEXT_BATCH: AtomicU32 = AtomicU32::new(1);
        let batch = NEXT_BATCH.fetch_add(1, Ordering::Relaxed);
        event["listingBatch"] = json!(batch);
        Some(Self {
            batch,
            realm,
            page,
            query,
            scope: FavoriteScope {
                league,
                exact_item: Some(FavoriteItemIdentity {
                    base: identity.base.clone(),
                    rarity: identity.rarity,
                }),
            },
            listing_ids,
            attempted_visits: HashSet::new(),
        })
    }

    pub fn resolve(
        &self,
        args: &Value,
        realm: Realm,
        page: &str,
    ) -> Option<(ListingRef, FavoriteScope)> {
        let args: PriceListingRequest = serde_json::from_value(args.clone()).ok()?;
        if args.batch != self.batch
            || self.realm != realm
            || self.page != page
            || !self.listing_ids.contains(&args.id)
        {
            return None;
        }
        Some((
            ListingRef {
                position: None,
                listing_id: args.id,
                query_id: self.query.clone(),
                realm: realm.profile().into(),
            },
            self.scope.clone(),
        ))
    }

    pub fn market_url(&self, args: &Value, routes: &Routes, page: &str) -> Option<url::Url> {
        let (listing, scope) = self.resolve(args, routes.realm, page)?;
        Some(routes.result_url(&scope.league, &listing.query_id))
    }

    pub fn begin_visit(&mut self, args: &Value, routes: &Routes, page: &str) -> Option<String> {
        let path = url::Url::parse(page).ok()?;
        let (listing, scope) = self.resolve(args, routes.realm, page)?;
        if !self.attempted_visits.insert(listing.listing_id.clone()) {
            return None;
        }
        Some(crate::market_visit::visit_expression(
            routes,
            path.path(),
            &scope.league,
            &listing.query_id,
            &listing.listing_id,
        ))
    }

    pub fn finish_visit(&mut self, args: &Value, realm: Realm, page: &str, result: &str) {
        if crate::market_visit::can_retry_visit(result) {
            if let Some((listing, _)) = self.resolve(args, realm, page) {
                self.attempted_visits.remove(&listing.listing_id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hideout_resolves_only_a_current_price_selection_and_reserves_it_once() {
        let routes = Routes::new(Realm::Global, None);
        let page = format!("{}/trade2", routes.origin());
        let mut batch = PriceListingBatch {
            batch: 12,
            realm: Realm::Global,
            page: page.clone(),
            query: "price-query".into(),
            scope: FavoriteScope {
                league: "Original League".into(),
                exact_item: Some(FavoriteItemIdentity {
                    base: "Ring".into(),
                    rarity: "rare",
                }),
            },
            listing_ids: HashSet::from(["listing".into()]),
            attempted_visits: HashSet::new(),
        };
        let selection = json!({"batch":12,"id":"listing"});
        assert!(
            batch
                .begin_visit(&json!({"batch":11,"id":"listing"}), &routes, &page)
                .is_none()
        );
        assert!(
            batch
                .begin_visit(&selection, &Routes::new(Realm::Cn, None), &page)
                .is_none()
        );
        assert!(
            batch
                .begin_visit(&selection, &routes, &format!("{page}/other"))
                .is_none()
        );
        let expression = batch.begin_visit(&selection, &routes, &page).unwrap();
        assert!(expression.contains("Original League") && expression.contains("price-query"));
        assert!(batch.begin_visit(&selection, &routes, &page).is_none());
        batch.finish_visit(&selection, Realm::Global, &page, "failed");
        assert!(batch.begin_visit(&selection, &routes, &page).is_some());
        batch.finish_visit(&selection, Realm::Global, &page, "unconfirmed");
        assert!(batch.begin_visit(&selection, &routes, &page).is_none());
    }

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
            &[
                json!({"id":STAT, "index":1, "text":"+176(165-179) 魔力上限", "observed":176,
                "selected":true, "min":"176", "max":""})
            ]
        );
        let selected = json!({ "id":reviews["review"]["id"], "realm":"cn", "selections":[{"id":filters[0]["id"], "index":filters[0]["index"]}] });
        let (draft, criteria) = draft_with_known
            .confirm(&selected, Realm::Cn, &page)
            .expect("review confirms on originating page");
        send(
            json!({ "script":quote_expression(&routes, &path, LEAGUE, &draft.identity, &criteria) }),
        );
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
            criteria.stats.len(),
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
            let fixture = |identity: &PriceIdentity,
                           criteria: &PriceQueryFilters,
                           stat_id: Option<&str>| {
                let affix_count = criteria.stats.len();
                let script = quote_expression(&routes, "/trade2", league, identity, criteria);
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
                let mut event = event.unwrap();
                let listing_id = format!("{}-listing", realm.profile());
                assert_eq!(
                    event,
                    json!({"realm":realm.profile(), "league":league, "base":base,
                    "affixCount":affix_count, "total":1, "listings":[{
                        "id":listing_id, "amount":amount as f64, "currency":"exalted",
                        "detail":{"name":"Fixture Loop", "rarity":"rare", "itemLevel":75, "properties":[], "requirements":[],
                            "modifiers":[{"kind":"explicit", "lines":[if realm == Realm::Cn { "魔力 +20" } else { "Mana +20" }]}]}
                    }]})
                );
                event["listings"]
                    .as_array_mut()
                    .unwrap()
                    .push(json!({"id":"quote-only", "amount":1, "currency":"exalted"}));
                let selection = PriceListingBatch::receive(
                    "quote-query".into(),
                    &mut event,
                    realm,
                    page.clone(),
                    league.into(),
                    identity,
                )
                .unwrap();
                let args = json!({"batch":event["listingBatch"], "id":listing_id});
                let (listing, scope) = selection.resolve(&args, realm, &page).unwrap();
                assert_eq!(listing.listing_id, listing_id);
                assert_eq!(listing.query_id, "quote-query");
                assert_eq!(scope.league, league);
                assert!(selection.resolve(&args, wrong_realm, &page).is_none());
                let destination = selection.market_url(&args, &routes, &page).unwrap();
                assert_eq!(destination.host_str(), Some(realm.host()));
                assert_eq!(
                    routes.page(destination.as_str()),
                    Some((league.into(), "quote-query".into()))
                );
                assert!(destination.query().is_none() && destination.fragment().is_none());
                assert!(
                    selection
                        .market_url(&args, &Routes::new(wrong_realm, None), &page)
                        .is_none()
                );
                assert!(
                    selection
                        .market_url(&args, &routes, destination.as_str())
                        .is_none()
                );
                assert!(
                    selection
                        .resolve(&args, realm, "https://example.test/trade2")
                        .is_none()
                );
                let next = PriceListingBatch::receive(
                    "new-query".into(),
                    &mut event,
                    realm,
                    page.clone(),
                    league.into(),
                    identity,
                )
                .unwrap();
                assert!(next.resolve(&args, realm, &page).is_none());
                assert!(next.market_url(&args, &routes, &page).is_none());
                assert!(
                    next.market_url(
                        &json!({"batch":event["listingBatch"], "id":"quote-only"}),
                        &routes,
                        &page
                    )
                    .is_none()
                );
                assert!(
                    next.resolve(
                        &json!({"batch":event["listingBatch"], "id":"quote-only"}),
                        realm,
                        &page
                    )
                    .is_none()
                );
            };
            fixture(&identity, &Default::default(), None);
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
            let mut args = confirm(&draft, realm, stat);
            args["tradeFilters"] = json!({"price":{"min":10,"max":5}});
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
            let (draft, criteria) = draft
                .confirm(&args, realm, &page)
                .expect("valid current review");
            fixture(&draft.identity, &criteria, Some(stat));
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
            range: None,
        };
        let stats = item
            .stats(vec![choice(0)])
            .expect("eligible parsed modifier");
        assert_eq!(
            item.query(&PriceQueryFilters {
                stats,
                ..Default::default()
            })["query"]["stats"][0]["filters"][0]["value"]["min"],
            json!(20.0)
        );
        assert!(item.stats(vec![choice(1)]).is_none());
        assert!(item.stats(vec![choice(0), choice(0)]).is_none());
        let explicit = |min, max| PriceSelection {
            range: Some(PriceRange { min, max }),
            ..choice(0)
        };
        for (min, max, value) in [
            (Some(10.5), Some(35.0), Some(json!({"min":10.5,"max":35.0}))),
            (None, Some(40.0), Some(json!({"max":40.0}))),
            (Some(0.0), None, Some(json!({"min":0.0}))),
            (None, None, None),
        ] {
            let stats = item.stats(vec![explicit(min, max)]).unwrap();
            let query = item.query(&PriceQueryFilters {
                stats,
                ..Default::default()
            });
            assert_eq!(
                query["query"]["stats"][0]["filters"][0].get("value"),
                value.as_ref()
            );
        }
        assert!(item.stats(vec![explicit(Some(30.0), Some(20.0))]).is_none());
        assert!(item.stats(vec![explicit(Some(f64::NAN), None)]).is_none());
    }

    #[test]
    fn equipment_states_only_accept_known_keys_and_explicit_yes_no() {
        let raw = "物品类别：戒指\n稀有度：稀有\n风暴之环\n金光戒指\n--------\n物品等级：75";
        let (header, rarity, _) = rarity_header(raw).unwrap();
        let item = localized_identity(raw, header, rarity, Realm::Cn).unwrap();
        assert!(
            item.query(&Default::default())["query"]["filters"]
                .get("misc_filters")
                .is_none()
        );
        let request = |item_states| {
            PriceRequest::parse(
                &json!({"realm":"cn", "league":"Fixture", "text":raw, "itemStates":item_states}),
                Realm::Cn,
            )
        };
        let states =
            request(json!({"corrupted":"false", "twiceCorrupted":"true", "fractured":"false"}))
                .unwrap()
                .item_states;
        assert_eq!(
            item.query(&PriceQueryFilters {
                item_states: states,
                ..Default::default()
            })["query"]["filters"]["misc_filters"],
            json!({"disabled":false,"filters":{"corrupted":{"option":"false"},"twice_corrupted":{"option":"true"},"fractured_item":{"option":"false"}}})
        );
        assert!(request(json!({"unknown":"true"})).is_err());
        assert!(request(json!({"fractured_item":"true"})).is_err());
        assert!(request(json!({"identified":true})).is_err());
        assert!(request(json!({"identified":"any"})).is_err());
    }

    #[test]
    fn trade_filters_keep_only_selected_fields_and_fixed_sale_type() {
        let request = |filters| {
            PriceRequest::parse(
                &json!({"realm":"global", "league":"Fixture", "text":"Rarity: Rare\nAmethyst Ring", "tradeFilters":filters}),
                Realm::Global,
            )
        };
        for (input, price, indexed) in [
            (json!({}), None, None),
            (json!({"price":{"currency":"  "}}), None, None),
            (
                json!({"price":{"currency":" divine "}}),
                Some(json!({"option":"divine"})),
                None,
            ),
            (
                json!({"price":{"min":0,"max":12.5,"currency":"exalted"},"indexed":"3days"}),
                Some(json!({"min":0.0,"max":12.5,"option":"exalted"})),
                Some(json!({"option":"3days"})),
            ),
            (
                json!({"indexed":"2weeks"}),
                None,
                Some(json!({"option":"2weeks"})),
            ),
        ] {
            let trade = request(input).unwrap().trade_filters.query();
            assert_eq!(trade["disabled"], false);
            assert_eq!(trade["filters"]["sale_type"], json!({"option":"priced"}));
            assert_eq!(trade["filters"].get("price"), price.as_ref());
            assert_eq!(trade["filters"].get("indexed"), indexed.as_ref());
        }
        assert!(request(json!({"price":{"min":-1}})).is_err());
        assert!(request(json!({"price":{"min":10,"max":1}})).is_err());
        assert!(request(json!({"price":{"currency":"two currencies"}})).is_err());
        assert!(request(json!({"indexed":"month"})).is_err());
        assert!(request(json!({"sale_type":"any"})).is_err());
    }
}
