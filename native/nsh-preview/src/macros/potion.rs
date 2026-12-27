use super::{Device, Input, library};
use crate::overlays::ResourceSample;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::mpsc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Resource {
    threshold_percent: u8,
    binding: Option<Input>,
    cooldown_ms: u64,
    #[serde(skip)]
    latched: bool,
    #[serde(skip)]
    last: Option<(Instant, u64)>,
}

impl Resource {
    fn new(threshold_percent: u8, code: &str, label: &str) -> Self {
        Self {
            threshold_percent,
            binding: Some(Input {
                device: Device::Controller,
                code: code.into(),
                label: label.into(),
            }),
            cooldown_ms: 1000,
            latched: false,
            last: None,
        }
    }

    fn validate(&self) -> Result<(), String> {
        if !(1..=100).contains(&self.threshold_percent)
            || !(500..=10000).contains(&self.cooldown_ms)
            || self
                .binding
                .as_ref()
                .is_some_and(|b| !b.valid() || b.label.trim().is_empty())
        {
            return Err("自动喝药配置无效".into());
        }
        Ok(())
    }

    fn due(&mut self, percent: u64, now: Instant) -> Option<&Input> {
        if percent > self.threshold_percent.into() {
            self.latched = false;
            return None;
        }
        if self.latched
            || self.last.is_some_and(|(then, _)| {
                now.saturating_duration_since(then) < Duration::from_millis(self.cooldown_ms)
            })
        {
            return None;
        }
        self.binding.as_ref()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Key {
    Life,
    Mana,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum Command {
    GetState,
    SetEnabled { value: bool },
    UpdateResource { resource: Key, value: Resource },
}

#[derive(Serialize, Deserialize, Clone)]
struct Config {
    life: Resource,
    mana: Resource,
}

pub(super) struct Potions {
    path: PathBuf,
    config: Config,
    samples: Option<mpsc::Receiver<ResourceSample>>,
    status: &'static str,
    message: String,
    snapshot: Value,
}

impl Potions {
    pub fn open(root: &Path) -> Result<Self, String> {
        let path = root.join("macros/auto-potion.v1.json");
        let config = if path.try_exists().map_err(|e| e.to_string())? {
            serde_json::from_str::<Config>(&library::read_text(&path, 8192)?)
                .map_err(|_| "自动喝药配置无法读取，已保留原文件")?
        } else {
            Config {
                life: Resource::new(60, "dpad:left", "十字键左"),
                mana: Resource::new(35, "dpad:right", "十字键右"),
            }
        };
        config.life.validate()?;
        config.mana.validate()?;
        Ok(Self {
            path,
            config,
            samples: None,
            status: "disabled",
            message: "自动喝药已关闭".into(),
            snapshot: Value::Null,
        })
    }

    pub fn enabled(&self) -> bool {
        self.samples.is_some()
    }

    pub fn state(&self) -> Value {
        let mut config = json!(self.config);
        config["enabled"] = json!(self.enabled());
        let mut last = json!({});
        for (key, value) in [("life", &self.config.life), ("mana", &self.config.mana)] {
            if let Some((_, time)) = value.last {
                last[key] = json!(time);
            }
        }
        json!({"config":config, "status":self.status, "message":self.message, "snapshot":self.snapshot, "lastTriggered":last})
    }

    pub fn command(
        &mut self,
        data: Value,
        control: &impl Fn(Option<mpsc::SyncSender<ResourceSample>>) -> Result<(), String>,
    ) -> Result<Value, String> {
        let cmd: Command = serde_json::from_value(data).map_err(|_| "自动喝药命令无效")?;
        match cmd {
            Command::GetState => (),
            Command::SetEnabled { value } if value != self.enabled() => {
                if value {
                    // A fresh channel prevents a late read from a previous session from firing.
                    let (tx, rx) = mpsc::sync_channel(2);
                    control(Some(tx))?;
                    self.samples = Some(rx);
                    self.wait("waiting-game");
                } else {
                    self.samples = None;
                    self.wait("disabled");
                    control(None)?;
                }
                for resource in [&mut self.config.life, &mut self.config.mana] {
                    resource.last = None;
                    resource.latched = false;
                }
            }
            Command::SetEnabled { .. } => (),
            Command::UpdateResource {
                resource,
                mut value,
            } => {
                value.validate()?;
                let mut next = self.config.clone();
                let current = match resource {
                    Key::Life => &mut next.life,
                    Key::Mana => &mut next.mana,
                };
                value.last = current.last;
                *current = value;
                library::write_atomic(
                    &self.path,
                    &serde_json::to_vec(&next).map_err(|e| e.to_string())?,
                )
                .map_err(|e| e.to_string())?;
                self.config = next;
            }
        }
        Ok(self.state())
    }

    fn wait(&mut self, reason: &'static str) {
        self.snapshot = Value::Null;
        let (status, message) = match reason {
            "disabled" => (reason, "自动喝药已关闭"),
            "waiting-game" => (reason, "等待游戏进程"),
            "connecting" => (reason, "正在连接游戏内存"),
            "game-version" => (reason, "当前游戏版本暂不支持资源读取"),
            "waiting-player" => (reason, "等待角色进入有效区域"),
            _ => ("process-access", "无法读取游戏进程"),
        };
        self.status = status;
        self.message = message.into();
    }

    pub fn poll(&mut self, mut send: impl FnMut(u32, &Input) -> Result<bool, String>) -> bool {
        let Some(rx) = &self.samples else {
            return false;
        };
        let mut sample = match rx.try_recv() {
            Ok(sample) => sample,
            Err(mpsc::TryRecvError::Empty) => return false,
            Err(mpsc::TryRecvError::Disconnected) => {
                self.samples = None;
                self.wait("disabled");
                self.message = "资源读取服务已停止".into();
                return true;
            }
        };
        while let Ok(next) = rx.try_recv() {
            sample = next;
        }
        let snapshot = match sample.result {
            Err(reason) => {
                self.wait(reason);
                return true;
            }
            Ok(snapshot) => snapshot,
        };
        if sample.at.elapsed() > Duration::from_millis(200)
            || ["life", "mana"].iter().any(|key| {
                let value = &snapshot[*key];
                value["maximum"].as_u64().unwrap_or(0) == 0
                    || value["current"].as_u64().is_none()
                    || value["percent"].as_u64().is_none_or(|v| v > 100)
            })
        {
            self.wait("waiting-player");
            return true;
        }
        self.snapshot = snapshot;
        self.status = "connected";
        if self.snapshot["life"]["current"] == 0 {
            self.message = "生命值为零，暂停触发".into();
            return true;
        }
        let Some(pid) = sample.foreground_pid else {
            self.message = "资源读取正常，游戏不在前台时暂停触发".into();
            return true;
        };
        self.message = "资源读取正常".into();
        let now = Instant::now();
        for (key, resource) in [
            ("life", &mut self.config.life),
            ("mana", &mut self.config.mana),
        ] {
            let Some(input) = resource.due(self.snapshot[key]["percent"].as_u64().unwrap(), now)
            else {
                continue;
            };
            match send(pid, input) {
                Ok(true) => {
                    resource.latched = true;
                    resource.last = Some((
                        now,
                        SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_millis() as u64,
                    ));
                }
                Ok(false) => (),
                Err(message) => self.message = message,
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(life: u64, mana: u64) -> ResourceSample {
        ResourceSample {
            at: Instant::now(),
            foreground_pid: Some(42),
            result: Ok(json!({
                "life":{"current":life, "maximum":100, "percent":life},
                "mana":{"current":mana, "maximum":100, "percent":mana},
                "updatedAt":1
            })),
        }
    }

    #[test]
    fn fires_once_at_threshold_and_requires_both_recovery_and_cooldown() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = Potions::open(dir.path()).unwrap();
        let (tx, rx) = mpsc::sync_channel(2);
        p.samples = Some(rx);
        let poll = |p: &mut Potions, life, mana| {
            tx.send(sample(life, mana)).unwrap();
            let mut output = Vec::new();
            assert!(p.poll(|pid, key| {
                assert_eq!(pid, 42);
                output.push(key.code.clone());
                Ok(true)
            }));
            output
        };
        assert_eq!(poll(&mut p, 60, 36), ["dpad:left"]);
        assert_eq!(poll(&mut p, 55, 35), ["dpad:right"]);
        assert!(poll(&mut p, 61, 35).is_empty());
        assert!(poll(&mut p, 60, 35).is_empty());
        for r in [&mut p.config.life, &mut p.config.mana] {
            r.last.as_mut().unwrap().0 -= Duration::from_secs(1);
        }
        assert_eq!(poll(&mut p, 60, 35), ["dpad:left"]);
        assert!(poll(&mut p, 60, 36).is_empty());
        assert_eq!(poll(&mut p, 60, 35), ["dpad:right"]);
    }

    #[test]
    fn ignores_invalid_background_and_stale_samples_and_drops_old_session() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = Potions::open(dir.path()).unwrap();
        let (tx, rx) = mpsc::channel();
        let control = |sink| {
            tx.send(sink).unwrap();
            Ok(())
        };
        let enable = |value: bool| json!({"action":"setEnabled","value":value});
        p.command(enable(true), &control).unwrap();
        let sender = rx.recv().unwrap().unwrap();
        for sample in [
            ResourceSample {
                foreground_pid: None,
                ..sample(5, 5)
            },
            ResourceSample {
                at: Instant::now() - Duration::from_secs(1),
                ..sample(5, 5)
            },
            ResourceSample {
                result: Err("game-version"),
                ..sample(5, 5)
            },
            ResourceSample {
                result: Ok(Value::Null),
                ..sample(5, 5)
            },
        ] {
            sender.send(sample).unwrap();
            assert!(p.poll(|_, _| panic!("invalid reading")));
        }
        assert!(p.snapshot.is_null());
        sender.send(sample(0, 10)).unwrap();
        assert!(p.poll(|_, _| panic!("zero life must suppress both outputs")));
        assert_eq!(p.status, "connected");
        assert_eq!(p.snapshot["life"]["current"], 0);
        assert_eq!(p.snapshot["mana"]["current"], 10);
        sender.send(sample(5, 5)).unwrap();
        assert!(p.poll(|_, _| Err("disconnected".into())));
        assert_eq!(p.state()["lastTriggered"], json!({}));
        sender.send(sample(5, 5)).unwrap();
        p.command(enable(false), &control).unwrap();
        assert!(rx.recv().unwrap().is_none());
        assert_eq!(p.state()["status"], "disabled");
        p.command(enable(true), &control).unwrap();
        assert!(sender.send(sample(5, 5)).is_err());
        assert!(!p.poll(|_, _| panic!("expired session")));
        drop(rx.recv().unwrap().unwrap());
        assert!(p.poll(|_, _| panic!("disconnected reader")));
        assert!(!p.enabled());
        assert!(p.snapshot.is_null());
    }

    #[test]
    fn persists_only_valid_preferences_without_reenabling() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = Potions::open(dir.path()).unwrap();
        let update = |code: &str, threshold: i32| {
            json!({"action":"updateResource","resource":"life",
            "value":{"thresholdPercent":threshold, "cooldownMs":500, "binding":{"device":"keyboard","code":code,"label":"1"}}})
        };
        let control = |_| Ok(());
        p.command(json!({"action":"setEnabled", "value":true}), &control)
            .unwrap();
        p.command(update("vk:49", 80), &control).unwrap();
        assert!(p.command(update("vk:1", 50), &control).is_err());
        assert!(p.command(update("vk:49", 101), &control).is_err());
        assert!(
            p.command(json!({"action":"setEnabled", "value":1}), &control)
                .is_err()
        );
        let saved = std::fs::read_to_string(&p.path).unwrap();
        assert!(!saved.contains("enabled"));
        let state = Potions::open(dir.path()).unwrap().state();
        assert_eq!(state["config"]["enabled"], false);
        assert_eq!(state["config"]["life"]["thresholdPercent"], 80);
        assert_eq!(state["config"]["life"]["binding"]["code"], "vk:49");
        std::fs::write(&p.path, "invalid").unwrap();
        assert!(Potions::open(dir.path()).is_err());
        assert_eq!(std::fs::read_to_string(&p.path).unwrap(), "invalid");
    }
}
