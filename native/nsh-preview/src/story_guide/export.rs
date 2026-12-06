use super::*;
use serde_json::value::RawValue;
use std::{collections::BTreeMap, io};

pub(super) fn register(
    host: &HostChannel,
    user: PathBuf,
    bundled: PathBuf,
    writer: Arc<Mutex<()>>,
    dialog: Arc<Mutex<()>>,
) {
    register_with_picker(host, user, bundled, writer, move || {
        let _dialog = dialog.lock().map_err(|error| error.to_string())?;
        Ok(rfd::FileDialog::new()
            .add_filter("SuperPoE Story Guide Library", &["json"])
            .set_file_name("library.json")
            .save_file())
    });
}

pub(super) fn register_with_picker(
    host: &HostChannel,
    user: PathBuf,
    bundled: PathBuf,
    writer: Arc<Mutex<()>>,
    pick: impl Fn() -> Result<Option<PathBuf>, String> + Send + Sync + 'static,
) {
    bind(host, EXPORT_COMMAND, move |args| {
        let expected = required_string(&args, "revision", 64)?;
        let Some(destination) = pick()? else {
            return Ok(Value::Bool(false));
        };
        if !destination
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
        {
            return Err("Save the story library with the .json extension.".into());
        }
        let _guard = writer.lock().map_err(|error| error.to_string())?;
        check_export_destination(&destination, &user, &bundled)?;
        let text = read_library_text(&user, &bundled)?;
        let exported = export_library(text, expected)?;
        library::write_atomic(&destination, exported.as_bytes())
            .map_err(|error| error.to_string())?;
        Ok(Value::Bool(true))
    });
}

pub(super) fn export_library(text: String, expected_revision: &str) -> Result<String, String> {
    let story = validated_revision(&text, expected_revision)?;
    if story.format == LIBRARY_FORMAT {
        return Ok(text);
    }
    drop(story);

    // Normalize the old .spoe-story header without re-encoding the chapters or their images.
    let mut fields: BTreeMap<String, &RawValue> =
        serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(&text))
            .map_err(|error| error.to_string())?;
    let updated = fields
        .remove("exportedAt")
        .ok_or("Missing story package timestamp")?;
    let format =
        serde_json::value::to_raw_value(LIBRARY_FORMAT).map_err(|error| error.to_string())?;
    fields.insert("format".into(), &format);
    fields.insert("updatedAt".into(), updated);
    let mut output = serde_json::to_string(&fields).map_err(|error| error.to_string())?;
    output.push('\n');
    if output.len() as u64 > MAX_BYTES {
        return Err("Story library exceeds the supported size".into());
    }
    Ok(output)
}

fn normalized_file(path: &Path) -> io::Result<PathBuf> {
    match path.canonicalize() {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let parent = path
                .parent()
                .ok_or_else(|| io::Error::other("Missing story file directory"))?;
            let name = path
                .file_name()
                .ok_or_else(|| io::Error::other("Missing story file name"))?;
            Ok(parent.canonicalize()?.join(name))
        }
        result => result,
    }
}

pub(super) fn check_export_destination(
    destination: &Path,
    user: &Path,
    bundled: &Path,
) -> Result<(), String> {
    let destination = normalized_file(destination).map_err(|error| error.to_string())?;
    for source in [user, bundled] {
        match normalized_file(source) {
            Ok(source) if same_destination(&destination, &source) => {
                return Err(
                    "Choose an export file other than the active or built-in story library.".into(),
                );
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

fn same_destination(destination: &Path, source: &Path) -> bool {
    if destination
        .as_os_str()
        .eq_ignore_ascii_case(source.as_os_str())
    {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::MetadataExt;

        if let (Ok(destination), Ok(source)) = (destination.metadata(), source.metadata()) {
            return (destination.dev(), destination.ino()) == (source.dev(), source.ino());
        }
    }
    false
}
