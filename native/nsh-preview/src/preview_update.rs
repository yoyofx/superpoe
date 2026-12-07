//! Signed, whole-package updates for the dedicated Windows ZIP preview directory.
use crate::{ID, LuaRuntime, bind, http, preferences::UpdateChannel};
use nsh_engine::HostChannel;
use nsh_updater::{Available, Config, Download, Manifest, install::Installation};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use url::Url;

const EXE: &str = "superpoe-nsh-preview.exe";
const MARKER: &str = "nsh-preview-package.txt";
const ARCHIVE_ROOT: &str = "superpoe-nsh-preview";
const MAX_ARCHIVE: usize = 512 * 1024 * 1024;
const MARKER_BODY: &str = "com.yoyofx.superpoe.nshpreview\n";
fn configured_feed(url: Option<&str>, key: Option<&str>, version: &str) -> Option<Config> {
    let (url, key) = (url?, key?);
    trusted_url(url).ok()?;
    Config::parse(
        &serde_json::to_vec(&json!({
            "id": ID, "version": version, "url": url, "publicKey": key,
        }))
        .ok()?,
    )
    .ok()
}

pub struct Updater {
    exe: PathBuf,
    data: PathBuf,
    version: &'static str,
    release: Option<Config>,
    development: Option<Config>,
    pending: Mutex<Pending>,
    runtime: LuaRuntime,
}

struct Pending {
    channel: Option<UpdateChannel>,
    available: Option<Available>,
    installed: bool,
}

impl Updater {
    pub fn new(data: &Path, runtime: LuaRuntime) -> std::io::Result<Self> {
        let mut version = env!("CARGO_PKG_VERSION");
        if cfg!(debug_assertions) {
            version = option_env!("SUPERPOE_NSH_UPDATE_TEST_VERSION").unwrap_or(version);
        }
        let release = configured_feed(
            option_env!("SUPERPOE_NSH_UPDATE_URL"),
            option_env!("SUPERPOE_NSH_UPDATE_PUBLIC_KEY"),
            version,
        );
        let development = configured_feed(
            option_env!("SUPERPOE_NSH_UPDATE_DEV_URL"),
            option_env!("SUPERPOE_NSH_UPDATE_DEV_PUBLIC_KEY"),
            version,
        );
        Ok(Self {
            exe: std::env::current_exe()?.canonicalize()?,
            data: data.into(),
            version,
            release,
            development,
            pending: Mutex::new(Pending {
                channel: UpdateChannel::read(data),
                available: None,
                installed: false,
            }),
            runtime,
        })
    }

    fn installation(&self) -> Result<Installation, &'static str> {
        let root = self.exe.parent().ok_or("Missing preview directory")?;
        let app_data = self.data.parent().and_then(|path| path.canonicalize().ok());
        let profile_inside_package = self
            .data
            .canonicalize()
            .is_ok_and(|path| path.starts_with(root));
        if self.exe.file_name().and_then(|name| name.to_str()) != Some(EXE)
            || app_data.is_none_or(|path| path.starts_with(root))
            || profile_inside_package
        {
            return Err("Updates require a dedicated extracted preview package");
        }
        let mut has_resources = false;
        for entry in fs::read_dir(root).map_err(|_| "Could not read preview directory")? {
            let entry = entry.map_err(|_| "Could not read preview directory")?;
            let metadata = fs::symlink_metadata(entry.path())
                .map_err(|_| "Could not inspect preview directory")?;
            use std::os::windows::fs::MetadataExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
            if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return Err("Updates cannot replace a linked preview directory entry");
            }
            let name = entry.file_name();
            match name.to_str() {
                Some(EXE | MARKER) if metadata.is_file() => (),
                Some("resources") if metadata.is_dir() => has_resources = true,
                Some(name) if metadata.is_file() && old_executable(name) => (),
                _ => return Err("Updates require a dedicated extracted preview package"),
            }
        }
        if !has_resources || !File::open(root.join(MARKER)).is_ok_and(matches_marker) {
            return Err("Updates require a dedicated extracted preview package");
        }
        Installation::directory(root, &self.exe).ok_or("Invalid preview directory")
    }

    pub fn bind(self: &Arc<Self>, host: &HostChannel) {
        let updater = self.clone();
        bind(host, "previewUpdate.status", move |_| {
            let pending = updater
                .pending
                .lock()
                .map_err(|_| "Update is unavailable")?;
            Ok(updater.status(pending.channel))
        });
        let updater = self.clone();
        bind(host, "previewUpdate.changeChannel", move |args| {
            updater.change_channel(UpdateChannel::parse(args)?)
        });
        let updater = self.clone();
        bind(host, "previewUpdate.check", move |_| updater.check());
        let updater = self.clone();
        bind(host, "previewUpdate.install", move |_| updater.install());
    }

    fn feed(&self, channel: UpdateChannel) -> Option<&Config> {
        match channel {
            UpdateChannel::Release => self.release.as_ref(),
            UpdateChannel::Dev => self.development.as_ref(),
        }
    }

    fn status(&self, channel: Option<UpdateChannel>) -> Value {
        let mut channels: Vec<_> = UpdateChannel::ALL
            .into_iter()
            .filter(|&channel| self.feed(channel).is_some())
            .collect();
        if !channels.is_empty() && self.installation().is_err() {
            channels.clear();
        }
        json!({"version": self.version, "enabled": channel.is_some_and(|value| channels.contains(&value)), "channel": channel, "channels": channels})
    }

    fn change_channel(&self, selection: UpdateChannel) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.installed {
            return Err("The preview update is already installed".into());
        }
        self.installation()?;
        if self.feed(selection).is_none() {
            return Err("The preview update channel is not configured".into());
        }
        if pending.channel != Some(selection) {
            selection.save(&self.data)?;
            pending.channel = Some(selection);
            pending.available = None;
        }
        Ok(self.status(pending.channel))
    }

    fn check(&self) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.installed {
            return Err("The preview update is already installed".into());
        }
        pending.available = None;
        self.installation()?;
        let config = pending
            .channel
            .and_then(|channel| self.feed(channel))
            .ok_or("The preview update channel is not configured")?;
        let manifest = read(&config.manifest_url(), 64 * 1024)?;
        let signature = read(
            &config.signature_url().ok_or("Missing signature URL")?,
            1024,
        )?;
        let key = config
            .public_key
            .as_ref()
            .ok_or("Missing preview signing key")?;
        nsh_updater::verify(key, &manifest, &signature)
            .map_err(|_| "Preview update signature verification failed")?;
        let parsed: Manifest =
            serde_json::from_slice(&manifest).map_err(|_| "Invalid preview update manifest")?;
        if parsed.id != ID {
            return Err("Update is for a different application".into());
        }
        let offered = config
            .check(&manifest, Some(&signature), &nsh_updater::platform())
            .map_err(|_| "Invalid preview update manifest")?;
        if let Some(asset) = &offered {
            let feed = trusted_url(&config.manifest_url())?;
            let archive = trusted_url(&asset.url)?;
            if archive.origin() != feed.origin()
                || !archive.path().ends_with(".zip")
                || asset
                    .size
                    .is_none_or(|size| size == 0 || size > MAX_ARCHIVE as u64)
                || asset.sha256.as_ref().is_none_or(|hash| {
                    hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit())
                })
            {
                return Err("Invalid preview update archive".into());
            }
        }
        let response = json!(offered.as_ref().map(|asset| &asset.version));
        pending.available = offered;
        Ok(response)
    }

    fn install(&self) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.installed {
            return Err("The preview update is already installed".into());
        }
        let installation = self.installation()?;
        let asset = pending
            .available
            .take()
            .ok_or("Check for a preview update first")?;
        let size = asset.size.ok_or("Missing update size")?;
        let hash = asset.sha256.as_deref().ok_or("Missing update hash")?;
        let mut download = Download::new(hash, Some(size));
        let url = trusted_url(&asset.url)?;
        let mut archive = tempfile::Builder::new()
            .suffix(".zip")
            .tempfile()
            .map_err(|_| "Could not create update download")?;
        request(&url, size as usize, Duration::from_secs(300), |bytes| {
            download
                .update(bytes)
                .map_err(|_| "Preview update archive verification failed")?;
            archive
                .write_all(bytes)
                .map_err(|_| "Could not save the preview update download")
        })?;
        download
            .finish()
            .map_err(|_| "Preview update archive verification failed")?;
        validate_archive(archive.path())?;
        let staged = installation
            .stage(archive.path())
            .map_err(|_| "Could not stage the preview update")?;
        // NSH 0.7.2 terminates the Windows process inside run_app. Replace the
        // package here, before the UI closes, and release the bundled sidecar first.
        let mut runtime = self
            .runtime
            .lock()
            .map_err(|_| "Could not stop the preview Lua runtime")?;
        *runtime = None;
        self.installation()?;
        staged
            .finish()
            .map_err(|_| "Could not replace the preview package")?;
        pending.installed = true;
        Ok(Value::Null)
    }

    pub fn clean_old_executables(&self) {
        if self.installation().is_err() {
            return;
        }
        let Some(root) = self.exe.parent() else {
            return;
        };
        if let Ok(entries) = fs::read_dir(root) {
            for entry in entries.flatten() {
                if entry.file_name().to_str().is_some_and(old_executable) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
}

fn old_executable(name: &str) -> bool {
    name.strip_prefix(".nsh-updater-old-")
        .and_then(|tail| tail.split_once('-'))
        .is_some_and(|(pid, rest)| pid.parse::<u32>().is_ok() && rest == EXE)
}

fn matches_marker(reader: impl Read) -> bool {
    let mut contents = Vec::new();
    reader
        .take(MARKER_BODY.len() as u64 + 1)
        .read_to_end(&mut contents)
        .is_ok()
        && contents == MARKER_BODY.as_bytes()
}

fn trusted_url(value: &str) -> Result<Url, &'static str> {
    let url = Url::parse(value).map_err(|_| "Invalid preview update URL")?;
    if url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && ((url.scheme() == "https" && url.port().is_none())
            || (cfg!(debug_assertions)
                && url.scheme() == "http"
                && url.host_str() == Some("127.0.0.1")
                && url.port().is_some()))
    {
        Ok(url)
    } else {
        Err("Invalid preview update URL")
    }
}

fn request(
    url: &Url,
    limit: usize,
    timeout: Duration,
    receive: impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    http::get(
        url.host_str().ok_or("Invalid preview update host")?,
        url.path(),
        url.port(),
        "*/*",
        limit,
        timeout,
        receive,
    )
}

fn read(url: &str, limit: usize) -> Result<Vec<u8>, &'static str> {
    let mut result = Vec::new();
    request(
        &trusted_url(url)?,
        limit,
        Duration::from_secs(25),
        |bytes| {
            result.extend_from_slice(bytes);
            Ok(())
        },
    )?;
    Ok(result)
}

fn validate_archive(path: &Path) -> Result<(), &'static str> {
    use std::collections::HashSet;
    let invalid = "Invalid Windows preview package layout";
    let mut zip =
        zip::ZipArchive::new(File::open(path).map_err(|_| invalid)?).map_err(|_| invalid)?;
    let mut files = HashSet::new();
    let mut expanded = 0u64;
    for index in 0..zip.len() {
        let entry = zip.by_index_raw(index).map_err(|_| invalid)?;
        let name = entry.name().map_err(|_| invalid)?;
        let relative = name
            .strip_prefix(ARCHIVE_ROOT)
            .and_then(|name| name.strip_prefix('/'))
            .ok_or(invalid)?;
        if entry.is_dir() && relative.is_empty() && !entry.is_symlink() {
            continue;
        }
        if !entry
            .enclosed_name()
            .is_some_and(|path| path.starts_with(ARCHIVE_ROOT))
            || entry.is_symlink()
            || relative.contains(['\\', ':'])
            || (!matches!(relative, EXE | MARKER) && !relative.starts_with("resources/"))
            || (matches!(relative, EXE | MARKER) && entry.is_dir())
            || relative
                .trim_end_matches('/')
                .split('/')
                .any(|part| part.is_empty() || part.ends_with(['.', ' ']))
            || !files.insert(relative.to_ascii_lowercase())
        {
            return Err(invalid);
        }
        expanded = expanded.checked_add(entry.size()).ok_or(invalid)?;
        if expanded > (MAX_ARCHIVE as u64) * 4 {
            return Err(invalid);
        }
    }
    let required = [
        EXE,
        MARKER,
        "resources/pob-runtime.lock.json",
        "resources/native/pob-lua-runner.lua",
        "resources/native/bin/win32-x64/luajit.exe",
        "resources/native/bin/win32-x64/lua51.dll",
        "resources/public/pob-lua/manifest.json",
        "resources/public/superpoe-lua/manifest.json",
        "resources/native/nsh-preview/target/tree/index.html",
    ];
    if !required.iter().all(|name| files.contains(*name)) {
        return Err(invalid);
    }
    if !zip
        .by_name(&format!("{ARCHIVE_ROOT}/{MARKER}"))
        .is_ok_and(matches_marker)
    {
        return Err(invalid);
    }
    let mut exe = zip
        .by_name(&format!("{ARCHIVE_ROOT}/{EXE}"))
        .map_err(|_| invalid)?;
    let mut magic = [0; 2];
    exe.read_exact(&mut magic).map_err(|_| invalid)?;
    if &magic != b"MZ" {
        return Err(invalid);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_channel_defaults_to_release_only_when_missing() -> std::io::Result<()> {
        let directory = tempfile::tempdir()?;
        let path = directory.path();
        let file = path.join("preview-update-channel.v1.json");
        assert!(UpdateChannel::read(path) == Some(UpdateChannel::Release));
        UpdateChannel::Dev
            .save(path)
            .map_err(std::io::Error::other)?;
        assert!(UpdateChannel::read(path) == Some(UpdateChannel::Dev));
        fs::write(&file, r#"{"channel":"nightly"}"#)?;
        assert!(UpdateChannel::read(path).is_none());
        fs::write(
            &file,
            r#"{"channel":"dev","url":"https://example.invalid"}"#,
        )?;
        assert!(UpdateChannel::read(path).is_none());
        Ok(())
    }
}
