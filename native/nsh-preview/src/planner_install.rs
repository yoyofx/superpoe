use crate::{bind, library};
use nsh_engine::HostChannel;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

fn install(directory: &Path, args: &Value) -> Result<PathBuf, String> {
    let content = crate::required_string(args, "content", 15_000_000)?;
    let build: Value = serde_json::from_str(content).map_err(|_| "Invalid game build content")?;
    if content.encode_utf16().count() > 5_000_000 || !build["name"].is_string() {
        return Err("Invalid game build content".into());
    }
    let name = crate::required_string(args, "fileName", 350)?;
    if !name.to_ascii_lowercase().ends_with(".build")
        || name.chars().any(|ch| {
            ch.is_control() || matches!(ch, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*')
        })
    {
        return Err("Invalid game build filename".into());
    }
    let target = directory.join(name);
    library::write_atomic(&target, content.as_bytes()).map_err(|error| error.to_string())?;
    Ok(target)
}

#[cfg(windows)]
fn documents() -> Result<PathBuf, String> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr};
    use windows_sys::Win32::UI::Shell::{FOLDERID_Documents, SHGetKnownFolderPath};

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoTaskMemFree(memory: *const std::ffi::c_void);
    }

    let mut path = ptr::null_mut();
    let result =
        unsafe { SHGetKnownFolderPath(&FOLDERID_Documents, 0, ptr::null_mut(), &mut path) };
    if result < 0 || path.is_null() {
        return Err("Could not locate the Documents directory".into());
    }
    let mut length = 0;
    unsafe {
        while *path.add(length) != 0 {
            length += 1;
        }
        let value = OsString::from_wide(std::slice::from_raw_parts(path, length));
        CoTaskMemFree(path.cast());
        Ok(PathBuf::from(value))
    }
}

#[cfg(not(windows))]
fn documents() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Documents"))
        .ok_or_else(|| "Could not locate the Documents directory".into())
}

fn planner_directory() -> Result<PathBuf, String> {
    Ok(documents()?
        .join("My Games")
        .join("Path of Exile 2")
        .join("BuildPlanner"))
}

pub fn register(host: &HostChannel) {
    bind(host, "build.installPlanner", |args| {
        let path = install(&planner_directory()?, &args)?;
        Ok(json!(path))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_and_replaces_a_build_file() {
        let temp = tempfile::tempdir().unwrap();
        let directory = temp.path().join("BuildPlanner");
        let path = install(
            &directory,
            &json!({"content":"{\"name\":\"one\"}", "fileName":"test.build"}),
        )
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "{\"name\":\"one\"}"
        );
        install(
            &directory,
            &json!({"content":"{\"name\":\"two\"}", "fileName":"test.build"}),
        )
        .unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), "{\"name\":\"two\"}");
    }

    #[test]
    fn refuses_invalid_payloads_and_paths() {
        let temp = tempfile::tempdir().unwrap();
        for name in [
            "../escape.build",
            "nested\\escape.build",
            "x:evil.build",
            "x?.build",
            "test.txt",
        ] {
            assert!(
                install(
                    temp.path(),
                    &json!({"content":"{\"name\":\"x\"}", "fileName":name})
                )
                .is_err()
            );
        }
        assert!(
            install(
                temp.path(),
                &json!({"content":"{\"name\":7}", "fileName":"x.build"})
            )
            .is_err()
        );
        assert!(std::fs::read_dir(temp.path()).unwrap().next().is_none());
    }
}
