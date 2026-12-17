//! Local PoE2 installation discovery. Never execute a candidate or traverse a drive.
use super::{Realm, wide};
use crate::{library, price_hotkey};
use std::{
    env,
    path::{Path, PathBuf},
    ptr,
};
use windows_sys::Win32::{
    Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives},
    System::Registry::*,
};

const EXECUTABLES: [&str; 8] = [
    "PathOfExile2.exe",
    "PathOfExile2_x64.exe",
    "PathOfExile2Steam.exe",
    "PathOfExile2_x64Steam.exe",
    "PathOfExile.exe",
    "PathOfExile_x64.exe",
    "PathOfExileSteam.exe",
    "PathOfExile_x64Steam.exe",
];

pub(super) fn realm_hint(path: &Path) -> Option<Realm> {
    price_hotkey::known_client_realm(path).or_else(|| {
        let path = path.to_string_lossy().to_ascii_lowercase();
        if ["wegame", "rail_apps", "腾讯", "流放之路"]
            .iter()
            .any(|s| path.contains(s))
        {
            Some(Realm::Cn)
        } else if path.contains("steamapps") || path.contains("grinding gear games") {
            Some(Realm::Global)
        } else {
            None
        }
    })
}

pub(super) fn executable(folder: &Path, realm: Realm) -> Option<PathBuf> {
    if !folder.is_absolute() {
        return None;
    }
    EXECUTABLES
        .iter()
        .map(|name| folder.join(name))
        .find(|exe| {
            price_hotkey::is_poe2_path(exe)
                && realm_hint(exe).is_none_or(|hint| hint == realm)
                && exe.is_file()
        })
}

pub(super) fn valid(folder: &Path, realm: Realm) -> bool {
    executable(folder, realm).is_some()
}

pub(super) fn inspect(folder: &Path, realm: Realm) -> Option<PathBuf> {
    ["", "Path of Exile 2", "poe2", "2002052"]
        .into_iter()
        .map(|name| {
            if name.is_empty() {
                folder.to_owned()
            } else {
                folder.join(name)
            }
        })
        .find(|dir| valid(dir, realm))
}

fn registry(root: HKEY, key: &str, field: &str) -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let mut bytes = (buffer.len() * 2) as u32;
    let result = unsafe {
        RegGetValueW(
            root,
            wide(key).as_ptr(),
            wide(field).as_ptr(),
            RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
            ptr::null_mut(),
            buffer.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    if result != 0 || bytes < 4 {
        return None;
    }
    let value = String::from_utf16(&buffer[..bytes as usize / 2 - 1]).ok()?;
    let path = PathBuf::from(value.trim().trim_matches('"'));
    path.is_absolute().then_some(path)
}

fn registry_install(realm: Realm) -> Option<PathBuf> {
    let products: &[&str] = match realm {
        Realm::Global => &[
            "Path of Exile 2",
            "Path of Exile 2_is1",
            "Steam App 2694490",
        ],
        Realm::Cn => &["流放之路：降临", "流放之路降临", "2002052"],
    };
    for (root, software) in [
        (HKEY_CURRENT_USER, "Software"),
        (HKEY_LOCAL_MACHINE, "Software"),
        (HKEY_LOCAL_MACHINE, r"Software\WOW6432Node"),
    ] {
        for product in products {
            let key = format!(r"{software}\Microsoft\Windows\CurrentVersion\Uninstall\{product}");
            if let Some(dir) =
                registry(root, &key, "InstallLocation").and_then(|path| inspect(&path, realm))
            {
                return Some(dir);
            }
        }
    }
    None
}

fn steam_folders(root: &Path) -> Vec<PathBuf> {
    let mut libraries = vec![root.to_owned()];
    if let Ok(vdf) = library::read_text(&root.join("steamapps/libraryfolders.vdf"), 1024 * 1024) {
        for line in vdf.lines() {
            let Some((key, value)) = line.trim().split_once(char::is_whitespace) else {
                continue;
            };
            if !key.eq_ignore_ascii_case("\"path\"") {
                continue;
            }
            if let Some(value) = value
                .trim()
                .strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
            {
                let dir = PathBuf::from(value.replace(r"\\", r"\"));
                if dir.is_absolute() && !libraries.contains(&dir) && libraries.len() < 128 {
                    libraries.push(dir);
                }
            }
        }
    }
    libraries
        .into_iter()
        .map(|dir| dir.join("steamapps/common/Path of Exile 2"))
        .collect()
}

pub(super) fn find_local(realm: Realm) -> Option<(PathBuf, &'static str)> {
    if let Some(dir) = registry_install(realm) {
        return Some((dir, "registry"));
    }
    if realm == Realm::Global {
        let programs = ["ProgramFiles(x86)", "ProgramFiles", "ProgramW6432"]
            .into_iter()
            .filter_map(env::var_os)
            .map(PathBuf::from);
        let steam = [
            registry(HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
            registry(
                HKEY_LOCAL_MACHINE,
                r"Software\WOW6432Node\Valve\Steam",
                "InstallPath",
            ),
            registry(HKEY_LOCAL_MACHINE, r"Software\Valve\Steam", "InstallPath"),
        ]
        .into_iter()
        .flatten()
        .chain(programs.clone().map(|dir| dir.join("Steam")));
        if let Some(dir) = steam
            .flat_map(|root| steam_folders(&root))
            .find(|folder| valid(folder, realm))
        {
            return Some((dir, "steam-library"));
        }
        for base in programs {
            let dir = base.join("Grinding Gear Games/Path of Exile 2");
            if valid(&dir, realm) {
                return Some((dir, "known-location"));
            }
        }
    }
    const DRIVE_FIXED: u32 = 3;
    let drives = unsafe { GetLogicalDrives() };
    let names: &[&str] = match realm {
        Realm::Cn => &["WeGameApps/rail_apps/2002052", "WeGameApps/rail_apps/poe2"],
        Realm::Global => &["Grinding Gear Games/Path of Exile 2"],
    };
    for i in 0..26 {
        if drives & (1 << i) == 0 {
            continue;
        }
        let root = format!("{}:\\", char::from(b'A' + i));
        if unsafe { GetDriveTypeW(wide(&root).as_ptr()) } != DRIVE_FIXED {
            continue;
        }
        for name in names {
            let dir = Path::new(&root).join(name);
            if valid(&dir, realm) {
                return Some((dir, "known-location"));
            }
        }
    }
    None
}

pub(super) fn detect(realm: Realm) -> Option<(PathBuf, &'static str)> {
    let mut clients = price_hotkey::running_clients();
    clients.sort_by_key(|(_, foreground)| !foreground);
    for (exe, _) in clients {
        if realm_hint(&exe).unwrap_or(Realm::Global) == realm && exe.is_file() {
            return Some((exe.parent()?.to_owned(), "running-client"));
        }
    }
    find_local(realm)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn checks_exact_child_and_realm_without_recursive_scan_or_poe1() {
        let root = tempfile::tempdir().unwrap();
        let game = root.path().join("2002052");
        fs::create_dir(&game).unwrap();
        fs::write(root.path().join("PathOfExile.exe"), []).unwrap();
        fs::write(game.join("PathOfExile_x64.exe"), []).unwrap();
        assert_eq!(inspect(root.path(), Realm::Cn), Some(game));
        assert_eq!(inspect(root.path(), Realm::Global), None);
        assert!(!valid(Path::new("poe2"), Realm::Cn));
    }

    #[test]
    fn reads_secondary_steam_library_with_spaces_and_escaped_separators() {
        let root = tempfile::tempdir().unwrap();
        let other = root.path().join("Steam Library");
        let folder = other.join("steamapps/common/Path of Exile 2");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("PathOfExile_x64Steam.exe"), []).unwrap();
        fs::create_dir(root.path().join("steamapps")).unwrap();
        fs::write(
            root.path().join("steamapps/libraryfolders.vdf"),
            format!(
                "\t\"path\"\t\"{}\"\r\n\"path\" \"relative\"",
                other.display().to_string().replace('\\', r"\\")
            ),
        )
        .unwrap();
        let dirs = steam_folders(root.path());
        assert_eq!(dirs.len(), 2);
        assert_eq!(dirs[1], folder);
        assert!(valid(&folder, Realm::Global));
        assert!(!valid(&folder, Realm::Cn));
    }
}
