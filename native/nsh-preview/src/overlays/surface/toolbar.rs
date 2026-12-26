mod paint;
use super::{Settings, Window};
use crate::library;
use paint::{Face, Painter};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    sync::OnceLock,
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::ScreenToClient,
    System::LibraryLoader::GetModuleHandleW,
    UI::{
        Controls::*,
        HiDpi::GetDpiForWindow,
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON},
        WindowsAndMessaging::*,
    },
};

const WIDTH: i32 = 237;
const HEIGHT: i32 = 50;
// Sprite origin, hit target width, host action. Standard buttons have a 1 DIP gutter.
const BUTTONS: [(i32, i32, &str); 6] = [
    (42, 26, "radar"),
    (71, 26, "timer"),
    (100, 26, "market"),
    (129, 26, "reference"),
    (158, 26, "calculator"),
    (189, 28, "settings"),
];
fn px(dip: i32, dpi: u32) -> i32 {
    (dip * dpi as i32 + 48) / 96
}
fn button_rect(i: usize, dpi: u32) -> RECT {
    let (x, width, _) = BUTTONS[i];
    let left = x + (28 - width) / 2;
    RECT {
        left: px(left, dpi),
        top: px(12, dpi),
        right: px(left + width, dpi),
        bottom: px(38, dpi),
    }
}
fn button_at(p: POINT, dpi: u32) -> Option<usize> {
    (0..BUTTONS.len()).find(|&i| {
        let r = button_rect(i, dpi);
        (r.left..r.right).contains(&p.x) && (r.top..r.bottom).contains(&p.y)
    })
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Tone {
    Off,
    Waiting,
    Active,
    Failed,
}
impl Tone {
    fn from_phase(phase: &str) -> Self {
        match phase {
            "off" => Self::Off,
            "waiting-game" | "waiting-focus" | "connecting" => Self::Waiting,
            "connected" => Self::Active,
            _ => Self::Failed,
        }
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
struct Status {
    radar: Tone,
    timer: bool,
    calculator: bool,
}

#[derive(Serialize, Deserialize, Debug, PartialEq, Clone, Copy)]
struct Position {
    x: f64,
    y: f64,
}
impl Position {
    fn load(path: &Path) -> Option<Self> {
        serde_json::from_str(&library::read_text(path, 1024).ok()?).ok()
    }
}
#[derive(Clone, Copy)]
struct Layout {
    origin: POINT,
    size: RECT,
    dpi: u32,
}
impl Layout {
    fn place(self, position: Option<Position>) -> POINT {
        let max_x = (self.size.right - px(WIDTH, self.dpi)).max(0);
        let max_y = (self.size.bottom - px(HEIGHT, self.dpi)).max(0);
        let scale = f64::from(self.dpi) / 96.;
        POINT {
            x: self.origin.x
                + position
                    .map_or(max_x / 2, |p| (p.x * scale).round() as i32)
                    .clamp(0, max_x),
            y: self.origin.y
                + position
                    .map_or(px(4, self.dpi), |p| (p.y * scale).round() as i32)
                    .clamp(0, max_y),
        }
    }
    fn drag(self, cursor: POINT, grab: POINT) -> Position {
        let scale = f64::from(self.dpi) / 96.;
        let clamp = |v: i32, max: i32| f64::from(v.clamp(0, max.max(0))) / scale;
        Position {
            x: clamp(
                cursor.x - grab.x - self.origin.x,
                self.size.right - px(WIDTH, self.dpi),
            ),
            y: clamp(
                cursor.y - grab.y - self.origin.y,
                self.size.bottom - px(HEIGHT, self.dpi),
            ),
        }
    }
}

fn local(hwnd: HWND, mut pt: POINT) -> POINT {
    unsafe {
        ScreenToClient(hwnd, &mut pt);
    }
    pt
}
unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_MOUSEACTIVATE => MA_NOACTIVATE as _,
            WM_NCHITTEST | WM_SETCURSOR => {
                let mut bounds = RECT::default();
                GetClientRect(hwnd, &mut bounds);
                let dpi = ((bounds.right * 96 + WIDTH / 2) / WIDTH).max(1) as u32;
                if msg == WM_NCHITTEST {
                    let p = local(
                        hwnd,
                        POINT {
                            x: l as i16 as i32,
                            y: (l >> 16) as i16 as i32,
                        },
                    );
                    if (px(8, dpi)..px(WIDTH - 8, dpi)).contains(&p.x)
                        && (px(8, dpi)..px(HEIGHT - 8, dpi)).contains(&p.y)
                    {
                        HTCLIENT as _
                    } else {
                        HTTRANSPARENT as _
                    }
                } else {
                    let mut pt = POINT::default();
                    GetCursorPos(&mut pt);
                    let cursor = if button_at(local(hwnd, pt), dpi).is_some() {
                        IDC_HAND
                    } else {
                        IDC_SIZEALL
                    };
                    SetCursor(LoadCursorW(null_mut(), cursor));
                    1
                }
            }
            _ => DefWindowProcW(hwnd, msg, w, l),
        }
    }
}
fn create_window() -> Result<Window, &'static str> {
    static CLASS: OnceLock<u16> = OnceLock::new();
    unsafe {
        let instance = GetModuleHandleW(null());
        let name = windows_sys::w!("SuperPoE2.NSH.GameToolbar");
        let atom = CLASS.get_or_init(|| {
            InitCommonControlsEx(&INITCOMMONCONTROLSEX {
                dwSize: size_of::<INITCOMMONCONTROLSEX>() as u32,
                dwICC: ICC_BAR_CLASSES,
            });
            RegisterClassW(&WNDCLASSW {
                lpfnWndProc: Some(proc),
                hInstance: instance,
                lpszClassName: name,
                ..Default::default()
            })
        });
        if *atom == 0 {
            return Err("overlay");
        }
        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_LAYERED,
            name,
            windows_sys::w!("SuperPoE2 游戏浮层工具栏"),
            WS_POPUP,
            0,
            0,
            1,
            1,
            null_mut(),
            null_mut(),
            instance,
            null(),
        );
        if hwnd.is_null() {
            return Err("overlay");
        }
        Ok(Window(hwnd))
    }
}

struct Tips {
    _window: Window,
    _texts: [Vec<u16>; BUTTONS.len() + 1],
    key: (u32, Status, bool, bool),
}
impl Tips {
    fn new(parent: HWND, key: (u32, Status, bool, bool)) -> Option<Self> {
        let (dpi, status, radar_settings, timer_settings) = key;
        let phase = match status.radar {
            Tone::Off => "已关闭",
            Tone::Active => "已连接",
            Tone::Waiting => "连接中",
            Tone::Failed => "连接失败",
        };
        let timer = if status.timer {
            "显示中"
        } else {
            "已隐藏"
        };
        let mut texts = [
            format!(
                "地图雷达 · {phase} · {}",
                if radar_settings {
                    "打开地图雷达设置"
                } else {
                    "开启或关闭雷达"
                }
            ),
            format!(
                "地图计时器 · {timer} · {}",
                if timer_settings {
                    "打开地图计时器设置"
                } else {
                    "显示或隐藏计时窗"
                }
            ),
            "打开集市增强".into(),
            "打开资料参考浮窗".into(),
            if status.calculator {
                "装备计算器 · 已开启"
            } else {
                "开启装备计算器"
            }
            .into(),
            "打开游戏浮层页面".into(),
            "点击打开 SuperPoE2，按住可拖动工具栏".into(),
        ]
        .map(|s| s.encode_utf16().chain([0]).collect::<Vec<_>>());
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                TOOLTIPS_CLASSW,
                null(),
                WS_POPUP | TTS_ALWAYSTIP | TTS_NOPREFIX,
                0,
                0,
                0,
                0,
                parent,
                null_mut(),
                null_mut(),
                null(),
            );
            if hwnd.is_null() {
                return None;
            }
            let window = Window(hwnd);
            for (i, text) in texts.iter_mut().enumerate() {
                let rect = if i < BUTTONS.len() {
                    button_rect(i, dpi)
                } else {
                    RECT {
                        left: px(8, dpi),
                        top: px(8, dpi),
                        right: px(42, dpi),
                        bottom: px(42, dpi),
                    }
                };
                let tool = TTTOOLINFOW {
                    cbSize: size_of::<TTTOOLINFOW>() as u32,
                    uFlags: TTF_SUBCLASS,
                    hwnd: parent,
                    uId: i + 1,
                    rect,
                    lpszText: text.as_mut_ptr(),
                    ..Default::default()
                };
                SendMessageW(hwnd, TTM_ADDTOOLW, 0, (&raw const tool) as LPARAM);
            }
            Some(Self {
                _window: window,
                _texts: texts,
                key,
            })
        }
    }
}

pub(super) struct Toolbar {
    tips: Option<Tips>,
    window: Window,
    painter: Option<Painter>,
    game: HWND,
    layout: Option<Layout>,
    path: PathBuf,
    position: Option<Position>,
    grab: Option<POINT>,
    pressed: Option<usize>,
    dirty: bool,
}
impl Toolbar {
    pub fn new(root: &Path) -> Result<Self, &'static str> {
        let path = root.join("game-overlay-toolbar.v1.json");
        Ok(Self {
            window: create_window()?,
            tips: None,
            painter: None,
            game: null_mut(),
            layout: None,
            position: Position::load(&path),
            path,
            grab: None,
            pressed: None,
            dirty: false,
        })
    }
    fn drag(&mut self, cursor: POINT) {
        if let (Some(grab), Some(layout)) = (self.grab, self.layout) {
            let next = layout.drag(cursor, grab);
            let old = layout.place(self.position);
            let new = layout.place(Some(next));
            if old.x != new.x || old.y != new.y {
                self.position = Some(next);
                self.dirty = true;
            }
        }
    }
    fn release(&mut self) {
        self.pressed = None;
        self.grab = None;
        if std::mem::take(&mut self.dirty)
            && let Some(position) = self.position
        {
            if let Err(error) =
                library::write_atomic(&self.path, &serde_json::to_vec(&position).unwrap())
            {
                log::warn!("Could not save toolbar position: {error}");
            }
        }
    }
    pub fn hide(&mut self) {
        if self.layout.take().is_some() {
            self.release();
            self.window.hide();
            self.tips = None;
        }
    }
    fn mouse(&mut self, msg: u32, pt: POINT, screen: POINT) -> Option<&'static str> {
        let dpi = self.layout?.dpi;
        let hit = button_at(pt, dpi);
        match msg {
            WM_LBUTTONDOWN => {
                self.pressed = hit;
                self.grab = hit.is_none().then_some(pt);
                None
            }
            WM_LBUTTONUP => {
                self.drag(screen);
                let logo = |p: POINT| {
                    (px(14, dpi)..px(38, dpi)).contains(&p.x)
                        && (px(13, dpi)..px(37, dpi)).contains(&p.y)
                };
                let action = if !self.dirty && self.grab.is_some_and(logo) && logo(pt) {
                    Some("main")
                } else {
                    hit.filter(|_| self.pressed == hit).map(|i| BUTTONS[i].2)
                };
                self.release();
                action
            }
            WM_RBUTTONUP if self.grab.is_none() => Some("settings"),
            _ => None,
        }
    }
    pub fn pump(&mut self, mut click: impl FnMut(&str)) {
        unsafe {
            let hwnd = self.window.0;
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if msg.hwnd == hwnd
                    && matches!(msg.message, WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONUP)
                    && GetForegroundWindow() == self.game
                    && let Some(action) = self.mouse(msg.message, local(hwnd, msg.pt), msg.pt)
                {
                    click(action);
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            // An inactive popup cannot capture the mouse outside its bounds.
            // Follow only a gesture which began on our own window.
            if self.pressed.is_some() || self.grab.is_some() {
                if GetForegroundWindow() != self.game {
                    self.release();
                    return;
                }
                let mut cursor = POINT::default();
                if GetCursorPos(&mut cursor) != 0 {
                    self.drag(cursor);
                }
                if GetAsyncKeyState(i32::from(VK_LBUTTON)) >= 0 {
                    self.release();
                }
            }
        }
    }
    pub fn show(
        &mut self,
        game: HWND,
        origin: POINT,
        size: RECT,
        settings: &Settings,
        phase: &str,
        timer: bool,
        calculator: bool,
    ) {
        let dpi = unsafe { GetDpiForWindow(game) }.clamp(96, 480);
        let (width, height) = (px(WIDTH, dpi), px(HEIGHT, dpi));
        if size.right < width || size.bottom < height {
            self.hide();
            return;
        }
        if game != self.game || self.layout.is_some_and(|l| l.dpi != dpi) {
            self.hide();
        }
        self.game = game;
        let layout = Layout { origin, size, dpi };
        let pos = layout.place(self.position);
        if self.painter.as_ref().is_none_or(|p| p.dpi() != dpi) {
            self.painter = Painter::new(dpi).ok();
        }
        let status = Status {
            radar: Tone::from_phase(phase),
            timer,
            calculator,
        };
        let mut cursor = POINT::default();
        let hovered = if self.grab.is_none() && unsafe { GetCursorPos(&mut cursor) } != 0 {
            button_at(
                POINT {
                    x: cursor.x - pos.x,
                    y: cursor.y - pos.y,
                },
                dpi,
            )
        } else {
            None
        };
        let face = Face {
            status,
            hovered,
            pressed: self.pressed,
        };
        if !self
            .painter
            .as_mut()
            .is_some_and(|p| p.paint(self.window.0, face))
            || unsafe { GetForegroundWindow() } != game
        {
            self.hide();
            return;
        }
        self.layout = Some(layout);
        self.window.show(pos.x, pos.y, width, height);
        let key = (
            dpi,
            status,
            settings.radar_action == "settings",
            settings.timer_action == "settings",
        );
        if self.tips.as_ref().is_none_or(|tips| tips.key != key) {
            self.tips = Tips::new(self.window.0, key);
        }
    }
}
impl Drop for Toolbar {
    fn drop(&mut self) {
        self.release();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn layout(dpi: u32) -> Layout {
        Layout {
            dpi,
            origin: POINT { x: -1920, y: 20 },
            size: RECT {
                right: 1280,
                bottom: 720,
                ..Default::default()
            },
        }
    }
    #[test]
    fn buttons_and_drag_gaps_scale_with_dpi() {
        for dpi in [96, 120, 144, 192] {
            for (x, expected) in [
                (25, None),
                (43, Some(0)),
                (70, None),
                (81, Some(1)),
                (110, Some(2)),
                (146, Some(3)),
                (158, None),
                (174, Some(4)),
                (188, None),
                (203, Some(5)),
                (217, None),
            ] {
                assert_eq!(
                    button_at(
                        POINT {
                            x: px(x, dpi),
                            y: px(24, dpi)
                        },
                        dpi
                    ),
                    expected
                );
            }
            assert_eq!(
                button_at(
                    POINT {
                        x: px(53, dpi),
                        y: px(38, dpi)
                    },
                    dpi
                ),
                None
            );
        }
    }
    #[test]
    fn drag_is_relative_clamped_and_persisted_only_on_release() {
        let root = tempfile::tempdir().unwrap();
        let mut bar = Toolbar::new(root.path()).unwrap();
        let client = layout(96);
        bar.layout = Some(client);
        let pos = client.place(bar.position);
        assert_eq!((pos.x, pos.y), (-1920 + (1280 - WIDTH) / 2, 24));
        bar.grab = Some(POINT { x: 20, y: 20 });
        bar.drag(POINT { x: -1820, y: 100 });
        assert!(!bar.path.exists());
        bar.release();
        let saved = Position::load(&bar.path);
        assert_eq!(saved, Some(Position { x: 80., y: 60. }));
        let pos = layout(144).place(saved);
        assert_eq!((pos.x, pos.y), (-1800, 110));
        let pos = client.place(Some(Position { x: 1e30, y: -1. }));
        assert_eq!((pos.x, pos.y), (-1920 + 1280 - WIDTH, 20));
        std::fs::write(&bar.path, b"invalid").unwrap();
        assert_eq!(Position::load(&bar.path), None);
    }
    #[test]
    fn clicks_require_matching_buttons_and_cancel_on_hide() {
        let root = tempfile::tempdir().unwrap();
        let mut bar = Toolbar::new(root.path()).unwrap();
        let client = layout(96);
        bar.layout = Some(client);
        let point = |x| POINT { x, y: 24 };
        let screen = POINT { x: -1200, y: 44 };
        for (x, action) in [
            (56, "radar"),
            (85, "timer"),
            (114, "market"),
            (143, "reference"),
            (174, "calculator"),
            (203, "settings"),
        ] {
            assert_eq!(bar.mouse(WM_LBUTTONDOWN, point(x), screen), None);
            assert_eq!(bar.mouse(WM_LBUTTONUP, point(x), screen), Some(action));
        }
        let origin = client.place(bar.position);
        let logo = POINT {
            x: origin.x + 24,
            y: origin.y + 24,
        };
        bar.mouse(WM_LBUTTONDOWN, point(24), logo);
        assert_eq!(bar.mouse(WM_LBUTTONUP, point(24), logo), Some("main"));
        bar.mouse(WM_LBUTTONDOWN, point(24), logo);
        assert_eq!(bar.mouse(WM_LBUTTONUP, point(24), screen), None);
        bar.mouse(WM_LBUTTONDOWN, point(56), screen);
        assert_eq!(bar.mouse(WM_LBUTTONUP, point(85), screen), None);
        bar.mouse(WM_LBUTTONDOWN, point(20), screen);
        assert_eq!(bar.mouse(WM_LBUTTONUP, point(85), screen), None);
        assert_eq!(bar.mouse(WM_RBUTTONUP, point(56), screen), Some("settings"));
        bar.mouse(WM_LBUTTONDOWN, point(56), screen);
        bar.hide();
        bar.layout = Some(client);
        assert_eq!(bar.mouse(WM_LBUTTONUP, point(56), screen), None);
    }
    #[test]
    fn status_maps_connection_and_access_failures() {
        assert_eq!(Tone::from_phase("off"), Tone::Off);
        assert_eq!(Tone::from_phase("connecting"), Tone::Waiting);
        assert_eq!(Tone::from_phase("connected"), Tone::Active);
        for phase in [
            "game-read",
            "game-version",
            "process-denied",
            "game-elevated",
        ] {
            assert_eq!(Tone::from_phase(phase), Tone::Failed);
        }
    }
}
