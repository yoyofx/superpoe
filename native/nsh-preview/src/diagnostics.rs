//! Export recent host outcomes without accepting request, response or log text.
use crate::{bind, library};
use nsh_engine::HostChannel;
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_EVENTS: usize = 256;
const OPERATIONS: &[&str] = &[
    "agent.model.saveSettings",
    "backup.export",
    "backup.restore",
    "build.calculate",
    "build.export",
    "build.open",
    "build.pick",
    "build.save",
    "campaignHistory.import",
    "currencyMarket.read",
    "previewUpdate.check",
    "previewUpdate.changeChannel",
    "previewUpdate.install",
    "previewUpdate.testDownload",
    "report.image",
    "settings.change",
    "storyGuide.import",
];

static EVENTS: Mutex<VecDeque<Event>> = Mutex::new(VecDeque::new());

#[derive(Clone, Copy)]
pub struct Operation(&'static str);

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    time_ms: u64,
    operation: &'static str,
    ok: bool,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

impl Operation {
    pub fn lookup(name: &str) -> Option<Self> {
        OPERATIONS.iter().copied().find(|&op| op == name).map(Self)
    }

    pub fn finished(self, ok: bool) {
        let Ok(mut events) = EVENTS.lock() else {
            return;
        };
        if events.len() >= MAX_EVENTS {
            events.pop_front();
        }
        events.push_back(Event {
            time_ms: now_ms(),
            operation: self.0,
            ok,
        });
    }
}

pub(crate) fn snapshot() -> Result<Vec<u8>, String> {
    let events = EVENTS
        .lock()
        .map_err(|_| "Diagnostics are unavailable")?
        .clone();
    serde_json::to_vec_pretty(&json!({
        "format": "superpoe-nsh-diagnostic-v1",
        "exportedAtMs": now_ms(),
        "environment": {
            "appVersion": env!("CARGO_PKG_VERSION"),
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "debug": cfg!(debug_assertions),
        },
        "events": events,
    }))
    .map_err(|_| "Could not prepare diagnostics".into())
}

pub fn register(host: &HostChannel, dialog: Arc<Mutex<()>>) {
    Operation("app.started").finished(true);
    bind(host, "diagnostics.export", move |_| {
        let _lock = dialog.lock().map_err(|_| "File dialog is unavailable")?;
        let Some(path) = rfd::FileDialog::new()
            .add_filter("JSON diagnostics", &["json"])
            .set_file_name("SuperPoE2-NSH-diagnostics.json")
            .save_file()
        else {
            return Ok(Value::Bool(false));
        };
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        {
            return Err("Save diagnostics with the .json extension".into());
        }
        library::write_atomic(&path, &snapshot()?).map_err(|_| "Could not write diagnostics")?;
        Ok(Value::Bool(true))
    });
}
