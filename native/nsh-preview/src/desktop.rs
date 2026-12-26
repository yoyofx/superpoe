//! Windows desktop settings. Paths come from native selection or validated discovery,
//! never from the renderer. Machine-local directories do not travel in backups.
mod association;
mod detection;
mod launch;

use crate::{bind, client_log, diagnostics, library, market_realm::Realm};
use nsh_engine::HostChannel;
use serde_json::{Value, json};
use std::{
    env,
    ffi::OsStr,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    ptr,
    sync::{Arc, Mutex},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, ERROR_CANCELLED, GetLastError, WAIT_OBJECT_0},
    System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
    UI::{
        Shell::{IsUserAnAdmin, ShellExecuteW},
        WindowsAndMessaging::SW_SHOWNORMAL,
    },
};

pub const COMMANDS: [&str; 7] = [
    "desktop.runtime",
    "desktop.directory",
    "desktop.openLogs",
    "desktop.restartAdmin",
    "desktop.registerSpoe",
    "desktop.openDefaultApps",
    "desktop.launchGlobal",
];

fn wide(text: impl AsRef<OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain([0]).collect()
}

fn smoke() -> bool {
    cfg!(debug_assertions) && env::args().any(|arg| arg == "--desktop-smoke")
}

fn no_args(args: Value) -> Result<(), String> {
    if args.is_null() {
        Ok(())
    } else {
        Err("Unexpected desktop arguments".into())
    }
}

fn elevated() -> bool {
    !smoke() && unsafe { IsUserAnAdmin() != 0 }
}

fn open_logs(data: &Path) -> Result<Value, String> {
    // Refresh one bounded, redacted snapshot only on explicit request.
    let folder = data.join("logs");
    library::write_atomic(&folder.join("latest.json"), &diagnostics::snapshot()?)
        .map_err(|_| "desktop-log-write")?;
    open_file(&folder).map_err(|_| "desktop-log-open")?;
    Ok(json!(folder))
}

pub(crate) fn open_file(path: &Path) -> Result<(), String> {
    let opened = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            windows_sys::w!("open"),
            wide(path).as_ptr(),
            ptr::null(),
            ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if opened as isize <= 32 {
        return Err("Could not open the requested file".into());
    }
    Ok(())
}

fn restart_admin() -> Result<Value, String> {
    if elevated() {
        return Ok(json!("already-elevated"));
    }
    let exe = env::current_exe().map_err(|_| "desktop-restart")?;
    // Forward only the two supported session preferences, never a build path,
    // renderer arguments, fixture ports, or a command line from another app.
    let mut args = format!("--wait-for-preview={}", std::process::id());
    for flag in ["--price-hotkey", "--preserve-price-clipboard"] {
        if env::args().any(|arg| arg == flag) {
            args.push(' ');
            args.push_str(flag);
        }
    }
    if smoke() {
        return Ok(json!("cancelled"));
    }
    let started = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            windows_sys::w!("runas"),
            wide(&exe).as_ptr(),
            wide(args).as_ptr(),
            ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if started as isize > 32 {
        Ok(json!("started"))
    } else if unsafe { GetLastError() } == ERROR_CANCELLED {
        Ok(json!("cancelled"))
    } else {
        Err("desktop-restart".into())
    }
}

// NSH holds its single-instance lock until shutdown. Do not initialize the
// elevated profile, timers or shortcuts while the previous process owns it.
pub fn wait_for_previous_instance() -> bool {
    let Some(pid) = env::args()
        .nth(1)
        .and_then(|arg| arg.strip_prefix("--wait-for-preview=")?.parse::<u32>().ok())
    else {
        return true;
    };
    if pid == std::process::id() {
        return false;
    }
    unsafe {
        let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        // Parent may already have exited. NSH still checks its lock.
        if process.is_null() {
            return true;
        }
        let result = WaitForSingleObject(process, 30000);
        CloseHandle(process);
        result == WAIT_OBJECT_0
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    realm: Realm,
    action: Action,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    Read,
    Detect,
    Choose,
    Clear,
    UseLog,
}

fn directory_file(data: &Path, realm: Realm) -> PathBuf {
    data.join(format!("game-directory-{}.v1.json", realm.profile()))
}

fn read_folder(file: &Path) -> Result<Option<PathBuf>, String> {
    if !file.exists() {
        return Ok(None);
    }
    let raw = library::read_text(file, 128 * 1024).map_err(|_| "desktop-settings")?;
    serde_json::from_str(&raw).map_err(|_| "desktop-settings".into())
}

fn save_folder(file: &Path, folder: Option<&Path>) -> Result<(), String> {
    let bytes = serde_json::to_vec(&folder).map_err(|_| "desktop-settings")?;
    library::write_atomic(file, &bytes).map_err(|_| "desktop-settings".into())
}

fn directory(
    data: &Path,
    request: Request,
    select_log: &impl Fn(PathBuf) -> Result<(), String>,
) -> Result<Value, String> {
    let realm = request.realm;
    let file = directory_file(data, realm);
    // Only explicit changes may repair a malformed preference.
    let mut folder = match read_folder(&file) {
        Ok(folder) => folder,
        Err(error) if matches!(request.action, Action::Read | Action::UseLog) => return Err(error),
        Err(_) => None,
    };
    let mut source = "saved";
    let mut changed = false;
    match request.action {
        Action::Read | Action::UseLog => {}
        Action::Clear => {
            changed = file.exists();
            folder = None;
        }
        Action::Choose | Action::Detect => {
            let (candidate, method) = if matches!(request.action, Action::Choose) {
                let Some(picked) = rfd::FileDialog::new()
                    .set_title("Choose the PoE2 installation folder")
                    .pick_folder()
                else {
                    return Ok(Value::Null);
                };
                (
                    detection::inspect(&picked, realm).ok_or("desktop-not-found")?,
                    "manual",
                )
            } else {
                detection::detect(realm).ok_or("desktop-not-found")?
            };
            if !detection::valid(&candidate, realm) {
                return Err("desktop-not-found".into());
            }
            changed = folder.as_ref() != Some(&candidate);
            folder = Some(candidate);
            source = method;
        }
    }
    if changed {
        save_folder(&file, folder.as_deref())?;
    }
    let valid = folder
        .as_deref()
        .is_some_and(|folder| detection::valid(folder, realm));
    let log = folder
        .as_ref()
        .filter(|_| valid)
        .map(|dir| dir.join("logs").join("Client.txt"))
        .filter(|path| path.is_file());
    let settings = data.join("map-timer.json");
    if matches!(request.action, Action::UseLog) {
        select_log(log.clone().ok_or("desktop-no-log")?).map_err(|_| "desktop-no-log")?;
    }
    let watching = log.is_some() && client_log::saved_path(&settings) == log;
    Ok(json!({
        "realm": realm, "folder": folder, "source": source, "valid": valid,
        "log": log, "watching": watching, "elevated": elevated(),
    }))
}

pub fn register(
    host: &HostChannel,
    data: &Path,
    settings: Arc<library::Profile>,
    dialog: Arc<Mutex<()>>,
    select_log: impl Fn(PathBuf) -> Result<(), String> + Send + Sync + 'static,
) {
    let launcher = Arc::new(Mutex::new(launch::Launcher::default()));
    let runtime = launcher.clone();
    bind(host, COMMANDS[0], move |args| {
        let realm = serde_json::from_value(args).map_err(|_| "Invalid game realm")?;
        Ok(json!(
            runtime
                .lock()
                .map_err(|_| "desktop-runtime")?
                .status(realm, false)
        ))
    });
    let profile = data.to_owned();
    let directory_lock = dialog.clone();
    bind(host, COMMANDS[6], move |args| {
        no_args(args)?;
        let _lock = directory_lock
            .lock()
            .map_err(|_| "File dialog unavailable")?;
        let prefs = crate::preferences::read(&settings, &settings.read()?)?;
        if !matches!(
            prefs.default_realm,
            crate::preferences::DefaultRealm::Global
        ) || smoke()
        {
            return Err("desktop-launch-unavailable".into());
        }
        let mut launcher = launcher.lock().map_err(|_| "desktop-launch-failed")?;
        Ok(json!(launcher.start(&profile, prefs.language)?))
    });
    let profile = data.to_owned();
    bind(host, COMMANDS[1], move |args| {
        let request = serde_json::from_value(args).map_err(|_| "Invalid desktop request")?;
        let _lock = dialog.lock().map_err(|_| "File dialog unavailable")?;
        directory(&profile, request, &select_log)
    });
    let profile = data.to_owned();
    bind(host, COMMANDS[2], move |args| {
        no_args(args)?;
        open_logs(&profile)
    });
    bind(host, COMMANDS[3], |args| {
        no_args(args)?;
        restart_admin()
    });
    bind(host, COMMANDS[4], association::register);
    bind(host, COMMANDS[5], association::open_default_apps);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rejects_injected_paths_and_stale_client_logs() {
        for request in [
            json!({"realm":"global","action":"useLog","path":"C:/Client.txt"}),
            json!({"realm":"other","action":"read"}),
            json!({"realm":"cn","action":"launch"}),
        ] {
            assert!(serde_json::from_value::<Request>(request).is_err());
        }
        assert!(no_args(json!("C:/other.exe")).is_err());
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("2002052");
        fs::create_dir_all(dir.join("logs")).unwrap();
        fs::write(dir.join("logs/Client.txt"), "").unwrap();
        fs::write(
            root.path().join("game-directory-cn.v1.json"),
            serde_json::to_vec(&dir).unwrap(),
        )
        .unwrap();
        let call = |realm, action| {
            directory(root.path(), Request { realm, action }, &|_| {
                panic!("stale log activated")
            })
        };
        assert!(call(Realm::Cn, Action::UseLog).is_err());
        fs::write(dir.join("PathOfExile.exe"), []).unwrap();
        assert!(call(Realm::Global, Action::Read).unwrap()["folder"].is_null());
        assert_eq!(call(Realm::Cn, Action::Read).unwrap()["valid"], true);
        fs::remove_file(dir.join("logs/Client.txt")).unwrap();
        assert!(call(Realm::Cn, Action::UseLog).is_err());
        assert!(call(Realm::Cn, Action::Clear).unwrap()["folder"].is_null());
        assert!(dir.join("PathOfExile.exe").is_file());
        let file = root.path().join("game-directory-cn.v1.json");
        fs::write(&file, "{").unwrap();
        assert!(call(Realm::Cn, Action::UseLog).is_err());
        assert!(call(Realm::Cn, Action::Read).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{");
        call(Realm::Cn, Action::Clear).unwrap();
        assert!(call(Realm::Cn, Action::Read).unwrap()["folder"].is_null());
    }
}
