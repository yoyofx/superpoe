use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeTitleEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    title: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeDescriptionEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    description: String,
}

pub(super) enum NodeTextField<'a> {
    Title(&'a str),
    Description(&'a str),
}

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    let title_target = target.clone();
    let title_fallback = fallback.clone();
    let title_writer = writer.clone();
    bind(host, NODE_TITLE_COMMAND, move |args| {
        let edit: NodeTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &title_target,
            &title_fallback,
            &title_writer,
            &edit.revision,
            |text| {
                edit_node_text_field(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeTextField::Title(&edit.title),
                )
            },
        )
    });
    bind(host, NODE_DESCRIPTION_COMMAND, move |args| {
        let edit: NodeDescriptionEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_node_text_field(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeTextField::Description(&edit.description),
            )
        })
    });
}

pub(super) fn edit_node_text_field(
    text: String,
    expected: &str,
    chapter_id: &str,
    node_id: &str,
    field: NodeTextField<'_>,
) -> Result<Option<String>, String> {
    if matches!(field, NodeTextField::Title(title) if title.trim().is_empty()) {
        return Err("The node title cannot be blank.".into());
    }
    let story = validated_revision(&text, expected)?;
    let (chapter_index, node_index) = story_node_indices(&story, chapter_id, node_id)?;
    let node = &story.chapters[chapter_index].nodes[node_index];
    let (old, new) = match field {
        NodeTextField::Title(title) => (node.title.as_str(), title),
        NodeTextField::Description(description) => (node.description.as_str(), description),
    };
    if old == new {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawText<'a> {
        #[serde(borrow)]
        title: &'a RawValue,
        #[serde(borrow)]
        description: &'a RawValue,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let node: RawText =
        serde_json::from_str(chapter.nodes[node_index].get()).map_err(|error| error.to_string())?;
    let token = match field {
        NodeTextField::Title(_) => node.title,
        NodeTextField::Description(_) => node.description,
    };
    let range = token_range(&text, token);
    replace_story_string(text, range, new)
}
