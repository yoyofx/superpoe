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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sockets: Option<SocketEvidence>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SocketEvidence {
    runes: Vec<String>,
    modifiers: Vec<String>,
}

impl SocketEvidence {
    fn valid(&self) -> bool {
        let safe = |line: &str| {
            !line.is_empty()
                && line.len() <= 500
                && line.is_ascii()
                && !line.starts_with("---")
                && !line.chars().any(char::is_control)
                && !line.contains(['{', '}'])
        };
        (1..=6).contains(&self.runes.len())
            && self
                .runes
                .iter()
                .all(|rune| safe(rune) && !rune.contains(':'))
            && self.modifiers.len() <= 64
            && self.modifiers.iter().all(|line| safe(line))
            && (self.runes.iter().any(|name| name != "None") == !self.modifiers.is_empty())
    }
}

fn same_lines<'a>(
    left: impl Iterator<Item = &'a str>,
    right: impl Iterator<Item = &'a str>,
) -> bool {
    let mut left: Vec<_> = left.collect();
    let mut right: Vec<_> = right.collect();
    left.sort_unstable();
    right.sort_unstable();
    left == right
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
        let rune_modifiers = if let Some(sockets) = &self.evidence.sockets {
            if !sockets.valid() {
                return None;
            }
            lines.push(format!(
                "Sockets: {}",
                vec!["S"; sockets.runes.len()].join(" ")
            ));
            lines.extend(sockets.runes.iter().map(|name| format!("Rune: {name}")));
            sockets.modifiers.as_slice()
        } else {
            &[]
        };
        lines.push(format!(
            "Implicits: {}",
            self.implicit.len() + rune_modifiers.len()
        ));
        lines.extend(
            rune_modifiers
                .iter()
                .map(|line| format!("{{enchant}}{{rune}}{line}")),
        );
        lines.extend(self.implicit.iter().chain(self.explicit.iter()).cloned());
        if self.evidence.corrupted {
            lines.push("Corrupted".into());
        }
        let raw = lines.join("\n");
        valid_raw(&raw).then_some(raw)
    }

    pub fn normalize(&self, raw: &str, repo: &Path, runtime: &LuaRuntime) -> Option<CanonicalItem> {
        let normalized = run_lua(repo, runtime, false, |lua| {
            if let Some(sockets) = &self.evidence.sockets {
                if !sockets.modifiers.is_empty() {
                    let Some(lines) = lua.market_rune_lines(raw)? else {
                        return Ok(Err("PoB could not resolve the socketed augments".into()));
                    };
                    let Some(lines) = lines.as_array() else {
                        return Ok(Err("PoB could not resolve the socketed augments".into()));
                    };
                    if lines.iter().any(|line| line.as_str().is_none())
                        || !same_lines(
                            lines.iter().filter_map(Value::as_str),
                            sockets.modifiers.iter().map(String::as_str),
                        )
                    {
                        return Ok(Err(
                            "PoB rune effects differ from the official listing".into()
                        ));
                    }
                }
            }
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
        if let Some(sockets) = &self.evidence.sockets {
            let expected_sockets = vec!["S"; sockets.runes.len()].join(" ");
            let raw = reply["item"]["raw"].as_str()?;
            let names = raw.lines().filter_map(|line| line.strip_prefix("Rune: "));
            if !sockets.valid()
                || view["sockets"] != expected_sockets
                || !names.eq(sockets.runes.iter().map(String::as_str))
            {
                return None;
            }
        }
        let expected = self
            .implicit
            .iter()
            .map(|text| ("implicit", text))
            .chain(self.explicit.iter().map(|text| ("explicit", text)));
        let modifiers = &reply["item"]["modifierSupport"];
        let runes = self
            .evidence
            .sockets
            .as_ref()
            .map(|sockets| sockets.modifiers.as_slice())
            .unwrap_or(&[]);
        let count = runes.len() + self.implicit.len() + self.explicit.len();
        if let Some(modifiers) = modifiers.as_array() {
            if modifiers.len() != count
                || !modifiers
                    .iter()
                    .take(runes.len())
                    .all(|actual| actual["supported"] == true && actual["group"] == "rune")
                || !same_lines(
                    modifiers
                        .iter()
                        .take(runes.len())
                        .filter_map(|actual| actual["text"].as_str()),
                    runes.iter().map(String::as_str),
                )
                || !modifiers.iter().skip(runes.len()).zip(expected).all(
                    |(actual, (group, text))| {
                        actual["supported"] == true
                            && actual["group"] == group
                            && actual["text"] == text.as_str()
                    },
                )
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn evidence(value: Value) -> ItemEvidence {
        serde_json::from_value(value).unwrap()
    }

    fn input(evidence: &ItemEvidence) -> ItemInput<'_> {
        ItemInput {
            name: "Rune Test",
            base: "Bone Raiment",
            rarity: "Rare",
            item_level: Some(75),
            implicit: Cow::Borrowed(&[]),
            explicit: Cow::Borrowed(&[]),
            evidence,
        }
    }

    #[test]
    fn socket_snapshot_is_backward_compatible_and_fail_closed() {
        let old =
            evidence(json!({"quality":null,"corrupted":false,"identified":true,"complete":true}));
        assert!(!input(&old).raw().unwrap().contains("Sockets:"));
        let empty = evidence(
            json!({"quality":null,"corrupted":false,"identified":true,"complete":true,
            "sockets":{"runes":["None", "None"],"modifiers":[]}}),
        );
        assert!(
            input(&empty)
                .raw()
                .unwrap()
                .contains("Sockets: S S\nRune: None\nRune: None\nImplicits: 0")
        );
        for sockets in [
            json!({"runes": [], "modifiers": []}),
            json!({"runes": ["Iron Rune"], "modifiers": []}),
            json!({"runes": ["None"], "modifiers": ["+10 Life"]}),
            json!({"runes": ["Iron Rune\nCorrupted"], "modifiers": ["+10 Life"]}),
            json!({"runes": ["Iron Rune"], "modifiers": ["+10 Life\nCorrupted"]}),
        ] {
            let invalid = evidence(
                json!({"quality":null,"corrupted":false,"identified":true,"complete":true,"sockets":sockets}),
            );
            assert!(input(&invalid).raw().is_none());
        }
    }

    #[test]
    fn pinned_pob_round_trips_socketed_items_only_when_rune_effects_match() {
        let repo = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let runtime = Default::default();
        let snapshot = |rune: &str, modifiers: Value| {
            evidence(json!({
                "quality":null,"corrupted":false,"identified":true,"complete":true,
                "sockets":{"runes":[rune,"None"],"modifiers":modifiers}
            }))
        };
        let empty = snapshot("None", json!([]));
        let empty_item = input(&empty);
        let normalized = empty_item
            .normalize(&empty_item.raw().unwrap(), &repo, &runtime)
            .unwrap();
        assert!(
            normalized
                .raw()
                .contains("Sockets: S S\nRune: None\nRune: None")
        );

        let matching = snapshot(
            "Greater Iron Rune",
            json!([
                "18% increased Armour, Evasion and Energy Shield",
                "Bonded: +20 to maximum Life",
                "Bonded: +20 to maximum Mana"
            ]),
        );
        let matching_item = input(&matching);
        let normalized = matching_item
            .normalize(&matching_item.raw().unwrap(), &repo, &runtime)
            .unwrap();
        assert!(
            normalized
                .raw()
                .contains("Rune: Greater Iron Rune\nRune: None")
        );
        for (rune, modifiers) in [
            (
                "Unknown Rune",
                json!([
                    "18% increased Armour, Evasion and Energy Shield",
                    "Bonded: +20 to maximum Life",
                    "Bonded: +20 to maximum Mana"
                ]),
            ),
            (
                "Greater Iron Rune",
                json!([
                    "19% increased Armour, Evasion and Energy Shield",
                    "Bonded: +20 to maximum Life",
                    "Bonded: +20 to maximum Mana"
                ]),
            ),
            (
                "Greater Iron Rune",
                json!(["18% increased Armour, Evasion and Energy Shield"]),
            ),
        ] {
            let invalid = snapshot(rune, modifiers);
            let item = input(&invalid);
            assert!(
                item.normalize(&item.raw().unwrap(), &repo, &runtime)
                    .is_none()
            );
        }
    }
}
