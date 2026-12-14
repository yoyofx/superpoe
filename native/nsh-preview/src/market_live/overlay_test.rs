//! Feed the compiled preview the same per-realm events as the native market panes.
use super::{LiveTargetStore, Realm, Routes, Sessions};
use crate::{
    headless_preview_test::{Mounted, Page, isolated_host, preview_config},
    library::Profile,
    market_search::SavedSearch,
};
use nsh_core::{
    EdgeInsets, EventKind, EventPayload, NodeId, Points, Size,
    desktop::{DesktopCommand, WindowKind, WindowLevel, WindowRequest},
    platform::Os,
};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, mpsc},
};

const WINDOW: &str = "market-opportunities";
const LEAGUE: &str = "Overlay Fixture";

fn store(root: &Path) -> LiveTargetStore {
    LiveTargetStore::new(Arc::new(Profile::new(root)), root.join("market/live"))
}

fn create_target(store: &LiveTargetStore, realm: Realm, name: &str, priority: &str) -> String {
    let search: SavedSearch = serde_json::from_value(json!({
        "schemaVersion": 1, "realm": realm, "league": LEAGUE, "id": name,
        "body": {"query": {"name": name}, "sort": {"price": "asc"}}
    }))
    .unwrap();
    let id = store.create(realm, search).unwrap().id();
    store
        .set_priority(realm, &id, serde_json::from_value(json!(priority)).unwrap())
        .unwrap();
    id
}

fn start_target(sessions: &mut Sessions, store: &LiveTargetStore, realm: Realm, id: &str) -> u32 {
    let routes = Routes::new(realm, None);
    let page = routes.result_url(LEAGUE, "fixture-page").to_string();
    sessions.begin(id, Some(page), &routes, store).unwrap().0
}

fn listing(id: &str, name: &str, amount: u32) -> Value {
    json!({"id": id, "name": name, "amount": amount, "currency": "exalted"})
}

fn record(
    sessions: &mut Sessions,
    store: &LiveTargetStore,
    realm: Realm,
    generation: u32,
    receipt: u32,
    rows: &[Value],
) {
    let ids: Vec<_> = rows.iter().map(|row| &row["id"]).collect();
    let snapshot = json!({"phase": "connected", "rows": rows, "batch": {
        "receipt": receipt, "sequence": receipt, "queryId": "fixture-query", "listingIds": ids, "listings": rows
    }});
    assert_eq!(
        sessions.update(generation, &snapshot, realm, store),
        Some(("connected", true))
    );
    assert_eq!(sessions.poll(generation).unwrap().1.batch_receipt, receipt);
}

// Reply only when the actual presentation asks whether the game is foreground. The chime
// is muted while observing whether the app requests it at all.
fn preview(
    root: &Path,
) -> (
    Page,
    mpsc::Receiver<nsh_engine::HostCall>,
    mpsc::Receiver<()>,
) {
    let (host, capabilities, _timer) = isolated_host(root);
    let (focus, focus_requests) = mpsc::channel();
    let (chime, chime_requests) = mpsc::channel();
    crate::market_sound::bind_settings(&host, root.join("market-live-sound.v1.json"));
    host.handle("market.opportunitiesAllowed", move |call| {
        if call.data() == "sound" {
            let _ = chime.send(());
            call.resolve(json!(false));
        } else {
            let _ = focus.send(call);
        }
    });
    let mut config = preview_config(host, capabilities);
    config.environment.os = Os::MacOs;
    (Page::start(config), focus_requests, chime_requests)
}

fn publish(page: &mut Page, realm: Realm, name: &str, data: Value) {
    let component = format!("superpoe.market-{}", realm.profile());
    let id = page.wait_for(&component, |nodes| nodes.component(&component));
    page.control.dispatch_event(
        id,
        EventKind::NativeEvent,
        EventPayload::Native {
            name: name.into(),
            data,
        },
    );
    page.flush();
}

fn show_realm(page: &mut Page, realm: Realm, sessions: &Sessions) {
    page.press(match realm {
        Realm::Cn => "China realm",
        Realm::Global => "Global realm",
    });
    publish(
        page,
        realm,
        "status",
        json!({"realm": realm, "state": "ready", "ready": true, "busy": false}),
    );
    publish(page, realm, "liveState", sessions.state(realm));
}

fn alert_windows(nodes: &Mounted) -> impl Iterator<Item = NodeId> + '_ {
    nodes.desktop.iter().filter_map(|(id, command)| {
        let DesktopCommand::OpenWindow(open) = command else {
            return None;
        };
        if open.options.id != WINDOW {
            return None;
        }
        assert_eq!(open.options.kind, WindowKind::Panel);
        assert_eq!(open.options.attributes.level, Some(WindowLevel::Floating));
        assert_eq!(open.options.attributes.activate, Some(false));
        assert!(!open.options.modal);
        assert_eq!(open.options.parent.as_deref(), Some("main"));
        assert!(!nodes.desktop.iter().any(|(node, command)| {
            node == id && matches!(command, DesktopCommand::Request(WindowRequest::Focus))
        }));
        Some(*id)
    })
}

fn expect_rows(page: &mut Page, expected: &[&str]) -> Vec<String> {
    let caption = format!("Verified new listings: {}", expected.len());
    page.wait_for(&caption, |nodes| {
        (nodes.count_text(&caption) == 1).then_some(())
    });
    page.flush();
    let rows: Vec<_> = page
        .mounted
        .text_in_order()
        .filter(|line| line.starts_with("China · ") || line.starts_with("Global · "))
        .map(str::to_owned)
        .collect();
    assert_eq!(rows, expected);
    rows
}

fn allow(requests: &mpsc::Receiver<nsh_engine::HostCall>, allowed: bool) {
    requests
        .recv_timeout(std::time::Duration::from_secs(10))
        .expect("foreground check for verified listings")
        .resolve(json!(allowed));
}

#[test]
fn opportunity_panel_ranks_verified_hits_and_reopens_history_without_alerting() {
    let root = tempfile::tempdir().unwrap();
    let persisted = store(root.path());
    let low = create_target(&persisted, Realm::Cn, "cn-low", "low");
    let high = create_target(&persisted, Realm::Cn, "cn-high", "high");
    let normal = create_target(&persisted, Realm::Global, "global-normal", "normal");
    let mut cn = Sessions::default();
    let mut global = Sessions::default();
    cn.read_targets(&persisted, Realm::Cn);
    global.read_targets(&persisted, Realm::Global);
    let low_run = start_target(&mut cn, &persisted, Realm::Cn, &low);
    let high_run = start_target(&mut cn, &persisted, Realm::Cn, &high);
    let global_run = start_target(&mut global, &persisted, Realm::Global, &normal);

    let (mut page, focus, chime) = preview(root.path());
    page.press("应用设置");
    page.press("English");
    page.press("Done");
    page.press("Official marketplace");
    show_realm(&mut page, Realm::Global, &global);
    show_realm(&mut page, Realm::Cn, &cn);
    page.press("Build workspace");

    record(
        &mut cn,
        &persisted,
        Realm::Cn,
        low_run,
        1,
        &[listing("background", "While unfocused", 9)],
    );
    publish(&mut page, Realm::Cn, "liveState", cn.state(Realm::Cn));
    allow(&focus, false);
    page.flush();
    assert_eq!(alert_windows(&page.mounted).count(), 0);
    assert!(chime.try_recv().is_err());

    let cn_match = listing("shared", "China match", 41);
    record(
        &mut cn,
        &persisted,
        Realm::Cn,
        low_run,
        2,
        &[cn_match.clone(), listing("reserve-cn", "China reserve", 3)],
    );
    record(
        &mut global,
        &persisted,
        Realm::Global,
        global_run,
        1,
        &[
            listing("shared", "Global match", 42),
            listing("reserve-global", "Global reserve", 4),
        ],
    );
    publish(&mut page, Realm::Cn, "liveState", cn.state(Realm::Cn));
    publish(
        &mut page,
        Realm::Global,
        "liveState",
        global.state(Realm::Global),
    );
    allow(&focus, true);
    let panel = page.wait_for("non-activating panel", |nodes| alert_windows(nodes).next());
    page.control.set_root_size(
        panel,
        Size::new(Points(510.0), Points(442.0)),
        EdgeInsets::default(),
    );
    let first_rows = expect_rows(
        &mut page,
        &[
            "Global · Global match · 42 exalted",
            "Global · Global reserve · 4 exalted",
            "China · China match · 41 exalted",
            "China · China reserve · 3 exalted",
        ],
    );
    chime
        .recv_timeout(std::time::Duration::from_secs(10))
        .expect("initial chime request");
    let high_rows: Vec<_> = std::iter::once(cn_match)
        .chain((1..=6).map(|i| listing(&format!("high-{i}"), &format!("High {i}"), i)))
        .collect();
    record(&mut cn, &persisted, Realm::Cn, high_run, 1, &high_rows);
    publish(&mut page, Realm::Cn, "liveState", cn.state(Realm::Cn));
    allow(&focus, true);
    let ranked = expect_rows(
        &mut page,
        &[
            "China · China match · 41 exalted · Matched targets: 2",
            "China · High 1 · 1 exalted",
            "China · High 2 · 2 exalted",
            "China · High 3 · 3 exalted",
            "Global · Global match · 42 exalted",
            "China · China reserve · 3 exalted",
        ],
    );
    assert_eq!(alert_windows(&page.mounted).collect::<Vec<_>>(), [panel]);
    assert!(chime.try_recv().is_err());

    page.press("Pause target");
    page.wait_for("pause from queue", |nodes| {
        nodes
            .native_commands
            .iter()
            .any(|name| name.as_ref() == "live-stop")
            .then_some(())
    });
    cn.finish(high_run, "paused").unwrap();
    publish(&mut page, Realm::Cn, "liveState", cn.state(Realm::Cn));
    let reranked = expect_rows(
        &mut page,
        &first_rows.iter().map(String::as_str).collect::<Vec<_>>(),
    );
    page.press("Next");
    page.press("Complete target");
    page.wait_for("complete from queue", |nodes| {
        nodes
            .native_commands
            .iter()
            .any(|name| name.as_ref() == "live-complete")
            .then_some(())
    });
    page.press("Skip listing");
    page.wait_for("skip one listing", |nodes| {
        (nodes.count_text("Verified new listings: 3") == 1).then_some(())
    });
    page.press("Dismiss opportunities");
    page.wait_for("dismissed opportunity panel", |nodes| {
        (nodes.count_text("Verified new listings: 3") == 0).then_some(())
    });

    let mut paths = vec![root.path().join("build-library.v1.json")];
    paths.extend(
        [
            (Realm::Cn, &low),
            (Realm::Cn, &high),
            (Realm::Global, &normal),
        ]
        .map(|(realm, id)| {
            root.path()
                .join("market/live-batches")
                .join(realm.profile())
                .join(format!("{id}.json"))
        }),
    );
    let files: Vec<_> = paths.iter().map(|path| fs::read(path).unwrap()).collect();
    drop((page, cn, global, persisted));

    let reopened = store(root.path());
    let (mut cold, cold_focus, cold_chime) = preview(root.path());
    cold.press("Official marketplace");
    let realms = [
        (
            Realm::Cn,
            "China match",
            41,
            2,
            10,
            ["Target: cn-low · Batch 2", "Target: cn-high · Batch 1"].as_slice(),
        ),
        (
            Realm::Global,
            "Global match",
            42,
            1,
            2,
            ["Target: global-normal · Batch 1"].as_slice(),
        ),
    ];
    for (realm, matched_name, amount, target_count, hit_count, matches) in realms {
        let mut saved = Sessions::default();
        saved.read_targets(&reopened, realm);
        let state = saved.state(realm);
        let targets = state["targets"].as_array().unwrap();
        assert_eq!(targets.len(), target_count);
        assert!(
            targets
                .iter()
                .all(|target| target["phase"] == "paused" && target["rows"] == json!([]))
        );
        let history: Vec<_> = targets
            .iter()
            .flat_map(|target| target["opportunities"].as_array().unwrap())
            .collect();
        assert_eq!(history.len(), hit_count);
        assert!(
            history
                .iter()
                .any(|hit| hit["listing"]["name"] == matched_name)
        );

        show_realm(&mut cold, realm, &saved);
        cold.press("Live monitoring");
        cold.wait_for("paused restored Live target", |nodes| {
            (nodes.count_text("Live target paused") > 0).then_some(())
        });
        cold.press("Opportunity history");
        if realm == Realm::Cn {
            // The newer high-priority batch can fill the virtual list's first viewport.
            // Report a scroll to the end just as a native host would for older history.
            let (list, end) = cold.wait_for("scrollable China opportunity history", |nodes| {
                let card = nodes
                    .enabled("View opportunity: high-6")
                    .or_else(|| nodes.enabled("View opportunity: reserve-cn"))?;
                nodes.vertical_scroll_end_from(card)
            });
            cold.control.scroll(list, end, 0);
            cold.flush();
        }
        let summary = format!("{matched_name} · {amount} exalted");
        cold.wait_for(&summary, |nodes| {
            (nodes
                .text_in_order()
                .filter(|&text| text == summary)
                .count()
                == 1)
                .then_some(())
        });
        cold.press("View opportunity: shared");
        for &label in matches {
            cold.wait_for(label, |nodes| {
                nodes
                    .text_in_order()
                    .any(|text| text == label)
                    .then_some(())
            });
        }
    }
    cold.flush();
    assert_eq!(alert_windows(&cold.mounted).count(), 0);
    assert!(cold_focus.try_recv().is_err() && cold_chime.try_recv().is_err());
    let live_commands: Vec<_> = cold
        .mounted
        .native_commands
        .iter()
        .filter(|name| name.starts_with("live-"))
        .map(AsRef::as_ref)
        .collect();
    assert_eq!(live_commands, ["live-read"; 4]);
    for (path, before) in paths.iter().zip(files) {
        assert_eq!(fs::read(path).unwrap(), before);
    }

    let evidence = json!({
        "arch": std::env::consts::ARCH, "os": std::env::consts::OS,
        "surface": "compiled NSH market and panel mount commands, no native windows",
        "foreground": "simulated native grant; denied hit did not open a panel or request sound",
        "window": {"kind": "panel", "level": "floating", "activate": false, "focusRequests": 0},
        "separateEqualListingIds": first_rows, "priorityAndFairness": ranked, "afterStoppingHighTarget": reranked,
        "cold": {"pausedTargets": {"cn": 2, "global": 1}, "verifiedHistory": {"cn": 10, "global": 2},
            "scrolledChinaHistory": true, "visibleSharedListings": {"cn": "China match · 41 exalted", "global": "Global match · 42 exalted"},
            "sharedListingMatches": {"cn": 2, "global": 1}, "liveCommands": live_commands,
            "panels": 0, "foregroundChecks": 0, "chimeRequests": 0, "storedBytesUnchanged": true},
    });
    if let Some(path) = std::env::var_os("SUPERPOE_NSH_LIVE_OPPORTUNITY_EVIDENCE") {
        fs::write(
            PathBuf::from(path),
            serde_json::to_vec_pretty(&evidence).unwrap(),
        )
        .unwrap();
    }
    println!("PASS Live opportunity panel: {evidence}");
}
