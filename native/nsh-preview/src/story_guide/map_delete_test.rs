use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn deletes_only_the_unused_map_in_the_selected_chapter_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    let mut second = first.clone();
    let target = json!({"id": "map_2", "title": "未引用地图", "image": MAP_IMAGE, "metadata": {"note": "两章相同"}});
    first["maps"][0] = target.clone();
    first["nodes"][0]["mapId"] = json!("map_2");
    second["id"] = json!("act2");
    second["maps"][0]["id"] = json!("map_1");
    second["maps"].as_array_mut().unwrap().extend([
        target.clone(),
        json!({"id": "map_3", "title": "支线地图", "image": MAP_IMAGE}),
        json!({"id": "map_4", "title": "另一张未引用地图", "image": MAP_IMAGE}),
    ]);
    second["nodes"][0]["mapId"] = json!("map_1");
    second["nodes"][0]["next"] = json!("finish");
    second["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "finish", "mapId": "map_1", "title": "终点", "description": "", "x": 80, "y": 75, "next": null}),
        json!({"id": "side", "mapId": "map_3", "title": "支线", "description": "", "x": 30, "y": 60, "next": "finish"}),
    ]);
    second["flowOrder"] = json!(["first", "finish"]);
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let removed = format!("{},", serde_json::to_string(&target).unwrap());
    assert_eq!(before.matches(&removed).count(), 1);
    let expected_bytes = before.replacen(&removed, "", 1);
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
    assert_eq!(
        chapters[0]["maps"],
        json!([{"id": "map_2", "title": "未引用地图"}])
    );
    assert_eq!(chapters[1]["id"], "act2");
    assert_eq!(chapters[1]["maps"].as_array().unwrap().len(), 4);
    assert_eq!(chapters[1]["maps"][1]["id"], "map_2");
    assert_eq!(chapters[1]["flowOrder"], json!(["first", "finish"]));
    let delete = |revision: &str, chapter: &str, map: &str| {
        probe.call(
            MAP_DELETE_COMMAND,
            json!({"revision": revision, "chapterId": chapter, "mapId": map}),
        )
    };
    let only = delete(&bundled_sha, "act1", "map_2");
    assert!(
        only["error"]
            .as_str()
            .is_some_and(|error| error.contains("Keep at least one map in this chapter")),
        "{only}"
    );
    for id in ["map_1", "map_3"] {
        let used = delete(&bundled_sha, "act2", id);
        assert!(
            used["error"]
                .as_str()
                .is_some_and(|error| error.contains("still used by a node in this chapter")),
            "{id}: {used}"
        );
    }
    let cross_chapter = delete(&bundled_sha, "act1", "map_4");
    assert!(
        cross_chapter["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story map not found in this chapter")),
        "{cross_chapter}"
    );
    assert!(!user.exists());

    let answer = delete(&bundled_sha, "act2", "map_2");
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("map deletion failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);

    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    // map_4 is still eligible for deletion, so revision validation must prevent the write.
    let stale = delete(&bundled_sha, "act2", "map_4");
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
        .remove(1);
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    let missing = cold.call(
        "storyGuide.map",
        json!({"chapterId": "act2", "mapId": "map_2"}),
    );
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Embedded story map not found")),
        "{missing}"
    );
    for (chapter, map) in [
        ("act1", "map_2"),
        ("act2", "map_1"),
        ("act2", "map_3"),
        ("act2", "map_4"),
    ] {
        let result = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": map}),
        );
        assert_eq!(result["result"], MAP_IMAGE);
    }
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_MAP_DELETE_EVIDENCE") {
        let chapters = &catalog["result"]["chapters"];
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.deleteMap, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "isolated version 1 library with map_2 in both chapters and main-route and side nodes in act2",
            "chapterId": "act2", "deletedMapId": "map_2", "mapsBefore": 4,
            "coldRead": {"mapsByChapter": {"act1": chapters[0]["maps"], "act2": chapters[1]["maps"]}, "flowOrder": chapters[1]["flowOrder"], "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedMapAndSeparatorRemoved": true, "remainingMapsNodesAndRoutesUnchanged": true,
            "onlyMapMainAndSideReferencesAndCrossChapterRejectedWithoutWrite": true,
            "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story delete map: only act2/map_2 and its comma removed; protected maps rejected, cold read preserved all other maps and routes, stale revision did not write"
    );
}
