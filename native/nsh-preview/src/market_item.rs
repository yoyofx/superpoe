//! Convert a verified, losslessly representable Fetch snapshot through the pinned PoB runtime.
use crate::{LuaRuntime, library, run_lua};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{borrow::Cow, path::Path};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemEvidence {
    pub quality: Option<u8>,
    pub corrupted: bool,
    pub identified: bool,
    pub complete: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CanonicalItem {
    format: String,
    raw: String,
    fingerprint: String,
    pob_version: String,
    game_data_version: String,
}

impl CanonicalItem {
    pub fn raw(&self) -> &str {
        &self.raw
    }

    pub fn fingerprint(&self) -> &str {
        &self.fingerprint
    }

    pub fn into_raw(self) -> String {
        self.raw
    }

    pub fn valid(&self) -> bool {
        self.format == "pob2-item"
            && valid_raw(&self.raw)
            && self.fingerprint == fingerprint(&self.raw)
            && !self.pob_version.is_empty()
            && !self.game_data_version.is_empty()
    }
}

fn valid_raw(raw: &str) -> bool {
    !raw.trim().is_empty() && raw.len() <= 100_000
}

pub(super) fn fingerprint(raw: &str) -> String {
    format!(
        "{:x}",
        Sha256::digest(raw.replace("\r\n", "\n").trim().as_bytes())
    )
}

pub(super) fn canonical_item(raw: String, repo: &Path) -> Option<CanonicalItem> {
    let lock: Value = serde_json::from_str(
        &library::read_text(&repo.join("pob-runtime.lock.json"), 64_000).ok()?,
    )
    .ok()?;
    let manifest: Value = serde_json::from_str(
        &library::read_text(&repo.join("public/pob-lua/manifest.json"), 1_000_000).ok()?,
    )
    .ok()?;
    let commit = lock["pob"]["commit"].as_str()?;
    let pob_version = lock["pob"]["version"].as_str()?.to_owned();
    if manifest["pob"]["commit"] != commit || manifest["pob"]["version"] != pob_version {
        return None;
    }
    Some(CanonicalItem {
        format: "pob2-item".into(),
        fingerprint: fingerprint(&raw),
        raw,
        pob_version,
        game_data_version: manifest["version"].as_str()?.to_owned(),
    })
}

// The game item must already be in the pinned PoB runtime's stable canonical form.
pub(super) fn replay_canonical_item(
    raw: &str,
    repo: &Path,
    runtime: &LuaRuntime,
) -> Result<Option<Value>, String> {
    if !valid_raw(raw) {
        return Ok(None);
    }
    // An unsupported item can be skipped; a transport failure aborts the restore.
    let reply = run_lua(repo, runtime, false, |lua| {
        lua.normalize_item(raw)
            .map(|reply| Ok(reply.unwrap_or(Value::Null)))
    })?;
    Ok((reply["item"]["raw"] == raw && reply["view"]["identified"] == true).then_some(reply))
}

pub struct ItemInput<'a> {
    pub name: &'a str,
    pub base: &'a str,
    pub rarity: &'a str,
    pub item_level: Option<u16>,
    pub implicit: Cow<'a, [String]>,
    pub explicit: Cow<'a, [String]>,
    pub evidence: &'a ItemEvidence,
}

impl ItemInput<'_> {
    pub fn raw(&self) -> Option<String> {
        if !self.evidence.complete || !self.evidence.identified || self.base.is_empty() {
            return None;
        }
        let safe = |line: &str| {
            !line.is_empty()
                && line.is_ascii()
                && !line.starts_with("---")
                && !line.contains(['{', '}', ':'])
                && !matches!(line, "Corrupted" | "Unidentified" | "Mirrored" | "Split")
        };
        if !safe(self.base)
            || !self
                .implicit
                .iter()
                .chain(self.explicit.iter())
                .all(|line| safe(line))
        {
            return None;
        }
        let rarity = self.rarity.to_ascii_uppercase();
        let mut lines = vec![format!("Rarity: {rarity}")];
        match rarity.as_str() {
            "RARE" | "UNIQUE" | "RELIC" if self.name != self.base && safe(self.name) => {
                lines.push(self.name.into())
            }
            "NORMAL" if self.name.is_empty() || self.name == self.base => {}
            _ => return None,
        }
        lines.push(self.base.into());
        if let Some(level) = self.item_level {
            lines.push(format!("Item Level: {level}"));
        }
        if let Some(quality) = self.evidence.quality {
            lines.push(format!("Quality: {quality}"));
        }
        lines.push(format!("Implicits: {}", self.implicit.len()));
        lines.extend(self.implicit.iter().chain(self.explicit.iter()).cloned());
        if self.evidence.corrupted {
            lines.push("Corrupted".into());
        }
        let raw = lines.join("\n");
        valid_raw(&raw).then_some(raw)
    }

    pub fn normalize(&self, raw: &str, repo: &Path, runtime: &LuaRuntime) -> Option<CanonicalItem> {
        let normalized = run_lua(repo, runtime, false, |lua| {
            let first = match lua.normalize_item(raw)? {
                Ok(first) => first,
                Err(error) => return Ok(Err(error)),
            };
            let Some(canonical) = self.checked_raw(&first) else {
                return Ok(Err(
                    "PoB changed or did not recognize part of the item".into()
                ));
            };
            let second = match lua.normalize_item(canonical)? {
                Ok(second) => second,
                Err(error) => return Ok(Err(error)),
            };
            if self.checked_raw(&second) != Some(canonical) {
                return Ok(Err("PoB item raw did not survive a round trip".into()));
            }
            Ok(Ok(first))
        })
        .ok()?;
        let raw = self.checked_raw(&normalized)?.to_owned();
        canonical_item(raw, repo)
    }

    fn checked_raw<'a>(&self, reply: &'a Value) -> Option<&'a str> {
        let view = &reply["view"];
        if reply["item"]["format"] != "pob2-item"
            || view["baseType"] != self.base
            || view["rarity"] != self.rarity.to_ascii_uppercase()
            || view["identified"] != true
            || view["corrupted"] != self.evidence.corrupted
            || self
                .item_level
                .is_some_and(|level| view["itemLevel"].as_f64() != Some(f64::from(level)))
            || self
                .evidence
                .quality
                .is_some_and(|quality| view["quality"].as_f64() != Some(f64::from(quality)))
            || (matches!(
                self.rarity.to_ascii_uppercase().as_str(),
                "RARE" | "UNIQUE" | "RELIC"
            ) && view["name"] != self.name)
        {
            return None;
        }
        let expected = self
            .implicit
            .iter()
            .map(|text| ("implicit", text))
            .chain(self.explicit.iter().map(|text| ("explicit", text)));
        let modifiers = &reply["item"]["modifierSupport"];
        let count = self.implicit.len() + self.explicit.len();
        if let Some(modifiers) = modifiers.as_array() {
            if modifiers.len() != count
                || !modifiers
                    .iter()
                    .zip(expected)
                    .all(|(actual, (group, text))| {
                        actual["supported"] == true
                            && actual["group"] == group
                            && actual["text"] == text.as_str()
                    })
            {
                return None;
            }
        } else if count != 0
            || !modifiers
                .as_object()
                .is_some_and(|fields| fields.is_empty())
        {
            return None;
        }
        reply["item"]["raw"].as_str().filter(|raw| valid_raw(raw))
    }
}
