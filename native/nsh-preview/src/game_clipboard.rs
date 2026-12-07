//! Preserve the clipboard around an authorized game copy. Only the game-owned change is replaced.
use std::{
    ptr, thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{GlobalFree, HANDLE, HWND},
    Graphics::Gdi::DeleteObject,
    System::{
        DataExchange::*,
        Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock},
        Ole::{
            CF_BITMAP, CF_DIB, CF_DIBV5, CF_HDROP, CF_LOCALE, CF_OEMTEXT, CF_TEXT, CF_UNICODETEXT,
        },
    },
    UI::WindowsAndMessaging::{
        CopyImage, GetWindowThreadProcessId, IMAGE_BITMAP, LR_CREATEDIBSECTION,
    },
};

const MAX_CLIPBOARD_BYTES: usize = 32 * 1024 * 1024;
const COPY_WAIT: Duration = Duration::from_secs(2);

struct Clipboard;
impl Clipboard {
    fn open(window: HWND) -> Option<Self> {
        (unsafe { OpenClipboard(window) } != 0).then(|| Self)
    }

    fn snapshot() -> Result<Vec<Format>, &'static str> {
        let mut formats = Vec::new();
        let mut bytes_left = MAX_CLIPBOARD_BYTES;
        let mut previous = 0;
        loop {
            unsafe {
                windows_sys::Win32::Foundation::SetLastError(0);
            }
            let kind = unsafe { EnumClipboardFormats(previous) };
            if kind == 0 {
                return if unsafe { windows_sys::Win32::Foundation::GetLastError() } == 0 {
                    Ok(formats)
                } else {
                    Err("clipboard-unsaved")
                };
            }
            previous = kind;
            if formats.len() >= 128 {
                return Err("clipboard-unsaved");
            }
            formats.push(Format::copy(kind, &mut bytes_left).ok_or("clipboard-unsaved")?);
        }
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        unsafe {
            CloseClipboard();
        }
    }
}

struct Format {
    kind: u32,
    handle: HANDLE,
}

impl Format {
    fn copy(kind: u32, bytes_left: &mut usize) -> Option<Self> {
        let bitmap = kind == u32::from(CF_BITMAP);
        if !bitmap && !uses_global_memory(kind) {
            return None;
        }
        let source = unsafe { GetClipboardData(kind) };
        if source.is_null() {
            return None;
        }
        if bitmap {
            let mut info: windows_sys::Win32::Graphics::Gdi::BITMAP = unsafe { std::mem::zeroed() };
            let size = std::mem::size_of_val(&info) as i32;
            if unsafe {
                windows_sys::Win32::Graphics::Gdi::GetObjectW(
                    source,
                    size,
                    std::ptr::from_mut(&mut info).cast(),
                )
            } != size
            {
                return None;
            }
            let bytes = (usize::try_from(info.bmWidth).ok()?)
                .checked_mul(usize::try_from(info.bmHeight).ok()?)?
                .checked_mul(4)?;
            *bytes_left = bytes_left.checked_sub(bytes)?;
            let handle = unsafe { CopyImage(source, IMAGE_BITMAP, 0, 0, LR_CREATEDIBSECTION) };
            return (!handle.is_null()).then_some(Self { kind, handle });
        }
        let size = unsafe { GlobalSize(source) };
        if size == 0 {
            return None;
        }
        *bytes_left = bytes_left.checked_sub(size)?;
        let source_data = unsafe { GlobalLock(source) };
        if source_data.is_null() {
            return None;
        }
        let handle = unsafe { GlobalAlloc(GMEM_MOVEABLE, size) };
        if handle.is_null() {
            unsafe {
                GlobalUnlock(source);
            }
            return None;
        }
        let clone = Self { kind, handle };
        let target_data = unsafe { GlobalLock(handle) };
        if !target_data.is_null() {
            unsafe {
                ptr::copy_nonoverlapping(source_data.cast::<u8>(), target_data.cast::<u8>(), size);
                GlobalUnlock(handle);
            }
        }
        unsafe {
            GlobalUnlock(source);
        }
        (!target_data.is_null()).then_some(clone)
    }

    fn publish(&mut self) -> bool {
        if unsafe { SetClipboardData(self.kind, self.handle) }.is_null() {
            return false;
        }
        self.handle = ptr::null_mut();
        true
    }
}

impl Drop for Format {
    fn drop(&mut self) {
        if self.handle.is_null() {
            return;
        }
        unsafe {
            if self.kind == u32::from(CF_BITMAP) {
                DeleteObject(self.handle);
            } else {
                GlobalFree(self.handle);
            }
        }
    }
}

fn uses_global_memory(kind: u32) -> bool {
    if let Ok(kind) = u16::try_from(kind) {
        if matches!(
            kind,
            CF_TEXT | CF_DIB | CF_DIBV5 | CF_HDROP | CF_LOCALE | CF_OEMTEXT | CF_UNICODETEXT
        ) {
            return true;
        }
    }
    if !(0xc000..=0xffff).contains(&kind) {
        return false;
    }
    let mut name = [0; 256];
    let length = unsafe { GetClipboardFormatNameW(kind, name.as_mut_ptr(), name.len() as i32) };
    // OLE's private data can contain references to the original owner, not independent bytes.
    length > 0
        && !matches!(
            String::from_utf16_lossy(&name[..length as usize]).as_str(),
            "Ole Private Data" | "DataObject"
        )
}

fn read_text() -> Option<String> {
    let handle = unsafe { GetClipboardData(u32::from(CF_UNICODETEXT)) };
    if handle.is_null() {
        return None;
    }
    let size = unsafe { GlobalSize(handle) } / 2;
    if !(1..=100_000).contains(&size) {
        return None;
    }
    let raw = unsafe { GlobalLock(handle) };
    if raw.is_null() {
        return None;
    }
    let result = {
        let text = unsafe { std::slice::from_raw_parts(raw.cast::<u16>(), size) };
        text.iter()
            .position(|&ch| ch == 0)
            .and_then(|end| String::from_utf16(&text[..end]).ok())
    };
    unsafe {
        GlobalUnlock(handle);
    }
    result
}

fn owner_pid() -> u32 {
    let mut pid = 0;
    let owner = unsafe { GetClipboardOwner() };
    if !owner.is_null() {
        unsafe {
            GetWindowThreadProcessId(owner, &mut pid);
        }
    }
    pid
}

fn stable_snapshot(window: HWND) -> Result<(Vec<Format>, u32), &'static str> {
    // Rendering a delayed/synthesized format may change the sequence when
    // the clipboard closes. Retry before sending input, never after it.
    for _ in 0..3 {
        let Some(clipboard) = Clipboard::open(window) else {
            return Err("clipboard-busy");
        };
        let previous = Clipboard::snapshot()?;
        let sequence = unsafe { GetClipboardSequenceNumber() };
        drop(clipboard);
        if unsafe { GetClipboardSequenceNumber() } == sequence {
            return Ok((previous, sequence));
        }
    }
    Err("clipboard-unstable-before-copy")
}

#[derive(Debug, PartialEq, Eq)]
pub struct CapturedEquipment {
    pub text: String,
    pub localized: bool,
}

fn equipment_text(text: String) -> Option<CapturedEquipment> {
    let header = text.trim_start_matches('\u{feff}').trim_start();
    if text.len() > 100_000 {
        return None;
    }
    let (_, _, localized) = crate::price_check::rarity_header(&text)?;
    let text = if localized {
        text
    } else {
        header.trim_end().to_owned()
    };
    Some(CapturedEquipment { text, localized })
}

pub fn read_current_equipment() -> Result<CapturedEquipment, &'static str> {
    let _clipboard = Clipboard::open(ptr::null_mut()).ok_or("clipboard-busy")?;
    read_text()
        .and_then(equipment_text)
        .ok_or("no-equipment-text")
}

fn ownerless_equipment(text: String) -> Option<CapturedEquipment> {
    let mut lines = text.trim_start_matches('\u{feff}').trim_start().lines();
    let (label, value) = lines.next()?.split_once([':', '：'])?;
    if !matches!(
        label.trim(),
        "Item Class" | "物品類別" | "物品種類" | "物品类别" | "物品种类"
    ) || value.trim().is_empty()
        || !lines.any(|line| line.trim() == "--------")
    {
        return None;
    }
    equipment_text(text)
}

#[derive(Clone, Copy)]
pub enum ClipboardMode {
    Replace,
    Preserve,
    ReplaceIfUnsupported,
}

pub fn capture(
    window: HWND,
    game_pid: u32,
    mode: ClipboardMode,
    copy_from_foreground: impl FnOnce() -> bool,
    game_remains_foreground: impl FnOnce() -> bool,
) -> Result<(CapturedEquipment, &'static str), &'static str> {
    let (mut previous, sequence) = match mode {
        ClipboardMode::Replace => (None, unsafe { GetClipboardSequenceNumber() }),
        ClipboardMode::Preserve | ClipboardMode::ReplaceIfUnsupported => {
            match stable_snapshot(window) {
                Ok((formats, sequence)) => (Some(formats), sequence),
                Err("clipboard-unsaved") if matches!(mode, ClipboardMode::ReplaceIfUnsupported) => {
                    (None, unsafe { GetClipboardSequenceNumber() })
                }
                Err(state) => return Err(state),
            }
        }
    };
    if !copy_from_foreground() {
        return Err("copy-not-sent");
    }

    let deadline = Instant::now() + COPY_WAIT;
    let mut ownerless_sequence = None;
    while Instant::now() < deadline {
        if unsafe { GetClipboardSequenceNumber() } != sequence {
            if let Some(_clipboard) = Clipboard::open(window) {
                let current_sequence = unsafe { GetClipboardSequenceNumber() };
                if current_sequence == sequence {
                    continue;
                }
                let owner = owner_pid();
                if owner == 0 {
                    ownerless_sequence = Some(current_sequence);
                    // A clipboard update can become visible before its writer.
                    // Release the lock so the copy can complete.
                    drop(_clipboard);
                    thread::sleep(Duration::from_millis(25));
                    continue;
                }
                if owner != game_pid {
                    return Err("clipboard-changed");
                }
                let text = read_text();
                let Some(previous) = &mut previous else {
                    return text
                        .and_then(equipment_text)
                        .map(|item| (item, "kept"))
                        .ok_or("no-equipment-text");
                };
                // The lock is still held. Another app cannot write between the
                // ownership check and restoring our independent snapshots.
                if unsafe { EmptyClipboard() } == 0 {
                    return Err("clipboard-restore-failed");
                }
                let mut restored = true;
                for format in previous {
                    restored &= format.publish();
                }
                if !restored {
                    return Err("clipboard-restore-failed");
                }
                return text
                    .and_then(equipment_text)
                    .map(|item| (item, "restored"))
                    .ok_or("no-equipment-text");
            }
        }
        thread::sleep(Duration::from_millis(25));
    }
    let Some(observed_sequence) = ownerless_sequence else {
        return Err("no-equipment-text");
    };
    // Ctrl+D authorizes filling a draft from a fresh game-shaped clipboard
    // update, but only a verified game owner authorizes writing back.
    if let Some(_clipboard) = Clipboard::open(window) {
        if unsafe { GetClipboardSequenceNumber() } == observed_sequence
            && owner_pid() == 0
            && game_remains_foreground()
        {
            if let Some(item) = read_text().and_then(ownerless_equipment) {
                return Ok((
                    item,
                    if previous.is_some() {
                        "owner-unknown"
                    } else {
                        "kept"
                    },
                ));
            }
        }
    }
    Err("clipboard-owner-unknown")
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::System::{StationsAndDesktops::*, Threading::GetCurrentThreadId};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, HWND_MESSAGE,
    };

    const TRADITIONAL_RING: &str = "物品種類: 戒指\r\n稀有度: 稀有\r\n昏暗 神力\r\n金光戒指\r\n--------\r\n{ 前綴 \"鈷藍的\"(階層：1) — 魔力 }\r\n+176(165-179)最大魔力\r\n";

    #[test]
    fn recognizes_chinese_headers_without_rewriting_advanced_item_text() {
        for text in [TRADITIONAL_RING, "物品种类：戒指\n稀有度：稀有\n金光戒指"] {
            assert_eq!(
                equipment_text(text.into()),
                Some(CapturedEquipment {
                    text: text.into(),
                    localized: true
                })
            );
        }
        assert_eq!(equipment_text("稀有度： ".into()), None);
    }

    #[test]
    fn ownerless_text_requires_the_game_clipboard_structure() {
        assert_eq!(
            ownerless_equipment(TRADITIONAL_RING.into()),
            equipment_text(TRADITIONAL_RING.into())
        );
        assert_eq!(
            ownerless_equipment("稀有度: 稀有\n金光戒指\n--------".into()),
            None
        );
        assert_eq!(
            ownerless_equipment("物品種類: 戒指\n稀有度: 稀有\n金光戒指".into()),
            None
        );
    }

    #[test]
    fn replacement_mode_attempts_the_copy_without_opening_the_old_clipboard() {
        // An invalid HWND would prevent a snapshot, but replacement mode must
        // still reach the foreground input callback.
        assert_eq!(
            capture(
                1usize as HWND,
                1,
                ClipboardMode::Replace,
                || false,
                || false
            ),
            Err("copy-not-sent")
        );
    }

    #[test]
    #[ignore = "must run serially because the fixture switches the test process's window station"]
    fn restores_win32_clipboard_after_supported_and_invalid_game_copies() {
        let _desktop = unsafe { PrivateDesktop::open() };
        let window = fixture_window();
        write_fixture_text(window, "original clipboard — 原始内容");
        let before = clipboard_contents(window);
        let pid = std::process::id();
        let item = "Item Class: Rings\r\nRarity: Rare\r\nAmethyst Ring";
        for (text, localized) in [(item, false), (TRADITIONAL_RING, true)] {
            assert_eq!(
                capture(
                    window,
                    pid,
                    ClipboardMode::Preserve,
                    || write_fixture_text(window, text),
                    || true
                ),
                Ok((
                    CapturedEquipment {
                        text: text.into(),
                        localized
                    },
                    "restored"
                ))
            );
            assert!(
                clipboard_contents(window) == before,
                "clipboard changed after valid copy"
            );
        }
        assert_eq!(
            capture(
                window,
                pid,
                ClipboardMode::Preserve,
                || write_fixture_text(window, "not an item"),
                || true
            ),
            Err("no-equipment-text")
        );
        assert!(
            clipboard_contents(window) == before,
            "clipboard changed after invalid copy"
        );
        assert_eq!(
            capture(window, pid, ClipboardMode::Preserve, || false, || true),
            Err("copy-not-sent")
        );
        assert!(
            clipboard_contents(window) == before,
            "clipboard changed without a delivered copy"
        );
        assert_eq!(
            capture(
                window,
                0,
                ClipboardMode::Preserve,
                || write_fixture_text(window, "new clipboard"),
                || true
            ),
            Err("clipboard-changed")
        );
        assert_eq!(
            clipboard_contents(window).0.as_deref(),
            Some("new clipboard")
        );
        write_fixture_text(window, TRADITIONAL_RING);
        let before_manual_read = clipboard_contents(window);
        assert_eq!(
            read_current_equipment(),
            equipment_text(TRADITIONAL_RING.into()).ok_or("no-equipment-text")
        );
        assert!(
            clipboard_contents(window) == before_manual_read,
            "manual reading must not replace the clipboard"
        );
        assert_eq!(
            capture(
                window,
                pid,
                ClipboardMode::Preserve,
                || {
                    let _clipboard =
                        Clipboard::open(ptr::null_mut()).expect("open clipboard without an owner");
                    unsafe { EmptyClipboard() != 0 }
                },
                || true
            ),
            Err("clipboard-owner-unknown")
        );
        assert!(
            clipboard_contents(window).1.is_empty(),
            "ownerless update was overwritten"
        );
        let write_without_owner = || {
            let writer = fixture_window();
            write_fixture_text(writer, TRADITIONAL_RING);
            unsafe {
                DestroyWindow(writer);
            }
            assert_eq!(owner_pid(), 0);
            true
        };
        assert_eq!(
            capture(
                window,
                pid,
                ClipboardMode::Preserve,
                write_without_owner,
                || false
            ),
            Err("clipboard-owner-unknown")
        );
        assert_eq!(
            capture(
                window,
                pid,
                ClipboardMode::Preserve,
                write_without_owner,
                || true
            ),
            Ok((
                CapturedEquipment {
                    text: TRADITIONAL_RING.into(),
                    localized: true
                },
                "owner-unknown"
            ))
        );
        assert_eq!(
            clipboard_contents(window).0.as_deref(),
            Some(TRADITIONAL_RING)
        );
        let ole_private = unsafe { RegisterClipboardFormatW(windows_sys::w!("Ole Private Data")) };
        assert_ne!(ole_private, 0);
        write_fixture_format(window, "opaque fixture data", ole_private);
        let sequence = unsafe { GetClipboardSequenceNumber() };
        assert_eq!(
            capture(
                window,
                pid,
                ClipboardMode::Preserve,
                || panic!("must not send input for an unsupported format"),
                || true
            ),
            Err("clipboard-unsaved")
        );
        assert_eq!(unsafe { GetClipboardSequenceNumber() }, sequence);
        assert_eq!(
            capture(
                window,
                pid,
                ClipboardMode::ReplaceIfUnsupported,
                || write_fixture_text(window, TRADITIONAL_RING),
                || true
            ),
            Ok((
                CapturedEquipment {
                    text: TRADITIONAL_RING.into(),
                    localized: true
                },
                "kept"
            ))
        );
        assert_eq!(
            clipboard_contents(window).0.as_deref(),
            Some(TRADITIONAL_RING)
        );
        write_fixture_format(window, "opaque fixture data", ole_private);
        assert_eq!(
            capture(
                window,
                pid,
                ClipboardMode::Replace,
                || write_fixture_text(window, TRADITIONAL_RING),
                || true
            ),
            Ok((
                CapturedEquipment {
                    text: TRADITIONAL_RING.into(),
                    localized: true
                },
                "kept"
            ))
        );
        assert_eq!(
            clipboard_contents(window).0.as_deref(),
            Some(TRADITIONAL_RING)
        );
        unsafe {
            DestroyWindow(window);
        }
    }

    #[test]
    #[ignore = "must run serially because the fixture switches the test process's window station"]
    fn preserves_rich_text_bytes_alongside_unicode_when_capturing_equipment() {
        let _desktop = unsafe { PrivateDesktop::open() };
        let window = fixture_window();
        let original = "Original clipboard — 原始剪贴板";
        let unicode: Vec<u16> = original.encode_utf16().chain([0]).collect();
        let rtf = b"{\\rtf1\\ansi Clipboard \\b fixture\\b0 .}\0";
        let rich_text = unsafe { RegisterClipboardFormatW(windows_sys::w!("Rich Text Format")) };
        assert_ne!(rich_text, 0);
        {
            let _clipboard = Clipboard::open(window).expect("open fixture clipboard");
            assert_ne!(unsafe { EmptyClipboard() }, 0);
            assert!(publish_fixture_bytes(
                u32::from(CF_UNICODETEXT),
                utf16_bytes(&unicode)
            ));
            assert!(publish_fixture_bytes(rich_text, rtf));
        }
        let before = clipboard_contents(window);
        let item = capture(
            window,
            std::process::id(),
            ClipboardMode::Preserve,
            || write_fixture_text(window, TRADITIONAL_RING),
            || true,
        );
        assert_eq!(
            item,
            Ok((
                CapturedEquipment {
                    text: TRADITIONAL_RING.into(),
                    localized: true
                },
                "restored"
            ))
        );
        assert_eq!(clipboard_contents(window), before);

        let _clipboard = Clipboard::open(window).expect("open restored clipboard");
        let data = unsafe { GetClipboardData(rich_text) };
        assert!(!data.is_null() && unsafe { GlobalSize(data) } >= rtf.len());
        let bytes = unsafe { GlobalLock(data) }.cast::<u8>();
        assert!(!bytes.is_null());
        let restored = unsafe { std::slice::from_raw_parts(bytes, rtf.len()) }.to_vec();
        unsafe { GlobalUnlock(data) };
        assert_eq!(restored, rtf);
        println!(
            "PASS verified-owner equipment copy returned restored; original Unicode, formats and RTF bytes match in a private Window Station"
        );
    }

    fn fixture_window() -> HWND {
        let window = unsafe {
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
        assert!(!window.is_null());
        window
    }

    struct PrivateDesktop {
        old_station: HWINSTA,
        old_desktop: HDESK,
        station: HWINSTA,
        desktop: HDESK,
    }

    impl PrivateDesktop {
        unsafe fn open() -> Self {
            const GENERIC_ALL: u32 = 0x1000_0000;
            unsafe {
                let old_station = GetProcessWindowStation();
                let old_desktop = GetThreadDesktop(GetCurrentThreadId());
                let station = CreateWindowStationW(ptr::null(), 0, GENERIC_ALL, ptr::null());
                assert!(!station.is_null(), "create isolated window station");
                let mut fixture = Self {
                    old_station,
                    old_desktop,
                    station,
                    desktop: ptr::null_mut(),
                };
                assert_ne!(
                    SetProcessWindowStation(station),
                    0,
                    "select isolated window station"
                );
                fixture.desktop = CreateDesktopW(
                    windows_sys::w!("ClipboardFixture"),
                    ptr::null(),
                    ptr::null(),
                    0,
                    GENERIC_ALL,
                    ptr::null(),
                );
                assert!(!fixture.desktop.is_null(), "create isolated desktop");
                assert_ne!(
                    SetThreadDesktop(fixture.desktop),
                    0,
                    "select isolated desktop"
                );
                fixture
            }
        }
    }

    impl Drop for PrivateDesktop {
        fn drop(&mut self) {
            unsafe {
                SetProcessWindowStation(self.old_station);
                SetThreadDesktop(self.old_desktop);
                if !self.desktop.is_null() {
                    CloseDesktop(self.desktop);
                }
                CloseWindowStation(self.station);
            }
        }
    }

    fn clipboard_contents(window: HWND) -> (Option<String>, Vec<u32>) {
        let _clipboard = Clipboard::open(window).expect("open desktop clipboard");
        let formats = Clipboard::snapshot().expect("desktop clipboard must be safely preservable");
        (
            read_text(),
            formats.iter().map(|format| format.kind).collect(),
        )
    }

    fn write_fixture_text(window: HWND, text: &str) -> bool {
        write_fixture_format(window, text, u32::from(CF_UNICODETEXT))
    }

    fn write_fixture_format(window: HWND, text: &str, kind: u32) -> bool {
        let utf16: Vec<_> = text.encode_utf16().chain([0]).collect();
        let _clipboard = Clipboard::open(window).expect("open fixture clipboard");
        assert_ne!(unsafe { EmptyClipboard() }, 0);
        publish_fixture_bytes(kind, utf16_bytes(&utf16))
    }

    fn utf16_bytes(text: &[u16]) -> &[u8] {
        unsafe { std::slice::from_raw_parts(text.as_ptr().cast(), std::mem::size_of_val(text)) }
    }

    fn publish_fixture_bytes(kind: u32, bytes: &[u8]) -> bool {
        let size = bytes.len();
        let handle = unsafe { GlobalAlloc(GMEM_MOVEABLE, size) };
        assert!(!handle.is_null());
        let mut format = Format { kind, handle };
        let target = unsafe { GlobalLock(handle) };
        assert!(!target.is_null());
        unsafe {
            ptr::copy_nonoverlapping(bytes.as_ptr(), target.cast(), size);
            GlobalUnlock(handle);
        }
        format.publish()
    }
}
