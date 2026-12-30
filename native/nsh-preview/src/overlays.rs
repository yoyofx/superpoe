mod reader;
mod rules;
mod surface;
use crate::{bind, library, price_hotkey};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, mpsc},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{Foundation::RECT, UI::WindowsAndMessaging::GetClientRect};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct IconLayers {
    entities: bool,
    mechanics: bool,
    boss: bool,
}
impl Default for IconLayers {
    fn default() -> Self {
        Self {
            entities: false,
            mechanics: true,
            boss: true,
        }
    }
}
fn calculator_action() -> String {
    "toggle".into()
}
fn macros_action() -> String {
    "settings".into()
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(default, rename_all = "kebab-case", deny_unknown_fields)]
struct ToolbarVisibility {
    map_radar: bool,
    map_timer: bool,
    market_enhancement: bool,
    reference_browser: bool,
    macros: bool,
    equipment_calculator: bool,
}
impl Default for ToolbarVisibility {
    fn default() -> Self {
        Self {
            map_radar: true,
            map_timer: true,
            market_enhancement: true,
            reference_browser: true,
            macros: true,
            equipment_calculator: true,
        }
    }
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
struct ToolState {
    timer: bool,
    calculator: bool,
    macros: bool,
}
fn window_opacity() -> u8 {
    100
}
fn default_opacity() -> u8 {
    35
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    enabled: bool,
    radar: bool,
    marker_scale: u16,
    multi_route: bool,
    show_outline: bool,
    #[serde(default = "default_opacity")]
    outline_opacity: u8,
    #[serde(default = "window_opacity")]
    calculator_opacity: u8,
    #[serde(default = "window_opacity")]
    reference_opacity: u8,
    #[serde(default)]
    icon_layers: IconLayers,
    route_mode: String,
    route_target: String,
    radar_action: String,
    timer_action: String,
    #[serde(default = "calculator_action")]
    calculator_action: String,
    #[serde(default = "macros_action")]
    macros_action: String,
    #[serde(default)]
    toolbar_visibility: ToolbarVisibility,
}
impl Settings {
    fn validate(&self) -> Result<(), String> {
        if !(75..=150).contains(&self.marker_scale)
            || self.marker_scale % 5 != 0
            || !(5..=100).contains(&self.outline_opacity)
            || self.outline_opacity % 5 != 0
            || !(45..=100).contains(&self.calculator_opacity)
            || !(45..=100).contains(&self.reference_opacity)
            || self.route_target.len() > 2048
            || !matches!(self.route_mode.as_str(), "off" | "walk")
            || [
                &self.radar_action,
                &self.timer_action,
                &self.calculator_action,
                &self.macros_action,
            ]
            .iter()
            .any(|v| !matches!(v.as_str(), "settings" | "toggle"))
        {
            return Err("Invalid game overlay settings".into());
        }
        Ok(())
    }
    fn preferences(&self) -> Value {
        json!({"markerScale":self.marker_scale,"multiRoute":self.multi_route,"showOutline":self.show_outline,
            "calculatorOpacity":self.calculator_opacity,"referenceOpacity":self.reference_opacity,
            "outlineOpacity":self.outline_opacity,"iconLayers":self.icon_layers,
            "routeMode":self.route_mode,"radarAction":self.radar_action,"timerAction":self.timer_action,
            "calculatorAction":self.calculator_action,"macrosAction":self.macros_action,
            "toolbarVisibility":self.toolbar_visibility})
    }
}

pub(crate) struct ResourceSample {
    pub at: Instant,
    pub foreground_pid: Option<u32>,
    pub result: Result<Value, &'static str>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(Default))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolbarLabels {
    title: String,
    radar_title: String,
    menu_title: String,
    backdrop_title: String,
    quick_menu: String,
    menu_hint: String,
    features: [String; 6],
    off: String,
    on: String,
    open: String,
    connected: String,
    connecting: String,
    connection_failed: String,
    visible: String,
    hidden: String,
    open_settings: String,
    toggle_radar: String,
    toggle_timer: String,
    open_market: String,
    open_reference: String,
    toggle_macros: String,
    toggle_calculator: String,
    open_overlays: String,
    logo_hint: String,
}

enum Command {
    Change(Settings),
    RequestLabels,
    Labels(Arc<ToolbarLabels>),
    Resources(Option<mpsc::SyncSender<ResourceSample>>),
    TimerVisible(bool),
    CalculatorVisible(bool),
    MacrosEnabled(bool),
    Stop,
}

pub struct Worker(mpsc::Sender<Command>, Option<thread::JoinHandle<()>>);
impl Worker {
    pub fn resource_control(
        &self,
    ) -> impl Fn(Option<mpsc::SyncSender<ResourceSample>>) -> Result<(), String> + use<> {
        let tx = self.0.clone();
        move |sink| {
            tx.send(Command::Resources(sink))
                .map_err(|_| "资源读取服务不可用".into())
        }
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.0.send(Command::Stop);
        if let Some(handle) = self.1.take() {
            let _ = handle.join();
        }
    }
}
pub fn start(host: &HostChannel, root: &Path) -> Worker {
    let (tx, rx) = mpsc::channel();
    let worker = Worker(tx.clone(), {
        let host = host.clone();
        let root = root.to_owned();
        Some(thread::spawn(move || run(host, root, rx)))
    });
    let file = root.join("game-overlays.v1.json");
    let read = file.clone();
    let request = tx.clone();
    bind(host, "overlays.read", move |_| {
        // The UI subscribes before reading preferences, even if the file is invalid.
        request
            .send(Command::RequestLabels)
            .map_err(|_| "Overlay unavailable")?;
        if !read.try_exists().map_err(|e| e.to_string())? {
            return Ok(json!({}));
        }
        let mut value: Value = serde_json::from_str(&library::read_text(&read, 8192)?)
            .map_err(|_| "Invalid overlay preferences")?;
        if !value.is_object() {
            return Err("Invalid overlay preferences".into());
        }
        value["enabled"] = json!(false);
        value["radar"] = json!(false);
        value["routeTarget"] = json!("");
        let settings: Settings =
            serde_json::from_value(value).map_err(|_| "Invalid overlay preferences")?;
        settings.validate()?;
        Ok(settings.preferences())
    });
    let labels = tx.clone();
    host.handle("overlays.toolbarLabels", move |call| {
        let Ok(text) = ToolbarLabels::deserialize(call.data()) else {
            call.reject("Invalid toolbar labels");
            return;
        };
        if labels.send(Command::Labels(Arc::new(text))).is_ok() {
            call.resolve(Value::Null);
        } else {
            call.reject("Overlay unavailable");
        }
    });
    // Preserve the order of window lifecycle notifications, even on a quick reopen.
    for (name, command) in [
        (
            "overlays.timerVisible",
            Command::TimerVisible as fn(bool) -> Command,
        ),
        ("overlays.calculatorVisible", Command::CalculatorVisible),
        ("overlays.macrosEnabled", Command::MacrosEnabled),
    ] {
        let tx = tx.clone();
        host.handle(name, move |call| {
            if let Some(visible) = call.data().as_bool() {
                let _ = tx.send(command(visible));
                call.resolve(Value::Null);
            } else {
                call.reject("Invalid overlay tool state".to_string());
            }
        });
    }
    bind(host, "overlays.change", move |args| {
        let settings: Settings =
            serde_json::from_value(args).map_err(|_| "Invalid overlay settings")?;
        settings.validate()?;
        let preferences = settings.preferences().to_string();
        tx.send(Command::Change(settings))
            .map_err(|_| "Overlay unavailable")?;
        Ok(json!(
            library::write_atomic(&file, preferences.as_bytes()).is_ok()
        ))
    });
    worker
}
fn run(host: HostChannel, root: PathBuf, rx: mpsc::Receiver<Command>) {
    let mut settings = Settings::default();
    let mut tools = ToolState::default();
    let mut last = Value::Null;
    let mut surface: Option<surface::Surface> = None;
    let mut labels = None;
    let mut reader: Option<reader::Reader> = None;
    let mut retry = None;
    let mut check_clients = Instant::now();
    let mut background = None;
    let mut resources = None;
    let mut next_read = Instant::now();
    loop {
        let wait = if settings.enabled {
            Duration::from_millis(40)
        } else {
            Duration::from_secs(3600)
        };
        let wait = if resources.is_some() {
            wait.min(next_read.saturating_duration_since(Instant::now()))
        } else {
            wait
        };
        match rx.recv_timeout(wait) {
            Ok(Command::RequestLabels) => {
                let _ = host.send("overlayLabelsRequested", Value::Null);
                continue;
            }
            Ok(Command::Labels(next)) => {
                if let Some(view) = &mut surface {
                    view.set_labels(next.clone());
                }
                labels = Some(next);
                if !settings.enabled {
                    continue;
                }
            }
            Ok(Command::Resources(sink)) => {
                resources = sink;
                next_read = Instant::now();
                check_clients = next_read;
                retry = None;
            }
            Ok(Command::Change(next)) => {
                settings = next;
                retry = None;
            }
            Ok(Command::TimerVisible(visible)) => tools.timer = visible,
            Ok(Command::CalculatorVisible(visible)) => tools.calculator = visible,
            Ok(Command::MacrosEnabled(enabled)) => tools.macros = enabled,
            Ok(Command::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        let radar = settings.radar && settings.enabled;
        if !radar && resources.is_none() {
            reader = None;
            retry = None;
        }
        let previous = last.clone();
        let mut publish = |phase: &str, targets: &Value| {
            let status = json!({"phase":phase,"targets":targets});
            if last != status {
                let _ = host.send("overlayStatus", status.clone());
                last = status;
            }
        };
        if !settings.enabled {
            surface = None;
            publish("off", &json!([]));
            if resources.is_none() {
                continue;
            }
        }
        if let Some(view) = surface.as_mut() {
            view.pump(|action| {
                let _ = host.send("overlayClick", json!(action));
            });
        }
        let foreground = price_hotkey::foreground_game();
        if foreground.is_some() {
            check_clients = Instant::now();
            background = None;
        } else {
            if let Some(view) = surface.as_mut() {
                view.hide()
            }
            if (radar || resources.is_some()) && Instant::now() >= check_clients {
                check_clients = Instant::now() + Duration::from_secs(2);
                background = price_hotkey::game_windows()
                    .into_iter()
                    .next()
                    .map(|(game, _, _)| game);
                if background.is_none() {
                    reader = None;
                    retry = None;
                }
            }
            if !radar {
                publish("off", &json!([]));
            } else if background.is_none() {
                publish("waiting-game", &json!([]));
            } else {
                publish("waiting-focus", &previous["targets"]);
            }
        }
        if settings.enabled
            && foreground.is_some()
            && surface.is_none()
            && let Some(labels) = &labels
        {
            match surface::Surface::new(&root, labels.clone()) {
                Ok(view) => surface = Some(view),
                Err(error) => {
                    publish(error, &json!([]));
                    settings.enabled = false;
                    if resources.is_none() {
                        continue;
                    }
                }
            }
        }
        let sample_due = resources.is_some() && Instant::now() >= next_read;
        if let Some(game) = foreground.as_ref().or(background.as_ref())
            && (sample_due || (radar && foreground.is_some()))
        {
            if reader.as_ref().is_some_and(|r| r.pid != game.pid) {
                reader = None;
            }
            if reader.is_none()
                && retry.is_none_or(|(pid, at, _)| pid != game.pid || Instant::now() >= at)
            {
                if radar
                    && foreground.is_some()
                    && let Some(view) = surface.as_mut()
                {
                    publish("connecting", &json!([]));
                    view.show(game.hwnd, &Value::Null, &settings, "connecting", tools);
                }
                if let Some(sink) = &resources {
                    let _ = sink.try_send(ResourceSample {
                        at: Instant::now(),
                        foreground_pid: None,
                        result: Err("connecting"),
                    });
                }
                match reader::Reader::open(game, &root) {
                    Ok(r) => {
                        reader = Some(r);
                        retry = None
                    }
                    Err(reason) => {
                        let delay = if resources.is_some() { 2 } else { 10 };
                        retry = Some((
                            game.pid,
                            Instant::now() + Duration::from_secs(delay),
                            reason,
                        ));
                    }
                }
            }
        }
        if sample_due && let Some(sink) = &resources {
            let at = Instant::now();
            next_read = at + Duration::from_millis(100);
            let result = match &reader {
                Some(engine) => engine.resources(),
                None => Err(retry.map_or("waiting-game", |(_, _, reason)| reason)),
            };
            let _ = sink.try_send(ResourceSample {
                at,
                foreground_pid: foreground.as_ref().map(|g| g.pid),
                result,
            });
        }
        let (Some(game), Some(view)) = (foreground, surface.as_mut()) else {
            continue;
        };
        let mut frame = Value::Null;
        if radar {
            if let Some((_, _, reason)) = retry {
                publish(reason, &json!([]));
            }
            let mut bounds = RECT::default();
            if let Some(engine) = reader.as_mut()
                && unsafe { GetClientRect(game.hwnd, &mut bounds) } != 0
            {
                match engine.enable_radar(&root).and_then(|_| {
                    engine.frame(
                        bounds.right,
                        bounds.bottom,
                        &serde_json::to_string(&settings).unwrap(),
                    )
                }) {
                    Ok(value) => {
                        frame = value;
                        if frame["log"].is_array() {
                            let _ = host.send("radarLog", frame["log"].take());
                        }
                        publish(
                            frame["status"].as_str().unwrap_or("game-read"),
                            &frame["targets"],
                        )
                    }
                    Err(reason) => {
                        publish(reason, &json!([]));
                        if resources.is_none() {
                            reader = None;
                            retry =
                                Some((game.pid, Instant::now() + Duration::from_secs(10), reason));
                        }
                    }
                }
            }
        } else {
            publish("off", &json!([]))
        }
        view.show(
            game.hwnd,
            &frame,
            &settings,
            last["phase"].as_str().unwrap_or("off"),
            tools,
        );
    }
}

#[test]
fn preferences_do_not_reenable_capture_or_keep_instance_targets() {
    let mut settings = Settings {
        enabled: true,
        radar: true,
        route_mode: "walk".into(),
        route_target: "id".into(),
        marker_scale: 100,
        outline_opacity: default_opacity(),
        calculator_opacity: window_opacity(),
        reference_opacity: window_opacity(),
        radar_action: "settings".into(),
        timer_action: "toggle".into(),
        calculator_action: calculator_action(),
        macros_action: macros_action(),
        ..Default::default()
    };
    settings.validate().unwrap();
    for key in ["enabled", "radar", "routeTarget"] {
        assert!(settings.preferences().get(key).is_none());
    }
    let mut old = serde_json::to_value(&settings).unwrap();
    old.as_object_mut().unwrap().remove("outlineOpacity");
    old.as_object_mut().unwrap().remove("iconLayers");
    old.as_object_mut().unwrap().remove("calculatorOpacity");
    old.as_object_mut().unwrap().remove("referenceOpacity");
    old.as_object_mut().unwrap().remove("calculatorAction");
    old.as_object_mut().unwrap().remove("macrosAction");
    old.as_object_mut().unwrap().remove("toolbarVisibility");
    let restored: Settings = serde_json::from_value(old).unwrap();
    assert_eq!(settings.preferences(), restored.preferences());
    assert_eq!(restored.macros_action, "settings");
    assert!(restored.toolbar_visibility.macros);
    settings.toolbar_visibility.macros = false;
    settings.macros_action = "toggle".into();
    let saved = settings.preferences();
    assert_eq!(saved["toolbarVisibility"]["macros"], false);
    assert_eq!(saved["macrosAction"], "toggle");
    assert!(saved.get("macrosEnabled").is_none());
    settings.macros_action = "invalid".into();
    assert!(settings.validate().is_err());
    settings.macros_action = macros_action();
    settings.calculator_opacity = 44;
    assert!(settings.validate().is_err());
    settings.calculator_opacity = 45;
    settings.reference_opacity = 101;
    assert!(settings.validate().is_err());
    settings.reference_opacity = 65;
    assert!(settings.validate().is_ok());
    assert_eq!(settings.preferences()["referenceOpacity"], 65);
    for invalid in [0, 4, 36, 101] {
        settings.outline_opacity = invalid;
        assert!(settings.validate().is_err());
    }
    settings.outline_opacity = 35;
    for invalid in [0, 74, 99, 151] {
        settings.marker_scale = invalid;
        assert!(settings.validate().is_err())
    }
}

#[test]
fn toolbar_visibility_defaults_missing_features_and_rejects_invalid_entries() {
    let hidden: ToolbarVisibility = serde_json::from_value(json!({"map-timer": false})).unwrap();
    assert!(!hidden.map_timer);
    assert!(hidden.macros && hidden.equipment_calculator);
    for invalid in [json!({"macros": "true"}), json!({"unknown": true})] {
        assert!(serde_json::from_value::<ToolbarVisibility>(invalid).is_err());
    }
}

#[test]
fn radar_permission_hint_survives_focus_change_until_reconnected() {
    use crate::headless_preview_test::{Page, isolated_host, preview_config};
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("overlays.read", |call| {
        call.resolve(json!({"enabled":true,"radar":true}))
    });
    caps.host
        .extend(["overlays.read".into(), "overlays.change".into()]);
    let mut config = preview_config(host.clone(), caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.press("Game overlays");
    page.wait_for("overlay panel", |nodes| nodes.enabled("Disable overlays"));
    let status = |phase: &str| {
        let _ = host.send("overlayStatus", json!({"phase":phase,"targets":[]}));
    };
    let denied = "Windows denied access. Try Restart as administrator in Desktop & about.";
    let mismatch = "The game is running as administrator, but NSH is not. In Desktop & about, choose Restart as administrator, or run the game and launcher normally.";
    status("process-denied");
    page.wait_for("access denied", |nodes| {
        (nodes.count_text(denied) == 1).then_some(())
    });
    status("game-elevated");
    page.wait_for("elevation mismatch", |nodes| {
        (nodes.count_text(mismatch) == 1).then_some(())
    });
    status("waiting-focus");
    page.wait_for("hint while unfocused", |nodes| {
        (nodes.count_text("Waiting for focus") == 1 && nodes.count_text(mismatch) == 1)
            .then_some(())
    });
    status("connected");
    page.wait_for("cleared permission hint", |nodes| {
        (nodes.count_text("Connected") == 1 && nodes.count_text(mismatch) == 0).then_some(())
    });
}

#[test]
fn toolbar_labels_follow_language_changes_while_overlays_are_off() {
    use crate::headless_preview_test::{Page, isolated_host, preview_config};
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    let _worker = start(&host, dir.path());
    caps.host
        .extend(["overlays.read".into(), "overlays.toolbarLabels".into()]);
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"zh-rCN","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let (tx, rx) = mpsc::channel();
    host.handle("overlays.toolbarLabels", move |call| {
        tx.send(ToolbarLabels::deserialize(call.data()).unwrap())
            .unwrap();
        call.resolve(Value::Null);
    });
    let mut config = preview_config(host, caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.press("应用设置");
    let initial = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    page.press("English");
    let changed = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_ne!(initial.menu_title, changed.menu_title);
    assert_ne!(initial.features[0], changed.features[0]);
    assert_ne!(initial.toggle_radar, changed.toggle_radar);
    assert_ne!(initial.connected, changed.connected);
}

#[test]
fn toolbar_visibility_persists_and_macro_state_stays_session_only() {
    use crate::headless_preview_test::{Page, isolated_host, preview_config};
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let _worker = start(&host, dir.path());
    caps.host.extend([
        "overlays.read".into(),
        "overlays.change".into(),
        "overlays.macrosEnabled".into(),
        "overlays.toolbarLabels".into(),
    ]);
    let mut config = preview_config(host.clone(), caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.press("Game overlays");
    page.press("Preview");
    page.wait_for("visible macro icon", |nodes| {
        nodes.enabled("Key Sprites preview")
    });
    let _ = host.send("macroState", json!({"globalEnabled": true}));
    page.wait_for("macro switch on", |nodes| {
        (nodes.count_text("Key sprites enabled") == 1).then_some(())
    });
    page.press("Show in toolbar: Key Sprites");
    page.wait_for("hidden macro icon", |nodes| {
        (nodes.enabled("Key Sprites preview").is_none()
            && nodes.enabled("Overlay settings").is_some()
            && nodes.enabled("Open Key Sprites").is_some())
        .then_some(())
    });
    let file = dir.path().join("game-overlays.v1.json");
    let prefs: Value = serde_json::from_str(&library::read_text(&file, 8192).unwrap()).unwrap();
    assert_eq!(prefs["toolbarVisibility"]["macros"], false);
    assert_eq!(prefs["toolbarVisibility"]["map-timer"], true);
    assert!(prefs.get("macrosEnabled").is_none());
    page.press("Show in toolbar: Key Sprites");
    page.wait_for("restored macro icon", |nodes| {
        nodes.enabled("Key Sprites preview")
    });
}

#[test]
fn preview_toolbar_toggles_examples_and_returns_to_settings() {
    use crate::headless_preview_test::{Page, isolated_host, preview_config};
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("overlays.read", |call| {
        call.resolve(json!({"radarAction":"toggle"}))
    });
    caps.host.push("overlays.read".into());
    let mut config = preview_config(host, caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.press("Game overlays");
    page.press("Preview");
    page.wait_for("example timer", |nodes| {
        (nodes.count_text("00:03:42") == 1).then_some(())
    });
    page.press("Timer preview");
    page.wait_for("timer off", |nodes| {
        (!nodes.text_in_order().any(|s| s == "00:03:42")).then_some(())
    });
    page.press("Radar");
    page.wait_for("radar off", |nodes| {
        (!nodes.text_in_order().any(|s| s == "◆ Example exit")).then_some(())
    });
    page.press("Overlay settings");
    page.wait_for("end preview", |nodes| {
        (!nodes.text_in_order().any(|s| s == "End test")).then_some(())
    });
}
