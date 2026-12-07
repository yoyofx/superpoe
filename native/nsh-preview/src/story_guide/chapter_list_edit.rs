use super::{image_edit::NewMap, side_node_edit::NewStoryNode, *};

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, CHAPTER_ADD_COMMAND, move |args| {
        let edit: ChapterAddition =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        let mut added = None;
        let version = persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            let (updated, chapter) = add_story_chapter(text, &edit)?;
            added = Some(chapter);
            Ok(Some(updated))
        })?;
        Ok(json!({"revision": version, "chapter": added}))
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
