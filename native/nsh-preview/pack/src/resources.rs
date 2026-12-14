use crate::{
    STORY, TREE,
    images::{self, Kind},
    lua, repo,
};
use anyhow::{Context, Result, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use regex::Regex;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::Path,
};
use walkdir::WalkDir;

fn pictures(value: &mut Value, kind: Kind) -> Result<()> {
    match value {
        Value::Array(items) => {
            for item in items {
                pictures(item, kind)?;
            }
        }
        Value::Object(fields) => {
            for (key, value) in fields {
                if let Value::String(url) = value
                    && matches!(key.as_str(), "image" | "coverImage" | "url")
                {
                    let prefix = if kind == Kind::Story {
                        "data:image/png;base64,"
                    } else {
                        "data:image/webp;base64,"
                    };
                    if let Some(encoded) = url.strip_prefix(prefix) {
                        let data = BASE64_STANDARD.decode(encoded)?;
                        if let Some(webp) = images::compact(&data, kind)? {
                            url.clear();
                            url.push_str("data:image/webp;base64,");
                            BASE64_STANDARD.encode_string(webp, url);
                        }
                    }
                } else {
                    pictures(value, kind)?;
                }
            }
        }
        _ => {}
    }
    Ok(())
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
        } else if let Some(&kind) = dds.get(&path)
            && let Some(webp) = images::compact(&data, kind).with_context(|| path.clone())?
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

pub fn pack(
    mac: bool,
    hd: Option<&mut dyn std::io::Write>,
    mut emit: impl FnMut(&str, &[u8]) -> Result<()>,
) -> Result<()> {
    let lite = hd.is_some();
    for name in [
        "pob-runtime.lock.json",
        "native/pob-lua-runner.lua",
        "src/data/storyGuide/map-radar/LICENSE.txt",
    ] {
        emit(name, &fs::read(repo().join(name))?)?;
    }
    lua::resources(mac, lite, &mut emit)?;
    let mut library: Value = serde_json::from_slice(&fs::read(repo().join(STORY))?)?;
    pictures(&mut library, Kind::Story)?;
    if let Some(hd) = hd {
        serde_json::to_writer(hd, &library)?;
        pictures(&mut library, Kind::LiteStory)?;
    }
    emit(STORY, &serde_json::to_vec(&library)?)?;
    drop(library);
    tree(lite, &mut emit)
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
