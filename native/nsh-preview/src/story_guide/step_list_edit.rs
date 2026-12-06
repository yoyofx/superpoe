use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, STEP_ADD_COMMAND, move |args| {
        let edit: StepAddition = serde_json::from_value(args).map_err(|error| error.to_string())?;
        let revision = edit.revision.clone();
        persist_edit(&target, &fallback, &writer, &revision, |text| {
            add_story_step(text, edit)
        })
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct StepAddition {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) title: String,
    pub(super) body: String,
}

pub(super) fn add_story_step(text: String, edit: StepAddition) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    drop(story);

    #[derive(Deserialize)]
    struct RawNode<'a> {
        #[serde(borrow)]
        steps: Option<&'a RawValue>,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let node = chapter.nodes[node_index];
    let raw: RawNode<'_> = serde_json::from_str(node.get()).map_err(|error| error.to_string())?;
    let step = Step {
        title: edit.title,
        body: Some(edit.body),
        image: None,
    };
    let entry = serde_json::to_string(&step).map_err(|error| error.to_string())?;
    let replacement = append_story_array_member(&text, node, raw.steps, "steps", &entry)?;
    patch_story_text(text, vec![replacement]).map(Some)
}
