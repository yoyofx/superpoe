//! A bounded, credential-free reader for public PoE2DB articles and search assets.
use crate::{bind, http, required_string};
use nsh_engine::HostChannel;
use serde_json::Value;
use std::time::Duration;
use url::Url;

const SITE: &str = "poe2db.tw";
const CDN: &str = "cdn.poe2db.tw";
const LOCALES: [&str; 4] = ["us", "cn", "tw", "kr"];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Home,
    Article,
    Script,
    Catalog,
}

fn parse(raw: &str) -> Option<(Url, &'static str, Kind)> {
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let segments: Vec<_> = url.path_segments()?.collect();
    match (url.host_str()?, segments.as_slice()) {
        (SITE, [locale, ""]) if LOCALES.contains(locale) => Some((url, SITE, Kind::Home)),
        (SITE, [locale, slug]) if LOCALES.contains(locale) && article_slug(slug) => {
            Some((url, SITE, Kind::Article))
        }
        (CDN, ["js", file]) if hashed(file, "poedb_header.", ".js") => {
            Some((url, CDN, Kind::Script))
        }
        (CDN, ["json", file])
            if LOCALES
                .iter()
                .any(|locale| hashed(file, &format!("autocomplete_{locale}."), ".json")) =>
        {
            Some((url, CDN, Kind::Catalog))
        }
        _ => None,
    }
}

fn hashed(file: &str, prefix: &str, suffix: &str) -> bool {
    file.strip_prefix(prefix)
        .and_then(|file| file.strip_suffix(suffix))
        .is_some_and(|hash| {
            !hash.is_empty() && hash.len() <= 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())
        })
}

fn article_slug(slug: &str) -> bool {
    if slug.is_empty() || slug.len() > 480 {
        return false;
    }
    let bytes = slug.as_bytes();
    if bytes.iter().enumerate().any(|(i, byte)| {
        if *byte == b'%' {
            !bytes
                .get(i + 1..i + 3)
                .is_some_and(|pair| pair.iter().all(u8::is_ascii_hexdigit))
        } else {
            !byte.is_ascii_alphanumeric() && !b"_.(),'!~*-".contains(byte)
        }
    }) {
        return false;
    }
    percent_encoding::percent_decode_str(slug)
        .decode_utf8()
        .ok()
        .is_some_and(|slug| {
            !matches!(slug.as_ref(), "." | "..")
                && !slug
                    .chars()
                    .any(|ch| ch.is_control() || matches!(ch, '/' | '\\' | '?' | '#' | '%'))
        })
}

pub fn is_source_url(value: &str) -> bool {
    value.len() <= 512 && matches!(parse(value), Some((_, _, Kind::Article)))
}

pub fn register(host: &HostChannel, fixture_port: Option<u16>) {
    bind(host, "agent.knowledge.read", move |args| {
        let raw = required_string(&args, "url", 512)?;
        let (url, host, kind) = parse(raw).ok_or("Invalid PoE2DB knowledge URL")?;
        let (accept, limit) = match kind {
            Kind::Home => ("text/html", 2_000_000),
            Kind::Article => ("text/html", 3_000_000),
            Kind::Script => ("application/javascript", 512_000),
            Kind::Catalog => ("application/json", 4_000_000),
        };
        let bytes = http::get_bytes(
            host,
            url.path(),
            fixture_port,
            accept,
            limit,
            Duration::from_secs(8),
        )?;
        Ok(Value::String(
            String::from_utf8(bytes).map_err(|_| "Invalid PoE2DB text")?,
        ))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knowledge_routes_are_bounded_public_resources() {
        assert!(is_source_url("https://poe2db.tw/us/Spark"));
        assert!(is_source_url("https://poe2db.tw/cn/%E5%81%8F%E6%96%9C"));
        assert!(parse("https://cdn.poe2db.tw/js/poedb_header.1ab.js").is_some());
        assert!(parse("https://cdn.poe2db.tw/json/autocomplete_kr.1ab.json").is_some());
        for candidate in [
            "http://poe2db.tw/us/Spark",
            "https://poe2db.tw.example.com/us/Spark",
            "https://poe2db.tw/us/Spark?x=1",
            "https://user@poe2db.tw/us/Spark",
            "https://poe2db.tw/us/a%2Fb",
            "https://poe2db.tw/us/a%0D",
            "https://poe2db.tw/us/a%9",
            "https://poe2db.tw/us/../private",
            "https://cdn.poe2db.tw/json/other.11.json",
            "https://poe2db.tw:8443/us/Spark",
        ] {
            assert!(parse(candidate).is_none(), "{candidate}");
        }
        assert!(!is_source_url("https://poe2db.tw/us/"));
    }
}
