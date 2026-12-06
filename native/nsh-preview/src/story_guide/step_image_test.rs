use super::{
    transfer_test::{MAP_IMAGE, Probe},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_step_image_by_index_and_rejects_stale_revision() {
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
        r#", "steps":[{{"title":"同名步骤","body":"第一步原文","image":"{MAP_IMAGE}"}},{{"title":"同名步骤","body":"第二步原文","image" : "{MAP_IMAGE}","extra":{{"image" : "{MAP_IMAGE}","weight":1e2}}}}]"#
    );
    before.insert_str(insert, &steps);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let source = fixture.path().join("step.png");
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 1, 2);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&[64, 128, 192, 192, 128, 64])
        .unwrap();
    fs::write(&source, &png).unwrap();
    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    let node = &chapter["nodes"][0];
    assert_eq!(chapter["id"], "act1");
    assert_eq!(node["id"], "node_1");
    assert_eq!(node["steps"].as_array().unwrap().len(), 2);
    let read_image = |probe: &Probe, index: usize| {
        probe.call(
            "storyGuide.stepImage",
            json!({"chapterId": "act1", "nodeId": "node_1", "stepIndex": index}),
        )
    };
    for index in 0..2 {
        assert_eq!(node["steps"][index]["title"], "同名步骤");
        assert_eq!(node["steps"][index]["hasImage"], true);
        assert_eq!(read_image(&probe, index)["result"], MAP_IMAGE);
    }
    assert_eq!(initial["result"]["revision"], bundled_sha);
    let picked = probe.pick_image(Some(&source));
    let image = picked["result"]
        .as_str()
        .unwrap_or_else(|| panic!("pick failed: {picked}"));
    assert_eq!(
        image,
        format!("data:image/png;base64,{}", STANDARD.encode(&png))
    );
    assert_ne!(image, MAP_IMAGE);

    let save = |expected: &str, index: usize, image: &str| {
        probe.call(STEP_IMAGE_COMMAND, json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "stepIndex": index, "image": image}))
    };
    assert_eq!(
        save(&bundled_sha, 1, MAP_IMAGE),
        json!({"result": bundled_sha})
    );
    let wrong_format = image.replacen("image/png", "image/jpeg", 1);
    assert!(
        save(&bundled_sha, 1, &wrong_format)["error"]
            .as_str()
            .is_some_and(|error| error.contains("does not match its format"))
    );
    assert!(
        save(&bundled_sha, 2, image)["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story step not found"))
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, 1, image);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let old_field = format!(r#""image" : "{MAP_IMAGE}""#);
    let start = insert + steps.find(&old_field).unwrap();
    let new_field = format!(r#""image" : "{image}""#);
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], &new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, 1, "");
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
    assert_eq!(
        catalog["result"]["chapters"][0]["nodes"][0]["steps"],
        node["steps"]
    );
    assert_eq!(read_image(&cold, 0)["result"], MAP_IMAGE);
    assert_eq!(read_image(&cold, 1)["result"], image);
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    assert_eq!(fs::read(&source).unwrap(), png);
    let bundled_after = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    assert_eq!(bundled_after, bundled_sha);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    let first_png = STANDARD
        .decode(MAP_IMAGE.split_once(',').unwrap().1)
        .unwrap();
    let evidence = json!({
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.pickImage (test picker), storyGuide.saveStepImage and read over NSH HostChannel without windows",
        "fixture": "built-in copy with two identically named steps sharing the same original PNG on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1", "savedStepIndex": 1,
        "coldRead": {"titles": ["同名步骤", "同名步骤"], "firstImageSha256": format!("{:x}", Sha256::digest(first_png)),
            "secondImageSha256": format!("{:x}", Sha256::digest(&png)), "secondImageBytes": png.len(), "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyTargetStepImageChanged": true, "coldImagesMatchedOriginalAndPickedBytes": true,
        "invalidImageAndIndexRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_STEP_IMAGE_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story step image: act1/node_1 changed only image at step index 1 of two identically named steps; invalid image, index and stale revision rejected, cold read returned original and picked PNG bytes"
    );
}
