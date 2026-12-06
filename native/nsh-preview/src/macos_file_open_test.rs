use crate::build_launch;
use nsh_core::{
    ApproxTextEngine, EventKind, EventPayload, MountBatch, PayloadValue, ROOT_ID,
    access::Capabilities,
};
use nsh_engine::{Bundle, Engine, EngineConfig, EngineControl, HostChannel, MountSink};
use serde_json::{Value, json};
use std::{fs, path::Path, process::Command, sync::mpsc, time::Duration};
use url::Url;

struct NoWindows;

impl MountSink for NoWindows {
    fn submit(&self, _: MountBatch) {}
}

fn open(control: &EngineControl, url: String) {
    control.dispatch_event(
        ROOT_ID,
        EventKind::UrlScheme,
        EventPayload::Map(vec![(nsh_core::url_scheme::URL, PayloadValue::Str(url))]),
    );
}

#[test]
fn spoe_file_events_reach_the_build_parser() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let fixture = tempfile::tempdir().unwrap();
    let cold = fixture.path().join("Cold 构筑 #1.spoe");
    let warm = fixture.path().join("Warm 構築 %2.SPOE");
    let invalid = fixture.path().join("damaged.spoe");
    fs::write(&invalid, "{invalid fixture").unwrap();
    let expected = Command::new("node")
        .current_dir(&repo)
        .args([
            "--import",
            "tsx",
            "native/nsh-preview/smoke-fixtures.ts",
            "prepare-system-open",
        ])
        .arg(fixture.path())
        .arg(&cold)
        .arg(&warm)
        .output()
        .unwrap();
    assert!(
        expected.status.success(),
        "{}",
        String::from_utf8_lossy(&expected.stderr)
    );
    let expected: Value = serde_json::from_slice(&expected.stdout).unwrap();

    let probe = fixture.path().join("probe.js");
    let status = Command::new(repo.join("node_modules/esbuild/bin/esbuild"))
        .current_dir(&repo)
        .args([
            "native/nsh-preview/ui/macosBuildOpenProbe.ts",
            "--bundle",
            "--format=esm",
            "--platform=neutral",
            "--main-fields=browser,module,main",
            "--external:nsh",
            "--external:nsh/*",
            "--define:__SUPERPOE_NSH_WINDOWS__=false",
            "--log-level=warning",
        ])
        .arg(format!("--outfile={}", probe.display()))
        .status()
        .unwrap();
    assert!(
        status.success(),
        "could not bundle the file-open listener probe"
    );

    let host = HostChannel::new();
    build_launch::register(&host);
    let (sent, received) = mpsc::channel();
    host.handle("fixture.buildOpened", move |mut call| {
        let _ = sent.send(call.take_data());
    });
    let mut bundle =
        build_launch::with_macos_file_events(Bundle::source(fs::read_to_string(probe).unwrap()));
    bundle.policy.declared = Some(
        Capabilities::from_json(&json!({
            "host": ["build.readLaunch", "fixture.buildOpened"],
        }))
        .unwrap(),
    );
    let mut config = EngineConfig::new(bundle);
    config.host = host;
    let file_url = |path: &Path| Url::from_file_path(path).unwrap().to_string();
    let before_start = file_url(&cold);
    let ignored = file_url(&fixture.path().join("ignored.spoe-backup"));
    let engine = Engine::start_with(
        config,
        || ApproxTextEngine,
        NoWindows,
        |control| {
            open(control, ignored);
            open(control, before_start);
        },
    )
    .unwrap();
    let event = || {
        received
            .recv_timeout(Duration::from_secs(15))
            .expect("no file-open result from NSH")
    };
    let opened_cold = event();
    assert_eq!(opened_cold, expected[0]);
    let control = engine.control();
    open(&control, file_url(&warm));
    let opened_warm = event();
    assert_eq!(opened_warm, expected[1]);
    open(&control, file_url(&invalid));
    assert_eq!(event(), json!({"rejected": true}));

    let evidence = json!({"mode": "headless CI", "architecture": std::env::consts::ARCH,
        "delivery": "NSH engine file URLs, before engine start and after its listener is active",
        "appKit": "not exercised", "cold": opened_cold, "running": opened_warm,
        "invalidBuildRejected": true, "backupExtensionIgnored": true});
    if let Some(path) = std::env::var_os("SUPERPOE_MACOS_FILE_OPEN_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS macOS NSH file events: queued cold file, running file, exact canonical XML, invalid build rejected"
    );
}
