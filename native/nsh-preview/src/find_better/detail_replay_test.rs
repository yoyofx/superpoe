use super::*;
use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

fn replay(realm: Realm, step: &str, script: &str, expected_requests: &[&str]) -> Value {
    let app = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut child = Command::new("node")
        .arg(app.join("tests/find-better-details.mjs"))
        .args([realm.profile(), step])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("start the weighted Fetch replay");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(script.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "{} {step}: {}",
        realm.profile(),
        String::from_utf8_lossy(&output.stderr)
    );
    let mut reply: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(reply["requests"], json!(expected_requests), "{step}");
    reply["value"].take()
}

fn check_detail(candidate: &Value, realm: Realm, id: &str, label: &str, rarity: &str, level: u16) {
    let profile = realm.profile();
    let base = match (realm, label) {
        (Realm::Cn, "alternate") => "金光戒指",
        (Realm::Cn, _) => "紫晶戒指",
        (Realm::Global, "alternate") => "Gold Ring",
        (Realm::Global, _) => "Amethyst Ring",
    };
    let amount = if realm == Realm::Cn { 11 } else { 7 };
    let currency = if realm == Realm::Cn {
        "chaos"
    } else {
        "exalted"
    };
    let name = format!("{profile} weighted {label}");
    assert_eq!(candidate["id"], id);
    assert_eq!(
        candidate["hideoutAvailable"],
        json!(id != "candidate-missing-1")
    );
    assert_eq!(candidate["name"], format!("{name} · {base}"));
    assert_eq!(candidate["currency"], currency);
    assert_eq!(
        candidate["amount"].as_f64(),
        Some(f64::from(amount + u16::from(label == "later")))
    );
    assert_eq!(
        candidate["detail"],
        json!({
            "baseType": base, "name": name, "rarity": rarity,
            "itemLevel": level + if realm == Realm::Cn { 10 } else { 0 },
            "properties": [format!("{profile} {label} property {level}")], "requirements": [],
            "modifiers": [{"kind": "explicit", "lines": [format!("{profile} {label} modifier")]}],
        })
    );
}

#[test]
fn replays_weighted_details_and_isolates_candidate_pages_in_both_realms() {
    let mut evidence = serde_json::Map::new();
    for (realm, other, league) in [
        (Realm::Cn, Realm::Global, "China Price Fixture"),
        (Realm::Global, Realm::Cn, "Global Price Fixture"),
    ] {
        let routes = Routes::new(realm, None);
        let path = routes.trade_path();
        let url = format!("{}{path}", routes.origin());
        let foreign_url = format!("{}{path}", Routes::new(other, None).origin());
        let search = Search::parse(&json!({
            "scope": {"id": "weighted-run", "realm": realm.profile(), "league": league, "revision": 4},
            "body": {"engine": "new", "sort": {"statgroup.0": "desc"}, "query": {"stats": [
                {"type": "weight", "value": {"min": 1}, "filters": [{"id": "explicit.stat_1234", "value": {"weight": 2}}]}
            ]}},
        }), &routes).unwrap();
        let expression = search.expression(&routes, &path);
        assert_eq!(
            replay(realm, "foreign", &expression, &[])["state"],
            "find-better-failed"
        );

        let mut paging = Paging::default();
        let generation = paging.clear();
        let first = replay(
            realm,
            "first",
            &expression,
            &["leagues", "search", "fetch-page-one"],
        );
        let (status, first) = paging.finish_search(generation, &url, &search, first);
        assert_eq!(status, "find-better-ready");
        let first = first.unwrap();
        assert_eq!(
            (first["realm"].as_str(), first["league"].as_str()),
            (Some(realm.profile()), Some(league))
        );
        assert_eq!(
            (first["page"].as_u64(), first["pageCount"].as_u64()),
            (Some(1), Some(2))
        );
        let first_candidates = first["candidates"].as_array().unwrap();
        assert_eq!(first_candidates.len(), 2);
        check_detail(
            &first_candidates[0],
            realm,
            "candidate-shared",
            "first",
            "rare",
            71,
        );
        check_detail(
            &first_candidates[1],
            realm,
            "candidate-missing-1",
            "alternate",
            "unique",
            72,
        );

        let selection = json!({"searchId": "weighted-run", "listingId": "candidate-second"});
        assert!(paging.resolve_listing(&selection, realm, &url).is_none());
        let command = json!({"id": "weighted-run", "page": 2});
        assert!(paging.next(&command, &foreign_url).is_none());
        let next = paging.next(&command, &url).unwrap();
        let expression = next.expression(&routes, &path);
        let stale = replay(realm, "stale", &expression, &["fetch-page-two"]);
        let (status, event) = paging.finish_page(&next, stale);
        assert_eq!(status, "find-better-page-failed");
        assert!(event.is_none());
        assert!(paging.resolve_listing(&selection, realm, &url).is_none());

        let retry = paging.next(&command, &url).unwrap();
        let response = replay(
            realm,
            "second",
            &retry.expression(&routes, &path),
            &["fetch-page-two"],
        );
        let (status, second) = paging.finish_page(&retry, response.clone());
        assert_eq!(status, "find-better-ready");
        let second = second.unwrap();
        assert_eq!(second["page"], 2);
        let second_candidates = second["candidates"].as_array().unwrap();
        assert_eq!(second_candidates.len(), 1);
        check_detail(
            &second_candidates[0],
            realm,
            "candidate-second",
            "later",
            "magic",
            73,
        );
        let (listing, listing_league) = paging.resolve_listing(&selection, realm, &url).unwrap();
        assert_eq!(listing.query_id, format!("weighted-{}", realm.profile()));
        assert_eq!(listing_league, league);
        assert!(paging.resolve_listing(&selection, other, &url).is_none());
        assert!(paging.next(&command, &url).is_none());
        paging.clear();
        assert!(paging.finish_page(&retry, response).1.is_none());

        let details = |candidates: &[Value]| {
            candidates
                .iter()
                .map(|candidate| json!({"id": candidate["id"], "detail": candidate["detail"]}))
                .collect::<Vec<_>>()
        };
        evidence.insert(realm.profile().to_owned(), json!({
            "league": league, "queryId": listing.query_id,
            "pages": [{"number": 1, "candidates": details(first_candidates)},
                      {"number": 2, "candidates": details(second_candidates)}],
            "fixtureRequests": {"leagues": 1, "search": 1, "firstPageFetch": 1, "rejectedPageTwoFetch": 1, "pageTwoRetryFetch": 1},
            "foreignPageRequests": 0, "wrongQueryPageRejected": true,
            "duplicateWrongRealmWrongLeagueWrongQueryAndOffPageRowsExcluded": true,
            "oldGenerationIgnored": true,
        }));
        println!(
            "PASS weighted {}: verified details on pages 1 and 2, rejected stale Fetch and ignored late page",
            realm.profile(),
        );
    }

    let report = json!({"os": std::env::consts::OS, "architecture": std::env::consts::ARCH,
        "appKit": "not exercised", "transport": "stubbed marketplace Fetch using the saved Windows fixture responses", "realms": evidence});
    if let Some(path) = std::env::var_os("SUPERPOE_FIND_BETTER_DETAILS_EVIDENCE") {
        std::fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&report).unwrap()),
        )
        .unwrap();
    }
}
