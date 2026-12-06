use super::{
    transfer_test::{MAP_IMAGE, Probe},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn deletes_only_the_selected_story_step_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let next_node = before.find(r#""id": "node_2""#).unwrap();
    let node_end = before[..next_node].rfind('}').unwrap();
    let insert = before[..node_end].trim_end().len();
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 1, 1);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&[64, 128, 192])
        .unwrap();
    let third_image = format!("data:image/png;base64,{}", STANDARD.encode(&png));
    assert_ne!(third_image, MAP_IMAGE);
    let first =
        format!(r#"{{"title":"同名步骤","body":"保留第一步","image":"{MAP_IMAGE}","weight":1e0}}"#);
    let second = format!(r#"{{"title":"同名步骤","body":"删除第二步","image":"{MAP_IMAGE}"}}"#);
    let third = format!(
        r#"{{"title":"保留第三步","body":"继续前进","image":"{third_image}","extra":{{"body":"删除第二步","weight":2.00}}}}"#
    );
    let steps = format!(r#", "steps":[{first}, {second} , {third}]"#);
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
    let old_steps = node["steps"].as_array().unwrap();
    assert_eq!(chapter["id"], "act1");
    assert_eq!(node["id"], "node_1");
    assert_eq!(old_steps.len(), 3);
    assert_eq!(old_steps[0]["title"], old_steps[1]["title"]);
    assert!(old_steps.iter().all(|step| step["hasImage"] == true));
    assert_eq!(initial["result"]["revision"], bundled_sha);

    let delete = |expected: &str, index: usize| {
        probe.call(STEP_DELETE_COMMAND, json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "stepIndex": index}))
    };
    let out_of_bounds = delete(&bundled_sha, 3);
    assert!(
        out_of_bounds["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story array item not found")),
        "{out_of_bounds}"
    );
    assert!(!user.exists());
    let answer = delete(&bundled_sha, 1);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("delete failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let remaining = format!(r#", "steps":[{first},   {third}]"#);
    assert!(saved[..insert] == before[..insert]);
    assert_eq!(&saved[insert..insert + remaining.len()], &remaining);
    assert!(saved[insert + remaining.len()..] == before[insert + steps.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    // The same index now points to the original third step; the old revision must not delete it.
    let stale = delete(&bundled_sha, 1);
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
    assert_eq!(
        cold_steps.as_slice(),
        &[old_steps[0].clone(), old_steps[2].clone()]
    );
    for (index, expected) in [MAP_IMAGE, third_image.as_str()].into_iter().enumerate() {
        let image = cold.call(
            "storyGuide.stepImage",
            json!({"chapterId": "act1", "nodeId": "node_1", "stepIndex": index}),
        );
        assert_eq!(image["result"], expected);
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
        "mode": "storyGuide.deleteStep, storyGuide.read and storyGuide.stepImage over NSH HostChannel without windows",
        "fixture": "built-in copy with three steps, including two identically named steps, on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1", "deletedStepIndex": 1, "stepsBefore": old_steps.len(),
        "coldRead": {"steps": cold_steps, "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlySelectedStepAndSeparatorRemoved": true, "remainingStepsAndImagesUnchanged": true,
        "outOfBoundsRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_STEP_DELETE_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story delete step: act1/node_1 removed only step index 1 and its separator; remaining steps and images unchanged, stale revision rejected, cold read restored the correct order"
    );
}
