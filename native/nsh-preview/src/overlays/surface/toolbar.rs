mod paint;
mod radial;
use super::{Settings, ToolState, ToolbarLabels, ToolbarVisibility, Window, wide};
use crate::library;
use paint::{Face, Painter};
use radial::Radial;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    sync::{Arc, OnceLock},
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::ScreenToClient,
    System::LibraryLoader::GetModuleHandleW,
    UI::{
        Controls::*,
        HiDpi::GetDpiForWindow,
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, MOD_ALT, MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey, VK_E,
            VK_LBUTTON,
        },
        WindowsAndMessaging::*,
    },
};

const HEIGHT: i32 = 50;
const RADIAL_KEY: i32 = 1;
const FEATURES: [&str; 6] = [
    "radar",
    "timer",
    "market",
    "reference",
    "macros",
    "calculator",
];
const GEAR: usize = FEATURES.len();

// Keep feature ids stable while the visible slots compress around hidden buttons.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Buttons(u8);
impl From<ToolbarVisibility> for Buttons {
    fn from(v: ToolbarVisibility) -> Self {
        let flags = [
            v.map_radar,
            v.map_timer,
            v.market_enhancement,
            v.reference_browser,
            v.macros,
            v.equipment_calculator,
        ];
        Self(
            flags
                .into_iter()
                .enumerate()
                .fold(0, |mask, (i, on)| mask | (u8::from(on) << i)),
        )
    }
}
impl Buttons {
    const ALL: Self = Self((1 << GEAR) - 1);
    const fn width(self) -> i32 {
        92 + 29 * self.0.count_ones() as i32
    }
    fn features(self) -> impl Iterator<Item = usize> {
        (0..GEAR).filter(move |i| self.0 & (1 << i) != 0)
    }
    fn slots(self) -> impl Iterator<Item = (usize, i32)> {
        self.features()
            .chain([GEAR])
            .enumerate()
            .map(|(slot, id)| (id, 42 + 29 * slot as i32 + if id == GEAR { 2 } else { 0 }))
    }
    fn at(self, p: POINT, dpi: u32) -> Option<usize> {
        self.slots().find_map(|(id, x)| {
            let r = button_rect(id, x, dpi);
            ((r.left..r.right).contains(&p.x) && (r.top..r.bottom).contains(&p.y)).then_some(id)
        })
    }
}
fn px(dip: i32, dpi: u32) -> i32 {
    (dip * dpi as i32 + 48) / 96
}
fn button_rect(id: usize, x: i32, dpi: u32) -> RECT {
    let inset = i32::from(id != GEAR);
    RECT {
        left: px(x + inset, dpi),
        top: px(12, dpi),
        right: px(x + 28 - inset, dpi),
        bottom: px(38, dpi),
    }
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
    tools: ToolState,
}
impl Status {
    fn labels(self, text: &ToolbarLabels) -> [&str; GEAR] {
        [
            match self.radar {
                Tone::Off => &text.off,
                Tone::Active => &text.connected,
                Tone::Waiting => &text.connecting,
                Tone::Failed => &text.connection_failed,
            },
            if self.tools.timer { &text.visible } else { &text.hidden },
            &text.open,
            &text.open,
            if self.tools.macros { &text.on } else { &text.off },
            if self.tools.calculator { &text.on } else { &text.off },
        ]
    }
    fn sprites(self) -> [usize; GEAR + 1] {
        [
            self.radar as usize,
            4 + usize::from(self.tools.timer),
            6,
            7,
            8 + usize::from(self.tools.macros),
            10 + usize::from(self.tools.calculator),
            12,
        ]
    }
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
    buttons: Buttons,
}
impl Layout {
    fn place(self, position: Option<Position>) -> POINT {
        let max_x = (self.size.right - px(self.buttons.width(), self.dpi)).max(0);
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
                self.size.right - px(self.buttons.width(), self.dpi),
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
                let mask = GetWindowLongPtrW(hwnd, GWLP_USERDATA);
                if mask < 0 {
                    if msg == WM_NCHITTEST {
                        return HTCLIENT as _;
                    }
                    SetCursor(LoadCursorW(null_mut(), IDC_ARROW));
                    return 1;
                }
                let buttons = Buttons(mask as u8);
                let mut bounds = RECT::default();
                GetClientRect(hwnd, &mut bounds);
                let width = buttons.width();
                let dpi = ((bounds.right * 96 + width / 2) / width).max(1) as u32;
                if msg == WM_NCHITTEST {
                    let p = local(
                        hwnd,
                        POINT {
                            x: l as i16 as i32,
                            y: (l >> 16) as i16 as i32,
                        },
                    );
                    if (px(8, dpi)..px(width - 8, dpi)).contains(&p.x)
                        && (px(8, dpi)..px(HEIGHT - 8, dpi)).contains(&p.y)
                    {
                        HTCLIENT as _
                    } else {
                        HTTRANSPARENT as _
                    }
                } else {
                    let mut pt = POINT::default();
                    GetCursorPos(&mut pt);
                    let cursor = if buttons.at(local(hwnd, pt), dpi).is_some() {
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
fn create_window(title: *const u16) -> Result<Window, &'static str> {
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
            title,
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

type TipKey = (u32, Buttons, Status, [bool; 4]);
struct Tips {
    _window: Window,
    _texts: [Vec<u16>; GEAR + 2],
    key: TipKey,
}
impl Tips {
    fn new(parent: HWND, key: TipKey, text: &ToolbarLabels) -> Option<Self> {
        let (dpi, buttons, status, [radar, timer, macros, calculator]) = key;
        let states = status.labels(text);
        let action = |id: usize, settings: bool, toggle: &str| {
            let verb = if settings { &text.open_settings } else { toggle };
            [text.features[id].as_str(), " · ", states[id], " · ", verb]
                .into_iter()
                .flat_map(str::encode_utf16)
                .chain([0])
                .collect::<Vec<_>>()
        };
        let mut texts = [
            action(0, radar, &text.toggle_radar),
            action(1, timer, &text.toggle_timer),
            wide(&text.open_market),
            wide(&text.open_reference),
            action(4, macros, &text.toggle_macros),
            action(5, calculator, &text.toggle_calculator),
            wide(&text.open_overlays),
            wide(&text.logo_hint),
        ];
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
            for (i, x) in buttons.slots().chain([(GEAR + 1, 0)]) {
                let rect = if i <= GEAR {
                    button_rect(i, x, dpi)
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
                    lpszText: texts[i].as_mut_ptr(),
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
    labels: Arc<ToolbarLabels>,
    radial: Option<Radial>,
    registered: bool,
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
    pub fn new(root: &Path, labels: Arc<ToolbarLabels>) -> Result<Self, &'static str> {
        let path = root.join("game-overlay-toolbar.v1.json");
        Ok(Self {
            window: create_window(wide(&labels.title).as_ptr())?,
            labels,
            radial: None,
            registered: false,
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
    pub fn set_labels(&mut self, labels: Arc<ToolbarLabels>) {
        self.window.set_title(&labels.title);
        self.tips = None;
        if let Some(menu) = &mut self.radial {
            menu.set_labels(&labels);
        }
        self.labels = labels;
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
            self.radial = None;
            if std::mem::take(&mut self.registered) {
                unsafe { UnregisterHotKey(self.window.0, RADIAL_KEY) };
            }
            self.release();
            self.window.hide();
            self.tips = None;
        }
    }
    fn mouse(&mut self, msg: u32, pt: POINT, screen: POINT) -> Option<&'static str> {
        let layout = self.layout?;
        let dpi = layout.dpi;
        let hit = layout.buttons.at(pt, dpi);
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
                    hit.filter(|_| self.pressed == hit)
                        .map(|i| FEATURES.get(i).copied().unwrap_or("settings"))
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
            if GetForegroundWindow() != self.game {
                self.hide();
            }
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if let Some(menu) = self.radial.as_ref()
                    && let Some(action) = menu.handle(&msg)
                {
                    self.radial = None;
                    if let Some(id) = action
                        && GetForegroundWindow() == self.game
                    {
                        click(FEATURES[id]);
                    }
                    continue;
                }
                if msg.hwnd == hwnd && msg.message == WM_HOTKEY && msg.wParam == RADIAL_KEY as usize
                {
                    if self.registered
                        && self.radial.is_none()
                        && GetForegroundWindow() == self.game
                        && let Some(layout) = self.layout
                    {
                        self.release();
                        match Radial::open(layout, &self.labels) {
                            Ok(menu) => self.radial = Some(menu),
                            Err(error) => log::warn!("Could not open radial menu: {error}"),
                        }
                    }
                    continue;
                }
                if msg.hwnd == hwnd
                    && self.radial.is_none()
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
        tools: ToolState,
    ) {
        let buttons = Buttons::from(settings.toolbar_visibility);
        let dpi = unsafe { GetDpiForWindow(game) }.clamp(96, 480);
        let dpi = dpi.min((size.right * 96 / buttons.width()) as u32);
        let (width, height) = (px(buttons.width(), dpi), px(HEIGHT, dpi));
        if size.bottom < height {
            self.hide();
            return;
        }
        if game != self.game || self.layout.is_some_and(|l| l.buttons != buttons) {
            self.hide();
        }
        self.game = game;
        let layout = Layout {
            origin,
            size,
            dpi,
            buttons,
        };
        let pos = layout.place(self.position);
        if self
            .painter
            .as_ref()
            .is_none_or(|p| p.dpi() != dpi || p.buttons() != buttons)
        {
            self.release();
            self.painter = Painter::new(dpi, buttons).ok();
        }
        let status = Status {
            radar: Tone::from_phase(phase),
            tools,
        };
        let mut cursor = POINT::default();
        let hovered = if self.radial.is_none()
            && self.grab.is_none()
            && unsafe { GetCursorPos(&mut cursor) } != 0
        {
            buttons.at(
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
        if self.layout.is_none() {
            unsafe { SetWindowLongPtrW(self.window.0, GWLP_USERDATA, buttons.0.into()) };
            if buttons.0 != 0 {
                self.registered = unsafe {
                    RegisterHotKey(
                        self.window.0,
                        RADIAL_KEY,
                        MOD_ALT | MOD_NOREPEAT,
                        u32::from(VK_E),
                    ) != 0
                };
                if !self.registered {
                    log::warn!("Game overlays: Alt+E unavailable");
                }
            }
        }
        self.layout = Some(layout);
        self.window.show(pos.x, pos.y, width, height);
        if let Some(menu) = &mut self.radial
            && !menu.show(layout, status, self.painter.as_ref().unwrap(), &self.labels)
        {
            self.radial = None;
        }
        let key = (
            dpi,
            buttons,
            status,
            [
                settings.radar_action == "settings",
                settings.timer_action == "settings",
                settings.macros_action == "settings",
                settings.calculator_action == "settings",
            ],
        );
        if self.tips.as_ref().is_none_or(|tips| tips.key != key) {
            self.tips = Tips::new(self.window.0, key, &self.labels);
        }
    }
}
impl Drop for Toolbar {
    fn drop(&mut self) {
        self.hide();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn layout(dpi: u32) -> Layout {
        Layout {
            dpi,
            buttons: Buttons::ALL,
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
                (187, None),
                (203, Some(5)),
                (217, None),
                (232, Some(GEAR)),
                (246, None),
            ] {
                assert_eq!(
                    Buttons::ALL.at(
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
                Buttons::ALL.at(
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
    fn hidden_features_collapse_slots_without_reassigning_actions() {
        let mut visible = ToolbarVisibility::default();
        visible.map_timer = false;
        visible.market_enhancement = false;
        visible.reference_browser = false;
        let buttons = Buttons::from(visible);
        for dpi in [96, 120, 144, 192] {
            let point = |x| POINT {
                x: px(x, dpi),
                y: px(24, dpi),
            };
            assert_eq!(
                buttons.at(point(85), dpi).map(|id| FEATURES[id]),
                Some("macros")
            );
            assert_eq!(
                buttons.at(point(114), dpi).map(|id| FEATURES[id]),
                Some("calculator")
            );
            assert_eq!(buttons.at(point(145), dpi), Some(GEAR));
            assert_eq!(buttons.at(point(174), dpi), None);
            assert_eq!(Buttons(0).at(point(56), dpi), Some(GEAR));
            assert_eq!(Buttons(0).at(point(85), dpi), None);
        }
    }

    #[test]
    fn drag_is_relative_clamped_and_persisted_only_on_release() {
        let root = tempfile::tempdir().unwrap();
        let mut bar = Toolbar::new(root.path(), Arc::default()).unwrap();
        let client = layout(96);
        bar.layout = Some(client);
        let pos = client.place(bar.position);
        assert_eq!(
            (pos.x, pos.y),
            (-1920 + (1280 - Buttons::ALL.width()) / 2, 24)
        );
        bar.grab = Some(POINT { x: 20, y: 20 });
        bar.drag(POINT { x: -1820, y: 100 });
        assert!(!bar.path.exists());
        bar.release();
        let saved = Position::load(&bar.path);
        assert_eq!(saved, Some(Position { x: 80., y: 60. }));
        let pos = layout(144).place(saved);
        assert_eq!((pos.x, pos.y), (-1800, 110));
        let pos = client.place(Some(Position { x: 1e30, y: -1. }));
        assert_eq!((pos.x, pos.y), (-1920 + 1280 - Buttons::ALL.width(), 20));
        std::fs::write(&bar.path, b"invalid").unwrap();
        assert_eq!(Position::load(&bar.path), None);
    }
    #[test]
    fn clicks_require_matching_buttons_and_cancel_on_hide() {
        let root = tempfile::tempdir().unwrap();
        let mut bar = Toolbar::new(root.path(), Arc::default()).unwrap();
        let client = layout(96);
        bar.layout = Some(client);
        let point = |x| POINT { x, y: 24 };
        let screen = POINT { x: -1200, y: 44 };
        for (x, action) in [
            (56, "radar"),
            (85, "timer"),
            (114, "market"),
            (143, "reference"),
            (174, "macros"),
            (203, "calculator"),
            (232, "settings"),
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
