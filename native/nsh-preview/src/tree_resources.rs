//! Restrict the WKWebView scheme to the packaged canvas and its static assets.
use percent_encoding::percent_decode_str;
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};

#[cfg(target_os = "macos")]
pub const SCHEME: &str = "superpoe-tree";
pub const PAGE: &str = "superpoe-tree://local/index.html";
const MAX_RESOURCE_BYTES: u64 = 16 * 1024 * 1024;

fn relative_path(url: &str) -> Option<(PathBuf, &'static str)> {
    let path = url.strip_prefix("superpoe-tree://local/")?;
    if path.contains(['?', '#'])
        || !(path == "index.html" || path.starts_with("assets/") || path.starts_with("data/"))
    {
        return None;
    }
    let mut relative = PathBuf::new();
    for component in path.split('/') {
        let component = percent_decode_str(component).decode_utf8().ok()?;
        if component.is_empty()
            || matches!(component.as_ref(), "." | "..")
            || component
                .chars()
                .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':'))
        {
            return None;
        }
        relative.push(component.as_ref());
    }
    let mime = match relative.extension()?.to_str()? {
        "html" if path == "index.html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "webp" => "image/webp",
        _ => return None,
    };
    Some((relative, mime))
}

pub fn read_resource(root: &Path, url: &str) -> Option<(Vec<u8>, &'static str)> {
    let (relative, mime) = relative_path(url)?;
    let file = root.join(relative).canonicalize().ok()?;
    if !file.starts_with(root) || !file.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(file)
        .ok()?
        .take(MAX_RESOURCE_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= MAX_RESOURCE_BYTES).then_some((bytes, mime))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_only_packaged_routes_and_known_media_types() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        std::fs::write(root.join("index.html"), "fixture").unwrap();
        assert_eq!(
            read_resource(&root, PAGE),
            Some((b"fixture".to_vec(), "text/html; charset=utf-8"))
        );
        assert_eq!(
            relative_path("superpoe-tree://local/assets/image.webp")
                .unwrap()
                .1,
            "image/webp"
        );
        for invalid in [
            "https://local/index.html",
            "superpoe-tree://elsewhere/index.html",
            "superpoe-tree://local/data/not.html",
            "superpoe-tree://local/data/%2e%2e/index.html",
            "superpoe-tree://local/assets/a%2fb.js",
            "superpoe-tree://local/assets/a%5cb.js",
            "superpoe-tree://local/assets/a.js?token=1",
            "superpoe-tree://local/index.html#other",
        ] {
            assert!(relative_path(invalid).is_none(), "{invalid}");
        }
        assert!(read_resource(&root, "superpoe-tree://local/data/missing.json").is_none());
    }
}
