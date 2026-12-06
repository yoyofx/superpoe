use super::{
    transfer_test::{MAP_IMAGE, Probe},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_cover_and_rejects_invalid_images_and_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let next_node = before.find(r#""id": "node_2""#).unwrap();
    let node_end = before[..next_node].rfind('}').unwrap();
    let start = before[..node_end].trim_end().len();
    let old_field = format!(r#", "coverImage":"{MAP_IMAGE}""#);
    before.insert_str(start, &old_field);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let source = fixture.path().join("cover.png");
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 2, 1);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&[64, 128, 192, 192, 128, 64])
        .unwrap();
    fs::write(&source, &png).unwrap();
    let invalid = fixture.path().join("invalid.png");
    fs::write(&invalid, b"not a raster image").unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    assert_eq!(chapter["id"], "act1");
    assert_eq!(chapter["nodes"][0]["id"], "node_1");
    assert_eq!(chapter["nodes"][0]["hasCoverImage"], true);
    assert_eq!(initial["result"]["revision"], bundled_sha);
    let node_key = json!({"chapterId": "act1", "nodeId": "node_1"});
    assert_eq!(
        probe.call("storyGuide.nodeCover", node_key.clone())["result"],
        MAP_IMAGE
    );

    assert_eq!(probe.pick_image(None), json!({"result": null}));
    assert!(
        probe.pick_image(Some(&invalid))["error"]
            .as_str()
            .is_some_and(|error| error.contains("Choose a PNG"))
    );
    let picked = probe.pick_image(Some(&source));
    let image = picked["result"]
        .as_str()
        .unwrap_or_else(|| panic!("pick failed: {picked}"));
    assert_eq!(
        image,
        format!("data:image/png;base64,{}", STANDARD.encode(&png))
    );

    let save = |expected: &str, image: Option<&str>| {
        probe.call(
            NODE_COVER_COMMAND,
            json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "image": image}),
        )
    };
    let wrong_format = image.replacen("image/png", "image/jpeg", 1);
    assert!(
        save(&bundled_sha, Some(&wrong_format))["error"]
            .as_str()
            .is_some_and(|error| error.contains("does not match its format"))
    );
    assert_eq!(
        save(&bundled_sha, Some(MAP_IMAGE)),
        json!({"result": bundled_sha})
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, Some(image));
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let new_field = format!(r#", "coverImage":"{image}""#);
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], &new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, None);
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
        catalog["result"]["chapters"][0]["nodes"][0]["hasCoverImage"],
        true
    );
    let cold_cover = cold.call("storyGuide.nodeCover", node_key);
    assert_eq!(cold_cover["result"], image);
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

    let evidence = json!({
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.pickImage (test picker), storyGuide.saveNodeCover and read over NSH HostChannel without windows",
        "fixture": "built-in library copy with an existing PNG cover on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1",
        "coldRead": {"imageBytes": png.len(), "imageSha256": format!("{:x}", Sha256::digest(&png)), "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyTargetCoverImageChanged": true, "cancelledPickAndInvalidImageDidNotWrite": true,
        "staleRevisionRejectedWithoutWrite": true, "coldImageMatchedPickedBytes": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_COVER_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story node cover: act1/node_1 changed only coverImage; invalid images and stale revision rejected, cold read returned the original picked PNG bytes"
    );
}
