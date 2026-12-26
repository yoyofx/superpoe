use crate::{
    bind,
    library::{self, Profile, ProfileState},
};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
    sync::Arc,
};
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    category: Option<Category>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    favorite: bool,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Category {
    Builds,
    Database,
    Trade,
    Tools,
    Official,
    Custom,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SitePreferences {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    category: Option<Category>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    favorite: bool,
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
        #[serde(default)]
        category: Option<Category>,
    },
    Remove {
        id: String,
    },
    ToggleFavorite {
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
            store_sites(state, store.sites);
            Ok(response)
        })
    });
}

pub fn read(profile: &Profile, state: &ProfileState) -> Result<Vec<Site>, String> {
    let mut sites = if let Some(sites) = &state.reference_sites {
        validate(sites)?;
        sites.clone()
    } else {
        expand_legacy_defaults(load(&profile.root.join("reference-sites-v1.json"))?.sites)
    };
    for site in &mut sites {
        if let Some(preferences) = state.reference_site_preferences.get(&site.id) {
            site.category = preferences.category.clone();
            site.favorite = preferences.favorite;
        }
    }
    Ok(sites)
}

fn store_sites(state: &mut ProfileState, mut sites: Vec<Site>) {
    let mut preferences = BTreeMap::new();
    for site in &mut sites {
        if site.category.is_some() || site.favorite {
            preferences.insert(
                site.id.clone(),
                SitePreferences {
                    category: site.category.take(),
                    favorite: std::mem::take(&mut site.favorite),
                },
            );
        }
    }
    state.reference_sites = Some(sites);
    state.reference_site_preferences = preferences;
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
        store_sites(state, incoming);
        return Ok(());
    }
    let mut sites = read(profile, state)?;
    for site in incoming {
        if let Some(local) = sites.iter_mut().find(|local| local.id == site.id) {
            local.favorite |= site.favorite;
        } else if !sites
            .iter()
            .any(|local| local.url.eq_ignore_ascii_case(&site.url))
        {
            sites.push(site);
        }
    }
    validate(&sites)?;
    store_sites(state, sites);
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
            Change::Save {
                id,
                name,
                url,
                category,
            } => {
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
                    if category.is_some() {
                        site.category = category;
                    }
                } else {
                    if self.sites.len() >= MAX_SITES {
                        return Err("The reference site list is full".into());
                    }
                    self.sites.push(Site {
                        id,
                        name: name.into(),
                        url,
                        built_in: false,
                        category,
                        favorite: false,
                    });
                }
            }
            Change::Remove { id } => {
                if self.sites.len() <= 1 {
                    return Err("Keep at least one reference site".into());
                }
                self.sites.retain(|site| site.id != id);
            }
            Change::ToggleFavorite { id } => {
                let site = self
                    .sites
                    .iter_mut()
                    .find(|site| site.id == id)
                    .ok_or("Reference site not found")?;
                site.favorite = !site.favorite;
            }
            Change::RestoreDefaults => {
                let favorites: HashSet<_> = self
                    .sites
                    .iter()
                    .filter(|site| site.favorite)
                    .map(|site| &site.id)
                    .collect();
                let mut recommended = defaults();
                for site in &mut recommended {
                    site.favorite = favorites.contains(&site.id);
                }
                self.sites = recommended;
            }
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

    #[test]
    fn stores_favorites_and_categories_without_changing_the_legacy_site_shape() {
        let directory = tempfile::tempdir().unwrap();
        let profile = Profile::new(directory.path());
        let mut state = profile.read().unwrap();
        let mut store = Store {
            version: 1,
            sites: read(&profile, &state).unwrap(),
        };
        store
            .apply(Change::ToggleFavorite { id: "ninja".into() })
            .unwrap();
        store
            .apply(Change::Save {
                id: "ninja".into(),
                name: "Ninja builds".into(),
                url: "https://ninja.710421059.xyz/poe2/builds".into(),
                category: Some(Category::Tools),
            })
            .unwrap();
        profile
            .update(|current| {
                store_sites(current, store.sites);
                Ok(())
            })
            .unwrap();
        state = profile.read().unwrap();
        let stored = serde_json::to_value(state.reference_sites.as_ref().unwrap()).unwrap();
        assert!(stored[0].get("favorite").is_none());
        assert!(stored[0].get("category").is_none());
        let sites = read(&profile, &state).unwrap();
        assert!(sites[0].favorite);
        assert_eq!(
            serde_json::to_value(&sites[0]).unwrap()["category"],
            "tools"
        );
        let mut incoming = sites.clone();
        incoming[0].favorite = false;
        incoming[1].favorite = true;
        merge(&profile, &mut state, incoming).unwrap();
        let sites = read(&profile, &state).unwrap();
        assert!(sites[0].favorite && sites[1].favorite);
        let mut store = Store { version: 1, sites };
        store.apply(Change::RestoreDefaults).unwrap();
        assert!(store.sites[0].favorite);
        assert_eq!(
            serde_json::to_value(&store.sites[0]).unwrap()["category"],
            "builds"
        );
        assert!(
            store
                .apply(Change::ToggleFavorite {
                    id: "missing".into()
                })
                .is_err()
        );
    }
}
