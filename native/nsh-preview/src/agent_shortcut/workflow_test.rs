use crate::headless_preview_test::{Page, isolated_host, preview_config};
use nsh_core::{
    EventKind, EventPayload, KeyEvent, PayloadValue, ROOT_ID,
    desktop::{DesktopCommand, Shortcut, WindowRequest},
    platform::Os,
};
use nsh_engine::HostCall;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::mpsc,
    time::Duration,
};

const DEFAULT: &str = "Ctrl+Shift+F8";
const CONFLICT: &str = "Alt+Super+F9";
const BUILD: &str = "Stormweaver file fixture";
const QUESTION: &str = "What is my current effective hit pool?";
const QUICK: &str = "agent-quick-question";

fn start(root: &Path, fixture: &str) -> (Page, mpsc::Receiver<HostCall>, crate::TimerGuard) {
    let (host, capabilities, timer) = isolated_host(root);
    let fixture = fixture.to_owned();
    host.handle("build.pick", move |call| call.resolve(json!(fixture)));
    host.handle("settings.read", |call| {
        call.resolve(json!({
            "language": "en", "defaultRealm": "global", "confirmUnsavedExit": true,
        }))
    });
    host.handle("agent.model.settings", |call| call.resolve(json!({
        "baseUrl": "http://127.0.0.1:1/v1", "model": "assistant-shortcut-fixture", "hasApiKey": false,
    })));
    let (requests, read) = mpsc::channel();
    host.handle("agent.model.stream", move |call| {
        let _ = requests.send(call);
    });
    let mut config = preview_config(host, capabilities);
    config.environment.os = Os::MacOs;
    (Page::start(config), read, timer)
}

fn shown(page: &mut Page, text: &str) {
    page.wait_for(text, |nodes| (nodes.count_text(text) > 0).then_some(()));
}

fn enter_text(page: &mut Page, label: &str, text: &str, count: u32) {
    let input = page.wait_for(label, |nodes| nodes.enabled(label));
    page.control.dispatch_event(
        input,
        EventKind::ChangeText,
        EventPayload::Text {
            text: text.into(),
            count,
        },
    );
}

fn register(page: &mut Page, accelerator: &str, accepted: bool) -> u32 {
    let expected = Shortcut::parse(accelerator, true).unwrap();
    let id = page.wait_for(accelerator, |nodes| {
        nodes.desktop.iter().find_map(|(_, command)| match command {
            DesktopCommand::RegisterGlobalShortcut { id, shortcut } if *shortcut == expected => {
                Some(*id)
            }
            _ => None,
        })
    });
    page.control.dispatch_event(
        ROOT_ID,
        EventKind::Menu,
        EventPayload::Map(vec![
            ("id", PayloadValue::Number(f64::from(id))),
            ("registered", PayloadValue::Bool(accepted)),
        ]),
    );
    id
}

fn released(page: &mut Page, registration: u32) {
    page.wait_for("unregister the active shortcut after disabling", |nodes| {
        nodes.desktop.iter().any(|(_, command)| {
        matches!(command, DesktopCommand::UnregisterGlobalShortcut(id) if *id == registration)
    }).then_some(())
    });
}

fn trigger(page: &Page, id: u32) {
    page.control.dispatch_event(
        ROOT_ID,
        EventKind::Menu,
        EventPayload::Map(vec![("id", PayloadValue::Number(f64::from(id)))]),
    );
}

fn ask_about_current_build(page: &mut Page, model: &mpsc::Receiver<HostCall>) -> f64 {
    shown(page, &format!("Current build: {BUILD}"));
    let question = page.wait_for("quick question input", |nodes| nodes.enabled("Question"));
    assert!(page.mounted.has_autofocus(question));
    let window = page.wait_for("floating quick question window", |nodes| {
        nodes.desktop.iter().find_map(|(id, command)| {
            let DesktopCommand::OpenWindow(open) = command else {
                return None;
            };
            (open.options.id == QUICK).then_some(*id)
        })
    });
    page.wait_for("quick question window focus request", |nodes| {
        nodes
            .desktop
            .iter()
            .any(|(id, cmd)| {
                *id == window && matches!(cmd, DesktopCommand::Request(WindowRequest::Focus))
            })
            .then_some(())
    });
    assert!(
        model.try_recv().is_err(),
        "the shortcut itself must not submit a question"
    );
    enter_text(page, "Question", QUESTION, 1);
    page.press("Send question");
    shown(page, &format!("Question snapshot: {BUILD} · r0"));

    let first = model
        .recv_timeout(Duration::from_secs(20))
        .expect("no model request from the quick question");
    let request = &first.data()["request"];
    let messages = request["messages"].as_array().unwrap();
    assert!(
        messages[0]["content"]
            .as_str()
            .unwrap()
            .contains("A current build snapshot is available.")
    );
    assert_eq!(
        messages.last().unwrap(),
        &json!({"role": "user", "content": QUESTION})
    );
    assert!(
        request["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|tool| tool["function"]["name"] == "get_build_summary")
    );
    first.resolve(json!({"frames":[{"choices":[{"index":0,
        "delta":{"tool_calls":[{"index":0,"id":"effective-hit-pool","type":"function",
            "function":{"name":"get_build_summary","arguments":"{\"metrics\":[\"TotalEHP\"]}"}}]},
        "finish_reason":"tool_calls"}]}]}));

    let second = model
        .recv_timeout(Duration::from_secs(70))
        .expect("no result from the current build calculation");
    let messages = second.data()["request"]["messages"].as_array().unwrap();
    let tool = messages.last().unwrap();
    assert_eq!(tool["role"], "tool");
    assert_eq!(tool["tool_call_id"], "effective-hit-pool");
    let result: Value = serde_json::from_str(tool["content"].as_str().unwrap()).unwrap();
    assert_eq!(result["source"], "PoB2", "tool reply: {result}");
    let ehp = result["values"]["TotalEHP"].as_f64().unwrap();
    assert!(
        (ehp - 17986.370408145).abs() < 1e-8,
        "wrong current build EHP: {ehp}"
    );
    second.resolve(json!({"frames":[{"choices":[{"index":0,"delta":{"content":"Read the current build's effective hit pool."},"finish_reason":"stop"}]}]}));
    shown(page, &format!("Current conversation: {QUESTION}"));
    shown(page, "Read the current build's effective hit pool.");
    page.press("Continue in assistant");
    page.wait_for(
        "reply retained in the main assistant after closing the quick window",
        |nodes| {
            (nodes.enabled("Close quick question").is_none()
                && nodes.count_text("Read the current build's effective hit pool.") > 0)
                .then_some(())
        },
    );
    ehp
}

#[test]
#[ignore = "exercises the compiled UI and writes isolated shortcut evidence"]
fn quick_question_uses_current_build_after_a_registration_conflict() {
    let output = PathBuf::from(std::env::var_os("SUPERPOE_AGENT_SHORTCUT_EVIDENCE").unwrap());
    let profile = tempfile::tempdir_in(&output).unwrap();
    let root = profile.path();
    let fixture = include_str!("../../fixtures/damage-report-stormweaver.spoe");
    let settings = root.join("agent-shortcut.v1.json");
    let (mut page, model, timer) = start(root, fixture);
    page.press("App settings");
    page.press("PoE2 assistant");
    shown(&mut page, "Quick question shortcut: Off");
    assert!(!settings.exists());
    enter_text(&mut page, "Shortcut keys", "Shift+F8", 1);
    page.press("Enable quick question");
    shown(&mut page, "Enter a valid shortcut, such as Ctrl+Shift+F8.");
    assert!(!settings.exists());
    assert!(
        !page
            .mounted
            .desktop
            .iter()
            .any(|(_, c)| matches!(c, DesktopCommand::RegisterGlobalShortcut { .. }))
    );

    enter_text(&mut page, "Shortcut keys", DEFAULT, 2);
    page.press("Enable quick question");
    let active = register(&mut page, DEFAULT, true);
    shown(&mut page, &format!("Quick question shortcut: {DEFAULT}"));
    let saved = fs::read(&settings).unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&saved).unwrap(),
        json!({"enabled": true, "accelerator": DEFAULT})
    );

    let input = page.wait_for("shortcut capture", |nodes| nodes.enabled("Shortcut keys"));
    let mut key = KeyEvent::default();
    key.key = "F9".into();
    key.code = "F9".into();
    key.modifiers.alt = true;
    key.modifiers.cmd = true;
    page.control
        .dispatch_event(input, EventKind::KeyDown, EventPayload::Key(key));
    page.press("Apply shortcut");
    let rejected = register(&mut page, CONFLICT, false);
    let platform = if cfg!(windows) { "Windows" } else { "macOS" };
    shown(
        &mut page,
        &format!("{platform} could not register that shortcut. Try a different key combination."),
    );
    assert_eq!(
        page.mounted
            .count_text(&format!("Quick question shortcut: {DEFAULT}")),
        1
    );
    assert_eq!(fs::read(&settings).unwrap(), saved);
    assert!(
        !page.mounted.desktop.iter().any(
            |(_, c)| matches!(c, DesktopCommand::UnregisterGlobalShortcut(id) if *id == active)
        )
    );

    page.press("Close settings");
    page.press("Open .spoe…");
    page.wait_for("imported build workspace", |nodes| {
        nodes.enabled("Analysis")
    });
    trigger(&page, rejected);
    page.flush();
    assert_eq!(
        page.mounted.count_text(&format!("Current build: {BUILD}")),
        0
    );
    trigger(&page, active);
    trigger(&page, active);
    let quick_window = page.wait_for("quick question opened once", |nodes| {
        nodes
            .desktop
            .iter()
            .find_map(|(id, command)| match command {
                DesktopCommand::OpenWindow(open) if open.options.id == QUICK => Some(*id),
                _ => None,
            })
    });
    let initial_focuses = page.wait_for("quick question initial focus", |nodes| {
        let count = nodes
            .desktop
            .iter()
            .filter(|(id, command)| {
                *id == quick_window
                    && matches!(command, DesktopCommand::Request(WindowRequest::Focus))
            })
            .count();
        (count > 0).then_some(count)
    });
    trigger(&page, active);
    page.wait_for(
        "repeat shortcut focuses the existing quick question",
        |nodes| {
            (nodes
                .desktop
                .iter()
                .filter(|(id, command)| {
                    *id == quick_window
                        && matches!(command, DesktopCommand::Request(WindowRequest::Focus))
                })
                .count()
                > initial_focuses)
                .then_some(())
        },
    );
    assert_eq!(
        page.mounted
            .desktop
            .iter()
            .filter(|(_, command)| {
                matches!(command, DesktopCommand::OpenWindow(open) if open.options.id == QUICK)
            })
            .count(),
        1,
        "repeat shortcuts must not create or reposition another window"
    );
    let ehp = ask_about_current_build(&mut page, &model);
    let history: Value =
        serde_json::from_slice(&fs::read(root.join("agent-history.v1.json")).unwrap()).unwrap();
    let turn = &history["sessions"][0]["turns"][0];
    assert_eq!(turn["question"], QUESTION);
    assert_eq!(turn["build"]["name"], BUILD);
    assert_eq!(turn["build"]["revision"], 0);
    assert_eq!(turn["metrics"][0]["value"], ehp);
    assert!(!root.join("build-library.v1.json").exists());
    drop((page, timer));

    let (mut cold, _, _timer) = start(root, fixture);
    let restored = register(&mut cold, DEFAULT, true);
    cold.press("App settings");
    cold.press("PoE2 assistant");
    shown(&mut cold, &format!("Quick question shortcut: {DEFAULT}"));
    cold.press("Disable quick question");
    released(&mut cold, restored);
    shown(&mut cold, "Quick question shortcut: Off");
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&settings).unwrap()).unwrap(),
        json!({"enabled": false, "accelerator": DEFAULT})
    );
    trigger(&cold, restored);
    cold.flush();
    assert!(
        !cold.mounted.desktop.iter().any(
            |(_, c)| matches!(c, DesktopCommand::OpenWindow(open) if open.options.id == QUICK)
        )
    );

    let evidence = json!({
        "platform": std::env::consts::OS, "architecture": std::env::consts::ARCH,
        "environment": "NSH macOS desktop environment with simulated desktop registration and press events",
        "defaultDisabled": true, "invalidCombinationRejected": true,
        "registered": DEFAULT, "conflictingReplacement": CONFLICT, "conflictPreservedRegistrationAndSettings": true,
        "rejectedPressIgnored": true, "restoredAfterRestart": true, "disabledAndUnregistered": true, "disabledPressIgnored": true,
        "openedQuickQuestion": {"windowId": QUICK, "requestedFocus": true, "inputAutofocus": true, "noSubmissionOnOpen": true},
        "build": {"name": BUILD, "revision": 0, "fixtureSha256": format!("{:x}", Sha256::digest(fixture.replace("\r\n", "\n").as_bytes())),
            "effectiveHitPool": ehp, "historyRetainedBuild": true, "buildLibraryUnchanged": true},
        "replyContinuedInMainAssistant": true, "modelTransport": "fixture responses to host calls; PoB2 calculation uses normal LuaJIT sidecar",
    });
    fs::write(
        output.join("agent-shortcut-verification.json"),
        format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
    )
    .unwrap();
    println!(
        "PASS assistant shortcut: settings, conflict preserves the working key, reopening registers it, disable releases it"
    );
    println!(
        "PASS quick question: {BUILD} r0, PoB2 EHP {ehp:.2}, same reply in the main assistant"
    );
}
