use super::{
    transfer_test::{MAP_IMAGE, Probe},
    *,
};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_step_body_by_index_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let next_node = before.find(r#""id": "node_2""#).unwrap();
    let node_end = before[..next_node].rfind('}').unwrap();
    let insert = before[..node_end].trim_end().len();
    let steps = format!(
        r#", "steps":[{{"title":"同名步骤","body":"相同正文"}},{{"title":"同名步骤","body" : "相同正文","image":"{MAP_IMAGE}","extra":{{"body" : "相同正文","weight":1e2}}}}]"#
    );
    before.insert_str(insert, &steps);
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
    assert_eq!(chapter["id"], "act1");
    assert_eq!(node["id"], "node_1");
    assert_eq!(node["steps"].as_array().unwrap().len(), 2);
    assert_eq!(node["steps"][0]["title"], "同名步骤");
    assert_eq!(node["steps"][1]["title"], "同名步骤");
    assert_eq!(node["steps"][0]["body"], "相同正文");
    assert_eq!(node["steps"][1]["body"], "相同正文");
    assert_eq!(node["steps"][1]["hasImage"], true);
    assert_eq!(initial["result"]["revision"], bundled_sha);

    let save = |expected: &str, index: usize, body: &str| {
        probe.call(STEP_BODY_COMMAND, json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "stepIndex": index, "body": body}))
    };
    assert_eq!(
        save(&bundled_sha, 1, "相同正文"),
        json!({"result": bundled_sha})
    );
    let out_of_bounds = save(&bundled_sha, 2, "找不到的步骤");
    assert!(
        out_of_bounds["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story step not found")),
        "{out_of_bounds}"
    );
    assert!(!user.exists());

    let new_body = "  Look for \"the arch\".\n\n沿石门前进。  ";
    let answer = save(&bundled_sha, 1, new_body);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let old_field = r#""body" : "相同正文""#;
    let start = insert + steps.find(old_field).unwrap();
    let new_field = r#""body" : "  Look for \"the arch\".\n\n沿石门前进。  ""#;
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, 1, "过期正文");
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
    let cold_steps = &catalog["result"]["chapters"][0]["nodes"][0]["steps"];
    assert_eq!(cold_steps.as_array().unwrap().len(), 2);
    assert_eq!(cold_steps[0], node["steps"][0]);
    assert_eq!(cold_steps[1]["title"], node["steps"][1]["title"]);
    assert_eq!(cold_steps[1]["body"], new_body);
    let image = cold.call(
        "storyGuide.stepImage",
        json!({"chapterId": "act1", "nodeId": "node_1", "stepIndex": 1}),
    );
    assert_eq!(image["result"], MAP_IMAGE);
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
        "mode": "storyGuide.saveStepBody, storyGuide.read and storyGuide.stepImage over NSH HostChannel without windows",
        "fixture": "built-in library copy with two identically named steps on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1", "savedStepIndex": 1,
        "coldRead": {"titles": [cold_steps[0]["title"], cold_steps[1]["title"]], "firstBody": cold_steps[0]["body"], "secondBody": cold_steps[1]["body"], "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyTargetStepBodyChanged": true, "sameNamedStepAndImageUnchanged": true,
        "outOfBoundsRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_STEP_BODY_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story step body: act1/node_1 changed only body at step index 1 of two identically named steps; titles and image unchanged, invalid index and stale revision rejected, cold read preserved multiline text"
    );
}
