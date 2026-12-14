use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::Read,
    path::Path,
};

use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};

use serde_json::Value;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;
use zip::ZipArchive;

use crate::{
    STORY, TREE,
    images::{self, Kind},
};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
const STORY_PNG: &str = "data:image/png;base64,";
const STORY_WEBP: &str = "data:image/webp;base64,";

fn is_webp(data: &[u8]) -> bool {
    data.len() >= 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP"
}

fn decode_image(value: &str) -> Result<Option<(&'static str, Vec<u8>)>> {
    let (format, encoded) = if let Some(encoded) = value.strip_prefix(STORY_PNG) {
        ("png", encoded)
    } else if let Some(encoded) = value.strip_prefix(STORY_WEBP) {
        ("webp", encoded)
    } else {
        return Ok(None);
    };
    let bytes = STANDARD.decode(encoded).context("Invalid image base64")?;
    ensure!(
        if format == "png" {
            bytes.starts_with(PNG)
        } else {
            is_webp(&bytes)
        },
        "Image data does not match its data URL"
    );
    Ok(Some((format, bytes)))
}

fn compare_story(
    before: &Value,
    after: &Value,
    key: Option<&str>,
    path: &str,
    lite: bool,
) -> Result<usize> {
    match (before, after) {
        (Value::Object(left), Value::Object(right)) => {
            ensure!(left.len() == right.len(), "Story fields changed: {path}");
            let mut changed = 0;
            for ((left_key, left_value), (right_key, right_value)) in left.iter().zip(right.iter())
            {
                ensure!(
                    left_key == right_key,
                    "Story field or order changed: {path}"
                );
                changed += compare_story(
                    left_value,
                    right_value,
                    Some(left_key),
                    &format!("{path}.{left_key}"),
                    lite,
                )?;
            }
            Ok(changed)
        }
        (Value::Array(left), Value::Array(right)) => {
            ensure!(
                left.len() == right.len(),
                "Story array length changed: {path}"
            );
            let mut changed = 0;
            for (index, (left_value, right_value)) in left.iter().zip(right.iter()).enumerate() {
                changed += compare_story(
                    left_value,
                    right_value,
                    None,
                    &format!("{path}[{index}]"),
                    lite,
                )?;
            }
            Ok(changed)
        }
        (Value::String(left), Value::String(right))
            if matches!(key, Some("image" | "coverImage" | "url")) =>
        {
            let original = decode_image(left).with_context(|| format!("Story image: {path}"))?;
            if left == right {
                return Ok(0);
            }
            let (source_format, source) =
                original.context(format!("Non-image story content changed: {path}"))?;
            let (target_format, target) = decode_image(right)?
                .context(format!("Story image changed to non-image: {path}"))?;
            ensure!(target_format == "webp", "Story image is not WebP: {path}");
            ensure!(
                source_format == if lite { "webp" } else { "png" },
                "Ineligible story image changed: {path}"
            );
            images::check(
                &source,
                &target,
                if lite { Kind::LiteStory } else { Kind::Story },
            )
            .with_context(|| format!("Story image verification failed: {path}"))?;
            Ok(1)
        }
        _ => {
            ensure!(
                before == after,
                "Story content or value type changed: {path}"
            );
            Ok(0)
        }
    }
}

fn verify_story(before: &[u8], after: &[u8], lite: bool) -> Result<usize> {
    let before = serde_json::from_slice(before).context("Invalid source story JSON")?;
    let after = serde_json::from_slice(after).context("Invalid packaged story JSON")?;
    compare_story(&before, &after, None, "$", lite)
}

pub(crate) fn read_archive(archive: &mut ZipArchive<File>, name: &str) -> Result<Vec<u8>> {
    let mut file = archive
        .by_name(name)
        .with_context(|| format!("Missing archive entry: {name}"))?;
    let mut contents = Vec::new();
    file.read_to_end(&mut contents)
        .with_context(|| format!("Unable to read archive entry: {name}"))?;
    Ok(contents)
}

fn archive_names(archive: &mut ZipArchive<File>) -> Result<Vec<String>> {
    ensure!(!archive.has_duplicate_names(), "Duplicate ZIP entries");
    archive
        .file_names()
        .map(|name| Ok(name?.into_owned()))
        .collect()
}
fn valid_asset_path(path: &str) -> bool {
    path.starts_with("/assets/")
        && !path.contains(['\\', '?', '#'])
        && path[1..]
            .split('/')
            .all(|component| !component.is_empty() && component != "." && component != "..")
}

fn aliases(data: &[u8]) -> Result<HashMap<String, String>> {
    let groups: Value = serde_json::from_slice(data).context("Invalid texture alias JSON")?;
    let groups = groups
        .as_array()
        .context("Texture aliases are not a list")?;
    let mut paths = HashMap::new();
    for group in groups {
        let source = group
            .get("src")
            .and_then(Value::as_str)
            .context("Texture alias has no source")?;
        ensure!(valid_asset_path(source), "Invalid texture source: {source}");
        let names = group
            .get("alias")
            .and_then(Value::as_array)
            .context("Texture alias names are not a list")?;
        ensure!(!names.is_empty(), "Empty texture alias group: {source}");
        for name in names {
            let name = name.as_str().context("Texture alias is not a string")?;
            ensure!(valid_asset_path(name), "Invalid texture alias: {name}");
            ensure!(
                paths.insert(name.to_owned(), source.to_owned()).is_none(),
                "Duplicate texture alias: {name}"
            );
        }
    }
    Ok(paths)
}

fn is_line(path: &str) -> bool {
    path.starts_with("/assets/connectors/") || path.starts_with("/assets/orbit/")
}

fn relative_files(root: &Path, directory: &str) -> Result<HashSet<String>> {
    let mut files = HashSet::new();
    for entry in WalkDir::new(root.join(directory)) {
        let entry = entry?;
        if entry.file_type().is_file() {
            let relative = entry.path().strip_prefix(root)?;
            let name = relative
                .to_str()
                .context("Non-UTF-8 staged asset path")?
                .replace('\\', "/");
            files.insert(name);
        }
    }
    Ok(files)
}

fn verify_textures(
    archive: &mut ZipArchive<File>,
    names: &[String],
    prefix: &str,
    lite: bool,
) -> Result<(usize, usize, usize)> {
    let tree = crate::repo().join(TREE);
    let archive_root = format!("{prefix}{TREE}/");
    let staged_aliases = aliases(&fs::read(tree.join("data/texture-aliases.json"))?)?;
    let packed_aliases = aliases(&read_archive(
        archive,
        &format!("{archive_root}data/texture-aliases.json"),
    )?)?;
    let non_lines = |paths: &HashMap<String, String>| {
        paths
            .iter()
            .filter(|(name, _)| !is_line(name))
            .map(|(name, source)| (name.clone(), source.clone()))
            .collect::<HashMap<_, _>>()
    };
    ensure!(
        non_lines(&staged_aliases) == non_lines(&packed_aliases),
        "Non-connector texture aliases changed"
    );
    let mut staged = HashSet::new();
    for directory in ["assets/connectors", "assets/orbit"] {
        staged.extend(
            relative_files(&tree, directory)?
                .into_iter()
                .filter(|name| name.ends_with(".png"))
                .map(|name| format!("/{name}")),
        );
    }
    let mut logical = staged.clone();
    logical.extend(staged_aliases.keys().filter(|name| is_line(name)).cloned());
    ensure!(!logical.is_empty(), "No staged tree textures found");
    ensure!(
        packed_aliases
            .keys()
            .filter(|name| is_line(name))
            .all(|name| logical.contains(name)),
        "Packaged texture aliases contain unknown logical paths"
    );
    let mut targets = HashSet::new();
    let mut checked = HashSet::new();
    for name in &logical {
        let source = staged_aliases.get(name).unwrap_or(name);
        let target = packed_aliases.get(name).unwrap_or(name);
        ensure!(
            staged.contains(source),
            "Missing staged texture: {name} -> {source}"
        );
        ensure!(
            is_line(target) && (target.ends_with(".png") || target.ends_with(".webp")),
            "Invalid texture target: {name} -> {target}"
        );
        if let Some(next) = packed_aliases.get(target) {
            ensure!(
                next == target,
                "Texture alias chain: {name} -> {target} -> {next}"
            );
        }
        targets.insert(target.clone());
        if !checked.insert((source.clone(), target.clone())) {
            continue;
        }
        let original = fs::read(tree.join(source.trim_start_matches('/')))?;
        let packaged = read_archive(
            archive,
            &format!("{archive_root}{}", target.trim_start_matches('/')),
        )?;
        ensure!(
            original.starts_with(PNG),
            "Staged texture is not PNG: {source}"
        );
        ensure!(
            if target.ends_with(".png") {
                packaged.starts_with(PNG)
            } else {
                is_webp(&packaged)
            },
            "Texture format does not match URL: {target}"
        );
        ensure!(packaged.len() <= original.len(), "Texture grew: {name}");
        if original != packaged {
            images::check(&original, &packaged, Kind::Texture)
                .with_context(|| format!("Texture verification failed: {name}"))?;
        }
    }
    let packed_textures: HashSet<String> = names
        .iter()
        .filter_map(|name| name.strip_prefix(&archive_root))
        .filter(|name| {
            (name.starts_with("assets/connectors/") || name.starts_with("assets/orbit/"))
                && (name.ends_with(".png") || name.ends_with(".webp"))
        })
        .map(|name| format!("/{name}"))
        .collect();
    ensure!(
        packed_textures == targets,
        "Missing or unreferenced packaged textures"
    );
    ensure!(
        targets.iter().any(|name| name.ends_with(".webp")),
        "No line textures were compressed to WebP"
    );
    let mut digests = HashSet::new();
    for target in &targets {
        let data = read_archive(
            archive,
            &format!("{archive_root}{}", target.trim_start_matches('/')),
        )?;
        ensure!(
            digests.insert(Sha256::digest(&data)),
            "Duplicate packaged texture file: {target}"
        );
    }
    let staged_dds = relative_files(&tree, "assets/dds")?;
    let packaged_dds: HashSet<String> = names
        .iter()
        .filter_map(|name| name.strip_prefix(&archive_root))
        .filter(|name| name.starts_with("assets/dds/") && !name.ends_with('/'))
        .map(str::to_owned)
        .collect();
    ensure!(staged_dds == packaged_dds, "Missing or extra DDS assets");
    let dds = if lite {
        crate::resources::lite_dds(&tree, &staged_aliases)?
    } else {
        HashMap::new()
    };
    let mut resized = 0;
    for name in &staged_dds {
        let source = fs::read(tree.join(name))?;
        let packaged = read_archive(archive, &format!("{archive_root}{name}"))?;
        if source == packaged {
            continue;
        }
        let &kind = dds
            .get(name)
            .with_context(|| format!("DDS asset changed: {name}"))?;
        ensure!(
            is_webp(&source) && is_webp(&packaged),
            "Invalid DDS WebP: {name}"
        );
        resized += usize::from(matches!(kind, Kind::MasteryEffect | Kind::TreeFrame));
        images::check(&source, &packaged, kind)
            .with_context(|| format!("DDS verification failed: {name}"))?;
    }
    if lite {
        println!("PASS Lite DDS: {resized} resized decorative textures");
    }
    Ok((logical.len(), targets.len(), staged_dds.len()))
}

pub fn verify(path: &Path, story_hd: Option<&Path>) -> Result<()> {
    let mut archive = ZipArchive::new(File::open(path)?)?;
    let names = archive_names(&mut archive)?;
    let story_names: Vec<_> = names
        .iter()
        .filter(|name| name.ends_with(&format!("/{STORY}")))
        .collect();
    ensure!(
        story_names.len() == 1,
        "Expected exactly one packaged story library"
    );
    let prefix = story_names[0]
        .strip_suffix(STORY)
        .context("Invalid story path")?;
    if let Some(root) = prefix.strip_suffix("resources/") {
        let exe = read_archive(&mut archive, &format!("{root}{}", crate::EXE))?;
        crate::icons::verify(&exe, story_hd.is_some())?;
    }
    let original = fs::read(crate::repo().join(STORY))?;
    let packaged = read_archive(&mut archive, story_names[0])?;
    if let Some(hd_path) = story_hd {
        let mut hd = ZipArchive::new(File::open(hd_path)?)?;
        let hd_name = format!("resources/{STORY}");
        let hd_names = archive_names(&mut hd)?;
        ensure!(
            hd_names == [hd_name.clone()],
            "HD ZIP must contain only the story library"
        );
        let full = read_archive(&mut hd, &hd_name)?;
        ensure!(full.len() < original.len(), "HD story guide not compressed");
        verify_story(&original, &full, false)?;
        let converted = verify_story(&full, &packaged, true)?;
        ensure!(
            converted > 0 && packaged.len() < full.len(),
            "Lite story guide not compressed"
        );
        println!("PASS lite story: {converted} smaller opaque images, RGB RMS <= 8");
    } else {
        ensure!(
            packaged.len() < original.len(),
            "Story guide not compressed"
        );
        verify_story(&original, &packaged, false)?;
    }
    let (logical, targets, dds) =
        verify_textures(&mut archive, &names, prefix, story_hd.is_some())?;
    let webps = packaged
        .windows(STORY_WEBP.len())
        .filter(|part| *part == STORY_WEBP.as_bytes())
        .count();
    println!(
        "PASS story content ({webps} WebP images), {logical} logical textures -> {targets} files, {dds} DDS assets"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn detects_story_field_order_and_non_image_changes() {
        let before = json!({"title":"one", "steps":[{"name":"a"}], "count":1});
        let reordered = json!({"count":1, "title":"one", "steps":[{"name":"a"}]});
        let changed = json!({"title":"two", "steps":[{"name":"a"}], "count":1});
        assert!(compare_story(&before, &before, None, "$", false).is_ok());
        assert!(compare_story(&before, &reordered, None, "$", false).is_err());
        assert!(compare_story(&before, &changed, None, "$", false).is_err());
    }

    #[test]
    fn rejects_unsafe_or_duplicate_aliases() {
        let good = br#"[{"src":"/assets/orbit/a.png","alias":["/assets/orbit/b.png"]}]"#;
        let duplicate = br#"[{"src":"/assets/orbit/a.png","alias":["/assets/orbit/b.png","/assets/orbit/b.png"]}]"#;
        let traversal = br#"[{"src":"/assets/orbit/../a.png","alias":["/assets/orbit/b.png"]}]"#;
        assert_eq!(aliases(good).unwrap().len(), 1);
        assert!(aliases(duplicate).is_err());
        assert!(aliases(traversal).is_err());
    }

    #[test]
    fn validates_image_data_url_format() {
        let png = format!("{STORY_PNG}{}", STANDARD.encode(PNG));
        let wrong = format!("{STORY_WEBP}{}", STANDARD.encode(PNG));
        assert_eq!(decode_image(&png).unwrap().unwrap().0, "png");
        assert!(decode_image(&wrong).is_err());
        assert!(decode_image("https://example.org").unwrap().is_none());
    }
}
