use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn appends_one_centered_side_node_to_the_selected_map_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    let mut second = first.clone();
    first["nodes"][0]["id"] = json!("node_3");
    first["nodes"][0]["mapId"] = json!("other_map");
    first["flowOrder"] = json!(["node_3"]);
    first["maps"][0]["id"] = json!("other_map");
    second["id"] = json!("act2");
    second["maps"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id": "map_2", "title": "河岸地图", "image": MAP_IMAGE}));
    second["flowOrder"] = json!(["node_1", "node_2"]);
    second["nodes"][0]["id"] = json!("node_1");
    second["nodes"][0]["next"] = json!("node_2");
    let existing_side = json!({"id": "existing_side", "mapId": "act1", "title": "原支线", "description": "保留", "x": 43, "y": 68,
        "next": "node_2", "coverImage": MAP_IMAGE, "extra": {"note": "仍在原地图"}});
    second["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "node_2", "mapId": "act1", "title": "终点", "description": "", "x": 60, "y": 70, "next": null}),
        existing_side.clone(),
    ]);
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let last = serde_json::to_string(&existing_side).unwrap();
    assert_eq!(before.matches(&last).count(), 1);
    let insert_at = before.find(&last).unwrap() + last.len();
    let bundled_sha = revision(&before);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let mut expected_catalog = probe.read();
    assert_eq!(expected_catalog["result"]["revision"], bundled_sha);
    let chapter = &expected_catalog["result"]["chapters"][1];
    assert_eq!(chapter["id"], "act2");
    assert_eq!(chapter["flowOrder"], json!(["node_1", "node_2"]));
    assert_eq!(chapter["nodes"].as_array().unwrap().len(), 3);
    assert_eq!(chapter["nodes"][0]["mapId"], "act1");
    let title = "河岸 \"支线\"";
    let node = json!({"id": "node_3", "mapId": "map_2", "title": title, "description": "", "x": 50, "y": 50, "next": null});
    let add = |revision: &str, node: &Value| {
        probe.call(
            SIDE_NODE_ADD_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "node": node}),
        )
    };
    let mut invalid = node.clone();
    invalid["mapId"] = json!("other_map");
    let cross_chapter = add(&bundled_sha, &invalid);
    assert!(
        cross_chapter["error"]
            .as_str()
            .is_some_and(|error| error.contains("Choose an existing map in this chapter")),
        "{cross_chapter}"
    );
    invalid = node.clone();
    invalid["next"] = json!("node_2");
    assert!(add(&bundled_sha, &invalid)["error"].is_string());
    assert!(!user.exists());

    let answer = add(&bundled_sha, &node);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("side node addition failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    let mut expected_bytes = before.clone();
    expected_bytes.insert_str(insert_at, &format!(
        r#",{{"id":"node_3","mapId":"map_2","title":{},"description":"","x":50.0,"y":50.0,"next":null}}"#,
        serde_json::to_string(title).unwrap()
    ));
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let duplicate = add(saved_revision, &node);
    assert!(
        duplicate["error"]
            .as_str()
            .is_some_and(|error| error.contains("unique ID in this chapter")),
        "{duplicate}"
    );
    let mut other = node.clone();
    other["id"] = json!("node_4");
    let stale = add(&bundled_sha, &other);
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
    let mut expected_node = node;
    expected_node["x"] = json!(50.0);
    expected_node["y"] = json!(50.0);
    expected_node["steps"] = json!([]);
    expected_catalog["result"]["chapters"][1]["nodes"]
        .as_array_mut()
        .unwrap()
        .push(expected_node);
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    let cold_chapter = &catalog["result"]["chapters"][1];
    for (chapter, map) in [("act1", "other_map"), ("act2", "act1"), ("act2", "map_2")] {
        let result = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": map}),
        );
        assert_eq!(result["result"], MAP_IMAGE);
    }
    let cover = cold.call(
        "storyGuide.nodeCover",
        json!({"chapterId": "act2", "nodeId": "existing_side"}),
    );
    assert_eq!(cover["result"], MAP_IMAGE);
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_SIDE_NODE_ADD_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.addSideNode, storyGuide.read and image reads over NSH HostChannel without windows",
            "fixture": "two chapters with the same new node ID allowed across chapters, a separate target map and an existing side node with a cover",
            "chapterId": "act2", "nodesBefore": 3,
            "coldRead": {"node": cold_chapter["nodes"][3], "flowOrder": cold_chapter["flowOrder"], "nodesAfter": 4, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlyOneCenteredSideNodeAppended": true, "mainRouteExistingNodesAndImagesUnchanged": true,
            "crossChapterMapDuplicateIdAndNonNullSuccessorRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story add side node: act2/map_2 gained only node_3 at (50, 50) with no successor; cold read preserved route, prior nodes and images; stale revision did not write"
    );
}
