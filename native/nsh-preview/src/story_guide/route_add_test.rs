use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn appends_only_the_selected_side_node_to_the_main_route_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let old_order = ["first", "finish"];
    let new_order = ["first", "finish", "selected"];
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["flowOrder"] = json!(old_order);
    first["nodes"][0]["next"] = json!("finish");
    first["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "finish", "mapId": "act1", "title": "原末站", "description": "", "x": 20, "y": 30, "next": null}),
        json!({"id": "selected", "mapId": "act1", "title": "河岸", "description": "选中支线", "x": 30, "y": 40, "next": "first", "extra": {"next": "first"}}),
        json!({"id": "other", "mapId": "act1", "title": "河岸", "description": "保留支线", "x": 40, "y": 50, "next": "selected"}),
    ]);
    let mut second = first.clone();
    second["id"] = json!("act2");
    first["nodes"].as_array_mut().unwrap().push(json!({
        "id": "elsewhere", "mapId": "act1", "title": "另一章的支线", "description": "", "x": 50, "y": 60, "next": "first",
    }));
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let target = &mut library["chapters"][1];
    target["flowOrder"] = json!(new_order);
    target["nodes"][1]["next"] = json!("selected");
    target["nodes"][2]["next"] = Value::Null;
    let expected_bytes = serde_json::to_string(&library).unwrap() + "\n";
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
    assert_eq!(chapter["flowOrder"], json!(old_order));
    assert_eq!(chapter["nodes"][2]["title"], chapter["nodes"][3]["title"]);
    let add = |revision: &str, node: &str| {
        probe.call(
            ROUTE_ADD_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "nodeId": node}),
        )
    };
    let cross_chapter = add(&bundled_sha, "elsewhere");
    assert!(
        cross_chapter["error"]
            .as_str()
            .is_some_and(|error| error.contains("existing side node in this chapter")),
        "{cross_chapter}"
    );
    assert!(!user.exists());

    let answer = add(&bundled_sha, "selected");
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("route addition failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let duplicate = add(saved_revision, "selected");
    assert!(
        duplicate["error"]
            .as_str()
            .is_some_and(|error| error.contains("already on the main route")),
        "{duplicate}"
    );
    // Another side node is still eligible, so only the stale revision should block this write.
    let stale = add(&bundled_sha, "other");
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
    let chapter = &mut expected_catalog["result"]["chapters"][1];
    chapter["flowOrder"] = json!(new_order);
    chapter["nodes"][1]["next"] = json!("selected");
    chapter["nodes"][2]["next"] = Value::Null;
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    for chapter in ["act1", "act2"] {
        let map = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": "act1"}),
        );
        assert_eq!(map["result"], MAP_IMAGE);
    }
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_ROUTE_ADD_EVIDENCE") {
        let chapters = &catalog["result"]["chapters"];
        let successors = chapters[1]["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|node| {
                (
                    node["id"].as_str().unwrap().to_owned(),
                    node["next"].clone(),
                )
            })
            .collect::<serde_json::Map<_, _>>();
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.addRouteNode, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "two chapters with overlapping node IDs and two identically titled side nodes in act2",
            "chapterId": "act2", "addedNodeId": "selected", "previousFlowOrder": old_order,
            "coldRead": {"flowOrder": chapters[1]["flowOrder"], "otherChapterFlowOrder": chapters[0]["flowOrder"], "successors": successors, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlyAppendAndTwoSuccessorChanges": true, "otherSideNodeChapterAndMapBytesUnchanged": true,
            "duplicateAndCrossChapterRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story add to route: act2 appended selected; old terminal links to selected, new terminal has no successor, other side links survived cold read, stale revision did not write"
    );
}
