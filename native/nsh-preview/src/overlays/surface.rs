mod toolbar;
use super::{Settings, ToolState, ToolbarLabels, ToolbarVisibility};
use serde_json::Value;
use std::path::Path;
use std::ptr::{null, null_mut};
use std::sync::Arc;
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
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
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
    fn set_title(&self, title: &str) {
        unsafe { SetWindowTextW(self.0, wide(title).as_ptr()) };
    }
    fn radar_layer(title: &str) -> Result<Self, &'static str> {
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_TOPMOST
                    | WS_EX_TOOLWINDOW
                    | WS_EX_NOACTIVATE
                    | WS_EX_LAYERED
                    | WS_EX_TRANSPARENT,
                windows_sys::w!("STATIC"),
                wide(title).as_ptr(),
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
        if unsafe { SetLayeredWindowAttributes(hwnd, KEY, 255, LWA_COLORKEY) } == 0 {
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
    terrain: Window,
    toolbar: toolbar::Toolbar,
    rings: Vec<Vec<f64>>,
}
impl Surface {
    pub(super) fn new(root: &Path, labels: Arc<ToolbarLabels>) -> Result<Self, &'static str> {
        Ok(Self {
            canvas: Window::radar_layer(&labels.radar_title)?,
            terrain: Window::radar_layer(&labels.radar_title)?,
            toolbar: toolbar::Toolbar::new(root, labels)?,
            rings: vec![],
        })
    }
    pub(super) fn set_labels(&mut self, labels: Arc<ToolbarLabels>) {
        self.canvas.set_title(&labels.radar_title);
        self.terrain.set_title(&labels.radar_title);
        self.toolbar.set_labels(labels);
    }
    pub fn pump(&mut self, click: impl FnMut(&str)) {
        self.toolbar.pump(click);
    }
    pub fn hide(&mut self) {
        self.canvas.hide();
        self.terrain.hide();
        self.toolbar.hide();
    }
    pub fn show(
        &mut self,
        game: HWND,
        frame: &Value,
        settings: &Settings,
        phase: &str,
        tools: ToolState,
    ) {
        let scale = i32::from(settings.marker_scale);
        let opacity = settings.outline_opacity;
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
        if w < 220 || h < 100 {
            self.hide();
            return;
        }
        if frame["mapVisible"] == true {
            if let Some(rings) = frame["outline"]["geometry"]["rings"].as_array() {
                self.rings = rings
                    .iter()
                    .filter_map(|r| r.as_array().map(|a| a.iter().map(number).collect()))
                    .collect();
            }
            if frame["outline"].is_object() {
                let alpha = (u16::from(opacity) * 255 / 100) as u8;
                unsafe {
                    SetLayeredWindowAttributes(
                        self.terrain.0,
                        KEY,
                        alpha,
                        LWA_COLORKEY | LWA_ALPHA,
                    );
                }
                self.terrain.show(pos.x, pos.y, w, h);
                self.paint(size, frame, scale, true);
            } else {
                self.terrain.hide();
            }
            self.canvas.show(pos.x, pos.y, w, h);
            self.paint(size, frame, scale, false);
        } else {
            self.terrain.hide();
            self.canvas.hide();
        }
        self.toolbar.show(game, pos, size, settings, phase, tools);
    }
    fn paint(&self, bounds: RECT, frame: &Value, scale: i32, terrain: bool) {
        let hwnd = if terrain {
            self.terrain.0
        } else {
            self.canvas.0
        };
        let (w, h) = (bounds.right, bounds.bottom);
        unsafe {
            let dest = GetDC(hwnd);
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
                let viewport = &frame["viewport"];
                let (left, top, right, bottom) = if viewport["kind"] == "minimap" {
                    let (x, y) = (number(&viewport["x"]), number(&viewport["y"]));
                    (
                        x.round() as i32,
                        y.round() as i32,
                        (x + number(&viewport["width"])).round() as i32,
                        (y + number(&viewport["height"])).round() as i32,
                    )
                } else {
                    (0, 0, w, h)
                };
                IntersectClipRect(dc, left, top, right, bottom);
                if terrain {
                    let outline = &frame["outline"];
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
                } else {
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
                    if let Some(icons) = frame["icons"].as_array() {
                        let old_brush = SelectObject(dc, GetStockObject(DC_BRUSH));
                        let old_pen = SelectObject(dc, GetStockObject(NULL_PEN));
                        for icon in icons {
                            let p = point(icon);
                            let rgb = icon["color"]
                                .as_str()
                                .and_then(|s| s.strip_prefix('#'))
                                .and_then(|s| u32::from_str_radix(s, 16).ok())
                                .unwrap_or(0xffffff);
                            let tint = rgb.swap_bytes() >> 8;
                            let symbol = icon["symbol"].as_str().unwrap_or("");
                            let r = (number(&icon["radius"]) * scale as f64 / 100.0).round() as i32;
                            if symbol.is_empty() {
                                SetDCBrushColor(dc, tint);
                                Ellipse(dc, p.x - r, p.y - r, p.x + r + 1, p.y + r + 1);
                            } else {
                                text(dc, p.x - r, p.y - r, symbol, tint);
                            }
                        }
                        SelectObject(dc, old_pen);
                        SelectObject(dc, old_brush);
                    }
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
                            let mark = if let Some(angle) = marker["edgeDirection"].as_f64() {
                                let index = (angle / std::f64::consts::FRAC_PI_4).round() as i32;
                                ["→", "↘", "↓", "↙", "←", "↖", "↑", "↗"]
                                    [index.rem_euclid(8) as usize]
                            } else if marker["selected"] == true {
                                "◆"
                            } else {
                                "●"
                            };
                            let label =
                                format!("{mark} {}", marker["label"].as_str().unwrap_or_default());
                            let mut extent = Default::default();
                            let wide: Vec<_> = label.encode_utf16().collect();
                            GetTextExtentPoint32W(
                                dc,
                                wide.as_ptr(),
                                wide.len() as i32,
                                &mut extent,
                            );
                            text(
                                dc,
                                (p.x - 8).clamp(left, (right - extent.cx).max(left)),
                                (p.y - extent.cy / 2).clamp(top, (bottom - extent.cy).max(top)),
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
                }
                SelectClipRgn(dc, null_mut());
                BitBlt(dest, 0, 0, w, h, dc, 0, 0, SRCCOPY);
                SelectObject(dc, old);
            }
            DeleteObject(bitmap);
            DeleteDC(dc);
            ReleaseDC(hwnd, dest);
        }
    }
}
