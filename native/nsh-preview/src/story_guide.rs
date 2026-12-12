use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json, value::RawValue};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    ops::Range,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

use crate::{bind, library, required_string};

#[cfg(test)]
mod area_test;
#[cfg(test)]
mod badge_test;
#[cfg(test)]
mod chapter_add_test;
#[cfg(test)]
mod chapter_delete_test;
#[cfg(test)]
mod chapter_id_test;
mod chapter_list_edit;
#[cfg(test)]
mod chapter_title_test;
#[cfg(test)]
mod cover_test;
#[cfg(test)]
mod description_test;
#[cfg(all(windows, test))]
mod editor;
mod export;
#[cfg(test)]
mod export_test;
#[cfg(test)]
mod follow_test;
#[cfg(test)]
mod guide_image_add_test;
#[cfg(test)]
mod guide_image_caption_test;
#[cfg(test)]
mod guide_image_delete_test;
#[cfg(test)]
mod guide_image_replace_test;
#[cfg(test)]
mod hint_test;
mod image_edit;
#[cfg(test)]
mod import_test;
#[cfg(any(target_os = "macos", test))]
pub mod log;
#[cfg(test)]
mod main_node_delete_test;
#[cfg(test)]
mod map_add_test;
#[cfg(test)]
mod map_delete_test;
#[cfg(test)]
mod map_image_test;
#[cfg(test)]
mod map_title_test;
#[cfg(test)]
mod names_test;
mod node_area_edit;
mod node_map_edit;
#[cfg(test)]
mod node_map_test;
mod node_names_edit;
mod node_text_edit;
mod position_edit;
#[cfg(test)]
mod position_test;
#[cfg(test)]
mod read_test;
#[cfg(test)]
mod rewards_test;
#[cfg(test)]
mod route_add_test;
mod route_edit;
#[cfg(test)]
mod route_order_test;
#[cfg(test)]
mod route_remove_test;
#[cfg(test)]
mod season_reward_test;
#[cfg(test)]
mod side_node_add_test;
#[cfg(test)]
mod side_node_copy_test;
#[cfg(test)]
mod side_node_delete_test;
mod side_node_edit;
#[cfg(test)]
mod side_successor_test;
#[cfg(test)]
mod step_add_test;
#[cfg(test)]
mod step_body_test;
#[cfg(test)]
mod step_delete_test;
#[cfg(test)]
mod step_image_test;
mod step_list_edit;
mod step_text_edit;
#[cfg(test)]
mod step_title_test;
mod title_edit;
#[cfg(test)]
mod title_test;
#[cfg(test)]
mod transfer_test;

pub const BUNDLED_LIBRARY: &str = "src/data/storyGuide/library.json";
const USER_LIBRARY: &str = "story-guide.v1.json";

// Mirrors the standalone Electron library and image limits in storyGuidePackage.ts.
const MAX_BYTES: u64 = 96 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;
const LIBRARY_FORMAT: &str = "superpoe-story-guide-library";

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
    badge: Option<Badge>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rewards: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    season_reward: Option<String>,
    #[serde(default)]
    steps: Vec<Step>,
    #[serde(skip_serializing_if = "Option::is_none")]
    area_id: Option<String>,
    #[serde(
        rename(serialize = "hasCoverImage"),
        serialize_with = "serialize_image_presence",
        skip_serializing_if = "Option::is_none"
    )]
    cover_image: Option<String>,
    #[serde(
        default,
        rename(serialize = "guideImages"),
        skip_serializing_if = "Vec::is_empty"
    )]
    images: Vec<GuideImage>,
}

fn serialize_image_presence<S: serde::Serializer>(
    image: &Option<String>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.serialize_bool(image.as_ref().is_some_and(|value| !value.is_empty()))
}

#[derive(Deserialize, Serialize)]
struct Names {
    international: String,
    chinese: String,
}

#[derive(Deserialize, Serialize)]
struct Badge {
    text: String,
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Step {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    body: Option<String>,
    #[serde(
        rename(serialize = "hasImage"),
        serialize_with = "serialize_image_presence",
        skip_serializing_if = "Option::is_none"
    )]
    image: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct GuideImage {
    #[serde(
        rename(serialize = "hasImage"),
        serialize_with = "serialize_url_presence"
    )]
    url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    caption: Option<String>,
}

fn serialize_url_presence<S: serde::Serializer>(
    url: &str,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.serialize_bool(!url.is_empty())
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

fn valid_area_id(area: &str) -> bool {
    let mut bytes = area.bytes();
    bytes.next().is_some_and(|byte| byte.is_ascii_alphabetic())
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn valid_chapter_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

impl Chapter {
    fn validate(&self) -> Result<(), String> {
        if !valid_chapter_id(&self.id) || self.title.trim().is_empty() {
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
                if !valid_area_id(area) {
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
            LIBRARY_FORMAT => library.updated_at.as_ref(),
            "superpoe-story-guide-package" => library.exported_at.as_ref(),
            _ => None,
        };
        if library.schema_version != 1.0 || timestamp.is_none() || library.chapters.is_empty() {
            return Err("Invalid story library format or version".into());
        }
        Ok(library)
    }

    fn validate(&self) -> Result<(), String> {
        let mut ids = HashSet::new();
        for chapter in &self.chapters {
            if !ids.insert(chapter.id.as_str()) {
                return Err("Duplicate story chapter ID".into());
            }
            chapter.validate()?;
        }
        Ok(())
    }

    fn catalog(&self, revision: String) -> Result<Value, String> {
        self.validate()?;
        // Keep the catalog lightweight; the native view requests image data separately.
        Ok(
            json!({"chapters": self.chapters, "revision": revision, "areas": node_area_edit::snapshot()?}),
        )
    }
}

fn read_library_text(user: &Path, bundled: &Path) -> Result<String, String> {
    let path = if user.try_exists().map_err(|error| error.to_string())? {
        user
    } else {
        bundled
    };
    library::read_text(path, MAX_BYTES)
}

fn validated_revision(text: &str, expected: &str) -> Result<StoryLibrary, String> {
    if revision(text) != expected {
        return Err("The story library changed. Reopen the guide and try again.".into());
    }
    let story = StoryLibrary::parse(text)?;
    story.validate()?;
    Ok(story)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawChapter<'a> {
    #[serde(borrow)]
    id: &'a RawValue,
    #[serde(borrow)]
    title: &'a RawValue,
    #[serde(borrow)]
    flow_order: &'a RawValue,
    #[serde(borrow)]
    nodes: Vec<&'a RawValue>,
    #[serde(borrow)]
    maps: Vec<&'a RawValue>,
}

// Borrow the original JSON tokens so pictures and unknown fields need not be reserialized.
fn raw_chapters(text: &str) -> Result<Vec<&RawValue>, String> {
    #[derive(Deserialize)]
    struct Chapters<'a> {
        #[serde(borrow)]
        chapters: Vec<&'a RawValue>,
    }
    let toc: Chapters = serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(text))
        .map_err(|error| error.to_string())?;
    Ok(toc.chapters)
}

fn raw_chapter(text: &str, index: usize) -> Result<RawChapter<'_>, String> {
    let chapters = raw_chapters(text)?;
    serde_json::from_str(chapters[index].get()).map_err(|error| error.to_string())
}

#[derive(Deserialize)]
struct RawMap<'a> {
    #[serde(borrow)]
    title: &'a RawValue,
    #[serde(borrow)]
    image: &'a RawValue,
}

fn raw_map(text: &str, chapter_index: usize, map_index: usize) -> Result<RawMap<'_>, String> {
    let raw = raw_chapter(text, chapter_index)?;
    serde_json::from_str(raw.maps[map_index].get()).map_err(|error| error.to_string())
}

fn raw_story_steps(
    text: &str,
    chapter_index: usize,
    node_index: usize,
) -> Result<Vec<&RawValue>, String> {
    #[derive(Deserialize)]
    struct RawSteps<'a> {
        #[serde(borrow, default)]
        steps: Vec<&'a RawValue>,
    }
    let chapter = raw_chapter(text, chapter_index)?;
    let raw: RawSteps<'_> =
        serde_json::from_str(chapter.nodes[node_index].get()).map_err(|error| error.to_string())?;
    Ok(raw.steps)
}

fn raw_story_step(
    text: &str,
    chapter_index: usize,
    node_index: usize,
    step_index: usize,
) -> Result<&RawValue, String> {
    raw_story_steps(text, chapter_index, node_index)?
        .get(step_index)
        .copied()
        .ok_or_else(|| "Story step not found in this node".into())
}

fn raw_guide_images(
    text: &str,
    chapter_index: usize,
    node_index: usize,
) -> Result<Vec<&RawValue>, String> {
    #[derive(Deserialize)]
    struct RawImages<'a> {
        #[serde(borrow, default)]
        images: Vec<&'a RawValue>,
    }
    let chapter = raw_chapter(text, chapter_index)?;
    let raw: RawImages<'_> =
        serde_json::from_str(chapter.nodes[node_index].get()).map_err(|error| error.to_string())?;
    Ok(raw.images)
}

fn token_range(text: &str, token: &RawValue) -> Range<usize> {
    let token = token.get();
    let start = token.as_ptr() as usize - text.as_ptr() as usize;
    start..start + token.len()
}

fn present_raw_token<'de, D>(deserializer: D) -> Result<Option<&'de RawValue>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    // A present null needs to be replaced in place, just like a present string.
    <&RawValue>::deserialize(deserializer).map(Some)
}

fn insert_story_member(
    text: &str,
    object: &RawValue,
    field: &str,
    value: &str,
) -> Result<(Range<usize>, String), String> {
    let contents = object
        .get()
        .strip_suffix('}')
        .ok_or("Story entry is not an object")?;
    let end = token_range(text, object).start + contents.trim_end().len();
    Ok((end..end, format!(r#", "{field}":{value}"#)))
}

fn append_story_array_member(
    text: &str,
    node: &RawValue,
    list: Option<&RawValue>,
    field: &str,
    entry: &str,
) -> Result<(Range<usize>, String), String> {
    let Some(list) = list else {
        return insert_story_member(text, node, field, &format!("[{entry}]"));
    };
    let contents = list
        .get()
        .strip_suffix(']')
        .ok_or("Story list must be an array")?
        .trim_end();
    let end = token_range(text, list).start + contents.len();
    let separator = if contents == "[" { "" } else { "," };
    Ok((end..end, format!("{separator}{entry}")))
}

fn remove_story_array_item(
    text: &str,
    items: &[&RawValue],
    index: usize,
) -> Result<Vec<(Range<usize>, String)>, String> {
    let item = items.get(index).ok_or("Story array item not found")?;
    let removed = token_range(text, item);
    if items.len() == 1 {
        return Ok(vec![(removed, String::new())]);
    }
    let separator = if let Some(neighbor) = items.get(index + 1) {
        removed.end..token_range(text, neighbor).start
    } else {
        token_range(text, items[index - 1]).end..removed.start
    };
    let comma = separator.start
        + text[separator]
            .find(',')
            .ok_or("Missing story array separator")?;
    Ok(vec![
        (removed, String::new()),
        (comma..comma + 1, String::new()),
    ])
}

fn patch_story_text(
    mut text: String,
    mut replacements: Vec<(Range<usize>, String)>,
) -> Result<String, String> {
    replacements.sort_by_key(|(range, _)| std::cmp::Reverse(range.start));
    for (range, value) in replacements {
        text.replace_range(range, &value);
    }
    if text.len() as u64 > MAX_BYTES {
        return Err("Story library exceeds the supported size".into());
    }
    Ok(text)
}

fn replace_story_string(
    text: String,
    range: Range<usize>,
    value: &str,
) -> Result<Option<String>, String> {
    let value = serde_json::to_string(value).map_err(|error| error.to_string())?;
    patch_story_text(text, vec![(range, value)]).map(Some)
}

fn persist_edit(
    target: &Path,
    fallback: &Path,
    writer: &Mutex<()>,
    expected: &str,
    edit: impl FnOnce(String) -> Result<Option<String>, String>,
) -> Result<Value, String> {
    persist_edit_with_location(target, fallback, writer, expected, None, edit)
}

fn persist_edit_with_location(
    target: &Path,
    fallback: &Path,
    writer: &Mutex<()>,
    expected: &str,
    location: Option<&StoryLocation>,
    edit: impl FnOnce(String) -> Result<Option<String>, String>,
) -> Result<Value, String> {
    let _guard = writer.lock().map_err(|error| error.to_string())?;
    let text = read_library_text(target, fallback)?;
    if let Some(updated) = edit(text)? {
        let story = location
            .map(|_| StoryLibrary::parse(&updated))
            .transpose()?;
        library::write_atomic(target, updated.as_bytes()).map_err(|error| error.to_string())?;
        if let Some((location, story)) = location.zip(story.as_ref()) {
            location.set_library(story);
        }
        Ok(json!(revision(&updated)))
    } else {
        Ok(json!(expected))
    }
}

fn revision(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn story_map_indices(
    story: &StoryLibrary,
    chapter_id: &str,
    map_id: &str,
) -> Result<(usize, usize), String> {
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == chapter_id)
        .ok_or("Story chapter not found")?;
    let map_index = story.chapters[chapter_index]
        .maps
        .iter()
        .position(|map| map.id == map_id)
        .ok_or("Story map not found in this chapter")?;
    Ok((chapter_index, map_index))
}

fn story_node_indices(
    story: &StoryLibrary,
    chapter_id: &str,
    node_id: &str,
) -> Result<(usize, usize), String> {
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == chapter_id)
        .ok_or("Story chapter not found")?;
    let node_index = story.chapters[chapter_index]
        .nodes
        .iter()
        .position(|node| node.id == node_id)
        .ok_or("Story node not found in this chapter")?;
    Ok((chapter_index, node_index))
}

#[derive(Default)]
struct Position {
    known_areas: HashSet<String>,
    latest_area: Option<String>,
    matched_area: Option<String>,
    revision: u64,
}

impl Position {
    fn snapshot(&self) -> Value {
        json!({ "revision": self.revision, "areaId": self.matched_area })
    }
}

#[derive(Clone)]
pub struct StoryLocation {
    state: Arc<Mutex<Position>>,
    host: HostChannel,
}

impl StoryLocation {
    fn register(host: &HostChannel) -> Self {
        let location = Self {
            state: Arc::default(),
            host: host.clone(),
        };
        let current = location.clone();
        bind(host, "storyGuide.position", move |_| {
            Ok(current
                .state
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .snapshot())
        });
        location
    }

    fn update(&self, change: impl FnOnce(&mut Position) -> bool) {
        let mut position = self.state.lock().unwrap_or_else(|error| error.into_inner());
        if change(&mut position) {
            position.revision += 1;
            let _ = self.host.send("storyGuide.position", position.snapshot());
        }
    }

    fn set_library(&self, library: &StoryLibrary) {
        let known_areas = library
            .chapters
            .iter()
            .flat_map(|chapter| &chapter.nodes)
            .filter_map(|node| node.area_id.clone())
            .collect();
        self.update(|position| {
            position.known_areas = known_areas;
            let matched = position
                .latest_area
                .as_ref()
                .filter(|area| position.known_areas.contains(*area))
                .or_else(|| {
                    position
                        .matched_area
                        .as_ref()
                        .filter(|area| position.known_areas.contains(*area))
                });
            if matched == position.matched_area.as_ref() {
                return false;
            }
            position.matched_area = matched.cloned();
            true
        });
    }

    pub fn entered(&self, area: &str) {
        self.update(|position| {
            position.latest_area = Some(area.into());
            if !position.known_areas.contains(area) {
                return false;
            }
            position.matched_area = Some(area.into());
            true
        });
    }

    pub fn reset(&self) {
        self.update(|position| {
            position.latest_area = None;
            position.matched_area.take().is_some()
        });
    }
}

pub const READ_COMMANDS: [&str; 6] = [
    "storyGuide.position",
    "storyGuide.read",
    "storyGuide.map",
    "storyGuide.nodeCover",
    "storyGuide.stepImage",
    "storyGuide.guideImage",
];
pub const IMPORT_COMMAND: &str = "storyGuide.import";
pub const EXPORT_COMMAND: &str = "storyGuide.export";
pub const POSITION_COMMAND: &str = "storyGuide.saveNodePosition";
pub const NODE_TITLE_COMMAND: &str = "storyGuide.saveNodeTitle";
pub const NODE_DESCRIPTION_COMMAND: &str = "storyGuide.saveNodeDescription";
pub const NODE_HINT_COMMAND: &str = "storyGuide.saveNodeHint";
pub const NODE_REWARDS_COMMAND: &str = "storyGuide.saveNodeRewards";
pub const NODE_SEASON_REWARD_COMMAND: &str = "storyGuide.saveNodeSeasonReward";
pub const NODE_BADGE_TEXT_COMMAND: &str = "storyGuide.saveNodeBadgeText";
pub const NODE_NAMES_COMMAND: &str = "storyGuide.saveNodeNames";
pub const NODE_AREA_ID_COMMAND: &str = "storyGuide.saveNodeAreaId";
pub const NODE_MAP_COMMAND: &str = "storyGuide.saveNodeMap";
pub const PICK_IMAGE_COMMAND: &str = "storyGuide.pickImage";
pub const NODE_COVER_COMMAND: &str = "storyGuide.saveNodeCover";
pub const STEP_TITLE_COMMAND: &str = "storyGuide.saveStepTitle";
pub const STEP_BODY_COMMAND: &str = "storyGuide.saveStepBody";
pub const STEP_IMAGE_COMMAND: &str = "storyGuide.saveStepImage";
pub const STEP_ADD_COMMAND: &str = "storyGuide.addStep";
pub const STEP_DELETE_COMMAND: &str = "storyGuide.deleteStep";
pub const GUIDE_IMAGE_ADD_COMMAND: &str = "storyGuide.addGuideImage";
pub const GUIDE_IMAGE_REPLACE_COMMAND: &str = "storyGuide.replaceGuideImage";
pub const GUIDE_IMAGE_CAPTION_COMMAND: &str = "storyGuide.saveGuideImageCaption";
pub const GUIDE_IMAGE_DELETE_COMMAND: &str = "storyGuide.deleteGuideImage";
pub const CHAPTER_TITLE_COMMAND: &str = "storyGuide.saveChapterTitle";
pub const MAP_TITLE_COMMAND: &str = "storyGuide.saveMapTitle";
pub const MAP_IMAGE_COMMAND: &str = "storyGuide.saveMapImage";
pub const MAP_ADD_COMMAND: &str = "storyGuide.addMap";
pub const MAP_DELETE_COMMAND: &str = "storyGuide.deleteMap";
pub const ROUTE_ORDER_COMMAND: &str = "storyGuide.saveRouteOrder";
pub const ROUTE_ADD_COMMAND: &str = "storyGuide.addRouteNode";
pub const ROUTE_REMOVE_COMMAND: &str = "storyGuide.removeRouteNode";
pub const SIDE_SUCCESSOR_COMMAND: &str = "storyGuide.saveSideSuccessor";
pub const SIDE_NODE_ADD_COMMAND: &str = "storyGuide.addSideNode";
pub const SIDE_NODE_COPY_COMMAND: &str = "storyGuide.copySideNode";
pub const SIDE_NODE_DELETE_COMMAND: &str = "storyGuide.deleteSideNode";
pub const MAIN_NODE_DELETE_COMMAND: &str = "storyGuide.deleteMainRouteNode";
pub const CHAPTER_ID_COMMAND: &str = "storyGuide.saveChapterId";
pub const CHAPTER_ADD_COMMAND: &str = "storyGuide.addChapter";
pub const CHAPTER_DELETE_COMMAND: &str = "storyGuide.deleteChapter";

#[cfg(test)]
pub fn register_readonly(host: &HostChannel, profile: &Path, resources: &Path) -> StoryLocation {
    let location = StoryLocation::register(host);
    register_reader(
        host,
        profile.join(USER_LIBRARY),
        resources.join(BUNDLED_LIBRARY),
        Arc::default(),
        location.clone(),
    );
    location
}

#[cfg(any(windows, target_os = "macos"))]
pub fn register(
    host: &HostChannel,
    profile: &Path,
    resources: &Path,
    dialog: Arc<Mutex<()>>,
) -> StoryLocation {
    register_library_commands(
        host,
        &profile.join(USER_LIBRARY),
        &resources.join(BUNDLED_LIBRARY),
        Arc::default(),
        dialog,
    )
}

fn register_library_commands(
    host: &HostChannel,
    path: &Path,
    bundled: &Path,
    writer: Arc<Mutex<()>>,
    dialog: Arc<Mutex<()>>,
) -> StoryLocation {
    let import_dialog = dialog.clone();
    let location = register_library(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
        move || pick_story_library(&import_dialog),
    );
    export::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
        dialog.clone(),
    );
    image_edit::register_picker(host, dialog);
    image_edit::register_edits(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    step_text_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    step_list_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    position_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    title_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    chapter_list_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
        location.clone(),
    );
    route_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
        location.clone(),
    );
    side_node_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    node_text_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    node_names_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    node_map_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer.clone(),
    );
    node_area_edit::register(
        host,
        path.to_path_buf(),
        bundled.to_path_buf(),
        writer,
        location.clone(),
    );
    location
}

fn pick_story_library(dialog: &Mutex<()>) -> Result<Option<PathBuf>, String> {
    let _guard = dialog.lock().map_err(|error| error.to_string())?;
    Ok(rfd::FileDialog::new()
        .add_filter("SuperPoE Story Guide", &["json", "spoe-story"])
        .pick_file())
}

fn register_library(
    host: &HostChannel,
    path: PathBuf,
    bundled: PathBuf,
    writer: Arc<Mutex<()>>,
    pick: impl Fn() -> Result<Option<PathBuf>, String> + Send + Sync + 'static,
) -> StoryLocation {
    let location = StoryLocation::register(host);
    register_reader(
        host,
        path.clone(),
        bundled,
        writer.clone(),
        location.clone(),
    );
    let current = location.clone();
    bind(host, IMPORT_COMMAND, move |_| {
        let Some(source) = pick()? else {
            return Ok(Value::Null);
        };
        let text = library::read_text(&source, MAX_BYTES)?;
        let story = StoryLibrary::parse(&text)?;
        let catalog = story.catalog(revision(&text))?;
        let _guard = writer.lock().map_err(|error| error.to_string())?;
        library::write_atomic(&path, text.as_bytes()).map_err(|error| error.to_string())?;
        current.set_library(&story);
        Ok(catalog)
    });
    location
}

fn register_reader(
    host: &HostChannel,
    path: PathBuf,
    bundled: PathBuf,
    writer: Arc<Mutex<()>>,
    location: StoryLocation,
) {
    let saved = path.clone();
    let fallback = bundled.clone();
    bind(host, "storyGuide.read", move |_| {
        let _guard = writer.lock().map_err(|error| error.to_string())?;
        let text = read_library_text(&saved, &fallback)?;
        let library = StoryLibrary::parse(&text)?;
        let catalog = library.catalog(revision(&text))?;
        location.set_library(&library);
        Ok(catalog)
    });
    let cover_user = path.clone();
    let cover_bundled = bundled.clone();
    bind(host, "storyGuide.nodeCover", move |args| {
        let chapter_id = required_string(&args, "chapterId", MAX_BYTES)?;
        let node_id = required_string(&args, "nodeId", MAX_BYTES)?;
        let library = StoryLibrary::parse(&read_library_text(&cover_user, &cover_bundled)?)?;
        let (chapter_index, node_index) = story_node_indices(&library, chapter_id, node_id)?;
        let cover = library
            .chapters
            .into_iter()
            .nth(chapter_index)
            .and_then(|chapter| chapter.nodes.into_iter().nth(node_index))
            .and_then(|node| node.cover_image)
            .filter(|image| inline_image(image));
        Ok(cover.map_or(Value::Null, Value::String))
    });
    let step_user = path.clone();
    let step_bundled = bundled.clone();
    bind(host, "storyGuide.stepImage", move |args| {
        let chapter_id = required_string(&args, "chapterId", MAX_BYTES)?;
        let node_id = required_string(&args, "nodeId", MAX_BYTES)?;
        let index = args["stepIndex"]
            .as_u64()
            .and_then(|index| usize::try_from(index).ok())
            .ok_or("Invalid step index")?;
        let mut library = StoryLibrary::parse(&read_library_text(&step_user, &step_bundled)?)?;
        let (chapter_index, node_index) = story_node_indices(&library, chapter_id, node_id)?;
        let step = library.chapters[chapter_index].nodes[node_index]
            .steps
            .get_mut(index)
            .ok_or("Story step not found in this node")?;
        Ok(step
            .image
            .take()
            .filter(|image| inline_image(image))
            .map_or(Value::Null, Value::String))
    });
    let guide_user = path.clone();
    let guide_bundled = bundled.clone();
    bind(host, "storyGuide.guideImage", move |args| {
        let chapter_id = required_string(&args, "chapterId", MAX_BYTES)?;
        let node_id = required_string(&args, "nodeId", MAX_BYTES)?;
        let index = args["imageIndex"]
            .as_u64()
            .and_then(|index| usize::try_from(index).ok())
            .ok_or("Invalid guide image index")?;
        let mut library = StoryLibrary::parse(&read_library_text(&guide_user, &guide_bundled)?)?;
        let (chapter_index, node_index) = story_node_indices(&library, chapter_id, node_id)?;
        let image = library.chapters[chapter_index].nodes[node_index]
            .images
            .get_mut(index)
            .ok_or("Guide image not found in this node")?;
        let url = std::mem::take(&mut image.url);
        Ok(if inline_image(&url) {
            Value::String(url)
        } else {
            Value::Null
        })
    });
    bind(host, "storyGuide.map", move |args| {
        let chapter_id = required_string(&args, "chapterId", MAX_BYTES)?;
        let map_id = required_string(&args, "mapId", MAX_BYTES)?;
        let library = StoryLibrary::parse(&read_library_text(&path, &bundled)?)?;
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
