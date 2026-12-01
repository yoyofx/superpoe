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
    #[cfg(all(windows, feature = "market"))]
    equipment_library: Option<crate::market_favorites::EquipmentBackup>,
    #[cfg(not(all(windows, feature = "market")))]
    equipment_library: Option<Value>,
    #[cfg(all(windows, feature = "market"))]
    market_monitoring: Option<crate::live_targets::LiveBackup>,
    #[cfg(not(all(windows, feature = "market")))]
    market_monitoring: Option<Value>,
}

pub fn bind_backup(
    host: &HostChannel,
    profile: Arc<Profile>,
    dialog: Arc<Mutex<()>>,
    #[cfg(all(windows, feature = "market"))] equipment: Arc<
        crate::market_favorites::EquipmentRepository,
    >,
    #[cfg(all(windows, feature = "market"))] live_targets: Arc<
        crate::live_targets::LiveTargetStore,
    >,
) {
    let reader = profile.clone();
    #[cfg(all(windows, feature = "market"))]
    let copy_equipment = equipment.clone();
    #[cfg(all(windows, feature = "market"))]
    let copy_live_targets = live_targets.clone();
    bind(host, "backup.snapshot", move |_| {
        #[cfg(all(windows, feature = "market"))]
        let _guard = copy_equipment
            .writer
            .lock()
            .map_err(|error| error.to_string())?;
        let state = reader.read()?;
        #[cfg(all(windows, feature = "market"))]
        let equipment_library = json!(copy_equipment.backup(&state)?);
        #[cfg(not(all(windows, feature = "market")))]
        let equipment_library = Value::Null;
        #[cfg(all(windows, feature = "market"))]
        let market_monitoring = json!(copy_live_targets.backup(&state)?);
        #[cfg(not(all(windows, feature = "market")))]
        let market_monitoring = Value::Null;
        Ok(
            json!({"builds": state.builds, "settings": preferences::read(&reader, &state)?,
            "referenceSites": reference_sites::read(&reader, &state)?, "equipmentLibrary": equipment_library, "marketMonitoring": market_monitoring }),
        )
    });
    bind(host, "backup.restore", move |args| {
        let restore: Restore =
            serde_json::from_value(args).map_err(|_| "Invalid backup profile")?;
        #[cfg(not(all(windows, feature = "market")))]
        if restore.equipment_library.is_some() || restore.market_monitoring.is_some() {
            return Err("This preview does not support marketplace restore".into());
        }
        #[cfg(all(windows, feature = "market"))]
        if let Some(backup) = &restore.market_monitoring {
            backup.validate()?;
        }
        #[cfg(all(windows, feature = "market"))]
        let incoming = restore
            .equipment_library
            .map(|backup| equipment.validate_backup(backup))
            .transpose()?;
        #[cfg(all(windows, feature = "market"))]
        let _guard = equipment.writer.lock().map_err(|error| error.to_string())?;
        profile.update(|state| {
            let added = state.merge_builds(restore.builds)?;
            restore.settings.apply(&profile, state)?;
            if let Some(sites) = restore.reference_sites {
                reference_sites::merge(&profile, state, sites)?;
            }
            #[cfg(all(windows, feature = "market"))]
            let (added_equipment, kept_equipment) = match incoming {
                    Some(records) => {
                        let count = records.len();
                        let added = equipment.merge_backup(state, records)?;
                        (added, count - added)
                    }
                    None => (0, 0),
            };
            #[cfg(not(all(windows, feature = "market")))]
            let (added_equipment, kept_equipment) = (0, 0);
            #[cfg(all(windows, feature = "market"))]
            let (added_targets, kept_targets) = match restore.market_monitoring {
                Some(backup) => live_targets.merge(state, backup)?,
                None => (0, 0),
            };
            #[cfg(not(all(windows, feature = "market")))]
            let (added_targets, kept_targets) = (0, 0);
            Ok(json!({"addedBuilds": added, "addedEquipment": added_equipment, "keptEquipment": kept_equipment,
                "addedLiveTargets": added_targets, "keptLiveTargets": kept_targets}))
        })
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
