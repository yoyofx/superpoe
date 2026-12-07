use super::{export, export_with_copy, macos::write_pasteboard_png, tests::verify_rgb_png};
use nsh_platform_macos::{
    objc2::{
        AnyThread, msg_send,
        rc::{Retained, autoreleasepool},
    },
    objc2_app_kit::{
        NSImage, NSPasteboard, NSPasteboardNameGeneral, NSPasteboardTypePNG, NSPasteboardTypeString,
    },
    objc2_foundation::NSString,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf, sync::Mutex};

struct IsolatedPasteboard(Retained<NSPasteboard>);

impl IsolatedPasteboard {
    fn with_text(text: &str) -> Self {
        let pasteboard = Self(NSPasteboard::pasteboardWithUniqueName());
        assert_ne!(&*pasteboard.0.name(), unsafe { NSPasteboardNameGeneral });
        pasteboard.0.clearContents();
        assert!(
            pasteboard
                .0
                .setString_forType(&NSString::from_str(text), unsafe { NSPasteboardTypeString })
        );
        pasteboard
    }
}

impl Drop for IsolatedPasteboard {
    fn drop(&mut self) {
        // SAFETY: This is a test-owned unique pasteboard and will not be used again.
        let _: () = unsafe { msg_send![&*self.0, releaseGlobally] };
    }
}

#[test]
#[ignore = "requires a macOS pasteboard service and smoke-damage-report.mjs reference"]
fn copies_both_reports_to_an_isolated_png_pasteboard() {
    let directory = PathBuf::from(std::env::var_os("SUPERPOE_REPORT_CLIPBOARD_EVIDENCE").unwrap());
    let damage: Value =
        serde_json::from_slice(&fs::read(directory.join("damage-report-reference.json")).unwrap())
            .unwrap();
    let gains: Value = serde_json::from_str(include_str!(
        "../../fixtures/attribute-gains-report-reference.json"
    ))
    .unwrap();
    let files = tempfile::tempdir_in(&directory).unwrap();
    let evidence = autoreleasepool(|_| {
        let target = IsolatedPasteboard::with_text("previous contents of the test destination");
        let control = IsolatedPasteboard::with_text("separate pasteboard");
        let count = control.0.changeCount();
        let dialog = Mutex::new(());
        let mut reports = Vec::new();
        let mut previous_png = Vec::new();
        let png_type = unsafe { NSPasteboardTypePNG };
        let choose_file = |_: &str| panic!("copy must not open a save dialog");

        for (key, reference) in [("damage-structure", &damage), ("attribute-gains", &gains)] {
            let report = &reference["report"];
            let name = format!("{key}.png");
            let path = files.path().join(&name);
            let args = json!({"copy": false, "name": name, "report": report});
            assert_eq!(export(args, &dialog, |_| Some(path.clone())).unwrap(), true);
            let saved = fs::read(path).unwrap();

            let before = target.0.changeCount();
            // Run the normal copy action with only the clipboard destination substituted.
            let copy = json!({"copy": true, "report": report});
            assert_eq!(
                export_with_copy(copy, &dialog, choose_file, |image| {
                    write_pasteboard_png(&target.0, image.png()?)
                })
                .unwrap(),
                true
            );
            assert_ne!(target.0.changeCount(), before);

            let readback = NSPasteboard::pasteboardWithName(&target.0.name());
            let items = readback.pasteboardItems().expect("no clipboard items");
            assert_eq!(items.len(), 1);
            let types: Vec<_> = items
                .objectAtIndex(0)
                .types()
                .iter()
                .map(|kind| kind.to_string())
                .collect();
            assert_eq!(types, ["public.png"]);
            let png = readback
                .dataForType(png_type)
                .expect("no clipboard PNG")
                .to_vec();
            assert!(
                png == saved,
                "{key}: pasteboard PNG differs from the saved file"
            );
            assert!(
                png != previous_png,
                "{key}: a new copy did not replace the prior contents"
            );
            let info = verify_rgb_png(&png);
            let native_image = NSImage::initWithPasteboard(NSImage::alloc(), &readback)
                .expect("AppKit could not read the clipboard image");
            assert!(native_image.isValid());

            let sha = format!("{:x}", Sha256::digest(&png));
            println!(
                "PASS {key}: public.png, {}x{}, {} bytes match the saved PNG",
                info.width,
                info.height,
                png.len()
            );
            reports.push(json!({
                "report": report["title"], "types": types, "items": items.len(),
                "width": info.width, "height": info.height, "bytes": png.len(), "sha256": sha,
                "matchesSavedPng": true, "appKitImageReadable": true,
            }));
            previous_png = png;
        }

        let before = target.0.changeCount();
        let mut invalid = gains["report"].clone();
        invalid["sections"] = json!([]);
        let error = export_with_copy(
            json!({"copy": true, "report": invalid}),
            &dialog,
            choose_file,
            |_| panic!("invalid report must not touch the pasteboard"),
        )
        .unwrap_err();
        assert_eq!(error, "Report exceeds the image layout limits");
        assert_eq!(target.0.changeCount(), before);
        assert!(target.0.dataForType(png_type).unwrap().to_vec() == previous_png);
        assert_eq!(control.0.changeCount(), count);
        assert_eq!(
            control
                .0
                .stringForType(unsafe { NSPasteboardTypeString })
                .unwrap()
                .to_string(),
            "separate pasteboard"
        );
        println!(
            "PASS copy replaces the destination, rejects an invalid report, and preserves a second named pasteboard"
        );

        json!({
            "platform": std::env::consts::OS, "architecture": std::env::consts::ARCH,
            "destination": "NSPasteboard.pasteboardWithUniqueName", "generalPasteboardAccessed": false,
            "fixtureSha256": damage["fixture"]["sha256"], "xmlSha256": damage["fixture"]["xmlSha256"],
            "reports": reports, "previousContentsReplaced": true,
            "invalidReportLeftDestinationUnchanged": true, "otherNamedPasteboardUnchanged": true,
        })
    });
    fs::write(
        directory.join("report-clipboard-verification.json"),
        format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
    )
    .unwrap();
}
