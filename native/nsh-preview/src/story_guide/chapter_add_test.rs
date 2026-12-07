use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;

#[test]
fn appends_only_one_seeded_chapter_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 1, 1);
    encoder.set_color(png::ColorType::Rgb);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&[31, 178, 93])
        .unwrap();
    let source_image = format!("data:image/png;base64,{}", STANDARD.encode(&png));
    assert_ne!(source_image, MAP_IMAGE);

    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["id"] = json!("chapter_1");
    let mut source = first.clone();
    source["id"] = json!("chapter_3");
    source["maps"][0]["image"] = json!(source_image);
    source["maps"].as_array_mut().unwrap().push(json!({
        "id": "other_map", "title": "本章另一地图", "image": MAP_IMAGE,
    }));
    source["nodes"][0]["mapId"] = json!("other_map");
    source["nodes"][0]["areaId"] = json!("G1_2");
    source["nodes"][0]["coverImage"] = json!(MAP_IMAGE);
    library["chapters"].as_array_mut().unwrap().push(source);
    let before = serde_json::to_string(&library).unwrap() + "\n";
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
    assert_eq!(chapters.as_array().unwrap().len(), 2);
    assert_eq!(chapters[1]["id"], "chapter_3");
    assert_eq!(chapters[1]["maps"][0]["id"], "act1");
    assert_eq!(chapters[1]["nodes"][0]["areaId"], "G1_2");
    let add = |revision: &str, source: &str, title: &str| {
        probe.call(CHAPTER_ADD_COMMAND, json!({
            "revision": revision, "sourceChapterId": source, "title": title, "mapTitle": "初始地图", "nodeTitle": "起始区域",
        }))
    };
    let title = "河岸 \"序章\"";
    let missing = add(&bundled_sha, "missing", title);
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Initial map source not found")),
        "{missing}"
    );
    let blank = add(&bundled_sha, "chapter_3", " \t\u{3000}");
    assert!(
        blank["error"]
            .as_str()
            .is_some_and(|error| error.contains("need titles")),
        "{blank}"
    );
    assert!(!user.exists());

    let answer = add(&bundled_sha, "chapter_3", title);
    let saved_revision = answer["result"]["revision"]
        .as_str()
        .unwrap_or_else(|| panic!("chapter addition failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let expected_chapter = json!({
        "id": "chapter_2", "title": title, "flowOrder": ["node_1"],
        "maps": [{"id": "map_1", "title": "初始地图"}],
        "nodes": [{"id": "node_1", "mapId": "map_1", "title": "起始区域", "description": "", "x": 50, "y": 50, "next": null, "steps": []}],
    });
    assert_eq!(answer["result"]["chapter"], expected_chapter);
    let saved = fs::read_to_string(&user).unwrap();
    let chapter_token = format!(
        r#",{{"id":"chapter_2","title":{},"flowOrder":["node_1"],"maps":[{{"id":"map_1","title":"初始地图","image":"{source_image}"}}],"nodes":[{{"id":"node_1","mapId":"map_1","title":"起始区域","description":"","x":50.0,"y":50.0,"next":null}}]}}"#,
        serde_json::to_string(title).unwrap()
    );
    let mut expected_bytes = before.clone();
    let last = raw_chapters(&before).unwrap()[1];
    expected_bytes.insert_str(token_range(&before, last).end, &chapter_token);
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = add(&bundled_sha, "chapter_3", "不应写入");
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
    expected_catalog["result"]["chapters"]
        .as_array_mut()
        .unwrap()
        .push(expected_chapter);
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    let map = |chapter: &str, id: &str| {
        cold.call("storyGuide.map", json!({"chapterId": chapter, "mapId": id}))
    };
    let initial = map("chapter_2", "map_1");
    assert_eq!(initial["result"], source_image);
    let cold_png = STANDARD
        .decode(
            initial["result"]
                .as_str()
                .unwrap()
                .split_once(',')
                .unwrap()
                .1,
        )
        .unwrap();
    assert_eq!(cold_png, png);
    assert_eq!(map("chapter_3", "act1")["result"], source_image);
    assert_eq!(map("chapter_3", "other_map")["result"], MAP_IMAGE);
    assert_eq!(map("chapter_1", "act1")["result"], MAP_IMAGE);
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_CHAPTER_ADD_EVIDENCE") {
        let chapters = catalog["result"]["chapters"].as_array().unwrap();
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.addChapter, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "sourceChapterId": "chapter_3", "sourceMapId": "act1", "chaptersBefore": 2,
            "coldRead": {"chapterIds": chapters.iter().map(|chapter| &chapter["id"]).collect::<Vec<_>>(),
                "newChapter": chapters[2], "imageBytes": cold_png.len(), "imageSha256": format!("{:x}", Sha256::digest(&cold_png)), "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlyOneUniqueChapterAppended": true, "firstMapMatchedSelectedSourceBytes": true,
            "centeredStartingNodeHadNoAreaIdOrSuccessor": true, "blankTitleAndUnknownSourceRejectedWithoutWrite": true,
            "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story add chapter: appended only chapter_2, copied chapter_3's first map bytes, cold read kept its centered unbound start; stale revision did not write"
    );
}
