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
    let page_name = |n| format!("tree-icons-{n}.webp");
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
            atlas.save(assets.join(page_name(page)))?;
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
        atlas.save(assets.join(page_name(page)))?;
    }
    let mut backgrounds = BTreeMap::new();
    for (path, mut manifest) in manifests {
        let mut manifest_backgrounds = serde_json::Map::new();
        for sprite in manifest["sprites"].as_object_mut().unwrap().values_mut() {
            let uri = sprite["file"].as_str().unwrap();
            if uri.contains("/backgrounds/")
                && sprite["x"].is_null()
                && sprite["y"].is_null()
                && sprite["w"].as_u64().unwrap() >= 1024
                && sprite["h"].as_u64().unwrap() >= 1024
            {
                if !backgrounds.contains_key(uri) {
                    backgrounds.insert(uri.to_owned(), smaller_backgrounds(&assets, uri)?);
                }
                manifest_backgrounds.insert(uri.to_owned(), backgrounds[uri].clone());
            }
            if let Some(&(page, x, y)) = icons.get(sprite["file"].as_str().unwrap()) {
                sprite["file"] = format!("asset:/{}", page_name(page)).into();
                sprite["x"] = x.into();
                sprite["y"] = y.into();
            }
        }
        manifest["backgrounds"] = Value::Object(manifest_backgrounds);
        let mut encoder = GzEncoder::new(fs::File::create(&path)?, Compression::fast());
        serde_json::to_writer(&mut encoder, &manifest)?;
        encoder.finish()?;
        fs::rename(&path, path.with_extension(""))?;
    }
    Ok(())
}

// The source is a standalone image (never a subrect of an atlas). Match the
// alpha coverage when reducing the transparent edges of the class artwork.
fn smaller_backgrounds(assets: &Path, uri: &str) -> Result<Value, Box<dyn Error>> {
    let source = uri.strip_prefix("asset:/").unwrap();
    let mut pixels = image::open(assets.join(source))?.into_rgba8();
    let mut levels = Vec::new();
    for factor in [2, 4, 8] {
        let (w, h) = pixels.dimensions();
        pixels = RgbaImage::from_fn(w.div_ceil(2), h.div_ceil(2), |x, y| {
            let mut rgb = [0u32; 3];
            let mut alpha = 0;
            for j in [2 * y, (2 * y + 1).min(h - 1)] {
                for i in [2 * x, (2 * x + 1).min(w - 1)] {
                    let c = pixels.get_pixel(i, j);
                    let a = u32::from(c[3]);
                    alpha += a;
                    for k in 0..3 {
                        rgb[k] += a * u32::from(c[k]);
                    }
                }
            }
            let [r, g, b] = rgb.map(|v| ((v + alpha / 2) / alpha.max(1)) as u8);
            image::Rgba([r, g, b, ((alpha + 2) / 4) as u8])
        });
        let file = format!("tree-bg/{source}.{factor}.webp");
        let output = assets.join(&file);
        fs::create_dir_all(output.parent().unwrap())?;
        pixels.save(output)?;
        levels.push(serde_json::json!({
            "file": format!("asset:/{file}"), "w": pixels.width(), "h": pixels.height()
        }));
    }
    Ok(Value::Array(levels))
}
