//! Register the Windows price-check hotkey only while a supported PoE2 client is foreground.
use crate::game_clipboard::{self, ClipboardMode};
use nsh_engine::HostChannel;
use serde_json::json;
use std::{
    cell::Cell,
    mem::size_of,
    path::{Path, PathBuf},
    ptr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HWND, WPARAM},
    System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    },
    UI::{
        Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent},
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
            MOD_CONTROL, MOD_NOREPEAT, RegisterHotKey, SendInput, UnregisterHotKey, VK_C,
            VK_CONTROL, VK_D,
        },
        WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, DispatchMessageW, EVENT_SYSTEM_FOREGROUND,
            GetClassNameW, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId,
            HWND_MESSAGE, MSG, PostMessageW, WINEVENT_OUTOFCONTEXT, WM_APP, WM_CLOSE, WM_HOTKEY,
        },
    },
};

const HOTKEY: i32 = 1;
const FOREGROUND_CHANGED: u32 = WM_APP + 3;
const EVENT: &str = "priceHotkey";

thread_local! { static WORKER_WINDOW: Cell<HWND> = const { Cell::new(ptr::null_mut()) }; }

pub struct PriceHotkey {
    window: usize,
    thread: Option<thread::JoinHandle<()>>,
}

impl PriceHotkey {
    pub fn start(host: HostChannel, preserve_clipboard: Option<Arc<AtomicBool>>) -> Option<Self> {
        let (sender, receiver) = mpsc::sync_channel(1);
        let thread = thread::Builder::new()
            .name("nsh-price-hotkey".into())
            .spawn(move || {
                let hwnd = unsafe {
                    CreateWindowExW(
                        0,
                        windows_sys::w!("STATIC"),
                        ptr::null(),
                        0,
                        0,
                        0,
                        0,
                        0,
                        HWND_MESSAGE,
                        ptr::null_mut(),
                        ptr::null_mut(),
                        ptr::null(),
                    )
                };
                if hwnd.is_null() {
                    let _ = host.send(EVENT, json!({"state":"hotkey-unavailable"}));
                    return;
                }
                WORKER_WINDOW.set(hwnd);
                let hook = unsafe {
                    SetWinEventHook(
                        EVENT_SYSTEM_FOREGROUND,
                        EVENT_SYSTEM_FOREGROUND,
                        ptr::null_mut(),
                        Some(foreground_changed),
                        0,
                        0,
                        WINEVENT_OUTOFCONTEXT,
                    )
                };
                if hook.is_null() {
                    let _ = host.send(EVENT, json!({"state":"hotkey-unavailable"}));
                } else if sender.send(hwnd as usize).is_ok() {
                    run(hwnd, &host, preserve_clipboard.as_deref());
                    unsafe {
                        UnhookWinEvent(hook);
                    }
                }
                WORKER_WINDOW.set(ptr::null_mut());
                unsafe {
                    DestroyWindow(hwnd);
                }
            })
            .ok()?;
        let window = match receiver.recv() {
            Ok(window) => window,
            Err(_) => {
                let _ = thread.join();
                return None;
            }
        };
        Some(Self {
            window,
            thread: Some(thread),
        })
    }
}

impl Drop for PriceHotkey {
    fn drop(&mut self) {
        if unsafe { PostMessageW(self.window as HWND, WM_CLOSE, 0, 0) } != 0 {
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }
}

unsafe extern "system" fn foreground_changed(
    _: HWINEVENTHOOK,
    _: u32,
    _: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    let window = WORKER_WINDOW.get();
    if !window.is_null() {
        unsafe {
            PostMessageW(window, FOREGROUND_CHANGED, 0, 0);
        }
    }
}

#[derive(PartialEq, Eq)]
struct GameWindow {
    hwnd: HWND,
    pid: u32,
}

fn is_poe2_path(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    match name.to_ascii_lowercase().as_str() {
        "pathofexile2.exe"
        | "pathofexile2_x64.exe"
        | "pathofexile2steam.exe"
        | "pathofexile2_x64steam.exe" => true,
        "pathofexile.exe"
        | "pathofexile_x64.exe"
        | "pathofexilesteam.exe"
        | "pathofexile_x64steam.exe" => path.components().any(|part| {
            part.as_os_str().to_str().is_some_and(|part| {
                matches!(
                    part.to_ascii_lowercase().as_str(),
                    "path of exile 2" | "poe2" | "2002052"
                )
            })
        }),
        _ => false,
    }
}

pub(crate) fn game_is_foreground() -> bool {
    foreground_game().is_some()
}

fn foreground_game() -> Option<GameWindow> {
    let hwnd = unsafe { GetForegroundWindow() };
    let (game, _) = poe2_window(hwnd)?;
    (unsafe { GetForegroundWindow() } == hwnd).then_some(game)
}

fn poe2_window(hwnd: HWND) -> Option<(GameWindow, PathBuf)> {
    if hwnd.is_null() {
        return None;
    }
    let mut class = [0; 32];
    let count = unsafe { GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32) };
    if count <= 0 || String::from_utf16_lossy(&class[..count as usize]) != "POEWindowClass" {
        return None;
    }
    let mut pid = 0;
    if unsafe { GetWindowThreadProcessId(hwnd, &mut pid) } == 0 {
        return None;
    }
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return None;
    }
    let mut path = vec![0; 32_768];
    let mut length = path.len() as u32;
    let queried = unsafe { QueryFullProcessImageNameW(handle, 0, path.as_mut_ptr(), &mut length) };
    unsafe {
        CloseHandle(handle);
    }
    let path = String::from_utf16_lossy(&path[..length as usize]);
    (queried != 0 && is_poe2_path(Path::new(&path)))
        .then(|| (GameWindow { hwnd, pid }, PathBuf::from(path)))
}

#[cfg(feature = "market")]
fn known_client_realm(path: &Path) -> Option<crate::market_realm::Realm> {
    use crate::market_realm::Realm;
    if path.components().any(|part| {
        part.as_os_str()
            .to_str()
            .is_some_and(|part| part.eq_ignore_ascii_case("2002052"))
    }) {
        return Some(Realm::Cn);
    }
    path.file_name()
        .and_then(|name| name.to_str())?
        .to_ascii_lowercase()
        .ends_with("steam.exe")
        .then_some(Realm::Global)
}

#[cfg(feature = "market")]
pub(crate) fn opposite_game_client(realm: crate::market_realm::Realm) -> bool {
    use crate::market_realm::Realm;
    use windows_sys::Win32::{Foundation::LPARAM, UI::WindowsAndMessaging::EnumWindows};
    struct Clients {
        realm: Realm,
        matching_or_unknown: bool,
        opposite: bool,
    }
    unsafe extern "system" fn inspect(hwnd: HWND, context: LPARAM) -> i32 {
        let clients = unsafe { &mut *(context as *mut Clients) };
        if let Some((_, path)) = poe2_window(hwnd) {
            if known_client_realm(&path).is_some_and(|realm| realm != clients.realm) {
                clients.opposite = true;
            } else {
                clients.matching_or_unknown = true;
            }
        }
        1
    }
    let mut clients = Clients {
        realm,
        matching_or_unknown: false,
        opposite: false,
    };
    (unsafe { EnumWindows(Some(inspect), &mut clients as *mut Clients as LPARAM) } != 0)
        && clients.opposite
        && !clients.matching_or_unknown
}

fn run(window: HWND, host: &HostChannel, preserve_clipboard: Option<&AtomicBool>) {
    let mut registered = false;
    refresh_registration(window, host, &mut registered);
    let mut msg = MSG::default();
    while unsafe { GetMessageW(&mut msg, ptr::null_mut(), 0, 0) } > 0 {
        match msg.message {
            WM_CLOSE if msg.hwnd == window => break,
            FOREGROUND_CHANGED if msg.hwnd == window => {
                refresh_registration(window, host, &mut registered)
            }
            WM_HOTKEY if msg.hwnd == window && msg.wParam == HOTKEY as WPARAM => {
                if let Some(game) = foreground_game() {
                    let mode = match preserve_clipboard {
                        None => ClipboardMode::Replace,
                        Some(allowed) if allowed.swap(false, Ordering::Relaxed) => {
                            ClipboardMode::ReplaceIfUnsupported
                        }
                        Some(_) => ClipboardMode::Preserve,
                    };
                    let result = game_clipboard::capture(
                        window,
                        game.pid,
                        mode,
                        || copy_keys(&game),
                        || foreground_game().as_ref() == Some(&game),
                    );
                    match result {
                        Ok((item, clipboard)) => {
                            let _ = host.send(EVENT, json!({"state":"captured","text":item.text,"localized":item.localized,"clipboard":clipboard}));
                        }
                        Err(state) => {
                            let _ = host.send(EVENT, json!({"state":state}));
                        }
                    }
                }
                refresh_registration(window, host, &mut registered);
            }
            _ => unsafe {
                DispatchMessageW(&msg);
            },
        }
    }
    if registered {
        unsafe {
            UnregisterHotKey(window, HOTKEY);
        }
    }
}

fn refresh_registration(window: HWND, host: &HostChannel, registered: &mut bool) {
    match (foreground_game().is_some(), *registered) {
        (true, false) => {
            *registered = unsafe {
                RegisterHotKey(window, HOTKEY, MOD_CONTROL | MOD_NOREPEAT, u32::from(VK_D))
            } != 0;
            if !*registered {
                let _ = host.send(EVENT, json!({"state":"hotkey-in-use"}));
            }
        }
        (false, true) => {
            unsafe {
                UnregisterHotKey(window, HOTKEY);
            }
            *registered = false;
        }
        _ => {}
    }
}

fn key(vk: u16, up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
                ..Default::default()
            },
        },
    }
}

fn copy_keys(game: &GameWindow) -> bool {
    if foreground_game().as_ref() != Some(game) {
        return false;
    }
    let control_down = unsafe { GetAsyncKeyState(i32::from(VK_CONTROL)) } < 0;
    let chord = [
        key(VK_CONTROL, false),
        key(VK_C, false),
        key(VK_C, true),
        key(VK_CONTROL, true),
    ];
    let input = if control_down {
        &chord[1..3]
    } else {
        &chord[..]
    };
    // SendInput inserts the full chord serially. Release only synthetic keys on partial delivery.
    let count = unsafe {
        SendInput(
            input.len() as u32,
            input.as_ptr(),
            size_of::<INPUT>() as i32,
        )
    } as usize;
    if count == input.len() {
        return true;
    }
    if count != 0 {
        let release = if control_down {
            &chord[2..3]
        } else {
            &chord[2..]
        };
        unsafe {
            SendInput(
                release.len() as u32,
                release.as_ptr(),
                size_of::<INPUT>() as i32,
            );
        }
    }
    // A delivered C-down can still write to the clipboard even when Windows
    // drops later events. Wait for that write so it can be restored.
    count > usize::from(!control_down)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires a desktop with a non-game foreground window and Ctrl+D available"]
    fn leaves_control_d_available_to_a_non_game_foreground_window() {
        assert!(!unsafe { GetForegroundWindow() }.is_null());
        assert!(foreground_game().is_none());
        let _worker =
            PriceHotkey::start(HostChannel::new(), None).expect("start Windows foreground hook");
        let hwnd = ptr::null_mut();
        assert_ne!(
            unsafe { RegisterHotKey(hwnd, HOTKEY, MOD_CONTROL | MOD_NOREPEAT, u32::from(VK_D)) },
            0,
            "Ctrl+D is unavailable in the non-game foreground"
        );
        unsafe {
            UnregisterHotKey(hwnd, HOTKEY);
        }
    }

    #[test]
    fn same_named_poe1_executable_is_not_a_poe2_client() {
        assert!(is_poe2_path(Path::new(
            r"C:\Games\Path of Exile 2\PathOfExile_x64Steam.exe"
        )));
        assert!(is_poe2_path(Path::new(
            r"D:\WeGame\rail_apps\2002052\PathOfExile.exe"
        )));
        assert!(!is_poe2_path(Path::new(
            r"C:\Games\Path of Exile\PathOfExile_x64Steam.exe"
        )));
        assert!(!is_poe2_path(Path::new(
            r"C:\Games\Path of Exile 2\notepad.exe"
        )));
    }
}
