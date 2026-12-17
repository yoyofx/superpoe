//! Import public PoE2 character exports through the fixed poe.ninja API.
use crate::{bind, http, is_encoded_pob_code};
use html5ever::{parse_document, tendril::TendrilSink};
use markup5ever_rcdom::{NodeData, RcDom};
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

// Only read server-rendered export fields. Do not execute page code or open a WebView.
fn page_code(html: &str) -> Option<String> {
    let dom = parse_document(RcDom::default(), Default::default()).one(html);
    let mut nodes = vec![dom.document.clone()];
    while let Some(node) = nodes.pop() {
        if let NodeData::Element { name, attrs, .. } = &node.data
            && name.local.as_ref() == "input"
            && name.ns.as_ref() == "http://www.w3.org/1999/xhtml"
        {
            let attrs = attrs.borrow();
            let attr = |key: &str| {
                attrs
                    .iter()
                    .find(|a| a.name.local.as_ref() == key)
                    .map(|a| a.value.as_ref())
            };
            if attr("readonly").is_some()
                && attr("aria-label").is_some_and(|label| {
                    label.eq_ignore_ascii_case("Import code for Path of Building")
                })
            {
                return attr("value")
                    .map(str::trim)
                    .filter(|v| v.len() <= 2_000_000 && is_encoded_pob_code(v))
                    .map(str::to_owned);
            }
        }
        nodes.extend(node.children.borrow().iter().rev().cloned());
    }
    None
}

fn import(args: &Value, fixture: Option<u16>) -> Result<Value, String> {
    let character = Character::parse(crate::required_string(args, "url", MAX_LINK)?)?;
    let source = character.url(false);
    if source.as_str().len() as u64 > MAX_LINK {
        return Err("The canonical poe.ninja link exceeds the supported size".into());
    }
    let get = |url: &Url, accept: &str| {
        http::get_bytes(
            HOST,
            url.path(),
            fixture,
            accept,
            MAX_RESPONSE,
            Duration::from_secs(20),
        )
    };
    let payload: Value = get(&character.url(true), "application/json")
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let model = &payload["charModel"];
    let code = model["pathOfBuildingExport"]
        .as_str()
        .map(str::trim)
        .filter(|code| {
            payload["type"] == "found" && code.len() <= 2_000_000 && is_encoded_pob_code(code)
        })
        .map(str::to_owned);
    let code = match code {
        Some(code) => code,
        None => {
            let page =
                get(&source, "text/html").map_err(|_| "poe.ninja could not load this character")?;
            page_code(std::str::from_utf8(&page).map_err(|_| "Invalid poe.ninja page")?)
                .ok_or("No public PoB export found on poe.ninja. Import the PoB code manually.")?
        }
    };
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    #[test]
    fn public_import_is_bounded_and_does_not_follow_redirects_or_send_credentials() {
        let fixture = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = fixture.local_addr().unwrap().port();
        let api = "/poe2/api/profile/characters/fixture-0001/fixture-league/";
        let server = thread::spawn(move || {
            let mut seen = Vec::new();
            for _ in 0..6 {
                let (mut client, _) = fixture.accept().unwrap();
                client
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&client);
                let mut header = String::new();
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap() > 0 && line != "\r\n" {
                    header.push_str(&line);
                    line.clear();
                }
                let path = header.split_whitespace().nth(1).unwrap().to_owned();
                assert!(!header.lines().any(|line| {
                    let key = line.split(':').next().unwrap_or_default();
                    key.eq_ignore_ascii_case("Cookie") || key.eq_ignore_ascii_case("Authorization")
                }));
                if path == format!("{api}redirect/model/0") || path == format!("{api}page/model/0")
                {
                    write!(client, "HTTP/1.1 302 Found\r\nLocation: {api}unexpected/model/0\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                } else if path.starts_with("/poe2/profile/") {
                    let body = if path.ends_with("/page") {
                        r#"<input readonly aria-label="Import Code For Path of Building" value=" eNrt-HTML_export ">"#
                    } else {
                        r#"<input aria-label="Import code for Path of Building" value="untrusted">"#
                    };
                    write!(client, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                } else {
                    let body = json!({"type":"found", "charModel":{"name":"Offline build", "pathOfBuildingExport":"eNrt-valid_fixture"}}).to_string();
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nSet-Cookie: fixture=discard\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    client.write_all(response.as_bytes()).unwrap();
                }
                seen.push(path);
            }
            seen
        });
        let link = |name: &str| json!({"url":format!("https://ninja.710421059.xyz/poe2/builds/fixture-league/character/fixture-0001/{name}/passive-tree?ignored=1#fragment")});
        let result = import(&link("猎人"), Some(port)).unwrap();
        assert_eq!(
            result,
            json!({"code":"eNrt-valid_fixture", "suggestedName":"Offline build",
            "sourceUrl":"https://poe.ninja/poe2/profile/fixture-0001/fixture-league/character/%E7%8C%8E%E4%BA%BA"})
        );
        assert!(import(&link("redirect"), Some(port)).is_err());
        assert_eq!(
            import(&link("page"), Some(port)).unwrap()["code"],
            "eNrt-HTML_export"
        );
        assert!(
            http::get_bytes(
                HOST,
                &format!("{api}oversized/model/0"),
                Some(port),
                "application/json",
                16,
                Duration::from_secs(5)
            )
            .is_err()
        );
        assert_eq!(
            server.join().unwrap(),
            [
                format!("{api}%E7%8C%8E%E4%BA%BA/model/0"),
                format!("{api}redirect/model/0"),
                "/poe2/profile/fixture-0001/fixture-league/character/redirect".into(),
                format!("{api}page/model/0"),
                "/poe2/profile/fixture-0001/fixture-league/character/page".into(),
                format!("{api}oversized/model/0")
            ]
        );
    }
}
