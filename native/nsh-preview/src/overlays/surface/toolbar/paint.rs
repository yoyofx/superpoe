use super::{Buttons, HEIGHT, Status, px};
use image::{GenericImageView, ImageFormat, RgbaImage, imageops};
use std::{ptr::null_mut, time::Instant};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, SIZE},
    Graphics::Gdi::*,
    UI::WindowsAndMessaging::*,
};

#[derive(PartialEq, Eq, Clone, Copy)]
pub(super) struct Face {
    pub status: Status,
    pub hovered: Option<usize>,
    pub pressed: Option<usize>,
}

// toolbar-assets.mjs stores the two glow endpoints and three interaction
// states per icon at 3x. Resample only when the monitor DPI changes.
struct Sprites {
    bases: [RgbaImage; 2],
    icons: Vec<RgbaImage>,
    buttons: Buttons,
    dpi: u32,
}
impl Sprites {
    fn load(dpi: u32, buttons: Buttons) -> Result<Self, &'static str> {
        let atlas = image::load_from_memory_with_format(
            include_bytes!(concat!(env!("OUT_DIR"), "/shell-assets.json.toolbar.png")),
            ImageFormat::Png,
        )
        .map_err(|_| "overlay")?
        .into_rgba8();
        let full = Buttons::ALL.width() as u32;
        if atlas.dimensions() != (full * 3, 296 * 3) {
            return Err("overlay");
        }
        let crop = |x: u32, y: u32, w: u32, h: u32| {
            let region = atlas.view(x * 3, y * 3, w * 3, h * 3);
            imageops::resize(
                &*region,
                px(w as i32, dpi) as u32,
                px(h as i32, dpi) as u32,
                imageops::FilterType::Triangle,
            )
        };
        // Remove a section of the plain center, preserving the logo and both ends.
        let base = |y| {
            let width = buttons.width() as u32;
            let mut frame = crop(0, y, width, 50);
            if width < full {
                let end = crop(full - 32, y, 32, 50);
                let x = frame.width() - end.width();
                imageops::replace(&mut frame, &end, i64::from(x), 0);
            }
            frame
        };
        Ok(Self {
            bases: [base(0), base(50)],
            buttons,
            icons: (0..39)
                .map(|i| crop(i % 6 * 28, 100 + i / 6 * 28, 28, 28))
                .collect(),
            dpi,
        })
    }
    fn compose(&self, face: Face) -> [Vec<u8>; 2] {
        let rows = face.status.sprites();
        self.bases.clone().map(|mut frame| {
            for (i, left) in self.buttons.slots() {
                let state = if face.hovered != Some(i) {
                    0
                } else if face.pressed == Some(i) {
                    2
                } else {
                    1
                };
                imageops::overlay(
                    &mut frame,
                    &self.icons[rows[i] * 3 + state],
                    px(left, self.dpi).into(),
                    px(11, self.dpi).into(),
                );
            }
            let mut bytes = frame.into_raw();
            // UpdateLayeredWindow requires premultiplied BGRA, not PNG RGBA.
            for pixel in bytes.chunks_exact_mut(4) {
                pixel.swap(0, 2);
                let alpha = u16::from(pixel[3]);
                for c in &mut pixel[..3] {
                    *c = ((u16::from(*c) * alpha + 127) / 255) as u8;
                }
            }
            bytes
        })
    }
}

pub(super) struct Painter {
    sprites: Sprites,
    face: Option<Face>,
    frames: [Vec<u8>; 2],
    last_glow: Option<u8>,
    animation: Option<Instant>,
    layer: Layer,
}

pub(super) struct Layer {
    pub dc: HDC,
    size: SIZE,
    bitmap: HBITMAP,
    pixels: *mut u8,
}
impl Drop for Layer {
    fn drop(&mut self) {
        unsafe {
            DeleteDC(self.dc);
            DeleteObject(self.bitmap);
        }
    }
}
impl Layer {
    pub fn new(width: i32, height: i32) -> Result<Self, &'static str> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return Err("overlay");
            }
            let mut pixels = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0);
            if bitmap.is_null() || SelectObject(dc, bitmap).is_null() {
                DeleteDC(dc);
                DeleteObject(bitmap);
                return Err("overlay");
            }
            Ok(Self {
                dc,
                size: SIZE {
                    cx: width,
                    cy: height,
                },
                bitmap,
                pixels: pixels.cast(),
            })
        }
    }
    pub fn pixels(&mut self) -> &mut [u8] {
        unsafe {
            GdiFlush();
            std::slice::from_raw_parts_mut(self.pixels, (self.size.cx * self.size.cy * 4) as usize)
        }
    }
    pub fn update(&self, hwnd: HWND) -> bool {
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        unsafe {
            UpdateLayeredWindow(
                hwnd,
                null_mut(),
                std::ptr::null(),
                &self.size,
                self.dc,
                &POINT::default(),
                0,
                &blend,
                ULW_ALPHA,
            ) != 0
        }
    }
}
impl Painter {
    pub fn dpi(&self) -> u32 {
        self.sprites.dpi
    }
    pub fn buttons(&self) -> Buttons {
        self.sprites.buttons
    }
    pub fn icon(&self, index: usize) -> &RgbaImage {
        &self.sprites.icons[index * 3]
    }
    pub fn new(dpi: u32, buttons: Buttons) -> Result<Self, &'static str> {
        let mut animate = 0i32;
        unsafe {
            SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, (&raw mut animate).cast(), 0);
        }
        Ok(Self {
            sprites: Sprites::load(dpi, buttons)?,
            layer: Layer::new(px(buttons.width(), dpi), px(HEIGHT, dpi))?,
            face: None,
            frames: Default::default(),
            last_glow: None,
            animation: (animate != 0).then(Instant::now),
        })
    }
    pub fn paint(&mut self, hwnd: HWND, face: Face) -> bool {
        let glow = self.animation.map_or(18, |start| {
            let phase = std::f64::consts::PI * start.elapsed().as_secs_f64() / 3.2;
            (16.0 * (1.0 - phase.cos())).round() as u8
        });
        if self.face != Some(face) {
            self.frames = self.sprites.compose(face);
            self.face = Some(face);
        } else if self.last_glow == Some(glow) {
            return true;
        }
        let [dim, bright] = &self.frames;
        // No allocation, image decoding or new GDI objects on animation ticks.
        let t = u16::from(glow);
        for ((pixel, &lo), &hi) in self.layer.pixels().iter_mut().zip(dim).zip(bright) {
            *pixel = ((u16::from(lo) * (32 - t) + u16::from(hi) * t + 16) / 32) as u8;
        }
        let ok = self.layer.update(hwnd);
        self.last_glow = ok.then_some(glow);
        ok
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::overlays::surface::toolbar::{Tone, ToolState};

    #[test]
    fn native_frames_use_premultiplied_alpha_and_distinct_status_icons() {
        for dpi in [96, 120, 144, 192] {
            let sprites = Sprites::load(dpi, Buttons::ALL).unwrap();
            let width = px(Buttons::ALL.width(), dpi) as usize;
            let height = px(HEIGHT, dpi) as usize;
            for (i, radar) in [Tone::Off, Tone::Waiting, Tone::Active, Tone::Failed]
                .into_iter()
                .enumerate()
            {
                let face = Face {
                    status: Status {
                        radar,
                        tools: ToolState {
                            timer: i >= 2,
                            macros: i == 1,
                            calculator: i == 2,
                        },
                    },
                    hovered: None,
                    pressed: None,
                };
                let [dim, bright] = sprites.compose(face);
                assert_eq!(bright.len(), width * height * 4);
                assert_ne!(dim, bright);
                assert!(bright[3] < 15);
                assert!(
                    bright
                        .chunks_exact(4)
                        .all(|p| p[..3].iter().all(|c| *c <= p[3]))
                );
                let dot = |x| {
                    let offset = (px(31, dpi) as usize * width + px(x, dpi) as usize) * 4;
                    &bright[offset..offset + 4]
                };
                let [b, g, r, a] = dot(62) else {
                    unreachable!()
                };
                assert!(*a >= 254);
                match radar {
                    Tone::Active => assert!(g > r && g > b),
                    Tone::Waiting => assert!(r > g && *g > b.saturating_add(40)),
                    Tone::Off => assert!(r > g && g > b),
                    Tone::Failed => assert!(*r > g.saturating_add(40)),
                }
                assert_eq!(dot(91)[1] > dot(91)[2], face.status.tools.timer);
                assert_eq!(dot(178)[1] > dot(178)[2], face.status.tools.macros);
                assert_eq!(dot(207)[1] > dot(207)[2], face.status.tools.calculator);
            }
        }
    }
    #[test]
    fn hidden_layered_window_accepts_frames_without_activation() {
        let window = super::super::create_window(windows_sys::w!("Toolbar test")).unwrap();
        let mut painter = Painter::new(96, Buttons::ALL).unwrap();
        let mut face = Face {
            status: Status {
                radar: Tone::Active,
                tools: ToolState::default(),
            },
            hovered: None,
            pressed: None,
        };
        assert!(painter.paint(window.0, face));
        let original = painter.frames[0].clone();
        face.hovered = Some(3);
        assert!(painter.paint(window.0, face));
        assert_ne!(original, painter.frames[0]);
        let hover = painter.frames[0].clone();
        face.pressed = Some(3);
        assert!(painter.paint(window.0, face));
        assert_ne!(hover, painter.frames[0]);
        unsafe {
            assert_eq!(IsWindowVisible(window.0), 0);
            assert_eq!(
                SendMessageW(window.0, WM_MOUSEACTIVATE, 0, 0),
                MA_NOACTIVATE as isize
            );
        }
    }
}
