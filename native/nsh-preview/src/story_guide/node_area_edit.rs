use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeAreaIdEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    area_id: String,
}

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
    location: StoryLocation,
) {
    bind(host, NODE_AREA_ID_COMMAND, move |args| {
        let edit: NodeAreaIdEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit_with_location(
            &target,
            &fallback,
            &writer,
            &edit.revision,
            Some(&location),
            |text| {
                edit_node_area_id(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    &edit.area_id,
                )
            },
        )
    });
}

pub(super) fn edit_node_area_id(
    text: String,
    expected: &str,
    chapter_id: &str,
    node_id: &str,
    area_id: &str,
) -> Result<Option<String>, String> {
    let area_id = area_id.trim();
    if !area_id.is_empty() && !valid_area_id(area_id) {
        return Err("Invalid story area ID".into());
    }
    let story = validated_revision(&text, expected)?;
    let (chapter_index, node_index) = story_node_indices(&story, chapter_id, node_id)?;
    let old = story.chapters[chapter_index].nodes[node_index]
        .area_id
        .as_deref()
        .unwrap_or_default();
    if old.trim() == area_id {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RawArea<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        area_id: Option<&'a RawValue>,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let raw_node = chapter.nodes[node_index];
    let node: RawArea = serde_json::from_str(raw_node.get()).map_err(|error| error.to_string())?;
    if let Some(token) = node.area_id {
        let range = token_range(&text, token);
        return replace_story_string(text, range, area_id);
    }
    let value = serde_json::to_string(area_id).map_err(|error| error.to_string())?;
    let replacement = insert_story_member(&text, raw_node, "areaId", &value)?;
    patch_story_text(text, vec![replacement]).map(Some)
}
