use crate::{
    bind,
    library::{self, Profile},
    preferences, reference_sites, required_string,
};
use nsh_engine::HostChannel;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

const MAX_BACKUP_BYTES: u64 = 100_000_000;
const EXTENSION: &str = "spoe-backup";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Restore {
    builds: Vec<Value>,
    settings: preferences::Patch,
    reference_sites: Option<Vec<reference_sites::Site>>,
    #[cfg(feature = "market")]
    equipment_library: Option<crate::market_favorites::EquipmentRestore>,
    #[cfg(not(feature = "market"))]
    equipment_library: Option<Value>,
    #[cfg(feature = "market")]
    market_monitoring: Option<crate::live_targets::LiveRestore>,
    #[cfg(not(feature = "market"))]
    market_monitoring: Option<Value>,
    #[cfg(feature = "market")]
    market_searches: Option<crate::market_search::SearchBackup>,
    #[cfg(not(feature = "market"))]
    market_searches: Option<Value>,
}

fn snapshot(
    profile: &Profile,
    #[cfg(feature = "market")] equipment: &crate::market_favorites::EquipmentRepository,
    #[cfg(feature = "market")] live_targets: &crate::live_targets::LiveTargetStore,
    #[cfg(feature = "market")] searches: &crate::market_search::SearchStore,
) -> Result<Value, String> {
    #[cfg(feature = "market")]
    let _guard = equipment.writer.lock().map_err(|error| error.to_string())?;
    #[cfg(feature = "market")]
    let _search_guard = searches.writer.lock().map_err(|error| error.to_string())?;
    let state = profile.read()?;
    #[cfg(feature = "market")]
    let equipment_library = json!(equipment.backup(&state)?);
    #[cfg(not(feature = "market"))]
    let equipment_library = Value::Null;
    #[cfg(feature = "market")]
    let market_monitoring = json!(live_targets.backup(&state)?);
    #[cfg(not(feature = "market"))]
    let market_monitoring = Value::Null;
    #[cfg(feature = "market")]
    let market_searches = json!(searches.backup(&state)?);
    #[cfg(not(feature = "market"))]
    let market_searches = Value::Null;
    Ok(
        json!({"builds": state.builds, "settings": preferences::read(profile, &state)?,
        "referenceSites": reference_sites::read(profile, &state)?, "equipmentLibrary": equipment_library,
        "marketMonitoring": market_monitoring, "marketSearches": market_searches }),
    )
}

fn restore(
    args: Value,
    profile: &Profile,
    #[cfg(feature = "market")] equipment: &crate::market_favorites::EquipmentRepository,
    #[cfg(feature = "market")] live_targets: &crate::live_targets::LiveTargetStore,
    #[cfg(feature = "market")] searches: &crate::market_search::SearchStore,
) -> Result<Value, String> {
    let restore: Restore = serde_json::from_value(args).map_err(|_| "Invalid backup profile")?;
    #[cfg(not(feature = "market"))]
    if restore.market_monitoring.is_some() {
        return Err("This preview does not support Live restore".into());
    }
    #[cfg(not(feature = "market"))]
    if restore.equipment_library.is_some() {
        return Err("This preview does not support equipment restore".into());
    }
    #[cfg(not(feature = "market"))]
    if restore.market_searches.is_some() {
        return Err("This preview does not support marketplace search restore".into());
    }
    #[cfg(feature = "market")]
    let live_backup = restore
        .market_monitoring
        .map(crate::live_targets::LiveRestore::prepare)
        .transpose()?;
    #[cfg(feature = "market")]
    let incoming = restore
        .equipment_library
        .map(|backup| equipment.prepare_restore(backup))
        .transpose()?;
    #[cfg(feature = "market")]
    let search_backup = restore
        .market_searches
        .map(crate::market_search::SearchBackup::into_parts)
        .transpose()?
        .unwrap_or_default();
    #[cfg(feature = "market")]
    let _guard = equipment.writer.lock().map_err(|error| error.to_string())?;
    #[cfg(feature = "market")]
    let _search_guard = searches.writer.lock().map_err(|error| error.to_string())?;
    profile.update(|state| {
        let added = state.merge_builds(restore.builds)?;
        restore.settings.apply(profile, state)?;
        if let Some(sites) = restore.reference_sites {
            reference_sites::merge(profile, state, sites)?;
        }
        #[cfg(feature = "market")]
        let equipment_result = {
            let mut incoming = incoming.unwrap_or_default();
            let count = incoming.favorites.len();
            let custom_count = incoming.custom.len();
            let build_count = incoming.build_equipment.len();
            let (added, market_folders) = equipment.merge_backup(state, &mut incoming)?;
            let (added_searches, kept_searches) = searches.merge_imported(state, search_backup.snapshots)?;
            let (added_collection_searches, kept_collection_searches, added_search_folders, skipped_search_folders) =
                searches.merge_collections(state, search_backup.collections, search_backup.groupings)?;
            let electron_searches = searches.merge_electron(state, incoming.electron_searches)?;
            let folders = crate::local_equipment::merge_folders(&mut state.custom_folders, incoming.custom_folders)?;
            let (added_custom, reset_memberships) = crate::local_equipment::merge_custom_equipment(
                state, incoming.custom, incoming.custom_equipment_tags, incoming.custom_equipment_notes, incoming.archived_custom_equipment,
            )?;
            let build_folders = crate::local_equipment::merge_folders(&mut state.build_folders, incoming.build_folders)?;
            let (added_build_equipment, reset_build_memberships) = crate::local_equipment::merge_build_equipment(state, incoming.build_equipment, incoming.build_equipment_tags, incoming.build_equipment_notes, incoming.archived_build_equipment)?;
            json!({ "addedEquipment": added, "keptEquipment": count - added,
                "addedMarketFolders": market_folders.added, "keptMarketFolders": market_folders.kept,
                "addedMarketSearches": added_searches + added_collection_searches + electron_searches.added,
                "keptMarketSearches": kept_searches + kept_collection_searches + electron_searches.kept,
                "skippedMarketSearches": electron_searches.skipped,
                "addedMarketSearchFolders": added_search_folders + electron_searches.added_folders,
                "skippedMarketSearchFolders": skipped_search_folders + electron_searches.skipped_folders,
                "addedBuildEquipment": added_build_equipment, "keptBuildEquipment": build_count - added_build_equipment,
                "addedBuildFolders": build_folders.added, "keptBuildFolders": build_folders.kept,
                "skippedBuildFolders": build_folders.skipped + incoming.skipped_build_folders,
                "resetBuildFolderMemberships": reset_build_memberships,
                "addedCustomEquipment": added_custom, "keptCustomEquipment": custom_count - added_custom,
                "addedCustomFolders": folders.added, "keptCustomFolders": folders.kept,
                "skippedCustomFolders": folders.skipped + incoming.skipped_custom_folders,
                "resetCustomFolderMemberships": reset_memberships,
                "skippedEquipment": incoming.skipped, "omittedEquipmentMetadata": incoming.omitted_metadata })
        };
        #[cfg(not(feature = "market"))]
        let equipment_result = json!({ "addedBuildEquipment": 0, "keptBuildEquipment": 0, "addedEquipment": 0, "keptEquipment": 0, "addedCustomEquipment": 0,
            "addedMarketFolders": 0, "keptMarketFolders": 0,
            "addedMarketSearches": 0, "keptMarketSearches": 0, "skippedMarketSearches": 0,
            "addedMarketSearchFolders": 0, "skippedMarketSearchFolders": 0,
            "keptCustomEquipment": 0, "addedBuildFolders": 0, "keptBuildFolders": 0, "skippedBuildFolders": 0,
            "resetBuildFolderMemberships": 0, "addedCustomFolders": 0, "keptCustomFolders": 0, "skippedCustomFolders": 0,
            "resetCustomFolderMemberships": 0, "skippedEquipment": 0, "omittedEquipmentMetadata": false });
        #[cfg(feature = "market")]
        let (added_targets, kept_targets, skipped_targets) = match live_backup {
            Some((backup, skipped)) => {
                let (added, kept) = live_targets.merge(state, searches, backup)?;
                (added, kept, skipped)
            }
            None => (0, 0, 0),
        };
        #[cfg(not(feature = "market"))]
        let (added_targets, kept_targets, skipped_targets) = (0, 0, 0);
        let mut result = equipment_result;
        result["addedBuilds"] = json!(added);
        result["addedLiveTargets"] = json!(added_targets);
        result["keptLiveTargets"] = json!(kept_targets);
        result["skippedLiveTargets"] = json!(skipped_targets);
        Ok(result)
    })
}

pub fn bind_backup(
    host: &HostChannel,
    profile: Arc<Profile>,
    dialog: Arc<Mutex<()>>,
    #[cfg(feature = "market")] equipment: Arc<crate::market_favorites::EquipmentRepository>,
    #[cfg(feature = "market")] live_targets: Arc<crate::live_targets::LiveTargetStore>,
    #[cfg(feature = "market")] searches: Arc<crate::market_search::SearchStore>,
) {
    let reader = profile.clone();
    #[cfg(feature = "market")]
    let copy_equipment = equipment.clone();
    #[cfg(feature = "market")]
    let copy_live_targets = live_targets.clone();
    #[cfg(feature = "market")]
    let copy_searches = searches.clone();
    bind(host, "backup.snapshot", move |_| {
        snapshot(
            &reader,
            #[cfg(feature = "market")]
            &copy_equipment,
            #[cfg(feature = "market")]
            &copy_live_targets,
            #[cfg(feature = "market")]
            &copy_searches,
        )
    });
    bind(host, "backup.restore", move |args| {
        restore(
            args,
            &profile,
            #[cfg(feature = "market")]
            &equipment,
            #[cfg(feature = "market")]
            &live_targets,
            #[cfg(feature = "market")]
            &searches,
        )
    });
    let picker = dialog.clone();
    bind(host, "backup.pick", move |_| {
        let _guard = picker.lock().map_err(|error| error.to_string())?;
        let Some(path) = rfd::FileDialog::new()
            .add_filter("SuperPoE Backup", &[EXTENSION])
            .pick_file()
        else {
            return Ok(Value::Null);
        };
        Ok(Value::String(library::read_text(&path, MAX_BACKUP_BYTES)?))
    });
    bind(host, "backup.export", move |args| {
        let content = required_string(&args, "content", MAX_BACKUP_BYTES)?;
        let name = required_string(&args, "name", 100)?;
        let _guard = dialog.lock().map_err(|error| error.to_string())?;
        let Some(path) = rfd::FileDialog::new()
            .add_filter("SuperPoE Backup", &[EXTENSION])
            .set_file_name(name)
            .save_file()
        else {
            return Ok(Value::Bool(false));
        };
        if !path
            .extension()
            .is_some_and(|value| value.eq_ignore_ascii_case(EXTENSION))
        {
            return Err("Save the backup with the .spoe-backup extension".into());
        }
        library::write_atomic(&path, content.as_bytes()).map_err(|error| error.to_string())?;
        Ok(Value::Bool(true))
    });
}

#[cfg(all(test, feature = "market"))]
mod tests {
    use super::*;
    use crate::{
        live_targets::LiveTargetStore, market_favorites::EquipmentRepository, market_realm::Realm,
        market_search::SearchStore,
    };
    use std::{fs, path::Path};

    struct BackupProfile {
        profile: Arc<Profile>,
        equipment: EquipmentRepository,
        live_targets: LiveTargetStore,
        searches: SearchStore,
    }

    impl BackupProfile {
        fn open(root: &Path) -> Self {
            let profile = Arc::new(Profile::new(root));
            Self {
                equipment: EquipmentRepository::new(
                    root.join("equipment-library"),
                    profile.clone(),
                    root.into(),
                    Arc::new(Mutex::new(None)),
                ),
                live_targets: LiveTargetStore::new(profile.clone(), root.join("live-targets")),
                searches: SearchStore::with_profile(root.join("market-searches"), profile.clone()),
                profile,
            }
        }

        fn snapshot(&self) -> Value {
            snapshot(
                &self.profile,
                &self.equipment,
                &self.live_targets,
                &self.searches,
            )
            .unwrap()
        }

        fn restore(&self, args: Value) -> Value {
            restore(
                args,
                &self.profile,
                &self.equipment,
                &self.live_targets,
                &self.searches,
            )
            .unwrap()
        }
    }

    fn search(realm: Realm, name: &str) -> Value {
        json!({ "schemaVersion": 1, "realm": realm, "league": "Fixture + 赛季", "id": "shared-id",
            "body": { "query": { "name": name }, "sort": { "price": "asc" } } })
    }

    fn search_backup(snapshots: Value) -> Value {
        json!({ "format": "superpoe-nsh-market-searches", "schemaVersion": 1, "snapshots": snapshots })
    }

    #[test]
    fn multi_live_target_backup_round_trips_intent_and_keeps_legacy_realm_priority() {
        let root = tempfile::tempdir().unwrap();
        let profile = BackupProfile::open(root.path());
        let target = |realm, name| json!({ "realm": realm, "league": "Fixture", "body": { "query": { "name": name } } });
        let old = target(Realm::Cn, "local");
        let mut next = target(Realm::Cn, "other");
        next["priority"] = json!("high");
        let global = target(Realm::Global, "other");
        let backup = |version, targets| {
            json!({"builds": [], "settings": {}, "marketMonitoring": {
                "format": "superpoe-nsh-live-targets", "schemaVersion": version, "targets": targets
            }})
        };
        profile.restore(backup(1, json!([old])));
        let v2 = backup(2, json!([old, next, global]));
        profile.restore(v2.clone());
        let reopened = BackupProfile::open(root.path());
        assert_eq!(
            reopened.snapshot()["marketMonitoring"],
            v2["marketMonitoring"]
        );
        reopened.restore(backup(1, json!([target(Realm::Cn, "older backup")])));
        reopened.restore(v2.clone());
        let mut conflict = next.clone();
        conflict["priority"] = json!("low");
        let restored = reopened.restore(backup(2, json!([conflict])));
        assert_eq!(restored["keptLiveTargets"], 1);
        assert_eq!(restored["addedLiveTargets"], 0);
        let invalid = backup(2, json!([next, conflict]));
        assert!(
            restore(
                invalid,
                &reopened.profile,
                &reopened.equipment,
                &reopened.live_targets,
                &reopened.searches
            )
            .is_err()
        );
        assert_eq!(
            reopened.snapshot()["marketMonitoring"],
            v2["marketMonitoring"]
        );
    }

    #[test]
    fn completed_live_targets_and_their_successor_round_trip_with_local_conflicts_preserved() {
        let root = tempfile::tempdir().unwrap();
        let backup = |version, targets| {
            json!({"builds": [], "settings": {}, "marketMonitoring": {
                "format": "superpoe-nsh-live-targets", "schemaVersion": version, "targets": targets,
            }})
        };
        let original =
            json!({"realm":"global", "league":"Fixture", "body":{"query":{"name":"Legacy"}}});
        let mut completed = original.clone();
        completed["completed"] = json!(true);
        let mut second_completion = completed.clone();
        second_completion["id"] = json!("a".repeat(64));
        let mut successor = original.clone();
        successor["id"] = json!("b".repeat(64));
        successor["priority"] = json!("high");
        let v3 = backup(3, json!([completed, second_completion, successor]));
        let profile = BackupProfile::open(root.path());
        assert_eq!(profile.restore(v3.clone())["addedLiveTargets"], 3);

        let reopened = BackupProfile::open(root.path());
        assert_eq!(
            reopened.snapshot()["marketMonitoring"],
            v3["marketMonitoring"]
        );
        let path = root.path().join("build-library.v1.json");
        let bytes = fs::read(&path).unwrap();
        assert_eq!(reopened.restore(v3)["keptLiveTargets"], 3);
        assert_eq!(
            reopened.restore(backup(2, json!([original])))["keptLiveTargets"],
            1
        );
        let mut different_successor = successor.clone();
        different_successor["id"] = json!("c".repeat(64));
        assert_eq!(
            reopened.restore(backup(3, json!([different_successor])))["keptLiveTargets"],
            1
        );

        let mut bad_id = completed.clone();
        bad_id["id"] = json!("../wrong-id");
        for invalid in [
            backup(2, json!([completed])),
            backup(3, json!([bad_id])),
            backup(3, json!([successor, different_successor])),
        ] {
            assert!(
                restore(
                    invalid,
                    &reopened.profile,
                    &reopened.equipment,
                    &reopened.live_targets,
                    &reopened.searches
                )
                .is_err()
            );
        }
        assert_eq!(fs::read(path).unwrap(), bytes);
    }

    #[test]
    fn live_sync_backup_round_trips_the_source_and_the_original_history_league() {
        let root = tempfile::tempdir().unwrap();
        let original = BackupProfile::open(root.path());
        let realm = Realm::Global;
        let saved: crate::market_search::SavedSearch =
            serde_json::from_value(search(realm, "Original")).unwrap();
        original.searches.save(&saved, realm).unwrap();
        let id = original
            .live_targets
            .create(realm, saved.clone())
            .unwrap()
            .id();
        let next = serde_json::from_value(
            json!({"schemaVersion":1,"realm":realm,"league":"Later League","id":"new-code",
            "body":{"query":{"name":"Updated"}}}),
        )
        .unwrap();
        let selected =
            json!({"realm":realm,"league":saved.league,"id":saved.id,"revision":saved.revision()});
        original
            .searches
            .save_current_page(
                realm,
                "Later League",
                "new-code",
                Some(&next),
                Some(&selected),
            )
            .unwrap();
        let target = original.live_targets.read(realm).unwrap().remove(0);
        let sources = original.searches.read_collection(realm).unwrap();
        let offer = target.source_status(Some(&sources));
        original
            .live_targets
            .commit_sync(
                &original.searches,
                realm,
                &id,
                offer["revision"].as_str().unwrap(),
            )
            .unwrap();
        let backup = original.snapshot();
        assert_eq!(backup["marketMonitoring"]["schemaVersion"], 4);

        let orphan_root = tempfile::tempdir().unwrap();
        let orphan = BackupProfile::open(orphan_root.path());
        let mut target_only = backup.clone();
        target_only["marketSearches"] = Value::Null;
        assert_eq!(orphan.restore(target_only)["addedLiveTargets"], 1);
        let source = original.searches.read(realm).unwrap();
        orphan.searches.save(&source, realm).unwrap();
        let retained = orphan.live_targets.read(realm).unwrap().remove(0);
        assert_eq!(retained.id(), id);
        assert_eq!(retained.source_status(Some(&[source]))["status"], "missing");

        let new_root = tempfile::tempdir().unwrap();
        let restored = BackupProfile::open(new_root.path());
        assert_eq!(restored.restore(backup.clone())["addedLiveTargets"], 1);
        let cold = BackupProfile::open(new_root.path());
        assert_eq!(
            cold.snapshot()["marketMonitoring"],
            backup["marketMonitoring"]
        );
        let target = cold.live_targets.read(realm).unwrap().remove(0);
        assert_eq!(target.id(), id);
        assert_eq!(target.history_league(), saved.league);
        assert_eq!(target.league, "Later League");
        let source = cold.searches.read(realm).unwrap();
        let request = json!({"realm":realm,"league":source.league,"id":source.id,"revision":source.revision()});
        cold.searches
            .save_current_page(realm, "Only Code League", "code-only", None, Some(&request))
            .unwrap();
        let source = cold.searches.read(realm).unwrap();
        let path = new_root.path().join("build-library.v1.json");
        let before = fs::read(&path).unwrap();
        let linked = cold.live_targets.read(realm).unwrap().remove(0);
        assert_eq!(linked.source_status(Some(&[source]))["status"], "code-only");
        assert!(
            cold.live_targets
                .commit_sync(
                    &cold.searches,
                    realm,
                    &id,
                    offer["revision"].as_str().unwrap()
                )
                .is_err()
        );
        assert_eq!(fs::read(path).unwrap(), before);
    }

    #[test]
    fn deleting_the_last_legacy_live_target_excludes_it_from_backup_and_reserves_its_id() {
        let root = tempfile::tempdir().unwrap();
        let profile = BackupProfile::open(root.path());
        let legacy = SearchStore::new(root.path().join("live-targets"));
        let realm = Realm::Global;
        let saved = serde_json::from_value(search(realm, "Legacy target")).unwrap();
        legacy.save(&saved, realm).unwrap();
        let other = serde_json::from_value(search(Realm::Cn, "Other realm")).unwrap();
        legacy.save(&other, Realm::Cn).unwrap();
        let china_id = profile.live_targets.read(Realm::Cn).unwrap()[0].id();
        let id = profile.live_targets.read(realm).unwrap()[0].id();
        let legacy_file = root.path().join("live-targets/global.json");
        let legacy_bytes = fs::read(&legacy_file).unwrap();
        let snapshot = profile.snapshot()["marketMonitoring"].clone();
        assert_eq!(snapshot["targets"].as_array().unwrap().len(), 2);

        profile.live_targets.delete(realm, &id).unwrap();
        let cold = BackupProfile::open(root.path());
        assert!(cold.live_targets.read(realm).unwrap().is_empty());
        assert_eq!(cold.live_targets.read(Realm::Cn).unwrap()[0].id(), china_id);
        let path = root.path().join("build-library.v1.json");
        let deleted = fs::read(&path).unwrap();
        cold.live_targets.delete(realm, &id).unwrap();
        assert_eq!(
            cold.snapshot()["marketMonitoring"]["targets"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            cold.restore(json!({"builds":[], "settings":{}, "marketMonitoring": snapshot}))["addedLiveTargets"],
            0
        );
        assert_eq!(fs::read(&path).unwrap(), deleted);

        let next = cold.live_targets.create(realm, saved).unwrap();
        assert_ne!(next.id(), id);
        assert!(!next.completed);
        assert_eq!(cold.snapshot()["marketMonitoring"]["schemaVersion"], 4);
        assert_eq!(fs::read(legacy_file).unwrap(), legacy_bytes);
    }

    #[test]
    fn electron_live_restore_is_atomic_when_combined_targets_exceed_the_realm_limit() {
        let root = tempfile::tempdir().unwrap();
        let profile = BackupProfile::open(root.path());
        profile.restore(json!({"builds": [], "settings": {}, "marketMonitoring": {
            "format": "superpoe-nsh-live-targets", "schemaVersion": 1,
            "targets": [{ "realm": "cn", "league": "Fixture", "body": { "query": { "name": "local" } } }]
        }}));
        let path = root.path().join("build-library.v1.json");
        let original = fs::read(&path).unwrap();
        let incoming = (0..32)
            .map(|i| {
                json!({ "search": { "realm": "cn", "leagueId": "Fixture", "searchCode": format!("query-{i}"),
                    "canonicalUrl": format!("https://poe.game.qq.com/trade2/search/poe2/Fixture/query-{i}"),
                    "captureSource": "official-page", "querySnapshot": {
                        "source": "official-page", "capturedAt": "2026-12-07T00:00:00Z",
                        "body": { "query": { "name": format!("incoming-{i}") } }
                    } } })
            })
            .collect::<Vec<_>>();
        let result = restore(
            json!({ "builds": [], "settings": { "language": "en" }, "marketMonitoring": {
                "schemaVersion": 2, "purchaseTargets": incoming
            }}),
            &profile.profile,
            &profile.equipment,
            &profile.live_targets,
            &profile.searches,
        );
        assert_eq!(
            result.unwrap_err(),
            "Too many saved Live targets in this realm"
        );
        assert_eq!(fs::read(path).unwrap(), original);
    }

    #[test]
    fn dual_realm_search_backup_round_trips_through_a_cold_profile() {
        let root = tempfile::tempdir().unwrap();
        let source = BackupProfile::open(&root.path().join("source"));
        let cn = search(Realm::Cn, "China manual");
        let global = search(Realm::Global, "Global imported");
        source
            .searches
            .save(&serde_json::from_value(cn.clone()).unwrap(), Realm::Cn)
            .unwrap();
        source.restore(json!({ "builds": [], "settings": { "language": "en" },
            "marketSearches": search_backup(json!({ "global": global })) }));
        let exported = source.snapshot();
        assert_eq!(
            exported["marketSearches"],
            search_backup(json!({ "cn": cn, "global": global }))
        );

        let target = root.path().join("target");
        let result = BackupProfile::open(&target).restore(exported.clone());
        assert_eq!(result["addedMarketSearches"], 2);
        assert_eq!(result["keptMarketSearches"], 0);
        let reopened = BackupProfile::open(&target);
        for (realm, expected) in [(Realm::Cn, cn), (Realm::Global, global)] {
            assert_eq!(json!(reopened.searches.read(realm).unwrap()), expected);
        }
        assert_eq!(reopened.snapshot(), exported);
        assert!(reopened.profile.read().unwrap().live_targets.is_empty());
    }

    #[test]
    fn multi_search_backup_preserves_local_conflicts_and_imports_other_searches() {
        let root = tempfile::tempdir().unwrap();
        let source = BackupProfile::open(&root.path().join("source"));
        let target_path = root.path().join("target");
        let target = BackupProfile::open(&target_path);
        let local = search(Realm::Cn, "Local search");
        target
            .searches
            .save(&serde_json::from_value(local.clone()).unwrap(), Realm::Cn)
            .unwrap();
        for realm in [Realm::Cn, Realm::Global] {
            let first = search(realm, "First search");
            let mut second = search(realm, "Second search");
            second["id"] = json!("second-id");
            for entry in [first, second] {
                source
                    .searches
                    .save(&serde_json::from_value(entry).unwrap(), realm)
                    .unwrap();
            }
        }
        let backup = source.snapshot();
        let segment = &backup["marketSearches"];
        assert_eq!(segment["schemaVersion"], 2);
        let result = target.restore(backup.clone());
        assert_eq!(result["addedMarketSearches"], 3);
        assert_eq!(result["keptMarketSearches"], 1);

        let target = BackupProfile::open(&target_path);
        let restored = target.snapshot();
        let collections = &restored["marketSearches"]["collections"];
        assert_eq!(
            collections["cn"],
            json!([local, segment["collections"]["cn"][0]])
        );
        assert_eq!(collections["global"], segment["collections"]["global"]);
        let other = json!({ "realm": "global", "league": "Fixture + 赛季", "id": "second-id" });
        assert!(target.searches.select(Realm::Cn, &other).is_err());
        assert_eq!(
            json!(target.searches.select(Realm::Global, &other).unwrap()),
            collections["global"][0]
        );
        let profile = target_path.join("build-library.v1.json");
        let before = fs::read(&profile).unwrap();
        let repeated = target.restore(backup.clone());
        assert_eq!(repeated["addedMarketSearches"], 0);
        assert_eq!(repeated["keptMarketSearches"], 4);
        let mut invalid = backup;
        invalid["marketSearches"]["collections"]["global"][0]["realm"] = json!("cn");
        assert!(
            restore(
                invalid,
                &target.profile,
                &target.equipment,
                &target.live_targets,
                &target.searches
            )
            .is_err()
        );
        assert_eq!(fs::read(profile).unwrap(), before);
    }

    #[test]
    fn electron_search_restore_rolls_back_both_realms_if_a_collection_is_full() {
        let root = tempfile::tempdir().unwrap();
        let profile = BackupProfile::open(root.path());
        profile.restore(json!({"builds": [], "settings": {}, "marketSearches":
            search_backup(json!({ "global": search(Realm::Global, "Local search") }))}));
        let path = root.path().join("build-library.v1.json");
        let before = fs::read(&path).unwrap();
        let saved = |realm: Realm, number| {
            let id = format!("electron-{number}");
            json!({"realm": realm, "leagueId": "Fixture", "searchCode": id,
                "canonicalUrl": format!("https://{}/trade2/search/poe2/Fixture/{id}", realm.host()),
                "captureSource": "official-page", "validity": "valid", "folderId": "migration",
                "querySnapshot": {"source": "official-page", "capturedAt": "2026-12-07T00:00:00Z",
                    "body": {"query": {"name": id}}}})
        };
        let incoming: Vec<_> = std::iter::once(saved(Realm::Cn, 0))
            .chain((0..32).map(|number| saved(Realm::Global, number)))
            .collect();
        let result = restore(
            json!({"builds": [], "settings": {"language": "en"}, "equipmentLibrary": {
                "schemaVersion": 3, "entries": [], "searches": incoming,
                "folders": [{"id": "migration", "scope": "searches", "name": "Migration", "sortOrder": 0}]
            }}),
            &profile.profile,
            &profile.equipment,
            &profile.live_targets,
            &profile.searches,
        );
        assert_eq!(
            result.unwrap_err(),
            "The saved marketplace search collection exceeds the realm limit"
        );
        assert_eq!(fs::read(path).unwrap(), before);
        assert!(profile.searches.read(Realm::Cn).is_err());
    }

    #[test]
    fn grouped_search_restore_keeps_local_searches_and_rejects_invalid_trees_atomically() {
        let root = tempfile::tempdir().unwrap();
        let target = BackupProfile::open(root.path());
        let local = search(Realm::Cn, "Local China search");
        target
            .searches
            .save(&serde_json::from_value(local.clone()).unwrap(), Realm::Cn)
            .unwrap();
        let cn_id = "a".repeat(32);
        let global_id = "b".repeat(32);
        let segment = json!({ "format": "superpoe-nsh-market-searches", "schemaVersion": 3,
            "collections": {"cn": [search(Realm::Cn, "Backup China search")], "global": []},
            "groupings": {
                "cn": { "folders": [{"id": cn_id, "name": "China"}],
                    "memberships": [{"league": "Fixture + 赛季", "searchId": "shared-id", "folderId": cn_id}] },
                "global": { "folders": [{"id": global_id, "name": "Empty Global folder"}], "memberships": [] }
            }
        });
        let args = |segment| json!({ "settings": {"language": "en"}, "builds": [], "marketSearches": segment });
        let profile = root.path().join("build-library.v1.json");
        let mut wrong_parent = segment.clone();
        wrong_parent["groupings"]["global"]["folders"][0]["parentId"] = json!(cn_id);
        let mut orphan_member = segment.clone();
        orphan_member["groupings"]["cn"]["memberships"][0]["searchId"] = json!("unknown");
        for invalid in [wrong_parent, orphan_member] {
            assert!(
                restore(
                    args(invalid),
                    &target.profile,
                    &target.equipment,
                    &target.live_targets,
                    &target.searches
                )
                .is_err()
            );
            assert!(!profile.exists());
        }
        let result = target.restore(args(segment.clone()));
        assert_eq!(result["addedMarketSearchFolders"], 2);
        assert_eq!(result["keptMarketSearches"], 1);
        let restored = target.snapshot();
        assert_eq!(
            restored["marketSearches"]["collections"]["cn"],
            json!([local])
        );
        assert_eq!(
            restored["marketSearches"]["groupings"]["cn"]["memberships"],
            json!([])
        );
        assert_eq!(
            restored["marketSearches"]["groupings"]["global"],
            segment["groupings"]["global"]
        );
        let before = fs::read(&profile).unwrap();
        assert_eq!(
            target.restore(args(segment))["skippedMarketSearchFolders"],
            2
        );
        assert_eq!(fs::read(profile).unwrap(), before);
    }

    #[test]
    fn legacy_and_conflicting_search_backups_preserve_local_snapshots() {
        let root = tempfile::tempdir().unwrap();
        let target = BackupProfile::open(root.path());
        let local_cn = search(Realm::Cn, "China local manual");
        let local_global = search(Realm::Global, "Global local imported");
        target
            .searches
            .save(
                &serde_json::from_value(local_cn.clone()).unwrap(),
                Realm::Cn,
            )
            .unwrap();
        target.restore(json!({ "builds": [], "settings": {},
            "marketSearches": search_backup(json!({ "global": local_global })) }));

        let legacy = target.restore(json!({ "builds": [], "settings": { "language": "en" },
            "equipmentLibrary": null, "marketMonitoring": null }));
        assert_eq!(legacy["addedMarketSearches"], 0);
        assert_eq!(legacy["keptMarketSearches"], 0);
        let before = target.snapshot();
        assert_eq!(before["settings"]["language"], "en");
        assert_eq!(
            before["marketSearches"],
            search_backup(json!({ "cn": local_cn, "global": local_global }))
        );
        let profile_path = root.path().join("build-library.v1.json");
        let manual_path = root.path().join("market-searches/cn.json");
        let files = [&profile_path, &manual_path].map(|path| {
            (
                fs::read(path).unwrap(),
                fs::metadata(path).unwrap().modified().unwrap(),
            )
        });

        let conflict = target.restore(json!({ "builds": [], "settings": {}, "marketSearches": search_backup(json!({
            "cn": search(Realm::Cn, "China incoming"), "global": search(Realm::Global, "Global incoming"),
        })) }));
        assert_eq!(conflict["addedMarketSearches"], 0);
        assert_eq!(conflict["keptMarketSearches"], 2);
        assert_eq!(BackupProfile::open(root.path()).snapshot(), before);
        for (path, (bytes, modified)) in [&profile_path, &manual_path].into_iter().zip(files) {
            assert_eq!(fs::read(path).unwrap(), bytes);
            assert_eq!(fs::metadata(path).unwrap().modified().unwrap(), modified);
        }
    }
}
