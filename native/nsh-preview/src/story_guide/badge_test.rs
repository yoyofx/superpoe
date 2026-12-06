use super::{transfer_test::Probe, *};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_badge_text_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let node_start = before.find(r#""id": "node_3""#).unwrap();
    let badge_start = node_start + before[node_start..].find(r#""badge": {"#).unwrap();
    let old_field = r#""text": "10%冰冷抗性""#;
    let start = badge_start + before[badge_start..].find(old_field).unwrap();
    // Repeat the old text in nested metadata so a broad text replacement would fail.
    let extension = r#", "extra": {"text": "10%冰冷抗性", "weight": 1e2, "flags": ["keep"]}"#;
    before.insert_str(start + old_field.len(), extension);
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
    let node = &chapter["nodes"][2];
    let old_badge = &node["badge"];
    assert_eq!(node["id"], "node_3");
    assert_eq!(old_badge["type"], "skill");
    assert_eq!(old_badge["text"], "10%冰冷抗性");
    assert_eq!(initial["result"]["revision"], bundled_sha);

    let save = |expected: &str, badge_text: &str| {
        probe.call(
            NODE_BADGE_TEXT_COMMAND,
            json!({"revision": expected, "chapterId": "act1", "nodeId": "node_3", "badgeText": badge_text}),
        )
    };
    assert_eq!(
        save(&bundled_sha, "10%冰冷抗性"),
        json!({"result": bundled_sha})
    );
    assert!(!user.exists());

    let new_text = "冰抗 12% \"路标\"";
    let answer = save(&bundled_sha, new_text);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let new_field = r#""text": "冰抗 12% \"路标\"""#;
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);
    assert!(saved[start + new_field.len()..].starts_with(extension));

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, "过期标签");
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
    let cold_badge = &cold["result"]["chapters"][0]["nodes"][2]["badge"];
    assert_eq!(cold_badge["text"], new_text);
    assert_eq!(cold_badge["type"], old_badge["type"]);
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
        "mode": "storyGuide.saveNodeBadgeText and storyGuide.read over NSH HostChannel without windows",
        "fixture": "built-in library copy with nested badge metadata on act1/node_3",
        "chapterId": "act1", "nodeId": "node_3", "oldBadge": old_badge,
        "coldRead": {"badge": cold_badge, "revision": saved_revision},
        "retainedExtensionJson": extension.trim_start_matches(", "),
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyTargetBadgeTextChanged": true, "staleRevisionRejectedWithoutWrite": true,
        "unchangedDidNotCreateUserLibrary": true, "coldReadDidNotRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_BADGE_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story badge: act1/node_3 changed only badge.text; skill type and nested metadata unchanged, stale revision rejected, cold read restored and fixture SHA-256 unchanged"
    );
}
