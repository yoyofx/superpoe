use super::COMMANDS;
use crate::{
    client_log,
    story_guide::{self, log::StoryLog},
};
use nsh_core::{ApproxTextEngine, MountBatch, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig, HostChannel, MountSink};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::Write,
    sync::{Arc, mpsc},
    thread,
    time::{Duration, Instant},
};

struct NoWindows;

impl MountSink for NoWindows {
    fn submit(&self, _: MountBatch) {}
}

const PROBE: &str = r#"
import { host } from 'nsh';
host.on('fixture.readMapTimer', async () => {
    try {
        host.post('fixture.mapTimerSample', await host.call('mapTimer.read'));
    } catch (error) {
        host.post('fixture.mapTimerSample', { error: String(error) });
    }
});
host.post('fixture.mapTimerSample', { ready: true });
"#;

#[test]
fn times_map_visit_from_appended_client_log() {
    let fixture = tempfile::tempdir().unwrap();
    let profile = fixture.path().join("profile");
    fs::create_dir(&profile).unwrap();
    let path = fixture.path().join("Client.txt");
    fs::write(
        &path,
        "Generating level 80 area \"MapOld\"\n[LOADING SCREEN]\n",
    )
    .unwrap();
    let settings = profile.join(story_guide::log::SETTINGS);
    client_log::select(&path, &settings).unwrap();
    let before = fs::read(&settings).unwrap();

    let host = HostChannel::new();
    let location = story_guide::register_readonly(&host, &profile, &profile);
    let _watcher = StoryLog::start(&profile, &host, Arc::default(), location);
    let (sender, receiver) = mpsc::channel();
    host.handle("fixture.mapTimerSample", move |mut call| {
        let _ = sender.send(call.take_data());
    });
    let mut bundle = Bundle::source(PROBE.to_owned());
    let commands: Vec<_> = COMMANDS
        .into_iter()
        .chain(["fixture.mapTimerSample"])
        .collect();
    bundle.policy.declared = Some(Capabilities::from_json(&json!({ "host": commands })).unwrap());
    let mut config = EngineConfig::new(bundle);
    config.host = host.clone();
    let _engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();
    let receive = || {
        receiver
            .recv_timeout(Duration::from_secs(10))
            .expect("missing map timer IPC reply")
    };
    assert_eq!(receive(), json!({ "ready": true }));
    let sample = || {
        host.send("fixture.readMapTimer", Value::Null).unwrap();
        let value = receive();
        assert!(value["error"].is_null(), "{value}");
        value
    };
    let wait_for = |predicate: &dyn Fn(&Value) -> bool| {
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            let value = sample();
            if predicate(&value) {
                return value;
            }
            assert!(
                Instant::now() < deadline,
                "map timer did not advance: {value}"
            );
            thread::sleep(Duration::from_millis(40));
        }
    };
    let initial = wait_for(&|value| value["source"] == "ready");
    let idle = json!({"source": "ready", "phase": "idle", "area": null, "seconds": 0});
    assert_eq!(initial, idle, "must not replay pre-existing map");

    let mut log = File::options().append(true).open(&path).unwrap();
    log.write_all(b"2025/04/26 19:47:52 Generating level 81 area \"MapSavanna\" with seed 1\r\n")
        .unwrap();
    thread::sleep(client_log::POLL * 2);
    let generated = sample();
    assert_eq!(
        generated, idle,
        "map generation alone must wait for loading"
    );
    log.write_all(b"[SCENE] Set Source [Savanna]\r\n[LOADING")
        .unwrap();
    thread::sleep(client_log::POLL * 2);
    let partial = sample();
    assert_eq!(partial, idle, "partial loading line must not start timing");

    let completed_loading = Instant::now();
    log.write_all(b" SCREEN]\r\n").unwrap();
    let loaded = wait_for(&|value| value["phase"] == "running");
    assert_eq!(loaded["area"], "MapSavanna");
    let active = wait_for(&|value| value["seconds"].as_u64().unwrap() >= 2);
    assert_eq!(active["phase"], "running");
    log.write_all(b"Generating level 60 area \"HideoutExample\" with seed 2\r\n")
        .unwrap();
    let left = wait_for(&|value| value["phase"] == "finished");
    assert_eq!(left["area"], "MapSavanna");
    let elapsed = left["seconds"].as_u64().unwrap();
    assert!(elapsed >= active["seconds"].as_u64().unwrap());
    assert!(
        elapsed <= completed_loading.elapsed().as_secs(),
        "time before loading was included"
    );
    thread::sleep(Duration::from_millis(1100));
    let after_exit = sample();
    assert_eq!(after_exit, left, "elapsed time must freeze on departure");
    assert_eq!(fs::read(&settings).unwrap(), before);
    assert_eq!(
        fs::read_dir(&profile).unwrap().count(),
        1,
        "timer must not persist visit history"
    );

    let evidence = json!({
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "shared Client.txt watcher and mapTimer.read over NSH HostChannel without windows",
        "initial": initial, "mapGenerated": generated, "partialLoadingLine": partial,
        "loaded": loaded, "running": active, "left": left, "afterExit": after_exit,
        "usedExistingStoryLogSettings": true, "settingsUnchanged": true, "visitHistoryAbsent": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_MAP_TIMER_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS map timer: MapSavanna idle until complete loading line, running after load, left for hideout and held at {elapsed} s"
    );
}
