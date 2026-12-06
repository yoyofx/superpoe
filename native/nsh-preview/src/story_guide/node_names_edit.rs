use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, NODE_NAMES_COMMAND, move |args| {
        let edit: NodeNamesEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_node_names(text, &edit)
        })
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct NodeNamesEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) names: Names,
}

pub(super) fn edit_node_names(
    text: String,
    edit: &NodeNamesEdit,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let old = story.chapters[chapter_index].nodes[node_index]
        .names
        .as_ref();
    let change_international =
        old.map_or("", |names| names.international.as_str()) != edit.names.international;
    let change_chinese = old.map_or("", |names| names.chinese.as_str()) != edit.names.chinese;
    if !change_international && !change_chinese {
        return Ok(None);
    }
    let had_names = old.is_some();
    drop(story);

    #[derive(Deserialize)]
    struct RawNodeNames<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        names: Option<&'a RawValue>,
    }
    #[derive(Deserialize)]
    struct RawNames<'a> {
        #[serde(borrow)]
        international: &'a RawValue,
        #[serde(borrow)]
        chinese: &'a RawValue,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let raw_node = chapter.nodes[node_index];
    let raw: RawNodeNames =
        serde_json::from_str(raw_node.get()).map_err(|error| error.to_string())?;
    let mut replacements = Vec::new();
    if let Some(token) = raw.names.filter(|_| had_names) {
        let names: RawNames =
            serde_json::from_str(token.get()).map_err(|error| error.to_string())?;
        for (token, value, changed) in [
            (
                names.international,
                &edit.names.international,
                change_international,
            ),
            (names.chinese, &edit.names.chinese, change_chinese),
        ] {
            if changed {
                replacements.push((
                    token_range(&text, token),
                    serde_json::to_string(value).map_err(|error| error.to_string())?,
                ));
            }
        }
    } else {
        let value = serde_json::to_string(&edit.names).map_err(|error| error.to_string())?;
        replacements.push(match raw.names {
            Some(token) => (token_range(&text, token), value),
            None => insert_story_member(&text, raw_node, "names", &value)?,
        });
    }
    patch_story_text(text, replacements).map(Some)
}
