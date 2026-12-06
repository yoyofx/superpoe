use super::{
    log::{SETTINGS, StoryLog},
    read_test::NoWindows,
    *,
};
use crate::client_log;
use nsh_core::{ApproxTextEngine, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig};
use std::{
    fs::{self, File},
    io::Write,
    sync::mpsc,
    time::Duration,
};

const PROBE: &str = r#"
import { host } from 'nsh';
const post = value => host.post('fixture.storyFollow', value);
const call = key => host.call(`storyGuide.${key}`, null, { timeout: 0 });
(async () => {
    try {
        const { chapters, revision } = await call('read');
        const position = ({ areaId, revision }) => {
            let match = null;
            if (areaId) {
                for (const chapter of chapters) {
                    const node = [...chapter.flowOrder.map(id => chapter.nodes.find(node => node.id === id)),
                        ...chapter.nodes].find(node => node?.areaId === areaId);
                    if (node) {
                        match = { chapter: chapter.id, node: node.id, map: node.mapId };
                        break;
                    }
                }
            }
            return { areaId, revision, match };
        };
        host.on('storyGuide.position', value => post({ position: position(value) }));
        const initialPosition = position(await call('position'));
        let ready = false;
        const onStatus = status => {
            if (status === 'ready' && !ready) {
                ready = true;
                post({ initialPosition, librarySha256: revision });
            }
        };
        host.on('storyGuide.logStatus', onStatus);
        onStatus(await call('logStatus'));
    } catch (error) {
        post({ error: String(error) });
    }
})();
"#;

pub(super) fn line(area: &str) -> String {
    format!("2025/04/26 19:47:52 Generating level 43 area \"{area}\" with seed 23\r\n")
}

fn probe(profile: &Path, resources: &Path) -> (StoryLog, Engine, mpsc::Receiver<Value>) {
    let host = HostChannel::new();
    let location = register_readonly(&host, profile, resources);
    let watcher = StoryLog::start(profile, &host, Arc::default(), location);
    let (send, receive) = mpsc::channel();
    host.handle("fixture.storyFollow", move |mut call| {
        let _ = send.send(call.take_data());
    });
    let mut bundle = Bundle::source(PROBE.to_owned());
    let commands: Vec<_> = READ_COMMANDS
        .into_iter()
        .chain(log::COMMANDS)
        .chain(["fixture.storyFollow"])
        .collect();
    bundle.policy.declared = Some(Capabilities::from_json(&json!({"host": commands})).unwrap());
    let mut config = EngineConfig::new(bundle);
    config.host = host;
    (
        watcher,
        Engine::start(config, || ApproxTextEngine, NoWindows).unwrap(),
        receive,
    )
}

#[test]
#[ignore = "requires the complete packaged story resource"]
fn follows_five_chapters_from_client_log() {
    let resources = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap());
    let fixture = tempfile::tempdir().unwrap();
    let profile = fixture.path().join("profile");
    fs::create_dir(&profile).unwrap();
    let path = fixture.path().join("Client.txt");
    let previous = line("G4_town");
    fs::write(&path, &previous).unwrap();
    let settings = profile.join(SETTINGS);
    client_log::select(&path, &settings).unwrap();
    let settings_before = fs::read(&settings).unwrap();
    let forever = Duration::from_secs(20);
    let no_transition = |events: &mpsc::Receiver<Value>| {
        assert_eq!(
            events.recv_timeout(client_log::POLL * 3),
            Err(mpsc::RecvTimeoutError::Timeout)
        );
    };

    let (watcher, engine, events) = probe(&profile, &resources);
    let initial = events.recv_timeout(forever).unwrap();
    let empty = json!({"areaId": null, "revision": 0, "match": null});
    assert_eq!(initial["initialPosition"], empty, "{initial}");
    let library_sha = &initial["librarySha256"];
    assert_eq!(
        *library_sha,
        revision(&library::read_text(&resources.join(BUNDLED_LIBRARY), MAX_BYTES).unwrap())
    );

    let mut log = File::options().append(true).open(&path).unwrap();
    let first = line("G1_town");
    log.write_all(&first.as_bytes()[..40]).unwrap();
    no_transition(&events);
    let mut transitions = Vec::new();
    for (index, (area, chapter, node)) in [
        ("G1_town", "act1", "node_2"),
        ("G1_2", "act1", "node_3"),
        ("G2_town", "act2", "node_2"),
        ("G3_town", "act3", "node_2"),
        ("G4_town", "act4", "node_1"),
        ("P3_Town", "act5", "node_1"),
        ("G2_town", "act2", "node_2"),
    ]
    .into_iter()
    .enumerate()
    {
        match index {
            0 => log.write_all(&first.as_bytes()[40..]).unwrap(),
            _ => log.write_all(line(area).as_bytes()).unwrap(),
        }
        let actual = events.recv_timeout(forever).unwrap();
        assert_eq!(
            actual,
            json!({"position": { "areaId": area, "revision": index + 1,
            "match": {"chapter": chapter, "node": node, "map": chapter} }})
        );
        transitions.push(actual["position"].clone());
        if index == 5 {
            log.write_all(
                format!(
                    "[SCENE] Set Source [Kingsmarch]\r\n{}",
                    line("UnknownStoryFixture")
                )
                .as_bytes(),
            )
            .unwrap();
            no_transition(&events);
        }
    }
    let log_before = fs::read(&path).unwrap();
    drop((watcher, engine, log));
    let (_watcher, _engine, events) = probe(&profile, &resources);
    let reopened = events.recv_timeout(forever).unwrap();
    assert_eq!(
        reopened,
        json!({"initialPosition": empty, "librarySha256": library_sha})
    );
    assert_eq!(fs::read(&settings).unwrap(), settings_before);
    assert_eq!(fs::read(&path).unwrap(), log_before);
    assert_eq!(
        fs::read_dir(&profile).unwrap().count(),
        1,
        "unexpected timer or story library writes"
    );

    let evidence = json!({"architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "Client.txt tail and NSH HostChannel without windows", "librarySha256": library_sha,
        "transitions": transitions, "splitLineWaitedForNewline": true, "unknownAreaKeptRevision": 6,
        "unknownAreaKeptMatch": transitions[5]["match"], "oldLogSkippedAtStartAndColdRestart": true,
        "logAndSettingsUnchanged": true, "profileContainsOnlyStoryLogSettings": true});
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_FOLLOW_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS Client.txt: 7 transitions across 5 chapters; split line waited, unknown area kept act5/node_1, cold restart skipped old lines"
    );
}
