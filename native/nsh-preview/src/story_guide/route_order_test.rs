use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn reorders_only_the_selected_main_route_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let old_order = ["first", "middle", "finish"];
    let new_order = ["first", "finish", "middle"];
    let new_links = [json!("finish"), Value::Null, json!("middle")];
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["flowOrder"] = json!(old_order);
    first["nodes"][0]["next"] = json!("middle");
    first["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "middle", "mapId": "act1", "title": "河岸", "description": "", "x": 20, "y": 30, "next": "finish"}),
        json!({"id": "finish", "mapId": "act1", "title": "河岸", "description": "", "x": 30, "y": 40, "next": null}),
        json!({"id": "side", "mapId": "act1", "title": "支线", "description": "", "x": 40, "y": 50, "next": "middle", "metadata": {"next": "middle"}}),
    ]);
    let mut second = first.clone();
    second["id"] = json!("act2");
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let target = &mut library["chapters"][1];
    target["flowOrder"] = json!(new_order);
    for (index, next) in new_links.iter().enumerate() {
        target["nodes"][index]["next"] = next.clone();
    }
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
    assert_eq!(chapters[1]["id"], "act2");
    assert_eq!(chapters[1]["flowOrder"], json!(old_order));
    assert_eq!(
        chapters[1]["nodes"][1]["title"],
        chapters[1]["nodes"][2]["title"]
    );
    let order = |revision: &str, ids: &[&str]| {
        probe.call(
            ROUTE_ORDER_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "orderedIds": ids}),
        )
    };
    assert_eq!(
        order(&bundled_sha, &old_order),
        json!({"result": bundled_sha})
    );
    for ids in [["first", "middle", "middle"], ["first", "middle", "side"]] {
        let invalid = order(&bundled_sha, &ids);
        assert!(
            invalid["error"].as_str().is_some_and(
                |error| error.contains("Include each existing main-route node exactly once")
            ),
            "{invalid}"
        );
    }
    assert!(!user.exists());

    let answer = order(&bundled_sha, &new_order);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("route reordering failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected_bytes);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = order(&bundled_sha, &old_order);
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
    target["flowOrder"] = json!(new_order);
    for (index, next) in new_links.iter().enumerate() {
        target["nodes"][index]["next"] = next.clone();
    }
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    for chapter in ["act1", "act2"] {
        let result = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter, "mapId": "act1"}),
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

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_ROUTE_ORDER_EVIDENCE") {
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
            "mode": "storyGuide.saveRouteOrder, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "two chapters with identical node IDs, two identically titled main-route nodes and one side node",
            "chapterId": "act2", "previousFlowOrder": old_order,
            "coldRead": {"flowOrder": chapters[1]["flowOrder"], "otherChapterFlowOrder": chapters[0]["flowOrder"], "successors": successors, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedFlowOrderAndMainSuccessorsChanged": true, "sideNodeOtherChapterAndMapBytesUnchanged": true,
            "invalidAndUnchangedOrderDidNotWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story reorder route: only act2 flowOrder and required main successors changed; cold read kept side links, maps and act1, stale revision did not write"
    );
}
