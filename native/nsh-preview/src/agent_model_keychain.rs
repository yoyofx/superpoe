//! macOS model settings. A Keychain entry contains the key and its canonical endpoint.
use crate::{agent_model, bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    ffi::{c_char, c_void},
    fs::OpenOptions,
    path::{Path, PathBuf},
    ptr, slice,
};
use url::Url;

const SERVICE: &[u8] = b"SuperPoE2 NSH model connection v1";
const NOT_FOUND: i32 = -25300;

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Settings {
    base_url: String,
    model: String,
    #[serde(default)]
    has_api_key: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Secret {
    endpoint: String,
    key: String,
}

#[derive(Clone)]
pub struct Store {
    root: PathBuf,
    #[cfg(test)]
    keychain_path: Option<PathBuf>,
}

impl Store {
    pub fn new(root: &Path) -> Self {
        Self {
            root: root.to_owned(),
            #[cfg(test)]
            keychain_path: None,
        }
    }

    fn file(&self) -> PathBuf {
        self.root.join("agent-model.v1.json")
    }

    fn lock(&self) -> Result<std::fs::File, &'static str> {
        std::fs::create_dir_all(&self.root).map_err(|_| "storage")?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.root.join("agent-model.lock"))
            .map_err(|_| "storage")?;
        file.lock().map_err(|_| "storage")?;
        Ok(file)
    }

    fn read(&self) -> Result<Settings, &'static str> {
        let file = self.file();
        if !file.try_exists().map_err(|_| "storage")? {
            return Ok(Settings::default());
        }
        let data = library::read_text(&file, 32_768).map_err(|_| "storage")?;
        serde_json::from_str(&data).map_err(|_| "storage")
    }

    fn keychain(&self) -> Result<Keychain, &'static str> {
        let mut keychain = Ref::empty();
        #[cfg(test)]
        if let Some(path) = &self.keychain_path {
            use std::{ffi::CString, os::unix::ffi::OsStrExt};
            let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| "secure-storage")?;
            let password = b"superpoe-ci-keychain-fixture";
            check(unsafe { SecKeychainOpen(path.as_ptr(), &mut keychain.0) })?;
            check(unsafe {
                SecKeychainUnlock(
                    keychain.0,
                    password.len() as u32,
                    password.as_ptr().cast(),
                    1,
                )
            })?;
            return Ok(Keychain(keychain));
        }
        check(unsafe { SecKeychainCopyDefault(&mut keychain.0) })?;
        Ok(Keychain(keychain))
    }

    fn account(&self) -> Result<Vec<u8>, &'static str> {
        use std::os::unix::ffi::OsStringExt;
        Ok(self
            .root
            .canonicalize()
            .map_err(|_| "storage")?
            .into_os_string()
            .into_vec())
    }

    pub fn key_for(&self, endpoint: &Url) -> Result<Option<String>, &'static str> {
        let _lock = self.lock()?;
        let saved = self.read()?;
        if !saved.has_api_key || saved.base_url != agent_model::endpoint_base(endpoint) {
            return Ok(None);
        }
        let secret = self
            .keychain()?
            .read(&self.account()?)?
            .ok_or("secure-storage")?;
        let secret: Secret = serde_json::from_slice(&secret).map_err(|_| "secure-storage")?;
        if secret.endpoint != endpoint.as_str() || !agent_model::valid_key(&secret.key) {
            return Err("secure-storage");
        }
        Ok(Some(secret.key))
    }

    pub fn register(&self, host: &HostChannel) {
        let reader = self.clone();
        bind(host, "agent.model.settings", move |_| {
            serde_json::to_value(reader.read()?).map_err(|_| "storage".into())
        });
        let writer = self.clone();
        bind(host, "agent.model.saveSettings", move |args| {
            writer.save(&args).map_err(str::to_owned)
        });
    }

    fn save(&self, args: &Value) -> Result<Value, &'static str> {
        let (endpoint, model) = agent_model::connection(args)?;
        let key = agent_model::explicit_key(args)?;
        let _lock = self.lock()?;
        let previous = self.read()?;
        let base_url = agent_model::endpoint_base(&endpoint).to_owned();
        let same_endpoint = base_url == previous.base_url;
        let remove = args["removeKey"] == true;
        let has_api_key = !remove && (key.is_some() || (same_endpoint && previous.has_api_key));
        let saved = Settings {
            base_url,
            model: model.to_owned(),
            has_api_key,
        };
        let data = serde_json::to_vec(&saved).map_err(|_| "storage")?;
        if key.is_some() || (previous.has_api_key && !has_api_key) || remove {
            let keychain = self.keychain()?;
            let account = self.account()?;
            let before = keychain.read(&account)?;
            let replacement = key
                .filter(|_| !remove)
                .map(|key| {
                    serde_json::to_vec(&Secret {
                        endpoint: endpoint.to_string(),
                        key: key.to_owned(),
                    })
                    .map_err(|_| "secure-storage")
                })
                .transpose()?;
            keychain.write(&account, replacement.as_deref())?;
            if library::write_atomic(&self.file(), &data).is_err() {
                keychain.write(&account, before.as_deref())?;
                return Err("storage");
            }
        } else {
            library::write_atomic(&self.file(), &data).map_err(|_| "storage")?;
        }
        Ok(json!(saved))
    }
}

struct Ref(*mut c_void);
impl Ref {
    fn empty() -> Self {
        Self(ptr::null_mut())
    }
}
impl Drop for Ref {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) };
        }
    }
}

fn check(status: i32) -> Result<(), &'static str> {
    if status == 0 {
        Ok(())
    } else {
        Err("secure-storage")
    }
}

struct Keychain(Ref);
impl Keychain {
    fn find(
        &self,
        account: &[u8],
        length: *mut u32,
        data: *mut *mut c_void,
        item: *mut *mut c_void,
    ) -> i32 {
        unsafe {
            SecKeychainFindGenericPassword(
                self.0.0,
                SERVICE.len() as u32,
                SERVICE.as_ptr().cast(),
                account.len() as u32,
                account.as_ptr().cast(),
                length,
                data,
                item,
            )
        }
    }

    fn read(&self, account: &[u8]) -> Result<Option<Vec<u8>>, &'static str> {
        let mut length = 0;
        let mut data = ptr::null_mut();
        let status = self.find(account, &mut length, &mut data, ptr::null_mut());
        if status == NOT_FOUND {
            return Ok(None);
        }
        check(status)?;
        if data.is_null() {
            return Err("secure-storage");
        }
        let value = if length <= 16_384 {
            Ok(Some(
                unsafe { slice::from_raw_parts(data.cast::<u8>(), length as usize) }.to_vec(),
            ))
        } else {
            Err("secure-storage")
        };
        unsafe { SecKeychainItemFreeContent(ptr::null_mut(), data) };
        value
    }

    fn write(&self, account: &[u8], secret: Option<&[u8]>) -> Result<(), &'static str> {
        let mut item = Ref::empty();
        let status = self.find(account, ptr::null_mut(), ptr::null_mut(), &mut item.0);
        if status != NOT_FOUND {
            check(status)?;
        }
        match (status, secret) {
            (NOT_FOUND, None) => Ok(()),
            (NOT_FOUND, Some(secret)) => check(unsafe {
                SecKeychainAddGenericPassword(
                    self.0.0,
                    SERVICE.len() as u32,
                    SERVICE.as_ptr().cast(),
                    account.len() as u32,
                    account.as_ptr().cast(),
                    secret.len() as u32,
                    secret.as_ptr().cast(),
                    ptr::null_mut(),
                )
            }),
            (_, None) => check(unsafe { SecKeychainItemDelete(item.0) }),
            (_, Some(secret)) => check(unsafe {
                SecKeychainItemModifyAttributesAndData(
                    item.0,
                    ptr::null(),
                    secret.len() as u32,
                    secret.as_ptr().cast(),
                )
            }),
        }
    }
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(value: *const c_void);
}

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    fn SecKeychainCopyDefault(keychain: *mut *mut c_void) -> i32;
    #[cfg(test)]
    fn SecKeychainOpen(path: *const c_char, keychain: *mut *mut c_void) -> i32;
    #[cfg(test)]
    fn SecKeychainUnlock(
        keychain: *mut c_void,
        length: u32,
        password: *const c_void,
        use_password: u8,
    ) -> i32;
    fn SecKeychainFindGenericPassword(
        keychain: *const c_void,
        service_length: u32,
        service: *const c_char,
        account_length: u32,
        account: *const c_char,
        length: *mut u32,
        password: *mut *mut c_void,
        item: *mut *mut c_void,
    ) -> i32;
    fn SecKeychainAddGenericPassword(
        keychain: *mut c_void,
        service_length: u32,
        service: *const c_char,
        account_length: u32,
        account: *const c_char,
        length: u32,
        password: *const c_void,
        item: *mut *mut c_void,
    ) -> i32;
    fn SecKeychainItemModifyAttributesAndData(
        item: *mut c_void,
        attributes: *const c_void,
        length: u32,
        data: *const c_void,
    ) -> i32;
    fn SecKeychainItemDelete(item: *mut c_void) -> i32;
    fn SecKeychainItemFreeContent(attributes: *mut c_void, data: *mut c_void) -> i32;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "run with smoke-macos-model.py and an isolated fixture Keychain"]
    fn keychain_loopback_process() {
        let root = std::env::var_os("SUPERPOE_MODEL_FIXTURE_ROOT").expect("fixture profile");
        let mut store = Store::new(Path::new(&root));
        store.keychain_path = Some(
            std::env::var_os("SUPERPOE_MODEL_FIXTURE_KEYCHAIN")
                .expect("fixture Keychain")
                .into(),
        );
        let port: u16 = std::env::var("SUPERPOE_MODEL_FIXTURE_PORT")
            .unwrap()
            .parse()
            .unwrap();
        let address = format!("http://127.0.0.1:{port}/v1");
        let other = format!("http://127.0.0.1:{port}/other");
        let mut settings = json!({"baseUrl":address,"model":"fixture-model"});
        let request = |base_url: &str| {
            json!({"baseUrl":base_url,"model":"fixture-model","useSavedKey":true,
            "request":{"messages":[{"role":"user","content":"Use the connection_check tool now to verify the connection. Do not answer in text."}],
                "tools":[{"type":"function","function":{"name":"connection_check","parameters":{"type":"object","properties":{}}}}]}})
        };
        let probe = |base_url: &str| agent_model::fixture_request(&request(base_url), &store);
        let finishes = |reply: Value, reason: &str| {
            assert!(
                reply["frames"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|frame| frame["choices"][0]["finish_reason"] == reason)
            );
        };
        match std::env::var("SUPERPOE_MODEL_FIXTURE_PHASE")
            .unwrap()
            .as_str()
        {
            "seed" => {
                settings["apiKey"] = json!("fixture-session-key");
                let public = store.save(&settings).unwrap();
                assert_eq!(public["hasApiKey"], true);
                assert_eq!(public.as_object().unwrap().len(), 3);
                let file = library::read_text(&store.file(), 32_768).unwrap();
                assert!(!file.contains("fixture-session-key") && !file.contains("encryptedApiKey"));
                finishes(probe(&address).unwrap(), "tool_calls");
                println!("MODEL_FIXTURE_SEEDED");
            }
            "verify" => {
                assert!(store.read().unwrap().has_api_key);
                finishes(probe(&address).unwrap(), "tool_calls");
                finishes(probe(&other).unwrap(), "stop"); // Fixture asserts no Authorization at the alternate endpoint.
                let original = library::read_text(&store.file(), 32_768).unwrap();
                let mut tampered = store.read().unwrap();
                tampered.base_url = other.clone();
                library::write_atomic(&store.file(), &serde_json::to_vec(&tampered).unwrap())
                    .unwrap();
                assert_eq!(probe(&other), Err("secure-storage"));
                library::write_atomic(&store.file(), original.as_bytes()).unwrap();
                settings["removeKey"] = json!(true);
                assert_eq!(store.save(&settings).unwrap()["hasApiKey"], false);
                assert_eq!(
                    store
                        .keychain()
                        .unwrap()
                        .read(&store.account().unwrap())
                        .unwrap(),
                    None
                );
                assert_eq!(probe(&address), Err("auth"));
                println!("MODEL_FIXTURE_VERIFIED");
            }
            _ => panic!("unknown fixture phase"),
        }
    }
}
