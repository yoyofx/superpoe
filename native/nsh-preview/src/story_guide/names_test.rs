use super::{transfer_test::Probe, *};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_realm_names_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let node = before.find(r#""id": "node_1""#).unwrap();
    let names = node + before[node..].find(r#""names": {"#).unwrap();
    let international_field = r#""international": "河岸""#;
    let chinese_field = r#""chinese": "污流河畔""#;
    let international_start = names + before[names..].find(international_field).unwrap();
    let chinese_start = names + before[names..].find(chinese_field).unwrap();
    // Seed nested lookalikes to catch replacing anything outside the two intended tokens.
    let extension = r#", "extra": {"international": "河岸", "chinese": "污流河畔", "weight": 1e2}"#;
    before.insert_str(chinese_start + chinese_field.len(), extension);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    assert_eq!(chapter["id"], "act1");
    let node = &chapter["nodes"][0];
    assert_eq!(node["id"], "node_1");
    assert_eq!(node["title"], "河岸");
    assert_eq!(
        node["names"],
        json!({"international": "河岸", "chinese": "污流河畔"})
    );
    assert_eq!(initial["result"]["revision"], bundled_sha);

    let save = |expected: &str, names: Value| {
        probe.call(
            NODE_NAMES_COMMAND,
            json!({
                "revision": expected, "chapterId": "act1", "nodeId": "node_1", "names": names,
            }),
        )
    };
    assert_eq!(
        save(&bundled_sha, node["names"].clone()),
        json!({"result": bundled_sha})
    );
    assert!(!user.exists());

    let new_names = json!({"international": "河岸「開荒」", "chinese": "污流河畔「开荒」"});
    let answer = save(&bundled_sha, new_names.clone());
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let mut expected = before;
    expected.replace_range(
        chinese_start..chinese_start + chinese_field.len(),
        r#""chinese": "污流河畔「开荒」""#,
    );
    expected.replace_range(
        international_start..international_start + international_field.len(),
        r#""international": "河岸「開荒」""#,
    );
    assert!(
        saved == expected,
        "bytes outside the two realm names changed"
    );
    assert!(saved.contains(extension));
    drop(expected);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(
        &bundled_sha,
        json!({"international": "過期", "chinese": "过期"}),
    );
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
    drop(probe);

    let cold = Probe::open(&profile, &resources).read();
    assert_eq!(cold["result"]["revision"], saved_revision);
    let cold_node = &cold["result"]["chapters"][0]["nodes"][0];
    assert_eq!(cold_node["names"], new_names);
    assert_eq!(cold_node["title"], node["title"]);
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    let bundled_after = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    assert_eq!(bundled_after, bundled_sha);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    let evidence = json!({
        "architecture": std::env::consts::ARCH,
        "appKit": "not exercised",
        "mode": "storyGuide.saveNodeNames and storyGuide.read over NSH HostChannel without windows",
        "fixture": "built-in library copy with nested realm-name metadata on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1", "oldNames": node["names"],
        "coldRead": {"names": cold_node["names"], "title": cold_node["title"], "revision": saved_revision},
        "retainedExtensionJson": extension.trim_start_matches(", "),
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyTargetRealmNamesChanged": true, "staleRevisionRejectedWithoutWrite": true,
        "unchangedDidNotCreateUserLibrary": true, "coldReadDidNotRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_NAMES_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story realm names: act1/node_1 changed only names.international and names.chinese; title and nested metadata unchanged, stale revision rejected, cold read restored and fixture SHA-256 unchanged"
    );
}
