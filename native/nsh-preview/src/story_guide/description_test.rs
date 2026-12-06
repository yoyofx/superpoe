use super::{transfer_test::Probe, *};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_description_and_rejects_stale_revision() {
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
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    assert_eq!(chapter["id"], "act1");
    assert_eq!(chapter["nodes"][0]["id"], "node_1");
    assert_eq!(initial["result"]["revision"], bundled_sha);
    let old_description = "初始点河岸，迅速拿装备技能石跑到BOOS房，击杀后到达营地\n";
    let new_description = "  Read \"the map\".\n\n沿河前进，进入营地。  ";
    assert_eq!(chapter["nodes"][0]["description"], old_description);

    let save = |expected: &str, description: &str| {
        probe.call(
            NODE_DESCRIPTION_COMMAND,
            json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "description": description}),
        )
    };
    assert_eq!(
        save(&bundled_sha, old_description),
        json!({"result": bundled_sha})
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, new_description);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let first_node = before.find(r#""id": "node_1""#).unwrap();
    let old_field = r#""description": "初始点河岸，迅速拿装备技能石跑到BOOS房，击杀后到达营地\n","#;
    let new_field = r#""description": "  Read \"the map\".\n\n沿河前进，进入营地。  ","#;
    let start = first_node + before[first_node..].find(old_field).unwrap();
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, "过期版本\n不应覆盖已保存正文");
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
    let cold_description = &cold["result"]["chapters"][0]["nodes"][0]["description"];
    assert_eq!(cold_description, new_description);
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
        "mode": "storyGuide.saveNodeDescription and storyGuide.read over NSH HostChannel without windows",
        "chapterId": "act1", "nodeId": "node_1",
        "coldRead": {"description": cold_description, "revision": saved_revision},
        "bundledSha256Before": bundled_sha, "bundledSha256After": bundled_after,
        "onlyTargetDescriptionChanged": true, "staleRevisionRejectedWithoutWrite": true,
        "unchangedDidNotCreateUserLibrary": true, "coldReadDidNotRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_DESCRIPTION_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story description: act1/node_1 preserved three lines including a blank line, quotes and surrounding spaces; only description changed, stale revision rejected, cold read restored and built-in SHA-256 unchanged"
    );
}
