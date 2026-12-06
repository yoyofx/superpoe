use super::{transfer_test::Probe, *};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_hint_and_rejects_stale_revision() {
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
    let old_hint = "初始点河岸，迅速拿装备技能石跑到BOOS房";
    let new_hint = "  Follow the \"river\".\n从左侧上坡。  ";
    assert_eq!(chapter["nodes"][0]["hint"], old_hint);

    let save = |expected: &str, hint: &str| {
        probe.call(
            NODE_HINT_COMMAND,
            json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "hint": hint}),
        )
    };
    assert_eq!(save(&bundled_sha, old_hint), json!({"result": bundled_sha}));
    assert!(!user.exists());

    let answer = save(&bundled_sha, new_hint);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let first_node = before.find(r#""id": "node_1""#).unwrap();
    let old_field = r#""hint": "初始点河岸，迅速拿装备技能石跑到BOOS房","#;
    let new_field = r#""hint": "  Follow the \"river\".\n从左侧上坡。  ","#;
    let start = first_node + before[first_node..].find(old_field).unwrap();
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, "过期版本\n不应覆盖已保存路线提示");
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
    let cold_hint = &cold["result"]["chapters"][0]["nodes"][0]["hint"];
    assert_eq!(cold_hint, new_hint);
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
        "mode": "storyGuide.saveNodeHint and storyGuide.read over NSH HostChannel without windows",
        "chapterId": "act1", "nodeId": "node_1",
        "coldRead": {"hint": cold_hint, "revision": saved_revision},
        "bundledSha256Before": bundled_sha, "bundledSha256After": bundled_after,
        "onlyTargetHintChanged": true, "staleRevisionRejectedWithoutWrite": true,
        "unchangedDidNotCreateUserLibrary": true, "coldReadDidNotRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_HINT_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story hint: act1/node_1 preserved two lines, quotes and surrounding spaces; only hint changed, stale revision rejected, cold read restored and built-in SHA-256 unchanged"
    );
}
