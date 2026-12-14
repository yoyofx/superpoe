use anyhow::{Context, Result, anyhow, ensure};
use clap::Parser;
use image::{Rgba, Rgba32FImage, imageops};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Component, Path, PathBuf},
};
use webp::{BitstreamFeatures, Decoder, Encoder, WebPConfig};

#[derive(Parser)]
#[command(about = "Extract small NSH class portraits from PoB sprite atlases")]
struct Args {
    #[arg(long)]
    version: String,
    #[arg(long)]
    public_root: Option<PathBuf>,
    #[arg(long, default_value_t = 160)]
    edge: u32,
}

#[derive(Debug)]
struct Portrait {
    name: String,
    filename: String,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

fn version_ok(version: &str) -> bool {
    version.len() <= 16
        && version.split_once('_').is_some_and(|(major, minor)| {
            [major, minor]
                .iter()
                .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
        })
}

fn portrait_filename(name: &str) -> Result<String> {
    let (class, number) = name
        .strip_prefix("class")
        .and_then(|name| name.split_once(":Class"))
        .with_context(|| format!("unsupported atlas portrait name {name:?}"))?;
    ensure!(
        !class.is_empty()
            && class
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
            && !number.is_empty()
            && number.bytes().all(|byte| byte.is_ascii_digit()),
        "unsupported atlas portrait name {name:?}"
    );
    Ok(format!("Classes{class}Class{number}.webp"))
}

fn number(entry: &Value, field: &str, name: &str) -> Result<u32> {
    let value = entry[field]
        .as_u64()
        .with_context(|| format!("invalid {field} for {name}"))?;
    u32::try_from(value).with_context(|| format!("{field} too large for {name}"))
}

fn plan(
    tree: &Value,
    index: &Value,
    version: &str,
) -> Result<(BTreeMap<String, Vec<Portrait>>, usize, usize)> {
    let classes = tree["constants"]["classes"]
        .as_object()
        .context("tree has no classes")?;
    ensure!(!classes.is_empty(), "tree has no classes");
    let mut names = BTreeSet::new();
    let mut class_count = 0;
    let mut ascendancy_count = 0;
    for class in classes.values() {
        class_count += 1;
        let players = std::iter::once(class).chain(
            class["ascendancies"]
                .as_array()
                .context("class has no ascendancies")?
                .iter()
                .inspect(|_| ascendancy_count += 1),
        );
        for player in players {
            let name = player["background"]["image"]
                .as_str()
                .context("class or ascendancy has no background image")?;
            names.insert(name.to_owned());
        }
    }

    let mut filenames = BTreeSet::new();
    let mut atlases = BTreeMap::<String, Vec<Portrait>>::new();
    let prefix = format!("assets/dds/{version}/atlases/");
    for name in names {
        let entry = &index[&name];
        let path = entry["file"]
            .as_str()
            .with_context(|| format!("missing sprite index for {name}"))?
            .trim_start_matches('/');
        if !path.starts_with(&prefix) {
            continue;
        }
        ensure!(
            Path::new(path)
                .components()
                .all(|component| matches!(component, Component::Normal(_)))
                && path.ends_with(".webp")
                && !path.contains('\\'),
            "invalid atlas path {path:?}"
        );
        let filename = portrait_filename(&name)?;
        ensure!(
            filenames.insert(filename.to_ascii_lowercase()),
            "portrait filename collision for {name}"
        );
        let portrait = Portrait {
            x: number(entry, "x", &name)?,
            y: number(entry, "y", &name)?,
            width: number(entry, "w", &name)?,
            height: number(entry, "h", &name)?,
            name,
            filename,
        };
        ensure!(
            portrait.width > 0 && portrait.height > 0,
            "empty portrait {}",
            portrait.name
        );
        atlases.entry(path.to_owned()).or_default().push(portrait);
    }
    Ok((atlases, class_count, ascendancy_count))
}

fn scaled_portrait(
    atlas: &[u8],
    atlas_width: u32,
    atlas_height: u32,
    alpha: bool,
    portrait: &Portrait,
    edge: u32,
) -> Result<(Vec<u8>, u32, u32)> {
    ensure!(
        portrait
            .x
            .checked_add(portrait.width)
            .is_some_and(|end| end <= atlas_width)
            && portrait
                .y
                .checked_add(portrait.height)
                .is_some_and(|end| end <= atlas_height),
        "portrait {} is outside its atlas",
        portrait.name
    );
    let channels = if alpha { 4usize } else { 3usize };
    let expected = atlas_width as usize * atlas_height as usize * channels;
    ensure!(atlas.len() == expected, "invalid atlas pixel buffer");
    let max_edge = portrait.width.max(portrait.height);
    let scale = |dimension: u32| {
        ((u64::from(dimension) * u64::from(edge) + u64::from(max_edge) / 2) / u64::from(max_edge))
            .max(1) as u32
    };
    let (width, height) = (scale(portrait.width), scale(portrait.height));
    const HEADROOM: f32 = 2.0;
    let pixels = Rgba32FImage::from_fn(portrait.width, portrait.height, |x, y| {
        let offset = ((portrait.y + y) as usize * atlas_width as usize + (portrait.x + x) as usize)
            * channels;
        let opacity = if alpha { atlas[offset + 3] } else { 255 };
        let a = f32::from(opacity) / (255.0 * HEADROOM);
        Rgba([
            f32::from(atlas[offset]) / 255.0 * a,
            f32::from(atlas[offset + 1]) / 255.0 * a,
            f32::from(atlas[offset + 2]) / 255.0 * a,
            a,
        ])
    });
    let scaled = imageops::resize(&pixels, width, height, imageops::FilterType::Lanczos3);
    let mut rgba = Vec::with_capacity(width as usize * height as usize * 4);
    for pixel in scaled.pixels() {
        let a = (pixel[3] * (255.0 * HEADROOM)).round() as u8;
        let channel = |index| {
            if a == 0 {
                0
            } else {
                (pixel[index] / pixel[3] * 255.0).round() as u8
            }
        };
        rgba.extend([channel(0), channel(1), channel(2), a]);
    }
    Ok((rgba, width, height))
}

fn run(args: Args) -> Result<()> {
    ensure!(version_ok(&args.version), "invalid tree version");
    ensure!(
        (1..=1024).contains(&args.edge),
        "edge must be between 1 and 1024"
    );
    let root = args
        .public_root
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../public"));
    let root = root.canonicalize().context("canonicalize public root")?;
    let tree: Value = serde_json::from_slice(&fs::read(
        root.join(format!("data/tree-web-{}.json", args.version)),
    )?)?;
    let index: Value = serde_json::from_slice(&fs::read(
        root.join(format!("assets/dds/{}/sprite-index.json", args.version)),
    )?)?;
    let (atlases, classes, ascendancies) = plan(&tree, &index, &args.version)?;
    ensure!(
        !atlases.is_empty(),
        "no atlas portraits in {}",
        args.version
    );
    let version_root = root
        .join(format!("assets/dds/{}", args.version))
        .canonicalize()
        .context("canonicalize version assets")?;
    ensure!(
        version_root.starts_with(&root),
        "version assets escape public root"
    );
    let output = version_root.join("backgrounds");
    fs::create_dir_all(&output)?;
    ensure!(
        output.canonicalize()?.starts_with(&root),
        "portrait output escapes public root"
    );
    let mut count = 0;
    for (relative, portraits) in atlases {
        let path = root
            .join(&relative)
            .canonicalize()
            .with_context(|| format!("missing atlas {relative}"))?;
        ensure!(
            path.starts_with(&root),
            "atlas escapes public root: {relative}"
        );
        let bytes = fs::read(&path)?;
        let features = BitstreamFeatures::new(&bytes).context("invalid WebP atlas")?;
        ensure!(!features.has_animation(), "animated atlas: {relative}");
        let image = Decoder::new(&bytes)
            .decode()
            .with_context(|| format!("cannot decode {relative}"))?;
        for portrait in portraits {
            let (rgba, width, height) = scaled_portrait(
                &image,
                image.width(),
                image.height(),
                image.is_alpha(),
                &portrait,
                args.edge,
            )?;
            let mut config = WebPConfig::new().map_err(|_| anyhow!("cannot initialize WebP"))?;
            config.quality = 85.0;
            config.method = 5;
            config.use_sharp_yuv = 1;
            let encoded = Encoder::from_rgba(&rgba, width, height)
                .encode_advanced(&config)
                .map_err(|error| anyhow!("WebP encoding failed: {error:?}"))?;
            let decoded = Decoder::new(&encoded)
                .decode()
                .context("cannot validate portrait WebP")?;
            ensure!(
                (decoded.width(), decoded.height()) == (width, height),
                "invalid portrait dimensions"
            );
            let destination = output.join(&portrait.filename);
            match fs::symlink_metadata(&destination) {
                Ok(metadata) => ensure!(
                    metadata.file_type().is_file(),
                    "portrait destination is not a regular file"
                ),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                Err(error) => return Err(error.into()),
            }
            fs::write(destination, &*encoded)?;
            count += 1;
        }
    }
    println!(
        "Generated {count} atlas portraits for {classes} classes and {ascendancies} ascendancies in {}",
        output.display()
    );
    Ok(())
}

fn main() -> Result<()> {
    run(Args::parse())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn names_and_versions_are_safe() {
        assert_eq!(
            portrait_filename("classWitch:Class4").unwrap(),
            "ClassesWitchClass4.webp"
        );
        for invalid in [
            "class../:Class1",
            "classWitch:Class",
            "classWitch:Class1/2",
            "ClassesWitch",
        ] {
            assert!(portrait_filename(invalid).is_err());
        }
        assert!(version_ok("1_0"));
        for invalid in ["1_", "../1_0", "1_0_2"] {
            assert!(!version_ok(invalid));
        }
    }

    #[test]
    fn crops_only_requested_rect_and_preserves_alpha() {
        let rgba = [255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255, 0, 255, 0, 0];
        let portrait = Portrait {
            name: "classWitch:Class0".into(),
            filename: "x.webp".into(),
            x: 1,
            y: 0,
            width: 1,
            height: 2,
        };
        let (result, width, height) = scaled_portrait(&rgba, 2, 2, true, &portrait, 2).unwrap();
        assert_eq!((width, height), (1, 2));
        assert_eq!(result, [0, 0, 255, 255, 0, 0, 0, 0]);
        let invalid = Portrait { x: 2, ..portrait };
        assert!(scaled_portrait(&rgba, 2, 2, true, &invalid, 2).is_err());
    }

    #[test]
    fn plans_atlas_rects_without_changing_index() {
        let tree = json!({"constants":{"classes":{"1":{"background":{"image":"classWitch:Class0"},"ascendancies":[{"background":{"image":"classWitch:Class1"}}]}}}});
        let index = json!({"classWitch:Class0":{"file":"assets/dds/1_0/atlases/background.webp","x":0,"y":0,"w":2,"h":2},"classWitch:Class1":{"file":"assets/dds/1_0/atlases/background.webp","x":2,"y":0,"w":2,"h":2}});
        let (atlases, classes, ascendancies) = plan(&tree, &index, "1_0").unwrap();
        assert_eq!((classes, ascendancies, atlases.len()), (1, 1, 1));
        assert_eq!(atlases.values().next().unwrap().len(), 2);
        assert_eq!(index["classWitch:Class1"]["x"], 2);
    }
}
