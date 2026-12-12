use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use std::fs;

#[test]
fn renames_only_the_selected_chapter_and_rejects_stale_revision() {
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let old_title = "同名章节";
    let new_title = "山谷 \"序章\"";
    let mut library = fixture_library();
    let first = &mut library["chapters"][0];
    first["title"] = json!(old_title);
    first["maps"][0]["title"] = json!(old_title);
    first["nodes"][0]["title"] = json!(old_title);
    first["metadata"] = json!({"title": old_title});
    let mut second = first.clone();
    second["id"] = json!("act2");
    library["chapters"].as_array_mut().unwrap().push(second);

    let before = serde_json::to_string_pretty(&library).unwrap() + "\n";
    library["chapters"][1]["title"] = json!(new_title);
    let expected = serde_json::to_string_pretty(&library).unwrap() + "\n";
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
    assert_eq!(chapters[0]["id"], "act1");
    assert_eq!(chapters[1]["id"], "act2");
    assert_eq!(chapters[0]["title"], old_title);
    assert_eq!(chapters[1]["title"], old_title);

    let rename = |revision: &str, chapter: &str, title: &str| {
        probe.call(
            CHAPTER_TITLE_COMMAND,
            json!({"revision": revision, "chapterId": chapter, "title": title}),
        )
    };
    assert_eq!(
        rename(&bundled_sha, "act2", old_title),
        json!({"result": bundled_sha})
    );
    let blank = rename(&bundled_sha, "act2", " \t\u{3000}");
    assert!(
        blank["error"]
            .as_str()
            .is_some_and(|error| error.contains("title cannot be blank")),
        "{blank}"
    );
    let missing = rename(&bundled_sha, "missing", new_title);
    assert!(
        missing["error"]
            .as_str()
            .is_some_and(|error| error.contains("Story chapter not found")),
        "{missing}"
    );
    assert!(!user.exists());

    let answer = rename(&bundled_sha, "act2", new_title);
    let saved_revision = answer["result"]
        .as_str()
        .unwrap_or_else(|| panic!("chapter rename failed: {answer}"));
    assert_ne!(saved_revision, bundled_sha);
    let saved = fs::read_to_string(&user).unwrap();
    assert_eq!(saved, expected);
    assert_eq!(revision(&saved), saved_revision);
    let modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = rename(&bundled_sha, "act2", old_title);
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
    let catalog = cold.read();
    expected_catalog["result"]["chapters"][1]["title"] = json!(new_title);
    expected_catalog["result"]["revision"] = json!(saved_revision);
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

    if let Some(path) = std::env::var_os("SUPERPOE_STORY_CHAPTER_RENAME_EVIDENCE") {
        let evidence = json!({
            "architecture": std::env::consts::ARCH, "appKit": "not exercised",
            "mode": "storyGuide.saveChapterTitle, storyGuide.read and storyGuide.map over NSH HostChannel without windows",
            "fixture": "isolated version 1 library with two identically titled chapters and repeated titles in maps, nodes and metadata",
            "chapterId": "act2", "previousTitle": old_title,
            "coldRead": {"chapters": [{"id": "act1", "title": old_title}, {"id": "act2", "title": new_title}], "revision": saved_revision},
            "fixtureSha256Before": bundled_sha, "fixtureSha256After": revision(&bundled_after),
            "onlySelectedChapterTitleChanged": true, "routesNodesAndMapsUnchanged": true,
            "blankMissingAndUnchangedDidNotWrite": true, "staleRevisionRejectedWithoutWrite": true,
        });
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story rename chapter: changed only act2 title; cold read preserved act1, routes, nodes and map bytes, stale revision rejected without writing"
    );
}
