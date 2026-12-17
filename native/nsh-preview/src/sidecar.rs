use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::Duration,
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use serde_json::{Value, json};

const RESPONSE_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_PROBE_JOBS: usize = 16;

pub fn calculation_payload(args: &Value, xml: &str) -> Result<Value, String> {
    let mut payload = json!({"xml": xml, "includeConfig": args["characterOnly"] != true});
    for key in ["characterOnly", "calcMode"] {
        if let Some(value) = args.get(key) {
            if (key == "characterOnly" && !value.is_boolean())
                || (key == "calcMode" && !valid_mode(value))
            {
                return Err(format!("Invalid calculation {key}"));
            }
            payload[key] = value.clone();
        }
    }
    if let Some(group) = args.get("skillGroupId") {
        let valid = group.as_str().is_some_and(valid_skill_group_id);
        if !valid || args["characterOnly"] == true {
            return Err("Invalid calculation skillGroupId".into());
        }
        payload["skillGroupId"] = group.clone();
    }
    for key in [
        "activeSkillIndex",
        "skillPartIndex",
        "statSetIndex",
        "minionSkillIndex",
        "minionStatSetIndex",
        "actor",
    ] {
        if let Some(value) = args.get(key) {
            let parent = if key == "activeSkillIndex" {
                "skillGroupId"
            } else {
                "activeSkillIndex"
            };
            let valid = if key == "actor" {
                matches!(value.as_str(), Some("auto" | "player" | "minion"))
            } else {
                value
                    .as_u64()
                    .is_some_and(|index| (1..=u32::MAX as u64).contains(&index))
            };
            if !valid || args.get(parent).is_none() {
                return Err(format!("Invalid calculation {key}"));
            }
            payload[key] = value.clone();
        }
    }
    Ok(payload)
}

fn valid_skill_group_id(value: &str) -> bool {
    fn positive_integer(value: &str) -> bool {
        !value.is_empty()
            && value.bytes().all(|byte| byte.is_ascii_digit())
            && value.parse::<u32>().is_ok_and(|index| index > 0)
    }
    if positive_integer(value) {
        return true;
    }
    let parts: Vec<_> = value.split(':').collect();
    match parts.as_slice() {
        ["xml", set, index] => positive_integer(set) && positive_integer(index),
        ["gen", hash, ordinal] => {
            hash.len() == 16
                && hash
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
                && positive_integer(ordinal)
        }
        _ => false,
    }
}

fn valid_mode(value: &Value) -> bool {
    matches!(
        value.as_str(),
        Some("UNBUFFED" | "BUFFED" | "COMBAT" | "EFFECTIVE")
    )
}

#[cfg(test)]
#[test]
fn accepts_only_canonical_skill_group_identifiers() {
    for id in ["1", "xml:1:3", "gen:001122aabbccddee:2"] {
        let payload = calculation_payload(&json!({"skillGroupId": id}), "<build/>").unwrap();
        assert_eq!(payload["skillGroupId"], id);
    }
    for id in [
        "",
        "0",
        "-1",
        "xml:0:1",
        "xml:1:0",
        "xml:1:2:3",
        "gen:abc:1",
        "gen:001122aabbccddee:0",
        "1\n",
    ] {
        assert!(
            calculation_payload(&json!({"skillGroupId": id}), "<build/>").is_err(),
            "{id}"
        );
    }
    assert!(
        calculation_payload(
            &json!({"skillGroupId":"xml:1:1","characterOnly":true}),
            "<build/>"
        )
        .is_err()
    );
}

pub fn probe_payload(args: &Value, xml: &str) -> Result<Value, String> {
    let jobs = args["jobs"]
        .as_array()
        .filter(|jobs| (1..=MAX_PROBE_JOBS).contains(&jobs.len()))
        .ok_or("Invalid attribute probe batch size")?;
    for job in jobs {
        let overrides = job["configOverrides"].as_object();
        if !job.as_object().is_some_and(|fields| {
            fields.keys().all(|key| {
                matches!(
                    key.as_str(),
                    "id" | "characterOnly" | "calcMode" | "includeAllDps" | "configOverrides"
                )
            })
        }) || !job["id"]
            .as_str()
            .is_some_and(|id| !id.is_empty() && id.len() <= 128)
            || !job["characterOnly"].is_boolean()
            || !job["includeAllDps"].is_boolean()
            || job.get("calcMode").is_some_and(|value| !valid_mode(value))
            || !overrides.is_some_and(|overrides| {
                overrides.len() == 1
                    && overrides
                        .get("customMods")
                        .and_then(Value::as_str)
                        .is_some_and(|mods| !mods.trim().is_empty() && mods.len() <= 1_000_000)
            })
        {
            return Err("Invalid attribute probe job".into());
        }
    }
    Ok(json!({"xml": xml, "jobs": jobs}))
}

pub struct Sidecar {
    child: Child,
    stdin: ChildStdin,
    replies: Receiver<Result<String, String>>,
    next_id: u64,
}

impl Sidecar {
    pub fn start(repo: &Path) -> Result<Self, String> {
        let bundle = repo.join("public/pob-lua");
        #[cfg(windows)]
        let executable = "native/bin/win32-x64/luajit.exe";
        #[cfg(target_os = "macos")]
        let executable = "native/bin/darwin-arm64/luajit";
        let mut command = Command::new(repo.join(executable));
        #[cfg(windows)]
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        let mut child = command
            .arg(repo.join("native/pob-lua-runner.lua"))
            .arg(&bundle)
            .arg(repo.join("public/superpoe-lua"))
            .current_dir(&bundle)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Could not start LuaJIT: {error}"))?;
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let (sender, replies) = mpsc::sync_channel(1);
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                if sender
                    .send(line.map_err(|error| error.to_string()))
                    .is_err()
                {
                    break;
                }
            }
        });
        let runtime = Self {
            child,
            stdin,
            replies,
            next_id: 1,
        };
        let ready = runtime.receive()?;
        if ready["type"] != "ready" || ready["protocolVersion"] != 1 {
            return Err("Incompatible LuaJIT sidecar protocol".into());
        }
        Ok(runtime)
    }

    fn receive(&self) -> Result<Value, String> {
        let line = self
            .replies
            .recv_timeout(RESPONSE_TIMEOUT)
            .map_err(|error| match error {
                mpsc::RecvTimeoutError::Timeout => "LuaJIT response timed out",
                mpsc::RecvTimeoutError::Disconnected => "LuaJIT exited before replying",
            })??;
        serde_json::from_str(&line).map_err(|error| format!("Invalid LuaJIT response: {error}"))
    }

    // The outer error invalidates the transport. A calculation error returned
    // by the runner leaves the same process available for the next build.
    pub fn calculate(&mut self, payload: Value) -> Result<Result<Value, String>, String> {
        self.execute("calculate", payload)
            .map(|result| result.map(|reply| reply["data"].clone()))
    }

    #[cfg(feature = "market")]
    pub fn generate_trade_query(
        &mut self,
        payload: Value,
    ) -> Result<Result<Value, String>, String> {
        self.execute("generateTradeQuery", payload)
    }

    pub fn attribute_probe_batch(
        &mut self,
        payload: Value,
    ) -> Result<Result<Value, String>, String> {
        self.execute("calculateAttributeProbeBatch", payload)
    }

    pub fn inspect_equipment(&mut self, payload: Value) -> Result<Result<Value, String>, String> {
        self.execute("inspectEquipment", payload)
            .map(|result| result.map(|mut reply| reply["results"].take()))
    }

    pub fn normalize_item(&mut self, raw: &str) -> Result<Result<Value, String>, String> {
        self.execute("normalizeItem", json!({"raw": raw}))
    }

    #[cfg(feature = "market")]
    pub fn market_rune_lines(&mut self, raw: &str) -> Result<Option<Value>, String> {
        let reply = self.exchange(
            "getMarketPobData",
            json!({
                "statHashes": [], "optionIds": [], "socketedItemRaw": raw
            }),
        )?;
        Ok((reply["success"] == true).then(|| reply["data"]["runeLines"].clone()))
    }

    #[cfg(feature = "market")]
    pub fn normalize_item_for_review(
        &mut self,
        raw: &str,
    ) -> Result<Result<Value, String>, String> {
        self.execute(
            "normalizeItem",
            json!({"raw": raw, "includeVariantStatus": true}),
        )
    }

    #[cfg(feature = "tree")]
    pub fn jewel_radius(&mut self, xml: &str) -> Result<Result<Value, String>, String> {
        self.execute("inspectJewelRadius", json!({"xml": xml}))
    }

    pub fn compare_equipment(&mut self, payload: Value) -> Result<Result<Value, String>, String> {
        let mut reply = self.exchange("compareEquipment", payload)?;
        if reply["success"] != true {
            return Ok(Err(reply["error"]
                .as_str()
                .unwrap_or("PoB equipment comparison failed")
                .to_owned()));
        }
        let mut data = reply["data"].take();
        // Lua uses the serialized snapshot as its internal cache key for this entry point.
        if let Some(data) = data.as_object_mut() {
            data.remove("contextKey");
        }
        Ok(Ok(data))
    }

    fn execute(
        &mut self,
        operation: &str,
        payload: Value,
    ) -> Result<Result<Value, String>, String> {
        let reply = self.exchange(operation, payload)?;
        let data = &reply["data"];
        if reply["success"] != true || data["success"] != true {
            return Ok(Err(reply["error"]
                .as_str()
                .or_else(|| data["error"].as_str())
                .unwrap_or("PoB calculation failed")
                .to_owned()));
        }
        Ok(Ok(data.clone()))
    }

    fn exchange(&mut self, operation: &str, payload: Value) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        let request = json!({"id": id, "type": operation, "payload": payload});
        writeln!(self.stdin, "{request}").map_err(|error| error.to_string())?;
        let reply = self.receive()?;
        if reply["id"] != id {
            return Err("LuaJIT reply ID did not match the request".into());
        }
        Ok(reply)
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
