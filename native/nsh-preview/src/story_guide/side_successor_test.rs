use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn sets_and_clears_only_the_selected_side_successor_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["flowOrder"] = json!(["first", "finish"]);
    first["nodes"][0]["next"] = json!("finish");
    first["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "finish", "mapId": "act1", "title": "终点", "description": "", "x": 20, "y": 30, "next": null}),
        json!({"id": "selected", "mapId": "act1", "title": "河岸", "description": "选中的支线", "x": 30, "y": 40, "next": "first", "extra": {"next": "first"}}),
        json!({"id": "other", "mapId": "act1", "title": "河岸", "description": "保留的支线", "x": 40, "y": 50, "next": "selected"}),
    ]);
    let mut second = first.clone();
    second["id"] = json!("act2");
    first["nodes"].as_array_mut().unwrap().push(json!({
        "id": "elsewhere", "mapId": "act1", "title": "另一章节点", "description": "", "x": 50, "y": 60, "next": "first",
    }));
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library).unwrap() + "\n";
    let bundled_sha = revision(&before);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let mut probe = Probe::open(&profile, &resources);
    let mut expected_catalog = probe.read();
    assert_eq!(expected_catalog["result"]["revision"], bundled_sha);
    let chapter = &expected_catalog["result"]["chapters"][1];
    assert_eq!(chapter["id"], "act2");
    assert_eq!(chapter["flowOrder"], json!(["first", "finish"]));
    assert_eq!(chapter["nodes"][2]["id"], "selected");
    assert_eq!(chapter["nodes"][2]["next"], "first");
    let save = |probe: &Probe, revision: &str, node: &str, next: Option<&str>| {
        probe.call(
            SIDE_SUCCESSOR_COMMAND,
            json!({"revision": revision, "chapterId": "act2", "nodeId": node, "next": next}),
        )
    };
    for next in ["elsewhere", "selected"] {
        let invalid = save(&probe, &bundled_sha, "selected", Some(next));
        assert!(
            invalid["error"]
                .as_str()
                .is_some_and(|error| error.contains("Choose another node in this chapter")),
            "{invalid}"
        );
    }
    let main = save(&probe, &bundled_sha, "first", None);
    assert!(
        main["error"]
            .as_str()
            .is_some_and(|error| error.contains("Main-route successors follow the route order")),
        "{main}"
    );
    assert_eq!(
        save(&probe, &bundled_sha, "selected", Some("first")),
        json!({"result": bundled_sha})
    );
    assert!(!user.exists());

    let mut current_revision = bundled_sha.clone();
    let mut previous_next = Some("first");
    let mut cold_reads = Vec::new();
    for next in [Some("finish"), None] {
        let answer = save(&probe, &current_revision, "selected", next);
        let saved_revision = answer["result"]
            .as_str()
            .unwrap_or_else(|| panic!("side successor save failed: {answer}"));
        assert_ne!(saved_revision, current_revision);
        let saved = fs::read_to_string(&user).unwrap();
        library["chapters"][1]["nodes"][2]["next"] = json!(next);
        assert_eq!(saved, serde_json::to_string(&library).unwrap() + "\n");
        assert_eq!(revision(&saved), saved_revision);
        let modified = fs::metadata(&user).unwrap().modified().unwrap();
        let stale = save(&probe, &current_revision, "selected", previous_next);
        assert!(
            stale["error"]
                .as_str()
                .is_some_and(|error| error.contains("story library changed")),
            "{stale}"
        );
        assert_eq!(fs::read_to_string(&user).unwrap(), saved);
        assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);

        drop(probe);
        probe = Probe::open(&profile, &resources);
        expected_catalog["result"]["revision"] = json!(saved_revision);
        expected_catalog["result"]["chapters"][1]["nodes"][2]["next"] = json!(next);
        let catalog = probe.read();
        assert_eq!(catalog, expected_catalog);
        for chapter in ["act1", "act2"] {
            let map = probe.call(
                "storyGuide.map",
                json!({"chapterId": chapter, "mapId": "act1"}),
            );
            assert_eq!(map["result"], MAP_IMAGE);
        }
        assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
        let chapter = &catalog["result"]["chapters"][1];
        cold_reads.push(json!({"next": chapter["nodes"][2]["next"], "revision": saved_revision}));
        current_revision = saved_revision.to_owned();
        previous_next = next;
    }
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_SIDE_SUCCESSOR_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.saveSideSuccessor, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "two chapters with overlapping IDs, two identically titled side nodes and a target found only in act1",
            "chapterId": "act2", "nodeId": "selected", "originalNext": "first", "coldReads": cold_reads,
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedNextChangedOnEachSave": true, "mainRouteOtherNodesAndMapBytesUnchanged": true,
            "crossChapterSelfMainNodeAndUnchangedDidNotWrite": true, "bothStaleRevisionsRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story side successor: act2/selected changed only next, cold read restored finish then null; main route, other nodes and maps unchanged; stale revisions did not write"
    );
}
