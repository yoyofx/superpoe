use crate::{bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum SoundId {
    #[default]
    ChimeRise,
    DoubleBeep,
    Bell,
    Digital,
    Alert,
    Soft,
    Triple,
    LowPulse,
    Bright,
    Warble,
}

fn enabled() -> bool {
    true
}

// The original v1 file contained only schemaVersion and volume. Upgrade on explicit save.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    schema_version: u8,
    volume: u8,
    #[serde(default = "enabled")]
    overlay_enabled: bool,
    #[serde(default = "enabled")]
    sound_enabled: bool,
    #[serde(default)]
    do_not_disturb: bool,
    #[serde(default)]
    sound_id: SoundId,
}

fn validate(settings: Settings) -> Result<Value, String> {
    if settings.schema_version != 1 || settings.volume > 100 {
        return Err("Invalid Live alert settings".into());
    }
    serde_json::to_value(settings).map_err(|error| error.to_string())
}

fn read(path: &Path) -> Result<Value, String> {
    if !path.try_exists().map_err(|error| error.to_string())? {
        return validate(Settings {
            schema_version: 1,
            volume: 70,
            overlay_enabled: true,
            sound_enabled: true,
            do_not_disturb: false,
            sound_id: SoundId::default(),
        });
    }
    validate(
        serde_json::from_str(&library::read_text(path, 512)?)
            .map_err(|_| "Invalid Live alert settings")?,
    )
}

fn save(path: &Path, args: Value) -> Result<Value, String> {
    let settings =
        validate(serde_json::from_value(args).map_err(|_| "Invalid Live alert settings")?)?;
    let bytes = serde_json::to_vec(&settings).map_err(|error| error.to_string())?;
    if std::fs::read(path).ok().as_deref() != Some(&bytes) {
        library::write_atomic(path, &bytes).map_err(|error| error.to_string())?;
    }
    Ok(settings)
}

pub fn bind_settings(host: &HostChannel, path: PathBuf) {
    let reader = path.clone();
    bind(host, "market.alertSettings", move |_| read(&reader));
    bind(host, "market.setAlertSettings", move |args| {
        save(&path, args)
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn legacy_mute_is_preserved_without_rewriting_on_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sound.json");
        assert_eq!(read(&path).unwrap()["volume"], 70);
        assert!(!path.exists());
        let legacy = r#"{"schemaVersion":1,"volume":0}"#;
        std::fs::write(&path, legacy).unwrap();
        let mut prefs = read(&path).unwrap();
        assert_eq!(
            prefs,
            json!({"schemaVersion":1,"volume":0,"overlayEnabled":true,"soundEnabled":true,
            "soundId":"chime-rise","doNotDisturb":false})
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), legacy);
        prefs["soundId"] = json!("low-pulse");
        prefs["doNotDisturb"] = json!(true);
        save(&path, prefs.clone()).unwrap();
        assert_eq!(read(&path).unwrap(), prefs);
    }

    #[test]
    fn rejected_preferences_do_not_overwrite_the_last_valid_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sound.json");
        let original = save(
            &path,
            json!({"schemaVersion":1,"volume":37,"soundEnabled":false}),
        )
        .unwrap();
        for (key, value) in [
            ("volume", json!(101)),
            ("volume", json!(-1)),
            ("schemaVersion", json!(2)),
            ("soundId", json!("other")),
            ("overlayEnabled", json!(1)),
            ("extra", json!(true)),
        ] {
            let mut invalid = original.clone();
            invalid[key] = value;
            assert!(save(&path, invalid).is_err());
            assert_eq!(read(&path).unwrap(), original);
        }
    }
}
