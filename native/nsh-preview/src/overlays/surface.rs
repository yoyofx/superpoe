use serde_json::Value;
use std::ptr::{null, null_mut};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::*,
    UI::WindowsAndMessaging::*,
};

const KEY: u32 = 0x010101;
const COLORS: [u32; 8] = [
    0xaceda7, 0xffd880, 0x70cbff, 0xcfaaf3, 0xffb0c5, 0x7d8bff, 0xd0e568, 0xadf0f2,
];
fn number(value: &Value) -> f64 {
    value.as_f64().unwrap_or_default()
}
fn point(v: &Value) -> POINT {
    POINT {
        x: number(&v["x"]) as i32,
        y: number(&v["y"]) as i32,
    }
}
fn color(style: &Value) -> u32 {
    COLORS[style.as_u64().unwrap_or(0) as usize % COLORS.len()]
}
fn text(dc: HDC, x: i32, y: i32, label: &str, color: u32) {
    let wide: Vec<_> = label.encode_utf16().collect();
    unsafe {
        SetTextColor(dc, color);
        TextOutW(dc, x, y, wide.as_ptr(), wide.len() as i32);
    }
}
fn line(dc: HDC, points: &[POINT], color: u32, width: i32) {
    if points.len() < 2 {
        return;
    }
    unsafe {
        let pen = CreatePen(PS_SOLID, width, color);
        let old = SelectObject(dc, pen);
        Polyline(dc, points.as_ptr(), points.len() as i32);
        SelectObject(dc, old);
        DeleteObject(pen);
    }
}
struct Window(HWND);
impl Drop for Window {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.0);
        }
    }
}
impl Window {
    fn create(label: Option<&str>) -> Result<Self, &'static str> {
        let mut style = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        let class = if label.is_some() {
            windows_sys::w!("BUTTON")
        } else {
            style |= WS_EX_LAYERED | WS_EX_TRANSPARENT;
            windows_sys::w!("STATIC")
        };
        let wide: Vec<_> = label
            .unwrap_or("SuperPoE2 Map Radar")
            .encode_utf16()
            .chain([0])
            .collect();
        let hwnd = unsafe {
            CreateWindowExW(
                style,
                class,
                wide.as_ptr(),
                WS_POPUP,
                0,
                0,
                1,
                1,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            )
        };
        if hwnd.is_null() {
            return Err("overlay");
        }
        let window = Self(hwnd);
        if label.is_none()
            && unsafe { SetLayeredWindowAttributes(hwnd, KEY, 255, LWA_COLORKEY) } == 0
        {
            return Err("overlay");
        }
        Ok(window)
    }
    fn show(&self, x: i32, y: i32, w: i32, h: i32) {
        unsafe {
            SetWindowPos(
                self.0,
                HWND_TOPMOST,
                x,
                y,
                w,
                h,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }
    fn hide(&self) {
        unsafe {
            ShowWindow(self.0, SW_HIDE);
        }
    }
}
pub struct Surface {
    canvas: Window,
    radar: Window,
    timer: Window,
    rings: Vec<Vec<f64>>,
}
impl Surface {
    pub fn new() -> Result<Self, &'static str> {
        Ok(Self {
            canvas: Window::create(None)?,
            radar: Window::create(Some("雷达"))?,
            timer: Window::create(Some("计时"))?,
            rings: vec![],
        })
    }
    pub fn pump(&self, mut click: impl FnMut(&str)) {
        unsafe {
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if msg.message == WM_LBUTTONUP || msg.message == WM_RBUTTONUP {
                    let mut r = RECT::default();
                    GetWindowRect(msg.hwnd, &mut r);
                    if PtInRect(&r, msg.pt) != 0 {
                        if msg.message == WM_RBUTTONUP {
                            click("settings");
                        } else if msg.hwnd == self.radar.0 {
                            click("radar");
                        } else if msg.hwnd == self.timer.0 {
                            click("timer");
                        }
                    }
                }
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
    pub fn hide(&self) {
        self.canvas.hide();
        self.radar.hide();
        self.timer.hide();
    }
    pub fn show(&mut self, game: HWND, frame: &Value, scale: i32) {
        let mut pos = POINT::default();
        let mut size = RECT::default();
        if unsafe {
            GetClientRect(game, &mut size) == 0
                || ClientToScreen(game, &mut pos) == 0
                || GetForegroundWindow() != game
        } {
            self.hide();
            return;
        }
        let (w, h) = (size.right, size.bottom);
        if w < 160 || h < 100 {
            self.hide();
            return;
        }
        if frame["mapVisible"] == true {
            self.canvas.show(pos.x, pos.y, w, h);
            if let Some(rings) = frame["outline"]["geometry"]["rings"].as_array() {
                self.rings = rings
                    .iter()
                    .filter_map(|r| r.as_array().map(|a| a.iter().map(number).collect()))
                    .collect();
            }
            self.paint(size, frame, scale);
        } else {
            self.canvas.hide();
        }
        self.radar.show(pos.x + w / 2 - 64, pos.y + 6, 62, 28);
        self.timer.show(pos.x + w / 2 + 2, pos.y + 6, 62, 28);
    }
    fn paint(&self, bounds: RECT, frame: &Value, scale: i32) {
        let (w, h) = (bounds.right, bounds.bottom);
        unsafe {
            let dest = GetDC(self.canvas.0);
            if dest.is_null() {
                return;
            }
            let dc = CreateCompatibleDC(dest);
            let bitmap = CreateCompatibleBitmap(dest, w, h);
            if !dc.is_null() && !bitmap.is_null() {
                let old = SelectObject(dc, bitmap);
                let brush = CreateSolidBrush(KEY);
                FillRect(dc, &bounds, brush);
                DeleteObject(brush);
                let outline = &frame["outline"];
                if outline.is_object() {
                    let (x, y, sx, sy) = (
                        number(&outline["x"]),
                        number(&outline["y"]),
                        number(&outline["horizontal"]),
                        number(&outline["vertical"]),
                    );
                    for ring in &self.rings {
                        let mut points: Vec<_> = ring
                            .chunks_exact(2)
                            .map(|p| POINT {
                                x: (x + sx * p[0]).round() as i32,
                                y: (y + sy * p[1]).round() as i32,
                            })
                            .collect();
                        if let Some(first) = points.first().copied() {
                            points.push(first)
                        }
                        line(dc, &points, 0x978472, 1);
                    }
                }
                let route = &frame["route"];
                if let Some(paths) = route["paths"].as_array() {
                    for path in paths {
                        let mut points = vec![];
                        if path["detached"] != true {
                            points.push(point(&route["origin"]))
                        }
                        if let Some(list) = path["points"].as_array() {
                            points.extend(list.iter().map(point))
                        }
                        line(dc, &points, color(&path["style"]), 3);
                    }
                }
                let font = CreateFontW(
                    -16 * scale / 100,
                    0,
                    0,
                    0,
                    600,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET as u32,
                    0,
                    0,
                    0,
                    0,
                    windows_sys::w!("Microsoft YaHei UI"),
                );
                let old_font = SelectObject(dc, font);
                SetBkColor(dc, 0x261d16);
                if let Some(markers) = frame["markers"].as_array() {
                    for marker in markers {
                        let p = point(marker);
                        let tint = if marker["routeStyle"].is_number() {
                            color(&marker["routeStyle"])
                        } else {
                            match marker["kind"].as_str() {
                                Some("exit") => 0x7ac7f1,
                                Some("checkpoint") => 0xdae492,
                                _ => 0xe7c3e7,
                            }
                        };
                        let mark = if marker["selected"] == true {
                            "◆"
                        } else {
                            "●"
                        };
                        let label =
                            format!("{mark} {}", marker["label"].as_str().unwrap_or_default());
                        let mut extent = Default::default();
                        let wide: Vec<_> = label.encode_utf16().collect();
                        GetTextExtentPoint32W(dc, wide.as_ptr(), wide.len() as i32, &mut extent);
                        text(
                            dc,
                            (p.x - 8).clamp(0, (w - extent.cx).max(0)),
                            (p.y - extent.cy / 2).clamp(0, (h - extent.cy).max(0)),
                            &label,
                            tint,
                        );
                    }
                }
                if let Some(message) = route["message"].as_str() {
                    let p = point(&route["origin"]);
                    text(dc, p.x, p.y + 18, message, 0xffffff)
                }
                SelectObject(dc, old_font);
                DeleteObject(font);
                BitBlt(dest, 0, 0, w, h, dc, 0, 0, SRCCOPY);
                SelectObject(dc, old);
            }
            DeleteObject(bitmap);
            DeleteDC(dc);
            ReleaseDC(self.canvas.0, dest);
        }
    }
}
