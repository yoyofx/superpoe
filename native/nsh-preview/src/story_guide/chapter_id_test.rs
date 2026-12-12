use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn edits_only_the_chapter_id_and_rejects_invalid_conflicting_and_stale_saves() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);

    let mut library = fixture_library();
    library["chapters"][0]["metadata"] = json!({"id": "act1"});
    let mut second = library["chapters"][0].clone();
    second["id"] = json!("act2");
    library["chapters"].as_array_mut().unwrap().push(second);
    let before = format!(
        "\u{feff}{}\n",
        serde_json::to_string_pretty(&library).unwrap()
    );
    let original_revision = revision(&before);
    library["chapters"][0]["id"] = json!("ACT2");
    let expected = format!(
        "\u{feff}{}\n",
        serde_json::to_string_pretty(&library).unwrap()
    );
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_time = fs::metadata(&bundled).unwrap().modified().unwrap();

    let probe = Probe::open(&profile, &resources);
    let mut expected_catalog = probe.read();
    assert_eq!(expected_catalog["result"]["revision"], original_revision);
    let save = |revision: &str, chapter: &str, new_id: &str| {
        probe.call(
            CHAPTER_ID_COMMAND,
            json!({"revision": revision, "chapterId": chapter, "newChapterId": new_id}),
        )
    };
    for (chapter, new_id, error) in [
        ("act1", " \t ", "Invalid story chapter ID"),
        ("act1", "act.3", "Invalid story chapter ID"),
        ("act1", " act2 ", "Duplicate story chapter ID"),
        ("missing", "act3", "Story chapter not found"),
    ] {
        let result = save(&original_revision, chapter, new_id);
        assert!(
            result["error"].as_str().unwrap_or_default().contains(error),
            "{result}"
        );
    }
    assert_eq!(
        save(&original_revision, "act1", "  act1  "),
        json!({"result": original_revision})
    );
    assert!(!user.exists());

    // Electron compares chapter IDs exactly: ACT2 and act2 are distinct.
    let saved_revision = revision(&expected);
    assert_eq!(
        save(&original_revision, "act1", "  ACT2  "),
        json!({"result": saved_revision})
    );
    assert_eq!(fs::read_to_string(&user).unwrap(), expected);
    let saved_time = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(&original_revision, "ACT2", "act3");
    assert!(
        stale["error"]
            .as_str()
            .unwrap_or_default()
            .contains("story library changed"),
        "{stale}"
    );
    assert_eq!(
        save(&saved_revision, "ACT2", "ACT2"),
        json!({"result": saved_revision})
    );
    drop(probe);

    let cold = Probe::open(&profile, &resources);
    expected_catalog["result"]["chapters"][0]["id"] = json!("ACT2");
    expected_catalog["result"]["revision"] = json!(saved_revision);
    assert_eq!(cold.read(), expected_catalog);
    for chapter_id in ["ACT2", "act2"] {
        let result = cold.call(
            "storyGuide.map",
            json!({"chapterId": chapter_id, "mapId": "act1"}),
        );
        assert_eq!(result["result"], MAP_IMAGE);
    }
    let old_id = cold.call(
        "storyGuide.map",
        json!({"chapterId": "act1", "mapId": "act1"}),
    );
    assert!(
        old_id["error"]
            .as_str()
            .unwrap_or_default()
            .contains("Embedded story map not found"),
        "{old_id}"
    );
    assert_eq!(fs::read_to_string(&user).unwrap(), expected);
    assert_eq!(fs::metadata(&user).unwrap().modified().unwrap(), saved_time);
    assert_eq!(fs::read_to_string(&bundled).unwrap(), before);
    assert_eq!(
        fs::metadata(&bundled).unwrap().modified().unwrap(),
        bundled_time
    );
}
