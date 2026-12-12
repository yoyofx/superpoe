use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    let chapter_target = target.clone();
    let chapter_fallback = fallback.clone();
    let chapter_writer = writer.clone();
    bind(host, CHAPTER_TITLE_COMMAND, move |args| {
        let edit: ChapterTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &chapter_target,
            &chapter_fallback,
            &chapter_writer,
            &edit.revision,
            |text| edit_chapter_title(text, &edit),
        )
    });
    bind(host, MAP_TITLE_COMMAND, move |args| {
        let edit: MapTitleEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_map_title(text, &edit)
        })
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ChapterTitleEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) title: String,
}

pub(super) fn edit_chapter_title(
    text: String,
    edit: &ChapterTitleEdit,
) -> Result<Option<String>, String> {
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct MapTitleEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) map_id: String,
    pub(super) title: String,
}

pub(super) fn edit_map_title(text: String, edit: &MapTitleEdit) -> Result<Option<String>, String> {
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
