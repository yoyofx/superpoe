use super::{MARGIN, MAX_HEIGHT, Report, WIDTH, encode_png};
use nsh_platform_macos::{
    objc2::{rc::autoreleasepool, runtime::ProtocolObject},
    objc2_app_kit::{NSPasteboard, NSPasteboardItem, NSPasteboardTypePNG},
    objc2_foundation::{NSArray, NSData},
};
use objc2_core_foundation::{
    CFAttributedString, CFDictionary, CFRange, CFRetained, CFString, CFType, CGPoint, CGRect,
    CGSize,
};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGBitmapContextGetData, CGColor, CGColorSpace, CGContext,
    CGImageAlphaInfo, CGImageByteOrderInfo, CGPath, kCGColorSpaceSRGB,
};
use objc2_core_text::{
    CTFont, CTFontUIFontType, CTFramesetter, kCTFontAttributeName, kCTForegroundColorAttributeName,
};
use std::{ptr, slice};

const TEXT_WIDTH: f64 = (WIDTH - 2 * MARGIN) as f64;
const PIXEL_STRIDE: usize = 4;
const ROW_BYTES: usize = WIDTH as usize * PIXEL_STRIDE;
const DOES_NOT_FIT: &str = "Report text does not fit in a complete image";

pub(super) fn write_pasteboard_png(pasteboard: &NSPasteboard, png: Vec<u8>) -> Result<(), String> {
    let item = NSPasteboardItem::new();
    let data = NSData::from_vec(png);
    // Build the complete item before replacing the current pasteboard contents.
    if !item.setData_forType(&data, unsafe { NSPasteboardTypePNG }) {
        return Err("Could not prepare report PNG for the pasteboard".into());
    }
    let items = NSArray::from_slice(&[ProtocolObject::from_ref(&*item)]);
    pasteboard.clearContents();
    if !pasteboard.writeObjects(&items) {
        return Err("Could not copy report image".into());
    }
    Ok(())
}

fn attributes(
    font_type: CTFontUIFontType,
    size: f64,
    color: [u8; 3],
) -> Result<CFRetained<CFDictionary<CFString, CFType>>, String> {
    let font = unsafe { CTFont::new_ui_font_for_language(font_type, size, None) }
        .ok_or("Could not create report font")?;
    let [r, g, b] = color.map(|channel| f64::from(channel) / 255.0);
    let color = CGColor::new_srgb(r, g, b, 1.0);
    let keys = unsafe { [kCTFontAttributeName, kCTForegroundColorAttributeName] };
    Ok(CFDictionary::from_slices(&keys, &[&font, &color]))
}

pub(super) struct ReportImage {
    bitmap: CFRetained<CGContext>,
    height: i32,
}

impl ReportImage {
    pub(super) fn render(report: Report) -> Result<Self, String> {
        let row_count = report.validate()?;
        let ink = [0x11, 0x19, 0x26];
        let title = attributes(CTFontUIFontType::EmphasizedSystem, 36.0, ink)?;
        let subtitle = attributes(CTFontUIFontType::System, 20.0, [0x31, 0x41, 0x53])?;
        let heading = attributes(CTFontUIFontType::EmphasizedSystem, 25.0, [0x18, 0x46, 0x80])?;
        let body = attributes(CTFontUIFontType::System, 20.0, ink)?;

        let mut frames = Vec::with_capacity(row_count + report.sections.len() + 2);
        let mut top = f64::from(MARGIN);
        let mut add = |text: &str, style: &CFDictionary, gap, before| -> Result<(), String> {
            let text = text.trim_end();
            if text.is_empty() {
                return Ok(());
            }
            let text = CFString::from_str(text);
            // The dictionary contains the Core Text font and color attributes.
            let styled = unsafe { CFAttributedString::new(None, Some(&text), Some(style)) }
                .ok_or("Could not prepare report text")?;
            let setter = unsafe { CTFramesetter::with_attributed_string(&styled) };
            let range = CFRange::new(0, styled.length());
            top += before;
            let available = f64::from(MAX_HEIGHT - MARGIN) - top - gap;
            if available <= 0.0 {
                return Err(DOES_NOT_FIT.into());
            }
            let mut fit = CFRange::new(0, 0);
            let size = unsafe {
                setter.suggest_frame_size_with_constraints(
                    range,
                    None,
                    CGSize::new(TEXT_WIDTH, available),
                    &mut fit,
                )
            };
            // Round outwards and leave space for the last line's descent.
            let height = size.height.ceil() + 2.0;
            if fit.length != range.length || size.width > TEXT_WIDTH || height > available {
                return Err(DOES_NOT_FIT.into());
            }
            // The bitmap origin is set after measurement. Core Text draws up
            // from the bottom of each frame, so measured offsets are negative.
            let bounds = CGRect::new(
                CGPoint::new(f64::from(MARGIN), -top - height),
                CGSize::new(TEXT_WIDTH, height),
            );
            let path = unsafe { CGPath::with_rect(bounds, ptr::null()) };
            let frame = unsafe { setter.frame(range, &path, None) };
            if unsafe { frame.visible_string_range() }.length != range.length {
                return Err(DOES_NOT_FIT.into());
            }
            frames.push(frame);
            top += height + gap;
            Ok(())
        };
        add(&report.title, title.as_opaque(), 8.0, 0.0)?;
        add(&report.subtitle, subtitle.as_opaque(), 0.0, 0.0)?;
        for section in &report.sections {
            add(&section.title, heading.as_opaque(), 6.0, 18.0)?;
            for row in &section.rows {
                add(row, body.as_opaque(), 4.0, 0.0)?;
            }
        }

        let height = top as i32 + MARGIN;
        let color_space = CGColorSpace::with_name(Some(unsafe { kCGColorSpaceSRGB }))
            .ok_or("Could not create report color space")?;
        // A null data pointer lets Core Graphics allocate and own the bitmap.
        let bitmap = unsafe {
            CGBitmapContextCreate(
                ptr::null_mut(),
                WIDTH as usize,
                height as usize,
                8,
                ROW_BYTES,
                Some(&color_space),
                CGImageAlphaInfo::NoneSkipLast.0 | CGImageByteOrderInfo::Order32Big.0,
            )
        }
        .ok_or("Could not allocate report image")?;
        let context = Some(&*bitmap);
        CGContext::set_rgb_fill_color(context, 1.0, 1.0, 1.0, 1.0);
        CGContext::fill_rect(
            context,
            CGRect::new(
                CGPoint::new(0.0, 0.0),
                CGSize::new(f64::from(WIDTH), f64::from(height)),
            ),
        );
        CGContext::translate_ctm(context, 0.0, f64::from(height));
        for frame in frames {
            CGContext::save_g_state(context);
            unsafe { frame.draw(&bitmap) };
            CGContext::restore_g_state(context);
        }
        CGContext::flush(context);
        Ok(Self { bitmap, height })
    }

    pub(super) fn png(&self) -> Result<Vec<u8>, String> {
        let data = CGBitmapContextGetData(Some(&self.bitmap));
        if data.is_null() {
            return Err("Could not read report pixels".into());
        }
        // The flushed context owns exactly these RGBX scanlines and is no
        // longer drawn into while the encoder reads them.
        let pixels =
            unsafe { slice::from_raw_parts(data.cast::<u8>(), ROW_BYTES * self.height as usize) };
        encode_png(self.height, pixels, PIXEL_STRIDE, |rgbx| {
            [rgbx[0], rgbx[1], rgbx[2]]
        })
    }

    pub(super) fn copy(self) -> Result<(), String> {
        let png = self.png()?;
        drop(self);
        // Rendering and encoding stay on the host worker. The two pasteboard
        // mutations run together on the AppKit queue, including for concurrent reports.
        dispatch2::run_on_main(move |_| {
            autoreleasepool(|_| write_pasteboard_png(&NSPasteboard::generalPasteboard(), png))
        })
    }
}
