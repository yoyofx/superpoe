use crate::{app, repo, resources};
use anyhow::{Context, Result, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
};
use url::Url;

const TRIPLE: &str = "aarch64-apple-darwin";
const ID: &str = "com.yoyofx.superpoe.nshpreview";
const NAME: &str = "SuperPoE2 NSH Preview";
const BIN: &str = "superpoe-nsh-preview";
const LUA: &str = "native/bin/darwin-arm64/luajit";

#[derive(clap::Args)]
pub struct Macos {
    #[arg(long)]
    out: Option<PathBuf>,
    #[arg(long)]
    offline: bool,
    #[arg(
        long,
        conflicts_with = "assistant_preview_test",
        value_name = "VERSION"
    )]
    local_update_test: Option<String>,
    #[arg(long)]
    assistant_preview_test: bool,
}

fn update_feed(version: &str, address: &str, key: &str, local: bool) -> Result<Value> {
    let url = Url::parse(address)?;
    let secure = if local {
        url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port().is_some_and(|p| p != 0)
    } else {
        url.scheme() == "https"
    };
    ensure!(
        secure
            && url.has_host()
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && url.path().ends_with("/latest.json"),
        "Expected an HTTPS latest.json URL (loopback HTTP only for local test builds)"
    );
    ensure!(
        BASE64_STANDARD.decode(key)?.len() == 32,
        "Expected a 32-byte macOS Ed25519 public key"
    );
    Ok(json!({"id":ID,"version":version,"url":address,"publicKey":key}))
}

fn info(version: &str, local: bool) -> Value {
    let mut plist = json!({
        "CFBundleIdentifier":ID, "CFBundleName":NAME, "CFBundleExecutable":BIN,
        "CFBundlePackageType":"APPL", "CFBundleVersion":version,"CFBundleShortVersionString":version,
        "LSMinimumSystemVersion":"14.0", "LSArchitecturePriority":["arm64"],
        "LSRequiresNativeExecution":true,"NSHighResolutionCapable":true,
        "CFBundleDocumentTypes":[{"CFBundleTypeName":"SuperPoE Build", "CFBundleTypeExtensions":["spoe"],
            "CFBundleTypeRole":"Viewer","LSHandlerRank":"Alternate"}]
    });
    if local {
        plist["NSAppTransportSecurity"] = json!({"NSAllowsLocalNetworking":true,
            "NSExceptionDomains":{"127.0.0.1":{"NSExceptionAllowsInsecureHTTPLoads":true}}});
    }
    plist
}

fn executable(path: &Path) -> Result<()> {
    let mut header = [0u8; 16];
    fs::File::open(path)?.read_exact(&mut header)?;
    ensure!(
        header[..4] == 0xfeedfacfu32.to_le_bytes()
            && header[4..8] == 0x0100000cu32.to_le_bytes()
            && header[12..] == 2u32.to_le_bytes(),
        "Expected an arm64 Mach-O executable: {}",
        path.display()
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

fn run_command(command: &mut Command) -> Result<()> {
    ensure!(
        command.status()?.success(),
        "Failed to run {}",
        command.get_program().to_string_lossy()
    );
    Ok(())
}

pub fn run(args: Macos) -> Result<()> {
    ensure!(
        cfg!(all(target_os = "macos", target_arch = "aarch64")),
        "Build on Apple Silicon"
    );
    let os = Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()?;
    ensure!(
        os.status.success()
            && std::str::from_utf8(&os.stdout)?
                .split('.')
                .next()
                .unwrap_or("")
                .parse::<u32>()?
                >= 14,
        "Requires macOS 14+"
    );
    let local = args.local_update_test.is_some();
    let version = args.local_update_test.unwrap_or(crate::version()?);
    ensure!(
        regex::Regex::new(r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")?
            .is_match(&version),
        "Expected major.minor.patch"
    );
    let mut updater = json!({});
    if !args.assistant_preview_test {
        for (channel, prefix) in [
            ("release", "SUPERPOE_NSH_MACOS_UPDATE"),
            ("dev", "SUPERPOE_NSH_MACOS_UPDATE_DEV"),
        ] {
            let url = env::var_os(format!("{prefix}_URL"));
            let key = env::var_os(format!("{prefix}_PUBLIC_KEY"));
            if url.is_none() && key.is_none() {
                continue;
            }
            updater[channel] = update_feed(
                &version,
                url.as_deref()
                    .and_then(|v| v.to_str())
                    .context("Missing macOS feed URL")?,
                key.as_deref()
                    .and_then(|v| v.to_str())
                    .context("Missing macOS feed public key")?,
                local,
            )?;
        }
    }
    ensure!(
        !local || updater != json!({}),
        "Configure at least one local macOS update feed"
    );
    let target = app().join("target");
    let suffix = if args.assistant_preview_test {
        "-assistant-preview-test"
    } else {
        ""
    };
    let output = std::path::absolute(
        args.out
            .unwrap_or_else(|| target.join(format!("{BIN}-{version}-macos-arm64{suffix}.zip"))),
    )?;
    ensure!(
        !output.exists(),
        "Output already exists: {}",
        output.display()
    );
    let mut build = Command::new("cargo");
    build
        .current_dir(repo())
        .env("CARGO_TARGET_DIR", &target)
        .env("MACOSX_DEPLOYMENT_TARGET", "14.0")
        .env_remove("SUPERPOE_NSH_MACOS_TEST_VERSION")
        .args([
            "+stable",
            "build",
            "--locked",
            "--target",
            TRIPLE,
            "--no-default-features",
            "--features",
            "tree,market",
            "--manifest-path",
        ])
        .arg(app().join("Cargo.toml"));
    let debug = local || args.assistant_preview_test;
    if !debug {
        build.arg("--release");
    }
    if args.offline {
        build.arg("--offline");
    }
    if local {
        build.env("SUPERPOE_NSH_MACOS_TEST_VERSION", &version);
    }
    run_command(&mut build)?;
    let parent = output.parent().context("invalid ZIP path")?;
    fs::create_dir_all(parent)?;
    let temp = tempfile::tempdir_in(parent)?;
    let bundle = temp.path().join(format!("{NAME}.app"));
    let contents = bundle.join("Contents");
    let resources = contents.join("Resources");
    let main = contents.join("MacOS").join(BIN);
    fs::create_dir_all(contents.join("MacOS"))?;
    fs::copy(
        target
            .join(TRIPLE)
            .join(if debug { "debug" } else { "release" })
            .join(BIN),
        &main,
    )?;
    executable(&main)?;
    plist::to_file_xml(contents.join("Info.plist"), &info(&version, local))?;
    resources::pack(true, false, |name, data| {
        let path = resources.join(name);
        fs::create_dir_all(path.parent().unwrap())?;
        fs::File::create_new(path)?.write_all(data)?;
        Ok(())
    })?;
    fs::create_dir_all(resources.join("nsh"))?;
    fs::write(
        resources.join("nsh/app.json"),
        serde_json::to_vec(&json!({"id":ID,"version":version}))?,
    )?;
    if updater != json!({}) {
        fs::create_dir_all(resources.join("nsh/assets"))?;
        fs::write(
            resources.join("nsh/assets/nsh-updater.json"),
            serde_json::to_vec(&updater)?,
        )?;
    }
    let lua = resources.join(LUA);
    executable(&lua)?;
    run_command(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--strict"])
            .arg(lua),
    )?;
    run_command(
        Command::new("/usr/bin/codesign")
            .args(["--force", "--sign", "-"])
            .arg(&bundle),
    )?;
    run_command(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(&bundle),
    )?;
    let archive = temp.path().join("preview.zip");
    run_command(
        Command::new("/usr/bin/ditto")
            .args([
                "-c",
                "-k",
                "--keepParent",
                "--norsrc",
                "--noextattr",
                "--noacl",
            ])
            .arg(bundle)
            .arg(&archive),
    )?;
    fs::hard_link(archive, &output)?;
    println!("Apple Silicon preview ZIP: {}", output.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_has_no_local_exception() -> Result<()> {
        let key = BASE64_STANDARD.encode([1; 32]);
        let local = "http://127.0.0.1:1234/latest.json";
        assert!(update_feed("1.0.0", local, &key, false).is_err());
        assert!(update_feed("1.0.0", local, &key, true).is_ok());
        assert!(update_feed("1.0.0", "https://example.org/latest.json", &key, false).is_ok());
        let mut xml = Vec::new();
        plist::to_writer_xml(&mut xml, &info("1.0.0", false))?;
        let readback: Value = plist::from_bytes(&xml)?;
        assert!(readback.get("NSAppTransportSecurity").is_none());
        assert_eq!(readback, info("1.0.0", false));
        Ok(())
    }
}
