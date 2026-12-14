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
    pub(super) desktop: Vec<(NodeId, DesktopCommand)>,
    components: HashMap<NodeId, Arc<str>>,
    parents: HashMap<NodeId, NodeId>,
    hidden: HashSet<NodeId>,
    #[cfg(feature = "market")]
    pub(super) native_commands: Vec<Arc<str>>,
    #[cfg(feature = "market")]
    input_values: HashMap<NodeId, String>,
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
                    command: Command::Native { name, .. },
                    ..
                } => {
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

    #[cfg(feature = "market")]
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

    pub(super) fn press(&mut self, label: &str) {
        let id = self.wait_for(label, |nodes| nodes.enabled(label));
        self.control
            .dispatch_event(id, EventKind::Press, EventPayload::None);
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

#[cfg(feature = "tree")]
#[test]
fn new_build_shows_localized_classes_and_ascendancies_for_current_tree() {
    let dir = tempfile::tempdir().unwrap();
    let (host, caps, _timer) = isolated_host(dir.path());
    host.handle("settings.read", |call| {
        call.resolve(serde_json::json!({"language":"zh-rCN","defaultRealm":"cn","confirmUnsavedExit":true}))
    });
    let mut page = Page::start(preview_config(host, caps));
    page.press("新建构筑");
    page.wait_for("1.0 and 0.5 tree versions", |nodes| {
        nodes.enabled("1.0").and(nodes.enabled("0.5"))
    });
    page.wait_for("1.0 classes", |nodes| {
        nodes.enabled("暗影").and(nodes.enabled("女巫")).and(nodes.enabled("决斗者"))
    });
    page.press("决斗者");
    page.press("下一步");
    page.wait_for("Duelist ascendancies", |nodes| {
        nodes.enabled("骑士").and(nodes.enabled("武器大师"))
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
    page.wait_for("queued source update", |nodes| {
        (nodes.count_text("poe.ninja · Pending") == 1).then_some(())
    });
    let read = || profile.read().unwrap().builds.remove(0);
    assert_eq!(read()["pob"], old);
    page.press("Close build");
    page.wait_for("applied update", |nodes| {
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
    let mut page = Page::start(preview_config(host, caps));
    page.press("Import from link");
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
    page.press("Import as new build");
    page.wait_for("library entry", |nodes| nodes.enabled("Linked fixture"));
    let record = profile.read().unwrap().builds.remove(0);
    assert_eq!(record["metadata"]["sourceUrl"], url);
    assert_eq!(record["autoUpdate"]["enabled"], true);
    assert!(record["autoUpdate"]["sourceHash"].is_string());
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
        call.resolve(json!({"markerScale":105}))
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
        (nodes.count_text("◆ Exit") == 1).then_some(())
    });
    assert!(rx.try_recv().is_err());
    page.press("+");
    let request = rx.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(request["markerScale"], 110);
    assert_eq!(request["enabled"], false);
    assert_eq!(request["radar"], false);
    page.wait_for("unsaved session preferences", |nodes| {
        (nodes.count_text("Marker size 110%") == 1
            && nodes.count_text("Applied for this session only. Could not save preferences.") == 1)
            .then_some(())
    });
}

#[cfg(all(windows, feature = "market", feature = "tree"))]
#[test]
fn build_center_filters_pages_and_preserves_editor_changes() {
    use serde_json::{Value, json};
    let dir = tempfile::tempdir().unwrap();
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/damage-report-stormweaver.spoe")).unwrap();
    let builds: Vec<_> = (1..=6)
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
    let search = page.wait_for("build center", |nodes| nodes.enabled("Search builds"));
    page.press("Next page");
    page.wait_for("second page", |nodes| nodes.enabled("Build 1"));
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
            && nodes.count_text("Build 6") == 1)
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
    page.wait_for("return to center", |nodes| nodes.enabled("Search builds"));
    page.press("Unsaved draft");
    page.wait_for("reopen draft", |nodes| {
        (nodes.input_value("Build name") == Some("Unsaved draft")
            && nodes.count_text("Unsaved") == 1)
            .then_some(())
    });
    page.press("Close build");
    page.press("Discard changes");
    page.wait_for("closed", |nodes| nodes.enabled("Search builds"));
    assert!(page.mounted.enabled("Unsaved draft").is_none());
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
    page.press("Editor fixture");
    page.press("Helmet");
    page.wait_for("helmet details", |nodes| {
        (nodes.input_value("Item ID (0 = empty)") == Some("10")
            && nodes
                .input_value("PoB item text")
                .is_some_and(|raw| raw.contains("The Vertex")))
        .then_some(())
    });
    page.press("Close slot");
    page.wait_for("closed slot", |nodes| {
        nodes.enabled("Close slot").is_none().then_some(())
    });
    page.press("Stats");
    page.wait_for("stats page", |nodes| {
        (nodes.count_text("Stats") == 2).then_some(())
    });
    page.press("Configuration");
    page.wait_for("configuration", |nodes| {
        nodes.enabled("Search configuration")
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
        (nodes.count_text("Unsaved") == 1 && nodes.enabled("Apply").is_none()).then_some(())
    });
    page.press("Equipment");
    page.wait_for("equipment layout", |nodes| nodes.enabled("Equipment slots"));
    page.press("Skills");
    page.press("10 · Spark");
    page.wait_for("retained gem change", |nodes| {
        (nodes.input_value("Gem level") == Some("19")).then_some(())
    });
}
