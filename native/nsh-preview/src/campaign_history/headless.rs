use super::*;
use nsh_core::{ApproxTextEngine, MountBatch, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig, MountSink};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader},
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

struct NoWindows;

impl MountSink for NoWindows {
    fn submit(&self, _: MountBatch) {}
}

const PROBE: &str = r#"
import { host } from 'nsh';
host.on('fixture.historyRequest', async command => {
    try {
        const result = await host.call(command, null, { timeout: 0 });
        host.post('fixture.historyResult', { result });
    } catch (error) {
        host.post('fixture.historyResult', { error: String(error) });
    }
});
host.post('fixture.historyResult', { ready: true });
"#;

struct Probe {
    _engine: Engine,
    host: HostChannel,
    picked: Arc<Mutex<Option<PathBuf>>>,
    results: mpsc::Receiver<Value>,
}

impl Probe {
    fn open(profile: &Path) -> Self {
        let host = HostChannel::new();
        let picked = Arc::new(Mutex::new(None::<PathBuf>));
        let picker = picked.clone();
        register_with_picker(&host, profile, Arc::default(), move || {
            picker.lock().unwrap().take()
        });
        let (sender, results) = mpsc::channel();
        host.handle("fixture.historyResult", move |mut call| {
            let _ = sender.send(call.take_data());
        });
        let mut bundle = Bundle::source(PROBE.to_owned());
        let commands: Vec<_> = COMMANDS
            .into_iter()
            .chain(["fixture.historyResult"])
            .collect();
        bundle.policy.declared =
            Some(Capabilities::from_json(&json!({ "host": commands })).unwrap());
        let mut config = EngineConfig::new(bundle);
        config.host = host.clone();
        let engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();
        let probe = Self {
            _engine: engine,
            host,
            picked,
            results,
        };
        assert_eq!(probe.receive(), json!({ "ready": true }));
        probe
    }

    fn receive(&self) -> Value {
        self.results
            .recv_timeout(Duration::from_secs(15))
            .expect("no campaign history IPC reply")
    }

    fn call(&self, command: &str) -> Value {
        self.host
            .send("fixture.historyRequest", json!(command))
            .unwrap();
        self.receive()
    }

    fn import(&self, path: &Path) -> Value {
        *self.picked.lock().unwrap() = Some(path.to_path_buf());
        self.call(COMMANDS[1])
    }
}

fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[test]
#[ignore = "requires the checkpointed Electron campaign SQLite fixtures"]
fn imports_checkpointed_sqlite_without_writing_source() {
    let fixtures = PathBuf::from(std::env::var_os("SUPERPOE_CAMPAIGN_HISTORY_FIXTURES").unwrap());
    let temp = tempfile::tempdir().unwrap();
    let profile = temp.path().join("profile");
    fs::create_dir(&profile).unwrap();
    let source = temp.path().join("campaign.sqlite");
    fs::copy(fixtures.join("campaign.sqlite"), &source).unwrap();
    let source_bytes = fs::read(&source).unwrap();
    let timer = profile.join("campaign-timer-v1.json");
    let timer_bytes = br#"{"version":1,"active":null,"completed":[],"show_completed":false}"#;
    fs::write(&timer, timer_bytes).unwrap();
    let target = profile.join(HISTORY);
    let probe = Probe::open(&profile);
    assert_eq!(probe.call(COMMANDS[0]), json!({ "result": [] }));
    assert_eq!(probe.call(COMMANDS[1]), json!({ "result": null }));
    assert!(!target.exists());
    let expected = json!({ "result": [
        {"id":3,"status":"running","startedAt":30000,"completedAt":null,"lastCheckpointAt":34321,
            "totalElapsedMs":4321,"currentSegment":"act2","segments":[1020,3301,null,0,null,null],"legacyInterludeMs":null},
        {"id":2,"status":"paused","startedAt":20000,"completedAt":null,"lastCheckpointAt":20654,
            "totalElapsedMs":654,"currentSegment":"act3","segments":[null,0,654,null,null,null],"legacyInterludeMs":null},
        {"id":1,"status":"completed","startedAt":1000,"completedAt":10651,"lastCheckpointAt":10651,
            "totalElapsedMs":9651,"currentSegment":"interlude","segments":[1011,1722,2183,1204,null,null],"legacyInterludeMs":3531},
    ]});
    assert_eq!(probe.import(&source), expected);
    let archive = fs::read(&target).unwrap();
    let archive_mtime = fs::metadata(&target).unwrap().modified().unwrap();
    assert_eq!(probe.import(&source), expected);
    assert_eq!(
        fs::metadata(&target).unwrap().modified().unwrap(),
        archive_mtime
    );
    assert_eq!(probe.call(COMMANDS[1]), json!({ "result": null }));
    assert!(
        probe.import(&target)["error"]
            .as_str()
            .unwrap()
            .contains("outside the NSH archive")
    );

    let journal = source.with_file_name("campaign.sqlite-wal");
    fs::write(&journal, b"fixture journal").unwrap();
    let wal = probe.import(&source);
    assert!(
        wal["error"]
            .as_str()
            .unwrap()
            .contains("without journal files"),
        "{wal}"
    );
    assert_eq!(fs::read(&journal).unwrap(), b"fixture journal");
    fs::remove_file(&journal).unwrap();
    let corrupt_path = fixtures.join("corrupt.sqlite");
    let corrupt_before = fs::read(&corrupt_path).unwrap();
    assert!(probe.import(&corrupt_path)["error"].is_string());
    assert_eq!(fs::read(&corrupt_path).unwrap(), corrupt_before);

    let locked = temp.path().join("rollback.sqlite");
    fs::copy(fixtures.join("rollback.sqlite"), &locked).unwrap();
    let before_lock = fs::read(&locked).unwrap();
    let mut writer = Command::new("node")
        .args([
            "--input-type=module",
            "-e",
            r#"
        import { DatabaseSync } from 'node:sqlite';
        const db = new DatabaseSync(process.argv[1]);
        db.exec('BEGIN IMMEDIATE');
        console.log('locked');
        process.stdin.resume();
        process.stdin.once('end', () => { db.exec('ROLLBACK'); db.close(); });
    "#,
        ])
        .arg(&locked)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut ready = String::new();
    BufReader::new(writer.stdout.take().unwrap())
        .read_line(&mut ready)
        .unwrap();
    assert_eq!(ready.trim(), "locked");
    let rejected = probe.import(&locked);
    drop(writer.stdin.take());
    assert!(writer.wait().unwrap().success());
    assert!(
        rejected["error"]
            .as_str()
            .unwrap()
            .contains("Close Electron"),
        "{rejected}"
    );
    assert_eq!(fs::read(&locked).unwrap(), before_lock);
    assert_eq!(fs::read(&target).unwrap(), archive);

    drop(probe);
    let reopened = Probe::open(&profile).call(COMMANDS[0]);
    assert_eq!(reopened, expected);
    assert_eq!(fs::read(&target).unwrap(), archive);
    assert_eq!(
        fs::metadata(&target).unwrap().modified().unwrap(),
        archive_mtime
    );
    let source_after = fs::read(&source).unwrap();
    assert_eq!(source_after, source_bytes);
    require_no_journal(&source).unwrap();
    assert_eq!(fs::read(&timer).unwrap(), timer_bytes);
    assert_eq!(fs::read_dir(&profile).unwrap().count(), 2);

    let evidence = json!({"architecture":std::env::consts::ARCH,"appKit":"not exercised",
        "mode":"campaignHistory.import and campaignHistory.read over NSH HostChannel with fixture picker",
        "sourceBytes":source_bytes.len(),"sourceSha256Before":sha256(&source_bytes),"sourceSha256After":sha256(&source_after),
        "archiveSha256":sha256(&archive),"runsAfterColdOpen":reopened["result"],"timerStoreUnchanged":true,
        "duplicateImportAndColdOpenDidNotRewrite":true,"cancelDidNotWrite":true,"journalRejected":true,
        "activeWriterRejected":true,"corruptSourceRejected":true,"archiveAsSourceRejected":true,"sourceSidecarsAbsent":true});
    if let Some(path) = std::env::var_os("SUPERPOE_CAMPAIGN_HISTORY_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS campaign SQLite: 3 imported and cold-read runs, active writer and WAL rejected, source SHA-256 {} unchanged",
        sha256(&source_bytes)
    );
}

#[test]
#[ignore = "requires Node.js with node:sqlite"]
fn imports_legacy_progress_interlude_and_databases_without_progress_table() {
    let temp = tempfile::tempdir().unwrap();
    let with_progress = temp.path().join("with-progress.sqlite");
    let without_progress = temp.path().join("without-progress.sqlite");
    let status = Command::new("node")
        .args([
            "--input-type=module",
            "-e",
            r#"
            import { DatabaseSync } from 'node:sqlite';
            for (const [i, path] of process.argv.slice(1).entries()) {
              const db = new DatabaseSync(path);
              db.exec(`CREATE TABLE campaign_runs (id INTEGER PRIMARY KEY, status TEXT,
                started_at INTEGER, completed_at INTEGER, last_checkpoint_at INTEGER,
                total_elapsed_ms INTEGER, current_segment TEXT);
                CREATE TABLE campaign_segments (run_id INTEGER, segment_key TEXT, elapsed_ms INTEGER);
                INSERT INTO campaign_runs VALUES (1, 'running', 1000, NULL, 6000, 5000, 'act4');
                INSERT INTO campaign_segments VALUES (1, 'act4', 4000), (1, 'interlude', 1000);`);
              if (i === 0) db.exec(`CREATE TABLE campaign_progress (run_id INTEGER PRIMARY KEY,
                current_segment TEXT); INSERT INTO campaign_progress VALUES (1, 'interlude');`);
              db.close();
            }
            "#,
        ])
        .arg(&with_progress)
        .arg(&without_progress)
        .status()
        .unwrap();
    assert!(status.success());

    let migrated = serde_json::to_value(read_electron(&with_progress).unwrap()).unwrap();
    assert_eq!(migrated["runs"][0]["status"], "completed");
    assert_eq!(migrated["runs"][0]["completedAt"], 6000);
    assert_eq!(migrated["runs"][0]["currentSegment"], "act4");
    assert_eq!(migrated["runs"][0]["legacyInterludeMs"], 1000);

    let no_progress = serde_json::to_value(read_electron(&without_progress).unwrap()).unwrap();
    assert_eq!(no_progress["runs"][0]["status"], "running");
    assert!(no_progress["runs"][0]["completedAt"].is_null());
}
