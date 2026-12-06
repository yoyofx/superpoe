//! Debug-only driver for the production updater without an AppKit session.
use crate::{
    LuaRuntime, library::Profile, macos_update::Updater, macos_version, preferences::UpdateChannel,
};
use serde_json::{Value, json};
use std::path::Path;

pub fn run(
    resources: &Path,
    root: &Path,
    runtime: LuaRuntime,
    command: &str,
) -> Result<Value, String> {
    if option_env!("SUPERPOE_NSH_MACOS_TEST_VERSION").is_none() {
        return Err("A local update test bundle is required".into());
    }
    if command == "--verify-local-update-profile" {
        let state = Profile::new(root).read()?;
        return Ok(
            json!({"version": macos_version(), "settings": state.settings,
            "buildIds": state.builds.iter().map(|build| &build["id"]).collect::<Vec<_>>() }),
        );
    }
    let updater = Updater::new(resources, root, runtime);
    if !updater.is_loopback_fixture() {
        return Err("Only loopback feeds are supported".into());
    }
    if command == "--verify-local-update-channel" {
        return match std::env::args().nth(2).as_deref() {
            Some("status") => updater.status(),
            Some("check") => updater.check(),
            Some("select-and-check") => {
                let channel = UpdateChannel::parse(json!({"channel": std::env::args().nth(3)}))?;
                updater.check()?;
                let status = updater.change_channel(channel)?;
                if updater.has_offer()? {
                    return Err("Switching channels did not invalidate the previous offer".into());
                }
                Ok(
                    json!({"status": status, "previousOfferCleared": true, "offer": updater.check()?}),
                )
            }
            _ => Err("Unknown channel fixture action".into()),
        };
    }
    if updater.check()?.is_null() {
        return Err("No update offered for Apple Silicon".into());
    }
    let installed = updater.install()?;
    updater.finish_on_exit()?;
    Ok(installed)
}
