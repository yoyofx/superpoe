use super::*;
use serde_json::json;
use std::{fs, io::Cursor};

pub(super) fn verify_rgb_png(bytes: &[u8]) -> png::OutputInfo {
    let mut decoder = png::Decoder::new(Cursor::new(bytes)).read_info().unwrap();
    let mut pixels = vec![0; decoder.output_buffer_size().unwrap()];
    let info = decoder.next_frame(&mut pixels).unwrap();
    decoder.finish().unwrap();
    assert_eq!(info.width, WIDTH as u32);
    assert!((2 * MARGIN..=MAX_HEIGHT).contains(&(info.height as i32)));
    assert_eq!(info.color_type, png::ColorType::Rgb);
    assert_eq!(info.bit_depth, png::BitDepth::Eight);
    info
}

#[test]
#[ignore = "requires the report reference prepared by smoke-damage-report.mjs"]
fn exports_damage_fixture_without_windows() {
    let directory = PathBuf::from(std::env::var_os("SUPERPOE_DAMAGE_REPORT_EVIDENCE").unwrap());
    let reference: Value =
        serde_json::from_slice(&fs::read(directory.join("damage-report-reference.json")).unwrap())
            .unwrap();
    let naming = "Stormweaver - Damage structure.png";
    let args = json!({"copy": false, "name": naming, "report": reference["report"]});
    let dialog = Mutex::new(());
    let path = directory.join("damage-report");
    let png = path.with_extension("png");
    assert!(!png.exists(), "use a clean report evidence directory");
    assert_eq!(export(args.clone(), &dialog, |_| None).unwrap(), false);
    assert!(!png.exists());
    assert_eq!(
        export(args.clone(), &dialog, |name| {
            assert_eq!(name, naming);
            Some(path.clone())
        })
        .unwrap(),
        true
    );
    assert!(!path.exists());
    let bytes = fs::read(&png).unwrap();
    assert_eq!(export(args, &dialog, |_| None).unwrap(), false);
    assert_eq!(fs::read(&png).unwrap(), bytes);

    let info = verify_rgb_png(&bytes);
    println!(
        "PASS report save + cancel: {}x{} RGB PNG, {} bytes",
        info.width,
        info.height,
        bytes.len()
    );
}
