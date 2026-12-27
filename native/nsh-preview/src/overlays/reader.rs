//! The bundled reader runs on its own JS runtime, without the UI's host channel.
use crate::price_hotkey::{GameWindow, is_poe2_path, process_elevated};
use rquickjs::{ArrayBuffer, Context, Ctx, Function, Object, Runtime};
use serde_json::Value;
use std::{
    fs,
    io::{self, Read},
    path::Path,
    ptr,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::{
        Diagnostics::Debug::ReadProcessMemory,
        ProcessStatus::K32EnumProcessModules,
        Threading::{
            OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ, QueryFullProcessImageNameW,
        },
    },
};

const SCRIPT: &str = include_str!(concat!(env!("OUT_DIR"), "/radar.js"));

fn access_failure(error: io::Error, stage: &'static str, game_pid: Option<u32>) -> &'static str {
    if error.kind() != io::ErrorKind::PermissionDenied {
        return stage;
    }
    match process_elevated(std::process::id()) {
        Some(true) => "process-blocked",
        Some(false) if game_pid.and_then(process_elevated) == Some(true) => "game-elevated",
        _ => "process-denied",
    }
}

struct Process(HANDLE);
impl Drop for Process {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}
impl Process {
    fn bytes<'js>(
        &self,
        ctx: Ctx<'js>,
        address: f64,
        size: usize,
    ) -> rquickjs::Result<Option<ArrayBuffer<'js>>> {
        if !(65536.0..140737488355328.0).contains(&address)
            || address.fract() != 0.0
            || !(1..=20_000_000).contains(&size)
        {
            return Ok(None);
        }
        let mut data = vec![0u8; size];
        let mut read = 0;
        if unsafe {
            ReadProcessMemory(
                self.0,
                address as usize as _,
                data.as_mut_ptr().cast(),
                size,
                &mut read,
            )
        } == 0
            || read != size
        {
            return Ok(None);
        }
        ArrayBuffer::new(ctx, data).map(Some)
    }
}

pub struct Reader {
    pub pid: u32,
    context: Context,
    runtime: Runtime,
    rules: Option<std::sync::mpsc::Receiver<(String, String)>>,
}
impl Reader {
    pub fn open(game: &GameWindow, _root: &Path) -> Result<Self, &'static str> {
        let process = Process(unsafe {
            OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, game.pid)
        });
        if process.0.is_null() {
            return Err(access_failure(
                io::Error::last_os_error(),
                "process-access",
                Some(game.pid),
            ));
        }
        let mut name = vec![0; 32768];
        let mut len = name.len() as u32;
        let mut module = ptr::null_mut();
        let mut needed = 0;
        let size = size_of_val(&module) as u32;
        if unsafe { QueryFullProcessImageNameW(process.0, 0, name.as_mut_ptr(), &mut len) } == 0 {
            return Err(access_failure(
                io::Error::last_os_error(),
                "game-path",
                None,
            ));
        }
        if unsafe { K32EnumProcessModules(process.0, &mut module, size, &mut needed) } == 0 {
            return Err(access_failure(
                io::Error::last_os_error(),
                "game-module",
                None,
            ));
        }
        if needed < size || module.is_null() {
            return Err("game-module");
        }
        let exe = String::from_utf16(&name[..len as usize]).map_err(|_| "game-version")?;
        if !is_poe2_path(Path::new(&exe)) {
            return Err("game-version");
        }
        let mut image = Vec::new();
        fs::File::open(exe)
            .and_then(|file| file.take(256 * 1024 * 1024).read_to_end(&mut image))
            .map_err(|error| access_failure(error, "game-file", None))?;
        Self::init(game.pid, process, module as usize, image)
    }
    fn init(pid: u32, process: Process, base: usize, image: Vec<u8>) -> Result<Self, &'static str> {
        let runtime = Runtime::new().map_err(|_| "game-read")?;
        runtime.set_memory_limit(512 * 1024 * 1024);
        let context = Context::full(&runtime).map_err(|_| "game-read")?;
        let offset = context
            .with(|ctx| -> rquickjs::Result<u32> {
                let globals = ctx.globals();
                globals.set(
                    "logWarning",
                    Function::new(ctx.clone(), |msg: String| log::warn!("{msg}"))?,
                )?;
                globals.set("moduleBase", base as f64)?;
                globals.set(
                    "readGameBytes",
                    Function::new(ctx.clone(), move |ctx, address, size| {
                        process.bytes(ctx, address, size)
                    })?,
                )?;
                ctx.eval::<(), _>(SCRIPT)?;
                let radar: Object = globals.get("radar")?;
                let locate: Function = radar.get("locate")?;
                let offset: u32 = locate.call((ArrayBuffer::new(ctx.clone(), image)?,))?;
                globals.set("gameSlot", (base + offset as usize) as f64)?;
                Ok(offset)
            })
            .map_err(|_| "game-read")?;
        if offset == 0 {
            return Err("game-version");
        }
        runtime.run_gc();
        Ok(Self {
            pid,
            context,
            runtime,
            rules: None,
        })
    }
    pub fn enable_radar(&mut self, root: &Path) -> Result<(), &'static str> {
        self.enable_radar_with(|| super::rules::load(root.join("game-overlays")))
    }

    fn enable_radar_with(
        &mut self,
        load: impl FnOnce() -> std::sync::mpsc::Receiver<(String, String)>,
    ) -> Result<(), &'static str> {
        if self.rules.is_some() {
            return Ok(());
        }
        self.context
            .with(|ctx| -> rquickjs::Result<()> {
                let radar: Object = ctx.globals().get("radar")?;
                let enable: Function = radar.get("enableRadar")?;
                enable.call(())
            })
            .map_err(|_| "game-read")?;
        self.rules = Some(load());
        Ok(())
    }

    pub fn resources(&self) -> Result<Value, &'static str> {
        let data: String = self
            .context
            .with(|ctx| -> rquickjs::Result<String> {
                let radar: Object = ctx.globals().get("radar")?;
                let sample: Function = radar.get("resources")?;
                sample.call(())
            })
            .map_err(|_| "game-read")?;
        serde_json::from_str(&data).map_err(|_| "game-read")
    }

    pub fn frame(&self, width: i32, height: i32, settings: &str) -> Result<Value, &'static str> {
        let data: String = self
            .context
            .with(|ctx| -> rquickjs::Result<String> {
                let radar: Object = ctx.globals().get("radar")?;
                for (source, contents) in self.rules.iter().flat_map(|rules| rules.try_iter()) {
                    let supply: Function = radar.get("supplyRules")?;
                    supply.call::<_, ()>((source, contents))?;
                }
                let sample: Function = radar.get("sample")?;
                sample.call((width, height, settings))
            })
            .map_err(|_| "game-read")?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(7)
            && self
                .runtime
                .execute_pending_job()
                .map_err(|_| "game-read")?
        {}
        serde_json::from_str(&data).map_err(|_| "game-read")
    }
}

#[cfg(test)]
fn client_image() -> Vec<u8> {
    let mut image = vec![0u8; 256];
    image[..2].copy_from_slice(b"MZ");
    image[60] = 64;
    image[64..66].copy_from_slice(b"PE");
    image[70] = 1;
    image[88..93].copy_from_slice(b".text");
    image[100] = 32;
    image[104] = 128;
    image[108] = 128;
    let signature = &mut image[128..159];
    signature[..3].copy_from_slice(&[0x48, 0x39, 0x2d]);
    signature[7..9].copy_from_slice(&[0x0f, 0x85]);
    signature[13] = 0xb9;
    signature[18] = 0xe8;
    signature[23..].copy_from_slice(&[0x48, 0x8b, 0xf8, 0x48, 0x89, 0x44, 0x24, 0x50]);
    image
}

#[test]
fn isolated_reader_rejects_incompatible_client_and_handles_missing_frames() {
    let init = |data| Reader::init(1, Process(ptr::null_mut()), 0, data);
    let mut image = client_image();
    let reader = init(image.clone()).unwrap();
    let frame = reader.frame(800, 600, "{}").unwrap();
    assert_eq!(frame["status"], "game-read");
    assert_eq!(frame["log"][0]["event"], "started");
    assert!(reader.frame(800, 600, "{}").unwrap()["log"].is_null());
    assert_eq!(frame["mapVisible"], false);
    image.copy_within(128..159, 160);
    assert_eq!(init(image).err(), Some("game-version"));
    let mut missing = client_image();
    missing[128..159].fill(0);
    assert_eq!(init(missing).err(), Some("game-version"));
}

#[test]
fn isolated_reader_detects_tab_map_across_client_layouts() {
    let reader = Reader::init(1, Process(ptr::null_mut()), 0, client_image()).unwrap();
    reader.context.with(|ctx| {
        ctx.eval::<(), _>(include_str!("../../tests/radar-map.js"))
            .unwrap();
    });
    for (setup, visible) in [
        ("mockMap('current')", true),
        ("mockMap('taiwan')", true),
        ("mockMap('legacy')", true),
        ("mockMap('current', { worldOpen: true })", false),
        ("mockMap('current', { parentHidden: true })", false),
        ("mockMap('current', { canvasHidden: true })", false),
        (
            "mockMap('current', { canvasHidden: true, miniZoom: 1 })",
            true,
        ),
        (
            "mockMap('taiwan', { canvasHidden: true, miniZoom: 1 })",
            true,
        ),
        (
            "mockMap('legacy', { canvasHidden: true, miniZoom: 1 })",
            true,
        ),
        (
            "mockMap('current', { canvasHidden: true, miniZoom: NaN })",
            false,
        ),
        (
            "mockMap('current', { canvasHidden: true, miniZoom: 1, worldOpen: true })",
            false,
        ),
        ("mockMap('current', { brokenWorld: true })", false),
        ("mockMap('current', { zoom: NaN })", false),
        ("mockMap('current', { zoom: 4.1 })", false),
        ("mockMap('current', { zoom: 0 })", false),
    ] {
        reader.context.with(|ctx| ctx.eval::<(), _>(setup).unwrap());
        let frame = reader.frame(800, 600, "{}").unwrap();
        assert_eq!(frame["status"], "connected", "{setup}");
        assert_eq!(frame["mapVisible"], visible, "{setup}");
    }
}

#[test]
fn access_failures_distinguish_permission_errors_without_writing_logs() {
    let data = tempfile::tempdir().unwrap();
    let game = GameWindow {
        hwnd: ptr::null_mut(),
        pid: 0,
    };
    assert_eq!(
        Reader::open(&game, data.path()).err(),
        Some("process-access")
    );
    assert!(!data.path().join("logs").exists());
    assert_eq!(
        access_failure(io::ErrorKind::NotFound.into(), "game-file", None),
        "game-file"
    );
    let denied = access_failure(io::Error::from_raw_os_error(5), "process-access", Some(0));
    assert!(matches!(denied, "process-denied" | "process-blocked"));
}

#[test]
fn isolated_reader_reads_resources_without_radar_rules() {
    let reader = Reader::init(1, Process(ptr::null_mut()), 0, client_image()).unwrap();
    assert!(reader.rules.is_none());
    reader.context.with(|ctx| {
        ctx.eval::<(), _>(include_str!("../../tests/radar-resources.js"))
            .unwrap();
        ctx.eval::<(), _>("mockResources() ").unwrap();
    });
    let snapshot = reader.resources().unwrap();
    assert_eq!(snapshot["life"]["current"], 875);
    assert_eq!(snapshot["life"]["maximum"], 1000);
    assert_eq!(snapshot["life"]["percent"], 88);
    assert_eq!(snapshot["mana"]["current"], 350);
    assert_eq!(snapshot["mana"]["maximum"], 700);
    assert_eq!(snapshot["mana"]["percent"], 50);
    assert!(snapshot["updatedAt"].as_u64().is_some());
    assert!(reader.rules.is_none());

    reader.context.with(|ctx| {
        ctx.eval::<(), _>("mockResources({life:0})").unwrap();
    });
    let empty_life = reader.resources().unwrap();
    assert_eq!(empty_life["life"]["current"], 0);
    assert_eq!(empty_life["life"]["percent"], 0);
    assert_eq!(empty_life["mana"], snapshot["mana"]);

    for options in [
        "{missingPlayer:true}",
        "{wrongState:true}",
        "{emptyComponents:true}",
        "{wrongOwner:true}",
        "{unreadableMana:true}",
        "{maximumLife:0}",
        "{reservedFlat:-1}",
        "{reservedPercent:-1}",
        "{reservedPercent:10001}",
        "{reservedFlat:1000}",
    ] {
        reader.context.with(|ctx| {
            ctx.eval::<(), _>(format!("mockResources({options})"))
                .unwrap();
        });
        assert!(reader.resources().unwrap().is_null(), "{options}");
        assert!(reader.rules.is_none());
    }

    reader.context.with(|ctx| {
        ctx.eval::<(), _>("mockResources() ").unwrap();
    });
    reader.frame(800, 600, "{}").unwrap();
    assert_eq!(reader.resources().unwrap()["life"]["current"], 875);
    assert!(reader.rules.is_none());
}

#[test]
fn radar_rule_loading_is_lazy_and_idempotent() {
    let mut reader = Reader::init(1, Process(ptr::null_mut()), 0, client_image()).unwrap();
    let calls = std::cell::Cell::new(0);
    assert!(reader.rules.is_none());
    assert!(reader.resources().unwrap().is_null());
    assert_eq!(calls.get(), 0);
    for _ in 0..2 {
        reader
            .enable_radar_with(|| {
                calls.set(calls.get() + 1);
                std::sync::mpsc::channel().1
            })
            .unwrap();
    }
    assert_eq!(calls.get(), 1);
    assert!(reader.rules.is_some());
}
