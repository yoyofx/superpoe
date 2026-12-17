use crate::images::{self, Kind};
use anyhow::{Context, Result, ensure};
use std::{fs, path::Path};

const BLOB: &str = "shell-assets.json.icons";
const INDEX: &str = "shell-assets.json.offsets";

struct Bundle {
    bytes: Vec<u8>,
    offsets: Vec<usize>,
}

impl Bundle {
    fn read(dir: &Path) -> Result<Self> {
        let bytes = fs::read(dir.join(BLOB))?;
        let offsets: Vec<usize> = serde_json::from_slice(&fs::read(dir.join(INDEX))?)?;
        ensure!(
            offsets.first() == Some(&0)
                && offsets.last() == Some(&bytes.len())
                && offsets.windows(2).all(|pair| pair[0] < pair[1]),
            "invalid editor icon index"
        );
        Ok(Self { bytes, offsets })
    }

    fn lite(&self) -> Result<Self> {
        let mut bytes = Vec::with_capacity(self.bytes.len());
        let mut offsets = vec![0];
        let mut changed = 0;
        for (id, pair) in self.offsets.windows(2).enumerate() {
            let source = &self.bytes[pair[0]..pair[1]];
            let icon = images::compact(source, Kind::EditorIcon)
                .with_context(|| format!("editor icon {id}"))?;
            changed += usize::from(icon.is_some());
            bytes.extend_from_slice(icon.as_deref().unwrap_or(source));
            offsets.push(bytes.len());
        }
        eprintln!(
            "Lite editor icons: {changed}/{} resized, {} -> {} bytes",
            offsets.len() - 1,
            self.bytes.len(),
            bytes.len()
        );
        Ok(Self { bytes, offsets })
    }
}

pub fn compact(dir: &Path) -> Result<()> {
    let bundle = Bundle::read(dir)?.lite()?;
    fs::write(dir.join(BLOB), bundle.bytes)?;
    fs::write(dir.join(INDEX), serde_json::to_vec(&bundle.offsets)?)?;
    Ok(())
}

// The Windows x64 binary embeds the concatenated streams and a separate
// little-endian usize table. Check both without executing the packaged app.
fn check_embedded(exe: &[u8], expected: &Bundle) -> Result<()> {
    let index: Vec<u8> = expected
        .offsets
        .iter()
        .flat_map(|&n| (n as u64).to_le_bytes())
        .collect();
    for (name, data) in [("images", &expected.bytes), ("offsets", &index)] {
        ensure!(
            !data.is_empty() && exe.windows(data.len()).any(|part| part == data),
            "embedded editor icon {name} do not match the requested build"
        );
    }
    Ok(())
}

pub fn verify(exe: &[u8], lite: bool) -> Result<()> {
    let temp = tempfile::tempdir()?;
    let status = std::process::Command::new("node")
        .current_dir(crate::app())
        .args(["--import", "tsx", "shell-assets.mjs"])
        .arg(temp.path().join("shell-assets.json"))
        .status()?;
    ensure!(status.success(), "could not regenerate editor icon sources");
    let source = Bundle::read(temp.path())?;
    let expected = if lite {
        let packed = source.lite()?;
        ensure!(
            packed.bytes.len() < source.bytes.len(),
            "no Lite icon savings"
        );
        packed
    } else {
        source
    };
    check_embedded(exe, &expected)?;
    for (id, pair) in expected.offsets.windows(2).enumerate() {
        webp::Decoder::new(&expected.bytes[pair[0]..pair[1]])
            .decode()
            .with_context(|| format!("cannot decode embedded icon {id}"))?;
    }
    println!(
        "PASS embedded editor icons: {} images and offsets ({} bytes of WebP)",
        expected.offsets.len() - 1,
        expected.bytes.len()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_index_before_slicing() -> Result<()> {
        let dir = tempfile::tempdir()?;
        fs::write(dir.path().join(BLOB), [1, 2, 3])?;
        for bad in ["[]", "[1,3]", "[0,2]", "[0,1,1,3]", "[0,4,3]"] {
            fs::write(dir.path().join(INDEX), bad)?;
            assert!(Bundle::read(dir.path()).is_err());
        }
        Ok(())
    }

    #[test]
    fn checks_image_bytes_and_their_id_boundaries() -> Result<()> {
        let mut bundle = Bundle {
            bytes: vec![7, 8, 9],
            offsets: vec![0, 1, 3],
        };
        let mut exe = vec![4, 7, 8, 9, 2];
        for offset in [0u64, 1, 3] {
            exe.extend(offset.to_le_bytes());
        }
        check_embedded(&exe, &bundle)?;
        bundle.offsets[1] = 2;
        assert!(check_embedded(&exe, &bundle).is_err());
        bundle.offsets[1] = 1;
        exe[1] = 0;
        assert!(check_embedded(&exe, &bundle).is_err());
        Ok(())
    }
}
