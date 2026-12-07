use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
fn replaces_only_the_selected_story_map_image_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["maps"].as_array_mut().unwrap().push(json!({
        "id": "map_2", "title": "河岸", "image": MAP_IMAGE, "metadata": {"image": MAP_IMAGE},
    }));
    let mut second = first.clone();
    second["id"] = json!("act2");
    second["nodes"][0]["mapId"] = json!("map_2");
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string_pretty(&library).unwrap() + "\n";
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
        .write_image_data(&[192, 128, 64])
        .unwrap();
    let source = fixture.path().join("replacement.png");
    fs::write(&source, &png).unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let mut expected_catalog = probe.read();
    assert_eq!(expected_catalog["result"]["revision"], bundled_sha);
    let chapters = &expected_catalog["result"]["chapters"];
    for (index, id) in ["act1", "act2"].into_iter().enumerate() {
        assert_eq!(chapters[index]["id"], id);
        assert_eq!(chapters[index]["maps"][1]["id"], "map_2");
    }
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

    let save = |revision: &str, image: &str| {
        probe.call(
            MAP_IMAGE_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "mapId": "map_2", "image": image}),
        )
    };
    let invalid = save(&bundled_sha, &image.replacen("image/png", "image/jpeg", 1));
    assert!(
        invalid["error"]
            .as_str()
            .is_some_and(|error| error.contains("does not match its format")),
        "{invalid}"
    );
    assert_eq!(
        save(&bundled_sha, MAP_IMAGE),
        json!({"result": bundled_sha})
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, image);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("map image replacement failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    library["chapters"][1]["maps"][1]["image"] = json!(image);
    assert_eq!(
        saved,
        serde_json::to_string_pretty(&library).unwrap() + "\n"
    );
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, MAP_IMAGE);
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
    assert_eq!(cold.read(), expected_catalog);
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
    for (chapter, map) in [("act1", "map_2"), ("act2", "act1")] {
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

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_MAP_IMAGE_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.pickImage (test picker), storyGuide.saveMapImage, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "isolated version 1 library with the same map IDs and PNGs in both chapters",
            "chapterId": "act2", "mapId": "map_2",
            "coldRead": {"replacementImageBytes": cold_png.len(), "replacementImageSha256": format!("{:x}", Sha256::digest(&cold_png)), "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedMapImageChanged": true, "otherMapsTitlesRoutesAndNodesUnchanged": true,
            "coldImageMatchedSourceBytes": true, "pickerAndInvalidOrUnchangedImageDidNotWrite": true,
            "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story replace map image: changed only act2/map_2 image; other maps, titles, routes and nodes unchanged; cold read matched source PNG bytes, stale revision rejected without writing"
    );
}
