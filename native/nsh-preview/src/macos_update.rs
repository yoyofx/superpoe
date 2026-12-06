//! Signed whole-bundle updates from the selected Apple Silicon preview feed.
use crate::{ID, LuaRuntime, bind, http, library, macos_version, preferences::UpdateChannel};
use nsh_engine::HostChannel;
use nsh_updater::{
    Available, Config, Download, Manifest,
    install::{Installation, Staged},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{Read, Seek},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use url::Url;

const MAX_ARCHIVE: u64 = 512 * 1024 * 1024;

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Feeds {
    release: Option<Config>,
    dev: Option<Config>,
}

fn trusted_url(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "Invalid preview update URL")?;
    let allowed = url.scheme() == "https"
        || (cfg!(debug_assertions)
            && option_env!("SUPERPOE_NSH_MACOS_TEST_VERSION").is_some()
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port().is_some());
    if !allowed
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Invalid preview update URL".into());
    }
    Ok(url)
}

fn valid_feed(feed: &Config) -> bool {
    feed.validate().is_ok()
        && feed.id == ID
        && feed.version == macos_version()
        && feed.github.is_none()
        && feed.channels.is_empty()
        && feed.packages.is_none()
        && feed
            .url
            .as_deref()
            .and_then(|url| trusted_url(url).ok())
            .is_some_and(|url| url.path().ends_with("/latest.json"))
}

pub struct Updater {
    root: PathBuf,
    config: String,
    feeds: Feeds,
    pending: Mutex<Pending>,
    runtime: LuaRuntime,
}

struct Pending {
    channel: Option<UpdateChannel>,
    available: Option<Available>,
    staged: Option<Staged>,
}

impl Updater {
    pub fn new(resources: &Path, root: &Path, runtime: LuaRuntime) -> Self {
        let config = library::read_text(&resources.join("nsh/assets/nsh-updater.json"), 8192)
            .unwrap_or_default();
        let mut feeds = serde_json::from_str::<Feeds>(&config).unwrap_or_else(|_| Feeds {
            // Older preview bundles contain a single release feed.
            release: Config::parse(config.as_bytes()).ok(),
            dev: None,
        });
        feeds.release = feeds.release.filter(valid_feed);
        feeds.dev = feeds.dev.filter(valid_feed);
        Self {
            root: root.to_owned(),
            config,
            feeds,
            runtime,
            pending: Mutex::new(Pending {
                channel: UpdateChannel::read(root),
                available: None,
                staged: None,
            }),
        }
    }

    fn installation(&self) -> Result<Installation, String> {
        Installation::current(ID, self.config.as_bytes())
            .ok_or_else(|| "Updates require an installed preview bundle".into())
    }

    fn feed(&self, channel: UpdateChannel) -> Option<&Config> {
        match channel {
            UpdateChannel::Release => self.feeds.release.as_ref(),
            UpdateChannel::Dev => self.feeds.dev.as_ref(),
        }
    }

    fn status_for(&self, channel: Option<UpdateChannel>) -> Value {
        let channels: Vec<_> = if self.installation().is_ok() {
            UpdateChannel::ALL
                .into_iter()
                .filter(|&channel| self.feed(channel).is_some())
                .collect()
        } else {
            Vec::new()
        };
        json!({"version": macos_version(), "enabled": channel.is_some_and(|value| channels.contains(&value)), "channel": channel, "channels": channels})
    }

    pub fn status(&self) -> Result<Value, String> {
        let pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        Ok(self.status_for(pending.channel))
    }

    #[cfg(debug_assertions)]
    pub fn is_loopback_fixture(&self) -> bool {
        UpdateChannel::ALL
            .into_iter()
            .filter_map(|channel| self.feed(channel))
            .all(|feed| feed.manifest_url().starts_with("http://127.0.0.1:"))
    }

    #[cfg(debug_assertions)]
    pub fn has_offer(&self) -> Result<bool, String> {
        let pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        Ok(pending.available.is_some())
    }

    pub fn change_channel(&self, selection: UpdateChannel) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.staged.is_some() {
            return Err("The preview update is ready to install on quit".into());
        }
        self.installation()?;
        if self.feed(selection).is_none() {
            return Err("The preview update channel is not configured".into());
        }
        if pending.channel != Some(selection) {
            selection.save(&self.root)?;
            pending.channel = Some(selection);
            pending.available = None;
        }
        Ok(self.status_for(pending.channel))
    }

    pub fn check(&self) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.staged.is_some() {
            return Err("The preview update is ready to install on quit".into());
        }
        pending.available = None;
        let installation = self.installation()?;
        let feed = pending
            .channel
            .and_then(|channel| self.feed(channel))
            .ok_or("The preview update channel is not configured")?;
        let manifest_url = trusted_url(&feed.manifest_url())?;
        let signature_url = trusted_url(
            &feed
                .signature_url()
                .ok_or("Missing manifest signature URL")?,
        )?;
        let manifest = http::get_bytes_at(
            &manifest_url,
            "application/json",
            64 * 1024,
            Duration::from_secs(25),
        )?;
        let signature =
            http::get_bytes_at(&signature_url, "text/plain", 4096, Duration::from_secs(25))?;
        nsh_updater::verify(
            feed.public_key
                .as_deref()
                .ok_or("Missing preview signing key")?,
            &manifest,
            &signature,
        )
        .map_err(|error| error.to_string())?;
        let parsed: Manifest =
            serde_json::from_slice(&manifest).map_err(|_| "Invalid preview update manifest")?;
        if parsed.id != ID {
            return Err("Update is for a different application".into());
        }
        let available = feed
            .check(&manifest, Some(&signature), &nsh_updater::platform())
            .map_err(|error| error.to_string())?;
        if let Some(candidate) = &available {
            let url = trusted_url(&candidate.url)?;
            if url.origin() != manifest_url.origin()
                || !url.path().ends_with(".zip")
                || candidate
                    .size
                    .is_none_or(|size| size == 0 || size > MAX_ARCHIVE)
                || candidate.sha256.as_ref().is_none_or(|hash| {
                    hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit())
                })
            {
                return Err("Invalid preview update archive".into());
            }
            if !installation.can_install() {
                return Err("Move the preview to a writable folder to update it.".into());
            }
        }
        let response = json!(available.as_ref().map(|asset| &asset.version));
        pending.available = available;
        Ok(response)
    }

    pub fn install(&self) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.staged.is_some() {
            return Err("The preview update is ready to install on quit".into());
        }
        let installation = self.installation()?;
        let candidate = pending
            .available
            .take()
            .ok_or("Check for a preview update first")?;
        let size = candidate.size.ok_or("Missing update size")?;
        let sha256 = candidate.sha256.as_ref().ok_or("Missing update hash")?;
        let url = trusted_url(&candidate.url)?;
        let mut archive = tempfile::Builder::new()
            .suffix(".zip")
            .tempfile()
            .map_err(|error| error.to_string())?;
        http::download_exact(&url, size, archive.as_file_mut(), Duration::from_secs(300))?;
        archive
            .as_file_mut()
            .rewind()
            .map_err(|error| error.to_string())?;
        let mut download = Download::new(sha256, Some(size));
        let mut chunk = [0u8; 64 * 1024];
        loop {
            let count = archive
                .read(&mut chunk)
                .map_err(|error| error.to_string())?;
            if count == 0 {
                break;
            }
            download
                .update(&chunk[..count])
                .map_err(|error| error.to_string())?;
        }
        download.finish().map_err(|error| error.to_string())?;
        pending.staged = Some(
            installation
                .stage(archive.path())
                .map_err(|error| error.to_string())?,
        );
        Ok(json!({"version": candidate.version, "archiveSha256": sha256}))
    }

    pub fn finish_on_exit(&self) -> Result<(), String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        let Some(staged) = pending.staged.take() else {
            return Ok(());
        };
        let mut runtime = self
            .runtime
            .lock()
            .map_err(|_| "Could not stop the preview Lua runtime")?;
        *runtime = None;
        self.installation()?;
        staged.finish().map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn bind(self: &Arc<Self>, host: &HostChannel) {
        let updater = self.clone();
        bind(host, "previewUpdate.status", move |_| updater.status());
        let updater = self.clone();
        bind(host, "previewUpdate.changeChannel", move |args| {
            updater.change_channel(UpdateChannel::parse(args)?)
        });
        let updater = self.clone();
        bind(host, "previewUpdate.check", move |_| updater.check());
        let updater = self.clone();
        bind(host, "previewUpdate.install", move |_| updater.install());
    }
}
