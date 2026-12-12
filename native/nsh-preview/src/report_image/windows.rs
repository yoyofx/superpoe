use super::{MARGIN, MAX_HEIGHT, Report, WIDTH, encode_png};
use std::{mem::size_of, ptr, slice, thread, time::Duration};

use windows_sys::Win32::{
    Foundation::{GlobalFree, HGLOBAL, RECT},
    Graphics::Gdi::{
        ANTIALIASED_QUALITY, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC,
        CreateDIBSection, CreateFontW, DEFAULT_CHARSET, DIB_RGB_COLORS, DT_CALCRECT, DT_NOPREFIX,
        DT_WORDBREAK, DeleteDC, DeleteObject, DrawTextW, GdiFlush, HDC, HGDIOBJ, SelectObject,
        SetBkMode, SetTextColor, TRANSPARENT,
    },
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
        Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock},
        Ole::CF_DIB,
    },
    UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, HWND_MESSAGE},
};

struct Object(HGDIOBJ);

impl Drop for Object {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { DeleteObject(self.0) };
        }
    }
}

struct Dc(HDC);

impl Drop for Dc {
    fn drop(&mut self) {
        unsafe { DeleteDC(self.0) };
    }
}

struct ClipboardDib(HGLOBAL);

impl Drop for ClipboardDib {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { GlobalFree(self.0) };
        }
    }
}

pub struct ReportImage {
    _bitmap: Object,
    pixels: *mut u8,
    height: i32,
}

struct Line {
    text: Vec<u16>,
    font: HGDIOBJ,
    color: u32,
    bounds: RECT,
}

fn font(size: i32, weight: i32) -> Result<Object, String> {
    let font = unsafe {
        CreateFontW(
            -size,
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
            ANTIALIASED_QUALITY.into(),
            0,
            windows_sys::core::w!("Segoe UI"),
        )
    };
    if font.is_null() {
        return Err("Could not create report font".into());
    }
    Ok(Object(font))
}

impl ReportImage {
    pub fn render(report: Report) -> Result<Self, String> {
        let row_count = report.validate()?;
        let title = font(36, 700)?;
        let heading = font(25, 700)?;
        let body = font(20, 400)?;
        let dc = Dc(unsafe { CreateCompatibleDC(ptr::null_mut()) });
        if dc.0.is_null() {
            return Err("Could not create report drawing surface".into());
        }

        let mut lines = Vec::with_capacity(row_count + report.sections.len() + 2);
        let mut y = MARGIN;
        let mut add = |text: &str, font: &Object, color, gap, before| -> Result<(), String> {
            if text.trim().is_empty() {
                return Ok(());
            }
            let text: Vec<u16> = text.encode_utf16().collect();
            y += before;
            let mut bounds = RECT {
                left: MARGIN,
                top: y,
                right: WIDTH - MARGIN,
                bottom: y,
            };
            let height = unsafe {
                SelectObject(dc.0, font.0);
                DrawTextW(
                    dc.0,
                    text.as_ptr(),
                    text.len() as i32,
                    &mut bounds,
                    DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX,
                )
            };
            if height <= 0
                || bounds.right > WIDTH - MARGIN
                || bounds.bottom + gap > MAX_HEIGHT - MARGIN
            {
                return Err("Report text does not fit in a complete image".into());
            }
            y = bounds.bottom + gap;
            // Use the original wrapping width when painting multi-line rows.
            bounds.right = WIDTH - MARGIN;
            lines.push(Line {
                text,
                font: font.0,
                color,
                bounds,
            });
            Ok(())
        };
        add(&report.title, &title, 0x00261911, 8, 0)?;
        add(&report.subtitle, &body, 0x00534131, 0, 0)?;
        for section in report.sections {
            add(&section.title, &heading, 0x00804618, 6, 18)?;
            for row in section.rows {
                add(&row, &body, 0x00261911, 4, 0)?;
            }
        }
        let height = y + MARGIN;
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: WIDTH,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 24,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = ptr::null_mut();
        let bitmap = Object(unsafe {
            CreateDIBSection(dc.0, &info, DIB_RGB_COLORS, &mut bits, ptr::null_mut(), 0)
        });
        if bitmap.0.is_null() || bits.is_null() {
            return Err("Could not allocate report image".into());
        }
        let pixels = bits.cast::<u8>();
        // WIDTH is a multiple of four, so the 24-bit DIB rows need no padding.
        let mut missing_line = false;
        unsafe {
            ptr::write_bytes(pixels, 0xff, (WIDTH * height * 3) as usize);
            let previous = SelectObject(dc.0, bitmap.0);
            if previous.is_null() {
                return Err("Could not select report image".into());
            }
            SetBkMode(dc.0, TRANSPARENT as i32);
            for mut line in lines {
                SelectObject(dc.0, line.font);
                SetTextColor(dc.0, line.color);
                missing_line |= DrawTextW(
                    dc.0,
                    line.text.as_ptr(),
                    line.text.len() as i32,
                    &mut line.bounds,
                    DT_WORDBREAK | DT_NOPREFIX,
                ) == 0;
            }
            GdiFlush();
            SelectObject(dc.0, previous);
        }
        if missing_line {
            return Err("Could not paint every report row".into());
        }
        Ok(Self {
            _bitmap: bitmap,
            pixels,
            height,
        })
    }

    fn pixels(&self) -> &[u8] {
        // The retained DIB section owns these packed, top-down BGR rows.
        unsafe { slice::from_raw_parts(self.pixels, (WIDTH * self.height * 3) as usize) }
    }

    pub fn png(&self) -> Result<Vec<u8>, String> {
        encode_png(self.height, self.pixels(), 3, |bgr| {
            [bgr[2], bgr[1], bgr[0]]
        })
    }

    fn clipboard_dib(&self) -> Result<ClipboardDib, String> {
        let header_bytes = size_of::<BITMAPINFOHEADER>();
        let pixels = self.pixels();
        let dib = ClipboardDib(unsafe { GlobalAlloc(GMEM_MOVEABLE, header_bytes + pixels.len()) });
        if dib.0.is_null() {
            return Err("Could not allocate clipboard image".into());
        }
        let data = unsafe { GlobalLock(dib.0) }.cast::<u8>();
        if data.is_null() {
            return Err("Could not lock clipboard image".into());
        }

        // CF_DIB carries a header and pixel bytes, independent of the renderer's
        // GDI handle. Use bottom-up rows for Windows clipboard consumers.
        let header = BITMAPINFOHEADER {
            biSize: header_bytes as u32,
            biWidth: WIDTH,
            biHeight: self.height,
            biPlanes: 1,
            biBitCount: 24,
            biCompression: BI_RGB,
            biSizeImage: pixels.len() as u32,
            ..Default::default()
        };
        let stride = (WIDTH * 3) as usize;
        unsafe {
            data.cast::<BITMAPINFOHEADER>().write(header);
            let target = slice::from_raw_parts_mut(data.add(header_bytes), pixels.len());
            for (dest, source) in target
                .chunks_exact_mut(stride)
                .zip(pixels.rchunks_exact(stride))
            {
                dest.copy_from_slice(source);
            }
            GlobalUnlock(dib.0);
        }
        Ok(dib)
    }

    pub fn copy(self) -> Result<(), String> {
        let mut dib = self.clipboard_dib()?;
        // EmptyClipboard needs an owner HWND. This invisible message-only
        // window lives on the calling thread and does not take focus.
        let owner = unsafe {
            CreateWindowExW(
                0,
                windows_sys::core::w!("STATIC"),
                ptr::null(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null(),
            )
        };
        if owner.is_null() {
            return Err("Could not create clipboard owner".into());
        }
        let result = (|| {
            let mut last_error = None;
            for _ in 0..8 {
                if unsafe { OpenClipboard(owner) } != 0 {
                    let copied = unsafe {
                        EmptyClipboard() != 0 && !SetClipboardData(CF_DIB.into(), dib.0).is_null()
                    };
                    if copied {
                        dib.0 = ptr::null_mut();
                    } // Ownership transferred to Windows.
                    unsafe { CloseClipboard() };
                    return if copied {
                        Ok(())
                    } else {
                        Err("Could not copy report image".into())
                    };
                }
                last_error = Some(std::io::Error::last_os_error());
                thread::sleep(Duration::from_millis(25));
            }
            Err(format!(
                "Could not open the Windows clipboard: {}",
                last_error.unwrap()
            ))
        })();
        unsafe { DestroyWindow(owner) };
        result
    }
}
