use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    let title_target = target.clone();
    let title_fallback = fallback.clone();
    let title_writer = writer.clone();
    bind(host, STEP_TITLE_COMMAND, move |args| {
        let edit: StepTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &title_target,
            &title_fallback,
            &title_writer,
            &edit.revision,
            |text| edit_step_title(text, &edit),
        )
    });
    bind(host, STEP_BODY_COMMAND, move |args| {
        let edit: StepBodyEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_step_body(text, &edit)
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct StepBodyEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) step_index: usize,
    pub(super) body: String,
}

pub(super) fn edit_step_body(text: String, edit: &StepBodyEdit) -> Result<Option<String>, String> {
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
