use super::*;
use crate::price_clipboard::headless::{ENGLISH, SIMPLIFIED, TRADITIONAL, verify_drafts};
use nsh_platform_macos::{
    objc2::{msg_send, rc::Retained, runtime::ProtocolObject},
    objc2_app_kit::{NSPasteboardItem, NSPasteboardNameGeneral, NSPasteboardTypeRTF},
    objc2_foundation::{NSArray, NSData, NSString},
};
use std::{cell::Cell, fs, path::PathBuf};

const ORIGINAL_RTF: &[u8] = b"{\\rtf1\\ansi Original clipboard}";
const COPIED_RTF: &[u8] = b"{\\rtf1\\ansi Captured equipment}";

struct IsolatedBoard(Retained<NSPasteboard>);

impl IsolatedBoard {
    fn new() -> Self {
        let board = NSPasteboard::pasteboardWithUniqueName();
        assert_ne!(&*board.name(), unsafe { NSPasteboardNameGeneral });
        Self(board)
    }

    fn write(&self, value: &str, rtf: &[u8]) {
        let item = NSPasteboardItem::new();
        assert!(item.setString_forType(&NSString::from_str(value), unsafe {
            NSPasteboardTypeString
        }));
        assert!(
            item.setData_forType(&NSData::from_vec(rtf.to_vec()), unsafe {
                NSPasteboardTypeRTF
            })
        );
        self.0.clearContents();
        assert!(
            self.0
                .writeObjects(&NSArray::from_slice(&[ProtocolObject::from_ref(&*item)]))
        );
    }

    fn assert_contents(&self, contents: &str, rtf: &[u8], revision: isize) {
        assert_eq!(self.0.changeCount(), revision);
        assert_eq!(text(&self.0).as_deref(), Some(contents));
        let items = self.0.pasteboardItems().unwrap();
        assert_eq!(items.count(), 1);
        let item = items.objectAtIndex(0);
        // AppKit may advertise synthesized types. Check the two seeded values
        // and the revision rather than requiring an exact number of types.
        assert_eq!(
            item.dataForType(unsafe { NSPasteboardTypeRTF })
                .unwrap()
                .to_vec(),
            rtf
        );
        assert_eq!(self.0.changeCount(), revision);
    }
}

impl Drop for IsolatedBoard {
    fn drop(&mut self) {
        // SAFETY: Only release the test's private board, never the general pasteboard.
        let _: () = unsafe { msg_send![&*self.0, releaseGlobally] };
    }
}

#[test]
fn captures_fresh_equipment_and_preserves_clipboard_boundaries_without_windows() {
    let board = IsolatedBoard::new();
    let witness = IsolatedBoard::new();
    witness.write("Separate clipboard", ORIGINAL_RTF);
    let witness_revision = witness.0.changeCount();
    board.write("Original clipboard — 原始剪贴板", ORIGINAL_RTF);
    let initial = board.0.changeCount();
    let now = Instant::now();
    let replacement = AtomicBool::new(false);
    assert_eq!(
        Capture::begin(
            &board.0,
            Some(&replacement),
            || panic!("copy without explicit consent"),
            now
        )
        .err(),
        Some("clipboard-unsaved")
    );
    board.assert_contents("Original clipboard — 原始剪贴板", ORIGINAL_RTF, initial);
    assert_eq!(
        Capture::begin(&board.0, None, || false, now).err(),
        Some("copy-not-sent")
    );
    board.assert_contents("Original clipboard — 原始剪贴板", ORIGINAL_RTF, initial);

    let copies = Cell::new(0);
    let events = [ENGLISH, SIMPLIFIED, TRADITIONAL].map(|source| {
        let protected = (source == SIMPLIFIED).then_some(&replacement);
        if protected.is_some() {
            replacement.store(true, Ordering::Relaxed);
        }
        let request = Capture::begin(
            &board.0,
            protected,
            || {
                copies.set(copies.get() + 1);
                true
            },
            now,
        )
        .unwrap();
        assert_eq!(request.poll(&board.0, || true, now), None);
        board.0.clearContents();
        assert_eq!(request.poll(&board.0, || true, now), None);
        board.write(source, COPIED_RTF);
        let revision = board.0.changeCount();
        let captured = request.poll(&board.0, || true, now).unwrap().unwrap();
        assert_eq!(captured.localized, source != ENGLISH);
        assert_eq!(
            captured.text,
            if source == ENGLISH {
                source.trim_end()
            } else {
                source
            }
        );
        assert_eq!(read_current(&board.0).unwrap(), captured);
        board.assert_contents(source, COPIED_RTF, revision);
        event(Ok(captured))
    });
    assert_eq!(copies.get(), 3);
    assert!(!replacement.load(Ordering::Relaxed));
    let latest = board.0.changeCount();
    assert_eq!(
        Capture::begin(
            &board.0,
            Some(&replacement),
            || panic!("consent reused"),
            now
        )
        .err(),
        Some("clipboard-unsaved")
    );
    board.assert_contents(TRADITIONAL, COPIED_RTF, latest);

    let stale = Capture::begin(&board.0, None, || true, now).unwrap();
    assert_eq!(stale.poll(&board.0, || true, now), None);
    assert_eq!(
        stale.poll(&board.0, || true, now + COPY_WAIT),
        Some(Err("no-equipment-text"))
    );
    board.assert_contents(TRADITIONAL, COPIED_RTF, latest);

    let lost_focus = Capture::begin(&board.0, None, || true, now).unwrap();
    board.write(SIMPLIFIED, COPIED_RTF);
    let foreign_revision = board.0.changeCount();
    assert_eq!(
        lost_focus.poll(&board.0, || false, now),
        Some(Err("clipboard-changed"))
    );
    board.assert_contents(SIMPLIFIED, COPIED_RTF, foreign_revision);

    let race = Capture::begin(&board.0, None, || true, now).unwrap();
    board.write(TRADITIONAL, COPIED_RTF);
    let checks = Cell::new(0);
    assert_eq!(
        race.poll(
            &board.0,
            || {
                if checks.replace(1) == 1 {
                    board.write("Other app's newer text", ORIGINAL_RTF);
                }
                true
            },
            now
        ),
        None
    );
    let foreign_revision = board.0.changeCount();
    assert_eq!(
        race.poll(&board.0, || true, now),
        Some(Err("no-equipment-text"))
    );
    board.assert_contents("Other app's newer text", ORIGINAL_RTF, foreign_revision);
    witness.assert_contents("Separate clipboard", ORIGINAL_RTF, witness_revision);

    verify_drafts(events);
    let evidence = json!({
        "arch": std::env::consts::ARCH, "os": std::env::consts::OS,
        "scope": "private NSPasteboards and compiled NSH price draft; keyboard delivery and foreground simulated",
        "drafts": {"englishGlobal": true, "simplifiedChina": true, "traditionalChina": true,
            "localizedTextExact": true, "priceCommands": 0},
        "clipboard": {"freshCopies": copies.get(), "keptCopiedTextAndRtf": true, "manualReadUnchanged": true,
            "unchangedCountRejected": true, "emptyInterimUpdateIgnored": true, "failedDeliveryUnchanged": true,
            "replacementRefusedUntilAuthorized": true, "singleAuthorizationConsumed": true,
            "focusLossRejected": true, "concurrentReplacementKept": true, "separateBoardUnchanged": true,
            "generalBoardAccessed": false},
    });
    if let Some(path) = std::env::var_os("SUPERPOE_NSH_GAME_CLIPBOARD_EVIDENCE") {
        fs::write(
            PathBuf::from(path),
            serde_json::to_vec_pretty(&evidence).unwrap(),
        )
        .unwrap();
    }
    println!("PASS macOS clipboard and price drafts: {evidence}");
}
