use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::Value;
use std::{collections::HashMap, sync::LazyLock, time::Duration};

// Neither the provider nor the renderer supplies a URL. Both realms can use
// the same bundled trade IDs or English names, including older quote caches.
static PATHS: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    let text = embedded_text!("currency-en-US.json");
    let mut paths = HashMap::new();
    let Ok(catalog) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) else {
        return paths;
    };
    for group in catalog["result"].as_array().into_iter().flatten() {
        for item in group["entries"].as_array().into_iter().flatten() {
            let Some(path) = item["image"].as_str().filter(|s| {
                s.starts_with("/gen/image/")
                    && s.ends_with(".png")
                    && !s.contains("..")
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"/-_.".contains(&b))
            }) else {
                continue;
            };
            for key in ["id", "text"] {
                if let Some(alias) = item[key].as_str() {
                    paths.insert(alias.to_ascii_lowercase(), path.to_owned());
                }
            }
        }
    }
    paths
});

pub(super) fn read(args: Value, fixture: Option<u16>) -> Result<Value, String> {
    let Some(path) = ["id", "name"].iter().find_map(|key| {
        let alias = args[*key].as_str()?.trim();
        PATHS.get(&alias.to_ascii_lowercase())
    }) else {
        return Ok(Value::Null);
    };
    let bytes = crate::http::get_bytes(
        "www.pathofexile.com",
        path,
        fixture,
        "image/png",
        128 * 1024,
        Duration::from_secs(6),
    )?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || !imagesize::blob_size(&bytes)
            .is_ok_and(|size| (1..=512).contains(&size.width) && (1..=512).contains(&size.height))
    {
        return Ok(Value::Null);
    }
    Ok(Value::String(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes)
    )))
}

#[test]
fn currency_art_is_resolved_from_bundled_ids_only() {
    for (id, name) in [
        ("divine", "divine orb"),
        ("exalted", "exalted orb"),
        ("mirror", "mirror of kalandra"),
    ] {
        assert!(PATHS[id].starts_with("/gen/image/"));
        assert_eq!(PATHS[id], PATHS[name]);
    }
    assert_ne!(PATHS["divine"], PATHS["exalted"]);
    assert!(
        read(
            serde_json::json!({"id":"https://example.invalid/x.png"}),
            None
        )
        .unwrap()
        .is_null()
    );
}
