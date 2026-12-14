//! Preview settings for the assistant shortcut registered by NSH's native desktop API.
mod placement;

use crate::{bind, library};
use nsh_core::desktop::Shortcut;
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[cfg(test)]
mod workflow_test;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Settings {
    enabled: bool,
    accelerator: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            accelerator: "Ctrl+Shift+F8".into(),
        }
    }
}

impl Settings {
    fn validate(&self) -> Result<(), String> {
        if self.accelerator.len() > 48
            || !self
                .accelerator
                .split('+')
                .any(|key| matches!(key, "Ctrl" | "Alt" | "Super"))
            || Shortcut::parse(&self.accelerator, cfg!(target_os = "macos")).is_err()
        {
            return Err("Invalid assistant shortcut".into());
        }
        Ok(())
    }
}

pub fn register(host: &HostChannel, root: &Path) {
    bind(host, "agent.shortcut.placement", placement::resolve);
    let path = root.join("agent-shortcut.v1.json");
    let reader = path.clone();
    bind(host, "agent.shortcut.read", move |_| {
        let settings = if reader.try_exists().map_err(|error| error.to_string())? {
            let settings: Settings = serde_json::from_str(&library::read_text(&reader, 4096)?)
                .map_err(|_| "Invalid assistant shortcut settings")?;
            settings.validate()?;
            settings
        } else {
            Settings::default()
        };
        serde_json::to_value(settings).map_err(|error| error.to_string())
    });
    bind(host, "agent.shortcut.save", move |args| {
        let settings: Settings =
            serde_json::from_value(args).map_err(|_| "Invalid assistant shortcut settings")?;
        settings.validate()?;
        let data = serde_json::to_vec(&settings).map_err(|error| error.to_string())?;
        library::write_atomic(&path, &data).map_err(|error| error.to_string())?;
        serde_json::to_value(settings).map_err(|error| error.to_string())
    });
}
