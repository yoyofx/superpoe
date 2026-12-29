mod gamepad;
mod keyboard;
mod potion;
#[cfg(test)]
mod tests;

use crate::{library, price_hotkey};
use nsh_engine::{HostCall, HostChannel};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::mpsc,
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

const MAX_FILE: u64 = 8 * 1024 * 1024;
const POLL: Duration = Duration::from_millis(16);

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Device {
    Keyboard,
    Controller,
}

#[derive(Clone, Serialize, Deserialize)]
struct Input {
    device: Device,
    code: String,
    label: String,
}

impl Input {
    fn valid(&self) -> bool {
        !self.label.is_empty()
            && self.label.chars().count() <= 96
            && match self.device {
                Device::Keyboard => keyboard::parse(&self.code).is_some(),
                Device::Controller => gamepad::valid_button(&self.code),
            }
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Click {
    #[serde(flatten)]
    input: Input,
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    id: String,
    action: Click,
    wait_after_ms: u64,
}

#[derive(Clone, Serialize, Deserialize)]
struct Execution {
    mode: String,
    count: u32,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Definition {
    id: String,
    name: String,
    enabled: bool,
    input_mode: Device,
    trigger: Option<Input>,
    execution: Execution,
    steps: Vec<Step>,
}

fn valid_id(id: &str) -> bool {
    !id.trim().is_empty() && id.chars().count() <= 128
}

impl Definition {
    fn ready(&self, controller: bool) -> bool {
        self.enabled
            && !self.steps.is_empty()
            && (controller
                || (self.input_mode == Device::Keyboard
                    && self
                        .steps
                        .iter()
                        .all(|step| step.action.input.device == Device::Keyboard)))
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    version: u8,
    global_enabled: bool,
    game_only: bool,
    macros: Vec<Definition>,
}

impl Config {
    fn load(path: &Path) -> Result<Self, String> {
        if !path.try_exists().map_err(|e| e.to_string())? {
            return Ok(Self {
                version: 1,
                global_enabled: false,
                game_only: true,
                macros: Vec::new(),
            });
        }
        let mut config: Self = serde_json::from_str(&library::read_text(path, MAX_FILE)?)
            .map_err(|_| "按键精灵配置无法读取，已保留原文件")?;
        config.validate()?;
        config.global_enabled = false;
        Ok(config)
    }

    fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("Unsupported macro file version".into());
        }
        let mut ids = HashSet::new();
        let mut names = HashSet::new();
        for item in &self.macros {
            if !names.insert(item.name.trim()) {
                return Err("已经存在同名宏".into());
            }
            let mut steps = HashSet::new();
            if !valid_id(&item.id)
                || !ids.insert(&item.id)
                || !valid_id(&item.name)
                || item
                    .trigger
                    .as_ref()
                    .is_some_and(|input| !input.valid() || input.device != item.input_mode)
                || !matches!(item.execution.mode.as_str(), "count" | "continuous")
                || !(1..=10_000).contains(&item.execution.count)
                || item.steps.len() > 500
                || item.steps.iter().any(|s| {
                    !valid_id(&s.id)
                        || !steps.insert(&s.id)
                        || s.action.kind != "click"
                        || !s.action.input.valid()
                        || s.wait_after_ms > 60_000
                })
            {
                return Err("Invalid macro definition".into());
            }
        }
        Ok(())
    }

    fn write(&mut self, path: &Path, next: Self) -> Result<(), String> {
        next.validate()?;
        let bytes = serde_json::to_vec(&next).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_FILE {
            return Err("Macro file is too large".into());
        }
        library::write_atomic(path, &bytes).map_err(|e| e.to_string())?;
        *self = next;
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Recording {
    mode: Device,
    macro_id: String,
    #[serde(skip_serializing)]
    trigger_code: Option<String>,
    #[serde(skip_deserializing)]
    steps: Vec<Step>,
}

#[derive(Deserialize)]
#[serde(tag = "action", content = "value", rename_all = "camelCase")]
enum Command {
    GetState,
    SetGlobalEnabled(bool),
    ToggleGlobalEnabled,
    SetGameOnly(bool),
    Save(Definition),
    Delete(String),
    CaptureTrigger(Device),
    CancelCapture,
    StartRecording(Recording),
    StopRecording,
    Start(String),
    Stop(String),
    StopAll,
    SetVirtualGamepadEnabled(bool),
    ReconnectVirtualGamepad,
    Leave,
}

struct Run {
    id: String,
    step: usize,
    iteration: u32,
    due: Instant,
    held: Option<String>,
}

impl Run {
    fn new(item: &Definition, now: Instant) -> Self {
        Self {
            id: item.id.clone(),
            step: 0,
            iteration: 0,
            due: now,
            held: None,
        }
    }

    fn finish_step(&mut self, step: &Step, now: Instant) {
        self.held = None;
        self.step += 1;
        self.due = now + Duration::from_millis(step.wait_after_ms);
    }

    fn pause(
        &mut self,
        item: &Definition,
        now: Instant,
        release: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        // A controller down already performed the click. Release it now, never replay it.
        if let Some(code) = &self.held {
            release(code)?;
            self.finish_step(&item.steps[self.step], now);
        }
        Ok(())
    }

    fn advance(
        &mut self,
        item: &Definition,
        now: Instant,
        mut output: impl FnMut(&Input, bool) -> Result<(), String>,
    ) -> Result<bool, String> {
        if now < self.due {
            return Ok(true);
        }
        if self.step == item.steps.len() {
            self.iteration += 1;
            if item.execution.mode == "count" && self.iteration >= item.execution.count {
                return Ok(false);
            }
            self.step = 0;
        }
        let step = &item.steps[self.step];
        let input = &step.action.input;
        let down = self.held.is_none();
        output(input, down)?;
        if down && input.device == Device::Controller {
            self.held = Some(input.code.clone());
            self.due = now + Duration::from_millis(50);
        } else {
            self.finish_step(step, now);
        }
        Ok(true)
    }
}

struct Service {
    config: Config,
    path: PathBuf,
    host: HostChannel,
    pad: gamepad::Gamepad,
    keys: keyboard::Watch,
    capture: Option<(Device, Instant)>,
    recording: Option<Recording>,
    last_input: Value,
    runs: Vec<Run>,
    paused_since: Option<Instant>,
    game: Option<price_hotkey::GameWindow>,
    error: Option<String>,
}

impl Service {
    fn open(host: HostChannel, root: &Path, repo: &Path) -> Result<Self, String> {
        let path = root.join("macros/macros.v1.json");
        Ok(Self {
            config: Config::load(&path)?,
            path,
            host,
            pad: gamepad::Gamepad::new(repo),
            keys: keyboard::Watch::default(),
            capture: None,
            recording: None,
            last_input: Value::Null,
            runs: Vec::new(),
            paused_since: None,
            game: None,
            error: None,
        })
    }

    fn snapshot(&self) -> Value {
        let mut state = json!(self.config);
        state["capture"] = json!(self.capture.map(|(mode, _)| json!({"mode":mode})));
        state["recording"] = json!(self.recording);
        state["lastInput"] = self.last_input.clone();
        state["virtualGamepad"] = self.pad.status();
        state["runningMacroIds"] = json!(self.runs.iter().map(|r| &r.id).collect::<Vec<_>>());
        state["pausedMacroIds"] = if self.paused_since.is_some() {
            state["runningMacroIds"].clone()
        } else {
            json!([])
        };
        state["error"] = json!(self.error);
        state
    }

    fn publish(&self) {
        let _ = self.host.send("macroState", self.snapshot());
    }

    fn listening(&self) -> Option<Device> {
        self.capture
            .map(|(mode, _)| mode)
            .or_else(|| self.recording.as_ref().map(|r| r.mode))
    }

    fn watch(&mut self) {
        let mode = self.listening();
        if mode == Some(Device::Keyboard) {
            self.keys.recording();
        } else {
            let enabled = mode.is_none() && self.config.global_enabled;
            let triggers = self
                .config
                .macros
                .iter()
                .filter(|m| enabled && m.ready(self.pad.connected()))
                .filter_map(|m| keyboard::parse(&m.trigger.as_ref()?.code))
                .collect::<HashSet<_>>();
            self.keys.configure(triggers.into_iter());
        }
    }

    fn finish_capture(&mut self, input: Option<&Input>) {
        if self.capture.take().is_some() {
            let _ = self.host.send("macroTrigger", json!(input));
        }
    }

    fn stop(&mut self, id: Option<&str>) {
        for run in &self.runs {
            if id.is_none_or(|id| id == run.id)
                && self.pad.connected()
                && let Some(code) = &run.held
            {
                if let Err(error) = self.pad.set_button(code, false) {
                    self.error = Some(error);
                }
            }
        }
        self.runs.retain(|run| id.is_some_and(|id| id != run.id));
        self.clear_idle_scope();
    }

    fn clear_idle_scope(&mut self) {
        if self.runs.is_empty() {
            self.game = None;
            self.paused_since = None;
        }
    }

    fn sync_scope(&mut self, now: Instant, foreground: Option<price_hotkey::GameWindow>) -> bool {
        if self.config.game_only
            && let Some(game) = &self.game
        {
            // A different game process must never inherit the old sequence.
            let pid = foreground.as_ref().map_or_else(
                || {
                    let mut pid = 0;
                    unsafe { GetWindowThreadProcessId(game.hwnd, &mut pid) };
                    pid
                },
                |current| current.pid,
            );
            if pid != game.pid {
                self.stop(None);
                return false;
            }
        }
        if self.config.game_only && foreground.is_none() {
            if self.runs.is_empty() || self.paused_since.is_some() {
                return false;
            }
            self.paused_since = Some(now);
            for run in &mut self.runs {
                let item = self.config.macros.iter().find(|m| m.id == run.id).unwrap();
                if let Err(error) = run.pause(item, now, |code| self.pad.set_button(code, false)) {
                    self.error = Some(error);
                    self.stop(None);
                    self.watch();
                    break;
                }
            }
            return false;
        }
        self.game = foreground;
        if let Some(paused) = self.paused_since.take() {
            for run in &mut self.runs {
                run.due = now + run.due.saturating_duration_since(paused);
            }
        }
        true
    }

    fn refresh_scope(&mut self) {
        if self.runs.is_empty() {
            return;
        }
        let foreground = self
            .config
            .game_only
            .then(price_hotkey::foreground_game)
            .flatten();
        if self.config.game_only && foreground.is_none() && self.game.is_none() {
            let mut clients = price_hotkey::game_windows();
            if clients.len() == 1 {
                self.game = clients.pop().map(|(game, _, _)| game);
            }
        }
        self.sync_scope(Instant::now(), foreground);
    }

    fn command(&mut self, cmd: Command) -> Result<Value, String> {
        use Command::*;
        let mut recorded = None;
        let was_enabled = self.config.global_enabled;
        self.error = None;
        match cmd {
            GetState => return Ok(self.snapshot()),
            ToggleGlobalEnabled => return self.command(SetGlobalEnabled(!was_enabled)),
            Start(id) => {
                if !was_enabled {
                    return Err("请先开启按键精灵总开关".into());
                }
                if self.listening().is_some() {
                    return Err("请先结束录制或按键检测".into());
                }
                let item = self
                    .config
                    .macros
                    .iter()
                    .find(|item| item.id == id)
                    .ok_or("找不到按键精灵")?;
                if !item.enabled {
                    return Err("请先启用这个按键精灵".into());
                }
                if item.steps.is_empty() {
                    return Err("请先配置操作步骤".into());
                }
                if !item.ready(self.pad.connected()) {
                    return Err("请先连接虚拟手柄".into());
                }
                if !self.runs.iter().any(|run| run.id == id) {
                    let now = self.paused_since.unwrap_or_else(Instant::now);
                    self.runs.push(Run::new(item, now));
                }
                self.refresh_scope();
                return Ok(self.snapshot());
            }
            Save(_) | Delete(_) | SetGameOnly(_) | SetGlobalEnabled(_) => {
                let mut next = self.config.clone();
                match cmd {
                    Save(mut item) => {
                        item.name = item.name.trim().to_owned();
                        self.stop(Some(&item.id));
                        if let Some(existing) = next.macros.iter_mut().find(|m| m.id == item.id) {
                            *existing = item
                        } else {
                            next.macros.push(item)
                        }
                    }
                    Delete(id) => {
                        self.stop(Some(&id));
                        next.macros.retain(|m| m.id != id);
                    }
                    SetGameOnly(value) => next.game_only = value,
                    SetGlobalEnabled(value) => {
                        if !value {
                            self.stop(None);
                            self.config.global_enabled = false;
                            self.watch();
                        }
                        next.global_enabled = value;
                    }
                    _ => unreachable!(),
                }
                let scope_changed = self.config.game_only != next.game_only;
                self.config.write(&self.path, next)?;
                if scope_changed {
                    self.refresh_scope();
                }
            }
            CaptureTrigger(mode) => {
                self.stop(None);
                self.finish_capture(None);
                self.recording = None;
                self.last_input = Value::Null;
                self.capture = Some((mode, Instant::now() + Duration::from_secs(15)));
            }
            StartRecording(rec) => {
                if !valid_id(&rec.macro_id)
                    || rec.trigger_code.as_ref().is_some_and(|c| c.len() > 96)
                {
                    return Err("Invalid macro recording".into());
                }
                self.stop(None);
                self.finish_capture(None);
                self.last_input = Value::Null;
                self.recording = Some(rec);
            }
            CancelCapture => self.finish_capture(None),
            StopRecording => {
                recorded = Some(self.recording.take().map(|r| r.steps).unwrap_or_default())
            }
            Leave => {
                self.finish_capture(None);
                self.recording = None;
                self.last_input = Value::Null;
            }
            Stop(id) => self.stop(Some(&id)),
            StopAll => self.stop(None),
            SetVirtualGamepadEnabled(false) => {
                self.stop(None);
                self.pad.disconnect();
            }
            SetVirtualGamepadEnabled(true) | ReconnectVirtualGamepad => {
                self.stop(None);
                self.pad.disconnect();
                if let Err(error) = self.pad.connect() {
                    self.error = Some(error)
                }
            }
        }
        self.watch();
        let mut state = self.snapshot();
        if was_enabled != self.config.global_enabled {
            let _ = self.host.send("macroState", state.clone());
        }
        if let Some(steps) = recorded {
            state["steps"] = json!(steps)
        }
        Ok(state)
    }

    fn input(&mut self, input: Input, now: Instant) -> bool {
        if let Some(mode) = self.listening() {
            if mode != input.device {
                return false;
            }
            let timestamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis();
            self.last_input = json!(input);
            self.last_input["timestamp"] = json!(timestamp);
            let _ = self.host.send("macroInput", self.last_input.clone());
            if self.capture.is_some() {
                self.finish_capture(Some(&input));
                self.watch();
            } else if let Some(rec) = &mut self.recording {
                if rec.trigger_code.as_ref() == Some(&input.code) || rec.steps.len() >= 500 {
                    return false;
                }
                rec.steps.push(Step {
                    id: format!("step-{timestamp}-{}", rec.steps.len()),
                    action: Click {
                        input,
                        kind: "click".into(),
                    },
                    wait_after_ms: 500,
                });
            }
            self.publish();
            return false;
        }
        if !self.config.global_enabled || self.paused_since.is_some() {
            return false;
        }
        let mut changed = false;
        for index in 0..self.config.macros.len() {
            let item = &self.config.macros[index];
            if !item.ready(self.pad.connected())
                || item
                    .trigger
                    .as_ref()
                    .is_none_or(|t| t.device != input.device || t.code != input.code)
            {
                continue;
            }
            if self.runs.iter().any(|r| r.id == item.id) {
                if item.execution.mode == "continuous" {
                    self.stop(Some(&item.id.clone()));
                    changed = true;
                }
            } else {
                self.runs.push(Run::new(item, now));
                changed = true;
            }
        }
        changed
    }

    fn send_potion(&mut self, pid: u32, input: &Input) -> Result<bool, String> {
        if self.listening().is_some()
            || price_hotkey::foreground_game().is_none_or(|g| g.pid != pid)
        {
            return Ok(false);
        }
        match input.device {
            Device::Keyboard => {
                self.keys.suppress(&input.code);
                keyboard::tap(&input.code)?;
                Ok(true)
            }
            Device::Controller => self.pad.tap_potion(&input.code),
        }
    }

    fn tick(&mut self) {
        let now = Instant::now();
        let listening = self.listening();
        if listening.is_some()
            && (!keyboard::editor_focused() || self.capture.is_some_and(|(_, end)| now >= end))
        {
            let _ = self.command(Command::Leave);
            self.publish();
            return;
        }
        let before = self.runs.len();
        let was_paused = self.paused_since.is_some();
        let buttons = if self.pad.connected() || listening == Some(Device::Controller) {
            match self.pad.poll() {
                Ok(events) => events,
                Err(error) => {
                    self.stop(None);
                    let _ = self.command(Command::Leave);
                    self.error = Some(error);
                    self.publish();
                    return;
                }
            }
        } else {
            Vec::new()
        };
        let keys = self.keys.poll();
        if listening.is_none()
            && self.config.game_only
            && (!self.runs.is_empty() || !buttons.is_empty() || !keys.is_empty())
            && !self.sync_scope(now, price_hotkey::foreground_game())
        {
            if before != self.runs.len()
                || was_paused != self.paused_since.is_some()
                || self.error.is_some()
            {
                self.publish();
                self.error = None;
            }
            return;
        }
        let mut changed = false;
        for vk in keys {
            changed |= self.input(
                Input {
                    device: Device::Keyboard,
                    code: format!("vk:{vk}"),
                    label: keyboard::label(vk),
                },
                now,
            );
            if self.listening() != listening {
                return;
            }
        }
        for (code, label) in buttons {
            changed |= self.input(
                Input {
                    device: Device::Controller,
                    code: code.into(),
                    label: label.into(),
                },
                now,
            );
            if self.listening() != listening {
                return;
            }
        }
        let connected = self.pad.connected();
        self.runs.retain_mut(|run| {
            let Some(item) = self.config.macros.iter().find(|m| m.id == run.id) else {
                return false;
            };
            match run.advance(item, now, |input, down| match input.device {
                Device::Keyboard => {
                    self.keys.suppress(&input.code);
                    keyboard::tap(&input.code)
                }
                Device::Controller => self.pad.set_button(&input.code, down),
            }) {
                Ok(active) => active,
                Err(error) => {
                    self.error = Some(error);
                    false
                }
            }
        });
        if connected && !self.pad.connected() {
            self.runs.clear();
            self.watch();
        }
        self.clear_idle_scope();
        if changed || before != self.runs.len() || was_paused || self.error.is_some() {
            self.publish();
            self.error = None;
        }
    }
}

pub struct Worker(
    mpsc::Sender<Option<(HostCall, bool)>>,
    Option<thread::JoinHandle<()>>,
);

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.0.send(None);
        if let Some(thread) = self.1.take() {
            let _ = thread.join();
        }
    }
}

pub fn start(
    host: &HostChannel,
    root: &Path,
    repo: &Path,
    control: impl Fn(Option<mpsc::SyncSender<crate::overlays::ResourceSample>>) -> Result<(), String>
    + Send
    + 'static,
) -> Worker {
    let (tx, rx) = mpsc::channel::<Option<(HostCall, bool)>>();
    for (name, potion) in [("macros.command", false), ("autoPotion.command", true)] {
        let sender = tx.clone();
        host.handle(name, move |call| {
            if let Err(mpsc::SendError(Some((call, _)))) = sender.send(Some((call, potion))) {
                call.reject("Macro service unavailable")
            }
        });
    }
    crate::bind(host, "macros.installDriver", install_driver);
    let (host, root, repo) = (host.clone(), root.to_owned(), repo.to_owned());
    let thread = thread::spawn(move || {
        let mut service = match Service::open(host, &root, &repo) {
            Ok(service) => service,
            Err(error) => {
                while let Ok(Some((call, _))) = rx.recv() {
                    call.reject(error.clone())
                }
                return;
            }
        };
        let mut potions = potion::Potions::open(&root);
        loop {
            let active = service.keys.active()
                || potions.as_ref().is_ok_and(|p| p.enabled())
                || service.pad.connected()
                || service.listening().is_some()
                || !service.runs.is_empty();
            let request = if active {
                match rx.recv_timeout(POLL) {
                    Ok(call) => call,
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        service.tick();
                        if let Ok(p) = &mut potions {
                            let connected = service.pad.connected();
                            if p.poll(|pid, input| service.send_potion(pid, input)) {
                                let _ = service.host.send("autoPotionState", p.state());
                            }
                            if connected && !service.pad.connected() {
                                service.stop(None);
                                service.watch();
                                service.publish();
                            }
                        }
                        continue;
                    }
                    Err(_) => break,
                }
            } else {
                rx.recv().ok().flatten()
            };
            let Some((mut call, is_potion)) = request else {
                break;
            };
            if is_potion {
                let result = potions.as_mut().map_err(|e| e.clone()).and_then(|p| {
                    let result = p.command(call.take_data(), &control);
                    if !p.enabled() {
                        service.pad.release_potion()?;
                    }
                    result
                });
                call.reply(result);
                continue;
            }
            let result = serde_json::from_value(call.take_data())
                .map_err(|_| "Invalid macro command".to_owned())
                .and_then(|cmd| service.command(cmd));
            if result.is_err() {
                service.publish()
            }
            call.reply(result);
        }
        service.stop(None);
    });
    Worker(tx, Some(thread))
}

fn install_driver(args: Value) -> Result<Value, String> {
    use std::io::Write;
    if !args.is_null() {
        return Err("Unexpected driver arguments".into());
    }
    let bytes = crate::preview_update::gamepad_driver()?;
    if crate::live_filter_install::digest(&bytes)
        != "89220a7865076b342892f98865f3499fb7c4cfd673159e89d352c360fd014c6a"
    {
        return Err("虚拟手柄驱动校验失败".into());
    }
    let mut file = tempfile::Builder::new()
        .prefix("ViGEmBus-")
        .suffix(".exe")
        .tempfile()
        .map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    let path = file.into_temp_path().keep().map_err(|e| e.to_string())?;
    crate::desktop::open_file(&path)?;
    Ok(json!("已打开 ViGEmBus 安装程序"))
}
