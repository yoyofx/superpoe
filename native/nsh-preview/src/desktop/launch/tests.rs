use super::*;
use std::{
    cell::Cell,
    ffi::OsStr,
    fs,
    path::{Path, PathBuf},
};

fn save_global(profile: &Path, folder: &Path) {
    fs::write(
        profile.join("game-directory-global.v1.json"),
        serde_json::to_vec(folder).unwrap(),
    )
    .unwrap();
}

#[test]
fn builds_standalone_and_steam_commands_without_shell_quoting() {
    let root = tempfile::tempdir().unwrap();
    for (installation, executable) in [
        ("Games With Spaces/Path of Exile 2", "PathOfExile.exe"),
        (
            "Steam Library/steamapps/common/Path of Exile 2",
            "PathOfExile_x64Steam.exe",
        ),
    ] {
        let folder = root.path().join(installation);
        fs::create_dir_all(&folder).unwrap();
        let program = folder.join(executable);
        fs::write(&program, []).unwrap();
        save_global(root.path(), &folder);
        let command = launch_command(root.path(), Language::SimplifiedChinese, || {
            panic!("a valid saved folder must not be replaced by detection")
        })
        .unwrap();
        assert_eq!(command.get_program(), program.as_os_str());
        assert_eq!(command.get_current_dir(), Some(folder.as_path()));
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            [OsStr::new("--language"), OsStr::new("zh-TW")]
        );
    }
}

#[test]
fn maps_all_interface_languages_to_game_language_arguments() {
    let root = tempfile::tempdir().unwrap();
    let folder = root.path().join("Path of Exile 2");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("PathOfExile.exe"), []).unwrap();
    save_global(root.path(), &folder);
    for (language, expected) in [
        (Language::SimplifiedChinese, "zh-TW"),
        (Language::TraditionalChinese, "zh-TW"),
        (Language::English, "en"),
        (Language::Korean, "ko-KR"),
    ] {
        let command = launch_command(root.path(), language, || None).unwrap();
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            [OsStr::new("--language"), OsStr::new(expected)]
        );
    }
}

#[test]
fn detects_and_saves_global_directory_when_missing_or_stale() {
    let root = tempfile::tempdir().unwrap();
    let folder = root
        .path()
        .join("Steam Library/steamapps/common/Path of Exile 2");
    fs::create_dir_all(&folder).unwrap();
    let program = folder.join("PathOfExile_x64Steam.exe");
    fs::write(&program, []).unwrap();
    let preference = root.path().join("game-directory-global.v1.json");
    let china_preference = root.path().join("game-directory-cn.v1.json");
    fs::write(&china_preference, "null").unwrap();

    for saved in [None, Some("null"), Some("\"relative/Path of Exile 2\"")] {
        if let Some(saved) = saved {
            fs::write(&preference, saved).unwrap();
        }
        let called = Cell::new(false);
        let command = launch_command(root.path(), Language::English, || {
            called.set(true);
            Some(folder.clone())
        })
        .unwrap();
        assert!(called.get());
        assert_eq!(command.get_program(), program.as_os_str());
        assert_eq!(command.get_current_dir(), Some(folder.as_path()));
        let saved: PathBuf = serde_json::from_slice(&fs::read(&preference).unwrap()).unwrap();
        assert_eq!(saved, folder);
        assert_eq!(fs::read_to_string(&china_preference).unwrap(), "null");
    }
}

#[test]
fn failed_detection_preserves_existing_preference() {
    let root = tempfile::tempdir().unwrap();
    let preference = root.path().join("game-directory-global.v1.json");
    assert!(launch_command(root.path(), Language::English, || None).is_err());
    assert!(!preference.exists());

    let invalid = root.path().join("Path of Exile 2");
    save_global(root.path(), &invalid);
    let original = fs::read(&preference).unwrap();
    assert!(launch_command(root.path(), Language::English, || Some(invalid)).is_err());
    assert_eq!(fs::read(&preference).unwrap(), original);
}

#[test]
fn damaged_preference_is_not_replaced_by_detection() {
    let root = tempfile::tempdir().unwrap();
    let preference = root.path().join("game-directory-global.v1.json");
    fs::write(&preference, "{").unwrap();
    let called = Cell::new(false);
    let result = launch_command(root.path(), Language::English, || {
        called.set(true);
        None
    });
    assert!(result.is_err());
    assert!(!called.get());
    assert_eq!(fs::read_to_string(&preference).unwrap(), "{");
}

#[test]
fn rejects_china_client_poe1_and_unrecognized_executable() {
    let root = tempfile::tempdir().unwrap();
    for (directory, executable) in [
        ("2002052", "PathOfExile.exe"),
        ("Path of Exile", "PathOfExile.exe"),
        ("Path of Exile 2", "PathOfExile2-fake.exe"),
    ] {
        let folder = root.path().join(directory);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join(executable), []).unwrap();
        save_global(root.path(), &folder);
        assert!(
            launch_command(root.path(), Language::English, || None).is_err(),
            "{directory}"
        );
    }
}
