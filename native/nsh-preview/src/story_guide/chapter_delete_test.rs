use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn deletes_only_the_selected_story_chapter_and_keeps_at_least_one() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let chapters = library["chapters"].as_array_mut().unwrap();
    chapters[0]["title"] = json!("同名章节");
    chapters[0]["nodes"][0]["areaId"] = json!("G1_1");
    let mut middle = chapters[0].clone();
    middle["id"] = json!("act2");
    middle["nodes"][0]["areaId"] = json!("G2_1");
    middle["nodes"][0]["description"] = json!("待删章节的攻略");
    let mut last = chapters[0].clone();
    last["id"] = json!("act3");
    last["nodes"][0]["areaId"] = json!("G3_1");
    last["nodes"][0]["description"] = json!("保留章节的攻略");
    last["nodes"][0]["coverImage"] = json!(MAP_IMAGE);
    last["extra"] = json!({"note": "保留扩展字段"});
    chapters.extend([middle, last]);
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
    assert_eq!(chapters.as_array().unwrap().len(), 3);
    assert_eq!(chapters[1]["id"], "act2");
    assert_eq!(chapters[0]["title"], chapters[1]["title"]);
    assert_eq!(chapters[1]["title"], chapters[2]["title"]);
    let delete = |probe: &Probe, revision: &str, id: &str| {
        probe.call(
            CHAPTER_DELETE_COMMAND,
            json!({"revision": revision, "chapterId": id}),
        )
    };
    let missing = delete(&probe, &bundled_sha, "missing");
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story chapter not found")),
        "{missing}"
    );
    assert!(!user.exists());

    let answer = delete(&probe, &bundled_sha, "act2");
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("chapter deletion failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    library["chapters"].as_array_mut().unwrap().remove(1);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, serde_json::to_string(&library).unwrap() + "\n");
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = delete(&probe, &bundled_sha, "act3");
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
        .remove(1);
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    assert_eq!(catalog["result"]["chapters"][1]["id"], "act3");
    let map = |probe: &Probe, chapter: &str| {
        probe.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": "act1"}),
        )
    };
    assert_eq!(map(&cold, "act1")["result"], MAP_IMAGE);
    assert_eq!(map(&cold, "act3")["result"], MAP_IMAGE);
    let missing_map = map(&cold, "act2");
    assert!(
        missing_map["error"]
            .as_str()
            .is_some_and(|error| error.contains("Embedded story map not found")),
        "{missing_map}"
    );
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);

    let second = delete(&cold, saved_revision, "act1");
    let final_revision = second["result"]
        .as_str()
        .unwrap_or_else(|| panic!("first chapter deletion failed: {second}"));
    assert_ne!(final_revision, saved_revision);
    library["chapters"].as_array_mut().unwrap().remove(0);
    let final_bytes = fs::read_to_string(&user).unwrap();
    assert_eq!(final_bytes, serde_json::to_string(&library).unwrap() + "\n");
    assert_eq!(revision(&final_bytes), final_revision);
    let final_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let only = delete(&cold, final_revision, "act3");
    assert!(
        only["error"]
            .as_str()
            .is_some_and(|error| error.contains("Keep at least one story chapter")),
        "{only}"
    );
    assert_eq!(fs::read_to_string(&user).unwrap(), final_bytes);
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        final_modified
    );
    drop(cold);

    let reopened = Probe::open(&profile, &resources);
    expected_catalog["result"]["revision"] = json!(final_revision);
    expected_catalog["result"]["chapters"]
        .as_array_mut()
        .unwrap()
        .remove(0);
    let final_catalog = reopened.read();
    assert_eq!(final_catalog, expected_catalog);
    assert_eq!(map(&reopened, "act3")["result"], MAP_IMAGE);
    let cover = reopened.call(
        "storyGuide.nodeCover",
        json!({"chapterId": "act3", "nodeId": "first"}),
    );
    assert_eq!(cover["result"], MAP_IMAGE);
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        final_modified
    );
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_CHAPTER_DELETE_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.deleteChapter, storyGuide.read and image reads over NSH HostChannel without windows",
            "originalChapterIds": ["act1", "act2", "act3"], "deletedChapterIds": ["act2", "act1"],
            "coldReads": [{"chapterIds": [catalog["result"]["chapters"][0]["id"].clone(), catalog["result"]["chapters"][1]["id"].clone()], "revision": saved_revision},
                {"chapterIds": [final_catalog["result"]["chapters"][0]["id"].clone()], "revision": final_revision}],
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedChapterAndSeparatorRemovedPerSave": true, "otherChaptersAndImageBytesUnchanged": true,
            "soleChapterAndUnknownChapterRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story delete chapter: removed only act2 and then act1, cold reads retained other chapters and images; sole chapter and stale revision rejected without writing"
    );
}
