use super::{transfer_test::Probe, *};
use std::fs;

#[test]
#[ignore = "requires the complete built-in story guide"]
fn saves_only_the_selected_story_rewards_and_rejects_stale_revision() {
    let original = PathBuf::from(std::env::var_os("SUPERPOE_STORY_REPLAY_RESOURCES").unwrap())
        .join(BUNDLED_LIBRARY);
    let fixture = tempfile::tempdir().unwrap();
    let resources = fixture.path().join("resources");
    let bundled = resources.join(BUNDLED_LIBRARY);
    let mut before = library::read_text(&original, MAX_BYTES).unwrap();
    let next_node = before.find(r#""id": "node_2""#).unwrap();
    let node_end = before[..next_node].rfind('}').unwrap();
    let season_start = before[..node_end].trim_end().len();
    // The shipped library has no season rewards; seed one on the selected node in the copy.
    let season_member = r#", "seasonReward":"夹具赛季宝箱""#;
    before.insert_str(season_start, season_member);
    let rewards_start = season_start + season_member.len();
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::write(&bundled, &before).unwrap();
    let bundled_sha = revision(&before);
    let bundled_modified = fs::metadata(&bundled).unwrap().modified().unwrap();

    let profile = fixture.path().join("profile");
    let user = profile.join(USER_LIBRARY);
    let probe = Probe::open(&profile, &resources);
    let initial = probe.read();
    let chapter = &initial["result"]["chapters"][0];
    assert_eq!(chapter["id"], "act1");
    let node = &chapter["nodes"][0];
    assert_eq!(node["id"], "node_1");
    assert!(node["rewards"].is_null());
    assert_eq!(node["seasonReward"], "夹具赛季宝箱");
    assert_eq!(initial["result"]["revision"], bundled_sha);

    let save = |expected: &str, rewards: &str| {
        probe.call(
            NODE_REWARDS_COMMAND,
            json!({"revision": expected, "chapterId": "act1", "nodeId": "node_1", "rewards": rewards}),
        )
    };
    assert_eq!(save(&bundled_sha, ""), json!({"result": bundled_sha}));
    assert!(!user.exists());

    let assert_only_rewards = |saved: &str, member: &str| {
        assert!(saved[..rewards_start] == before[..rewards_start]);
        assert_eq!(&saved[rewards_start..rewards_start + member.len()], member);
        assert!(saved[rewards_start + member.len()..] == before[rewards_start..]);
    };
    let added = save(&bundled_sha, "技能点");
    let added_revision = added["result"]
        .as_str()
        .unwrap_or_else(|| panic!("add failed: {added}"));
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), added_revision);
    assert_only_rewards(&saved, r#", "rewards":"技能点""#);
    drop(saved);

    let updated_rewards = "额外 2 点\"武器套装\"技能点";
    let updated = save(added_revision, updated_rewards);
    let saved_revision = updated["result"]
        .as_str()
        .unwrap_or_else(|| panic!("update failed: {updated}"));
    let saved = library::read_text(&user, MAX_BYTES).unwrap();
    assert_eq!(revision(&saved), saved_revision);
    assert_only_rewards(&saved, r#", "rewards":"额外 2 点\"武器套装\"技能点""#);

    let saved_modified = fs::metadata(&user).unwrap().modified().unwrap();
    let stale = save(added_revision, "过期版本不应覆盖已保存奖励");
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

    let cold = Probe::open(&profile, &resources).read();
    assert_eq!(cold["result"]["revision"], saved_revision);
    let cold_node = &cold["result"]["chapters"][0]["nodes"][0];
    assert_eq!(cold_node["rewards"], updated_rewards);
    assert_eq!(cold_node["seasonReward"], node["seasonReward"]);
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
        "architecture": std::env::consts::ARCH,
        "appKit": "not exercised",
        "mode": "storyGuide.saveNodeRewards and storyGuide.read over NSH HostChannel without windows",
        "fixture": "built-in library copy with one seeded season reward on act1/node_1",
        "chapterId": "act1", "nodeId": "node_1",
        "coldRead": {"rewards": cold_node["rewards"], "seasonReward": cold_node["seasonReward"], "revision": saved_revision},
        "fixtureSha256Before": bundled_sha, "fixtureSha256After": bundled_after,
        "addedMissingRewards": true, "onlyTargetRewardsChanged": true,
        "staleRevisionRejectedWithoutWrite": true, "emptyDraftDidNotCreateUserLibrary": true,
        "coldReadDidNotRewrite": true,
    });
    if let Some(path) = std::env::var_os("SUPERPOE_STORY_REWARDS_EVIDENCE") {
        fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    println!(
        "PASS story rewards: act1/node_1 added then updated only rewards; season reward unchanged, stale revision rejected, cold read restored and fixture SHA-256 unchanged"
    );
}
