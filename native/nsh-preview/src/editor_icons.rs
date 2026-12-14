use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::Value;

static IMAGES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/shell-assets.json.icons"));
static OFFSETS: &[usize] = &include!(concat!(env!("OUT_DIR"), "/shell-assets.json.offsets"));

pub fn read(args: Value) -> Result<Value, String> {
    let ids = args["ids"]
        .as_array()
        .filter(|ids| ids.len() <= 32)
        .ok_or("Invalid icon batch")?;
    let mut images = serde_json::Map::new();
    for token in ids {
        let key = token.as_str().ok_or("Invalid icon ID")?;
        let id = key
            .parse::<usize>()
            .ok()
            .filter(|&id| id < OFFSETS.len() - 1)
            .ok_or("Unknown icon ID")?;
        let bytes = &IMAGES[OFFSETS[id]..OFFSETS[id + 1]];
        images.insert(
            key.to_owned(),
            Value::String(format!("data:image/webp;base64,{}", STANDARD.encode(bytes))),
        );
    }
    Ok(Value::Object(images))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolves_bundled_equipment_and_skill_icons_only() {
        let lookup: Value = serde_json::from_str(include_str!(concat!(
            env!("OUT_DIR"),
            "/shell-assets.json.lookup.json"
        )))
        .unwrap();
        let ids = [
            &lookup["skills"]["sparkplayer"],
            &lookup["equipment"]["thevertex"],
        ];
        let images = read(json!({"ids":ids})).unwrap();
        for key in ids {
            let url = images[key.as_str().unwrap()].as_str().unwrap();
            let bytes = STANDARD
                .decode(url.strip_prefix("data:image/webp;base64,").unwrap())
                .unwrap();
            assert_eq!(&bytes[8..12], b"WEBP");
        }
        assert!(read(json!({"ids":["../icon.webp"]})).is_err());
        assert!(read(json!({"ids":[OFFSETS.len().to_string()]})).is_err());
        assert!(read(json!({"ids":vec!["0"; 33]})).is_err());
    }
}
