//! Observe the compiled preview's mount batches without opening platform windows.
use crate::library::Profile;
#[cfg(feature = "market")]
use nsh_core::Point;
use nsh_core::{
    ApproxTextEngine, Command, EventKind, EventPayload, MountBatch, MountItem, NodeId, Points,
    Size, access::Capabilities, desktop::DesktopCommand,
};
use nsh_engine::{Bundle, Engine, EngineConfig, EngineControl, HostChannel, MountSink};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};

struct WatchMounts(mpsc::Sender<Result<MountBatch, String>>);

impl MountSink for WatchMounts {
    fn submit(&self, batch: MountBatch) {
        let _ = self.0.send(Ok(batch));
    }

    fn needs_tree_order(&self) -> bool {
        true
    }

    fn report_error(&self, message: &str) {
        let _ = self.0.send(Err(message.into()));
    }
}

#[derive(Default)]
pub(super) struct Mounted {
    #[cfg(all(windows, feature = "tree", feature = "market"))]
    tiled_tree_draws: usize,
    pub(super) desktop: Vec<(NodeId, DesktopCommand)>,
    components: HashMap<NodeId, Arc<str>>,
    parents: HashMap<NodeId, NodeId>,
    hidden: HashSet<NodeId>,
    #[cfg(feature = "market")]
    pub(super) native_commands: Vec<Arc<str>>,
    #[cfg(feature = "market")]
    pub(super) last_native_args: HashMap<Arc<str>, serde_json::Value>,
    #[cfg(feature = "market")]
    input_values: HashMap<NodeId, String>,
    #[cfg(all(windows, feature = "market"))]
    keymap: Arc<nsh_core::keymap::Keymap>,
    #[cfg(feature = "market")]
    view_heights: HashMap<NodeId, Points>,
    #[cfg(feature = "market")]
    scroll_heights: HashMap<NodeId, Points>,
    autofocus: HashSet<NodeId>,
    order: Vec<NodeId>,
    controls: HashMap<NodeId, (Option<Arc<str>>, bool)>,
    text: HashMap<NodeId, String>,
}

impl Mounted {
    fn apply(&mut self, batch: MountBatch) {
        for item in batch.items {
            match item {
                MountItem::TreeOrder(order) => self.order = order,
                #[cfg(all(windows, feature = "tree", feature = "market"))]
                MountItem::Canvas { drawing, .. } if drawing.images().count() > 1000 => {
                    use nsh_core::canvas::{first_animated, tiles};
                    let ops = &drawing.ops;
                    let first = first_animated(ops);
                    if tiles::pan_zoom(ops, first).is_some_and(|pan| {
                        pan.zoom.is_some() && ops.len() - pan.index > tiles::MIN_TILED_OPS
                    }) {
                        self.tiled_tree_draws += 1;
                    }
                }
                #[cfg(all(windows, feature = "market"))]
                MountItem::Keymap(keymap) => self.keymap = keymap,
                MountItem::Component { id, name } => {
                    self.components.insert(id, name);
                }
                MountItem::Insert { parent, child, .. } => {
                    self.parents.insert(child, parent);
                }
                MountItem::Remove { id } => {
                    self.parents.remove(&id);
                }
                #[cfg(feature = "market")]
                MountItem::Frame { id, frame } => {
                    self.view_heights.insert(id, frame.size.height);
                }
                #[cfg(feature = "market")]
                MountItem::ScrollContent { id, size } => {
                    self.scroll_heights.insert(id, size.height);
                }
                MountItem::ViewStyle { id, style } => {
                    if style.hidden {
                        self.hidden.insert(id);
                    } else {
                        self.hidden.remove(&id);
                    }
                }
                MountItem::ViewProps { id, props } => {
                    self.controls.insert(
                        id,
                        (
                            props.accessibility.label,
                            !props.accessibility.state.disabled,
                        ),
                    );
                }
                MountItem::AccessibilityLabel { id, label } => {
                    if let Some((name, _)) = self.controls.get_mut(&id) {
                        *name = label;
                    }
                }
                MountItem::Text { id, text, .. } => {
                    self.text.insert(id, text.text.clone());
                }
                MountItem::Input { id, config } => {
                    if config.auto_focus {
                        self.autofocus.insert(id);
                    } else {
                        self.autofocus.remove(&id);
                    }
                }
                #[cfg(feature = "market")]
                MountItem::InputValue { id, text, .. } => {
                    self.input_values.insert(id, text);
                }
                #[cfg(feature = "market")]
                MountItem::Command {
                    command: Command::Native { name, args },
                    ..
                } => {
                    self.last_native_args.insert(name.clone(), args);
                    self.native_commands.push(name);
                }
                MountItem::Command {
                    id,
                    command: Command::Desktop(command),
                } => {
                    self.desktop.push((id, *command));
                }
                MountItem::Delete { id } => {
                    self.components.remove(&id);
                    self.parents.remove(&id);
                    self.hidden.remove(&id);
                    self.autofocus.remove(&id);
                    self.controls.remove(&id);
                    self.text.remove(&id);
                    #[cfg(feature = "market")]
                    {
                        self.input_values.remove(&id);
                        self.view_heights.remove(&id);
                        self.scroll_heights.remove(&id);
                    }
                }
                _ => {}
            }
        }
    }

    pub(super) fn enabled(&self, label: &str) -> Option<NodeId> {
        self.order.iter().copied().find(|id| {
            self.controls
                .get(id)
                .is_some_and(|(name, enabled)| name.as_deref() == Some(label) && *enabled)
        })
    }

    pub(super) fn count_text(&self, text: &str) -> usize {
        self.order
            .iter()
            .filter(|id| self.text.get(id).is_some_and(|value| value == text))
            .count()
    }

    #[cfg(feature = "market")]
    pub(super) fn component(&self, name: &str) -> Option<NodeId> {
        self.order.iter().copied().find(|id| {
            self.components
                .get(id)
                .is_some_and(|value| value.as_ref() == name)
        })
    }

    #[cfg(feature = "market")]
    pub(super) fn input_value(&self, label: &str) -> Option<&str> {
        self.order.iter().find_map(|id| {
            let (name, _) = self.controls.get(id)?;
            if name.as_deref() != Some(label) {
                return None;
            }
            self.input_values.get(id).map(String::as_str)
        })
    }

    #[cfg(feature = "market")]
    pub(super) fn vertical_scroll_end_from(
        &self,
        child: NodeId,
    ) -> Option<(NodeId, Point<Points>)> {
        std::iter::successors(self.parents.get(&child).copied(), |id| {
            self.parents.get(id).copied()
        })
        .find_map(|id| {
            let content = self.scroll_heights.get(&id)?;
            let viewport = self.view_heights.get(&id)?;
            let offset = content.0 - viewport.0;
            (offset > 0.0).then_some((id, Point::new(Points(0.0), Points(offset))))
        })
    }

    pub(super) fn text_in_order(&self) -> impl Iterator<Item = &str> {
        self.order.iter().filter_map(|&id| {
            let text = self.text.get(&id)?;
            let lineage = std::iter::successors(Some(id), |id| self.parents.get(id).copied());
            // NSH keeps spare List cells mounted with their old text but hides their views.
            (!lineage.into_iter().any(|node| self.hidden.contains(&node))).then_some(text.as_str())
        })
    }
    pub(super) fn has_autofocus(&self, id: NodeId) -> bool {
        self.autofocus.contains(&id)
    }
}

pub(super) struct Page {
    _engine: Engine,
    pub(super) control: EngineControl,
    received: mpsc::Receiver<Result<MountBatch, String>>,
    pub(super) mounted: Mounted,
}

impl Page {
    pub(super) fn start(config: EngineConfig) -> Self {
        let (mounts, received) = mpsc::channel();
        let engine = Engine::start(config, || ApproxTextEngine, WatchMounts(mounts)).unwrap();
        Self {
            control: engine.control(),
            _engine: engine,
            received,
            mounted: Mounted::default(),
        }
    }

    pub(super) fn flush(&mut self) {
        let (done, finished) = mpsc::channel();
        self.control.flush(move |_| {
            let _ = done.send(());
        });
        finished
            .recv_timeout(Duration::from_secs(15))
            .expect("headless preview did not flush");
        for batch in self.received.try_iter() {
            self.mounted
                .apply(batch.expect("NSH error while flushing headless preview"));
        }
    }

    pub(super) fn wait_for<T>(
        &mut self,
        description: &str,
        ready: impl Fn(&Mounted) -> Option<T>,
    ) -> T {
        let deadline = Instant::now() + Duration::from_secs(90);
        loop {
            if let Some(result) = ready(&self.mounted) {
                return result;
            }
            let batch = self
                .received
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .unwrap_or_else(|error| panic!("Waiting for {description}: {error}"))
                .unwrap_or_else(|error| {
                    panic!("NSH error while waiting for {description}: {error}")
                });
            self.mounted.apply(batch);
        }
    }

    #[cfg(all(windows, feature = "market"))]
    pub(super) fn publish_global_market(&mut self, name: &str, data: serde_json::Value) {
        let pane = self.wait_for("global market", |nodes| {
            nodes.component("superpoe.market-global")
        });
        self.control.dispatch_event(
            pane,
            EventKind::NativeEvent,
            EventPayload::Native {
                name: name.into(),
                data,
            },
        );
        self.flush();
    }

    pub(super) fn press(&mut self, label: &str) {
        let id = self.wait_for(label, |nodes| nodes.enabled(label));
        self.control
            .dispatch_event(id, EventKind::Press, EventPayload::None);
    }

    #[cfg(all(windows, feature = "market"))]
    fn type_text(&mut self, label: &str, text: &str, count: u32) {
        self.flush();
        let field = self.wait_for(label, |nodes| nodes.enabled(label));
        self.control.dispatch_event(
            field,
            EventKind::ChangeText,
            EventPayload::Text {
                text: text.into(),
                count,
            },
        );
        self.flush();
    }
}

pub(super) fn isolated_host(root: &Path) -> (HostChannel, Capabilities, crate::TimerGuard) {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let profile = Arc::new(Profile::new(root));
    let runtime = Arc::new(Mutex::new(None));
    #[cfg(feature = "market")]
    let market = root.join("market");
    crate::build_host(
        #[cfg(windows)]
        root,
        repo.clone(),
        runtime.clone(),
        #[cfg(windows)]
        None,
        #[cfg(windows)]
        None,
        #[cfg(windows)]
        None,
        profile.clone(),
        #[cfg(feature = "market")]
        Arc::new(crate::market_favorites::EquipmentRepository::new(
            market.join("equipment"),
            profile.clone(),
            repo,
            runtime,
        )),
        #[cfg(feature = "market")]
        Arc::new(crate::live_targets::LiveTargetStore::new(
            profile.clone(),
            market.join("live"),
        )),
        #[cfg(feature = "market")]
        Arc::new(crate::market_search::SearchStore::with_profile(
            market.join("searches"),
            profile,
        )),
    )
}

pub(super) fn preview_config(host: HostChannel, capabilities: Capabilities) -> EngineConfig {
    let mut bundle = Bundle::source(crate::app_source());
    bundle.policy.declared = Some(capabilities);
    let mut config = EngineConfig::new(bundle);
    config.host = host;
    config.ui_sets.push(nsh_base::registry().into());
    config.viewport = Size::new(Points(1100.0), Points(760.0));
    config
}

#[test]
fn controller_coop_routes_input_and_isolates_identification_from_macros() {
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(serde_json::json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Controller Co-op");
    page.press("Both sticks");
    page.flush();
    assert_eq!(page.mounted.count_text("LS -0.58, 0.68"), 2);
    assert_eq!(page.mounted.count_text("LS 0.72, 0.32"), 1);
    page.press("Buttons and triggers");
    page.flush();
    assert_eq!(page.mounted.count_text("X + RB + ↑"), 3);
    page.press("Switch control");
    page.press("Press View");
    page.flush();
    assert_eq!(page.mounted.count_text("Buttons / triggers → B"), 1);
    assert_eq!(page.mounted.count_text("—"), 2);
    page.press("Buttons and triggers");
    page.flush();
    assert_eq!(page.mounted.count_text("RT 76%"), 2);
    page.press("Demo");
    page.press("Identify A");
    page.press("Start identification");
    page.press("Both sticks");
    page.flush();
    assert!(page.mounted.enabled("Demo").is_none());
    assert!(page.mounted.enabled("Stop all").is_none());
    assert_eq!(page.mounted.count_text("RS 0.72, 0.32"), 2);
    assert_eq!(page.mounted.count_text("LS 0.72, 0.32"), 0);
    page.press("Save name");
    page.press("Disconnect input");
    page.flush();
    assert!(page.mounted.enabled("Identify A").is_none());
    assert_eq!(page.mounted.count_text("Waiting for input"), 1);
    page.press("Release notes");
    page.flush();
    assert!(page.mounted.text_in_order().any(|text| text.contains("Alt + E")));
    page.press("Back to previous page");
    page.flush();
    assert!(page.mounted.enabled("Identify A").is_some());
}

#[test]
fn timer_dial_distinguishes_single_press_from_details_and_resumes_the_same_run() {
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(serde_json::json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let mut config = preview_config(host, caps);
    config.environment.os = if cfg!(windows) {
        nsh_core::platform::Os::Windows
    } else {
        nsh_core::platform::Os::MacOs
    };
    let mut page = Page::start(config);
    let dial = page.wait_for("campaign ready", |nodes| {
        nodes
            .enabled("Start")
            .and(nodes.enabled("Campaign timer dial"))
    });
    let click = |page: &Page, dial, clicks| {
        page.control.dispatch_event(
            dial,
            EventKind::Press,
            EventPayload::Press(nsh_core::PressEvent {
                clicks,
                ..Default::default()
            }),
        );
    };
    click(&page, dial, 1);
    page.press("Hide timer");
    page.press("Show timer");
    let dial = page.wait_for(
        "single click survives hiding during double-click detection",
        |nodes| nodes.enabled("Pause").and(nodes.enabled("Campaign timer dial")),
    );
    page.wait_for("elapsed time", |nodes| {
        nodes
            .text_in_order()
            .any(|s| s.starts_with("00:00:") && s != "00:00:00")
            .then_some(())
    });
    click(&page, dial, 1);
    click(&page, dial, 2);
    page.wait_for("still running in details", |nodes| {
        nodes.enabled("Pause campaign")
    });
    page.press("Pause campaign");
    page.wait_for("paused", |nodes| nodes.enabled("Resume campaign"));
    page.press("Back to dial");
    page.wait_for("same paused run", |nodes| nodes.enabled("Resume"));
    page.press("Campaign timer dial");
    page.wait_for("resumed", |nodes| nodes.enabled("Pause"));
    page.press("Hide timer");
    page.press("Show timer");
    page.wait_for("reopened running campaign", |nodes| nodes.enabled("Pause"));
    page.press("Finish");
    page.wait_for("completed", |nodes| nodes.enabled("Start"));
    let data = std::fs::read(dir.path().join("campaign-timer-v1.json")).unwrap();
    let store: serde_json::Value = serde_json::from_slice(&data).unwrap();
    assert_eq!(store["completed"].as_array().unwrap().len(), 1);
    assert!(store["completed"][0]["elapsed"][0].as_u64().unwrap() >= 1000);
}

#[test]
fn race_statistics_opens_directly_and_persists_tracking() {
    let dir = tempfile::tempdir().unwrap();
    for (action, next) in [
        ("Disable racing", "Enable racing"),
        ("Enable racing", "Disable racing"),
    ] {
        let (host, caps, _timer) = isolated_host(dir.path());
        host.handle("campaignTimer.completedRuns", |call| {
            call.resolve(serde_json::json!([{
                "id": 7, "status": "completed", "startedAt": 1700000000000u64,
                "completedAt": 1700000009000u64, "totalElapsedMs": 5300,
                "segments": [5300, 0, null, null, null, null]
            }]))
        });
        host.handle("settings.read", |call| {
            call.resolve(serde_json::json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
        });
        let mut page = Page::start(preview_config(host, caps));
        page.press("Campaign statistics");
        page.wait_for("six campaign chapters", |nodes| {
            (nodes.count_text("Act 6") == 1).then_some(())
        });
        page.press("Expand run 7");
        page.wait_for("record dates and unrecorded chapter", |nodes| {
            (nodes
                .text_in_order()
                .any(|s| s.starts_with("Completed at 2023-11-") && s.ends_with(":29"))
                && nodes
                    .text_in_order()
                    .any(|s| s.starts_with("Started at 2023-11-") && s.ends_with(":20"))
                && nodes.count_text("Act 2 · —") == 1)
                .then_some(())
        });
        page.press(action);
        page.wait_for("tracking change", |nodes| nodes.enabled(next));
    }
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn quick_launch_guides_to_global_folder_and_disables_while_starting() {
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let attempts = Arc::new(AtomicUsize::new(0));
    let launched = attempts.clone();
    host.handle("desktop.runtime", move |call| {
        call.resolve(json!(if launched.load(Ordering::SeqCst) < 2 {
            "stopped"
        } else {
            "starting"
        }))
    });
    let requested = attempts.clone();
    host.handle("desktop.launchGlobal", move |call| {
        assert!(call.data().is_null());
        if requested.fetch_add(1, Ordering::SeqCst) == 0 {
            call.reject("desktop-not-found");
        } else {
            call.resolve(json!("starting"));
        }
    });
    host.handle("desktop.directory", |call| {
        assert_eq!(call.data(), &json!({"realm":"global","action":"read"}));
        call.resolve(json!({"realm":"global","folder":null,"valid":false}))
    });
    let mut page = Page::start(preview_config(host, caps));
    let label = "Launch the Global client";
    page.press(label);
    page.wait_for("global installation settings", |nodes| {
        nodes.enabled("Choose game folder…")
    });
    page.press("Launch Global game");
    page.wait_for("launch disabled", |nodes| {
        (attempts.load(Ordering::SeqCst) == 2
            && nodes.count_text("Launching...") > 0
            && nodes.enabled("Launching...").is_none())
        .then_some(())
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn quick_launch_focuses_running_global_client_from_center() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("desktop.runtime", |call| {
        assert_eq!(call.data(), "global");
        call.resolve(json!("background"));
    });
    host.handle("desktop.launchGlobal", |call| {
        assert!(call.data().is_null());
        call.resolve(json!("foreground"));
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Game running · Background · Click to focus the game");
    page.wait_for("game focused", |nodes| {
        nodes.enabled("Game running · Foreground · Click to focus the game")
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn quick_launch_is_unavailable_for_china_even_on_global_folder_tab() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"cn","confirmUnsavedExit":true}))
    });
    host.handle("settings.change", |call| {
        assert_eq!(call.data(), &json!({"defaultRealm":"global"}));
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("desktop.runtime", |call| call.resolve(json!("stopped")));
    host.handle("desktop.directory", |call| call.resolve(json!(null)));
    let mut page = Page::start(preview_config(host, caps));
    page.wait_for("read-only China status", |nodes| {
        nodes
            .controls
            .values()
            .any(|(label, enabled)| {
                label.as_deref() == Some("Tencent CN only shows running status") && !enabled
            })
            .then_some(())
    });
    page.press("App settings");
    page.press("Global folder");
    page.wait_for("no quick launch", |nodes| {
        (nodes.enabled("Choose game folder…").is_some()
            && nodes.enabled("Launch Global game").is_none()
            && nodes.enabled("Launch the Global client").is_none())
        .then_some(())
    });
    page.press("China folder");
    page.press("Default: Global");
    page.wait_for("quick launch on switching default realm", |nodes| {
        nodes.enabled("Launch Global game")
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn general_settings_exposes_folders_and_cancellable_file_registration() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    caps.host.push("desktop.directory".into());
    host.handle("desktop.directory", |call| {
        assert_eq!(call.data()["action"], "read");
        call.resolve(json!(null))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("App settings");
    page.press("China folder");
    page.press("Register .spoe opener…");
    page.wait_for("registration requires consent", |nodes| {
        nodes.enabled("Confirm registration")
    });
    page.press("Cancel");
    page.wait_for("registration dismissed", |nodes| {
        nodes.enabled("Register .spoe opener…")
    });
    page.press("Done");
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn home_update_control_preserves_an_offer_until_explicit_install() {
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    caps.host
        .extend(["previewUpdate.status".into(), "previewUpdate.check".into()]);
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("previewUpdate.status", |call| {
        call.resolve(json!({"version":"1.0.0", "enabled":true, "channel":"dev"}))
    });
    host.handle("previewUpdate.readInterval", |call| call.resolve(json!(0)));
    let calls = Arc::new(AtomicUsize::new(0));
    let count = calls.clone();
    host.handle("previewUpdate.check", move |call| {
        let n = count.fetch_add(1, Ordering::SeqCst);
        call.resolve(if n == 0 { json!(null) } else { json!("1.1.0") });
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Check for updates");
    page.press("Latest version");
    page.press("Update available 1.1.0");
    page.wait_for("explicit install required", |nodes| {
        nodes.enabled("Install update and close")
    });
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[cfg(feature = "tree")]
#[test]
fn new_build_shows_localized_classes_and_ascendancies_for_current_tree() {
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(
            serde_json::json!({"language":"zh-rCN","defaultRealm":"cn","confirmUnsavedExit":true}),
        )
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("新建构筑");
    page.wait_for("1.0 classes", |nodes| {
        nodes
            .enabled("暗影")
            .and(nodes.enabled("女巫"))
            .and(nodes.enabled("决斗者"))
    });
    page.press("决斗者");
    page.press("下一步");
    page.wait_for("Duelist ascendancies", |nodes| {
        nodes.enabled("骑士").and(nodes.enabled("武器大师"))
    });
    assert!(page.mounted.enabled("下一步").is_none());
    page.press("骑士");
    page.press("下一步");
    page.wait_for("1.0 and 0.5 tree versions", |nodes| {
        nodes.enabled("1.0").and(nodes.enabled("0.5"))
    });
    page.press("0.5");
    page.wait_for("incompatible class warning", |nodes| {
        (nodes.count_text("此版本不支持所选职业或升华，请切换版本或返回重选。") == 1).then_some(())
    });
    page.press("上一步");
    page.press("女巫");
    page.press("下一步");
    page.press("巫妖");
    page.press("下一步");
    page.wait_for("0.5 Witch", |nodes| {
        (nodes.count_text("女巫 · 巫妖") == 1).then_some(())
    });
    page.press("1.0");
    page.flush();
    page.wait_for("1.0 Witch remapped", |nodes| {
        (nodes.count_text("女巫 · 巫妖") == 1).then_some(())
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn source_updates_wait_for_close_and_restore_the_last_saved_build() {
    use base64::{Engine as _, engine::general_purpose::URL_SAFE};
    use flate2::{Compression, write::ZlibEncoder};
    use serde_json::json;
    use std::io::Write;

    let code = |level| {
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        write!(encoder, r#"<PathOfBuilding2><Build level="{level}"/><Tree><Spec treeVersion="0_5" classId="0" nodes="123"/></Tree></PathOfBuilding2>"#).unwrap();
        URL_SAFE.encode(encoder.finish().unwrap())
    };
    let dir = tempfile::tempdir().unwrap();
    let profile = Profile::new(dir.path());
    let url = "https://poe.ninja/poe2/profile/user/test/character/test";
    let old = json!({"code":code(85),"contentHash":"old"});
    let date = "2026-01-01T00:00:00Z";
    let data = json!({"schemaVersion":1,"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true},
        "builds":[{"id":"fixture","fileRevision":1,"pob":old,"metadata":{"name":"Offline fixture","tags":[],"realm":"global",
            "source":"poe-ninja","sourceUrl":url,"createdAt":date,"updatedAt":date,"lastOpenedAt":date}}]});
    std::fs::write(dir.path().join("build-library.v1.json"), data.to_string()).unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    let new_code = code(92);
    host.handle("build.importPoeNinja", move |call| {
        assert_eq!(call.data()["url"], url);
        call.resolve(json!({"code":new_code}));
    });
    caps.host.push("build.importPoeNinja".into());
    let mut page = Page::start(preview_config(host, caps));
    page.press("Offline fixture");
    page.press("Source update");
    page.press("Auto-update every 5 min");
    page.press("Close source update");
    page.wait_for("source preview dismissed", |nodes| {
        nodes.enabled("Check source update").is_none().then_some(())
    });
    page.wait_for("queued source update", |nodes| {
        (nodes.count_text("poe.ninja · Pending") == 1).then_some(())
    });
    let read = || profile.read().unwrap().builds.remove(0);
    assert_eq!(read()["pob"], old);
    page.press("Close build");
    page.wait_for("applied and indexed update", |nodes| {
        nodes.text.values().find(|s| s.starts_with("Lv.92"))?;
        nodes.enabled("Restore previous build")
    });
    assert_eq!(read()["autoUpdate"]["backup"], old);
    assert_ne!(read()["pob"], old);
    page.press("Restore previous build");
    page.wait_for("restored previous build", |nodes| {
        (nodes.enabled("Restore previous build").is_none()
            && nodes.enabled("Offline fixture").is_some())
        .then_some(())
    });
    assert_eq!(read()["pob"], old);
    assert_eq!(read()["autoUpdate"]["enabled"], true);
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn long_code_opens_legacy_tree_as_draft_and_analyzes_the_primary_skill() {
    use serde_json::{Value, json};
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/damage-report-stormweaver.spoe")).unwrap();
    let code = fixture["data"]["pob"]["code"].as_str().unwrap();
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let profile = Profile::new(dir.path());
    let mut page = Page::start(preview_config(host, caps));
    page.press("Import build");
    let field = page.wait_for("code editor", |nodes| {
        let mut matches = nodes.order.iter().copied().filter(|id| {
            nodes
                .controls
                .get(id)
                .is_some_and(|(name, _)| name.as_deref() == Some("PoB Code"))
        });
        // The first match is the source tab; the second is the multiline input.
        matches.nth(1)
    });
    page.control.dispatch_event(
        field,
        EventKind::ChangeText,
        EventPayload::Text {
            text: code.into(),
            count: 1,
        },
    );
    page.wait_for("long code accepted", |nodes| {
        nodes.enabled("Import PoB Code")
    });
    page.flush();
    let height = page.mounted.view_heights[&field].0;
    assert!(
        height > 0.0 && height <= 144.0,
        "code input height: {height}"
    );
    page.press("Import PoB Code");
    page.wait_for("old tree preview", |nodes| {
        (nodes.count_text("Tree version: 0.4") == 1 && nodes.count_text("136") == 1).then_some(())
    });
    page.press("WeGame");
    page.wait_for("source change clears preview", |nodes| {
        (nodes.enabled("WeGame share link").is_some()
            && nodes.enabled("Import as new build").is_none())
        .then_some(())
    });
    page.press("PoB Code");
    page.press("Import PoB Code");
    page.wait_for("updated preview", |nodes| {
        nodes.enabled("Import as new build")
    });
    assert!(profile.read().unwrap().builds.is_empty());
    page.press("Import as new build");
    page.wait_for("draft", |nodes| {
        (nodes.count_text("Unsaved draft") == 1).then_some(())
    });
    assert!(profile.read().unwrap().builds.is_empty());
    page.press("Passive tree");
    page.wait_for("legacy tree from packaged resources", |nodes| {
        (nodes.tiled_tree_draws > 0 && nodes.count_text("Passives: 136") == 1).then_some(())
    });
    assert!(page.mounted.component("superpoe.passive-tree").is_none());
    page.flush();
    let recorded = page.mounted.tiled_tree_draws;
    page.press("Zoom in");
    page.wait_for("zoom through detail threshold", |nodes| {
        (nodes.count_text("26%") == 1).then_some(())
    });
    page.type_text("Search passive tree", "Spell Damage", 1);
    page.wait_for("tree search", |nodes| nodes.enabled("Next match"));
    page.press("Clear search");
    page.flush();
    assert_eq!(page.mounted.tiled_tree_draws, recorded);
    page.press("Save build");
    page.wait_for("saved", |nodes| {
        (nodes.count_text("Saved") == 1).then_some(())
    });
    assert_eq!(profile.read().unwrap().builds.len(), 1);
    page.press("Analysis");
    page.wait_for("primary skill report", |nodes| {
        (nodes.count_text("Firestorm") > 0 && nodes.enabled("Open calculation graph").is_some())
            .then_some(())
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
fn save_stormweaver_fixture(root: &Path) {
    use serde_json::{Value, json};
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/damage-report-stormweaver.spoe")).unwrap();
    let mut build = fixture["data"].clone();
    build["fileRevision"] = json!(1);
    let data = json!({"schemaVersion":1,"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true},"builds":[build]});
    std::fs::write(root.join("build-library.v1.json"), data.to_string()).unwrap();
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn calculator_compares_copied_equipment_and_pauses_without_editing() {
    use serde_json::{Value, json};
    let dir = tempfile::tempdir().unwrap();
    save_stormweaver_fixture(dir.path());
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("campaignTimer.tracking", |call| call.resolve(json!(false)));
    host.handle("overlays.read", |call| call.resolve(json!({})));
    caps.host.push("overlays.read".into());
    let (tx, rx) = mpsc::channel();
    host.handle("price.readClipboard", move |call| {
        let since = call.data()["since"].clone();
        let response = match since.as_u64() {
            None => json!({"state":"unchanged","sequence":1}),
            Some(1) => json!({"state":"captured","sequence":2,
                "text":"Rarity: RARE\nTest Ring\nAmethyst Ring\nImplicits: 0\n+33 to maximum Mana"}),
            _ => json!({"state":"unchanged","sequence":2}),
        };
        let _ = tx.send(since);
        call.resolve(response);
    });
    let mut config = preview_config(host, caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.press("Stormweaver file fixture");
    page.press("Open navigation");
    page.press("Game overlays");
    page.press("Open calculator");
    page.wait_for("equipment comparison", |nodes| {
        (nodes.count_text("Summary") > 0
            && nodes.count_text("Details") > 0
            && nodes.text_in_order().any(|text| text.starts_with("Ring 2"))
            && nodes.text_in_order().any(|text| text.starts_with("Ring 1")))
        .then_some(())
    });
    assert_eq!(rx.try_recv().unwrap(), Value::Null);
    assert_eq!(rx.try_recv().unwrap(), json!(1));
    page.press("Stop listening");
    page.wait_for("paused", |nodes| nodes.enabled("Start listening"));
    page.flush();
    rx.try_iter().for_each(drop);
    assert!(rx.recv_timeout(Duration::from_millis(550)).is_err());
    page.press("Start listening");
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(5)).unwrap(),
        Value::Null
    );
    page.press("Close calculator");
    page.press("Back to editor");
    page.wait_for("unchanged build", |nodes| {
        (nodes.count_text("Saved") == 1).then_some(())
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn linked_import_writes_only_after_explicit_confirmation_with_auto_update() {
    use serde_json::{Value, json};
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/damage-report-stormweaver.spoe")).unwrap();
    let url = "https://poe.ninja/poe2/profile/user/test/character/test";
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("build.importPoeNinja", move |call| {
        assert_eq!(call.data()["url"], url);
        call.resolve(json!({"code":fixture["data"]["pob"]["code"],"suggestedName":"Linked fixture","sourceUrl":url}));
    });
    caps.host.push("build.importPoeNinja".into());
    let profile = Profile::new(dir.path());
    let mut config = preview_config(host, caps);
    config.viewport = Size::new(Points(900.0), Points(700.0));
    let mut page = Page::start(config);
    page.press("Import from link");
    page.wait_for("build references", |nodes| nodes.enabled("Ninja builds"));
    page.press("Import poe.ninja link…");
    page.press("Auto-update every 5 min");
    let field = page.wait_for("link", |nodes| nodes.enabled("poe.ninja character link"));
    page.control.dispatch_event(
        field,
        EventKind::ChangeText,
        EventPayload::Text {
            text: url.into(),
            count: 1,
        },
    );
    page.press("Import poe.ninja character");
    page.wait_for("import preview", |nodes| {
        nodes.enabled("Import as new build")
    });
    assert!(profile.read().unwrap().builds.is_empty());
    page.press("Cancel import");
    page.press("Import poe.ninja character");
    page.press("Import as new build");
    page.wait_for("library entry", |nodes| nodes.enabled("Linked fixture"));
    let record = profile.read().unwrap().builds.remove(0);
    assert_eq!(record["metadata"]["sourceUrl"], url);
    assert_eq!(record["autoUpdate"]["enabled"], true);
    assert!(record["autoUpdate"]["sourceHash"].is_string());
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn timer_settings_from_preview_and_toolbar_leave_campaign_running() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("overlays.read", |call| {
        call.resolve(json!({"enabled":true,"timerAction":"settings"}))
    });
    caps.host.push("overlays.read".into());
    let mut config = preview_config(host.clone(), caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.press("Start");
    page.wait_for("campaign running", |nodes| nodes.enabled("Pause"));
    page.press("Game overlays");
    page.press("Preview");
    page.press("Timer preview");
    let skins = |nodes: &Mounted| (nodes.count_text("Timer skins") == 1).then_some(());
    page.wait_for("skins from preview", skins);
    page.press("Details");
    page.wait_for("preview did not pause racing", |nodes| {
        nodes.enabled("Pause campaign")
    });
    page.press("Hide timer");
    page.wait_for("closed timer", |nodes| nodes.enabled("Show timer"));
    host.send("overlayClick", json!("timer")).unwrap();
    page.wait_for("skins from toolbar on closed timer", skins);
    page.press("Details");
    page.wait_for("toolbar kept the running campaign", |nodes| {
        nodes.enabled("Pause campaign")
    });
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn overlay_preview_does_not_enable_game_access() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, mut caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("overlays.read", |call| {
        call.resolve(json!({"markerScale":105, "referenceOpacity":72}))
    });
    let (tx, rx) = mpsc::channel();
    host.handle("overlays.change", move |call| {
        tx.send(call.data().clone()).unwrap();
        call.resolve(json!(false));
    });
    caps.host
        .extend(["overlays.read".into(), "overlays.change".into()]);
    let mut config = preview_config(host, caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.press("Game overlays");
    page.wait_for("disabled overlay panel", |nodes| {
        nodes.enabled("Enable overlays")
    });
    page.press("Preview");
    page.wait_for("sample marker", |nodes| {
        (nodes.count_text("◆ Example exit") == 1).then_some(())
    });
    assert!(rx.try_recv().is_err());
    page.press("Radar settings");
    page.press("+");
    let request = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(request["markerScale"], 110);
    assert_eq!(request["referenceOpacity"], 72);
    assert_eq!(request["enabled"], false);
    assert_eq!(request["radar"], false);
    page.wait_for("unsaved session preferences", |nodes| {
        (nodes.count_text("Marker size 110%") == 1
            && nodes.count_text("Applied for this session only. Could not save preferences.") == 1)
            .then_some(())
    });
    page.press("Turn on game overlays");
    let request = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(request["markerScale"], 110);
    assert_eq!(request["enabled"], true);
    assert_eq!(request["radar"], false);
    // The headless mount sink has no OS to acknowledge shortcut registration.
    use nsh_core::{PayloadValue, ROOT_ID, desktop::Shortcut};
    let expected = Shortcut::parse("Ctrl+Shift+F9", true).unwrap();
    let id = page.wait_for("overlay shortcut", |nodes| {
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
            ("registered", PayloadValue::Bool(true)),
        ]),
    );
    page.wait_for("panel and shortcut stay in sync", |nodes| {
        nodes
            .enabled("Disable overlays")
            .and(nodes.enabled("Turn off game overlays"))
    });
    page.press("Turn off game overlays");
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(5)).unwrap()["enabled"],
        false
    );
    page.wait_for("overlay shortcut released", |nodes| {
        nodes.desktop.iter().any(|(_, command)| {
            matches!(command, DesktopCommand::UnregisterGlobalShortcut(key) if *key == id)
        }).then_some(())
    });
    page.press("Open reference overlay");
    page.wait_for("reference overlay restores opacity", |nodes| {
        (nodes.count_text("Opacity 72%") == 1 && nodes.enabled("Ninja builds").is_some())
            .then_some(())
    });
    page.press("App settings");
    page.press("简体中文");
    page.press("关闭设置");
    page.wait_for("translated reference window", |nodes| nodes.enabled("关闭资料浮窗"));
    page.flush();
    assert_eq!(page.mounted.count_text("透明度 72%"), 1);
    assert_eq!(page.mounted.count_text("◆ 示例出口"), 1);
    assert_eq!(page.mounted.count_text("标记大小 110%"), 1);
    assert!(page.mounted.enabled("实体").is_some());
    assert!(page.mounted.count_text("已关闭") > 0);
    assert_eq!(page.mounted.count_text("Off"), 0);
    assert!(rx.try_recv().is_err());
    page.press("关闭资料浮窗");
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn build_center_filters_pages_and_preserves_editor_changes() {
    use serde_json::{Value, json};
    let dir = tempfile::tempdir().unwrap();
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/damage-report-stormweaver.spoe")).unwrap();
    let builds: Vec<_> = (1..=9)
        .map(|i| {
            let mut build = fixture["data"].clone();
            build["id"] = json!(format!("fixture-{i}"));
            build["fileRevision"] = json!(1);
            build["metadata"]["name"] = json!(format!("Build {i}"));
            build["metadata"]["updatedAt"] = json!(format!("2026-12-0{i}T00:00:00Z"));
            build["metadata"]["lastOpenedAt"] = json!(format!("2026-12-0{i}T01:00:00Z"));
            build
        })
        .collect();
    let data = json!({"schemaVersion":1,"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true},"builds":builds});
    std::fs::write(dir.path().join("build-library.v1.json"), data.to_string()).unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    let mut page = Page::start(preview_config(host, caps));
    // Indexing recreates row controls. Wait for the fixture's metadata rather
    // than dispatching to a button from the first, unindexed mount batch.
    page.wait_for("indexed builds", |nodes| {
        nodes
            .text
            .values()
            .any(|s| s.starts_with("Lv."))
            .then_some(())
    });
    let search = page.wait_for("build center", |nodes| nodes.enabled("Search builds"));
    assert_eq!(page.mounted.count_text("Build 9"), 1);
    assert!(page.mounted.enabled("Build 2").is_some());
    assert!(page.mounted.enabled("Build 1").is_none());
    page.press("More: Build 9");
    page.wait_for("row actions", |nodes| nodes.enabled("Delete build…"));
    page.press("Next page");
    page.wait_for("second page", |nodes| nodes.enabled("Build 1"));
    page.press("Previous page");
    page.wait_for("first page without the old row menu", |nodes| {
        (nodes.enabled("Build 9").is_some() && nodes.enabled("Delete build…").is_none())
            .then_some(())
    });
    page.press("Next page");
    page.wait_for("second page before searching", |nodes| {
        nodes.enabled("Build 1")
    });
    page.control.dispatch_event(
        search,
        EventKind::ChangeText,
        EventPayload::Text {
            text: "Build 2".into(),
            count: 1,
        },
    );
    page.wait_for("filtered table", |nodes| {
        (nodes.enabled("Build 1").is_none()
            && nodes.enabled("Build 2").is_some()
            && nodes.enabled("Previous page").is_none()
            && nodes.enabled("Next page").is_none()
            && nodes.count_text("Build 9") == 0)
            .then_some(())
    });
    page.press("Build 2");
    let field = page.wait_for("editor", |nodes| nodes.enabled("Build name"));
    page.control.dispatch_event(
        field,
        EventKind::ChangeText,
        EventPayload::Text {
            text: "Unsaved draft".into(),
            count: 1,
        },
    );
    page.wait_for("edited name", |nodes| nodes.enabled("Unsaved draft"));
    page.press("Build workspace");
    page.press("Leave editor");
    page.wait_for("return to center", |nodes| nodes.enabled("Search builds"));
    page.press("Unsaved draft");
    page.wait_for("reopen draft", |nodes| {
        (nodes.input_value("Build name") == Some("Unsaved draft")
            && nodes.count_text("Modified") == 1)
            .then_some(())
    });
    page.press("Close build");
    page.press("Discard changes");
    page.wait_for("closed", |nodes| nodes.enabled("Search builds"));
    assert!(page.mounted.enabled("Unsaved draft").is_none());
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn equipment_replacements_use_base_categories_before_item_names() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    save_stormweaver_fixture(dir.path());
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("equipment.build.list", |call| {
        call.resolve(json!({"folders":[], "items":[
            {"id":"a","name":"Silver Dawn","baseType":"Straw Sandals","folderId":null},
            {"id":"b","name":"Frost Boots","baseType":"Ring Mail","folderId":null}
        ]}))
    });
    host.handle("equipment.searchFields", |call| {
        call.resolve(json!([
            {"id":"a","raw":"Rarity: RARE\nSilver Dawn\nStraw Sandals\nImplicits: 0","tags":[],"note":""},
            {"id":"b","raw":"Rarity: RARE\nFrost Boots\nRing Mail\nImplicits: 0","tags":[],"note":""}
        ]))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Stormweaver file fixture");
    page.press("Equipment");
    for (slot, item) in [
        ("Boots", "Silver Dawn · Straw Sandals"),
        ("Body Armour", "Frost Boots · Ring Mail"),
    ] {
        page.press(slot);
        page.press("Choose replacement");
        page.wait_for("replacement list loaded", |nodes| {
            nodes.enabled("Search replacements")
        });
        page.flush();
        assert_eq!(page.mounted.count_text("Slot matches: 1"), 1, "{slot}");
        assert!(page.mounted.enabled(item).is_some(), "{item}");
        page.press("Cancel replacement");
        page.press("Close slot");
        page.wait_for("closed slot", |nodes| {
            nodes.enabled("Close slot").is_none().then_some(())
        });
    }
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn jewel_library_rechecks_candidate_and_only_unbinds_after_saving() {
    use serde_json::{Value, json};
    use std::sync::atomic::{AtomicUsize, Ordering};
    let dir = tempfile::tempdir().unwrap();
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/damage-report-stormweaver.spoe")).unwrap();
    let mut build = fixture["data"].clone();
    build["fileRevision"] = json!(1);
    build["metadata"]["name"] = json!("Editor fixture");
    let data = json!({"schemaVersion":1,"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true},"builds":[build]});
    std::fs::write(dir.path().join("build-library.v1.json"), data.to_string()).unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    const RAW: &str = "Rarity: RARE\nTest Stone\nRuby\nImplicits: 0\n3% increased maximum Life";
    let item = json!({"id":"gem-1","name":"Test Stone","baseType":"Ruby","folderId":null});
    let gem = item.clone();
    host.handle("equipment.build.list", move |call| {
        call.resolve(json!({"items":[gem],"folders":[]}))
    });
    host.handle("equipment.searchFields", |call| {
        call.resolve(json!([{"id":"gem-1","raw":RAW,"tags":[],"note":""}]))
    });
    let reads = Arc::new(AtomicUsize::new(0));
    let count = reads.clone();
    host.handle("equipment.build.read", move |call| {
        count.fetch_add(1, Ordering::SeqCst);
        call.resolve(json!({"summary":item,"raw":RAW,"sources":[]}))
    });
    let saves = Arc::new(AtomicUsize::new(0));
    let count = saves.clone();
    host.handle("equipment.build.favoriteJewel", move |call| {
        assert_eq!(call.data()["raw"], RAW);
        assert_eq!(call.data()["source"]["kind"], "pob-import");
        assert!(call.data()["source"]["pobItemId"].is_string());
        let n = count.fetch_add(1, Ordering::SeqCst);
        call.resolve(if n == 0 {
            json!(null)
        } else {
            json!({"status":"saved","archived":false})
        })
    });
    let mut page = Page::start(preview_config(host, caps));
    page.wait_for("indexed fixture", |nodes| {
        nodes
            .text
            .values()
            .any(|s| s.starts_with("Lv."))
            .then_some(())
    });
    page.press("Editor fixture");
    page.press("Passive tree");
    page.press("Jewel sockets");
    page.press("Socket 21984");
    page.press("Bind jewel");
    page.press("Test Stone · Ruby");
    page.press("Confirm jewel binding");
    page.press("Save and unbind");
    page.wait_for("save failure leaves jewel in place", |nodes| {
        (nodes.count_text("Could not save the jewel. It remains socketed.") == 1
            && nodes.enabled("Remove jewel").is_some())
        .then_some(())
    });
    page.press("Save and unbind");
    page.wait_for("empty socket", |nodes| nodes.enabled("Bind jewel"));
    page.press("Undo tree edit");
    page.wait_for("restored jewel", |nodes| nodes.enabled("Replace jewel"));
    page.press("Redo tree edit");
    page.wait_for("removed jewel again", |nodes| nodes.enabled("Bind jewel"));
    assert_eq!(reads.load(Ordering::SeqCst), 2);
    assert_eq!(saves.load(Ordering::SeqCst), 2);
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn build_editor_selects_equipment_and_applies_gem_changes() {
    use serde_json::{Value, json};
    let dir = tempfile::tempdir().unwrap();
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/damage-report-stormweaver.spoe")).unwrap();
    let mut build = fixture["data"].clone();
    build["fileRevision"] = json!(1);
    build["metadata"]["name"] = json!("Editor fixture");
    let data = json!({"schemaVersion":1,"settings":{"language":"en","defaultRealm":"global","confirmUnsavedExit":true},"builds":[build]});
    std::fs::write(dir.path().join("build-library.v1.json"), data.to_string()).unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    let mut page = Page::start(preview_config(host, caps));
    page.wait_for("indexed editor fixture", |nodes| {
        nodes
            .text
            .values()
            .any(|s| s.starts_with("Lv."))
            .then_some(())
    });
    page.press("Editor fixture");
    page.wait_for("editor ready", |nodes| {
        nodes.enabled("More build file actions")
    });
    page.press("Help");
    page.wait_for("help opened from build", |nodes| {
        nodes.enabled("Back to editor")
    });
    page.press("Equipment library");
    page.press("Back to previous page");
    page.press("Back to editor");
    page.press("More build file actions");
    page.wait_for("file menu", |nodes| {
        nodes
            .enabled("Copy PoB Code")
            .and(nodes.enabled("Save build copy (.spoe)…"))
    });
    page.press("Close menu");
    page.press("Export");
    page.press("Game Planner");
    page.wait_for("planner export", |nodes| {
        nodes.enabled("Generate planner file")
    });
    page.press("PoB Code");
    page.wait_for("PoB export", |nodes| nodes.enabled("Copy code"));
    page.press("Close export");
    page.press("Passive tree");
    page.wait_for("tree toolbar", |nodes| {
        nodes
            .enabled("Search passive tree")
            .and(nodes.enabled("Weapon 1"))
            .and(nodes.enabled("Reset view"))
    });
    page.press("Edit tree");
    page.wait_for("view only", |nodes| {
        nodes.enabled("Weapon 1").is_none().then_some(())
    });
    page.press("Edit tree");
    page.press("Weapon 1");
    page.press("Equipment");
    page.press("Helmet");
    page.wait_for("helmet details", |nodes| {
        (nodes.input_value("Item ID (0 = empty)") == Some("10")
            && nodes
                .input_value("PoB item text")
                .is_some_and(|raw| raw.contains("The Vertex")))
        .then_some(())
    });
    page.wait_for("equipped item removal", |nodes| {
        (nodes.count_text("After removing") == 1
            && nodes.count_text("Idol of Eeshta") == 1
            && nodes.text_in_order().any(|text| text.ends_with(" Hit DPS")))
        .then_some(())
    });
    page.press("Close slot");
    page.wait_for("closed slot", |nodes| {
        nodes.enabled("Close slot").is_none().then_some(())
    });
    page.press("Stats");
    page.wait_for("stats dialog", |nodes| nodes.enabled("Close stats"));
    page.press("Calculate character stats");
    page.wait_for("calculated ward", |nodes| {
        nodes.text_in_order().find(|&text| text == "Runic Ward").map(|_| ())
    });
    page.press("Close stats");
    page.wait_for("return to equipment", |nodes| nodes.enabled("Helmet"));
    page.press("Skills");
    page.wait_for("skill ranking", |nodes| nodes.enabled("Spark · 6184.4 DPS"));
    page.press("Level scaling");
    page.press("Lv. 40");
    page.wait_for("level 40 Spark", |nodes| {
        (nodes.count_text("Lightning: 103–1949") == 1).then_some(())
    });
    page.press("Overview");
    page.press("Configuration");
    page.wait_for("configuration", |nodes| {
        nodes.enabled("Search configuration")
    });
    page.press("New");
    page.wait_for("created config", |nodes| nodes.enabled("Delete"));
    page.press("Duplicate");
    page.press("Restore imported");
    page.press("Delete");
    page.press("Confirm delete");
    page.wait_for("retained more than one config", |nodes| {
        nodes.enabled("Delete")
    });
    page.press("Skills");
    page.press("1 · Elemental Storm");
    page.wait_for("first skill group", |nodes| {
        (nodes.input_value("Gem level") == Some("20")).then_some(())
    });
    page.press("10 · Spark");
    let level = page.wait_for("Spark level", |nodes| {
        if nodes.input_value("Gem level") == Some("21") {
            nodes.enabled("Gem level")
        } else {
            None
        }
    });
    page.control.dispatch_event(
        level,
        EventKind::ChangeText,
        EventPayload::Text {
            text: "19".into(),
            count: 1,
        },
    );
    page.press("Apply");
    page.wait_for("applied gem level", |nodes| {
        (nodes.count_text("Modified") == 1 && nodes.enabled("Apply").is_none()).then_some(())
    });
    page.press("Equipment");
    page.wait_for("equipment layout", |nodes| nodes.enabled("Equipment slots"));
    page.press("Skills");
    page.press("10 · Spark");
    page.wait_for("retained gem change", |nodes| {
        (nodes.input_value("Gem level") == Some("19")).then_some(())
    });
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn currency_prefers_divine_and_falls_back_when_the_rate_disappears() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global"}))
    });
    host.handle("currencyMarket.icon", |call| call.resolve(json!(null)));
    host.handle("currencyMarket.read", |call| {
        let rate = (call.data()["force"] != true).then_some(100);
        call.resolve(json!({"status":"cached","snapshot":{
            "realm":"global","league":"Fixture league","fetchedAtMs":1,"divineInExalted":rate,
            "rows":[{"id":"mirror","name":"Mirror of Kalandra","category":"Currency",
                     "exalted":250,"original":250,"unit":"e","anomalous":false},
                    {"id":"key","name":"Cryptic Key","category":"Keys",
                     "exalted":222.42457262,"original":222.42457262,"unit":"e","anomalous":false},
                    {"id":"shard","name":"Tiny Shard","category":"Currency",
                     "exalted":0.123456,"original":0.123456,"unit":"e","anomalous":false}]
        }}))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Currency market");
    page.wait_for("divine first", |nodes| {
        (nodes.count_text("Converted: 250 E") > 0).then_some(())
    });
    page.press("Exalted Orb");
    page.wait_for("manual price unit", |nodes| {
        (nodes.count_text("Converted: 2.5 D") > 0).then_some(())
    });
    page.press("Cryptic Key");
    page.wait_for("rounded display and unrounded source", |nodes| {
        (nodes.count_text("222.4 E") > 0
            && nodes.count_text("222.42457262 E") > 0
            && nodes.count_text("Converted: 2.22 D") > 0)
            .then_some(())
    });
    page.type_text("Search currencies", "tiny", 1);
    page.wait_for("temporary filtered selection", |nodes| {
        (nodes.count_text("Converted: 0.001235 D") > 0).then_some(())
    });
    page.press("Clear search");
    page.wait_for("restore explicit selection", |nodes| {
        (nodes.count_text("Converted: 2.22 D") > 0).then_some(())
    });
    page.press("Divine Orb");
    page.press("Refresh currency prices");
    page.wait_for("no conversion rate", |nodes| {
        (nodes.count_text("222.4 E") > 0 && nodes.enabled("Divine Orb").is_none()).then_some(())
    });
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn local_equipment_folders_search_modifiers_and_notes_across_sources() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global"}))
    });
    for command in ["equipment.build.list", "equipment.custom.list"] {
        host.handle(command, |call| {
            call.resolve(json!({"folders":[], "items":[
                {"id":"a","name":"First Ring","baseType":"Ruby Ring","folderId":null,"archived":false},
                {"id":"b","name":"Second Ring","baseType":"Iron Ring","folderId":null,"archived":false}
            ]}))
        });
    }
    host.handle("equipment.market.list", |call| {
        call.resolve(json!({"realm":"global","folders":[], "items":[
            {"listingId":"a","name":"Market Ring","baseType":"Ruby Ring","folderId":null,"archived":false,"tags":[]},
            {"listingId":"b","name":"Market Belt","baseType":"Utility Belt","folderId":null,"archived":false,"tags":["bossing"]}
        ]}))
    });
    host.handle("equipment.searchFields", |call| {
        call.resolve(json!([
            {"id":"a","raw":"Rarity: RARE\nFirst Ring\nRuby Ring\nImplicits: 0\n+55 to maximum Life","tags":[],"note":""},
            {"id":"b","raw":null,"tags":["bossing"],"note":"speed run"}
        ]))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Equipment library");
    page.press("Custom items");
    let search = "Search this folder by name, base type, modifier, tag, or note";
    let visible = |nodes: &Mounted, name: &str| nodes.text_in_order().any(|s| s == name);
    page.wait_for("custom library ready", |nodes| {
        (visible(nodes, "First Ring") && visible(nodes, "Second Ring")).then_some(())
    });
    page.type_text(search, "  MAXIMUM LIFE ", 1);
    page.wait_for("custom modifier match", |nodes| {
        (visible(nodes, "First Ring") && !visible(nodes, "Second Ring")).then_some(())
    });
    page.press("From builds");
    page.wait_for("modifier search carried to builds", |nodes| {
        (visible(nodes, "Equipment from builds")
            && visible(nodes, "First Ring")
            && !visible(nodes, "Second Ring"))
        .then_some(())
    });
    page.type_text(search, "speed run", 1);
    page.wait_for("build note match", |nodes| {
        (visible(nodes, "Second Ring") && !visible(nodes, "First Ring")).then_some(())
    });
    page.press("Market favorites");
    page.wait_for("note search carried to favorites", |nodes| {
        (visible(nodes, "Market Belt") && !visible(nodes, "Market Ring")).then_some(())
    });
    page.press("All equipment");
    page.wait_for("overview keeps the search", |nodes| {
        (visible(nodes, "Second Ring")
            && visible(nodes, "Market Belt")
            && !visible(nodes, "First Ring"))
        .then_some(())
    });
    page.press("Clear equipment search");
    page.wait_for("all items restored", |nodes| {
        (visible(nodes, "First Ring") && visible(nodes, "Market Ring")).then_some(())
    });
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn failed_currency_season_change_does_not_seed_a_new_plan_with_old_quotes() {
    use serde_json::json;
    let root = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(root.path());
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global"}))
    });
    host.handle("currencyMarket.read", |call| {
        if call.data()["selection"]["slug"] == "new" {
            call.resolve(json!({"status":"failed","snapshot":null,"error":"season unavailable"}))
        } else {
            call.resolve(
                json!({"status":"cached","leagues":[{"slug":"new","name":"New league"}],
                "snapshot":{"realm":"global","league":"Old league","rows":[],"fetchedAtMs":1}}),
            )
        }
    });
    host.handle("liveFilter.library", |call| {
        call.resolve(json!({"revision":1,"plans":[],"selectedIndex":null}))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Currency market");
    page.press("Choose currency season");
    page.press("Season: New league");
    page.wait_for("failed season load", |nodes| nodes.enabled("Retry"));
    page.press("Live filter");
    page.press("New filter plan…");
    page.wait_for("new plan after failed season change", |nodes| {
        nodes.enabled("Plan league")
    });
    assert_eq!(
        page.mounted.input_value("Plan league").unwrap_or_default(),
        ""
    );
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn currency_tabs_share_league_and_keep_filter_draft_and_item_picker() {
    use serde_json::json;
    let root = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(root.path());
    host.handle("currencyMarket.icon", |call| call.resolve(json!(null)));
    host.handle("settings.read", |call| {
        call.resolve(json!({"language":"en","defaultRealm":"global","confirmUnsavedExit":true}))
    });
    host.handle("currencyMarket.read", |call| {
        call.resolve(json!({"status":"cached","snapshot":{"realm":"global", "league":"Fixture league", "rows":[], "fetchedAtMs":1}}))
    });
    host.handle("liveFilter.library", |call| {
        call.resolve(json!({"revision":1,"plans":[],"selectedIndex":null}))
    });
    host.handle("liveFilter.scanBaseFilters", |call| {
        call.resolve(json!({"folder":"fixture", "files":["Fixture.filter"]}))
    });
    host.handle("liveFilter.readScannedBase", |call| {
        assert_eq!(call.data()["name"], "Fixture.filter");
        call.resolve(json!({"name":"Fixture.filter", "text":"Show\n  Rarity Unique\n"}))
    });
    host.handle("liveFilter.saveDraft", |call| {
        let rule = call.data()["plan"]["rules"].as_array().unwrap().last().unwrap();
        assert_eq!(rule["price"]["min"], json!({"value":12.75,"unit":"exalted"}));
        assert_eq!(
            rule["items"],
            json!({"enabled":false,"ids":["uncut-skill-gem-12"]})
        );
        call.resolve(json!({"revision":2,"plans":[],"selectedIndex":null}))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("Currency market");
    page.wait_for("season from quotes", |nodes| {
        (nodes.count_text("Fixture league") > 0).then_some(())
    });
    page.press("Live filter");
    page.press("New filter plan…");
    page.wait_for("new filter plan", |nodes| nodes.enabled("New plan name"));
    assert_eq!(
        page.mounted.input_value("Plan league"),
        Some("Fixture league")
    );
    page.press("Scan preferred filter folder");
    page.press("Use Fixture.filter");
    page.press("Edit skipped items");
    page.press("Done editing skipped items");
    page.wait_for("skip picker closed", |nodes| {
        nodes.enabled("Edit skipped items")
    });
    page.press("Add rule");
    page.wait_for("new draft rule", |nodes| {
        (nodes.input_value("Rule name") == Some("New rule")).then_some(())
    });
    page.type_text("Minimum price (inclusive)", "12.75", 1);
    page.press("App settings");
    page.press("简体中文");
    page.press("关闭设置");
    page.wait_for("translated draft", |nodes| nodes.enabled("新增规则"));
    page.flush();
    assert_eq!(page.mounted.input_value("规则名称"), Some("New rule"));
    assert!(page.mounted.enabled("最低价格（含）").is_some());
    assert!(page.mounted.enabled("堆叠数量").is_some());
    assert!(page.mounted.enabled("启用文字颜色").is_some());
    assert!(page.mounted.count_text("稀有") > 0);
    page.press("应用最低价格");
    page.press("应用设置");
    page.press("English");
    page.press("Close settings");
    page.press("Command palette");
    page.wait_for("new plan preview command", |nodes| {
        nodes.enabled("Generate preview")
    });
    page.type_text("Search filter commands", "Pick items", 1);
    page.press("Pick items for current rule");
    page.type_text("Search filter items", "uncut-skill-gem-12", 1);
    let gem = "Uncut Skill Gem (Level 12) · Lv.12";
    page.press(&format!("{gem} · uncut-skill-gem-12"));
    page.press("Selected items only");
    page.wait_for("selected level 12 gem", |nodes| {
        (nodes.count_text(gem) == 1 && nodes.count_text("Selected items: 1") > 0).then_some(())
    });
    page.press("Apply selection");
    page.wait_for("item picker closed", |nodes| {
        (nodes.enabled("Apply selection").is_none() && nodes.count_text(gem) == 1).then_some(())
    });
    page.flush();
    assert!(page.mounted.enabled("Item condition").is_some());
    page.press("Item condition");
    page.wait_for("only active condition locked", |nodes| {
        nodes.enabled("Item condition").is_none().then_some(())
    });
    page.press("Choose items");
    page.press("Clear selection");
    page.press("Cancel");
    page.wait_for("cancel preserves selected rule items", |nodes| {
        (nodes.enabled("Apply selection").is_none() && nodes.count_text(gem) == 1).then_some(())
    });
    assert!(page.mounted.enabled("Item condition").is_none());
    page.type_text("New plan name", "Fixture plan", 1);
    page.press("Command palette");
    page.press("Save plan");
    for attempt in 0..2 {
        if attempt == 1 {
            page.press("Save new filter plan");
        }
        page.wait_for("confirm draft name and league", |nodes| {
            (nodes.count_text("Fixture plan · Fixture league") > 0).then_some(())
        });
        page.press("Cancel saving new plan");
        page.wait_for("unsaved draft retained", |nodes| {
            (nodes.enabled("Cancel saving new plan").is_none()
                && nodes.enabled("Save new filter plan").is_some()
                && nodes.count_text(gem) == 1)
                .then_some(())
        });
    }
    page.press("Quotes");
    page.wait_for("hidden editor disabled", |nodes| {
        nodes.enabled("Add rule").is_none().then_some(())
    });
    page.press("Live filter");
    page.wait_for("draft preserved", |nodes| {
        (nodes.input_value("Rule name") == Some("New rule") && nodes.enabled("Add rule").is_some())
            .then_some(())
    });
    page.press(&format!("Remove item: {gem}"));
    page.wait_for("remove last selected item", |nodes| {
        (nodes.count_text(gem) == 0 && nodes.count_text("Selected items: 0") > 0).then_some(())
    });
    page.press("Choose items");
    page.type_text("Search filter items", "uncut-skill-gem-12", 1);
    page.press(&format!("{gem} · uncut-skill-gem-12"));
    page.press("Apply selection");
    page.wait_for("removing a chip retains the previous switch", |nodes| {
        (nodes.enabled("Apply selection").is_none()
            && nodes.count_text(gem) == 1
            && nodes.enabled("Item condition").is_none())
        .then_some(())
    });
    page.press("Choose items");
    page.press("Clear selection");
    page.type_text("Search filter items", "uncut-skill-gem-12", 1);
    page.press(&format!("{gem} · uncut-skill-gem-12"));
    page.press("Apply selection");
    page.wait_for("clearing in picker switches the condition off", |nodes| {
        nodes.enabled("Item condition")
    });
    page.press("Save new filter plan");
    page.press("Save new NSH plan");
    page.wait_for("draft saved", |nodes| {
        (nodes.count_text("New NSH filter plan saved.") > 0).then_some(())
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn weighted_candidates_show_verified_stats_and_isolate_selection() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    save_stormweaver_fixture(dir.path());
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("currencyMarket.read", |call| {
        call.resolve(json!({"snapshot":null}))
    });
    host.handle("build.generateTradeQuery", |call| {
        call.resolve(json!({"query":{}}))
    });
    host.handle("build.compareMarketCandidate", |call| {
        call.resolve(json!({"state":"ready","score":1.125,"weaponDps":null,"fullDps":110,
            "metrics":[{"key":"FullDPS","before":100,"after":110,"delta":10}],
            "changedStats":[{"actor":"player","key":"FullDPS","label":"Full DPS","delta":10,"percent":10,"displayDelta":10,"color":"positive"}]}))
    });
    let mut config = preview_config(host, caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let mut page = Page::start(config);
    page.wait_for("indexed fixture", |nodes| {
        nodes
            .text_in_order()
            .any(|s| s.starts_with("Lv."))
            .then_some(())
    });
    page.press("Stormweaver file fixture");
    page.press("Equipment");
    page.press("Helmet");
    page.press("Find better");
    page.publish_global_market(
        "status",
        json!({"realm":"global","state":"ready","ready":true,"busy":false}),
    );
    assert!(page.mounted.last_native_args.contains_key("price-leagues"));
    page.publish_global_market(
        "priceLeagues",
        json!({"realm":"global","ids":["Fixture league","Other"]}),
    );
    assert_eq!(
        page.mounted.input_value("Candidate league ID"),
        Some("Fixture league")
    );
    page.press("Search weighted candidates");
    let mut response = page.wait_for("weighted search", |nodes| {
        nodes
            .last_native_args
            .get("find-better-search")
            .map(|args| args["scope"].clone())
    });
    assert_eq!(response["league"], "Fixture league");
    response["page"] = json!(1);
    response["pageCount"] = json!(1);
    response["total"] = json!(2);
    let detail = json!({"name":"Helm","seller":"Tester","sellerStatus":"online","properties":[],"requirements":[],"modifiers":[]});
    response["candidates"] = json!([
        {"id":"helm-1","name":"Alpha","amount":2,"currency":"divine","detail":detail,"snapshot":{"baseType":"Iron Crown"},"hideoutAvailable":true},
        {"id":"helm-2","name":"Beta","amount":3,"currency":"divine","detail":detail,"hideoutAvailable":false}
    ]);
    page.publish_global_market("findBetterResult", response);
    page.wait_for("candidate summary", |nodes| {
        (nodes.count_text("Score 1.125 · Weapon DPS --") == 1).then_some(())
    });
    assert!(
        page.mounted
            .enabled("Visit hideout: Alpha · 2 divine")
            .is_some()
    );
    assert!(
        page.mounted
            .enabled("Visit hideout: Beta · 3 divine")
            .is_none()
    );
    page.press("View equipment details: Alpha · 2 divine");
    page.flush();
    assert!(
        page.mounted
            .text_in_order()
            .any(|text| text == "Full DPS: 100.00 → 110.00 (+10.00)")
    );
    assert!(
        page.mounted
            .text_in_order()
            .any(|text| text == "+10 (+10%) Full DPS")
    );
    page.press("View equipment details: Beta · 3 divine");
    page.flush();
    assert!(
        !page
            .mounted
            .text_in_order()
            .any(|text| text == "Weighted stats")
    );
}

#[cfg(all(windows, feature = "market"))]
fn market_filter_page(host: HostChannel, caps: Capabilities, language: &'static str) -> Page {
    host.handle("settings.read", move |call| {
        call.resolve(serde_json::json!({"language":language,"defaultRealm":"global","confirmUnsavedExit":true}))
    });
    let mut config = preview_config(host, caps);
    config.environment.os = nsh_core::platform::Os::Windows;
    let viewport = config.viewport;
    let mut page = Page::start(config);
    // Windows uses a separate root. Until the platform sizes it, virtual lists have no viewport.
    let root = page.wait_for("main window", |nodes| {
        nodes.desktop.iter().find_map(|(id, command)| {
            matches!(command, DesktopCommand::OpenWindow(open) if open.options.id == "main")
                .then_some(*id)
        })
    });
    page.control.set_root_size(root, viewport, Default::default());
    page.flush();
    page
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn market_filters_localize_global_form_but_submit_official_keys() {
    use serde_json::json;
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    let mut page = market_filter_page(host, caps, "zh-rCN");
    let status = |page: &mut Page, state: &str| {
        page.publish_global_market(
            "status",
            json!({"realm":"global","state":state,"ready":true,"busy":false}),
        );
    };
    let reply = |page: &mut Page, snapshot: &serde_json::Value| {
        page.flush();
        let id = &page.mounted.last_native_args["official-filter"]["id"];
        page.publish_global_market(
            "filterView",
            json!({"realm":"global","id":id,"snapshot":snapshot}),
        );
        status(page, "filter-ready");
    };
    page.press("集市增强");
    status(&mut page, "ready");
    page.press("高级筛选");
    let form = json!({"rows":[
        {"token":"sp-item","tab":"items","kind":"choice","field":"items","label":"Item","value":"Utility Belt","selectedKey":"site-belt"},
        {"token":"sp-cat","tab":"items","kind":"choice","field":"category","label":"Item Category","value":"Belt"},
        {"token":"sp-status","tab":"items","kind":"choice","field":"status","label":"Status","value":"Instant Buyout",
            "choices":[{"key":"site-buy","label":"Instant Buyout","selected":true},{"key":"site-online","label":"Online"}]},
        {"token":"sp-section","tab":"conditions","kind":"section","label":"Trade Filters","collapsed":true},
        {"token":"sp-account","tab":"conditions","groupToken":"sp-section","kind":"text","label":"Seller Account","value":"Rare"},
        {"token":"sp-stats","tab":"stats","kind":"group","label":"#1 · WEIGHT"},
        {"token":"sp-add","tab":"stats","kind":"choice","groupToken":"sp-stats","label":"#1 · Add a stat filter","field":"stats"},
        {"token":"sp-life","tab":"stats","kind":"stat","groupToken":"sp-stats","label":"#1 · +# to maximum Life","statId":"explicit.stat_3299347043"}
    ],"context":{"category":"accessory.belt","rarity":"rare","categoryLabel":"Belt","rarityLabel":"Rare"},
        "options":[],"total":0,"active":{"conditions":1,"stats":1}});
    reply(&mut page, &form);
    assert_eq!(page.mounted.count_text("万用腰带"), 1);
    assert_eq!(page.mounted.count_text("搜索范围 · 腰带 · 稀有"), 1);
    assert_eq!(page.mounted.count_text("✓ 立即购买"), 1);
    page.press("交易状态: 在线");
    page.flush();
    assert_eq!(page.mounted.last_native_args["official-filter"]["command"],
        json!({"action":"select","token":"sp-status","key":"site-online"}));
    reply(&mut page, &form);
    page.press("条件筛选 · 1");
    page.type_text("搜索筛选条件", "卖家", 1);
    assert_eq!(page.mounted.input_value("筛选文本 · 卖家账号"), Some("Rare"));
    page.press("应用设置");
    page.press("English");
    page.press("Close settings");
    page.wait_for("translated search field", |nodes| nodes.enabled("Find a condition"));
    page.flush();
    assert_eq!(page.mounted.count_text("No matching conditions"), 1);
    // NSH does not echo native edits. Reopen the tab to read the value from the app.
    page.press("Stats · 1");
    page.flush();
    page.press("Conditions · 1");
    page.flush();
    assert_eq!(page.mounted.input_value("Find a condition"), Some("卖家"));
    page.press("App settings");
    page.press("简体中文");
    page.press("关闭设置");
    page.wait_for("restored matching row", |nodes| {
        (nodes.input_value("筛选文本 · 卖家账号") == Some("Rare")).then_some(())
    });
    page.press("属性筛选 · 1");
    page.flush();
    assert!(page.mounted.enabled("▾ #1 · 加权总和").is_some());
    assert!(page.mounted.enabled("#1 · 添加词缀").is_some());
    assert!(page.mounted.text_in_order().any(|s| s.starts_with("#1 · ") && s.contains("生命")));
    page.press("物品搜索");
    page.press("物品类别: 腰带");
    page.flush();
    assert_eq!(page.mounted.last_native_args["official-filter"]["command"]["language"], "zh-rCN");
    reply(&mut page, &json!({"rows":[],"options":[{"key":"site-ring","label":"Ring"}],"total":1}));
    page.press("戒指");
    page.flush();
    assert_eq!(page.mounted.last_native_args["official-filter"]["command"],
        json!({"action":"select","token":"sp-cat","key":"site-ring"}));
    reply(&mut page, &form);
    page.press("搜索集市");
    page.flush();
    status(&mut page, "filter-submitted");
    page.publish_global_market("listingOptions", json!({"realm":"global","options":[{"position":1,"listingId":"item-one",
        "preview":{"baseType":"Utility Belt","price":"2 × Divine Orb","mods":["+42 to maximum Life",
            "Adds 7 to 13 Fire Damage", "12.5% increased Attack Speed", "Unknown modifier 23"]}}]}));
    assert_eq!(page.mounted.count_text("2 × 神圣石"), 1);
    assert!(page.mounted.text_in_order().any(|s| s.contains("+42") && s.contains("生命")));
    assert_eq!(page.mounted.count_text("附加 7 - 13 火焰伤害"), 1);
    assert_eq!(page.mounted.count_text("攻击速度提高 12.5%"), 1);
    assert_eq!(page.mounted.count_text("Unknown modifier 23"), 1);

    page.press("装备收藏");
    page.publish_global_market(
        "favorites",
        json!({"realm":"global","folders":[],"items":[{
            "listingId":"item-one","name":"","baseType":"Utility Belt","folderId":null,
            "archived":false,"tags":[],"price":{"amount":2,"currency":"divine"}
        }]}),
    );
    assert_eq!(page.mounted.count_text("2 神圣石"), 1);
}

#[cfg(all(windows, feature = "market"))]
#[test]
fn market_filters_clear_item_and_show_search_listings() {
    use serde_json::json;

    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    let mut page = market_filter_page(host, caps, "en");
    let status = |page: &mut Page, state: &str| {
        page.publish_global_market(
            "status",
            json!({"realm":"global","state":state,"ready":true,"busy":false}),
        );
    };
    let current = |page: &mut Page, action: &str| {
        page.flush();
        let args = &page.mounted.last_native_args["official-filter"];
        assert_eq!(args["realm"], "global");
        assert_eq!(args["command"]["action"], action);
        args["command"].clone()
    };
    let reply = |page: &mut Page, snapshot: &serde_json::Value| {
        let id = &page.mounted.last_native_args["official-filter"]["id"];
        page.publish_global_market(
            "filterView",
            json!({"realm":"global","id":id,"snapshot":snapshot}),
        );
        status(page, "filter-ready");
    };
    let wait_query = |page: &mut Page, text: &str| {
        page.wait_for("item suggestions", |nodes| {
            let command = &nodes.last_native_args.get("official-filter")?["command"];
            (command["action"] == "options"
                && command["term"] == text
                && command["picker"] == "items")
                .then_some(())
        })
    };
    page.press("Official marketplace");
    status(&mut page, "ready");
    page.press("Advanced filters");
    current(&mut page, "open");
    let mut snapshot = json!({"rows":[{"token":"sp-items","kind":"choice","label":"Item",
        "field":"items","tab":"items","value":"Ring","selectedKey":"ring-key"}],
        "options":[],"total":0,"active":{"conditions":0,"stats":0}});
    let id = &page.mounted.last_native_args["official-filter"]["id"];
    page.publish_global_market(
        "filterView",
        json!({"realm":"cn","id":id,"snapshot":snapshot}),
    );
    assert!(page.mounted.enabled("Clear item").is_none());
    reply(&mut page, &snapshot);
    page.press("Clear item");
    assert_eq!(
        current(&mut page, "deselect"),
        json!({"action":"deselect","token":"sp-items","key":"ring-key"})
    );
    snapshot["rows"][0]["value"] = json!("");
    snapshot["rows"][0]["selectedKey"] = json!(null);
    reply(&mut page, &snapshot);
    assert!(page.mounted.enabled("Clear item").is_none());

    let input = "Search item names or base types";
    let options = |name: &str| json!({"rows":[],"total":1,"options":[{"key":"item-key","label":name,"rarity":"base"}]});
    page.type_text(input, "gold", 1);
    wait_query(&mut page, "gold");
    page.type_text(input, "gold ring", 2);
    reply(&mut page, &options("Gold Amulet"));
    assert!(page.mounted.enabled("Gold Amulet").is_none());
    wait_query(&mut page, "gold ring");
    reply(&mut page, &options("Gold Ring"));
    page.press("Gold Ring");
    assert_eq!(
        current(&mut page, "select"),
        json!({"action":"select","token":"sp-items","key":"item-key"})
    );
    snapshot["rows"][0]["value"] = json!("Gold Ring");
    snapshot["rows"][0]["selectedKey"] = json!("item-key");
    snapshot["rows"].as_array_mut().unwrap().push(
        json!({"kind":"stat","tab":"stats","statId":"explicit.stat_1","label":"Life",
        "token":"sp-stat","rangeToken":"sp-stat","min":"","max":"","weight":""}),
    );
    snapshot["active"]["stats"] = json!(1);
    reply(&mut page, &snapshot);

    page.press("Stats · 1");
    page.type_text("Filter minimum · Life", "10", 1);
    page.type_text("Filter maximum · Life", "0", 1);
    assert!(page.mounted.enabled("Apply and search").is_none());
    page.type_text("Filter maximum · Life", "", 2);
    page.type_text("Stat weight · Life", "2", 1);
    page.press("Item search");
    page.flush();
    assert!(page.mounted.enabled(input).is_some());
    page.press("Stats · 1");
    page.flush();
    assert!(page.mounted.enabled("Filter minimum · Life").is_some());
    page.press("Apply and search");
    assert_eq!(current(&mut page, "set-range")["textRange"]["min"], "10");
    status(&mut page, "filter-rejected");
    current(&mut page, "set-range");
    page.press("Apply and search");
    current(&mut page, "set-range");
    snapshot["rows"][1]["min"] = json!("10");
    reply(&mut page, &snapshot);
    assert_eq!(current(&mut page, "set-weight")["value"], "2");
    snapshot["rows"][1]["weight"] = json!("2");
    reply(&mut page, &snapshot);
    current(&mut page, "search");
    status(&mut page, "filter-submitted");
    page.publish_global_market(
        "listingOptions",
        json!({"realm":"cn","options":[{"position":1,"listingId":"foreign-listing"}]}),
    );
    assert!(page.mounted.enabled("Locate listing #1").is_none());
    page.publish_global_market(
        "listingOptions",
        json!({"realm":"global","options":[{"position":1,"listingId":"fixture-listing"}]}),
    );
    page.wait_for("automatically displayed listing", |nodes| {
        nodes.enabled("Locate listing #1")
    });
    assert!(
        !page
            .mounted
            .native_commands
            .iter()
            .any(|name| name.as_ref() == "read-listings")
    );

    page.press("Show enhanced filters");
    current(&mut page, "view");
    reply(&mut page, &snapshot);
    assert_eq!(page.mounted.input_value("Stat weight · Life"), Some("2"));
    page.type_text("Filter minimum · Life", "20", 1);
    page.type_text("Stat weight · Life", "3", 1);
    page.press("Search & monitor");
    assert_eq!(current(&mut page, "set-range")["textRange"]["min"], "20");
    snapshot["rows"][1]["min"] = json!("20");
    reply(&mut page, &snapshot);
    assert_eq!(current(&mut page, "set-weight")["value"], "3");
    status(&mut page, "filter-rejected");
    current(&mut page, "set-weight");
    page.press("Search & monitor");
    current(&mut page, "set-range");
    reply(&mut page, &snapshot);
    current(&mut page, "set-weight");
    snapshot["rows"][1]["weight"] = json!("3");
    reply(&mut page, &snapshot);
    assert_eq!(current(&mut page, "search"), json!({"action":"search"}));
    status(&mut page, "filter-submitted");
    page.wait_for("monitor requires confirmation", |nodes| {
        nodes.enabled("Monitor these results")
    });
    assert!(!page.mounted.last_native_args.contains_key("monitor-filter"));
    page.press("Cancel");
    page.wait_for("cancel monitoring", |nodes| {
        nodes
            .enabled("Monitor these results")
            .is_none()
            .then_some(())
    });

    snapshot["rows"].as_array_mut().unwrap().push(json!({"kind":"choice","field":"stats",
        "tab":"stats","label":"Add stats","token":"sp-add","groupToken":"sp-group"}));
    page.press("Show enhanced filters");
    current(&mut page, "view");
    reply(&mut page, &snapshot);
    page.press("Conditions · 0");
    page.flush();
    page.press("Stats · 1");
    // Windows can auto-focus the newly mounted field without a separate Focus event.
    page.type_text("Quick stat search", "res", 1);
    page.wait_for("stat suggestions", |nodes| {
        (nodes.last_native_args["official-filter"]["command"]["term"] == "res").then_some(())
    });
    reply(&mut page, &json!({"rows":[],"total":2,"options":[
        {"key":"fire","statId":"explicit.fire","label":"Fire resistance"},
        {"key":"cold","statId":"explicit.cold","label":"Cold resistance"}]}));
    let field = page.mounted.enabled("Quick stat search").unwrap();
    let down = nsh_core::keymap::Keystroke::parse("down", nsh_core::platform::Os::Windows).unwrap();
    let binding = page.mounted.keymap.bindings().iter().find(|b| b.keystroke == down && b.in_text).unwrap();
    page.control.dispatch_event(
        nsh_core::ROOT_ID,
        EventKind::KeyCommand,
        EventPayload::Value(nsh_core::PayloadValue::Number(binding.id as f64)),
    );
    page.control.dispatch_event(
        field,
        EventKind::SubmitEditing,
        EventPayload::Text { text: "res".into(), count: 1 },
    );
    assert_eq!(current(&mut page, "select")["key"], "cold");
    snapshot["rows"].as_array_mut().unwrap().push(json!({"kind":"stat","tab":"stats",
        "label":"Cold resistance","token":"sp-cold","groupToken":"sp-group","statId":"explicit.cold",
        "rangeToken":"sp-cold","min":"","max":""}));
    reply(&mut page, &snapshot);
    assert!(page.mounted.enabled("Clear keyword").is_some());
    page.control.dispatch_event(field, EventKind::Blur, EventPayload::None);
    page.flush();
    assert!(!page.mounted.keymap.bindings().iter().any(|b| b.keystroke == down && b.in_text));
    page.type_text("Filter minimum · Cold resistance", "0", 1);
    page.press("Fire resistance");
    assert_eq!(current(&mut page, "set-range")["textRange"]["min"], "0");
    snapshot["rows"][3]["min"] = json!("0");
    reply(&mut page, &snapshot);
    assert_eq!(current(&mut page, "select")["key"], "fire");
}
