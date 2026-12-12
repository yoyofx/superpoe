use serde::Deserialize;
use serde_json::Value;
use std::{io::Write, path::PathBuf, sync::Mutex};

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos::ReportImage;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows::ReportImage;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod investment_test;

#[cfg(all(test, target_os = "macos"))]
mod clipboard_test;

const WIDTH: i32 = 1200;
const MARGIN: i32 = 42;
const MAX_HEIGHT: i32 = 28_000;

#[derive(Deserialize)]
struct Report {
    title: String,
    subtitle: String,
    sections: Vec<Section>,
}

#[derive(Deserialize)]
struct Section {
    title: String,
    rows: Vec<String>,
}

impl Report {
    fn validate(&self) -> Result<usize, String> {
        let rows = self.sections.iter().map(|section| section.rows.len()).sum();
        if self.sections.is_empty() || self.sections.len() > 128 || rows > 1050 {
            return Err("Report exceeds the image layout limits".into());
        }
        let text = [&self.title, &self.subtitle].into_iter().chain(
            self.sections
                .iter()
                .flat_map(|section| std::iter::once(&section.title).chain(&section.rows)),
        );
        if text
            .into_iter()
            .any(|line| !line.trim().is_empty() && (line.len() > 8192 || line.contains('\0')))
        {
            return Err("Invalid report text".into());
        }
        Ok(rows)
    }
}

pub fn export(
    args: Value,
    dialog: &Mutex<()>,
    choose_file: impl FnOnce(&str) -> Option<PathBuf>,
) -> Result<Value, String> {
    export_with_copy(args, dialog, choose_file, ReportImage::copy)
}

fn export_with_copy(
    mut args: Value,
    dialog: &Mutex<()>,
    choose_file: impl FnOnce(&str) -> Option<PathBuf>,
    copy_image: impl FnOnce(ReportImage) -> Result<(), String>,
) -> Result<Value, String> {
    let copy = args["copy"]
        .as_bool()
        .ok_or("Invalid report image action")?;
    let report = serde_json::from_value(args["report"].take())
        .map_err(|error| format!("Invalid report: {error}"))?;
    let image = ReportImage::render(report)?;
    if copy {
        copy_image(image)?;
        return Ok(Value::Bool(true));
    }
    let name = crate::required_string(&args, "name", 350)?;
    let _lock = dialog.lock().map_err(|error| error.to_string())?;
    let Some(path) = choose_file(name) else {
        return Ok(Value::Bool(false));
    };
    let path = if path.extension().is_none() {
        path.with_extension("png")
    } else {
        path
    };
    crate::library::write_atomic(&path, &image.png()?).map_err(|error| error.to_string())?;
    Ok(Value::Bool(true))
}

fn encode_png(
    height: i32,
    pixels: &[u8],
    pixel_stride: usize,
    rgb: impl Fn(&[u8]) -> [u8; 3],
) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    let mut encoder = png::Encoder::new(&mut output, WIDTH as u32, height as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    (|| -> Result<(), png::EncodingError> {
        let mut image = encoder.write_header()?;
        let mut stream = image.stream_writer()?;
        let mut scanline = [0; WIDTH as usize * 3];
        for row in pixels.chunks_exact(WIDTH as usize * pixel_stride) {
            for (src, dest) in row
                .chunks_exact(pixel_stride)
                .zip(scanline.chunks_exact_mut(3))
            {
                dest.copy_from_slice(&rgb(src));
            }
            stream.write_all(&scanline)?;
        }
        stream.finish()?;
        image.finish()
    })()
    .map_err(|error| format!("Could not encode report PNG: {error}"))?;
    Ok(output)
}
