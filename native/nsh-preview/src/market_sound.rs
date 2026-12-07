use crate::{bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    schema_version: u8,
    volume: u8,
}

fn read(path: &Path) -> Result<u8, String> {
    if !path.try_exists().map_err(|error| error.to_string())? {
        return Ok(70);
    }
    let settings: Settings = serde_json::from_str(&library::read_text(path, 512)?)
        .map_err(|_| "Invalid Live sound settings")?;
    if settings.schema_version != 1 || settings.volume > 100 {
        return Err("Invalid Live sound settings".into());
    }
    Ok(settings.volume)
}

pub fn bind_settings(host: &HostChannel, path: PathBuf) {
    let reader = path.clone();
    bind(host, "market.alertVolume", move |_| {
        read(&reader).map(Value::from)
    });
    bind(host, "market.setAlertVolume", move |args| {
        let volume = args
            .as_u64()
            .filter(|value| *value <= 100)
            .ok_or("Choose a Live sound volume from 0 to 100")? as u8;
        let bytes = serde_json::to_vec(&Settings {
            schema_version: 1,
            volume,
        })
        .map_err(|error| error.to_string())?;
        if std::fs::read(&path).ok().as_deref() != Some(&bytes) {
            library::write_atomic(&path, &bytes).map_err(|error| error.to_string())?;
        }
        Ok(Value::from(volume))
    });
}
