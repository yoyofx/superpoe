//! Replay the shared Windows/Electron tablet fixtures through the native quote path.
use super::{
    AffixDraft, PriceCheck, PriceRequest, Realm, Routes, quote_expression, quote_response,
};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Command, Stdio},
};

#[test]
#[ignore = "driven by the paired Delirium Tablet CI smoke step"]
fn replays_current_tablet_quotes_and_exact_stat_gate_in_both_realms() {
    let app = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let fixtures: Value =
        serde_json::from_str(include_str!("../../fixtures/price-delirium-tablet.json"))
            .expect("read the shared tablet fixtures");
    let parser = PriceCheck::new(app.join("../.."), Default::default());
    let mut child = Command::new("node")
        .arg(app.join("smoke-delirium-tablet.mjs"))
        .arg(PathBuf::from(env!("OUT_DIR")).join("price-affixes.json"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("start the tablet quote fixture");
    let mut input = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut receive = || {
        let line = lines
            .next()
            .expect("tablet fixture returned a message")
            .unwrap();
        serde_json::from_str::<Value>(&line).expect("tablet fixture returned JSON")
    };
    let port = u16::try_from(receive()["port"].as_u64().unwrap()).unwrap();
    let mut evidence = json!({
        "platform": format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        "surface": "production affix reviewer and Rust-generated quote script; no windows",
        "transport": "loopback HTTP marketplace",
        "realms": {},
    });

    for realm in [Realm::Global, Realm::Cn] {
        let key = realm.profile();
        let sample = &fixtures[key];
        let request = PriceRequest::parse(
            &json!({"realm":key, "league":sample["league"], "text":sample["raw"]}),
            realm,
        )
        .expect("the source-verified clipboard text belongs to the requested realm");
        let routes = Routes::new(realm, Some(port));
        let path = routes.trade_path();
        let page = format!("{}{path}", routes.origin());
        for step in ["default", "reviewed", "missing-stat", "missing-stat-direct"] {
            let direct = step == "missing-stat-direct";
            let identity = parser
                .parse_item(&request.text, realm)
                .expect("parse the verified tablet");
            let draft = AffixDraft::new(realm, page.clone(), request.league.clone(), identity);
            let review = (!direct).then(|| draft.review());
            writeln!(
                input,
                "{}",
                json!({"realm":key, "step":step, "page":page, "draft":review})
            )
            .unwrap();
            input.flush().unwrap();
            let selected = receive();
            let (draft, criteria) = if direct {
                assert!(selected.is_null());
                (draft, Default::default())
            } else {
                draft
                    .confirm(&selected, realm, &page)
                    .expect("confirm the review from this realm and page")
            };
            let script =
                quote_expression(&routes, &path, &request.league, &draft.identity, &criteria);
            writeln!(input, "{}", json!({"script":script})).unwrap();
            input.flush().unwrap();
            let replay = receive();
            let (state, event) = quote_response(
                replay["quote"].clone(),
                realm,
                &request.league,
                &draft.identity,
                criteria.stats.len(),
            );
            match step {
                "missing-stat" | "missing-stat-direct" => {
                    assert_eq!(
                        state,
                        if direct {
                            "price-unsupported-item"
                        } else {
                            "price-affixes-unavailable"
                        }
                    );
                    assert!(event.is_none());
                }
                _ => {
                    assert_eq!(state, "price-ready");
                    let event = event.unwrap();
                    assert_eq!(event["realm"], key);
                    assert_eq!(event["league"], sample["league"]);
                    assert_eq!(event["base"], sample["base"]);
                    assert_eq!(event["affixCount"], 1);
                    let listings = event["listings"].as_array().unwrap();
                    assert_eq!(
                        listings.len(),
                        1,
                        "wrong base, realm, league and query rows were excluded"
                    );
                    let listing = &listings[0];
                    assert_eq!(listing["id"], "verified");
                    assert_eq!(
                        listing["amount"].as_f64(),
                        sample["price"]["amount"].as_f64()
                    );
                    assert_eq!(listing["currency"], sample["price"]["currency"]);
                }
            }
            evidence["realms"][key][step] = replay;
        }
    }
    drop(input);
    assert!(
        child.wait().unwrap().success(),
        "tablet fixture finished successfully"
    );
    let evidence = serde_json::to_string_pretty(&evidence).unwrap();
    if let Some(path) = std::env::var_os("SUPERPOE_NSH_DELIRIUM_TABLET_EVIDENCE") {
        std::fs::write(path, format!("{evidence}\n")).unwrap();
    }
    println!(
        "PASS Delirium Tablet loopback: four full Searches matched Electron, four same-realm Fetches verified, four missing-Stat cases stopped before Search or Fetch."
    );
}
