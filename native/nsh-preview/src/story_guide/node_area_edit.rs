use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeAreaIdEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    area_id: String,
    #[serde(default)]
    use_snapshot_names: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SnapshotArea {
    area_id: String,
    names: Names,
}

// Both the picker and the write path use the checked-in Electron snapshot,
// never names supplied by an imported guide or a stale UI selection.
pub(super) fn snapshot() -> Result<Vec<SnapshotArea>, String> {
    #[derive(Deserialize)]
    struct Snapshot {
        areas: Vec<SnapshotArea>,
    }
    serde_json::from_str::<Snapshot>(include_str!(
        "../../../../src/data/storyGuide/area-snapshot.json"
    ))
    .map(|snapshot| snapshot.areas)
    .map_err(|error| error.to_string())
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
                    edit.use_snapshot_names,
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
    use_snapshot_names: bool,
) -> Result<Option<String>, String> {
    let area_id = area_id.trim();
    if !area_id.is_empty() && !valid_area_id(area_id) {
        return Err("Invalid story area ID".into());
    }
    let story = validated_revision(&text, expected)?;
    let (chapter_index, node_index) = story_node_indices(&story, chapter_id, node_id)?;
    let old = &story.chapters[chapter_index].nodes[node_index];
    let change_area = old.area_id.as_deref().unwrap_or_default().trim() != area_id;
    if !change_area && !use_snapshot_names {
        return Ok(None);
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let raw_node = chapter.nodes[node_index];
    let mut replacements = Vec::new();
    if use_snapshot_names {
        let area = snapshot()?
            .into_iter()
            .find(|area| area.area_id == area_id)
            .ok_or("No snapshot names for this area ID")?;
        replacements =
            node_names_edit::name_replacements(&text, raw_node, old.names.as_ref(), &area.names)?;
    }
    drop(story);
    if change_area {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct RawArea<'a> {
            #[serde(borrow, default, deserialize_with = "present_raw_token")]
            area_id: Option<&'a RawValue>,
        }
        let node: RawArea =
            serde_json::from_str(raw_node.get()).map_err(|error| error.to_string())?;
        let value = serde_json::to_string(area_id).map_err(|error| error.to_string())?;
        replacements.push(match node.area_id {
            Some(token) => (token_range(&text, token), value),
            None => insert_story_member(&text, raw_node, "areaId", &value)?,
        });
    }
    if replacements.is_empty() {
        return Ok(None);
    }
    patch_story_text(text, replacements).map(Some)
}
