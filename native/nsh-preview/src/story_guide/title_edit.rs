use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeTitleEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    title: String,
}

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, NODE_TITLE_COMMAND, move |args| {
        let edit: NodeTitleEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_node_title(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                &edit.title,
            )
        })
    });
}

pub(super) fn edit_node_title(
    text: String,
    expected: &str,
    chapter_id: &str,
    node_id: &str,
    title: &str,
) -> Result<Option<String>, String> {
    if title.trim().is_empty() {
        return Err("The node title cannot be blank.".into());
    }
    let story = validated_revision(&text, expected)?;
    let (chapter_index, node_index) = story_node_indices(&story, chapter_id, node_id)?;
    if story.chapters[chapter_index].nodes[node_index].title == title {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawTitle<'a> {
        #[serde(borrow)]
        title: &'a RawValue,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let node: RawTitle =
        serde_json::from_str(chapter.nodes[node_index].get()).map_err(|error| error.to_string())?;
    let range = token_range(&text, node.title);
    replace_story_string(text, range, title)
}
