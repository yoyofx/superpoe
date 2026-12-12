use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use imagesize::{Compression, ImageType};
use std::{fs::File, io::Read};

pub(super) fn register_picker(host: &HostChannel, dialog: Arc<Mutex<()>>) {
    register_picker_with(host, move || {
        let _guard = dialog.lock().map_err(|error| error.to_string())?;
        Ok(rfd::FileDialog::new()
            .add_filter(
                "Raster images",
                &["png", "jpg", "jpeg", "webp", "gif", "avif"],
            )
            .pick_file())
    });
}

pub(super) fn register_picker_with(
    host: &HostChannel,
    pick: impl Fn() -> Result<Option<PathBuf>, String> + Send + Sync + 'static,
) {
    bind(host, PICK_IMAGE_COMMAND, move |_| match pick()? {
        Some(source) => read_story_image(&source).map(Value::String),
        None => Ok(Value::Null),
    });
}

pub(super) fn register_edits(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    let cover_target = target.clone();
    let cover_fallback = fallback.clone();
    let cover_writer = writer.clone();
    bind(host, NODE_COVER_COMMAND, move |args| {
        let edit: NodeCoverEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &cover_target,
            &cover_fallback,
            &cover_writer,
            &edit.revision,
            |text| {
                edit_node_cover(
                    text,
                    &edit.revision,
                    &edit.chapter_id,
                    &edit.node_id,
                    edit.image.as_deref(),
                )
            },
        )
    });
    let step_target = target.clone();
    let step_fallback = fallback.clone();
    let step_writer = writer.clone();
    bind(host, STEP_IMAGE_COMMAND, move |args| {
        let edit: StepImageEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &step_target,
            &step_fallback,
            &step_writer,
            &edit.revision,
            |text| edit_step_image(text, &edit),
        )
    });
    let add_target = target.clone();
    let add_fallback = fallback.clone();
    let add_writer = writer.clone();
    bind(host, GUIDE_IMAGE_ADD_COMMAND, move |args| {
        let edit: GuideImageAddition =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        let mut index = 0;
        let revision = persist_edit(
            &add_target,
            &add_fallback,
            &add_writer,
            &edit.revision,
            |text| {
                let (updated, added_index) = add_guide_image(text, &edit)?;
                index = added_index;
                Ok(Some(updated))
            },
        )?;
        Ok(json!({"revision": revision, "imageIndex": index}))
    });
    let caption_target = target.clone();
    let caption_fallback = fallback.clone();
    let guide_caption_writer = writer.clone();
    bind(host, GUIDE_IMAGE_CAPTION_COMMAND, move |args| {
        let edit: GuideImageCaptionEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &caption_target,
            &caption_fallback,
            &guide_caption_writer,
            &edit.revision,
            |text| edit_guide_image_caption(text, &edit),
        )
    });
    let delete_target = target.clone();
    let delete_fallback = fallback.clone();
    let guide_delete_writer = writer.clone();
    bind(host, GUIDE_IMAGE_DELETE_COMMAND, move |args| {
        let edit: GuideImageDeletion =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &delete_target,
            &delete_fallback,
            &guide_delete_writer,
            &edit.revision,
            |text| delete_guide_image(text, &edit),
        )
    });
    let map_target = target.clone();
    let map_fallback = fallback.clone();
    let map_image_writer = writer.clone();
    bind(host, MAP_IMAGE_COMMAND, move |args| {
        let edit: MapImageEdit = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &map_target,
            &map_fallback,
            &map_image_writer,
            &edit.revision,
            |text| edit_map_image(text, &edit),
        )
    });
    let map_add_target = target.clone();
    let map_add_fallback = fallback.clone();
    let add_map_writer = writer.clone();
    bind(host, MAP_ADD_COMMAND, move |args| {
        let edit: MapAddition = serde_json::from_value(args).map_err(|error| error.to_string())?;
        let mut new_id = None;
        let version = persist_edit(
            &map_add_target,
            &map_add_fallback,
            &add_map_writer,
            &edit.revision,
            |text| {
                let (updated, id) = add_story_map(text, &edit)?;
                new_id = Some(id);
                Ok(Some(updated))
            },
        )?;
        Ok(json!({"revision": version, "map": {"id": new_id, "title": edit.title}}))
    });
    let map_delete_target = target.clone();
    let map_delete_fallback = fallback.clone();
    let delete_map_writer = writer.clone();
    bind(host, MAP_DELETE_COMMAND, move |args| {
        let edit: MapDeletion = serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(
            &map_delete_target,
            &map_delete_fallback,
            &delete_map_writer,
            &edit.revision,
            |text| delete_story_map(text, &edit),
        )
    });
    bind(host, GUIDE_IMAGE_REPLACE_COMMAND, move |args| {
        let edit: GuideImageReplacement =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            replace_guide_image(text, &edit)
        })
    });
}

fn story_image_mime(bytes: &[u8]) -> Result<&'static str, String> {
    let mime = match imagesize::image_type(bytes) {
        Ok(ImageType::Png) => "image/png",
        Ok(ImageType::Jpeg) => "image/jpeg",
        Ok(ImageType::Webp) => "image/webp",
        Ok(ImageType::Gif) => "image/gif",
        Ok(ImageType::Heif(Compression::Av1)) => "image/avif",
        _ => return Err("Choose a PNG, JPEG, WebP, GIF or AVIF image.".into()),
    };
    let size = imagesize::blob_size(bytes).map_err(|_| "Could not read the image dimensions.")?;
    if size.width == 0 || size.height == 0 {
        return Err("Invalid image dimensions.".into());
    }
    Ok(mime)
}

pub(super) fn read_story_image(source: &Path) -> Result<String, String> {
    if !source.is_file() {
        return Err("Choose a local image file.".into());
    }
    let mut bytes = Vec::new();
    File::open(source)
        .and_then(|file| {
            file.take(MAX_IMAGE_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
        })
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("The image exceeds 16 MiB.".into());
    }
    let mime = story_image_mime(&bytes)?;
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

pub(super) fn validate_story_image(image: &str) -> Result<(), String> {
    let (header, data) = image
        .split_once(',')
        .filter(|_| inline_image(image))
        .ok_or("Choose a local raster image up to 16 MiB.")?;
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| "The embedded image could not be read.")?;
    let mime = story_image_mime(&bytes)?;
    if header != format!("data:{mime};base64") {
        return Err("The image does not match its format.".into());
    }
    Ok(())
}

pub(super) fn edit_node_cover(
    text: String,
    expected_revision: &str,
    chapter_id: &str,
    node_id: &str,
    image: Option<&str>,
) -> Result<Option<String>, String> {
    if let Some(image) = image {
        validate_story_image(image)?;
    }
    let story = validated_revision(&text, expected_revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, chapter_id, node_id)?;
    let node = &story.chapters[chapter_index].nodes[node_index];
    if node.cover_image.as_deref().unwrap_or_default() == image.unwrap_or_default() {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RawCover<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        cover_image: Option<&'a RawValue>,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let raw_node = chapter.nodes[node_index];
    let node: RawCover = serde_json::from_str(raw_node.get()).map_err(|error| error.to_string())?;
    let value = serde_json::to_string(&image).map_err(|error| error.to_string())?;
    let replacement = match node.cover_image {
        Some(token) => (token_range(&text, token), value),
        None => insert_story_member(&text, raw_node, "coverImage", &value)?,
    };
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NodeCoverEdit {
    revision: String,
    chapter_id: String,
    node_id: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    image: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct StepImageEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) step_index: usize,
    pub(super) image: String,
}

pub(super) fn edit_step_image(
    text: String,
    edit: &StepImageEdit,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let step = story.chapters[chapter_index].nodes[node_index]
        .steps
        .get(edit.step_index)
        .ok_or("Story step not found in this node")?;
    if step.image.as_deref().unwrap_or_default() == edit.image {
        return Ok(None);
    }
    drop(story);
    if !edit.image.is_empty() {
        validate_story_image(&edit.image)?;
    }

    #[derive(Deserialize)]
    struct RawStep<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        image: Option<&'a RawValue>,
    }
    let raw_step = raw_story_step(&text, chapter_index, node_index, edit.step_index)?;
    let step: RawStep<'_> =
        serde_json::from_str(raw_step.get()).map_err(|error| error.to_string())?;
    let image = serde_json::to_string(&edit.image).map_err(|error| error.to_string())?;
    let replacement = match step.image {
        Some(token) => (token_range(&text, token), image),
        None => insert_story_member(&text, raw_step, "image", &image)?,
    };
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct GuideImageAddition {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) image: String,
}

pub(super) fn add_guide_image(
    text: String,
    edit: &GuideImageAddition,
) -> Result<(String, usize), String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let index = story.chapters[chapter_index].nodes[node_index].images.len();
    drop(story);
    validate_story_image(&edit.image)?;

    #[derive(Deserialize)]
    struct RawNode<'a> {
        #[serde(borrow)]
        images: Option<&'a RawValue>,
    }
    #[derive(Serialize)]
    struct NewGuideImage<'a> {
        url: &'a str,
    }
    let chapter = raw_chapter(&text, chapter_index)?;
    let node = chapter.nodes[node_index];
    let raw: RawNode<'_> = serde_json::from_str(node.get()).map_err(|error| error.to_string())?;
    let entry = serde_json::to_string(&NewGuideImage { url: &edit.image })
        .map_err(|error| error.to_string())?;
    let replacement = append_story_array_member(&text, node, raw.images, "images", &entry)?;
    let updated = patch_story_text(text, vec![replacement])?;
    Ok((updated, index))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct GuideImageReplacement {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) image_index: usize,
    pub(super) image: String,
}

pub(super) fn replace_guide_image(
    text: String,
    edit: &GuideImageReplacement,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let current = story.chapters[chapter_index].nodes[node_index]
        .images
        .get(edit.image_index)
        .ok_or("Guide image not found in this node")?;
    validate_story_image(&edit.image)?;
    if current.url == edit.image {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawGuideImage<'a> {
        #[serde(borrow)]
        url: &'a RawValue,
    }
    let images = raw_guide_images(&text, chapter_index, node_index)?;
    let image: RawGuideImage<'_> =
        serde_json::from_str(images[edit.image_index].get()).map_err(|error| error.to_string())?;
    let range = token_range(&text, image.url);
    replace_story_string(text, range, &edit.image)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct GuideImageCaptionEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) image_index: usize,
    pub(super) caption: String,
}

pub(super) fn edit_guide_image_caption(
    text: String,
    edit: &GuideImageCaptionEdit,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    let current = story.chapters[chapter_index].nodes[node_index]
        .images
        .get(edit.image_index)
        .ok_or("Guide image not found in this node")?;
    if current.caption.as_deref().unwrap_or_default() == edit.caption {
        return Ok(None);
    }
    drop(story);

    #[derive(Deserialize)]
    struct RawCaption<'a> {
        #[serde(borrow, default, deserialize_with = "present_raw_token")]
        caption: Option<&'a RawValue>,
    }
    let images = raw_guide_images(&text, chapter_index, node_index)?;
    let image = images[edit.image_index];
    let raw: RawCaption<'_> =
        serde_json::from_str(image.get()).map_err(|error| error.to_string())?;
    if let Some(caption) = raw.caption {
        let range = token_range(&text, caption);
        return replace_story_string(text, range, &edit.caption);
    }
    let value = serde_json::to_string(&edit.caption).map_err(|error| error.to_string())?;
    let replacement = insert_story_member(&text, image, "caption", &value)?;
    patch_story_text(text, vec![replacement]).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct GuideImageDeletion {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) node_id: String,
    pub(super) image_index: usize,
}

pub(super) fn delete_guide_image(
    text: String,
    edit: &GuideImageDeletion,
) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, node_index) = story_node_indices(&story, &edit.chapter_id, &edit.node_id)?;
    drop(story);

    let images = raw_guide_images(&text, chapter_index, node_index)?;
    let replacements = remove_story_array_item(&text, &images, edit.image_index)?;
    patch_story_text(text, replacements).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct MapImageEdit {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) map_id: String,
    pub(super) image: String,
}

pub(super) fn edit_map_image(text: String, edit: &MapImageEdit) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, map_index) = story_map_indices(&story, &edit.chapter_id, &edit.map_id)?;
    if story.chapters[chapter_index].maps[map_index].image == edit.image {
        return Ok(None);
    }
    drop(story);

    validate_story_image(&edit.image)?;
    let range = token_range(&text, raw_map(&text, chapter_index, map_index)?.image);
    replace_story_string(text, range, &edit.image)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct MapAddition {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) title: String,
    pub(super) image: String,
}

#[derive(Serialize)]
pub(super) struct NewMap<'a> {
    pub(super) id: &'a str,
    pub(super) title: &'a str,
    pub(super) image: &'a str,
}

pub(super) fn add_story_map(text: String, edit: &MapAddition) -> Result<(String, String), String> {
    if edit.title.trim().is_empty() {
        return Err("The new map needs a title.".into());
    }
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, chapter) = story
        .chapters
        .iter()
        .enumerate()
        .find(|(_, chapter)| chapter.id == edit.chapter_id)
        .ok_or("Story chapter not found")?;
    let existing: HashSet<_> = chapter.maps.iter().map(|map| map.id.as_str()).collect();
    let id = (1..=existing.len() + 1)
        .map(|number| format!("map_{number}"))
        .find(|candidate| !existing.contains(candidate.as_str()))
        .ok_or("Could not allocate a map ID")?;
    drop(story);
    validate_story_image(&edit.image)?;

    let map = serde_json::to_string(&NewMap {
        id: &id,
        title: &edit.title,
        image: &edit.image,
    })
    .map_err(|error| error.to_string())?;
    let chapter = raw_chapter(&text, chapter_index)?;
    let last = chapter.maps.last().ok_or("Story chapter has no maps")?;
    let end = token_range(&text, last).end;
    let updated = patch_story_text(text, vec![(end..end, format!(",{map}"))])?;
    Ok((updated, id))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct MapDeletion {
    pub(super) revision: String,
    pub(super) chapter_id: String,
    pub(super) map_id: String,
}

pub(super) fn delete_story_map(text: String, edit: &MapDeletion) -> Result<Option<String>, String> {
    let story = validated_revision(&text, &edit.revision)?;
    let (chapter_index, map_index) = story_map_indices(&story, &edit.chapter_id, &edit.map_id)?;
    let chapter = &story.chapters[chapter_index];
    if chapter.maps.len() < 2 {
        return Err("Keep at least one map in this chapter.".into());
    }
    if chapter.nodes.iter().any(|node| node.map_id == edit.map_id) {
        return Err("This map is still used by a node in this chapter.".into());
    }
    drop(story);
    let raw = raw_chapter(&text, chapter_index)?;
    let replacements = remove_story_array_item(&text, &raw.maps, map_index)?;
    patch_story_text(text, replacements).map(Some)
}
