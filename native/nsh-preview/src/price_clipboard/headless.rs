use crate::headless_preview_test::{Page, isolated_host, preview_config};
use nsh_core::desktop::{DesktopCommand, WindowRequest};
use serde_json::{Value, json};

pub(crate) const ENGLISH: &str = "Item Class: Rings\r\nRarity: Rare\r\nFixture Ring\r\nAmethyst Ring\r\n--------\r\nItem Level: 82\r\n--------\r\n+33 to maximum Mana\r\n";
pub(crate) const SIMPLIFIED: &str = "物品类别：戒指\r\n稀有度：稀有\r\n夹具戒指\r\n紫晶戒指\r\n--------\r\n物品等级：82\r\n--------\r\n前缀词缀：+33(30–40) 最大魔力\r\n";
pub(crate) const TRADITIONAL: &str = "物品種類: 戒指\r\n稀有度: 稀有\r\n夾具戒指\r\n紫晶戒指\r\n--------\r\n物品等級: 82\r\n--------\r\n前綴詞綴: +33(30–40) 最大魔力\r\n";

pub(crate) fn verify_drafts(events: [Value; 3]) {
    let temp = tempfile::tempdir().unwrap();
    std::fs::write(
        temp.path().join("build-library.v1.json"),
        r#"{"schemaVersion":1,"builds":[],"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true}}"#,
    ).unwrap();
    let (host, capabilities, _timer) = isolated_host(temp.path());
    let mut config = preview_config(host.clone(), capabilities);
    config.environment.os = if cfg!(windows) {
        nsh_core::platform::Os::Windows
    } else {
        nsh_core::platform::Os::MacOs
    };
    let mut page = Page::start(config);
    page.wait_for("ready English workspace", |nodes| {
        nodes.enabled("Official marketplace")
    });
    if cfg!(windows) {
        for state in ["permission-mismatch", "copy-timeout"] {
            host.send("priceHotkey", json!({"state":state})).unwrap();
            page.wait_for("manual fallback after capture failure", |nodes| {
                nodes.enabled("Load item from current clipboard")
            });
        }
    }
    for (i, event) in events.into_iter().enumerate() {
        let text = event["text"].as_str().unwrap().to_owned();
        let component = if i == 0 {
            "superpoe.market-global"
        } else {
            "superpoe.market-cn"
        };
        if i == 1 {
            page.press("China realm");
            page.wait_for("China marketplace pane", |nodes| nodes.component(component));
        }
        host.send("priceHotkey", event).unwrap();
        let loaded = "Item loaded. The clipboard now contains the copied equipment.";
        page.wait_for(loaded, |nodes| {
            (nodes.count_text(loaded) == 1).then_some(())
        });
        page.wait_for(component, |nodes| nodes.component(component));
        page.flush();
        assert_eq!(
            page.mounted.input_value("Equipment text"),
            Some(text.as_str())
        );
        if cfg!(windows) {
            let trade = page.mounted.desktop.iter().find_map(|(id, command)| {
            matches!(command, DesktopCommand::OpenWindow(open) if open.options.id == "market-trade").then_some(id)
        }).expect("standalone price window");
            let focus: Vec<_> = page
                .mounted
                .desktop
                .iter()
                .filter_map(|(id, command)| {
                    matches!(command, DesktopCommand::Request(WindowRequest::Focus)).then_some(id)
                })
                .collect();
            assert!(!focus.is_empty() && focus.iter().all(|id| *id == trade));
            assert!(page.mounted.enabled("Return to game").is_some());
        } else {
            assert!(page.mounted.desktop.iter().any(|(_, command)| matches!(
                command,
                DesktopCommand::Request(WindowRequest::Focus)
            )));
        }
        host.send("priceHotkey", json!({"state":"clipboard-changed"}))
            .unwrap();
        page.wait_for("manual clipboard fallback after a change", |nodes| {
            nodes.enabled("Load item from current clipboard")
        });
        assert_eq!(
            page.mounted.input_value("Equipment text"),
            Some(text.as_str())
        );
    }
    page.flush();
    assert!(!page.mounted.native_commands.iter().any(|name| {
        matches!(
            name.as_ref(),
            "price-check" | "prepare-price-affixes" | "submit-price-affixes"
        )
    }));
}

#[test]
fn price_hotkey_events_fill_the_current_realms_draft_without_submitting() {
    let events = [ENGLISH, SIMPLIFIED, TRADITIONAL].map(|text| {
        let item = super::ownerless_equipment(text.to_owned()).unwrap();
        json!({"state":"captured", "text":item.text, "localized":item.localized, "clipboard":"kept"})
    });
    verify_drafts(events);
}

#[cfg(windows)]
#[test]
fn revised_affix_search_retains_choices_and_replaces_the_listing_batch() {
    use nsh_core::{EventKind, EventPayload};
    let temp = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(temp.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let mut config = preview_config(host.clone(), caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.wait_for("workspace", |nodes| nodes.enabled("Official marketplace"));
    host.send(
        "priceHotkey",
        json!({"state":"captured", "text":ENGLISH, "localized":false, "clipboard":"kept"}),
    )
    .unwrap();
    page.publish_global_market(
        "status",
        json!({"realm":"global", "state":"ready", "ready":true, "busy":false}),
    );
    page.press("Select league");
    page.flush();
    assert!(page.mounted.last_native_args.contains_key("price-leagues"));
    page.publish_global_market(
        "priceLeagues",
        json!({"realm":"cn", "ids":["Foreign league"]}),
    );
    assert!(page.mounted.enabled("Foreign league").is_none());
    page.publish_global_market(
        "priceLeagues",
        json!({"realm":"global", "ids":["Fixture league"]}),
    );
    page.press("Fixture league");
    page.press("Review price affixes");
    page.flush();
    page.publish_global_market(
        "priceAffixDraft",
        json!({
            "id":11,"realm":"global","league":"Fixture league","base":"Amethyst Ring","itemClass":"Rings",
            "rarity":"rare","localized":false,"modifiers":[
                {"text":"Mana","statId":"explicit.stat_1050105434","min":33},
                {"text":"Life","statId":"explicit.stat_3299347043","min":42}
            ]
        }),
    );
    page.press("Exclude Life");
    let submit = "Search with reviewed affixes";
    page.press(submit);
    page.flush();
    let command = "submit-price-affixes";
    assert_eq!(page.mounted.last_native_args[command]["id"], 11);
    page.publish_global_market(
        "priceAffixDraft",
        json!({"realm":"global", "league":"Fixture league", "previousId":11, "id":12}),
    );
    page.publish_global_market(
        "priceAffixDraft",
        json!({"realm":"global", "league":"Fixture league", "previousId":11, "id":13}),
    );
    page.publish_global_market(
        "priceResult",
        json!({
            "realm":"global","league":"Fixture league","total":1,"base":"Amethyst Ring","affixCount":1,"listingBatch":3,
            "listings":[{"id":"item-1","amount":2,"currency":"exalted","hideoutAvailable":false,
                "detail":{"name":"Ring","seller":"Fixture","sellerStatus":"afk","properties":[],"requirements":[],"modifiers":[]}}]
        }),
    );
    assert_eq!(page.mounted.count_text("Seller: Fixture · Away"), 1);
    assert_eq!(page.mounted.count_text("Unknown time"), 1);
    assert!(page.mounted.enabled("Visit hideout: #1").is_none());
    if page.mounted.enabled("Edit search conditions").is_some() {
        page.press("Edit search conditions");
        page.flush();
    }
    assert!(page.mounted.enabled("Include Life").is_some());
    let field = page.mounted.enabled("Minimum · Mana").unwrap();
    page.control.dispatch_event(
        field,
        EventKind::ChangeText,
        EventPayload::Text {
            text: "12".into(),
            count: 1,
        },
    );
    page.flush();
    assert!(page.mounted.enabled("View details #1").is_none());
    page.press(submit);
    page.flush();
    let updated = &page.mounted.last_native_args[command];
    assert_eq!(updated["id"], 12);
    assert_eq!(
        updated["selections"],
        json!([{"index":0, "id":"explicit.stat_1050105434", "range":{"min":12}}])
    );
}
