use super::{
    transfer_test::{MAP_IMAGE, Probe},
    *,
};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_map_id_and_rejects_foreign_map_and_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let nodes_start = before.find(r#""nodes": ["#).unwrap();
    let maps_end = before[..nodes_start].rfind(']').unwrap();
    let map_insert = before[..maps_end].trim_end().len();
    let new_map = "act1_fixture";
    let extra_map = json!({"id": new_map, "title": "第一章测试地图", "image": MAP_IMAGE});
    before.insert_str(map_insert, &format!(",{extra_map}"));
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    let foreign_chapter = &initial["result"]["chapters"][1];
    let node = &chapter["nodes"][0];
    assert_eq!(chapter["id"], "act1");
    assert_eq!(node["id"], "node_1");
    assert_eq!(node["mapId"], "act1");
    assert_eq!(chapter["maps"][1]["id"], new_map);
    assert_eq!(foreign_chapter["id"], "act2");
    assert_eq!(foreign_chapter["maps"][0]["id"], "act2");
    assert_eq!(initial["result"]["revision"], bundled_sha);

    let save = |expected: &str, map_id: &str| {
        probe.call(
            NODE_MAP_COMMAND,
            json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "mapId": map_id}),
        )
    };
    assert_eq!(save(&bundled_sha, "act1"), json!({"result": bundled_sha}));
    let foreign = save(&bundled_sha, "act2");
    assert!(
        foreign["error"]
            .as_str()
            .is_some_and(|error| error.contains("existing map in this chapter")),
        "{foreign}"
    );
    assert!(!user.exists());

    let answer = save(&bundled_sha, new_map);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    let node_start = before.find(r#""id": "node_1""#).unwrap();
    let old_field = r#""mapId": "act1","#;
    let start = node_start + before[node_start..].find(old_field).unwrap();
    let new_field = r#""mapId": "act1_fixture","#;
    assert!(saved[..start] == before[..start]);
    assert_eq!(&saved[start..start + new_field.len()], new_field);
    assert!(saved[start + new_field.len()..] == before[start + old_field.len()..]);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&bundled_sha, "act1");
    assert!(
        stale["error"]
            .as_str()
            .is_some_and(|error| error.contains("story library changed")),
        "{stale}"
    );
    assert!(library::read_text(&user, MAX_BYTES).unwrap() == saved);
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    drop(probe);

    let cold = Probe::open(&profile, &resources);
    let catalog = cold.read();
    assert_eq!(catalog["result"]["revision"], saved_revision);
    let cold_chapter = &catalog["result"]["chapters"][0];
    let cold_node = &cold_chapter["nodes"][0];
    assert_eq!(cold_node["mapId"], new_map);
    assert_eq!(cold_node["x"], node["x"]);
    assert_eq!(cold_node["y"], node["y"]);
    assert_eq!(cold_node["next"], node["next"]);
    assert_eq!(cold_chapter["flowOrder"], chapter["flowOrder"]);
    assert_eq!(
        cold.call(
            "storyGuide.map",
            json!({"chapterId": "act1", "mapId": new_map})
        )["result"],
        MAP_IMAGE
    );
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    let bundled_after = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    assert_eq!(bundled_after, bundled_sha);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    let evidence = json!({
        "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.saveNodeMap, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
        "fixture": "built-in library copy with a second map added to act1",
        "chapterId": "act1", "nodeId": "node_1", "originalMapId": node["mapId"], "foreignMapId": "act2",
        "coldRead": {"mapId": cold_node["mapId"], "x": cold_node["x"], "y": cold_node["y"], "next": cold_node["next"],
            "routeNodes": cold_chapter["flowOrder"].as_array().unwrap().len(), "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "onlyTargetMapIdChanged": true, "coordinatesAndRouteUnchanged": true,
        "foreignChapterRejectedWithoutWrite": true, "staleRevisionRejectedWithoutWrite": true,
        "newMapImageReadWithoutRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_NODE_MAP_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story node map: act1/node_1 changed only mapId; coordinates and route unchanged, foreign chapter and stale revision rejected, and cold read restored the new map"
    );
}
