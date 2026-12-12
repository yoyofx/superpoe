use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
fn deletes_only_the_selected_guide_image_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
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

    let mut library = fixture_library();
    library["chapters"][0]["nodes"][0]["images"] = Value::Null;
    let template = serde_json::to_string_pretty(&library).unwrap() + "\n";
    let first = format!(r#"{{"caption":"石门","url":"{MAP_IMAGE}","extra":{{"weight":1e2}}}}"#);
    let selected = format!(r#"{{"caption":"石门","url":"{MAP_IMAGE}","extra":{{"weight":2.00}}}}"#);
    let third = format!(r#"{{"url":"{third_image}","caption":"河岸"}}"#);
    let with_images =
        |array: &str| template.replacen(r#""images": null"#, &format!(r#""images": {array}"#), 1);
    let before = with_images(&format!("[ {first},\n  {selected} ,\n  {third} ]"));
    let expected = with_images(&format!("[ {first},\n   \n  {third} ]"));
    let bundled_sha = revision(&before);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    assert_eq!(initial["result"]["revision"], bundled_sha);
    let old_images = &initial["result"]["chapters"][0]["nodes"][0]["guideImages"];
    assert_eq!(
        *old_images,
        json!([
            {"caption": "石门", "hasImage": true},
            {"caption": "石门", "hasImage": true},
            {"caption": "河岸", "hasImage": true},
        ])
    );
    let delete =
        |expected: &str, index: usize| {
            probe.call(GUIDE_IMAGE_DELETE_COMMAND, json!({
            "revision": expected, "chapterId": "act1", "nodeId": "first", "imageIndex": index,
        }))
        };
    let missing = delete(&bundled_sha, 3);
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story array item not found")),
        "{missing}"
    );
    assert!(!user.exists());

    let answer = delete(&bundled_sha, 1);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("image deletion failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    // The same index now refers to the former third image.
    let stale = delete(&bundled_sha, 1);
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
    assert_eq!(catalog["result"]["revision"], saved_revision);
    let cold_images = &catalog["result"]["chapters"][0]["nodes"][0]["guideImages"];
    assert_eq!(*cold_images, json!([old_images[0], old_images[2]]));
    let mut image_hashes = Vec::new();
    for (index, expected) in [MAP_IMAGE, third_image.as_str()].into_iter().enumerate() {
        let result = cold.call(
            "storyGuide.guideImage",
            json!({"chapterId": "act1", "nodeId": "first", "imageIndex": index}),
        );
        assert_eq!(result["result"], expected);
        let bytes = STANDARD
            .decode(expected.split_once(',').unwrap().1)
            .unwrap();
        image_hashes.push(format!("{:x}", Sha256::digest(bytes)));
    }
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_GUIDE_IMAGE_DELETE_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.deleteGuideImage, storyGuide.read and storyGuide.guideImage over NSH HostChannel without windows",
            "fixture": "isolated version 1 library with three guide images, the first two with the same caption and PNG bytes",
            "chapterId": "act1", "nodeId": "first", "deletedImageIndex": 1, "imagesBefore": 3,
            "coldRead": {"images": cold_images, "imageSha256InOrder": image_hashes, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedImageAndSeparatorRemoved": true, "remainingImageBytesCaptionsAndOrderUnchanged": true,
            "outOfBoundsRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story delete guide image: act1/first removed only image index 1 and one comma; cold read preserved remaining PNGs, captions and order, stale revision rejected without writing"
    );
}
