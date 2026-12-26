use crate::price_hotkey::key;
use windows_sys::Win32::UI::{
    Input::KeyboardAndMouse::{GetAsyncKeyState, INPUT, SendInput},
    WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
};

pub(super) fn editor_focused() -> bool {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut pid) };
    pid == std::process::id()
}

pub(super) fn parse(code: &str) -> Option<u8> {
    let vk = code.strip_prefix("vk:")?.parse::<u8>().ok()?;
    (vk >= 8 && vk < 255 && code == format!("vk:{vk}")).then_some(vk)
}

pub(super) fn label(vk: u8) -> String {
    match vk {
        b'0'..=b'9' | b'A'..=b'Z' => return char::from(vk).to_string(),
        112..=123 => return format!("F{}", vk - 111),
        8 => "Backspace",
        9 => "Tab",
        13 => "Enter",
        16 => "Shift",
        17 => "Ctrl",
        18 => "Alt",
        19 => "Pause",
        20 => "Caps Lock",
        27 => "Esc",
        32 => "Space",
        33 => "Page Up",
        34 => "Page Down",
        35 => "End",
        36 => "Home",
        37 => "Left",
        38 => "Up",
        39 => "Right",
        40 => "Down",
        45 => "Insert",
        46 => "Delete",
        91 => "Left Win",
        92 => "Right Win",
        93 => "Menu",
        144 => "Num Lock",
        145 => "Scroll Lock",
        186 => ";",
        187 => "=",
        188 => ",",
        189 => "-",
        190 => ".",
        191 => "/",
        192 => "\x60",
        219 => "[",
        220 => "\\",
        221 => "]",
        222 => "'",
        _ => return format!("VK {vk}"),
    }
    .to_owned()
}

#[derive(Default)]
pub(super) struct Watch(Vec<(u8, Option<bool>)>);

impl Watch {
    pub(super) fn configure(&mut self, keys: impl Iterator<Item = u8>) {
        self.0 = keys.map(|key| (key, None)).collect()
    }

    pub(super) fn recording(&mut self) {
        // The general modifier VK already covers both left and right variants.
        self.configure((8..=254).filter(|key| !(160..=165).contains(key)));
    }

    pub(super) fn active(&self) -> bool {
        !self.0.is_empty()
    }

    pub(super) fn suppress(&mut self, code: &str) {
        if let Some(vk) = parse(code)
            && let Some((_, previous)) = self.0.iter_mut().find(|(key, _)| *key == vk)
        {
            *previous = Some(true);
        }
    }

    pub(super) fn poll(&mut self) -> Vec<u8> {
        self.edges(|vk| unsafe { GetAsyncKeyState(vk.into()) < 0 })
    }

    fn edges(&mut self, mut pressed: impl FnMut(u8) -> bool) -> Vec<u8> {
        self.0
            .iter_mut()
            .filter_map(|(vk, previous)| {
                let down = pressed(*vk);
                (previous.replace(down) == Some(false) && down).then_some(*vk)
            })
            .collect()
    }
}

pub(super) fn tap(code: &str) -> Result<(), String> {
    let vk = parse(code).ok_or("Invalid keyboard action")?.into();
    let pair = [key(vk, false), key(vk, true)];
    let size = size_of::<INPUT>() as i32;
    match unsafe { SendInput(2, pair.as_ptr(), size) } {
        2 => return Ok(()),
        1 => {
            unsafe { SendInput(1, &pair[1], size) };
        }
        _ => {}
    }
    Err("键盘操作发送失败".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_reads_requested_triggers_and_ignores_initial_and_held_keys() {
        let mut watch = Watch::default();
        assert!(watch.edges(|_| panic!()).is_empty());
        watch.configure([117].into_iter());
        assert!(
            watch
                .edges(|vk| {
                    assert_eq!(vk, 117);
                    true
                })
                .is_empty()
        );
        assert!(watch.edges(|_| false).is_empty());
        assert_eq!(watch.edges(|_| true), [117]);
        assert!(watch.edges(|_| true).is_empty());
        assert_eq!(label(117), "F6");
        watch.edges(|_| false);
        watch.suppress("vk:117");
        assert!(watch.edges(|_| true).is_empty());
        for invalid in ["vk:1", "vk:02", "vk:256", "vk:065", "a"] {
            assert!(parse(invalid).is_none());
        }
    }
}
