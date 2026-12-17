use crate::{http, library};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::mpsc,
    thread,
    time::Duration,
};

const LIMIT: usize = 4_000_000;
#[derive(Deserialize)]
struct Pins {
    revision: String,
    digests: BTreeMap<String, String>,
}

fn verified(text: &str, digest: &str) -> bool {
    format!("{:x}", Sha256::digest(text.as_bytes())) == digest
}

fn cached(path: &Path, digest: &str) -> Option<String> {
    library::read_text(path, LIMIT as u64)
        .ok()
        .filter(|text| verified(text, digest))
}

// Never block the Win32 message pump on network access. Each table can arrive independently.
pub(super) fn load(directory: PathBuf) -> mpsc::Receiver<(String, String)> {
    let pins: Pins = serde_json::from_str(include_str!("../../../../electron/gameRadarRules.json"))
        .expect("invalid radar rule pins");
    let (tx, rx) = mpsc::channel();
    for (source, digest) in pins.digests {
        let tx = tx.clone();
        let revision = &pins.revision;
        let cache = directory.join(format!("{source}-{revision}.json"));
        let local = directory.join(format!("{source}.txt"));
        let path = format!("/gordin/gamehelper2/{revision}/Plugins/Radar/{source}.txt");
        thread::spawn(move || {
            let contents = cached(&cache, &digest)
                .or_else(|| cached(&local, &digest))
                .or_else(|| {
                    let bytes = http::get_bytes(
                        "raw.githubusercontent.com",
                        &path,
                        None,
                        "text/plain",
                        LIMIT,
                        Duration::from_secs(10),
                    )
                    .ok()?;
                    let text = String::from_utf8(bytes).ok()?;
                    if !verified(&text, &digest) {
                        return None;
                    }
                    let _ = library::write_atomic(&cache, text.as_bytes());
                    Some(text)
                });
            if let Some(text) = contents {
                let _ = tx.send((source, text));
            } else {
                log::warn!("Radar rule table unavailable or invalid: {source}");
            }
        });
    }
    rx
}

#[test]
fn only_accepts_pinned_rule_bytes() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("rules.txt");
    let hash = format!("{:x}", Sha256::digest(b"{}"));
    library::write_atomic(&file, b"{}").unwrap();
    assert_eq!(cached(&file, &hash).as_deref(), Some("{}"));
    library::write_atomic(&file, b"{}\n").unwrap();
    assert!(cached(&file, &hash).is_none());
}
