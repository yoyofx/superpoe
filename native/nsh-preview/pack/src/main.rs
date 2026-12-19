mod icons;
mod images;
mod installer;
mod lua;
#[cfg(any(test, target_os = "macos"))]
mod macos;
mod resources;
mod verify;

use anyhow::{Context, Result, ensure};
use clap::{Parser, Subcommand};
use std::{
    env,
    fs::{self, File},
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    process::Command,
};
use tempfile::NamedTempFile;
use zip::{ZipWriter, write::SimpleFileOptions};

const EXE: &str = "superpoe-nsh-preview.exe";
const TREE: &str = "native/nsh-preview/target/tree";

fn app() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()
}

fn repo() -> &'static Path {
    app().ancestors().nth(2).unwrap()
}

fn version() -> Result<String> {
    let manifest: toml::Table = toml::from_str(&fs::read_to_string(app().join("Cargo.toml"))?)?;
    Ok(manifest["package"]["version"]
        .as_str()
        .context("missing app version")?
        .to_owned())
}

#[derive(Parser)]
#[command(about = "Build and verify NSH release packages from this checkout")]
struct Cli {
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    /// Invoked from build.rs on the freshly generated editor icon bundle.
    #[command(hide = true)]
    LiteIcons { dir: PathBuf },
    /// Build the Windows release and package its ZIP.
    Windows(WindowsArgs),
    /// Generate a per-user NSIS installer from the standalone Windows ZIP.
    Installer(installer::Installer),
    /// Verify packaged images and, for Lite, the compressed Lua bundle.
    Verify {
        zip: PathBuf,
        /// Verify a Lite package, including its compressed Lua bundle.
        #[arg(long)]
        lite: bool,
    },
    /// Build and sign the Apple Silicon preview ZIP.
    #[cfg(any(test, target_os = "macos"))]
    Macos(macos::Macos),
}

fn main() -> Result<()> {
    match Cli::parse().action {
        Action::LiteIcons { dir } => icons::compact(&dir),
        Action::Windows(args) => windows(args),
        Action::Installer(args) => installer::run(args),
        Action::Verify { zip, lite } => {
            verify::verify(&zip, lite)?;
            if lite {
                lua::verify_lite(&zip)?;
            }
            Ok(())
        }
        #[cfg(any(test, target_os = "macos"))]
        Action::Macos(args) => macos::run(args),
    }
}

#[derive(clap::Args)]
struct WindowsArgs {
    #[arg(long)]
    out: Option<PathBuf>,
    /// Reduce the size of images and Lua resources.
    #[arg(long, conflicts_with = "for_update")]
    lite: bool,
    /// Use Thin LTO and parallel code generation for local builds.
    #[arg(long, conflicts_with = "for_update")]
    fast: bool,
    /// Root the ZIP for a configured signed update feed.
    #[arg(long)]
    for_update: bool,
    #[arg(long)]
    offline: bool,
}

impl WindowsArgs {
    fn profile(&self) -> &'static str {
        if self.fast { "release-fast" } else { "release" }
    }

    fn suffix(&self) -> &'static str {
        if self.for_update {
            return "-update";
        }
        match (self.lite, self.fast) {
            (true, true) => "-lite-fast",
            (true, false) => "-lite",
            (false, true) => "-fast",
            (false, false) => "",
        }
    }
}

fn windows(args: WindowsArgs) -> Result<()> {
    let profile = args.profile();
    let suffix = args.suffix();
    let WindowsArgs {
        out,
        lite,
        for_update: update,
        offline,
        ..
    } = args;
    ensure!(cfg!(windows), "Build the Windows preview ZIP on Windows");
    if update {
        ensure!(
            ["SUPERPOE_NSH_UPDATE", "SUPERPOE_NSH_UPDATE_DEV"]
                .iter()
                .any(|p| {
                    ["URL", "PUBLIC_KEY"]
                        .iter()
                        .all(|k| env::var_os(format!("{p}_{k}")).is_some_and(|v| !v.is_empty()))
                }),
            "Set the NSH release or development update URL and public key before building an update ZIP"
        );
    }
    let target = app().join("target");
    let default = target.join(format!(
        "superpoe-nsh-preview-{}-windows-x64{suffix}.zip",
        version()?
    ));
    let output = std::path::absolute(out.unwrap_or(default))?;
    ensure!(
        !output.exists(),
        "Output already exists: {}",
        output.display()
    );
    let mut build = Command::new("cargo");
    build
        .current_dir(repo())
        .env("CARGO_TARGET_DIR", &target)
        .args([
            "+stable-x86_64-pc-windows-msvc",
            "build",
            "--profile",
            profile,
            "--locked",
            "--manifest-path",
        ])
        .arg(app().join("Cargo.toml"));
    if env::var_os("CARGO_BUILD_JOBS").is_none()
        && std::thread::available_parallelism().is_ok_and(|n| n.get() > 16)
    {
        build.env("CARGO_BUILD_JOBS", "16");
    }
    if lite {
        build.env("NSH_LITE_ICON_PACKER", env::current_exe()?);
    } else {
        build.env_remove("NSH_LITE_ICON_PACKER");
    }
    if offline {
        build.arg("--offline");
    }
    println!("Building NSH Windows x64 with profile {profile}");
    ensure!(build.status()?.success(), "NSH {profile} build failed");

    let parent = output.parent().context("invalid ZIP path")?;
    fs::create_dir_all(parent)?;
    let mut file = NamedTempFile::new_in(parent)?;
    let mut archive = ZipWriter::new(BufWriter::new(&mut file));
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(6));
    let prefix = if update { "superpoe-nsh-preview/" } else { "" };
    archive.start_file(format!("{prefix}{EXE}"), options)?;
    std::io::copy(
        &mut File::open(target.join(profile).join(EXE))?,
        &mut archive,
    )?;
    archive.start_file(format!("{prefix}nsh-preview-package.txt"), options)?;
    archive.write_all(b"com.yoyofx.superpoe.nshpreview\n")?;
    resources::pack(false, lite, |name, data| {
        archive.start_file(format!("{prefix}resources/{name}"), options)?;
        archive.write_all(data)?;
        Ok(())
    })?;
    archive.finish()?.flush()?;
    file.persist_noclobber(&output)?;
    println!("Windows x64 preview ZIP: {}", output.display());
    Ok(())
}

#[test]
fn windows_profiles_keep_local_and_release_packages_separate() {
    for (flags, profile, suffix) in [
        (&[][..], "release", ""),
        (&["--lite"], "release", "-lite"),
        (&["--for-update"], "release", "-update"),
        (&["--fast"], "release-fast", "-fast"),
        (
            &["--lite", "--fast", "--offline"],
            "release-fast",
            "-lite-fast",
        ),
    ] {
        let cli = Cli::try_parse_from(
            ["nsh-pack", "windows"]
                .into_iter()
                .chain(flags.iter().copied()),
        )
        .unwrap();
        let Action::Windows(args) = cli.action else {
            unreachable!()
        };
        assert_eq!((args.profile(), args.suffix()), (profile, suffix));
    }
    for flag in ["--fast", "--lite"] {
        assert!(Cli::try_parse_from(["nsh-pack", "windows", flag, "--for-update"]).is_err());
    }
}

#[test]
fn verify_cli_selects_lite_explicitly() {
    for (args, expected) in [
        (&["nsh-pack", "verify", "package.zip"][..], false),
        (&["nsh-pack", "verify", "package.zip", "--lite"][..], true),
    ] {
        let Action::Verify { lite, .. } = Cli::try_parse_from(args).unwrap().action else {
            unreachable!()
        };
        assert_eq!(lite, expected);
    }
}
