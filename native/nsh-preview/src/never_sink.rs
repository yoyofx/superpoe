//! Bounded downloads from the NeverSink PoE2 repository and its mirrors.
use crate::{bind, http, library, live_filter::MAX_BASE_BYTES, live_filter_install::digest};
use nsh_engine::HostChannel;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Write},
    path::Path,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

pub const COMMANDS: [&str; 4] = [
    "liveFilter.neverSinkCatalogFetch",
    "liveFilter.readNeverSinkCatalog",
    "liveFilter.saveNeverSinkCatalog",
    "liveFilter.downloadNeverSink",
];
const REPO: &str = "NeverSinkDev/NeverSink-Filter-for-PoE2";
const CATALOG_LIMIT: u64 = 32 * 1024;
const CATALOG_RESPONSE_LIMIT: usize = 512 * 1024;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(20);
const TIERS: [&str; 7] = [
    "0-SOFT",
    "1-REGULAR",
    "2-SEMI-STRICT",
    "3-STRICT",
    "4-VERY-STRICT",
    "5-UBER-STRICT",
    "6-UBER-PLUS-STRICT",
];

struct Route {
    host: &'static str,
    path: String,
}

impl Route {
    fn with_proxies(self) -> [Self; 3] {
        let proxy_path = format!("/https://{}{}", self.host, self.path);
        [
            self,
            Self {
                host: "gh-proxy.com",
                path: proxy_path.clone(),
            },
            Self {
                host: "github.boki.moe",
                path: proxy_path,
            },
        ]
    }

    fn read(
        self,
        fixture: Option<u16>,
        accept: &str,
        limit: usize,
        timeout: Duration,
    ) -> Result<Vec<u8>, &'static str> {
        let path = if fixture.is_some() {
            format!("/{}{}", self.host, self.path)
        } else {
            self.path
        };
        http::get_bytes(self.host, &path, fixture, accept, limit, timeout)
    }
}

fn catalog_route(url: &str) -> Option<Route> {
    [
        Route {
            host: "api.github.com",
            path: format!("/repos/{REPO}/contents?ref=main"),
        },
        Route {
            host: "api.github.com",
            path: format!("/repos/{REPO}/releases/latest"),
        },
        Route {
            host: "data.jsdelivr.com",
            path: format!("/v1/package/gh/{REPO}@main/flat"),
        },
    ]
    .into_iter()
    .flat_map(Route::with_proxies)
    .find(|route| url == format!("https://{}{}", route.host, route.path))
}

fn download_routes(name: &str) -> Option<[Route; 4]> {
    let tier = name
        .strip_prefix("NeverSink's filter 2 - ")?
        .strip_suffix(".filter")?;
    if !TIERS.contains(&tier) {
        return None;
    }
    let name = name.replace(' ', "%20").replace('\'', "%27");
    let [raw, proxy, mirror] = Route {
        host: "raw.githubusercontent.com",
        path: format!("/{REPO}/main/{name}"),
    }
    .with_proxies();
    let cdn = Route {
        host: "cdn.jsdelivr.net",
        path: format!("/gh/{REPO}@main/{name}"),
    };
    Some([raw, cdn, proxy, mirror])
}

fn validated_text(bytes: &[u8]) -> Option<&str> {
    if bytes.len() < 32 || bytes.len() as u64 > MAX_BASE_BYTES {
        return None;
    }
    let text = std::str::from_utf8(bytes)
        .ok()?
        .trim_start_matches('\u{feff}');
    if text
        .chars()
        .any(|ch| ch.is_control() && !matches!(ch, '\r' | '\n' | '\t'))
    {
        return None;
    }
    let mut lines = text
        .lines()
        .map(|line| line.split('#').next().unwrap_or("").trim())
        .filter(|line| !line.is_empty());
    let first = lines.next()?;
    if !["Show", "Hide", "Minimal"]
        .iter()
        .any(|block| first.eq_ignore_ascii_case(block))
    {
        return None;
    }
    let dependent = lines
        .filter_map(|line| line.split_whitespace().next())
        .any(|directive| {
            directive.starts_with('<')
                || ["Import", "CustomAlertSound", "CustomAlertSoundOptional"]
                    .iter()
                    .any(|name| directive.eq_ignore_ascii_case(name))
        });
    (!dependent).then_some(text)
}

fn download(name: &str, fixture: Option<u16>) -> Result<Vec<u8>, String> {
    let routes = download_routes(name).ok_or("Invalid NeverSink tier.")?;
    let (sender, replies) = mpsc::channel();
    let deadline = Instant::now() + DOWNLOAD_TIMEOUT;
    for route in routes {
        let sender = sender.clone();
        thread::spawn(move || {
            if let Ok(bytes) = route.read(
                fixture,
                "text/plain",
                MAX_BASE_BYTES as usize,
                DOWNLOAD_TIMEOUT,
            ) && validated_text(&bytes).is_some()
            {
                let _ = sender.send(bytes);
            }
        });
    }
    drop(sender);
    replies
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| {
            "No source returned a valid NeverSink filter. Retry or choose a local .filter file."
                .into()
        })
}

fn save_download(directory: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!("{}-{name}", digest(bytes)));
    if !path.try_exists().map_err(|error| error.to_string())? {
        let mut file =
            tempfile::NamedTempFile::new_in(directory).map_err(|error| error.to_string())?;
        file.write_all(bytes)
            .and_then(|()| file.as_file().sync_all())
            .map_err(|error| error.to_string())?;
        match file.persist_noclobber(&path) {
            Ok(_) => return Ok(()),
            Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.error.to_string()),
        }
    }
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if metadata.is_file()
        && metadata.len() == bytes.len() as u64
        && library::read_text(&path, MAX_BASE_BYTES)
            .is_ok_and(|current| current.as_bytes() == bytes)
    {
        return Ok(());
    }
    Err("The cached NeverSink file changed and was kept. Choose another tier or a local .filter file.".into())
}

pub fn register(host: &HostChannel, profile: &Path, fixture: Option<u16>) {
    bind(host, COMMANDS[0], move |args| {
        let route = args["url"]
            .as_str()
            .and_then(catalog_route)
            .ok_or("Invalid NeverSink catalog route.")?;
        let bytes = route.read(
            fixture,
            "application/json",
            CATALOG_RESPONSE_LIMIT,
            Duration::from_secs(6),
        )?;
        serde_json::from_slice(&bytes).map_err(|_| "Invalid NeverSink catalog JSON.".into())
    });
    let cache = profile.join("live-filter-neversink-catalog.v1.json");
    let read_cache = cache.clone();
    bind(host, COMMANDS[1], move |_| {
        Ok(library::read_text(&read_cache, CATALOG_LIMIT)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or(Value::Null))
    });
    bind(host, COMMANDS[2], move |value| {
        let bytes = serde_json::to_vec(&value).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > CATALOG_LIMIT
            || !matches!(value["source"].as_str(), Some("github" | "jsdelivr"))
        {
            return Err("Invalid NeverSink catalog cache.".into());
        }
        library::write_atomic(&cache, &bytes).map_err(|error| error.to_string())?;
        Ok(Value::Null)
    });
    let downloads = profile.join("live-filter-downloads");
    bind(host, COMMANDS[3], move |args| {
        let name = args["name"].as_str().ok_or("Invalid NeverSink tier.")?;
        let bytes = download(name, fixture)?;
        let text = std::str::from_utf8(&bytes)
            .map_err(|_| "Invalid NeverSink filter text.")?
            .trim_start_matches('\u{feff}');
        save_download(&downloads, name, &bytes)?;
        Ok(json!({"name": name, "text": text}))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routes_stay_in_the_neversink_repo_and_encode_the_filename() {
        let name = "NeverSink's filter 2 - 2-SEMI-STRICT.filter";
        let [raw, cdn, ..] = download_routes(name).unwrap();
        assert!(
            raw.path
                .ends_with("/NeverSink%27s%20filter%202%20-%202-SEMI-STRICT.filter")
        );
        assert!(cdn.path.contains("@main/"));
        assert!(download_routes("../2-SEMI-STRICT.filter").is_none());
        assert!(
            catalog_route("https://api.github.com/repos/other/repo/contents?ref=main").is_none()
        );
        assert!(catalog_route("https://gh-proxy.com/https://api.github.com/repos/NeverSinkDev/NeverSink-Filter-for-PoE2/contents?ref=main").is_some());
    }

    #[test]
    fn downloads_require_an_inline_text_filter_and_preserve_existing_files() {
        let body = b"\xef\xbb\xbf# NeverSink fixture\r\nShow\r\n    Class \"Currency\"\r\n";
        assert!(validated_text(body).is_some());
        assert!(validated_text(b"# error\n<!doctype html><html>Show</html>").is_none());
        assert!(validated_text(b"# No instructions to show or hide items\n").is_none());
        assert!(validated_text(b"Show\n    CustomAlertSoundOptional \"other.ogg\"\n").is_none());
        assert!(validated_text(b"Show\nImport \"other.filter\" # external dependency\n").is_none());
        assert!(validated_text(b"# Invalid UTF8 in a filter\nShow\n\xff").is_none());
        let directory = tempfile::tempdir().unwrap();
        let name = "NeverSink's filter 2 - 0-SOFT.filter";
        save_download(directory.path(), name, body).unwrap();
        let path = directory.path().join(format!("{}-{name}", digest(body)));
        assert_eq!(fs::read(&path).unwrap(), body);
        fs::write(&path, "local change").unwrap();
        assert!(save_download(directory.path(), name, body).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"local change");
    }
}
