use std::{
    collections::{BTreeSet, HashSet},
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
};

use anyhow::{Context, Result, bail, ensure};
use clap::Args;
use sha2::{Digest, Sha256};
use tempfile::{Builder, NamedTempFile};
use zip::ZipArchive;

#[derive(Args)]
pub struct Installer {
    #[arg(long)]
    zip: PathBuf,
    #[arg(long)]
    makensis: Option<PathBuf>,
    #[arg(long)]
    legacy_zip: Option<PathBuf>,
    #[arg(long)]
    version: Option<String>,
    #[arg(long)]
    out: Option<PathBuf>,
}

fn reserved_component(part: &str) -> bool {
    let base = part.split('.').next().unwrap_or_default().trim_end();
    let base = base.to_ascii_uppercase();
    if matches!(
        base.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return true;
    }
    if let Some(suffix) = base
        .strip_prefix("COM")
        .or_else(|| base.strip_prefix("LPT"))
    {
        return matches!(
            suffix,
            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
        );
    }
    false
}

fn checked_name(name: &str) -> Result<String> {
    let valid = !name.is_empty()
        && name.split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && !part.ends_with(' ')
                && !part.ends_with('.')
                && !reserved_component(part)
                && !part.chars().any(|character| {
                    character <= '\u{1f}'
                        || matches!(character, '<' | '>' | ':' | '"' | '\\' | '|' | '?' | '*')
                })
        });
    ensure!(valid, "Invalid preview ZIP path: {name:?}");
    let folded = name.to_lowercase();
    ensure!(
        folded == crate::EXE || name.starts_with("resources/"),
        "Invalid preview ZIP path: {name:?}"
    );
    Ok(folded)
}

fn write_bom(path: &Path, data: &str) -> Result<()> {
    let mut file = File::create(path).with_context(|| format!("Creating {}", path.display()))?;
    file.write_all(b"\xef\xbb\xbf")?;
    file.write_all(data.as_bytes())?;
    Ok(())
}

fn inventory(path: &Path, paths: &BTreeSet<String>) -> Result<()> {
    let mut text = String::new();
    for name in paths {
        text.push_str(&name.replace('/', "\\"));
        text.push('\n');
    }
    write_bom(path, &text)
}

fn installed_path(path: &str) -> String {
    format!(
        "\"$INSTDIR\\{}\"",
        path.replace('/', "\\").replace('$', "$$")
    )
}

fn stage(archive: &Path, payload: &Path, includes: Option<&Path>) -> Result<BTreeSet<String>> {
    let file = File::open(archive).with_context(|| format!("Opening {}", archive.display()))?;
    let mut zip =
        ZipArchive::new(file).with_context(|| format!("Reading {}", archive.display()))?;
    ensure!(!zip.has_duplicate_names(), "Duplicate preview ZIP entry");
    let mut names = HashSet::new();
    let mut paths = BTreeSet::new();
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index)?;
        let name = entry.name()?.into_owned();
        if name == "nsh-preview-package.txt" || entry.is_dir() {
            continue;
        }
        let folded = checked_name(&name)?;
        ensure!(names.insert(folded), "Duplicate preview ZIP path: {name:?}");
        let destination = name
            .split('/')
            .fold(payload.to_path_buf(), |parent, part| parent.join(part));
        fs::create_dir_all(
            destination
                .parent()
                .context("Archive entry without parent")?,
        )?;
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .with_context(|| format!("Creating {}", destination.display()))?;
        io::copy(&mut entry, &mut output).with_context(|| format!("Extracting {name:?}"))?;
        paths.insert(name);
    }

    let mut required = vec![
        crate::EXE,
        "resources/native/bin/win32-x64/luajit.exe",
        "resources/native/bin/win32-x64/lua51.dll",
        "resources/native/nsh-preview/target/tree/index.html",
        "resources/public/pob-lua/manifest.json",
        "resources/public/superpoe-lua/manifest.json",
    ];
    let packed = [
        "resources/public/pob-lua/nsh_packed_data.lua",
        "resources/public/pob-lua/nsh-data-v1.lzms",
    ];
    if packed.iter().any(|name| names.contains(*name)) {
        required.extend(packed);
    }
    for name in required {
        ensure!(
            names.contains(name),
            "Missing required preview resource: {name}"
        );
    }

    if let Some(includes) = includes {
        paths.insert("install-files.txt".into());
        inventory(&payload.join("install-files.txt"), &paths)?;
        let mut directories = BTreeSet::new();
        for name in &paths {
            let mut current = name.as_str();
            while let Some((parent, _)) = current.rsplit_once('/') {
                directories.insert(parent.to_owned());
                current = parent;
            }
        }
        let files: String = paths
            .iter()
            .filter(|name| name.as_str() != crate::EXE)
            .map(|name| format!("Delete {}\n", installed_path(name)))
            .collect();
        let checks: String = directories
            .iter()
            .map(|name| {
                format!(
                    "!insertmacro RequireOrdinaryDirectory {}\n",
                    installed_path(name)
                )
            })
            .collect();
        let mut remove: Vec<_> = directories.iter().collect();
        remove.sort_by(|left, right| {
            right
                .matches('/')
                .count()
                .cmp(&left.matches('/').count())
                .then(left.cmp(right))
        });
        let remove: String = remove
            .iter()
            .map(|name| format!("RMDir {}\n", installed_path(name)))
            .collect();
        write_bom(&includes.join("files.nsh"), &files)?;
        write_bom(&includes.join("directories.nsh"), &remove)?;
        write_bom(&includes.join("check-dirs.nsh"), &checks)?;
    }
    Ok(paths)
}

fn numeric_version(version: &str) -> bool {
    let parts: Vec<_> = version.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

pub fn run(args: Installer) -> Result<()> {
    if !cfg!(windows) {
        bail!("Build the preview installer on Windows");
    }
    let version = match args.version {
        Some(value) => value,
        None => crate::version()?,
    };
    ensure!(
        numeric_version(&version),
        "NSIS setup requires a numeric major.minor.patch version"
    );
    let name = format!("superpoe-nsh-preview-{version}-windows-x64-setup.exe");
    let output = args
        .out
        .unwrap_or_else(|| crate::app().join("target").join(&name));
    let output = if output.is_absolute() {
        output
    } else {
        std::env::current_dir()?.join(output)
    };
    ensure!(
        !output.exists(),
        "Output already exists: {}",
        output.display()
    );
    let parent = output.parent().context("Output has no parent")?;
    fs::create_dir_all(parent)?;
    let temporary = Builder::new().prefix("ns-").tempdir()?;
    let staging = temporary.path();
    let payload = staging.join("payload");
    let installer = staging.join(name);
    stage(&args.zip, &payload, Some(staging))?;
    let legacy_inventory = staging.join("legacy-files.txt");
    let legacy_hash = if let Some(archive) = &args.legacy_zip {
        let legacy = staging.join("legacy");
        let paths = stage(archive, &legacy, None)?;
        inventory(&legacy_inventory, &paths)?;
        let mut executable = File::open(legacy.join(crate::EXE))?;
        let mut digest = Sha256::new();
        io::copy(&mut executable, &mut digest)?;
        format!("{:x}", digest.finalize())
    } else {
        write_bom(&legacy_inventory, "")?;
        "none".to_owned()
    };
    let makensis = args.makensis.unwrap_or_else(|| PathBuf::from("makensis"));
    let status = Command::new(&makensis)
        .arg("/V2")
        .arg("/WX")
        .arg(format!("/DVERSION={version}"))
        .arg(format!("/DOUTPUT={}", installer.display()))
        .arg(format!("/DPAYLOAD={}", payload.display()))
        .arg(format!(
            "/DDELETE_FILES={}",
            staging.join("files.nsh").display()
        ))
        .arg(format!(
            "/DREMOVE_DIRS={}",
            staging.join("directories.nsh").display()
        ))
        .arg(format!(
            "/DCHECK_DIRS={}",
            staging.join("check-dirs.nsh").display()
        ))
        .arg(format!("/DLEGACY_FILES={}", legacy_inventory.display()))
        .arg(format!("/DLEGACY_HASH={legacy_hash}"))
        .arg(crate::app().join("installer-windows.nsi"))
        .status()
        .with_context(|| {
            format!(
                "Running {}; install NSIS 3 or pass --makensis",
                makensis.display()
            )
        })?;
    ensure!(status.success(), "NSIS failed with {status}");
    let mut source =
        File::open(&installer).context("NSIS did not produce the expected installer")?;
    let mut ready = NamedTempFile::new_in(parent)?;
    io::copy(&mut source, &mut ready)?;
    ready.flush()?;
    ready
        .persist_noclobber(&output)
        .with_context(|| format!("Publishing {}", output.display()))?;
    println!("Windows x64 per-user setup: {}", output.display());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{ZipWriter, write::SimpleFileOptions};

    const REQUIRED: &[&str] = &[
        crate::EXE,
        "resources/native/bin/win32-x64/luajit.exe",
        "resources/native/bin/win32-x64/lua51.dll",
        "resources/native/nsh-preview/target/tree/index.html",
        "resources/public/pob-lua/manifest.json",
        "resources/public/superpoe-lua/manifest.json",
    ];

    fn archive(path: &Path, names: &[&str]) {
        let mut zip = ZipWriter::new(File::create(path).unwrap());
        for name in names {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(b"fixture").unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn paths_reject_windows_escapes_and_devices() {
        for invalid in [
            "/resources/a",
            "resources/../x",
            "resources/./x",
            "resources//a",
            "resources/a.",
            "resources/a ",
            "resources/CON.txt",
            "resources/COM¹",
            "resources/a:b",
            "resources/a\\b",
            "resources/\"evil\"",
            "evil",
        ] {
            assert!(checked_name(invalid).is_err(), "{invalid}");
        }
        assert!(checked_name("resources/path/$a.txt").is_ok());
        assert_eq!(
            installed_path("resources/path/$a.txt"),
            "\"$INSTDIR\\resources\\path\\$$a.txt\""
        );
    }

    #[test]
    fn stages_required_files_and_bom_inventory() {
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("test.zip");
        let mut names = REQUIRED.to_vec();
        names.push("resources/data/$name.txt");
        archive(&input, &names);
        let payload = temp.path().join("payload");
        stage(&input, &payload, Some(temp.path())).unwrap();
        assert!(
            fs::read(payload.join("install-files.txt"))
                .unwrap()
                .starts_with(b"\xef\xbb\xbf")
        );
        let include = fs::read_to_string(temp.path().join("files.nsh")).unwrap();
        assert!(include.contains("$$name.txt"));
        assert!(!include.contains("Delete \"$INSTDIR\\superpoe-nsh-preview.exe\""));
    }

    #[test]
    fn rejects_duplicates_and_incomplete_packed_data() {
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("test.zip");
        let mut names = REQUIRED.to_vec();
        names.push("resources/PUBLIC/pob-lua/manifest.json");
        archive(&input, &names);
        assert!(stage(&input, &temp.path().join("duplicate"), None).is_err());
        let input = temp.path().join("packed.zip");
        let mut names = REQUIRED.to_vec();
        names.push("resources/public/pob-lua/nsh-data-v1.lzms");
        archive(&input, &names);
        assert!(stage(&input, &temp.path().join("incomplete"), None).is_err());
    }

    #[test]
    fn version_requires_three_numeric_components() {
        assert!(numeric_version("1.02.3"));
        for invalid in ["1.2", "1.2.3.4", "1.2.-3", "1.2.3-beta", "1.2.３"] {
            assert!(!numeric_version(invalid), "{invalid}");
        }
    }
}
