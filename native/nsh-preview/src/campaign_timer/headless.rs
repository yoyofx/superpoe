use super::{COMMANDS, STORE};
use crate::{
    campaign_log::{self, CampaignLog},
    client_log, map_timer,
};
use nsh_core::{ApproxTextEngine, MountBatch, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig, HostChannel, MountSink};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::Write,
    path::Path,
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
host.on('fixture.campaignRequest', async ({ command, args }) => {
    try {
        host.post('fixture.campaignResult', { value: await host.call(command, args) });
    } catch (error) {
        host.post('fixture.campaignResult', { error: String(error) });
    }
});
host.post('fixture.campaignResult', { ready: true });
"#;

struct Probe {
    watcher: CampaignLog,
    _engine: Engine,
    host: HostChannel,
    results: mpsc::Receiver<Value>,
}

impl Probe {
    fn start(profile: &Path) -> Self {
        let host = HostChannel::new();
        let watcher = CampaignLog::start(profile, &host, Arc::default());
        let (sender, results) = mpsc::channel();
        host.handle("fixture.campaignResult", move |mut call| {
            let _ = sender.send(call.take_data());
        });
        let mut bundle = Bundle::source(PROBE.to_owned());
        let commands: Vec<_> = COMMANDS
            .into_iter()
            .chain(map_timer::COMMANDS)
            .chain(campaign_log::COMMANDS)
            .chain(["fixture.campaignResult"])
            .collect();
        bundle.policy.declared =
            Some(Capabilities::from_json(&json!({ "host": commands })).unwrap());
        let mut config = EngineConfig::new(bundle);
        config.host = host.clone();
        let engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();
        let probe = Self {
            watcher,
            _engine: engine,
            host,
            results,
        };
        assert_eq!(probe.receive(), json!({ "ready": true }));
        if profile.join(campaign_log::SETTINGS).exists() {
            probe.wait_for("mapTimer.read", |value| value["source"] == "ready");
        }
        probe
    }

    fn receive(&self) -> Value {
        self.results
            .recv_timeout(Duration::from_secs(10))
            .expect("no campaign probe reply")
    }

    fn request(&self, command: &str, args: Value) -> Value {
        self.host
            .send(
                "fixture.campaignRequest",
                json!({ "command": command, "args": args }),
            )
            .unwrap();
        self.receive()
    }

    fn call(&self, command: &str, args: Value) -> Value {
        let result = self.request(command, args);
        assert!(
            result["error"].is_null() && result.get("value").is_some(),
            "{command}: {result}"
        );
        result["value"].clone()
    }

    fn wait_for(&self, command: &str, until: impl Fn(&Value) -> bool) -> Value {
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            let value = self.call(command, Value::Null);
            if until(&value) {
                return value;
            }
            assert!(
                Instant::now() < deadline,
                "{command} did not reach the requested state: {value}"
            );
            thread::sleep(Duration::from_millis(40));
        }
    }

    fn chapter(&self, chapter: u8) -> Value {
        self.wait_for("campaignTimer.read", |value| value["chapter"] == chapter)
    }

    fn action(&self, action: &str) -> Value {
        self.call("campaignTimer.action", json!(action))
    }
}

fn enter(log: &mut File, area: &str) {
    writeln!(
        log,
        "2025/04/26 19:47:52 Generating level 43 area \"{area}\" with seed 23\r"
    )
    .unwrap();
}

#[test]
fn resumes_campaign_after_cold_open_with_shared_client_log() {
    let fixture = tempfile::tempdir().unwrap();
    let profile = fixture.path().join("profile");
    fs::create_dir(&profile).unwrap();
    let path = fixture.path().join("Client.txt");
    let mut log = File::options()
        .create_new(true)
        .append(true)
        .open(&path)
        .unwrap();
    enter(&mut log, "G6_town");
    let settings = profile.join(campaign_log::SETTINGS);
    client_log::select(&path, &settings).unwrap();
    let saved_settings = fs::read(&settings).unwrap();
    let store = profile.join(STORE);

    let probe = Probe::start(&profile);
    probe.wait_for("mapTimer.read", |value| value["source"] == "ready");
    let initial = probe.call("campaignTimer.read", Value::Null);
    assert_eq!(
        (initial["phase"].as_str(), initial["chapter"].as_u64()),
        (Some("idle"), Some(0))
    );
    assert!(
        !store.exists(),
        "reading an empty profile must not write timing state"
    );
    enter(&mut log, "G1_town");
    assert_eq!(probe.chapter(1)["phase"], "idle");
    let act1 = probe.action("start");
    assert_eq!(act1["phase"], "running");
    assert_eq!(act1["chapter"], 1);
    probe.wait_for("campaignTimer.read", |value| {
        value["seconds"].as_u64().unwrap() >= 1
    });
    enter(&mut log, "G2_town");
    let act2 = probe.chapter(2);
    assert!(act2["segments"][0].as_u64().unwrap() >= 1);

    enter(&mut log, "G4_UnknownFixture");
    enter(&mut log, "G1_town");
    enter(&mut log, "G4_WorldMap");
    enter(&mut log, "P1_Town");
    enter(&mut log, "P2_Town");
    enter(&mut log, "MapSavanna");
    log.write_all(b"[LOADING SCREEN]\r\n").unwrap();
    probe.wait_for("mapTimer.read", |value| value["area"] == "MapSavanna");
    assert_eq!(probe.call("campaignTimer.read", Value::Null)["chapter"], 2);
    let paused = probe.action("pause");
    assert_eq!(paused["phase"], "paused");
    let paused_bytes = fs::read(&store).unwrap();
    drop(probe);
    thread::sleep(Duration::from_millis(1150));
    let probe = Probe::start(&profile);
    let paused_after_reopen = probe.call("campaignTimer.read", Value::Null);
    assert_eq!(paused_after_reopen, paused);
    assert_eq!(fs::read(&store).unwrap(), paused_bytes);
    let resumed = probe.action("resume");
    assert_eq!(resumed["phase"], "running");
    assert_eq!(resumed["seconds"], paused["seconds"]);
    let paused_seconds = paused["seconds"].as_u64().unwrap();
    probe.wait_for("campaignTimer.read", |value| {
        value["seconds"].as_u64().unwrap() > paused_seconds
    });
    enter(&mut log, "G3_town");
    let before_close = probe.chapter(3);
    assert_eq!(before_close["phase"], "running");
    let running_bytes = fs::read(&store).unwrap();
    drop(probe);
    enter(&mut log, "G6_town");
    thread::sleep(Duration::from_millis(1150));

    let probe = Probe::start(&profile);
    let cold = probe.call("campaignTimer.read", Value::Null);
    assert_eq!(cold["phase"], "running");
    assert_eq!(
        cold["chapter"], 3,
        "must not replay log lines written while closed"
    );
    assert!(cold["seconds"].as_u64().unwrap() > before_close["seconds"].as_u64().unwrap());
    assert_eq!(cold["segments"][0], before_close["segments"][0]);
    assert_eq!(cold["segments"][1], before_close["segments"][1]);
    assert!(cold["segments"][2].as_u64().unwrap() > before_close["segments"][2].as_u64().unwrap());
    assert_eq!(fs::read(&store).unwrap(), running_bytes);
    enter(&mut log, "G4_town");
    let act4 = probe.chapter(4);
    enter(&mut log, "G5_town");
    let act5 = probe.chapter(5);
    assert_eq!(act5["phase"], "running");
    enter(&mut log, "G6_town");
    let act6 = probe.chapter(6);
    let completed = probe.action("complete");
    assert_eq!(completed["phase"], "finished");
    let history = probe.call("campaignTimer.completedRuns", Value::Null);
    assert_eq!(history.as_array().unwrap().len(), 1);
    assert_eq!(
        history[0]["segments"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|value| value.is_number())
            .count(),
        6
    );
    assert_eq!(fs::read(&settings).unwrap(), saved_settings);
    assert_eq!(
        fs::read_dir(&profile).unwrap().count(),
        2,
        "only log selection and local timer state are expected"
    );

    let evidence = json!({ "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "shared Client.txt watcher and campaignTimer IPC without windows", "initial": initial,
        "chapters": [act1, act2, before_close, act4, act5, act6], "paused": paused,
        "pausedAfterColdOpen": paused_after_reopen, "resumed": resumed, "runningAfterColdOpen": cold,
        "completed": completed, "localHistory": history, "unknownOldAndMapAreasDidNotAdvance": true,
        "oldLogSkippedOnColdOpen": true, "timerStoreUnchangedByColdOpen": true,
        "sharedLogSettingsUnchanged": true, "importedHistoryAbsent": true });
    if let Some(path) = std::env::var_os("SUPERPOE_CAMPAIGN_TIMER_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS campaign timer: chapters 1–6, paused at {paused_seconds} s across cold open, resumed and restored running at {} → {} s including closed time",
        before_close["seconds"], cold["seconds"]
    );
}

#[test]
fn tracking_switch_persists_pauses_and_skips_disabled_log_lines() {
    let fixture = tempfile::tempdir().unwrap();
    let profile = fixture.path().join("profile");
    fs::create_dir(&profile).unwrap();
    let path = fixture.path().join("Client.txt");
    let mut log = File::options()
        .create_new(true)
        .append(true)
        .open(&path)
        .unwrap();
    client_log::select(&path, &profile.join(campaign_log::SETTINGS)).unwrap();
    let probe = Probe::start(&profile);
    probe.wait_for("mapTimer.read", |value| value["source"] == "ready");
    assert_eq!(probe.call("campaignTimer.tracking", Value::Null), true);
    enter(&mut log, "G1_town");
    probe.chapter(1);
    assert_eq!(probe.action("start")["phase"], "running");
    assert_eq!(probe.call("campaignTimer.setTracking", json!(false)), false);
    assert_eq!(probe.call("mapTimer.read", Value::Null)["source"], "ready");
    let paused = probe.call("campaignTimer.read", Value::Null);
    assert_eq!(paused["phase"], "paused");
    enter(&mut log, "G5_town");
    enter(&mut log, "MapSavanna");
    writeln!(log, "[LOADING SCREEN]").unwrap();
    let map = probe.wait_for("mapTimer.read", |v| v["area"] == "MapSavanna");
    assert_eq!(map["phase"], "running");
    assert_eq!(probe.call("campaignTimer.read", Value::Null), paused);
    drop(probe);

    let probe = Probe::start(&profile);
    assert_eq!(probe.call("campaignTimer.tracking", Value::Null), false);
    assert_eq!(probe.call("campaignTimer.read", Value::Null), paused);
    assert_eq!(probe.call("campaignTimer.setTracking", json!(true)), true);
    probe.wait_for("mapTimer.read", |value| value["source"] == "ready");
    assert_eq!(probe.call("campaignTimer.read", Value::Null)["chapter"], 1);
    assert_eq!(probe.action("resume")["phase"], "running");
    enter(&mut log, "G2_town");
    assert_eq!(probe.chapter(2)["phase"], "running");
}

#[test]
fn reenabling_tracking_forgets_the_last_character_without_losing_map_events() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("Client.txt");
    let mut log = File::create(&path).unwrap();
    client_log::select(&path, &dir.path().join(campaign_log::SETTINGS)).unwrap();
    let probe = Probe::start(dir.path());
    enter(&mut log, "G6_town");
    probe.chapter(6);
    assert_eq!(probe.action("start")["chapter"], 6);
    probe.action("complete");
    probe.call("campaignTimer.setTracking", json!(false));
    enter(&mut log, "G4_town");
    enter(&mut log, "MapLive");
    writeln!(log, "[LOADING SCREEN]").unwrap();
    write!(log, "Generating level 45 area \"G5_").unwrap();
    probe.call("campaignTimer.setTracking", json!(true));
    writeln!(log, "town\" with seed 23").unwrap();
    let visit = probe.wait_for("mapTimer.read", |v| v["phase"] == "finished");
    assert_eq!(visit["area"], "MapLive");
    assert_eq!(probe.action("start")["chapter"], 0);
    enter(&mut log, "G1_town");
    assert_eq!(probe.chapter(1)["phase"], "running");
    let completed = probe.call("campaignTimer.completedRuns", Value::Null);
    assert!(completed[0]["segments"][5].is_number());
}

#[test]
fn failed_tracking_or_stopwatch_write_keeps_racing_and_elapsed_time() {
    let dir = tempfile::tempdir().unwrap();
    let tracking = dir.path().join(campaign_log::TRACKING);
    let store = dir.path().join(STORE);
    let probe = Probe::start(dir.path());
    let started = probe.call(
        "campaignTimer.action",
        json!({"action":"start","delayMs":1250}),
    );
    assert!(started["seconds"].as_u64().unwrap() >= 1);
    let original = fs::read(&store).unwrap();
    let try_disable = || {
        let result = probe.request("campaignTimer.setTracking", json!(false));
        assert!(result["error"].as_str().unwrap().contains("Could not save"));
        assert_eq!(probe.call("campaignTimer.tracking", Value::Null), true);
        assert_eq!(probe.call("campaignTimer.read", Value::Null)["phase"], "running");
    };
    fs::create_dir(&tracking).unwrap();
    try_disable();
    assert_eq!(fs::read(&store).unwrap(), original);
    fs::remove_dir(&tracking).unwrap();
    fs::rename(&store, dir.path().join("backup")).unwrap();
    fs::create_dir(&store).unwrap();
    try_disable();
    let saved: Value = serde_json::from_slice(&fs::read(tracking).unwrap()).unwrap();
    assert_eq!(saved["enabled"], true);
}

#[test]
fn picking_a_log_preserves_manual_time_while_running_or_paused() {
    let dir = tempfile::tempdir().unwrap();
    let probe = Probe::start(dir.path());
    let select = probe.watcher.log_selector();
    let start = probe.call("mapTimer.action", json!({"action":"start","delayMs":1250}));
    assert!(start["seconds"].as_u64().unwrap() >= 1);
    let first = dir.path().join("Client.txt");
    fs::write(&first, "Generating level 80 area \"MapOld\"\n[LOADING SCREEN]\n").unwrap();
    select(first).unwrap();
    let running = probe.wait_for("mapTimer.read", |v| v["source"] == "ready");
    assert_eq!(running["phase"], "running");
    assert!(running["area"].is_null());
    let paused = probe.call("mapTimer.action", json!("pause"));
    assert!(paused["seconds"].as_u64().unwrap() >= 1);
    let second = tempfile::tempdir().unwrap();
    let path = second.path().join("Client.txt");
    let mut log = File::create(&path).unwrap();
    select(path).unwrap();
    assert_eq!(probe.call("mapTimer.action", json!("pause")), paused);
    enter(&mut log, "MapLive");
    writeln!(log, "[LOADING SCREEN]").unwrap();
    let running = probe.wait_for("mapTimer.read", |v| v["area"] == "MapLive");
    assert_eq!(running["phase"], "running");
}
