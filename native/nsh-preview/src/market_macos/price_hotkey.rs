//! A session event tap that intercepts the configured chord only for the foreground game.
use super::{
    game::{CopyModifier, Game, foreground_game},
    game_clipboard::{Capture, event},
};
use crate::{
    price_clipboard::CapturedEquipment,
    price_hotkey_settings::{self, Settings},
};
use dispatch2::{DispatchQueue, DispatchTime};
use nsh_core::desktop::{Key, Shortcut};
use nsh_engine::HostChannel;
use nsh_platform_macos::{objc2::MainThreadMarker, objc2_app_kit::NSPasteboard};
use objc2_core_foundation::{
    CFMachPort, CFRetained, CFRunLoop, CFRunLoopSource, kCFRunLoopCommonModes,
};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventTapLocation, CGEventTapOptions,
    CGEventTapPlacement, CGEventTapProxy, CGEventType, CGPreflightListenEventAccess,
    CGPreflightPostEventAccess,
};
use std::{
    cell::{Cell, OnceCell},
    ffi::c_void,
    ptr::{self, NonNull},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

const KEY_C: u16 = 0x08; // kVK_ANSI_C
const POLL_INTERVAL: Duration = Duration::from_millis(25);

#[derive(Clone, Copy)]
struct Chord {
    code: u16,
    flags: CGEventFlags,
    character_key: bool,
}

impl Chord {
    fn new(shortcut: Shortcut) -> Option<Self> {
        // The native input event's code names the physical ANSI key on any layout.
        const ANSI: &[u8] = b"asdfhgzxcv\0bqwerty123465=97-80]ou[ip\0lj'k;\\,/nm.\0\0`";
        const FUNCTION_KEYS: [u16; 20] = [
            122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80,
            90,
        ];
        let code = match shortcut.key {
            Key::Char(c) => ANSI.iter().position(|&byte| char::from(byte) == c)? as u16,
            Key::Enter => 36,
            Key::Escape => 53,
            Key::Tab => 48,
            Key::Backspace => 51,
            Key::Delete => 117,
            Key::Insert => 114,
            Key::Space => 49,
            Key::Up => 126,
            Key::Down => 125,
            Key::Left => 123,
            Key::Right => 124,
            Key::Home => 115,
            Key::End => 119,
            Key::PageUp => 116,
            Key::PageDown => 121,
            Key::PrintScreen => return None,
            Key::F(n) => *FUNCTION_KEYS.get(usize::from(n - 1))?,
        };
        let flags = [
            (shortcut.ctrl, CGEventFlags::MaskControl),
            (shortcut.alt, CGEventFlags::MaskAlternate),
            (shortcut.shift, CGEventFlags::MaskShift),
            (shortcut.meta, CGEventFlags::MaskCommand),
        ]
        .into_iter()
        .filter_map(|(on, flag)| on.then_some(flag))
        .fold(CGEventFlags::empty(), |all, flag| all | flag);
        Some(Self {
            code,
            flags,
            character_key: matches!(shortcut.key, Key::Char(_) | Key::Space),
        })
    }

    fn matches(self, flags: CGEventFlags, repeated: bool) -> bool {
        let mut modifiers = CGEventFlags::MaskControl
            | CGEventFlags::MaskShift
            | CGEventFlags::MaskAlternate
            | CGEventFlags::MaskCommand;
        // macOS can set the Fn flag on a function or navigation key itself.
        if self.character_key {
            modifiers |= CGEventFlags::MaskSecondaryFn;
        }
        !repeated && flags.intersection(modifiers) == self.flags
    }

    fn probe(self) -> Result<(), &'static str> {
        // Probe the same exclusive Carbon reservation NSH uses for global shortcuts.
        // The event tap remains responsible for suppressing keys only in PoE2.
        let modifiers = [
            (CGEventFlags::MaskCommand, 1 << 8),
            (CGEventFlags::MaskShift, 1 << 9),
            (CGEventFlags::MaskAlternate, 1 << 11),
            (CGEventFlags::MaskControl, 1 << 12),
        ]
        .into_iter()
        .filter_map(|(flag, mask)| self.flags.intersects(flag).then_some(mask))
        .fold(0, |all, mask| all | mask);
        let mut handle = ptr::null_mut();
        let status = unsafe {
            RegisterEventHotKey(
                u32::from(self.code),
                modifiers,
                HotkeyId {
                    signature: u32::from_be_bytes(*b"SPpc"),
                    id: 1,
                },
                GetApplicationEventTarget(),
                1,
                &mut handle,
            )
        };
        if status != 0 {
            return Err("hotkey-in-use");
        }
        if unsafe { UnregisterEventHotKey(handle) } != 0 {
            return Err("hotkey-unavailable");
        }
        Ok(())
    }
}

#[repr(C)]
struct HotkeyId {
    signature: u32,
    id: u32,
}

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    fn GetApplicationEventTarget() -> *mut c_void;
    fn RegisterEventHotKey(
        code: u32,
        modifiers: u32,
        id: HotkeyId,
        target: *mut c_void,
        options: u32,
        out: *mut *mut c_void,
    ) -> i32;
    fn UnregisterEventHotKey(hotkey: *mut c_void) -> i32;
}

struct Configuration {
    settings: Settings,
    active: Option<Chord>,
}

struct TapState {
    tap: OnceCell<CFRetained<CFMachPort>>,
    consumed_down: Cell<Option<u16>>,
    configuration: Arc<Mutex<Configuration>>,
    capture: Arc<HotkeyCapture>,
}

pub struct PriceHotkey {
    state: Box<TapState>,
    source: CFRetained<CFRunLoopSource>,
}

impl PriceHotkey {
    pub fn start(
        host: HostChannel,
        replacement: Option<Arc<AtomicBool>>,
        settings: Settings,
    ) -> Result<Self, &'static str> {
        MainThreadMarker::new().ok_or("hotkey-unavailable")?;
        if !CGPreflightListenEventAccess() || !CGPreflightPostEventAccess() {
            return Err("hotkey-permission");
        }
        let run_loop = CFRunLoop::main().ok_or("hotkey-unavailable")?;
        let chord = Chord::new(settings.shortcut).ok_or("hotkey-invalid")?;
        let configuration = Arc::new(Mutex::new(Configuration {
            active: chord.probe().is_ok().then_some(chord),
            settings,
        }));
        let mut state = Box::new(TapState {
            tap: OnceCell::new(),
            consumed_down: Cell::new(None),
            configuration: configuration.clone(),
            capture: Arc::new(HotkeyCapture {
                host: host.clone(),
                replacement,
                pending: AtomicBool::new(false),
                closed: AtomicBool::new(false),
            }),
        });
        let events = (1 << CGEventType::KeyDown.0) | (1 << CGEventType::KeyUp.0);
        // The callback only runs from this main run loop, with the boxed state alive
        // until PriceHotkey::drop invalidates the source and tap on that thread.
        let tap = unsafe {
            CGEvent::tap_create(
                CGEventTapLocation::SessionEventTap,
                CGEventTapPlacement::HeadInsertEventTap,
                CGEventTapOptions::Default,
                events,
                Some(on_key),
                ptr::from_mut(state.as_mut()).cast(),
            )
        }
        .ok_or("hotkey-unavailable")?;
        let Some(source) = CFMachPort::new_run_loop_source(None, Some(&tap), 0) else {
            tap.invalidate();
            return Err("hotkey-unavailable");
        };
        let _ = state.tap.set(tap);
        run_loop.add_source(Some(&source), unsafe { kCFRunLoopCommonModes });
        let current = configuration.clone();
        host.handle(price_hotkey_settings::READ, move |call| {
            let config = current.lock().unwrap();
            let status = if config.active.is_some() {
                "available"
            } else {
                "hotkey-in-use"
            };
            call.resolve(config.settings.snapshot(status));
        });
        host.handle(price_hotkey_settings::SAVE, move |call| {
            let configuration = configuration.clone();
            DispatchQueue::main().exec_async(move || {
                let result = (|| {
                    let shortcut = price_hotkey_settings::proposed(call.data())?;
                    let mut config = configuration.lock().unwrap();
                    if config.settings.shortcut == shortcut && config.active.is_some() {
                        return config.settings.save(shortcut);
                    }
                    let chord = Chord::new(shortcut).ok_or("hotkey-invalid")?;
                    chord.probe()?;
                    let saved = config.settings.save(shortcut)?;
                    config.active = Some(chord);
                    Ok(saved)
                })();
                call.reply(result);
            });
        });
        Ok(Self { state, source })
    }
}

impl Drop for PriceHotkey {
    fn drop(&mut self) {
        self.state.capture.closed.store(true, Ordering::Relaxed);
        self.source.invalidate();
        if let Some(tap) = self.state.tap.get() {
            tap.invalidate();
        }
    }
}

unsafe extern "C-unwind" fn on_key(
    _proxy: CGEventTapProxy,
    kind: CGEventType,
    event: NonNull<CGEvent>,
    state: *mut c_void,
) -> *mut CGEvent {
    let state = unsafe { &*state.cast::<TapState>() };
    if kind == CGEventType::TapDisabledByTimeout {
        state.consumed_down.set(None);
        if let Some(tap) = state.tap.get() {
            CGEvent::tap_enable(tap, true);
        }
    }
    if !matches!(kind, CGEventType::KeyDown | CGEventType::KeyUp) {
        return event.as_ptr();
    }
    let key = unsafe { event.as_ref() };
    let code = CGEvent::integer_value_field(Some(key), CGEventField::KeyboardEventKeycode) as u16;
    if state.consumed_down.get() == Some(code) {
        if kind == CGEventType::KeyUp {
            state.consumed_down.set(None);
        }
        return ptr::null_mut();
    }
    if kind == CGEventType::KeyUp || state.consumed_down.get().is_some() {
        return event.as_ptr();
    }
    let active = state.configuration.lock().unwrap().active;
    let repeated =
        CGEvent::integer_value_field(Some(key), CGEventField::KeyboardEventAutorepeat) != 0;
    if !active.is_some_and(|chord| {
        chord.code == code && chord.matches(CGEvent::flags(Some(key)), repeated)
    }) {
        return event.as_ptr();
    }
    let Some(game) = foreground_game() else {
        return event.as_ptr();
    };
    state.consumed_down.set(Some(code));
    if !state.capture.pending.swap(true, Ordering::Relaxed) {
        let capture = state.capture.clone();
        DispatchQueue::main().exec_async(move || capture.begin(game));
    }
    ptr::null_mut()
}

fn post_copy(game: Game) -> bool {
    let Some(down) = CGEvent::new_keyboard_event(None, KEY_C, true) else {
        return false;
    };
    let Some(up) = CGEvent::new_keyboard_event(None, KEY_C, false) else {
        return false;
    };
    let modifier = match game.copy_modifier {
        CopyModifier::Command => CGEventFlags::MaskCommand,
        CopyModifier::Control => CGEventFlags::MaskControl,
    };
    CGEvent::set_flags(Some(&down), modifier);
    CGEvent::set_flags(Some(&up), modifier);
    if foreground_game() != Some(game) {
        return false;
    }
    // Target that PID even if a different app gains focus between the two events.
    CGEvent::post_to_pid(game.pid, Some(&down));
    CGEvent::post_to_pid(game.pid, Some(&up));
    true
}

struct HotkeyCapture {
    host: HostChannel,
    replacement: Option<Arc<AtomicBool>>,
    pending: AtomicBool,
    closed: AtomicBool,
}

impl HotkeyCapture {
    fn begin(self: Arc<Self>, game: Game) {
        if self.closed.load(Ordering::Relaxed) {
            return;
        }
        if !CGPreflightPostEventAccess() {
            return self.finish(Err("hotkey-permission"));
        }
        if foreground_game() != Some(game) {
            return self.finish(Err("copy-not-sent"));
        }
        let board = NSPasteboard::generalPasteboard();
        match Capture::begin(
            &board,
            self.replacement.as_deref(),
            || post_copy(game),
            Instant::now(),
        ) {
            Ok(request) => self.poll(game, request),
            Err(state) => self.finish(Err(state)),
        }
    }

    fn poll(self: Arc<Self>, game: Game, request: Capture) {
        if self.closed.load(Ordering::Relaxed) {
            return;
        }
        let board = NSPasteboard::generalPasteboard();
        if let Some(result) =
            request.poll(&board, || foreground_game() == Some(game), Instant::now())
        {
            return self.finish(result);
        }
        let next = self.clone();
        let delay = DispatchTime::try_from(POLL_INTERVAL)
            .expect("clipboard poll interval fits dispatch time");
        if DispatchQueue::main()
            .after(delay, move || next.poll(game, request))
            .is_err()
        {
            self.finish(Err("no-equipment-text"));
        }
    }

    fn finish(&self, result: Result<CapturedEquipment, &'static str>) {
        self.pending.store(false, Ordering::Relaxed);
        let _ = self.host.send("priceHotkey", event(result));
    }
}

#[cfg(test)]
#[test]
fn accepts_single_control_press_and_rejects_modified_and_repeated_chords() {
    let ctrl = CGEventFlags::MaskControl;
    let chord = Chord::new(price_hotkey_settings::parse("Ctrl+D").unwrap()).unwrap();
    assert_eq!(chord.code, 2);
    assert!(chord.matches(ctrl, false));
    assert!(chord.matches(ctrl | CGEventFlags::MaskAlphaShift, false));
    assert!(!chord.matches(ctrl, true));
    for modifier in [
        CGEventFlags::MaskCommand,
        CGEventFlags::MaskShift,
        CGEventFlags::MaskAlternate,
        CGEventFlags::MaskSecondaryFn,
    ] {
        assert!(!chord.matches(ctrl | modifier, false));
        assert!(!chord.matches(modifier, false));
    }
    let custom = Chord::new(price_hotkey_settings::parse("Ctrl+Shift+F10").unwrap()).unwrap();
    assert_eq!(custom.code, 109);
    let custom_flags = ctrl | CGEventFlags::MaskShift | CGEventFlags::MaskSecondaryFn;
    assert!(custom.matches(custom_flags, false));
    assert!(!custom.matches(ctrl, false));
}
