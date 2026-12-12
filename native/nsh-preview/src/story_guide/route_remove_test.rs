use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn removes_only_the_selected_main_route_membership_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let old_order = ["first", "middle", "finish"];
    let new_order = ["first", "finish"];
    let mut library = fixture_library();
    let mut second = library["chapters"][0].clone();
    second["id"] = json!("act2");
    second["flowOrder"] = json!(old_order);
    second["nodes"][0]["next"] = json!("middle");
    second["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "middle", "mapId": "act1", "title": "河岸", "description": "保留为支线", "x": 20, "y": 30, "next": "finish", "extra": {"next": "finish"}}),
        json!({"id": "finish", "mapId": "act1", "title": "终点", "description": "", "x": 30, "y": 40, "next": null}),
        json!({"id": "side", "mapId": "act1", "title": "既有支线", "description": "", "x": 40, "y": 50, "next": "middle"}),
    ]);
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let target = &mut library["chapters"][1];
    target["flowOrder"] = json!(new_order);
    target["nodes"][0]["next"] = json!("finish");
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
    assert_eq!(chapters[0]["flowOrder"], json!(["first"]));
    assert_eq!(chapters[1]["id"], "act2");
    assert_eq!(chapters[1]["flowOrder"], json!(old_order));
    let removed_node = chapters[1]["nodes"][1].clone();
    assert_eq!(removed_node["id"], "middle");
    assert_eq!(removed_node["next"], "finish");
    let remove = |revision: &str, chapter: &str, node: &str| {
        probe.call(
            ROUTE_REMOVE_COMMAND,
            json!({"revision": revision, "chapterId": chapter, "nodeId": node}),
        )
    };
    let only = remove(&bundled_sha, "act1", "first");
    assert!(
        only["error"]
            .as_str()
            .is_some_and(|error| error.contains("Keep at least one node on the main route")),
        "{only}"
    );
    let side = remove(&bundled_sha, "act2", "side");
    assert!(
        side["error"]
            .as_str()
            .is_some_and(|error| error.contains("Choose a node on this chapter's main route")),
        "{side}"
    );
    assert!(!user.exists());

    let answer = remove(&bundled_sha, "act2", "middle");
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("route removal failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    // The last node is still on a two-node route; the old revision must prevent removing it.
    let stale = remove(&bundled_sha, "act2", "finish");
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
    chapter["nodes"][0]["next"] = json!("finish");
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    let chapters = &catalog["result"]["chapters"];
    assert_eq!(chapters[1]["nodes"][1], removed_node);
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

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_ROUTE_REMOVE_EVIDENCE") {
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
            "mode": "storyGuide.removeRouteNode, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "one chapter with a single main-route node and another with a three-node main route and an incoming side link",
            "chapterId": "act2", "removedNodeId": "middle", "previousFlowOrder": old_order,
            "coldRead": {"flowOrder": chapters[1]["flowOrder"], "otherChapterFlowOrder": chapters[0]["flowOrder"], "successors": successors, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlyFlowOrderAndPredecessorChanged": true, "removedNodeAndOriginalSuccessorPreserved": true,
            "existingSideLinkOtherChapterAndMapBytesUnchanged": true,
            "onlyMainNodeAndSideNodeRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story remove from route: act2 reconnected first to finish; middle kept its original successor as a side node, cold read preserved the incoming side link, protected and stale requests did not write"
    );
}
