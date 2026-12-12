use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn deletes_only_the_selected_side_node_and_reconnects_links_without_self_loops() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["flowOrder"] = json!(["first", "finish"]);
    first["nodes"][0]["next"] = json!("finish");
    first["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "finish", "mapId": "act1", "title": "终点", "description": "", "x": 60, "y": 70, "next": null}),
        json!({"id": "removed", "mapId": "act1", "title": "待删支线", "description": "", "x": 30, "y": 40, "next": "back"}),
        json!({"id": "back", "mapId": "act1", "title": "折返支线", "description": "避免自环", "x": 32, "y": 42, "next": "removed"}),
        json!({"id": "incoming", "mapId": "act1", "title": "转接支线", "description": "转接到折返支线", "x": 40, "y": 50, "next": "removed", "extra": {"next": "removed"}}),
        json!({"id": "unrelated", "mapId": "act1", "title": "独立支线", "description": "保留", "x": 50, "y": 60, "next": "finish", "coverImage": MAP_IMAGE}),
    ]);
    let mut second = first.clone();
    second["id"] = json!("act2");
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let nodes = library["chapters"][1]["nodes"].as_array_mut().unwrap();
    nodes.remove(2);
    nodes[2]["next"] = Value::Null;
    nodes[3]["next"] = json!("back");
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
    assert_eq!(chapter["flowOrder"], json!(["first", "finish"]));
    assert_eq!(chapter["nodes"].as_array().unwrap().len(), 6);
    let delete = |revision: &str, node: &str| {
        probe.call(
            SIDE_NODE_DELETE_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "nodeId": node}),
        )
    };
    let main = delete(&bundled_sha, "first");
    assert!(
        main["error"]
            .as_str()
            .is_some_and(|error| error.contains("Only side nodes can be deleted here")),
        "{main}"
    );
    assert!(!user.exists());

    let answer = delete(&bundled_sha, "removed");
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("side node deletion failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let missing = delete(saved_revision, "removed");
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story node not found")),
        "{missing}"
    );
    let stale = delete(&bundled_sha, "unrelated");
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
    let nodes = expected_catalog["result"]["chapters"][1]["nodes"]
        .as_array_mut()
        .unwrap();
    nodes.remove(2);
    nodes[2]["next"] = Value::Null;
    nodes[3]["next"] = json!("back");
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    for chapter in ["act1", "act2"] {
        let map = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": "act1"}),
        );
        assert_eq!(map["result"], MAP_IMAGE);
    }
    let cover = cold.call(
        "storyGuide.nodeCover",
        json!({"chapterId": "act2", "nodeId": "unrelated"}),
    );
    assert_eq!(cover["result"], MAP_IMAGE);
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_SIDE_NODE_DELETE_EVIDENCE") {
        let chapters = &catalog["result"]["chapters"];
        let nodes = chapters[1]["nodes"].as_array().unwrap();
        let links = nodes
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
            "mode": "storyGuide.deleteSideNode, storyGuide.read and image reads over NSH HostChannel without windows",
            "chapterId": "act2", "deletedNodeId": "removed", "nodesBefore": 6,
            "coldRead": {"flowOrder": chapters[1]["flowOrder"], "successors": links, "nodesAfter": nodes.len(), "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedNodeAndAffectedLinksChanged": true, "incomingLinkReconnectedAndSelfLoopCleared": true,
            "mainRouteOtherChapterAndImagesUnchanged": true, "mainAndMissingNodeRejectedWithoutWrite": true,
            "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story delete side node: act2 removed only the selected side node, reconnected incoming to back and cleared back's would-be self-loop; cold read preserved the main route and stale revision did not write"
    );
}
