//! Signed, whole-package updates for the dedicated Windows ZIP preview directory.
use crate::{ID, LuaRuntime, bind, http, preferences::UpdateChannel};
use nsh_engine::HostChannel;
use nsh_updater::{Available, Config, Download, Manifest, install::Installation};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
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
    release: Option<Feed>,
    development: Option<Feed>,
    pending: Mutex<Pending>,
    runtime: LuaRuntime,
    test: TestProgress,
}

struct Pending {
    channel: Option<UpdateChannel>,
    available: Option<Candidate>,
    installed: bool,
}

struct Feed {
    primary: Config,
    fallback: Option<Config>,
    fallback_github: Option<GitHubRelease>,
}

struct Candidate {
    asset: Available,
    fallback: Option<Url>,
    source: &'static str,
    github: Option<GitHubRelease>,
    fallback_github: Option<GitHubRelease>,
}

#[derive(Default)]
struct TestProgress {
    state: AtomicU8,
    downloading: AtomicBool,
    received: AtomicU64,
    size: AtomicU64,
}

impl Feed {
    fn new(
        url: Option<&str>,
        fallback: Option<&str>,
        key: Option<&str>,
        version: &str,
    ) -> Option<Self> {
        let primary = configured_feed(url, key, version)?;
        let fallback = configured_feed(fallback, key, version);
        let fallback_github = fallback
            .as_ref()
            .and_then(|config| GitHubRelease::parse(&config.manifest_url()));
        Some(Self {
            primary,
            fallback,
            fallback_github,
        })
    }
}

impl Updater {
    pub fn new(data: &Path, runtime: LuaRuntime) -> std::io::Result<Self> {
        let mut version = env!("CARGO_PKG_VERSION");
        if cfg!(debug_assertions) {
            version = option_env!("SUPERPOE_NSH_UPDATE_TEST_VERSION").unwrap_or(version);
        }
        let release = Feed::new(
            option_env!("SUPERPOE_NSH_UPDATE_URL"),
            option_env!("SUPERPOE_NSH_UPDATE_FALLBACK_URL"),
            option_env!("SUPERPOE_NSH_UPDATE_PUBLIC_KEY"),
            version,
        );
        let development = Feed::new(
            option_env!("SUPERPOE_NSH_UPDATE_DEV_URL"),
            option_env!("SUPERPOE_NSH_UPDATE_DEV_FALLBACK_URL"),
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
            test: TestProgress::default(),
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
        let updater = self.clone();
        bind(host, "previewUpdate.testDownload", move |args| {
            updater.test_download(UpdateChannel::parse(args)?)
        });
        let updater = self.clone();
        bind(host, "previewUpdate.cancelDownloadTest", move |_| {
            let requested = updater
                .test
                .state
                .compare_exchange(1, 2, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
                || updater.test.state.load(Ordering::Acquire) == 2;
            Ok(json!(requested))
        });
        let updater = self.clone();
        bind(host, "previewUpdate.downloadTestStatus", move |_| {
            let state = updater.test.state.load(Ordering::Acquire);
            let status = match state {
                0 => "idle",
                2 => "cancelling",
                _ if updater.test.downloading.load(Ordering::Acquire) => "downloading",
                _ => "checking",
            };
            Ok(
                json!({"status": status, "received": updater.test.received.load(Ordering::Acquire),
                "size": updater.test.size.load(Ordering::Acquire)}),
            )
        });
    }

    fn feed(&self, channel: UpdateChannel) -> Option<&Feed> {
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
        let feed = pending
            .channel
            .and_then(|channel| self.feed(channel))
            .ok_or("The preview update channel is not configured")?;
        let offered = check_feed(feed, false, None)?;
        let response = json!(offered.as_ref().map(|candidate| &candidate.asset.version));
        pending.available = offered;
        Ok(response)
    }

    fn test_download(&self, channel: UpdateChannel) -> Result<Value, String> {
        if self
            .test
            .state
            .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Err("A download test is already running".into());
        }
        struct TestGuard<'a>(&'a AtomicU8);
        impl Drop for TestGuard<'_> {
            fn drop(&mut self) {
                self.0.store(0, Ordering::Release);
            }
        }
        let _guard = TestGuard(&self.test.state);
        self.test.downloading.store(false, Ordering::Release);
        self.test.received.store(0, Ordering::Release);
        self.test.size.store(0, Ordering::Release);
        let pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.installed {
            return Err("The preview update is already installed".into());
        }
        let feed = self
            .feed(channel)
            .ok_or("The preview update channel is not configured")?;
        let start = Instant::now();
        let candidate = check_feed(feed, true, Some(&self.test))
            .map_err(|error| format!("Update check failed: {error}"))?
            .ok_or("No preview package for this platform")?;
        self.test
            .size
            .store(candidate.asset.size.unwrap_or(0), Ordering::Release);
        self.test.downloading.store(true, Ordering::Release);
        let (archive, source) = download_candidate(&candidate, Some(&self.test))
            .map_err(|error| format!("Update download failed: {error}"))?;
        ensure_not_cancelled(Some(&self.test))?;
        validate_archive(archive.path())
            .map_err(|error| format!("Update download failed: {error}"))?;
        ensure_not_cancelled(Some(&self.test))?;
        Ok(json!({
            "version": candidate.asset.version,
            "size": candidate.asset.size,
            "source": source,
            "elapsedMs": start.elapsed().as_millis().min(u64::MAX as u128) as u64,
        }))
    }

    fn install(&self) -> Result<Value, String> {
        let mut pending = self.pending.lock().map_err(|_| "Update is unavailable")?;
        if pending.installed {
            return Err("The preview update is already installed".into());
        }
        let installation = self.installation()?;
        let candidate = pending
            .available
            .take()
            .ok_or("Check for a preview update first")?;
        let (archive, _) = download_candidate(&candidate, None)?;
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

fn ensure_not_cancelled(state: Option<&TestProgress>) -> Result<(), &'static str> {
    if state.is_some_and(|value| value.state.load(Ordering::Acquire) == 2) {
        Err("Download test cancelled")
    } else {
        Ok(())
    }
}

fn read_feed(
    config: &Config,
    github: Option<&GitHubRelease>,
    state: Option<&TestProgress>,
) -> Result<(Vec<u8>, Vec<u8>), &'static str> {
    ensure_not_cancelled(state)?;
    let manifest = read(&config.manifest_url(), 64 * 1024, github)?;
    ensure_not_cancelled(state)?;
    let signature = read(
        &config.signature_url().ok_or("Missing signature URL")?,
        1024,
        github,
    )?;
    ensure_not_cancelled(state)?;
    Ok((manifest, signature))
}

fn check_feed(
    feed: &Feed,
    include_current: bool,
    state: Option<&TestProgress>,
) -> Result<Option<Candidate>, String> {
    let (config, other, source, (manifest, signature)) = match read_feed(&feed.primary, None, state)
    {
        Ok(result) => (&feed.primary, feed.fallback.as_ref(), "primary", result),
        Err(primary_error) => {
            ensure_not_cancelled(state)?;
            let Some(fallback) = &feed.fallback else {
                return Err(primary_error.into());
            };
            let result =
                read_feed(fallback, feed.fallback_github.as_ref(), state).map_err(|error| {
                    if error == "Download test cancelled" {
                        error
                    } else {
                        "Both preview update sources failed"
                    }
                })?;
            (fallback, Some(&feed.primary), "fallback", result)
        }
    };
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
    let mut probe = config.clone();
    if include_current {
        probe.version = "0.0.0-0".into();
    }
    let offered = probe
        .check(&manifest, Some(&signature), &nsh_updater::platform())
        .map_err(|_| "Invalid preview update manifest")?;
    let Some(asset) = offered else {
        return Ok(None);
    };
    let base = trusted_url(&config.manifest_url())?;
    let archive = trusted_url(&asset.url)?;
    if archive.origin() != base.origin()
        || !archive.path().ends_with(".zip")
        || asset
            .size
            .is_none_or(|size| size == 0 || size > MAX_ARCHIVE as u64)
        || asset.sha256.as_ref().is_none_or(|hash| {
            hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
    {
        return Err("Invalid preview update archive".into());
    }
    let entry = parsed.platforms.get(&nsh_updater::platform());
    let github = (source == "fallback")
        .then_some(feed.fallback_github.as_ref())
        .flatten();
    if let Some(github) = github {
        let name = entry.map(|entry| entry.url.as_str()).unwrap_or("");
        if mirror_archive(Some(config), name).as_ref() != Some(&archive)
            || !github.allows_github(&archive, name)
        {
            return Err("Invalid preview update archive".into());
        }
    }
    let fallback = entry.and_then(|entry| mirror_archive(other, &entry.url));
    Ok(Some(Candidate {
        asset,
        fallback,
        source,
        github: github.cloned(),
        fallback_github: (source == "primary")
            .then_some(feed.fallback_github.clone())
            .flatten(),
    }))
}

fn mirror_archive(other: Option<&Config>, name: &str) -> Option<Url> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
        || !name.ends_with(".zip")
    {
        return None;
    }
    let base = trusted_url(&other?.manifest_url()).ok()?;
    let archive = base.join(name).ok()?;
    if archive.origin() != base.origin() {
        return None;
    }
    trusted_url(archive.as_str()).ok()
}

enum DownloadFailure {
    Network(&'static str),
    Invalid(&'static str),
}

fn download_at(
    asset: &Available,
    url: &Url,
    github: Option<&GitHubRelease>,
    state: Option<&TestProgress>,
) -> Result<tempfile::NamedTempFile, DownloadFailure> {
    ensure_not_cancelled(state).map_err(DownloadFailure::Invalid)?;
    if let Some(state) = state {
        state.received.store(0, Ordering::Release);
    }
    let size = asset
        .size
        .ok_or(DownloadFailure::Invalid("Missing update size"))?;
    let hash = asset
        .sha256
        .as_deref()
        .ok_or(DownloadFailure::Invalid("Missing update hash"))?;
    let mut download = Download::new(hash, Some(size));
    let mut archive = tempfile::Builder::new()
        .suffix(".zip")
        .tempfile()
        .map_err(|_| DownloadFailure::Invalid("Could not create update download"))?;
    request(
        url,
        size as usize,
        Duration::from_secs(300),
        github,
        |bytes| {
            ensure_not_cancelled(state)?;
            let received = download
                .update(bytes)
                .map_err(|_| "Preview update archive verification failed")?;
            if let Some(state) = state {
                state.received.store(received, Ordering::Release);
            }
            archive
                .write_all(bytes)
                .map_err(|_| "Could not save the preview update download")
        },
    )
    .map_err(|error| match error {
        "Preview update archive verification failed"
        | "Could not save the preview update download"
        | "Download test cancelled"
        | "Network response exceeded the size limit"
        | "Untrusted GitHub release redirect" => DownloadFailure::Invalid(error),
        _ => DownloadFailure::Network(error),
    })?;
    ensure_not_cancelled(state).map_err(DownloadFailure::Invalid)?;
    download
        .finish()
        .map_err(|_| DownloadFailure::Invalid("Preview update archive verification failed"))?;
    Ok(archive)
}

fn download_candidate(
    candidate: &Candidate,
    state: Option<&TestProgress>,
) -> Result<(tempfile::NamedTempFile, &'static str), String> {
    let url = trusted_url(&candidate.asset.url)?;
    match download_at(&candidate.asset, &url, candidate.github.as_ref(), state) {
        Ok(archive) => Ok((archive, candidate.source)),
        Err(DownloadFailure::Invalid(error)) => Err(error.into()),
        Err(DownloadFailure::Network(error)) => {
            let Some(fallback) = &candidate.fallback else {
                return Err(error.into());
            };
            let archive = download_at(
                &candidate.asset,
                fallback,
                candidate.fallback_github.as_ref(),
                state,
            )
            .map_err(|error| match error {
                DownloadFailure::Invalid(error) | DownloadFailure::Network(error) => error,
            })?;
            Ok((
                archive,
                if candidate.source == "primary" {
                    "fallback"
                } else {
                    "primary"
                },
            ))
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

#[derive(Clone, Debug)]
struct GitHubRelease {
    owner: String,
    repo: String,
    tag: Option<String>,
}

fn safe_release_part(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_' | b'+'))
}

impl GitHubRelease {
    // Only a configured fallback manifest can opt into GitHub's release redirects.
    fn parse(value: &str) -> Option<Self> {
        let url = trusted_url(value).ok()?;
        if url.scheme() != "https" || url.host_str() != Some("github.com") {
            return None;
        }
        let parts: Vec<_> = url.path_segments()?.collect();
        let [owner, repo, "releases", kind, next, "latest.json"] = parts.as_slice() else {
            return None;
        };
        if !safe_release_part(owner) || !safe_release_part(repo) {
            return None;
        }
        let tag = match (*kind, *next) {
            ("latest", "download") => None,
            ("download", tag) if safe_release_part(tag) => Some(tag.to_owned()),
            _ => return None,
        };
        Some(Self {
            owner: (*owner).to_owned(),
            repo: (*repo).to_owned(),
            tag,
        })
    }

    fn allows_github(&self, url: &Url, name: &str) -> bool {
        if !safe_release_part(name)
            || trusted_url(url.as_str()).is_err()
            || url.scheme() != "https"
            || url.host_str() != Some("github.com")
        {
            return false;
        }
        let Some(parts) = url.path_segments().map(|parts| parts.collect::<Vec<_>>()) else {
            return false;
        };
        match parts.as_slice() {
            [owner, repo, "releases", "latest", "download", file] => {
                self.tag.is_none() && *owner == self.owner && *repo == self.repo && *file == name
            }
            [owner, repo, "releases", "download", tag, file] => {
                *owner == self.owner
                    && *repo == self.repo
                    && safe_release_part(tag)
                    && self.tag.as_deref().is_none_or(|expected| expected == *tag)
                    && *file == name
            }
            _ => false,
        }
    }
}

const GAMEPAD_DRIVER: &str = "https://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/ViGEmBus_1.22.0_x64_x86_arm64.exe";

#[cfg(feature = "market")]
pub(crate) fn gamepad_driver() -> Result<Vec<u8>, &'static str> {
    let url = trusted_url(GAMEPAD_DRIVER)?;
    let release = GitHubRelease {
        owner: "nefarius".into(),
        repo: "ViGEmBus".into(),
        tag: Some("v1.22.0".into()),
    };
    let mut bytes = Vec::new();
    request(&url, 6_278_576, Duration::from_secs(90), Some(&release), |chunk| {
        bytes.extend_from_slice(chunk);
        Ok(())
    })?;
    Ok(bytes)
}

fn github_redirects(
    initial: &Url,
    github: &GitHubRelease,
    mut get: impl FnMut(&Url) -> Result<Option<String>, &'static str>,
) -> Result<(), &'static str> {
    const INVALID: &str = "Untrusted GitHub release redirect";
    let name = initial
        .path_segments()
        .and_then(|mut parts| parts.next_back())
        .ok_or(INVALID)?;
    if !(name == "latest.json" || name == "latest.json.sig" || name.ends_with(".zip") || initial.as_str() == GAMEPAD_DRIVER)
        || !github.allows_github(initial, name)
    {
        return Err(INVALID);
    }
    let mut current = initial.clone();
    // At most five redirects, including any CDN redirects.
    for remaining in (0..=5).rev() {
        let Some(location) = get(&current)? else {
            return Ok(());
        };
        if remaining == 0 || location.len() > 8192 || location.bytes().any(|b| b.is_ascii_control())
        {
            return Err(INVALID);
        }
        let next = current.join(&location).map_err(|_| INVALID)?;
        if next.as_str().len() > 8192
            || next.scheme() != "https"
            || next.port().is_some()
            || !next.username().is_empty()
            || next.password().is_some()
            || next.fragment().is_some()
        {
            return Err(INVALID);
        }
        match next.host_str() {
            Some("github.com") => {
                // A CDN may not redirect back to GitHub, and a resolved tag cannot change.
                if current.host_str() != Some("github.com")
                    || !github.allows_github(&next, name)
                    || (current.path().contains("/releases/download/")
                        && current.path() != next.path())
                {
                    return Err(INVALID);
                }
            }
            Some("release-assets.githubusercontent.com") => {}
            _ => return Err(INVALID),
        }
        current = next;
    }
    Err(INVALID)
}

// Each hop exposes its Location without enabling WinHTTP automatic redirects.
fn github_get_once(
    url: &Url,
    limit: usize,
    deadline: Instant,
    receive: &mut impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<Option<String>, &'static str> {
    http::get_once(
        url.host_str().ok_or("Invalid preview update host")?,
        &url[url::Position::BeforePath..url::Position::AfterQuery],
        url.port(),
        "*/*",
        limit,
        deadline,
        true,
        receive,
    )
}
fn request(
    url: &Url,
    limit: usize,
    timeout: Duration,
    github: Option<&GitHubRelease>,
    mut receive: impl FnMut(&[u8]) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    if let Some(github) = github {
        let deadline = Instant::now() + timeout;
        return github_redirects(url, github, |url| {
            github_get_once(url, limit, deadline, &mut receive)
        });
    }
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

fn read(url: &str, limit: usize, github: Option<&GitHubRelease>) -> Result<Vec<u8>, &'static str> {
    let mut result = Vec::new();
    request(
        &trusted_url(url)?,
        limit,
        Duration::from_secs(25),
        github,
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
    use std::{net::TcpListener, sync::atomic::AtomicBool, thread};

    const PUBLIC_KEY: &str = "Z4DzlSE83k37PpyjOPDKsuvz8qYMwhz1Yl0ggV9Mn08=";
    const MANIFEST: &str = "{\"id\":\"com.yoyofx.superpoe.nshpreview\",\"version\":\"1.2.3\",\"platforms\":{\"windows-x86_64\":{\"url\":\"preview.zip\",\"size\":4,\"sha256\":\"94ee059335e587e501cc4bf90613e0814f00a7b08bc7c648fd865a2af6a22cc2\"}}}\n";
    const SIGNATURE: &str =
        "xC2Hq7OujQ7Qk4bnsbZK4dd9psi4Du/oZjpBVxgwVWlh6kW9spYzwMxN6+NVXcyQ87X/R0P5bn1noJxaHXzzAg==";

    struct Server {
        url: String,
        requests: Arc<Mutex<Vec<String>>>,
        stop: Arc<AtomicBool>,
        thread: Option<thread::JoinHandle<()>>,
    }

    impl Server {
        fn new(responses: Vec<(&str, &[u8])>) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.set_nonblocking(true).unwrap();
            let url = format!("http://{}/latest.json", listener.local_addr().unwrap());
            let responses: Vec<_> = responses
                .into_iter()
                .map(|(path, body)| (path.to_owned(), body.to_vec()))
                .collect();
            let requests = Arc::new(Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicBool::new(false));
            let observed = requests.clone();
            let stopped = stop.clone();
            let thread = thread::spawn(move || {
                while !stopped.load(Ordering::Acquire) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                            let mut request = [0u8; 4096];
                            let count = stream.read(&mut request).unwrap_or(0);
                            let text = String::from_utf8_lossy(&request[..count]);
                            let path = text.split_whitespace().nth(1).unwrap_or("").to_owned();
                            observed.lock().unwrap().push(path.clone());
                            let response =
                                responses.iter().find(|(candidate, _)| *candidate == path);
                            let (status, body) = match response {
                                Some((_, body)) => ("200 OK", body.as_slice()),
                                None => ("503 Unavailable", &b""[..]),
                            };
                            let _ = write!(
                                stream,
                                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                body.len()
                            );
                            let _ = stream.write_all(body);
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(5))
                        }
                        Err(_) => break,
                    }
                }
            });
            Self {
                url,
                requests,
                stop,
                thread: Some(thread),
            }
        }

        fn requests(&self) -> Vec<String> {
            self.requests.lock().unwrap().clone()
        }
    }

    impl Drop for Server {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Release);
            self.thread.take().unwrap().join().unwrap();
        }
    }

    fn metadata() -> Vec<(&'static str, &'static [u8])> {
        vec![
            ("/latest.json", MANIFEST.as_bytes()),
            ("/latest.json.sig", SIGNATURE.as_bytes()),
        ]
    }

    fn feed(primary: &Server, fallback: &Server, version: &str) -> Feed {
        Feed::new(
            Some(&primary.url),
            Some(&fallback.url),
            Some(PUBLIC_KEY),
            version,
        )
        .unwrap()
    }

    #[test]
    fn github_policy_is_enabled_only_for_a_recognized_fallback() {
        let latest = "https://github.com/owner/repo/releases/latest/download/latest.json";
        let tagged = "https://github.com/owner/repo/releases/download/v1.2.3/latest.json";
        assert!(GitHubRelease::parse(latest).is_some());
        assert!(GitHubRelease::parse(tagged).is_some());
        for bad in [
            "https://github.com/owner/repo/releases/latest",
            "https://github.com/owner/repo/releases/latest/download/latest.json?x=1",
            "https://github.com/owner/repo/releases/latest/download/latest.json#part",
            "https://github.com/owner/repo/releases/download/v1%2Ftest/latest.json",
            "http://github.com/owner/repo/releases/latest/download/latest.json",
            "https://github.com.evil/owner/repo/releases/latest/download/latest.json",
            "https://user@github.com/owner/repo/releases/latest/download/latest.json",
            "https://github.com:444/owner/repo/releases/latest/download/latest.json",
        ] {
            assert!(GitHubRelease::parse(bad).is_none(), "{bad}");
        }
        let plain = "https://mirror.example/latest.json";
        let fallback = Feed::new(Some(plain), Some(latest), Some(PUBLIC_KEY), "0.1.0").unwrap();
        assert!(fallback.fallback_github.is_some());
        let primary = Feed::new(Some(latest), Some(plain), Some(PUBLIC_KEY), "0.1.0").unwrap();
        assert!(primary.fallback_github.is_none());
        let primary_only = Feed::new(Some(latest), None, Some(PUBLIC_KEY), "0.1.0").unwrap();
        assert!(primary_only.fallback_github.is_none());
    }

    #[test]
    fn github_redirects_keep_repository_asset_and_signed_cdn_query() {
        for name in ["latest.json", "latest.json.sig", "preview.zip"] {
            let manifest = "https://github.com/owner/repo/releases/latest/download/latest.json";
            let policy = GitHubRelease::parse(manifest).unwrap();
            let initial = Url::parse(&format!(
                "https://github.com/owner/repo/releases/latest/download/{name}"
            ))
            .unwrap();
            let mut visited = Vec::new();
            github_redirects(&initial, &policy, |url| {
                visited.push(url.as_str().to_owned());
                match visited.len() {
                    1 => Ok(Some(format!("/owner/repo/releases/download/v1.2.3/{name}"))),
                    2 => Ok(Some(
                        "https://release-assets.githubusercontent.com/asset/123?sig=secret%2Fvalue"
                            .into(),
                    )),
                    3 => Ok(None),
                    _ => panic!("unexpected request"),
                }
            })
            .unwrap();
            assert_eq!(visited.len(), 3);
            assert!(visited[1].ends_with(&format!("/v1.2.3/{name}")));
            assert!(visited[2].ends_with("?sig=secret%2Fvalue"));
        }
    }

    #[test]
    fn github_redirects_reject_untrusted_locations_and_bound_loops() {
        let initial =
            Url::parse("https://github.com/owner/repo/releases/latest/download/latest.json")
                .unwrap();
        let policy = GitHubRelease::parse(initial.as_str()).unwrap();
        for bad in [
            "https://elsewhere.example/asset",
            "https://release-assets.githubusercontent.com.evil/asset",
            "http://release-assets.githubusercontent.com/asset",
            "https://release-assets.githubusercontent.com:444/asset",
            "https://user@release-assets.githubusercontent.com/asset",
            "https://release-assets.githubusercontent.com/asset#fragment",
            "https://github.com/other/repo/releases/download/v1/latest.json",
            "https://github.com/owner/other/releases/download/v1/latest.json",
            "https://github.com/owner/repo/releases/download/v1/other.json",
            "https://github.com/owner/repo/releases/download/v1/latest.json?x=1",
            "https://github.com/owner/repo/releases/download/v1/latest.json\r\nInjected: x",
        ] {
            let mut count = 0;
            assert_eq!(
                github_redirects(&initial, &policy, |_| {
                    count += 1;
                    Ok(Some(bad.into()))
                }),
                Err("Untrusted GitHub release redirect"),
                "{bad}"
            );
            assert_eq!(count, 1);
        }
        let oversized = format!(
            "https://release-assets.githubusercontent.com/{}",
            "x".repeat(8192)
        );
        assert!(github_redirects(&initial, &policy, |_| Ok(Some(oversized.clone()))).is_err());
        let mut count = 0;
        assert!(
            github_redirects(&initial, &policy, |_| {
                count += 1;
                Ok(Some(initial.as_str().into()))
            })
            .is_err()
        );
        assert_eq!(count, 6);
        let mut count = 0;
        assert!(
            github_redirects(&initial, &policy, |_| {
                count += 1;
                Ok(Some(
                    if count == 1 {
                        "https://release-assets.githubusercontent.com/asset?sig=x"
                    } else {
                        initial.as_str()
                    }
                    .into(),
                ))
            })
            .is_err()
        );
        assert_eq!(count, 2);
        let tag_url =
            Url::parse("https://github.com/owner/repo/releases/download/v1/latest.json").unwrap();
        let fixed = GitHubRelease::parse(tag_url.as_str()).unwrap();
        assert!(
            github_redirects(&tag_url, &fixed, |_| Ok(Some(
                "/owner/repo/releases/download/v2/latest.json".into()
            )))
            .is_err()
        );
        let other =
            Url::parse("https://github.com/other/repo/releases/latest/download/latest.json")
                .unwrap();
        assert!(
            github_redirects(&other, &policy, |_| panic!(
                "untrusted initial URL was requested"
            ))
            .is_err()
        );
    }

    #[test]
    fn github_single_hop_reads_location_and_query_without_following() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let location = format!("{base}/asset?sig=secret%2Fvalue");
        let expected_location = location.clone();
        let thread = thread::spawn(move || {
            let mut paths = Vec::new();
            for stream in listener.incoming().take(4) {
                let mut stream = stream.unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut bytes = [0u8; 4096];
                let count = stream.read(&mut bytes).unwrap();
                let text = String::from_utf8_lossy(&bytes[..count]);
                let path = text.split_whitespace().nth(1).unwrap().to_owned();
                paths.push(path.clone());
                if path == "/redirect" {
                    write!(stream, "HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                } else {
                    write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nTEST"
                    )
                    .unwrap();
                }
            }
            paths
        });
        let redirect = Url::parse(&format!("{base}/redirect")).unwrap();
        assert!(request(&redirect, 8, Duration::from_secs(10), None, |_| Ok(())).is_err());
        let mut bytes = Vec::new();
        assert_eq!(
            github_get_once(
                &redirect,
                8,
                Instant::now() + Duration::from_secs(10),
                &mut |chunk| {
                    bytes.extend_from_slice(chunk);
                    Ok(())
                }
            )
            .unwrap(),
            Some(expected_location.clone())
        );
        assert!(bytes.is_empty());
        let asset = Url::parse(&expected_location).unwrap();
        assert_eq!(
            github_get_once(
                &asset,
                8,
                Instant::now() + Duration::from_secs(10),
                &mut |chunk| {
                    bytes.extend_from_slice(chunk);
                    Ok(())
                }
            )
            .unwrap(),
            None
        );
        assert_eq!(bytes, b"TEST");
        assert_eq!(
            github_get_once(
                &asset,
                3,
                Instant::now() + Duration::from_secs(10),
                &mut |_| Ok(())
            ),
            Err("Network response exceeded the size limit")
        );
        assert_eq!(
            thread.join().unwrap(),
            [
                "/redirect",
                "/redirect",
                "/asset?sig=secret%2Fvalue",
                "/asset?sig=secret%2Fvalue"
            ]
        );
    }

    #[test]
    fn signed_metadata_and_download_fall_back_independently() {
        let failed = Server::new(vec![]);
        let mut replies = metadata();
        replies.push(("/preview.zip", b"TEST"));
        let mirror = Server::new(replies);
        let candidate = check_feed(&feed(&failed, &mirror, "0.1.0"), false, None)
            .unwrap()
            .unwrap();
        assert_eq!(candidate.source, "fallback");
        assert_eq!(candidate.asset.version, "1.2.3");
        let progress = TestProgress::default();
        progress.state.store(1, Ordering::Release);
        progress.received.store(999, Ordering::Release);
        let (file, source) = download_candidate(&candidate, Some(&progress)).unwrap();
        assert_eq!(source, "fallback");
        assert_eq!(fs::read(file.path()).unwrap(), b"TEST");
        assert_eq!(progress.received.load(Ordering::Acquire), 4);
        assert_eq!(
            validate_archive(file.path()),
            Err("Invalid Windows preview package layout")
        );
        assert!(failed.requests().contains(&"/latest.json".into()));
        assert!(mirror.requests().contains(&"/preview.zip".into()));

        let primary = Server::new(metadata());
        let candidate = check_feed(&feed(&primary, &mirror, "0.1.0"), false, None)
            .unwrap()
            .unwrap();
        let (file, source) = download_candidate(&candidate, None).unwrap();
        assert_eq!(source, "fallback");
        assert_eq!(fs::read(file.path()).unwrap(), b"TEST");
        assert!(primary.requests().contains(&"/preview.zip".into()));
    }

    #[test]
    fn integrity_failure_never_falls_back_and_same_version_is_testable() {
        let mut replies = metadata();
        replies.push(("/preview.zip", b"EVIL"));
        let primary = Server::new(replies);
        let mut replies = metadata();
        replies.push(("/preview.zip", b"TEST"));
        let mirror = Server::new(replies);
        let feed = feed(&primary, &mirror, "1.2.3");
        assert!(check_feed(&feed, false, None).unwrap().is_none());
        let candidate = check_feed(&feed, true, None).unwrap().unwrap();
        assert_eq!(
            download_candidate(&candidate, None).err().unwrap(),
            "Preview update archive verification failed"
        );
        assert!(mirror.requests().is_empty());

        let bad_signature = Server::new(vec![
            ("/latest.json", MANIFEST.as_bytes()),
            ("/latest.json.sig", b"bad"),
        ]);
        let invalid_feed = Feed::new(
            Some(&bad_signature.url),
            Some(&mirror.url),
            Some(PUBLIC_KEY),
            "0.1.0",
        )
        .unwrap();
        assert_eq!(
            check_feed(&invalid_feed, false, None).err().unwrap(),
            "Preview update signature verification failed"
        );
        assert!(mirror.requests().is_empty());
    }

    #[test]
    fn mirror_rejects_paths_and_cancellation_prevents_requests() {
        let primary = Server::new(metadata());
        let mirror = Server::new(metadata());
        let feed = feed(&primary, &mirror, "0.1.0");
        for name in [
            "../preview.zip",
            "https://other.invalid/preview.zip",
            "preview.zip?x=1",
            "preview.zip#x",
            "bad\\name.zip",
        ] {
            assert!(mirror_archive(feed.fallback.as_ref(), name).is_none());
        }
        assert!(mirror_archive(feed.fallback.as_ref(), "preview.zip").is_some());
        let cancelled = TestProgress::default();
        cancelled.state.store(2, Ordering::Release);
        assert_eq!(
            check_feed(&feed, true, Some(&cancelled)).err().unwrap(),
            "Download test cancelled"
        );
        assert!(primary.requests().is_empty());
        assert!(mirror.requests().is_empty());
    }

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
