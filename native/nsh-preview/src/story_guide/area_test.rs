use super::{follow_test::line, transfer_test::Probe, *};
use crate::client_log;
use std::{
    fs::{self, File},
    io::Write,
    thread,
    time::{Duration, Instant},
};

fn wait_for(probe: &Probe, command: &str, expected: &Value) -> Value {
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        let response = probe.call(command, Value::Null);
        if response["result"] == *expected {
            return response["result"].clone();
        }
        assert!(
            Instant::now() < deadline,
            "{command}: expected {expected}, last reply {response}"
        );
        thread::sleep(client_log::POLL / 2);
    }
}

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_story_area_id_and_follows_the_new_id_from_client_log() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::copy(original, &bundled).unwrap();
    let before = library::read_text(&bundled, MAX_BYTES).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    fs::create_dir(&profile).unwrap();
    let user = profile.join(USER_LIBRARY);
    let path = fixture.path().join("Client.txt");
    fs::write(&path, "").unwrap();
    let log_settings = profile.join(log::SETTINGS);
    client_log::select(&path, &log_settings).unwrap();
    let settings_before = fs::read(&log_settings).unwrap();
    let mut client = File::options().append(true).open(&path).unwrap();

    let old_area = "G1_1";
    let new_area = "G1_1_StoryFixture";
    let probe = Probe::open_with_log(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    assert_eq!(chapter["id"], "act1");
    assert_eq!(chapter["nodes"][0]["id"], "node_1");
    assert_eq!(chapter["nodes"][0]["areaId"], old_area);
    assert_eq!(initial["result"]["revision"], bundled_sha);
    wait_for(&probe, "storyGuide.logStatus", &json!("ready"));
    client.write_all(line(old_area).as_bytes()).unwrap();
    let old_match = wait_for(
        &probe,
        "storyGuide.position",
        &json!({"areaId": old_area, "revision": 1}),
    );

    let save = |revision: &str, area_id: &str| {
        probe.call(NODE_AREA_ID_COMMAND, json!({"revision": revision, "chapterId": "act1", "nodeId": "node_1", "areaId": area_id}))
    };
    assert_eq!(
        save(&bundled_sha, "  G1_1  "),
        json!({"result": bundled_sha})
    );
    assert!(
        save(&bundled_sha, "invalid-id")["error"]
            .as_str()
            .is_some_and(|message| message.contains("Invalid story area ID"))
    );
    assert!(!user.exists());
    let answer = save(&bundled_sha, &format!("  {new_area}  "));
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    let cleared = probe.call("storyGuide.position", Value::Null);
    assert_eq!(cleared["result"], json!({"areaId": null, "revision": 2}));

    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let first_node = before.find(r#""id": "node_1""#).unwrap();
    let old_field = r#""areaId": "G1_1","#;
    let start = first_node + before[first_node..].find(old_field).unwrap();
    let new_field = r#""areaId": "G1_1_StoryFixture","#;
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);
    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, old_area);
    assert!(
        stale["error"]
            .as_str()
            .is_some_and(|error| error.contains("story library changed")),
        "{stale}"
    );
    assert!(library::read_text(&user, MAX_BYTES).unwrap() == saved);
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );

    // Replay the old ID before the new one. If the old ID still matched, it would increment the revision.
    let replay = format!("{}{}", line(old_area), line(new_area));
    client.write_all(replay.as_bytes()).unwrap();
    let live_match = wait_for(
        &probe,
        "storyGuide.position",
        &json!({"areaId": new_area, "revision": 3}),
    );
    drop(probe);

    let cold = Probe::open_with_log(&profile, &resources);
    let catalog = cold.read();
    assert_eq!(catalog["result"]["revision"], saved_revision);
    let chapter = &catalog["result"]["chapters"][0];
    let node = &chapter["nodes"][0];
    assert_eq!(node["areaId"], new_area);
    assert_eq!(node["id"], "node_1");
    assert_eq!(node["mapId"], "act1");
    wait_for(&cold, "storyGuide.logStatus", &json!("ready"));
    assert_eq!(
        cold.call("storyGuide.position", Value::Null)["result"],
        json!({"areaId": null, "revision": 0})
    );
    client.write_all(replay.as_bytes()).unwrap();
    let cold_match = wait_for(
        &cold,
        "storyGuide.position",
        &json!({"areaId": new_area, "revision": 1}),
    );
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    assert_eq!(fs::read(&log_settings).unwrap(), settings_before);
    let bundled_after = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    assert_eq!(bundled_after, bundled_sha);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    let evidence = json!({
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "NSH HostChannel area ID save and Client.txt tail without windows",
        "chapterId": chapter["id"], "nodeId": node["id"], "mapId": node["mapId"],
        "coldRead": {"areaId": node["areaId"], "revision": saved_revision},
        "logPositions": {"oldMatch": old_match, "afterSave": cleared["result"], "liveMatch": live_match, "coldMatch": cold_match},
        "bundledSha256Before": bundled_sha, "bundledSha256After": bundled_after,
        "onlyTargetAreaIdChanged": true, "staleRevisionRejectedWithoutWrite": true,
        "invalidAndUnchangedDidNotWrite": true, "oldIdIgnoredAfterSaveAndRestart": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_AREA_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story area ID: act1/node_1 changed only areaId; stale revision rejected, cold read restored, and Client.txt matched only the new ID after save and restart"
    );
}
