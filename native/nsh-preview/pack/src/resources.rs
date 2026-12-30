use crate::{
    TREE,
    images::{self, Kind},
    lua, repo,
};
use anyhow::{Context, Result, ensure};
use regex::Regex;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::Path,
};
use walkdir::WalkDir;

pub fn lite_background_level(path: &str) -> Option<Kind> {
    let file = path.rsplit('/').next()?;
    (path.starts_with("assets/tree-bg/dds/")
        && file.starts_with("Classes")
        && [".webp.2.webp", ".webp.4.webp", ".webp.8.webp"]
            .iter()
            .any(|suffix| file.ends_with(suffix)))
    .then_some(Kind::Background)
}

// Pixi draws a standalone image at the layout's size, but samples an atlas in source pixels.
// Every logical name for the same physical texture must be safe to scale.
pub fn lite_dds(root: &Path, aliases: &HashMap<String, String>) -> Result<HashMap<String, Kind>> {
    let pattern = Regex::new(
        r"^assets/dds/[0-9]+_[0-9]+/effects/UIImages_InGame_PassiveMastery_MasteryBackgroundGraphic_Mastery[A-Za-z0-9_]+Pattern\.webp$",
    )?;
    let frame = Regex::new(r"^assets/dds/[0-9]+_[0-9]+/backgrounds/BGTree(?:Active)?\.webp$")?;
    let classes = Regex::new(r"^assets/dds/[0-9]+_[0-9]+/backgrounds/Classes[^/]+\.webp$")?;
    let mut logical = HashMap::new();
    for version in fs::read_dir(root.join("assets/dds"))? {
        let index = version?.path().join("sprite-index.json");
        if !index.is_file() {
            continue;
        }
        let sprites: serde_json::Map<String, Value> = serde_json::from_slice(&fs::read(index)?)?;
        for sprite in sprites.values() {
            let path = sprite["file"]
                .as_str()
                .context("missing sprite file")?
                .trim_start_matches('/');
            let kind = if sprite.get("x").is_some() || sprite.get("y").is_some() {
                None
            } else if pattern.is_match(path) && sprite["w"] == 776 && sprite["h"] == 768 {
                Some(Kind::MasteryEffect)
            } else if frame.is_match(path) && sprite["w"] == 4000 && sprite["h"] == 4000 {
                Some(Kind::TreeFrame)
            } else if classes.is_match(path) {
                Some(Kind::Background)
            } else {
                None
            };
            logical
                .entry(format!("/{path}"))
                .and_modify(|old| {
                    if *old != kind {
                        *old = None;
                    }
                })
                .or_insert(kind);
        }
    }
    let mut plan: HashMap<_, _> = logical
        .iter()
        .filter_map(|(path, kind)| kind.map(|kind| (path[1..].to_owned(), kind)))
        .collect();
    for (name, source) in aliases {
        if logical.get(name) != logical.get(source) {
            plan.remove(source.trim_start_matches('/'));
        }
    }
    Ok(plan)
}

fn tree(lite: bool, emit: &mut impl FnMut(&str, &[u8]) -> Result<()>) -> Result<()> {
    const ALIASES: &str = "data/texture-aliases.json";
    let root = repo().join(TREE);
    ensure!(
        root.join("index.html").is_file(),
        "Build the NSH tree first"
    );
    let staged: Vec<Value> = serde_json::from_slice(&fs::read(root.join(ALIASES))?)?;
    let mut aliases = BTreeMap::<String, Vec<String>>::new();
    for group in staged {
        let src = group["src"].as_str().context("invalid texture source")?;
        let names = serde_json::from_value(group["alias"].clone())?;
        ensure!(
            aliases.insert(src.to_owned(), names).is_none(),
            "duplicate texture source: {src}"
        );
    }
    let mut textures = HashMap::new();
    let dds = if lite {
        let paths = aliases
            .iter()
            .flat_map(|(source, names)| {
                names.iter().map(move |name| (name.clone(), source.clone()))
            })
            .collect();
        lite_dds(&root, &paths)?
    } else {
        HashMap::new()
    };
    for entry in WalkDir::new(&root).sort_by_file_name() {
        let entry = entry?;
        if !entry.file_type().is_file() {
            continue;
        }
        let mut path = entry
            .path()
            .strip_prefix(&root)?
            .to_str()
            .context("invalid tree path")?
            .replace('\\', "/");
        if path == ALIASES {
            continue;
        }
        let mut data = fs::read(entry.path())?;
        if (path.starts_with("assets/connectors/") || path.starts_with("assets/orbit/"))
            && path.ends_with(".png")
        {
            if let Some(webp) =
                images::compact(&data, Kind::Texture).with_context(|| path.clone())?
            {
                // Pixi doesn't resolve alias chains. Merge entire groups directly into the final file.
                let name = format!("/{path}");
                let names = aliases.remove(&name).unwrap_or_else(|| vec![name]);
                let hash = Sha256::digest(&webp);
                if let Some(target) = textures.get(&hash) {
                    aliases
                        .get_mut(target)
                        .context("missing texture group")?
                        .extend(names);
                    continue;
                }
                path.truncate(path.len() - 3);
                path.push_str("webp");
                textures.insert(hash, format!("/{path}"));
                aliases.insert(format!("/{path}"), names);
                data = webp;
            }
        } else if let Some(kind) = dds.get(&path).copied().or_else(|| {
            if lite {
                lite_background_level(&path)
            } else {
                None
            }
        }) && let Some(webp) =
            images::compact(&data, kind).with_context(|| path.clone())?
        {
            data = webp;
        }
        emit(&format!("{TREE}/{path}"), &data)?;
    }
    let groups: Vec<_> = aliases
        .into_iter()
        .map(|(src, alias)| json!({"src":src,"alias":alias}))
        .collect();
    emit(&format!("{TREE}/{ALIASES}"), &serde_json::to_vec(&groups)?)
}

pub fn pack(mac: bool, lite: bool, mut emit: impl FnMut(&str, &[u8]) -> Result<()>) -> Result<()> {
    for name in ["pob-runtime.lock.json", "native/pob-lua-runner.lua"] {
        emit(name, &fs::read(repo().join(name))?)?;
    }
    lua::resources(mac, lite, &mut emit)?;
    if !mac {
        let path = "native/bin/win32-x64/vigemclient.dll";
        emit(path, &fs::read(repo().join(path))?)?;
    }
    tree(lite, &mut emit)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_and_verifies_resources_without_a_story_library() -> Result<()> {
        use std::io::Write;
        use zip::{ZipWriter, write::SimpleFileOptions};

        let dir = tempfile::tempdir()?;
        let path = dir.path().join("resources.zip");
        let mut archive = ZipWriter::new(fs::File::create(&path)?);
        let mut names = std::collections::HashSet::new();
        let vigem = fs::read(repo().join("native/bin/win32-x64/vigemclient.dll"))?;
        assert!(vigem.starts_with(b"MZ"));
        pack(false, false, |name, data| {
            if name == "native/bin/win32-x64/vigemclient.dll" {
                assert_eq!(data, vigem);
            }
            names.insert(name.to_owned());
            archive.start_file(
                format!("Fixture.app/Contents/Resources/{name}"),
                SimpleFileOptions::default(),
            )?;
            archive.write_all(data)?;
            Ok(())
        })?;
        archive.finish()?;
        assert!(names.contains(&format!("{TREE}/data/texture-aliases.json")));
        assert!(names.contains("public/pob-lua/manifest.json"));
        assert!(names.contains("native/bin/win32-x64/vigemclient.dll"));
        assert!(
            !names
                .iter()
                .any(|name| name.starts_with("src/data/storyGuide/"))
        );
        crate::verify::verify(&path, false)
    }

    #[test]
    fn lite_dds_requires_standalone_images_under_every_alias() -> Result<()> {
        let root = tempfile::tempdir()?;
        let folder = root.path().join("assets/dds/0_4");
        fs::create_dir_all(&folder)?;
        let effect = "assets/dds/0_4/effects/UIImages_InGame_PassiveMastery_MasteryBackgroundGraphic_MasteryColdPattern.webp";
        let frame = "assets/dds/0_4/backgrounds/BGTree.webp";
        let active = "assets/dds/0_4/backgrounds/BGTreeActive.webp";
        let index = json!({
            "effect": {"file":effect,"w":776,"h":768},
            "frame": {"file":frame,"w":4000,"h":4000},
            "active": {"file":active,"w":4000,"h":4000},
            "crop": {"file":active,"w":4000,"h":4000,"x":0,"y":0},
            "other": {"file":"assets/dds/0_4/effects/other.webp","w":776,"h":768},
            "future": {"file":"assets/dds/0_5/backgrounds/BGTree.webp","w":4096,"h":4096},
        });
        fs::write(
            folder.join("sprite-index.json"),
            serde_json::to_vec(&index)?,
        )?;
        let plan = lite_dds(root.path(), &HashMap::new())?;
        assert_eq!(plan.len(), 2);
        assert_eq!(plan[effect], Kind::MasteryEffect);
        assert_eq!(plan[frame], Kind::TreeFrame);
        let aliases = HashMap::from([
            (
                "/assets/dds/0_4/icons/node.webp".into(),
                format!("/{effect}"),
            ),
            (format!("/{active}"), format!("/{frame}")),
        ]);
        assert!(lite_dds(root.path(), &aliases)?.is_empty());
        Ok(())
    }

    #[test]
    fn lite_reuses_background_compression_for_generated_class_levels() {
        let prefix = "assets/tree-bg/dds/1_0/backgrounds/";
        assert_eq!(
            lite_background_level(&format!("{prefix}ClassesWitch.webp.2.webp")),
            Some(Kind::Background)
        );
        assert_eq!(
            lite_background_level(&format!("{prefix}BGTree.webp.2.webp")),
            None
        );
        assert_eq!(
            lite_background_level("assets/dds/1_0/backgrounds/ClassesWitch.webp"),
            None
        );
    }
}
