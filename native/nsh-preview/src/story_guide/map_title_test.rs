use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
fn renames_only_the_map_in_the_selected_chapter_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let old_title = "同名地图";
    let new_title = "河岸 \"北段\"";
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 1, 1);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&[64, 128, 192])
        .unwrap();
    let target_image = format!("data:image/png;base64,{}", STANDARD.encode(&png));
    assert_ne!(target_image, MAP_IMAGE);

    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["maps"][0]["title"] = json!(old_title);
    first["maps"].as_array_mut().unwrap().push(json!({
        "id": "map_2", "title": old_title, "image": MAP_IMAGE, "metadata": {"title": old_title},
    }));
    let mut second = first.clone();
    second["id"] = json!("act2");
    second["maps"][1]["image"] = json!(target_image);
    second["nodes"][0]["mapId"] = json!("map_2");
    first["maps"].as_array_mut().unwrap().push(json!({
        "id": "map_3", "title": "第一章专用", "image": MAP_IMAGE,
    }));
    library["chapters"].as_array_mut().unwrap().push(second);

    let before = serde_json::to_string_pretty(&library).unwrap() + "\n";
    library["chapters"][1]["maps"][1]["title"] = json!(new_title);
    let expected = serde_json::to_string_pretty(&library).unwrap() + "\n";
    let bundled_sha = revision(&before);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let mut expected_catalog = probe.read();
    assert_eq!(expected_catalog["result"]["revision"], bundled_sha);
    let chapters = &expected_catalog["result"]["chapters"];
    for (index, id) in ["act1", "act2"].into_iter().enumerate() {
        assert_eq!(chapters[index]["id"], id);
        assert_eq!(chapters[index]["maps"][1]["id"], "map_2");
        assert_eq!(chapters[index]["maps"][1]["title"], old_title);
    }
    let rename = |revision: &str, map: &str, title: &str| {
        probe.call(
            MAP_TITLE_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "mapId": map, "title": title}),
        )
    };
    assert_eq!(
        rename(&bundled_sha, "map_2", old_title),
        json!({"result": bundled_sha})
    );
    let blank = rename(&bundled_sha, "map_2", " \t\u{3000}");
    assert!(
        blank["error"]
            .as_str()
            .is_some_and(|error| error.contains("title cannot be blank")),
        "{blank}"
    );
    let other_chapter = rename(&bundled_sha, "map_3", new_title);
    assert!(
        other_chapter["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story map not found in this chapter")),
        "{other_chapter}"
    );
    assert!(!user.exists());

    let answer = rename(&bundled_sha, "map_2", new_title);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("map rename failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = rename(&bundled_sha, "map_2", old_title);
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
    let catalog = cold.read();
    expected_catalog["result"]["chapters"][1]["maps"][1]["title"] = json!(new_title);
    expected_catalog["result"]["revision"] = json!(saved_revision);
    assert_eq!(catalog, expected_catalog);
    for (chapter, map, expected_image) in [
        ("act1", "map_2", MAP_IMAGE),
        ("act2", "act1", MAP_IMAGE),
        ("act2", "map_2", target_image.as_str()),
    ] {
        let result = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": map}),
        );
        assert_eq!(result["result"], expected_image);
    }
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_MAP_RENAME_EVIDENCE") {
        let chapters = &catalog["result"]["chapters"];
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.saveMapTitle, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "isolated version 1 library with the same map ID and title in two chapters and a same-titled map in the target chapter",
            "chapterId": "act2", "mapId": "map_2", "previousTitle": old_title,
            "coldRead": {"mapsByChapter": { "act1": chapters[0]["maps"], "act2": chapters[1]["maps"] }, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedMapTitleChanged": true, "routesNodeAssignmentsAndImageBytesUnchanged": true,
            "blankCrossChapterAndUnchangedDidNotWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story rename map: changed only act2/map_2 title; same-ID map in act1, adjacent map, routes and image bytes unchanged; cold read restored title and stale revision did not write"
    );
}
