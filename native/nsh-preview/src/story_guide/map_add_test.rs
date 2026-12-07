use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
fn appends_only_one_story_map_with_a_chapter_local_id_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    let mut second = first.clone();
    first["maps"][0]["id"] = json!("map_2");
    first["nodes"][0]["mapId"] = json!("map_2");
    second["id"] = json!("act2");
    second["maps"][0]["id"] = json!("map_1");
    let last = json!({"id": "map_3", "title": "原有河岸", "image": MAP_IMAGE, "metadata": {"title": "保留"}});
    second["maps"].as_array_mut().unwrap().push(last.clone());
    second["nodes"][0]["mapId"] = json!("map_1");
    second["nodes"][0]["next"] = json!("second");
    second["nodes"].as_array_mut().unwrap().push(json!({
        "id": "second", "mapId": "map_3", "title": "河岸节点", "description": "保留节点",
        "x": 30, "y": 75, "next": null,
    }));
    second["flowOrder"] = json!(["first", "second"]);
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let last_token = serde_json::to_string(&last).unwrap();
    let insert_at = before.find(&last_token).unwrap() + last_token.len();
    let bundled_sha = revision(&before);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 1, 1);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&[64, 192, 128])
        .unwrap();
    let source = fixture.path().join("new-map.png");
    fs::write(&source, &png).unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let mut expected_catalog = probe.read();
    assert_eq!(expected_catalog["result"]["revision"], bundled_sha);
    let chapters = &expected_catalog["result"]["chapters"];
    assert_eq!(chapters[0]["maps"][0]["id"], "map_2");
    assert_eq!(chapters[1]["id"], "act2");
    assert_eq!(chapters[1]["maps"].as_array().unwrap().len(), 2);
    assert_eq!(chapters[1]["flowOrder"], json!(["first", "second"]));
    assert_eq!(probe.pick_image(None), json!({"result": null}));
    assert!(!user.exists());
    let picked = probe.pick_image(Some(&source));
    let image = picked["result"]
        .as_str()
        .unwrap_or_else(|| panic!("image picker failed: {picked}"));
    assert_eq!(
        image,
        format!("data:image/png;base64,{}", STANDARD.encode(&png))
    );
    assert_ne!(image, MAP_IMAGE);
    assert!(!user.exists());

    let title = "支路 \"河岸\"";
    let add = |revision: &str, title: &str, image: &str| {
        probe.call(
            MAP_ADD_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "title": title, "image": image}),
        )
    };
    let blank = add(&bundled_sha, " \t\u{3000}", image);
    assert!(
        blank["error"]
            .as_str()
            .is_some_and(|error| error.contains("new map needs a title")),
        "{blank}"
    );
    let invalid = add(
        &bundled_sha,
        title,
        &image.replacen("image/png", "image/jpeg", 1),
    );
    assert!(
        invalid["error"]
            .as_str()
            .is_some_and(|error| error.contains("does not match its format")),
        "{invalid}"
    );
    assert!(!user.exists());

    let answer = add(&bundled_sha, title, image);
    let saved_revision = answer["result"]["revision"]
        .as_str()
        .unwrap_or_else(|| panic!("map addition failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let new_map = json!({"id": "map_2", "title": title});
    assert_eq!(answer["result"]["map"], new_map);
    let saved = fs::read_to_string(&user).unwrap();
    let mut expected_bytes = before.clone();
    let entry = format!(
        r#",{{"id":"map_2","title":{},"image":{}}}"#,
        serde_json::to_string(title).unwrap(),
        serde_json::to_string(image).unwrap()
    );
    expected_bytes.insert_str(insert_at, &entry);
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);

    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = add(&bundled_sha, title, image);
    assert!(
        stale["error"]
            .as_str()
            .is_some_and(|error| error.contains("story library changed")),
        "{stale}"
    );
    assert_eq!(fs::read_to_string(&user).unwrap(), saved);
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    drop(probe);

    let cold = Probe::open(&profile, &resources);
    expected_catalog["result"]["revision"] = json!(saved_revision);
    expected_catalog["result"]["chapters"][1]["maps"]
        .as_array_mut()
        .unwrap()
        .push(new_map);
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    let result = cold.call(
        "storyGuide.map",
        json!({"chapterId": "act2", "mapId": "map_2"}),
    );
    assert_eq!(result["result"], image);
    let cold_png = STANDARD
        .decode(
            result["result"]
                .as_str()
                .unwrap()
                .split_once(',')
                .unwrap()
                .1,
        )
        .unwrap();
    assert_eq!(cold_png, png);
    for (chapter, map) in [("act1", "map_2"), ("act2", "map_1"), ("act2", "map_3")] {
        let result = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": map}),
        );
        assert_eq!(result["result"], MAP_IMAGE);
    }
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    assert_eq!(fs::read(&source).unwrap(), png);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_MAP_ADD_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.pickImage (test picker), storyGuide.addMap, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "isolated version 1 library with map_2 in act1, and map_1 and map_3 linked by a two-node route in act2",
            "chapterId": "act2", "addedMapId": "map_2", "mapsBefore": 2,
            "coldRead": {"maps": catalog["result"]["chapters"][1]["maps"], "imageBytes": cold_png.len(), "imageSha256": format!("{:x}", Sha256::digest(&cold_png)), "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlyOneMapAppendedWithChapterLocalId": true, "existingMapsNodesAndRoutesUnchanged": true,
            "coldImageMatchedSourceBytes": true, "pickerBlankTitleAndInvalidImageDidNotWrite": true,
            "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story add map: act2 appended only map_2, existing maps, nodes and route preserved; cold read matched source PNG bytes and stale revision did not write"
    );
}
