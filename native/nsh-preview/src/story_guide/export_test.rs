use super::{
    transfer_test::{MAP_IMAGE, Probe, fixture_library},
    *,
};
use serde_json::value::RawValue;
use std::{collections::BTreeMap, fs};

fn library_revision(path: &Path) -> String {
    revision(&library::read_text(path, MAX_BYTES).unwrap())
}

#[test]
#[ignore = "requires the complete built-in story guide"]
fn exports_and_reimports_saved_story_library_without_writing_sources() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::copy(&original, &bundled).unwrap();
    let bundled_sha = library_revision(&bundled);
    let bundled_size = fs::metadata(&bundled).unwrap().len();
    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let catalog = probe.read();
    assert_eq!(catalog["result"]["revision"], bundled_sha);
    assert_eq!(catalog["result"]["chapters"].as_array().unwrap().len(), 5);
    assert_eq!(
        probe.call(EXPORT_COMMAND, json!({"revision": bundled_sha})),
        json!({"result": false})
    );
    assert!(!user.exists());
    assert!(
        probe.export(&bundled, &bundled_sha)["error"]
            .as_str()
            .unwrap()
            .contains("active or built-in")
    );

    let bundled_export = fixture.path().join("内置攻略 library.json");
    assert_eq!(
        probe.export(&bundled_export, &bundled_sha),
        json!({"result": true})
    );
    assert_eq!(fs::metadata(&bundled_export).unwrap().len(), bundled_size);
    assert_eq!(library_revision(&bundled_export), bundled_sha);
    assert!(
        !user.exists(),
        "exporting the fallback library must not create a user library"
    );
    let bundled_reimport = fixture.path().join("reimport-bundled");
    assert_eq!(
        Probe::open(&bundled_reimport, &resources).import(&bundled_export),
        catalog
    );
    assert_eq!(
        library_revision(&bundled_reimport.join(USER_LIBRARY)),
        bundled_sha
    );

    let mut old = fixture_library();
    old["format"] = json!("superpoe-story-guide-package");
    let timestamp = old.as_object_mut().unwrap().remove("updatedAt").unwrap();
    old["exportedAt"] = timestamp.clone();
    old["fixtureExtension"] = json!({"preserve": true});
    let legacy_text = format!("\u{feff}{}\n", serde_json::to_string_pretty(&old).unwrap());
    let legacy_source = fixture.path().join("旧攻略.spoe-story");
    fs::write(&legacy_source, &legacy_text).unwrap();
    let legacy_sha = revision(&legacy_text);
    let legacy = probe.import(&legacy_source);
    assert_eq!(legacy["result"]["revision"], legacy_sha);
    assert_eq!(library_revision(&user), legacy_sha);
    assert_eq!(probe.map(), json!({"result": MAP_IMAGE}));

    assert!(
        probe.export(&user, &legacy_sha)["error"]
            .as_str()
            .unwrap()
            .contains("active or built-in")
    );
    assert!(
        probe.export(&bundled_export, &bundled_sha)["error"]
            .as_str()
            .unwrap()
            .contains("library changed")
    );
    assert_eq!(
        library_revision(&bundled_export),
        bundled_sha,
        "stale export must not overwrite an existing destination"
    );
    let wrong_extension = fixture.path().join("wrong.txt");
    assert!(
        probe.export(&wrong_extension, &legacy_sha)["error"]
            .as_str()
            .unwrap()
            .contains(".json extension")
    );
    assert!(!wrong_extension.exists());
    #[cfg(target_os = "macos")]
    {
        let alias = fixture.path().join("active user link.json");
        fs::hard_link(&user, &alias).unwrap();
        assert!(
            probe.export(&alias, &legacy_sha)["error"]
                .as_str()
                .unwrap()
                .contains("active or built-in")
        );
        assert_eq!(library_revision(&alias), legacy_sha);
    }

    let legacy_export = fixture.path().join("用户攻略 library.json");
    assert_eq!(
        probe.export(&legacy_export, &legacy_sha),
        json!({"result": true})
    );
    let normalized = library::read_text(&legacy_export, MAX_BYTES).unwrap();
    let normalized_sha = revision(&normalized);
    let exported: Value = serde_json::from_str(&normalized).unwrap();
    assert_eq!(exported["format"], LIBRARY_FORMAT);
    assert_eq!(exported["updatedAt"], timestamp);
    assert!(exported.get("exportedAt").is_none());
    assert_eq!(exported["fixtureExtension"], old["fixtureExtension"]);
    let old_fields: BTreeMap<String, &RawValue> =
        serde_json::from_str(legacy_text.trim_start_matches('\u{feff}')).unwrap();
    let new_fields: BTreeMap<String, &RawValue> = serde_json::from_str(&normalized).unwrap();
    assert_eq!(old_fields["chapters"].get(), new_fields["chapters"].get());

    let legacy_reimport = fixture.path().join("reimport-legacy");
    let fresh = Probe::open(&legacy_reimport, &resources);
    let imported = fresh.import(&legacy_export);
    assert_eq!(imported["result"]["revision"], normalized_sha);
    assert_eq!(imported["result"]["chapters"], legacy["result"]["chapters"]);
    drop(fresh);
    let reopened = Probe::open(&legacy_reimport, &resources);
    assert_eq!(reopened.read(), imported);
    assert_eq!(reopened.map(), json!({"result": MAP_IMAGE}));
    assert_eq!(
        library_revision(&legacy_reimport.join(USER_LIBRARY)),
        normalized_sha
    );
    assert_eq!(library_revision(&legacy_export), normalized_sha);

    let bundled_after = library_revision(&bundled);
    let legacy_source_after = library_revision(&legacy_source);
    let user_after = library_revision(&user);
    assert_eq!(bundled_after, bundled_sha);
    assert_eq!(library_revision(&original), bundled_sha);
    assert_eq!(legacy_source_after, legacy_sha);
    assert_eq!(user_after, legacy_sha);

    let evidence = json!({"architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "storyGuide.export and storyGuide.import over NSH HostChannel with fixture pickers",
        "bundled": {"chapters": 5, "bytes": bundled_size, "sha256Before": bundled_sha,
            "sha256After": bundled_after, "exportSha256": library_revision(&bundled_export), "reimported": true},
        "legacy": {"sourceSha256Before": legacy_sha, "sourceSha256After": legacy_source_after,
            "activeLibrarySha256After": user_after, "exportSha256": normalized_sha,
            "mapDataUrlSha256": revision(MAP_IMAGE), "chapterTokensUnchanged": true, "coldReimported": true},
        "cancelDidNotWrite": true, "staleRevisionRejected": true, "invalidExtensionRejected": true,
        "activeAndBundledDestinationsRejected": true, "activeHardLinkRejected": cfg!(target_os = "macos")});
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_EXPORT_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story export: built-in bytes preserved, legacy exported as library.json, both reimported, target guards passed and source SHA-256 unchanged"
    );
}
