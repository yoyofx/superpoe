//! Device-local preference shared by the native foreground-game hotkeys.
use crate::library::{read_text, write_atomic};
use nsh_core::desktop::{Key, Shortcut};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

pub const READ: &str = "price.readGameHotkey";
pub const SAVE: &str = "price.saveGameHotkey";

const LEGACY_DEFAULT: Shortcut = Shortcut {
    ctrl: true,
    ..Shortcut::key(Key::Char('d'))
};
const DEFAULT: Shortcut = Shortcut {
    shift: true,
    ..Shortcut::key(Key::Char('q'))
};

#[derive(Clone)]
pub struct Settings {
    path: PathBuf,
    pub shortcut: Shortcut,
    pub enabled: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Preference {
    #[serde(default)]
    version: u8,
    accelerator: String,
    #[serde(default)]
    enabled: bool,
}

pub fn parse(accelerator: &str) -> Result<Shortcut, String> {
    let invalid = "hotkey-invalid";
    if accelerator.len() > 64 {
        return Err(invalid.into());
    }
    let shortcut = Shortcut::parse(accelerator, cfg!(target_os = "macos")).map_err(|_| invalid)?;
    // The trigger must not intercept the copy chord the host sends to the game.
    let copy = shortcut.key == Key::Char('c')
        && !shortcut.alt
        && !shortcut.shift
        && ((shortcut.ctrl && !shortcut.meta)
            || (cfg!(target_os = "macos") && shortcut.meta && !shortcut.ctrl));
    if copy
        || (cfg!(target_os = "macos") && matches!(shortcut.key, Key::F(21..=24) | Key::PrintScreen))
    {
        return Err(invalid.into());
    }
    Ok(shortcut)
}

pub fn label(shortcut: Shortcut) -> String {
    let key = match shortcut.key {
        Key::Insert => "Insert".into(),
        Key::PageUp => "PageUp".into(),
        Key::PageDown => "PageDown".into(),
        key => key.label(),
    };
    [
        (shortcut.ctrl, "Ctrl"),
        (shortcut.alt, "Alt"),
        (shortcut.shift, "Shift"),
        (
            shortcut.meta,
            if cfg!(target_os = "macos") {
                "Cmd"
            } else {
                "Win"
            },
        ),
        (true, key.as_str()),
    ]
    .into_iter()
    .filter_map(|(on, part)| on.then_some(part))
    .collect::<Vec<_>>()
    .join("+")
}

#[cfg(target_os = "macos")]
pub fn proposed(value: &Value) -> Result<Shortcut, String> {
    parse(value.as_str().ok_or("hotkey-invalid")?)
}

impl Settings {
    pub fn open(root: &Path) -> Self {
        let path = root.join("price-hotkey.v1.json");
        let (shortcut, enabled) = read_text(&path, 4096)
            .ok()
            .and_then(|text| serde_json::from_str::<Preference>(&text).ok())
            .and_then(|preference| {
                let mut shortcut = parse(&preference.accelerator).ok()?;
                if preference.version == 0 && shortcut == LEGACY_DEFAULT {
                    shortcut = DEFAULT;
                }
                Some((shortcut, preference.enabled))
            })
            .unwrap_or((DEFAULT, false));
        Self {
            path,
            shortcut,
            enabled,
        }
    }

    pub fn snapshot(&self, status: &str) -> Value {
        json!({"accelerator": label(self.shortcut), "status": status})
    }

    #[cfg(target_os = "macos")]
    pub fn save(&mut self, shortcut: Shortcut) -> Result<Value, String> {
        self.persist(shortcut, self.enabled)?;
        Ok(json!(label(shortcut)))
    }

    pub fn persist(&mut self, shortcut: Shortcut, enabled: bool) -> Result<(), String> {
        if self.shortcut != shortcut || self.enabled != enabled {
            let data = serde_json::to_vec(&Preference {
                version: 1,
                accelerator: label(shortcut),
                enabled,
            })
            .map_err(|_| "hotkey-storage")?;
            write_atomic(&self.path, &data).map_err(|error| {
                log::warn!("Could not save game price hotkey: {error}");
                "hotkey-storage"
            })?;
            self.shortcut = shortcut;
            self.enabled = enabled;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepted_bindings_round_trip_and_do_not_intercept_copy() {
        for chord in [
            "Ctrl+D",
            "Ctrl+Shift+F10",
            "F9",
            "Ctrl+Alt+PageUp",
            "Ctrl+Insert",
            #[cfg(windows)]
            "Ctrl+PrintScreen",
            "Shift+/",
        ] {
            let shortcut = parse(chord).unwrap();
            assert_eq!(parse(&label(shortcut)).unwrap(), shortcut);
        }
        for chord in [
            "Ctrl+C",
            "Ctrl",
            "Ctrl+Ctrl+F9",
            #[cfg(target_os = "macos")]
            "Ctrl+PrintScreen",
            "Ctrl+D Ctrl+E",
            "Ctrl+\u{00e9}",
        ] {
            assert!(parse(chord).is_err(), "accepted {chord}");
        }
        #[cfg(target_os = "macos")]
        assert!(parse("Cmd+C").is_err());
    }

    #[test]
    fn upgrades_only_the_legacy_default_and_keeps_explicit_ctrl_d() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("price-hotkey.v1.json");
        std::fs::write(path, r#"{"accelerator":"Ctrl+D","enabled":true}"#).unwrap();
        let mut settings = Settings::open(root.path());
        assert!(settings.enabled);
        assert_eq!(label(settings.shortcut), "Shift+Q");
        settings.persist(parse("Ctrl+D").unwrap(), true).unwrap();
        assert_eq!(label(Settings::open(root.path()).shortcut), "Ctrl+D");
    }

    #[test]
    fn legacy_and_invalid_preferences_never_opt_in() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("price-hotkey.v1.json");
        let legacy = r#"{"accelerator":"Ctrl+Shift+F9"}"#;
        std::fs::write(&path, legacy).unwrap();
        let mut settings = Settings::open(root.path());
        let chord = parse("Ctrl+Shift+F9").unwrap();
        assert_eq!(settings.shortcut, chord);
        assert!(!settings.enabled);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), legacy);
        settings.persist(chord, true).unwrap();
        assert!(Settings::open(root.path()).enabled);
        settings.persist(chord, false).unwrap();
        let disabled = Settings::open(root.path());
        assert!(!disabled.enabled);
        assert_eq!(disabled.shortcut, chord);
        for invalid in [
            r#"{"accelerator":"Ctrl+C","enabled":true}"#,
            r#"{"accelerator":"F8","enabled":1}"#,
            "{",
        ] {
            std::fs::write(&path, invalid).unwrap();
            let loaded = Settings::open(root.path());
            assert!(!loaded.enabled);
            assert_eq!(loaded.shortcut, DEFAULT);
        }
    }

    #[test]
    fn preference_is_device_local_and_changes_only_on_success() {
        let root = tempfile::tempdir().unwrap();
        let mut settings = Settings::open(root.path());
        assert_eq!(settings.shortcut, DEFAULT);
        assert!(!settings.path.exists());
        let chord = parse("Ctrl+Shift+F10").unwrap();
        std::fs::create_dir(&settings.path).unwrap();
        assert!(settings.persist(chord, true).is_err());
        assert!(!settings.enabled);
        assert_eq!(settings.shortcut, DEFAULT);
        std::fs::remove_dir(&settings.path).unwrap();
        settings.persist(chord, true).unwrap();
        assert_eq!(Settings::open(root.path()).shortcut, chord);
        assert!(!root.path().join("build-library.v1.json").exists());
    }
}
