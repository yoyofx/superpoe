use std::path::Path;

use serde_json::{Value, json};

const BUTTONS: &[(u16, &str, &str)] = &[
    (0x1000, "button:a", "A"),
    (0x2000, "button:b", "B"),
    (0x4000, "button:x", "X"),
    (0x8000, "button:y", "Y"),
    (0x0100, "button:lb", "LB"),
    (0x0200, "button:rb", "RB"),
    (0x0010, "button:start", "Start"),
    (0x0020, "button:back", "Back"),
    (0x0040, "button:left-thumb", "左摇杆按键"),
    (0x0080, "button:right-thumb", "右摇杆按键"),
    (0x0001, "dpad:up", "十字键上"),
    (0x0002, "dpad:down", "十字键下"),
    (0x0004, "dpad:left", "十字键左"),
    (0x0008, "dpad:right", "十字键右"),
];
const TRIGGER_THRESHOLD: u8 = 32;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
#[repr(C)]
struct Report {
    buttons: u16,
    left_trigger: u8,
    right_trigger: u8,
    left_x: i16,
    left_y: i16,
    right_x: i16,
    right_y: i16,
}

impl Report {
    fn merged(self, other: Self) -> Self {
        Self {
            buttons: self.buttons | other.buttons,
            left_trigger: self.left_trigger.max(other.left_trigger),
            right_trigger: self.right_trigger.max(other.right_trigger),
            ..self
        }
    }

    fn set_button(&mut self, code: &str, down: bool) -> Result<(), String> {
        if let Some(&(mask, _, _)) = BUTTONS.iter().find(|(_, name, _)| *name == code) {
            if down {
                self.buttons |= mask;
            } else {
                self.buttons &= !mask;
            }
        } else {
            match code {
                "trigger:lt" => self.left_trigger = if down { u8::MAX } else { 0 },
                "trigger:rt" => self.right_trigger = if down { u8::MAX } else { 0 },
                _ => return Err(format!("不支持的手柄按键: {code}")),
            }
        }
        Ok(())
    }
}

pub(super) fn valid_button(code: &str) -> bool {
    matches!(code, "trigger:lt" | "trigger:rt") || BUTTONS.iter().any(|(_, name, _)| *name == code)
}

#[derive(Default)]
struct Tracker {
    previous: [Report; 4],
    physical_present: bool,
}

impl Tracker {
    fn poll(
        &mut self,
        states: [Option<Report>; 4],
        excluded: Option<usize>,
    ) -> (Vec<(&'static str, &'static str)>, Report) {
        let mut events = Vec::new();
        let mut physical = None;
        for (index, state) in states.into_iter().enumerate() {
            let Some(state) = state.filter(|_| Some(index) != excluded) else {
                self.previous[index] = Report::default();
                continue;
            };
            physical.get_or_insert(state);
            let previous = self.previous[index];
            self.previous[index] = state;
            for &(mask, code, label) in BUTTONS {
                if state.buttons & mask != 0 && previous.buttons & mask == 0 {
                    events.push((code, label));
                }
            }
            if state.left_trigger > TRIGGER_THRESHOLD && previous.left_trigger <= TRIGGER_THRESHOLD
            {
                events.push(("trigger:lt", "LT"));
            }
            if state.right_trigger > TRIGGER_THRESHOLD
                && previous.right_trigger <= TRIGGER_THRESHOLD
            {
                events.push(("trigger:rt", "RT"));
            }
        }
        self.physical_present = physical.is_some();
        (events, physical.unwrap_or_default())
    }
}

mod windows {
    use super::{Path, Report, Tracker, Value, json};
    use std::{
        ffi::{OsStr, c_void},
        os::windows::ffi::OsStrExt,
        ptr, thread,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::{FreeLibrary, HMODULE},
        System::LibraryLoader::{
            GetProcAddress, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32,
            LoadLibraryExW,
        },
    };

    const CLIENT_PATH: &str = "native/bin/win32-x64/vigemclient.dll";
    const VIGEM_OK: u32 = 0x20000000;

    struct Module(HMODULE);

    impl Module {
        fn load(name: &OsStr, flags: u32) -> Result<Self, String> {
            let wide: Vec<u16> = name.encode_wide().chain(Some(0)).collect();
            let handle = unsafe { LoadLibraryExW(wide.as_ptr(), ptr::null_mut(), flags) };
            if handle.is_null() {
                Err(std::io::Error::last_os_error().to_string())
            } else {
                Ok(Self(handle))
            }
        }
    }

    impl Drop for Module {
        fn drop(&mut self) {
            unsafe { FreeLibrary(self.0) };
        }
    }

    macro_rules! load_function {
        ($module:expr, $name:literal, $signature:ty) => {{
            let address = unsafe { GetProcAddress($module.0, concat!($name, "\0").as_ptr()) }
                .ok_or_else(|| format!("缺少动态库函数 {}", $name))?;
            unsafe {
                std::mem::transmute::<unsafe extern "system" fn() -> isize, $signature>(address)
            }
        }};
    }

    #[derive(Clone, Copy, Default)]
    #[repr(C)]
    struct XInputState {
        packet: u32,
        gamepad: Report,
    }

    struct XInput {
        _module: Module,
        get_state: unsafe extern "system" fn(u32, *mut XInputState) -> u32,
    }

    impl XInput {
        fn load() -> Result<Self, String> {
            let module = ["xinput1_4.dll", "xinput1_3.dll"]
                .into_iter()
                .find_map(|name| Module::load(OsStr::new(name), LOAD_LIBRARY_SEARCH_SYSTEM32).ok())
                .ok_or_else(|| "无法加载 Windows XInput".to_owned())?;
            let get_state = load_function!(
                module,
                "XInputGetState",
                unsafe extern "system" fn(u32, *mut XInputState) -> u32
            );
            Ok(Self {
                _module: module,
                get_state,
            })
        }

        fn states(&self) -> [Option<Report>; 4] {
            std::array::from_fn(|slot| {
                let mut state = XInputState::default();
                (unsafe { (self.get_state)(slot as u32, &mut state) } == 0).then_some(state.gamepad)
            })
        }
    }

    struct Api {
        _module: Module,
        alloc: unsafe extern "C" fn() -> *mut c_void,
        free: unsafe extern "C" fn(*mut c_void),
        connect: unsafe extern "C" fn(*mut c_void) -> u32,
        disconnect: unsafe extern "C" fn(*mut c_void),
        target_alloc: unsafe extern "C" fn() -> *mut c_void,
        target_free: unsafe extern "C" fn(*mut c_void),
        target_add: unsafe extern "C" fn(*mut c_void, *mut c_void) -> u32,
        target_remove: unsafe extern "C" fn(*mut c_void, *mut c_void) -> u32,
        target_update: unsafe extern "C" fn(*mut c_void, *mut c_void, Report) -> u32,
    }

    impl Api {
        fn load(root: &Path) -> Result<Self, String> {
            if !root.is_absolute() {
                return Err("资源目录必须是绝对路径".to_owned());
            }
            let path = root
                .join(CLIENT_PATH)
                .canonicalize()
                .map_err(|error| format!("未找到 ViGEmClient.dll: {error}"))?;
            let module = Module::load(
                path.as_os_str(),
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
            )
            .map_err(|error| format!("无法加载 ViGEmClient.dll: {error}"))?;
            Ok(Self {
                alloc: load_function!(module, "vigem_alloc", unsafe extern "C" fn() -> *mut c_void),
                free: load_function!(module, "vigem_free", unsafe extern "C" fn(*mut c_void)),
                connect: load_function!(
                    module,
                    "vigem_connect",
                    unsafe extern "C" fn(*mut c_void) -> u32
                ),
                disconnect: load_function!(
                    module,
                    "vigem_disconnect",
                    unsafe extern "C" fn(*mut c_void)
                ),
                target_alloc: load_function!(
                    module,
                    "vigem_target_x360_alloc",
                    unsafe extern "C" fn() -> *mut c_void
                ),
                target_free: load_function!(
                    module,
                    "vigem_target_free",
                    unsafe extern "C" fn(*mut c_void)
                ),
                target_add: load_function!(
                    module,
                    "vigem_target_add",
                    unsafe extern "C" fn(*mut c_void, *mut c_void) -> u32
                ),
                target_remove: load_function!(
                    module,
                    "vigem_target_remove",
                    unsafe extern "C" fn(*mut c_void, *mut c_void) -> u32
                ),
                target_update: load_function!(
                    module,
                    "vigem_target_x360_update",
                    unsafe extern "C" fn(*mut c_void, *mut c_void, Report) -> u32
                ),
                _module: module,
            })
        }
    }

    struct Session {
        api: Api,
        client: *mut c_void,
        target: *mut c_void,
        bus_connected: bool,
        target_added: bool,
        slot: usize,
    }

    impl Session {
        fn open(api: Api) -> Result<Self, (String, bool)> {
            let mut session = Self {
                api,
                client: ptr::null_mut(),
                target: ptr::null_mut(),
                bus_connected: false,
                target_added: false,
                slot: 0,
            };
            session.client = unsafe { (session.api.alloc)() };
            if session.client.is_null() {
                return Err(("虚拟手柄客户端创建失败".to_owned(), false));
            }
            if unsafe { (session.api.connect)(session.client) } != VIGEM_OK {
                return Err(("虚拟手柄驱动未安装或无法连接".to_owned(), true));
            }
            session.bus_connected = true;
            session.target = unsafe { (session.api.target_alloc)() };
            if session.target.is_null() {
                return Err(("虚拟手柄目标创建失败".to_owned(), false));
            }
            if unsafe { (session.api.target_add)(session.client, session.target) } != VIGEM_OK {
                return Err(("虚拟手柄设备创建失败".to_owned(), false));
            }
            session.target_added = true;
            Ok(session)
        }

        fn update(&self, report: Report) -> Result<(), String> {
            if unsafe { (self.api.target_update)(self.client, self.target, report) } == VIGEM_OK {
                Ok(())
            } else {
                Err("虚拟手柄状态发送失败".to_owned())
            }
        }
    }

    impl Drop for Session {
        fn drop(&mut self) {
            unsafe {
                if self.target_added {
                    let _ = (self.api.target_update)(self.client, self.target, Report::default());
                    let _ = (self.api.target_remove)(self.client, self.target);
                }
                if !self.target.is_null() {
                    (self.api.target_free)(self.target);
                }
                if self.bus_connected {
                    (self.api.disconnect)(self.client);
                }
                if !self.client.is_null() {
                    (self.api.free)(self.client);
                }
            }
        }
    }

    fn added_slot(
        before: &[Option<Report>; 4],
        after: &[Option<Report>; 4],
    ) -> Result<Option<usize>, String> {
        if before
            .iter()
            .zip(after)
            .any(|(old, new)| old.is_some() && new.is_none())
        {
            return Err("连接虚拟手柄时实体手柄发生断连，请重试".to_owned());
        }
        let mut added = before
            .iter()
            .zip(after)
            .enumerate()
            .filter(|(_, (old, new))| old.is_none() && new.is_some())
            .map(|(slot, _)| slot);
        let first = added.next();
        if added.next().is_some() {
            return Err("无法区分新增的实体手柄与虚拟手柄，请重试".to_owned());
        }
        Ok(first)
    }

    pub(crate) struct Gamepad {
        root: std::path::PathBuf,
        source: Result<XInput, String>,
        session: Option<Session>,
        tracker: Tracker,
        physical: Report,
        macros: Report,
        potion: Option<(Report, Instant)>,
        error: Option<String>,
        driver_unavailable: bool,
    }

    impl Gamepad {
        pub(crate) fn new(repo: &Path) -> Self {
            Self {
                root: repo.to_owned(),
                source: XInput::load(),
                session: None,
                tracker: Tracker::default(),
                physical: Report::default(),
                macros: Report::default(),
                potion: None,
                error: None,
                driver_unavailable: false,
            }
        }

        pub(crate) fn connected(&self) -> bool {
            self.session.is_some()
        }

        pub(crate) fn status(&self) -> Value {
            let exists = self.root.is_absolute() && self.root.join(CLIENT_PATH).is_file();
            let message = self
                .error
                .as_deref()
                .or_else(|| self.source.as_ref().err().map(String::as_str))
                .unwrap_or(if !exists {
                    "未找到 ViGEmClient.dll"
                } else if self.session.is_some() {
                    "虚拟手柄已连接"
                } else {
                    "虚拟手柄驱动可用"
                });
            let mut status = json!({
                "enabled": self.session.is_some(),
                "supported": true,
                "driver": if exists { "vigembus" } else { "none" },
                "available": exists && self.source.is_ok() && !self.driver_unavailable,
                "connected": self.session.is_some(),
                "message": message,
            });
            if let Some(session) = &self.session {
                status["xInputIndex"] = json!(session.slot);
            }
            status
        }

        pub(crate) fn connect(&mut self) -> Result<(), String> {
            if self.session.is_some() {
                return Ok(());
            }
            self.driver_unavailable = false;
            let result = self.connect_inner();
            self.error = result.as_ref().err().cloned();
            result
        }

        fn connect_inner(&mut self) -> Result<(), String> {
            let source = self.source.as_ref().map_err(Clone::clone)?;
            let before = source.states();
            if before.iter().all(Option::is_some) {
                return Err("没有可用的 XInput 手柄槽位".to_owned());
            }
            let mut session = match Session::open(Api::load(&self.root)?) {
                Ok(session) => session,
                Err((error, driver_unavailable)) => {
                    self.driver_unavailable = driver_unavailable;
                    return Err(error);
                }
            };
            let deadline = Instant::now() + Duration::from_secs(2);
            let mut candidate: Option<(usize, Instant)> = None;
            loop {
                let now = Instant::now();
                match added_slot(&before, &source.states())? {
                    Some(slot) => match candidate {
                        Some((previous, since))
                            if previous == slot
                                && now.duration_since(since) >= Duration::from_millis(100) =>
                        {
                            session.slot = slot;
                            session.update(Report::default())?;
                            self.session = Some(session);
                            self.tracker = Tracker::default();
                            self.physical = Report::default();
                            self.macros = Report::default();
                            return Ok(());
                        }
                        Some((previous, _)) if previous == slot => {}
                        _ => candidate = Some((slot, now)),
                    },
                    None => candidate = None,
                }
                if now >= deadline {
                    return Err("虚拟手柄已创建，但 XInput 未发现新增槽位".to_owned());
                }
                thread::sleep(Duration::from_millis(25));
            }
        }

        pub(crate) fn disconnect(&mut self) {
            self.session = None;
            self.potion = None;
            self.macros = Report::default();
            self.physical = Report::default();
            self.tracker = Tracker::default();
        }

        pub(crate) fn poll(&mut self) -> Result<Vec<(&'static str, &'static str)>, String> {
            let states = self.source.as_ref().map_err(Clone::clone)?.states();
            let slot = self.session.as_ref().map(|session| session.slot);
            if slot.is_some_and(|index| states[index].is_none()) {
                let error = "虚拟手柄已断开".to_owned();
                self.disconnect();
                self.error = Some(error.clone());
                return Err(error);
            }
            let was_present = self.tracker.physical_present;
            let (events, physical) = self.tracker.poll(states, slot);
            if slot.is_some() && was_present && !self.tracker.physical_present {
                self.disconnect();
                self.error = Some("实体手柄已断开".into());
                return Err("实体手柄已断开".into());
            }
            self.physical = physical;
            if self.potion.is_some_and(|(_, due)| Instant::now() >= due) {
                self.potion = None;
            }
            if self.connected() {
                self.update()?;
            }
            Ok(events)
        }

        pub(crate) fn set_button(&mut self, code: &str, down: bool) -> Result<(), String> {
            self.macros.set_button(code, down)?;
            self.update()
        }

        pub(crate) fn tap_potion(&mut self, code: &str) -> Result<bool, String> {
            if !self.connected() {
                return Err("请先连接虚拟手柄".into());
            }
            if self.potion.is_some() {
                return Ok(false);
            }
            let mut report = Report::default();
            report.set_button(code, true)?;
            self.potion = Some((report, Instant::now() + Duration::from_millis(50)));
            self.update()?;
            Ok(true)
        }

        pub(crate) fn release_potion(&mut self) -> Result<(), String> {
            if self.potion.take().is_some() {
                self.update()?;
            }
            Ok(())
        }

        fn update(&mut self) -> Result<(), String> {
            let Some(session) = &self.session else {
                return Err("虚拟手柄未连接".to_owned());
            };
            let mut report = self.physical.merged(self.macros);
            if let Some((potion, _)) = self.potion {
                report = report.merged(potion);
            }
            if let Err(error) = session.update(report) {
                self.disconnect();
                self.error = Some(error.clone());
                return Err(error);
            }
            Ok(())
        }
    }

    impl Drop for Gamepad {
        fn drop(&mut self) {
            self.disconnect();
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn rejects_ambiguous_or_disconnected_slots() {
            let state = Some(Report::default());
            let before = [state, None, None, None];
            assert_eq!(
                added_slot(&before, &[state, state, None, None]).unwrap(),
                Some(1)
            );
            assert!(added_slot(&before, &[state, state, state, None]).is_err());
            assert!(added_slot(&before, &[None, state, None, None]).is_err());
        }
    }
}

pub(super) use windows::Gamepad;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn report_matches_xinput_binary_layout() {
        assert_eq!(std::mem::size_of::<Report>(), 12);
        assert_eq!(std::mem::align_of::<Report>(), 2);
    }

    #[test]
    fn triggers_emit_only_when_crossing_threshold() {
        let mut tracker = Tracker::default();
        let mut state = Report {
            left_trigger: 32,
            right_trigger: 33,
            ..Report::default()
        };
        assert_eq!(
            tracker.poll([Some(state), None, None, None], None).0,
            vec![("trigger:rt", "RT")]
        );
        state.left_trigger = 33;
        assert_eq!(
            tracker.poll([Some(state), None, None, None], None).0,
            vec![("trigger:lt", "LT")]
        );
        assert!(
            tracker
                .poll([Some(state), None, None, None], None)
                .0
                .is_empty()
        );
        state.left_trigger = 32;
        tracker.poll([Some(state), None, None, None], None);
        state.left_trigger = 255;
        assert_eq!(
            tracker.poll([Some(state), None, None, None], None).0,
            vec![("trigger:lt", "LT")]
        );
    }

    #[test]
    fn disconnect_releases_the_physical_state_and_edge_history() {
        let mut tracker = Tracker::default();
        let state = Report {
            buttons: 0x1000,
            left_trigger: 255,
            ..Report::default()
        };
        assert_eq!(
            tracker.poll([Some(state), None, None, None], None).0.len(),
            2
        );
        assert!(tracker.physical_present);
        let (events, forwarded) = tracker.poll([None; 4], None);
        assert!(!tracker.physical_present);
        assert!(events.is_empty());
        assert_eq!(forwarded, Report::default());
        assert_eq!(
            tracker.poll([Some(state), None, None, None], None).0.len(),
            2
        );
    }

    #[test]
    fn merges_macro_buttons_and_triggers_without_clobbering_physical_input() {
        let physical = Report {
            buttons: 0x1000,
            left_trigger: 42,
            right_trigger: 210,
            left_x: -1234,
            right_y: 7654,
            ..Report::default()
        };
        let mut action = Report::default();
        action.set_button("button:b", true).unwrap();
        action.set_button("trigger:lt", true).unwrap();
        assert_eq!(
            physical.merged(action),
            Report {
                buttons: 0x3000,
                left_trigger: 255,
                ..physical
            }
        );
        action.set_button("trigger:lt", false).unwrap();
        assert_eq!(physical.merged(action).left_trigger, 42);
        let mut potion = Report::default();
        potion.set_button("button:b", true).unwrap();
        let combined = physical.merged(action).merged(potion);
        action.set_button("button:b", false).unwrap();
        assert_eq!(physical.merged(action).merged(potion), combined);
        assert_eq!(physical.merged(action), physical);
        assert!(action.set_button("bad", true).is_err());
        assert!(valid_button("dpad:up"));
        assert!(!valid_button("button:guide"));
    }

    #[test]
    fn ignores_virtual_slot_for_events_and_passthrough() {
        let mut tracker = Tracker::default();
        let physical = Report {
            buttons: 0x1000,
            left_x: 1000,
            ..Report::default()
        };
        let virtual_pad = Report {
            buttons: 0x2000,
            left_trigger: 255,
            ..Report::default()
        };
        let states = [Some(physical), Some(virtual_pad), None, None];
        let (events, forwarded) = tracker.poll(states, Some(1));
        assert_eq!(events, vec![("button:a", "A")]);
        assert_eq!(forwarded, physical);
        assert!(
            tracker
                .poll([None, Some(virtual_pad), None, None], Some(1))
                .0
                .is_empty()
        );
        assert_eq!(
            tracker
                .poll([None, Some(virtual_pad), None, None], Some(1))
                .1,
            Report::default()
        );
    }
}
