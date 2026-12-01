//! Preview equipment repository for verified market sources and their canonical PoB items.
use crate::{
    LuaRuntime,
    library::{self, Profile, ProfileState},
    market_item::{CanonicalItem, ItemEvidence, ItemInput},
    market_realm::Realm,
    market_search::{Routes, page_expression, valid_id, valid_league},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

pub const LISTING_REFS: &str = include_str!("market_listing_refs.js");

pub fn listing_expression(input: &serde_json::Value) -> String {
    let script = format!(
        "((input, request) => {}(input, request, {}()))",
        include_str!("market_favorites.js").trim_end(),
        LISTING_REFS.trim_end()
    );
    page_expression(&script, input)
}

const MAX_FILE_BYTES: u64 = 512_000;
const MAX_BACKUP_FAVORITES: usize = 5000;
const BACKUP_FORMAT: &str = "superpoe-nsh-market-favorites";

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

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Price {
    amount: f64,
    currency: String,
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
    price: Option<Price>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    evidence: Option<ItemEvidence>,
}

impl ListingSnapshot {
    fn item_input(&self) -> Option<ItemInput<'_>> {
        Some(ItemInput {
            name: &self.name,
            base: &self.base_type,
            rarity: &self.rarity,
            item_level: self.item_level,
            implicit: &self.implicit_mods,
            explicit: &self.explicit_mods,
            evidence: self.evidence.as_ref()?,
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
            && self.price.as_ref().is_none_or(|price| {
                price.amount.is_finite() && price.amount >= 0.0 && safe(&price.currency)
            })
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
            ("normalized", Some(item)) => item.valid(),
            _ => false,
        };
        self.schema_version == 1
            && self.kind == "market-favorite"
            && item_valid
            && self.realm == realm.profile()
            && valid_id(&self.listing_id, 160)
            && self.snapshot.valid(&self.listing_id, &self.league_id)
    }

    fn backup_url(&self) -> Result<String, String> {
        let realm = match self.realm.as_str() {
            "cn" => Realm::Cn,
            "global" => Realm::Global,
            _ => return Err("Invalid equipment backup realm".into()),
        };
        if !self.valid_in(realm)
            || !valid_league(&self.league_id)
            || !valid_id(&self.query_id, 8192)
        {
            return Err("Invalid equipment backup source".into());
        }
        Ok(Routes::new(realm, None)
            .result_url(&self.league_id, &self.query_id)
            .into())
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
                    || MarketSource::read(&self.source_path(realm, id), realm).is_ok(),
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
        let record = self
            .profile
            .read()
            .map_err(|_| ())?
            .market_favorites
            .into_iter()
            .find(|source| source.realm == realm.profile() && source.listing_id == id);
        match record {
            Some(record) if record.valid_in(realm) => Ok(record),
            Some(_) => Err(()),
            None => MarketSource::read(&self.source_path(realm, id), realm),
        }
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
                let existing = state
                    .market_favorites
                    .iter_mut()
                    .find(|item| item.realm == source.realm && item.listing_id == source.listing_id)
                    .ok_or("Restored favorite no longer exists")?;
                *existing = source.clone();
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
        let previous = self
            .profile
            .read()
            .map_err(|_| "favorite-write-failed")?
            .market_favorites
            .into_iter()
            .find(|source| {
                source.realm == realm.profile() && source.listing_id == listing.listing_id
            });
        let in_profile = previous.is_some();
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
        Ok((!favorites.is_empty()).then_some(EquipmentBackup {
            format: BACKUP_FORMAT.into(),
            schema_version: 1,
            favorites,
        }))
    }

    pub fn validate_backup(&self, backup: EquipmentBackup) -> Result<Vec<MarketSource>, String> {
        if backup.format != BACKUP_FORMAT
            || backup.schema_version != 1
            || backup.favorites.len() > MAX_BACKUP_FAVORITES
        {
            return Err("Unsupported equipment backup".into());
        }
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
        Ok(backup.favorites)
    }

    pub fn merge_backup(
        &self,
        state: &mut ProfileState,
        incoming: Vec<MarketSource>,
    ) -> Result<usize, String> {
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
        for source in incoming {
            if keys.insert((source.realm.clone(), source.listing_id.clone())) {
                state.market_favorites.push(source);
            }
        }
        if keys.len() > MAX_BACKUP_FAVORITES {
            return Err("The merged equipment library exceeds the supported size".into());
        }
        Ok(state.market_favorites.len() - count)
    }

    pub fn list_market_sources(&self, realm: Realm) -> Result<Vec<FavoriteSummary>, ()> {
        let mut sources = self.sources(&self.profile.read().map_err(|_| ())?, realm)?;
        sources.sort_unstable_by(|left, right| {
            right
                .captured_at_ms
                .cmp(&left.captured_at_ms)
                .then_with(|| left.listing_id.cmp(&right.listing_id))
        });
        Ok(sources
            .into_iter()
            .map(|source| FavoriteSummary {
                listing_id: source.listing_id,
                name: source.snapshot.name,
                base_type: source.snapshot.base_type,
                price: source.snapshot.price,
                normalized: source.item.is_some(),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
            let items = reopened.list_market_sources(realm).unwrap();
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].listing_id, "listing-id");
        }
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
