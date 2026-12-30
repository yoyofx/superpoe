use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::Read,
    path::Path,
};

use anyhow::{Context, Result, ensure};

use serde_json::Value;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;
use zip::ZipArchive;

use crate::{
    TREE,
    images::{self, Kind},
};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

fn is_webp(data: &[u8]) -> bool {
    data.len() >= 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP"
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
    if tree.join("assets/tree-bg").is_dir() {
        for name in relative_files(&tree, "assets/tree-bg")? {
            let source = fs::read(tree.join(&name))?;
            let packaged = read_archive(archive, &format!("{archive_root}{name}"))?;
            if source != packaged {
                let kind = crate::resources::lite_background_level(&name)
                    .filter(|_| lite)
                    .with_context(|| format!("Background level changed: {name}"))?;
                images::check(&source, &packaged, kind)
                    .with_context(|| format!("Background level verification failed: {name}"))?;
            }
        }
    }
    Ok((logical.len(), targets.len(), staged_dds.len()))
}

fn resource_prefix(names: &[String]) -> Result<&str> {
    let tree_index = format!("{TREE}/data/texture-aliases.json");
    let prefixes: Vec<_> = names
        .iter()
        .filter_map(|name| name.strip_suffix(&tree_index))
        .filter(|prefix| {
            *prefix == "resources/"
                || prefix.ends_with("/resources/")
                || prefix.ends_with("/Resources/")
        })
        .collect();
    ensure!(
        prefixes.len() == 1,
        "Expected exactly one packaged tree resource index"
    );
    Ok(prefixes[0])
}

pub fn verify(path: &Path, lite: bool) -> Result<()> {
    let mut archive = ZipArchive::new(File::open(path)?)?;
    let names = archive_names(&mut archive)?;
    let prefix = resource_prefix(&names)?;
    if let Some(root) = prefix.strip_suffix("resources/") {
        let exe = read_archive(&mut archive, &format!("{root}{}", crate::EXE))?;
        crate::icons::verify(&exe, lite)?;
    }
    let (logical, targets, dds) = verify_textures(&mut archive, &names, prefix, lite)?;
    println!("PASS {logical} logical textures -> {targets} files, {dds} DDS assets");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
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
    fn resource_prefix_requires_one_tree_index_in_a_resources_directory() {
        let index = format!("{TREE}/data/texture-aliases.json");
        assert_eq!(
            resource_prefix(&[format!("resources/{index}")]).unwrap(),
            "resources/"
        );
        assert_eq!(
            resource_prefix(&[format!("SuperPoE2.app/Contents/Resources/{index}")]).unwrap(),
            "SuperPoE2.app/Contents/Resources/"
        );
        assert!(resource_prefix(&[]).is_err());
        assert!(resource_prefix(&[format!("elsewhere/{index}")]).is_err());
        assert!(resource_prefix(&[format!("badresources/{index}")]).is_err());
        assert!(
            resource_prefix(&[
                format!("resources/{index}"),
                format!("other/resources/{index}")
            ])
            .is_err()
        );
    }
}
