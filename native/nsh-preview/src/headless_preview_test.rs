//! Observe the compiled preview's mount batches without opening platform windows.
use crate::library::Profile;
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
                MountItem::Command {
                    id,
                    command: Command::Desktop(command),
                } => {
                    self.desktop.push((id, *command));
                }
                MountItem::Delete { id } => {
                    self.autofocus.remove(&id);
                    self.controls.remove(&id);
                    self.text.remove(&id);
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
    let mut bundle = Bundle::source(include_str!(concat!(env!("OUT_DIR"), "/app.js")).to_owned());
    bundle.policy.declared = Some(capabilities);
    let mut config = EngineConfig::new(bundle);
    config.host = host;
    config.ui_sets.push(nsh_base::registry().into());
    config.viewport = Size::new(Points(1100.0), Points(760.0));
    config
}
