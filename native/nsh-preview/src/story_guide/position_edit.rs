use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, POSITION_COMMAND, move |args| {
        let edit: PositionEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_position(text, &edit)
        })
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct PositionEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) map_id: String,
    pub(super) node_id: String,
    pub(super) x: f64,
    pub(super) y: f64,
}

pub(super) fn edit_position(text: String, edit: &PositionEdit) -> Result<Option<String>, String> {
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
