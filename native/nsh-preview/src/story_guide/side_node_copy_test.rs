use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::{collections::BTreeMap, fs};

#[test]
fn appends_only_one_side_node_copy_with_content_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    let mut second = first.clone();
    second["id"] = json!("act2");
    second["flowOrder"] = json!(["first", "finish"]);
    second["nodes"][0] = json!({
        "id": "first", "mapId": "act1", "title": "河岸", "description": "穿过石门\n沿河前进", "x": 99, "y": 93,
        "next": "finish", "areaId": "G1_2", "names": {"international": "河岸路線", "chinese": "河岸路线"},
        "coverImage": MAP_IMAGE, "steps": [{"title": "石门", "body": "向北", "image": MAP_IMAGE}],
        "images": [{"url": MAP_IMAGE, "caption": "河湾"}],
        "extra": {"areaId": "keep nested field", "number": "RAW_NUMBER"},
    });
    second["nodes"].as_array_mut().unwrap().extend([
        json!({"id": "finish", "mapId": "act1", "title": "终点", "description": "", "x": 60, "y": 70, "next": null}),
        json!({"id": "side", "mapId": "act1", "title": "旧支线", "description": "", "x": 40, "y": 50, "next": "first"}),
    ]);
    first["nodes"].as_array_mut().unwrap().push(json!({
        "id": "elsewhere", "mapId": "act1", "title": "另一章节点", "description": "", "x": 50, "y": 60, "next": "first",
    }));
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = serde_json::to_string(&library)
        .unwrap()
        .replace(r#""RAW_NUMBER""#, "987654321098765432109876543210")
        + "\n";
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
    assert_eq!(chapter["nodes"].as_array().unwrap().len(), 3);
    let original_node = chapter["nodes"][0].clone();
    assert_eq!(original_node["areaId"], "G1_2");
    assert_eq!(original_node["next"], "finish");
    let title = "河岸（副本）";
    let copy = |revision: &str, source: &str, id: &str| {
        probe.call(
            SIDE_NODE_COPY_COMMAND,
            json!({
                "revision": revision, "chapterId": "act2", "sourceId": source, "nodeId": id,
                "title": title, "x": 100, "y": 95,
            }),
        )
    };
    let cross_chapter = copy(&bundled_sha, "elsewhere", "node_1");
    assert!(cross_chapter["error"].is_string(), "{cross_chapter}");
    assert!(!user.exists());

    let answer = copy(&bundled_sha, "first", "node_1");
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("side node copy failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let new_chapter = raw_chapter(&saved, 1).unwrap();
    assert_eq!(new_chapter.nodes.len(), 4);
    let copied_token = new_chapter.nodes[3].get();
    let original_chapter = raw_chapter(&before, 1).unwrap();
    let mut source_fields: BTreeMap<String, &RawValue> =
        serde_json::from_str(original_chapter.nodes[0].get()).unwrap();
    let mut copy_fields: BTreeMap<String, &RawValue> = serde_json::from_str(copied_token).unwrap();
    for (key, expected) in [
        ("id", r#""node_1""#),
        ("title", r#""河岸（副本）""#),
        ("x", "100.0"),
        ("y", "95.0"),
        ("next", "null"),
    ] {
        assert_eq!(copy_fields.remove(key).unwrap().get(), expected);
        source_fields.remove(key).unwrap();
    }
    assert!(source_fields.remove("areaId").is_some());
    assert!(!copy_fields.contains_key("areaId"));
    assert_eq!(
        serde_json::to_string(&copy_fields).unwrap(),
        serde_json::to_string(&source_fields).unwrap()
    );
    assert!(
        copy_fields["extra"]
            .get()
            .contains("987654321098765432109876543210")
    );
    let insert_at = token_range(&before, original_chapter.nodes[2]).end;
    let mut expected_bytes = before.clone();
    expected_bytes.insert_str(insert_at, &format!(",{copied_token}"));
    assert_eq!(saved, expected_bytes);

    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let duplicate = copy(saved_revision, "first", "node_1");
    assert!(
        duplicate["error"]
            .as_str()
            .is_some_and(|error| error.contains("unique ID in this chapter")),
        "{duplicate}"
    );
    let stale = copy(&bundled_sha, "first", "node_2");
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
    let mut expected_node = original_node;
    expected_node["id"] = json!("node_1");
    expected_node["title"] = json!(title);
    expected_node["x"] = json!(100);
    expected_node["y"] = json!(95);
    expected_node["next"] = Value::Null;
    expected_node
        .as_object_mut()
        .unwrap()
        .remove("areaId")
        .unwrap();
    expected_catalog["result"]["chapters"][1]["nodes"]
        .as_array_mut()
        .unwrap()
        .push(expected_node);
    let catalog = cold.read();
    assert_eq!(catalog, expected_catalog);
    for node in ["first", "node_1"] {
        for (command, args) in [
            (
                "storyGuide.nodeCover",
                json!({"chapterId": "act2", "nodeId": node}),
            ),
            (
                "storyGuide.stepImage",
                json!({"chapterId": "act2", "nodeId": node, "stepIndex": 0}),
            ),
            (
                "storyGuide.guideImage",
                json!({"chapterId": "act2", "nodeId": node, "imageIndex": 0}),
            ),
        ] {
            assert_eq!(cold.call(command, args)["result"], MAP_IMAGE);
        }
    }
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), modified);
    let bundled_after = fs::read_to_string(&bundled).unwrap();
    assert_eq!(bundled_after, before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_SIDE_NODE_COPY_EVIDENCE") {
        let chapter = &catalog["result"]["chapters"][1];
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.copySideNode, storyGuide.read and image reads over NSH HostChannel without windows",
            "chapterId": "act2", "sourceNodeId": "first", "nodesBefore": 3,
            "coldRead": {"copy": chapter["nodes"][3], "flowOrder": chapter["flowOrder"], "nodesAfter": 4, "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlyOneCopyAppendedAndOriginalNodesAndRouteUnchanged": true, "contentImagesAndRawExtensionFieldsPreserved": true,
            "copyHasNoAreaIdOrSuccessor": true, "duplicateIdAndCrossChapterRejectedWithoutWrite": true,
            "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story copy side node: act2 appended only node_1 with content and raw extensions, no area ID or successor; cold read preserved three images, original route and nodes; stale revision did not write"
    );
}
