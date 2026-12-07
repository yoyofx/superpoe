//! A session event tap that intercepts Ctrl+D only for the foreground game.
use super::{
    game::{CopyModifier, Game, foreground_game},
    game_clipboard::{Capture, event},
};
use crate::price_clipboard::CapturedEquipment;
use dispatch2::{DispatchQueue, DispatchTime};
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
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

const KEY_D: i64 = 0x02; // kVK_ANSI_D
const KEY_C: u16 = 0x08; // kVK_ANSI_C
const POLL_INTERVAL: Duration = Duration::from_millis(25);

struct TapState {
    tap: OnceCell<CFRetained<CFMachPort>>,
    consumed_down: Cell<bool>,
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
    ) -> Result<Self, &'static str> {
        MainThreadMarker::new().ok_or("hotkey-unavailable")?;
        if !CGPreflightListenEventAccess() || !CGPreflightPostEventAccess() {
            return Err("hotkey-permission");
        }
        let run_loop = CFRunLoop::main().ok_or("hotkey-unavailable")?;
        let mut state = Box::new(TapState {
            tap: OnceCell::new(),
            consumed_down: Cell::new(false),
            capture: Arc::new(HotkeyCapture {
                host,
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
        state.consumed_down.set(false);
        if let Some(tap) = state.tap.get() {
            CGEvent::tap_enable(tap, true);
        }
    }
    if !matches!(kind, CGEventType::KeyDown | CGEventType::KeyUp) {
        return event.as_ptr();
    }
    let key = unsafe { event.as_ref() };
    if CGEvent::integer_value_field(Some(key), CGEventField::KeyboardEventKeycode) != KEY_D {
        return event.as_ptr();
    }
    if kind == CGEventType::KeyUp {
        return if state.consumed_down.replace(false) {
            ptr::null_mut()
        } else {
            event.as_ptr()
        };
    }
    if state.consumed_down.get() {
        return ptr::null_mut();
    }
    let repeated =
        CGEvent::integer_value_field(Some(key), CGEventField::KeyboardEventAutorepeat) != 0;
    if !is_price_chord(CGEvent::flags(Some(key)), repeated) {
        return event.as_ptr();
    }
    let Some(game) = foreground_game() else {
        return event.as_ptr();
    };
    state.consumed_down.set(true);
    if !state.capture.pending.swap(true, Ordering::Relaxed) {
        let capture = state.capture.clone();
        DispatchQueue::main().exec_async(move || capture.begin(game));
    }
    ptr::null_mut()
}

fn is_price_chord(flags: CGEventFlags, repeated: bool) -> bool {
    let modifiers = CGEventFlags::MaskControl
        | CGEventFlags::MaskShift
        | CGEventFlags::MaskAlternate
        | CGEventFlags::MaskCommand
        | CGEventFlags::MaskSecondaryFn;
    !repeated && flags.intersection(modifiers) == CGEventFlags::MaskControl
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
    assert!(is_price_chord(ctrl, false));
    assert!(is_price_chord(ctrl | CGEventFlags::MaskAlphaShift, false));
    assert!(!is_price_chord(ctrl, true));
    for modifier in [
        CGEventFlags::MaskCommand,
        CGEventFlags::MaskShift,
        CGEventFlags::MaskAlternate,
        CGEventFlags::MaskSecondaryFn,
    ] {
        assert!(!is_price_chord(ctrl | modifier, false));
        assert!(!is_price_chord(modifier, false));
    }
}
