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
fn appends_only_one_guide_image_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let next_node = before.find(r#""id": "node_2""#).unwrap();
    let node_end = before[..next_node].rfind('}').unwrap();
    let insert = before[..node_end].trim_end().len();
    let second_png = rgb_png([64, 128, 192]);
    let second_image = format!("data:image/png;base64,{}", STANDARD.encode(&second_png));
    assert_ne!(second_image, MAP_IMAGE);
    let prior = format!(
        r#"{{"caption":"第一张原图","url":"{MAP_IMAGE}","extra":{{"weight":1e2}}}}, {{"url":"{second_image}","caption":"第二张原图"}}"#
    );
    let images = format!(", \"images\":[ {prior} \n ]");
    before.insert_str(insert, &images);
    let append_at = insert + images.len() - " \n ]".len();
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let source = fixture.path().join("guide.png");
    let picked_png = rgb_png([192, 128, 64]);
    fs::write(&source, &picked_png).unwrap();
    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    let node = &chapter["nodes"][0];
    let old_images = node["guideImages"].as_array().unwrap();
    assert_eq!(chapter["id"], "act1");
    assert_eq!(node["id"], "node_1");
    assert_eq!(
        old_images.as_slice(),
        &[
            json!({"caption": "第一张原图", "hasImage": true}),
            json!({"caption": "第二张原图", "hasImage": true}),
        ]
    );
    assert_eq!(initial["result"]["revision"], bundled_sha);
    assert_eq!(probe.pick_image(None), json!({"result": null}));
    let picked = probe.pick_image(Some(&source));
    let image = picked["result"]
        .as_str()
        .unwrap_or_else(|| panic!("pick failed: {picked}"));
    assert_eq!(
        image,
        format!("data:image/png;base64,{}", STANDARD.encode(&picked_png))
    );
    assert_ne!(image, second_image);

    let args = |image: &str| json!({"revision": bundled_sha, "chapterId": "act1", "nodeId": "node_1", "image": image});
    let wrong_format = image.replacen("image/png", "image/jpeg", 1);
    let invalid = probe.call(GUIDE_IMAGE_ADD_COMMAND, args(&wrong_format));
    assert!(
        invalid["error"]
            .as_str()
            .is_some_and(|error| error.contains("does not match its format")),
        "{invalid}"
    );
    assert!(!user.exists());

    let answer = probe.call(GUIDE_IMAGE_ADD_COMMAND, args(image));
    let added = &answer["result"];
    let saved_revision = added["revision"]
        .as_str()
        .unwrap_or_else(|| panic!("append failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    assert_eq!(added["imageIndex"], 2);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let entry = format!(r#",{{"url":"{image}"}}"#);
    assert!(saved[..append_at] == before[..append_at]);
    assert_eq!(&saved[append_at..append_at + entry.len()], &entry);
    assert!(saved[append_at + entry.len()..] == before[append_at..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = probe.call(GUIDE_IMAGE_ADD_COMMAND, args(image));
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
    let cold_images = catalog["result"]["chapters"][0]["nodes"][0]["guideImages"]
        .as_array()
        .unwrap();
    assert_eq!(cold_images.len(), 3);
    assert_eq!(&cold_images[..2], old_images);
    assert_eq!(cold_images[2], json!({"hasImage": true}));
    for (index, expected) in [MAP_IMAGE, second_image.as_str(), image]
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
        [&first_png, &second_png, &picked_png].map(|bytes| format!("{:x}", Sha256::digest(bytes)));
    let evidence = json!({
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.pickImage (test picker), storyGuide.addGuideImage and read over NSH HostChannel without windows",
        "fixture": "built-in copy with two distinct existing guide images on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1", "imagesBefore": old_images.len(), "addedImageIndex": added["imageIndex"],
        "coldRead": {"images": cold_images, "imageSha256InOrder": image_hashes, "appendedImageBytes": picked_png.len(), "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyOneGuideImageAppendedAtTargetEnd": true, "existingImagesAndOrderUnchanged": true,
        "coldImagesMatchedOriginalBytes": true, "cancelledPickAndInvalidImageDidNotWrite": true,
        "staleRevisionRejectedWithoutWrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_GUIDE_IMAGE_ADD_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story add guide image: act1/node_1 appended one image after two existing entries; original images and order unchanged, stale revision rejected, cold read returned all three PNGs byte for byte"
    );
}
