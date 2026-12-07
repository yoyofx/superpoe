use crate::{
    bind,
    library::{Profile, ProfileState, read_text},
};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
pub enum Language {
    #[default]
    #[serde(rename = "zh-rCN")]
    SimplifiedChinese,
    #[serde(rename = "en")]
    English,
    #[serde(rename = "zh-rTW")]
    TraditionalChinese,
    #[serde(rename = "ko-KR")]
    Korean,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DefaultRealm {
    Cn,
    #[default]
    Global,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    pub language: Language,
    pub default_realm: DefaultRealm,
    pub confirm_unsaved_exit: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            language: Language::default(),
            default_realm: DefaultRealm::default(),
            confirm_unsaved_exit: true,
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Patch {
    pub language: Option<Language>,
    pub default_realm: Option<DefaultRealm>,
    pub confirm_unsaved_exit: Option<bool>,
}

impl Patch {
    pub fn apply(self, profile: &Profile, state: &mut ProfileState) -> Result<(), String> {
        if self.language.is_none()
            && self.default_realm.is_none()
            && self.confirm_unsaved_exit.is_none()
        {
            return Ok(());
        }
        let previous = read(profile, state)?;
        state.settings = Some(Preferences {
            language: self.language.unwrap_or(previous.language),
            default_realm: self.default_realm.unwrap_or(previous.default_realm),
            confirm_unsaved_exit: self
                .confirm_unsaved_exit
                .unwrap_or(previous.confirm_unsaved_exit),
        });
        Ok(())
    }
}

pub fn read(profile: &Profile, state: &ProfileState) -> Result<Preferences, String> {
    if let Some(settings) = state.settings {
        return Ok(settings);
    }
    let path = profile.root.join("settings.v1.json");
    let mut settings = Preferences::default();
    if path.try_exists().map_err(|error| error.to_string())? {
        let legacy: Value =
            serde_json::from_str(&read_text(&path, 4096)?).map_err(|error| error.to_string())?;
        if legacy["schemaVersion"] != 1 {
            return Err("Unsupported settings schema".into());
        }
        if let Ok(language) = serde_json::from_value(legacy["language"].clone()) {
            settings.language = language;
        }
    }
    Ok(settings)
}

pub fn bind_preferences(host: &HostChannel, profile: Arc<Profile>) {
    let reader = profile.clone();
    bind(host, "settings.read", move |_| {
        serde_json::to_value(read(&reader, &reader.read()?)?).map_err(|error| error.to_string())
    });
    bind(host, "settings.change", move |args| {
        let patch: Patch =
            serde_json::from_value(args).map_err(|_| "Invalid application settings")?;
        profile.update(|state| {
            patch.apply(&profile, state)?;
            serde_json::to_value(read(&profile, state)?).map_err(|error| error.to_string())
        })
    });
}

const MAX_UPDATE_INTERVAL_MINUTES: u16 = 1440;

const UPDATE_CHANNEL_FILE: &str = "preview-update-channel.v1.json";

#[derive(Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    Release,
    Dev,
}

impl UpdateChannel {
    pub const ALL: [Self; 2] = [Self::Release, Self::Dev];

    pub fn read(root: &Path) -> Option<Self> {
        let path = root.join(UPDATE_CHANNEL_FILE);
        if !path.try_exists().ok()? {
            return Some(Self::Release);
        }
        let text = crate::library::read_text(&path, 4096).ok()?;
        serde_json::from_str::<ChannelPreference>(&text)
            .ok()
            .map(|setting| setting.channel)
    }

    pub fn parse(value: Value) -> Result<Self, String> {
        let preference: ChannelPreference =
            serde_json::from_value(value).map_err(|_| "Invalid preview update channel")?;
        Ok(preference.channel)
    }

    pub fn save(self, root: &Path) -> Result<(), String> {
        let bytes = serde_json::to_vec(&ChannelPreference { channel: self })
            .map_err(|error| error.to_string())?;
        crate::library::write_atomic(&root.join(UPDATE_CHANNEL_FILE), &bytes)
            .map_err(|error| error.to_string())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ChannelPreference {
    channel: UpdateChannel,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpdateInterval {
    interval_minutes: u16,
}

fn parse_update_interval(value: Value) -> Result<UpdateInterval, String> {
    let setting: UpdateInterval =
        serde_json::from_value(value).map_err(|_| "Invalid preview update interval")?;
    if setting.interval_minutes > MAX_UPDATE_INTERVAL_MINUTES {
        return Err("Invalid preview update interval".into());
    }
    Ok(setting)
}

pub fn bind_update_interval(host: &HostChannel, root: &Path) {
    // Keep updater preferences outside build-library.v1.json so older previews can still open it.
    let path = root.join("preview-update-preferences.v1.json");
    let reader = path.clone();
    bind(host, "previewUpdate.readInterval", move |_| {
        if !reader.try_exists().map_err(|error| error.to_string())? {
            return Ok(json!(0));
        }
        let value = serde_json::from_str(&read_text(&reader, 4096)?)
            .map_err(|_| "Invalid preview update interval")?;
        Ok(json!(parse_update_interval(value)?.interval_minutes))
    });
    let writes = Mutex::new(());
    bind(host, "previewUpdate.saveInterval", move |value| {
        let setting = parse_update_interval(value)?;
        let _guard = writes.lock().map_err(|error| error.to_string())?;
        let bytes = serde_json::to_vec(&setting).map_err(|error| error.to_string())?;
        crate::library::write_atomic(&path, &bytes).map_err(|error| error.to_string())?;
        Ok(json!(setting.interval_minutes))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_interval_accepts_off_and_bounded_whole_minutes() {
        for minutes in [0, 1, 1440] {
            assert_eq!(
                parse_update_interval(json!({"intervalMinutes": minutes}))
                    .unwrap()
                    .interval_minutes,
                minutes
            );
        }
        for invalid in [
            json!({"intervalMinutes": -1}),
            json!({"intervalMinutes": 1.5}),
            json!({"intervalMinutes": 1441}),
            json!({"intervalMinutes": "1"}),
            json!({"intervalMinutes": 1, "channel": "dev"}),
        ] {
            assert!(parse_update_interval(invalid).is_err());
        }
    }
}
