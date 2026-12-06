use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use imagesize::{Compression, ImageType};
use serde_json::value::{RawValue, to_raw_value};
use std::{
    collections::BTreeMap,
    fs::File,
    io::{self, Read},
    ops::Range,
};

fn story_image_mime(bytes: &[u8]) -> Result<&'static str, String> {
    let mime = match imagesize::image_type(bytes) {
        Ok(ImageType::Png) => "image/png",
        Ok(ImageType::Jpeg) => "image/jpeg",
        Ok(ImageType::Webp) => "image/webp",
        Ok(ImageType::Gif) => "image/gif",
        Ok(ImageType::Heif(Compression::Av1)) => "image/avif",
        _ => return Err("Choose a PNG, JPEG, WebP, GIF or AVIF image.".into()),
    };
    let size = imagesize::blob_size(bytes).map_err(|_| "Could not read the image dimensions.")?;
    if size.width == 0 || size.height == 0 {
        return Err("Invalid image dimensions.".into());
    }
    Ok(mime)
}

fn read_story_image(source: &Path) -> Result<String, String> {
    if !source.is_file() {
        return Err("Choose a local image file.".into());
    }
    let mut bytes = Vec::new();
    File::open(source)
        .and_then(|file| {
            file.take(MAX_IMAGE_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
        })
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("The image exceeds 16 MiB.".into());
    }
    let mime = story_image_mime(&bytes)?;
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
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

fn validated_revision(text: &str, expected: &str) -> Result<StoryLibrary, String> {
    if revision(text) != expected {
        return Err("The story library changed. Reopen the guide and try again.".into());
    }
    let story = StoryLibrary::parse(text)?;
    story.validate()?;
    Ok(story)
}

fn export_library(text: String, expected_revision: &str) -> Result<String, String> {
    let story = validated_revision(&text, expected_revision)?;
    if story.format == LIBRARY_FORMAT {
        return Ok(text);
    }
    drop(story);

    // Normalize the old .spoe-story header without re-encoding the chapters or their images.
    let mut fields: BTreeMap<String, &RawValue> =
        serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text))
            .map_err(|error| error.to_string())?;
    let updated = fields
        .remove("exportedAt")
        .ok_or("Missing story package timestamp")?;
    let format =
        serde_json::value::to_raw_value(LIBRARY_FORMAT).map_err(|error| error.to_string())?;
    fields.insert("format".into(), &format);
    fields.insert("updatedAt".into(), updated);
    let mut output = serde_json::to_string(&fields).map_err(|error| error.to_string())?;
    output.push('\n');
    if output.len() as u64 > MAX_BYTES {
        return Err("Story library exceeds the supported size".into());
    }
    Ok(output)
}

fn normalized_file(path: &Path) -> io::Result<PathBuf> {
    match path.canonicalize() {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let parent = path
                .parent()
                .ok_or_else(|| io::Error::other("Missing story file directory"))?;
            let name = path
                .file_name()
                .ok_or_else(|| io::Error::other("Missing story file name"))?;
            Ok(parent.canonicalize()?.join(name))
        }
        result => result,
    }
}

fn check_export_destination(destination: &Path, user: &Path, bundled: &Path) -> Result<(), String> {
    let destination = normalized_file(destination).map_err(|error| error.to_string())?;
    for source in [user, bundled] {
        match normalized_file(source) {
            Ok(source)
                if destination
                    .as_os_str()
                    .eq_ignore_ascii_case(source.as_os_str()) =>
            {
                return Err(
                    "Choose an export file other than the active or built-in story library.".into(),
                );
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PositionEdit {
    revision: String,
    chapter_id: String,
    map_id: String,
    node_id: String,
    x: f64,
    y: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawChapter<'a> {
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

fn token_range(text: &str, token: &RawValue) -> Range<usize> {
    let token = token.get();
    let start = token.as_ptr() as usize - text.as_ptr() as usize;
    start..start + token.len()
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

fn edit_position(text: String, edit: &PositionEdit) -> Result<Option<String>, String> {
    if !(0.0..=100.0).contains(&edit.x) || !(0.0..=100.0).contains(&edit.y) {
        return Err("Story coordinates must be between 0 and 100.".into());
    }
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let node_index = story.chapters[chapter_index]
        .nodes
        .iter()
        .position(|node| node.id == edit.node_id && node.map_id == edit.map_id)
        .ok_or("Story node not found on this map")?;
    let node = &story.chapters[chapter_index].nodes[node_index];
    let (old_x, old_y) = (node.x, node.y);
    if old_x == edit.x && old_y == edit.y {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct Coordinates<'a> {
        #[serde(borrow)]
        x: &'a RawValue,
        #[serde(borrow)]
        y: &'a RawValue,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let coords: Coordinates =
        serde_json::from_str(chapter.nodes[node_index].get()).map_err(|error| error.to_string())?;
    let replacements = [(coords.x, old_x, edit.x), (coords.y, old_y, edit.y)]
        .into_iter()
        .filter(|(_, old, new)| old != new)
        .map(|(raw, _, value)| (token_range(&text, raw), value.to_string()))
        .collect();
    patch_story_text(text, replacements).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RouteOrderEdit {
    revision: String,
    chapter_id: String,
    ordered_ids: Vec<String>,
}

fn edit_route_order(text: String, edit: &RouteOrderEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let chapter = &story.chapters[chapter_index];
    let prior = &chapter.flow_order;
    if prior == &edit.ordered_ids {
        return Ok(None);
    }
    let members: HashSet<_> = edit.ordered_ids.iter().map(String::as_str).collect();
    if edit.ordered_ids.len() != prior.len()
        || members.len() != prior.len()
        || !prior.iter().all(|id| members.contains(id.as_str()))
    {
        return Err("Include each existing main-route node exactly once.".into());
    }
    patch_main_route(text, story, chapter_index, &edit.ordered_ids).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RouteNodeEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
}

#[derive(Clone, Copy)]
enum RouteMembership {
    Add,
    Remove,
}

fn edit_route_membership(
    text: String,
    edit: &RouteNodeEdit,
    change: RouteMembership,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let chapter = &story.chapters[chapter_index];
    let mut order = chapter.flow_order.clone();
    match change {
        RouteMembership::Add => {
            if order.contains(&edit.node_id) {
                return Err("This node is already on the main route.".into());
            }
            if !chapter.nodes.iter().any(|node| node.id == edit.node_id) {
                return Err("Choose an existing side node in this chapter.".into());
            }
            order.push(edit.node_id.clone());
        }
        RouteMembership::Remove => {
            let index = order
                .iter()
                .position(|id| id == &edit.node_id)
                .ok_or("Choose a node on this chapter's main route.")?;
            if order.len() == 1 {
                return Err("Keep at least one node on the main route.".into());
            }
            order.remove(index);
        }
    }
    // The remaining main nodes are relinked; a demoted node keeps its previous successor as a side link.
    patch_main_route(text, story, chapter_index, &order).map(Some)
}

fn patch_main_route(
    text: String,
    story: StoryLibrary,
    chapter_index: usize,
    order: &[String],
) -> Result<String, String> {
    let successor: HashMap<_, _> = order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), order.get(i + 1).map(String::as_str)))
        .collect();
    let changed: Vec<_> = story.chapters[chapter_index]
        .nodes
        .iter()
        .enumerate()
        .filter_map(|(i, node)| {
            let next = *successor.get(node.id.as_str())?;
            (next != node.next.as_deref()).then_some((i, next))
        })
        .collect();
    drop(story);

    let raw = raw_chapter(&text, chapter_index)?;
    let mut replacements = vec![(
        token_range(&text, raw.flow_order),
        serde_json::to_string(order).map_err(|error| error.to_string())?,
    )];
    for (index, next) in changed {
        replacements.push(successor_replacement(&text, raw.nodes[index], next)?);
    }
    patch_story_text(text, replacements)
}

fn successor_replacement(
    text: &str,
    node: &RawValue,
    next: Option<&str>,
) -> Result<(Range<usize>, String), String> {
    #[derive(Deserialize)]
    struct RawNext<'a> {
        #[serde(borrow)]
        next: &'a RawValue,
    }
    let raw: RawNext = serde_json::from_str(node.get()).map_err(|error| error.to_string())?;
    Ok((
        token_range(text, raw.next),
        serde_json::to_string(&next).map_err(|error| error.to_string())?,
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SideSuccessorEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    next: Option<String>,
}

fn edit_side_successor(text: String, edit: &SideSuccessorEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let chapter = &story.chapters[chapter_index];
    let node_index = chapter
        .nodes
        .iter()
        .position(|node| node.id == edit.node_id)
        .ok_or("Choose an existing side node in this chapter.")?;
    if chapter.flow_order.contains(&edit.node_id) {
        return Err("Main-route successors follow the route order.".into());
    }
    if let Some(next) = &edit.next {
        if next == &edit.node_id || !chapter.nodes.iter().any(|node| &node.id == next) {
            return Err("Choose another node in this chapter or clear the successor.".into());
        }
    }
    if chapter.nodes[node_index].next == edit.next {
        return Ok(None);
    }
    drop(story);

    let raw = raw_chapter(&text, chapter_index)?;
    let replacement = successor_replacement(&text, raw.nodes[node_index], edit.next.as_deref())?;
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeDescriptionEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    description: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeTitleEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    title: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeHintEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    hint: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeRewardsEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    rewards: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeSeasonRewardEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    season_reward: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeBadgeTextEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    badge_text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeAreaIdEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    area_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeMapEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    map_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MapTitleEdit {
    revision: String,
    chapter_id: String,
    map_id: String,
    title: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChapterTitleEdit {
    revision: String,
    chapter_id: String,
    title: String,
}

fn edit_chapter_title(text: String, edit: &ChapterTitleEdit) -> Result<Option<String>, String> {
    if edit.title.trim().is_empty() {
        return Err("The chapter title cannot be blank.".into());
    }
    let story = validated_revision(&text, &edit.revision)?;
    let (index, chapter) = story
        .chapters
        .iter()
        .enumerate()
        .find(|(_, chapter)| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    if chapter.title == edit.title {
        return Ok(None);
    }
    drop(story);

    let range = token_range(&text, raw_chapter(&text, index)?.title);
    replace_story_string(text, range, &edit.title)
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

fn edit_map_title(text: String, edit: &MapTitleEdit) -> Result<Option<String>, String> {
    if edit.title.trim().is_empty() {
        return Err("The map title cannot be blank.".into());
    }
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, map_index) = story_map_indices(&story, &edit.chapter_id, &edit.map_id)?;
    if story.chapters[chapter_index].maps[map_index].title == edit.title {
        return Ok(None);
    }
    drop(story);

    let range = token_range(&text, raw_map(&text, chapter_index, map_index)?.title);
    replace_story_string(text, range, &edit.title)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MapImageEdit {
    revision: String,
    chapter_id: String,
    map_id: String,
    image: String,
}

fn edit_map_image(text: String, edit: &MapImageEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, map_index) = story_map_indices(&story, &edit.chapter_id, &edit.map_id)?;
    if story.chapters[chapter_index].maps[map_index].image == edit.image {
        return Ok(None);
    }
    drop(story);

    validate_story_image(&edit.image)?;
    let range = token_range(&text, raw_map(&text, chapter_index, map_index)?.image);
    replace_story_string(text, range, &edit.image)
}

fn validate_story_image(image: &str) -> Result<(), String> {
    let (header, data) = image
        .split_once(',')
        .filter(|_| inline_image(image))
        .ok_or("Choose a local raster image up to 16 MiB.")?;
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| "The embedded image could not be read.")?;
    let mime = story_image_mime(&bytes)?;
    if header != format!("data:{mime};base64") {
        return Err("The image does not match its format.".into());
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MapAddition {
    revision: String,
    chapter_id: String,
    title: String,
    image: String,
}

#[derive(Serialize)]
struct NewMap<'a> {
    id: &'a str,
    title: &'a str,
    image: &'a str,
}

fn add_story_map(text: String, edit: &MapAddition) -> Result<(String, String), String> {
    if edit.title.trim().is_empty() {
        return Err("The new map needs a title.".into());
    }
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, chapter) = story
        .chapters
        .iter()
        .enumerate()
        .find(|(_, chapter)| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let existing: HashSet<_> = chapter.maps.iter().map(|map| map.id.as_str()).collect();
    let id = (1..=existing.len() + 1)
        .map(|number| format!("map_{number}"))
        .find(|candidate| !existing.contains(candidate.as_str()))
        .ok_or("Could not allocate a map ID")?;
    drop(story);
    validate_story_image(&edit.image)?;

    let map = serde_json::to_string(&NewMap {
        id: &id,
        title: &edit.title,
        image: &edit.image,
    })
    .map_err(|error| error.to_string())?;
    let chapter = raw_chapter(&text, chapter_index)?;
    let last = chapter.maps.last().ok_or("Story chapter has no maps")?;
    let end = token_range(&text, last).end;
    let updated = patch_story_text(text, vec![(end..end, format!(",{map}"))])?;
    Ok((updated, id))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChapterAddition {
    revision: String,
    source_chapter_id: String,
    title: String,
    map_title: String,
    node_title: String,
}

fn add_story_chapter(text: String, edit: &ChapterAddition) -> Result<(String, Chapter), String> {
    if [&edit.title, &edit.map_title, &edit.node_title]
        .iter()
        .any(|title| title.trim().is_empty())
    {
        return Err("The chapter, its initial map, and its starting node need titles.".into());
    }
    let story = validated_revision(&text, &edit.revision)?;
    let source_map = story
        .chapters
        .iter()
        .find(|chapter| chapter.id == edit.source_chapter_id)
        .and_then(|chapter| chapter.maps.first())
        .ok_or("Initial map source not found")?;
    let existing: HashSet<_> = story
        .chapters
        .iter()
        .map(|chapter| chapter.id.as_str())
        .collect();
    let id = (1..=existing.len() + 1)
        .map(|number| format!("chapter_{number}"))
        .find(|candidate| !existing.contains(candidate.as_str()))
        .ok_or("Could not allocate a chapter ID")?;

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct NewChapter<'a> {
        id: &'a str,
        title: &'a str,
        flow_order: [&'a str; 1],
        maps: [NewMap<'a>; 1],
        nodes: [NewStoryNode; 1],
    }
    let value = serde_json::to_string(&NewChapter {
        id: &id,
        title: &edit.title,
        flow_order: ["node_1"],
        maps: [NewMap {
            id: "map_1",
            title: &edit.map_title,
            image: &source_map.image,
        }],
        nodes: [NewStoryNode {
            id: "node_1".into(),
            map_id: "map_1".into(),
            title: edit.node_title.clone(),
            description: String::new(),
            x: 50.0,
            y: 50.0,
            next: (),
        }],
    })
    .map_err(|error| error.to_string())?;
    drop(story);
    let added: Chapter = serde_json::from_str(&value).map_err(|error| error.to_string())?;
    added.validate()?;
    let chapters = raw_chapters(&text)?;
    let last = chapters.last().ok_or("Story library has no chapters")?;
    let end = token_range(&text, last).end;
    let updated = patch_story_text(text, vec![(end..end, format!(",{value}"))])?;
    Ok((updated, added))
}

fn replace_story_string(
    text: String,
    range: Range<usize>,
    value: &str,
) -> Result<Option<String>, String> {
    let value = serde_json::to_string(value).map_err(|error| error.to_string())?;
    patch_story_text(text, vec![(range, value)]).map(Some)
}

enum NodeText<'a> {
    Title(&'a str),
    Description(&'a str),
    Hint(&'a str),
    Rewards(&'a str),
    SeasonReward(&'a str),
    BadgeText(&'a str),
    AreaId(&'a str),
    MapId(&'a str),
    CoverImage(Option<&'a str>),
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

fn edit_node_text(
    text: String,
    expected_revision: &str,
    chapter_id: &str,
    node_id: &str,
    replacement: NodeText<'_>,
) -> Result<Option<String>, String> {
    if let NodeText::Title(title) = replacement {
        if title.trim().is_empty() {
            return Err("The node title cannot be blank.".into());
        }
    }
    if let NodeText::AreaId(area) = replacement {
        if !area.trim().is_empty() && !valid_area_id(area.trim()) {
            return Err("Invalid story area ID".into());
        }
    }
    if let NodeText::CoverImage(Some(image)) = replacement {
        validate_story_image(image)?;
    }
    let story = validated_revision(&text, expected_revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, chapter_id, node_id)?;
    let chapter = &story.chapters[chapter_index];
    if let NodeText::MapId(map_id) = replacement {
        if !chapter.maps.iter().any(|map| map.id == map_id) {
            return Err("Choose an existing map in this chapter.".into());
        }
    }
    let node = &chapter.nodes[node_index];
    let (old, new) = match replacement {
        NodeText::Title(value) => (node.title.as_str(), value),
        NodeText::Description(value) => (node.description.as_str(), value),
        NodeText::Hint(value) => (node.hint.as_deref().unwrap_or_default(), value),
        NodeText::Rewards(value) => (node.rewards.as_deref().unwrap_or_default(), value),
        NodeText::SeasonReward(value) => (node.season_reward.as_deref().unwrap_or_default(), value),
        NodeText::BadgeText(value) => (
            node.badge.as_ref().map_or("", |badge| badge.text.as_str()),
            value,
        ),
        NodeText::AreaId(value) => (
            node.area_id.as_deref().unwrap_or_default().trim(),
            value.trim(),
        ),
        NodeText::MapId(value) => (node.map_id.as_str(), value),
        NodeText::CoverImage(value) => (
            node.cover_image.as_deref().unwrap_or_default(),
            value.unwrap_or_default(),
        ),
    };
    if old == new {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RawText<'a> {
        #[serde(borrow)]
        title: &'a RawValue,
        #[serde(borrow)]
        description: &'a RawValue,
        #[serde(borrow)]
        map_id: &'a RawValue,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        hint: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        rewards: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        season_reward: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        badge: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        area_id: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        cover_image: Option<&'a RawValue>,
    }
    #[derive(Deserialize)]
    struct RawBadge<'a> {
        #[serde(borrow)]
        text: &'a RawValue,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let raw_node = chapter.nodes[node_index];
    let node: RawText = serde_json::from_str(raw_node.get()).map_err(|error| error.to_string())?;
    let value = if matches!(replacement, NodeText::CoverImage(None)) {
        "null".into()
    } else {
        serde_json::to_string(new).map_err(|error| error.to_string())?
    };
    let (token, field, value) = match replacement {
        NodeText::Title(_) => (Some(node.title), "title", value),
        NodeText::Description(_) => (Some(node.description), "description", value),
        NodeText::Hint(_) => (node.hint, "hint", value),
        NodeText::Rewards(_) => (node.rewards, "rewards", value),
        NodeText::SeasonReward(_) => (node.season_reward, "seasonReward", value),
        NodeText::AreaId(_) => (node.area_id, "areaId", value),
        NodeText::MapId(_) => (Some(node.map_id), "mapId", value),
        NodeText::CoverImage(_) => (node.cover_image, "coverImage", value),
        NodeText::BadgeText(_) => match node.badge {
            Some(raw) if raw.get() != "null" => {
                let badge: RawBadge =
                    serde_json::from_str(raw.get()).map_err(|error| error.to_string())?;
                (Some(badge.text), "badge", value)
            }
            raw => (raw, "badge", format!(r#"{{"text":{value}}}"#)),
        },
    };
    let replacement = match token {
        Some(token) => (token_range(&text, token), value),
        None => insert_story_member(&text, raw_node, field, &value)?,
    };
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeCoverEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    image: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StepImageEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    step_index: usize,
    image: String,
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

fn edit_step_image(text: String, edit: &StepImageEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let step = story.chapters[chapter_index].nodes[node_index]
        .steps
        .get(edit.step_index)
        .ok_or("Story step not found in this node")?;
    if step.image.as_deref().unwrap_or_default() == edit.image {
        return Ok(None);
    }
    drop(story);
    if !edit.image.is_empty() {
        validate_story_image(&edit.image)?;
    }

    #[derive(Deserialize)]
    struct RawStep<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        image: Option<&'a RawValue>,
    }
    let raw_step = raw_story_step(&text, chapter_index, node_index, edit.step_index)?;
    let step: RawStep<'_> =
        serde_json::from_str(raw_step.get()).map_err(|error| error.to_string())?;
    let image = serde_json::to_string(&edit.image).map_err(|error| error.to_string())?;
    let replacement = match step.image {
        Some(token) => (token_range(&text, token), image),
        None => insert_story_member(&text, raw_step, "image", &image)?,
    };
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StepTitleEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    step_index: usize,
    title: String,
}

fn edit_step_title(text: String, edit: &StepTitleEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let step = story.chapters[chapter_index].nodes[node_index]
        .steps
        .get(edit.step_index)
        .ok_or("Story step not found in this node")?;
    if step.title == edit.title {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawTitle<'a> {
        #[serde(borrow)]
        title: &'a RawValue,
    }
    let step = raw_story_step(&text, chapter_index, node_index, edit.step_index)?;
    let raw: RawTitle<'_> = serde_json::from_str(step.get()).map_err(|error| error.to_string())?;
    let range = token_range(&text, raw.title);
    replace_story_string(text, range, &edit.title)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StepBodyEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    step_index: usize,
    body: String,
}

fn edit_step_body(text: String, edit: &StepBodyEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let step = story.chapters[chapter_index].nodes[node_index]
        .steps
        .get(edit.step_index)
        .ok_or("Story step not found in this node")?;
    if step.body.as_deref().unwrap_or_default() == edit.body {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawBody<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        body: Option<&'a RawValue>,
    }
    let step = raw_story_step(&text, chapter_index, node_index, edit.step_index)?;
    let raw: RawBody<'_> = serde_json::from_str(step.get()).map_err(|error| error.to_string())?;
    if let Some(body) = raw.body {
        let range = token_range(&text, body);
        return replace_story_string(text, range, &edit.body);
    }
    let value = serde_json::to_string(&edit.body).map_err(|error| error.to_string())?;
    let replacement = insert_story_member(&text, step, "body", &value)?;
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StepAddition {
    revision: String,
    chapter_id: String,
    node_id: String,
    title: String,
    body: String,
}

fn add_story_step(text: String, edit: StepAddition) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    drop(story);

    #[derive(Deserialize)]
    struct RawNode<'a> {
        #[serde(borrow)]
        steps: Option<&'a RawValue>,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let node = chapter.nodes[node_index];
    let raw: RawNode<'_> = serde_json::from_str(node.get()).map_err(|error| error.to_string())?;
    let step = Step {
        title: edit.title,
        body: Some(edit.body),
        image: None,
    };
    let entry = serde_json::to_string(&step).map_err(|error| error.to_string())?;
    let replacement = append_story_array_member(&text, node, raw.steps, "steps", &entry)?;
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GuideImageReplacement {
    revision: String,
    chapter_id: String,
    node_id: String,
    image_index: usize,
    image: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GuideImageAddition {
    revision: String,
    chapter_id: String,
    node_id: String,
    image: String,
}

fn add_guide_image(text: String, edit: &GuideImageAddition) -> Result<(String, usize), String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let index = story.chapters[chapter_index].nodes[node_index].images.len();
    drop(story);
    validate_story_image(&edit.image)?;

    #[derive(Deserialize)]
    struct RawNode<'a> {
        #[serde(borrow)]
        images: Option<&'a RawValue>,
    }
    #[derive(Serialize)]
    struct NewGuideImage<'a> {
        url: &'a str,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let node = chapter.nodes[node_index];
    let raw: RawNode<'_> = serde_json::from_str(node.get()).map_err(|error| error.to_string())?;
    let entry = serde_json::to_string(&NewGuideImage { url: &edit.image })
        .map_err(|error| error.to_string())?;
    let replacement = append_story_array_member(&text, node, raw.images, "images", &entry)?;
    let updated = patch_story_text(text, vec![replacement])?;
    Ok((updated, index))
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

fn replace_guide_image(
    text: String,
    edit: &GuideImageReplacement,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let current = story.chapters[chapter_index].nodes[node_index]
        .images
        .get(edit.image_index)
        .ok_or("Guide image not found in this node")?;
    validate_story_image(&edit.image)?;
    if current.url == edit.image {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawGuideImage<'a> {
        #[serde(borrow)]
        url: &'a RawValue,
    }
    let images = raw_guide_images(&text, chapter_index, node_index)?;
    let image: RawGuideImage<'_> =
        serde_json::from_str(images[edit.image_index].get()).map_err(|error| error.to_string())?;
    let range = token_range(&text, image.url);
    replace_story_string(text, range, &edit.image)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GuideImageCaptionEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    image_index: usize,
    caption: String,
}

fn edit_guide_image_caption(
    text: String,
    edit: &GuideImageCaptionEdit,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let current = story.chapters[chapter_index].nodes[node_index]
        .images
        .get(edit.image_index)
        .ok_or("Guide image not found in this node")?;
    if current.caption.as_deref().unwrap_or_default() == edit.caption {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawCaption<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        caption: Option<&'a RawValue>,
    }
    let images = raw_guide_images(&text, chapter_index, node_index)?;
    let image = images[edit.image_index];
    let raw: RawCaption<'_> =
        serde_json::from_str(image.get()).map_err(|error| error.to_string())?;
    if let Some(caption) = raw.caption {
        let range = token_range(&text, caption);
        return replace_story_string(text, range, &edit.caption);
    }
    let value = serde_json::to_string(&edit.caption).map_err(|error| error.to_string())?;
    let replacement = insert_story_member(&text, image, "caption", &value)?;
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeNamesEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    names: Names,
}

fn edit_node_names(text: String, edit: &NodeNamesEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let old = story.chapters[chapter_index].nodes[node_index]
        .names
        .as_ref();
    let change_international =
        old.map_or("", |names| names.international.as_str()) != edit.names.international;
    let change_chinese = old.map_or("", |names| names.chinese.as_str()) != edit.names.chinese;
    if !change_international && !change_chinese {
        return Ok(None);
    }
    let had_names = old.is_some();
    drop(story);

    #[derive(Deserialize)]
    struct RawNodeNames<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        names: Option<&'a RawValue>,
    }
    #[derive(Deserialize)]
    struct RawNames<'a> {
        #[serde(borrow)]
        international: &'a RawValue,
        #[serde(borrow)]
        chinese: &'a RawValue,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let raw_node = chapter.nodes[node_index];
    let raw: RawNodeNames =
        serde_json::from_str(raw_node.get()).map_err(|error| error.to_string())?;
    let mut replacements = Vec::new();
    if let Some(token) = raw.names.filter(|_| had_names) {
        let names: RawNames =
            serde_json::from_str(token.get()).map_err(|error| error.to_string())?;
        for (token, value, changed) in [
            (
                names.international,
                &edit.names.international,
                change_international,
            ),
            (names.chinese, &edit.names.chinese, change_chinese),
        ] {
            if changed {
                replacements.push((
                    token_range(&text, token),
                    serde_json::to_string(value).map_err(|error| error.to_string())?,
                ));
            }
        }
    } else {
        let value = serde_json::to_string(&edit.names).map_err(|error| error.to_string())?;
        replacements.push(match raw.names {
            Some(token) => (token_range(&text, token), value),
            None => insert_story_member(&text, raw_node, "names", &value)?,
        });
    }
    patch_story_text(text, replacements).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SideNodeAddition {
    revision: String,
    chapter_id: String,
    node: NewStoryNode,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NewStoryNode {
    id: String,
    map_id: String,
    title: String,
    description: String,
    x: f64,
    y: f64,
    next: (),
}

fn add_side_node(text: String, edit: &SideNodeAddition) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let chapter = &story.chapters[chapter_index];
    let node = &edit.node;
    if !chapter.maps.iter().any(|map| map.id == node.map_id) {
        return Err("Choose an existing map in this chapter.".into());
    }
    validate_new_side_node(chapter, &node.id, &node.title, node.x, node.y)?;
    drop(story);
    let value = serde_json::to_string(node).map_err(|error| error.to_string())?;
    append_side_node(text, chapter_index, &value)
}

fn validate_new_side_node(
    chapter: &Chapter,
    id: &str,
    title: &str,
    x: f64,
    y: f64,
) -> Result<(), String> {
    if id.trim().is_empty() || chapter.nodes.iter().any(|existing| existing.id == id) {
        return Err("The new node needs a unique ID in this chapter.".into());
    }
    if title.trim().is_empty() || !(0.0..=100.0).contains(&x) || !(0.0..=100.0).contains(&y) {
        return Err("The new node needs a title and coordinates between 0 and 100.".into());
    }
    Ok(())
}

fn append_side_node(
    text: String,
    chapter_index: usize,
    value: &str,
) -> Result<Option<String>, String> {
    let chapter = raw_chapter(&text, chapter_index)?;
    // The validated chapter already has a main route, so its node array has a last element.
    let last = chapter.nodes.last().ok_or("Story chapter has no nodes")?;
    let end = token_range(&text, last).end;
    patch_story_text(text, vec![(end..end, format!(",{value}"))]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SideNodeCopy {
    revision: String,
    chapter_id: String,
    source_id: String,
    node_id: String,
    title: String,
    x: f64,
    y: f64,
}

fn copy_side_node(text: String, edit: &SideNodeCopy) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, source_index) =
        story_node_indices(&story, &edit.chapter_id, &edit.source_id)?;
    validate_new_side_node(
        &story.chapters[chapter_index],
        &edit.node_id,
        &edit.title,
        edit.x,
        edit.y,
    )?;
    drop(story);

    let chapter = raw_chapter(&text, chapter_index)?;
    // Keep fields omitted from the catalog (images and extra metadata) in the copy.
    let mut fields: BTreeMap<String, &RawValue> =
        serde_json::from_str(chapter.nodes[source_index].get())
            .map_err(|error| error.to_string())?;
    let changed = [
        ("id", to_raw_value(&edit.node_id)),
        ("title", to_raw_value(&edit.title)),
        ("x", to_raw_value(&edit.x)),
        ("y", to_raw_value(&edit.y)),
        ("next", to_raw_value(&())),
    ];
    fields.remove("areaId");
    for (key, value) in &changed {
        fields.insert(
            (*key).into(),
            value.as_deref().map_err(|error| error.to_string())?,
        );
    }
    let value = serde_json::to_string(&fields).map_err(|error| error.to_string())?;
    append_side_node(text, chapter_index, &value)
}

#[derive(Clone, Copy)]
enum NodeDeletion {
    Side,
    Main,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StepDeletion {
    revision: String,
    chapter_id: String,
    node_id: String,
    step_index: usize,
}

fn delete_story_step(text: String, edit: &StepDeletion) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    drop(story);

    let steps = raw_story_steps(&text, chapter_index, node_index)?;
    let replacements = remove_story_array_item(&text, &steps, edit.step_index)?;
    patch_story_text(text, replacements).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct GuideImageDeletion {
    revision: String,
    chapter_id: String,
    node_id: String,
    image_index: usize,
}

fn delete_guide_image(text: String, edit: &GuideImageDeletion) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    drop(story);

    let images = raw_guide_images(&text, chapter_index, node_index)?;
    let replacements = remove_story_array_item(&text, &images, edit.image_index)?;
    patch_story_text(text, replacements).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MapDeletion {
    revision: String,
    chapter_id: String,
    map_id: String,
}

fn delete_story_map(text: String, edit: &MapDeletion) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, map_index) = story_map_indices(&story, &edit.chapter_id, &edit.map_id)?;
    let chapter = &story.chapters[chapter_index];
    if chapter.maps.len() < 2 {
        return Err("Keep at least one map in this chapter.".into());
    }
    if chapter.nodes.iter().any(|node| node.map_id == edit.map_id) {
        return Err("This map is still used by a node in this chapter.".into());
    }
    drop(story);
    let raw = raw_chapter(&text, chapter_index)?;
    let replacements = remove_story_array_item(&text, &raw.maps, map_index)?;
    patch_story_text(text, replacements).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChapterDeletion {
    revision: String,
    chapter_id: String,
}

fn delete_story_chapter(text: String, edit: &ChapterDeletion) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    if story.chapters.len() < 2 {
        return Err("Keep at least one story chapter.".into());
    }
    let index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    drop(story);
    let chapters = raw_chapters(&text)?;
    let replacements = remove_story_array_item(&text, &chapters, index)?;
    patch_story_text(text, replacements).map(Some)
}

fn delete_story_node(
    text: String,
    edit: &RouteNodeEdit,
    kind: NodeDeletion,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let chapter = &story.chapters[chapter_index];
    let route_index = chapter.flow_order.iter().position(|id| id == &edit.node_id);
    match (kind, route_index) {
        (NodeDeletion::Side, Some(_)) => return Err("Only side nodes can be deleted here.".into()),
        (NodeDeletion::Main, None) => {
            return Err("Choose a node on this chapter's main route.".into());
        }
        (NodeDeletion::Main, Some(_)) if chapter.flow_order.len() == 1 => {
            return Err("Keep at least one node on the main route.".into());
        }
        _ => {}
    }

    let next = chapter.nodes[node_index].next.as_deref();
    let raw = raw_chapter(&text, chapter_index)?;
    let mut replacements = remove_story_array_item(&text, &raw.nodes, node_index)?;
    if let Some(index) = route_index {
        let order: Vec<&RawValue> =
            serde_json::from_str(raw.flow_order.get()).map_err(|error| error.to_string())?;
        replacements.extend(remove_story_array_item(&text, &order, index)?);
    }
    for (index, node) in chapter.nodes.iter().enumerate() {
        // In a validated main route, only the previous stop can point to the deleted node.
        if node.next.as_deref() == Some(edit.node_id.as_str()) {
            let successor = next.filter(|id| *id != node.id);
            replacements.push(successor_replacement(&text, raw.nodes[index], successor)?);
        }
    }
    patch_story_text(text, replacements).map(Some)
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

pub fn register(
    host: &HostChannel,
    profile: &Path,
    resources: &Path,
    dialog: Arc<Mutex<()>>,
) -> StoryLocation {
    let location = StoryLocation {
        state: Arc::default(),
        host: host.clone(),
    };
    let position = location.state.clone();
    bind(host, "storyGuide.position", move |_| {
        Ok(position
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .snapshot())
    });
    let path = profile.join(USER_LIBRARY);
    let bundled = resources.join(BUNDLED_LIBRARY);
    let writer = Arc::new(Mutex::new(()));
    let current = location.clone();
    register_reader(
        host,
        path.clone(),
        bundled.clone(),
        writer.clone(),
        move |library| current.set_library(library),
    );
    let target = path.clone();
    let current = location.clone();
    let import_writer = writer.clone();
    let import_dialog = dialog.clone();
    bind(host, "storyGuide.import", move |_| {
        let selected = {
            let _lock = import_dialog.lock().map_err(|error| error.to_string())?;
            rfd::FileDialog::new()
                .add_filter("SuperPoE Story Guide", &["json", "spoe-story"])
                .pick_file()
        };
        let Some(source) = selected else {
            return Ok(Value::Null);
        };
        let text = library::read_text(&source, MAX_BYTES)?;
        let story = StoryLibrary::parse(&text)?;
        let catalog = story.catalog(revision(&text))?;
        let _guard = import_writer.lock().map_err(|error| error.to_string())?;
        library::write_atomic(&target, text.as_bytes()).map_err(|error| error.to_string())?;
        current.set_library(&story);
        Ok(catalog)
    });
    let image_dialog = dialog.clone();
    bind(host, "storyGuide.pickImage", move |_| {
        let selected = {
            let _guard = image_dialog.lock().map_err(|error| error.to_string())?;
            rfd::FileDialog::new()
                .add_filter(
                    "Raster images",
                    &["png", "jpg", "jpeg", "webp", "gif", "avif"],
                )
                .pick_file()
        };
        match selected {
            Some(source) => read_story_image(&source).map(Value::String),
            None => Ok(Value::Null),
        }
    });
    let export_user = path.clone();
    let export_bundled = bundled.clone();
    let export_writer = writer.clone();
    bind(host, "storyGuide.export", move |args| {
        let expected = required_string(&args, "revision", 64)?;
        let selected = {
            let _dialog = dialog.lock().map_err(|error| error.to_string())?;
            rfd::FileDialog::new()
                .add_filter("SuperPoE Story Guide Library", &["json"])
                .set_file_name("library.json")
                .save_file()
        };
        let Some(destination) = selected else {
            return Ok(Value::Bool(false));
        };
        if !destination
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
        {
            return Err("Save the story library with the .json extension.".into());
        }
        let _guard = export_writer.lock().map_err(|error| error.to_string())?;
        check_export_destination(&destination, &export_user, &export_bundled)?;
        let text = read_library_text(&export_user, &export_bundled)?;
        let exported = export_library(text, expected)?;
        library::write_atomic(&destination, exported.as_bytes())
            .map_err(|error| error.to_string())?;
        Ok(Value::Bool(true))
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let position_writer = writer.clone();
    bind(host, "storyGuide.saveNodePosition", move |args| {
        let edit: PositionEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &position_writer,
            &edit.revision,
            |text| edit_position(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let order_writer = writer.clone();
    bind(host, "storyGuide.saveRouteOrder", move |args| {
        let edit: RouteOrderEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &order_writer, &edit.revision, |text| {
            edit_route_order(text, &edit)
        })
    });
    for (command, change) in [
        ("storyGuide.addRouteNode", RouteMembership::Add),
        ("storyGuide.removeRouteNode", RouteMembership::Remove),
    ] {
        let target = path.clone();
        let fallback = bundled.clone();
        let writer = writer.clone();
        bind(host, command, move |args| {
            let edit: RouteNodeEdit =
                serde_json::from_value(args).map_err(|error| error.to_string())?;
            persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
                edit_route_membership(text, &edit, change)
            })
        });
    }
    let target = path.clone();
    let fallback = bundled.clone();
    let successor_writer = writer.clone();
    bind(host, "storyGuide.saveSideSuccessor", move |args| {
        let edit: SideSuccessorEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &successor_writer,
            &edit.revision,
            |text| edit_side_successor(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let description_writer = writer.clone();
    bind(host, "storyGuide.saveNodeDescription", move |args| {
        let edit: NodeDescriptionEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &description_writer,
            &edit.revision,
            |text| {
                edit_node_text(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeText::Description(&edit.description),
                )
            },
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let title_writer = writer.clone();
    bind(host, "storyGuide.saveNodeTitle", move |args| {
        let edit: NodeTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &title_writer, &edit.revision, |text| {
            edit_node_text(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeText::Title(&edit.title),
            )
        })
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let hint_writer = writer.clone();
    bind(host, "storyGuide.saveNodeHint", move |args| {
        let edit: NodeHintEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &hint_writer, &edit.revision, |text| {
            edit_node_text(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeText::Hint(&edit.hint),
            )
        })
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let rewards_writer = writer.clone();
    bind(host, "storyGuide.saveNodeRewards", move |args| {
        let edit: NodeRewardsEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &rewards_writer,
            &edit.revision,
            |text| {
                edit_node_text(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeText::Rewards(&edit.rewards),
                )
            },
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let season_reward_writer = writer.clone();
    bind(host, "storyGuide.saveNodeSeasonReward", move |args| {
        let edit: NodeSeasonRewardEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &season_reward_writer,
            &edit.revision,
            |text| {
                edit_node_text(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeText::SeasonReward(&edit.season_reward),
                )
            },
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let badge_writer = writer.clone();
    bind(host, "storyGuide.saveNodeBadgeText", move |args| {
        let edit: NodeBadgeTextEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &badge_writer, &edit.revision, |text| {
            edit_node_text(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeText::BadgeText(&edit.badge_text),
            )
        })
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let names_writer = writer.clone();
    bind(host, "storyGuide.saveNodeNames", move |args| {
        let edit: NodeNamesEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &names_writer, &edit.revision, |text| {
            edit_node_names(text, &edit)
        })
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let current = location.clone();
    let area_writer = writer.clone();
    bind(host, "storyGuide.saveNodeAreaId", move |args| {
        let edit: NodeAreaIdEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit_with_location(
            &target,
            &fallback,
            &area_writer,
            &edit.revision,
            Some(&current),
            |text| {
                edit_node_text(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeText::AreaId(&edit.area_id),
                )
            },
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let map_writer = writer.clone();
    bind(host, "storyGuide.saveNodeMap", move |args| {
        let edit: NodeMapEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &map_writer, &edit.revision, |text| {
            edit_node_text(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeText::MapId(&edit.map_id),
            )
        })
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let chapter_title_writer = writer.clone();
    bind(host, "storyGuide.saveChapterTitle", move |args| {
        let edit: ChapterTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &chapter_title_writer,
            &edit.revision,
            |text| edit_chapter_title(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let map_title_writer = writer.clone();
    bind(host, "storyGuide.saveMapTitle", move |args| {
        let edit: MapTitleEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &map_title_writer,
            &edit.revision,
            |text| edit_map_title(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let map_image_writer = writer.clone();
    bind(host, "storyGuide.saveMapImage", move |args| {
        let edit: MapImageEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &map_image_writer,
            &edit.revision,
            |text| edit_map_image(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let cover_writer = writer.clone();
    bind(host, "storyGuide.saveNodeCover", move |args| {
        let edit: NodeCoverEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &cover_writer, &edit.revision, |text| {
            edit_node_text(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeText::CoverImage(edit.image.as_deref()),
            )
        })
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let step_image_writer = writer.clone();
    bind(host, "storyGuide.saveStepImage", move |args| {
        let edit: StepImageEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &step_image_writer,
            &edit.revision,
            |text| edit_step_image(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let step_title_writer = writer.clone();
    bind(host, "storyGuide.saveStepTitle", move |args| {
        let edit: StepTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &step_title_writer,
            &edit.revision,
            |text| edit_step_title(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let step_body_writer = writer.clone();
    bind(host, "storyGuide.saveStepBody", move |args| {
        let edit: StepBodyEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &step_body_writer,
            &edit.revision,
            |text| edit_step_body(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let step_add_writer = writer.clone();
    bind(host, "storyGuide.addStep", move |args| {
        let edit: StepAddition = serde_json::from_value(args).map_err(|error| error.to_string())?;
        let revision = edit.revision.clone();
        persist_edit(&target, &fallback, &step_add_writer, &revision, |text| {
            add_story_step(text, edit)
        })
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let step_delete_writer = writer.clone();
    bind(host, "storyGuide.deleteStep", move |args| {
        let edit: StepDeletion = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &step_delete_writer,
            &edit.revision,
            |text| delete_story_step(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let guide_image_writer = writer.clone();
    bind(host, "storyGuide.replaceGuideImage", move |args| {
        let edit: GuideImageReplacement =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &guide_image_writer,
            &edit.revision,
            |text| replace_guide_image(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let guide_caption_writer = writer.clone();
    bind(host, "storyGuide.saveGuideImageCaption", move |args| {
        let edit: GuideImageCaptionEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &guide_caption_writer,
            &edit.revision,
            |text| edit_guide_image_caption(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let guide_add_writer = writer.clone();
    bind(host, "storyGuide.addGuideImage", move |args| {
        let edit: GuideImageAddition =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        let mut index = 0;
        let revision = persist_edit(
            &target,
            &fallback,
            &guide_add_writer,
            &edit.revision,
            |text| {
                let (updated, added_index) = add_guide_image(text, &edit)?;
                index = added_index;
                Ok(Some(updated))
            },
        )?;
        Ok(json!({"revision": revision, "imageIndex": index}))
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let guide_delete_writer = writer.clone();
    bind(host, "storyGuide.deleteGuideImage", move |args| {
        let edit: GuideImageDeletion =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &guide_delete_writer,
            &edit.revision,
            |text| delete_guide_image(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let add_map_writer = writer.clone();
    bind(host, "storyGuide.addMap", move |args| {
        let edit: MapAddition = serde_json::from_value(args).map_err(|error| error.to_string())?;
        let mut new_id = None;
        let version = persist_edit(
            &target,
            &fallback,
            &add_map_writer,
            &edit.revision,
            |text| {
                let (updated, id) = add_story_map(text, &edit)?;
                new_id = Some(id);
                Ok(Some(updated))
            },
        )?;
        Ok(json!({"revision": version, "map": {"id": new_id, "title": edit.title}}))
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let add_chapter_writer = writer.clone();
    bind(host, "storyGuide.addChapter", move |args| {
        let edit: ChapterAddition =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        let mut added = None;
        let version = persist_edit(
            &target,
            &fallback,
            &add_chapter_writer,
            &edit.revision,
            |text| {
                let (updated, chapter) = add_story_chapter(text, &edit)?;
                added = Some(chapter);
                Ok(Some(updated))
            },
        )?;
        Ok(json!({"revision": version, "chapter": added}))
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let delete_chapter_writer = writer.clone();
    let current = location.clone();
    bind(host, "storyGuide.deleteChapter", move |args| {
        let edit: ChapterDeletion =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit_with_location(
            &target,
            &fallback,
            &delete_chapter_writer,
            &edit.revision,
            Some(&current),
            |text| delete_story_chapter(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let delete_map_writer = writer.clone();
    bind(host, "storyGuide.deleteMap", move |args| {
        let edit: MapDeletion = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &delete_map_writer,
            &edit.revision,
            |text| delete_story_map(text, &edit),
        )
    });
    let target = path.clone();
    let fallback = bundled.clone();
    let addition_writer = writer.clone();
    bind(host, "storyGuide.addSideNode", move |args| {
        let edit: SideNodeAddition =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &target,
            &fallback,
            &addition_writer,
            &edit.revision,
            |text| add_side_node(text, &edit),
        )
    });
    for (command, kind) in [
        ("storyGuide.deleteSideNode", NodeDeletion::Side),
        ("storyGuide.deleteMainRouteNode", NodeDeletion::Main),
    ] {
        let target = path.clone();
        let fallback = bundled.clone();
        let current = location.clone();
        let writer = writer.clone();
        bind(host, command, move |args| {
            let edit: RouteNodeEdit =
                serde_json::from_value(args).map_err(|error| error.to_string())?;
            persist_edit_with_location(
                &target,
                &fallback,
                &writer,
                &edit.revision,
                Some(&current),
                |text| delete_story_node(text, &edit, kind),
            )
        });
    }
    let target = path.clone();
    let fallback = bundled.clone();
    bind(host, "storyGuide.copySideNode", move |args| {
        let edit: SideNodeCopy = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            copy_side_node(text, &edit)
        })
    });
    location
}

#[cfg(test)]
mod tests {
    use super::*;

    const LEGACY_LIBRARY: &str = concat!(
        "\u{feff}",
        r#"{
            "format":"superpoe-story-guide-package","schemaVersion":1,"contentVersion":"fixture","exportedAt":"then",
            "chapters":[{"id":"one","title":"One","flowOrder":["only"],
            "maps":[{"id":"path","title":"Path","image":"data:image/png;base64,AAAA"}],
            "nodes":[{"id":"only","mapId":"path","title":"Only","description":"test","x": 1e0,"y": 2.00,"next":null,
            "metadata":{"x":2,"value":987654321098765432109876543210}}]}]}
        "#
    );

    #[test]
    fn guide_image_caption_edit_updates_only_the_selected_optional_token() {
        let url = "data:image/png;base64,AAAA";
        let old_items = format!(
            r#"{{"url":"{url}","caption":"Arch"}},{{"url":"{url}","caption" : "Arch","extra":{{"caption":"Arch","value":1e0}}}},{{"url":"{url}"}},{{"url":"{url}","caption":null}}"#
        );
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            &format!(r#""description":"test","images":[{old_items}]"#),
            1,
        );
        let mut edit = GuideImageCaptionEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            image_index: 1,
            caption: "Arch".into(),
        };
        assert_eq!(
            edit_guide_image_caption(original.clone(), &edit).unwrap(),
            None
        );
        edit.caption = "石门 \"exit\"\nTake the ledge.".into();
        let value = serde_json::to_string(&edit.caption).unwrap();
        let updated = edit_guide_image_caption(original.clone(), &edit)
            .unwrap()
            .unwrap();
        assert_eq!(
            updated,
            original.replacen(
                r#""caption" : "Arch""#,
                &format!(r#""caption" : {value}"#),
                1
            )
        );
        assert!(edit_guide_image_caption(updated.clone(), &edit).is_err());

        edit.revision = revision(&updated);
        edit.caption.clear();
        let cleared = edit_guide_image_caption(updated.clone(), &edit)
            .unwrap()
            .unwrap();
        assert_eq!(
            cleared,
            updated.replacen(&format!(r#""caption" : {value}"#), r#""caption" : """#, 1)
        );

        edit.revision = revision(&original);
        edit.image_index = 2;
        assert_eq!(
            edit_guide_image_caption(original.clone(), &edit).unwrap(),
            None
        );
        edit.caption = "New caption".into();
        let added = edit_guide_image_caption(original.clone(), &edit)
            .unwrap()
            .unwrap();
        assert_eq!(
            added,
            original.replacen(
                &format!(r#"{{"url":"{url}"}}"#),
                &format!(r#"{{"url":"{url}", "caption":"New caption"}}"#),
                1
            )
        );
        edit.image_index = 3;
        let filled = edit_guide_image_caption(original.clone(), &edit)
            .unwrap()
            .unwrap();
        assert_eq!(
            filled,
            original.replacen(r#""caption":null"#, r#""caption":"New caption""#, 1)
        );
    }

    #[test]
    fn guide_image_deletion_removes_only_the_selected_entry_and_its_separator() {
        let first = r#"{"caption":"Arch","url":"data:image/png;base64,AAAA","extra":1e0}"#;
        let second = r#"{"caption":"Arch","url":"data:image/png;base64,BBBB"}"#;
        let third = r#"{"url":"data:image/png;base64,AAAA","extra":2.00}"#;
        let with_images = |items: &str| {
            LEGACY_LIBRARY.replacen(
                r#""description":"test""#,
                &format!(r#""description":"test","images":[{items}]"#),
                1,
            )
        };
        let original = with_images(&format!("{first}, {second} , {third}"));
        let mut edit = GuideImageDeletion {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            image_index: 0,
        };
        for (index, remaining) in [
            (0, format!(" {second} , {third}")),
            (1, format!("{first},   {third}")),
            (2, format!("{first}, {second}  ")),
        ] {
            edit.image_index = index;
            let patched = delete_guide_image(original.clone(), &edit)
                .unwrap()
                .unwrap();
            assert_eq!(patched, with_images(&remaining));
            assert!(delete_guide_image(patched, &edit).is_err());
        }

        let single = with_images(&format!(" {first} "));
        edit.revision = revision(&single);
        edit.image_index = 0;
        let empty = delete_guide_image(single, &edit).unwrap().unwrap();
        assert_eq!(empty, with_images("  "));
        edit.revision = revision(&empty);
        assert!(delete_guide_image(empty, &edit).is_err());
        edit.revision = revision(LEGACY_LIBRARY);
        assert!(delete_guide_image(LEGACY_LIBRARY.into(), &edit).is_err());
    }

    #[test]
    fn guide_image_addition_preserves_existing_tokens_and_creates_the_first_entry() {
        let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhmcAAAAASUVORK5CYII=";
        let entry = format!(r#"{{"url":"{image}"}}"#);
        let insert_at = |text: &str, index: usize, field: &str| {
            format!("{}{field}{}", &text[..index], &text[index..])
        };
        let node_end = token_range(
            LEGACY_LIBRARY,
            raw_chapter(LEGACY_LIBRARY, 0).unwrap().nodes[0],
        )
        .end - 1;
        let with_images =
            |array: &str| insert_at(LEGACY_LIBRARY, node_end, &format!(r#", "images":{array}"#));
        let prior = r#"{"caption":"Keep","url":"data:image/png;base64,AAAA","extra":1e0},{"url":"data:image/png;base64,BBBB"}"#;
        let mut edit = GuideImageAddition {
            revision: String::new(),
            chapter_id: "one".into(),
            node_id: "only".into(),
            image: image.into(),
        };
        for (original, expected, index) in [
            (
                with_images(&format!("[ {prior} \n ]")),
                with_images(&format!("[ {prior},{entry} \n ]")),
                2,
            ),
            (
                with_images("[ \n ]"),
                with_images(&format!("[{entry} \n ]")),
                0,
            ),
            (
                LEGACY_LIBRARY.to_owned(),
                with_images(&format!("[{entry}]")),
                0,
            ),
        ] {
            edit.revision = revision(&original);
            let (patched, added_index) = add_guide_image(original, &edit).unwrap();
            assert_eq!(patched, expected);
            assert_eq!(added_index, index);
            assert!(add_guide_image(patched.clone(), &edit).is_err());
            let story = StoryLibrary::parse(&patched).unwrap();
            let node = json!(story.chapters[0].nodes[0]);
            assert_eq!(node["guideImages"][index], json!({"hasImage": true}));
            assert!(node.get("images").is_none());
        }
    }

    #[test]
    fn guide_image_replacement_changes_only_the_selected_url_token() {
        let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhmcAAAAASUVORK5CYII=";
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","images":[{"caption":"Arch","url":"data:image/png;base64,AAAA"},{"caption":"Arch","url" : "data:image/png;base64,AAAA","metadata":{"url":"data:image/png;base64,AAAA","z":1e0}}]"#,
            1,
        );
        let mut edit = GuideImageReplacement {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            image_index: 1,
            image: image.into(),
        };
        let patched = replace_guide_image(original, &edit).unwrap().unwrap();
        let expected = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            &format!(r#""description":"test","images":[{{"caption":"Arch","url":"data:image/png;base64,AAAA"}},{{"caption":"Arch","url" : "{image}","metadata":{{"url":"data:image/png;base64,AAAA","z":1e0}}}}]"#),
            1,
        );
        assert_eq!(patched, expected);
        assert!(replace_guide_image(patched.clone(), &edit).is_err());
        let story = StoryLibrary::parse(&patched).unwrap();
        let entries = json!(story.chapters[0].nodes[0].images);
        assert_eq!(
            entries,
            json!([{"caption": "Arch", "hasImage": true}, {"caption": "Arch", "hasImage": true}])
        );

        edit.revision = revision(&patched);
        assert_eq!(replace_guide_image(patched.clone(), &edit).unwrap(), None);
        edit.image_index = 2;
        assert!(replace_guide_image(patched.clone(), &edit).is_err());
        edit.image_index = 1;
        edit.image.clear();
        assert!(replace_guide_image(patched, &edit).is_err());
    }

    #[test]
    fn step_deletion_removes_only_the_selected_object_and_its_separator() {
        let first = r#"{"title":"Repeat","body":"First","extra":1e0}"#;
        let second = r#"{"title":"Repeat","body":"Second","image":"data:image/png;base64,AAAA"}"#;
        let third = r#"{"title":"Finish","body":"Third","extra":{"body":"Second","weight":2.00}}"#;
        let with_steps = |items: &str| {
            LEGACY_LIBRARY.replacen(
                r#""description":"test""#,
                &format!(r#""description":"test","steps":[{items}]"#),
                1,
            )
        };
        let original = with_steps(&format!("{first}, {second} , {third}"));
        let mut edit = StepDeletion {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            step_index: 0,
        };
        for (index, remaining) in [
            (0, format!(" {second} , {third}")),
            (1, format!("{first},   {third}")),
            (2, format!("{first}, {second}  ")),
        ] {
            edit.step_index = index;
            let patched = delete_story_step(original.clone(), &edit).unwrap().unwrap();
            assert_eq!(patched, with_steps(&remaining));
            assert!(delete_story_step(patched, &edit).is_err());
        }

        let single = with_steps(&format!(" {first} "));
        edit.revision = revision(&single);
        edit.step_index = 0;
        let empty = delete_story_step(single, &edit).unwrap().unwrap();
        assert_eq!(empty, with_steps("  "));
        edit.revision = revision(&empty);
        assert!(delete_story_step(empty, &edit).is_err());
        edit.revision = revision(LEGACY_LIBRARY);
        assert!(delete_story_step(LEGACY_LIBRARY.into(), &edit).is_err());
    }

    #[test]
    fn step_addition_appends_one_entry_and_handles_empty_and_missing_lists() {
        let title = "检查石门";
        let body = "Look for \"the arch\".\n向前走。";
        let entry = json!({"title": title, "body": body});
        let new_step = format!(r#"{{"title":{},"body":{}}}"#, entry["title"], entry["body"]);
        let node_end = token_range(
            LEGACY_LIBRARY,
            raw_chapter(LEGACY_LIBRARY, 0).unwrap().nodes[0],
        )
        .end - 1;
        let with_steps = |list: &str| {
            format!(
                r#"{}, "steps":{list}{}"#,
                &LEGACY_LIBRARY[..node_end],
                &LEGACY_LIBRARY[node_end..]
            )
        };
        let prior = r#"{"title":"Repeat","body":"Entrance","extra":1e0},{"title":"Repeat","image":"data:image/png;base64,AAAA"}"#;
        let edit = |text: &str| StepAddition {
            revision: revision(text),
            chapter_id: "one".into(),
            node_id: "only".into(),
            title: title.into(),
            body: body.into(),
        };
        for (original, expected, count) in [
            (
                with_steps(&format!("[ {prior} \n ]")),
                with_steps(&format!("[ {prior},{new_step} \n ]")),
                3,
            ),
            (
                with_steps("[ \n ]"),
                with_steps(&format!("[{new_step} \n ]")),
                1,
            ),
            (
                LEGACY_LIBRARY.to_owned(),
                with_steps(&format!("[{new_step}]")),
                1,
            ),
        ] {
            let updated = add_story_step(original.clone(), edit(&original))
                .unwrap()
                .unwrap();
            assert_eq!(updated, expected);
            let story = StoryLibrary::parse(&updated).unwrap();
            let steps = &story.chapters[0].nodes[0].steps;
            assert_eq!(steps.len(), count);
            assert_eq!(json!(steps.last().unwrap()), entry);
            assert!(add_story_step(updated, edit(&original)).is_err());
        }
    }

    #[test]
    fn step_body_edit_preserves_other_tokens_and_handles_missing_and_null_bodies() {
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","steps":[{"title":"Repeat","body":"Follow the path"},{"title":"Repeat","body" : "Follow the path","image":"data:image/png;base64,AAAA","extra":{"body":"Follow the path","value":1e0}},{"title":"Unwritten"},{"title":"Legacy","body":null}]"#,
            1,
        );
        let mut edit = StepBodyEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            step_index: 1,
            body: "Follow the path".into(),
        };
        assert_eq!(edit_step_body(original.clone(), &edit).unwrap(), None);
        edit.body = "Look for \"the arch\".\n沿石门前进。".into();
        let encoded = serde_json::to_string(&edit.body).unwrap();
        let updated = edit_step_body(original.clone(), &edit).unwrap().unwrap();
        let token = format!(r#""body" : {encoded}"#);
        assert_eq!(
            updated,
            original.replacen(r#""body" : "Follow the path""#, &token, 1)
        );
        assert!(edit_step_body(updated.clone(), &edit).is_err());

        edit.revision = revision(&updated);
        edit.body.clear();
        let cleared = edit_step_body(updated.clone(), &edit).unwrap().unwrap();
        assert_eq!(cleared, updated.replacen(&token, r#""body" : """#, 1));

        edit.revision = revision(&original);
        edit.step_index = 2;
        assert_eq!(edit_step_body(original.clone(), &edit).unwrap(), None);
        edit.body = "New instructions".into();
        let inserted = edit_step_body(original.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            inserted,
            original.replacen(
                r#"{"title":"Unwritten"}"#,
                r#"{"title":"Unwritten", "body":"New instructions"}"#,
                1
            )
        );
        edit.step_index = 3;
        let filled = edit_step_body(original.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            filled,
            original.replacen(r#""body":null"#, r#""body":"New instructions""#, 1)
        );
        edit.step_index = 4;
        assert!(edit_step_body(original, &edit).is_err());
    }

    #[test]
    fn step_title_edit_targets_the_selected_index_and_preserves_other_tokens() {
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","steps":[{"title":"Repeat","body":"First note"},{"title" : "Repeat","body":"Second note","image":"data:image/png;base64,AAAA","extra":{"title":"Repeat","value":1e0}}]"#,
            1,
        );
        let mut edit = StepTitleEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            step_index: 1,
            title: "Repeat".into(),
        };
        assert_eq!(edit_step_title(original.clone(), &edit).unwrap(), None);
        edit.title = "查找 \"石门\"".into();
        let expected_title = serde_json::to_string(&edit.title).unwrap();
        let patched = edit_step_title(original.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            patched,
            original.replacen(
                r#""title" : "Repeat""#,
                &format!(r#""title" : {expected_title}"#),
                1
            )
        );
        assert!(edit_step_title(patched.clone(), &edit).is_err());

        edit.revision = revision(&patched);
        edit.title.clear();
        let cleared = edit_step_title(patched.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            cleared,
            patched.replacen(
                &format!(r#""title" : {expected_title}"#),
                r#""title" : """#,
                1
            )
        );
        edit.revision = revision(&cleared);
        edit.step_index = 2;
        assert!(edit_step_title(cleared, &edit).is_err());
    }

    #[test]
    fn step_image_edit_targets_the_selected_index_and_preserves_optional_fields() {
        let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhmcAAAAASUVORK5CYII=";
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","steps":[{"title":"Repeat","image":"data:image/png;base64,AAAA"},{"title":"Repeat","image":"data:image/png;base64,BBBB","extra":{"image":"keep"}},{"title":"Finish","body":"End"}]"#,
            1,
        );
        let mut edit = StepImageEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            step_index: 1,
            image: image.into(),
        };
        let patched = edit_step_image(original.clone(), &edit).unwrap().unwrap();
        let image_field = format!(r#""image":"{image}""#);
        assert_eq!(
            patched,
            original.replacen(r#""image":"data:image/png;base64,BBBB""#, &image_field, 1)
        );
        assert!(edit_step_image(patched.clone(), &edit).is_err());
        let story = StoryLibrary::parse(&patched).unwrap();
        let step = json!(story.chapters[0].nodes[0].steps[1]);
        assert_eq!(step["hasImage"], true);
        assert!(step.get("image").is_none());

        edit.revision = revision(&patched);
        edit.image.clear();
        let cleared = edit_step_image(patched.clone(), &edit).unwrap().unwrap();
        assert_eq!(cleared, patched.replacen(&image_field, r#""image":"""#, 1));
        edit.revision = revision(&cleared);
        edit.step_index = 2;
        assert_eq!(edit_step_image(cleared.clone(), &edit).unwrap(), None);
        edit.image = image.into();
        let inserted = edit_step_image(cleared.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            inserted,
            cleared.replacen(
                r#""body":"End"}"#,
                &format!(r#""body":"End", {image_field}}}"#),
                1
            )
        );
        edit.step_index = 3;
        assert!(edit_step_image(cleared, &edit).is_err());
    }

    #[test]
    fn node_cover_edit_preserves_unrelated_tokens_and_handles_optional_values() {
        let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhmcAAAAASUVORK5CYII=";
        let edit = |text: &str, expected: &str, cover| {
            edit_node_text(
                text.into(),
                expected,
                "one",
                "only",
                NodeText::CoverImage(cover),
            )
        };
        let original = LEGACY_LIBRARY;
        let version = revision(original);
        assert_eq!(edit(original, &version, None).unwrap(), None);
        assert!(edit(original, &version, Some("https://example.com/map.png")).is_err());
        let inserted = edit(original, &version, Some(image)).unwrap().unwrap();
        let raw = raw_chapter(original, 0).unwrap().nodes[0];
        let end = token_range(original, raw).end - 1;
        let field = format!(r#""coverImage":"{image}""#);
        assert_eq!(
            inserted,
            format!("{}, {field}{}", &original[..end], &original[end..])
        );
        assert!(edit(&inserted, &version, None).is_err());

        let chapter = &StoryLibrary::parse(&inserted).unwrap().chapters[0];
        let summary = json!(chapter.nodes[0]);
        assert_eq!(summary["hasCoverImage"], true);
        assert!(summary.get("coverImage").is_none());
        let cleared = edit(&inserted, &revision(&inserted), None)
            .unwrap()
            .unwrap();
        assert_eq!(
            cleared,
            inserted.replacen(&field, r#""coverImage":null"#, 1)
        );
        assert_eq!(
            edit(&cleared, &revision(&cleared), Some(image)).unwrap(),
            Some(inserted)
        );
    }

    #[test]
    fn chapter_deletion_removes_only_one_raw_array_item_and_preserves_a_chapter() {
        let chapters = raw_chapters(LEGACY_LIBRARY).unwrap();
        let first = chapters[0].get();
        let second = first.replacen(r#""id":"one""#, r#""id":"two""#, 1);
        let original = LEGACY_LIBRARY.replacen(first, &format!("{first},{second}"), 1);
        let mut edit = ChapterDeletion {
            revision: revision(&original),
            chapter_id: "missing".into(),
        };
        assert_eq!(
            delete_story_chapter(original.clone(), &edit).unwrap_err(),
            "Story chapter not found"
        );

        for (id, remaining) in [("one", second.as_str()), ("two", first)] {
            edit.chapter_id = id.into();
            edit.revision = revision(&original);
            let updated = delete_story_chapter(original.clone(), &edit)
                .unwrap()
                .unwrap();
            assert_eq!(updated, LEGACY_LIBRARY.replacen(first, remaining, 1));
            StoryLibrary::parse(&updated).unwrap().validate().unwrap();
            assert!(delete_story_chapter(updated.clone(), &edit).is_err());
            edit.chapter_id = if id == "one" { "two" } else { "one" }.into();
            edit.revision = revision(&updated);
            assert_eq!(
                delete_story_chapter(updated, &edit).unwrap_err(),
                "Keep at least one story chapter."
            );
        }
    }

    #[test]
    fn chapter_addition_appends_one_seeded_chapter_without_reserializing_the_library() {
        let original = LEGACY_LIBRARY.replacen(r#""id":"one""#, r#""id":"chapter_1""#, 1);
        let mut edit = ChapterAddition {
            revision: revision(&original),
            source_chapter_id: "chapter_1".into(),
            title: "New chapter".into(),
            map_title: "New map".into(),
            node_title: "Start".into(),
        };
        let (updated, added) = add_story_chapter(original.clone(), &edit).unwrap();
        let expected = concat!(
            r#",{"id":"chapter_2","title":"New chapter","flowOrder":["node_1"],"maps":[{"id":"map_1","title":"New map","image":"data:image/png;base64,AAAA"}],"nodes":["#,
            r#"{"id":"node_1","mapId":"map_1","title":"Start","description":"","x":50.0,"y":50.0,"next":null}]}"#,
        );
        let chapters = raw_chapters(&original).unwrap();
        let end = token_range(&original, chapters[0]).end;
        assert_eq!(
            updated,
            format!("{}{expected}{}", &original[..end], &original[end..])
        );
        StoryLibrary::parse(&updated).unwrap().validate().unwrap();
        assert_eq!(added.id, "chapter_2");
        assert!(added.nodes[0].area_id.is_none());
        assert!(json!(added)["maps"][0].get("image").is_none());
        assert!(add_story_chapter(updated, &edit).is_err());
        edit.source_chapter_id = "unknown".into();
        assert!(add_story_chapter(original.clone(), &edit).is_err());
        edit.source_chapter_id = "chapter_1".into();
        edit.title = " \t".into();
        assert!(add_story_chapter(original, &edit).is_err());
    }

    #[test]
    fn map_deletion_requires_an_unused_map_and_removes_only_its_token_and_separator() {
        let mut edit = MapDeletion {
            revision: revision(LEGACY_LIBRARY),
            chapter_id: "one".into(),
            map_id: "path".into(),
        };
        assert_eq!(
            delete_story_map(LEGACY_LIBRARY.into(), &edit).unwrap_err(),
            "Keep at least one map in this chapter."
        );

        let map = r#"{"id":"spare","title":"Unused","image":"data:image/png;base64,AAAA","extra":{"n":2.00}}"#;
        for original in [
            LEGACY_LIBRARY.replacen(r#""maps":["#, &format!(r#""maps":[{map},"#), 1),
            LEGACY_LIBRARY.replacen(r#"AAAA"}],"#, &format!(r#"AAAA"}},{map}],"#), 1),
        ] {
            edit.revision = revision(&original);
            edit.map_id = "path".into();
            assert_eq!(
                delete_story_map(original.clone(), &edit).unwrap_err(),
                "This map is still used by a node in this chapter."
            );
            edit.map_id = "spare".into();
            let updated = delete_story_map(original, &edit).unwrap().unwrap();
            assert_eq!(updated, LEGACY_LIBRARY);
            assert!(delete_story_map(updated.clone(), &edit).is_err());
            edit.revision = revision(&updated);
            assert!(delete_story_map(updated, &edit).is_err());
        }
    }

    #[test]
    fn map_addition_appends_once_with_a_free_id_and_keeps_node_membership() {
        let original = LEGACY_LIBRARY.replace(r#""path""#, r#""map_1""#);
        let image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhmcAAAAASUVORK5CYII=";
        let mut edit = MapAddition {
            revision: revision(&original),
            chapter_id: "one".into(),
            title: "New map".into(),
            image: image.into(),
        };
        let (updated, id) = add_story_map(original.clone(), &edit).unwrap();
        assert_eq!(id, "map_2");
        assert_eq!(
            updated,
            original.replacen(
                r#"AAAA"}],"#,
                &format!(r#"AAAA"}},{{"id":"map_2","title":"New map","image":"{image}"}}],"#),
                1,
            )
        );
        StoryLibrary::parse(&updated).unwrap().validate().unwrap();
        assert!(add_story_map(updated, &edit).is_err());
        edit.title = " \t".into();
        assert!(add_story_map(original.clone(), &edit).is_err());
        edit.title = "New map".into();
        edit.image = "data:image/png;base64,AAAA".into();
        assert!(add_story_map(original, &edit).is_err());
    }

    #[test]
    fn map_image_edit_embeds_original_bytes_and_only_changes_the_target_image() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("map.png");
        let mut png = Vec::new();
        let mut encoder = png::Encoder::new(&mut png, 1, 1);
        encoder.set_color(png::ColorType::Rgb);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(&[64, 128, 192])
            .unwrap();
        std::fs::write(&path, &png).unwrap();
        let image = read_story_image(&path).unwrap();
        assert_eq!(
            image,
            format!("data:image/png;base64,{}", STANDARD.encode(&png))
        );

        let original = LEGACY_LIBRARY.replace(
            r#""title":"Path""#,
            r#""title":"Path","extra":{"image":"data:image/png;base64,AAAA"}"#,
        );
        let mut edit = MapImageEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            map_id: "path".into(),
            image: image.clone(),
        };
        let changed = edit_map_image(original.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            changed,
            original.replacen(
                r#"AAAA"}],"#,
                &format!(r#"{}"}}],"#, STANDARD.encode(&png)),
                1
            )
        );
        assert!(edit_map_image(changed.clone(), &edit).is_err());
        edit.revision = revision(&changed);
        assert_eq!(edit_map_image(changed.clone(), &edit).unwrap(), None);
        edit.image = image.replace("image/png", "image/jpeg");
        assert!(edit_map_image(changed.clone(), &edit).is_err());
        edit.map_id = "missing".into();
        assert!(edit_map_image(changed, &edit).is_err());

        std::fs::write(&path, b"Not an image, despite the suffix").unwrap();
        assert!(read_story_image(&path).is_err());
        File::create(&path)
            .unwrap()
            .set_len(MAX_IMAGE_BYTES as u64 + 1)
            .unwrap();
        assert_eq!(
            read_story_image(&path).unwrap_err(),
            "The image exceeds 16 MiB."
        );
    }

    #[test]
    fn chapter_title_edit_preserves_other_tokens_and_rejects_stale_edits() {
        let original = LEGACY_LIBRARY.replace(
            r#""id":"one","title":"One""#,
            r#""id":"one","title":"One","metadata":{"title":"One"}"#,
        );
        let mut edit = ChapterTitleEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            title: "One".into(),
        };
        assert_eq!(edit_chapter_title(original.clone(), &edit).unwrap(), None);
        edit.title = " \t\u{3000}".into();
        assert!(edit_chapter_title(original.clone(), &edit).is_err());
        edit.title = "山谷 \"序章\"".into();
        let changed = edit_chapter_title(original.clone(), &edit)
            .unwrap()
            .unwrap();
        assert_eq!(
            changed,
            original.replacen(r#""title":"One""#, r#""title":"山谷 \"序章\"""#, 1)
        );
        assert!(edit_chapter_title(changed, &edit).is_err());
        edit.chapter_id = "missing".into();
        assert!(edit_chapter_title(original, &edit).is_err());
    }

    #[test]
    fn map_title_edit_preserves_all_other_tokens_and_checks_revision_and_target() {
        let original = LEGACY_LIBRARY.replace(
            r#""title":"Path""#,
            r#""title":"Path", "metadata":{"title":"Path"}"#,
        );
        let mut edit = MapTitleEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            map_id: "path".into(),
            title: "Path".into(),
        };
        assert_eq!(edit_map_title(original.clone(), &edit).unwrap(), None);
        edit.title = " \t\u{3000}".into();
        assert!(edit_map_title(original.clone(), &edit).is_err());
        edit.title = "河谷 \"要道\"".into();
        let renamed = edit_map_title(original.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            renamed,
            original.replacen(r#""title":"Path""#, r#""title":"河谷 \"要道\"""#, 1)
        );
        StoryLibrary::parse(&renamed).unwrap().validate().unwrap();
        assert!(edit_map_title(renamed, &edit).is_err());
        edit.map_id = "missing".into();
        assert!(edit_map_title(original, &edit).is_err());
    }

    #[test]
    fn description_edit_preserves_other_library_bytes_and_rejects_stale_edits() {
        let original = LEGACY_LIBRARY;
        let mut edit = NodeDescriptionEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            description: "  Read \"the map\".\n沿河前进。  ".into(),
        };
        let apply = |text: &str, edit: &NodeDescriptionEdit| {
            edit_node_text(
                text.into(),
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeText::Description(&edit.description),
            )
        };
        let changed = apply(original, &edit).unwrap().unwrap();
        assert_eq!(
            changed,
            original.replacen(
                r#""description":"test""#,
                r#""description":"  Read \"the map\".\n沿河前进。  ""#,
                1
            )
        );
        StoryLibrary::parse(&changed).unwrap().validate().unwrap();
        assert!(apply(&changed, &edit).is_err());
        edit.revision = revision(&changed);
        assert_eq!(apply(&changed, &edit).unwrap(), None);
        edit.description.clear();
        let cleared = apply(&changed, &edit).unwrap().unwrap();
        assert_eq!(
            cleared,
            original.replacen(r#""description":"test""#, r#""description":"""#, 1)
        );
        edit.revision = revision(original);
        edit.node_id = "unknown".into();
        assert!(apply(original, &edit).is_err());
    }

    #[test]
    fn title_edit_preserves_realm_names_and_other_tokens_and_rejects_blank_titles() {
        let original = LEGACY_LIBRARY.replace(
            r#""title":"Only""#,
            r#""title":"Only","names":{"international":"English name","chinese":"国服名称"}"#,
        );
        let version = revision(&original);
        let rename = |text: &str, expected: &str, title: &str| {
            edit_node_text(text.into(), expected, "one", "only", NodeText::Title(title))
        };
        assert_eq!(rename(&original, &version, "Only").unwrap(), None);
        assert!(rename(&original, &version, " \t\u{3000}").is_err());
        let renamed = rename(&original, &version, "水晶 \"洞窟\"")
            .unwrap()
            .unwrap();
        assert_eq!(
            renamed,
            original.replace(r#""title":"Only""#, r#""title":"水晶 \"洞窟\"""#)
        );
        StoryLibrary::parse(&renamed).unwrap().validate().unwrap();
        assert!(rename(&renamed, &version, "Stale title").is_err());
    }

    #[test]
    fn hint_edit_replaces_or_adds_only_the_optional_hint() {
        let original = LEGACY_LIBRARY;
        let update = |text: &str, hint: &str| {
            edit_node_text(
                text.into(),
                &revision(text),
                "one",
                "only",
                NodeText::Hint(hint),
            )
        };
        let hint = "Follow the \"river\".\n沿河前进。";
        let added = update(original, hint).unwrap().unwrap();
        assert_eq!(
            added,
            original.replacen(
                "210}}]}",
                r#"210}, "hint":"Follow the \"river\".\n沿河前进。"}]}"#,
                1
            )
        );
        assert_eq!(update(&added, hint).unwrap(), None);
        let cleared = update(&added, "").unwrap().unwrap();
        assert_eq!(
            cleared,
            original.replacen("210}}]}", r#"210}, "hint":""}]}"#, 1)
        );
        assert_eq!(update(original, "").unwrap(), None);

        let null_hint = original.replacen(
            r#""description":"test""#,
            r#""description":"test","hint":null"#,
            1,
        );
        let replaced = update(&null_hint, "New hint").unwrap().unwrap();
        assert_eq!(
            replaced,
            null_hint.replacen(r#""hint":null"#, r#""hint":"New hint""#, 1)
        );
        StoryLibrary::parse(&replaced).unwrap().validate().unwrap();
    }

    #[test]
    fn rewards_edit_leaves_season_rewards_and_other_fields_intact() {
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","seasonReward":"Season reward","hint":"Route hint""#,
            1,
        );
        let update = |text: &str, rewards: &str| {
            edit_node_text(
                text.into(),
                &revision(text),
                "one",
                "only",
                NodeText::Rewards(rewards),
            )
        };
        assert_eq!(update(&original, "").unwrap(), None);
        let added = update(&original, "技能点").unwrap().unwrap();
        assert_eq!(
            added,
            original.replacen("}}]}", r#"}, "rewards":"技能点"}]}"#, 1)
        );
        let cleared = update(&added, "").unwrap().unwrap();
        assert_eq!(
            cleared,
            added.replacen(r#""rewards":"技能点""#, r#""rewards":"""#, 1)
        );
        StoryLibrary::parse(&cleared).unwrap().validate().unwrap();
    }

    #[test]
    fn season_reward_edit_adds_or_updates_only_the_season_reward() {
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","rewards":"Ordinary reward""#,
            1,
        );
        let update = |text: &str, reward: &str| {
            edit_node_text(
                text.into(),
                &revision(text),
                "one",
                "only",
                NodeText::SeasonReward(reward),
            )
        };
        assert_eq!(update(&original, "").unwrap(), None);
        let added = update(&original, "赛季宝箱").unwrap().unwrap();
        assert_eq!(
            added,
            original.replacen("}}]}", r#"}, "seasonReward":"赛季宝箱"}]}"#, 1)
        );
        let cleared = update(&added, "").unwrap().unwrap();
        assert_eq!(
            cleared,
            added.replacen(r#""seasonReward":"赛季宝箱""#, r#""seasonReward":"""#, 1)
        );
        let null_reward =
            added.replacen(r#""seasonReward":"赛季宝箱""#, r#""seasonReward":null"#, 1);
        assert_eq!(update(&null_reward, "赛季宝箱").unwrap().unwrap(), added);
    }

    #[test]
    fn badge_text_edit_preserves_badge_metadata_and_supports_unlabelled_nodes() {
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","badge":{"type":"skill","text": "Old", "extra":{"text": "Old","number":1e2}}"#,
            1,
        );
        let update = |text: &str, badge: &str| {
            edit_node_text(
                text.into(),
                &revision(text),
                "one",
                "only",
                NodeText::BadgeText(badge),
            )
        };
        assert_eq!(update(&original, "Old").unwrap(), None);
        let changed = update(&original, "水晶 \"路标\"").unwrap().unwrap();
        assert_eq!(
            changed,
            original.replacen(r#""text": "Old""#, r#""text": "水晶 \"路标\"""#, 1)
        );
        let cleared = update(&original, "").unwrap().unwrap();
        assert_eq!(
            cleared,
            original.replacen(r#""text": "Old""#, r#""text": """#, 1)
        );
        assert_eq!(update(LEGACY_LIBRARY, "").unwrap(), None);
        let added = update(LEGACY_LIBRARY, "New").unwrap().unwrap();
        assert_eq!(
            added,
            LEGACY_LIBRARY.replacen("}}]}", r#"}, "badge":{"text":"New"}}]}"#, 1)
        );
        let with_null = original.replacen(
            r#""badge":{"type":"skill","text": "Old", "extra":{"text": "Old","number":1e2}}"#,
            r#""badge":null"#,
            1,
        );
        assert_eq!(
            update(&with_null, "New").unwrap().unwrap(),
            with_null.replacen(r#""badge":null"#, r#""badge":{"text":"New"}"#, 1)
        );
    }

    #[test]
    fn realm_names_edit_preserves_untouched_names_and_metadata() {
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","names":{"international":"Old\u0020Name","chinese":"旧名称","extra":{"chinese":"旧名称","number":2e0}}"#,
            1,
        );
        let mut edit = NodeNamesEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "only".into(),
            names: Names {
                international: "Old Name".into(),
                chinese: String::new(),
            },
        };
        let changed = edit_node_names(original.clone(), &edit).unwrap().unwrap();
        assert_eq!(
            changed,
            original.replacen(r#""chinese":"旧名称""#, r#""chinese":"""#, 1)
        );
        assert!(edit_node_names(changed.clone(), &edit).is_err());
        edit.revision = revision(&changed);
        assert_eq!(edit_node_names(changed, &edit).unwrap(), None);

        edit.revision = revision(LEGACY_LIBRARY);
        let added = edit_node_names(LEGACY_LIBRARY.into(), &edit)
            .unwrap()
            .unwrap();
        assert_eq!(
            added,
            LEGACY_LIBRARY.replacen(
                "}}]}",
                r#"}, "names":{"international":"Old Name","chinese":""}}]}"#,
                1
            )
        );
        let with_null = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","names":null"#,
            1,
        );
        edit.revision = revision(&with_null);
        assert_eq!(
            edit_node_names(with_null.clone(), &edit).unwrap().unwrap(),
            with_null.replacen(
                r#""names":null"#,
                r#""names":{"international":"Old Name","chinese":""}"#,
                1
            )
        );
    }

    #[test]
    fn area_id_edit_normalizes_and_validates_only_the_selected_area_id() {
        let original = LEGACY_LIBRARY.replacen(
            r#""description":"test""#,
            r#""description":"test","areaId":"G1_2","extra":{"areaId":"G1_2"}"#,
            1,
        );
        let change = |source: &str, area: &str| {
            edit_node_text(
                source.into(),
                &revision(source),
                "one",
                "only",
                NodeText::AreaId(area),
            )
        };
        for invalid in ["1_area", "G1-2", "G1 2", "水晶"] {
            assert!(change(&original, invalid).is_err());
        }
        assert_eq!(change(&original, "  G1_2 ").unwrap(), None);
        let changed = change(&original, "  G1_3 ").unwrap().unwrap();
        assert_eq!(
            changed,
            original.replacen(r#""areaId":"G1_2""#, r#""areaId":"G1_3""#, 1)
        );
        let cleared = change(&original, " ").unwrap().unwrap();
        assert_eq!(
            cleared,
            original.replacen(r#""areaId":"G1_2""#, r#""areaId":"""#, 1)
        );
        StoryLibrary::parse(&cleared).unwrap().validate().unwrap();
        assert_eq!(change(LEGACY_LIBRARY, "").unwrap(), None);
        let added = change(LEGACY_LIBRARY, "G1_3").unwrap().unwrap();
        assert_eq!(
            added,
            LEGACY_LIBRARY.replacen("}}]}", r#"}, "areaId":"G1_3"}]}"#, 1)
        );
    }

    #[test]
    fn node_map_edit_keeps_coordinates_and_rejects_maps_from_other_chapters() {
        let original = LEGACY_LIBRARY
            .replacen(r#"AAAA"}],"#, r#"AAAA"},{"id":"deep path ","title":"Deep Path","image":"data:image/png;base64,AAAA"}],"#, 1)
            .replacen("}}]}]}", concat!("}}]},", r#"{"id":"two","title":"Two","flowOrder":["gate"],"maps":[{"id":"foreign","title":"Foreign","image":"data:image/png;base64,AAAA"}],"nodes":[{"id":"gate","mapId":"foreign","title":"Gate","description":"gate","x":1,"y":2,"next":null}]}]}"#), 1);
        let version = revision(&original);
        let move_node = |text: &str, expected: &str, map_id: &str| {
            edit_node_text(
                text.into(),
                expected,
                "one",
                "only",
                NodeText::MapId(map_id),
            )
        };
        assert_eq!(move_node(&original, &version, "path").unwrap(), None);
        for invalid in ["foreign", "", "deep path"] {
            assert_eq!(
                move_node(&original, &version, invalid).unwrap_err(),
                "Choose an existing map in this chapter."
            );
        }
        let changed = move_node(&original, &version, "deep path ")
            .unwrap()
            .unwrap();
        assert_eq!(
            changed,
            original.replacen(r#""mapId":"path""#, r#""mapId":"deep path ""#, 1)
        );
        StoryLibrary::parse(&changed).unwrap().validate().unwrap();
        assert!(move_node(&changed, &version, "path").is_err());
    }

    #[test]
    fn adding_a_side_node_appends_only_the_new_node() {
        let original = LEGACY_LIBRARY;
        let mut proposed = json!({"id":"node_1","mapId":"path","title":"Optional path","description":"","x":50,"y":50,"next":null});
        let mut edit = SideNodeAddition {
            revision: revision(original),
            chapter_id: "one".into(),
            node: serde_json::from_value(proposed.clone()).unwrap(),
        };
        let added = add_side_node(original.into(), &edit).unwrap().unwrap();
        assert_eq!(added, original.replacen("}}]}]}", r#"}},{"id":"node_1","mapId":"path","title":"Optional path","description":"","x":50.0,"y":50.0,"next":null}]}]}"#, 1));
        StoryLibrary::parse(&added).unwrap().validate().unwrap();
        assert!(add_side_node(added.clone(), &edit).is_err());
        edit.revision = revision(&added);
        assert!(add_side_node(added, &edit).is_err());
        edit.revision = revision(original);
        edit.node.map_id = "missing".into();
        assert!(add_side_node(original.into(), &edit).is_err());
        proposed["next"] = json!("only");
        assert!(serde_json::from_value::<NewStoryNode>(proposed).is_err());
    }

    #[test]
    fn position_edit_targets_the_exact_node_and_library_revision() {
        let original = LEGACY_LIBRARY;
        let mut edit = PositionEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            map_id: "path".into(),
            node_id: "only".into(),
            x: 1.0,
            y: 34.5,
        };
        let changed = edit_position(original.into(), &edit).unwrap().unwrap();
        assert_eq!(changed, original.replacen("\"y\": 2.00", "\"y\": 34.5", 1));
        assert!(edit_position(changed.clone(), &edit).is_err());
        edit.revision = revision(&changed);
        assert_eq!(edit_position(changed.clone(), &edit).unwrap(), None);
        edit.x = -0.01;
        assert!(edit_position(changed.clone(), &edit).is_err());
        edit.x = 3.0;
        edit.map_id = "another".into();
        assert!(edit_position(changed, &edit).is_err());
    }

    const ROUTE_LIBRARY: &str = r#"{"format":"superpoe-story-guide-library","schemaVersion":1,"contentVersion":"test","updatedAt":"then",
          "chapters":[{"id":"one","title":"One","flowOrder":["a", "b", "c"],
          "maps":[{"id":"m","title":"Map","image":"data:image/png;base64,AAAA"}],"nodes":[
            {"id":"a","mapId":"m","title":"A","description":"a","x":1,"y":2,"next":"b"},
            {"id":"b","mapId":"m","title":"B","description":"b","x":3,"y":4,"next":"c"},
            {"id":"c","mapId":"m","title":"C","description":"c","x":5,"y":6,"next":null},
            {"id":"side","mapId":"m","title":"Side","description":"side","x":7,"y":8,"next":"b","extra":987654321098765432109876543210},
            {"id":"other","mapId":"m","title":"Other","description":"keep","x":9,"y":10,"next":"side"}
          ]}]}"#;

    #[test]
    fn copying_a_node_appends_full_content_without_area_binding_or_successor() {
        let original = ROUTE_LIBRARY.replacen(
            r#""description":"a""#,
            r#""description":"a","areaId":"G1_2","names":{"international":"A","chinese":"甲"},"coverImage":"data:image/png;base64,AAAA","steps":[{"title":"Step","image":"data:image/png;base64,AAAA"}],"extra":{"areaId":"retained","number":987654321098765432109876543210}"#,
            1,
        );
        let mut edit = SideNodeCopy {
            revision: revision(&original),
            chapter_id: "one".into(),
            source_id: "a".into(),
            node_id: "node_1".into(),
            title: "A（副本）".into(),
            x: 3.0,
            y: 4.0,
        };
        let changed = copy_side_node(original.clone(), &edit).unwrap().unwrap();
        StoryLibrary::parse(&changed).unwrap().validate().unwrap();
        let raw = raw_chapter(&changed, 0).unwrap();
        let copied = raw.nodes.last().unwrap().get();
        let mut fields: BTreeMap<String, &RawValue> =
            serde_json::from_str(raw.nodes[0].get()).unwrap();
        for key in ["id", "title", "x", "y", "next", "areaId"] {
            fields.remove(key);
        }
        let mut copied_fields: BTreeMap<String, &RawValue> = serde_json::from_str(copied).unwrap();
        assert!(!copied_fields.contains_key("areaId"));
        for (key, expected) in [
            ("id", r#""node_1""#),
            ("title", r#""A（副本）""#),
            ("x", "3.0"),
            ("y", "4.0"),
            ("next", "null"),
        ] {
            assert_eq!(copied_fields.remove(key).unwrap().get(), expected);
        }
        assert_eq!(
            serde_json::to_string(&copied_fields).unwrap(),
            serde_json::to_string(&fields).unwrap()
        );
        let last_original = raw_chapter(&original, 0)
            .unwrap()
            .nodes
            .last()
            .unwrap()
            .get();
        assert_eq!(
            changed,
            original.replacen(last_original, &format!("{last_original},{copied}"), 1)
        );
        assert!(copy_side_node(changed.clone(), &edit).is_err());
        edit.revision = revision(&changed);
        assert!(copy_side_node(changed, &edit).is_err());
    }

    #[test]
    fn deleting_a_side_node_retargets_incoming_links_without_rewriting_the_route() {
        let original = ROUTE_LIBRARY;
        let mut edit = RouteNodeEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            node_id: "side".into(),
        };
        let changed = delete_story_node(original.into(), &edit, NodeDeletion::Side)
            .unwrap()
            .unwrap();
        let removed = r#"{"id":"side","mapId":"m","title":"Side","description":"side","x":7,"y":8,"next":"b","extra":987654321098765432109876543210},"#;
        assert_eq!(
            changed,
            original
                .replace(removed, "")
                .replace(r#""y":10,"next":"side""#, r#""y":10,"next":"b""#)
        );
        StoryLibrary::parse(&changed).unwrap().validate().unwrap();
        assert!(delete_story_node(changed.clone(), &edit, NodeDeletion::Side).is_err());
        edit.revision = revision(&changed);
        assert!(delete_story_node(changed, &edit, NodeDeletion::Side).is_err());
        edit.revision = revision(original);
        edit.node_id = "b".into();
        assert_eq!(
            delete_story_node(original.into(), &edit, NodeDeletion::Side).unwrap_err(),
            "Only side nodes can be deleted here."
        );
    }

    #[test]
    fn deleting_the_last_side_node_clears_a_link_that_would_point_to_itself() {
        let original = ROUTE_LIBRARY.replace(r#""y":8,"next":"b""#, r#""y":8,"next":"other""#);
        let edit = RouteNodeEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "other".into(),
        };
        let changed = delete_story_node(original.clone(), &edit, NodeDeletion::Side)
            .unwrap()
            .unwrap();
        let removed = r#"{"id":"other","mapId":"m","title":"Other","description":"keep","x":9,"y":10,"next":"side"}"#;
        assert_eq!(
            changed,
            original
                .replace(&format!(",\n            {removed}"), "\n            ")
                .replace(r#""y":8,"next":"other""#, r#""y":8,"next":null"#)
        );
        StoryLibrary::parse(&changed).unwrap().validate().unwrap();
    }

    #[test]
    fn deleting_a_main_stop_reconnects_only_the_main_predecessor_and_incoming_sides() {
        let original = ROUTE_LIBRARY;
        let edit = RouteNodeEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            node_id: "b".into(),
        };
        let changed = delete_story_node(original.into(), &edit, NodeDeletion::Main)
            .unwrap()
            .unwrap();
        assert_eq!(changed, original
            .replace(r#"{"id":"b","mapId":"m","title":"B","description":"b","x":3,"y":4,"next":"c"},"#, "")
            .replace(r#"["a", "b", "c"]"#, r#"["a",  "c"]"#)
            .replace(r#""y":2,"next":"b""#, r#""y":2,"next":"c""#)
            .replace(r#""y":8,"next":"b""#, r#""y":8,"next":"c""#));
        StoryLibrary::parse(&changed).unwrap().validate().unwrap();
        assert!(delete_story_node(changed, &edit, NodeDeletion::Main).is_err());
    }

    #[test]
    fn deleting_main_route_tail_clears_links_and_keeps_the_last_main_node() {
        let original = ROUTE_LIBRARY.replace(r#""y":10,"next":"side""#, r#""y":10,"next":"c""#);
        let mut edit = RouteNodeEdit {
            revision: revision(&original),
            chapter_id: "one".into(),
            node_id: "c".into(),
        };
        let changed = delete_story_node(original.clone(), &edit, NodeDeletion::Main)
            .unwrap()
            .unwrap();
        assert_eq!(changed, original
            .replace(r#"{"id":"c","mapId":"m","title":"C","description":"c","x":5,"y":6,"next":null},"#, "")
            .replace(r#"["a", "b", "c"]"#, r#"["a", "b" ]"#)
            .replace(r#""y":4,"next":"c""#, r#""y":4,"next":null"#)
            .replace(r#""y":10,"next":"c""#, r#""y":10,"next":null"#));
        edit.revision = revision(&changed);
        edit.node_id = "a".into();
        let sole = delete_story_node(changed, &edit, NodeDeletion::Main)
            .unwrap()
            .unwrap();
        let library = StoryLibrary::parse(&sole).unwrap();
        library.validate().unwrap();
        assert_eq!(library.chapters[0].flow_order, ["b"]);
        edit.revision = revision(&sole);
        edit.node_id = "b".into();
        assert_eq!(
            delete_story_node(sole.clone(), &edit, NodeDeletion::Main).unwrap_err(),
            "Keep at least one node on the main route."
        );
        edit.node_id = "side".into();
        assert_eq!(
            delete_story_node(sole, &edit, NodeDeletion::Main).unwrap_err(),
            "Choose a node on this chapter's main route."
        );
    }

    #[test]
    fn route_order_relinks_only_existing_main_nodes() {
        let original = ROUTE_LIBRARY;
        let mut edit = RouteOrderEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            ordered_ids: ["a", "c", "b"].map(str::to_owned).to_vec(),
        };
        let updated = edit_route_order(original.into(), &edit).unwrap().unwrap();
        StoryLibrary::parse(&updated).unwrap().validate().unwrap();
        assert_eq!(
            updated,
            original
                .replacen(r#"["a", "b", "c"]"#, r#"["a","c","b"]"#, 1)
                .replace(r#""y":2,"next":"b""#, r#""y":2,"next":"c""#)
                .replace(r#""y":4,"next":"c""#, r#""y":4,"next":null"#)
                .replace(r#""y":6,"next":null"#, r#""y":6,"next":"b""#)
        );
        assert!(edit_route_order(updated.clone(), &edit).is_err());
        edit.revision = revision(&updated);
        assert_eq!(edit_route_order(updated, &edit).unwrap(), None);
        edit.revision = revision(original);
        for invalid in [["a", "b", "b"], ["a", "b", "side"], ["a", "b", "unknown"]] {
            edit.ordered_ids = invalid.map(str::to_owned).to_vec();
            assert!(edit_route_order(original.into(), &edit).is_err());
        }
        edit.ordered_ids.pop();
        assert!(edit_route_order(original.into(), &edit).is_err());
    }

    #[test]
    fn adding_a_side_node_appends_it_without_changing_other_side_links() {
        let original = ROUTE_LIBRARY;
        let mut edit = RouteNodeEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            node_id: "side".into(),
        };
        let add = |text: &str, edit: &RouteNodeEdit| {
            edit_route_membership(text.into(), edit, RouteMembership::Add)
        };
        let updated = add(original, &edit).unwrap().unwrap();
        StoryLibrary::parse(&updated).unwrap().validate().unwrap();
        assert_eq!(
            updated,
            original
                .replacen(r#"["a", "b", "c"]"#, r#"["a","b","c","side"]"#, 1)
                .replace(r#""y":6,"next":null"#, r#""y":6,"next":"side""#)
                .replace(r#""y":8,"next":"b""#, r#""y":8,"next":null"#)
        );
        assert!(add(&updated, &edit).is_err());
        edit.revision = revision(&updated);
        assert!(add(&updated, &edit).is_err());

        edit.revision = revision(original);
        edit.node_id = "unknown".into();
        assert!(add(original, &edit).is_err());
        edit.chapter_id = "another".into();
        edit.node_id = "side".into();
        assert!(add(original, &edit).is_err());
    }

    #[test]
    fn removing_a_main_node_keeps_its_side_link_and_rejects_an_empty_route() {
        let original = ROUTE_LIBRARY;
        let mut edit = RouteNodeEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            node_id: "b".into(),
        };
        let remove = |text: &str, edit: &RouteNodeEdit| {
            edit_route_membership(text.into(), edit, RouteMembership::Remove)
        };
        let updated = remove(original, &edit).unwrap().unwrap();
        StoryLibrary::parse(&updated).unwrap().validate().unwrap();
        assert_eq!(
            updated,
            original
                .replacen(r#"["a", "b", "c"]"#, r#"["a","c"]"#, 1)
                .replace(r#""y":2,"next":"b""#, r#""y":2,"next":"c""#)
        );
        assert!(remove(&updated, &edit).is_err());
        edit.revision = revision(&updated);
        assert!(remove(&updated, &edit).is_err());

        let sole = original
            .replacen(r#"["a", "b", "c"]"#, r#"["a"]"#, 1)
            .replace(r#""y":2,"next":"b""#, r#""y":2,"next":null"#);
        StoryLibrary::parse(&sole).unwrap().validate().unwrap();
        edit.revision = revision(&sole);
        edit.node_id = "a".into();
        assert_eq!(
            remove(&sole, &edit).unwrap_err(),
            "Keep at least one node on the main route."
        );
    }

    #[test]
    fn editing_a_side_successor_only_replaces_that_nodes_link() {
        let original = ROUTE_LIBRARY;
        let mut edit = SideSuccessorEdit {
            revision: revision(original),
            chapter_id: "one".into(),
            node_id: "side".into(),
            next: Some("a".into()),
        };
        let selected = edit_side_successor(original.into(), &edit)
            .unwrap()
            .unwrap();
        assert_eq!(
            selected,
            original.replace(r#""y":8,"next":"b""#, r#""y":8,"next":"a""#)
        );
        edit.next = None;
        assert!(edit_side_successor(selected.clone(), &edit).is_err());
        edit.revision = revision(&selected);
        let cleared = edit_side_successor(selected, &edit).unwrap().unwrap();
        assert_eq!(
            cleared,
            original.replace(r#""y":8,"next":"b""#, r#""y":8,"next":null"#)
        );
        StoryLibrary::parse(&cleared).unwrap().validate().unwrap();
        edit.revision = revision(&cleared);
        assert_eq!(edit_side_successor(cleared, &edit).unwrap(), None);

        edit.revision = revision(original);
        for invalid in ["side", "unknown"] {
            edit.next = Some(invalid.into());
            assert!(edit_side_successor(original.into(), &edit).is_err());
        }
        edit.node_id = "a".into();
        edit.next = None;
        assert!(edit_side_successor(original.into(), &edit).is_err());
        assert!(
            serde_json::from_value::<SideSuccessorEdit>(json!({
                "revision": edit.revision, "chapterId": "one", "nodeId": "side"
            }))
            .is_err()
        );
    }

    #[test]
    fn export_normalizes_the_legacy_header_and_preserves_the_raw_chapters() {
        let exported = export_library(LEGACY_LIBRARY.into(), &revision(LEGACY_LIBRARY)).unwrap();
        let original: BTreeMap<String, &RawValue> =
            serde_json::from_str(LEGACY_LIBRARY.trim_start_matches('\u{feff}')).unwrap();
        let written: BTreeMap<String, &RawValue> = serde_json::from_str(&exported).unwrap();
        assert_eq!(written["chapters"].get(), original["chapters"].get());
        assert_eq!(written["updatedAt"].get(), original["exportedAt"].get());
        assert!(!written.contains_key("exportedAt"));
        assert_eq!(
            StoryLibrary::parse(&exported).unwrap().format,
            LIBRARY_FORMAT
        );
        assert_eq!(
            export_library(exported.clone(), &revision(&exported)).unwrap(),
            exported
        );
        assert!(export_library(exported, &revision(LEGACY_LIBRARY)).is_err());
    }

    #[test]
    fn export_destination_cannot_be_a_user_or_built_in_library() {
        let directory = tempfile::tempdir().unwrap();
        let dir = directory.path();
        let user = dir.join("story-guide.v1.json");
        let bundled = dir.join("library.json");
        std::fs::write(&bundled, LEGACY_LIBRARY).unwrap();
        assert!(
            check_export_destination(&dir.join("STORY-GUIDE.v1.JSON"), &user, &bundled).is_err()
        );
        assert!(
            check_export_destination(&dir.join(".").join("library.json"), &user, &bundled).is_err()
        );
        assert!(check_export_destination(&dir.join("copy.json"), &user, &bundled).is_ok());
    }
}
