use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeMapEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    map_id: String,
}

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, NODE_MAP_COMMAND, move |args| {
        let edit: NodeMapEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_node_map(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                &edit.map_id,
            )
        })
    });
}

pub(super) fn edit_node_map(
    text: String,
    expected: &str,
    chapter_id: &str,
    node_id: &str,
    map_id: &str,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, expected)?;
    let (chapter_index, node_index) = story_node_indices(&story, chapter_id, node_id)?;
    let chapter = &story.chapters[chapter_index];
    if !chapter.maps.iter().any(|map| map.id == map_id) {
        return Err("Choose an existing map in this chapter.".into());
    }
    if chapter.nodes[node_index].map_id == map_id {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RawMap<'a> {
        #[serde(borrow)]
        map_id: &'a RawValue,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let node: RawMap =
        serde_json::from_str(chapter.nodes[node_index].get()).map_err(|error| error.to_string())?;
    let range = token_range(&text, node.map_id);
    replace_story_string(text, range, map_id)
}
