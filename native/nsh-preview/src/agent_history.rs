//! Bounded local transcript of completed replies. Credentials and drafts never enter this file.
use crate::{bind, library};
use nsh_engine::HostChannel;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::OpenOptions,
    path::{Path, PathBuf},
    sync::Arc,
};

const MAX_HISTORY_BYTES: u64 = 64_000_000;
const MAX_TURNS: usize = 40; // Same per-session limit as Electron.
const MAX_SESSIONS: usize = 64;
const FILENAME: &str = "agent-history.v1.json";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct History {
    schema_version: u8,
    next_session_id: u64,
    active_session_id: u64,
    sessions: Vec<Session>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Session {
    id: u64,
    turns: Vec<Turn>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Turn {
    question: String,
    text: String,
    model_scope: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    build: Option<Build>,
    metrics: Vec<Metric>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Build {
    name: String,
    revision: u64,
    fingerprint: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Metric {
    metric: String,
    value: f64,
}

impl Turn {
    fn validate(&self) -> Result<(), String> {
        fn digest(value: &str) -> bool {
            value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
        }
        if self.question.trim().is_empty()
            || self.question.len() > 8_000
            || self.text.trim().is_empty()
            || self.text.len() > 9_600
            || !digest(&self.model_scope)
            || self.metrics.len() > 72
            || self.metrics.iter().any(|metric| {
                metric.metric.is_empty() || metric.metric.len() > 80 || !metric.value.is_finite()
            })
            || self
                .build
                .as_ref()
                .is_some_and(|build| build.name.len() > 1_400 || !digest(&build.fingerprint))
        {
            return Err("Invalid assistant history turn".into());
        }
        Ok(())
    }
}

impl Default for History {
    fn default() -> Self {
        Self {
            schema_version: 1,
            next_session_id: 2,
            active_session_id: 1,
            sessions: vec![Session {
                id: 1,
                turns: vec![],
            }],
        }
    }
}

impl History {
    fn active(&mut self, expected: u64) -> Result<&mut Session, String> {
        if self.active_session_id != expected {
            return Err("Assistant session changed".into());
        }
        self.sessions
            .iter_mut()
            .find(|session| session.id == expected)
            .ok_or_else(|| "Unknown assistant session".into())
    }

    fn create(&mut self) -> Result<(), String> {
        if self.sessions.len() >= MAX_SESSIONS {
            return Err("Assistant conversation limit reached".into());
        }
        let id = self.next_session_id;
        self.next_session_id = id.checked_add(1).ok_or("Assistant session ID overflow")?;
        self.sessions.push(Session { id, turns: vec![] });
        self.active_session_id = id;
        Ok(())
    }

    fn view(&self) -> Result<Value, String> {
        let active = self
            .sessions
            .iter()
            .find(|session| session.id == self.active_session_id)
            .ok_or("Unknown assistant session")?;
        let sessions: Vec<_> = self
            .sessions
            .iter()
            .rev()
            .map(|session| {
                let title = session.turns.first().map_or_else(String::new, |turn| {
                    turn.question
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                        .chars()
                        .take(72)
                        .collect()
                });
                json!({ "id":session.id, "title": title })
            })
            .collect();
        Ok(json!({ "sessionId":self.active_session_id, "sessions":sessions, "turns":active.turns }))
    }
}

struct Store(PathBuf);

impl Store {
    fn read(&self) -> Result<History, String> {
        let path = self.0.join(FILENAME);
        if !path.try_exists().map_err(|error| error.to_string())? {
            return Ok(History::default());
        }
        let history: History = serde_json::from_str(&library::read_text(&path, MAX_HISTORY_BYTES)?)
            .map_err(|_| "Invalid assistant history file")?;
        if history.schema_version != 1
            || history.sessions.len() > MAX_SESSIONS
            || history.sessions.iter().any(|session| {
                session.turns.len() > MAX_TURNS || session.id >= history.next_session_id
            })
            || !history
                .sessions
                .iter()
                .any(|session| session.id == history.active_session_id)
        {
            return Err("Invalid assistant history file".into());
        }
        for session in &history.sessions {
            for turn in &session.turns {
                turn.validate()?;
            }
        }
        Ok(history)
    }

    fn change(
        &self,
        edit: impl FnOnce(&mut History) -> Result<(), String>,
    ) -> Result<Value, String> {
        // Lock a stable sibling, since the transcript itself is atomically replaced.
        std::fs::create_dir_all(&self.0).map_err(|error| error.to_string())?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.0.join("agent-history.lock"))
            .map_err(|error| error.to_string())?;
        lock.lock().map_err(|error| error.to_string())?;
        let mut history = self.read()?;
        edit(&mut history)?;
        let bytes = serde_json::to_vec(&history).map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_HISTORY_BYTES {
            return Err("Assistant history exceeds the supported size".into());
        }
        library::write_atomic(&self.0.join(FILENAME), &bytes).map_err(|error| error.to_string())?;
        history.view()
    }
}

pub fn register(host: &HostChannel, root: &Path) {
    let store = Arc::new(Store(root.to_owned()));
    let reader = store.clone();
    bind(host, "agent.history.read", move |_| reader.read()?.view());
    bind(host, "agent.history.change", move |args| {
        let expected = args["sessionId"]
            .as_u64()
            .ok_or("Invalid assistant session")?;
        store.change(move |history| {
            let session = history.active(expected)?;
            match args["action"].as_str() {
                Some("append") => {
                    let turn: Turn = serde_json::from_value(args["turn"].clone())
                        .map_err(|_| "Invalid assistant history turn")?;
                    turn.validate()?;
                    if session.turns.len() == MAX_TURNS {
                        session.turns.remove(0);
                    }
                    session.turns.push(turn);
                }
                Some("new") => {
                    if !session.turns.is_empty() {
                        history.create()?;
                    }
                }
                Some("switch") => {
                    let id = args["targetId"]
                        .as_u64()
                        .filter(|id| history.sessions.iter().any(|session| session.id == *id))
                        .ok_or("Unknown assistant session")?;
                    history.active_session_id = id;
                }
                Some("clear") => {
                    history.sessions.retain(|session| session.id != expected);
                    history.create()?;
                }
                _ => return Err("Unknown assistant history action".into()),
            }
            Ok(())
        })
    });
}
