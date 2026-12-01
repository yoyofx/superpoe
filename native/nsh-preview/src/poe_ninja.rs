//! Import public PoE2 character exports through the fixed poe.ninja API.
use crate::{bind, http, is_encoded_pob_code};
use nsh_engine::HostChannel;
use percent_encoding::percent_decode_str;
use serde_json::{Value, json};
use std::time::Duration;
use url::Url;

const HOST: &str = "poe.ninja";
const MAX_LINK: u64 = 2048;
const MAX_RESPONSE: usize = 10_000_000;

struct Character {
    account: String,
    league: String,
    name: String,
}

impl Character {
    fn parse(value: &str) -> Result<Self, &'static str> {
        let link = Url::parse(value.trim()).map_err(|_| "Invalid poe.ninja character link")?;
        if link.scheme() != "https"
            || link.port().is_some()
            || !link.username().is_empty()
            || link.password().is_some()
            || !matches!(
                link.host_str(),
                Some("poe.ninja" | "www.poe.ninja" | "ninja.710421059.xyz")
            )
        {
            return Err("Only HTTPS poe.ninja character links are supported");
        }
        let mut segments: Vec<_> = link
            .path_segments()
            .into_iter()
            .flatten()
            .filter(|segment| !segment.is_empty())
            .collect();
        if segments.len() == 7 && segments.last() == Some(&"passive-tree") {
            segments.pop();
        }
        let (account, league, name) = match segments.as_slice() {
            ["poe2", "profile", account, league, "character", name]
            | ["poe2", "builds", league, "character", account, name] => (account, league, name),
            _ => return Err("Only poe.ninja PoE2 character links are supported"),
        };
        Ok(Self {
            account: decode(account)?,
            league: decode(league)?,
            name: decode(name)?,
        })
    }

    fn url(&self, api: bool) -> Url {
        let mut url = Url::parse("https://poe.ninja").expect("fixed origin");
        {
            let mut path = url.path_segments_mut().expect("hierarchical origin");
            path.clear().push("poe2");
            if api {
                path.extend([
                    "api",
                    "profile",
                    "characters",
                    &self.account,
                    &self.league,
                    &self.name,
                    "model",
                    "0",
                ]);
            } else {
                path.extend([
                    "profile",
                    &self.account,
                    &self.league,
                    "character",
                    &self.name,
                ]);
            }
        }
        url
    }
}

fn decode(segment: &str) -> Result<String, &'static str> {
    let invalid = "Invalid poe.ninja character link segment";
    let bytes = segment.as_bytes();
    if bytes.iter().enumerate().any(|(index, byte)| {
        *byte == b'%'
            && !bytes
                .get(index + 1..index + 3)
                .is_some_and(|pair| pair.iter().all(u8::is_ascii_hexdigit))
    }) {
        return Err(invalid);
    }
    let text = percent_decode_str(segment)
        .decode_utf8()
        .map_err(|_| invalid)?;
    if text.trim().is_empty()
        || matches!(text.as_ref(), "." | "..")
        || text
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\'))
    {
        return Err(invalid);
    }
    Ok(text.into_owned())
}

fn import(args: &Value, fixture: Option<u16>) -> Result<Value, String> {
    let character = Character::parse(crate::required_string(args, "url", MAX_LINK)?)?;
    let source = character.url(false);
    if source.as_str().len() as u64 > MAX_LINK {
        return Err("The canonical poe.ninja link exceeds the supported size".into());
    }
    let bytes = http::get_bytes(
        HOST,
        character.url(true).path(),
        fixture,
        "application/json",
        MAX_RESPONSE,
        Duration::from_secs(20),
    )
    .map_err(|_| "poe.ninja could not load this character")?;
    let payload: Value =
        serde_json::from_slice(&bytes).map_err(|_| "poe.ninja returned invalid character data")?;
    let model = &payload["charModel"];
    let code = model["pathOfBuildingExport"]
        .as_str()
        .unwrap_or_default()
        .trim();
    if payload["type"] != "found" || !is_encoded_pob_code(code) {
        return Err("This poe.ninja character has no usable Path of Building code".into());
    }
    let name = model["name"]
        .as_str()
        .map(str::trim)
        .filter(|name| !name.is_empty() && !name.chars().any(char::is_control))
        .unwrap_or(character.name.trim());
    let mut name = name.to_owned();
    let end = name
        .char_indices()
        .scan(0, |count, (index, c)| {
            *count += c.len_utf16();
            Some((index, *count))
        })
        .find(|(_, count)| *count > 80)
        .map(|(index, _)| index)
        .unwrap_or(name.len());
    name.truncate(end);
    Ok(json!({"code": code, "sourceUrl": source.as_str(), "suggestedName": name.trim_end()}))
}

pub fn install(host: &HostChannel, fixture: Option<u16>) {
    bind(host, "build.importPoeNinja", move |args| {
        import(&args, fixture)
    });
}
