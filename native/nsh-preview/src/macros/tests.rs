use super::*;

fn definition() -> Definition {
    serde_json::from_value(json!({
        "id":"one","name":"Test","enabled":true,"inputMode":"keyboard",
        "trigger":{"device":"keyboard","code":"vk:117","label":"F6"},
        "execution":{"mode":"count","count":2},
        "steps":[{"id":"step-1","waitAfterMs":100,"action":{"device":"keyboard","type":"click","code":"vk:65","label":"A"}}]
    })).unwrap()
}

fn service(root: &Path) -> Service {
    Service::open(HostChannel::new(), root, root).unwrap()
}

#[test]
fn saves_atomically_and_never_rearms_on_start_or_overwrites_invalid_data() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = service(dir.path());
    assert!(s.config.game_only && !s.keys.active());
    let mut item = definition();
    s.command(Command::Save(item.clone())).unwrap();
    s.command(Command::SetGlobalEnabled(true)).unwrap();
    assert!(s.keys.active());
    item.id = "another".into();
    assert!(s.command(Command::Save(item.clone())).is_err());
    item.name = "Other".into();
    item.steps[0].wait_after_ms = 60_001;
    assert!(s.command(Command::Save(item.clone())).is_err());
    item.steps[0].wait_after_ms = 0;
    item.steps[0].action.input.code = "vk:1".into();
    assert!(s.command(Command::Save(item)).is_err());
    let saved = Config::load(&s.path).unwrap();
    assert_eq!(saved.macros.len(), 1);
    assert!(!saved.global_enabled);
    std::fs::write(&s.path, "broken").unwrap();
    assert!(Service::open(HostChannel::new(), dir.path(), dir.path()).is_err());
    assert_eq!(std::fs::read_to_string(&s.path).unwrap(), "broken");
}

#[test]
fn explicit_capture_and_recording_do_not_execute_and_leave_disarms_them() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = service(dir.path());
    let item = definition();
    let trigger = item.trigger.clone().unwrap();
    let step = item.steps[0].action.input.clone();
    s.command(Command::Save(item)).unwrap();
    s.command(Command::SetGlobalEnabled(true)).unwrap();
    let now = Instant::now();
    s.command(Command::CaptureTrigger(Device::Keyboard))
        .unwrap();
    s.input(trigger.clone(), now);
    assert!(s.capture.is_none() && s.runs.is_empty());
    let record = || {
        serde_json::from_value(json!({"action":"startRecording","value":{
        "macroId":"one","mode":"keyboard","triggerCode":"vk:117"}}))
        .unwrap()
    };
    s.command(record()).unwrap();
    s.input(trigger.clone(), now);
    s.input(step, now);
    let state = s.command(Command::StopRecording).unwrap();
    assert_eq!(state["steps"].as_array().unwrap().len(), 1);
    assert_eq!(state["steps"][0]["action"]["code"], "vk:65");
    assert_eq!(state["steps"][0]["waitAfterMs"], 500);
    assert!(s.runs.is_empty());
    s.command(record()).unwrap();
    s.command(Command::Leave).unwrap();
    assert!(s.listening().is_none() && s.last_input.is_null());
    s.input(trigger.clone(), now);
    s.input(trigger, now);
    assert_eq!(s.runs.len(), 1);
    assert!(s.last_input.is_null());
    s.command(Command::SetGlobalEnabled(false)).unwrap();
    assert!(s.runs.is_empty() && !s.keys.active());
}

#[test]
fn count_wait_button_release_and_continuous_toggle_without_real_input() {
    let mut item = definition();
    let now = Instant::now();
    let mut run = Run::new(&item, now);
    let mut outputs = vec![];
    let mut out = |key: &Input, down: bool| {
        outputs.push((key.code.clone(), down));
        Ok(())
    };
    for ms in [0, 50, 100, 150, 200] {
        assert_eq!(
            run.advance(&item, now + Duration::from_millis(ms), &mut out)
                .unwrap(),
            ms < 200
        );
    }
    assert_eq!(outputs, [("vk:65".into(), true), ("vk:65".into(), true)]);
    let mut pad = item.clone();
    pad.steps[0].action.input = Input {
        device: Device::Controller,
        code: "button:a".into(),
        label: "A".into(),
    };
    assert!(!pad.ready(false));
    let mut run = Run::new(&pad, now);
    run.advance(&pad, now, |_, down| {
        assert!(down);
        Ok(())
    })
    .unwrap();
    assert_eq!(run.held.as_deref(), Some("button:a"));
    run.advance(&pad, now + Duration::from_millis(49), |_, _| panic!())
        .unwrap();
    run.advance(&pad, now + Duration::from_millis(50), |_, down| {
        assert!(!down);
        Ok(())
    })
    .unwrap();
    assert!(run.held.is_none());
    let root = tempfile::tempdir().unwrap();
    let mut s = service(root.path());
    item.execution.mode = "continuous".into();
    item.steps[0].wait_after_ms = 0;
    let trigger = item.trigger.clone().unwrap();
    s.command(Command::Save(item.clone())).unwrap();
    s.command(Command::SetGlobalEnabled(true)).unwrap();
    s.input(trigger.clone(), now);
    assert_eq!(s.runs.len(), 1);
    s.input(trigger, now);
    assert!(s.runs.is_empty());
    item.steps.clear();
    assert!(!item.ready(true));
}

#[test]
fn manual_start_requires_armed_configured_idle_device_but_not_a_trigger() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = service(dir.path());
    let toggle = || serde_json::from_value(json!({"action":"toggleGlobalEnabled"})).unwrap();
    let start = || serde_json::from_value(json!({"action":"start","value":"one"})).unwrap();
    let mut item = definition();
    item.trigger = None;
    s.command(Command::SetGameOnly(false)).unwrap();
    s.command(Command::Save(item.clone())).unwrap();
    assert!(s.command(start()).is_err());
    assert_eq!(s.command(toggle()).unwrap()["globalEnabled"], true);
    assert!(!s.keys.active());
    assert!(s.command(Command::Start("missing".into())).is_err());
    item.enabled = false;
    s.command(Command::Save(item.clone())).unwrap();
    assert!(s.command(start()).is_err());
    item.enabled = true;
    item.input_mode = Device::Controller;
    s.command(Command::Save(item.clone())).unwrap();
    assert!(s.command(start()).is_err());
    item.input_mode = Device::Keyboard;
    let steps = std::mem::take(&mut item.steps);
    s.command(Command::Save(item.clone())).unwrap();
    assert!(s.command(start()).is_err());
    item.steps = steps;
    s.command(Command::Save(item.clone())).unwrap();
    s.command(Command::CaptureTrigger(Device::Keyboard))
        .unwrap();
    assert!(s.command(start()).is_err());
    s.command(Command::CancelCapture).unwrap();
    s.command(start()).unwrap();
    let state = s.command(start()).unwrap();
    assert_eq!(state["runningMacroIds"], json!(["one"]));
    assert_eq!(state["pausedMacroIds"], json!([]));
    s.command(Command::Save(item)).unwrap();
    assert!(s.runs.is_empty());
    s.command(start()).unwrap();
    let state = s.command(toggle()).unwrap();
    assert_eq!(state["globalEnabled"], false);
    assert_eq!(state["runningMacroIds"], json!([]));
}

#[test]
fn background_ignores_trigger_edges_and_preserves_remaining_wait_until_resume() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = service(dir.path());
    let mut item = definition();
    item.execution.mode = "continuous".into();
    let trigger = item.trigger.clone().unwrap();
    s.command(Command::Save(item.clone())).unwrap();
    s.command(Command::SetGlobalEnabled(true)).unwrap();
    let now = Instant::now();
    let at = |ms| now + Duration::from_millis(ms);
    s.input(trigger.clone(), now);
    s.runs[0].advance(&item, now, |_, _| Ok(())).unwrap();
    assert!(!s.sync_scope(at(40), None));
    s.input(trigger.clone(), at(50));
    assert_eq!(s.snapshot()["pausedMacroIds"], json!(["one"]));
    assert!(!s.sync_scope(at(500), None));
    let game = |pid| price_hotkey::GameWindow {
        hwnd: std::ptr::null_mut(),
        pid,
    };
    assert!(s.sync_scope(at(1000), Some(game(1))));
    assert_eq!(s.snapshot()["pausedMacroIds"], json!([]));
    s.runs[0].advance(&item, at(1059), |_, _| panic!()).unwrap();
    s.runs[0].advance(&item, at(1060), |_, _| Ok(())).unwrap();
    assert_eq!(s.runs[0].iteration, 1);
    assert!(!s.sync_scope(at(1100), Some(game(2))));
    assert!(s.runs.is_empty());
    s.input(trigger.clone(), now);
    assert!(!s.sync_scope(now, None));
    let state = s.command(Command::Stop(item.id.clone())).unwrap();
    assert_eq!(state["pausedMacroIds"], json!([]));
    s.input(trigger, now);
    assert!(!s.sync_scope(now, None));
    let state = s.command(Command::SetGameOnly(false)).unwrap();
    assert_eq!(state["pausedMacroIds"], json!([]));
    assert_eq!(state["runningMacroIds"], json!(["one"]));
    s.command(Command::Delete(item.id)).unwrap();
    assert!(s.runs.is_empty());
}

#[test]
fn pausing_releases_a_controller_click_once_without_replaying_it() {
    let mut item = definition();
    item.execution.count = 1;
    item.steps[0].action.input = Input {
        device: Device::Controller,
        code: "button:a".into(),
        label: "A".into(),
    };
    let now = Instant::now();
    let mut run = Run::new(&item, now);
    run.advance(&item, now, |_, down| {
        assert!(down);
        Ok(())
    })
    .unwrap();
    run.pause(&item, now, |code| {
        assert_eq!(code, "button:a");
        Ok(())
    })
    .unwrap();
    run.pause(&item, now, |_| panic!()).unwrap();
    assert!(run.held.is_none());
    assert!(
        !run.advance(&item, now + Duration::from_millis(100), |_, _| panic!())
            .unwrap()
    );
}

#[test]
fn workspace_creates_saves_reopens_and_deletes_a_sprite() {
    use crate::headless_preview_test::{Page, isolated_host, preview_config};
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let (control, subscriptions) = mpsc::channel();
    let _worker = start(&host, dir.path(), dir.path(), move |sink| {
        control.send(sink).map_err(|e| e.to_string())
    });
    caps.host
        .extend(["macros.command".into(), "autoPotion.command".into()]);
    let mut page = Page::start(preview_config(host, caps));
    page.press("Key Sprites");
    page.press("Enable auto potion");
    page.wait_for("separate auto potion switch", |nodes| {
        nodes
            .enabled("Disable auto potion")
            .and(nodes.enabled("Key sprites disabled"))
    });
    let sink = subscriptions
        .recv_timeout(Duration::from_secs(2))
        .unwrap()
        .unwrap();
    sink.send(crate::overlays::ResourceSample {
        at: Instant::now(),
        foreground_pid: None,
        result: Ok(json!({
            "life":{"current":54,"maximum":100,"percent":54},
            "mana":{"current":30,"maximum":100,"percent":30},
            "updatedAt":1,
        })),
    })
    .unwrap();
    page.press("Open auto potion settings");
    page.wait_for("default resource thresholds", |nodes| {
        (nodes.input_value("Life threshold") == Some("60")
            && nodes.input_value("Mana threshold") == Some("35")
            && nodes.count_text("54%") == 1
            && nodes.count_text("30%") == 1
            && nodes.count_text("Reading resources. Triggers paused while the game is in the background.") == 1)
            .then_some(())
    });
    let life = page.wait_for("life input", |nodes| nodes.enabled("Life threshold"));
    page.control.dispatch_event(
        life,
        nsh_core::EventKind::ChangeText,
        nsh_core::EventPayload::Text {
            text: "68".into(),
            count: 1,
        },
    );
    page.control.dispatch_event(
        life,
        nsh_core::EventKind::Blur,
        nsh_core::EventPayload::None,
    );
    page.flush();
    page.press("Life · Input");
    page.press("Life · Keyboard");
    page.wait_for("unbound keyboard", |nodes| {
        (nodes.count_text("Set key") == 1).then_some(())
    });
    page.press("Close auto potion settings");
    page.wait_for("dismiss potion dialog", |nodes| {
        nodes.input_value("Life threshold").is_none().then_some(())
    });
    page.press("Open auto potion settings");
    page.wait_for("saved keyboard and threshold", |nodes| {
        (nodes.input_value("Life threshold") == Some("68") && nodes.count_text("Set key") == 1)
            .then_some(())
    });
    page.press("Life · Input");
    page.press("Life · Controller");
    page.wait_for("restored controller", |nodes| {
        (nodes.count_text("Controller · D-pad left") == 1).then_some(())
    });
    page.press("Close auto potion settings");
    page.wait_for("dismiss restored potion dialog", |nodes| {
        nodes.input_value("Life threshold").is_none().then_some(())
    });
    let stored = potion::Potions::open(dir.path()).unwrap().state();
    assert_eq!(stored["config"]["life"]["thresholdPercent"], 68);
    assert_eq!(stored["config"]["life"]["binding"]["code"], "dpad:left");
    page.press("Disable auto potion");
    page.wait_for("auto potion disabled", |nodes| {
        nodes.enabled("Enable auto potion")
    });
    assert!(
        subscriptions
            .recv_timeout(Duration::from_secs(2))
            .unwrap()
            .is_none()
    );
    page.press("Open controller setup");
    page.press("Close controller setup");
    page.press("New sprite");
    page.press("Back to key sprites");
    page.press("Save and leave");
    page.press("Open Quick action 1");
    page.press("Edit trigger key");
    page.wait_for("trigger editor", |nodes| nodes.enabled("Set trigger key"));
    page.press("Done");
    page.press("Edit input device");
    page.press("Controller");
    page.press("Done");
    page.press("Back to key sprites");
    page.press("Leave without saving");
    page.press("Key sprites disabled");
    page.wait_for("no steps, no manual start", |nodes| {
        (nodes.count_text("Setup needed") == 1
            && nodes.enabled("Start sprite: Quick action 1").is_none())
        .then_some(())
    });
    page.press("More actions: Quick action 1");
    page.press("Disable sprite: Quick action 1");
    page.wait_for("disabled sprite", |nodes| {
        (nodes.count_text("Setup needed") == 0 && nodes.count_text("Disabled") > 0).then_some(())
    });
    page.press("More actions: Quick action 1");
    page.press("Delete sprite: Quick action 1");
    page.press("Confirm delete sprite");
    page.wait_for("empty sprite list", |nodes| nodes.enabled("Create sprite"));
    assert!(
        Config::load(&dir.path().join("macros/macros.v1.json"))
            .unwrap()
            .macros
            .is_empty()
    );
}
