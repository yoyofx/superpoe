use super::{
    transfer_test::{MAP_IMAGE, Probe},
    *,
};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn appends_only_one_story_step_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let next_node = before.find(r#""id": "node_2""#).unwrap();
    let node_end = before[..next_node].rfind('}').unwrap();
    let insert = before[..node_end].trim_end().len();
    let prior = format!(
        r#"{{"title":"河岸路标","body":"保持原文","image":"{MAP_IMAGE}"}}, {{"title":"河岸路标","image":"{MAP_IMAGE}","extra":{{"weight":1e2}}}}"#
    );
    let steps = format!(", \"steps\":[ {prior} \n ]");
    before.insert_str(insert, &steps);
    let append_at = insert + steps.len() - " \n ]".len();
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    let node = &chapter["nodes"][0];
    let old_steps = node["steps"].as_array().unwrap();
    assert_eq!(chapter["id"], "act1");
    assert_eq!(node["id"], "node_1");
    assert_eq!(old_steps.len(), 2);
    assert!(old_steps.iter().all(|step| step["hasImage"] == true));
    assert_eq!(initial["result"]["revision"], bundled_sha);
    assert!(!user.exists());

    let title = "查找 \"石门\"";
    let body = "沿河岸前进。\n\n抵达石门。";
    let args = json!({"revision": bundled_sha, "chapterId": "act1", "nodeId": "node_1", "title": title, "body": body});
    let saved_reply = probe.call(STEP_ADD_COMMAND, args.clone());
    let saved_revision = saved_reply["result"]
        .as_str()
        .unwrap_or_else(|| panic!("append failed: {saved_reply}"));
    assert_ne!(saved_revision, bundled_sha);
    let entry = r#",{"title":"查找 \"石门\"","body":"沿河岸前进。\n\n抵达石门。"}"#;
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    assert!(saved[..append_at] == before[..append_at]);
    assert_eq!(&saved[append_at..append_at + entry.len()], entry);
    assert!(saved[append_at + entry.len()..] == before[append_at..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = probe.call(STEP_ADD_COMMAND, args);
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

    let cold = Probe::open(&profile, &resources);
    let catalog = cold.read();
    assert_eq!(catalog["result"]["revision"], saved_revision);
    let cold_steps = catalog["result"]["chapters"][0]["nodes"][0]["steps"]
        .as_array()
        .unwrap();
    assert_eq!(cold_steps.len(), old_steps.len() + 1);
    assert_eq!(&cold_steps[..old_steps.len()], old_steps);
    let new_step = cold_steps.last().unwrap();
    assert_eq!(*new_step, json!({"title": title, "body": body}));
    for index in 0..old_steps.len() {
        let image = cold.call(
            "storyGuide.stepImage",
            json!({"chapterId": "act1", "nodeId": "node_1", "stepIndex": index}),
        );
        assert_eq!(image["result"], MAP_IMAGE);
    }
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
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.addStep, storyGuide.read and storyGuide.stepImage over NSH HostChannel without windows",
        "fixture": "built-in copy with two existing steps and embedded images on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1", "stepsBefore": old_steps.len(),
        "coldRead": {"steps": cold_steps.len(), "appendedStep": new_step, "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyOneStepAppendedAtTargetEnd": true, "existingStepsAndImagesUnchanged": true,
        "staleRevisionRejectedWithoutWrite": true, "coldReadDidNotRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_STEP_ADD_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story add step: act1/node_1 appended exactly one step after two existing entries; original steps and images unchanged, stale revision rejected, cold read restored the appended step"
    );
}
