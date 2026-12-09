use super::{image_edit::NewMap, side_node_edit::NewStoryNode, *};

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
    location: StoryLocation,
) {
    let add_target = target.clone();
    let add_fallback = fallback.clone();
    let add_writer = writer.clone();
    bind(host, CHAPTER_ADD_COMMAND, move |args| {
        let edit: ChapterAddition =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        let mut added = None;
        let version = persist_edit(
            &add_target,
            &add_fallback,
            &add_writer,
            &edit.revision,
            |text| {
                let (updated, chapter) = add_story_chapter(text, &edit)?;
                added = Some(chapter);
                Ok(Some(updated))
            },
        )?;
        Ok(json!({"revision": version, "chapter": added}))
    });
    let id_target = target.clone();
    let id_fallback = fallback.clone();
    let id_writer = writer.clone();
    bind(host, CHAPTER_ID_COMMAND, move |args| {
        let edit: ChapterIdEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &id_target,
            &id_fallback,
            &id_writer,
            &edit.revision,
            |text| edit_chapter_id(text, &edit),
        )
    });
    bind(host, CHAPTER_DELETE_COMMAND, move |args| {
        let edit: ChapterDeletion =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit_with_location(
            &target,
            &fallback,
            &writer,
            &edit.revision,
            Some(&location),
            |text| delete_story_chapter(text, &edit),
        )
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ChapterAddition {
    pub(super) revision: String,
    pub(super) source_chapter_id: String,
    pub(super) title: String,
    pub(super) map_title: String,
    pub(super) node_title: String,
}

pub(super) fn add_story_chapter(
    text: String,
    edit: &ChapterAddition,
) -> Result<(String, Chapter), String> {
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChapterIdEdit {
    revision: String,
    chapter_id: String,
    new_chapter_id: String,
}

fn edit_chapter_id(text: String, edit: &ChapterIdEdit) -> Result<Option<String>, String> {
    let new_id = edit.new_chapter_id.trim();
    if !valid_chapter_id(new_id) {
        return Err("Invalid story chapter ID".into());
    }
    let story = validated_revision(&text, &edit.revision)?;
    let index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    if new_id == edit.chapter_id {
        return Ok(None);
    }
    if story.chapters.iter().any(|chapter| chapter.id == new_id) {
        return Err("Duplicate story chapter ID".into());
    }
    drop(story);

    let range = token_range(&text, raw_chapter(&text, index)?.id);
    replace_story_string(text, range, new_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ChapterDeletion {
    pub(super) revision: String,
    pub(super) chapter_id: String,
}

pub(super) fn delete_story_chapter(
    text: String,
    edit: &ChapterDeletion,
) -> Result<Option<String>, String> {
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
