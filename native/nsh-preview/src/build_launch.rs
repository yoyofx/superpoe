use crate::{bind, library};
use nsh_engine::HostChannel;
use serde_json::Value;
use std::path::Path;
#[cfg(windows)]
use {
    serde::Deserialize,
    serde_json::json,
    std::{
        ffi::OsStr,
        path::{Component, PathBuf, Prefix},
        sync::Mutex,
    },
};

#[cfg(windows)]
#[derive(Deserialize)]
struct Launch {
    args: Vec<String>,
    cwd: PathBuf,
}

fn is_build_argument(path: &Path) -> bool {
    !path.as_os_str().to_string_lossy().starts_with('-')
        && path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("spoe"))
}

#[cfg(windows)]
fn is_absolute_file_path(path: &Path) -> bool {
    path.is_absolute()
        && matches!(path.components().next(), Some(Component::Prefix(prefix)) if matches!(
            prefix.kind(), Prefix::Disk(_) | Prefix::UNC(..) | Prefix::VerbatimDisk(_) | Prefix::VerbatimUNC(..)
        ))
        && !path
            .components()
            .skip(1)
            .any(|part| part.as_os_str().to_string_lossy().contains(':'))
}

#[cfg(target_os = "macos")]
fn is_absolute_file_path(path: &Path) -> bool {
    path.is_absolute()
}

#[cfg(windows)]
fn launch_path(args: impl IntoIterator<Item = impl AsRef<OsStr>>, cwd: &Path) -> Option<PathBuf> {
    args.into_iter().find_map(|arg| {
        let path = Path::new(arg.as_ref());
        if !is_build_argument(path) {
            return None;
        }
        let path = if matches!(
            path.components().next(),
            Some(Component::Normal(_) | Component::CurDir | Component::ParentDir)
        ) {
            cwd.join(path)
        } else {
            path.to_path_buf()
        };
        is_absolute_file_path(&path).then_some(path)
    })
}

pub fn register(host: &HostChannel) {
    #[cfg(windows)]
    register_windows_launch(host);
    bind(host, "build.readLaunch", |args| {
        let path = Path::new(args.as_str().ok_or("Invalid .spoe file path")?);
        if !is_build_argument(path) || !is_absolute_file_path(path) {
            return Err("Invalid .spoe file path".into());
        }
        if !path.is_file() {
            return Err("The .spoe file was not found or is not a file".into());
        }
        Ok(Value::String(library::read_text(
            path,
            library::MAX_BUILD_BYTES,
        )?))
    });
}

#[cfg(target_os = "macos")]
pub fn with_macos_file_events(bundle: nsh_engine::Bundle) -> nsh_engine::Bundle {
    // Source bundles bypass nsh.json's fileTypes loader. Use the same marker
    // that loader adds so the engine accepts AppKit's local file URLs.
    let schemes = bundle.links.schemes().to_vec();
    bundle.with_url_schemes(
        schemes
            .into_iter()
            .chain([nsh_core::file_type::FILE_SCHEME.to_owned()]),
    )
}

#[cfg(windows)]
fn register_windows_launch(host: &HostChannel) {
    let cwd = std::env::current_dir().unwrap_or_default();
    let startup = Mutex::new(launch_path(std::env::args_os().skip(1), &cwd));
    bind(host, "build.launchPath", move |args| {
        let path = if args.is_null() {
            startup
                .lock()
                .map_err(|_| "Build launch is unavailable")?
                .take()
        } else {
            let launch: Launch =
                serde_json::from_value(args).map_err(|_| "Invalid build launch")?;
            launch_path(launch.args, &launch.cwd)
        };
        Ok(json!(
            path.and_then(|path| path.into_os_string().into_string().ok())
        ))
    });
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn accepts_absolute_paths_and_resolves_relative_to_sender() {
        let cwd = Path::new(r"C:\incoming");
        assert_eq!(
            launch_path(["--smoke", r".\构筑 one.SPOE"], cwd),
            Some(cwd.join(r".\构筑 one.SPOE"))
        );
        let absolute = r"D:\from Explorer\build.spoe";
        assert_eq!(launch_path([absolute], cwd), Some(PathBuf::from(absolute)));
        assert_eq!(launch_path(["build.spoe"], Path::new("")), None);
    }

    #[test]
    fn ignores_non_builds_and_non_file_namespaces() {
        let cwd = Path::new(r"C:\incoming");
        for arg in [
            "--ignore.spoe",
            "build.spoe-backup",
            "https://example.invalid/build.spoe",
            r"C:build.spoe",
            r"\build.spoe",
            r"\\.\pipe\build.spoe",
            r"C:\file:stream.spoe",
        ] {
            assert_eq!(launch_path([arg], cwd), None, "{arg}");
        }
    }
}
