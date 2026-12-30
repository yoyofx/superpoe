use super::{
    Buttons, Layout, Painter, Position, Status, ToolbarLabels, Window, create_window, local,
    paint::Layer, px, wide,
};
use std::f64::consts::TAU;
use windows_sys::Win32::{
    Foundation::POINT,
    Graphics::Gdi::*,
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey, VK_ESCAPE,
        },
        WindowsAndMessaging::*,
    },
};

const DIAMETER: i32 = 358;
const ESCAPE_KEY: i32 = 2;

// The anchor is game-client relative in DIPs, not an absolute desktop position.
fn bounds(layout: Layout, anchor: Position) -> (POINT, i32) {
    let side = px(DIAMETER, layout.dpi)
        .min(layout.size.right)
        .min(layout.size.bottom);
    let offset = |dip: f64, limit| {
        ((dip * f64::from(layout.dpi) / 96.).round() as i32 - side / 2).clamp(0, limit - side)
    };
    (
        POINT {
            x: layout.origin.x + offset(anchor.x, layout.size.right),
            y: layout.origin.y + offset(anchor.y, layout.size.bottom),
        },
        side,
    )
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Wheel {
    side: i32,
    buttons: Buttons,
}
impl Wheel {
    fn scale(self, dip: i32) -> i32 {
        (dip * self.side + DIAMETER / 2) / DIAMETER
    }
    fn point(self, slot: f64, radius: i32) -> POINT {
        let angle = slot * TAU / f64::from(self.buttons.0.count_ones());
        let r = f64::from(self.scale(radius));
        POINT {
            x: self.side / 2 + (angle.sin() * r).round() as i32,
            y: self.side / 2 - (angle.cos() * r).round() as i32,
        }
    }
    fn items(self) -> impl Iterator<Item = (usize, POINT)> {
        self.buttons
            .features()
            .enumerate()
            .map(move |(slot, id)| (id, self.point(slot as f64, 126)))
    }
    fn hit(self, p: POINT) -> Option<usize> {
        if !(0..self.side).contains(&p.x) || !(0..self.side).contains(&p.y) {
            return None;
        }
        let dx = p.x - self.side / 2;
        let dy = p.y - self.side / 2;
        let distance = dx * dx + dy * dy;
        if distance < self.scale(74).pow(2) || distance >= (self.side / 2).pow(2) {
            return None;
        }
        self.items().find_map(|(id, center)| {
            ((center.x - p.x).abs() < self.scale(50) && (center.y - p.y).abs() < self.scale(34))
                .then_some(id)
        })
    }
    fn paint(
        self,
        layer: &mut Layer,
        painter: &Painter,
        status: Status,
        hover: Option<usize>,
        labels: &ToolbarLabels,
    ) {
        let dc = layer.dc;
        let side = self.side;
        let mid = side / 2;
        let states = status.labels(labels);
        layer.pixels().fill(0);
        unsafe {
            SelectObject(dc, GetStockObject(DC_BRUSH));
            SelectObject(dc, GetStockObject(DC_PEN));
            SetDCPenColor(dc, 0x414141);
            SetDCBrushColor(dc, 0x141414);
            Ellipse(dc, 0, 0, side, side);
            let inset = self.scale(5);
            for (slot, id) in self.buttons.features().enumerate() {
                SetDCBrushColor(
                    dc,
                    if hover == Some(id) {
                        0x383838
                    } else {
                        0x181818
                    },
                );
                if self.buttons.0.count_ones() == 1 {
                    Ellipse(dc, inset, inset, side - inset, side - inset);
                } else {
                    let a = self.point(slot as f64 + 0.5, 175);
                    let b = self.point(slot as f64 - 0.5, 175);
                    Pie(
                        dc,
                        inset,
                        inset,
                        side - inset,
                        side - inset,
                        a.x,
                        a.y,
                        b.x,
                        b.y,
                    );
                }
            }
            SetDCBrushColor(dc, 0x101010);
            let r = self.scale(74);
            Ellipse(dc, mid - r, mid - r, mid + r, mid + r);
            SetBkMode(dc, TRANSPARENT as i32);
            SetTextAlign(dc, TA_CENTER | TA_TOP);
            for (size, weight) in [(16, 650), (13, 600), (11, 400)] {
                let font = CreateFontW(
                    -self.scale(size),
                    0,
                    0,
                    0,
                    weight,
                    0,
                    0,
                    0,
                    DEFAULT_CHARSET.into(),
                    0,
                    0,
                    0,
                    0,
                    windows_sys::w!("Microsoft YaHei UI"),
                );
                let old = SelectObject(dc, font);
                let text = super::super::text;
                match size {
                    16 => text(dc, mid, mid - self.scale(22), &labels.quick_menu, 0xf1f1f1),
                    13 => {
                        for (id, p) in self.items() {
                            text(
                                dc,
                                p.x,
                                p.y,
                                &labels.features[id],
                                if hover == Some(id) {
                                    0xffffff
                                } else {
                                    0xd6d6d6
                                },
                            );
                        }
                    }
                    _ => {
                        text(
                            dc,
                            mid,
                            mid + self.scale(7),
                            &labels.menu_hint,
                            0xbababa,
                        );
                        for (id, p) in self.items() {
                            text(dc, p.x, p.y + self.scale(18), states[id], 0xbababa);
                        }
                    }
                }
                SelectObject(dc, old);
                DeleteObject(font);
            }
        }
        // GDI produces BGRX. The unpainted black corners stay click-through to the backdrop.
        let bytes = layer.pixels();
        for pixel in bytes.chunks_exact_mut(4) {
            pixel[3] = if pixel[..3] == [0, 0, 0] { 0 } else { 255 };
        }
        let sprites = status.sprites();
        for (id, p) in self.items() {
            let icon = painter.icon(sprites[id]);
            let size = self.scale(32);
            for y in 0..size {
                let row = (p.y - size + y) * side + p.x - size / 2;
                for x in 0..size {
                    let [r, g, b, alpha] = icon
                        .get_pixel(
                            x as u32 * icon.width() / size as u32,
                            y as u32 * icon.height() / size as u32,
                        )
                        .0;
                    let a = u16::from(alpha);
                    let index = (row + x) as usize * 4;
                    for (dst, src) in bytes[index..index + 3].iter_mut().zip([b, g, r]) {
                        *dst = ((u16::from(src) * a + u16::from(*dst) * (255 - a)) / 255) as u8;
                    }
                }
            }
        }
    }
}

pub(super) struct Radial {
    window: Window,
    backdrop: Window,
    anchor: Position,
    wheel: Wheel,
    layer: Layer,
    face: Option<(Status, Option<usize>)>,
    escape: bool,
}
impl Radial {
    pub fn open(layout: Layout, labels: &ToolbarLabels) -> Result<Self, &'static str> {
        let mut cursor = POINT::default();
        if unsafe { GetCursorPos(&mut cursor) } == 0 {
            return Err("cursor");
        }
        let scale = 96. / f64::from(layout.dpi);
        let anchor = Position {
            x: f64::from(cursor.x - layout.origin.x) * scale,
            y: f64::from(cursor.y - layout.origin.y) * scale,
        };
        let (_, side) = bounds(layout, anchor);
        let layer = Layer::new(side, side)?;
        let window = create_window(wide(&labels.menu_title).as_ptr())?;
        let backdrop = create_window(wide(&labels.backdrop_title).as_ptr())?;
        let escape = unsafe {
            SetWindowLongPtrW(window.0, GWLP_USERDATA, -1);
            SetWindowLongPtrW(backdrop.0, GWLP_USERDATA, -1);
            // A nonzero alpha catches even a very short outside click without activating the game UI.
            if SetLayeredWindowAttributes(backdrop.0, 0, 1, LWA_ALPHA) == 0 {
                return Err("backdrop");
            }
            RegisterHotKey(window.0, ESCAPE_KEY, MOD_NOREPEAT, u32::from(VK_ESCAPE)) != 0
        };
        Ok(Self {
            window,
            backdrop,
            anchor,
            wheel: Wheel {
                side,
                buttons: layout.buttons,
            },
            layer,
            face: None,
            escape,
        })
    }
    pub fn set_labels(&mut self, labels: &ToolbarLabels) {
        self.window.set_title(&labels.menu_title);
        self.backdrop.set_title(&labels.backdrop_title);
        self.face = None;
    }
    // Outer None: unrelated message. Inner None: dismiss without invoking a tool.
    pub fn handle(&self, msg: &MSG) -> Option<Option<usize>> {
        if msg.hwnd != self.window.0 && msg.hwnd != self.backdrop.0 {
            return None;
        }
        match msg.message {
            WM_HOTKEY if msg.wParam == ESCAPE_KEY as usize => Some(None),
            WM_CLOSE | WM_RBUTTONUP => Some(None),
            WM_LBUTTONUP if msg.hwnd == self.window.0 => {
                Some(self.wheel.hit(local(msg.hwnd, msg.pt)))
            }
            WM_LBUTTONUP => Some(None),
            _ => None,
        }
    }
    pub fn show(
        &mut self,
        layout: Layout,
        status: Status,
        painter: &Painter,
        labels: &ToolbarLabels,
    ) -> bool {
        let mut cursor = POINT::default();
        if unsafe { GetAsyncKeyState(i32::from(VK_ESCAPE)) < 0 || GetCursorPos(&mut cursor) == 0 } {
            return false;
        }
        let (pos, side) = bounds(layout, self.anchor);
        if self.wheel.side != side {
            let Ok(layer) = Layer::new(side, side) else {
                return false;
            };
            self.wheel.side = side;
            self.layer = layer;
            self.face = None;
        }
        let hover = self.wheel.hit(POINT {
            x: cursor.x - pos.x,
            y: cursor.y - pos.y,
        });
        if self.face != Some((status, hover)) {
            self.wheel.paint(&mut self.layer, painter, status, hover, labels);
            if !self.layer.update(self.window.0) {
                return false;
            }
            self.face = Some((status, hover));
        }
        self.backdrop.show(
            layout.origin.x,
            layout.origin.y,
            layout.size.right,
            layout.size.bottom,
        );
        self.window.show(pos.x, pos.y, side, side);
        true
    }
}
impl Drop for Radial {
    fn drop(&mut self) {
        if self.escape {
            unsafe { UnregisterHotKey(self.window.0, ESCAPE_KEY) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Foundation::RECT;

    #[test]
    fn radial_tracks_client_and_clamps_to_small_high_dpi_windows() {
        let mut layout = Layout {
            origin: POINT { x: -1920, y: 15 },
            size: RECT {
                right: 1280,
                bottom: 720,
                ..Default::default()
            },
            buttons: Buttons::ALL,
            dpi: 96,
        };
        let anchor = Position { x: 400., y: 250. };
        let (p, side) = bounds(layout, anchor);
        assert_eq!((p.x, p.y, side), (-1699, 86, 358));
        layout.origin.x = 100;
        layout.dpi = 144;
        let (p, side) = bounds(layout, anchor);
        assert_eq!((p.x, p.y, side), (432, 122, 537));
        layout.size.bottom = 250;
        let (p, side) = bounds(layout, Position { x: 2000., y: -50. });
        assert_eq!((p.x, p.y, side), (1130, 15, 250));
    }

    #[test]
    fn radial_frame_preserves_transparent_corners_and_live_macro_indicator() {
        use super::super::{Tone, ToolState};
        let buttons = Buttons(1 << 4);
        let wheel = Wheel {
            side: DIAMETER,
            buttons,
        };
        let painter = Painter::new(96, buttons).unwrap();
        let mut layer = Layer::new(DIAMETER, DIAMETER).unwrap();
        for macros in [false, true] {
            let status = Status {
                radar: Tone::Off,
                tools: ToolState {
                    macros,
                    ..Default::default()
                },
            };
            wheel.paint(&mut layer, &painter, status, None, &ToolbarLabels::default());
            let pixels = layer.pixels();
            assert_eq!(pixels[3], 0);
            let center = wheel.point(0., 126);
            let dot = ((center.y - 8) * DIAMETER + center.x + 8) as usize * 4;
            assert_eq!(pixels[dot + 3], 255);
            assert_eq!(pixels[dot + 1] > pixels[dot + 2], macros);
        }
    }

    #[test]
    fn radial_targets_follow_visibility_and_blank_clicks_never_activate() {
        for mask in 0..=Buttons::ALL.0 {
            for side in [100, 358, 537, 716] {
                let wheel = Wheel {
                    side,
                    buttons: Buttons(mask),
                };
                assert_eq!(
                    wheel.hit(POINT {
                        x: side / 2,
                        y: side / 2
                    }),
                    None
                );
                assert_eq!(wheel.hit(POINT { x: 0, y: 0 }), None);
                for (id, point) in wheel.items() {
                    assert_eq!(wheel.hit(point), Some(id));
                }
            }
        }
    }
}
