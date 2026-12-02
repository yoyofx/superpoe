//! Windows model connection preferences. The bearer key is bound to the user and endpoint by DPAPI.
use crate::{agent_model, bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    ptr, slice,
    sync::{Arc, Mutex},
};
use url::Url;
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    base_url: String,
    model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    encrypted_api_key: Option<Vec<u8>>,
}

impl Settings {
    fn public(&self) -> Value {
        json!({"baseUrl":self.base_url,"model":self.model,"hasApiKey":self.encrypted_api_key.is_some()})
    }
}

#[derive(Clone)]
pub struct Store {
    file: PathBuf,
    writer: Arc<Mutex<()>>,
}

impl Store {
    pub fn new(root: &Path) -> Self {
        Self {
            file: root.join("agent-model.v1.json"),
            writer: Arc::new(Mutex::new(())),
        }
    }

    fn read(&self) -> Result<Settings, &'static str> {
        if !self.file.try_exists().map_err(|_| "storage")? {
            return Ok(Settings::default());
        }
        let data = library::read_text(&self.file, 32_768).map_err(|_| "storage")?;
        let stored: Settings = serde_json::from_str(&data).map_err(|_| "storage")?;
        if stored
            .encrypted_api_key
            .as_ref()
            .is_some_and(|key| key.is_empty() || key.len() > 4096)
        {
            return Err("secure-storage");
        }
        Ok(stored)
    }

    pub fn key_for(&self, endpoint: &Url) -> Result<Option<String>, &'static str> {
        let stored = self.read().map_err(|_| "secure-storage")?;
        let base = agent_model::endpoint_base(endpoint);
        if stored.base_url != base {
            return Ok(None);
        }
        stored
            .encrypted_api_key
            .map(|key| {
                let raw = protect(&key, endpoint, false)?;
                let value = String::from_utf8(raw).map_err(|_| "secure-storage")?;
                if !agent_model::valid_key(&value) {
                    return Err("secure-storage");
                }
                Ok(value)
            })
            .transpose()
    }

    pub fn register(&self, host: &HostChannel) {
        let reader = self.clone();
        bind(host, "agent.model.settings", move |_| {
            Ok(reader.read()?.public())
        });
        let writer = self.clone();
        bind(host, "agent.model.saveSettings", move |args| {
            writer.save(&args).map_err(str::to_owned)
        });
    }

    fn save(&self, args: &Value) -> Result<Value, &'static str> {
        let (endpoint, model) = agent_model::connection(args)?;
        let _guard = self.writer.lock().map_err(|_| "storage")?;
        let base_url = agent_model::endpoint_base(&endpoint).to_owned();
        let encrypted_api_key = match agent_model::explicit_key(args)? {
            Some(key) => Some(protect(key.as_bytes(), &endpoint, true)?),
            None if !args["removeKey"].as_bool().unwrap_or(false) => {
                let previous = self.read()?;
                if previous.base_url == base_url {
                    previous.encrypted_api_key
                } else {
                    None
                }
            }
            None => None,
        };
        let stored = Settings {
            base_url,
            model: model.to_owned(),
            encrypted_api_key,
        };
        let data = serde_json::to_vec(&stored).map_err(|_| "storage")?;
        library::write_atomic(&self.file, &data).map_err(|_| "storage")?;
        Ok(stored.public())
    }
}

fn protect(bytes: &[u8], endpoint: &Url, encrypt: bool) -> Result<Vec<u8>, &'static str> {
    fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr().cast_mut(),
        }
    }
    let purpose = format!("SuperPoE2 NSH model key v1:{}", endpoint.as_str());
    let input = blob(bytes);
    let entropy = blob(purpose.as_bytes());
    let mut result = CRYPT_INTEGER_BLOB::default();
    // DPAPI allocates the output with LocalAlloc. The input and entropy blobs are read-only.
    let ok = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                &entropy,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut result,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                &entropy,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut result,
            )
        }
    };
    if ok == 0 || result.pbData.is_null() {
        return Err("secure-storage");
    }
    let output = unsafe {
        let data = slice::from_raw_parts_mut(result.pbData, result.cbData as usize);
        let output = data.to_vec();
        if !encrypt {
            data.fill(0);
        }
        LocalFree(result.pbData.cast());
        output
    };
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changing_the_stored_endpoint_cannot_move_the_protected_key() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::new(root.path());
        let base = "http://127.0.0.1:7123/v1";
        let alternate_base = "http://127.0.0.1:7123/other";
        let settings = json!({"baseUrl": base, "model": "fixture", "apiKey": "test-api-key"});
        let result = store.save(&settings).unwrap();
        assert_eq!(result["hasApiKey"], true);
        assert!(result.get("apiKey").is_none());
        assert!(result.get("encryptedApiKey").is_none());

        let endpoint = agent_model::connection(&settings).unwrap().0;
        let alternate = Url::parse(&format!("{alternate_base}/chat/completions")).unwrap();
        assert_eq!(
            store.key_for(&endpoint).unwrap().as_deref(),
            Some("test-api-key")
        );
        assert_eq!(store.key_for(&alternate).unwrap(), None);

        let mut copied = store.read().unwrap();
        copied.base_url = alternate_base.into();
        library::write_atomic(&store.file, &serde_json::to_vec(&copied).unwrap()).unwrap();
        assert_eq!(store.key_for(&alternate), Err("secure-storage"));
    }
}
