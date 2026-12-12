use super::{read_test::NoWindows, *};
use nsh_core::{ApproxTextEngine, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig};
use std::{sync::mpsc, time::Duration};

const PROBE: &str = r#"
import { host } from 'nsh';
host.on('fixture.storyImportRequest', async ({ command, args }) => {
    try {
        const result = await host.call(command, args, { timeout: 0 });
        host.post('fixture.storyImportResult', { result });
    } catch (error) {
        host.post('fixture.storyImportResult', { error: String(error) });
    }
});
host.post('fixture.storyImportResult', { ready: true });
"#;

pub(super) const MAP_IMAGE: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuwAAAAASUVORK5CYII=";

pub(super) struct Probe {
    _watcher: Option<log::StoryLog>,
    _engine: Engine,
    host: HostChannel,
    picker: Arc<Mutex<Option<PathBuf>>>,
    save_picker: Arc<Mutex<Option<PathBuf>>>,
    image_picker: Arc<Mutex<Option<PathBuf>>>,
    results: mpsc::Receiver<Value>,
}

impl Probe {
    pub(super) fn open(profile: &Path, resources: &Path) -> Self {
        Self::start(profile, resources, false)
    }

    pub(super) fn open_with_log(profile: &Path, resources: &Path) -> Self {
        Self::start(profile, resources, true)
    }

    fn start(profile: &Path, resources: &Path, watch_log: bool) -> Self {
        let host = HostChannel::new();
        let picker = Arc::new(Mutex::new(None::<PathBuf>));
        let selected = picker.clone();
        let save_picker = Arc::new(Mutex::new(None::<PathBuf>));
        let destination = save_picker.clone();
        let image_picker = Arc::new(Mutex::new(None::<PathBuf>));
        let image_source = image_picker.clone();
        let user = profile.join(USER_LIBRARY);
        let bundled = resources.join(BUNDLED_LIBRARY);
        let writer = Arc::default();
        let location = register_library(
            &host,
            user.clone(),
            bundled.clone(),
            Arc::clone(&writer),
            move || Ok(selected.lock().unwrap().take()),
        );
        export::register_with_picker(
            &host,
            user.clone(),
            bundled.clone(),
            writer.clone(),
            move || Ok(destination.lock().unwrap().take()),
        );
        position_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        title_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        chapter_list_edit::register(
            &host,
            user.clone(),
            bundled.clone(),
            writer.clone(),
            location.clone(),
        );
        route_edit::register(
            &host,
            user.clone(),
            bundled.clone(),
            writer.clone(),
            location.clone(),
        );
        side_node_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        node_text_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        node_names_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        node_map_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        image_edit::register_picker_with(&host, move || Ok(image_source.lock().unwrap().take()));
        image_edit::register_edits(&host, user.clone(), bundled.clone(), writer.clone());
        step_text_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        step_list_edit::register(&host, user.clone(), bundled.clone(), writer.clone());
        node_area_edit::register(&host, user, bundled, writer, location.clone());
        let watcher =
            watch_log.then(|| log::StoryLog::start(profile, &host, Arc::default(), location));
        let (sender, results) = mpsc::channel();
        host.handle("fixture.storyImportResult", move |mut call| {
            let _ = sender.send(call.take_data());
        });
        let mut bundle = Bundle::source(PROBE.to_owned());
        let commands: Vec<_> = READ_COMMANDS
            .into_iter()
            .chain([
                IMPORT_COMMAND,
                EXPORT_COMMAND,
                POSITION_COMMAND,
                NODE_TITLE_COMMAND,
                NODE_DESCRIPTION_COMMAND,
                NODE_HINT_COMMAND,
                NODE_REWARDS_COMMAND,
                NODE_SEASON_REWARD_COMMAND,
                NODE_BADGE_TEXT_COMMAND,
                NODE_NAMES_COMMAND,
                NODE_AREA_ID_COMMAND,
                NODE_MAP_COMMAND,
                PICK_IMAGE_COMMAND,
                NODE_COVER_COMMAND,
                STEP_TITLE_COMMAND,
                STEP_BODY_COMMAND,
                STEP_IMAGE_COMMAND,
                STEP_ADD_COMMAND,
                STEP_DELETE_COMMAND,
                GUIDE_IMAGE_ADD_COMMAND,
                GUIDE_IMAGE_REPLACE_COMMAND,
                GUIDE_IMAGE_CAPTION_COMMAND,
                GUIDE_IMAGE_DELETE_COMMAND,
                CHAPTER_TITLE_COMMAND,
                MAP_TITLE_COMMAND,
                MAP_IMAGE_COMMAND,
                MAP_ADD_COMMAND,
                MAP_DELETE_COMMAND,
                ROUTE_ORDER_COMMAND,
                ROUTE_ADD_COMMAND,
                ROUTE_REMOVE_COMMAND,
                SIDE_SUCCESSOR_COMMAND,
                SIDE_NODE_ADD_COMMAND,
                SIDE_NODE_COPY_COMMAND,
                SIDE_NODE_DELETE_COMMAND,
                MAIN_NODE_DELETE_COMMAND,
                CHAPTER_ID_COMMAND,
                CHAPTER_ADD_COMMAND,
                CHAPTER_DELETE_COMMAND,
                "fixture.storyImportResult",
            ])
            .chain(log::COMMANDS)
            .collect();
        bundle.policy.declared =
            Some(Capabilities::from_json(&json!({ "host": commands })).unwrap());
        let mut config = EngineConfig::new(bundle);
        config.host = host.clone();
        let engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();
        let probe = Self {
            _watcher: watcher,
            _engine: engine,
            host,
            picker,
            save_picker,
            image_picker,
            results,
        };
        assert_eq!(probe.receive(), json!({ "ready": true }));
        probe
    }

    fn receive(&self) -> Value {
        self.results
            .recv_timeout(Duration::from_secs(45))
            .expect("no story guide IPC reply")
    }

    pub(super) fn call(&self, command: &str, args: Value) -> Value {
        self.host
            .send(
                "fixture.storyImportRequest",
                json!({ "command": command, "args": args }),
            )
            .unwrap();
        self.receive()
    }

    pub(super) fn import(&self, source: &Path) -> Value {
        *self.picker.lock().unwrap() = Some(source.to_owned());
        self.call(IMPORT_COMMAND, Value::Null)
    }

    pub(super) fn pick_image(&self, source: Option<&Path>) -> Value {
        *self.image_picker.lock().unwrap() = source.map(Path::to_path_buf);
        self.call(PICK_IMAGE_COMMAND, Value::Null)
    }

    pub(super) fn export(&self, destination: &Path, expected_revision: &str) -> Value {
        *self.save_picker.lock().unwrap() = Some(destination.to_owned());
        self.call(EXPORT_COMMAND, json!({"revision": expected_revision}))
    }

    pub(super) fn read(&self) -> Value {
        self.call("storyGuide.read", Value::Null)
    }

    pub(super) fn map(&self) -> Value {
        self.call(
            "storyGuide.map",
            json!({ "chapterId": "act1", "mapId": "act1" }),
        )
    }
}

pub(super) fn fixture_library() -> Value {
    json!({"format": LIBRARY_FORMAT, "schemaVersion": 1, "contentVersion": "import-fixture",
    "updatedAt": "2026-12-07T00:00:00Z", "chapters": [{
        "id": "act1", "title": "导入路线", "flowOrder": ["first"],
        "maps": [{"id": "act1", "title": "导入地图", "image": MAP_IMAGE}],
        "nodes": [{"id": "first", "mapId": "act1", "title": "起始节点", "description": "专用导入夹具",
            "x": 40, "y": 60, "next": null}],
    }]})
}
