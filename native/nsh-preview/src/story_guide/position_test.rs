use super::{transfer_test::Probe, *};
use std::fs;

fn position(catalog: &Value) -> (&Value, &Value) {
    let first = &catalog["result"]["chapters"][0];
    assert_eq!(first["id"], "act1");
    let node = &first["nodes"][0];
    assert_eq!(node["id"], "node_1");
    assert_eq!(node["mapId"], "act1");
    (&node["x"], &node["y"])
}

fn save_position(probe: &Probe, revision: &str, x: f64, y: f64) -> Value {
    probe.call(POSITION_COMMAND, json!({
        "revision": revision, "chapterId": "act1", "mapId": "act1", "nodeId": "node_1", "x": x, "y": y,
    }))
}

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_story_node_coordinates_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::copy(&original, &bundled).unwrap();
    let before = library::read_text(&bundled, MAX_BYTES).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();
    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    assert_eq!(initial["result"]["revision"], bundled_sha);
    assert_eq!(position(&initial), (&json!(14.6), &json!(70.6)));
    assert_eq!(
        save_position(&probe, &bundled_sha, 14.6, 70.6),
        json!({"result": bundled_sha})
    );
    assert!(
        !user.exists(),
        "an unchanged draft must not copy the built-in library"
    );

    let answer = save_position(&probe, &bundled_sha, 19.5, 73.1);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("save failed: {answer}"));
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    assert_ne!(saved_revision, bundled_sha);
    // Source and packaged libraries have different whitespace. Only the two numbers may change.
    let node = raw_chapter(&before, 0).unwrap().nodes[0];
    let fields: HashMap<&str, &RawValue> = serde_json::from_str(node.get()).unwrap();
    let x = token_range(&before, fields["x"]);
    let y = token_range(&before, fields["y"]);
    assert_eq!((&before[x.clone()], &before[y.clone()]), ("14.6", "70.6"));
    let mut expected = before;
    expected.replace_range(x, "19.5");
    expected.replace_range(y, "73.1");
    assert!(
        saved == expected,
        "unexpected changes outside the coordinate tokens"
    );
    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();

    let stale = save_position(&probe, &bundled_sha, 20.2, 75.0);
    assert!(
        stale["error"]
            .as_str()
            .unwrap()
            .contains("story library changed"),
        "{stale}"
    );
    assert_eq!(
        library::read_text(&user, MAX_BYTES)
            .map(|text| revision(&text))
            .unwrap(),
        saved_revision
    );
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    drop(probe);

    let cold = Probe::open(&profile, &resources).read();
    assert_eq!(cold["result"]["revision"], saved_revision);
    assert_eq!(position(&cold), (&json!(19.5), &json!(73.1)));
    assert_eq!(
        fs::metadata(&user).unwrap().modified().unwrap(),
        saved_modified
    );
    let bundled_after = revision(&library::read_text(&bundled, MAX_BYTES).unwrap());
    assert_eq!(bundled_after, bundled_sha);
    assert_eq!(
        revision(&library::read_text(&original, MAX_BYTES).unwrap()),
        bundled_sha
    );
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_modified
    );

    let evidence = json!({"architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.saveNodePosition and storyGuide.read over NSH HostChannel without windows",
        "chapterId": "act1", "mapId": "act1", "nodeId": "node_1", "before": {"x": 14.6, "y": 70.6},
        "coldRead": {"x": position(&cold).0, "y": position(&cold).1, "revision": saved_revision},
        "bundledSha256Before": bundled_sha, "bundledSha256After": bundled_after,
        "onlyCoordinateTokensChanged": true, "staleRevisionRejectedWithoutWrite": true,
        "unchangedDraftDidNotCreateUserLibrary": true, "coldReadDidNotRewrite": true });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_POSITION_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story position: act1/node_1 (14.6, 70.6) → (19.5, 73.1), only two tokens changed, stale revision rejected, cold read restored and built-in SHA-256 unchanged"
    );
}
