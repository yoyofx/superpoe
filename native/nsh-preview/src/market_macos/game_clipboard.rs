use crate::price_clipboard::{
    CapturedEquipment, MAX_TEXT_BYTES, equipment_text, ownerless_equipment,
};
use dispatch2::DispatchQueue;
use nsh_engine::HostChannel;
use nsh_platform_macos::objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
use serde_json::{Value, json};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

const COPY_WAIT: Duration = Duration::from_millis(1_500);

pub fn bind_read_clipboard(host: &HostChannel) {
    host.handle("price.readClipboard", |call| {
        DispatchQueue::main().exec_async(move || {
            let pasteboard = NSPasteboard::generalPasteboard();
            call.resolve(event(read_current(&pasteboard)));
        });
    });
}

pub(super) fn event(result: Result<CapturedEquipment, &'static str>) -> Value {
    match result {
        Ok(item) => {
            json!({"state":"captured", "text":item.text, "localized":item.localized, "clipboard":"kept"})
        }
        Err(state) => json!({"state":state}),
    }
}

fn text(pasteboard: &NSPasteboard) -> Option<String> {
    let value = pasteboard.stringForType(unsafe { NSPasteboardTypeString })?;
    (value.length() <= MAX_TEXT_BYTES).then(|| value.to_string())
}

pub(super) fn read_current(pasteboard: &NSPasteboard) -> Result<CapturedEquipment, &'static str> {
    let revision = pasteboard.changeCount();
    let contents = text(pasteboard);
    if pasteboard.changeCount() != revision {
        return Err("clipboard-changed");
    }
    contents.and_then(equipment_text).ok_or("no-equipment-text")
}

pub(super) struct Capture {
    before: isize,
    deadline: Instant,
}

impl Capture {
    pub fn begin(
        pasteboard: &NSPasteboard,
        replacement: Option<&AtomicBool>,
        send_copy: impl FnOnce() -> bool,
        now: Instant,
    ) -> Result<Self, &'static str> {
        // NSPasteboard has no public writer PID or conditional restore. A protected
        // copy cannot be sent unless the user explicitly permits one replacement.
        if replacement.is_some_and(|allow| !allow.swap(false, Ordering::Relaxed)) {
            return Err("clipboard-unsaved");
        }
        let before = pasteboard.changeCount();
        if !send_copy() {
            return Err("copy-not-sent");
        }
        Ok(Self {
            before,
            deadline: now + COPY_WAIT,
        })
    }

    pub fn poll(
        &self,
        pasteboard: &NSPasteboard,
        same_game: impl Fn() -> bool,
        now: Instant,
    ) -> Option<Result<CapturedEquipment, &'static str>> {
        if !same_game() {
            return Some(Err("clipboard-changed"));
        }
        if now >= self.deadline {
            return Some(Err("no-equipment-text"));
        }
        let revision = pasteboard.changeCount();
        if revision == self.before {
            return None;
        }
        // A game can clear the board before publishing the item. Wait for one text
        // item in the same change generation, without touching the board ourselves.
        if pasteboard.pasteboardItems()?.count() != 1 {
            return None;
        }
        let contents = text(pasteboard)?;
        if !same_game() {
            return Some(Err("clipboard-changed"));
        }
        if pasteboard.changeCount() != revision {
            return None;
        }
        Some(ownerless_equipment(contents).ok_or("no-equipment-text"))
    }
}

#[cfg(test)]
#[path = "game_clipboard/headless.rs"]
mod headless;
