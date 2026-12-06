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

pub(super) fn register_cover(
    host: &HostChannel,
    target: PathBuf,
    fallback: PathBuf,
    writer: Arc<Mutex<()>>,
) {
    bind(host, NODE_COVER_COMMAND, move |args| {
        let edit: NodeCoverEdit =
            serde_json::from_value(args).map_err(|error| error.to_string())?;
        persist_edit(&target, &fallback, &writer, &edit.revision, |text| {
            edit_node_cover(
                text,
                &edit.revision,
                &edit.chapter_id,
                &edit.node_id,
                edit.image.as_deref(),
            )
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
