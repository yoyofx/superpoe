use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn deletes_only_the_selected_main_node_and_reconnects_incoming_links() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    let mut second = first.clone();
    first["nodes"][0]["id"] = json!("middle");
    first["flowOrder"] = json!(["middle"]);
    second["id"] = json!("act2");
    second["flowOrder"] = json!(["first", "middle", "finish"]);
    second["nodes"][0]["next"] = json!("middle");
    second["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "middle", "mapId": "act1", "title": "待删主线", "description": "", "x": 30, "y": 40, "next": "finish"}),
        json!({"id": "finish", "mapId": "act1", "title": "终点", "description": "", "x": 60, "y": 70, "next": null}),
        json!({"id": "incoming", "mapId": "act1", "title": "改接支线", "description": "", "x": 40, "y": 50, "next": "middle", "extra": {"next": "middle"}}),
        json!({"id": "unrelated", "mapId": "act1", "title": "保留支线", "description": "", "x": 50, "y": 60, "next": "incoming", "coverImage": MAP_IMAGE}),
    ]);
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let target = &mut library["chapters"][1];
    target["flowOrder"] = json!(["first", "finish"]);
    let nodes = target["nodes"].as_array_mut().unwrap();
    nodes.remove(1);
    nodes[0]["next"] = json!("finish");
    nodes[2]["next"] = json!("finish");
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
    let chapters = &expected_catalog["result"]["chapters"];
    assert_eq!(chapters[0]["flowOrder"], json!(["middle"]));
    assert_eq!(chapters[1]["id"], "act2");
    assert_eq!(
        chapters[1]["flowOrder"],
        json!(["first", "middle", "finish"])
    );
    assert_eq!(chapters[1]["nodes"].as_array().unwrap().len(), 5);
    let delete = |revision: &str, chapter: &str, node: &str| {
        probe.call(
            MAIN_NODE_DELETE_COMMAND,
            json!({"revision": revision, "chapterId": chapter, "nodeId": node}),
        )
    };
    let only = delete(&bundled_sha, "act1", "middle");
    assert!(
        only["error"]
            .as_str()
            .is_some_and(|error| error.contains("Keep at least one node on the main route")),
        "{only}"
    );
    let side = delete(&bundled_sha, "act2", "incoming");
    assert!(
        side["error"]
            .as_str()
            .is_some_and(|error| error.contains("Choose a node on this chapter's main route")),
        "{side}"
    );
    assert!(!user.exists());

    let answer = delete(&bundled_sha, "act2", "middle");
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("main node deletion failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = delete(&bundled_sha, "act2", "finish");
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
    let target = &mut expected_catalog["result"]["chapters"][1];
    target["flowOrder"] = json!(["first", "finish"]);
    let nodes = target["nodes"].as_array_mut().unwrap();
    nodes.remove(1);
    nodes[0]["next"] = json!("finish");
    nodes[2]["next"] = json!("finish");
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

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_MAIN_NODE_DELETE_EVIDENCE") {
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
            "mode": "storyGuide.deleteMainRouteNode, storyGuide.read and image reads over NSH HostChannel without windows",
            "chapterId": "act2", "deletedNodeId": "middle", "nodesBefore": 5,
            "coldRead": {"flowOrder": chapters[1]["flowOrder"], "otherChapterFlowOrder": chapters[0]["flowOrder"], "successors": links, "nodesAfter": nodes.len(), "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedNodeRouteEntryAndAffectedLinksChanged": true, "mainPredecessorAndIncomingSideReconnected": true,
            "unaffectedNodesOtherChapterAndImagesUnchanged": true, "soleMainAndSideNodesRejectedWithoutWrite": true,
            "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story delete main node: act2 removed middle, reconnected first and incoming to finish, cold read preserved the other chapter and unrelated nodes; sole and stale requests did not write"
    );
}
