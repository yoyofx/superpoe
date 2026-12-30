use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{path::Path, sync::Mutex};

#[cfg(test)]
mod headless;

pub const COMMAND: &str = "clock.read";
pub const APPEARANCE_COMMANDS: [&str; 2] = ["timerAppearance.read", "timerAppearance.save"];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Appearance {
    skin: Skin,
    opacity: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Skin {
    Obsidian,
    Ember,
    Frost,
    Strip,
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            skin: Skin::Obsidian,
            opacity: 100,
        }
    }
}

fn parse_appearance(value: Value) -> Result<Appearance, String> {
    let appearance: Appearance =
        serde_json::from_value(value).map_err(|_| "Invalid timer appearance")?;
    if !(30..=100).contains(&appearance.opacity) || appearance.opacity % 5 != 0 {
        return Err("Invalid timer opacity".into());
    }
    Ok(appearance)
}

fn read_appearance(path: &Path) -> Result<Appearance, String> {
    if !path.try_exists().map_err(|error| error.to_string())? {
        return Ok(Appearance::default());
    }
    let text = crate::library::read_text(path, 4096)?;
    Ok(serde_json::from_str(&text)
        .ok()
        .and_then(|value| parse_appearance(value).ok())
        .unwrap_or_default())
}

pub fn register_appearance(host: &HostChannel, root: &Path) {
    let path = root.join("timer-appearance.v1.json");
    let reader = path.clone();
    crate::bind(host, APPEARANCE_COMMANDS[0], move |_| {
        #[cfg(windows)]
        let double_click_ms = unsafe {
            windows_sys::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime()
        };
        #[cfg(target_os = "macos")]
        let double_click_ms = (objc2_app_kit::NSEvent::doubleClickInterval() * 1000.0).ceil();
        Ok(json!({"appearance": read_appearance(&reader)?, "doubleClickMs": double_click_ms}))
    });
    let writes = Mutex::new(());
    crate::bind(host, APPEARANCE_COMMANDS[1], move |value| {
        let appearance = parse_appearance(value)?;
        let _guard = writes.lock().map_err(|error| error.to_string())?;
        let bytes = serde_json::to_vec(&appearance).map_err(|error| error.to_string())?;
        if !crate::library::read_text(&path, 4096).is_ok_and(|saved| saved.as_bytes() == bytes) {
            crate::library::write_atomic(&path, &bytes).map_err(|error| error.to_string())?;
        }
        Ok(json!(appearance))
    });
}

#[cfg(test)]
mod appearance_tests {
    use super::*;

    #[test]
    fn validates_skin_and_opacity() {
        assert_eq!(
            parse_appearance(json!({"skin":"frost","opacity":65})).unwrap(),
            Appearance {
                skin: Skin::Frost,
                opacity: 65
            }
        );
        for value in [
            json!({"skin":"unknown","opacity":100}),
            json!({"skin":"strip","opacity":29}),
            json!({"skin":"strip","opacity":34}),
            json!({"skin":"strip","opacity":105}),
            json!({"skin":"strip","opacity":100,"other":true}),
        ] {
            assert!(parse_appearance(value).is_err());
        }
    }

    #[test]
    fn appearance_defaults_and_recovers_invalid_saved_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("timer-appearance.v1.json");
        assert_eq!(read_appearance(&path).unwrap(), Appearance::default());
        std::fs::write(&path, "{bad json").unwrap();
        assert_eq!(read_appearance(&path).unwrap(), Appearance::default());
        std::fs::write(&path, r#"{"skin":"ember","opacity":75}"#).unwrap();
        assert_eq!(
            read_appearance(&path).unwrap(),
            Appearance {
                skin: Skin::Ember,
                opacity: 75
            }
        );
    }
}

pub fn register(host: &HostChannel) {
    host.handle(COMMAND, |call| call.reply(read()));
}

fn sample(hour: i32, minute: i32, second: i32, milliseconds: i32) -> Value {
    json!({
        "text": format!("{hour:02}:{minute:02}:{second:02}"),
        "nextTickMs": 1000 - milliseconds,
    })
}

#[cfg(windows)]
fn read() -> Result<Value, String> {
    use windows_sys::Win32::Foundation::SYSTEMTIME;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetLocalTime(time: *mut SYSTEMTIME);
    }
    let mut time = SYSTEMTIME::default();
    unsafe { GetLocalTime(&mut time) };
    Ok(sample(
        time.wHour.into(),
        time.wMinute.into(),
        time.wSecond.into(),
        time.wMilliseconds.into(),
    ))
}

#[cfg(target_os = "macos")]
fn read() -> Result<Value, String> {
    use std::{io, mem::MaybeUninit};

    let mut now = MaybeUninit::uninit();
    if unsafe { libc::clock_gettime(libc::CLOCK_REALTIME, now.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error().to_string());
    }
    let now = unsafe { now.assume_init() };
    let mut local = MaybeUninit::uninit();
    if unsafe { libc::localtime_r(&now.tv_sec, local.as_mut_ptr()) }.is_null() {
        return Err(io::Error::last_os_error().to_string());
    }
    let local = unsafe { local.assume_init() };
    Ok(sample(
        local.tm_hour,
        local.tm_min,
        local.tm_sec,
        (now.tv_nsec / 1_000_000) as i32,
    ))
}
