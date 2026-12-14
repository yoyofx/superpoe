use super::{no_args, smoke, wide};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{env, ffi::OsString, os::windows::ffi::OsStrExt, path::Path, ptr};
use windows_sys::Win32::{
    Foundation::ERROR_SUCCESS,
    System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_NONE, REG_OPTION_NON_VOLATILE, REG_SZ,
        RegCloseKey, RegCreateKeyExW, RegSetValueExW,
    },
    UI::{
        Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify, ShellExecuteW},
        WindowsAndMessaging::SW_SHOWNORMAL,
    },
};

const PROG_ID: &str = "SuperPoE2.NSH.spoe";
const CAPABILITIES: &str = r"Software\SuperPoE2\NSH\Capabilities";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Confirmation {
    confirmed: bool,
}

fn confirm(args: Value) -> Result<(), String> {
    let request: Confirmation = serde_json::from_value(args).map_err(|_| "desktop-spoe-confirm")?;
    if !request.confirmed {
        return Err("desktop-spoe-confirm".into());
    }
    Ok(())
}

struct RegistryValue {
    key: &'static str,
    name: &'static str,
    data: Option<OsString>,
}

fn registration_plan(exe: &Path) -> Result<Vec<RegistryValue>, String> {
    if !exe.is_absolute()
        || exe
            .as_os_str()
            .encode_wide()
            .any(|c| c == 0 || c == b'"' as u16 || c == b'%' as u16)
    {
        return Err("desktop-spoe-path".into());
    }
    let mut command = OsString::from("\"");
    command.push(exe.as_os_str());
    command.push("\" \"%1\"");
    Ok(vec![
        RegistryValue {
            key: r"Software\Classes\SuperPoE2.NSH.spoe",
            name: "",
            data: Some("SuperPoE2 NSH Build".into()),
        },
        RegistryValue {
            key: r"Software\Classes\SuperPoE2.NSH.spoe\shell\open\command",
            name: "",
            data: Some(command),
        },
        RegistryValue {
            key: r"Software\Classes\.spoe\OpenWithProgids",
            name: PROG_ID,
            data: None,
        },
        RegistryValue {
            key: CAPABILITIES,
            name: "ApplicationName",
            data: Some("SuperPoE2 NSH Preview".into()),
        },
        RegistryValue {
            key: CAPABILITIES,
            name: "ApplicationDescription",
            data: Some("Open SuperPoE2 build files with NSH Preview".into()),
        },
        RegistryValue {
            key: r"Software\SuperPoE2\NSH\Capabilities\FileAssociations",
            name: ".spoe",
            data: Some(PROG_ID.into()),
        },
        RegistryValue {
            key: r"Software\RegisteredApplications",
            name: "SuperPoE2 NSH Preview",
            data: Some(CAPABILITIES.into()),
        },
    ])
}

struct OpenKey(HKEY);

impl Drop for OpenKey {
    fn drop(&mut self) {
        unsafe { RegCloseKey(self.0) };
    }
}

fn write_value(entry: &RegistryValue) -> Result<(), String> {
    let mut handle = ptr::null_mut();
    let result = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            wide(entry.key).as_ptr(),
            0,
            ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            ptr::null(),
            &mut handle,
            ptr::null_mut(),
        )
    };
    if result != ERROR_SUCCESS {
        return Err("desktop-spoe-register".into());
    }
    let key = OpenKey(handle);
    let value = entry.data.as_ref().map(wide);
    let (kind, data, length) = match value.as_ref() {
        Some(text) => (
            REG_SZ,
            text.as_ptr().cast::<u8>(),
            u32::try_from(text.len() * 2).map_err(|_| "desktop-spoe-register")?,
        ),
        None => (REG_NONE, ptr::null(), 0),
    };
    let result = unsafe { RegSetValueExW(key.0, wide(entry.name).as_ptr(), 0, kind, data, length) };
    if result != ERROR_SUCCESS {
        return Err("desktop-spoe-register".into());
    }
    Ok(())
}

pub(super) fn register(args: Value) -> Result<Value, String> {
    confirm(args)?;
    if smoke() {
        return Err("desktop-spoe-unavailable".into());
    }
    let exe = env::current_exe().map_err(|_| "desktop-spoe-path")?;
    let plan = registration_plan(&exe)?;
    for entry in &plan {
        write_value(entry)?;
    }
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED as i32,
            SHCNF_IDLIST,
            ptr::null(),
            ptr::null(),
        )
    };
    Ok(json!("registered"))
}

pub(super) fn open_default_apps(args: Value) -> Result<Value, String> {
    no_args(args)?;
    if smoke() {
        return Err("desktop-spoe-unavailable".into());
    }
    let opened = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            windows_sys::w!("open"),
            windows_sys::w!("ms-settings:defaultapps"),
            ptr::null(),
            ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if opened as isize <= 32 {
        return Err("desktop-default-apps".into());
    }
    Ok(json!("opened"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registration_requires_explicit_confirmation_without_extra_arguments() {
        assert!(confirm(json!({"confirmed":true})).is_ok());
        for args in [
            json!(null),
            json!({}),
            json!({"confirmed":false}),
            json!({"confirmed":"true"}),
            json!({"confirmed":true,"path":"C:\\other.exe"}),
        ] {
            assert!(confirm(args.clone()).is_err());
            assert!(register(args).is_err());
        }
    }

    #[test]
    fn registration_plan_is_user_scoped_and_does_not_choose_the_default() {
        let plan = registration_plan(Path::new(r"C:\程序 files\SuperPoE2.exe")).unwrap();
        assert_eq!(plan.len(), 7);
        let command = plan
            .iter()
            .find(|item| item.key.ends_with(r"shell\open\command"))
            .unwrap();
        assert_eq!(
            command.data.as_deref(),
            Some(std::ffi::OsStr::new(
                "\"C:\\程序 files\\SuperPoE2.exe\" \"%1\""
            ))
        );
        let open_with = plan
            .iter()
            .find(|item| item.key.ends_with(r".spoe\OpenWithProgids"))
            .unwrap();
        assert_eq!(open_with.name, PROG_ID);
        assert!(open_with.data.is_none());
        assert!(
            plan.iter()
                .all(|item| !item.key.contains("UserChoice")
                    && item.key != r"Software\Classes\.spoe")
        );
        assert!(
            plan.iter()
                .any(|item| item.key == r"Software\RegisteredApplications"
                    && item.data.as_deref() == Some(std::ffi::OsStr::new(CAPABILITIES)))
        );
        assert!(
            plan.iter()
                .any(|item| item.key.ends_with(r"Capabilities\FileAssociations")
                    && item.name == ".spoe"
                    && item.data.as_deref() == Some(std::ffi::OsStr::new(PROG_ID)))
        );
    }

    #[test]
    fn rejects_ambiguous_or_invalid_executable_paths() {
        for path in [
            r"relative.exe",
            "C:\\bad\"name.exe",
            "C:\\bad%1name.exe",
            "C:\\bad\0name.exe",
        ] {
            assert!(registration_plan(Path::new(path)).is_err());
        }
    }
}
