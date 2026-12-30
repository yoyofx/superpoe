//! Register the Windows price-check hotkey only while a supported PoE2 client is foreground.
use crate::{
    game_clipboard::{self, ClipboardMode},
    price_hotkey_settings::{self, Settings},
};
use nsh_core::desktop::{Key, Shortcut};
use nsh_engine::{HostCall, HostChannel};
use serde_json::{Value, json};
use std::{
    cell::Cell,
    collections::VecDeque,
    mem::size_of,
    path::{Path, PathBuf},
    ptr,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, ERROR_HOTKEY_ALREADY_REGISTERED, GetLastError, HWND},
    Security::{GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation},
    System::Threading::{
        OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    },
    UI::{
        Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent},
        Input::KeyboardAndMouse::*,
        WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, DispatchMessageW, EVENT_SYSTEM_FOREGROUND,
            GetClassNameW, GetForegroundWindow, GetMessageW, GetWindowThreadProcessId,
            HWND_MESSAGE, KillTimer, MSG, PostMessageW, SetTimer, WINEVENT_OUTOFCONTEXT, WM_APP,
            WM_CLOSE, WM_HOTKEY, WM_TIMER,
        },
    },
};

const HOTKEY: i32 = 1;
const REPLACEMENT_HOTKEY: i32 = 2;
const FOREGROUND_CHANGED: u32 = WM_APP + 3;
const FOREGROUND_TIMER: usize = 1;
const SETTINGS_REQUEST: u32 = WM_APP + 4;
const EVENT: &str = "priceHotkey";

thread_local! { static WORKER_WINDOW: Cell<HWND> = const { Cell::new(ptr::null_mut()) }; }

pub struct PriceHotkey {
    window: usize,
    thread: Option<thread::JoinHandle<()>>,
}

impl PriceHotkey {
    pub fn start(
        host: HostChannel,
        preserve_clipboard: Option<Arc<AtomicBool>>,
        settings: Settings,
        session_hotkey: bool,
    ) -> Option<Self> {
        let (sender, receiver) = mpsc::sync_channel(1);
        let calls = Arc::new(Mutex::new(VecDeque::new()));
        let (worker_host, worker_calls) = (host.clone(), calls.clone());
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
                    let _ = worker_host.send(EVENT, json!({"state":"hotkey-unavailable"}));
                    return;
                }
                WORKER_WINDOW.set(hwnd);
                let state = GameHotkey::open(hwnd, settings, session_hotkey);
                if sender.send(hwnd as usize).is_ok() {
                    run(
                        hwnd,
                        &worker_host,
                        preserve_clipboard.as_deref(),
                        state,
                        &worker_calls,
                    );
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
        for name in [price_hotkey_settings::READ, price_hotkey_settings::SAVE] {
            let calls = calls.clone();
            host.handle(name, move |call| {
                let mut calls = calls.lock().unwrap();
                // Publish the request before the worker can take it, without leaving an
                // orphaned call in the queue if the window has already closed.
                if unsafe { PostMessageW(window as HWND, SETTINGS_REQUEST, 0, 0) } == 0 {
                    call.reject("hotkey-unavailable");
                } else {
                    calls.push_back(call);
                }
            });
        }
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
pub(crate) struct GameWindow {
    pub hwnd: HWND,
    pub pid: u32,
}

pub(crate) fn process_elevated(pid: u32) -> Option<bool> {
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return None;
    }
    let mut token = ptr::null_mut();
    let opened = unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) };
    unsafe {
        CloseHandle(process);
    }
    if opened == 0 {
        return None;
    }
    let mut elevation = TOKEN_ELEVATION::default();
    let size = size_of_val(&elevation) as u32;
    let mut returned = 0;
    let ok = unsafe {
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            ptr::from_mut(&mut elevation).cast(),
            size,
            &mut returned,
        );
        CloseHandle(token);
        ok
    };
    (ok != 0 && returned == size).then_some(elevation.TokenIsElevated != 0)
}

pub(crate) fn is_poe2_path(path: &Path) -> bool {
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
        | "pathofexileegs.exe"
        | "pathofexile_x64egs.exe"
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

// Only the most recent game capture may designate a window; never accept an HWND from JS.
static RETURN_GAME: Mutex<Option<(usize, u32)>> = Mutex::new(None);

pub(crate) fn return_to_game() -> bool {
    let Some((hwnd, pid)) = RETURN_GAME.lock().ok().and_then(|mut target| target.take()) else {
        return false;
    };
    let hwnd = hwnd as HWND;
    poe2_window(hwnd).is_some_and(|(game, _)| game.pid == pid)
        && unsafe { windows_sys::Win32::UI::WindowsAndMessaging::SetForegroundWindow(hwnd) != 0 }
}

pub(crate) fn game_is_foreground() -> bool {
    foreground_game().is_some()
}

pub(crate) fn foreground_game() -> Option<GameWindow> {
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
pub(crate) fn known_client_realm(path: &Path) -> Option<crate::market_realm::Realm> {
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
pub(crate) fn running_clients() -> Vec<(PathBuf, bool)> {
    game_windows()
        .into_iter()
        .map(|(_, path, foreground)| (path, foreground))
        .collect()
}

#[cfg(feature = "market")]
pub(crate) fn game_windows() -> Vec<(GameWindow, PathBuf, bool)> {
    use windows_sys::Win32::{Foundation::LPARAM, UI::WindowsAndMessaging::EnumWindows};
    unsafe extern "system" fn inspect(hwnd: HWND, context: LPARAM) -> i32 {
        if let Some((game, path)) = poe2_window(hwnd) {
            let clients = unsafe { &mut *(context as *mut Vec<(GameWindow, PathBuf, bool)>) };
            clients.push((game, path, unsafe { GetForegroundWindow() } == hwnd));
        }
        1
    }
    let mut clients = Vec::new();
    if unsafe { EnumWindows(Some(inspect), &mut clients as *mut _ as LPARAM) } == 0 {
        clients.clear();
    }
    clients
}

#[cfg(feature = "market")]
pub(crate) fn focus_game_window(game: &GameWindow) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, SW_RESTORE, SetForegroundWindow, ShowWindowAsync,
    };
    if !poe2_window(game.hwnd).is_some_and(|(current, _)| &current == game) {
        return false;
    }
    unsafe {
        if IsIconic(game.hwnd) != 0 {
            ShowWindowAsync(game.hwnd, SW_RESTORE);
        }
        SetForegroundWindow(game.hwnd) != 0
    }
}

#[cfg(feature = "market")]
pub(crate) fn opposite_game_client(realm: crate::market_realm::Realm) -> bool {
    let clients = running_clients();
    !clients.is_empty()
        && clients
            .iter()
            .all(|(path, _)| known_client_realm(path).is_some_and(|client| client != realm))
}

struct Registration {
    window: HWND,
    id: i32,
    modifiers: u32,
    vk: u16,
}

impl Registration {
    fn acquire(window: HWND, id: i32, shortcut: Shortcut) -> Result<Self, &'static str> {
        let vk = match shortcut.key {
            Key::Char(c) => match c {
                'a'..='z' | '0'..='9' => c.to_ascii_uppercase() as u16,
                ';' => VK_OEM_1,
                '=' => VK_OEM_PLUS,
                ',' => VK_OEM_COMMA,
                '-' => VK_OEM_MINUS,
                '.' => VK_OEM_PERIOD,
                '/' => VK_OEM_2,
                '`' => VK_OEM_3,
                '[' => VK_OEM_4,
                '\\' => VK_OEM_5,
                ']' => VK_OEM_6,
                '\'' => VK_OEM_7,
                _ => return Err("hotkey-invalid"),
            },
            Key::Enter => VK_RETURN,
            Key::Escape => VK_ESCAPE,
            Key::Tab => VK_TAB,
            Key::Backspace => VK_BACK,
            Key::Delete => VK_DELETE,
            Key::Insert => VK_INSERT,
            Key::Space => VK_SPACE,
            Key::Up => VK_UP,
            Key::Down => VK_DOWN,
            Key::Left => VK_LEFT,
            Key::Right => VK_RIGHT,
            Key::Home => VK_HOME,
            Key::End => VK_END,
            Key::PageUp => VK_PRIOR,
            Key::PageDown => VK_NEXT,
            Key::PrintScreen => VK_SNAPSHOT,
            Key::F(n) => VK_F1 + u16::from(n - 1),
        };
        let modifiers = [
            (shortcut.ctrl, MOD_CONTROL),
            (shortcut.alt, MOD_ALT),
            (shortcut.shift, MOD_SHIFT),
            (shortcut.meta, MOD_WIN),
        ]
        .into_iter()
        .filter_map(|(on, flag)| on.then_some(flag))
        .fold(0, |all, flag| all | flag);
        if unsafe { RegisterHotKey(window, id, modifiers | MOD_NOREPEAT, u32::from(vk)) } == 0 {
            return Err(
                if unsafe { GetLastError() } == ERROR_HOTKEY_ALREADY_REGISTERED {
                    "hotkey-in-use"
                } else {
                    "hotkey-unavailable"
                },
            );
        }
        Ok(Self {
            window,
            id,
            modifiers,
            vk,
        })
    }

    fn matches(&self, msg: &MSG) -> bool {
        // Ignore any queued press of a replaced binding, even when an id is reused.
        msg.wParam == self.id as usize
            && (msg.lParam as u32 & 0xF) == self.modifiers
            && (msg.lParam as u32 >> 16) == u32::from(self.vk)
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        unsafe { UnregisterHotKey(self.window, self.id) };
    }
}

// Own every foreground resource on the worker thread. Disabled previews only
// service settings requests: no foreground hook, timer or registered chord.
struct ForegroundWatch {
    window: HWND,
    hook: HWINEVENTHOOK,
    timer: usize,
    foreground: HWND,
    registered: Option<Registration>,
}

impl ForegroundWatch {
    fn start(window: HWND) -> Result<Self, &'static str> {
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
            return Err("hotkey-unavailable");
        }
        // Some transitions don't reach an out-of-context hook.
        let timer = unsafe { SetTimer(window, FOREGROUND_TIMER, 200, None) };
        Ok(Self {
            window,
            hook,
            timer,
            foreground: ptr::null_mut(),
            registered: None,
        })
    }

    // Probe even outside the game, but never keep the registration there.
    // A second id keeps the working chord intact until persistence succeeds.
    fn reserve(&self, shortcut: Shortcut) -> Result<Registration, &'static str> {
        let id = if self.registered.as_ref().is_some_and(|key| key.id == HOTKEY) {
            REPLACEMENT_HOTKEY
        } else {
            HOTKEY
        };
        Registration::acquire(self.window, id, shortcut)
    }

    fn apply(
        &mut self,
        settings: &mut Settings,
        shortcut: Shortcut,
        persist_enabled: bool,
    ) -> Result<(), String> {
        if shortcut == settings.shortcut && self.registered.is_some() {
            return Ok(());
        }
        let candidate = self.reserve(shortcut)?;
        let candidate = self.update_foreground().then_some(candidate);
        settings.persist(shortcut, persist_enabled)?;
        self.registered = candidate.filter(|_| foreground_game().is_some());
        Ok(())
    }

    fn update_foreground(&mut self) -> bool {
        self.foreground = unsafe { GetForegroundWindow() };
        poe2_window(self.foreground).is_some()
            && unsafe { GetForegroundWindow() } == self.foreground
    }
}

impl Drop for ForegroundWatch {
    fn drop(&mut self) {
        unsafe {
            if self.timer != 0 {
                KillTimer(self.window, self.timer);
            }
            UnhookWinEvent(self.hook);
        }
    }
}

struct GameHotkey {
    settings: Settings,
    enabled: bool,
    status: &'static str,
    watch: Option<ForegroundWatch>,
}

impl GameHotkey {
    fn open(window: HWND, settings: Settings, session_hotkey: bool) -> Self {
        let enabled = settings.enabled || session_hotkey;
        let mut state = Self {
            settings,
            enabled,
            status: "disabled",
            watch: None,
        };
        if enabled {
            // Restore intent without rewriting the file. A competing client may
            // release the key later; retry on the next transition into the game.
            state.status = match ForegroundWatch::start(window) {
                Ok(mut watch) => {
                    let result = watch.reserve(state.settings.shortcut);
                    let status = match result {
                        Ok(key) => {
                            watch.registered = watch.update_foreground().then_some(key);
                            "available"
                        }
                        Err(error) => error,
                    };
                    state.watch = Some(watch);
                    status
                }
                Err(error) => error,
            };
        }
        state
    }

    fn snapshot(&self) -> Value {
        let mut value = self.settings.snapshot(self.status);
        value["enabled"] = json!(self.enabled);
        value["temporary"] = json!(self.enabled && !self.settings.enabled);
        value
    }

    fn save(&mut self, window: HWND, request: &Value) -> Result<Value, String> {
        #[derive(serde::Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Change {
            enabled: bool,
            accelerator: String,
        }
        let change: Change =
            serde_json::from_value(request.clone()).map_err(|_| "hotkey-invalid")?;
        if !change.enabled {
            // Ignore uncommitted recorder input when switching off.
            self.settings.persist(self.settings.shortcut, false)?;
            self.watch = None;
            self.status = "disabled";
        } else {
            let shortcut = price_hotkey_settings::parse(&change.accelerator)?;
            // Changing a chord under --price-hotkey is not a persistent opt-in.
            let persist_enabled = !self.enabled || self.settings.enabled;
            if let Some(watch) = &mut self.watch {
                watch.apply(&mut self.settings, shortcut, persist_enabled)?;
            } else {
                let mut watch = ForegroundWatch::start(window)?;
                watch.apply(&mut self.settings, shortcut, persist_enabled)?;
                self.watch = Some(watch);
            }
            self.status = "available";
        }
        self.enabled = change.enabled;
        Ok(self.snapshot())
    }

    fn refresh(&mut self, host: &HostChannel) {
        let Some(watch) = &mut self.watch else { return };
        if !watch.update_foreground() {
            watch.registered = None;
            return;
        }
        if watch.registered.is_some() {
            return;
        }
        let status = match watch.reserve(self.settings.shortcut) {
            Ok(key) => {
                watch.registered = Some(key);
                "available"
            }
            Err(error) => error,
        };
        if self.status != status {
            self.status = status;
            let _ = host.send("priceGameHotkeyStatus", self.snapshot());
        }
    }
}

fn run(
    window: HWND,
    host: &HostChannel,
    preserve_clipboard: Option<&AtomicBool>,
    mut state: GameHotkey,
    calls: &Mutex<VecDeque<HostCall>>,
) {
    let mut msg = MSG::default();
    while unsafe { GetMessageW(&mut msg, ptr::null_mut(), 0, 0) } > 0 {
        match msg.message {
            WM_CLOSE if msg.hwnd == window => break,
            FOREGROUND_CHANGED | WM_TIMER if msg.hwnd == window => {
                if state.watch.as_ref().is_some_and(|watch| {
                    msg.message == FOREGROUND_CHANGED
                        || (msg.wParam == watch.timer
                            && unsafe { GetForegroundWindow() } != watch.foreground)
                }) {
                    state.refresh(host);
                }
            }
            SETTINGS_REQUEST if msg.hwnd == window => {
                let call = calls.lock().unwrap().pop_front();
                if let Some(call) = call {
                    if call.name() == price_hotkey_settings::READ {
                        call.resolve(state.snapshot());
                    } else {
                        let result = state.save(window, call.data());
                        if result.is_ok() && !state.enabled {
                            if let Some(allowed) = preserve_clipboard {
                                allowed.store(false, Ordering::Relaxed);
                            }
                        }
                        call.reply(result);
                    }
                }
            }
            WM_HOTKEY
                if msg.hwnd == window
                    && state
                        .watch
                        .as_ref()
                        .and_then(|watch| watch.registered.as_ref())
                        .is_some_and(|key| key.matches(&msg)) =>
            {
                if let Some(game) = foreground_game() {
                    let result = if process_elevated(game.pid) == Some(true)
                        && process_elevated(std::process::id()) == Some(false)
                    {
                        Err("permission-mismatch")
                    } else if wait_for_copy_keys(&game, state.settings.shortcut) {
                        let mode = match preserve_clipboard {
                            None => ClipboardMode::Replace,
                            Some(allowed) if allowed.swap(false, Ordering::Relaxed) => {
                                ClipboardMode::ReplaceIfUnsupported
                            }
                            Some(_) => ClipboardMode::Preserve,
                        };
                        game_clipboard::capture(
                            window,
                            game.pid,
                            mode,
                            || copy_keys(&game),
                            || foreground_game().as_ref() == Some(&game),
                        )
                    } else {
                        Err("copy-not-sent")
                    };
                    match result {
                        Ok((item, clipboard)) => {
                            if let Ok(mut target) = RETURN_GAME.lock() {
                                *target = Some((game.hwnd as usize, game.pid));
                            }
                            let _ = host.send(EVENT, json!({"state":"captured","text":item.text,"localized":item.localized,"clipboard":clipboard}));
                        }
                        Err(state) => {
                            let _ = host.send(EVENT, json!({"state":state}));
                        }
                    }
                }
                state.refresh(host);
            }
            _ => unsafe {
                DispatchMessageW(&msg);
            },
        }
    }
}

pub(crate) fn key(vk: u16, up: bool) -> INPUT {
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

fn extra_copy_keys_down() -> bool {
    [VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_C]
        .iter()
        .any(|&vk| (unsafe { GetAsyncKeyState(i32::from(vk)) }) < 0)
}

fn wait_for_copy_keys(game: &GameWindow, shortcut: Shortcut) -> bool {
    // A configured Alt/Shift/Win chord must not add those modifiers to the game's Ctrl+C.
    // Release its Ctrl as well: relying on it between two modifier key-ups can send a bare C.
    let release_control = shortcut.ctrl && (shortcut.alt || shortcut.shift || shortcut.meta);
    let deadline = Instant::now() + Duration::from_millis(800);
    while extra_copy_keys_down()
        || (release_control && (unsafe { GetAsyncKeyState(i32::from(VK_CONTROL)) }) < 0)
    {
        if Instant::now() >= deadline || unsafe { GetForegroundWindow() } != game.hwnd {
            return false;
        }
        thread::sleep(Duration::from_millis(10));
    }
    true
}

fn copy_keys(game: &GameWindow) -> bool {
    if foreground_game().as_ref() != Some(game) || extra_copy_keys_down() {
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
    #[ignore = "requires a desktop with a non-game foreground window and Shift+Q available"]
    fn leaves_shift_q_available_to_a_non_game_foreground_window() {
        assert!(!unsafe { GetForegroundWindow() }.is_null());
        assert!(foreground_game().is_none());
        let root = tempfile::tempdir().unwrap();
        let _worker =
            PriceHotkey::start(HostChannel::new(), None, Settings::open(root.path()), true)
                .expect("start Windows foreground hook");
        let hwnd = ptr::null_mut();
        assert_ne!(
            unsafe { RegisterHotKey(hwnd, HOTKEY, MOD_SHIFT | MOD_NOREPEAT, u32::from(VK_Q)) },
            0,
            "Shift+Q is unavailable in the non-game foreground"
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
