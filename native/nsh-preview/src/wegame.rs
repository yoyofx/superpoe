//! Convert a WeGame PoE2 share link using PoE2DB's existing two-request contract.
use crate::{bind, http, is_encoded_pob_code, required_string};
use html5ever::{parse_document, tendril::TendrilSink};
use markup5ever_rcdom::{NodeData, RcDom};
use nsh_engine::HostChannel;
use serde_json::{Value, json};
use std::time::Duration;
use url::Url;

const SHARE_ORIGIN: &str = "https://www.wegame.com.cn/helper/poe2/";
const HOST: &str = "poe2db.tw";
const ORIGIN: &str = "https://poe2db.tw";
const MAX_URL: u64 = 2048;
const TIMEOUT: Duration = Duration::from_secs(20);

fn share_code(input: &str) -> Result<String, &'static str> {
    let url = Url::parse(input.trim()).map_err(|_| "Invalid WeGame share link")?;
    if url.scheme() != "https"
        || url.host_str() != Some("www.wegame.com.cn")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/helper/poe2/"
    {
        return Err("Only WeGame PoE2 share links are supported");
    }
    url.fragment()
        .and_then(|fragment| fragment.strip_prefix("/share/"))
        .filter(|code| {
            code.len() == 64
                && code
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
        })
        .map(str::to_owned)
        .ok_or("Invalid WeGame share code")
}

fn build_url(location: &Value) -> Result<Url, &'static str> {
    let invalid = "PoE2DB returned an unexpected build location";
    let location = location
        .as_str()
        .filter(|value| !value.trim().is_empty())
        .ok_or("PoE2DB did not return a build location")?;
    let base = Url::parse("https://poe2db.tw/cn/").expect("fixed origin");
    let url = base.join(location).map_err(|_| invalid)?;
    if url.origin() != base.origin()
        || url.path() != "/cn/qq_build"
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(invalid);
    }
    let (name, value) = url
        .query_pairs()
        .find(|(key, _)| key == "name")
        .ok_or(invalid)?;
    if value.trim().is_empty() || value.chars().any(char::is_control) {
        return Err(invalid);
    }
    let mut canonical = base.join("qq_build").expect("fixed build path");
    canonical.query_pairs_mut().append_pair(&name, &value);
    if canonical.as_str().len() as u64 > MAX_URL {
        return Err(invalid);
    }
    Ok(canonical)
}

fn extract_pob_code(html: &str) -> Result<String, &'static str> {
    let no_code = "PoE2DB did not return a valid PoB build code";
    let dom = parse_document(RcDom::default(), Default::default()).one(html);
    let mut pending = vec![dom.document.clone()];
    while let Some(node) = pending.pop() {
        if let NodeData::Element { name, attrs, .. } = &node.data
            && name.local.as_ref() == "input"
            && name.ns.as_ref() == "http://www.w3.org/1999/xhtml"
        {
            let attrs = attrs.borrow();
            if attrs.iter().any(|attr| {
                attr.name.local.as_ref() == "id" && attr.value.eq_ignore_ascii_case("pobCode")
            }) {
                return attrs
                    .iter()
                    .find(|attr| attr.name.local.as_ref() == "value")
                    .map(|attr| attr.value.trim())
                    .filter(|code| is_encoded_pob_code(code))
                    .map(str::to_owned)
                    .ok_or(no_code);
            }
        }
        pending.extend(node.children.borrow().iter().rev().cloned());
    }
    Err(no_code)
}

fn import(args: &Value, fixture: Option<u16>) -> Result<Value, String> {
    let share = share_code(required_string(args, "url", MAX_URL)?)?;
    let response = http::get_bytes(
        HOST,
        &format!("/api/requestShareCode?share_code={share}"),
        fixture,
        "application/json",
        64 * 1024,
        TIMEOUT,
    )
    .map_err(|_| "PoE2DB could not convert this WeGame share link")?;
    let conversion: Value = serde_json::from_slice(&response)
        .map_err(|_| "PoE2DB returned an invalid conversion response")?;
    if conversion["code"] != 200 {
        return Err("PoE2DB could not convert this WeGame share link".into());
    }
    let source = build_url(&conversion["location"])?;
    let request = source
        .as_str()
        .strip_prefix(ORIGIN)
        .expect("validated origin");
    let html = http::get_bytes(HOST, request, fixture, "text/html", 12_000_000, TIMEOUT)
        .map_err(|_| "PoE2DB build page could not be loaded")?;
    let html = std::str::from_utf8(&html).map_err(|_| "PoE2DB returned invalid build page text")?;
    let code = extract_pob_code(html)?;
    Ok(
        json!({"code": code, "sourceUrl": source.as_str(), "shareUrl": format!("{SHARE_ORIGIN}#/share/{share}")}),
    )
}

pub fn install(host: &HostChannel, fixture: Option<u16>) {
    bind(host, "build.importWeGame", move |args| {
        import(&args, fixture)
    });
}
