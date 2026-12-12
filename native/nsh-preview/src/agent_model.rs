use crate::required_string;
use nsh_engine::HostChannel;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
};
use url::{Host, Url};

const MAX_REQUEST: usize = 524_288;
const MAX_RESPONSE: usize = 262_144;

struct Request {
    url: Url,
    key: Option<String>,
    body: String,
}

pub(crate) fn connection(args: &Value) -> Result<(Url, &str), &'static str> {
    let base_url = required_string(args, "baseUrl", 2048).map_err(|_| "request-rejected")?;
    let model = required_string(args, "model", 256).map_err(|_| "request-rejected")?;
    let mut url = Url::parse(base_url).map_err(|_| "request-rejected")?;
    if !(url.scheme() == "https" || (url.scheme() == "http" && is_loopback(&url)))
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || model.chars().any(char::is_control)
        || base_url.chars().any(char::is_whitespace)
        || model.trim().is_empty()
    {
        return Err("request-rejected");
    }
    let path = url.path().trim_end_matches('/');
    let path = if path.ends_with("/chat/completions") {
        path.to_owned()
    } else {
        format!("{path}/chat/completions")
    };
    url.set_path(&path);
    Ok((url, model))
}

pub(crate) fn endpoint_base(endpoint: &Url) -> &str {
    endpoint
        .as_str()
        .strip_suffix("/chat/completions")
        .expect("validated completion endpoint")
}

pub(crate) fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 2048 && key.bytes().all(|b| (b'!'..=b'~').contains(&b))
}

pub(crate) fn explicit_key(args: &Value) -> Result<Option<&str>, &'static str> {
    match &args["apiKey"] {
        Value::Null => Ok(None),
        Value::String(key) if valid_key(key) => Ok(Some(key)),
        _ => Err("request-rejected"),
    }
}

impl Request {
    fn parse(
        args: &Value,
        saved_key: impl FnOnce(&Url) -> Result<Option<String>, &'static str>,
    ) -> Result<Self, &'static str> {
        let (url, model) = connection(args)?;
        let key = match explicit_key(args)? {
            Some(key) => Some(key.to_owned()),
            None if args["useSavedKey"] == true => saved_key(&url)?,
            None => None,
        };
        let mut request = args["request"]
            .as_object()
            .cloned()
            .ok_or("request-rejected")?;
        if !request.get("messages").is_some_and(Value::is_array) {
            return Err("request-rejected");
        }
        request.retain(|key, _| matches!(key.as_str(), "messages" | "tools" | "tool_choice"));
        request.insert("model".into(), json!(model));
        request.insert("stream".into(), json!(true));
        let body = serde_json::to_string(&request).map_err(|_| "request-rejected")?;
        if body.len() > MAX_REQUEST {
            return Err("request-rejected");
        }
        Ok(Self { url, key, body })
    }

    fn start(&self) -> std::io::Result<Child> {
        #[cfg(windows)]
        let executable = std::path::PathBuf::from(
            std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into()),
        )
        .join("System32/curl.exe");
        #[cfg(target_os = "macos")]
        let executable = "/usr/bin/curl";
        let mut command = Command::new(executable);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        command.args([
            "--disable",
            "--silent",
            "--no-buffer",
            "--include",
            "--suppress-connect-headers",
            "--globoff",
            "--proto",
            if self.url.scheme() == "https" {
                "=https"
            } else {
                "=http"
            },
            "--max-redirs",
            "0",
            "--connect-timeout",
            "8",
            "--max-time",
            "60",
            "--header",
            "Content-Type: application/json",
            "--header",
            "Accept: text/event-stream",
        ]);
        if is_loopback(&self.url) {
            command.args(["--noproxy", "*"]);
        }
        // Never place the bearer key or conversation in the command line, environment or a file.
        command
            .args(["--url", self.url.as_str(), "--config", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
    }

    fn write(&self, mut stdin: impl Write) -> std::io::Result<()> {
        fn quote(text: &str) -> String {
            text.replace('\\', "\\\\").replace('"', "\\\"")
        }
        if let Some(key) = &self.key {
            writeln!(stdin, r#"header = "Authorization: Bearer {}""#, quote(key))?;
        }
        writeln!(stdin, r#"data-binary = "{}""#, quote(&self.body))
    }
}

fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(Host::Ipv4(host)) => host.is_loopback(),
        Some(Host::Ipv6(host)) => host.is_loopback(),
        _ => false,
    }
}

#[derive(Default)]
struct Task {
    cancelled: bool,
    child: Option<Child>,
}

type Active = Arc<Mutex<Option<(u64, Arc<Mutex<Task>>)>>>;

pub fn register(host: &HostChannel, store: crate::agent_model_settings::Store) {
    let active = Active::default();
    let cancel = active.clone();
    host.handle("agent.model.cancel", move |call| {
        let id = call.data()["id"].as_u64();
        let Ok(mut active) = cancel.lock() else {
            call.reject("Model state unavailable");
            return;
        };
        if active
            .as_ref()
            .is_some_and(|(active_id, _)| Some(*active_id) == id)
        {
            let (_, task) = active.take().expect("matched request ID");
            let Ok(mut task) = task.lock() else {
                call.reject("Model state unavailable");
                return;
            };
            task.cancelled = true;
            if let Some(child) = &mut task.child {
                let _ = child.kill();
            }
        }
        call.resolve(Value::Null);
    });
    let events = host.clone();
    host.handle("agent.model.stream", move |call| {
        let Some(id) = call.data()["id"].as_u64() else {
            call.resolve(json!({"error":"request-rejected"}));
            return;
        };
        let request = match Request::parse(call.data(), |url| store.key_for(url)) {
            Ok(request) => request,
            Err(error) => {
                call.resolve(json!({"error":error}));
                return;
            }
        };
        let Ok(mut pending) = active.lock() else {
            call.resolve(json!({"error":"service-error"}));
            return;
        };
        if pending.is_some() {
            call.resolve(json!({"error":"service-error"}));
            return;
        }
        let task = Arc::new(Mutex::new(Task::default()));
        *pending = Some((id, task.clone()));
        drop(pending);
        let active = active.clone();
        let events = events.clone();
        thread::spawn(move || {
            let reply = stream(&request, id, &task, &events);
            if let Ok(mut pending) = active.lock() {
                if pending.as_ref().is_some_and(|(current, _)| *current == id) {
                    *pending = None;
                }
            }
            call.resolve(reply.unwrap_or_else(|error| json!({"error":error})));
        });
    });
}

fn stream(
    request: &Request,
    id: u64,
    task: &Mutex<Task>,
    events: &HostChannel,
) -> Result<Value, &'static str> {
    let mut state = task.lock().map_err(|_| "service-error")?;
    if state.cancelled {
        return Err("cancelled");
    }
    let mut child = request.start().map_err(|_| "network")?;
    let output = child.stdout.take().expect("piped curl stdout");
    let input = child.stdin.take().expect("piped curl stdin");
    state.child = Some(child);
    drop(state);
    let result = request.write(input).map_err(|_| "network").and_then(|_| {
        let mut reader = BufReader::new(output.take((MAX_RESPONSE + 1) as u64));
        read_stream(&mut reader, |frame| {
            let _ = events.send("agent.model.frame", json!({"id":id,"frame":frame}));
        })
    });
    let mut state = task.lock().map_err(|_| "service-error")?;
    let mut child = state.child.take().expect("active curl process");
    let cancelled = state.cancelled;
    drop(state);
    let completed = child.try_wait().ok().flatten();
    if completed.is_none() {
        let _ = child.kill();
        let _ = child.wait();
    }
    if cancelled {
        return Err("cancelled");
    }
    match (result, completed.and_then(|status| status.code())) {
        (Err("network" | "incomplete-stream"), Some(28)) => Err("timeout"),
        (Err("incomplete-stream"), Some(5 | 6 | 7 | 35 | 51 | 60)) => Err("network"),
        (Err("incomplete-stream"), _) => Err("service-error"),
        (result, _) => result,
    }
}

fn read_stream(
    reader: &mut impl BufRead,
    mut publish: impl FnMut(&Value),
) -> Result<Value, &'static str> {
    fn read(reader: &mut impl BufRead, line: &mut String) -> Result<(), &'static str> {
        line.clear();
        if reader.read_line(line).map_err(|_| "service-error")? == 0 {
            return Err("incomplete-stream");
        }
        Ok(())
    }
    let mut line = String::new();
    loop {
        read(reader, &mut line)?;
        let status = line
            .split_ascii_whitespace()
            .nth(1)
            .and_then(|code| code.parse::<u16>().ok())
            .ok_or("service-error")?;
        loop {
            read(reader, &mut line)?;
            if line.trim_end_matches(['\r', '\n']).is_empty() {
                break;
            }
        }
        match status {
            100..=199 => continue,
            200 => break,
            401 | 403 => return Err("auth"),
            404 => return Err("endpoint-not-found"),
            429 => return Err("rate-limit"),
            400 | 422 => return Err("request-rejected"),
            _ => return Err("service-error"),
        }
    }
    let mut frames = Vec::new();
    let mut payload = String::new();
    loop {
        read(reader, &mut line)?;
        let line = line.trim_end_matches(['\r', '\n']);
        if let Some(data) = line.strip_prefix("data:") {
            if !payload.is_empty() {
                payload.push('\n');
            }
            payload.push_str(data.strip_prefix(' ').unwrap_or(data));
        } else if line.is_empty() && !payload.is_empty() {
            if payload == "[DONE]" {
                return Ok(json!({"frames":frames}));
            }
            let event: Value = serde_json::from_str(&payload).map_err(|_| "service-error")?;
            if event.get("error").is_some() || !event["choices"].is_array() || frames.len() >= 4096
            {
                return Err("service-error");
            }
            publish(&event);
            frames.push(event);
            payload.clear();
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
pub(crate) fn fixture_request(
    args: &Value,
    store: &crate::agent_model_settings::Store,
) -> Result<Value, &'static str> {
    let request = Request::parse(args, |endpoint| store.key_for(endpoint))?;
    stream(
        &request,
        1,
        &Mutex::new(Task::default()),
        &HostChannel::new(),
    )
}
