use super::{read_test::NoWindows, *};
use nsh_core::{ApproxTextEngine, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig};
use std::{fs, sync::mpsc, time::Duration};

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

const MAP_IMAGE: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRuwAAAAASUVORK5CYII=";

struct Probe {
    _engine: Engine,
    host: HostChannel,
    picker: Arc<Mutex<Option<PathBuf>>>,
    results: mpsc::Receiver<Value>,
}

impl Probe {
    fn open(profile: &Path, resources: &Path) -> Self {
        let host = HostChannel::new();
        let picker = Arc::new(Mutex::new(None::<PathBuf>));
        let selected = picker.clone();
        register_library(
            &host,
            profile.join(USER_LIBRARY),
            resources.join(BUNDLED_LIBRARY),
            Arc::default(),
            move || Ok(selected.lock().unwrap().take()),
        );
        let (sender, results) = mpsc::channel();
        host.handle("fixture.storyImportResult", move |mut call| {
            let _ = sender.send(call.take_data());
        });
        let mut bundle = Bundle::source(PROBE.to_owned());
        let commands: Vec<_> = READ_COMMANDS
            .into_iter()
            .chain([IMPORT_COMMAND, "fixture.storyImportResult"])
            .collect();
        bundle.policy.declared =
            Some(Capabilities::from_json(&json!({ "host": commands })).unwrap());
        let mut config = EngineConfig::new(bundle);
        config.host = host.clone();
        let engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();
        let probe = Self {
            _engine: engine,
            host,
            picker,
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

    fn call(&self, command: &str, args: Value) -> Value {
        self.host
            .send(
                "fixture.storyImportRequest",
                json!({ "command": command, "args": args }),
            )
            .unwrap();
        self.receive()
    }

    fn import(&self, source: &Path) -> Value {
        *self.picker.lock().unwrap() = Some(source.to_owned());
        self.call(IMPORT_COMMAND, Value::Null)
    }

    fn read(&self) -> Value {
        self.call("storyGuide.read", Value::Null)
    }

    fn map(&self) -> Value {
        self.call(
            "storyGuide.map",
            json!({ "chapterId": "act1", "mapId": "act1" }),
        )
    }
}

fn fixture_library() -> Value {
    json!({"format": LIBRARY_FORMAT, "schemaVersion": 1, "contentVersion": "import-fixture",
    "updatedAt": "2026-12-07T00:00:00Z", "chapters": [{
        "id": "act1", "title": "导入路线", "flowOrder": ["first"],
        "maps": [{"id": "act1", "title": "导入地图", "image": MAP_IMAGE}],
        "nodes": [{"id": "first", "mapId": "act1", "title": "起始节点", "description": "专用导入夹具",
            "x": 40, "y": 60, "next": null}],
    }]})
}

#[test]
#[ignore = "requires the built-in story library"]
fn imports_story_library_without_changing_sources() {
    let resources = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap());
    let bundled = resources.join(BUNDLED_LIBRARY);
    let bundled_sha = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    let fixture = tempfile::tempdir().unwrap();
    let profile = fixture.path().join("profile");
    let target = profile.join(USER_LIBRARY);
    let source = fixture.path().join("资源库 library.json");
    let valid = fixture_library();
    let modern = format!("{}\n", serde_json::to_string_pretty(&valid).unwrap());
    fs::write(&source, &modern).unwrap();

    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    assert_eq!(initial["result"]["revision"], bundled_sha);
    assert_eq!(initial["result"]["chapters"].as_array().unwrap().len(), 5);
    assert_eq!(initial["result"]["chapters"][0]["id"], "act1");
    assert_ne!(initial["result"]["chapters"][0]["title"], "导入路线");
    assert_eq!(
        probe.call(IMPORT_COMMAND, Value::Null),
        json!({ "result": null })
    );
    assert!(!target.exists());

    let imported = probe.import(&source);
    let loaded = &imported["result"];
    assert_eq!(loaded["revision"], revision(&modern), "{imported}");
    assert_eq!(loaded["chapters"].as_array().unwrap().len(), 1);
    assert_eq!(loaded["chapters"][0]["title"], "导入路线");
    assert_eq!(loaded["chapters"][0]["nodes"][0]["id"], "first");
    assert_eq!(probe.read(), imported);
    assert_eq!(probe.map(), json!({ "result": MAP_IMAGE }));
    assert_eq!(fs::read(&target).unwrap(), modern.as_bytes());
    let modified = fs::metadata(&target).unwrap().modified().unwrap();
    assert_eq!(
        probe.call(IMPORT_COMMAND, Value::Null),
        json!({ "result": null })
    );

    let malformed = fixture.path().join("malformed.json");
    let malformed_text = "{ incomplete fixture JSON";
    fs::write(&malformed, malformed_text).unwrap();
    assert!(
        probe.import(&malformed)["error"]
            .as_str()
            .unwrap()
            .contains("Invalid story library")
    );
    assert_eq!(fs::read_to_string(&malformed).unwrap(), malformed_text);
    let external = fixture.path().join("external-map.json");
    let mut invalid = valid.clone();
    invalid["chapters"][0]["maps"][0]["image"] = json!("https://example.invalid/fixture.png");
    let external_text = invalid.to_string();
    fs::write(&external, &external_text).unwrap();
    assert!(
        probe.import(&external)["error"]
            .as_str()
            .unwrap()
            .contains("embedded raster images")
    );
    assert_eq!(fs::read_to_string(&external).unwrap(), external_text);
    assert_eq!(probe.read(), imported);
    assert_eq!(fs::metadata(&target).unwrap().modified().unwrap(), modified);
    assert_eq!(fs::read(&target).unwrap(), modern.as_bytes());

    drop(probe);
    let probe = Probe::open(&profile, &resources);
    assert_eq!(probe.read(), imported);
    assert_eq!(probe.map(), json!({ "result": MAP_IMAGE }));
    assert_eq!(fs::metadata(&target).unwrap().modified().unwrap(), modified);

    let legacy = fixture.path().join("旧攻略.spoe-story");
    let mut old = valid;
    old["format"] = json!("superpoe-story-guide-package");
    let updated = old.as_object_mut().unwrap().remove("updatedAt").unwrap();
    old["exportedAt"] = updated;
    old["chapters"][0]["title"] = json!("旧格式路线");
    let legacy_text = format!("\u{feff}{}\n", old);
    fs::write(&legacy, &legacy_text).unwrap();
    let legacy_imported = probe.import(&legacy);
    assert_eq!(
        legacy_imported["result"]["revision"],
        revision(&legacy_text)
    );
    assert_eq!(
        legacy_imported["result"]["chapters"][0]["title"],
        "旧格式路线"
    );
    drop(probe);
    let probe = Probe::open(&profile, &resources);
    assert_eq!(probe.read(), legacy_imported);
    assert_eq!(probe.map(), json!({ "result": MAP_IMAGE }));
    assert_eq!(fs::read_dir(&profile).unwrap().count(), 1);
    assert_eq!(fs::read(&target).unwrap(), legacy_text.as_bytes());

    let source_after = library::read_text(&source, MAX_BYTES).unwrap();
    let legacy_after = library::read_text(&legacy, MAX_BYTES).unwrap();
    let bundled_after = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    assert_eq!(source_after, modern);
    assert_eq!(legacy_after, legacy_text);
    assert_eq!(bundled_after, bundled_sha);
    let evidence = json!({ "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.import and storyGuide.read over NSH HostChannel with fixture picker",
        "bundled": { "chapters": 5, "sha256Before": bundled_sha, "sha256After": bundled_after },
        "libraryJson": { "title": "导入路线", "sha256Before": revision(&modern), "sha256After": revision(&source_after),
            "savedRevision": loaded["revision"] },
        "legacyBomPackage": { "title": "旧格式路线", "sha256Before": revision(&legacy_text), "sha256After": revision(&legacy_after),
            "savedRevision": legacy_imported["result"]["revision"] },
        "mapDataUrlSha256": revision(MAP_IMAGE), "userLibraryTookPrecedence": true, "bothFormatsColdRead": true,
        "malformedJsonRejected": true, "externalMapRejected": true, "cancelAndRejectionsDidNotRewrite": true });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_IMPORT_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story import: library.json and BOM .spoe-story take precedence after cold open; invalid inputs rejected; source and bundled SHA-256 unchanged"
    );
}
