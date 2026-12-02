//! Debug-only driver for signed loopback bundle updates without an AppKit session.
use crate::{ID, http, library::Profile, macos_data_dir, macos_update_config, macos_version};
use nsh_updater::{Config, Download, install::Installation};
use serde_json::{Value, json};
use std::{path::Path, time::Duration};
use url::Url;

const MAX_ARCHIVE: usize = 512 * 1024 * 1024;

pub fn run(resources: &Path, command: &str) -> Result<Value, String> {
    if option_env!("SUPERPOE_NSH_MACOS_TEST_VERSION").is_none() {
        return Err("A local update test bundle is required".into());
    }
    let bytes = macos_update_config(resources).ok_or("Missing local updater configuration")?;
    let config = Config::parse(&bytes).map_err(|error| error.to_string())?;
    let url = Url::parse(&config.manifest_url()).map_err(|error| error.to_string())?;
    let Some(port) = url
        .port()
        .filter(|_| url.scheme() == "http" && url.host_str() == Some("127.0.0.1"))
    else {
        return Err("Only a loopback feed is supported".into());
    };
    if command == "--verify-local-update-profile" {
        let root = macos_data_dir().ok_or("Missing isolated HOME")?;
        let state = Profile::new(&root).read()?;
        return Ok(
            json!({"version": macos_version(), "settings": state.settings,
            "buildIds": state.builds.iter().map(|build| &build["id"]).collect::<Vec<_>>() }),
        );
    }

    let fetch = |address: &str, max: usize, accept: &str| -> Result<Vec<u8>, String> {
        let address = Url::parse(address).map_err(|error| error.to_string())?;
        if address.origin() != url.origin()
            || !address.username().is_empty()
            || address.password().is_some()
            || address.query().is_some()
            || address.fragment().is_some()
        {
            return Err("Unexpected loopback update address".into());
        }
        http::get_bytes(
            "127.0.0.1",
            address.path(),
            Some(port),
            accept,
            max,
            Duration::from_secs(90),
        )
        .map_err(str::to_owned)
    };
    let manifest = fetch(url.as_str(), 64 * 1024, "application/json")?;
    let signature_url = config
        .signature_url()
        .ok_or("Missing manifest signature URL")?;
    let signature = fetch(&signature_url, 4096, "text/plain")?;
    let candidate = config
        .check(&manifest, Some(&signature), &nsh_updater::platform())
        .map_err(|error| error.to_string())?
        .ok_or("No update offered for Apple Silicon")?;
    let limit = candidate
        .size
        .and_then(|size| usize::try_from(size).ok())
        .filter(|size| *size <= MAX_ARCHIVE)
        .ok_or("Missing or oversized update size")?;
    let sha256 = candidate.sha256.as_ref().ok_or("Missing archive hash")?;
    let archive = fetch(&candidate.url, limit, "application/zip")?;
    let mut check = Download::new(sha256, candidate.size);
    check.update(&archive).map_err(|error| error.to_string())?;
    check.finish().map_err(|error| error.to_string())?;

    let temp = tempfile::tempdir().map_err(|error| error.to_string())?;
    let path = temp.path().join("candidate.zip");
    std::fs::write(&path, archive).map_err(|error| error.to_string())?;
    let installation =
        Installation::current(ID, &bytes).ok_or("No installed app at the fixture path")?;
    let staged = installation
        .stage(&path)
        .map_err(|error| error.to_string())?;
    staged.finish().map_err(|error| error.to_string())?;
    Ok(json!({"version": candidate.version, "archiveSha256": sha256}))
}
