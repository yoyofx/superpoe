//! Device-local preference shared by the native foreground-game hotkeys.
use crate::library::{read_text, write_atomic};
use nsh_core::desktop::{Key, Shortcut};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

pub const READ: &str = "price.readGameHotkey";
pub const SAVE: &str = "price.saveGameHotkey";

const DEFAULT: Shortcut = Shortcut {
    ctrl: true,
    ..Shortcut::key(Key::Char('d'))
};

#[derive(Clone)]
pub struct Settings {
    path: PathBuf,
    pub shortcut: Shortcut,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Preference {
    accelerator: String,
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
    if copy || (cfg!(target_os = "macos") && matches!(shortcut.key, Key::F(21..=24))) {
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

pub fn proposed(value: &Value) -> Result<Shortcut, String> {
    parse(value.as_str().ok_or("hotkey-invalid")?)
}

impl Settings {
    pub fn open(root: &Path) -> Self {
        let path = root.join("price-hotkey.v1.json");
        let shortcut = read_text(&path, 4096)
            .ok()
            .and_then(|text| serde_json::from_str::<Preference>(&text).ok())
            .and_then(|preference| parse(&preference.accelerator).ok())
            .unwrap_or(DEFAULT);
        Self { path, shortcut }
    }

    pub fn snapshot(&self, status: &str) -> Value {
        json!({"accelerator": label(self.shortcut), "status": status})
    }

    pub fn save(&mut self, shortcut: Shortcut) -> Result<Value, String> {
        let accelerator = label(shortcut);
        if self.shortcut != shortcut {
            let data = serde_json::to_vec(&Preference {
                accelerator: accelerator.clone(),
            })
            .map_err(|_| "hotkey-storage")?;
            write_atomic(&self.path, &data).map_err(|error| {
                log::warn!("Could not save game price hotkey: {error}");
                "hotkey-storage"
            })?;
            self.shortcut = shortcut;
        }
        Ok(json!(accelerator))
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
            "Shift+/",
        ] {
            let shortcut = parse(chord).unwrap();
            assert_eq!(parse(&label(shortcut)).unwrap(), shortcut);
        }
        for chord in [
            "Ctrl+C",
            "Ctrl",
            "Ctrl+Ctrl+F9",
            "Ctrl+D Ctrl+E",
            "Ctrl+\u{00e9}",
        ] {
            assert!(parse(chord).is_err(), "accepted {chord}");
        }
        #[cfg(target_os = "macos")]
        assert!(parse("Cmd+C").is_err());
    }

    #[test]
    fn preference_is_device_local_and_changes_only_on_success() {
        let root = tempfile::tempdir().unwrap();
        let mut settings = Settings::open(root.path());
        assert_eq!(settings.shortcut, DEFAULT);
        assert!(!settings.path.exists());
        let chord = parse("Ctrl+Shift+F10").unwrap();
        std::fs::create_dir(&settings.path).unwrap();
        assert!(settings.save(chord).is_err());
        assert_eq!(settings.shortcut, DEFAULT);
        std::fs::remove_dir(&settings.path).unwrap();
        settings.save(chord).unwrap();
        assert_eq!(Settings::open(root.path()).shortcut, chord);
        assert!(!root.path().join("build-library.v1.json").exists());
    }
}
