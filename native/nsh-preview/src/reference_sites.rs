use crate::{
    bind,
    library::{self, Profile, ProfileState},
};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path, sync::Arc};
use url::Url;

const MAX_SITES: usize = 24;
const MAX_FILE_BYTES: u64 = 256 * 1024;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Site {
    id: String,
    name: String,
    url: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    built_in: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Store {
    version: u8,
    sites: Vec<Site>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum Change {
    Save {
        id: String,
        name: String,
        url: String,
    },
    Remove {
        id: String,
    },
    RestoreDefaults,
}

pub fn bind_sites(host: &HostChannel, profile: Arc<Profile>) {
    let reader = profile.clone();
    bind(host, "referenceSites.read", move |_| {
        serde_json::to_value(read(&reader, &reader.read()?)?).map_err(|error| error.to_string())
    });
    bind(host, "referenceSites.change", move |args| {
        let change = serde_json::from_value(args).map_err(|_| "Invalid reference site action")?;
        profile.update(|state| {
            let mut store = Store {
                version: 1,
                sites: read(&profile, state)?,
            };
            store.apply(change)?;
            let response = serde_json::to_value(&store.sites).map_err(|error| error.to_string())?;
            state.reference_sites = Some(store.sites);
            Ok(response)
        })
    });
}

pub fn read(profile: &Profile, state: &ProfileState) -> Result<Vec<Site>, String> {
    if let Some(sites) = &state.reference_sites {
        validate(sites)?;
        return Ok(sites.clone());
    }
    Ok(expand_legacy_defaults(
        load(&profile.root.join("reference-sites-v1.json"))?.sites,
    ))
}

pub fn merge(
    profile: &Profile,
    state: &mut ProfileState,
    mut incoming: Vec<Site>,
) -> Result<(), String> {
    validate(&incoming)?;
    for site in &mut incoming {
        site.url = external_url(&site.url)?;
    }
    if state.reference_sites.is_none()
        && !profile
            .root
            .join("reference-sites-v1.json")
            .try_exists()
            .map_err(|error| error.to_string())?
    {
        state.reference_sites = Some(incoming);
        return Ok(());
    }
    let mut sites = read(profile, state)?;
    for site in incoming {
        if !sites
            .iter()
            .any(|local| local.id == site.id || local.url.eq_ignore_ascii_case(&site.url))
        {
            sites.push(site);
        }
    }
    validate(&sites)?;
    state.reference_sites = Some(sites);
    Ok(())
}

fn defaults() -> Vec<Site> {
    serde_json::from_str(include_str!(
        "../../../src/engine/referenceSites.defaults.json"
    ))
    .expect("shared reference defaults must be valid JSON")
}

fn expand_legacy_defaults(sites: Vec<Site>) -> Vec<Site> {
    let recommended = defaults();
    if sites.len() == 2
        && sites.iter().zip(&recommended).all(|(site, original)| {
            site.id == original.id
                && site.name == original.name
                && site.url == original.url
                && site.built_in
        })
    {
        recommended
    } else {
        sites
    }
}

fn load(path: &Path) -> Result<Store, String> {
    if !path.try_exists().map_err(|error| error.to_string())? {
        return Ok(Store {
            version: 1,
            sites: defaults(),
        });
    }
    let store: Store = serde_json::from_str(&library::read_text(path, MAX_FILE_BYTES)?)
        .map_err(|error| error.to_string())?;
    if store.version != 1 {
        return Err("Unsupported reference sites schema".into());
    }
    validate(&store.sites)?;
    Ok(store)
}

fn validate(sites: &[Site]) -> Result<(), String> {
    let mut ids = HashSet::new();
    if !(1..=MAX_SITES).contains(&sites.len())
        || sites.iter().any(|site| {
            !ids.insert(&site.id)
                || !valid_id(&site.id)
                || !valid_name(&site.name)
                || external_url(&site.url).is_err()
        })
    {
        return Err("Invalid reference site settings".into());
    }
    Ok(())
}

impl Store {
    fn apply(&mut self, change: Change) -> Result<(), String> {
        match change {
            Change::Save { id, name, url } => {
                let name = name.trim();
                if !valid_id(&id) || !valid_name(name) {
                    return Err("Enter a valid reference site name".into());
                }
                let url = external_url(url.trim())?;
                if self
                    .sites
                    .iter()
                    .any(|site| site.id != id && site.url.eq_ignore_ascii_case(&url))
                {
                    return Err("This URL is already in the list".into());
                }
                if let Some(site) = self.sites.iter_mut().find(|site| site.id == id) {
                    site.name = name.into();
                    site.url = url;
                } else {
                    if self.sites.len() >= MAX_SITES {
                        return Err("The reference site list is full".into());
                    }
                    self.sites.push(Site {
                        id,
                        name: name.into(),
                        url,
                        built_in: false,
                    });
                }
            }
            Change::Remove { id } => {
                if self.sites.len() <= 1 {
                    return Err("Keep at least one reference site".into());
                }
                self.sites.retain(|site| site.id != id);
            }
            Change::RestoreDefaults => self.sites = defaults(),
        }
        Ok(())
    }
}

fn valid_id(id: &str) -> bool {
    id.len() <= 64
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn valid_name(name: &str) -> bool {
    (1..=80).contains(&name.chars().count()) && !name.chars().any(char::is_control)
}

fn external_url(value: &str) -> Result<String, String> {
    let error = "Use a valid HTTPS URL without credentials";
    if value.len() > 2048 || value.chars().any(char::is_control) {
        return Err(error.into());
    }
    let url = Url::parse(value).map_err(|_| error)?;
    if url.scheme() != "https"
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.as_str().len() > 2048
    {
        return Err(error.into());
    }
    Ok(url.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_https_and_rejects_local_schemes_and_credentials() {
        assert_eq!(
            external_url("https://poe2db.tw/cn").unwrap(),
            "https://poe2db.tw/cn"
        );
        for input in [
            "file:///C:/temp",
            "javascript:alert(1)",
            "http://example.com/",
            "https://user:pass@example.com/",
            "https://example.com/\nx",
        ] {
            assert!(external_url(input).is_err(), "accepted {input}");
        }
    }

    #[test]
    fn upgrades_only_the_unchanged_legacy_default_list() {
        let recommended = defaults();
        assert!(recommended.len() > 2);
        validate(&recommended).unwrap();
        assert_eq!(
            expand_legacy_defaults(recommended[..2].to_vec()).len(),
            recommended.len()
        );
        let mut custom = recommended[..2].to_vec();
        custom[0].name = "My ninja".into();
        let custom = expand_legacy_defaults(custom);
        assert_eq!(custom.len(), 2);
        assert_eq!(custom[0].name, "My ninja");
    }

    #[test]
    fn keeps_an_explicitly_saved_pair_after_migration() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let mut state = profile.read().unwrap();
        let pair = defaults()[..2].to_vec();
        let legacy = Store {
            version: 1,
            sites: pair.clone(),
        };
        std::fs::write(
            directory.path().join("reference-sites-v1.json"),
            serde_json::to_vec(&legacy).unwrap(),
        )
        .unwrap();
        assert_eq!(read(&profile, &state).unwrap().len(), defaults().len());
        state.reference_sites = Some(pair);
        assert_eq!(read(&profile, &state).unwrap().len(), 2);
    }
}
