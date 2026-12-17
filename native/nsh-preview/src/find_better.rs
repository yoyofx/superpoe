use crate::{
    LuaRuntime, library,
    market_favorites::{LISTING_SNAPSHOT, ListingRef, ListingSnapshot},
    market_realm::Realm,
    market_search::{Routes, page_expression, query, valid_id, valid_league},
    market_visit::{can_retry_visit, visit_expression},
    price_check::{LISTING_DETAILS, PriceListingDetail},
    required_string, run_lua,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;

#[cfg(test)]
mod detail_replay_test;

const PAGE_SIZE: usize = 10;
const MAX_LISTINGS: usize = 100;
pub const MAX_RESULT_BYTES: usize = 220_000;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Weight {
    stat: String,
    label: String,
    weight_mult: f64,
    #[serde(default)]
    lower_is_better: bool,
}

fn default_weights() -> Vec<Weight> {
    vec![
        Weight {
            stat: "FullDPS".into(),
            label: "Full DPS".into(),
            weight_mult: 1.0,
            lower_is_better: false,
        },
        Weight {
            stat: "TotalEHP".into(),
            label: "Effective Hit Pool".into(),
            weight_mult: 0.5,
            lower_is_better: false,
        },
    ]
}

fn default_true() -> bool {
    true
}
fn default_augment() -> String {
    "copy-current".into()
}
fn default_jewel() -> String {
    "base".into()
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchOptions {
    #[serde(default = "default_weights")]
    stat_weights: Vec<Weight>,
    #[serde(default = "default_true")]
    include_corrupted: bool,
    #[serde(default = "default_true")]
    include_mirrored: bool,
    #[serde(default = "default_augment")]
    rune_behavior: String,
    #[serde(default = "default_augment")]
    anoint_behavior: String,
    #[serde(default = "default_jewel")]
    jewel_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    max_price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    max_price_currency: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    max_level: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sockets: Option<u8>,
}

fn search_options(args: &Value) -> Result<SearchOptions, String> {
    let options: SearchOptions =
        serde_json::from_value(args.get("options").cloned().unwrap_or_else(|| json!({})))
            .map_err(|_| "Invalid find-better options")?;
    let mut seen = HashSet::new();
    if options.stat_weights.is_empty()
        || options.stat_weights.len() > 128
        || options.stat_weights.iter().any(|weight| {
            weight.stat.is_empty()
                || weight.stat.len() > 128
                || !weight
                    .stat
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
                || weight.label.is_empty()
                || weight.label.chars().count() > 128
                || weight.label.chars().any(char::is_control)
                || !weight.weight_mult.is_finite()
                || weight.weight_mult <= 0.0
                || weight.weight_mult > 1.0
                || !seen.insert(weight.stat.clone())
        })
        || !["copy-current", "keep", "remove"].contains(&options.rune_behavior.as_str())
        || !["copy-current", "keep", "remove"].contains(&options.anoint_behavior.as_str())
        || !["base", "radius"].contains(&options.jewel_type.as_str())
        || options
            .max_price
            .is_some_and(|value| !value.is_finite() || value <= 0.0 || value > 1_000_000_000.0)
        || options
            .max_price_currency
            .as_ref()
            .is_some_and(|value| !valid_id(value, 64))
        || options
            .max_level
            .is_some_and(|value| value == 0 || value > 100)
        || options.sockets.is_some_and(|value| value == 0 || value > 6)
    {
        return Err("Invalid find-better options".into());
    }
    Ok(options)
}

pub fn trade_query_payload(args: &Value) -> Result<Value, String> {
    let xml = required_string(args, "xml", library::MAX_BUILD_BYTES)?;
    let slot = required_string(args, "slotName", 200)?;
    if slot.trim().is_empty() || slot.chars().any(char::is_control) {
        return Err("Invalid equipment slot".into());
    }
    let options = search_options(args)?;
    let mut payload = serde_json::to_value(options).map_err(|_| "Invalid find-better options")?;
    payload["xml"] = json!(xml);
    payload["slotName"] = json!(slot);
    Ok(payload)
}

pub fn weighted_body(body: &Value) -> Option<Value> {
    if body["engine"] != "new" {
        return None;
    }
    let mut body = query(&body.to_string())?;
    let group = &body["query"]["stats"][0];
    if body["sort"]["statgroup.0"] != "desc"
        || group["type"] != "weight"
        || !group["filters"]
            .as_array()
            .is_some_and(|filters| !filters.is_empty())
    {
        return None;
    }
    // PoB selects the new engine for weighted candidates. Saved searches do not retain it.
    body["engine"] = json!("new");
    Some(body)
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct Scope {
    id: String,
    realm: String,
    league: String,
    revision: u64,
    #[serde(rename = "fetchPages", default = "default_fetch_pages")]
    fetch_pages: usize,
}

fn default_fetch_pages() -> usize {
    MAX_LISTINGS / PAGE_SIZE
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Search {
    scope: Scope,
    body: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchReply {
    batches: Vec<ListingBatch>,
    total: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ListingBatch {
    query_id: String,
    listing_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PageCommand {
    id: String,
    page: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CandidateSelection {
    search_id: String,
    listing_id: String,
}

pub struct CandidateVisit {
    generation: u64,
    listing_id: String,
}

#[derive(Default)]
pub struct Paging {
    generation: u64,
    cursor: Option<Cursor>,
}

struct Cursor {
    scope: Scope,
    url: String,
    search: SearchReply,
    next_page: usize,
    verified_listings: HashSet<String>,
    attempted_visits: HashSet<String>,
}

pub struct FetchPage {
    generation: u64,
    number: usize,
    league: String,
    batches: Vec<ListingBatch>,
}

pub type Reply = (&'static str, Option<Value>);

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Candidate {
    id: String,
    name: String,
    amount: f64,
    currency: String,
    #[serde(
        default,
        rename = "hideoutAvailable",
        skip_serializing_if = "Option::is_none"
    )]
    hideout_available: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    snapshot: Option<ListingSnapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    detail: Option<PriceListingDetail>,
}

impl Search {
    pub fn parse(args: &Value, routes: &Routes) -> Option<Self> {
        let mut request: Self = serde_json::from_value(args.clone()).ok()?;
        if !valid_id(&request.scope.id, 64)
            || request.scope.realm != routes.realm.profile()
            || !valid_league(&request.scope.league)
            || !(1..=MAX_LISTINGS / PAGE_SIZE).contains(&request.scope.fetch_pages)
        {
            return None;
        }
        request.body = weighted_body(&request.body)?;
        Some(request)
    }

    pub fn expression(&self, routes: &Routes, page_path: &str) -> String {
        expression(&json!({
            "origin":routes.origin(), "pagePath":page_path, "realm":self.scope.realm, "league":self.scope.league,
            "leaguesPath":routes.reference_path("leagues"), "searchPath":routes.search_path(&self.scope.league),
            "fetchPrefix":routes.fetch_prefix(), "limit":PAGE_SIZE, "maxListings":self.scope.fetch_pages * PAGE_SIZE, "maxResultBytes":MAX_RESULT_BYTES, "body":self.body,
        }))
    }
}

impl Paging {
    pub fn clear(&mut self) -> u64 {
        self.cursor = None;
        self.generation = self.generation.wrapping_add(1);
        self.generation
    }

    pub fn finish_search(
        &mut self,
        generation: u64,
        url: &str,
        search: &Search,
        mut value: Value,
    ) -> Reply {
        if generation != self.generation {
            return ("ready", None);
        }
        if value["state"] == "find-better-invalid-league" {
            return ("find-better-invalid-league", None);
        }
        let Ok(reply) = serde_json::from_value::<SearchReply>(value["searchScope"].take()) else {
            return ("find-better-failed", None);
        };
        if !reply.valid() {
            return ("find-better-failed", None);
        }
        let mut cursor = Cursor {
            scope: search.scope.clone(),
            url: url.into(),
            search: reply,
            next_page: 2,
            verified_listings: HashSet::new(),
            attempted_visits: HashSet::new(),
        };
        let Some(event) = cursor.page(1, &cursor.search.page_batches(1), value) else {
            return ("find-better-failed", None);
        };
        self.cursor = Some(cursor);
        ("find-better-ready", Some(event))
    }

    pub fn next(&self, args: &Value, url: &str) -> Option<FetchPage> {
        let command: PageCommand = serde_json::from_value(args.clone()).ok()?;
        let cursor = self.cursor.as_ref()?;
        if cursor.url != url || cursor.scope.id != command.id || cursor.next_page != command.page {
            return None;
        }
        let batches = cursor.search.page_batches(command.page);
        if batches.is_empty() {
            return None;
        }
        Some(FetchPage {
            generation: self.generation,
            number: command.page,
            league: cursor.scope.league.clone(),
            batches,
        })
    }

    pub fn finish_page(&mut self, request: &FetchPage, value: Value) -> Reply {
        if request.generation != self.generation {
            return ("ready", None);
        }
        let Some(cursor) = self
            .cursor
            .as_mut()
            .filter(|cursor| cursor.next_page == request.number)
        else {
            return ("find-better-page-failed", None);
        };
        let Some(event) = cursor.page(request.number, &request.batches, value) else {
            return ("find-better-page-failed", None);
        };
        cursor.next_page += 1;
        ("find-better-ready", Some(event))
    }

    pub fn resolve_listing(
        &self,
        args: &Value,
        realm: Realm,
        url: &str,
    ) -> Option<(ListingRef, String)> {
        let command = CandidateSelection::deserialize(args).ok()?;
        let cursor = self.cursor.as_ref()?;
        if cursor.scope.id != command.search_id
            || cursor.scope.realm != realm.profile()
            || cursor.url != url
            || !cursor.verified_listings.contains(&command.listing_id)
        {
            return None;
        }
        let batch = cursor
            .search
            .batches
            .iter()
            .find(|batch| batch.listing_ids.contains(&command.listing_id))?;
        Some((
            ListingRef {
                position: None,
                listing_id: command.listing_id,
                query_id: batch.query_id.clone(),
                realm: cursor.scope.realm.clone(),
            },
            cursor.scope.league.clone(),
        ))
    }

    pub fn market_url(&self, args: &Value, routes: &Routes, page: &str) -> Option<url::Url> {
        let (listing, league) = self.resolve_listing(args, routes.realm, page)?;
        Some(routes.result_url(&league, &listing.query_id))
    }

    pub fn begin_visit(
        &mut self,
        args: &Value,
        routes: &Routes,
        url: &str,
    ) -> Option<(String, CandidateVisit)> {
        let (listing, league) = self.resolve_listing(args, routes.realm, url)?;
        let path = url::Url::parse(url).ok()?;
        let cursor = self.cursor.as_mut()?;
        if !cursor.attempted_visits.insert(listing.listing_id.clone()) {
            return None;
        }
        let expression = visit_expression(
            routes,
            path.path(),
            &league,
            &listing.query_id,
            &listing.listing_id,
            None,
        );
        Some((
            expression,
            CandidateVisit {
                generation: self.generation,
                listing_id: listing.listing_id,
            },
        ))
    }

    pub fn finish_visit(&mut self, visit: &CandidateVisit, result: &str) {
        if visit.generation == self.generation && can_retry_visit(result) {
            if let Some(cursor) = self.cursor.as_mut() {
                cursor.attempted_visits.remove(&visit.listing_id);
            }
        }
    }
}

impl FetchPage {
    pub fn expression(&self, routes: &Routes, page_path: &str) -> String {
        expression(&json!({"origin":routes.origin(), "pagePath":page_path,
            "realm":routes.realm.profile(), "league":self.league, "fetchPrefix":routes.fetch_prefix(),
            "batches":self.batches, "maxResultBytes":MAX_RESULT_BYTES}))
    }
}

impl SearchReply {
    fn len(&self) -> usize {
        self.batches
            .iter()
            .map(|batch| batch.listing_ids.len())
            .sum()
    }

    fn valid(&self) -> bool {
        let mut queries = std::collections::HashSet::new();
        let mut seen = std::collections::HashSet::new();
        let count = self.len();
        self.batches.len() <= 2
            && count <= MAX_LISTINGS
            && self.total >= count as u64
            && self.batches.iter().all(|batch| {
                valid_id(&batch.query_id, 8192)
                    && queries.insert(&batch.query_id)
                    && !batch.listing_ids.is_empty()
                    && batch
                        .listing_ids
                        .iter()
                        .all(|id| valid_id(id, 160) && seen.insert(id))
            })
    }

    fn page_batches(&self, page: usize) -> Vec<ListingBatch> {
        let mut skip = (page - 1) * PAGE_SIZE;
        let mut take = PAGE_SIZE;
        let mut batches = Vec::new();
        for batch in &self.batches {
            let start = skip.min(batch.listing_ids.len());
            skip -= start;
            let len = take.min(batch.listing_ids.len() - start);
            if len > 0 {
                batches.push(ListingBatch {
                    query_id: batch.query_id.clone(),
                    listing_ids: batch.listing_ids[start..start + len].to_vec(),
                });
                take -= len;
            }
        }
        batches
    }
}

fn expression(input: &Value) -> String {
    let script = format!(
        "((input, request) => {{ {}\n return {}(input, request, {}, weightedTradeSearch.searchWeightedTrade, {}); }})",
        include_str!(concat!(env!("OUT_DIR"), "/weighted-trade-search.js")),
        include_str!("market_find_better.js").trim_end(),
        LISTING_SNAPSHOT.trim_end(),
        LISTING_DETAILS.trim_end(),
    );
    page_expression(&script, input)
}

impl Cursor {
    fn page(&mut self, number: usize, batches: &[ListingBatch], mut value: Value) -> Option<Value> {
        if value["state"] != "find-better-ready" {
            return None;
        }
        let mut candidates =
            serde_json::from_value::<Vec<Candidate>>(value["candidates"].take()).ok()?;
        let mut remaining = batches.iter().flat_map(|batch| &batch.listing_ids);
        if candidates.iter().any(|candidate| {
            !remaining.any(|id| id == &candidate.id)
                || candidate.name.is_empty()
                || candidate.name.encode_utf16().count() > 240
                || candidate.name.chars().any(char::is_control)
                || !candidate.amount.is_finite()
                || candidate.amount < 0.0
                || !valid_id(&candidate.currency, 32)
        }) {
            return None;
        }
        for candidate in &mut candidates {
            self.verified_listings.insert(candidate.id.clone());
            if candidate
                .detail
                .as_ref()
                .is_some_and(|detail| !detail.valid())
            {
                candidate.detail = None;
            }
            if candidate
                .snapshot
                .as_ref()
                .and_then(|snapshot| snapshot.comparison_input(&candidate.id, &self.scope.league))
                .is_none()
            {
                candidate.snapshot = None;
            }
        }
        Some(
            json!({"id":self.scope.id,"realm":self.scope.realm,"league":self.scope.league,"revision":self.scope.revision,
            "total":self.search.total,"page":number,"pageCount":self.search.len().div_ceil(PAGE_SIZE).max(1),"candidates":candidates}),
        )
    }
}

pub fn compare_candidate(
    mut args: Value,
    repo: &std::path::Path,
    runtime: &LuaRuntime,
) -> Result<Value, String> {
    let options = search_options(&args)?;
    let snapshot: ListingSnapshot = serde_json::from_value(args["snapshot"].take())
        .map_err(|_| "Invalid verified candidate snapshot")?;
    let xml = required_string(&args, "xml", library::MAX_BUILD_BYTES)?;
    let slot = required_string(&args, "slotName", 200)?;
    let item_id = required_string(&args, "itemId", 32)?;
    let listing_id = required_string(&args, "id", 160)?;
    let league = required_string(&args, "league", 384)?;
    if slot.trim().is_empty()
        || slot.chars().any(char::is_control)
        || !item_id.bytes().all(|byte| byte.is_ascii_digit())
        || item_id == "0"
        || !valid_id(listing_id, 160)
        || !valid_league(league)
    {
        return Err("Invalid slot or listing context".into());
    }
    let Some(canonical) = snapshot
        .comparison_input(listing_id, league)
        .and_then(|input| {
            let raw = input.raw()?;
            input.normalize(&raw, repo, runtime)
        })
    else {
        return Ok(json!({"state":"unrepresentable"}));
    };
    let payload = json!({
        "context":{"xml":xml, "buildItemId":item_id}, "sourceSlotName":slot, "slotOnlyTooltips":true,
        "candidate":{"raw":canonical.raw(), "source":"market-listing", "runeBehavior":options.rune_behavior, "anointBehavior":options.anoint_behavior},
        "weightSpec":options.stat_weights,
    });
    let result = run_lua(repo, runtime, false, |lua| lua.compare_equipment(payload))?;
    let [group] = result["groups"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
    else {
        return Err("PoB did not compare the selected slot".into());
    };
    if group["operation"] != "equip" || group["replacedItemId"] != item_id {
        return Err("PoB did not compare the original equipped item".into());
    }
    let metrics: Vec<_> = group["ranking"]["stats"]
        .as_array()
        .ok_or("PoB did not return comparable metrics")?
        .iter()
        .filter_map(|stat| {
            let key = stat["stat"].as_str()?;
            let before = stat["baseValue"].as_f64()?;
            let after = stat["candidateValue"].as_f64()?;
            Some(json!({"key":key,"before":before,"after":after,"delta":after-before}))
        })
        .collect();
    if metrics.is_empty() {
        return Err("PoB did not return comparable metrics".into());
    }
    let score = group["ranking"]["weightedRatio"]
        .as_f64()
        .ok_or("PoB did not return a comparable weighted score")?;
    Ok(json!({
        "state": "ready", "metrics": metrics, "score": score,
        "changedStats": group["changedStats"].as_array().map(Vec::as_slice).unwrap_or_default(),
        "weaponDps": group["sort"]["weaponDps"].as_f64(),
        "fullDps": group["sort"]["fullDps"].as_f64(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidate_hideout_availability_is_boolean_and_optional() {
        let mut value = json!({"id":"item-1", "name":"Ring", "amount":1, "currency":"chaos"});
        let legacy: Candidate = serde_json::from_value(value.clone()).unwrap();
        assert!(
            serde_json::to_value(legacy)
                .unwrap()
                .get("hideoutAvailable")
                .is_none()
        );
        for available in [true, false] {
            value["hideoutAvailable"] = json!(available);
            let candidate: Candidate = serde_json::from_value(value.clone()).unwrap();
            assert_eq!(
                serde_json::to_value(candidate).unwrap()["hideoutAvailable"],
                available
            );
        }
        value["hideoutAvailable"] = json!("true");
        assert!(serde_json::from_value::<Candidate>(value).is_err());
    }

    #[test]
    fn find_better_options_are_validated_and_forwarded_to_lua() {
        let args = json!({"xml":"<PathOfBuilding/>","slotName":"Ring 1", "options":{
            "statWeights":[{"stat":"Life","label":"Life","weightMult":0.75}],
            "includeCorrupted":false,"includeMirrored":false,"runeBehavior":"keep",
            "anointBehavior":"remove","jewelType":"radius","maxPrice":12.5,
            "maxPriceCurrency":"chaos","maxLevel":70,"sockets":2
        }});
        let payload = trade_query_payload(&args).unwrap();
        assert_eq!(payload["statWeights"][0]["weightMult"], 0.75);
        assert_eq!(payload["maxPrice"], 12.5);
        assert_eq!(payload["sockets"], 2);
        assert_eq!(payload["includeCorrupted"], false);
        assert_eq!(payload["runeBehavior"], "keep");
        let mut invalid = args;
        invalid["options"]["statWeights"][0]["weightMult"] = json!(1.1);
        assert!(trade_query_payload(&invalid).is_err());
        invalid["options"]["statWeights"][0]["weightMult"] = json!(0.5);
        invalid["options"]["sockets"] = json!(7);
        assert!(trade_query_payload(&invalid).is_err());
    }

    #[test]
    fn weighted_search_keeps_engine_and_rejects_foreign_realm_or_plain_query() {
        let routes = Routes::new(Realm::Cn, Some(9123));
        let body = json!({"engine":"new", "sort":{"statgroup.0":"desc"}, "query":{"stats":[
            {"type":"weight", "value":{"min":3}, "filters":[{"id":"explicit.stat_1234","value":{"weight":2.5}}]}
        ]}});
        let mut args = json!({"scope":{"id":"build-request", "realm":"cn", "league":"Fixture + 赛季", "revision":4}, "body":body});
        let search = Search::parse(&args, &routes).unwrap();
        assert_eq!(search.body, body);
        assert!(
            search
                .expression(&routes, "/start/cn")
                .contains("/cn/api/trade2/search/poe2/Fixture%20%2B%20%E8%B5%9B%E5%AD%A3")
        );
        assert!(Search::parse(&args, &Routes::new(Realm::Global, Some(9123))).is_none());
        args["scope"]["fetchPages"] = json!(2);
        args["body"]["query"]["status"] = json!({"option":"online"});
        args["body"]["query"]["type"] = json!("Ringmail Coat");
        let search = Search::parse(&args, &routes).unwrap();
        assert_eq!(search.body["query"]["status"]["option"], "online");
        assert_eq!(search.body["query"]["type"], "Ringmail Coat");
        assert!(
            search
                .expression(&routes, "/start/cn")
                .contains("\"maxListings\":20")
        );
        args["scope"]["fetchPages"] = json!(11);
        assert!(Search::parse(&args, &routes).is_none());
        args["scope"]["fetchPages"] = json!(2);
        args["body"]["query"]["stats"][0]["type"] = json!("and");
        assert!(Search::parse(&args, &routes).is_none());
    }

    #[test]
    fn failed_page_can_retry_and_an_old_reply_cannot_advance_a_new_search() {
        let search = |id: &str| Search {
            scope: Scope {
                id: id.into(),
                realm: "cn".into(),
                league: "Fixture".into(),
                revision: 4,
                fetch_pages: default_fetch_pages(),
            },
            body: Value::Null,
        };
        let listings: Vec<_> = (1..=12).map(|n| format!("listing-{n}")).collect();
        let first = |query_id: &str| {
            json!({"state":"find-better-ready","searchScope":{
            "batches":[{"queryId":query_id,"listingIds":listings[..11]}, {"queryId":"fallback-query", "listingIds":listings[11..]}],
            "total":20},"candidates":[]})
        };
        let url = "http://localhost:9123/start/cn";
        let mut pager = Paging::default();
        let generation = pager.clear();
        let event = pager
            .finish_search(generation, url, &search("old"), first("old-query"))
            .1
            .unwrap();
        assert_eq!(event["pageCount"], 2);
        let args = json!({"id":"old","page":2});
        assert!(
            pager
                .next(&args, "http://localhost:9123/start/global")
                .is_none()
        );
        let pending = pager.next(&args, url).unwrap();
        assert_eq!(pending.batches[0].listing_ids, ["listing-11"]);
        assert_eq!(pending.batches[1].listing_ids, ["listing-12"]);
        assert_eq!(pending.batches[1].query_id, "fallback-query");
        let wrong_page = json!({"state":"find-better-ready","candidates":[
            {"id":"listing-1","name":"Old page","amount":3,"currency":"chaos"}]});
        assert_eq!(
            pager.finish_page(&pending, wrong_page).0,
            "find-better-page-failed"
        );
        assert!(pager.next(&args, url).is_some());
        let generation = pager.clear();
        assert!(
            pager
                .finish_search(generation, url, &search("new"), first("new-query"))
                .1
                .is_some()
        );
        let empty_page = json!({"state":"find-better-ready", "candidates":[]});
        assert!(pager.finish_page(&pending, empty_page.clone()).1.is_none());
        assert!(pager.next(&args, url).is_none());
        let args = json!({"id":"new","page":2});
        let current = pager.next(&args, url).unwrap();
        assert_eq!(current.batches[0].query_id, "new-query");
        assert_eq!(
            pager.finish_page(&current, empty_page).1.unwrap()["page"],
            2
        );
        assert!(pager.next(&args, url).is_none());
    }

    #[test]
    fn hideout_only_rechecks_verified_candidates_in_their_original_batch() {
        let routes = Routes::new(Realm::Cn, Some(9123));
        let url = "http://localhost:9123/start/cn";
        let search = Search {
            scope: Scope {
                id: "search-run".into(),
                realm: "cn".into(),
                league: "Fixture League".into(),
                revision: 4,
                fetch_pages: default_fetch_pages(),
            },
            body: Value::Null,
        };
        let first_page = json!({"state":"find-better-ready","searchScope":{
            "batches":[{"queryId":"recent-query","listingIds":(1..=10).map(|n| format!("listing-{n}")).collect::<Vec<_>>()},
                {"queryId":"earlier-query","listingIds":["fallback", "missing"]}], "total":12}, "candidates":[]});
        let second_page = json!({"state":"find-better-ready", "candidates":[
            {"id":"fallback","name":"Earlier candidate","amount":3,"currency":"chaos"}]});
        let next = json!({"id":"search-run", "page":2});
        let selection = json!({"searchId":"search-run", "listingId":"fallback"});
        let mut pager = Paging::default();
        let generation = pager.clear();
        assert!(
            pager
                .finish_search(generation, url, &search, first_page.clone())
                .1
                .is_some()
        );
        assert!(pager.begin_visit(&selection, &routes, url).is_none());
        let page = pager.next(&next, url).unwrap();
        let mut rejected = second_page.clone();
        rejected["candidates"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"forged", "name":"Unverified", "amount":1, "currency":"chaos"}));
        assert!(pager.finish_page(&page, rejected).1.is_none());
        assert!(pager.resolve_listing(&selection, Realm::Cn, url).is_none());
        assert!(pager.finish_page(&page, second_page.clone()).1.is_some());
        let supplied_query =
            json!({"searchId":"search-run", "listingId":"fallback", "queryId":"forged"});
        assert!(
            pager
                .resolve_listing(&supplied_query, Realm::Cn, url)
                .is_none()
        );
        assert!(
            pager
                .begin_visit(
                    &json!({"searchId":"other-run", "listingId":"fallback"}),
                    &routes,
                    url
                )
                .is_none()
        );
        assert!(
            pager
                .begin_visit(
                    &json!({"searchId":"search-run", "listingId":"missing"}),
                    &routes,
                    url
                )
                .is_none()
        );
        assert!(
            pager
                .begin_visit(&selection, &routes, "http://localhost:9123/cn/trade2")
                .is_none()
        );
        assert!(
            pager
                .begin_visit(&selection, &Routes::new(Realm::Global, Some(9123)), url)
                .is_none()
        );
        let (expression, attempt) = pager.begin_visit(&selection, &routes, url).unwrap();
        assert!(expression.contains(r#""queryId":"earlier-query""#));
        assert!(expression.contains(r#""listingId":"fallback""#));
        assert!(expression.contains(r#""league":"Fixture League""#));
        assert!(pager.begin_visit(&selection, &routes, url).is_none());
        pager.finish_visit(&attempt, "failed");
        let (_, attempt) = pager.begin_visit(&selection, &routes, url).unwrap();
        pager.finish_visit(&attempt, "unconfirmed");
        assert!(pager.begin_visit(&selection, &routes, url).is_none());
        let (favorite, league) = pager.resolve_listing(&selection, Realm::Cn, url).unwrap();
        assert_eq!(favorite.listing_id, "fallback");
        assert_eq!(favorite.query_id, "earlier-query");
        assert_eq!(favorite.realm, "cn");
        assert_eq!(league, "Fixture League");
        assert_eq!(
            pager.market_url(&selection, &routes, url).unwrap().as_str(),
            "http://localhost:9123/cn/trade2/search/poe2/Fixture%20League/earlier-query"
        );

        let generation = pager.clear();
        assert!(pager.market_url(&selection, &routes, url).is_none());
        assert!(
            pager
                .finish_search(generation, url, &search, first_page)
                .1
                .is_some()
        );
        let page = pager.next(&next, url).unwrap();
        assert!(pager.finish_page(&page, second_page).1.is_some());
        let (_, current) = pager.begin_visit(&selection, &routes, url).unwrap();
        pager.finish_visit(&attempt, "rate-limited");
        assert!(pager.begin_visit(&selection, &routes, url).is_none());
        pager.finish_visit(&current, "sent");
        assert!(pager.begin_visit(&selection, &routes, url).is_none());
    }
}
