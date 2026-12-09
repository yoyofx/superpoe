//! Bounded, verified Live batch references, isolated by realm and target.
use crate::{
    library,
    market_realm::{Realm, valid_id, valid_league},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_BATCHES: usize = 16;
// One burst can hold 100 listing IDs and five result tokens with up to 100 rows each.
const MAX_BATCH_LISTINGS: usize = 600;
const MAX_FILE_BYTES: u64 = 1_600_000;
const MAX_OPPORTUNITIES: usize = 30;
pub(crate) const HISTORY_AGE_MS: u64 = 24 * 60 * 60 * 1_000;

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Listing {
    pub id: String,
    name: String,
    amount: f64,
    currency: String,
}

impl Listing {
    pub fn valid(&self) -> bool {
        valid_id(&self.id, 128)
            && valid_id(&self.currency, 32)
            && self.amount.is_finite()
            && self.amount > 0.0
            && !self.name.trim().is_empty()
            && self.name.encode_utf16().count() <= 160
            && !self.name.chars().any(char::is_control)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveListing<'a> {
    #[serde(flatten)]
    pub listing: &'a Listing,
    pub batch_id: Option<&'a str>,
    pub detected_at: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchUpdate {
    pub receipt: u32,
    pub sequence: u32,
    query_id: String,
    pub listing_ids: Vec<String>,
    listings: Vec<Listing>,
}

impl BatchUpdate {
    pub fn valid(&self) -> bool {
        self.sequence > 0
            && valid_id(&self.query_id, 8192)
            && valid_listings(&self.listing_ids, 100)
            && self.listings.len() == self.listing_ids.len().min(MAX_OPPORTUNITIES)
            && self
                .listing_ids
                .iter()
                .rev()
                .zip(self.listings.iter().rev())
                .all(|(id, listing)| id == &listing.id && listing.valid())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Batch {
    id: String,
    sequence: u32,
    detected_at: u64,
    listing_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    query_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    league: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    opportunities: Vec<VerifiedOpportunity>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VerifiedOpportunity {
    verified_at: u64,
    listing: Listing,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    visit: Option<VisitState>,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum VisitState {
    Pending,
    Sent,
    Unavailable,
}

fn opportunity_id(batch_id: &str, listing_id: &str) -> String {
    format!("{:x}", Sha256::digest(format!("{batch_id}:{listing_id}")))
}

#[derive(PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpportunitySummary {
    id: String,
    batch_id: String,
    sequence: u32,
    detected_at: u64,
    verified_at: u64,
    listing: Listing,
    can_visit: bool,
    visit: Option<VisitState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    league: Option<String>,
}

pub struct VisitReference {
    pub query: String,
    pub listing: String,
    pub league: Option<String>,
}

#[derive(Default, PartialEq)]
pub struct BatchArchive {
    pub batches: Vec<BatchSummary>,
    pub opportunities: Vec<OpportunitySummary>,
}

impl BatchArchive {
    pub fn batch_for_listing(&self, run_id: &str, listing_id: &str) -> Option<(&str, u64)> {
        self.opportunities
            .iter()
            .find(|entry| {
                entry.listing.id == listing_id
                    && entry
                        .batch_id
                        .strip_prefix(run_id)
                        .is_some_and(|suffix| suffix.starts_with('-'))
            })
            .map(|entry| (entry.batch_id.as_str(), entry.detected_at))
    }
}

#[derive(PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSummary {
    id: String,
    sequence: u32,
    detected_at: u64,
    listing_count: usize,
}

fn valid_timestamp(time: u64) -> bool {
    (1..=8_640_000_000_000_000).contains(&time)
}

fn valid_listings(ids: &[String], limit: usize) -> bool {
    let mut seen = HashSet::new();
    !ids.is_empty()
        && ids.len() <= limit
        && ids.iter().all(|id| valid_id(id, 128) && seen.insert(id))
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BatchFile {
    schema_version: u8,
    realm: Realm,
    target_id: String,
    batches: Vec<Batch>,
}

impl BatchFile {
    fn archive(&self, now: u64) -> BatchArchive {
        let cutoff = now.saturating_sub(HISTORY_AGE_MS);
        let batches = self
            .batches
            .iter()
            .rev()
            .take(5)
            .map(|batch| BatchSummary {
                id: batch.id.clone(),
                sequence: batch.sequence,
                detected_at: batch.detected_at,
                listing_count: batch.listing_ids.len(),
            })
            .collect();
        let opportunities = self
            .batches
            .iter()
            .rev()
            .flat_map(|batch| {
                batch
                    .opportunities
                    .iter()
                    .rev()
                    .filter(move |entry| entry.verified_at >= cutoff)
                    .map(move |entry| OpportunitySummary {
                        id: opportunity_id(&batch.id, &entry.listing.id),
                        batch_id: batch.id.clone(),
                        sequence: batch.sequence,
                        detected_at: batch.detected_at,
                        verified_at: entry.verified_at,
                        listing: entry.listing.clone(),
                        can_visit: batch.query_id.is_some() && entry.visit.is_none(),
                        visit: entry.visit,
                        league: batch.league.clone(),
                    })
            })
            .collect();
        BatchArchive {
            batches,
            opportunities,
        }
    }

    fn trim_opportunities(&mut self, now: u64) {
        let cutoff = now.saturating_sub(HISTORY_AGE_MS);
        let mut remaining = MAX_OPPORTUNITIES;
        for batch in self.batches.iter_mut().rev() {
            batch
                .opportunities
                .retain(|entry| entry.verified_at >= cutoff);
            let keep = remaining.min(batch.opportunities.len());
            batch
                .opportunities
                .drain(..batch.opportunities.len() - keep);
            remaining -= keep;
        }
    }
}

pub(crate) fn now_ms() -> Result<u64, ()> {
    u64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ())?
            .as_millis(),
    )
    .map_err(|_| ())
}

pub struct LiveBatchStore {
    root: PathBuf,
    writer: Mutex<()>,
}

impl LiveBatchStore {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            writer: Mutex::new(()),
        }
    }

    fn path(&self, realm: Realm, target_id: &str) -> Result<PathBuf, ()> {
        if target_id.len() != 64 || !target_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(());
        }
        Ok(self
            .root
            .join(realm.profile())
            .join(format!("{target_id}.json")))
    }

    fn read(&self, realm: Realm, target_id: &str) -> Result<BatchFile, ()> {
        let path = self.path(realm, target_id)?;
        if !path.try_exists().map_err(|_| ())? {
            return Ok(BatchFile {
                schema_version: 1,
                realm,
                target_id: target_id.into(),
                batches: Vec::new(),
            });
        }
        let file: BatchFile =
            serde_json::from_str(&library::read_text(&path, MAX_FILE_BYTES).map_err(|_| ())?)
                .map_err(|_| ())?;
        let mut seen = HashSet::new();
        if file.schema_version != 1
            || file.realm != realm
            || file.target_id != target_id
            || file.batches.len() > MAX_BATCHES
            || file
                .batches
                .iter()
                .map(|batch| batch.opportunities.len())
                .sum::<usize>()
                > MAX_OPPORTUNITIES
            || !file.batches.iter().all(|batch| {
                let mut opportunity_ids = HashSet::new();
                batch.sequence > 0
                    && valid_timestamp(batch.detected_at)
                    && valid_id(&batch.id, 48)
                    && seen.insert(&batch.id)
                    && valid_listings(&batch.listing_ids, MAX_BATCH_LISTINGS)
                    && batch
                        .query_id
                        .as_deref()
                        .is_none_or(|id| valid_id(id, 8192))
                    && batch.league.as_deref().is_none_or(valid_league)
                    && batch.opportunities.iter().all(|entry| {
                        valid_timestamp(entry.verified_at)
                            && entry.listing.valid()
                            && batch.listing_ids.contains(&entry.listing.id)
                            && opportunity_ids.insert(&entry.listing.id)
                    })
            })
        {
            return Err(());
        }
        Ok(file)
    }

    pub fn archive(&self, realm: Realm, target_id: &str) -> Result<BatchArchive, ()> {
        Ok(self.read(realm, target_id)?.archive(now_ms()?))
    }

    pub fn record(
        &self,
        realm: Realm,
        target_id: &str,
        run_id: &str,
        league: &str,
        update: BatchUpdate,
    ) -> Result<BatchArchive, ()> {
        if !update.valid() || !valid_league(league) {
            return Err(());
        }
        let _guard = self.writer.lock().map_err(|_| ())?;
        let mut file = self.read(realm, target_id)?;
        let now = now_ms()?;
        let id = format!("{run_id}-{}", update.sequence);
        if let Some(batch) = file.batches.iter_mut().find(|batch| batch.id == id) {
            if batch.query_id.as_deref() != Some(update.query_id.as_str())
                || batch.league.as_deref() != Some(league)
            {
                return Err(());
            }
            let seen: HashSet<_> = batch.listing_ids.iter().collect();
            let added: Vec<_> = update
                .listing_ids
                .into_iter()
                .filter(|listing_id| !seen.contains(listing_id))
                .collect();
            if added.is_empty() {
                return Ok(file.archive(now));
            }
            if batch.listing_ids.len() + added.len() > MAX_BATCH_LISTINGS {
                return Err(());
            }
            batch.opportunities.extend(
                update
                    .listings
                    .into_iter()
                    .filter(|listing| added.contains(&listing.id))
                    .map(|listing| VerifiedOpportunity {
                        verified_at: now,
                        listing,
                        visit: None,
                    }),
            );
            batch.listing_ids.extend(added);
        } else {
            if file.batches.len() == MAX_BATCHES {
                file.batches.remove(0);
            }
            file.batches.push(Batch {
                id,
                sequence: update.sequence,
                detected_at: now,
                listing_ids: update.listing_ids,
                query_id: Some(update.query_id),
                league: Some(league.into()),
                opportunities: update
                    .listings
                    .into_iter()
                    .map(|listing| VerifiedOpportunity {
                        verified_at: now,
                        listing,
                        visit: None,
                    })
                    .collect(),
            });
        }
        file.trim_opportunities(now);
        self.write(&file)?;
        Ok(file.archive(now))
    }

    fn write(&self, file: &BatchFile) -> Result<(), ()> {
        let bytes = serde_json::to_vec(file).map_err(|_| ())?;
        library::write_atomic(&self.path(file.realm, &file.target_id)?, &bytes).map_err(|_| ())
    }

    pub fn reserve_visit(
        &self,
        realm: Realm,
        target_id: &str,
        id: &str,
    ) -> Result<VisitReference, ()> {
        let _guard = self.writer.lock().map_err(|_| ())?;
        let mut file = self.read(realm, target_id)?;
        let cutoff = now_ms()?.saturating_sub(HISTORY_AGE_MS);
        let (query, league, entry) = file
            .batches
            .iter_mut()
            .find_map(|batch| {
                let query = batch.query_id.as_ref()?;
                let entry = batch
                    .opportunities
                    .iter_mut()
                    .find(|entry| opportunity_id(&batch.id, &entry.listing.id) == id)?;
                Some((query, &batch.league, entry))
            })
            .ok_or(())?;
        if entry.visit.is_some() || entry.verified_at < cutoff {
            return Err(());
        }
        entry.visit = Some(VisitState::Pending);
        let reference = VisitReference {
            query: query.clone(),
            listing: entry.listing.id.clone(),
            league: league.clone(),
        };
        self.write(&file)?;
        Ok(reference)
    }

    pub fn complete_visit(
        &self,
        realm: Realm,
        target_id: &str,
        id: &str,
        state: Option<VisitState>,
    ) -> Result<(), ()> {
        let _guard = self.writer.lock().map_err(|_| ())?;
        let mut file = self.read(realm, target_id)?;
        let entry = file
            .batches
            .iter_mut()
            .find_map(|batch| {
                batch
                    .opportunities
                    .iter_mut()
                    .find(|entry| opportunity_id(&batch.id, &entry.listing.id) == id)
            })
            .ok_or(())?;
        if entry.visit != Some(VisitState::Pending) {
            return Err(());
        }
        entry.visit = state;
        self.write(&file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn legacy_batches_do_not_invent_history_and_expired_opportunities_are_hidden_without_writing() {
        let root = tempfile::tempdir().unwrap();
        let store = LiveBatchStore::new(root.path().into());
        let realm = Realm::Cn;
        let target = "a".repeat(64);
        let path = store.path(realm, &target).unwrap();
        let now = now_ms().unwrap();
        let old = now - HISTORY_AGE_MS - 1;
        let content = json!({ "schemaVersion":1, "realm":realm, "targetId":target, "batches":[
            { "id":"legacy-1", "sequence":1, "detectedAt":old, "listingIds":["legacy-listing"] },
            { "id":"older-1", "sequence":1, "detectedAt":old, "listingIds":["expired"], "opportunities":[
                {"verifiedAt":old,"listing":{"id":"expired","name":"Expired item","amount":9,"currency":"exalted"}}
            ] }
        ]});
        let bytes = serde_json::to_vec(&content).unwrap();
        library::write_atomic(&path, &bytes).unwrap();
        let archive = store.archive(realm, &target).unwrap();
        assert_eq!(archive.batches.len(), 2);
        assert!(archive.opportunities.is_empty());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);

        let mut no_query = content.clone();
        no_query["batches"][1]["opportunities"][0]["verifiedAt"] = json!(now);
        library::write_atomic(&path, &serde_json::to_vec(&no_query).unwrap()).unwrap();
        let archive = store.archive(realm, &target).unwrap();
        assert!(!archive.opportunities[0].can_visit);
        assert!(
            store
                .reserve_visit(realm, &target, &archive.opportunities[0].id)
                .is_err()
        );

        let mut content = content;
        content["batches"][1]["opportunities"][0]["listing"]["id"] = json!("unrelated");
        library::write_atomic(&path, &serde_json::to_vec(&content).unwrap()).unwrap();
        assert!(store.archive(realm, &target).is_err());
    }

    #[test]
    fn retaining_thirty_opportunity_summaries_keeps_all_verified_batch_references() {
        let root = tempfile::tempdir().unwrap();
        let store = LiveBatchStore::new(root.path().into());
        let realm = Realm::Global;
        let target = "b".repeat(64);
        for receipt in 0..2 {
            let listings: Vec<_> = (receipt * 20..(receipt + 1) * 20)
                .map(|index| Listing {
                    id: format!("listing-{index}"),
                    name: format!("Item {index}"),
                    amount: 1.0,
                    currency: "exalted".into(),
                })
                .collect();
            let ids = listings.iter().map(|listing| listing.id.clone()).collect();
            store
                .record(
                    realm,
                    &target,
                    "run",
                    "Fixture",
                    BatchUpdate {
                        receipt: receipt + 1,
                        sequence: 1,
                        query_id: "original-query".into(),
                        listing_ids: ids,
                        listings,
                    },
                )
                .unwrap();
        }
        let archive = store.archive(realm, &target).unwrap();
        assert_eq!(archive.batches[0].listing_count, 40);
        assert_eq!(archive.opportunities.len(), 30);
        assert_eq!(
            archive.opportunities.first().unwrap().listing.id,
            "listing-39"
        );
        assert_eq!(
            archive.opportunities.last().unwrap().listing.id,
            "listing-10"
        );
        assert!(
            archive
                .opportunities
                .iter()
                .all(|entry| entry.batch_id == archive.batches[0].id)
        );
    }
}
