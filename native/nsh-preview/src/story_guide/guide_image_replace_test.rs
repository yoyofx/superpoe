use super::{
    transfer_test::{MAP_IMAGE, Probe},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

fn rgb_png(pixel: [u8; 3]) -> Vec<u8> {
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 1, 1);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&pixel)
        .unwrap();
    png
}

#[test]
#[ignore = "requires the complete built-in story guide"]
fn replaces_only_the_selected_guide_image_url_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let next_node = before.find(r#""id": "node_2""#).unwrap();
    let node_end = before[..next_node].rfind('}').unwrap();
    let insert = before[..node_end].trim_end().len();
    let third_png = rgb_png([64, 128, 192]);
    let third_image = format!("data:image/png;base64,{}", STANDARD.encode(&third_png));
    assert_ne!(third_image, MAP_IMAGE);
    let images = format!(
        r#", "images":[ {{"caption":"石门","url":"{MAP_IMAGE}"}}, {{"caption":"石门","url" : "{MAP_IMAGE}","extra":{{"url" : "{MAP_IMAGE}","weight":1e2}}}}, {{"url":"{third_image}","caption":"河岸"}} ]"#
    );
    before.insert_str(insert, &images);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let source = fixture.path().join("replacement.png");
    let picked_png = rgb_png([192, 128, 64]);
    fs::write(&source, &picked_png).unwrap();
    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    let node = &chapter["nodes"][0];
    let old_images = &node["guideImages"];
    assert_eq!(chapter["id"], "act1");
    assert_eq!(node["id"], "node_1");
    assert_eq!(
        *old_images,
        json!([
            {"caption": "石门", "hasImage": true},
            {"caption": "石门", "hasImage": true},
            {"caption": "河岸", "hasImage": true},
        ])
    );
    assert_eq!(initial["result"]["revision"], bundled_sha);
    let picked = probe.pick_image(Some(&source));
    let image = picked["result"]
        .as_str()
        .unwrap_or_else(|| panic!("pick failed: {picked}"));
    assert_eq!(
        image,
        format!("data:image/png;base64,{}", STANDARD.encode(&picked_png))
    );
    assert_ne!(image, MAP_IMAGE);
    assert_ne!(image, third_image);

    let save = |expected: &str, index: usize, image: &str| {
        probe.call(GUIDE_IMAGE_REPLACE_COMMAND, json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "imageIndex": index, "image": image}))
    };
    assert_eq!(
        save(&bundled_sha, 1, MAP_IMAGE),
        json!({"result": bundled_sha})
    );
    let invalid = save(
        &bundled_sha,
        1,
        &image.replacen("image/png", "image/jpeg", 1),
    );
    assert!(
        invalid["error"]
            .as_str()
            .is_some_and(|error| error.contains("does not match its format")),
        "{invalid}"
    );
    let missing = save(&bundled_sha, 3, image);
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Guide image not found")),
        "{missing}"
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, 1, image);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("replacement failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let old_field = format!(r#""url" : "{MAP_IMAGE}""#);
    let start = insert + images.find(&old_field).unwrap();
    let new_field = format!(r#""url" : "{image}""#);
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], &new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, 1, MAP_IMAGE);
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
    let cold_images = &catalog["result"]["chapters"][0]["nodes"][0]["guideImages"];
    assert_eq!(cold_images, old_images);
    for (index, expected) in [MAP_IMAGE, image, third_image.as_str()]
        .into_iter()
        .enumerate()
    {
        let result = cold.call(
            "storyGuide.guideImage",
            json!({"chapterId": "act1", "nodeId": "node_1", "imageIndex": index}),
        );
        assert_eq!(result["result"], expected);
    }
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    assert_eq!(fs::read(&source).unwrap(), picked_png);
    let bundled_after = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    assert_eq!(bundled_after, bundled_sha);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    let first_png = STANDARD
        .decode(MAP_IMAGE.split_once(',').unwrap().1)
        .unwrap();
    let image_hashes =
        [&first_png, &picked_png, &third_png].map(|bytes| format!("{:x}", Sha256::digest(bytes)));
    let evidence = json!({
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.pickImage (test picker), storyGuide.replaceGuideImage and read over NSH HostChannel without windows",
        "fixture": "built-in copy with two identically captioned copies of one PNG and a distinct third PNG on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1", "replacedImageIndex": 1,
        "coldRead": {"images": cold_images, "imageSha256InOrder": image_hashes, "replacementImageBytes": picked_png.len(), "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlySelectedUrlChanged": true, "captionsOrderAndOtherImagesUnchanged": true,
        "coldImagesMatchedOriginalBytes": true, "invalidImageAndIndexRejectedWithoutWrite": true,
        "staleRevisionRejectedWithoutWrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_GUIDE_IMAGE_REPLACE_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story replace guide image: act1/node_1 changed only url at image index 1; captions, order and neighbors unchanged, stale revision rejected, cold read returned all three PNGs byte for byte"
    );
}
