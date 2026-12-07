use super::*;

pub(super) fn register(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    for (command, change) in [
        (ROUTE_ADD_COMMAND, RouteMembership::Add),
        (ROUTE_REMOVE_COMMAND, RouteMembership::Remove),
    ] {
        let target = target.clone();
        let fallback = fallback.clone();
        let writer = writer.clone();
        bind(host, command, move |args| {
            let edit: RouteNodeEdit =
                serde_json::from_value(args).map_err(|error| error.to_string())?;
            persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
                edit_route_membership(text, &edit, change)
            })
        });
    }
    let successor_target = target.clone();
    let successor_fallback = fallback.clone();
    let successor_writer = writer.clone();
    bind(host, SIDE_SUCCESSOR_COMMAND, move |args| {
        let edit: SideSuccessorEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &successor_target,
            &successor_fallback,
            &successor_writer,
            &edit.revision,
            |text| edit_side_successor(text, &edit),
        )
    });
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

fn patch_main_route(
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct RouteNodeEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
}

#[derive(Clone, Copy)]
pub(super) enum RouteMembership {
    Add,
    Remove,
}

pub(super) fn edit_route_membership(
    text: String,
    edit: &RouteNodeEdit,
    change: RouteMembership,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let chapter = &story.chapters[chapter_index];
    let mut order = chapter.flow_order.clone();
    match change {
        RouteMembership::Add => {
            if order.contains(&edit.node_id) {
                return Err("This node is already on the main route.".into());
            }
            if !chapter.nodes.iter().any(|node| node.id == edit.node_id) {
                return Err("Choose an existing side node in this chapter.".into());
            }
            order.push(edit.node_id.clone());
        }
        RouteMembership::Remove => {
            let index = order
                .iter()
                .position(|id| id == &edit.node_id)
                .ok_or("Choose a node on this chapter's main route.")?;
            if order.len() == 1 {
                return Err("Keep at least one node on the main route.".into());
            }
            order.remove(index);
        }
    }
    // The remaining main nodes are relinked; a demoted node keeps its previous successor as a side link.
    patch_main_route(text, story, chapter_index, &order).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SideSuccessorEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub(super) next: Option<String>,
}

pub(super) fn edit_side_successor(
    text: String,
    edit: &SideSuccessorEdit,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let chapter_index = story
        .chapters
        .iter()
        .position(|chapter| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let chapter = &story.chapters[chapter_index];
    let node_index = chapter
        .nodes
        .iter()
        .position(|node| node.id == edit.node_id)
        .ok_or("Choose an existing side node in this chapter.")?;
    if chapter.flow_order.contains(&edit.node_id) {
        return Err("Main-route successors follow the route order.".into());
    }
    if let Some(next) = &edit.next {
        if next == &edit.node_id || !chapter.nodes.iter().any(|node| &node.id == next) {
            return Err("Choose another node in this chapter or clear the successor.".into());
        }
    }
    if chapter.nodes[node_index].next == edit.next {
        return Ok(None);
    }
    drop(story);

    let raw = raw_chapter(&text, chapter_index)?;
    let replacement = successor_replacement(&text, raw.nodes[node_index], edit.next.as_deref())?;
    patch_story_text(text, vec![replacement]).map(Some)
}
