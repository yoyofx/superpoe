//! Incrementally read new log lines without replaying an existing file or its replacement.
use crate::library;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "macos")]
use std::os::unix::fs::MetadataExt;
#[cfg(windows)]
use std::os::windows::io::AsRawHandle;
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::Duration,
};
#[cfg(windows)]
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
};

pub const POLL: Duration = Duration::from_millis(350);
const MAX_LINE: usize = 16 * 1024;

#[derive(Deserialize, Serialize)]
struct Settings {
    version: u8,
    path: PathBuf,
}

pub fn saved_path(settings: &Path) -> Option<PathBuf> {
    library::read_text(settings, 32 * 1024)
        .ok()
        .and_then(|raw| serde_json::from_str::<Settings>(&raw).ok())
        .filter(|entry| entry.version == 1 && valid_path(&entry.path))
        .map(|entry| entry.path)
}

fn valid_path(path: &Path) -> bool {
    path.is_absolute()
        && path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("Client.txt"))
}

pub fn pick_file() -> Option<PathBuf> {
    rfd::FileDialog::new()
        .add_filter("Client.txt", &["txt"])
        .set_title("Select PoE2 Client.txt")
        .set_file_name("Client.txt")
        .pick_file()
}

pub fn select(path: &Path, settings: &Path) -> io::Result<Tail> {
    if !valid_path(path) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Select the PoE2 logs/Client.txt file.",
        ));
    }
    let mut tail = Tail::default();
    tail.poll(path, |_, _| {})?;
    let entry = Settings {
        version: 1,
        path: path.to_path_buf(),
    };
    library::write_atomic(settings, &serde_json::to_vec(&entry)?)?;
    Ok(tail)
}

pub fn generated_area(line: &str) -> Option<&str> {
    let (_, area) = line.split_once("Generating level ")?;
    let (level, area) = area.split_once(" area \"")?;
    let (area, _) = area.split_once('"')?;
    (!level.is_empty()
        && level.bytes().all(|byte| byte.is_ascii_digit())
        && (1..=128).contains(&area.len())
        && area
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_'))
    .then_some(area)
}

#[cfg(windows)]
type FileIdentity = (u32, u32, u32);

#[cfg(windows)]
fn open_log(path: &Path) -> io::Result<(File, FileIdentity, u64)> {
    let file = File::open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let len = u64::from(info.nFileSizeHigh) << 32 | u64::from(info.nFileSizeLow);
    Ok((
        file,
        (
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        ),
        len,
    ))
}

#[cfg(target_os = "macos")]
type FileIdentity = (u64, u64);

#[cfg(target_os = "macos")]
fn open_log(path: &Path) -> io::Result<(File, FileIdentity, u64)> {
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    Ok((file, (metadata.dev(), metadata.ino()), metadata.len()))
}

struct Cursor {
    identity: FileIdentity,
    offset: u64,
    mark: u64,
    remainder: Vec<u8>,
    discard_line: bool,
}

impl Cursor {
    fn at_end(file: &mut File, identity: FileIdentity, len: u64) -> io::Result<Self> {
        let mut last = [b'\n'];
        if len > 0 {
            file.seek(SeekFrom::Start(len - 1))?;
            file.read_exact(&mut last)?;
        }
        Ok(Self {
            identity,
            offset: len,
            mark: len,
            remainder: Vec::new(),
            discard_line: last != [b'\n'],
        })
    }

    fn consume(&mut self, data: &[u8], on_line: &mut impl FnMut(&str, bool)) {
        for (i, &byte) in data.iter().enumerate() {
            if byte == b'\n' {
                if !self.discard_line {
                    if let Ok(line) = std::str::from_utf8(&self.remainder) {
                        let start = self.offset + i as u64 - self.remainder.len() as u64;
                        on_line(line.trim_end_matches('\r'), start >= self.mark);
                    }
                }
                self.discard_line = false;
                self.remainder.clear();
            } else if !self.discard_line {
                if self.remainder.len() == MAX_LINE {
                    self.discard_line = true;
                } else {
                    self.remainder.push(byte);
                }
            }
        }
        self.offset += data.len() as u64;
    }
}

#[derive(Default)]
pub struct Tail(Option<Cursor>);

impl Tail {
    /// Mark the start of chapter tracking without skipping unread map events.
    pub fn mark_end(&mut self, path: &Path) {
        if let Some(cursor) = &mut self.0 {
            cursor.mark = std::fs::metadata(path).map_or(u64::MAX, |info| info.len());
        }
    }

    /// The callback flag is true for lines begun after the mark. A new file starts at EOF.
    pub fn poll(&mut self, path: &Path, mut on_line: impl FnMut(&str, bool)) -> io::Result<bool> {
        let (mut file, identity, len) = open_log(path)?;
        let Some(current) = self
            .0
            .as_mut()
            .filter(|current| current.identity == identity && current.offset <= len)
        else {
            self.0 = Some(Cursor::at_end(&mut file, identity, len)?);
            return Ok(true);
        };
        if current.mark == u64::MAX {
            current.mark = len;
        }
        if current.offset < len {
            file.seek(SeekFrom::Start(current.offset))?;
            let mut chunk = [0; 64 * 1024];
            let limit = (len - current.offset).min(chunk.len() as u64) as usize;
            let read = file.read(&mut chunk[..limit])?;
            current.consume(&chunk[..read], &mut on_line);
        }
        Ok(false)
    }
}
