use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
fn saves_only_the_selected_guide_image_caption_and_rejects_stale_revision() {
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
    let second_image = format!("data:image/png;base64,{}", STANDARD.encode(&png));
    assert_ne!(second_image, MAP_IMAGE);
    let old_caption = "石门";
    let new_caption = "查看 \"石门\"\n沿河岸前进";
    let with_caption = |caption: &str| {
        let mut library = fixture_library();
        library["chapters"][0]["nodes"][0]["images"] = json!([
            {"caption": old_caption, "url": MAP_IMAGE},
            {"caption": caption, "url": second_image, "extra": {"caption": old_caption}},
        ]);
        serde_json::to_string_pretty(&library).unwrap() + "\n"
    };
    let before = with_caption(old_caption);
    let bundled_sha = revision(&before);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    assert_eq!(initial["result"]["revision"], bundled_sha);
    assert_eq!(
        initial["result"]["chapters"][0]["nodes"][0]["guideImages"],
        json!([
            {"caption": old_caption, "hasImage": true},
            {"caption": old_caption, "hasImage": true},
        ])
    );
    let save = |expected: &str, index: usize, caption: &str| {
        probe.call(
            GUIDE_IMAGE_CAPTION_COMMAND,
            json!({
                "revision": expected, "chapterId": "act1", "nodeId": "first",
                "imageIndex": index, "caption": caption,
            }),
        )
    };
    assert_eq!(
        save(&bundled_sha, 1, old_caption),
        json!({"result": bundled_sha})
    );
    let missing = save(&bundled_sha, 2, new_caption);
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Guide image not found")),
        "{missing}"
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, 1, new_caption);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("caption save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, with_caption(new_caption));
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, 1, old_caption);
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
    assert_eq!(
        *cold_images,
        json!([
            {"caption": old_caption, "hasImage": true},
            {"caption": new_caption, "hasImage": true},
        ])
    );
    let image_hashes: Vec<_> = [MAP_IMAGE, second_image.as_str()]
        .into_iter()
        .enumerate()
        .map(|(index, expected)| {
            let result = cold.call(
                "storyGuide.guideImage",
                json!({"chapterId": "act1", "nodeId": "first", "imageIndex": index}),
            );
            assert_eq!(result["result"], expected);
            let bytes = STANDARD
                .decode(expected.split_once(',').unwrap().1)
                .unwrap();
            format!("{:x}", Sha256::digest(bytes))
        })
        .collect();
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_GUIDE_IMAGE_CAPTION_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.saveGuideImageCaption, storyGuide.read and storyGuide.guideImage over NSH HostChannel without windows",
            "fixture": "isolated version 1 library with two different PNGs with the same caption",
            "chapterId": "act1", "nodeId": "first", "editedImageIndex": 1,
            "coldRead": {"images": cold_images, "imageSha256InOrder": image_hashes, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedCaptionChanged": true, "imageBytesAndOrderUnchanged": true,
            "sameCaptionAndOutOfBoundsDidNotWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story edit image caption: act1/first changed only caption at image index 1; cold read preserved both PNGs in order, stale revision rejected without writing"
    );
}
