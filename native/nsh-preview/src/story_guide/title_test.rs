use super::{transfer_test::Probe, *};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_title_and_rejects_stale_revision() {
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
    let old_title = "河岸";
    let new_title = "河岸「开荒」\"入口\"";
    assert_eq!(chapter["nodes"][0]["title"], old_title);
    assert_eq!(initial["result"]["revision"], bundled_sha);

    let save = |expected: &str, title: &str| {
        probe.call(
            NODE_TITLE_COMMAND,
            json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "title": title}),
        )
    };
    assert_eq!(
        save(&bundled_sha, old_title),
        json!({"result": bundled_sha})
    );
    assert!(
        save(&bundled_sha, " \t\u{3000}")["error"]
            .as_str()
            .is_some_and(|error| error.contains("title cannot be blank"))
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, new_title);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let first_node = before.find(r#""id": "node_1""#).unwrap();
    let old_field = r#""title": "河岸","#;
    let start = first_node + before[first_node..].find(old_field).unwrap();
    let new_field = r#""title": "河岸「开荒」\"入口\"","#;
    assert!(saved[..start] == before[..start]);
    assert!(saved[start..start + new_field.len()] == *new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, "旧版本提交");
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
    assert_eq!(
        cold["result"]["chapters"][0]["nodes"][0]["title"],
        new_title
    );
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
        "mode": "storyGuide.saveNodeTitle and storyGuide.read over NSH HostChannel without windows",
        "chapterId": "act1", "nodeId": "node_1", "oldTitle": old_title,
        "coldRead": {"title": cold["result"]["chapters"][0]["nodes"][0]["title"], "revision": saved_revision},
        "bundledSha256Before": bundled_sha, "bundledSha256After": bundled_after,
        "onlyTargetTitleChanged": true, "staleRevisionRejectedWithoutWrite": true,
        "blankAndUnchangedDidNotCreateUserLibrary": true, "coldReadDidNotRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_TITLE_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story title: act1/node_1 {old_title} → {new_title}; only the title changed, stale revision rejected, cold read restored and built-in SHA-256 unchanged"
    );
}
