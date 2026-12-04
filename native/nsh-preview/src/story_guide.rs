use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{Arc, Mutex},
};

use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{bind, library, required_string};

// Mirrors the standalone Electron library and image limits in storyGuidePackage.ts.
const MAX_BYTES: u64 = 96 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoryLibrary {
    format: String,
    schema_version: f64,
    #[serde(rename = "contentVersion")]
    _content_version: String,
    updated_at: Option<String>,
    exported_at: Option<String>,
    chapters: Vec<Chapter>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Chapter {
    id: String,
    title: String,
    flow_order: Vec<String>,
    maps: Vec<Map>,
    nodes: Vec<Node>,
    #[serde(default, skip_serializing)]
    season_quests: Vec<Quest>,
}

#[derive(Deserialize, Serialize)]
struct Map {
    id: String,
    title: String,
    #[serde(skip_serializing)]
    image: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    id: String,
    map_id: String,
    title: String,
    description: String,
    x: f64,
    y: f64,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    next: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    names: Option<Names>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rewards: Option<String>,
    #[serde(default)]
    steps: Vec<Step>,
    #[serde(skip_serializing)]
    area_id: Option<String>,
    #[serde(skip_serializing)]
    cover_image: Option<String>,
    #[serde(default, skip_serializing)]
    images: Vec<GuideImage>,
}

#[derive(Deserialize, Serialize)]
struct Names {
    international: String,
    chinese: String,
}

#[derive(Deserialize, Serialize)]
struct Step {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    body: Option<String>,
    #[serde(skip_serializing)]
    image: Option<String>,
}

#[derive(Deserialize)]
struct GuideImage {
    url: String,
}

#[derive(Deserialize)]
struct Quest {
    id: String,
    #[serde(rename = "title")]
    _title: String,
    #[serde(rename = "overview")]
    _overview: String,
    steps: Vec<Step>,
}

fn inline_image(image: &str) -> bool {
    let Some((header, data)) = image.split_once(',') else {
        return false;
    };
    let payload = data.trim_end_matches('=');
    let padding = data.len() - payload.len();
    [
        "data:image/png;base64",
        "data:image/jpeg;base64",
        "data:image/jpg;base64",
        "data:image/webp;base64",
        "data:image/gif;base64",
        "data:image/avif;base64",
    ]
    .iter()
    .any(|format| header.eq_ignore_ascii_case(format))
        && !payload.is_empty()
        && padding <= 2
        && data.len().is_multiple_of(4)
        && data.len() / 4 * 3 - padding <= MAX_IMAGE_BYTES
        && payload
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
}

fn embedded_images<'a>(images: impl Iterator<Item = &'a str>) -> bool {
    images.filter(|image| !image.is_empty()).all(inline_image)
}

impl Chapter {
    fn validate(&self) -> Result<(), String> {
        if self.id.is_empty()
            || !self
                .id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
            || self.title.trim().is_empty()
        {
            return Err("Invalid story chapter ID or title".into());
        }
        let mut maps = HashSet::new();
        for map in &self.maps {
            if map.id.trim().is_empty()
                || !maps.insert(map.id.as_str())
                || !inline_image(&map.image)
            {
                return Err("Story maps require unique IDs and embedded raster images".into());
            }
        }
        let nodes: HashMap<_, _> = self
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        if maps.is_empty() || nodes.len() != self.nodes.len() || self.flow_order.is_empty() {
            return Err("Story chapters require maps, unique node IDs and a main route".into());
        }
        for node in &self.nodes {
            if node.id.trim().is_empty()
                || node.title.trim().is_empty()
                || !maps.contains(node.map_id.as_str())
                || !(0.0..=100.0).contains(&node.x)
                || !(0.0..=100.0).contains(&node.y)
                || node
                    .next
                    .as_deref()
                    .is_some_and(|id| id == node.id || !nodes.contains_key(id))
            {
                return Err("Invalid story node, map reference or next node".into());
            }
            if let Some(area) = node
                .area_id
                .as_deref()
                .filter(|area| !area.trim().is_empty())
            {
                let mut bytes = area.bytes();
                if !bytes.next().is_some_and(|byte| byte.is_ascii_alphabetic())
                    || !bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
                {
                    return Err("Invalid story area ID".into());
                }
            }
            if !embedded_images(
                node.cover_image
                    .as_deref()
                    .into_iter()
                    .chain(node.images.iter().map(|image| image.url.as_str()))
                    .chain(node.steps.iter().filter_map(|step| step.image.as_deref())),
            ) {
                return Err("Story images must be embedded raster images".into());
            }
        }
        let mut route = HashSet::new();
        for (position, id) in self.flow_order.iter().enumerate() {
            let Some(node) = nodes.get(id.as_str()) else {
                return Err("Story route refers to a missing node".into());
            };
            if !route.insert(id) || node.next.as_ref() != self.flow_order.get(position + 1) {
                return Err("Inconsistent story main route".into());
            }
        }
        let mut quests = HashSet::new();
        for quest in &self.season_quests {
            if quest.id.trim().is_empty()
                || !quests.insert(&quest.id)
                || !embedded_images(quest.steps.iter().filter_map(|step| step.image.as_deref()))
            {
                return Err("Invalid story quest or quest image".into());
            }
        }
        Ok(())
    }
}

impl StoryLibrary {
    fn parse(content: &str) -> Result<Self, String> {
        let library: Self =
            serde_json::from_str(content.strip_prefix('\u{feff}').unwrap_or(content))
                .map_err(|error| format!("Invalid story library: {error}"))?;
        let timestamp = match library.format.as_str() {
            "superpoe-story-guide-library" => library.updated_at.as_ref(),
            "superpoe-story-guide-package" => library.exported_at.as_ref(),
            _ => None,
        };
        if library.schema_version != 1.0 || timestamp.is_none() || library.chapters.is_empty() {
            return Err("Invalid story library format or version".into());
        }
        Ok(library)
    }

    fn catalog(&self) -> Result<Value, String> {
        let mut ids = HashSet::new();
        for chapter in &self.chapters {
            if !ids.insert(chapter.id.as_str()) {
                return Err("Duplicate story chapter ID".into());
            }
            chapter.validate()?;
        }
        // Serialize only the navigation and guide text. The on-disk library stays intact,
        // and the native image component receives only the selected map.
        serde_json::to_value(&self.chapters).map_err(|error| error.to_string())
    }
}

pub fn register(host: &HostChannel, profile: &Path, dialog: Arc<Mutex<()>>) {
    let path = profile.join("story-guide.v1.json");
    let saved = path.clone();
    bind(host, "storyGuide.read", move |_| {
        if !saved.try_exists().map_err(|error| error.to_string())? {
            return Ok(Value::Null);
        }
        StoryLibrary::parse(&library::read_text(&saved, MAX_BYTES)?)?.catalog()
    });
    let target = path.clone();
    bind(host, "storyGuide.import", move |_| {
        let selected = {
            let _lock = dialog.lock().map_err(|error| error.to_string())?;
            rfd::FileDialog::new()
                .add_filter("SuperPoE Story Guide", &["json", "spoe-story"])
                .pick_file()
        };
        let Some(source) = selected else {
            return Ok(Value::Null);
        };
        let text = library::read_text(&source, MAX_BYTES)?;
        let catalog = StoryLibrary::parse(&text)?.catalog()?;
        library::write_atomic(&target, text.as_bytes()).map_err(|error| error.to_string())?;
        Ok(catalog)
    });
    bind(host, "storyGuide.map", move |args| {
        let chapter_id = required_string(&args, "chapterId", MAX_BYTES)?;
        let map_id = required_string(&args, "mapId", MAX_BYTES)?;
        let library = StoryLibrary::parse(&library::read_text(&path, MAX_BYTES)?)?;
        let map = library
            .chapters
            .into_iter()
            .find(|chapter| chapter.id == chapter_id)
            .and_then(|chapter| chapter.maps.into_iter().find(|map| map.id == map_id))
            .filter(|map| inline_image(&map.image))
            .ok_or("Embedded story map not found")?;
        Ok(Value::String(map.image))
    });
}
