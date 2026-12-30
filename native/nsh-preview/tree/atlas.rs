//! Keep a cold tree below NSH's 512 pending image reads. Share atlas pages
//! across versions using the canonical paths already resolved by resources.ts.
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use image::{GenericImage, RgbaImage};
use serde_json::Value;
use std::{collections::BTreeMap, error::Error, fs, path::Path};

pub fn pack(root: &Path) -> Result<(), Box<dyn Error>> {
    let mut manifests = Vec::new();
    let mut icons = BTreeMap::new();
    for entry in fs::read_dir(root.join("data"))? {
        let path = entry?.path();
        let name = path.file_name().unwrap().to_string_lossy();
        if !name.starts_with("tree-sprites-") || !name.ends_with(".json.gz.pending") {
            continue;
        }
        let manifest: Value = serde_json::from_reader(GzDecoder::new(fs::File::open(&path)?))?;
        for sprite in manifest["sprites"].as_object().unwrap().values() {
            let uri = sprite["file"].as_str().unwrap();
            if uri.contains("/icons/")
                && sprite["x"].is_null()
                && sprite["y"].is_null()
                && sprite["w"].as_u64().unwrap() <= 192
                && sprite["h"].as_u64().unwrap() <= 192
            {
                icons.insert(uri.to_owned(), (0, 0, 0));
            }
        }
        manifests.push((path, manifest));
    }
    let assets = root.join("assets");
    const SIDE: u32 = 2048;
    let mut atlas = RgbaImage::new(SIDE, SIDE);
    let mut page = 0;
    let (mut x, mut y, mut row) = (1, 1, 0);
    let output = |n| assets.join(format!("tree-icons-{n}.png"));
    for (uri, slot) in &mut icons {
        let path = assets.join(uri.strip_prefix("asset:/").unwrap());
        let icon = image::open(path)?.into_rgba8();
        let (width, height) = icon.dimensions();
        // Transparent gutters prevent filtering from sampling an adjacent icon.
        if x + width >= SIDE {
            x = 1;
            y += row + 2;
            row = 0;
        }
        if y + height >= SIDE {
            atlas.save(output(page))?;
            atlas = RgbaImage::new(SIDE, SIDE);
            page += 1;
            (x, y, row) = (1, 1, 0);
        }
        atlas.copy_from(&icon, x, y)?;
        *slot = (page, x, y);
        x += width + 2;
        row = row.max(height);
    }
    if !icons.is_empty() {
        atlas.save(output(page))?;
    }
    for (path, mut manifest) in manifests {
        for sprite in manifest["sprites"].as_object_mut().unwrap().values_mut() {
            if let Some(&(page, x, y)) = icons.get(sprite["file"].as_str().unwrap()) {
                sprite["file"] = format!("asset:/tree-icons-{page}.png").into();
                sprite["x"] = x.into();
                sprite["y"] = y.into();
            }
        }
        let mut encoder = GzEncoder::new(fs::File::create(&path)?, Compression::fast());
        serde_json::to_writer(&mut encoder, &manifest)?;
        encoder.finish()?;
        fs::rename(&path, path.with_extension(""))?;
    }
    Ok(())
}
