use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, SIDE_NODE_ADD_COMMAND, move |args| {
        let edit: SideNodeAddition =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            add_side_node(text, &edit)
        })
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SideNodeAddition {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node: NewStoryNode,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct NewStoryNode {
    pub(super) id: String,
    pub(super) map_id: String,
    pub(super) title: String,
    pub(super) description: String,
    pub(super) x: f64,
    pub(super) y: f64,
    pub(super) next: (),
}

pub(super) fn add_side_node(
    text: String,
    edit: &SideNodeAddition,
) -> Result<Option<String>, String> {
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

pub(super) fn validate_new_side_node(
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

pub(super) fn append_side_node(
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
