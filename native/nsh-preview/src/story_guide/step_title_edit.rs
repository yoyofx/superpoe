use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, STEP_TITLE_COMMAND, move |args| {
        let edit: StepTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_step_title(text, &edit)
        })
    });
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct StepTitleEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) step_index: usize,
    pub(super) title: String,
}

pub(super) fn edit_step_title(
    text: String,
    edit: &StepTitleEdit,
) -> Result<Option<String>, String> {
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
