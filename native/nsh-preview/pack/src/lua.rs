use std::{
    collections::HashSet,
    fs::{self, File},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail, ensure};
use regex::Regex;
use serde_json::Value;
use sha2::{Digest, Sha256};
use zip::ZipArchive;

const POB: &str = "public/pob-lua";
const PROJECT: &str = "public/superpoe-lua";
const BLOB: &str = "nsh-data-v1.lzms";
const LOADER: &str = "nsh_packed_data.lua";
const MAX_PACKED: usize = 64 * 1024 * 1024;
const MAX_SOURCE: usize = 8 * 1024 * 1024;

#[derive(Clone)]
struct Entry {
    path: String,
    size: usize,
    hash: String,
}

fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('/')
        && !name.contains(['\\', ':'])
        && name.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

fn parse_manifest(bytes: &[u8]) -> Result<(Value, Vec<Entry>)> {
    let manifest: Value = serde_json::from_slice(bytes).context("invalid Lua manifest JSON")?;
    let files = manifest["files"]
        .as_array()
        .context("Lua manifest missing files")?;
    ensure!(
        manifest["fileCount"].as_u64() == Some(files.len() as u64),
        "inconsistent Lua manifest file count"
    );
    let mut entries = Vec::with_capacity(files.len());
    let mut names = HashSet::new();
    let mut total = 0_u64;
    for file in files {
        let name = file["path"].as_str().context("Lua manifest missing path")?;
        ensure!(valid_name(name), "invalid Lua manifest path: {name}");
        ensure!(
            names.insert(name.to_owned()),
            "duplicate Lua manifest path: {name}"
        );
        let size = file["size"].as_u64().context("Lua manifest missing size")?;
        total = total
            .checked_add(size)
            .context("Lua manifest size overflow")?;
        let hash = file["hash"].as_str().context("Lua manifest missing hash")?;
        ensure!(
            hash.len() == 64
                && hash
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)),
            "invalid Lua hash: {name}"
        );
        entries.push(Entry {
            path: name.to_owned(),
            size: usize::try_from(size)?,
            hash: hash.to_owned(),
        });
    }
    ensure!(
        manifest["totalBytes"].as_u64() == Some(total),
        "inconsistent Lua manifest total size"
    );
    Ok((manifest, entries))
}

fn checked_file(path: &Path, hash: &str, size: usize, normalize_eol: bool) -> Result<Vec<u8>> {
    let mut data = fs::read(path).with_context(|| format!("read {}", path.display()))?;
    if data.len() == size && digest(&data) == hash {
        return Ok(data);
    }
    if normalize_eol {
        let mut normalized = Vec::with_capacity(data.len());
        let mut cursor = 0;
        while cursor < data.len() {
            if data[cursor..].starts_with(b"\r\n") {
                normalized.push(b'\n');
                cursor += 2;
            } else {
                normalized.push(data[cursor]);
                cursor += 1;
            }
        }
        data = normalized;
    }
    ensure!(
        data.len() == size && digest(&data) == hash,
        "resource does not match manifest: {}",
        path.display()
    );
    Ok(data)
}

#[cfg(windows)]
fn compress(data: &[u8]) -> Result<Vec<u8>> {
    use std::{ffi::c_void, ptr};
    use windows_sys::Win32::Storage::Compression::{
        COMPRESS_ALGORITHM_LZMS, COMPRESS_INFORMATION_CLASS_BLOCK_SIZE, COMPRESSOR_HANDLE,
        CloseCompressor, Compress, CreateCompressor, SetCompressorInformation,
    };
    struct Handle(COMPRESSOR_HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) {
            unsafe {
                CloseCompressor(self.0);
            }
        }
    }
    let mut handle = ptr::null_mut();
    unsafe {
        if CreateCompressor(COMPRESS_ALGORITHM_LZMS, ptr::null(), &mut handle) == 0 {
            return Err(std::io::Error::last_os_error()).context("CreateCompressor");
        }
        let handle = Handle(handle);
        let block_size = 4_u32 * 1024 * 1024;
        if SetCompressorInformation(
            handle.0,
            COMPRESS_INFORMATION_CLASS_BLOCK_SIZE,
            (&block_size as *const u32).cast::<c_void>(),
            std::mem::size_of_val(&block_size),
        ) == 0
        {
            return Err(std::io::Error::last_os_error()).context("SetCompressorInformation");
        }
        let mut output_size = 0_usize;
        if Compress(
            handle.0,
            data.as_ptr().cast(),
            data.len(),
            ptr::null_mut(),
            0,
            &mut output_size,
        ) == 0
        {
            let error = std::io::Error::last_os_error();
            if error.raw_os_error() != Some(122) {
                return Err(error).context("Compress size query");
            }
        }
        let mut output = vec![0; output_size];
        if Compress(
            handle.0,
            data.as_ptr().cast(),
            data.len(),
            output.as_mut_ptr().cast(),
            output.len(),
            &mut output_size,
        ) == 0
        {
            return Err(std::io::Error::last_os_error()).context("Compress");
        }
        output.truncate(output_size);
        Ok(output)
    }
}

#[cfg(not(windows))]
fn compress(_data: &[u8]) -> Result<Vec<u8>> {
    bail!("Lite LZMS packing requires Windows")
}

pub fn resources(
    mac: bool,
    lite: bool,
    emit: &mut impl FnMut(&str, &[u8]) -> Result<()>,
) -> Result<()> {
    ensure!(!mac || !lite, "Lite is available only for Windows");
    let repo = crate::repo();
    let lock: Value = serde_json::from_slice(&fs::read(repo.join("pob-runtime.lock.json"))?)?;
    let binaries = lock["luajit"]["binaries"]
        .as_array()
        .context("missing LuaJIT binary manifest")?;
    let wanted: &[&str] = if mac {
        &["native/bin/darwin-arm64/luajit"]
    } else {
        &[
            "native/bin/win32-x64/luajit.exe",
            "native/bin/win32-x64/lua51.dll",
        ]
    };
    for name in wanted {
        let entry = binaries
            .iter()
            .find(|item| item["path"].as_str() == Some(*name))
            .with_context(|| format!("missing LuaJIT lock entry: {name}"))?;
        let hash = entry["sha256"].as_str().context("missing LuaJIT hash")?;
        let size = usize::try_from(entry["size"].as_u64().context("missing LuaJIT size")?)?;
        emit(name, &checked_file(&repo.join(name), hash, size, false)?)?;
    }
    let packed_name =
        Regex::new(r"\A(?:Data/[a-zA-Z0-9_/.-]+|TreeData/[A-Za-z0-9_]+/tree)\.lua\z")?;
    for root in [POB, PROJECT] {
        let manifest_bytes = fs::read(repo.join(root).join("manifest.json"))?;
        let (manifest, entries) = parse_manifest(&manifest_bytes)?;
        if root == POB {
            ensure!(
                manifest["pob"]["commit"].as_str().is_some()
                    && manifest["pob"]["commit"] == lock["pob"]["commit"],
                "PoB bundle does not match lock file"
            );
        }
        let mut blob = Vec::new();
        for entry in entries {
            let path = format!("{root}/{}", entry.path);
            let data = checked_file(&repo.join(&path), &entry.hash, entry.size, true)?;
            if lite
                && root == POB
                && (128 * 1024..=MAX_SOURCE).contains(&data.len())
                && entry.path != "Data/ModCache.lua"
                && packed_name.is_match(&entry.path)
            {
                let block = compress(&data)?;
                if block.len() < data.len() && blob.len() + block.len() <= MAX_PACKED {
                    let stub = format!(
                        "return require(\"nsh_packed_data\").load(\"{}\", {}, {}, {}, \"{}\", ...)\n",
                        entry.path,
                        blob.len(),
                        block.len(),
                        data.len(),
                        entry.hash
                    );
                    blob.extend_from_slice(&block);
                    emit(&path, stub.as_bytes())?;
                    continue;
                }
            }
            emit(&path, &data)?;
        }
        emit(&format!("{root}/manifest.json"), &manifest_bytes)?;
        if !blob.is_empty() {
            emit(
                &format!("{root}/{LOADER}"),
                &fs::read(crate::app().join(LOADER))?,
            )?;
            emit(&format!("{root}/{BLOB}"), &blob)?;
        }
    }
    Ok(())
}

struct Packed {
    path: String,
    offset: usize,
    length: usize,
    size: usize,
    hash: String,
}

fn run_lua(
    folder: &Path,
    helper: &Path,
    packed: &Packed,
    hash: &str,
    size: usize,
) -> Result<(bool, String)> {
    let mut child = Command::new(crate::repo().join("native/bin/win32-x64/luajit.exe"))
        .arg(helper)
        .arg(crate::app().join(LOADER))
        .arg(&packed.path)
        .arg(packed.offset.to_string())
        .arg(packed.length.to_string())
        .arg(size.to_string())
        .arg(hash)
        .arg(folder.join("decoded.lua"))
        .current_dir(folder)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .context("start LuaJIT verification")?;
    let started = Instant::now();
    loop {
        if child.try_wait()?.is_some() {
            let output = child.wait_with_output()?;
            return Ok((
                output.status.success(),
                String::from_utf8_lossy(&output.stderr).into_owned(),
            ));
        }
        if started.elapsed() >= Duration::from_secs(60) {
            child.kill()?;
            child.wait()?;
            bail!("LuaJIT verification timed out: {}", packed.path);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

pub fn verify_lite(path: &Path) -> Result<()> {
    ensure!(
        cfg!(windows),
        "Lite Lua verification requires Windows LuaJIT"
    );
    let original = fs::read(crate::repo().join(POB).join("manifest.json"))?;
    let (_, entries) = parse_manifest(&original)?;
    let mut archive = ZipArchive::new(File::open(path)?)?;
    ensure!(!archive.has_duplicate_names(), "duplicate ZIP entries");
    let prefix = "resources/public/pob-lua/";
    ensure!(
        crate::verify::read_archive(&mut archive, &format!("{prefix}manifest.json"))? == original,
        "PoB manifest changed"
    );
    ensure!(
        crate::verify::read_archive(&mut archive, &format!("{prefix}{LOADER}"))?
            == fs::read(crate::app().join(LOADER))?,
        "Lua loader differs from source"
    );
    let blob = crate::verify::read_archive(&mut archive, &format!("{prefix}{BLOB}"))?;
    let stub = Regex::new(
        r#"\Areturn require\("nsh_packed_data"\)\.load\("([A-Za-z0-9_./-]+)", (\d+), (\d+), (\d+), "([0-9a-f]{64})", \.\.\.\)\n\z"#,
    )?;
    let mut blocks = Vec::new();
    for entry in &entries {
        let data = crate::verify::read_archive(&mut archive, &format!("{prefix}{}", entry.path))?;
        if let Ok(text) = std::str::from_utf8(&data) {
            if let Some(captures) = stub.captures(text) {
                let block = Packed {
                    path: captures[1].to_owned(),
                    offset: captures[2].parse()?,
                    length: captures[3].parse()?,
                    size: captures[4].parse()?,
                    hash: captures[5].to_owned(),
                };
                ensure!(
                    block.path == entry.path
                        && block.size == entry.size
                        && block.hash == entry.hash
                        && block.length > 0
                        && block.length < block.size,
                    "wrong stub metadata: {}",
                    entry.path
                );
                blocks.push(block);
                continue;
            }
        }
        ensure!(
            data.len() == entry.size && digest(&data) == entry.hash,
            "wrong file: {}",
            entry.path
        );
    }
    ensure!(!blocks.is_empty(), "no packed Lua resources found");
    blocks.sort_by_key(|block| block.offset);
    let mut end = 0_usize;
    for block in &blocks {
        ensure!(
            block.offset == end,
            "gap or overlap in packed data: {}",
            block.path
        );
        end = end
            .checked_add(block.length)
            .context("packed block offset overflow")?;
    }
    ensure!(
        end == blob.len() && end <= MAX_PACKED,
        "packed data has missing or trailing bytes"
    );
    let temporary = tempfile::Builder::new()
        .prefix("nsh-lua-verify-")
        .tempdir()?;
    let folder = temporary.path();
    let blob_path = folder.join(BLOB);
    fs::write(&blob_path, &blob)?;
    let helper: PathBuf = folder.join("verify.lua");
    fs::write(&helper, b"local loader = assert(loadfile(arg[1]))()\nlocal data = loader.read(arg[2], tonumber(arg[3]), tonumber(arg[4]), tonumber(arg[5]), arg[6])\nlocal file = assert(io.open(arg[7], \"wb\"))\nassert(file:write(data))\nassert(file:close())\n")?;
    for block in &blocks {
        let (success, error) = run_lua(folder, &helper, block, &block.hash, block.size)?;
        ensure!(success, "unpack failed: {}: {error}", block.path);
        let data = fs::read(folder.join("decoded.lua"))?;
        ensure!(
            data.len() == block.size && digest(&data) == block.hash,
            "wrong unpacked file: {}",
            block.path
        );
    }
    let first = &blocks[0];
    ensure!(
        !run_lua(folder, &helper, first, &"0".repeat(64), first.size)?.0,
        "wrong digest accepted"
    );
    ensure!(
        !run_lua(folder, &helper, first, &first.hash, first.size + 1)?.0,
        "wrong raw size accepted"
    );
    let mut broken = blob.clone();
    broken[first.offset..first.offset + first.length].fill(0);
    fs::write(&blob_path, &broken)?;
    ensure!(
        !run_lua(folder, &helper, first, &first.hash, first.size)?.0,
        "corrupt compressed data accepted"
    );
    fs::write(&blob_path, &blob[..first.offset + first.length - 1])?;
    ensure!(
        !run_lua(folder, &helper, first, &first.hash, first.size)?.0,
        "truncated compressed data accepted"
    );
    fs::remove_file(&blob_path)?;
    ensure!(
        !run_lua(folder, &helper, first, &first.hash, first.size)?.0,
        "missing packed data accepted"
    );
    println!(
        "PASS {} Lua files, {} packed blocks, and integrity failure cases",
        entries.len(),
        blocks.len()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_rejects_unsafe_or_duplicate_paths() {
        for name in [
            "../a.lua",
            "/a.lua",
            "a\\b.lua",
            "a/./b.lua",
            "a//b.lua",
            "a:c.lua",
        ] {
            assert!(!valid_name(name));
        }
        assert!(valid_name("Data/foo.lua"));
        let hash = "0".repeat(64);
        let json = format!(
            r#"{{"fileCount":2,"totalBytes":0,"files":[{{"path":"a.lua","size":0,"hash":"{hash}"}},{{"path":"a.lua","size":0,"hash":"{hash}"}}]}}"#
        );
        assert!(parse_manifest(json.as_bytes()).is_err());
    }

    #[test]
    fn current_bundles_match_manifest() -> Result<()> {
        resources(false, false, &mut |_, _| Ok(()))
    }

    #[cfg(windows)]
    #[test]
    fn lite_bundle_passes_real_luajit_and_corruption_checks() -> Result<()> {
        use std::io::Write;
        use zip::{ZipWriter, write::SimpleFileOptions};

        let temporary = tempfile::tempdir()?;
        let path = temporary.path().join("lite.zip");
        let mut archive = ZipWriter::new(File::create(&path)?);
        resources(false, true, &mut |name, data| {
            archive.start_file(format!("resources/{name}"), SimpleFileOptions::default())?;
            archive.write_all(data)?;
            Ok(())
        })?;
        archive.finish()?;
        verify_lite(&path)
    }
}
