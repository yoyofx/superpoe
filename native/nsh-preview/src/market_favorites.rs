//! Preview equipment repository for verified market sources and their canonical PoB items.
use crate::{
    LuaRuntime,
    library::{
        self, ArchivedBuildEquipment, ArchivedMarketFavorites, EquipmentNotes, EquipmentTags,
        MarketFavoriteNotes, MarketFavoriteTags, MarketFolderMemberships, MarketFolders, Profile,
        ProfileState,
    },
    local_equipment::{self, BuildSource, LocalEquipment, LocalFolder},
    market_item::{
        CanonicalItem, ItemEvidence, ItemInput, canonical_item, fingerprint, replay_canonical_item,
    },
    market_realm::Realm,
    market_search::{ElectronSearchRestore, Routes, page_expression, valid_id, valid_league},
    price_check::{PriceRarity, canonical_unique_pair, foil_pob_mods, rarity_header},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeSet, HashSet, btree_map::Entry},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

pub const LISTING_REFS: &str = include_str!("market_listing_refs.js");
pub const LISTING_SNAPSHOT: &str = include_str!("market_listing_snapshot.js");
pub const ITEM_IDENTITY: &str = include_str!("market_item_identity.js");

pub fn listing_expression(input: &serde_json::Value) -> String {
    let script = format!(
        "((input, request) => {}(input, request, {}(), {}, {}()))",
        include_str!("market_favorites.js").trim_end(),
        LISTING_REFS.trim_end(),
        LISTING_SNAPSHOT.trim_end(),
        ITEM_IDENTITY.trim_end(),
    );
    page_expression(&script, input)
}

const MAX_FILE_BYTES: u64 = 512_000;
const MAX_BACKUP_FAVORITES: usize = 5000;
const BACKUP_FORMAT: &str = "superpoe-nsh-market-favorites";
const FULL_BACKUP_FORMAT: &str = "superpoe-nsh-equipment";

fn source_filename(listing_id: &str) -> String {
    format!("listing-{:x}.json", Sha256::digest(listing_id.as_bytes()))
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListingRef {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<u16>,
    pub listing_id: String,
    pub query_id: String,
    pub realm: String,
}

impl ListingRef {
    pub fn matches(&self, realm: Realm, query: &str) -> bool {
        self.position
            .is_none_or(|position| (1..=100).contains(&position))
            && self.realm == realm.profile()
            && self.query_id == query
            && self.listing_id.len() >= 4
            && valid_id(&self.listing_id, 160)
    }
}

// DOM text is display-only. The favorite writer receives only a ListingRef and
// still fetches and checks the official item independently of this preview.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CardPreview {
    #[serde(default)]
    name: String,
    #[serde(default)]
    base_type: String,
    #[serde(default)]
    price: String,
    #[serde(default)]
    mods: Vec<String>,
}

impl CardPreview {
    fn valid(&self) -> bool {
        let bounded =
            |s: &str, limit| !s.chars().any(char::is_control) && s.chars().count() <= limit;
        [&self.name, &self.base_type, &self.price]
            .into_iter()
            .all(|s| bounded(s, 120))
            && self.mods.len() <= 6
            && self.mods.iter().all(|s| bounded(s, 160))
    }
}

#[derive(Deserialize, Serialize)]
pub struct PageListing {
    #[serde(flatten)]
    reference: ListingRef,
    #[serde(skip_serializing_if = "Option::is_none")]
    preview: Option<CardPreview>,
}

pub fn page_listings(value: Value, realm: Realm, query: &str) -> Option<Vec<PageListing>> {
    if value.as_array()?.len() > 100 {
        return None;
    }
    let mut listings: Vec<PageListing> = serde_json::from_value(value).ok()?;
    let mut ids = HashSet::new();
    let mut positions = HashSet::new();
    listings.retain_mut(|item| {
        if item
            .preview
            .as_ref()
            .is_some_and(|preview| !preview.valid())
        {
            item.preview = None;
        }
        let r = &item.reference;
        r.position.is_some()
            && r.matches(realm, query)
            && ids.insert(r.listing_id.clone())
            && positions.insert(r.position)
    });
    Some(listings)
}

pub struct ListingSelection {
    pub page: String,
    pub listings: Vec<PageListing>,
}

impl ListingSelection {
    pub fn get(&self, page: &str, realm: Realm, query: &str, key: &Value) -> Option<ListingRef> {
        if self.page != page {
            return None;
        }
        self.listings
            .iter()
            .map(|item| &item.reference)
            .find(|r| {
                r.matches(realm, query)
                    && (key.as_str() == Some(&r.listing_id)
                        || key
                            .as_u64()
                            .is_some_and(|position| r.position.map(u64::from) == Some(position)))
            })
            .cloned()
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteScope {
    pub league: String,
    pub exact_item: Option<FavoriteItemIdentity>,
}

#[derive(Clone, Serialize)]
pub struct FavoriteItemIdentity {
    pub base: String,
    pub rarity: PriceRarity,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Price {
    amount: f64,
    currency: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FoilVariant {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    foil_variation: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    frame_type: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    frame_type_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    is_relic: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rarity: Option<String>,
}

impl FoilVariant {
    fn valid(&self) -> bool {
        let foil_label = |value: &str| {
            ["uniquefoil", "foil", "supporterfoil"]
                .iter()
                .any(|label| value.eq_ignore_ascii_case(label))
        };
        let known_unique = |value: &str| value.eq_ignore_ascii_case("unique") || foil_label(value);
        self.foil_variation
            .is_none_or(|index| index <= 9_007_199_254_740_991)
            && self
                .frame_type
                .is_none_or(|frame| matches!(frame, 3 | 9 | 10))
            && self.frame_type_id.as_deref().is_none_or(known_unique)
            && self.rarity.as_deref().is_none_or(known_unique)
            && (self.foil_variation.is_some()
                || matches!(self.frame_type, Some(9 | 10))
                || self.frame_type_id.as_deref().is_some_and(foil_label)
                || self.rarity.as_deref().is_some_and(foil_label)
                || self.is_relic == Some(true))
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum AffixKind {
    Prefix,
    Suffix,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ExplicitTier {
    index: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rank: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    stat_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<AffixKind>,
}

fn valid_explicit_stat(id: &str) -> bool {
    id.strip_prefix("explicit.stat_").is_some_and(|digits| {
        (1..=20).contains(&digits.len()) && digits.bytes().all(|byte| byte.is_ascii_digit())
    })
}

fn electron_explicit_tiers(entry: &Value, explicit_mods: &[String]) -> Vec<ExplicitTier> {
    let Some(modifiers) = entry["view"]["modifiers"].as_array() else {
        return Vec::new();
    };
    let explicit: Vec<_> = modifiers
        .iter()
        .filter(|modifier| modifier["group"] == "explicit")
        .collect();
    let mut unique = BTreeSet::new();
    if explicit.len() != explicit_mods.len()
        || explicit.iter().zip(explicit_mods).any(|(modifier, text)| {
            modifier["text"].as_str() != Some(text.as_str()) || !unique.insert(text)
        })
    {
        return Vec::new();
    }
    explicit
        .iter()
        .enumerate()
        .filter_map(|(index, modifier)| {
            let ids = modifier["tradeStatIds"].as_array()?;
            if ids.len() != 1 {
                return None;
            }
            let stat = ids[0].as_str().filter(|id| valid_explicit_stat(id))?;
            let (rank, stat_id) = match &modifier["tier"]["rank"] {
                Value::Null => {
                    if modifier["sourceTags"]
                        .as_array()?
                        .iter()
                        .any(|tag| tag != "explicit" && tag != "fractured")
                    {
                        return None;
                    }
                    (None, Some(stat.to_owned()))
                }
                value => (
                    Some(value.as_u64().filter(|v| (1..=99).contains(v))? as u8),
                    None,
                ),
            };
            let kind = match modifier.get("affixKind") {
                None | Some(Value::Null) => None,
                Some(Value::String(value)) if value == "prefix" => Some(AffixKind::Prefix),
                Some(Value::String(value)) if value == "suffix" => Some(AffixKind::Suffix),
                _ => return None,
            };
            Some(ExplicitTier {
                index,
                rank,
                stat_id,
                kind,
            })
        })
        .collect()
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListingSnapshot {
    id: String,
    item_league: String,
    name: String,
    base_type: String,
    rarity: String,
    item_level: Option<u16>,
    implicit_mods: Vec<String>,
    explicit_mods: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    explicit_tiers: Vec<ExplicitTier>,
    price: Option<Price>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    evidence: Option<ItemEvidence>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    foil: Option<FoilVariant>,
}

impl ListingSnapshot {
    fn is_foil(&self) -> bool {
        self.rarity == "Foil Unique"
    }

    pub fn comparison_input(&self, listing: &str, league: &str) -> Option<ItemInput<'_>> {
        (self.item_league == league && self.valid(listing, league))
            .then(|| self.item_input())
            .flatten()
    }

    fn item_input(&self) -> Option<ItemInput<'_>> {
        let evidence = self.evidence.as_ref()?;
        if self.is_foil() {
            if !evidence.complete
                || self.item_league.is_empty()
                || !self.foil.as_ref().is_some_and(FoilVariant::valid)
            {
                return None;
            }
            let (name, base) = canonical_unique_pair(&self.name, &self.base_type)?;
            return Some(ItemInput {
                name,
                base,
                rarity: "RELIC",
                item_level: self.item_level,
                implicit: foil_pob_mods(&self.implicit_mods, "implicit")?,
                explicit: foil_pob_mods(&self.explicit_mods, "explicit")?,
                evidence,
            });
        }
        let (name, base) = if self.rarity.eq_ignore_ascii_case("unique")
            && (!self.name.is_ascii() || !self.base_type.is_ascii())
        {
            canonical_unique_pair(&self.name, &self.base_type)?
        } else {
            (self.name.as_str(), self.base_type.as_str())
        };
        Some(ItemInput {
            name,
            base,
            rarity: &self.rarity,
            item_level: self.item_level,
            implicit: foil_pob_mods(&self.implicit_mods, "implicit")?,
            explicit: foil_pob_mods(&self.explicit_mods, "explicit")?,
            evidence,
        })
    }

    fn valid(&self, listing: &str, league: &str) -> bool {
        let safe = |value: &str| {
            value.encode_utf16().count() <= 500 && !value.chars().any(char::is_control)
        };
        self.id == listing
            && (self.item_league.is_empty() || self.item_league == league)
            && (!self.name.trim().is_empty() || !self.base_type.trim().is_empty())
            && [&self.name, &self.base_type, &self.rarity]
                .iter()
                .all(|value| safe(value))
            && [&self.implicit_mods, &self.explicit_mods]
                .iter()
                .all(|mods| mods.len() <= 64 && mods.iter().all(|value| safe(value)))
            && {
                let mut indices = BTreeSet::new();
                self.explicit_tiers.iter().all(|tier| {
                    tier.index < self.explicit_mods.len()
                        && match (tier.rank, tier.stat_id.as_deref()) {
                            (Some(1..=99), None) => true,
                            (None, Some(id)) => valid_explicit_stat(id),
                            _ => false,
                        }
                        && indices.insert(tier.index)
                })
            }
            && self.price.as_ref().is_none_or(|price| {
                price.amount.is_finite() && price.amount >= 0.0 && safe(&price.currency)
            })
            && self
                .foil
                .as_ref()
                .is_none_or(|variant| self.is_foil() && variant.valid())
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarketSource {
    schema_version: u8,
    kind: String,
    resolution: String,
    realm: String,
    listing_id: String,
    query_id: String,
    league_id: String,
    source_url: String,
    captured_at_ms: u64,
    snapshot: ListingSnapshot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    item: Option<CanonicalItem>,
}

impl MarketSource {
    fn read(path: &Path, realm: Realm) -> Result<Self, ()> {
        let raw = library::read_text(path, MAX_FILE_BYTES).map_err(|_| ())?;
        let source: Self = serde_json::from_str(&raw).map_err(|_| ())?;
        if source.valid_in(realm)
            && path.file_name().and_then(|name| name.to_str())
                == Some(&source_filename(&source.listing_id))
        {
            Ok(source)
        } else {
            Err(())
        }
    }

    fn valid_in(&self, realm: Realm) -> bool {
        let item_valid = match (self.resolution.as_str(), self.item.as_ref()) {
            ("unresolved", None) => true,
            ("normalized", Some(item)) => {
                let relic_raw =
                    rarity_header(item.raw()).is_some_and(|(_, rarity, _)| rarity == "RELIC");
                item.valid()
                    && self.snapshot.is_foil() == relic_raw
                    && (!relic_raw || self.snapshot.foil.is_some())
            }
            _ => false,
        };
        self.schema_version == 1
            && self.kind == "market-favorite"
            && item_valid
            && self.realm == realm.profile()
            && valid_id(&self.listing_id, 160)
            && self.snapshot.valid(&self.listing_id, &self.league_id)
    }

    fn valid_result_reference(&self) -> bool {
        valid_league(&self.league_id) && valid_id(&self.query_id, 8192)
    }

    fn result_url(&self, routes: &Routes) -> Option<url::Url> {
        (self.realm == routes.realm.profile() && self.valid_result_reference())
            .then(|| routes.result_url(&self.league_id, &self.query_id))
    }

    fn backup_url(&self) -> Result<String, String> {
        let realm = match self.realm.as_str() {
            "cn" => Realm::Cn,
            "global" => Realm::Global,
            _ => return Err("Invalid equipment backup realm".into()),
        };
        if !self.valid_in(realm) {
            return Err("Invalid equipment backup source".into());
        }
        self.result_url(&Routes::new(realm, None))
            .map(Into::into)
            .ok_or_else(|| "Invalid equipment backup source".into())
    }

    fn write(&self, path: &Path) -> Result<(), &'static str> {
        let bytes = serde_json::to_vec(self).map_err(|_| "favorite-write-failed")?;
        library::write_atomic(path, &bytes).map_err(|_| "favorite-write-failed")
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteSummary {
    listing_id: String,
    name: String,
    base_type: String,
    price: Option<Price>,
    normalized: bool,
    foil: bool,
    can_open_source: bool,
    folder_id: Option<String>,
    archived: bool,
    tags: Vec<String>,
}

#[derive(Serialize)]
pub struct FavoriteLibrary {
    realm: &'static str,
    items: Vec<FavoriteSummary>,
    folders: Vec<LocalFolder>,
}

pub struct EquipmentRepository {
    root: PathBuf,
    profile: Arc<Profile>,
    pub(crate) writer: Mutex<()>,
    repo: PathBuf,
    runtime: LuaRuntime,
}

#[derive(Serialize)]
pub struct FavoritePriceDraft {
    pub realm: &'static str,
    pub league: String,
    pub text: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EquipmentBackup {
    format: String,
    schema_version: u8,
    favorites: Vec<MarketSource>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    custom: Vec<LocalEquipment>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    build_equipment: Vec<LocalEquipment>,
    #[serde(default, skip_serializing_if = "EquipmentTags::is_empty")]
    build_equipment_tags: EquipmentTags,
    #[serde(default, skip_serializing_if = "EquipmentTags::is_empty")]
    custom_equipment_tags: EquipmentTags,
    #[serde(default, skip_serializing_if = "EquipmentNotes::is_empty")]
    build_equipment_notes: EquipmentNotes,
    #[serde(default, skip_serializing_if = "EquipmentNotes::is_empty")]
    custom_equipment_notes: EquipmentNotes,
    #[serde(default, skip_serializing_if = "ArchivedBuildEquipment::is_empty")]
    archived_build_equipment: ArchivedBuildEquipment,
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    archived_custom_equipment: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    custom_folders: Vec<LocalFolder>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    build_folders: Vec<LocalFolder>,
    #[serde(default, skip_serializing_if = "MarketFolders::is_empty")]
    market_folders: MarketFolders,
    #[serde(default, skip_serializing_if = "MarketFolderMemberships::is_empty")]
    market_folder_memberships: MarketFolderMemberships,
    #[serde(default, skip_serializing_if = "ArchivedMarketFavorites::is_empty")]
    archived_market_favorites: ArchivedMarketFavorites,
    #[serde(default, skip_serializing_if = "MarketFavoriteTags::is_empty")]
    market_favorite_tags: MarketFavoriteTags,
    #[serde(default, skip_serializing_if = "MarketFavoriteNotes::is_empty")]
    market_favorite_notes: MarketFavoriteNotes,
}

#[derive(Default)]
pub struct PreparedEquipment {
    pub favorites: Vec<MarketSource>,
    pub custom: Vec<LocalEquipment>,
    pub build_equipment: Vec<LocalEquipment>,
    pub build_equipment_tags: EquipmentTags,
    pub custom_equipment_tags: EquipmentTags,
    pub build_equipment_notes: EquipmentNotes,
    pub custom_equipment_notes: EquipmentNotes,
    pub archived_build_equipment: ArchivedBuildEquipment,
    pub archived_custom_equipment: BTreeSet<String>,
    pub custom_folders: Vec<LocalFolder>,
    pub build_folders: Vec<LocalFolder>,
    pub market_folders: MarketFolders,
    pub market_folder_memberships: MarketFolderMemberships,
    pub archived_market_favorites: ArchivedMarketFavorites,
    pub market_favorite_tags: MarketFavoriteTags,
    pub market_favorite_notes: MarketFavoriteNotes,
    pub electron_searches: ElectronSearchRestore,
    pub skipped_build_folders: usize,
    pub skipped_custom_folders: usize,
    pub skipped: usize,
    pub omitted_metadata: bool,
}

fn set_market_folder(
    memberships: &mut MarketFolderMemberships,
    realm: &str,
    id: &str,
    folder_id: Option<&str>,
) {
    if let Some(folder_id) = folder_id {
        memberships
            .entry(realm.into())
            .or_default()
            .insert(id.into(), folder_id.into());
    } else if let Entry::Occupied(mut entries) = memberships.entry(realm.into()) {
        entries.get_mut().remove(id);
        if entries.get().is_empty() {
            entries.remove();
        }
    }
}

fn legacy_favorite_deleted(state: &ProfileState, realm: Realm, id: &str) -> bool {
    state
        .deleted_legacy_market_favorites
        .get(realm.profile())
        .is_some_and(|ids| ids.contains(id))
}

fn set_market_archive(state: &mut ProfileState, realm: &str, id: &str, archived: bool) {
    let entries = &mut state.archived_market_favorites;
    if archived {
        entries.entry(realm.into()).or_default().insert(id.into());
    } else if let Entry::Occupied(mut ids) = entries.entry(realm.into()) {
        ids.get_mut().remove(id);
        if ids.get().is_empty() {
            ids.remove();
        }
    }
}

fn set_market_tags(state: &mut ProfileState, realm: &str, id: &str, tags: Vec<String>) {
    let realms = &mut state.market_favorite_tags;
    if !tags.is_empty() {
        realms
            .entry(realm.into())
            .or_default()
            .insert(id.into(), tags);
    } else if let Entry::Occupied(mut entries) = realms.entry(realm.into()) {
        entries.get_mut().remove(id);
        if entries.get().is_empty() {
            entries.remove();
        }
    }
}

fn set_market_note(state: &mut ProfileState, realm: &str, id: &str, note: String) {
    let notes = &mut state.market_favorite_notes;
    if !note.is_empty() {
        notes
            .entry(realm.into())
            .or_default()
            .insert(id.into(), note);
    } else if let Entry::Occupied(mut entries) = notes.entry(realm.into()) {
        entries.get_mut().remove(id);
        if entries.get().is_empty() {
            entries.remove();
        }
    }
}

fn favorite_key(args: &Value) -> Result<(Realm, &str), String> {
    let realm =
        serde_json::from_value(args["realm"].clone()).map_err(|_| "Invalid marketplace realm")?;
    let id = crate::required_string(args, "listingId", 160)?;
    if !valid_id(id, 160) {
        return Err("Invalid favorite ID".into());
    }
    Ok((realm, id))
}

fn validate_market_metadata(
    folders: MarketFolders,
    memberships: &MarketFolderMemberships,
    archived: &ArchivedMarketFavorites,
    tags: &MarketFavoriteTags,
    notes: &MarketFavoriteNotes,
    favorites: &[MarketSource],
) -> Result<MarketFolders, String> {
    let validated = folders
        .into_iter()
        .filter(|(_, folders)| !folders.is_empty())
        .map(|(realm, folders)| Ok((realm, local_equipment::validate_folders(folders)?)))
        .collect::<Result<MarketFolders, String>>()?;
    let sources: HashSet<_> = favorites
        .iter()
        .map(|source| (source.realm.as_str(), source.listing_id.as_str()))
        .collect();
    for (realm, ids) in archived {
        if ids.is_empty()
            || ids
                .iter()
                .any(|id| !sources.contains(&(realm.as_str(), id.as_str())))
        {
            return Err("Invalid archived marketplace favorite in backup".into());
        }
    }
    for (realm, entries) in memberships {
        let folders = validated
            .iter()
            .find(|(key, _)| key.profile() == realm)
            .map(|(_, folders)| folders)
            .ok_or("Invalid marketplace realm or folder in backup")?;
        let ids: HashSet<_> = folders.iter().map(LocalFolder::id).collect();
        for (listing, folder) in entries {
            if !sources.contains(&(realm.as_str(), listing.as_str()))
                || !ids.contains(folder.as_str())
            {
                return Err("Invalid marketplace favorite folder membership in backup".into());
            }
        }
    }
    for (realm, entries) in tags {
        if entries.is_empty()
            || entries.iter().any(|(id, tags)| {
                !sources.contains(&(realm.as_str(), id.as_str()))
                    || !local_equipment::valid_tags(tags)
            })
        {
            return Err("Invalid marketplace favorite tags in backup".into());
        }
    }
    for (realm, entries) in notes {
        if entries.is_empty() {
            return Err("Invalid marketplace favorite notes in backup".into());
        }
        for (id, note) in entries {
            if !sources.contains(&(realm.as_str(), id.as_str()))
                || note.is_empty()
                || local_equipment::normalize_note(note)? != *note
            {
                return Err("Invalid marketplace favorite notes in backup".into());
            }
        }
    }
    Ok(validated)
}

fn electron_tags(entry: &Value, omitted_metadata: &mut bool) -> Vec<String> {
    let Some(tags) = entry.get("tags") else {
        return Vec::new();
    };
    local_equipment::normalize_tags(tags).unwrap_or_else(|_| {
        *omitted_metadata = true;
        Vec::new()
    })
}

fn electron_note(entry: &Value, omitted_metadata: &mut bool) -> String {
    match &entry["note"] {
        Value::Null => Ok(String::new()),
        Value::String(note) => local_equipment::normalize_note(note),
        _ => Err("Equipment note must be text".into()),
    }
    .unwrap_or_else(|_| {
        *omitted_metadata = true;
        String::new()
    })
}

#[derive(Deserialize)]
#[serde(untagged)]
pub enum EquipmentRestore {
    Nsh(EquipmentBackup),
    Electron(ElectronEquipmentBackup),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElectronEquipmentBackup {
    schema_version: u8,
    format: Option<String>,
    entries: Vec<Value>,
    #[serde(default)]
    folders: Vec<Value>,
    #[serde(default)]
    searches: Vec<Value>,
    #[serde(default)]
    unresolved_legacy_entries: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ElectronMarketRef {
    realm: String,
    listing_id: String,
    query_id: Option<String>,
    league_id: Option<String>,
    source_url: String,
    price: Option<ElectronPrice>,
}

// Electron includes a localized display string. Only numeric amount and currency cross the backup boundary.
#[derive(Deserialize)]
struct ElectronPrice {
    amount: f64,
    currency: String,
}

impl ElectronMarketRef {
    fn validated(self) -> Option<(Self, String, String, String)> {
        let realm = match self.realm.as_str() {
            "cn" => Realm::Cn,
            "global" => Realm::Global,
            _ => return None,
        };
        if !valid_id(&self.listing_id, 160)
            || self.listing_id.len() < 4
            || self.source_url.len() > 16_384
        {
            return None;
        }
        let routes = Routes::new(realm, None);
        let (league, query) = routes.page(&self.source_url)?;
        if self
            .league_id
            .as_ref()
            .is_some_and(|value| *value != league)
            || self.query_id.as_ref().is_some_and(|value| *value != query)
        {
            return None;
        }
        let url = routes.result_url(&league, &query).into();
        Some((self, league, query, url))
    }
}

impl EquipmentRepository {
    pub fn new(root: PathBuf, profile: Arc<Profile>, repo: PathBuf, runtime: LuaRuntime) -> Self {
        Self {
            root,
            profile,
            writer: Mutex::new(()),
            repo,
            runtime,
        }
    }

    pub fn saved_market_ids(&self, realm: Realm, ids: &[String]) -> Vec<String> {
        let Ok(state) = self.profile.read() else {
            return Vec::new();
        };
        let restored: std::collections::HashMap<_, _> = state
            .market_favorites
            .iter()
            .filter(|entry| entry.realm == realm.profile())
            .map(|entry| (entry.listing_id.as_str(), entry))
            .collect();
        ids.iter()
            .filter(|id| id.len() >= 4 && valid_id(id, 160))
            .filter(|id| {
                restored.get(id.as_str()).map_or_else(
                    || {
                        !legacy_favorite_deleted(&state, realm, id)
                            && MarketSource::read(&self.source_path(realm, id), realm).is_ok()
                    },
                    |record| record.valid_in(realm),
                )
            })
            .cloned()
            .collect()
    }

    fn source_path(&self, realm: Realm, id: &str) -> PathBuf {
        self.root.join(realm.profile()).join(source_filename(id))
    }

    fn read_source(&self, realm: Realm, id: &str) -> Result<MarketSource, ()> {
        self.source_from_state(&self.profile.read().map_err(|_| ())?, realm, id)
    }

    pub fn favorite_source_url(&self, routes: &Routes, args: &Value) -> Option<url::Url> {
        let (realm, id) = favorite_key(args).ok()?;
        if realm != routes.realm {
            return None;
        }
        self.read_source(realm, id).ok()?.result_url(routes)
    }

    fn source_from_state(
        &self,
        state: &ProfileState,
        realm: Realm,
        id: &str,
    ) -> Result<MarketSource, ()> {
        let record = state
            .market_favorites
            .iter()
            .find(|source| source.realm == realm.profile() && source.listing_id == id);
        match record {
            Some(record) if record.valid_in(realm) => Ok(record.clone()),
            Some(_) => Err(()),
            None if !legacy_favorite_deleted(state, realm, id) => {
                MarketSource::read(&self.source_path(realm, id), realm)
            }
            None => Err(()),
        }
    }

    pub fn move_favorite(&self, args: &Value) -> Result<Value, String> {
        let realm: Realm = serde_json::from_value(args["realm"].clone())
            .map_err(|_| "Invalid marketplace realm")?;
        let id = crate::required_string(args, "listingId", 160)?;
        if !valid_id(id, 160) {
            return Err("Invalid favorite ID".into());
        }
        let target = &args["target"];
        if target["realm"] != realm.profile() {
            return Err("Favorites cannot move between marketplace realms".into());
        }
        let folder_id = local_equipment::folder_destination_id(target)?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        self.profile.update(|state| {
            if let Some(folder_id) = folder_id
                && !state
                    .market_folders
                    .get(&realm)
                    .is_some_and(|folders| folders.iter().any(|folder| folder.id() == folder_id))
            {
                return Err("Destination folder is not in this marketplace realm".into());
            }
            self.source_from_state(state, realm, id)
                .map_err(|_| "Favorite is not in this marketplace realm")?;
            set_market_folder(
                &mut state.market_folder_memberships,
                realm.profile(),
                id,
                folder_id,
            );
            Ok(json!(folder_id))
        })
    }

    pub fn set_favorite_archived(&self, args: &Value) -> Result<Value, String> {
        let (realm, id) = favorite_key(args)?;
        let archived = args["archived"]
            .as_bool()
            .ok_or("Archive status must be a boolean")?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        self.profile.update(|state| {
            self.source_from_state(state, realm, id)
                .map_err(|_| "Favorite is not in this marketplace realm")?;
            set_market_archive(state, realm.profile(), id, archived);
            Ok(json!(archived))
        })
    }

    pub fn save_favorite_tags(&self, args: &Value) -> Result<Value, String> {
        let (realm, id) = favorite_key(args)?;
        let tags = local_equipment::normalize_tags(&args["tags"])?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        self.profile.update(|state| {
            self.source_from_state(state, realm, id)
                .map_err(|_| "Favorite is not in this marketplace realm")?;
            let reply = json!(tags);
            set_market_tags(state, realm.profile(), id, tags);
            Ok(reply)
        })
    }

    pub fn favorite_note(&self, args: &Value) -> Result<Value, String> {
        let (realm, id) = favorite_key(args)?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let state = self.profile.read()?;
        self.source_from_state(&state, realm, id)
            .map_err(|_| "Favorite is not in this marketplace realm")?;
        let note = state
            .market_favorite_notes
            .get(realm.profile())
            .and_then(|notes| notes.get(id))
            .map(String::as_str)
            .unwrap_or_default();
        Ok(json!(note))
    }

    pub fn favorite_detail(&self, args: &Value) -> Result<Value, String> {
        let (realm, id) = favorite_key(args)?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let state = self.profile.read()?;
        let source = self
            .source_from_state(&state, realm, id)
            .map_err(|_| "Favorite is not in this marketplace realm")?;
        let tags = state
            .market_favorite_tags
            .get(realm.profile())
            .and_then(|entries| entries.get(id))
            .map(Vec::as_slice)
            .unwrap_or_default();
        let note = state
            .market_favorite_notes
            .get(realm.profile())
            .and_then(|entries| entries.get(id))
            .map(String::as_str)
            .unwrap_or_default();
        let folder_id = state
            .market_folder_memberships
            .get(realm.profile())
            .and_then(|entries| entries.get(id))
            .filter(|id| {
                state
                    .market_folders
                    .get(&realm)
                    .is_some_and(|folders| folders.iter().any(|folder| folder.id() == id.as_str()))
            });
        let archived = state
            .archived_market_favorites
            .get(realm.profile())
            .is_some_and(|ids| ids.contains(id));
        let snapshot = &source.snapshot;
        Ok(json!({
            "realm": realm.profile(), "listingId": id, "league": source.league_id,
            "folderId": folder_id, "archived": archived,
            "rarity": snapshot.rarity, "itemLevel": snapshot.item_level,
            "quality": snapshot.evidence.as_ref().and_then(|item| item.quality),
            "implicitMods": snapshot.implicit_mods, "explicitMods": snapshot.explicit_mods,
            "baseType": snapshot.base_type, "explicitTiers": snapshot.explicit_tiers,
            "price": snapshot.price, "raw": source.item.as_ref().map(CanonicalItem::raw),
            "tags": tags, "note": note,
        }))
    }

    pub fn search_fields(&self, args: &Value) -> Result<Vec<Value>, String> {
        let ids: BTreeSet<_> = args["ids"]
            .as_array()
            .filter(|ids| !ids.is_empty() && ids.len() <= 32)
            .ok_or("Invalid equipment search batch")?
            .iter()
            .map(|id| {
                id.as_str()
                    .filter(|id| valid_id(id, 160))
                    .ok_or("Invalid equipment ID")
            })
            .collect::<Result<_, _>>()?;
        let state = self.profile.read()?;
        match args["root"].as_str() {
            Some(root @ ("custom" | "build")) if args["realm"].is_null() => Ok(
                local_equipment::search_fields(&state, root == "build", &ids),
            ),
            Some("market") => {
                let realm: Realm = serde_json::from_value(args["realm"].clone())
                    .map_err(|_| "Invalid marketplace realm")?;
                let tags = state.market_favorite_tags.get(realm.profile());
                let notes = state.market_favorite_notes.get(realm.profile());
                Ok(ids
                    .into_iter()
                    .filter_map(|id| {
                        let source = self.source_from_state(&state, realm, id).ok()?;
                        let snapshot = &source.snapshot;
                        let modifiers: Vec<_> = snapshot.implicit_mods.iter()
                            .chain(&snapshot.explicit_mods).collect();
                        Some(json!({
                            "id": id, "raw": source.item.as_ref().map(CanonicalItem::raw), "modifiers": modifiers,
                            "tags": tags.and_then(|tags| tags.get(id)).map(Vec::as_slice).unwrap_or_default(),
                            "note": notes.and_then(|notes| notes.get(id)).map(String::as_str).unwrap_or_default(),
                        }))
                    })
                    .collect())
            }
            _ => Err("Invalid equipment search source".into()),
        }
    }

    pub fn save_favorite_note(&self, args: &Value) -> Result<Value, String> {
        let (realm, id) = favorite_key(args)?;
        let note = local_equipment::normalize_note(
            args["note"].as_str().ok_or("Equipment note must be text")?,
        )?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        self.profile.update(|state| {
            self.source_from_state(state, realm, id)
                .map_err(|_| "Favorite is not in this marketplace realm")?;
            set_market_note(state, realm.profile(), id, note);
            Ok(Value::Null)
        })
    }

    pub fn delete_favorite(&self, args: &Value) -> Result<Value, String> {
        let (realm, id) = favorite_key(args)?;
        let _guard = self.writer.lock().map_err(|error| error.to_string())?;
        let path = self.source_path(realm, id);
        let has_legacy_file = path.try_exists().map_err(|error| error.to_string())?;
        self.profile.update(|state| {
            self.source_from_state(state, realm, id)
                .map_err(|_| "Favorite is not in this marketplace realm")?;
            state
                .market_favorites
                .retain(|entry| entry.realm != realm.profile() || entry.listing_id != id);
            set_market_archive(state, realm.profile(), id, false);
            set_market_tags(state, realm.profile(), id, Vec::new());
            set_market_note(state, realm.profile(), id, String::new());
            set_market_folder(
                &mut state.market_folder_memberships,
                realm.profile(),
                id,
                None,
            );
            if has_legacy_file {
                state
                    .deleted_legacy_market_favorites
                    .entry(realm.profile().into())
                    .or_default()
                    .insert(id.into());
            }
            Ok(())
        })?;
        // The profile commit already hid the legacy record. A crash or locked file cannot resurrect it.
        if has_legacy_file {
            let _ = fs::remove_file(path);
        }
        Ok(Value::Null)
    }

    fn write_source(
        &self,
        source: &MarketSource,
        path: &Path,
        in_profile: bool,
    ) -> Result<(), &'static str> {
        if !in_profile {
            return source.write(path);
        }
        self.profile
            .update(|state| {
                let existing = state.market_favorites.iter_mut().find(|item| {
                    item.realm == source.realm && item.listing_id == source.listing_id
                });
                match existing {
                    Some(existing) => *existing = source.clone(),
                    None => state.market_favorites.push(source.clone()),
                }
                Ok(())
            })
            .map_err(|_| "favorite-write-failed")
    }

    pub fn price_draft(&self, realm: Realm, id: &str) -> Option<FavoritePriceDraft> {
        if id.len() < 4 || !valid_id(id, 160) {
            return None;
        }
        let source = self.read_source(realm, id).ok()?;
        if !crate::market_search::valid_league(&source.league_id) {
            return None;
        }
        Some(FavoritePriceDraft {
            realm: realm.profile(),
            league: source.league_id,
            text: source.item?.into_raw(),
        })
    }

    pub fn save_market_source(
        &self,
        realm: Realm,
        league: String,
        listing: ListingRef,
        source_url: String,
        snapshot: ListingSnapshot,
    ) -> Result<bool, &'static str> {
        if !listing.matches(realm, &listing.query_id)
            || !snapshot.valid(&listing.listing_id, &league)
        {
            return Err("favorite-fetch-failed");
        }
        let _guard = self.writer.lock().map_err(|_| "favorite-write-failed")?;
        let path = self.source_path(realm, &listing.listing_id);
        let state = self.profile.read().map_err(|_| "favorite-write-failed")?;
        let deleted = legacy_favorite_deleted(&state, realm, &listing.listing_id);
        let previous = state.market_favorites.into_iter().find(|source| {
            source.realm == realm.profile() && source.listing_id == listing.listing_id
        });
        let in_profile = previous.is_some() || deleted;
        let mut source = MarketSource {
            schema_version: 1,
            kind: "market-favorite".into(),
            resolution: "unresolved".into(),
            realm: listing.realm,
            listing_id: listing.listing_id,
            query_id: listing.query_id,
            league_id: league,
            source_url,
            captured_at_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            snapshot,
            item: None,
        };
        let candidate = source.snapshot.item_input().and_then(|input| input.raw());
        // A refresh of the same item should retain its existing canonical data even if LuaJIT is unavailable.
        let previous = if in_profile || !path.try_exists().map_err(|_| "favorite-write-failed")? {
            previous
        } else {
            Some(MarketSource::read(&path, realm).map_err(|_| "favorite-write-failed")?)
        };
        if let Some(previous) = previous {
            // A listing must not refresh into the opposite unique version even when rediscovered from the market page.
            if previous.snapshot.is_foil() != source.snapshot.is_foil() {
                return Err("favorite-fetch-failed");
            }
            if candidate.is_some()
                && candidate == previous.snapshot.item_input().and_then(|input| input.raw())
            {
                source.item = previous.item;
                if source.item.is_some() {
                    source.resolution = "normalized".into();
                }
            }
        }
        self.write_source(&source, &path, in_profile)?;
        if source.item.is_some() {
            return Ok(true);
        }
        let Some(item) = candidate.as_deref().and_then(|raw| {
            source
                .snapshot
                .item_input()?
                .normalize(raw, &self.repo, &self.runtime)
        }) else {
            return Ok(false);
        };
        source.item = Some(item);
        source.resolution = "normalized".into();
        // An interrupted upgrade leaves the verified source available for another attempt.
        Ok(self.write_source(&source, &path, in_profile).is_ok())
    }

    fn sources(&self, state: &ProfileState, realm: Realm) -> Result<Vec<MarketSource>, ()> {
        let directory = self.root.join(realm.profile());
        let mut sources = state
            .market_favorites
            .iter()
            .filter(|entry| entry.realm == realm.profile())
            .cloned()
            .collect::<Vec<_>>();
        if sources.iter().any(|entry| !entry.valid_in(realm)) {
            return Err(());
        }
        let keys: HashSet<_> = sources
            .iter()
            .map(|entry| source_filename(&entry.listing_id))
            .chain(
                state
                    .deleted_legacy_market_favorites
                    .get(realm.profile())
                    .into_iter()
                    .flatten()
                    .map(|id| source_filename(id)),
            )
            .collect();
        let files = match fs::read_dir(directory) {
            Ok(files) => files,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(sources),
            Err(_) => return Err(()),
        };
        for file in files {
            let file = file.map_err(|_| ())?;
            let name = file.file_name();
            if let Some(name) = name
                .to_str()
                .filter(|name| name.starts_with("listing-") && name.ends_with(".json"))
            {
                if !keys.contains(name) {
                    sources.push(MarketSource::read(&file.path(), realm)?);
                }
            }
        }
        Ok(sources)
    }

    pub fn backup(&self, state: &ProfileState) -> Result<Option<EquipmentBackup>, String> {
        let mut favorites = Vec::new();
        for realm in [Realm::Cn, Realm::Global] {
            for mut source in self
                .sources(state, realm)
                .map_err(|_| "Could not read equipment library")?
            {
                source.source_url = source.backup_url()?;
                favorites.push(source);
            }
        }
        if favorites.len() > MAX_BACKUP_FAVORITES {
            return Err("The equipment backup exceeds the supported size".into());
        }
        favorites
            .sort_unstable_by(|a, b| (&a.realm, &a.listing_id).cmp(&(&b.realm, &b.listing_id)));
        let custom = &state.custom_equipment;
        let custom_equipment_tags = &state.custom_equipment_tags;
        let custom_equipment_notes = &state.custom_equipment_notes;
        let custom_folders = &state.custom_folders;
        let archived_custom_equipment = &state.archived_custom_equipment;
        let build_equipment = &state.build_equipment;
        let build_equipment_tags = &state.build_equipment_tags;
        let build_equipment_notes = &state.build_equipment_notes;
        let archived_build_equipment = &state.archived_build_equipment;
        let build_folders = &state.build_folders;
        let market_folder_memberships = &state.market_folder_memberships;
        let archived_market_favorites = &state.archived_market_favorites;
        let market_favorite_tags = &state.market_favorite_tags;
        let market_favorite_notes = &state.market_favorite_notes;
        let market_folders = validate_market_metadata(
            state.market_folders.clone(),
            market_folder_memberships,
            archived_market_favorites,
            market_favorite_tags,
            market_favorite_notes,
            &favorites,
        )?;
        local_equipment::validate_local_metadata(
            build_equipment,
            build_equipment_tags,
            build_equipment_notes,
            archived_build_equipment,
            "build",
        )?;
        local_equipment::validate_local_metadata(
            custom,
            custom_equipment_tags,
            custom_equipment_notes,
            archived_custom_equipment,
            "custom",
        )?;
        let (format, version) = if !custom_equipment_notes.is_empty() {
            (FULL_BACKUP_FORMAT, 14)
        } else if !custom_equipment_tags.is_empty() {
            (FULL_BACKUP_FORMAT, 13)
        } else if !archived_custom_equipment.is_empty() {
            (FULL_BACKUP_FORMAT, 12)
        } else if !market_favorite_notes.is_empty() {
            (FULL_BACKUP_FORMAT, 11)
        } else if !market_favorite_tags.is_empty() {
            (FULL_BACKUP_FORMAT, 10)
        } else if !archived_market_favorites.is_empty() {
            (FULL_BACKUP_FORMAT, 9)
        } else if !market_folders.is_empty() {
            (FULL_BACKUP_FORMAT, 8)
        } else if !archived_build_equipment.is_empty() {
            (FULL_BACKUP_FORMAT, 7)
        } else if !build_equipment_notes.is_empty() {
            (FULL_BACKUP_FORMAT, 6)
        } else if !build_equipment_tags.is_empty() {
            (FULL_BACKUP_FORMAT, 5)
        } else if !build_folders.is_empty() {
            (FULL_BACKUP_FORMAT, 4)
        } else if !build_equipment.is_empty() {
            (FULL_BACKUP_FORMAT, 3)
        } else if !custom_folders.is_empty() {
            (FULL_BACKUP_FORMAT, 2)
        } else if custom.is_empty() {
            (BACKUP_FORMAT, 1)
        } else {
            (FULL_BACKUP_FORMAT, 1)
        };
        Ok((!favorites.is_empty()
            || !custom.is_empty()
            || !custom_folders.is_empty()
            || !build_equipment.is_empty()
            || !build_folders.is_empty()
            || !market_folders.is_empty())
        .then(|| EquipmentBackup {
            format: format.into(),
            schema_version: version,
            favorites,
            custom: custom.clone(),
            build_equipment: build_equipment.clone(),
            build_equipment_tags: build_equipment_tags.clone(),
            custom_equipment_tags: custom_equipment_tags.clone(),
            build_equipment_notes: build_equipment_notes.clone(),
            custom_equipment_notes: custom_equipment_notes.clone(),
            archived_build_equipment: archived_build_equipment.clone(),
            archived_custom_equipment: archived_custom_equipment.clone(),
            custom_folders: custom_folders.clone(),
            build_folders: build_folders.clone(),
            market_folders,
            market_folder_memberships: market_folder_memberships.clone(),
            archived_market_favorites: archived_market_favorites.clone(),
            market_favorite_tags: market_favorite_tags.clone(),
            market_favorite_notes: market_favorite_notes.clone(),
        }))
    }

    pub fn prepare_restore(&self, backup: EquipmentRestore) -> Result<PreparedEquipment, String> {
        match backup {
            EquipmentRestore::Nsh(backup) => self.validate_backup(backup),
            EquipmentRestore::Electron(backup) => self.convert_electron_backup(backup),
        }
    }

    fn convert_electron_backup(
        &self,
        backup: ElectronEquipmentBackup,
    ) -> Result<PreparedEquipment, String> {
        if backup.schema_version != 3
            || backup.format.is_some()
            || backup.entries.len() > MAX_BACKUP_FAVORITES
        {
            return Err("Unsupported Electron equipment backup".into());
        }
        let mut skipped = backup.unresolved_legacy_entries.len();
        let mut omitted_metadata = false;
        let mut custom_folders = Vec::new();
        let mut build_folders = Vec::new();
        let mut shared_market_folders = Vec::new();
        let mut search_folders = Vec::new();
        let mut skipped_custom_folders = 0;
        let mut skipped_build_folders = 0;
        let mut skipped_market_folders = 0;
        for folder in backup.folders {
            if folder["scope"] == "searches" {
                search_folders.push(folder);
                continue;
            }
            let (folders, skipped) =
                match (folder["scope"].as_str(), folder["collectionRoot"].as_str()) {
                    (Some("items"), Some("custom")) => {
                        (&mut custom_folders, &mut skipped_custom_folders)
                    }
                    (Some("items"), Some("build")) => {
                        (&mut build_folders, &mut skipped_build_folders)
                    }
                    (Some("items"), Some("market")) => {
                        (&mut shared_market_folders, &mut skipped_market_folders)
                    }
                    _ => {
                        omitted_metadata = true;
                        continue;
                    }
                };
            match LocalFolder::from_electron(&folder) {
                Some(folder) => folders.push(folder),
                None => *skipped += 1,
            }
        }
        let electron_searches = ElectronSearchRestore::prepare(backup.searches, search_folders)?;
        // Electron has one market tree. Validate it under that root before copying it to each realm.
        let mut market_tree = Vec::new();
        let folder_counts =
            local_equipment::merge_folders(&mut market_tree, shared_market_folders)?;
        omitted_metadata |= skipped_market_folders + folder_counts.skipped + folder_counts.kept > 0;
        let market_folder_ids: HashSet<_> = market_tree.iter().map(LocalFolder::id).collect();
        let mut market_folder_memberships = MarketFolderMemberships::new();
        let mut archived_market_favorites = ArchivedMarketFavorites::new();
        let mut market_favorite_tags = MarketFavoriteTags::new();
        let mut market_favorite_notes = MarketFavoriteNotes::new();
        let mut records = Vec::new();
        let mut custom = Vec::new();
        let mut custom_equipment_tags = EquipmentTags::new();
        let mut custom_equipment_notes = EquipmentNotes::new();
        let mut build_equipment = Vec::new();
        let mut build_equipment_tags = EquipmentTags::new();
        let mut build_equipment_notes = EquipmentNotes::new();
        let mut archived_build_equipment = ArchivedBuildEquipment::new();
        let mut archived_custom_equipment = BTreeSet::new();
        let mut custom_ids = HashSet::new();
        let mut seen = HashSet::new();
        for entry in backup.entries {
            let before = records.len() + custom.len() + build_equipment.len();
            let before_build = build_equipment.len();
            let before_custom = custom.len();
            let mut omitted_source = false;
            let archived = entry["archived"].as_bool();
            let root = entry["collectionRoot"].as_str();
            if entry["schemaVersion"] == 3
                && (archived == Some(false)
                    || (archived == Some(true)
                        && matches!(root, Some("build" | "custom" | "market"))))
                && let Some(sources) = entry["sources"].as_array()
            {
                // Entries with a manual source under the custom root are local equipment.
                if root == Some("custom") && sources.iter().any(|source| source["kind"] == "manual")
                {
                    if let Some(item) =
                        LocalEquipment::from_electron(&entry, vec![], &self.repo, &self.runtime)?
                        && custom_ids.insert(item.id().to_owned())
                    {
                        if archived == Some(true) {
                            archived_custom_equipment.insert(item.id().into());
                        }
                        let tags = electron_tags(&entry, &mut omitted_metadata);
                        if !tags.is_empty() {
                            custom_equipment_tags.insert(item.id().into(), tags);
                        }
                        let note = electron_note(&entry, &mut omitted_metadata);
                        if !note.is_empty() {
                            custom_equipment_notes.insert(item.id().into(), note);
                        }
                        custom.push(item);
                    }
                    omitted_source = sources.iter().any(|source| source["kind"] != "manual");
                } else if root == Some("build") {
                    let mut unique = HashSet::new();
                    let references: Vec<_> = sources
                        .iter()
                        .filter_map(BuildSource::from_electron)
                        .filter(|source| unique.insert(source.clone()))
                        .collect();
                    omitted_source = references.len() != sources.len();
                    if !references.is_empty()
                        && let Some(item) = LocalEquipment::from_electron(
                            &entry,
                            references,
                            &self.repo,
                            &self.runtime,
                        )?
                    {
                        let tags = electron_tags(&entry, &mut omitted_metadata);
                        let note = electron_note(&entry, &mut omitted_metadata);
                        // Keep metadata attached to the first restored record when IDs repeat.
                        if let Entry::Vacant(entry) = build_equipment_tags.entry(item.id().into()) {
                            entry.insert(tags);
                            build_equipment_notes.insert(item.id().into(), note);
                            if archived == Some(true) {
                                archived_build_equipment.insert(item.id().into());
                            }
                        }
                        build_equipment.push(item);
                    }
                } else {
                    let refs: Vec<_> = sources
                        .iter()
                        .filter_map(|source| {
                            let reference = (source["kind"] == "market-favorite")
                                .then(|| {
                                    serde_json::from_value::<ElectronMarketRef>(source.clone()).ok()
                                })
                                .flatten()
                                .and_then(ElectronMarketRef::validated);
                            omitted_source |= reference.is_none();
                            reference
                        })
                        .collect();
                    if !refs.is_empty()
                        && let Some((item, snapshot)) = self.electron_item(&entry)?
                    {
                        let folder_id = entry["folderId"]
                            .as_str()
                            .filter(|id| root == Some("market") && market_folder_ids.contains(id));
                        omitted_metadata |= !entry["folderId"].is_null() && folder_id.is_none();
                        let (tags, note) = if root == Some("market") {
                            (
                                electron_tags(&entry, &mut omitted_metadata),
                                electron_note(&entry, &mut omitted_metadata),
                            )
                        } else {
                            (Vec::new(), String::new())
                        };
                        for (reference, league, query, url) in refs {
                            let mut snapshot = snapshot.clone();
                            snapshot.id = reference.listing_id.clone();
                            snapshot.item_league = league.clone();
                            snapshot.price = reference.price.map(|price| Price {
                                amount: price.amount,
                                currency: price.currency,
                            });
                            if !snapshot.valid(&reference.listing_id, &league) {
                                omitted_source = true;
                                continue;
                            }
                            if !seen.insert((reference.realm.clone(), reference.listing_id.clone()))
                            {
                                omitted_source = true;
                                continue;
                            }
                            if records.len() == MAX_BACKUP_FAVORITES {
                                return Err(
                                    "The equipment backup exceeds the supported size".into()
                                );
                            }
                            set_market_folder(
                                &mut market_folder_memberships,
                                &reference.realm,
                                &reference.listing_id,
                                folder_id,
                            );
                            if archived == Some(true) {
                                archived_market_favorites
                                    .entry(reference.realm.clone())
                                    .or_default()
                                    .insert(reference.listing_id.clone());
                            }
                            if !tags.is_empty() {
                                market_favorite_tags
                                    .entry(reference.realm.clone())
                                    .or_default()
                                    .insert(reference.listing_id.clone(), tags.clone());
                            }
                            if !note.is_empty() {
                                market_favorite_notes
                                    .entry(reference.realm.clone())
                                    .or_default()
                                    .insert(reference.listing_id.clone(), note.clone());
                            }
                            records.push(MarketSource {
                                schema_version: 1,
                                kind: "market-favorite".into(),
                                resolution: "normalized".into(),
                                realm: reference.realm,
                                listing_id: reference.listing_id,
                                query_id: query,
                                league_id: league,
                                source_url: url,
                                captured_at_ms: 0,
                                snapshot,
                                item: Some(item.clone()),
                            });
                        }
                    }
                }
            }
            if before == records.len() + custom.len() + build_equipment.len() {
                skipped += 1;
            } else {
                omitted_metadata |= omitted_source
                    || entry["folder"].is_string()
                    || (build_equipment.len() == before_build
                        && custom.len() == before_custom
                        && root != Some("market")
                        && (entry["note"].is_string()
                            || entry["tags"]
                                .as_array()
                                .is_some_and(|tags| !tags.is_empty())));
            }
        }
        build_equipment_tags.retain(|_, tags| !tags.is_empty());
        build_equipment_notes.retain(|_, note| !note.is_empty());
        let market_folders = if market_tree.is_empty() {
            MarketFolders::new()
        } else {
            MarketFolders::from([
                (Realm::Cn, market_tree.clone()),
                (Realm::Global, market_tree),
            ])
        };
        Ok(PreparedEquipment {
            favorites: records,
            market_folders,
            market_folder_memberships,
            archived_market_favorites,
            market_favorite_tags,
            market_favorite_notes,
            custom,
            custom_equipment_tags,
            custom_equipment_notes,
            build_equipment,
            build_equipment_tags,
            build_equipment_notes,
            archived_build_equipment,
            archived_custom_equipment,
            custom_folders,
            build_folders,
            skipped_build_folders,
            skipped_custom_folders,
            skipped,
            omitted_metadata,
            electron_searches,
        })
    }

    fn electron_item(
        &self,
        entry: &Value,
    ) -> Result<Option<(CanonicalItem, ListingSnapshot)>, String> {
        let Some(raw) = entry["item"]["raw"]
            .as_str()
            .filter(|raw| raw.len() <= 100_000 && !raw.trim().is_empty())
        else {
            return Ok(None);
        };
        if entry["item"]["format"] != "pob2-item" || entry["fingerprint"] != fingerprint(raw) {
            return Ok(None);
        }
        let Some(normalized) = replay_canonical_item(raw, &self.repo, &self.runtime)? else {
            return Ok(None);
        };
        let view = &normalized["view"];
        let (Some(base), Some(name), Some(rarity)) = (
            view["baseType"].as_str(),
            view["name"].as_str(),
            view["rarity"].as_str(),
        ) else {
            return Ok(None);
        };
        if base.is_empty() || !matches!(rarity, "NORMAL" | "MAGIC" | "RARE" | "UNIQUE") {
            return Ok(None);
        }
        let mut implicit_mods = Vec::new();
        let mut explicit_mods = Vec::new();
        for modifier in normalized["item"]["modifierSupport"]
            .as_array()
            .into_iter()
            .flatten()
        {
            let Some(text) = modifier["text"]
                .as_str()
                .filter(|_| modifier["supported"] == true)
            else {
                return Ok(None);
            };
            match modifier["group"].as_str() {
                Some("implicit") => implicit_mods.push(text.into()),
                Some("explicit") => explicit_mods.push(text.into()),
                _ => return Ok(None),
            }
        }
        let explicit_tiers = electron_explicit_tiers(entry, &explicit_mods);
        let item = canonical_item(raw.into(), &self.repo)
            .ok_or("Could not identify the pinned PoB runtime")?;
        Ok(Some((
            item,
            ListingSnapshot {
                id: String::new(),
                item_league: String::new(),
                name: name.into(),
                base_type: base.into(),
                rarity: rarity.into(),
                item_level: view["itemLevel"]
                    .as_f64()
                    .and_then(|value| u16::try_from(value as u64).ok()),
                implicit_mods,
                explicit_mods,
                explicit_tiers,
                price: None,
                evidence: None,
                foil: None,
            },
        )))
    }

    fn validate_backup(&self, backup: EquipmentBackup) -> Result<PreparedEquipment, String> {
        let supported_format = match (backup.format.as_str(), backup.schema_version) {
            (BACKUP_FORMAT, 1) => {
                backup.custom.is_empty()
                    && backup.custom_folders.is_empty()
                    && backup.build_equipment.is_empty()
            }
            (FULL_BACKUP_FORMAT, 1) => {
                backup.custom_folders.is_empty() && backup.build_equipment.is_empty()
            }
            (FULL_BACKUP_FORMAT, 2) => backup.build_equipment.is_empty(),
            (FULL_BACKUP_FORMAT, 3..=14) => true,
            _ => false,
        };
        if !supported_format
            || (backup.schema_version < 4 && !backup.build_folders.is_empty())
            || (backup.schema_version < 5 && !backup.build_equipment_tags.is_empty())
            || (backup.schema_version < 6 && !backup.build_equipment_notes.is_empty())
            || (backup.schema_version < 7 && !backup.archived_build_equipment.is_empty())
            || (backup.schema_version < 8
                && (!backup.market_folders.is_empty()
                    || !backup.market_folder_memberships.is_empty()))
            || (backup.schema_version < 9 && !backup.archived_market_favorites.is_empty())
            || (backup.schema_version < 10 && !backup.market_favorite_tags.is_empty())
            || (backup.schema_version < 11 && !backup.market_favorite_notes.is_empty())
            || (backup.schema_version < 12 && !backup.archived_custom_equipment.is_empty())
            || (backup.schema_version < 13 && !backup.custom_equipment_tags.is_empty())
            || (backup.schema_version < 14 && !backup.custom_equipment_notes.is_empty())
            || backup.favorites.len() > MAX_BACKUP_FAVORITES
        {
            return Err("Unsupported equipment backup".into());
        }
        let market_folders = validate_market_metadata(
            backup.market_folders,
            &backup.market_folder_memberships,
            &backup.archived_market_favorites,
            &backup.market_favorite_tags,
            &backup.market_favorite_notes,
            &backup.favorites,
        )?;
        let mut seen = HashSet::new();
        for source in &backup.favorites {
            if source.source_url != source.backup_url()?
                || !seen.insert((&source.realm, &source.listing_id))
                || serde_json::to_vec(source)
                    .map_err(|error| error.to_string())?
                    .len() as u64
                    > MAX_FILE_BYTES
            {
                return Err("Invalid or duplicate equipment source".into());
            }
            if let Some(item) = &source.item {
                if let Some(input) = source.snapshot.item_input() {
                    let replayed = input
                        .raw()
                        .and_then(|raw| input.normalize(&raw, &self.repo, &self.runtime));
                    if !replayed.is_some_and(|replayed| replayed.raw() == item.raw()) {
                        return Err("Equipment item did not survive PoB validation".into());
                    }
                } else {
                    let replayed = crate::run_lua(&self.repo, &self.runtime, false, |lua| {
                        lua.normalize_item(item.raw())
                    })
                    .map_err(|_| "Could not validate legacy PoB item")?;
                    if replayed["item"]["raw"] != item.raw()
                        || replayed["view"]["baseType"] != source.snapshot.base_type
                        || replayed["view"]["rarity"] != source.snapshot.rarity.to_ascii_uppercase()
                    {
                        return Err("Legacy equipment item did not survive PoB validation".into());
                    }
                }
            }
        }
        let custom_folders = local_equipment::validate_folders(backup.custom_folders)?;
        let build_folders = local_equipment::validate_folders(backup.build_folders)?;
        local_equipment::validate_local_metadata(
            &backup.build_equipment,
            &backup.build_equipment_tags,
            &backup.build_equipment_notes,
            &backup.archived_build_equipment,
            "build",
        )?;
        local_equipment::validate_local_metadata(
            &backup.custom,
            &backup.custom_equipment_tags,
            &backup.custom_equipment_notes,
            &backup.archived_custom_equipment,
            "custom",
        )?;
        let custom = local_equipment::validate_backup(
            backup.custom,
            &custom_folders,
            false,
            &self.repo,
            &self.runtime,
        )?;
        let build_equipment = local_equipment::validate_backup(
            backup.build_equipment,
            &build_folders,
            true,
            &self.repo,
            &self.runtime,
        )?;
        Ok(PreparedEquipment {
            favorites: backup.favorites,
            custom,
            custom_equipment_tags: backup.custom_equipment_tags,
            custom_equipment_notes: backup.custom_equipment_notes,
            build_equipment,
            build_equipment_tags: backup.build_equipment_tags,
            build_equipment_notes: backup.build_equipment_notes,
            archived_build_equipment: backup.archived_build_equipment,
            archived_custom_equipment: backup.archived_custom_equipment,
            custom_folders,
            build_folders,
            market_folders,
            market_folder_memberships: backup.market_folder_memberships,
            archived_market_favorites: backup.archived_market_favorites,
            market_favorite_tags: backup.market_favorite_tags,
            market_favorite_notes: backup.market_favorite_notes,
            ..Default::default()
        })
    }

    pub fn merge_backup(
        &self,
        state: &mut ProfileState,
        incoming: &mut PreparedEquipment,
    ) -> Result<(usize, local_equipment::FolderMerge), String> {
        let mut folder_counts = local_equipment::FolderMerge::default();
        for (realm, folders) in std::mem::take(&mut incoming.market_folders) {
            let counts = local_equipment::merge_folders(
                state.market_folders.entry(realm).or_default(),
                folders,
            )?;
            folder_counts.added += counts.added;
            folder_counts.kept += counts.kept;
        }
        if incoming.favorites.is_empty() {
            return Ok((0, folder_counts));
        }
        let mut keys = HashSet::new();
        for realm in [Realm::Cn, Realm::Global] {
            keys.extend(
                self.sources(state, realm)
                    .map_err(|_| "Could not read equipment library")?
                    .into_iter()
                    .map(|source| (source.realm, source.listing_id)),
            );
        }
        let count = state.market_favorites.len();
        for source in std::mem::take(&mut incoming.favorites) {
            if keys.insert((source.realm.clone(), source.listing_id.clone())) {
                let folder_id = incoming
                    .market_folder_memberships
                    .get(&source.realm)
                    .and_then(|entries| entries.get(&source.listing_id));
                set_market_folder(
                    &mut state.market_folder_memberships,
                    &source.realm,
                    &source.listing_id,
                    folder_id.map(String::as_str),
                );
                let is_archived = incoming
                    .archived_market_favorites
                    .get(&source.realm)
                    .is_some_and(|ids| ids.contains(&source.listing_id));
                set_market_archive(state, &source.realm, &source.listing_id, is_archived);
                let tags = incoming
                    .market_favorite_tags
                    .get_mut(&source.realm)
                    .and_then(|entries| entries.remove(&source.listing_id))
                    .unwrap_or_default();
                set_market_tags(state, &source.realm, &source.listing_id, tags);
                let note = incoming
                    .market_favorite_notes
                    .get_mut(&source.realm)
                    .and_then(|entries| entries.remove(&source.listing_id))
                    .unwrap_or_default();
                set_market_note(state, &source.realm, &source.listing_id, note);
                state.market_favorites.push(source);
            }
        }
        if keys.len() > MAX_BACKUP_FAVORITES {
            return Err("The merged equipment library exceeds the supported size".into());
        }
        Ok((state.market_favorites.len() - count, folder_counts))
    }

    pub fn favorite_library(&self, realm: Realm) -> Result<FavoriteLibrary, ()> {
        let mut state = self.profile.read().map_err(|_| ())?;
        let mut sources = self.sources(&state, realm)?;
        sources.sort_unstable_by(|left, right| {
            right
                .captured_at_ms
                .cmp(&left.captured_at_ms)
                .then_with(|| left.listing_id.cmp(&right.listing_id))
        });
        let mut folders = state.market_folders.remove(&realm).unwrap_or_default();
        folders.sort_by(local_equipment::folder_order);
        let folder_ids: HashSet<_> = folders.iter().map(LocalFolder::id).collect();
        let memberships = state.market_folder_memberships.get(realm.profile());
        let archived = state.archived_market_favorites.get(realm.profile());
        let tags = state.market_favorite_tags.get(realm.profile());
        let items = sources
            .into_iter()
            .map(|source| FavoriteSummary {
                foil: source.snapshot.is_foil(),
                can_open_source: source.valid_result_reference(),
                archived: archived.is_some_and(|ids| ids.contains(&source.listing_id)),
                tags: tags
                    .and_then(|entries| entries.get(&source.listing_id))
                    .cloned()
                    .unwrap_or_default(),
                folder_id: memberships
                    .and_then(|entries| entries.get(&source.listing_id))
                    .filter(|id| folder_ids.contains(id.as_str()))
                    .cloned(),
                listing_id: source.listing_id,
                name: source.snapshot.name,
                base_type: source.snapshot.base_type,
                price: source.snapshot.price,
                normalized: source.item.is_some(),
            })
            .collect();
        Ok(FavoriteLibrary {
            realm: realm.profile(),
            items,
            folders,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn shortcut_cards_keep_display_text_separate_from_verified_references() {
        let ref1 = json!({"position":1,"listingId":"listing1","queryId":"query","realm":"global",
            "preview":{"name":"Starlight","baseType":"Ruby","mods":["+5 to Strength"],"price":"1 divine"}});
        let mut ref2 =
            json!({"position":2,"listingId":"listing2","queryId":"query","realm":"global"});
        let mut foreign = ref2.clone();
        foreign["realm"] = json!("cn");
        ref2["preview"] = json!({"mods":["x".repeat(161)]});
        let listings =
            page_listings(json!([ref1, ref1, foreign, ref2]), Realm::Global, "query").unwrap();
        assert_eq!(listings.len(), 2);
        assert_eq!(json!(listings)[0]["preview"]["price"], "1 divine");
        assert!(json!(listings)[1].get("preview").is_none());
        let selection = ListingSelection {
            page: "page".into(),
            listings,
        };
        let get = |page, key: Value| selection.get(page, Realm::Global, "query", &key);
        assert!(get("other", json!(1)).is_none());
        assert!(get("page", json!("removed")).is_none());
        assert_eq!(get("page", json!(2)).unwrap().listing_id, "listing2");
        assert!(
            json!(get("page", json!("listing1")).unwrap())
                .get("preview")
                .is_none()
        );
    }

    #[test]
    fn explicit_tiers_round_trip_validate_and_electron_import_fails_closed() {
        let legacy = json!({
            "id":"id", "itemLeague":"Fixture", "name":"Test Ring", "baseType":"Gold Ring",
            "rarity":"Rare", "itemLevel":75, "implicitMods":[],
            "explicitMods":["+22 to maximum Life", "+20 to maximum Mana"], "price":null
        });
        let old: ListingSnapshot = serde_json::from_value(legacy.clone()).unwrap();
        assert!(old.valid("id", "Fixture"));
        assert_eq!(serde_json::to_value(&old).unwrap(), legacy);
        let mut with_tier = legacy.clone();
        with_tier["explicitTiers"] = json!([{ "index":0, "rank":6, "kind":"prefix" }]);
        let saved: ListingSnapshot = serde_json::from_value(with_tier.clone()).unwrap();
        assert!(saved.valid("id", "Fixture"));
        assert_eq!(serde_json::to_value(saved).unwrap(), with_tier);
        for invalid in [
            json!([{ "index":2, "rank":6 }]),
            json!([{ "index":0, "rank":0 }]),
            json!([{ "index":0, "rank":100 }]),
            json!([{ "index":0, "rank":1 }, { "index":0, "rank":2 }]),
        ] {
            with_tier["explicitTiers"] = invalid;
            assert!(
                !serde_json::from_value::<ListingSnapshot>(with_tier.clone())
                    .unwrap()
                    .valid("id", "Fixture")
            );
        }
        with_tier["explicitTiers"] = json!([{ "index":0, "rank":1, "kind":"enchant" }]);
        assert!(serde_json::from_value::<ListingSnapshot>(with_tier).is_err());

        let mods = vec![
            "+22 to maximum Life".to_string(),
            "+20 to maximum Mana".to_string(),
        ];
        let mut entry = json!({ "view":{ "modifiers":[
            { "group":"explicit", "text":mods[0], "tradeStatIds":["explicit.stat_1234"],
              "affixKind":"prefix", "tier":{"rank":6} },
            { "group":"explicit", "text":mods[1], "tradeStatIds":["explicit.stat_5678"],
              "affixKind":"suffix", "tier":{"rank":2} }
        ]}});
        let tiers = |entry: &Value, mods: &[String]| {
            serde_json::to_value(electron_explicit_tiers(entry, mods)).unwrap()
        };
        assert_eq!(
            tiers(&entry, &mods),
            json!([
                { "index":0, "rank":6, "kind":"prefix" }, { "index":1, "rank":2, "kind":"suffix" }
            ])
        );
        assert_eq!(
            tiers(&entry, &[mods[1].clone(), mods[0].clone()]),
            json!([])
        );
        let mut duplicate = entry.clone();
        duplicate["view"]["modifiers"][1]["text"] = json!(mods[0]);
        assert_eq!(
            tiers(&duplicate, &[mods[0].clone(), mods[0].clone()]),
            json!([])
        );
        entry["view"]["modifiers"][0]["tradeStatIds"] =
            json!(["explicit.stat_1234", "explicit.stat_5"]);
        assert_eq!(
            tiers(&entry, &mods),
            json!([{ "index":1, "rank":2, "kind":"suffix" }])
        );
        entry["view"]["modifiers"][1]["sourceTags"] = json!(["explicit"]);
        entry["view"]["modifiers"][1]["tier"] = Value::Null;
        assert_eq!(
            tiers(&entry, &mods),
            json!([{ "index":1, "statId":"explicit.stat_5678", "kind":"suffix" }])
        );
        entry["view"]["modifiers"][1]["sourceTags"] = json!(["crafted"]);
        assert_eq!(tiers(&entry, &mods), json!([]));
        entry["view"]["modifiers"][1]["tier"]["rank"] = json!(0);
        assert_eq!(tiers(&entry, &mods), json!([]));
    }

    #[test]
    fn explicit_tiers_survive_official_save_and_electron_replay() {
        let root = tempfile::tempdir().unwrap();
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let profile = Arc::new(Profile::new(root.path()));
        let repository = EquipmentRepository::new(
            root.path().join("equipment"),
            profile,
            repo,
            Default::default(),
        );
        let snapshot: ListingSnapshot = serde_json::from_value(json!({
            "id":"listing-id", "itemLeague":"Fixture", "name":"Test Ring", "baseType":"Gold Ring",
            "rarity":"Rare", "itemLevel":75, "implicitMods":[],
            "explicitMods":["+22 to maximum Life", "+20 to maximum Mana"], "price":null,
            "explicitTiers":[{"index":0,"rank":6,"kind":"prefix"}],
            "evidence":{"quality":null,"corrupted":false,"identified":true,"complete":true}
        }))
        .unwrap();
        let reference = ListingRef {
            position: Some(1),
            realm: "global".into(),
            query_id: "query-id".into(),
            listing_id: "listing-id".into(),
        };
        let source = Routes::new(Realm::Global, None)
            .result_url("Fixture", "query-id")
            .into();
        assert_eq!(
            repository.save_market_source(
                Realm::Global,
                "Fixture".into(),
                reference,
                source,
                snapshot
            ),
            Ok(true)
        );
        let detail = repository
            .favorite_detail(&json!({"realm":"global", "listingId":"listing-id"}))
            .unwrap();
        assert_eq!(
            detail["explicitTiers"],
            json!([{"index":0,"rank":6,"kind":"prefix"}])
        );
        let raw = detail["raw"].as_str().unwrap();
        let normalized = replay_canonical_item(raw, &repository.repo, &repository.runtime)
            .unwrap()
            .unwrap();
        let mut entry = json!({"fingerprint":fingerprint(raw), "item":{"format":"pob2-item","raw":raw},
            "view":normalized["view"]});
        let modifier = entry["view"]["modifiers"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|modifier| modifier["group"] == "explicit")
            .unwrap();
        modifier["tradeStatIds"] = json!(["explicit.stat_1234"]);
        modifier["tier"] = json!({"rank":6});
        modifier["affixKind"] = json!("prefix");
        let (item, imported) = repository.electron_item(&entry).unwrap().unwrap();
        assert_eq!(item.raw(), raw);
        assert_eq!(
            serde_json::to_value(imported.explicit_tiers).unwrap(),
            json!([{"index":0,"rank":6,"kind":"prefix"}])
        );
        entry["view"]["modifiers"][0]["text"] = json!("tampered");
        assert!(
            repository
                .electron_item(&entry)
                .unwrap()
                .unwrap()
                .1
                .explicit_tiers
                .is_empty()
        );
    }

    #[test]
    fn equipment_search_fields_are_bounded_and_keep_listing_realms_separate() {
        let dir = tempfile::tempdir().unwrap();
        let profile = Arc::new(Profile::new(dir.path()));
        let repo = EquipmentRepository::new(
            dir.path().join("equipment"),
            profile.clone(),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let listing = |realm, id, modifier| {
            serde_json::from_value::<MarketSource>(json!({
            "schemaVersion": 1, "kind": "market-favorite", "resolution": "unresolved", "realm": realm,
            "listingId": id, "queryId": "query", "leagueId": "Fixture", "sourceUrl": "https://example.invalid/",
            "capturedAtMs": 1, "snapshot": { "id": id, "itemLeague": "Fixture", "name": "Test Ring",
                "baseType": "Gold Ring", "rarity": "Rare", "implicitMods": [], "explicitMods": [modifier] },
        })).unwrap()
        };
        profile
            .update(|state| {
                state.market_favorites = vec![
                    listing("global", "shared", "+25 to maximum Mana"),
                    listing("cn", "shared", "+35 最大魔力"),
                    listing("cn", "cn-only", "+20 最大生命"),
                ];
                Ok(())
            })
            .unwrap();
        let path = dir.path().join("build-library.v1.json");
        let before = fs::read(&path).unwrap();
        let time = fs::metadata(&path).unwrap().modified().unwrap();
        let global = repo
            .search_fields(&json!({"root":"market", "realm":"global", "ids":["shared", "cn-only"]}))
            .unwrap();
        assert_eq!(
            global,
            vec![
                json!({"id":"shared", "raw":null, "modifiers":["+25 to maximum Mana"], "tags":[], "note":""})
            ]
        );
        let cn = repo
            .search_fields(&json!({"root":"market", "realm":"cn", "ids":["shared"]}))
            .unwrap();
        assert_eq!(cn[0]["modifiers"], json!(["+35 最大魔力"]));
        assert!(
            repo.search_fields(&json!({"root":"market", "ids":["shared"]}))
                .is_err()
        );
        assert!(
            repo.search_fields(&json!({"root":"build", "realm":"cn", "ids":["shared"]}))
                .is_err()
        );
        assert!(
            repo.search_fields(&json!({"root":"custom", "ids":vec!["shared"; 33]}))
                .is_err()
        );
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), time);
    }

    #[test]
    fn favorite_source_opens_only_a_saved_result_in_the_panes_realm() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let profile = Arc::new(Profile::new(root));
        let repository = EquipmentRepository::new(
            root.join("equipment"),
            profile.clone(),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let source = |realm, id, league, query| {
            serde_json::from_value::<MarketSource>(json!({
            "schemaVersion": 1, "kind": "market-favorite", "resolution": "unresolved", "realm": realm,
            "listingId": id, "queryId": query, "leagueId": league, "sourceUrl": "https://other.invalid/",
            "capturedAtMs": 1, "snapshot": {"id": id, "itemLeague": league, "name": "Test Ring", "baseType": "Amethyst Ring",
                "rarity": "Rare", "itemLevel": null, "implicitMods": [], "explicitMods": [], "price": null}
        })).unwrap()
        };
        profile
            .update(|state| {
                state.market_favorites = vec![
                    source("cn", "shared-listing", "Fixture + 国服", "china-saved"),
                    source(
                        "global",
                        "shared-listing",
                        "Fixture + 国际服",
                        "global-saved",
                    ),
                    source("cn", "invalid-reference", "Fixture + 国服", "not/a/search"),
                ];
                Ok(())
            })
            .unwrap();
        let profile_file = root.join("build-library.v1.json");
        let before = fs::read(&profile_file).unwrap();
        let stamp = fs::metadata(&profile_file).unwrap().modified().unwrap();
        let cn = Routes::new(Realm::Cn, Some(32123));
        let global = Routes::new(Realm::Global, None);
        let args = |realm, id| json!({"realm": realm, "listingId": id});
        let china_target = repository
            .favorite_source_url(&cn, &args("cn", "shared-listing"))
            .unwrap();
        assert_eq!(
            china_target.path(),
            "/cn/trade2/search/poe2/Fixture%20%2B%20%E5%9B%BD%E6%9C%8D/china-saved"
        );
        let global_target = repository
            .favorite_source_url(&global, &args("global", "shared-listing"))
            .unwrap();
        assert_eq!(
            global_target.as_str(),
            "https://www.pathofexile.com/trade2/search/poe2/Fixture%20%2B%20%E5%9B%BD%E9%99%85%E6%9C%8D/global-saved"
        );
        assert!(
            repository
                .favorite_source_url(&cn, &args("global", "shared-listing"))
                .is_none()
        );
        assert!(
            repository
                .favorite_source_url(&cn, &args("cn", "invalid-reference"))
                .is_none()
        );
        assert!(
            repository
                .favorite_source_url(&global, &args("global", "missing-listing"))
                .is_none()
        );
        let items = repository.favorite_library(Realm::Cn).unwrap().items;
        assert!(
            items
                .iter()
                .find(|item| item.listing_id == "shared-listing")
                .unwrap()
                .can_open_source
        );
        assert!(
            !items
                .iter()
                .find(|item| item.listing_id == "invalid-reference")
                .unwrap()
                .can_open_source
        );
        assert_eq!(fs::read(&profile_file).unwrap(), before);
        assert_eq!(
            fs::metadata(&profile_file).unwrap().modified().unwrap(),
            stamp
        );
    }

    #[test]
    fn market_archive_is_scoped_and_does_not_move_or_rewrite_favorites() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let profile = Arc::new(Profile::new(root));
        let repository = EquipmentRepository::new(
            root.join("equipment"),
            profile.clone(),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let id = "shared-listing";
        let source = |realm: Realm| {
            serde_json::from_value::<MarketSource>(json!({
            "schemaVersion":1, "kind":"market-favorite", "resolution":"unresolved", "realm":realm,
            "listingId":id, "queryId":"query", "leagueId":"Fixture", "capturedAtMs":1,
            "sourceUrl":Routes::new(realm, None).result_url("Fixture", "query").to_string(),
            "snapshot":{"id":id,"itemLeague":"Fixture","name":realm.profile(),"baseType":"Gold Ring","rarity":"Rare",
                "implicitMods":[],"explicitMods":[]},
        })).unwrap()
        };
        let legacy_path = repository.source_path(Realm::Cn, id);
        source(Realm::Cn).write(&legacy_path).unwrap();
        let legacy = fs::read(&legacy_path).unwrap();
        let legacy_time = fs::metadata(&legacy_path).unwrap().modified().unwrap();
        profile
            .update(|state| {
                state.market_favorites.push(source(Realm::Global));
                state.market_folders = serde_json::from_value(json!({
                    "cn":[{"id":"rings","name":"China rings","sortOrder":0}],
                    "global":[{"id":"rings","name":"Global rings","sortOrder":0}],
                }))
                .unwrap();
                set_market_folder(
                    &mut state.market_folder_memberships,
                    "cn",
                    id,
                    Some("rings"),
                );
                set_market_folder(
                    &mut state.market_folder_memberships,
                    "global",
                    id,
                    Some("rings"),
                );
                Ok(())
            })
            .unwrap();

        let file = root.join("build-library.v1.json");
        let before = fs::read(&file).unwrap();
        let mtime = || fs::metadata(&file).unwrap().modified().unwrap();
        let before_time = mtime();
        let archive = |realm, archived| json!({"realm":realm, "listingId":id, "archived":archived});
        for realm in ["cn", "global"] {
            let detail = repository
                .favorite_detail(&json!({"realm":realm,"listingId":id}))
                .unwrap();
            assert_eq!(detail["realm"], realm);
            assert_eq!(detail["listingId"], id);
            assert_eq!(detail["raw"], Value::Null);
            assert_eq!(detail["rarity"], "Rare");
            assert_eq!(detail["implicitMods"], json!([]));
        }
        assert!(
            repository
                .favorite_detail(&json!({"realm":"cn","listingId":"missing-item"}))
                .is_err()
        );
        let invalid = [
            archive("other", true),
            json!({"realm":"cn", "listingId":id, "archived":"true"}),
            json!({"realm":"cn", "listingId":"missing-item", "archived":true}),
        ];
        for args in invalid {
            assert!(repository.set_favorite_archived(&args).is_err());
        }
        repository
            .set_favorite_archived(&archive("cn", false))
            .unwrap();
        assert_eq!(fs::read(&file).unwrap(), before);
        assert_eq!(mtime(), before_time);
        let backup = || {
            serde_json::to_value(
                repository
                    .backup(&profile.read().unwrap())
                    .unwrap()
                    .unwrap(),
            )
            .unwrap()
        };
        let mut backup_expected = backup();
        assert_eq!(backup_expected["schemaVersion"], 8);

        assert_eq!(
            repository
                .set_favorite_archived(&archive("cn", true))
                .unwrap(),
            true
        );
        let mut expected: Value = serde_json::from_slice(&before).unwrap();
        expected["archivedMarketFavorites"] = json!({"cn":[id]});
        let saved = fs::read(&file).unwrap();
        let saved_time = mtime();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);
        backup_expected["schemaVersion"] = json!(9);
        backup_expected["archivedMarketFavorites"] = json!({"cn":[id]});
        assert_eq!(backup(), backup_expected);
        repository
            .set_favorite_archived(&archive("cn", true))
            .unwrap();
        assert_eq!(fs::read(&file).unwrap(), saved);
        assert_eq!(mtime(), saved_time);

        let reopened = EquipmentRepository::new(
            root.join("equipment"),
            Arc::new(Profile::new(root)),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let cn = reopened.favorite_library(Realm::Cn).unwrap();
        assert!(cn.items[0].archived);
        assert_eq!(cn.items[0].folder_id.as_deref(), Some("rings"));
        assert_eq!(reopened.saved_market_ids(Realm::Cn, &[id.into()]), [id]);
        assert!(!reopened.favorite_library(Realm::Global).unwrap().items[0].archived);
        reopened
            .set_favorite_archived(&archive("global", true))
            .unwrap();
        assert_eq!(
            reopened
                .set_favorite_archived(&archive("cn", false))
                .unwrap(),
            false
        );
        assert!(!reopened.favorite_library(Realm::Cn).unwrap().items[0].archived);
        assert!(reopened.favorite_library(Realm::Global).unwrap().items[0].archived);
        assert_eq!(fs::read(&legacy_path).unwrap(), legacy);
        assert_eq!(
            fs::metadata(&legacy_path).unwrap().modified().unwrap(),
            legacy_time
        );
        reopened
            .delete_favorite(&json!({"realm":"global", "listingId":id}))
            .unwrap();
        assert!(profile.read().unwrap().archived_market_favorites.is_empty());
    }

    #[test]
    fn deleting_a_favorite_removes_its_membership_and_suppresses_legacy_fallback() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let profile = Arc::new(Profile::new(root));
        let path = root.join("build-library.v1.json");
        let equipment = root.join("equipment");
        let repository = EquipmentRepository::new(
            equipment.clone(),
            profile.clone(),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let id = "shared-listing";
        let source = |realm: Realm| {
            serde_json::from_value::<MarketSource>(json!({
            "schemaVersion":1, "kind":"market-favorite", "resolution":"unresolved", "realm":realm,
            "listingId":id, "queryId":"query", "leagueId":"Fixture", "capturedAtMs":1,
            "sourceUrl":Routes::new(realm, None).result_url("Fixture", "query").to_string(),
            "snapshot":{"id":id,"itemLeague":"Fixture","name":realm.profile(),"baseType":"Gold Ring","rarity":"Rare",
                "implicitMods":[],"explicitMods":[]},
        })).unwrap()
        };
        let cn = source(Realm::Cn);
        let legacy = repository.source_path(Realm::Cn, id);
        cn.write(&legacy).unwrap();
        profile
            .update(|state| {
                state.market_favorites.push(source(Realm::Global));
                state.market_folders = serde_json::from_value(json!({
                    "cn":[{"id":"rings","name":"China rings","sortOrder":0}],
                    "global":[{"id":"rings","name":"Global rings","sortOrder":0}],
                }))
                .unwrap();
                set_market_folder(
                    &mut state.market_folder_memberships,
                    "cn",
                    id,
                    Some("rings"),
                );
                set_market_folder(
                    &mut state.market_folder_memberships,
                    "global",
                    id,
                    Some("rings"),
                );
                Ok(())
            })
            .unwrap();
        for (realm, tag) in [("cn", "China tag"), ("global", "Global tag")] {
            repository
                .save_favorite_tags(&json!({"realm":realm,"listingId":id,"tags":[tag]}))
                .unwrap();
            repository
                .save_favorite_note(&json!({"realm":realm,"listingId":id,"note":realm}))
                .unwrap();
        }
        let original = fs::read(&path).unwrap();
        let original_backup = repository
            .backup(&profile.read().unwrap())
            .unwrap()
            .unwrap();
        let delete = json!({"realm":"cn", "listingId":id});
        for invalid in [
            json!({"realm":"other", "listingId":id}),
            json!({"realm":"cn", "listingId":"other-listing"}),
        ] {
            assert!(repository.delete_favorite(&invalid).is_err());
        }
        assert_eq!(fs::read(&path).unwrap(), original);
        repository.delete_favorite(&delete).unwrap();
        assert!(!legacy.exists());
        let mut expected: Value = serde_json::from_slice(&original).unwrap();
        expected["marketFolderMemberships"]
            .as_object_mut()
            .unwrap()
            .remove("cn");
        expected["deletedLegacyMarketFavorites"] = json!({"cn":[id]});
        expected["marketFavoriteTags"] = json!({"global":{(id):["Global tag"]}});
        expected["marketFavoriteNotes"] = json!({"global":{(id):"global"}});
        let saved = fs::read(&path).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&saved).unwrap(), expected);

        // Simulate leftover legacy bytes after a crash or a blocked filesystem cleanup.
        cn.write(&legacy).unwrap();
        let reopened = EquipmentRepository::new(
            equipment,
            Arc::new(Profile::new(root)),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        assert!(
            reopened
                .favorite_library(Realm::Cn)
                .unwrap()
                .items
                .is_empty()
        );
        assert!(reopened.read_source(Realm::Cn, id).is_err());
        assert!(reopened.favorite_note(&delete).is_err());
        assert!(
            reopened
                .save_favorite_note(&json!({"realm":"cn","listingId":id,"note":"Orphan note"}))
                .is_err()
        );
        assert_eq!(
            reopened
                .favorite_note(&json!({"realm":"global","listingId":id}))
                .unwrap(),
            "global"
        );
        assert!(
            reopened
                .save_favorite_tags(&json!({"realm":"cn","listingId":id,"tags":["Orphan tag"]}))
                .is_err()
        );
        assert!(
            reopened
                .saved_market_ids(Realm::Cn, &[id.into()])
                .is_empty()
        );
        assert_eq!(
            reopened.favorite_library(Realm::Global).unwrap().items[0]
                .folder_id
                .as_deref(),
            Some("rings")
        );
        let mtime = fs::metadata(&path).unwrap().modified().unwrap();
        assert!(reopened.delete_favorite(&delete).is_err());
        assert_eq!(fs::read(&path).unwrap(), saved);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), mtime);
        let exported = reopened.backup(&profile.read().unwrap()).unwrap().unwrap();
        assert_eq!(exported.favorites.len(), 1);
        assert_eq!(exported.favorites[0].realm, "global");
        assert_eq!(exported.schema_version, 11);
        assert_eq!(
            json!(exported.market_favorite_notes),
            json!({"global":{(id):"global"}})
        );
        assert_eq!(
            json!(exported.market_favorite_tags),
            json!({"global":{(id):["Global tag"]}})
        );

        let listing = ListingRef {
            position: Some(1),
            realm: "cn".into(),
            query_id: cn.query_id.clone(),
            listing_id: id.into(),
        };
        reopened
            .save_market_source(
                Realm::Cn,
                cn.league_id.clone(),
                listing,
                cn.source_url.clone(),
                cn.snapshot.clone(),
            )
            .unwrap();
        let added = reopened
            .favorite_library(Realm::Cn)
            .unwrap()
            .items
            .pop()
            .unwrap();
        assert_eq!(added.listing_id, id);
        assert!(added.folder_id.is_none());
        assert!(added.tags.is_empty());
        reopened.delete_favorite(&delete).unwrap();
        assert!(!legacy.exists());

        let mut restored = reopened
            .prepare_restore(EquipmentRestore::Nsh(original_backup))
            .unwrap();
        profile
            .update(|state| reopened.merge_backup(state, &mut restored))
            .unwrap();
        assert_eq!(reopened.favorite_note(&delete).unwrap(), "cn");
        assert_eq!(
            reopened.favorite_library(Realm::Cn).unwrap().items[0]
                .folder_id
                .as_deref(),
            Some("rings")
        );
        reopened
            .delete_favorite(&json!({"realm":"global","listingId":id}))
            .unwrap();
        assert!(
            reopened
                .favorite_library(Realm::Global)
                .unwrap()
                .items
                .is_empty()
        );
        assert_eq!(
            reopened.favorite_library(Realm::Cn).unwrap().items[0].listing_id,
            id
        );
        assert_eq!(
            reopened.favorite_library(Realm::Cn).unwrap().items[0].tags,
            ["China tag"]
        );
    }

    #[test]
    fn market_folder_backup_keeps_local_folders_and_memberships_on_conflict() {
        let root = tempfile::tempdir().unwrap();
        let profile = Arc::new(Profile::new(root.path()));
        let repo = EquipmentRepository::new(
            root.path().join("equipment"),
            profile.clone(),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let source = |realm: Realm, name| {
            json!({
                "schemaVersion":1, "kind":"market-favorite", "resolution":"unresolved", "realm":realm,
                "listingId":"shared-id", "queryId":"query", "leagueId":"Fixture",
                "sourceUrl":Routes::new(realm, None).result_url("Fixture", "query").to_string(), "capturedAtMs":1,
                "snapshot":{"id":"shared-id","itemLeague":"Fixture","name":name,"baseType":"Gold Ring","rarity":"Rare",
                    "implicitMods":[],"explicitMods":[]},
            })
        };
        let folder = |id, name, rank| json!({"id":id, "name":name, "sortOrder":rank});
        let local_folders = json!([
            folder("shared", "Local name", 0),
            folder("local-only", "Local destination", 1)
        ]);
        profile
            .update(|state| {
                state.market_folders =
                    serde_json::from_value(json!({"global":local_folders})).unwrap();
                Ok(())
            })
            .unwrap();
        let folders_only =
            serde_json::to_value(repo.backup(&profile.read().unwrap()).unwrap()).unwrap();
        assert_eq!(folders_only["schemaVersion"], 8);
        assert_eq!(folders_only["favorites"], json!([]));
        assert!(
            repo.prepare_restore(serde_json::from_value(folders_only).unwrap())
                .is_ok()
        );

        profile
            .update(|state| {
                state
                    .market_favorites
                    .push(serde_json::from_value(source(Realm::Global, "Local item")).unwrap());
                set_market_folder(
                    &mut state.market_folder_memberships,
                    "global",
                    "shared-id",
                    Some("local-only"),
                );
                Ok(())
            })
            .unwrap();
        let payload = json!({
            "format":FULL_BACKUP_FORMAT, "schemaVersion":8,
            "favorites":[source(Realm::Global, "Incoming Global"), source(Realm::Cn, "Incoming China")],
            "marketFolders":{"global":[folder("shared", "Incoming name", 0)],"cn":[folder("shared", "China folder", 0)]},
            "marketFolderMemberships":{"global":{"shared-id":"shared"},"cn":{"shared-id":"shared"}},
        });
        let mut older = payload.clone();
        older["schemaVersion"] = json!(7);
        assert!(
            repo.prepare_restore(serde_json::from_value(older).unwrap())
                .is_err()
        );
        let import = || {
            let mut backup = repo
                .prepare_restore(serde_json::from_value(payload.clone()).unwrap())
                .unwrap();
            profile
                .update(|state| repo.merge_backup(state, &mut backup))
                .unwrap()
        };
        let (added, folders) = import();
        assert_eq!((added, folders.added, folders.kept), (1, 1, 1));
        let global = repo.favorite_library(Realm::Global).unwrap();
        assert_eq!(global.items[0].name, "Local item");
        assert_eq!(global.items[0].folder_id.as_deref(), Some("local-only"));
        assert_eq!(json!(global.folders), local_folders);
        let cn = repo.favorite_library(Realm::Cn).unwrap();
        assert_eq!(cn.items[0].folder_id.as_deref(), Some("shared"));
        assert_eq!(json!(cn.folders), payload["marketFolders"]["cn"]);

        let path = root.path().join("build-library.v1.json");
        let before = fs::read(&path).unwrap();
        let mtime = fs::metadata(&path).unwrap().modified().unwrap();
        let (added, folders) = import();
        assert_eq!((added, folders.added, folders.kept), (0, 0, 2));
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), mtime);
    }

    #[test]
    fn archive_backup_import_validates_its_realm_and_keeps_local_status_on_conflict() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let profile = Arc::new(Profile::new(root));
        let repository = EquipmentRepository::new(
            root.join("equipment"),
            profile.clone(),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let id = "fixture-id";
        let payload = json!({"format":FULL_BACKUP_FORMAT,"schemaVersion":9,
            "favorites":[{"schemaVersion":1,"kind":"market-favorite","resolution":"unresolved","realm":"cn",
                "listingId":id,"queryId":"query","leagueId":"Fixture","capturedAtMs":1,
                "sourceUrl":Routes::new(Realm::Cn, None).result_url("Fixture", "query").to_string(),
                "snapshot":{"id":id,"itemLeague":"Fixture","name":"Fixture ring","baseType":"Gold Ring","rarity":"Rare",
                    "itemLevel":null,"implicitMods":[],"explicitMods":[],"price":null}}], "archivedMarketFavorites":{"cn":[id]}});
        let prepare = |value| repository.prepare_restore(serde_json::from_value(value).unwrap());
        let mut wrong_realm = payload.clone();
        wrong_realm["archivedMarketFavorites"] = json!({"global":[id]});
        assert!(prepare(wrong_realm).is_err());
        let mut wrong_version = payload.clone();
        wrong_version["schemaVersion"] = json!(8);
        assert!(prepare(wrong_version).is_err());

        let restore = || {
            let mut prepared = prepare(payload.clone()).unwrap();
            profile
                .update(|state| repository.merge_backup(state, &mut prepared))
                .unwrap()
                .0
        };
        assert_eq!(restore(), 1);
        assert!(repository.favorite_library(Realm::Cn).unwrap().items[0].archived);
        assert_eq!(
            serde_json::to_value(
                repository
                    .backup(&profile.read().unwrap())
                    .unwrap()
                    .unwrap()
            )
            .unwrap(),
            payload
        );

        repository
            .set_favorite_archived(&json!({"realm":"cn","listingId":id,"archived":false}))
            .unwrap();
        let path = root.join("build-library.v1.json");
        let before = fs::read(&path).unwrap();
        let mtime = fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(restore(), 0);
        assert!(!repository.favorite_library(Realm::Cn).unwrap().items[0].archived);
        assert_eq!(fs::read(&path).unwrap(), before);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), mtime);
        assert_eq!(
            repository
                .backup(&profile.read().unwrap())
                .unwrap()
                .unwrap()
                .schema_version,
            1
        );
    }

    #[test]
    fn favorite_moves_are_atomic_and_scoped_by_source_and_destination_realm() {
        let root = tempfile::tempdir().unwrap();
        let profile = Arc::new(Profile::new(root.path()));
        let path = root.path().join("build-library.v1.json");
        let repository = EquipmentRepository::new(
            root.path().join("equipment"),
            profile.clone(),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let source = |realm: Realm, id| {
            serde_json::from_value::<MarketSource>(json!({
            "schemaVersion":1, "kind":"market-favorite", "resolution":"unresolved", "realm":realm,
            "listingId":id, "queryId":"query", "leagueId":"Fixture", "sourceUrl":"https://example.test/", "capturedAtMs":1,
            "snapshot":{"id":id,"itemLeague":"Fixture","name":"Fixture ring","baseType":"Gold Ring","rarity":"Rare",
                "implicitMods":[],"explicitMods":[]},
        })).unwrap()
        };
        let legacy_path = repository.source_path(Realm::Global, "shared-id");
        source(Realm::Global, "shared-id")
            .write(&legacy_path)
            .unwrap();
        let legacy = fs::read(&legacy_path).unwrap();
        profile.update(|state| {
            state.market_favorites = vec![source(Realm::Cn, "shared-id"), source(Realm::Cn, "cn-only-item")];
            state.market_folders = serde_json::from_value(json!({
                "cn":[{"id":"shared","name":"China","sortOrder":0},{"id":"cn-only","name":"China only","sortOrder":1}],
                "global":[{"id":"shared","name":"Global","sortOrder":0}],
            })).unwrap();
            Ok(())
        }).unwrap();
        let original = fs::read(&path).unwrap();
        let request = |id, realm, target_realm, folder_id: Value| {
            json!({
                "listingId":id, "realm":realm, "target":{"realm":target_realm,"folderId":folder_id},
            })
        };
        let mtime = || fs::metadata(&path).unwrap().modified().unwrap();
        let original_mtime = mtime();
        for args in [
            request("shared-id", "global", "cn", json!("shared")),
            request("shared-id", "global", "cn", Value::Null),
            request("shared-id", "global", "global", json!("cn-only")),
            request("cn-only-item", "global", "global", json!("shared")),
            json!({"listingId":"shared-id","realm":"global","target":{"realm":"global"}}),
        ] {
            assert!(repository.move_favorite(&args).is_err(), "{args}");
        }
        assert_eq!(fs::read(&path).unwrap(), original);
        assert_eq!(mtime(), original_mtime);

        let change = request("shared-id", "global", "global", json!("shared"));
        assert_eq!(repository.move_favorite(&change).unwrap(), "shared");
        assert_eq!(
            repository.favorite_library(Realm::Global).unwrap().items[0]
                .folder_id
                .as_deref(),
            Some("shared")
        );
        assert!(
            repository
                .favorite_library(Realm::Cn)
                .unwrap()
                .items
                .iter()
                .all(|item| item.folder_id.is_none())
        );
        let saved = fs::read(&path).unwrap();
        let saved_mtime = mtime();
        repository.move_favorite(&change).unwrap();
        assert_eq!(fs::read(&path).unwrap(), saved);
        assert_eq!(mtime(), saved_mtime);

        repository
            .move_favorite(&request("shared-id", "cn", "cn", json!("cn-only")))
            .unwrap();
        let root_move = request("shared-id", "global", "global", Value::Null);
        assert_eq!(repository.move_favorite(&root_move).unwrap(), Value::Null);
        let mut expected: Value = serde_json::from_slice(&original).unwrap();
        expected["marketFolderMemberships"] = json!({"cn":{"shared-id":"cn-only"}});
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&path).unwrap()).unwrap(),
            expected
        );
        assert_eq!(fs::read(&legacy_path).unwrap(), legacy);
    }

    #[test]
    fn favorite_write_rejects_foreign_realm_and_mismatched_fetch_id() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("profile");
        let equipment = root.path().join("equipment");
        let repository = EquipmentRepository::new(
            equipment.clone(),
            Arc::new(Profile::new(&data)),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let league = "Fixture";
        let reference = |realm: Realm| ListingRef {
            position: Some(1),
            realm: realm.profile().into(),
            query_id: "query-id".into(),
            listing_id: "listing-id".into(),
        };
        let snapshot = |id: &str| {
            serde_json::from_value::<ListingSnapshot>(json!({
            "id": id, "itemLeague": league, "name":"Offline ring", "baseType":"Gold Ring", "rarity":"Rare",
            "itemLevel":null, "implicitMods":[], "explicitMods":[], "price":null
        })).unwrap()
        };
        for (realm, foreign) in [(Realm::Cn, Realm::Global), (Realm::Global, Realm::Cn)] {
            let source: String = Routes::new(realm, None)
                .result_url(league, "query-id")
                .into();
            assert_eq!(
                repository.save_market_source(
                    realm,
                    league.into(),
                    reference(foreign),
                    source.clone(),
                    snapshot("listing-id")
                ),
                Err("favorite-fetch-failed")
            );
            assert_eq!(
                repository.save_market_source(
                    realm,
                    league.into(),
                    reference(realm),
                    source,
                    snapshot("other-id")
                ),
                Err("favorite-fetch-failed")
            );
        }
        assert!(!equipment.exists());
        assert!(!data.exists());
        for realm in [Realm::Cn, Realm::Global] {
            let source = Routes::new(realm, None)
                .result_url(league, "query-id")
                .into();
            assert_eq!(
                repository.save_market_source(
                    realm,
                    league.into(),
                    reference(realm),
                    source,
                    snapshot("listing-id")
                ),
                Ok(false)
            );
        }
        let reopened = EquipmentRepository::new(
            equipment,
            Arc::new(Profile::new(&data)),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        for realm in [Realm::Cn, Realm::Global] {
            let items = reopened.favorite_library(realm).unwrap().items;
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].listing_id, "listing-id");
        }
    }

    #[test]
    fn foil_favorite_round_trips_as_relic_and_rejects_a_version_change() {
        let root = tempfile::tempdir().unwrap();
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let profile = Arc::new(Profile::new(root.path()));
        let equipment = root.path().join("equipment");
        let repository = EquipmentRepository::new(
            equipment.clone(),
            profile.clone(),
            repo.clone(),
            Default::default(),
        );
        let league = "Foil Test";
        let id = "shared-foil-listing";
        let unsupported_id = "unsupported-foil-listing";
        let snapshot = |realm: Realm| {
            let mut snapshot = json!({
                "id": id, "itemLeague": league, "name": "The Everlasting Gaze", "baseType": "Azure Amulet", "rarity": "Foil Unique",
                "itemLevel": 75, "implicitMods": ["26% increased Mana Regeneration Rate"],
                "explicitMods": ["+52 to maximum Mana", "50% increased Mana Regeneration Rate", "Gain 5% of maximum Mana as Extra maximum Energy Shield"],
                "price": null, "evidence": {"quality": null, "corrupted": true, "identified": true, "complete": true},
                "foil": {"frameTypeId": "Unique", "foilVariation": 0},
            });
            if realm == Realm::Cn {
                snapshot["name"] = json!("永恒凝望");
                snapshot["baseType"] = json!("碧蓝项链");
                snapshot["implicitMods"] = json!(["魔力再生率提高 27%"]);
                snapshot["explicitMods"] = json!([
                    "+58 魔力上限",
                    "魔力再生率提高 50%",
                    "获得等同魔力上限 6% 的额外能量护盾"
                ]);
                snapshot["foil"] = json!({"frameType": 10, "isRelic": true});
            }
            snapshot
        };
        let save = |realm: Realm, listing_id: &str, snapshot| {
            repository.save_market_source(
                realm,
                league.into(),
                ListingRef {
                    position: Some(1),
                    realm: realm.profile().into(),
                    query_id: "foil-query".into(),
                    listing_id: listing_id.into(),
                },
                Routes::new(realm, None)
                    .result_url(league, "foil-query")
                    .into(),
                serde_json::from_value(snapshot).unwrap(),
            )
        };
        for realm in [Realm::Global, Realm::Cn] {
            let original = snapshot(realm);
            assert_eq!(save(realm, id, original.clone()), Ok(true));
            let path = repository.source_path(realm, id);
            let bytes = fs::read(&path).unwrap();
            let saved: Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(saved["snapshot"], original);
            let raw = saved["item"]["raw"].as_str().unwrap();
            assert!(raw.starts_with("Rarity: RELIC\nThe Everlasting Gaze\nAzure Amulet\n"));
            assert!(raw.contains(if realm == Realm::Cn {
                "+58 to maximum Mana"
            } else {
                "+52 to maximum Mana"
            }));
            assert!(raw.ends_with("\nCorrupted"));
            let mut ordinary = original.clone();
            ordinary["rarity"] = json!("Unique");
            ordinary.as_object_mut().unwrap().remove("foil");
            assert_eq!(save(realm, id, ordinary), Err("favorite-fetch-failed"));
            assert_eq!(fs::read(path).unwrap(), bytes);

            let mut unsupported = original;
            unsupported["id"] = json!(unsupported_id);
            unsupported["explicitMods"][0] = json!("未收录且不可无损转换的词缀");
            assert_eq!(save(realm, unsupported_id, unsupported), Ok(false));
        }

        let reopened = EquipmentRepository::new(equipment, profile, repo, Default::default());
        let state = reopened.profile.read().unwrap();
        let backup = reopened.backup(&state).unwrap().unwrap();
        let restored = reopened
            .prepare_restore(EquipmentRestore::Nsh(backup))
            .unwrap();
        assert_eq!(restored.favorites.len(), 4);
        for realm in [Realm::Global, Realm::Cn] {
            let draft = reopened.price_draft(realm, id).unwrap();
            assert!(draft.text.starts_with("Rarity: RELIC\n"));
            assert!(reopened.price_draft(realm, unsupported_id).is_none());
        }
    }

    #[test]
    fn localized_favorite_uses_only_unambiguous_pob_translations() {
        let snapshot = |name: &str, base: &str, rarity: &str, explicit: Value| -> ListingSnapshot {
            serde_json::from_value(json!({
                "id":"localized", "itemLeague":"Fixture", "name":name, "baseType":base,
                "rarity":rarity, "itemLevel":75, "implicitMods":[], "explicitMods":explicit,
                "price":null, "evidence":{"quality":null,"corrupted":false,"identified":true,"complete":true}
            })).unwrap()
        };
        let unique = snapshot("永恒凝望", "碧蓝项链", "Unique", json!(["+58 魔力上限"]));
        let item = unique.item_input().unwrap();
        let raw = item.raw().unwrap();
        assert!(raw.starts_with("Rarity: UNIQUE\nThe Everlasting Gaze\nAzure Amulet\n"));
        assert!(raw.contains("+58 to maximum Mana"));
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        assert!(item.normalize(&raw, &repo, &Default::default()).is_some());

        let rare = snapshot("Rare Ring", "Gold Ring", "Rare", json!(["+58 魔力上限"]));
        assert!(
            rare.item_input()
                .unwrap()
                .raw()
                .unwrap()
                .contains("+58 to maximum Mana")
        );
        let unknown = snapshot(
            "永恒凝望",
            "碧蓝项链",
            "Unique",
            json!(["未收录且不可无损转换的词缀"]),
        );
        assert!(unknown.item_input().is_none());
        let wrong_base = snapshot("永恒凝望", "Gold Ring", "Unique", json!(["+58 魔力上限"]));
        assert!(wrong_base.item_input().is_none());
    }

    #[test]
    fn favorite_price_draft_accepts_only_canonical_items_owned_by_the_realm() {
        let root = tempfile::tempdir().unwrap();
        let repository = EquipmentRepository::new(
            root.path().into(),
            Arc::new(Profile::new(root.path())),
            PathBuf::new(),
            Arc::new(Mutex::new(None)),
        );
        let raw = "Rarity: RARE\nTest Ring\nAmethyst Ring\nImplicits: 0\n+20 to maximum Mana";
        let id = "shared-listing";
        let mut source: MarketSource = serde_json::from_value(json!({
            "schemaVersion":1, "kind":"market-favorite", "resolution":"normalized", "realm":"global",
            "listingId":id, "queryId":"search", "leagueId":"Fixture + 赛季", "sourceUrl":"https://www.pathofexile.com/trade2", "capturedAtMs":1,
            "snapshot":{"id":id, "itemLeague":"Fixture + 赛季", "name":"Test Ring", "baseType":"Amethyst Ring", "rarity":"Rare",
                "itemLevel":null, "implicitMods":[], "explicitMods":[], "price":null},
            "item":{"format":"pob2-item", "raw":raw, "fingerprint":format!("{:x}", Sha256::digest(raw.as_bytes())),
                "pobVersion":"0.23.0", "gameDataVersion":"0_5"}
        })).unwrap();
        source
            .write(&repository.source_path(Realm::Global, id))
            .unwrap();
        source
            .write(&repository.source_path(Realm::Cn, id))
            .unwrap();
        let draft = repository.price_draft(Realm::Global, id).unwrap();
        assert_eq!(
            (draft.realm, draft.league.as_str(), draft.text.as_str()),
            ("global", "Fixture + 赛季", raw)
        );
        assert!(repository.price_draft(Realm::Cn, id).is_none());
        source.realm = "cn".into();
        source.resolution = "unresolved".into();
        source.item = None;
        source
            .write(&repository.source_path(Realm::Cn, id))
            .unwrap();
        assert!(repository.price_draft(Realm::Cn, id).is_none());
    }
}
