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
