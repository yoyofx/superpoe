//! Preview price check: parsed equipment identity, scoped to the active marketplace realm.
use crate::{
    LuaRuntime,
    market_favorites::{FavoriteItemIdentity, FavoriteScope, ITEM_IDENTITY, ListingRef},
    market_realm::Realm,
    market_search::{Routes, page_expression, valid_id, valid_league},
    run_lua,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    borrow::Cow,
    collections::{BTreeMap, HashMap, HashSet},
    path::PathBuf,
    sync::{
        OnceLock,
        atomic::{AtomicU32, Ordering},
    },
};

#[cfg(test)]
mod delirium_tablet_replay;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BaseCatalog {
    china: HashMap<String, String>,
    canonical: HashMap<String, String>,
    weapon_bases: HashSet<String>,
    armour_piece_bases: HashSet<String>,
    shield_bases: HashSet<String>,
    flask_bases: HashSet<String>,
    charm_bases: HashSet<String>,
    belt_bases: HashSet<String>,
    bound_roll_ids: HashSet<String>,
    unique_china: HashMap<String, Vec<String>>,
    unique_global: HashMap<String, String>,
    unique_categories: HashMap<String, String>,
    price_categories: HashMap<String, String>,
    forced_bases: HashSet<String>,
    unique_bases_by_name: HashMap<String, Vec<String>>,
    foil_mod_translations: HashMap<String, String>,
    two_line_english: HashMap<String, Option<CatalogStat>>,
    two_line_localized: HashMap<String, Option<CatalogStat>>,
    damage_range: HashMap<String, CatalogStat>,
    single_rolls: HashMap<String, CatalogStat>,
    scoped_rolls: HashMap<String, ScopedRollStats>,
    delirium_tablet: Option<DeliriumTabletCatalog>,
    passive_enchant: FixedOptionCatalog,
    mageblood_legacy: FixedOptionCatalog,
}

const LEGACY_STAT_PREFIX: &str = "explicit.stat_264262054|";
const GEMINI_SURGE_STAT: &str = "explicit.stat_331648983";
const JEWEL_MANA_ON_KILL_STAT: &str = "explicit.stat_1604736568";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeliriumTabletCatalog {
    base: String,
    china_base: Option<String>,
    traditional_base: Option<String>,
    stats: HashMap<String, CatalogStat>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FixedOptionCatalog {
    english: HashMap<String, Option<CatalogStat>>,
    localized: HashMap<String, Option<CatalogStat>>,
    compact_localized: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScopedRollStats {
    local_on: RollScope,
    global_on: Option<RollScope>,
    local: Option<CatalogStat>,
    global: Option<CatalogStat>,
    literal_roll: Option<f64>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum RollScope {
    Weapon,
    ArmourPiece,
    Shield,
    Flask,
    Charm,
    Belt,
    Elevore,
}

impl RollScope {
    fn matches(self, catalog: &BaseCatalog, base: &str, unique_name: Option<&str>) -> bool {
        let bases = match self {
            Self::Weapon => &catalog.weapon_bases,
            Self::ArmourPiece => &catalog.armour_piece_bases,
            Self::Shield => &catalog.shield_bases,
            Self::Flask => &catalog.flask_bases,
            Self::Charm => &catalog.charm_bases,
            Self::Belt => &catalog.belt_bases,
            Self::Elevore => return unique_name == Some("Elevore"),
        };
        bases.contains(base)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogStat {
    id: String,
    china: bool,
    unit: Option<RollUnit>,
    required_unique: Option<String>,
    required_magic_or_rare_base: Option<String>,
    observed_range: Option<[f64; 2]>,
    #[serde(default)]
    negate_roll: bool,
    #[serde(default)]
    weapon_only: bool,
    #[serde(default)]
    allow_negative: bool,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum RollUnit {
    Seconds,
    ColdSurges,
    AttackPhysicalMinimum,
    PhysicalThornsMinimum,
    AttackChaosMinimum,
    AttackFireMinimum,
    AttackColdMinimum,
    AttackLightningMinimum,
    LocalLightningMinimum,
    LocalColdMinimum,
    LocalFireMinimum,
    LocalPhysicalMinimum,
    LocalAttackSpeed,
    GlobalAttackSpeed,
    LocalAccuracy,
    GlobalAccuracy,
    LocalEvasion,
    GlobalEvasion,
    LocalFlatEvasion,
    GlobalFlatEvasion,
    LocalArmour,
    GlobalArmour,
    LocalFlatArmour,
    GlobalFlatArmour,
    LocalEnergyShield,
    GlobalEnergyShield,
    LocalFlatEnergyShield,
    GlobalFlatEnergyShield,
    LocalBlockChance,
    GlobalBlockChance,
    AddedBlockChance,
    MaximumBlockChance,
    LocalPoisonChance,
    GlobalPoisonChance,
    FlaskDuration,
    CharmDuration,
    BeltCharmSlots,
    GlobalCharmSlots,
    ExperienceGain,
    ManaOnKill,
}

fn base_catalog() -> &'static BaseCatalog {
    static BASES: OnceLock<BaseCatalog> = OnceLock::new();
    BASES.get_or_init(|| {
        serde_json::from_str(&embedded_text!("price-check-cn.json"))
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
            if label.trim() == "Rarity" {
                Some((index, value, false))
            } else if label
                .chars()
                .filter(|ch| !ch.is_whitespace())
                .eq("稀有度".chars())
            {
                Some((index, value, true))
            } else {
                None
            }
        })
}

pub(crate) fn is_item_class_label(label: &str) -> bool {
    label.trim() == "Item Class"
        || matches!(
            label
                .chars()
                .filter(|ch| !ch.is_whitespace())
                .collect::<String>()
                .as_str(),
            "物品类别" | "物品類別" | "物品種類" | "物品种类"
        )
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
    item: Option<ItemFilters>,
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

#[derive(Deserialize, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum RarityFilter {
    Any,
    Nonunique,
    #[serde(untagged)]
    Exact(PriceRarity),
}

impl RarityFilter {
    fn matches(self, rarity: PriceRarity) -> bool {
        match self {
            Self::Any => true,
            Self::Nonunique => !rarity.is_named_unique(),
            Self::Exact(value) => rarity == value,
        }
    }
}

#[derive(Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
enum ItemRange {
    ItemLevel,
    Quality,
    RequiredLevel,
    Armour,
    EnergyShield,
    Evasion,
    RunicWard,
    DamagePerSecond,
    ElementalDps,
    PhysicalDps,
    RuneSockets,
}

impl ItemRange {
    fn target(&self) -> (&'static str, &'static str) {
        match self {
            Self::ItemLevel => ("type_filters", "ilvl"),
            Self::Quality => ("type_filters", "quality"),
            Self::RequiredLevel => ("req_filters", "lvl"),
            Self::Armour => ("equipment_filters", "ar"),
            Self::EnergyShield => ("equipment_filters", "es"),
            Self::Evasion => ("equipment_filters", "ev"),
            Self::RunicWard => ("equipment_filters", "ward"),
            Self::DamagePerSecond => ("equipment_filters", "dps"),
            Self::ElementalDps => ("equipment_filters", "edps"),
            Self::PhysicalDps => ("equipment_filters", "pdps"),
            Self::RuneSockets => ("equipment_filters", "rune_sockets"),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ItemFilters {
    rarity: Option<RarityFilter>,
    match_base: bool,
    ranges: BTreeMap<ItemRange, PriceRange>,
}

impl ItemFilters {
    fn apply(&self, filters: &mut Value) {
        for (field, range) in &self.ranges {
            if range.min.is_none() && range.max.is_none() {
                continue;
            }
            let (section, key) = field.target();
            filters[section]["disabled"] = json!(false);
            filters[section]["filters"][key] = json!(range);
        }
    }
}

impl PriceTradeFilters {
    fn valid(&self) -> bool {
        self.item
            .as_ref()
            .is_none_or(|item| item.ranges.values().all(PriceRange::non_negative))
            && self.price.as_ref().is_none_or(|price| {
                price.range().non_negative()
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

#[derive(Clone)]
pub struct PriceIdentity {
    pub base: String,
    pub rarity: PriceRarity,
    pub canonical_base: String,
    pub item_class: String,
    pub modifiers: Vec<PriceModifier>,
    unique_names: Vec<String>,
    localized: bool,
}

#[derive(Clone, Serialize)]
pub struct PriceModifier {
    pub text: String,
    pub min: Option<f64>,
    #[serde(rename = "statId", skip_serializing_if = "Option::is_none")]
    stat_id: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unit: Option<RollUnit>,
}

impl PriceModifier {
    fn plain(text: impl Into<String>, min: Option<f64>) -> Self {
        Self {
            text: text.into(),
            min,
            stat_id: None,
            unit: None,
        }
    }

    fn two_line(text: &str, localized: bool, realm: Realm, double_vision: bool) -> Option<Self> {
        let (stat, value) = two_line_roll(text, localized)?;
        let stat = stat.filter(|stat| stat.id != GEMINI_SURGE_STAT || double_vision);
        Some(Self::from_catalog(text, stat, Some(value), realm))
    }

    fn damage_range(text: &str, canonical_base: &str, realm: Realm) -> Option<Self> {
        if text.contains(['#', '\n']) {
            return None;
        }
        let cleaned = without_tier(text)?;
        let mut tokens = roll_tokens(&cleaned);
        let low = tokens.next()?;
        let high = tokens.next()?;
        let lower = parse_roll(low)?;
        if lower > parse_roll(high)? || tokens.next().is_some() {
            return None;
        }
        let template = cleaned.replacen(low, "#", 1).replacen(high, "#", 1);
        let key = affix_line_key(&template.to_lowercase());
        let catalog = base_catalog();
        let stat = catalog.damage_range.get(&key)?;
        if stat.weapon_only && !catalog.weapon_bases.contains(canonical_base) {
            return None;
        }
        // The two endpoints stay in the display; Electron uses the first as the filter value.
        Some(Self::from_catalog(text, Some(stat), Some(lower), realm))
    }

    fn single_roll(
        text: &str,
        canonical_base: &str,
        unique_name: Option<&str>,
        rarity: PriceRarity,
        realm: Realm,
    ) -> Option<Self> {
        let (key, value) = single_roll_key(text)?;
        let catalog = base_catalog();
        if let Some(stat) = catalog.single_rolls.get(&key) {
            let roll = value?;
            let scoped = stat
                .required_unique
                .as_deref()
                .is_none_or(|name| unique_name == Some(name))
                && stat
                    .required_magic_or_rare_base
                    .as_deref()
                    .is_none_or(|base| {
                        base == canonical_base
                            && matches!(rarity, PriceRarity::Magic | PriceRarity::Rare)
                    });
            let observed = if stat.negate_roll { -roll } else { roll };
            let verified = scoped
                && stat
                    .observed_range
                    .is_none_or(|[min, max]| (min..=max).contains(&observed));
            return (roll >= 0.0 || stat.allow_negative).then(|| {
                Self::from_catalog(text, verified.then_some(stat), Some(observed), realm)
            });
        }
        let pair = catalog.scoped_rolls.get(&key)?;
        let roll = value.or(pair.literal_roll)?;
        if roll < 0.0 {
            return None;
        }
        let stat = if pair.local_on.matches(catalog, canonical_base, unique_name) {
            pair.local.as_ref()
        } else if pair
            .global_on
            .is_none_or(|scope| scope.matches(catalog, canonical_base, unique_name))
        {
            pair.global.as_ref()
        } else {
            None
        };
        Some(Self::from_catalog(text, stat, Some(roll), realm))
    }

    fn fixed_option(
        text: &str,
        catalog: &'static FixedOptionCatalog,
        localized: bool,
        realm: Realm,
    ) -> Option<Self> {
        let display = text
            .split_once('—')
            .filter(|(_, note)| matches!(note.trim(), "数值不可调整" | "數值不可調整"))
            .map_or(text, |(text, _)| text.trim_end());
        let separator = if localized && catalog.compact_localized {
            ""
        } else {
            " "
        };
        let key = display
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(separator)
            .to_lowercase();
        let templates = if localized {
            &catalog.localized
        } else {
            &catalog.english
        };
        Some(Self::from_catalog(
            display,
            templates.get(&key)?.as_ref(),
            None,
            realm,
        ))
    }

    fn from_catalog(
        text: &str,
        stat: Option<&'static CatalogStat>,
        min: Option<f64>,
        realm: Realm,
    ) -> Self {
        let stat = stat.filter(|stat| realm == Realm::Global || stat.china);
        Self {
            text: text.to_owned(),
            min: stat.and(min),
            stat_id: stat.map(|stat| stat.id.as_str()),
            unit: stat.and_then(|stat| stat.unit),
        }
    }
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
    pub fn new(realm: Realm, page: String, league: String, mut identity: PriceIdentity) -> Self {
        // Duplicate Mageblood legacies still represent one presence filter per option.
        let mut legacies = HashSet::new();
        identity.modifiers.retain(|modifier| {
            modifier
                .stat_id
                .is_none_or(|id| !id.starts_with(LEGACY_STAT_PREFIX) || legacies.insert(id))
        });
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

    // Keep the parsed item for the next explicit search without accepting a replay of this ID.
    pub fn renew(&self) -> (Self, Value) {
        let next = Self::new(
            self.realm,
            self.page.clone(),
            self.league.clone(),
            self.identity.clone(),
        );
        let event = json!({"realm": self.realm.profile(), "league": self.league,
            "previousId": self.id, "id": next.id});
        (next, event)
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
    fn non_negative(&self) -> bool {
        self.valid() && self.min.is_none_or(|v| v >= 0.0) && self.max.is_none_or(|v| v >= 0.0)
    }

    fn valid(&self) -> bool {
        self.min.is_none_or(f64::is_finite)
            && self.max.is_none_or(f64::is_finite)
            && !matches!((self.min, self.max), (Some(min), Some(max)) if min > max)
    }
}

impl PriceIdentity {
    fn verified_name<'a>(&self, name: &'a Value) -> Option<&'a str> {
        name.as_str()
            .filter(|name| self.unique_names.iter().any(|candidate| candidate == name))
    }

    fn delirium_tablet_stat(&self) -> Option<&'static str> {
        let tablet = base_catalog().delirium_tablet.as_ref()?;
        if self.item_class != "Tablet" || self.canonical_base != tablet.base {
            return None;
        }
        self.modifiers.first()?.stat_id
    }

    fn rarity_filter(&self, criteria: &PriceQueryFilters) -> RarityFilter {
        criteria
            .trade_filters
            .item
            .as_ref()
            .and_then(|item| item.rarity)
            .unwrap_or(RarityFilter::Exact(self.rarity))
    }

    fn relaxed_category(&self, criteria: &PriceQueryFilters) -> Option<&'static str> {
        let item = criteria.trade_filters.item.as_ref()?;
        let catalog = base_catalog();
        if item.match_base
            || self.rarity.is_named_unique()
            || self.rarity == PriceRarity::Normal
            || catalog.forced_bases.contains(&self.canonical_base)
        {
            return None;
        }
        catalog
            .price_categories
            .get(&self.canonical_base)
            .map(String::as_str)
    }

    pub fn query(&self, criteria: &PriceQueryFilters) -> Value {
        let group = if criteria.stats.is_empty() {
            json!([])
        } else {
            json!([{"type":"and", "filters":criteria.stats}])
        };
        let mut filters = json!({
            "type_filters": {"disabled":false,"filters":{}},
            "trade_filters": criteria.trade_filters.query(),
        });
        let rarity = self.rarity_filter(criteria);
        if rarity != RarityFilter::Any {
            filters["type_filters"]["filters"]["rarity"] = json!({"option":rarity});
        }
        if let Some(item) = &criteria.trade_filters.item {
            item.apply(&mut filters);
            if let Some(category) = base_catalog().price_categories.get(&self.canonical_base) {
                filters["type_filters"]["filters"]["category"] = json!({"option":category});
            }
        }
        let jewel_affix = criteria
            .stats
            .iter()
            .any(|stat| stat.id == JEWEL_MANA_ON_KILL_STAT);
        if jewel_affix {
            // Electron's ordinary jewel search constrains the category and selected suffix.
            filters["type_filters"]["filters"]["category"] = json!({"option":"jewel"});
        } else if self.delirium_tablet_stat().is_some() {
            filters["type_filters"]["filters"]["category"] = json!({"option":"map.tablet"});
        } else if self.rarity.is_named_unique()
            && let Some(category) = base_catalog().unique_categories.get(&self.canonical_base)
        {
            filters["type_filters"]["filters"]["category"] = json!({"option":category});
        }
        if let Value::Object(mut options) = json!(criteria.item_states)
            && !options.is_empty()
        {
            for option in options.values_mut() {
                *option = json!({"option": option});
            }
            filters["misc_filters"] = json!({"disabled":false,"filters":options});
        }
        if filters["type_filters"]["filters"] == json!({}) {
            filters.as_object_mut().unwrap().remove("type_filters");
        }
        let mut query = json!({"status":{"option":"securable"},"stats":group,"filters":filters});
        if self.relaxed_category(criteria).is_none()
            && (!jewel_affix || criteria.trade_filters.item.is_some())
        {
            query["type"] = json!(self.base);
        }
        json!({"query":query,"sort":{"price":"asc"}})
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
                if !indices.insert(selection.index) || !ids.insert(selection.id.clone()) {
                    return None;
                }
                let modifier = self.modifiers.get(selection.index)?;
                if let Some(id) = modifier.stat_id {
                    if id != selection.id
                        || self
                            .modifiers
                            .iter()
                            .filter(|candidate| candidate.stat_id == Some(id))
                            .nth(1)
                            .is_some()
                    {
                        return None;
                    }
                    // Only a bound option can be selected without an observed numeric roll.
                    if modifier.min.is_none() {
                        return selection.range.is_none().then_some(PriceStat {
                            id: selection.id,
                            value: None,
                        });
                    }
                } else if base_catalog().bound_roll_ids.contains(&selection.id) {
                    return None;
                }
                let code = selection.id.strip_prefix("explicit.stat_")?;
                if code.is_empty() || code.len() > 16 || !code.bytes().all(|b| b.is_ascii_digit()) {
                    return None;
                }
                let observed = modifier.min?;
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
    if !plain_explicit(modifier) || modifier["unsupported"] != false {
        return None;
    }
    single_value(text)
}

fn plain_explicit(modifier: &Value) -> bool {
    modifier["group"] == "explicit" && modifier["sourceTags"].as_array().is_some_and(Vec::is_empty)
}

fn single_value(text: &str) -> Option<f64> {
    let mut tokens = roll_tokens(text);
    let value = parse_roll(tokens.next()?)?;
    tokens.next().is_none().then_some(value)
}

fn roll_separator(c: char) -> bool {
    !c.is_ascii_digit() && !matches!(c, '+' | '-' | '.')
}

fn roll_tokens(text: &str) -> impl Iterator<Item = &str> {
    text.split(roll_separator)
        .filter(|part| part.bytes().any(|b| b.is_ascii_digit()))
}

fn affix_line_key(line: &str) -> String {
    line.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(" %", "%")
        .replace(" ％", "％")
}

fn single_roll_key(text: &str) -> Option<(String, Option<f64>)> {
    if text.contains(['#', '\n']) {
        return None;
    }
    let cleaned = without_tier(text)?;
    let mut tokens = roll_tokens(&cleaned);
    let token = tokens.next();
    if tokens.next().is_some() {
        return None;
    }
    let value = match token {
        Some(token) => Some(parse_signed_roll(token)?),
        None => None,
    };
    let template = token.map_or_else(
        || cleaned.to_lowercase(),
        |token| cleaned.replacen(token, "#", 1).to_lowercase(),
    );
    Some((affix_line_key(&template), value))
}

fn parse_roll(token: &str) -> Option<f64> {
    parse_signed_roll(token).filter(|value| *value >= 0.0)
}

fn parse_signed_roll(token: &str) -> Option<f64> {
    let value = token.parse::<f64>().ok()?;
    (-1_000_000.0..=1_000_000.0)
        .contains(&value)
        .then_some(value)
}

fn two_line_roll(text: &str, localized: bool) -> Option<(Option<&'static CatalogStat>, f64)> {
    let (first, second) = text.split_once('\n')?;
    if first.is_empty()
        || second.is_empty()
        || first.len() > 512
        || second.len() > 512
        || second.contains('\n')
        || text.contains('#')
    {
        return None;
    }
    let cleaned = without_tier(text)?;
    let mut tokens = roll_tokens(&cleaned);
    let first = tokens.next()?;
    let value = parse_roll(first)?;
    let mut indexed = cleaned.replacen(first, "#", 1);
    if let Some(second) = tokens.next() {
        parse_roll(second)?;
        if tokens.next().is_some() {
            return None;
        }
        indexed = indexed.replacen(second, "#", 1);
    }
    let indexed = indexed.to_lowercase();
    let (first, second) = indexed.split_once('\n')?;
    let key = format!("{}\n{}", affix_line_key(first), affix_line_key(second));
    let catalog = base_catalog();
    let templates = if localized {
        &catalog.two_line_localized
    } else {
        &catalog.two_line_english
    };
    Some((templates.get(&key)?.as_ref(), value))
}

struct EnglishAffixBlock<'a> {
    first: &'a str,
    second: Option<&'a str>,
    complete: bool,
}

fn plain_english_heading(heading: &str) -> bool {
    !heading
        .to_ascii_lowercase()
        .split('"')
        .step_by(2)
        .flat_map(|part| part.split(|c: char| !c.is_ascii_alphabetic()))
        .any(|word| {
            matches!(
                word,
                "crafted"
                    | "fractured"
                    | "desecrated"
                    | "mutated"
                    | "sanctified"
                    | "rune"
                    | "enchant"
                    | "implicit"
            )
        })
}

fn english_declared_blocks(raw: &str, named_unique: bool) -> Vec<EnglishAffixBlock<'_>> {
    let lines: Vec<_> = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let boundary = |line: &str| {
        line.starts_with('{')
            || line.starts_with("--------")
            || matches!(
                line,
                "Corrupted" | "Twice Corrupted" | "Mirrored" | "Unidentified"
            )
            || foil_marker(line)
    };
    lines
        .iter()
        .enumerate()
        .filter_map(|(index, line)| {
            let heading = line.strip_prefix('{')?.strip_suffix('}')?.trim_start();
            let explicit = heading.starts_with("Prefix Modifier")
                || heading.starts_with("Suffix Modifier")
                || (named_unique && heading.starts_with("Unique Modifier"));
            if !explicit {
                return None;
            }
            let first = *lines.get(index + 1)?;
            let second = lines.get(index + 2).copied().filter(|line| !boundary(line));
            (!boundary(first)).then(|| EnglishAffixBlock {
                first,
                second,
                complete: (second.is_none()
                    || lines.get(index + 3).is_none_or(|line| boundary(line)))
                    && plain_english_heading(heading),
            })
        })
        .collect()
}

fn same_english_roll_line(original: &str, parsed: &str) -> bool {
    // PoB can keep only the observed value, as for -17(20-10)% → -17%.
    if original.contains('(')
        && !parsed.contains('(')
        && without_tier(original).is_some_and(|line| line == parsed)
    {
        return true;
    }
    // If PoB keeps the tier instead, check every piece against the declared block.
    let mut parsed = parsed.split_inclusive(')');
    original.split_inclusive(')').all(|source| {
        parsed.next().is_some_and(|piece| {
            source == piece
                || source.split_once('(').is_some_and(|(before, after)| {
                    let before = before.trim_end();
                    let token = before.rsplit(roll_separator).next().unwrap_or_default();
                    parse_signed_roll(token).is_some()
                        && before.strip_suffix(token).is_some_and(|prefix| {
                            piece
                                .split_once('(')
                                .is_some_and(|(parsed_prefix, parsed_after)| {
                                    let prefix = prefix.trim_end();
                                    let parsed_prefix = parsed_prefix.trim_end();
                                    // PoB uses +(-20--10) when the negative sign is inside the tier.
                                    let retained_sign = parsed_prefix
                                        .strip_suffix(|sign| match sign {
                                            '+' => {
                                                token.starts_with('+')
                                                    || (token.starts_with('-')
                                                        && after.trim_start().starts_with('-'))
                                            }
                                            '-' => token.starts_with('-'),
                                            _ => false,
                                        })
                                        .is_some_and(|head| head.trim_end() == prefix);
                                    parsed_after == after
                                        && (parsed_prefix == prefix || retained_sign)
                                })
                        })
                })
        })
    }) && parsed.next().is_none()
}

fn original_english_pair(
    blocks: &[EnglishAffixBlock<'_>],
    first: &str,
    second: &str,
) -> Option<(String, bool)> {
    let mut candidates = blocks.iter().filter_map(|block| {
        let continuation = block.second?;
        (same_english_roll_line(block.first, first) && same_english_roll_line(continuation, second))
            .then_some((block, continuation))
    });
    let (block, continuation) = candidates.next()?;
    Some((
        format!("{}\n{}", block.first, continuation),
        block.complete && candidates.next().is_none(),
    ))
}

fn original_english_single<'a>(
    blocks: &[EnglishAffixBlock<'a>],
    text: &str,
) -> Option<(&'a str, bool)> {
    let mut candidates = blocks
        .iter()
        .filter(|block| same_english_roll_line(block.first, text));
    let block = candidates.next()?;
    Some((
        block.first,
        block.second.is_none() && block.complete && candidates.next().is_none(),
    ))
}

fn english_modifiers(
    view: &Value,
    raw: &str,
    rarity: PriceRarity,
    canonical_base: &str,
    realm: Realm,
) -> Vec<PriceModifier> {
    let declared_blocks = english_declared_blocks(raw, rarity.is_named_unique());
    let unique_name = view["name"]
        .as_str()
        .filter(|_| rarity.is_named_unique())
        .and_then(|name| canonical_unique_pair(name, canonical_base))
        .map(|(name, _)| name);
    let mageblood = rarity.is_named_unique()
        && view["name"] == "Mageblood"
        && view["baseType"] == "Utility Belt";
    let double_vision = rarity.is_named_unique()
        && view["name"] == "Double Vision"
        && view["baseType"]
            .as_str()
            .is_some_and(|base| canonical_unique_pair("Double Vision", base).is_some());
    let pob_item = !raw
        .lines()
        .any(|line| line.trim_start().starts_with("--------"))
        && raw.lines().any(|line| {
            line.strip_prefix("Implicits: ")
                .is_some_and(|count| count.trim().parse::<usize>().is_ok())
        });
    let mut ordered: Vec<_> = view["modifiers"].as_array().into_iter().flatten().collect();
    if !declared_blocks.is_empty() {
        // PoB 0.25 sorts advanced-copy explicits by stat order. Restore clipboard
        // order before matching adjacent fragments against their declared block.
        let lines: Vec<_> = raw.lines().map(str::trim).collect();
        for group in ordered.chunk_by_mut(|a, b| plain_explicit(a) && plain_explicit(b)) {
            if group.len() > 1 {
                group.sort_by_cached_key(|modifier| {
                    let first = modifier["text"].as_str()?.lines().next()?;
                    lines
                        .iter()
                        .position(|line| same_english_roll_line(line, first))
                });
            }
        }
    }
    let mut source = ordered.into_iter().peekable();
    let mut modifiers = Vec::new();
    while modifiers.len() < 64
        && let Some(modifier) = source.next()
    {
        if mageblood && modifier["variantActive"] == false {
            continue;
        }
        let Some(text) = modifier["text"].as_str() else {
            continue;
        };
        if text.len() > 1025 {
            continue;
        }
        if let Some((first, second)) = text.split_once('\n') {
            let original = original_english_pair(&declared_blocks, first, second);
            let source_text = original
                .as_ref()
                .map_or(text, |(source, _)| source.as_str());
            let gemini = double_vision
                && modifier["variantActive"] == true
                && (original.is_some() || pob_item);
            let complete = (plain_explicit(modifier)
                && original.as_ref().is_none_or(|(_, complete)| *complete))
            .then(|| PriceModifier::two_line(source_text, false, realm, gemini))
            .flatten()
            .filter(|bound| {
                modifier["unsupported"] == false || bound.stat_id == Some(GEMINI_SURGE_STAT)
            })
            .unwrap_or_else(|| PriceModifier::plain(source_text, None));
            modifiers.push(complete);
        } else if text.len() <= 512 {
            if modifier["group"] == "enchant"
                && modifier["unsupported"] == false
                && modifier["sourceTags"]
                    .as_array()
                    .is_some_and(|tags| matches!(tags.as_slice(), [tag] if tag == "enchant"))
            {
                if let Some(option) =
                    PriceModifier::fixed_option(text, &base_catalog().passive_enchant, false, realm)
                {
                    modifiers.push(option);
                    continue;
                }
            }
            if plain_explicit(modifier)
                && let Some(next) = source.peek()
                && plain_explicit(next)
                && let Some(continuation) = next["text"].as_str()
                && continuation.len() <= 512
            {
                let gemini = double_vision
                    && modifier["variantActive"] == true
                    && next["variantActive"] == true;
                if let Some((pair, complete)) =
                    original_english_pair(&declared_blocks, text, continuation)
                {
                    let modifier = complete
                        .then(|| PriceModifier::two_line(&pair, false, realm, gemini))
                        .flatten()
                        .unwrap_or_else(|| PriceModifier::plain(pair, None));
                    modifiers.push(modifier);
                    source.next();
                    continue;
                }
                // PoB may split Gemini Surge into two uncalculatable lines. Bind it from
                // a PoB item only when both active explicit lines match the exact catalog.
                // Other unmarked continuations may suppress a fragment without a filter.
                let pair = format!("{text}\n{continuation}");
                let gemini = gemini && pob_item;
                if (gemini || next["unsupported"] == true)
                    && let Some(known) = PriceModifier::two_line(&pair, false, realm, gemini)
                {
                    if known.stat_id == Some(GEMINI_SURGE_STAT) {
                        modifiers.push(known);
                        source.next();
                        continue;
                    }
                    if next["unsupported"] == true {
                        modifiers.push(PriceModifier::plain(pair, None));
                        source.next();
                        continue;
                    }
                }
            }
            let original = original_english_single(&declared_blocks, text);
            if original.is_some_and(|(_, complete)| !complete) {
                // PoB can drop a trailing source tag such as "(Fractured)". A
                // rejected source block must not supply a generic numeric filter.
                modifiers.push(PriceModifier::plain(text, None));
                continue;
            }
            if plain_explicit(modifier) && modifier["variantActive"] == true {
                let supported = modifier["unsupported"] == false;
                let source = if pob_item {
                    Some(text)
                } else {
                    original.map(|(line, _)| line)
                };
                // A regular English item has no advanced blocks; its parsed line has the roll already.
                let single_roll_text =
                    source.or_else(|| (supported && declared_blocks.is_empty()).then_some(text));
                let roll = source
                    .filter(|_| supported)
                    .and_then(|line| PriceModifier::damage_range(line, canonical_base, realm))
                    .or_else(|| {
                        single_roll_text
                            .and_then(|line| {
                                PriceModifier::single_roll(
                                    line,
                                    canonical_base,
                                    unique_name,
                                    rarity,
                                    realm,
                                )
                            })
                            // PoB preserves Experience gain as an explicit line but doesn't calculate it.
                            .filter(|roll| {
                                supported || matches!(roll.unit, Some(RollUnit::ExperienceGain))
                            })
                    });
                if let Some(roll) = roll {
                    modifiers.push(roll);
                    continue;
                }
            }
            if mageblood
                && plain_explicit(modifier)
                && modifier["unsupported"] == false
                && modifier["variantActive"] == true
                && let Some(option) = PriceModifier::fixed_option(
                    text,
                    &base_catalog().mageblood_legacy,
                    false,
                    realm,
                )
            {
                modifiers.push(option);
            } else {
                modifiers.push(PriceModifier::plain(text, modifier_minimum(modifier, text)));
            }
        }
    }
    modifiers
}

impl PriceCheck {
    pub fn new(repo: PathBuf, runtime: LuaRuntime) -> Self {
        Self { repo, runtime }
    }

    pub fn parse_item(&self, raw: &str, realm: Realm) -> Result<PriceIdentity, &'static str> {
        let Some((line, header_rarity, localized)) = rarity_header(raw) else {
            return Err("price-invalid-item");
        };
        if raw
            .trim_start_matches('\u{feff}')
            .trim_start()
            .lines()
            .take(line)
            .any(|header| {
                header
                    .split_once([':', '：'])
                    .is_some_and(|(label, value)| {
                        is_item_class_label(label)
                            && matches!(value.trim(), "Tablet" | "Tablets" | "石板" | "碑牌")
                    })
            })
        {
            return delirium_tablet_identity(raw, line, header_rarity, localized, realm);
        }
        if localized {
            return localized_identity(raw, line, header_rarity, realm);
        }
        let item = run_lua(&self.repo, &self.runtime, false, |lua| {
            lua.normalize_item_for_review(raw)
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
        let foil_header = header_rarity.eq_ignore_ascii_case("relic") || foil_marker(header_rarity);
        let named_unique = foil_header || header_rarity.eq_ignore_ascii_case("unique");
        let rarity = match view["rarity"].as_str() {
            Some("UNIQUE" | "RELIC")
                if named_unique && (foil_header || raw.lines().any(foil_marker)) =>
            {
                PriceRarity::UniqueFoil
            }
            Some("UNIQUE") if named_unique => PriceRarity::Unique,
            _ if named_unique => return Err("price-unique-unverified"),
            Some("NORMAL") => PriceRarity::Normal,
            Some("MAGIC") => PriceRarity::Magic,
            Some("RARE") => PriceRarity::Rare,
            _ => return Err("price-unsupported-item"),
        };
        let unique_names = if rarity.is_named_unique() {
            let title = view["name"]
                .as_str()
                .filter(|name| *name != base && view["identified"] == true)
                .ok_or("price-unique-unverified")?;
            unique_names(title, realm)?
        } else {
            Vec::new()
        };
        Ok(PriceIdentity {
            base: realm_base(base, realm)?.to_owned(),
            rarity,
            canonical_base: base.to_owned(),
            item_class: view["itemClass"].as_str().unwrap_or_default().to_owned(),
            unique_names,
            localized: false,
            modifiers: english_modifiers(view, raw, rarity, base, realm),
        })
    }
}

fn current_tablet_roll(text: &str) -> Option<(String, f64)> {
    let (key, roll) = single_roll_key(text)?;
    let roll = roll.filter(|roll| roll.fract() == 0.0 && (6.0..=12.0).contains(roll))?;
    let current = text.split_once('(').map_or_else(
        // The legacy millisecond suffix can also print 6 seconds without an advanced range.
        || roll > 6.0,
        |(_, tier)| {
            tier.split_once(')')
                .and_then(|(range, _)| range.split_once('-'))
                .is_some_and(|(min, max)| min.trim() == "6" && max.trim() == "12")
        },
    );
    current.then_some((key, roll))
}

fn delirium_tablet_identity(
    raw: &str,
    header: usize,
    rarity: &str,
    localized: bool,
    realm: Realm,
) -> Result<PriceIdentity, &'static str> {
    let tablet = base_catalog()
        .delirium_tablet
        .as_ref()
        .ok_or("price-unsupported-item")?;
    let rarity = match rarity {
        "Magic" | "魔法" => PriceRarity::Magic,
        "Rare" | "稀有" => PriceRarity::Rare,
        _ => return Err("price-unsupported-item"),
    };
    // Locked PoB has no item model for Tablets; validate the game's clipboard sections directly.
    let mut lines = raw
        .trim_start_matches('\u{feff}')
        .trim_start()
        .lines()
        .skip(header + 1)
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .peekable();
    let mut names = Vec::new();
    while let Some(line) = lines.next_if(|line| !line.starts_with("--------")) {
        if names.len() == 2 {
            return Err("price-unsupported-item");
        }
        names.push(line);
    }
    let aliases = [
        Some(tablet.base.as_str()),
        tablet.china_base.as_deref(),
        tablet.traditional_base.as_deref(),
    ];
    let is_base = |line: &str| aliases.into_iter().flatten().any(|alias| line == alias);
    let is_magic_name = |line: &str| {
        // A magic clipboard may print a single name with its base between the affix names.
        is_base(line)
            || line
                .strip_suffix(" of Eternity")
                .and_then(|name| name.strip_suffix(tablet.base.as_str()))
                .is_some_and(|prefix| prefix.is_empty() || prefix.ends_with(' '))
            || [
                tablet.china_base.as_deref(),
                tablet.traditional_base.as_deref(),
            ]
            .into_iter()
            .flatten()
            .any(|alias| line.contains(alias))
    };
    let valid_base = match names.as_slice() {
        [_, base] => is_base(base),
        [name] if rarity == PriceRarity::Magic => is_magic_name(name),
        _ => false,
    };
    if !valid_base
        || lines.next().is_none()
        || lines
            .clone()
            .any(|line| matches!(line, "Unidentified" | "未鉴定" | "未鑑定" | "未鑒定"))
    {
        return Err("price-unsupported-item");
    }
    let base = match realm {
        Realm::Global => tablet.base.as_str(),
        Realm::Cn => tablet
            .china_base
            .as_deref()
            .ok_or("price-unsupported-item")?,
    };
    let mut lines = lines
        .take_while(|line| {
            !matches!(
                *line,
                "Corrupted"
                    | "Twice Corrupted"
                    | "已腐化"
                    | "已污染"
                    | "被腐化"
                    | "双重腐化"
                    | "雙重腐化"
                    | "Split"
                    | "分裂"
            )
        })
        .peekable();
    let boundary = |line: &str| localized_section_boundary(line) || line.starts_with("Item Level:");
    let mut modifier = None;
    while let Some(line) = lines.next() {
        let Some(heading) = line
            .strip_prefix('{')
            .and_then(|line| line.strip_suffix('}'))
            .map(str::trim)
        else {
            continue;
        };
        let suffix = if localized {
            (heading.starts_with("后缀") || heading.starts_with("後綴"))
                && localized_heading(line, false) == LocalizedHeading::Explicit
        } else {
            (heading == "Suffix Modifier" || heading.starts_with("Suffix Modifier "))
                && heading
                    .split('"')
                    .nth(1)
                    .is_none_or(|name| name == "of Eternity")
                && plain_english_heading(heading)
        };
        if suffix
            && let Some(text) = lines.next_if(|line| !boundary(line))
            && lines.peek().is_none_or(|line| boundary(line))
            && let Some((key, roll)) = current_tablet_roll(text)
            && let Some(stat) = tablet.stats.get(&key)
        {
            let row = PriceModifier::from_catalog(text, Some(stat), Some(roll), realm);
            if row.stat_id.is_none() || modifier.replace(row).is_some() {
                return Err("price-unsupported-item");
            }
        }
    }
    let modifier = modifier.ok_or("price-unsupported-item")?;
    Ok(PriceIdentity {
        base: base.to_owned(),
        rarity,
        canonical_base: tablet.base.clone(),
        item_class: "Tablet".into(),
        unique_names: Vec::new(),
        localized,
        modifiers: vec![modifier],
    })
}

fn foil_marker(line: &str) -> bool {
    const ENGLISH_MARKER: &str = "Foil Unique";
    let line = line.trim();
    // Xiletrade uses this clipboard marker even in its zh-CN and zh-TW resources.
    // Also accept localized labels as complete markers, never a substring of a name or mod.
    matches!(
        line,
        "箔片传奇"
            | "箔片传奇物品"
            | "闪金传奇"
            | "閃金傳奇"
            | "闪金传奇物品"
            | "閃金傳奇物品"
            | "闪光传奇"
            | "閃光傳奇"
    ) || line
        .split_at_checked(ENGLISH_MARKER.len())
        .is_some_and(|(prefix, tail)| {
            prefix.eq_ignore_ascii_case(ENGLISH_MARKER)
                && (tail.is_empty() || tail.starts_with([' ', ':', '：', '(']))
        })
}

fn unique_names(name: &str, realm: Realm) -> Result<Vec<String>, &'static str> {
    let valid_name = |name: &str| {
        !name.trim().is_empty()
            && name.encode_utf16().count() <= 160
            && !name.chars().any(char::is_control)
    };
    if !valid_name(name) {
        return Err("price-unique-unverified");
    }
    let catalog = base_catalog();
    let aliases = match realm {
        Realm::Cn => catalog.unique_china.get(name).map(Vec::as_slice),
        Realm::Global => catalog.unique_global.get(name).map(std::slice::from_ref),
    };
    // The official target catalogue still has to accept exactly one name for the requested base.
    let mut candidates = vec![name.to_owned()];
    if let Some(aliases) = aliases {
        candidates.extend(
            aliases
                .iter()
                .filter(|alias| *alias != name && valid_name(alias))
                .cloned(),
        );
    }
    Ok(candidates)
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

pub(super) fn canonical_unique_pair<'a>(
    name: &'a str,
    base: &'a str,
) -> Option<(&'a str, &'a str)> {
    let catalog = base_catalog();
    let name = if name.is_ascii() {
        name
    } else {
        catalog.unique_global.get(name)?
    };
    let base = if base.is_ascii() {
        base
    } else {
        catalog.canonical.get(base)?
    };
    catalog
        .unique_bases_by_name
        .get(name)?
        .iter()
        .any(|candidate| candidate == base)
        .then_some((name, base))
}

pub(super) fn foil_pob_mods<'a>(lines: &'a [String], group: &str) -> Option<Cow<'a, [String]>> {
    if lines.iter().all(|line| line.is_ascii()) {
        return Some(Cow::Borrowed(lines));
    }
    lines
        .iter()
        .map(|line| {
            if line.is_ascii() {
                return Some(line.clone());
            }
            if line.contains('#') {
                return None;
            }
            let mut tokens = roll_tokens(line);
            let roll = tokens.next();
            let template = if let Some(roll) = roll {
                let value = roll.parse::<f64>().ok()?;
                if !value.is_finite() || tokens.next().is_some() {
                    return None;
                }
                Cow::Owned(line.replacen(roll, "#", 1))
            } else {
                Cow::Borrowed(line.as_str())
            };
            let key = format!("{group}:{}", affix_line_key(&template.to_lowercase()));
            let english = base_catalog().foil_mod_translations.get(&key)?;
            Some(match roll {
                Some(roll) => english.replace('#', roll),
                None => english.clone(),
            })
        })
        .collect::<Option<Vec<_>>>()
        .map(Cow::Owned)
}

fn localized_identity(
    raw: &str,
    header: usize,
    rarity: &str,
    realm: Realm,
) -> Result<PriceIdentity, &'static str> {
    let rarity = match rarity {
        "普通" | "一般" => PriceRarity::Normal,
        "魔法" => PriceRarity::Magic,
        "稀有" => PriceRarity::Rare,
        "传奇" | "傳奇" => {
            if raw.lines().any(foil_marker) {
                PriceRarity::UniqueFoil
            } else {
                PriceRarity::Unique
            }
        }
        value if foil_marker(value) => PriceRarity::UniqueFoil,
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
            is_item_class_label(key).then(|| value.trim().to_owned())
        })
        .unwrap_or_default();
    lines.next(); // Rarity header.
    let mut lines = lines
        .filter(|line| !line.is_empty() && !(rarity.is_named_unique() && foil_marker(line)))
        .peekable();
    lines.next_if(|line| line.starts_with("--------"));
    let mut names = Vec::new();
    let name_count = if rarity == PriceRarity::Normal { 1 } else { 2 };
    while names.len() < name_count {
        let Some(line) = lines.next_if(|line| {
            !localized_section_boundary(line)
                && !line
                    .split_once([':', '：'])
                    .is_some_and(|(key, _)| key.chars().count() <= 80)
        }) else {
            break;
        };
        if ["你无法使用", "您无法使用", "你無法使用"]
            .iter()
            .any(|prefix| line.starts_with(prefix))
        {
            continue;
        }
        names.push(line);
    }
    let base = match (rarity, names.as_slice()) {
        (PriceRarity::Unique | PriceRarity::UniqueFoil, [title, base]) if title != base => *base,
        (PriceRarity::Unique | PriceRarity::UniqueFoil, _) => {
            return Err("price-unique-unverified");
        }
        (PriceRarity::Normal | PriceRarity::Magic, [base]) => *base,
        (PriceRarity::Magic | PriceRarity::Rare, [_, base]) => *base,
        _ => return Err("price-invalid-item"),
    };
    let without_quality = base.replace("精良的", "").replace("卓越", "");
    let lookup = if rarity == PriceRarity::Normal {
        without_quality.trim()
    } else {
        base
    };
    let canonical_base = resolve_localized_base(lookup, rarity == PriceRarity::Magic)
        .ok_or("price-unsupported-item")?;
    let unique_names = if rarity.is_named_unique() {
        if lines
            .clone()
            .any(|line| matches!(line, "未鉴定" | "未鑑定" | "未鑒定" | "Unidentified"))
        {
            return Err("price-unique-unverified");
        }
        unique_names(names[0], realm)?
    } else {
        Vec::new()
    };
    let unique = rarity
        .is_named_unique()
        .then(|| canonical_unique_pair(names[0], base))
        .flatten();
    let mageblood = unique == Some(("Mageblood", "Utility Belt"));
    let double_vision = unique.is_some_and(|(name, _)| name == "Double Vision");
    Ok(PriceIdentity {
        base: realm_base(canonical_base, realm)?.to_owned(),
        rarity,
        canonical_base: canonical_base.clone(),
        item_class,
        unique_names,
        localized: true,
        modifiers: localized_modifiers(
            lines,
            rarity,
            mageblood,
            double_vision,
            canonical_base,
            unique.map(|(name, _)| name),
            realm,
        ),
    })
}

fn resolve_localized_base(name: &str, allow_contains: bool) -> Option<&'static String> {
    let catalog = &base_catalog().canonical;
    if let Some(exact) = catalog.get(name) {
        return Some(exact);
    }
    if !allow_contains {
        return None;
    }
    let mut best = None;
    let mut length = 0;
    let mut ambiguous = false;
    for (alias, canonical) in catalog {
        if alias.chars().count() < 2 || !name.contains(alias) {
            continue;
        }
        if alias.len() > length {
            best = Some(canonical);
            length = alias.len();
            ambiguous = false;
        } else if alias.len() == length && best.is_some_and(|previous| previous != canonical) {
            ambiguous = true;
        }
    }
    if ambiguous { None } else { best }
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
                    | "格挡几率"
                    | "格擋機率"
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

#[derive(Clone, Copy, PartialEq, Eq)]
enum LocalizedHeading {
    Other,
    Explicit,
    NamedUnique,
    Enhancement,
}

fn localized_heading(line: &str, named_unique: bool) -> LocalizedHeading {
    let Some(heading) = line
        .strip_prefix('{')
        .and_then(|line| line.strip_suffix('}'))
        .map(str::trim)
    else {
        return LocalizedHeading::Other;
    };
    if matches!(heading, "强化" | "強化" | "强化属性" | "強化屬性") {
        return LocalizedHeading::Enhancement;
    }
    let special = [
        "亵渎", "褻瀆", "裂", "碎", "制作", "製作", "打造", "工艺", "工藝", "精华", "精華", "强化",
        "強化", "符文",
    ];
    if special.iter().any(|tag| heading.contains(tag)) {
        return LocalizedHeading::Other;
    }
    if ["前缀", "前綴", "后缀", "後綴"]
        .iter()
        .any(|prefix| heading.starts_with(prefix))
    {
        LocalizedHeading::Explicit
    } else if named_unique
        && ["传奇属性", "傳奇屬性", "传奇词缀", "傳奇詞綴"]
            .iter()
            .any(|prefix| heading.starts_with(prefix))
    {
        LocalizedHeading::NamedUnique
    } else {
        LocalizedHeading::Other
    }
}

fn localized_modifiers<'a>(
    lines: impl Iterator<Item = &'a str>,
    rarity: PriceRarity,
    mageblood: bool,
    double_vision: bool,
    canonical_base: &str,
    unique_name: Option<&str>,
    realm: Realm,
) -> Vec<PriceModifier> {
    // Without an explicit prefix/suffix heading a localized line can be an implicit, rune or property.
    let mut modifiers = Vec::new();
    let mut block = Vec::new();
    let mut heading = LocalizedHeading::Other;
    let flush = |block: &mut Vec<&str>, modifiers: &mut Vec<PriceModifier>, heading| {
        let room = 64 - modifiers.len();
        let explicit = matches!(
            heading,
            LocalizedHeading::Explicit | LocalizedHeading::NamedUnique
        );
        let options = match heading {
            LocalizedHeading::Enhancement => Some(&base_catalog().passive_enchant),
            LocalizedHeading::Explicit | LocalizedHeading::NamedUnique if mageblood => {
                Some(&base_catalog().mageblood_legacy)
            }
            _ => None,
        };
        if room > 0
            && let [text] = block.as_slice()
            && let Some(single) = options
                .and_then(|catalog| PriceModifier::fixed_option(text, catalog, true, realm))
                .or_else(|| {
                    explicit
                        .then(|| {
                            PriceModifier::damage_range(text, canonical_base, realm).or_else(|| {
                                PriceModifier::single_roll(
                                    text,
                                    canonical_base,
                                    unique_name,
                                    rarity,
                                    realm,
                                )
                            })
                        })
                        .flatten()
                })
        {
            modifiers.push(single);
            block.clear();
        } else if room > 0
            && block.len() == 2
            && explicit
            && let Some(compound) =
                PriceModifier::two_line(&block.join("\n"), true, realm, double_vision)
        {
            modifiers.push(compound);
            block.clear();
        } else {
            let single_explicit = heading == LocalizedHeading::Explicit && block.len() == 1;
            modifiers.extend(block.drain(..).take(room).map(|text| {
                PriceModifier::plain(
                    text,
                    single_explicit.then(|| localized_minimum(text)).flatten(),
                )
            }));
        }
    };
    for line in lines {
        if matches!(
            line,
            "已腐化" | "已污染" | "被腐化" | "双重腐化" | "雙重腐化" | "圣化" | "聖化" | "分裂"
        ) {
            break;
        }
        if localized_section_boundary(line) {
            flush(&mut block, &mut modifiers, heading);
            heading = localized_heading(line, rarity.is_named_unique());
        } else if line.len() <= 512 {
            block.push(line);
        } else {
            // A partially visible block cannot supply a known stat.
            heading = LocalizedHeading::Other;
        }
    }
    flush(&mut block, &mut modifiers, heading);
    modifiers
}

fn localized_minimum(text: &str) -> Option<f64> {
    single_value(&without_tier(text)?)
}

fn without_tier(text: &str) -> Option<Cow<'_, str>> {
    if text.contains(['—', '（', '）']) {
        return None;
    }
    if !text.contains(['(', ')']) {
        return Some(Cow::Borrowed(text));
    }
    let mut clean = String::with_capacity(text.len());
    let mut rest = text;
    while let Some((prefix, tier)) = rest.split_once('(') {
        let (range, suffix) = tier.split_once(')')?;
        let prefix = prefix.trim_end_matches(|c: char| c != '\n' && c.is_whitespace());
        let value = parse_signed_roll(prefix.rsplit(roll_separator).next()?)?;
        let range = range.trim();
        let leading_sign = usize::from(value < 0.0 && range.starts_with('-'));
        let separator = leading_sign + range[leading_sign..].find('-')?;
        let low = range[..separator].trim().parse::<f64>().ok()?;
        let high = range[separator + 1..].trim().parse::<f64>().ok()?;
        // A negative roll can print the tier as unsigned magnitudes, e.g. -17(20-10).
        let (min, max) = if value < 0.0 && low >= 0.0 && high >= 0.0 {
            (-low.max(high), -low.min(high))
        } else {
            (low, high)
        };
        if prefix.contains(')')
            || suffix.starts_with(|c| !roll_separator(c))
            || !low.is_finite()
            || !high.is_finite()
            || !(min..=max).contains(&value)
        {
            return None;
        }
        clean.push_str(prefix);
        rest = suffix;
    }
    if rest.contains(')') {
        return None;
    }
    clean.push_str(rest);
    Some(Cow::Owned(clean))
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
    #[serde(
        default,
        rename = "hideoutAvailable",
        skip_serializing_if = "Option::is_none"
    )]
    hideout_available: Option<bool>,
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
    rarity: Option<PriceRarity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item_level: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    socket_count: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    indexed_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    seller: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    online: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    seller_status: Option<SellerStatus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    corrupted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    identified: Option<bool>,
    properties: Vec<String>,
    requirements: Vec<String>,
    modifiers: Vec<PriceListingModGroup>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum SellerStatus {
    Online,
    Afk,
    Offline,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PriceRarity {
    Normal,
    Magic,
    Rare,
    Unique,
    UniqueFoil,
}

impl PriceRarity {
    fn is_named_unique(self) -> bool {
        matches!(self, Self::Unique | Self::UniqueFoil)
    }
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
            && self
                .seller
                .as_deref()
                .is_none_or(|name| !name.trim().is_empty() && safe(name))
            && match (self.online, self.seller_status) {
                (Some(online), Some(status)) => online == (status != SellerStatus::Offline),
                (None, None) => true,
                _ => false,
            }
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
    fn valid(
        &self,
        rarity: RarityFilter,
        name: Option<&str>,
        base: &str,
        allowed: Option<&HashSet<String>>,
    ) -> bool {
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
                            && detail.rarity.is_some_and(|r| {
                                rarity.matches(r)
                                    && (!r.is_named_unique()
                                        || (!detail.name.is_empty()
                                            && detail.identified != Some(false)))
                            })
                            && match allowed {
                                Some(bases) => detail
                                    .base_type
                                    .as_ref()
                                    .is_some_and(|base| bases.contains(base)),
                                None => detail
                                    .base_type
                                    .as_deref()
                                    .is_none_or(|actual| actual == base),
                            }
                            && name.is_none_or(|name| {
                                detail.name == name && detail.identified != Some(false)
                            })
                    })
            })
    }
}

pub const PRICE_QUOTE_MAX_BYTES: usize = 256_000;
// Search IDs stay in the native process; only the current quote page reaches the UI.
#[cfg(target_os = "macos")]
pub const PRICE_SEARCH_REPLY_MAX_BYTES: usize = PRICE_QUOTE_MAX_BYTES + 512_000;
pub const LISTING_DETAILS: &str = include_str!("market_listing_details.js");

pub fn quote_expression(
    routes: &Routes,
    page: &str,
    league: &str,
    identity: &PriceIdentity,
    criteria: &PriceQueryFilters,
) -> String {
    quote_script(routes, page, league, identity, criteria, None)
}

fn allowed_bases(
    identity: &PriceIdentity,
    criteria: &PriceQueryFilters,
    realm: Realm,
) -> Option<HashSet<String>> {
    let category = identity.relaxed_category(criteria)?;
    Some(
        base_catalog()
            .price_categories
            .iter()
            .filter(|(_, value)| *value == category)
            .filter_map(|(base, _)| realm_base(base, realm).ok().map(str::to_owned))
            .collect(),
    )
}

fn quote_script(
    routes: &Routes,
    page: &str,
    league: &str,
    identity: &PriceIdentity,
    criteria: &PriceQueryFilters,
    continuation: Option<Value>,
) -> String {
    let input = json!({"origin":routes.origin(), "realm":routes.realm.profile(), "pagePath":page, "league":league,
        "leaguesPath":routes.reference_path("leagues"), "itemsPath":routes.reference_path("items"), "statsPath":routes.reference_path("stats"),
        "searchPath":routes.search_path(league), "fetchPrefix":routes.fetch_prefix(),
        "base":identity.base, "rarity":identity.rarity_filter(criteria), "uniqueNames":identity.unique_names,
        "allowedBases":allowed_bases(identity, criteria, routes.realm), "continuation":continuation,
        "requiredStatId":identity.delirium_tablet_stat(),
        "body":identity.query(criteria), "maxQuoteBytes":PRICE_QUOTE_MAX_BYTES});
    let script = format!(
        "((input, request) => {}(input, request, {}, {}()))",
        include_str!("market_price_check.js").trim_end(),
        LISTING_DETAILS.trim_end(),
        ITEM_IDENTITY.trim_end(),
    );
    page_expression(&script, &input)
}

#[cfg(test)]
pub fn quote_response(
    value: Value,
    realm: Realm,
    league: &str,
    identity: &PriceIdentity,
    affix_count: usize,
) -> (&'static str, Option<Value>) {
    filtered_response(
        value,
        realm,
        league,
        identity,
        affix_count,
        &Default::default(),
        false,
    )
}

fn filtered_response(
    mut value: Value,
    realm: Realm,
    league: &str,
    identity: &PriceIdentity,
    affix_count: usize,
    criteria: &PriceQueryFilters,
    paged: bool,
) -> (&'static str, Option<Value>) {
    let status = match value["state"].as_str() {
        Some("price-page") => "price-page",
        Some("price-invalid-league") => "price-invalid-league",
        Some("price-leagues-failed") => "price-leagues-failed",
        Some("price-items-failed") => "price-items-failed",
        Some("price-affixes-unavailable") => "price-affixes-unavailable",
        Some("price-unsupported-item") => "price-unsupported-item",
        Some("price-unique-unverified") => "price-unique-unverified",
        Some("price-fetch-failed") => "price-fetch-failed",
        Some(state @ ("price-empty" | "price-ready")) => {
            let name = identity.verified_name(&value["name"]).map(str::to_owned);
            if identity.rarity.is_named_unique() && name.is_none() {
                return ("price-fetch-failed", None);
            }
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
                if !result.valid(
                    identity.rarity_filter(criteria),
                    name.as_deref(),
                    &identity.base,
                    allowed_bases(identity, criteria, realm).as_ref(),
                ) || (!paged && result.listings.is_empty())
                {
                    return ("price-fetch-failed", None);
                }
                ("price-ready", result)
            };
            let mut event = json!({"realm":realm.profile(), "league":league, "affixCount":affix_count,
                "base":identity.base, "total":result.total, "listings":result.listings});
            if let Some(category) = identity.relaxed_category(criteria) {
                event["category"] = json!(category);
            }
            if let Some(name) = name {
                event["name"] = json!(name);
                if let RarityFilter::Exact(rarity) = identity.rarity_filter(criteria) {
                    event["rarity"] = json!(rarity);
                }
            }
            return (status, Some(event));
        }
        _ => "price-search-failed",
    };
    (status, None)
}

const PAGE_SIZE: usize = 10;
const PRICE_PAGE_TTL: std::time::Duration = std::time::Duration::from_secs(15 * 60);

struct PricePages {
    ids: Vec<String>,
    total: u64,
    current: usize,
    identity: PriceIdentity,
    criteria: PriceQueryFilters,
    started: std::time::Instant,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PricePageRequest {
    batch: u32,
    page: usize,
}

impl PricePages {
    fn ids_for(&self, page: usize) -> Option<&[String]> {
        let offset = page.checked_sub(1)?.checked_mul(PAGE_SIZE)?;
        self.ids.get(offset..)?.chunks(PAGE_SIZE).next()
    }

    fn matches(&self, page: usize, event: &Value) -> bool {
        self.ids_for(page).is_some_and(|ids| {
            event["total"].as_u64() == Some(self.total)
                && event["listings"].as_array().is_some_and(|rows| {
                    rows.iter().all(|row| ids.iter().any(|id| row["id"] == *id))
                })
        })
    }
}

pub struct PriceListingBatch {
    batch: u32,
    realm: Realm,
    page: String,
    query: String,
    league: String,
    name: Option<String>,
    listings: HashMap<String, FavoriteItemIdentity>,
    pages: Option<PricePages>,
    attempted_visits: HashSet<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PriceListingRequest {
    batch: u32,
    id: String,
}

impl PriceListingBatch {
    pub fn start(
        mut value: Value,
        realm: Realm,
        page: String,
        league: String,
        identity: PriceIdentity,
        criteria: PriceQueryFilters,
    ) -> (&'static str, Option<Value>, Option<Self>) {
        let query = value["queryId"].as_str().unwrap_or_default().to_owned();
        let ids = value.get_mut("pageIds").map(Value::take);
        let (status, event) = filtered_response(
            value,
            realm,
            &league,
            &identity,
            criteria.stats.len(),
            &criteria,
            ids.is_some(),
        );
        let Some(mut event) = event else {
            return (status, None, None);
        };
        let mut batch = Self::receive(query, &mut event, realm, page, league, &identity);
        if let Some(raw) = ids {
            let failed = ("price-fetch-failed", None, None);
            let (Some(batch), Ok(ids)) =
                (batch.as_mut(), serde_json::from_value::<Vec<String>>(raw))
            else {
                return failed;
            };
            let mut seen = HashSet::new();
            let total = event["total"].as_u64().unwrap_or_default();
            if !(PAGE_SIZE + 1..=10_000).contains(&ids.len())
                || ids.len() as u64 > total
                || !ids.iter().all(|id| valid_id(id, 160) && seen.insert(id))
            {
                return failed;
            }
            let pages = PricePages {
                ids,
                total,
                current: 1,
                identity,
                criteria,
                started: std::time::Instant::now(),
            };
            if !pages.matches(1, &event) {
                return failed;
            }
            event["page"] = json!(1);
            event["pageCount"] = json!(pages.ids.len().div_ceil(PAGE_SIZE));
            batch.pages = Some(pages);
        }
        (status, Some(event), batch)
    }

    pub fn page_expression(
        &self,
        args: &Value,
        routes: &Routes,
        page: &str,
    ) -> Option<(usize, String)> {
        let request: PricePageRequest = serde_json::from_value(args.clone()).ok()?;
        let pages = self.pages.as_ref()?;
        if request.batch != self.batch
            || routes.realm != self.realm
            || self.page != page
            || request.page.abs_diff(pages.current) != 1
            || pages.started.elapsed() >= PRICE_PAGE_TTL
        {
            return None;
        }
        let ids = pages.ids_for(request.page)?;
        let url = url::Url::parse(page).ok()?;
        let input =
            json!({"id": self.query, "result": ids, "total": pages.total, "name": self.name});
        Some((
            request.page,
            quote_script(
                routes,
                url.path(),
                &self.league,
                &pages.identity,
                &pages.criteria,
                Some(input),
            ),
        ))
    }

    pub fn finish_page(&mut self, page: usize, value: Value) -> Option<Value> {
        let pages = self.pages.as_ref()?;
        if value["state"] != "price-ready"
            || value["queryId"] != self.query
            || value["name"].as_str() != self.name.as_deref()
            || pages.started.elapsed() >= PRICE_PAGE_TTL
            || page.abs_diff(pages.current) != 1
        {
            return None;
        }
        let (_, event) = filtered_response(
            value,
            self.realm,
            &self.league,
            &pages.identity,
            pages.criteria.stats.len(),
            &pages.criteria,
            true,
        );
        let mut event = event?;
        if !pages.matches(page, &event) {
            return None;
        }
        let mut next = Self::receive(
            self.query.clone(),
            &mut event,
            self.realm,
            self.page.clone(),
            self.league.clone(),
            &pages.identity,
        )?;
        event["page"] = json!(page);
        event["pageCount"] = json!(pages.ids.len().div_ceil(PAGE_SIZE));
        next.attempted_visits = std::mem::take(&mut self.attempted_visits);
        next.pages = self.pages.take();
        next.pages.as_mut()?.current = page;
        *self = next;
        Some(event)
    }

    fn receive(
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
        let mut listings = HashMap::new();
        for row in event["listings"].as_array()? {
            let detail = &row["detail"];
            let Some(id) = row["id"]
                .as_str()
                .filter(|id| id.len() >= 4 && !detail.is_null())
            else {
                continue;
            };
            let rarity: PriceRarity = serde_json::from_value(detail["rarity"].clone()).ok()?;
            listings.insert(
                id.to_owned(),
                FavoriteItemIdentity {
                    base: detail["baseType"]
                        .as_str()
                        .unwrap_or(&identity.base)
                        .to_owned(),
                    rarity,
                    name: if rarity.is_named_unique() {
                        Some(detail["name"].as_str()?.to_owned())
                    } else {
                        None
                    },
                },
            );
        }
        let name = identity.verified_name(&event["name"]).map(str::to_owned);
        if identity.rarity.is_named_unique() && name.is_none() {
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
            league,
            name,
            listings,
            pages: None,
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
        if args.batch != self.batch || self.realm != realm || self.page != page {
            return None;
        }
        let exact_item = Some(self.listings.get(&args.id)?.clone());
        Some((
            ListingRef {
                position: None,
                listing_id: args.id,
                query_id: self.query.clone(),
                realm: realm.profile().into(),
            },
            FavoriteScope {
                league: self.league.clone(),
                exact_item,
            },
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
            scope.exact_item.as_ref().filter(|item| item.name.is_some()),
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
    fn price_listing_hideout_availability_is_boolean_and_optional() {
        let mut value = json!({"id":"item-1", "amount":1, "currency":"chaos"});
        let legacy: PriceListing = serde_json::from_value(value.clone()).unwrap();
        assert!(
            serde_json::to_value(legacy)
                .unwrap()
                .get("hideoutAvailable")
                .is_none()
        );
        for available in [true, false] {
            value["hideoutAvailable"] = json!(available);
            let listing: PriceListing = serde_json::from_value(value.clone()).unwrap();
            assert_eq!(
                serde_json::to_value(listing).unwrap()["hideoutAvailable"],
                available
            );
        }
        value["hideoutAvailable"] = json!("true");
        assert!(serde_json::from_value::<PriceListing>(value).is_err());
    }

    #[test]
    fn listing_seller_details_validate_status_and_preserve_legacy_quotes() {
        let base =
            json!({"name":"", "rarity":"rare", "properties":[], "requirements":[], "modifiers":[]});
        let legacy: PriceListingDetail = serde_json::from_value(base.clone()).unwrap();
        assert!(legacy.valid());
        let legacy_json = serde_json::to_value(legacy).unwrap();
        for key in ["seller", "online", "sellerStatus"] {
            assert!(legacy_json.get(key).is_none());
        }

        for (status, online) in [("online", true), ("afk", true), ("offline", false)] {
            let mut value = base.clone();
            value["seller"] = json!("FixtureSeller#1234");
            value["online"] = json!(online);
            value["sellerStatus"] = json!(status);
            let detail: PriceListingDetail = serde_json::from_value(value.clone()).unwrap();
            assert!(detail.valid());
            let encoded = serde_json::to_value(detail).unwrap();
            assert_eq!(encoded["seller"], value["seller"]);
            assert_eq!(encoded["online"], value["online"]);
            assert_eq!(encoded["sellerStatus"], value["sellerStatus"]);
            value["online"] = json!(!online);
            assert!(
                !serde_json::from_value::<PriceListingDetail>(value)
                    .unwrap()
                    .valid()
            );
        }

        for name in [
            "".to_string(),
            "   ".to_string(),
            "bad\u{0}name".to_string(),
            "x".repeat(241),
            "😀".repeat(121),
        ] {
            let mut value = base.clone();
            value["seller"] = json!(name);
            assert!(
                !serde_json::from_value::<PriceListingDetail>(value)
                    .unwrap()
                    .valid()
            );
        }
        let mut value = base.clone();
        value["online"] = json!(true);
        assert!(
            !serde_json::from_value::<PriceListingDetail>(value.clone())
                .unwrap()
                .valid()
        );
        value["sellerStatus"] = json!("unknown");
        assert!(serde_json::from_value::<PriceListingDetail>(value).is_err());
        let mut value = base;
        value["sellerStatus"] = json!("afk");
        assert!(
            !serde_json::from_value::<PriceListingDetail>(value)
                .unwrap()
                .valid()
        );
    }

    #[test]
    fn named_unique_uses_realm_aliases_and_rejects_an_unverified_result_identity() {
        let raw = "物品類別：項鍊\n稀有度：傳奇\n永恆凝視\n蒼藍項鍊\n--------\n物品等級：75";
        let (header, rarity, _) = rarity_header(raw).unwrap();
        let global = localized_identity(raw, header, rarity, Realm::Global).unwrap();
        let cn = localized_identity(raw, header, rarity, Realm::Cn).unwrap();
        assert_eq!(global.rarity, PriceRarity::Unique);
        assert_eq!(global.base, "Azure Amulet");
        assert_eq!(cn.base, "碧蓝项链");
        assert!(
            global
                .unique_names
                .iter()
                .any(|name| name == "The Everlasting Gaze")
        );
        assert!(cn.unique_names.iter().any(|name| name == "永恒凝望"));
        assert_eq!(
            global.query(&PriceQueryFilters::default())["query"]["filters"]["type_filters"]["filters"]
                ["category"]["option"],
            "accessory.amulet"
        );
        let unidentified = "物品类别：项链\n稀有度：传奇\n碧蓝项链\n--------\n未鉴定";
        assert!(matches!(
            localized_identity(unidentified, 1, "传奇", Realm::Cn),
            Err("price-unique-unverified")
        ));
        assert!(matches!(
            localized_identity(&format!("{raw}\n未鑑定"), header, rarity, Realm::Cn),
            Err("price-unique-unverified")
        ));

        let reply = json!({"state":"price-ready", "name":"The Everlasting Gaze", "queryId":"official-code", "result":{
            "total":1, "listings":[{"id":"chosen", "amount":7, "currency":"exalted", "detail":{
                "name":"The Everlasting Gaze", "rarity":"unique", "properties":[], "requirements":[], "modifiers":[]
            }}]
        }});
        let (status, event) = quote_response(reply.clone(), Realm::Global, "Fixture", &global, 0);
        assert_eq!(status, "price-ready");
        let mut event = event.unwrap();
        assert_eq!(event["name"], "The Everlasting Gaze");
        let routes = Routes::new(Realm::Global, None);
        let page = format!("{}/trade2", routes.origin());
        let batch = PriceListingBatch::receive(
            "official-code".into(),
            &mut event,
            Realm::Global,
            page,
            "Fixture".into(),
            &global,
        )
        .unwrap();
        assert_eq!(
            batch.listings["chosen"].name.as_deref(),
            Some("The Everlasting Gaze")
        );
        let mut forged = reply.clone();
        forged["name"] = json!("Other unique");
        assert_eq!(
            quote_response(forged, Realm::Global, "Fixture", &global, 0),
            ("price-fetch-failed", None)
        );
        let mut forged = reply;
        forged["result"]["listings"][0]["detail"]["name"] = json!("Other unique");
        assert_eq!(
            quote_response(forged, Realm::Global, "Fixture", &global, 0),
            ("price-fetch-failed", None)
        );
    }

    #[test]
    fn foil_price_checks_preserve_clipboard_and_pob_variant() {
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        let clipboard = "Item Class: Amulets\nRarity: Unique\nThe Everlasting Gaze\nAzure Amulet\n--------\nItem Level: 75\n--------\nFoil Unique (Fixture)";
        let canonical = "Rarity: RELIC\nThe Everlasting Gaze\nAzure Amulet\nItem Level: 75\nImplicits: 0\n+52 to maximum Mana";
        let china = "物品类别：项链\n稀有度：传奇\n永恒凝望\n碧蓝项链\n--------\n物品等级：75\n--------\n箔片传奇物品";
        let traditional =
            "物品類別：項鍊\n稀有度：閃金傳奇\n永恆凝視\n蒼藍項鍊\n--------\n物品等級：75";
        for (raw, realm, base, name) in [
            (
                clipboard,
                Realm::Global,
                "Azure Amulet",
                "The Everlasting Gaze",
            ),
            (
                canonical,
                Realm::Global,
                "Azure Amulet",
                "The Everlasting Gaze",
            ),
            (canonical, Realm::Cn, "碧蓝项链", "永恒凝望"),
            (china, Realm::Cn, "碧蓝项链", "永恒凝望"),
            (
                traditional,
                Realm::Global,
                "Azure Amulet",
                "The Everlasting Gaze",
            ),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.rarity, PriceRarity::UniqueFoil);
            let query = identity.query(&PriceQueryFilters::default());
            assert_eq!(query["query"]["type"], base);
            assert!(
                identity
                    .unique_names
                    .iter()
                    .any(|candidate| candidate == name)
            );
            assert_eq!(
                query["query"]["filters"]["type_filters"]["filters"]["rarity"]["option"],
                "uniquefoil"
            );

            let mut reply = json!({"state":"price-ready", "name":name, "result":{"total":1, "listings":[{
                "id":"foil-exact", "amount":5, "currency":"exalted", "detail":{
                    "name":name, "rarity":"uniquefoil", "properties":[], "requirements":[], "modifiers":[]
                }
            }]}});
            let (status, event) = quote_response(reply.clone(), realm, "Fixture", &identity, 0);
            assert_eq!(status, "price-ready");
            let mut event = event.unwrap();
            assert_eq!(event["rarity"], "uniquefoil");
            let routes = Routes::new(realm, None);
            let page = format!("{}{}", routes.origin(), routes.trade_path());
            let batch = PriceListingBatch::receive(
                "foil-query".into(),
                &mut event,
                realm,
                page,
                "Fixture".into(),
                &identity,
            )
            .unwrap();
            let scope = batch.listings.values().next().unwrap();
            assert_eq!(scope.rarity, PriceRarity::UniqueFoil);
            assert_eq!(scope.name.as_deref(), Some(name));

            reply["result"]["listings"][0]["detail"]["rarity"] = json!("unique");
            assert_eq!(
                quote_response(reply, realm, "Fixture", &identity, 0),
                ("price-fetch-failed", None)
            );
        }
        assert!(matches!(
            parser.parse_item(&format!("{china}\n未鉴定"), Realm::Cn),
            Err("price-unique-unverified")
        ));
        assert!(!foil_marker("It was a Foil Unique, long ago."));
    }

    #[test]
    fn two_line_review_keeps_one_roll_and_requires_its_unambiguous_stat_id() {
        const STAT: &str = "explicit.stat_1509533589";
        const EN: &str = "Item Class: Amulets\nRarity: Unique\nYoke of Suffering\nBloodstone Amulet\n--------\nItem Level: 75\n--------\nEnemies take 18% increased Damage for each Elemental Ailment type among\nyour Ailments on them\n20% increased Rarity of Items found\nYour other Modifiers to Rarity of Items found do not apply";
        const CN: &str = "物品类别：项链\n稀有度：传奇\n苦难羁绊\n血岩项链\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n敌人每受到一种你施加的元素异常状态类型影响，\n其受到的伤害提高 18 (15-20)%\n{ 传奇属性 }\n物品稀有度提高 20%\n你的其他 物品稀有度词缀均不生效";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm) in [(EN, Realm::Global), (CN, Realm::Cn)] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 2);
            assert_eq!(identity.modifiers[0].stat_id, Some(STAT));
            assert_eq!(identity.modifiers[0].min, Some(18.0));
            assert!(identity.modifiers[1].text.contains('\n'));
            assert_eq!(identity.modifiers[1].stat_id, None);
            assert_eq!(identity.modifiers[1].min, None);
            let page = "fixture page";
            let confirm = |index, id: &str, range| {
                let draft = AffixDraft::new(
                    realm,
                    page.into(),
                    "Fixture".into(),
                    parser.parse_item(raw, realm).unwrap(),
                );
                let mut request = json!({"id":draft.id,"realm":realm.profile(),"selections":[{"index":index,"id":id}]});
                if let Some(range) = range {
                    request["selections"][0]["range"] = range;
                }
                draft.confirm(&request, realm, page)
            };
            assert!(confirm(0, "explicit.stat_1050105434", None).is_none());
            assert!(confirm(1, "explicit.stat_2261942307", None).is_none());
            assert!(confirm(1, "explicit.stat_1602191394", None).is_none());
            let (draft, criteria) = confirm(0, STAT, Some(json!({"min":16.5,"max":20}))).unwrap();
            assert_eq!(
                draft.identity.query(&criteria)["query"]["stats"],
                json!([{"type":"and","filters":[{"id":STAT,"value":{"min":16.5,"max":20.0}}]}])
            );
        }
        for unusable in [
            CN.replace("其受到的伤害提高", "其受到的未识别效果提高"),
            CN.replace("(15-20)", "(19-22)"),
            CN.replace("{ 传奇属性 }", "{ 亵渎的 传奇属性 }"),
            CN.replace("(15-20)%", "(15-20)%\n额外一行"),
        ] {
            let identity = parser.parse_item(&unusable, Realm::Cn).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|modifier| modifier.min.is_none())
            );
        }
        let unknown_english = EN
            .replace(
                "20% increased Rarity",
                "{ Unique Modifier }\n20% increased Rarity",
            )
            .replace(
                "Your other Modifiers to Rarity of Items found do not apply",
                "An unrecognized continuation",
            );
        let identity = parser.parse_item(&unknown_english, Realm::Global).unwrap();
        assert_eq!(identity.modifiers.len(), 2);
        assert_eq!(identity.modifiers[0].stat_id, Some(STAT));
        assert_eq!(identity.modifiers[1].min, None);
        let advanced_english = EN
            .replace(
                "Enemies take 18%",
                "{ Unique Modifier }\nEnemies take 18(15-20)%",
            )
            .replace(
                "20% increased Rarity",
                "{ Unique Modifier }\n20% increased Rarity",
            );
        let advanced = parser.parse_item(&advanced_english, Realm::Global).unwrap();
        assert_eq!(advanced.modifiers[0].stat_id, Some(STAT));
        assert_eq!(advanced.modifiers[0].min, Some(18.0));
        assert!(advanced.modifiers[0].text.contains("18(15-20)%"));

        let longer_english = advanced_english.replace("18(15-20)%", "18%").replace(
            "your Ailments on them\n{ Unique Modifier }",
            "your Ailments on them\nAn unrecognized third line\n{ Unique Modifier }",
        );
        let longer = parser.parse_item(&longer_english, Realm::Global).unwrap();
        assert!(
            longer
                .modifiers
                .iter()
                .all(|modifier| modifier.stat_id.is_none())
        );
    }

    #[test]
    fn removed_corrupted_blood_stat_is_not_bound_or_submitted() {
        const STAT: &str = "explicit.stat_1695767482";
        const EN_POB: &str = "Rarity: UNIQUE\nBloodbarrier\nIron Buckler\nItem Level: 75\nImplicits: 0\nInflict Corrupted Blood for 5 seconds on Block, dealing 50% of\nyour maximum Life as Physical damage per second";
        const EN_MARKED: &str = "Item Class: Bucklers\nRarity: Unique\nBloodbarrier\nIron Buckler\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nInflict Corrupted Blood for 5 second on Block, dealing 50% of\nyour maximum Life as Physical damage per second";
        const CN: &str = "物品类别：轻盾\n稀有度：传奇\n血垒障壁\n锻铁轻盾\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n格挡时施加腐化之血，持续 5 (4-6) 秒，\n每秒造成相当于你生命上限 50 (40-60)% 的物理伤害";
        const TW: &str = "物品類別：輕盾\n稀有度：傳奇\n鮮血屏障\n符煉鍛鐵輕盾\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n格擋時對目標造成持續5秒的腐化之血\n每秒造成等同於你最大生命50%的物理傷害";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        let advanced = EN_MARKED.replace(
            "5 second on Block, dealing 50%",
            "5(4-6) seconds on Block, dealing 50(40-60)%",
        );
        let china_runemastered = CN.replace("锻铁轻盾", "符文师匠锻铁轻盾");
        for (raw, realm, base, canonical_base) in [
            (EN_POB, Realm::Global, "Iron Buckler", "Iron Buckler"),
            (EN_MARKED, Realm::Global, "Iron Buckler", "Iron Buckler"),
            (&advanced, Realm::Global, "Iron Buckler", "Iron Buckler"),
            (CN, Realm::Cn, "锻铁轻盾", "Iron Buckler"),
            (
                &china_runemastered,
                Realm::Cn,
                "符文师匠锻铁轻盾",
                "Runemastered Iron Buckler",
            ),
            (
                TW,
                Realm::Global,
                "Runemastered Iron Buckler",
                "Runemastered Iron Buckler",
            ),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.base, base);
            assert_eq!(identity.canonical_base, canonical_base);
            assert!(!identity.modifiers.is_empty(), "{raw}");
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none()),
                "{raw}"
            );
            assert!(
                identity.modifiers.iter().all(|affix| affix.min.is_none()),
                "{raw}"
            );
            assert!(
                identity
                    .modifiers
                    .iter()
                    .any(|affix| affix.text.contains("50")),
                "{raw}"
            );

            // This ID is absent from the current catalog. Even a numeric draft
            // must not submit a legacy ID without a verified binding.
            let mut draft = identity.clone();
            draft.modifiers[0].min = Some(5.0);
            assert!(
                draft
                    .stats(vec![PriceSelection {
                        index: 0,
                        id: STAT.into(),
                        range: None,
                    }])
                    .is_none(),
                "{raw}"
            );
        }
        for raw in [
            CN.replace("50 (40-60)", "-50"),
            CN.replace("(40-60)", "(60-80)"),
            CN.replace("5 (4-6)", "#"),
            CN.replace("每秒造成", "额外一行\n每秒造成"),
            CN.replace("{ 传奇属性 }", "{ 破碎的传奇属性 }"),
            CN.replace("格挡时施加腐化之血，持续 5 (4-6) 秒，\n每秒造成相当于你生命上限 50 (40-60)% 的物理伤害",
                "当你装填时，触发双灵涌动\n交替获得 5 次冰霜涌动或 10 次火焰涌动"),
        ] {
            let identity = parser.parse_item(&raw, Realm::Cn).unwrap();
            assert!(identity.modifiers.iter().all(|modifier| modifier.min.is_none()), "{raw}");
        }
        let special = EN_MARKED
            .replace("5 second", "5 seconds")
            .replace("Unique Modifier", "Unique Modifier (Fractured)");
        assert!(
            parser
                .parse_item(&special, Realm::Global)
                .unwrap()
                .modifiers
                .iter()
                .all(|modifier| modifier.min.is_none())
        );
    }

    #[test]
    fn gemini_surge_reviews_one_cold_surge_range_on_double_vision() {
        const STAT: &str = "explicit.stat_331648983";
        const EN: &str = "Item Class: Crossbows\nRarity: Unique\nDouble Vision\nDyad Crossbow\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nWhen you reload, triggers Gemini Surge to alternately\ngain 4(2-6) Cold Surge or 6(2-6) Fire Surge";
        const POB: &str = "Rarity: UNIQUE\nDouble Vision\nDyad Crossbow\nItem Level: 75\nImplicits: 0\nWhen you reload, triggers Gemini Surge to alternately\ngain 4 Cold Surges or 6 Fire Surges";
        const CN: &str = "物品类别：战弩\n稀有度：传奇\n双生视界\n双联战弩\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n当你装填时，触发双灵涌动\n交替获得 5 (2-6) 次冰霜涌动或 3 (2-6) 次火焰涌动";
        const TW: &str = "物品類別：十字弓\n稀有度：傳奇\n雙重視界\n雙生十字弓\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n當你裝填時，觸發雙靈波動，\n交替獲得4冰冷波動或2火焰波動";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        let runemastered = CN.replace("双联战弩", "符文师匠双联战弩");
        for (raw, realm, cold, fire) in [
            (EN, Realm::Global, 4.0, "6(2-6)"),
            (POB, Realm::Global, 4.0, "6 Fire Surges"),
            (CN, Realm::Cn, 5.0, "3 (2-6)"),
            (&runemastered, Realm::Cn, 5.0, "3 (2-6)"),
            (TW, Realm::Global, 4.0, "2火焰波動"),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            let draft = AffixDraft::new(
                realm,
                "review-page".into(),
                "Fixture League".into(),
                identity,
            );
            let review = draft.review();
            let modifiers = review["modifiers"].as_array().unwrap();
            assert_eq!(modifiers.len(), 1, "{raw}");
            assert_eq!(modifiers[0]["statId"], STAT);
            assert_eq!(modifiers[0]["min"], cold);
            assert_eq!(modifiers[0]["unit"], "coldSurges");
            let line = modifiers[0]["text"].as_str().unwrap();
            assert!(line.contains('\n') && line.contains(fire), "{line}");
            let args = json!({"id":review["id"], "realm":realm.profile(), "selections":[{"id":STAT,"index":0}]});
            let (draft, query) = draft.confirm(&args, realm, "review-page").unwrap();
            assert_eq!(
                draft.identity.query(&query)["query"]["stats"],
                json!([{"type":"and","filters":[{"id":STAT,"value":{"min":cold}}]}]),
            );
        }
        for (raw, realm) in [
            (EN.replace("{ Unique Modifier }\n", ""), Realm::Global),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (
                EN.replace("Fire Surge", "Fire Surge\nUnrecognized third line"),
                Realm::Global,
            ),
            (
                CN.replace("双生视界\n双联战弩", "末后哀歌\n苍凉战弩"),
                Realm::Cn,
            ),
            (CN.replace("5 (2-6)", "5 (2-4)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            let draft = AffixDraft::new(
                realm,
                "review-page".into(),
                "Fixture League".into(),
                identity,
            );
            assert!(
                draft.review()["modifiers"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|modifier| modifier["min"].is_null()),
                "{raw}",
            );
        }
    }

    #[test]
    fn attack_physical_damage_reviews_only_the_lower_roll() {
        const STAT: &str = "explicit.stat_3032590688";
        const EN: &str = "Item Class: Gloves\nRarity: Unique\nTreefingers\nRiveted Mitts\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 8(6-10) to 15(12-16) Physical Damage to Attacks";
        const CN: &str = "物品类别：手套\n稀有度：传奇\n树之指\n铆接护手\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n攻击附加 9 (6-10) - 13 (12-16) 物理伤害";
        const TW: &str = "物品類別：手套\n稀有度：傳奇\n樹木之指\n鉚接長手套\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n攻擊附加7至16物理傷害";
        const POB: &str = "Rarity: UNIQUE\nTreefingers\nRiveted Mitts\nItem Level: 75\nImplicits: 0\nAdds 8 to 15 Physical Damage to Attacks";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, lower) in [
            (EN, Realm::Global, 8.0),
            (CN, Realm::Cn, 9.0),
            (TW, Realm::Global, 7.0),
            (POB, Realm::Global, 8.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            let draft = AffixDraft::new(realm, "review-page".into(), "Fixture".into(), identity);
            let review = draft.review();
            let modifiers = review["modifiers"].as_array().unwrap();
            assert_eq!(modifiers.len(), 1, "{raw}");
            assert_eq!(modifiers[0]["statId"], STAT);
            assert_eq!(modifiers[0]["unit"], "attackPhysicalMinimum");
            assert_eq!(modifiers[0]["min"], lower);
            assert_eq!(modifiers[0]["text"], raw.lines().last().unwrap());

            let criteria = json!({"id":review["id"], "realm":realm.profile(), "selections":[{"id":STAT,"index":0}]});
            let (draft, query) = draft.confirm(&criteria, realm, "review-page").unwrap();
            assert_eq!(
                draft.identity.query(&query)["query"]["stats"],
                json!([{"type":"and","filters":[{"id":STAT,"value":{"min":lower}}]}]),
            );
            let bounds = json!({"min":lower - 0.5, "max":lower + 1.0});
            let mut edited = criteria;
            edited["selections"][0]["range"] = bounds.clone();
            let (draft, query) = draft.confirm(&edited, realm, "review-page").unwrap();
            assert_eq!(
                draft.identity.query(&query)["query"]["stats"],
                json!([{"type":"and","filters":[{"id":STAT,"value":bounds}]}]),
            );
            edited["selections"][0]["id"] = json!("explicit.stat_1940865751");
            assert!(draft.confirm(&edited, realm, "review-page").is_none());
        }
        for (raw, realm) in [
            (EN.replace("{ Unique Modifier }\n", ""), Realm::Global),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (format!("{EN}\nUnknown continuation"), Realm::Global),
            (EN.replace("8(6-10)", "(6-10)"), Realm::Global),
            (POB.replace("Implicits: 0", "Implicits: 1"), Realm::Global),
            (POB.replace("8 to 15", "16 to 8"), Realm::Global),
            (CN.replace("传奇属性", "破碎的传奇属性"), Realm::Cn),
            (CN.replace("9 (6-10)", "9 (6-8)"), Realm::Cn),
            (CN.replace("攻击附加", "附加"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|modifier| modifier.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn physical_thorns_damage_reviews_only_the_lower_roll() {
        const STAT: &str = "explicit.stat_2881298780";
        const EN: &str = "Item Class: Helmets\nRarity: Unique\nCrown of Thorns\nTwig Circlet\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n4(3-5) to 9(6-10) Physical Thorns damage";
        const CN: &str = "物品类别：头盔\n稀有度：传奇\n刺棘之冠\n细枝头冠\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n5 (3-5) - 7 (6-10) 物理荆棘伤害";
        const TW: &str = "物品類別：頭盔\n稀有度：傳奇\n刺棘之冠\n嫩枝頭環\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n3至10點物理荊棘傷害";
        const POB: &str = "Rarity: UNIQUE\nCrown of Thorns\nTwig Circlet\nItem Level: 75\nImplicits: 0\n4 to 9 Physical Thorns damage";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, lower) in [
            (EN, Realm::Global, 4.0),
            (CN, Realm::Cn, 5.0),
            (TW, Realm::Global, 3.0),
            (POB, Realm::Global, 4.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "physicalThornsMinimum");
            assert_eq!(review["min"], lower);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str, range| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range,
                }])
            };
            assert_eq!(
                json!(stats(STAT, None).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            assert_eq!(
                json!(
                    stats(
                        STAT,
                        Some(PriceRange {
                            min: Some(lower - 0.5),
                            max: Some(lower + 1.25)
                        })
                    )
                    .unwrap()
                ),
                json!([{"id":STAT,"value":{"min":lower - 0.5,"max":lower + 1.25}}]),
            );
            assert!(stats("explicit.stat_3032590688", None).is_none());
            assert!(stats("explicit.stat_1993950627", None).is_none());
        }
        for (raw, realm) in [
            (EN.replace("{ Unique Modifier }\n", ""), Realm::Global),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (format!("{EN}\nUnknown continuation"), Realm::Global),
            (EN.replace("4(3-5)", "(3-5)"), Realm::Global),
            (POB.replace("Physical Thorns", "Fire Thorns"), Realm::Global),
            (POB.replace("4 to 9", "9 to 4"), Realm::Global),
            (CN.replace("传奇属性", "破碎的传奇属性"), Realm::Cn),
            (CN.replace("7 (6-10)", "7 (8-10)"), Realm::Cn),
            (
                CN.replace("物理荆棘伤害", "每层符文护板附加物理荆棘伤害"),
                Realm::Cn,
            ),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|modifier| modifier.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn attack_chaos_damage_binds_only_the_explicit_lower_roll() {
        const STAT: &str = "explicit.stat_674553446";
        const EN: &str = "Item Class: Rings\nRarity: Unique\nBlackheart\nIron Ring\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 5(4-6) to 9(8-10) Chaos Damage to Attacks";
        const CN: &str = "物品类别：戒指\n稀有度：传奇\n幽暗之语\n锻铁戒指\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n攻击附加 6 (4-6) - 8 (8-10) 基础混沌伤害";
        const TW: &str = "物品類別：戒指\n稀有度：傳奇\n幽暗之語\n鍛鐵戒指\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n攻擊附加4至10混沌傷害";
        const POB: &str = "Rarity: UNIQUE\nBlackheart\nIron Ring\nItem Level: 75\nImplicits: 1\nAdds 1 to 4 Physical Damage to Attacks\nAdds 5 to 9 Chaos Damage to Attacks";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, index, lower) in [
            (EN, Realm::Global, 0, 5.0),
            (CN, Realm::Cn, 0, 6.0),
            (TW, Realm::Global, 0, 4.0),
            (POB, Realm::Global, 1, 5.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), index + 1, "{raw}");
            assert!(
                identity.modifiers[..index]
                    .iter()
                    .all(|affix| affix.min.is_none())
            );
            let review = json!(&identity.modifiers[index]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "attackChaosMinimum");
            assert_eq!(review["min"], lower);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            assert!(stats("explicit.stat_2223678961").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Implicit Modifier"),
                Realm::Global,
            ),
            (
                EN.replace("Chaos Damage to Attacks", "Chaos damage"),
                Realm::Global,
            ),
            (EN.replace("5(4-6)", "5(6-8)"), Realm::Global),
            (CN.replace("传奇属性", "破碎的传奇属性"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity.modifiers.iter().all(|affix| affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn attack_fire_damage_keeps_same_text_implicit_out_of_the_review() {
        const STAT: &str = "explicit.stat_1573130764";
        const EN: &str = "Item Class: Quivers\nRarity: Unique\nBlackgleam\nFire Quiver\n--------\nItem Level: 75\n--------\n{ Implicit Modifier }\nAdds 3 to 5 Fire damage to Attacks\n--------\n{ Unique Modifier }\nAdds 4(3-5) to 8(6-9) Fire damage to Attacks";
        const CN: &str = "物品类别：箭袋\n稀有度：传奇\n黑炎之芒\n火灵箭袋\n--------\n物品等级：75\n--------\n{ 基底属性 }\n攻击附加 3 - 5 基础火焰伤害\n--------\n{ 传奇属性 }\n攻击附加 5 (3-5) - 7 (6-9) 基础火焰伤害";
        const TW: &str = "物品類別：箭袋\n稀有度：傳奇\n黑炎之芒\n火焰箭袋\n--------\n物品等級：75\n--------\n{ 基底屬性 }\n攻擊附加3至5火焰傷害\n--------\n{ 傳奇屬性 }\n攻擊附加4至9火焰傷害";
        const POB: &str = "Rarity: UNIQUE\nBlackgleam\nFire Quiver\nItem Level: 75\nImplicits: 1\nAdds 3 to 5 Fire damage to Attacks\nAdds 4 to 8 Fire damage to Attacks";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, base, lower) in [
            (EN, Realm::Global, "Fire Quiver", 4.0),
            (CN, Realm::Cn, "火灵箭袋", 5.0),
            (TW, Realm::Global, "Fire Quiver", 4.0),
            (POB, Realm::Global, "Fire Quiver", 4.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.canonical_base, "Fire Quiver");
            assert_eq!(identity.base, base);
            assert_eq!(identity.modifiers.len(), 2, "{raw}");
            assert!(identity.modifiers[0].min.is_none());
            assert!(identity.modifiers[0].stat_id.is_none());
            let review = json!(&identity.modifiers[1]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "attackFireMinimum");
            assert_eq!(review["min"], lower);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |index, id: &str| {
                identity.stats(vec![PriceSelection {
                    index,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(1, STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            assert!(stats(0, STAT).is_none());
            assert!(stats(1, "implicit.stat_1573130764").is_none());
        }
        for (source, realm) in [(EN, Realm::Global), (CN, Realm::Cn)] {
            let raw = source.rsplit_once("\n--------\n").unwrap().0;
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1);
            assert!(identity.modifiers[0].min.is_none());
            assert!(identity.modifiers[0].stat_id.is_none());
        }
    }

    #[test]
    fn attack_cold_damage_binds_only_the_explicit_lower_roll() {
        const STAT: &str = "explicit.stat_4067062424";
        const EN: &str = "Item Class: Gloves\nRarity: Unique\nGrip of Winter\nFirm Bracers\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 3(3-5) to 7(6-8) Cold damage to Attacks";
        const CN: &str = "物品类别：手套\n稀有度：传奇\n凛冬之握\n牢固护腕\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n攻击附加 5 (3-5) - 6 (6-8) 基础冰霜伤害";
        const TW: &str = "物品類別：手套\n稀有度：傳奇\n凜冬之握\n穩固護腕\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n攻擊附加4至8冰冷傷害";
        const POB: &str = "Rarity: UNIQUE\nGrip of Winter\nFirm Bracers\nItem Level: 75\nImplicits: 0\nAdds 3 to 7 Cold damage to Attacks";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, lower) in [
            (EN, Realm::Global, 3.0),
            (CN, Realm::Cn, 5.0),
            (TW, Realm::Global, 4.0),
            (POB, Realm::Global, 3.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "attackColdMinimum");
            assert_eq!(review["min"], lower);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            assert!(stats("explicit.stat_1037193709").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (EN.replace("3(3-5)", "3(4-5)"), Realm::Global),
            (
                POB.replace("Cold damage to Attacks", "Cold Damage"),
                Realm::Global,
            ),
            (
                CN.replace("攻击附加", "附加")
                    .replace("基础冰霜伤害", "冰霜伤害"),
                Realm::Cn,
            ),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity.modifiers.iter().all(|affix| affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn attack_lightning_damage_preserves_the_fixed_lower_endpoint() {
        const STAT: &str = "explicit.stat_1754445556";
        const EN: &str = "Item Class: Boots\nRarity: Unique\nWake of Destruction\nSecured Leggings\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 1 to 42(30-50) Lightning damage to Attacks";
        const CN: &str = "物品类别：鞋子\n稀有度：传奇\n覆灭之兆\n牢靠绑腿\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n攻击附加 1 - 48 (30-50) 基础闪电伤害";
        const TW: &str = "物品類別：鞋子\n稀有度：傳奇\n覆滅之兆\n牢固護腿\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n攻擊附加1至35閃電傷害";
        const POB: &str = "Rarity: UNIQUE\nWake of Destruction\nSecured Leggings\nItem Level: 75\nImplicits: 0\nAdds 1 to 42 Lightning damage to Attacks";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm) in [
            (EN, Realm::Global),
            (CN, Realm::Cn),
            (TW, Realm::Global),
            (POB, Realm::Global),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "attackLightningMinimum");
            assert_eq!(review["min"], 1.0);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":1.0}}])
            );
            assert!(stats("implicit.stat_1754445556").is_none());
            assert!(stats("explicit.stat_3336890334").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Implicit Modifier"),
                Realm::Global,
            ),
            (EN.replace("42(30-50)", "(30-50)"), Realm::Global),
            (
                POB.replace("Lightning damage to Attacks", "Lightning Damage"),
                Realm::Global,
            ),
            (CN.replace("48 (30-50)", "48 (30-40)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity.modifiers.iter().all(|affix| affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn local_lightning_damage_uses_the_first_roll_only_on_weapon_bases() {
        const STAT: &str = "explicit.stat_3336890334";
        const EN: &str = "Item Class: Bows\nRarity: Unique\nPeriphery\nHeartwood Shortbow\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 3(1-8) to 141(123-152) Lightning Damage";
        const CN: &str = "物品类别：弓\n稀有度：传奇\n边缘\n心木短弓\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n附加 6 (1-8) - 129 (123-152) 闪电伤害";
        const TW: &str = "物品類別：弓\n稀有度：傳奇\n邊陲\n赤木之弓\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n附加4至149閃電傷害";
        const POB: &str = "Rarity: RARE\nStorm Curve\nCrude Bow\nItem Level: 75\nImplicits: 0\nAdds 2 to 14 Lightning Damage";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, base, lower) in [
            (EN, Realm::Global, "Heartwood Shortbow", 3.0),
            (CN, Realm::Cn, "Heartwood Shortbow", 6.0),
            (TW, Realm::Global, "Heartwood Shortbow", 4.0),
            (POB, Realm::Global, "Crude Bow", 2.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.canonical_base, base);
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "localLightningMinimum");
            assert_eq!(review["min"], lower);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            assert!(stats("explicit.stat_1754445556").is_none());
            assert!(stats("rune.stat_3336890334").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace(
                    "Periphery\nHeartwood Shortbow",
                    "Wake of Destruction\nSecured Leggings",
                ),
                Realm::Global,
            ),
            (
                CN.replace("边缘\n心木短弓", "覆灭之兆\n牢靠绑腿"),
                Realm::Cn,
            ),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            assert!(identity.modifiers[0].stat_id.is_none(), "{raw}");
            assert!(identity.modifiers[0].min.is_none(), "{raw}");
        }
    }

    #[test]
    fn local_cold_damage_uses_the_first_roll_only_on_weapon_bases() {
        const STAT: &str = "explicit.stat_1037193709";
        const EN: &str = "Item Class: Bows\nRarity: Unique\nPeriphery\nHeartwood Shortbow\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 41(35-53) to 73(65-80) Cold Damage";
        const CN: &str = "物品类别：弓\n稀有度：传奇\n边缘\n心木短弓\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n附加 47 (35-53) - 68 (65-80) 冰霜伤害";
        const TW: &str = "物品類別：弓\n稀有度：傳奇\n邊陲\n赤木之弓\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n附加44至77冰冷傷害";
        const POB: &str = "Rarity: UNIQUE\nPeriphery\nHeartwood Shortbow\nItem Level: 75\nImplicits: 0\nAdds 41 to 73 Cold Damage\nAdds 3 to 141 Lightning Damage";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, base, lower, line) in [
            (
                EN,
                Realm::Global,
                "Heartwood Shortbow",
                41.0,
                "Adds 41(35-53) to 73(65-80) Cold Damage",
            ),
            (
                CN,
                Realm::Cn,
                "心木短弓",
                47.0,
                "附加 47 (35-53) - 68 (65-80) 冰霜伤害",
            ),
            (
                TW,
                Realm::Global,
                "Heartwood Shortbow",
                44.0,
                "附加44至77冰冷傷害",
            ),
            (
                POB,
                Realm::Global,
                "Heartwood Shortbow",
                41.0,
                "Adds 41 to 73 Cold Damage",
            ),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.base, base);
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["text"], line);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "localColdMinimum");
            assert_eq!(review["min"], lower);
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            for wrong_id in [
                "explicit.stat_4067062424",
                "rune.stat_1037193709",
                "explicit.stat_3336890334",
            ] {
                assert!(stats(wrong_id).is_none(), "{wrong_id}");
            }
            if raw == POB {
                assert_eq!(identity.modifiers.len(), 2);
                assert_eq!(
                    identity.modifiers[1].stat_id,
                    Some("explicit.stat_3336890334")
                );
            } else {
                assert_eq!(identity.modifiers.len(), 1);
            }
        }
        for (raw, realm) in [
            (
                EN.replace(
                    "Periphery\nHeartwood Shortbow",
                    "Grip of Winter\nFirm Bracers",
                ),
                Realm::Global,
            ),
            (
                CN.replace("边缘\n心木短弓", "凛冬之握\n牢固护腕"),
                Realm::Cn,
            ),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            assert!(identity.modifiers[0].stat_id.is_none(), "{raw}");
            assert!(identity.modifiers[0].min.is_none(), "{raw}");
        }
    }

    #[test]
    fn local_fire_damage_uses_the_first_roll_and_excludes_quivers() {
        const STAT: &str = "explicit.stat_709508406";
        const EN: &str = "Item Class: Bows\nRarity: Unique\nPeriphery\nHeartwood Shortbow\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 52(48-59) to 95(75-97) Fire Damage";
        const CN: &str = "物品类别：弓\n稀有度：传奇\n边缘\n心木短弓\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n附加 57 (48-59) - 84 (75-97) 火焰伤害";
        const TW: &str = "物品類別：弓\n稀有度：傳奇\n邊陲\n赤木之弓\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n附加54至88火焰傷害";
        const POB: &str = "Rarity: UNIQUE\nPeriphery\nHeartwood Shortbow\nItem Level: 75\nImplicits: 0\nAdds 41 to 73 Cold Damage\nAdds 3 to 141 Lightning Damage\nAdds 52 to 95 Fire Damage";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, index, lower) in [
            (EN, Realm::Global, 0, 52.0),
            (CN, Realm::Cn, 0, 57.0),
            (TW, Realm::Global, 0, 54.0),
            (POB, Realm::Global, 2, 52.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), index + 1, "{raw}");
            let review = json!(&identity.modifiers[index]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "localFireMinimum");
            assert_eq!(review["min"], lower);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            assert!(stats("explicit.stat_1573130764").is_none());
            assert!(stats("rune.stat_709508406").is_none());
            if raw == POB {
                assert_eq!(
                    identity.modifiers[0].stat_id,
                    Some("explicit.stat_1037193709")
                );
                assert_eq!(
                    identity.modifiers[1].stat_id,
                    Some("explicit.stat_3336890334")
                );
            }
        }
        for (raw, realm) in [
            (
                EN.replace("Periphery\nHeartwood Shortbow", "Blackgleam\nFire Quiver"),
                Realm::Global,
            ),
            (
                CN.replace("边缘\n心木短弓", "黑炎之芒\n火灵箭袋"),
                Realm::Cn,
            ),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            assert!(identity.modifiers[0].stat_id.is_none(), "{raw}");
            assert!(identity.modifiers[0].min.is_none(), "{raw}");
        }
    }

    #[test]
    fn local_physical_damage_uses_the_first_roll_and_requires_a_weapon() {
        const STAT: &str = "explicit.stat_1940865751";
        const EN: &str = "Item Class: One Hand Maces\nRarity: Unique\nTrenchtimbre\nSpiked Club\n--------\nPhysical Damage: 20-37\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAdds 14(13-15) to 24(22-25) Physical Damage";
        const CN: &str = "物品类别：单手锤\n稀有度：传奇\n战壕砥柱\n钝钉木棒\n--------\n物理伤害：21-35\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n附加 15 (13-15) - 22 (22-25) 物理伤害";
        const TW: &str = "物品類別：單手錘\n稀有度：傳奇\n壕溝之音\n鈍釘木棒\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n附加13至25物理傷害";
        const POB: &str = "Rarity: UNIQUE\nTrenchtimbre\nSpiked Club\nItem Level: 75\nImplicits: 0\nAdds 14 to 24 Physical Damage";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, base, lower) in [
            (EN, Realm::Global, "Spiked Club", 14.0),
            (CN, Realm::Cn, "钝钉木棒", 15.0),
            (TW, Realm::Global, "Spiked Club", 13.0),
            (POB, Realm::Global, "Spiked Club", 14.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.base, base);
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT);
            assert_eq!(review["unit"], "localPhysicalMinimum");
            assert_eq!(review["min"], lower);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":lower}}])
            );
            assert!(stats("explicit.stat_3032590688").is_none());
            assert!(stats("fractured.stat_1940865751").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Trenchtimbre\nSpiked Club", "Treefingers\nRiveted Mitts"),
                Realm::Global,
            ),
            (
                CN.replace("战壕砥柱\n钝钉木棒", "树之指\n铆接护手"),
                Realm::Cn,
            ),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "破碎的传奇属性"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            assert!(identity.modifiers[0].stat_id.is_none(), "{raw}");
            assert!(identity.modifiers[0].min.is_none(), "{raw}");
        }
    }

    #[test]
    fn attack_speed_binds_local_on_weapons_and_global_on_armour() {
        const LOCAL: &str = "explicit.stat_210067635";
        const GLOBAL: &str = "explicit.stat_681332047";
        const EN: &str = "Item Class: One Hand Maces\nRarity: Unique\nTrenchtimbre\nSpiked Club\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n26(20-30)% increased Attack Speed";
        const CN: &str = "物品类别：单手锤\n稀有度：传奇\n战壕砥柱\n钝钉木棒\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n攻击速度提高 23 (20-30)%";
        const TW: &str = "物品類別：單手錘\n稀有度：傳奇\n壕溝之音\n鈍釘木棒\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加25%攻擊速度";
        const POB: &str = "Rarity: UNIQUE\nTrenchtimbre\nSpiked Club\nItem Level: 75\nImplicits: 0\n26% increased Attack Speed";
        const GLOVES_EN: &str = "Item Class: Gloves\nRarity: Unique\nAerisvane's Wings\nBurnished Gauntlets\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n8(5-10)% increased Attack Speed";
        const GLOVES_CN: &str = "物品类别：手套\n稀有度：传奇\n艾瑞斯维恩之翼\n冷芒手甲\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n攻击速度提高 6 (5-10)%";
        let ordinary = EN
            .replace("{ Unique Modifier }\n", "")
            .replace("26(20-30)", "26");
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, expected_id, unit, roll) in [
            (EN, Realm::Global, LOCAL, "localAttackSpeed", 26.0),
            (CN, Realm::Cn, LOCAL, "localAttackSpeed", 23.0),
            (TW, Realm::Global, LOCAL, "localAttackSpeed", 25.0),
            (&ordinary, Realm::Global, LOCAL, "localAttackSpeed", 26.0),
            (POB, Realm::Global, LOCAL, "localAttackSpeed", 26.0),
            (GLOVES_EN, Realm::Global, GLOBAL, "globalAttackSpeed", 8.0),
            (GLOVES_CN, Realm::Cn, GLOBAL, "globalAttackSpeed", 6.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], expected_id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(expected_id).unwrap()),
                json!([{"id":expected_id,"value":{"min":roll}}])
            );
            assert!(stats(if expected_id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("rune.stat_210067635").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
            (CN.replace("23 (20-30)", "23 (24-30)"), Realm::Cn),
            (format!("{EN}\nAn unrecognized continuation"), Realm::Global),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn accuracy_binds_local_on_weapons_and_global_on_armour() {
        const LOCAL: &str = "explicit.stat_691932474";
        const GLOBAL: &str = "explicit.stat_803737631";
        const EN: &str = "Item Class: One Hand Maces\nRarity: Unique\nOlrovasara\nTorment Club\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+347(300-400) to Accuracy Rating";
        const CN: &str = "物品类别：单手锤\n稀有度：传奇\n欧罗瓦萨拉\n劫难战棒\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+381 (300-400) 命中值";
        const TW: &str = "物品類別：單手錘\n稀有度：傳奇\n歐洛瓦沙拉\n磨難棍棒\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n+365命中值";
        const POB: &str = "Rarity: UNIQUE\nOlrovasara\nTorment Club\nItem Level: 75\nImplicits: 0\n+347 to Accuracy Rating";
        const GLOVES_EN: &str = "Item Class: Gloves\nRarity: Unique\nIdle Hands\nSectioned Bracers\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+84(60-100) to Accuracy Rating";
        const GLOVES_CN: &str = "物品类别：手套\n稀有度：传奇\n光阴虚度\n截片护腕\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+73 (60-100) 命中值";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, expected_id, unit, roll) in [
            (EN, Realm::Global, LOCAL, "localAccuracy", 347.0),
            (CN, Realm::Cn, LOCAL, "localAccuracy", 381.0),
            (TW, Realm::Global, LOCAL, "localAccuracy", 365.0),
            (POB, Realm::Global, LOCAL, "localAccuracy", 347.0),
            (GLOVES_EN, Realm::Global, GLOBAL, "globalAccuracy", 84.0),
            (GLOVES_CN, Realm::Cn, GLOBAL, "globalAccuracy", 73.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], expected_id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(expected_id).unwrap()),
                json!([{"id":expected_id,"value":{"min":roll}}])
            );
            assert!(stats(if expected_id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("rune.stat_691932474").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
            (CN.replace("381 (300-400)", "381 (300-380)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn evasion_rating_binds_local_on_armour_and_global_on_jewels() {
        assert!(!base_catalog().armour_piece_bases.contains("Fire Quiver"));
        const LOCAL: &str = "explicit.stat_124859000";
        const GLOBAL: &str = "explicit.stat_2106365538";
        const EN: &str = "Item Class: Gloves\nRarity: Unique\nMaligaro's Virtuosity\nFine Bracers\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n72(60-80)% increased Evasion Rating";
        const CN: &str = "物品类别：手套\n稀有度：传奇\n马雷格罗的玫红手套\n精工护腕\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n闪避值提高 65 (60-80)%";
        const TW: &str = "物品類別：手套\n稀有度：傳奇\n馬雷葛蘿的血染手套\n精良護腕\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加76%閃避值";
        const POB: &str = "Rarity: UNIQUE\nMaligaro's Virtuosity\nFine Bracers\nItem Level: 75\nImplicits: 0\n72% increased Evasion Rating";
        const JEWEL_EN: &str = "Item Class: Jewels\nRarity: Rare\nGale Prism\nEmerald\n--------\nItem Level: 75\n--------\n{ Prefix Modifier }\n16(10-20)% increased Evasion Rating";
        const JEWEL_CN: &str = "物品类别：珠宝\n稀有度：稀有\n风息棱镜\n翡翠\n--------\n物品等级：75\n--------\n{ 前缀属性 }\n闪避值提高 13 (10-20)%";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, expected_id, unit, roll) in [
            (EN, Realm::Global, LOCAL, "localEvasion", 72.0),
            (CN, Realm::Cn, LOCAL, "localEvasion", 65.0),
            (TW, Realm::Global, LOCAL, "localEvasion", 76.0),
            (POB, Realm::Global, LOCAL, "localEvasion", 72.0),
            (JEWEL_EN, Realm::Global, GLOBAL, "globalEvasion", 16.0),
            (JEWEL_CN, Realm::Cn, GLOBAL, "globalEvasion", 13.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], expected_id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(expected_id).unwrap()),
                json!([{"id":expected_id,"value":{"min":roll}}])
            );
            assert!(stats(if expected_id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("fractured.stat_124859000").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "破碎的传奇属性"), Realm::Cn),
            (CN.replace("65 (60-80)", "65 (66-80)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn flat_evasion_binds_local_on_armour_and_global_on_accessories() {
        const LOCAL: &str = "explicit.stat_53045048";
        const GLOBAL: &str = "explicit.stat_2144192055";
        const EN: &str = "Item Class: Helmets\nRarity: Unique\nGoldrim\nFelt Cap\n--------\nEvasion Rating: 64\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+43(30-50) to Evasion Rating";
        const CN: &str = "物品类别：头盔\n稀有度：传奇\n金缕帽\n毛毡帽\n--------\n闪避值：59\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+38 (30-50) 点闪避值";
        const TW: &str = "物品類別：頭盔\n稀有度：傳奇\n金縷帽\n毛氈便帽\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n+46閃避值";
        const POB: &str = "Rarity: UNIQUE\nGoldrim\nFelt Cap\nItem Level: 75\nImplicits: 0\n+43 to Evasion Rating";
        const RING_EN: &str = "Item Class: Rings\nRarity: Unique\nDeath Rush\nEmerald Ring\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+102(75-125) to Evasion Rating";
        const RING_CN: &str = "物品类别：戒指\n稀有度：传奇\n亡者呼唤\n翡翠戒指\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+94 (75-125) 点闪避值";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, expected_id, unit, roll) in [
            (EN, Realm::Global, LOCAL, "localFlatEvasion", 43.0),
            (CN, Realm::Cn, LOCAL, "localFlatEvasion", 38.0),
            (TW, Realm::Global, LOCAL, "localFlatEvasion", 46.0),
            (POB, Realm::Global, LOCAL, "localFlatEvasion", 43.0),
            (RING_EN, Realm::Global, GLOBAL, "globalFlatEvasion", 102.0),
            (RING_CN, Realm::Cn, GLOBAL, "globalFlatEvasion", 94.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], expected_id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(expected_id).unwrap()),
                json!([{"id":expected_id,"value":{"min":roll}}])
            );
            assert!(stats(if expected_id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("explicit.stat_124859000").is_none());
            assert!(stats("rune.stat_53045048").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
            (CN.replace("38 (30-50)", "38 (39-50)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn armour_increase_binds_local_on_armour_and_global_on_accessories() {
        const LOCAL: &str = "explicit.stat_1062208444";
        const GLOBAL: &str = "explicit.stat_2866361420";
        const EN: &str = "Item Class: Helmets\nRarity: Unique\nBlack Sun Crest\nWrapped Greathelm\n--------\nArmour: 203\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n67(50-80)% increased Armour";
        const CN: &str = "物品类别：头盔\n稀有度：传奇\n黑阳之冠\n裹布巨盔\n--------\n护甲：212\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n护甲提高 74 (50-80)%";
        const TW: &str = "物品類別：頭盔\n稀有度：傳奇\n黑陽之冠\n纏繞巨盔\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加61%護甲值";
        const POB: &str = "Rarity: UNIQUE\nBlack Sun Crest\nWrapped Greathelm\nItem Level: 75\nImplicits: 0\n67% increased Armour";
        const AMULET_EN: &str = "Item Class: Amulets\nRarity: Unique\nThe Anvil\nBloodstone Amulet\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n37(25-50)% increased Armour";
        const AMULET_CN: &str = "物品类别：项链\n稀有度：传奇\n信念之砧\n血岩项链\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n护甲提高 44 (25-50)%";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, expected_id, unit, roll) in [
            (EN, Realm::Global, LOCAL, "localArmour", 67.0),
            (CN, Realm::Cn, LOCAL, "localArmour", 74.0),
            (TW, Realm::Global, LOCAL, "localArmour", 61.0),
            (POB, Realm::Global, LOCAL, "localArmour", 67.0),
            (AMULET_EN, Realm::Global, GLOBAL, "globalArmour", 37.0),
            (AMULET_CN, Realm::Cn, GLOBAL, "globalArmour", 44.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], expected_id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(expected_id).unwrap()),
                json!([{"id":expected_id,"value":{"min":roll}}])
            );
            assert!(stats(if expected_id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("explicit.stat_3484657501").is_none());
            assert!(stats("fractured.stat_1062208444").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "破碎的传奇属性"), Realm::Cn),
            (CN.replace("74 (50-80)", "74 (50-73)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn flat_armour_binds_local_on_armour_and_global_on_accessories() {
        const LOCAL: &str = "explicit.stat_3484657501";
        const GLOBAL: &str = "explicit.stat_809229260";
        const EN: &str = "Item Class: Helmets\nRarity: Unique\nHorns of Bynden\nRusted Greathelm\n--------\nArmour: 61\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+20 to Armour";
        const CN: &str = "物品类别：头盔\n稀有度：传奇\n柏安登的犄角\n锈蚀巨盔\n--------\n护甲：61\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+20 护甲";
        const TW: &str = "物品類別：頭盔\n稀有度：傳奇\n賓登之角\n鏽蝕巨盔\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n+20護甲值";
        const POB: &str = "Rarity: UNIQUE\nHorns of Bynden\nRusted Greathelm\nItem Level: 75\nImplicits: 0\n+20 to Armour";
        const BELT_EN: &str = "Item Class: Belts\nRarity: Unique\nBirthright Buckle\nWide Belt\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+132(100-150) to Armour";
        const BELT_CN: &str = "物品类别：腰带\n稀有度：传奇\n天赋扣带\n宽大腰带\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+119 (100-150) 护甲";
        let plain_clipboard = EN.replace("{ Unique Modifier }\n", "");
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, expected_id, unit, roll) in [
            (EN, Realm::Global, LOCAL, "localFlatArmour", 20.0),
            (
                &plain_clipboard,
                Realm::Global,
                LOCAL,
                "localFlatArmour",
                20.0,
            ),
            (CN, Realm::Cn, LOCAL, "localFlatArmour", 20.0),
            (TW, Realm::Global, LOCAL, "localFlatArmour", 20.0),
            (POB, Realm::Global, LOCAL, "localFlatArmour", 20.0),
            (BELT_EN, Realm::Global, GLOBAL, "globalFlatArmour", 132.0),
            (BELT_CN, Realm::Cn, GLOBAL, "globalFlatArmour", 119.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], expected_id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(expected_id).unwrap()),
                json!([{"id":expected_id,"value":{"min":roll}}])
            );
            assert!(stats(if expected_id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("explicit.stat_1062208444").is_none());
            assert!(stats("rune.stat_3484657501").is_none());
        }
        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Desecrated)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
            (BELT_CN.replace("119 (100-150)", "119 (100-118)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn energy_shield_increase_uses_distinct_templates_for_local_and_global_rolls() {
        const LOCAL: &str = "explicit.stat_4015621042";
        const GLOBAL: &str = "explicit.stat_2482852589";
        const EN: &str = "Item Class: Helmets\nRarity: Unique\nCrown of Eyes\nVermeil Circlet\n--------\nEnergy Shield: 149\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n127(100-140)% increased Energy Shield";
        const CN: &str = "物品类别：头盔\n稀有度：传奇\n邪眼之冠\n朱砂头冠\n--------\n能量护盾：142\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n能量护盾提高 116 (100-140)%";
        const TW: &str = "物品類別：頭盔\n稀有度：傳奇\n邪眼之冠\n鍍金頭環\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加134%能量護盾";
        const POB: &str = "Rarity: UNIQUE\nCrown of Eyes\nVermeil Circlet\nItem Level: 75\nImplicits: 0\n127% increased Energy Shield";
        const AMULET_EN: &str = "Item Class: Amulets\nRarity: Rare\nStorm Heart\nLapis Amulet\n--------\nItem Level: 75\n--------\n{ Prefix Modifier }\n48(45-50)% increased maximum Energy Shield";
        const AMULET_CN: &str = "物品类别：项链\n稀有度：稀有\n风暴之心\n海玉项链\n--------\n物品等级：75\n--------\n{ 前缀属性 }\n能量护盾上限提高 46 (45-50)%";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, id, unit, roll) in [
            (EN, Realm::Global, LOCAL, "localEnergyShield", 127.0),
            (CN, Realm::Cn, LOCAL, "localEnergyShield", 116.0),
            (TW, Realm::Global, LOCAL, "localEnergyShield", 134.0),
            (POB, Realm::Global, LOCAL, "localEnergyShield", 127.0),
            (AMULET_EN, Realm::Global, GLOBAL, "globalEnergyShield", 48.0),
            (AMULET_CN, Realm::Cn, GLOBAL, "globalEnergyShield", 46.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |selected: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: selected.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(id).unwrap()),
                json!([{"id":id,"value":{"min":roll}}])
            );
            assert!(stats(if id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("explicit.stat_4052037485").is_none());
            assert!(stats("explicit.stat_3489782002").is_none());
        }

        for (raw, realm) in [
            (
                EN.replace("increased Energy Shield", "increased maximum Energy Shield"),
                Realm::Global,
            ),
            (
                AMULET_CN.replace("能量护盾上限提高", "能量护盾提高"),
                Realm::Cn,
            ),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
            (CN.replace("116 (100-140)", "116 (117-140)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn flat_energy_shield_binds_local_on_armour_and_global_on_accessories() {
        const LOCAL: &str = "explicit.stat_4052037485";
        const GLOBAL: &str = "explicit.stat_3489782002";
        const EN: &str = "Item Class: Helmets\nRarity: Unique\nCrown of Thorns\nTwig Circlet\n--------\nEnergy Shield: 149\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+137(100-150) to maximum Energy Shield";
        const CN: &str = "物品类别：头盔\n稀有度：传奇\n刺棘之冠\n细枝头冠\n--------\n能量护盾：136\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+124 (100-150) 能量护盾上限";
        const TW: &str = "物品類別：頭盔\n稀有度：傳奇\n刺棘之冠\n嫩枝頭環\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n+143最大能量護盾";
        const POB: &str = "Rarity: UNIQUE\nCrown of Thorns\nTwig Circlet\nItem Level: 75\nImplicits: 0\n+137 to maximum Energy Shield";
        const BELT_EN: &str = "Item Class: Belts\nRarity: Unique\nSoul Tether\nLong Belt\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+54(40-60) to maximum Energy Shield";
        const BELT_CN: &str = "物品类别：腰带\n稀有度：传奇\n灵魂羁绊\n加长腰带\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+47 (40-60) 能量护盾上限";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, id, unit, value) in [
            (EN, Realm::Global, LOCAL, "localFlatEnergyShield", 137.0),
            (CN, Realm::Cn, LOCAL, "localFlatEnergyShield", 124.0),
            (TW, Realm::Global, LOCAL, "localFlatEnergyShield", 143.0),
            (POB, Realm::Global, LOCAL, "localFlatEnergyShield", 137.0),
            (
                BELT_EN,
                Realm::Global,
                GLOBAL,
                "globalFlatEnergyShield",
                54.0,
            ),
            (BELT_CN, Realm::Cn, GLOBAL, "globalFlatEnergyShield", 47.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], value);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |selected: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: selected.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(id).unwrap()),
                json!([{"id":id,"value":{"min":value}}])
            );
            assert!(stats(if id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("explicit.stat_4015621042").is_none());
            assert!(stats("explicit.stat_2482852589").is_none());
            assert!(stats("implicit.stat_3489782002").is_none());
        }

        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (
                BELT_EN.replace("Unique Modifier", "Implicit Modifier - Base Properties"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
            (CN.replace("124 (100-150)", "124 (125-150)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn block_chance_increase_binds_local_only_on_shields_and_bucklers() {
        const LOCAL: &str = "explicit.stat_2481353198";
        const GLOBAL: &str = "explicit.stat_4147897060";
        const EN: &str = "Item Class: Shields\nRarity: Unique\nDoomgate\nBraced Tower Shield\n--------\nBlock chance: 48%\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n92(80-100)% increased Block chance";
        const CN: &str = "物品类别：盾牌\n稀有度：传奇\n毁灭雄关\n加固塔盾\n--------\n格挡几率：47%\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n格挡几率提高 87 (80-100)%";
        const TW: &str = "物品類別：盾牌\n稀有度：傳奇\n末日之門\n加固塔盾\n--------\n格擋機率：48%\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加94%格擋率";
        const POB: &str = "Rarity: UNIQUE\nDoomgate\nBraced Tower Shield\nItem Level: 75\nImplicits: 0\n92% increased Block chance";
        const BUCKLER: &str = "Item Class: Bucklers\nRarity: Unique\nBloodbarrier\nIron Buckler\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n13(10-15)% increased Block chance";
        const AMULET_EN: &str = "Item Class: Amulets\nRarity: Unique\nThe Anvil\nBloodstone Amulet\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n25% increased Block chance";
        const AMULET_CN: &str = "物品类别：项链\n稀有度：传奇\n信念之砧\n血岩项链\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n格挡几率提高 25%";
        const AMULET_TW: &str = "物品類別：項鍊\n稀有度：傳奇\n信念之砧\n血石項鍊\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加25%格擋機率";
        let traditional_alias = TW.replace("增加94%格擋率", "增加94%格擋機率");
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, id, unit, value) in [
            (EN, Realm::Global, LOCAL, "localBlockChance", 92.0),
            (CN, Realm::Cn, LOCAL, "localBlockChance", 87.0),
            (TW, Realm::Global, LOCAL, "localBlockChance", 94.0),
            (
                &traditional_alias,
                Realm::Global,
                LOCAL,
                "localBlockChance",
                94.0,
            ),
            (POB, Realm::Global, LOCAL, "localBlockChance", 92.0),
            (BUCKLER, Realm::Global, LOCAL, "localBlockChance", 13.0),
            (AMULET_EN, Realm::Global, GLOBAL, "globalBlockChance", 25.0),
            (AMULET_CN, Realm::Cn, GLOBAL, "globalBlockChance", 25.0),
            (AMULET_TW, Realm::Global, GLOBAL, "globalBlockChance", 25.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], value);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |selected: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: selected.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(id).unwrap()),
                json!([{"id":id,"value":{"min":value}}])
            );
            assert!(stats(if id == LOCAL { GLOBAL } else { LOCAL }).is_none());
            assert!(stats("explicit.stat_1702195217").is_none());
            assert!(stats("explicit.stat_480796730").is_none());
        }

        let non_shield_armour = PriceModifier::single_roll(
            "25% increased Block chance",
            "Twig Circlet",
            None,
            PriceRarity::Rare,
            Realm::Global,
        )
        .unwrap();
        assert_eq!(non_shield_armour.stat_id, Some(GLOBAL));

        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "符文"), Realm::Cn),
            (CN.replace("87 (80-100)", "87 (88-100)"), Realm::Cn),
            (AMULET_TW.replace("格擋機率", "格擋率"), Realm::Global),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn added_block_chance_binds_only_the_ordinary_explicit_roll() {
        const STAT: &str = "explicit.stat_1702195217";
        const EN: &str = "Item Class: Quivers\nRarity: Unique\nRearguard\nBlunt Quiver\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+22(15-25)% to Block chance";
        const CN: &str = "物品类别：箭袋\n稀有度：传奇\n寒锋之卫\n钝矢箭袋\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n格挡几率 +18 (15-25)%";
        const TW: &str = "物品類別：箭袋\n稀有度：傳奇\n寒鋒之衛\n鈍箭袋\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n+23%至格擋率";
        const POB: &str = "Rarity: UNIQUE\nRearguard\nBlunt Quiver\nItem Level: 75\nImplicits: 0\n+22% to Block chance";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, roll) in [
            (EN, Realm::Global, 22.0),
            (CN, Realm::Cn, 18.0),
            (TW, Realm::Global, 23.0),
            (POB, Realm::Global, 22.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.canonical_base, "Blunt Quiver");
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT, "{raw}");
            assert_eq!(review["unit"], "addedBlockChance");
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":roll}}])
            );
            for other in [
                "implicit.stat_1702195217",
                "desecrated.stat_1702195217",
                "explicit.stat_2481353198",
                "explicit.stat_4147897060",
                "explicit.stat_480796730",
            ] {
                assert!(stats(other).is_none(), "{other} was accepted in {raw}");
            }
        }

        for (raw, realm) in [
            (
                EN.replace("Unique Modifier", "Implicit Modifier - Base Properties"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "基底属性"), Realm::Cn),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "亵渎"), Realm::Cn),
            (CN.replace("18 (15-25)", "18 (19-25)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn maximum_block_chance_binds_the_explicit_amulet_roll() {
        const STAT: &str = "explicit.stat_480796730";
        const EN: &str = "Item Class: Amulets\nRarity: Unique\nThe Anvil\nBloodstone Amulet\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n+9(5-10)% to maximum Block chance";
        const CN: &str = "物品类别：项链\n稀有度：传奇\n信念之砧\n血岩项链\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n+7 (5-10)% 格挡几率上限";
        const TW: &str = "物品類別：項鍊\n稀有度：傳奇\n信念之砧\n血石項鍊\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n+8%至最大格擋機率";
        const POB: &str = "Rarity: UNIQUE\nThe Anvil\nBloodstone Amulet\nItem Level: 75\nImplicits: 0\n+9% to maximum Block chance";
        let legacy = EN.replace("9(5-10)", "4(3-5)");
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, roll) in [
            (EN, Realm::Global, 9.0),
            (CN, Realm::Cn, 7.0),
            (TW, Realm::Global, 8.0),
            (POB, Realm::Global, 9.0),
            (&legacy, Realm::Global, 4.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.canonical_base, "Bloodstone Amulet");
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT, "{raw}");
            assert_eq!(review["unit"], "maximumBlockChance");
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |id: &str| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range: None,
                }])
            };
            assert_eq!(
                json!(stats(STAT).unwrap()),
                json!([{"id":STAT,"value":{"min":roll}}])
            );
            for other in [
                "enchant.stat_480796730",
                "desecrated.stat_480796730",
                "explicit.stat_1702195217",
                "explicit.stat_2481353198",
                "explicit.stat_4147897060",
            ] {
                assert!(stats(other).is_none(), "{other} was accepted in {raw}");
            }
        }

        let both = format!("{CN}\n{{ 传奇属性 }}\n格挡几率提高 25%");
        let identity = parser.parse_item(&both, Realm::Cn).unwrap();
        assert_eq!(identity.modifiers.len(), 2);
        assert_eq!(identity.modifiers[0].stat_id, Some(STAT));
        assert_eq!(
            identity.modifiers[1].stat_id,
            Some("explicit.stat_4147897060")
        );

        for (raw, realm) in [
            (EN.replace("Unique Modifier", "Enhancement"), Realm::Global),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Desecrated)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "强化"), Realm::Cn),
            (CN.replace("传奇属性", "亵渎的传奇属性"), Realm::Cn),
            (CN.replace("7 (5-10)", "7 (8-10)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn negative_maximum_block_chance_keeps_the_signed_roll_and_bounds() {
        const STAT: &str = "explicit.stat_480796730";
        const EN: &str = "Item Class: Shields\nRarity: Unique\nSvalinn\nCrucible Tower Shield\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n-17(20-10)% to maximum Block chance";
        const CN: &str = "物品类别：盾牌\n稀有度：传奇\n斯瓦林\n熔铸塔盾\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n-13 (-20--10)% 格挡几率上限";
        const TW: &str = "物品類別：盾牌\n稀有度：傳奇\n史瓦林\n磨煉塔盾\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n-15%至最大格擋機率";
        const POB: &str = "Rarity: UNIQUE\nSvalinn\nCrucible Tower Shield\nItem Level: 75\nImplicits: 0\n-10% to maximum Block chance";
        let signed_english = EN.replace("(20-10)", "(-20--10)");
        let magnitude_chinese = CN.replace("(-20--10)", "(20-10)");
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, roll) in [
            (EN, Realm::Global, -17.0),
            (&signed_english, Realm::Global, -17.0),
            (CN, Realm::Cn, -13.0),
            (&magnitude_chinese, Realm::Cn, -13.0),
            (TW, Realm::Global, -15.0),
            (POB, Realm::Global, -10.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.canonical_base, "Crucible Tower Shield");
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], STAT, "{raw}");
            assert_eq!(review["unit"], "maximumBlockChance");
            assert_eq!(review["min"], roll);
            assert_eq!(review["text"], raw.lines().last().unwrap());

            let stats = |id: &str, range| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range,
                }])
            };
            assert_eq!(
                json!(stats(STAT, None).unwrap()),
                json!([{"id":STAT,"value":{"min":roll}}])
            );
            let min = roll - 1.25;
            let max = roll + 0.5;
            let edited = PriceRange {
                min: Some(min),
                max: Some(max),
            };
            assert_eq!(
                json!(stats(STAT, Some(edited)).unwrap()),
                json!([{"id":STAT,"value":{"min":min,"max":max}}])
            );
            assert!(
                stats(
                    STAT,
                    Some(PriceRange {
                        min: Some(max),
                        max: Some(min)
                    })
                )
                .is_none()
            );
            assert!(stats("enchant.stat_480796730", None).is_none());
            assert!(stats("explicit.stat_1702195217", None).is_none());
        }

        for (raw, realm) in [
            (EN.replace("20-10", "15-10"), Realm::Global),
            (CN.replace("-20--10", "-20--16"), Realm::Cn),
            (EN.replace("Unique Modifier", "Enhancement"), Realm::Global),
            (CN.replace("传奇属性", "亵渎的传奇属性"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
        assert!(
            PriceModifier::single_roll(
                "-5% to Block chance",
                "Blunt Quiver",
                None,
                PriceRarity::Rare,
                Realm::Global
            )
            .is_none()
        );
        assert!(
            PriceModifier::single_roll(
                "-5% increased Block chance",
                "Crucible Tower Shield",
                None,
                PriceRarity::Rare,
                Realm::Global
            )
            .is_none()
        );
    }

    #[test]
    fn poison_chance_keeps_weapon_local_and_global_explicit_rolls_separate() {
        const LOCAL: &str = "explicit.stat_3885634897";
        const GLOBAL: &str = "explicit.stat_795138349";
        const ALWAYS: &str = "Always Poison on Hit with this weapon";
        const EN_WEAPON: &str = "Item Class: Spears\nRarity: Unique\nSplinter of Lorrata\nHardwood Spear\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nAlways Poison on Hit with this weapon";
        const CN_WEAPON: &str = "物品类别：长矛\n稀有度：传奇\n罗瑞塔的破片\n硬木长矛\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n此武器击中时必定使目标中毒";
        const TW_WEAPON: &str = "物品類別：長矛\n稀有度：傳奇\n蘿拉塔裂片\n硬木長矛\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n用此武器擊中時會造成中毒";
        const POB_WEAPON: &str = "Rarity: UNIQUE\nSplinter of Lorrata\nHardwood Spear\nItem Level: 75\nImplicits: 0\nAlways Poison on Hit with this weapon";
        const EN_GLOVES: &str = "Item Class: Gloves\nRarity: Unique\nSnakebite\nSpined Bracers\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n27(20-30)% chance to Poison on Hit";
        const CN_GLOVES: &str = "物品类别：手套\n稀有度：传奇\n蝮吻\n精纺护腕\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n击中时有 23 (20-30)% 的几率使目标中毒";
        let numeric_weapon =
            EN_WEAPON.replace(ALWAYS, "100% chance to Poison on Hit with this weapon");
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm, id, unit, observed) in [
            (EN_WEAPON, Realm::Global, LOCAL, "localPoisonChance", 100.0),
            (CN_WEAPON, Realm::Cn, LOCAL, "localPoisonChance", 100.0),
            (TW_WEAPON, Realm::Global, LOCAL, "localPoisonChance", 100.0),
            (POB_WEAPON, Realm::Global, LOCAL, "localPoisonChance", 100.0),
            (
                &numeric_weapon,
                Realm::Global,
                LOCAL,
                "localPoisonChance",
                100.0,
            ),
            (EN_GLOVES, Realm::Global, GLOBAL, "globalPoisonChance", 27.0),
            (CN_GLOVES, Realm::Cn, GLOBAL, "globalPoisonChance", 23.0),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let review = json!(&identity.modifiers[0]);
            assert_eq!(review["statId"], id, "{raw}");
            assert_eq!(review["unit"], unit);
            assert_eq!(review["min"], observed);
            assert_eq!(review["text"], raw.lines().last().unwrap());
            let stats = |selected: &str, range| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: selected.into(),
                    range,
                }])
            };
            assert_eq!(
                json!(stats(id, None).unwrap()),
                json!([{"id":id,"value":{"min":observed}}])
            );
            assert!(stats(if id == LOCAL { GLOBAL } else { LOCAL }, None).is_none());
            let min = observed - 2.5;
            let range = PriceRange {
                min: Some(min),
                max: Some(observed),
            };
            assert_eq!(
                json!(stats(id, Some(range)).unwrap()),
                json!([{"id":id,"value":{"min":min,"max":observed}}])
            );
        }

        for (raw, realm) in [
            (
                EN_WEAPON.replace("Unique Modifier", "Enhancement"),
                Realm::Global,
            ),
            (CN_WEAPON.replace("传奇属性", "强化"), Realm::Cn),
            (
                EN_GLOVES.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN_GLOVES.replace("传奇属性", "亵渎的传奇属性"), Realm::Cn),
            (
                EN_GLOVES.replace("27(20-30)% chance to Poison on Hit", ALWAYS),
                Realm::Global,
            ),
            (
                EN_GLOVES.replace(
                    "27(20-30)% chance to Poison on Hit",
                    "100% chance to Poison on Hit with this weapon",
                ),
                Realm::Global,
            ),
            (
                EN_WEAPON.replace(ALWAYS, "27(20-30)% chance to Poison on Hit"),
                Realm::Global,
            ),
            (CN_GLOVES.replace("23 (20-30)", "23 (25-30)"), Realm::Cn),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                "{raw}"
            );
        }
    }

    #[test]
    fn duration_rolls_use_the_catalog_flask_or_charm_base() {
        let baseline: Value =
            serde_json::from_str(include_str!("../fixtures/price-duration.json")).unwrap();
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (realm_key, realm) in [("global", Realm::Global), ("cn", Realm::Cn)] {
            let cases = &baseline["realms"][realm_key];
            for (scope, alternate, unit) in [
                ("flask", "charm", "flaskDuration"),
                ("charm", "flask", "charmDuration"),
            ] {
                let row = &cases[scope];
                let raw = row["advancedClipboard"]["input"].as_str().unwrap();
                let identity = parser.parse_item(raw, realm).unwrap();
                assert_eq!(identity.base, row["base"].as_str().unwrap());
                assert_eq!(identity.modifiers.len(), 1, "{raw}");
                let review = json!(&identity.modifiers[0]);
                assert_eq!(review["statId"], row["id"], "{raw}");
                assert_eq!(review["unit"], unit);
                assert_eq!(review["min"].as_f64(), row["observed"].as_f64());
                assert_eq!(review["text"], raw.lines().last().unwrap());
                if realm == Realm::Cn {
                    let current = raw.replace("持续时间提高", "持续时间延长");
                    let current_identity = parser.parse_item(&current, realm).unwrap();
                    assert_eq!(current_identity.modifiers.len(), 1, "{current}");
                    assert_eq!(
                        json!(&current_identity.modifiers[0])["statId"],
                        row["id"],
                        "{current}"
                    );
                    assert_eq!(
                        current_identity.modifiers[0].min,
                        row["observed"].as_f64(),
                        "{current}"
                    );
                }
                let stats = |id: &Value, range| {
                    identity.stats(vec![PriceSelection {
                        index: 0,
                        id: id.as_str().unwrap().into(),
                        range,
                    }])
                };
                assert!(stats(&cases[alternate]["id"], None).is_none());
                for step in ["default", "edited"] {
                    let mut expected = row["qualifiedReference"][step].clone();
                    let bounds = &mut expected["query"]["stats"][0]["filters"][0]["value"];
                    let range: PriceRange = serde_json::from_value(bounds.clone()).unwrap();
                    *bounds = json!(&range);
                    let criteria = PriceQueryFilters {
                        stats: stats(&row["id"], (step == "edited").then_some(range)).unwrap(),
                        ..Default::default()
                    };
                    // The normal submission path sets name only after same-realm Items verification.
                    expected["query"].as_object_mut().unwrap().remove("name");
                    assert_eq!(
                        identity.query(&criteria),
                        expected,
                        "{realm_key}/{scope}/{step}"
                    );
                }

                let source = row["controls"]["enhancementHeading"]["input"]
                    .as_str()
                    .unwrap();
                let wrong_source = format!(
                    "{}\n{}",
                    source.rsplit_once('\n').unwrap().0,
                    raw.lines().last().unwrap()
                );
                let rejected = parser.parse_item(&wrong_source, realm).unwrap();
                assert!(
                    rejected
                        .modifiers
                        .iter()
                        .all(|affix| affix.stat_id.is_none() && affix.min.is_none()),
                    "{wrong_source}"
                );
            }
        }

        let traditional = "物品類別：護符\n稀有度：傳奇\n遺落的手鐲\n紫晶護符\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加21(15-25)%持續時間";
        let pob = "Rarity: UNIQUE\nBlood of the Warrior\nGargantuan Life Flask\nItem Level: 75\nImplicits: 0\n45% increased Duration";
        for (raw, base, id, roll) in [
            (
                traditional,
                "Amethyst Charm",
                "explicit.stat_2541588185",
                21.0,
            ),
            (
                pob,
                "Gargantuan Life Flask",
                "explicit.stat_1256719186",
                45.0,
            ),
        ] {
            let identity = parser.parse_item(raw, Realm::Global).unwrap();
            assert_eq!(identity.canonical_base, base);
            assert_eq!(identity.modifiers.len(), 1);
            assert_eq!(identity.modifiers[0].stat_id, Some(id));
            assert_eq!(identity.modifiers[0].min, Some(roll));
        }

        let unsupported = PriceModifier::single_roll(
            "42% increased Duration",
            "Bloodstone Amulet",
            None,
            PriceRarity::Rare,
            Realm::Global,
        )
        .unwrap();
        assert!(unsupported.stat_id.is_none() && unsupported.min.is_none());
        assert!(
            PriceModifier::single_roll(
                "42(43-50)% increased Duration",
                "Gargantuan Life Flask",
                None,
                PriceRarity::Rare,
                Realm::Global
            )
            .is_none()
        );
        assert!(
            PriceModifier::single_roll(
                "50% increased Duration. -1% to this value when used",
                "Gargantuan Life Flask",
                None,
                PriceRarity::Rare,
                Realm::Global
            )
            .is_none()
        );
    }

    #[test]
    fn charm_slots_bind_only_the_supported_explicit_sources() {
        let baseline: Value =
            serde_json::from_str(include_str!("../fixtures/price-charm-slots.json")).unwrap();
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (realm_key, realm) in [("global", Realm::Global), ("cn", Realm::Cn)] {
            let cases = &baseline["realms"][realm_key];
            let belt = cases["belt"]["clipboard"]["input"].as_str().unwrap();
            let helmet = cases["helmet"]["clipboard"]["input"].as_str().unwrap();
            for (scope, other, raw, unit) in [
                ("belt", "helmet", belt, "beltCharmSlots"),
                ("helmet", "belt", helmet, "globalCharmSlots"),
            ] {
                let identity = parser.parse_item(raw, realm).unwrap();
                let reference = &cases[scope]["explicit"];
                assert_eq!(identity.base, cases[scope]["base"].as_str().unwrap());
                let available: Vec<_> = identity
                    .modifiers
                    .iter()
                    .enumerate()
                    .filter(|(_, modifier)| modifier.min.is_some())
                    .collect();
                assert_eq!(available.len(), 1, "{raw}");
                let (index, modifier) = available[0];
                let review = json!(modifier);
                assert_eq!(review["statId"], reference["id"], "{raw}");
                assert_eq!(review["unit"], unit);
                assert_eq!(review["min"].as_f64(), reference["observed"].as_f64());
                assert_eq!(review["text"], raw.lines().last().unwrap());
                let stats = |id: &Value, range| {
                    identity.stats(vec![PriceSelection {
                        index,
                        id: id.as_str().unwrap().into(),
                        range,
                    }])
                };
                assert!(stats(&cases[other]["explicit"]["id"], None).is_none());
                for step in ["default", "edited"] {
                    let mut expected = reference[step].clone();
                    let bounds = &mut expected["query"]["stats"][0]["filters"][0]["value"];
                    let range: PriceRange = serde_json::from_value(bounds.clone()).unwrap();
                    *bounds = json!(&range);
                    expected["query"].as_object_mut().unwrap().remove("name");
                    let criteria = PriceQueryFilters {
                        stats: stats(&reference["id"], (step == "edited").then_some(range))
                            .unwrap(),
                        ..Default::default()
                    };
                    assert_eq!(
                        identity.query(&criteria),
                        expected,
                        "{realm_key}/{scope}/{step}"
                    );
                }
            }

            let controls = &cases["sourceControls"];
            let rune = controls["unqualifiedRune"]["input"].as_str().unwrap();
            let mislabeled = controls["implicitWordingUnderExplicitHeading"]["input"]
                .as_str()
                .unwrap();
            let other_helmet = format!(
                "{}\n{}",
                controls["globalWordingOnOtherHelmet"]["input"]
                    .as_str()
                    .unwrap()
                    .rsplit_once('\n')
                    .unwrap()
                    .0,
                helmet.lines().last().unwrap()
            );
            let intrinsic = belt.rsplit_once("\n--------\n").unwrap().0;
            let fractured = if realm == Realm::Cn {
                helmet.replace("传奇属性", "破碎的传奇属性")
            } else {
                helmet.replace("Unique Modifier", "Unique Modifier (Fractured)")
            };
            for raw in [intrinsic, rune, mislabeled, &other_helmet, &fractured] {
                let identity = parser.parse_item(raw, realm).unwrap();
                assert!(
                    identity
                        .modifiers
                        .iter()
                        .all(|modifier| modifier.stat_id.is_none()),
                    "{raw}"
                );
                for id in [
                    "explicit.stat_1416292992",
                    "explicit.stat_2582079000",
                    "explicit.stat_554899692",
                ] {
                    assert!(
                        identity
                            .stats(vec![PriceSelection {
                                index: 0,
                                id: id.into(),
                                range: None
                            }])
                            .is_none(),
                        "{id}: {raw}"
                    );
                }
            }
        }
        let export =
            "Rarity: UNIQUE\nElevore\nHunter Hood\nItem Level: 75\nImplicits: 0\n+1 Charm Slot";
        let alternate_base = export.replace("Hunter Hood", "Runemastered Hunter Hood");
        let wrong_base = export.replace("Hunter Hood", "Twig Circlet");
        for raw in [export, &alternate_base] {
            let mut identity = parser.parse_item(raw, Realm::Global).unwrap();
            assert_eq!(
                identity.modifiers[0].stat_id,
                Some("explicit.stat_554899692")
            );
            assert_eq!(identity.modifiers[0].min, Some(1.0));
            // A generic numeric row cannot submit this stat without the verified binding.
            identity.modifiers[0].stat_id = None;
            assert!(
                identity
                    .stats(vec![PriceSelection {
                        index: 0,
                        id: "explicit.stat_554899692".into(),
                        range: None,
                    }])
                    .is_none()
            );
        }
        let identity = parser.parse_item(&wrong_base, Realm::Global).unwrap();
        assert!(identity.modifiers[0].stat_id.is_none());
    }

    #[test]
    fn cornathaum_experience_gain_requires_its_verified_explicit_source() {
        const ID: &str = "explicit.stat_3666934677";
        const MAP: &str = "explicit.stat_57434274";
        const RUNE: &str = "rune.stat_3666934677";
        const EN: &str = "Item Class: Helmets\nRarity: Unique\nCornathaum\nHeavy Crown\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\n5% increased Experience gain";
        const CN: &str = "物品类别：头盔\n稀有度：传奇\n锋锥之帽\n沉重王冠\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n获得的经验值提高 5%";
        const TW: &str = "物品類別：頭盔\n稀有度：傳奇\n科那索姆\n沉重之冠\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n增加5%獲得的經驗";
        const POB: &str = "Rarity: UNIQUE\nCornathaum\nHeavy Crown\nItem Level: 75\nImplicits: 0\n5% increased Experience gain";
        let runemastered = EN.replace("Heavy Crown", "Runemastered Heavy Crown");
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (raw, realm) in [
            (EN, Realm::Global),
            (CN, Realm::Cn),
            (TW, Realm::Global),
            (POB, Realm::Global),
            (&runemastered, Realm::Global),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1, "{raw}");
            let row = json!(&identity.modifiers[0]);
            assert_eq!(row["statId"], ID, "{raw}");
            assert_eq!(row["unit"], "experienceGain");
            assert_eq!(row["min"], 5.0);
            assert_eq!(row["text"], raw.lines().last().unwrap());
            let stats = |id: &str, range| {
                identity.stats(vec![PriceSelection {
                    index: 0,
                    id: id.into(),
                    range,
                }])
            };
            assert_eq!(
                json!(stats(ID, None).unwrap()),
                json!([{"id":ID,"value":{"min":5.0}}])
            );
            assert_eq!(
                json!(
                    stats(
                        ID,
                        Some(PriceRange {
                            min: Some(4.5),
                            max: Some(5.25)
                        })
                    )
                    .unwrap()
                ),
                json!([{"id":ID,"value":{"min":4.5,"max":5.25}}])
            );
            assert!(stats(MAP, None).is_none());
            assert!(stats(RUNE, None).is_none());
        }
        for (raw, realm) in [
            (
                EN.replace(
                    "5% increased Experience gain",
                    "2% increased Experience gain (rune)",
                ),
                Realm::Global,
            ),
            (
                CN.replace("获得的经验值提高 5%", "获得的经验值提高 2% (符文)"),
                Realm::Cn,
            ),
            (
                EN.replace("Unique Modifier", "Unique Modifier (Fractured)"),
                Realm::Global,
            ),
            (CN.replace("传奇属性", "强化"), Realm::Cn),
            (
                EN.replace("Cornathaum\nHeavy Crown", "Goldrim\nFelt Cap"),
                Realm::Global,
            ),
            (EN.replace("Heavy Crown", "Felt Cap"), Realm::Global),
            (format!("{EN} in Map"), Realm::Global),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity.modifiers.iter().all(|row| row.stat_id.is_none()),
                "{raw}"
            );
            for id in [ID, MAP, RUNE] {
                assert!(
                    identity
                        .stats(vec![PriceSelection {
                            index: 0,
                            id: id.into(),
                            range: None
                        }])
                        .is_none(),
                    "{id}: {raw}"
                );
            }
        }
    }

    #[test]
    fn delirium_duration_cannot_use_an_unbound_roll_on_equipment() {
        let raw = "物品类别：头盔\n稀有度：稀有\n路由对照\n沉重王冠\n--------\n物品等级：75\n--------\n{ 后缀属性 }\n区域内的惊悸迷雾在消散前额外持续 8 秒";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for realm in [Realm::Global, Realm::Cn] {
            let identity = parser.parse_item(raw, realm).unwrap();
            let row = &identity.modifiers[0];
            assert_eq!(row.stat_id, None);
            assert_eq!(row.min, Some(8.0));
            for id in ["explicit.stat_1174954559", "explicit.stat_3226351972"] {
                assert!(
                    identity
                        .stats(vec![PriceSelection {
                            index: 0,
                            id: id.into(),
                            range: None
                        }])
                        .is_none(),
                    "unbound {id} must not supply a Search filter in {}",
                    realm.profile()
                );
            }
        }
    }

    #[test]
    fn delirium_duration_binds_only_the_current_tablet_suffix() {
        const STAT: &str = "explicit.stat_3226351972";
        const LEGACY: &str = "explicit.stat_1174954559";
        const EN: &str = "Item Class: Tablet\nRarity: Magic\nDelirium Tablet of Eternity\n--------\nItem Level: 75\n--------\n{ Suffix Modifier \"of Eternity\" (Tier: 1) }\nDelirium Fog in Map lasts 12(6-12) additional seconds before dissipating";
        const CN: &str = "物品类别：石板\n稀有度：魔法\n惊悸迷雾石板\n--------\n物品等级：75\n--------\n{ 后缀属性 }\n地图内的惊悸迷雾在消散前额外持续 10 (6-12) 秒";
        const TW: &str = "物品種類：碑牌\n稀有度：稀有\n測試碑牌\n譫妄碑牌\n--------\n物品等級：75\n--------\n{ 後綴屬性 }\n地圖內含有的譫妄迷霧會在消散前額外持續6(6-12)秒";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        let stat = |item: &PriceIdentity, id: &str| {
            item.stats(vec![PriceSelection {
                index: 0,
                id: id.into(),
                range: None,
            }])
        };
        for (raw, realm, base, rarity, value) in [
            (EN, Realm::Global, "Delirium Tablet", "magic", 12.0),
            (EN, Realm::Cn, "惊悸迷雾石板", "magic", 12.0),
            (CN, Realm::Cn, "惊悸迷雾石板", "magic", 10.0),
            (TW, Realm::Global, "Delirium Tablet", "rare", 6.0),
        ] {
            let item = parser.parse_item(raw, realm).unwrap();
            assert_eq!(item.modifiers.len(), 1, "{raw}");
            assert_eq!(item.modifiers[0].stat_id, Some(STAT));
            assert_eq!(item.modifiers[0].text, raw.lines().last().unwrap());
            assert!(matches!(item.modifiers[0].unit, Some(RollUnit::Seconds)));
            assert!(stat(&item, LEGACY).is_none());
            assert_eq!(
                item.query(&PriceQueryFilters {
                    stats: stat(&item, STAT).unwrap(),
                    ..Default::default()
                }),
                json!({"query":{"status":{"option":"securable"},"type":base,"stats":[{"type":"and","filters":[{"id":STAT,"value":{"min":value}}]}],
                    "filters":{"type_filters":{"disabled":false,"filters":{"rarity":{"option":rarity},"category":{"option":"map.tablet"}}},
                        "trade_filters":{"disabled":false,"filters":{"sale_type":{"option":"priced"}}}}},"sort":{"price":"asc"}})
            );
        }
        let mixed = format!(
            "\u{feff}{}\r\n--------\r\nCorrupted",
            EN.replace("{ Suffix Modifier", "{ Implicit Modifier }\nDelirium Fog in Map lasts 9 additional seconds before dissipating\n--------\n{ Suffix Modifier")
                .replace("12(6-12)", "7")
                .replace('\n', "\r\n")
        );
        let item = parser.parse_item(&mixed, Realm::Global).unwrap();
        assert_eq!(item.modifiers.len(), 1);
        assert_eq!(item.modifiers[0].min, Some(7.0));

        let block = EN.split_once("{ Suffix Modifier").unwrap().1;
        for (raw, realm) in [
            (
                EN.replace(
                    "Delirium Tablet of Eternity",
                    "Delirium Precursor Tablet of Eternity",
                ),
                Realm::Global,
            ),
            (
                EN.replace("Delirium Tablet of Eternity", "Ritual Tablet of Eternity"),
                Realm::Global,
            ),
            (
                EN.replace(
                    "Tablet\nRarity: Magic\nDelirium Tablet of Eternity",
                    "Waystones\nRarity: Rare\nControl\nWaystone (Tier 1)",
                ),
                Realm::Global,
            ),
            (
                EN.replace("Suffix Modifier", "Prefix Modifier"),
                Realm::Global,
            ),
            (
                EN.replace("(Tier: 1)", "(Tier: 1) (Fractured)"),
                Realm::Global,
            ),
            (EN.replace("in Map", "in Area"), Realm::Global),
            (EN.replace("12(6-12)", "3"), Realm::Global),
            (EN.replace("12(6-12)", "6"), Realm::Global),
            (EN.replace("12(6-12)", "6(3-6)"), Realm::Global),
            (EN.replace("12(6-12)", "6.5(6-12)"), Realm::Global),
            (format!("{EN}\nUnrecognized continuation"), Realm::Global),
            (format!("{EN}\n{{ Suffix Modifier{block}"), Realm::Global),
            (EN.replace("Item Level: 75", "Unidentified"), Realm::Global),
            (EN.replace("Rarity: Magic", "Rarity: Unique"), Realm::Global),
            (CN.replace("{ 后缀属性 }", "{ 基底属性 }"), Realm::Cn),
            (CN.replace("{ 后缀属性 }", "{ 强化 }"), Realm::Cn),
            (CN.replace("惊悸迷雾石板", "驱灵仪式石板"), Realm::Cn),
        ] {
            assert!(parser.parse_item(&raw, realm).is_err(), "{raw}");
        }
    }

    #[test]
    fn mana_on_kill_preserves_the_signed_roll_and_requires_the_verified_source() {
        const SHIELD: &str = "explicit.stat_1030153674";
        const JEWEL: &str = "explicit.stat_1604736568";
        const RUNE: &str = "rune.stat_1030153674";
        const EN_SHIELD: &str = "Item Class: Shields\nRarity: Unique\nArvil's Wheel\nHardwood Targe\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nLose 1% of maximum Mana on Kill";
        const CN_SHIELD: &str = "物品类别：盾牌\n稀有度：传奇\n阿维尔之轮\n硬木圆盾\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n魔力在击败敌人时失去 1%";
        const EN_JEWEL: &str = "Item Class: Jewels\nRarity: Rare\nMemory Eye\nSapphire\n--------\nItem Level: 75\n--------\n{ Suffix Modifier \"of Osmosis\" (Tier: 1) — Mana }\nRecover 2(1-2)% of maximum Mana on Kill";
        const CN_JEWEL: &str = "物品类别：珠宝\n稀有度：稀有\n静谧之眼\n蓝玉\n--------\n物品等级：75\n--------\n{ 后缀属性 (等阶：1) — 魔力 }\n魔力在击败敌人时恢复 1 (1-2)%";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        let select = |identity: &PriceIdentity, id: &str, range| {
            identity.stats(vec![PriceSelection {
                index: 0,
                id: id.into(),
                range,
            }])
        };
        for (raw, realm, id, base, value, category) in [
            (
                EN_SHIELD,
                Realm::Global,
                SHIELD,
                "Hardwood Targe",
                -1.0,
                "armour.shield",
            ),
            (
                CN_SHIELD,
                Realm::Cn,
                SHIELD,
                "硬木圆盾",
                -1.0,
                "armour.shield",
            ),
            (EN_JEWEL, Realm::Global, JEWEL, "Sapphire", 2.0, "jewel"),
            (CN_JEWEL, Realm::Cn, JEWEL, "蓝玉", 1.0, "jewel"),
        ] {
            let mut identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.base, base);
            assert_eq!(identity.modifiers.len(), 1);
            let roll = &identity.modifiers[0];
            assert_eq!(roll.stat_id, Some(id), "{raw}");
            assert_eq!(roll.min, Some(value));
            assert_eq!(roll.text, raw.lines().last().unwrap());
            let stats = select(&identity, id, None).unwrap();
            assert_eq!(json!(stats), json!([{"id":id,"value":{"min":value}}]));
            let criteria = PriceQueryFilters {
                stats,
                ..Default::default()
            };
            let query = identity.query(&criteria);
            assert_eq!(
                query["query"]["filters"]["type_filters"]["filters"]["category"]["option"],
                category
            );
            assert_eq!(
                query["query"]["type"].as_str(),
                (id == SHIELD).then_some(base)
            );
            assert_eq!(identity.query(&Default::default())["query"]["type"], base);
            let other = if id == SHIELD { JEWEL } else { SHIELD };
            assert!(select(&identity, other, None).is_none());
            assert!(select(&identity, RUNE, None).is_none());
            if id == SHIELD {
                let signed = PriceRange {
                    min: Some(-1.75),
                    max: Some(-0.5),
                };
                assert_eq!(
                    json!(select(&identity, id, Some(signed)).unwrap()),
                    json!([{"id":id,"value":{"min":-1.75,"max":-0.5}}])
                );
                let reversed = PriceRange {
                    min: Some(-0.5),
                    max: Some(-1.75),
                };
                assert!(select(&identity, id, Some(reversed)).is_none());
            }
            identity.modifiers[0].stat_id = None;
            assert!(
                select(&identity, id, None).is_none(),
                "{id} requires a native binding"
            );
        }

        let tw_shield = "物品類別：盾牌\n稀有度：傳奇\n阿瓦爾之輪\n符煉硬木圓盾\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n擊殺時失去1%魔力";
        let tw_jewel = "物品類別：珠寶\n稀有度：稀有\n靜謐之眼\n藍寶石\n--------\n物品等級：75\n--------\n{ 後綴屬性 }\n擊殺時恢復2(1-2)%魔力";
        let pob_shield = "Rarity: UNIQUE\nArvil's Wheel\nHardwood Targe\nItem Level: 75\nImplicits: 0\nLose 1% of maximum Mana on Kill";
        let pob_jewel = "Rarity: RARE\nMemory Eye\nSapphire\nItem Level: 75\nImplicits: 0\nRecover 2% of maximum Mana on Kill";
        let basic_jewel = EN_JEWEL
            .lines()
            .filter(|line| !line.starts_with('{'))
            .collect::<Vec<_>>()
            .join("\n")
            .replace("2(1-2)%", "2%");
        for (raw, expected, observed) in [
            (tw_shield, SHIELD, -1.0),
            (pob_shield, SHIELD, -1.0),
            (tw_jewel, JEWEL, 2.0),
            (pob_jewel, JEWEL, 2.0),
            (basic_jewel.as_str(), JEWEL, 2.0),
        ] {
            let item = parser.parse_item(raw, Realm::Global).unwrap();
            assert_eq!(item.modifiers[0].stat_id, Some(expected), "{raw}");
            assert_eq!(item.modifiers[0].min, Some(observed));
        }

        for (raw, realm) in [
            (
                EN_SHIELD.replace("Hardwood Targe", "Crucible Tower Shield"),
                Realm::Global,
            ),
            (
                EN_SHIELD.replace("Arvil's Wheel", "Unverified fixture shield"),
                Realm::Global,
            ),
            (EN_SHIELD.replace("Lose 1%", "Recover -1%"), Realm::Global),
            (EN_SHIELD.replace("Lose 1%", "Recover 2%"), Realm::Global),
            (CN_SHIELD.replace("传奇属性", "腐化强化"), Realm::Cn),
            (CN_SHIELD.replace("失去 1%", "失去 -1%"), Realm::Cn),
            (EN_JEWEL.replace("Sapphire", "Ruby"), Realm::Global),
            (
                EN_JEWEL.replace("Sapphire", "Time-Lost Sapphire"),
                Realm::Global,
            ),
            (
                EN_JEWEL.replace("Rarity: Rare\nMemory Eye", "Rarity: Unique\nVoices"),
                Realm::Global,
            ),
            (EN_JEWEL.replace("2(1-2)%", "-1%"), Realm::Global),
            (CN_JEWEL.replace("恢复 1 (1-2)%", "失去 1%"), Realm::Cn),
            (
                EN_JEWEL.replace(
                    "Suffix Modifier \"of Osmosis\" (Tier: 1) — Mana",
                    "Fractured Suffix Modifier",
                ),
                Realm::Global,
            ),
            (
                EN_JEWEL.replace(
                    "Suffix Modifier \"of Osmosis\" (Tier: 1) — Mana",
                    "Base Properties",
                ),
                Realm::Global,
            ),
            (
                CN_JEWEL.replace("后缀属性 (等阶：1) — 魔力", "基底属性"),
                Realm::Cn,
            ),
            (format!("{EN_JEWEL} (rune)"), Realm::Global),
            (format!("{CN_JEWEL} (符文)"), Realm::Cn),
        ] {
            let item = parser.parse_item(&raw, realm).unwrap();
            assert!(
                item.modifiers.iter().all(|roll| roll.stat_id.is_none()),
                "{raw}"
            );
            for id in [SHIELD, JEWEL, RUNE] {
                assert!(select(&item, id, None).is_none(), "{id}: {raw}");
            }
        }
    }

    #[test]
    fn passive_enchant_requires_a_unique_bound_option() {
        const PARAGON: &str = "enchant.stat_2954116742|20686";
        const EFFICIENT_INSCRIPTIONS: &str = "enchant.stat_2954116742|42245";
        const NUMERIC: &str = "explicit.stat_1050105434";
        const EN: &str = "Item Class: Amulets\nRarity: Unique\nYoke of Suffering\nBloodstone Amulet\n--------\nItem Level: 75\n--------\n{ Enhancement }\nAllocates Paragon — Unscalable Value";
        const CN: &str = "物品类别：项链\n稀有度：传奇\n苦难羁绊\n血岩项链\n--------\n物品等级：75\n--------\n{ 强化 }\n配置 典范 — 数值不可调整";
        const TW: &str = "物品類別：項鍊\n稀有度：傳奇\n磨難之軛\n血石項鍊\n--------\n物品等級：75\n--------\n{ 強化 }\n配置模範 — 數值不可調整";
        const POB: &str = "Rarity: UNIQUE\nYoke of Suffering\nBloodstone Amulet\nItem Level: 75\nImplicits: 1\n{enchant}Allocates Paragon";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        let selection = |index, id: &str, range| PriceSelection {
            index,
            id: id.into(),
            range,
        };
        for (raw, realm) in [
            (EN, Realm::Global),
            (CN, Realm::Cn),
            (TW, Realm::Global),
            (POB, Realm::Global),
        ] {
            let identity = parser.parse_item(raw, realm).unwrap();
            assert_eq!(identity.modifiers.len(), 1);
            assert_eq!(identity.modifiers[0].stat_id, Some(PARAGON));
            assert!(identity.modifiers[0].min.is_none());
            assert_eq!(
                json!(identity.stats(vec![selection(0, PARAGON, None)]).unwrap()),
                json!([{"id": PARAGON}])
            );
            for invalid in [
                selection(0, EFFICIENT_INSCRIPTIONS, None),
                selection(0, "enchant.stat_2954116742", None),
                selection(0, NUMERIC, None),
                selection(
                    0,
                    PARAGON,
                    Some(PriceRange {
                        min: Some(1.0),
                        max: None,
                    }),
                ),
            ] {
                assert!(identity.stats(vec![invalid]).is_none());
            }
        }
        for (raw, realm) in [
            (EN.replace("Paragon", "Puppet Master chance"), Realm::Global),
            (CN.replace("典范", "傀儡大师几率"), Realm::Cn),
            (CN.replace("典范", "未知天赋"), Realm::Cn),
            (
                EN.replace("{ Enhancement }", "{ Unique Modifier }"),
                Realm::Global,
            ),
            (CN.replace("{ 强化 }\n", ""), Realm::Cn),
            (CN.replace("{ 强化 }", "{ 腐化强化 }"), Realm::Cn),
            (CN.replace(" — 数值不可调整", "\n未知续行"), Realm::Cn),
            (EN.replace(" — Unscalable Value", " (rune)"), Realm::Global),
        ] {
            let identity = parser.parse_item(&raw, realm).unwrap();
            assert!(
                identity
                    .modifiers
                    .iter()
                    .all(|modifier| modifier.stat_id.is_none())
            );
            for id in [
                PARAGON,
                "enchant.stat_2954116742|14258",
                "enchant.stat_2954116742|62210",
            ] {
                assert!(identity.stats(vec![selection(0, id, None)]).is_none());
            }
        }
        let mixed = CN.replace("配置 典范", "配置 高效铭文") + "\n{ 前缀属性 }\n+176 魔力上限";
        let identity = parser.parse_item(&mixed, Realm::Cn).unwrap();
        assert_eq!(
            json!(
                identity
                    .stats(vec![
                        selection(0, EFFICIENT_INSCRIPTIONS, None),
                        selection(1, NUMERIC, None)
                    ])
                    .unwrap()
            ),
            json!([{"id": EFFICIENT_INSCRIPTIONS}, {"id": NUMERIC, "value": {"min": 176.0}}])
        );
        assert!(
            identity
                .stats(vec![selection(1, EFFICIENT_INSCRIPTIONS, None)])
                .is_none()
        );
    }

    #[test]
    fn mageblood_review_uses_only_active_and_unambiguous_legacy_options() {
        const AMETHYST: &str = "explicit.stat_264262054|1";
        const BASALT: &str = "explicit.stat_264262054|2";
        const DIAMOND: &str = "explicit.stat_264262054|4";
        const EN: &str = "Item Class: Belts\nRarity: Unique\nMageblood\nUtility Belt\n--------\nItem Level: 75\n--------\n{ Unique Modifier }\nLegacy of Amethyst — Unscalable Value";
        const CN: &str = "物品类别：腰带\n稀有度：传奇\n法师之血\n万用腰带\n--------\n物品等级：75\n--------\n{ 传奇属性 }\n紫晶 继承 — 数值不可调整";
        const TW: &str = "物品類別：腰帶\n稀有度：傳奇\n魔血\n實用腰帶\n--------\n物品等級：75\n--------\n{ 傳奇屬性 }\n紫晶之遺 — 數值不可調整";
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        let draft = |raw: &str, realm: Realm| {
            AffixDraft::new(
                realm,
                "fixture page".into(),
                "Fixture".into(),
                parser.parse_item(raw, realm).unwrap(),
            )
        };
        let ids = |draft: &AffixDraft| {
            draft
                .identity
                .modifiers
                .iter()
                .filter_map(|modifier| modifier.stat_id)
                .collect::<Vec<_>>()
        };
        let compact = CN.replace("紫晶 继承", "紫晶继承");
        for (raw, realm) in [
            (EN, Realm::Global),
            (CN, Realm::Cn),
            (&compact, Realm::Cn),
            (TW, Realm::Global),
        ] {
            let draft = draft(raw, realm);
            assert_eq!(ids(&draft), [AMETHYST]);
            let index = draft
                .identity
                .modifiers
                .iter()
                .position(|modifier| modifier.stat_id == Some(AMETHYST))
                .unwrap();
            let select = |id: &str, range| {
                draft.identity.stats(vec![PriceSelection {
                    index,
                    id: id.into(),
                    range,
                }])
            };
            assert_eq!(
                json!(select(AMETHYST, None).unwrap()),
                json!([{"id": AMETHYST}])
            );
            assert!(select(DIAMOND, None).is_none());
            assert!(select("explicit.stat_264262054", None).is_none());
            assert!(
                select(
                    AMETHYST,
                    Some(PriceRange {
                        min: Some(1.0),
                        max: None
                    })
                )
                .is_none()
            );
        }

        let definition = include_str!("../../../public/pob-lua/Data/Uniques/belt.lua")
            .split("[[")
            .find(|entry| entry.trim_start().lines().next() == Some("Mageblood"))
            .and_then(|entry| entry.split("]]").next())
            .unwrap()
            .trim();
        let repeats = definition
            .replace("Selected Alt Variant Two: 3", "Selected Alt Variant Two: 1")
            .replace(
                "Selected Alt Variant Three: 4",
                "Selected Alt Variant Three: 1",
            );
        assert_eq!(
            ids(&draft(&format!("Rarity: UNIQUE\n{repeats}"), Realm::Global)),
            [AMETHYST, BASALT]
        );
        let repeated_clipboard =
            format!("{CN}\n{{ 传奇属性 }}\n紫晶继承\n{{ 传奇属性 }}\n钻石 继承");
        assert_eq!(
            ids(&draft(&repeated_clipboard, Realm::Cn)),
            [AMETHYST, DIAMOND]
        );

        for (raw, realm) in [
            (
                EN.replace(
                    "Legacy of Amethyst",
                    "Legacy of Amethyst or Legacy of Diamond",
                ),
                Realm::Global,
            ),
            (CN.replace("紫晶 继承", "紫晶 继承 或 钻石 继承"), Realm::Cn),
            (
                CN.replace("紫晶 继承", "?????? (??????-??????) 继承"),
                Realm::Cn,
            ),
            (CN.replace("{ 传奇属性 }", "{ 强化 }"), Realm::Cn),
            (CN.replace("{ 传奇属性 }\n", ""), Realm::Cn),
            (
                EN.replace("{ Unique Modifier }", "{ Fractured Unique Modifier }"),
                Realm::Global,
            ),
            (EN.replace("Mageblood", "Ingenuity"), Realm::Global),
            (CN.replace("法师之血", "奇思妙想"), Realm::Cn),
        ] {
            assert!(
                ids(&draft(&raw, realm)).is_empty(),
                "Unexpected option for {raw}"
            );
        }
    }

    #[test]
    fn hideout_resolves_only_a_current_price_selection_and_reserves_it_once() {
        let routes = Routes::new(Realm::Global, None);
        let page = format!("{}/trade2", routes.origin());
        let mut batch = PriceListingBatch {
            batch: 12,
            realm: Realm::Global,
            page: page.clone(),
            query: "price-query".into(),
            league: "Original League".into(),
            name: None,
            pages: None,
            listings: HashMap::from([(
                "listing".into(),
                FavoriteItemIdentity {
                    base: "Ring".into(),
                    rarity: PriceRarity::Rare,
                    name: None,
                },
            )]),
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
    fn localized_clipboard_resolves_qualified_normal_and_magic_bases() {
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for (text, realm, base, canonical) in [
            (
                "物品 类 别: 戒指\n稀 有 度: 一般\n精良的金光戒指\n闪避值: 115\n物品等级: 80\n{ 前缀属性 }\n+176(165-179) 魔力上限",
                Realm::Cn,
                "金光戒指",
                "Gold Ring",
            ),
            (
                "物品类别: 头盔\n稀 有 度: 一般\n精良的羽毛便帽\n闪避值: 115\n物品等级: 80",
                Realm::Cn,
                "羽毛便帽",
                "Plumed Cap",
            ),
            (
                "物品類別: 長杖\n稀有度: 魔法\n--------\n殘暴撕裂長杖\n--------\n物理傷害: 10-20\n物品等級: 80",
                Realm::Global,
                "Rending Staff",
                "Rending Staff",
            ),
            (
                "物品類別: 手套\n稀有度: 魔法\n殘暴符煉撕裂手套\n--------\n物品等級: 80",
                Realm::Global,
                "Runemastered Torn Gloves",
                "Runemastered Torn Gloves",
            ),
            (
                "物品種類: 單手劍\n稀有度: 魔法\n殘暴聖域之劍\n--------\n物品等級: 80",
                Realm::Global,
                "Sanctuary Sword",
                "Sanctuary Sword",
            ),
            (
                "物品类别: 戒指\n稀有度: 稀有\n风暴之环\n金光戒指\n物品等级: 80\n{ 前缀属性 }\n获得技能: 架盾",
                Realm::Cn,
                "金光戒指",
                "Gold Ring",
            ),
        ] {
            let item = parser.parse_item(text, realm).unwrap();
            assert_eq!(item.base, base, "{text}");
            assert_eq!(item.canonical_base, canonical, "{text}");
            if text.contains("获得技能: 架盾") {
                assert!(
                    item.modifiers
                        .iter()
                        .any(|modifier| modifier.text == "获得技能: 架盾")
                );
            }
        }
    }

    #[test]
    fn localized_rare_and_unique_bases_never_use_substring_matching() {
        let parser = PriceCheck::new(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            Default::default(),
        );
        for rarity in ["稀有", "傳奇"] {
            for base in ["未知撕裂長杖", "不存在的底材"] {
                let text = format!(
                    "物品種類: 長杖\n稀有度: {rarity}\n測試長杖\n{base}\n--------\n物品等級: 80"
                );
                assert_eq!(
                    parser.parse_item(&text, Realm::Global).err(),
                    Some("price-unsupported-item")
                );
            }
        }
        let ambiguous = "物品类别: 戒指\n稀有度: 魔法\n金光戒指紫晶戒指\n--------\n物品等级: 80";
        assert_eq!(
            parser.parse_item(ambiguous, Realm::Global).err(),
            Some("price-unsupported-item")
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
            .arg(app.join("tests/localized-affixes.mjs"))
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
            &draft.identity,
            criteria.stats.len(),
        );
        assert_eq!(status, "price-ready");
        let event = event.unwrap();
        assert_eq!(
            event,
            json!({"realm":"cn", "league":LEAGUE,"base":"金光戒指","affixCount":1,"total":3,
            "listings":[{"id":"verified","amount":31.0,"currency":"chaos","hideoutAvailable":false}]})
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
            assert_eq!(identity.rarity, PriceRarity::Rare);
            let routes = Routes::new(realm, None);
            let page = format!("{}/trade2", routes.origin());
            let fixture = |identity: &PriceIdentity,
                           criteria: &PriceQueryFilters,
                           stat_id: Option<&str>| {
                let affix_count = criteria.stats.len();
                let script = quote_expression(&routes, "/trade2", league, identity, criteria);
                let mut fixture = Command::new("node")
                    .arg(app.join("tests/market-price.mjs"))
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
                    quote_response(value, realm, &request.league, &identity, affix_count);
                assert_eq!(status, "price-ready");
                let mut event = event.unwrap();
                let listing_id = format!("{}-listing", realm.profile());
                assert_eq!(
                    event,
                    json!({"realm":realm.profile(), "league":league, "base":base,
                    "affixCount":affix_count, "total":1, "listings":[{
                        "id":listing_id, "amount":amount as f64, "currency":"exalted", "hideoutAvailable":true,
                        "detail":{"name":"Fixture Loop", "rarity":"rare", "itemLevel":75, "seller":"FixtureSeller#1234", "online":true, "sellerStatus":"afk", "properties":[], "requirements":[],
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
            let (next, event) = draft.renew();
            assert_eq!(event["previousId"], args["id"]);
            assert_ne!(event["id"], args["id"]);
            assert!(next.confirm(&args, realm, &page).is_none());
            let (next, event) = draft.renew();
            let mut edited = args;
            edited["id"] = event["id"].clone();
            edited["selections"][0]["range"] = json!({"min": 12, "max": 25});
            let (_, updated) = next.confirm(&edited, realm, &page).unwrap();
            assert_eq!(
                serde_json::to_value(updated.stats).unwrap()[0]["value"],
                json!({"min":12.0,"max":25.0})
            );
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
            rarity: PriceRarity::Rare,
            unique_names: Vec::new(),
            canonical_base: "Amethyst Ring".into(),
            item_class: "Ring".into(),
            modifiers: vec![
                PriceModifier::plain("Mana", Some(20.0)),
                PriceModifier::plain("Other", None),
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
    fn item_filters_validate_ranges_and_keep_compulsory_bases() {
        let raw = "物品类别：戒指\n稀有度：稀有\n风暴之环\n金光戒指\n--------\n物品等级：75";
        let (header, rarity, _) = rarity_header(raw).unwrap();
        let mut item = localized_identity(raw, header, rarity, Realm::Cn).unwrap();
        let parse = |rarity: &str, ranges: Value| {
            PriceRequest::parse(
                &json!({
                    "realm":"cn", "league":"Fixture", "text":raw,
                    "tradeFilters":{"item":{"matchBase":false, "rarity":rarity, "ranges":ranges}}
                }),
                Realm::Cn,
            )
        };
        for ranges in [
            json!({"unknown":{"min":1}}),
            json!({"armour":{"max":-1}}),
            json!({"quality":{"min":40,"max":10}}),
            json!({"itemLevel":{"min":"bad"}}),
        ] {
            assert!(parse("any", ranges).is_err());
        }
        assert!(parse("invalid", json!({})).is_err());
        for rarity in [
            "normal",
            "magic",
            "rare",
            "unique",
            "uniquefoil",
            "nonunique",
            "any",
        ] {
            let criteria = PriceQueryFilters {
                trade_filters: parse(rarity, json!({"quality":{}, "runeSockets":{"max":0}}))
                    .unwrap()
                    .trade_filters,
                ..Default::default()
            };
            let query = item.query(&criteria);
            let filters = &query["query"]["filters"];
            let types = &filters["type_filters"]["filters"];
            assert_eq!(
                types["rarity"]["option"].as_str(),
                (rarity != "any").then_some(rarity)
            );
            assert_eq!(types["category"]["option"], "accessory.ring");
            assert!(types.get("quality").is_none() && query["query"].get("type").is_none());
            assert_eq!(
                filters["equipment_filters"]["filters"]["rune_sockets"]["max"],
                0.0
            );
        }
        item.rarity = PriceRarity::Normal;
        let criteria = PriceQueryFilters {
            trade_filters: parse("any", json!({})).unwrap().trade_filters,
            ..Default::default()
        };
        assert_eq!(item.query(&criteria)["query"]["type"], item.base);
    }

    #[test]
    fn price_pages_reject_stale_batches_and_keep_the_last_good_page_on_failure() {
        let raw = "物品类别：戒指\n稀有度：稀有\n风暴之环\n金光戒指\n--------\n物品等级：75";
        let (header, rarity, _) = rarity_header(raw).unwrap();
        let identity = localized_identity(raw, header, rarity, Realm::Cn).unwrap();
        let routes = Routes::new(Realm::Cn, None);
        let url = format!("{}/trade2", routes.origin());
        let reply = |i| {
            json!({"state":"price-ready", "queryId":"query-one", "result":{
                "total":200, "listings":[{"id":format!("row-{i}"), "amount":1, "currency":"chaos",
                    "detail":{"name":"Fixture", "rarity":"rare", "properties":[], "requirements":[], "modifiers":[]}}]
            }})
        };
        let mut initial = reply(1);
        initial["pageIds"] = json!((1..=11).map(|i| format!("row-{i}")).collect::<Vec<_>>());
        let (_, event, batch) = PriceListingBatch::start(
            initial,
            Realm::Cn,
            url.clone(),
            "Fixture".into(),
            identity,
            Default::default(),
        );
        let mut batch = batch.unwrap();
        assert_eq!(event.unwrap()["pageCount"], 2);
        let first = json!({"batch":batch.batch, "id":"row-1"});
        let next = json!({"batch":batch.batch, "page":2});
        assert!(batch.page_expression(&next, &routes, &url).is_some());
        assert!(
            batch
                .page_expression(&next, &Routes::new(Realm::Global, None), &url)
                .is_none()
        );
        assert!(
            batch
                .page_expression(&next, &routes, "another-page")
                .is_none()
        );
        assert!(
            batch
                .page_expression(&json!({"batch":batch.batch,"page":0}), &routes, &url)
                .is_none()
        );
        assert!(batch.finish_page(2, reply(1)).is_none());
        let mut foreign = reply(11);
        foreign["queryId"] = json!("another-search");
        assert!(batch.finish_page(2, foreign).is_none());
        assert!(batch.resolve(&first, Realm::Cn, &url).is_some());
        assert_eq!(batch.finish_page(2, reply(11)).unwrap()["page"], 2);
        assert!(batch.resolve(&first, Realm::Cn, &url).is_none());
        assert!(batch.page_expression(&next, &routes, &url).is_none());
        assert!(
            batch
                .page_expression(&json!({"batch":batch.batch,"page":3}), &routes, &url)
                .is_none()
        );
        let previous = json!({"batch":batch.batch, "page":1});
        assert!(batch.page_expression(&previous, &routes, &url).is_some());
        batch.pages.as_mut().unwrap().started -= PRICE_PAGE_TTL;
        assert!(batch.page_expression(&previous, &routes, &url).is_none());
        assert!(batch.finish_page(1, reply(1)).is_none());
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
