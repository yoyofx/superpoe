//! Persisted Live intent only. Runtime session and listing state stay in the realm view.
use crate::{
    library::{Profile, ProfileState},
    market_realm::Realm,
    market_search::{SavedSearch, SearchStore, query, valid_league},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashSet, path::PathBuf, sync::Arc};

const FORMAT: &str = "superpoe-nsh-live-targets";

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LiveTarget {
    realm: String,
    pub league: String,
    pub body: Value,
}

impl LiveTarget {
    pub fn belongs_to(&self, realm: Realm) -> bool {
        self.validated_realm().is_ok_and(|target| target == realm)
    }

    fn from_search(realm: Realm, search: SavedSearch) -> Self {
        Self {
            realm: realm.profile().into(),
            league: search.league,
            body: search.body,
        }
    }

    fn validated_realm(&self) -> Result<Realm, String> {
        let realm = match self.realm.as_str() {
            "cn" => Realm::Cn,
            "global" => Realm::Global,
            _ => return Err("Invalid Live target realm".into()),
        };
        if !valid_league(&self.league) || query(&self.body.to_string()).as_ref() != Some(&self.body)
        {
            return Err("Invalid Live target search conditions".into());
        }
        Ok(realm)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LiveBackup {
    format: String,
    schema_version: u8,
    targets: Vec<LiveTarget>,
}

impl LiveBackup {
    pub fn validate(&self) -> Result<(), String> {
        if self.format != FORMAT || self.schema_version != 1 || self.targets.len() > 2 {
            return Err("Unsupported Live target backup".into());
        }
        let mut seen = HashSet::new();
        for target in &self.targets {
            target.validated_realm()?;
            if !seen.insert(&target.realm) {
                return Err("Duplicate realm in Live target backup".into());
            }
        }
        Ok(())
    }
}

pub struct LiveTargetStore {
    profile: Arc<Profile>,
    legacy: SearchStore,
}

impl LiveTargetStore {
    pub fn new(profile: Arc<Profile>, legacy_root: PathBuf) -> Self {
        Self {
            profile,
            legacy: SearchStore::new(legacy_root),
        }
    }

    pub fn read(&self, realm: Realm) -> Result<Option<LiveTarget>, String> {
        self.find(&self.profile.read()?, realm)
    }

    fn find(&self, state: &ProfileState, realm: Realm) -> Result<Option<LiveTarget>, String> {
        if let Some(target) = state
            .live_targets
            .iter()
            .find(|target| target.realm == realm.profile())
        {
            target.validated_realm()?;
            return Ok(Some(target.clone()));
        }
        self.legacy
            .read_optional(realm)
            .map(|search| search.map(|search| LiveTarget::from_search(realm, search)))
            .map_err(|_| "Could not read legacy Live target".into())
    }

    pub fn create(&self, realm: Realm, search: SavedSearch) -> Result<LiveTarget, String> {
        if !search.belongs_to(realm) {
            return Err("Live search belongs to a different realm".into());
        }
        let target = LiveTarget::from_search(realm, search);
        target.validated_realm()?;
        self.profile.update(|state| {
            state
                .live_targets
                .retain(|existing| existing.realm != target.realm);
            state.live_targets.push(target.clone());
            Ok(())
        })?;
        Ok(target)
    }

    pub fn backup(&self, state: &ProfileState) -> Result<Option<LiveBackup>, String> {
        let mut targets = Vec::new();
        for realm in [Realm::Cn, Realm::Global] {
            if let Some(target) = self.find(state, realm)? {
                targets.push(target);
            }
        }
        Ok((!targets.is_empty()).then_some(LiveBackup {
            format: FORMAT.into(),
            schema_version: 1,
            targets,
        }))
    }

    pub fn merge(
        &self,
        state: &mut ProfileState,
        backup: LiveBackup,
    ) -> Result<(usize, usize), String> {
        let count = backup.targets.len();
        let mut added = 0;
        for target in backup.targets {
            let realm = target.validated_realm()?;
            if self.find(state, realm)?.is_none() {
                state.live_targets.push(target);
                added += 1;
            }
        }
        Ok((added, count - added))
    }
}
