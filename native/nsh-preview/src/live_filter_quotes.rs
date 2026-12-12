//! Quote provider routes and the NSH-owned, per-league snapshot cache.
use crate::{http, library, live_filter_install::digest};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

pub const MAX_QUOTE_BYTES: u64 = 8_000_000;

pub struct Quotes {
    directory: PathBuf,
    fixture: Option<u16>,
}

impl Quotes {
    pub fn new(profile: &Path, fixture: Option<u16>) -> Self {
        Self {
            directory: profile.join("live-filter-quotes"),
            fixture,
        }
    }

    fn path(&self, realm: &str, league: &str) -> PathBuf {
        self.directory
            .join(format!("{realm}.{}.v1.json", digest(league.as_bytes())))
    }

    pub fn read(&self, realm: &str, league: &str) -> Option<Value> {
        let text = library::read_text(&self.path(realm, league), MAX_QUOTE_BYTES).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save(&self, realm: &str, league: &str, snapshot: &Value) -> Result<(), String> {
        let bytes = serde_json::to_vec(snapshot).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_QUOTE_BYTES {
            return Err("Filter quote snapshot is too large.".into());
        }
        library::write_atomic(&self.path(realm, league), &bytes).map_err(|error| error.to_string())
    }

    pub fn request(&self, realm: &str, route: &str, value: Option<&str>) -> Result<Value, String> {
        let season = |value: &str| {
            !value.is_empty()
                && value.trim() == value
                && value.encode_utf16().count() <= 128
                && !value.chars().any(char::is_control)
        };
        let scout_key = |value: &str| {
            (1..=40).contains(&value.len())
                && value
                    .bytes()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-')
        };
        let encode =
            |text: &str| url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>();
        let (host, path) = match (realm, route, value) {
            ("cn", "directory", None) => {
                ("poecurrency.top", "/api/season_list?version=poe2".into())
            }
            ("cn", "summary", None) => ("poecurrency.top", "/api/summary?version=2".into()),
            ("cn", "summary", Some(value)) if season(value) => (
                "poecurrency.top",
                format!("/api/summary?version=2&season={}", encode(value)),
            ),
            ("global", "directory", None) => ("api.poe2scout.com", "/poe2/Leagues".into()),
            ("global", route @ ("ReferenceCurrencies" | "SnapshotPairs"), Some(value))
                if scout_key(value) =>
            {
                (
                    "api.poe2scout.com",
                    format!("/poe2/Leagues/{value}/{route}"),
                )
            }
            ("global", "gems", Some(value)) if season(value) => (
                "poe.ninja",
                format!(
                    "/poe2/api/economy/exchange/current/overview?league={}&type=UncutGems",
                    encode(value)
                ),
            ),
            _ => return Err("Invalid filter quote request.".into()),
        };
        let path = if self.fixture.is_some() {
            let provider = if host == "poe.ninja" { "ninja" } else { realm };
            format!("/{provider}{path}")
        } else {
            path
        };
        let bytes = http::get_bytes(
            host,
            &path,
            self.fixture,
            "application/json",
            MAX_QUOTE_BYTES as usize,
            Duration::from_secs(30),
        )
        .map_err(|error| format!("Could not fetch filter quotes: {error}"))?;
        serde_json::from_slice(&bytes)
            .map_err(|_| "Filter quote provider returned invalid JSON.".into())
    }
}
