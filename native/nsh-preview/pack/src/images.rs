use anyhow::{Context, Result, anyhow, ensure};
use png::{BitDepth, ColorType};
use std::io::Cursor;
use webp::{BitstreamFeatures, Decoder, Encoder, WebPConfig};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Story,
    LiteStory,
    Texture,
    Background,
    MasteryEffect,
    TreeFrame,
    EditorIcon,
}

struct Pixels {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

impl Kind {
    fn scaled(self) -> bool {
        matches!(
            self,
            Self::EditorIcon | Self::MasteryEffect | Self::TreeFrame
        )
    }
}

impl Pixels {
    fn new(width: u32, height: u32, data: Vec<u8>, alpha: bool) -> Self {
        let rgba = if alpha {
            data
        } else {
            data.chunks_exact(3)
                .flat_map(|p| [p[0], p[1], p[2], 255])
                .collect()
        };
        Self {
            width,
            height,
            rgba,
        }
    }

    fn webp(data: &[u8]) -> Result<Self> {
        let image = Decoder::new(data)
            .decode()
            .context("invalid or animated WebP")?;
        Ok(Self::new(
            image.width(),
            image.height(),
            image.to_vec(),
            image.is_alpha(),
        ))
    }

    fn eligible(data: &[u8], kind: Kind) -> Result<Option<Self>> {
        if kind.scaled() || matches!(kind, Kind::LiteStory | Kind::Background) {
            let features = BitstreamFeatures::new(data).context("invalid WebP")?;
            // Keep extended metadata (ICC, EXIF, XMP) rather than stripping it during encoding.
            if features.has_animation()
                || (kind != Kind::EditorIcon && features.has_alpha() != (kind != Kind::LiteStory))
                || (data.get(12..16) == Some(b"VP8X")
                    && data.get(20).is_none_or(|flags| flags & 0x2c != 0))
            {
                return Ok(None);
            }
            if matches!(kind, Kind::MasteryEffect | Kind::TreeFrame) {
                // Only standalone, known-size textures. Never crop the transparent margins.
                let target = match (kind, features.width(), features.height()) {
                    (Kind::MasteryEffect, 776, 768) => (388, 384),
                    (Kind::TreeFrame, 4000, 4000) => (2500, 2500),
                    _ => return Ok(None),
                };
                return Ok(Some(Self::webp(data)?.resize(target.0, target.1)));
            }
            if kind == Kind::EditorIcon {
                if features.width().max(features.height()) <= 96 {
                    return Ok(None);
                }
                return Ok(Some(Self::webp(data)?.thumbnail()));
            }
            return Self::webp(data).map(Some);
        }
        let mut reader = png::Decoder::new(Cursor::new(data)).read_info()?;
        let info = reader.info();
        if info.animation_control.is_some()
            || info.icc_profile.is_some()
            // The exported lines contain a JPEG thumbnail after an empty primary TIFF directory.
            // No main-image tags (including orientation) are lost by dropping that thumbnail.
            || info.exif_metadata.as_deref().is_some_and(|exif| {
                kind != Kind::Texture || !exif.starts_with(b"II*\0\x08\0\0\0\0\0")
            })
            || info.trns.is_some()
            || info.bit_depth != BitDepth::Eight
            || info.width.max(info.height) > 16383
            || !(info.color_type == ColorType::Rgba
                || (kind == Kind::Story && info.color_type == ColorType::Rgb))
        {
            return Ok(None);
        }
        let mut buffer = vec![0; reader.output_buffer_size().context("PNG too large")?];
        let frame = reader.next_frame(&mut buffer)?;
        Ok(Some(Self::new(
            frame.width,
            frame.height,
            buffer,
            frame.color_type == ColorType::Rgba,
        )))
    }

    fn thumbnail(self) -> Self {
        // Leave room for the paper doll's tall weapon slots, not just square grid cells.
        let edge = self.width.max(self.height);
        let target = ((edge * 5 + 4) / 8).max(80);
        let scale = |n: u32| ((n * target + edge / 2) / edge).max(1);
        let (width, height) = (scale(self.width), scale(self.height));
        self.resize(width, height)
    }

    fn resize(self, width: u32, height: u32) -> Self {
        use image::{Rgba, Rgba32FImage, imageops};
        // Filter premultiplied colors so hidden RGB cannot bleed into the outline.
        // imageops clamps floats to [0, 1]. Reserve headroom for Lanczos
        // overshoot so alpha isn't clipped before we unpremultiply the RGB.
        const HEADROOM: f32 = 2.0;
        let src = Rgba32FImage::from_fn(self.width, self.height, |x, y| {
            let p = &self.rgba[((y * self.width + x) * 4) as usize..];
            let alpha = f32::from(p[3]) / (255.0 * HEADROOM);
            let channel = |i: usize| f32::from(p[i]) / 255.0 * alpha;
            Rgba([channel(0), channel(1), channel(2), alpha])
        });
        let scaled = imageops::resize(&src, width, height, imageops::FilterType::Lanczos3);
        let mut rgba = Vec::with_capacity((width * height * 4) as usize);
        for p in scaled.pixels() {
            let a = (p[3] * (255.0 * HEADROOM)).round() as u8;
            let channel = |i: usize| {
                if a == 0 {
                    0
                } else {
                    (p[i] / p[3] * 255.0).round() as u8
                }
            };
            rgba.extend([channel(0), channel(1), channel(2), a]);
        }
        Self {
            width,
            height,
            rgba,
        }
    }

    fn matches(&self, other: &Self, kind: Kind) -> bool {
        if (self.width, self.height) != (other.width, other.height) {
            return false;
        }
        let limit: u64 = match kind {
            Kind::Story => return self.rgba == other.rgba,
            Kind::Texture => 0,
            Kind::LiteStory | Kind::MasteryEffect => 8,
            Kind::EditorIcon => 10,
            Kind::Background | Kind::TreeFrame => 6,
        };
        let mut sums = [0u64; 3];
        let mut weight_sum = 0;
        for (a, b) in self.rgba.chunks_exact(4).zip(other.rgba.chunks_exact(4)) {
            if a[3] != b[3] {
                return false;
            }
            // Pixi premultiplies alpha. Only the RGB under fully transparent lines can differ.
            if kind == Kind::Texture && a[3] == 0 {
                continue;
            }
            // For thumbnails measure visible colors, not the transparent canvas.
            let weight = if kind.scaled() { u64::from(a[3]) } else { 1 };
            weight_sum += weight;
            for c in 0..3 {
                sums[c] += u64::from(a[c].abs_diff(b[c])).pow(2) * weight;
            }
        }
        sums.into_iter()
            .all(|sum| sum <= limit * limit * weight_sum)
    }
}

pub fn compact(data: &[u8], kind: Kind) -> Result<Option<Vec<u8>>> {
    let Some(image) = Pixels::eligible(data, kind)? else {
        return Ok(None);
    };
    let mut config = WebPConfig::new().map_err(|_| anyhow!("cannot initialize libwebp"))?;
    config.lossless = i32::from(matches!(kind, Kind::Story | Kind::Texture));
    config.exact = i32::from(kind == Kind::Story);
    config.method = if matches!(kind, Kind::Story | Kind::MasteryEffect | Kind::TreeFrame) {
        4
    } else {
        5
    };
    config.use_sharp_yuv = i32::from(kind.scaled());
    config.quality = match kind {
        Kind::LiteStory | Kind::MasteryEffect | Kind::TreeFrame => 82.0,
        Kind::EditorIcon => 75.0,
        Kind::Background => 68.0,
        _ => 80.0,
    };
    let encoded = Encoder::from_rgba(&image.rgba, image.width, image.height)
        .encode_advanced(&config)
        .map_err(|e| anyhow!("WebP encoding failed: {e:?}"))?;
    if encoded.len() >= data.len() || !image.matches(&Pixels::webp(&encoded)?, kind) {
        return Ok(None);
    }
    Ok(Some(encoded.to_vec()))
}

pub fn check(before: &[u8], after: &[u8], kind: Kind) -> Result<()> {
    ensure!(after.len() < before.len(), "replacement not smaller");
    let image = Pixels::eligible(before, kind)?.context("ineligible source image")?;
    ensure!(
        image.matches(&Pixels::webp(after)?, kind),
        "{kind:?} dimensions, alpha or RGB error out of bounds"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exported_line_with_an_exif_thumbnail_still_compresses() -> Result<()> {
        let root = crate::repo().join("public/assets/connectors");
        let file = walkdir::WalkDir::new(root)
            .sort_by_file_name()
            .into_iter()
            .filter_map(Result::ok)
            .find(|f| {
                f.path().extension().is_some_and(|ext| ext == "png")
                    && f.metadata().is_ok_and(|meta| meta.len() > 100_000)
            })
            .context("missing connector PNG fixture")?;
        let png = std::fs::read(file.path())?;
        let encoded = compact(&png, Kind::Texture)?.context("connector not compressed")?;
        check(&png, &encoded, Kind::Texture)
    }

    #[test]
    fn transparent_rgb_only_ignored_for_lines() {
        let a = Pixels::new(1, 1, vec![20, 30, 40, 0], true);
        let b = Pixels::new(1, 1, vec![0; 4], true);
        assert!(a.matches(&b, Kind::Texture));
        assert!(!a.matches(&b, Kind::Story));
        assert!(!a.matches(&b, Kind::Background));
    }

    #[test]
    fn error_limits_are_per_channel_and_alpha_must_match() {
        let a = Pixels::new(1, 1, vec![0, 0, 0], false);
        let b = Pixels::new(1, 1, vec![8, 0, 0], false);
        assert!(a.matches(&b, Kind::LiteStory));
        assert!(!a.matches(&b, Kind::Background));
        assert!(!a.matches(
            &Pixels::new(1, 1, vec![0, 0, 0, 254], true),
            Kind::LiteStory
        ));
    }

    #[test]
    fn effect_scaling_preserves_reference_alpha_and_rejects_other_dimensions() -> Result<()> {
        let rgba = [60, 80, 100, 128].repeat(776 * 768);
        let source = Encoder::from_rgba(&rgba, 776, 768).encode_lossless();
        assert!(Pixels::eligible(&source, Kind::TreeFrame)?.is_none());
        let effect = Pixels::eligible(&source, Kind::MasteryEffect)?.unwrap();
        assert_eq!((effect.width, effect.height), (388, 384));
        assert!(effect.rgba.chunks_exact(4).all(|p| p[3] == 128));
        let mut changed = Pixels::new(388, 384, effect.rgba.clone(), true);
        changed.rgba[3] -= 1;
        assert!(!effect.matches(&changed, Kind::MasteryEffect));
        let small = Encoder::from_rgba(&effect.rgba, 388, 384).encode_lossless();
        assert!(Pixels::eligible(&small, Kind::MasteryEffect)?.is_none());
        Ok(())
    }

    #[test]
    fn editor_icon_threshold_does_not_resize_small_webp() -> Result<()> {
        for (width, height, expected) in [
            (96, 40, None),
            (40, 96, None),
            (97, 40, Some((80, 33))),
            (40, 97, Some((33, 80))),
        ] {
            let rgba = vec![255; (width * height * 4) as usize];
            let webp = Encoder::from_rgba(&rgba, width, height).encode_lossless();
            let image = Pixels::eligible(&webp, Kind::EditorIcon)?;
            assert_eq!(image.map(|image| (image.width, image.height)), expected);
            if expected.is_none() {
                assert!(compact(&webp, Kind::EditorIcon)?.is_none());
            }
        }
        Ok(())
    }

    #[test]
    fn editor_icon_thumbnail_scales_both_axes_proportionally() {
        for (width, height, expected_width, expected_height) in [
            (97, 1, 80, 1),
            (97, 40, 80, 33),
            (40, 97, 33, 80),
            (160, 80, 100, 50),
            (257, 43, 161, 27),
            (240, 480, 150, 300),
        ] {
            let rgba = vec![255; (width * height * 4) as usize];
            let thumbnail = Pixels::new(width, height, rgba, true).thumbnail();
            assert_eq!(
                (thumbnail.width, thumbnail.height),
                (expected_width, expected_height)
            );
            assert_eq!(
                thumbnail.rgba.len(),
                (expected_width * expected_height * 4) as usize
            );
        }
    }

    #[test]
    fn editor_icon_thumbnail_does_not_bleed_hidden_colors() {
        let source = |hidden: [u8; 4]| {
            let mut rgba = Vec::new();
            for x in 0..160 {
                rgba.extend(if x < 80 { [240, 30, 20, 255] } else { hidden });
            }
            Pixels::new(160, 1, rgba, true).thumbnail()
        };
        let blue = source([0, 0, 255, 0]);
        let green = source([0, 255, 0, 0]);
        assert_eq!(blue.rgba, green.rgba);
        assert!(
            blue.rgba
                .chunks_exact(4)
                .any(|pixel| (1..255).contains(&pixel[3]))
        );
        for pixel in blue.rgba.chunks_exact(4) {
            if pixel[3] == 0 {
                assert_eq!(&pixel[..3], &[0, 0, 0]);
            } else {
                for (actual, expected) in pixel[..3].iter().zip([240u8, 30, 20]) {
                    assert!(actual.abs_diff(expected) <= 1, "{pixel:?}");
                }
            }
        }
    }

    #[test]
    fn editor_icon_rms_uses_alpha_and_checks_channels_independently() {
        let reference = Pixels::new(3, 1, vec![0, 0, 0, 255, 0, 0, 0, 1, 0, 0, 0, 0], true);
        let accepted = vec![0, 0, 0, 255, 160, 160, 160, 1, 255, 255, 255, 0];
        assert!(reference.matches(&Pixels::new(3, 1, accepted.clone(), true), Kind::EditorIcon));
        for channel in 0..3 {
            let mut rejected = accepted.clone();
            rejected[4 + channel] = 161;
            assert!(!reference.matches(&Pixels::new(3, 1, rejected, true), Kind::EditorIcon));
        }
        let mut wrong_alpha = accepted;
        wrong_alpha[7] = 2;
        assert!(!reference.matches(&Pixels::new(3, 1, wrong_alpha, true), Kind::EditorIcon));
    }
}
