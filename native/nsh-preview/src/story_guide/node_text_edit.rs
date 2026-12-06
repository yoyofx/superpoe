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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeHintEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    hint: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeRewardsEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    rewards: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeSeasonRewardEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    season_reward: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeBadgeTextEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    badge_text: String,
}

pub(super) enum NodeTextField<'a> {
    Title(&'a str),
    Description(&'a str),
    Hint(&'a str),
    Rewards(&'a str),
    SeasonReward(&'a str),
    BadgeText(&'a str),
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
    let description_target = target.clone();
    let description_fallback = fallback.clone();
    let description_writer = writer.clone();
    bind(host, NODE_DESCRIPTION_COMMAND, move |args| {
        let edit: NodeDescriptionEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &description_target,
            &description_fallback,
            &description_writer,
            &edit.revision,
            |text| {
                edit_node_text_field(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeTextField::Description(&edit.description),
                )
            },
        )
    });
    let hint_target = target.clone();
    let hint_fallback = fallback.clone();
    let hint_writer = writer.clone();
    bind(host, NODE_HINT_COMMAND, move |args| {
        let edit: NodeHintEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &hint_target,
            &hint_fallback,
            &hint_writer,
            &edit.revision,
            |text| {
                edit_node_text_field(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeTextField::Hint(&edit.hint),
                )
            },
        )
    });
    let rewards_target = target.clone();
    let rewards_fallback = fallback.clone();
    let rewards_writer = writer.clone();
    bind(host, NODE_REWARDS_COMMAND, move |args| {
        let edit: NodeRewardsEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &rewards_target,
            &rewards_fallback,
            &rewards_writer,
            &edit.revision,
            |text| {
                edit_node_text_field(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeTextField::Rewards(&edit.rewards),
                )
            },
        )
    });
    let season_target = target.clone();
    let season_fallback = fallback.clone();
    let season_writer = writer.clone();
    bind(host, NODE_SEASON_REWARD_COMMAND, move |args| {
        let edit: NodeSeasonRewardEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &season_target,
            &season_fallback,
            &season_writer,
            &edit.revision,
            |text| {
                edit_node_text_field(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    NodeTextField::SeasonReward(&edit.season_reward),
                )
            },
        )
    });
    bind(host, NODE_BADGE_TEXT_COMMAND, move |args| {
        let edit: NodeBadgeTextEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_node_text_field(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                NodeTextField::BadgeText(&edit.badge_text),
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
        NodeTextField::Hint(hint) => (node.hint.as_deref().unwrap_or_default(), hint),
        NodeTextField::Rewards(rewards) => (node.rewards.as_deref().unwrap_or_default(), rewards),
        NodeTextField::SeasonReward(reward) => {
            (node.season_reward.as_deref().unwrap_or_default(), reward)
        }
        NodeTextField::BadgeText(label) => (
            node.badge.as_ref().map_or("", |badge| badge.text.as_str()),
            label,
        ),
    };
    if old == new {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RawText<'a> {
        #[serde(borrow)]
        title: &'a RawValue,
        #[serde(borrow)]
        description: &'a RawValue,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        hint: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        rewards: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        season_reward: Option<&'a RawValue>,
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        badge: Option<&'a RawValue>,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let raw_node = chapter.nodes[node_index];
    let node: RawText = serde_json::from_str(raw_node.get()).map_err(|error| error.to_string())?;
    let (key, token) = match field {
        NodeTextField::Title(_) => ("title", Some(node.title)),
        NodeTextField::Description(_) => ("description", Some(node.description)),
        NodeTextField::Hint(_) => ("hint", node.hint),
        NodeTextField::Rewards(_) => ("rewards", node.rewards),
        NodeTextField::SeasonReward(_) => ("seasonReward", node.season_reward),
        NodeTextField::BadgeText(_) => {
            if let Some(raw_badge) = node.badge.filter(|token| token.get() != "null") {
                #[derive(Deserialize)]
                struct RawBadge<'a> {
                    #[serde(borrow)]
                    text: &'a RawValue,
                }
                let badge: RawBadge =
                    serde_json::from_str(raw_badge.get()).map_err(|error| error.to_string())?;
                ("badge", Some(badge.text))
            } else {
                let value = serde_json::to_string(new).map_err(|error| error.to_string())?;
                let badge = format!(r#"{{"text":{value}}}"#);
                let replacement = match node.badge {
                    Some(token) => (token_range(&text, token), badge),
                    None => insert_story_member(&text, raw_node, "badge", &badge)?,
                };
                return patch_story_text(text, vec![replacement]).map(Some);
            }
        }
    };
    if let Some(token) = token {
        let range = token_range(&text, token);
        return replace_story_string(text, range, new);
    }
    let value = serde_json::to_string(new).map_err(|error| error.to_string())?;
    let replacement = insert_story_member(&text, raw_node, key, &value)?;
    patch_story_text(text, vec![replacement]).map(Some)
}
