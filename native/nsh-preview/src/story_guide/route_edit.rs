use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, ROUTE_ORDER_COMMAND, move |args| {
        let edit: RouteOrderEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_route_order(text, &edit)
        })
    });
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RouteOrderEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) ordered_ids: Vec<String>,
}

pub(super) fn edit_route_order(
    text: String,
    edit: &RouteOrderEdit,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let chapter = &story.chapters[chapter_index];
    let prior = &chapter.flow_order;
    if prior == &edit.ordered_ids {
        return Ok(None);
    }
    let members: HashSet<_> = edit.ordered_ids.iter().map(String::as_str).collect();
    if edit.ordered_ids.len() != prior.len()
        || members.len() != prior.len()
        || !prior.iter().all(|id| members.contains(id.as_str()))
    {
        return Err("Include each existing main-route node exactly once.".into());
    }
    patch_main_route(text, story, chapter_index, &edit.ordered_ids).map(Some)
}

pub(super) fn patch_main_route(
    text: String,
    story: StoryLibrary,
    chapter_index: usize,
    order: &[String],
) -> Result<String, String> {
    let successor: HashMap<_, _> = order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), order.get(i + 1).map(String::as_str)))
        .collect();
    let changed: Vec<_> = story.chapters[chapter_index]
        .nodes
        .iter()
        .enumerate()
        .filter_map(|(i, node)| {
            let next = *successor.get(node.id.as_str())?;
            (next != node.next.as_deref()).then_some((i, next))
        })
        .collect();
    drop(story);

    let raw = raw_chapter(&text, chapter_index)?;
    let mut replacements = vec![(
        token_range(&text, raw.flow_order),
        serde_json::to_string(order).map_err(|error| error.to_string())?,
    )];
    for (index, next) in changed {
        replacements.push(successor_replacement(&text, raw.nodes[index], next)?);
    }
    patch_story_text(text, replacements)
}

pub(super) fn successor_replacement(
    text: &str,
    node: &RawValue,
    next: Option<&str>,
) -> Result<(Range<usize>, String), String> {
    #[derive(Deserialize)]
    struct RawNext<'a> {
        #[serde(borrow)]
        next: &'a RawValue,
    }
    let raw: RawNext = serde_json::from_str(node.get()).map_err(|error| error.to_string())?;
    Ok((
        token_range(text, raw.next),
        serde_json::to_string(&next).map_err(|error| error.to_string())?,
    ))
}
