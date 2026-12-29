//! Import public PoE2 character exports through the fixed poe.ninja API.
use crate::{bind, http, library};
use base64::{
    Engine,
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
};
use flate2::{Decompress, FlushDecompress, Status};
use html5ever::{parse_document, tendril::TendrilSink};
use markup5ever_rcdom::{NodeData, RcDom};
use nsh_engine::HostChannel;
use percent_encoding::percent_decode_str;
use serde_json::{Value, json};
use std::time::Duration;
use url::{Position, Url};

const HOST: &str = "poe.ninja";
const MAX_LINK: u64 = 2048;
const MAX_RESPONSE: usize = 10_000_000;
const MAX_EVENTS: usize = 64 * 1024;
const MAX_CODE: usize = 2_000_000;
const NOT_FOUND: &str = "poe.ninja could not find this character";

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

    fn page_url(&self) -> Url {
        let mut url = Url::parse("https://poe.ninja/poe2/profile").unwrap();
        url.path_segments_mut().unwrap().extend([
            self.account.as_str(),
            &self.league,
            "character",
            &self.name,
        ]);
        url
    }

    fn version(&self, fixture: Option<u16>) -> Result<String, &'static str> {
        let mut url = Url::parse("https://poe.ninja/api/events").unwrap();
        url.query_pairs_mut()
            .append_pair("account", &self.account)
            .append_pair("game", "poe2")
            .append_pair("league", &self.league)
            .append_pair("name", &self.name)
            .append_pair("view", "character");
        let mut pending = Vec::new();
        let mut version = None;
        let result = http::get_events(
            HOST,
            &url[Position::BeforePath..],
            fixture,
            MAX_EVENTS,
            Duration::from_secs(12),
            |chunk| {
                for part in chunk.split_inclusive(|b| matches!(b, b'\r' | b'\n')) {
                    pending.extend_from_slice(part);
                    if matches!(part.last(), Some(b'\r' | b'\n')) {
                        version = event_version(&pending);
                        if version.is_some() {
                            return true;
                        }
                        pending.clear();
                    }
                }
                false
            },
        );
        if result == Err(http::NOT_FOUND) {
            return Err(NOT_FOUND);
        }
        // Version zero selects the current public export if the stream is unavailable.
        version.unwrap_or_else(|| Ok("0".into()))
    }

    fn export_url(&self, version: &str) -> Url {
        let mut url =
            Url::parse("https://poe.ninja/api/protected/characters/poe2/profile/characters")
                .unwrap();
        url.path_segments_mut().unwrap().extend([
            self.account.as_str(),
            &self.league,
            &self.name,
            "pob-export",
            version,
        ]);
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

fn event_version(line: &[u8]) -> Option<Result<String, &'static str>> {
    let payload: Value = serde_json::from_slice(line.strip_prefix(b"data:")?).ok()?;
    if payload["type"] == "notfound" {
        return Some(Err(NOT_FOUND));
    }
    let version = match &payload["version"] {
        Value::Number(n) if n.is_i64() || n.is_u64() => n.to_string(),
        Value::String(s)
            if (1..=128).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')) =>
        {
            s.clone()
        }
        _ => return None,
    };
    Some(Ok(version))
}

fn is_build_code(code: &str) -> bool {
    if !(8..=MAX_CODE).contains(&code.len()) {
        return false;
    }
    let engine = if code.ends_with('=') {
        URL_SAFE
    } else {
        URL_SAFE_NO_PAD
    };
    let Ok(bytes) = engine.decode(code) else {
        return false;
    };
    // Require the zlib end marker (including checksum), not just a plausible XML prefix.
    let mut decoder = Decompress::new(true);
    let mut xml = Vec::new();
    loop {
        xml.reserve(8192);
        let consumed = decoder.total_in();
        let produced = xml.len();
        let status =
            decoder.decompress_vec(&bytes[consumed as usize..], &mut xml, FlushDecompress::None);
        if xml.len() as u64 > library::MAX_BUILD_BYTES {
            return false;
        }
        match status {
            Ok(Status::StreamEnd) if decoder.total_in() as usize == bytes.len() => break,
            Ok(Status::Ok | Status::BufError)
                if decoder.total_in() > consumed || xml.len() > produced =>
            {
                continue;
            }
            _ => return false,
        }
    }
    let Ok(xml) = std::str::from_utf8(&xml) else {
        return false;
    };
    let mut xml = xml.trim_start_matches('\u{feff}').trim();
    if xml.starts_with("<?xml") {
        let Some((_, body)) = xml.split_once("?>") else {
            return false;
        };
        xml = body.trim_start();
    }
    [
        ("<PathOfBuilding2", "</PathOfBuilding2>"),
        ("<PathOfBuilding", "</PathOfBuilding>"),
    ]
    .into_iter()
    .any(|(open, close)| {
        xml.strip_prefix(open).is_some_and(|rest| {
            rest == "/>"
                || ((rest.starts_with('>') || rest.starts_with(char::is_whitespace))
                    && rest.ends_with(close))
        })
    })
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
                    .filter(|v| is_build_code(v))
                    .map(str::to_owned);
            }
        }
        nodes.extend(node.children.borrow().iter().rev().cloned());
    }
    None
}

fn import(args: &Value, fixture: Option<u16>) -> Result<Value, String> {
    let character = Character::parse(crate::required_string(args, "url", MAX_LINK)?)?;
    let source = character.page_url();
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
    let version = character.version(fixture)?;
    let payload: Value = get(&character.export_url(&version), "application/json")
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let model = &payload["charModel"];
    let code = payload["data"]["export"]
        .as_str()
        .or_else(|| {
            model["pathOfBuildingExport"]
                .as_str()
                .filter(|_| payload["type"] == "found")
        })
        .map(str::trim)
        .filter(|code| payload["ok"] != false && is_build_code(code));
    let page_export;
    let code = match code {
        Some(code) => code,
        None => {
            let page =
                get(&source, "text/html").map_err(|_| "poe.ninja could not load this character")?;
            page_export =
                page_code(std::str::from_utf8(&page).map_err(|_| "Invalid poe.ninja page")?)
                    .ok_or(
                        "No public PoB export found on poe.ninja. Import the PoB code manually.",
                    )?;
            &page_export
        }
    };
    let name = model["name"]
        .as_str()
        .map(str::trim)
        .filter(|name| {
            payload["type"] == "found" && !name.is_empty() && !name.chars().any(char::is_control)
        })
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

    fn encoded(xml: &str) -> String {
        let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(xml.as_bytes()).unwrap();
        URL_SAFE.encode(encoder.finish().unwrap())
    }

    #[test]
    fn only_complete_compressed_pob_documents_are_accepted() {
        let code = encoded("<?xml version=\"1.0\"?>\n<PathOfBuilding2><Build/></PathOfBuilding2>");
        assert!(is_build_code(&code));
        assert!(is_build_code(code.trim_end_matches('=')));
        let large = format!("<PathOfBuilding2>{}</PathOfBuilding2>", " ".repeat(50_000));
        assert!(is_build_code(&encoded(&large)));
        let mut truncated = URL_SAFE.decode(&code).unwrap();
        truncated.pop();
        assert!(!is_build_code(&URL_SAFE.encode(truncated)));
        assert!(!is_build_code("eNrt-valid_fixture"));
        assert!(!is_build_code(&encoded("<html><PathOfBuilding2/></html>")));
        assert!(!is_build_code(&encoded("<PathOfBuilding2><Build/>")));
        assert!(!is_build_code(&encoded(
            "<PathOfBuilding21></PathOfBuilding21>"
        )));
    }

    #[test]
    fn public_import_is_bounded_and_does_not_follow_redirects_or_send_credentials() {
        let fixture = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = fixture.local_addr().unwrap().port();
        let code = encoded("<PathOfBuilding2><Build/></PathOfBuilding2>");
        let export = json!({"ok": true, "data": {"export": code}}).to_string();
        let legacy = json!({"type":"found", "charModel":{"name":"Offline build", "pathOfBuildingExport":code}}).to_string();
        let html = format!(
            r#"<input readonly aria-label="Import Code For Path of Building" value=" {code} ">"#
        );
        let events = |name| {
            format!(
                "/api/events?account=fixture-0001&game=poe2&league=fixture-league&name={name}&view=character"
            )
        };
        let api = |name, version| {
            format!(
                "/api/protected/characters/poe2/profile/characters/fixture-0001/fixture-league/{name}/pob-export/{version}"
            )
        };
        let profile = |name| format!("/poe2/profile/fixture-0001/fixture-league/character/{name}");
        let unicode = "%E7%8C%8E%E4%BA%BA";
        let responses = [
            (
                events(unicode),
                200,
                ": heartbeat\r\ndata: ???\r\n\r\ndata: {\"version\":324381537}\r\n\r\n".into(),
            ),
            (api(unicode, "324381537"), 200, export),
            (events("legacy"), 302, String::new()),
            (api("legacy", "0"), 200, legacy),
            (
                events("page"),
                200,
                "data: {\"version\":\"v_12\"}\n\n".into(),
            ),
            (api("page", "v_12"), 302, String::new()),
            (profile("page"), 200, html),
            (events("bad"), 200, "data: {\"version\":\"..\"}\n\n".into()),
            (
                api("bad", "0"),
                200,
                r#"{"ok":true,"data":{"export":"eNrt-invalid_fixture"}}"#.into(),
            ),
            (
                profile("bad"),
                200,
                format!(r#"<input aria-label="Import code for Path of Building" value="{code}">"#),
            ),
            (
                events("missing"),
                200,
                "data: {\"type\":\"notfound\"}\n\n".into(),
            ),
            (events("unknown"), 404, String::new()),
            (
                events("oversized"),
                200,
                "x".repeat(MAX_EVENTS + 1) + "\ndata: {\"version\":5}\n",
            ),
            (api("oversized", "0"), 200, "x".repeat(17)),
        ];
        let server = thread::spawn(move || {
            let mut live_stream = None;
            for (expected, status, body) in responses {
                let (mut client, _) = fixture.accept().unwrap();
                drop(live_stream.take());
                client
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let header = BufReader::new(&client)
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|line| !line.is_empty())
                    .collect::<Vec<_>>();
                assert_eq!(header[0].split_whitespace().nth(1), Some(expected.as_str()));
                assert!(!header.iter().any(|line| {
                    let key = line.split(':').next().unwrap_or_default();
                    key.eq_ignore_ascii_case("Cookie") || key.eq_ignore_ascii_case("Authorization")
                }));
                let mime = if expected.starts_with("/api/events?") {
                    assert!(
                        header
                            .iter()
                            .any(|line| line.eq_ignore_ascii_case("Accept: text/event-stream"))
                    );
                    "text/event-stream"
                } else if expected.starts_with("/poe2/profile/") {
                    "text/html"
                } else {
                    "application/json"
                };
                if expected == events(unicode) {
                    // A real SSE response stays open: don't end it until the export request arrives.
                    write!(client, "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nTransfer-Encoding: chunked\r\nSet-Cookie: fixture=discard\r\n\r\n").unwrap();
                    for chunk in body.as_bytes().chunks(13) {
                        write!(client, "{:x}\r\n", chunk.len()).unwrap();
                        client.write_all(chunk).unwrap();
                        client.write_all(b"\r\n").unwrap();
                    }
                    live_stream = Some(client);
                    continue;
                }
                let location = if status == 302 {
                    "Location: /unexpected\r\n"
                } else {
                    ""
                };
                write!(client, "HTTP/1.1 {status} Fixture\r\n{location}Content-Type: {mime}\r\nContent-Length: {}\r\nSet-Cookie: fixture=discard\r\nConnection: close\r\n\r\n", body.len()).unwrap();
                let _ = client.write_all(body.as_bytes());
            }
        });
        let link = |name: &str| json!({"url":format!("https://ninja.710421059.xyz/poe2/builds/fixture-league/character/fixture-0001/{name}/passive-tree?ignored=1#fragment")});
        assert_eq!(
            import(&link("猎人"), Some(port)).unwrap(),
            json!({"code":code, "suggestedName":"猎人",
                "sourceUrl":format!("https://poe.ninja{}", profile(unicode))})
        );
        assert_eq!(
            import(&link("legacy"), Some(port)).unwrap()["suggestedName"],
            "Offline build"
        );
        assert_eq!(import(&link("page"), Some(port)).unwrap()["code"], code);
        assert!(import(&link("bad"), Some(port)).is_err());
        for name in ["missing", "unknown"] {
            assert_eq!(import(&link(name), Some(port)).unwrap_err(), NOT_FOUND);
        }
        let character = Character::parse(link("oversized")["url"].as_str().unwrap()).unwrap();
        let version = character.version(Some(port)).unwrap();
        assert_eq!(version, "0");
        assert!(
            http::get_bytes(
                HOST,
                character.export_url(&version).path(),
                Some(port),
                "application/json",
                16,
                Duration::from_secs(5),
            )
            .is_err()
        );
        server.join().unwrap();
    }
}
