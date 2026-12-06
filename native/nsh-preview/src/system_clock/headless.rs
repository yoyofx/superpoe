use super::*;
use nsh_core::{ApproxTextEngine, MountBatch, access::Capabilities};
use nsh_engine::{Bundle, Engine, EngineConfig, MountSink};
use std::{process::Command, sync::mpsc, time::Duration};

struct NoWindows;

impl MountSink for NoWindows {
    fn submit(&self, _: MountBatch) {}
}

const PROBE: &str = r#"
import { host } from 'nsh';
let count = 0;
async function tick() {
    try {
        const beforeMs = Date.now();
        const { text, nextTickMs } = await host.call('clock.read');
        const afterMs = Date.now();
        host.post('fixture.clockSample', { beforeMs, afterMs, text, nextTickMs });
        if (++count < 4) setTimeout(tick, nextTickMs);
    } catch (error) {
        host.post('fixture.clockSample', { error: String(error) });
    }
}
void tick();
"#;

fn system_offset() -> (String, i64) {
    #[cfg(target_os = "macos")]
    let output = Command::new("/bin/date").arg("+%z").output().unwrap();
    #[cfg(windows)]
    let output = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-Date -Format zzz",
        ])
        .output()
        .unwrap();
    assert!(output.status.success());
    let offset = String::from_utf8(output.stdout)
        .unwrap()
        .trim()
        .replace(':', "");
    assert_eq!(offset.len(), 5);
    let sign = match offset.as_bytes()[0] {
        b'+' => 1,
        b'-' => -1,
        _ => panic!("unexpected system time zone offset: {offset}"),
    };
    let hours = offset[1..3].parse::<i64>().unwrap();
    let minutes = offset[3..5].parse::<i64>().unwrap();
    (offset, sign * (hours * 3600 + minutes * 60))
}

fn local_text(timestamp_sec: i64, offset_sec: i64) -> String {
    let seconds = (timestamp_sec + offset_sec).rem_euclid(86_400);
    format!(
        "{:02}:{:02}:{:02}",
        seconds / 3600,
        (seconds / 60) % 60,
        seconds % 60
    )
}

#[test]
fn reads_local_time_and_refreshes_on_second_boundaries() {
    let (offset, offset_sec) = system_offset();
    #[cfg(target_os = "macos")]
    if std::env::var("TZ").is_ok_and(|zone| zone == "Asia/Kathmandu") {
        assert_eq!(offset, "+0545");
    }
    // The existing Win32 API can report a value from the previous system-clock tick.
    let precision_ms = if cfg!(windows) { 20 } else { 1 };
    let host = HostChannel::new();
    register(&host);
    let (sender, receiver) = mpsc::channel();
    host.handle("fixture.clockSample", move |mut call| {
        let _ = sender.send(call.take_data());
    });
    let mut bundle = Bundle::source(PROBE.to_owned());
    bundle.policy.declared = Some(
        Capabilities::from_json(&json!({ "host": [COMMAND, "fixture.clockSample"] })).unwrap(),
    );
    let mut config = EngineConfig::new(bundle);
    config.host = host;
    let _engine = Engine::start(config, || ApproxTextEngine, NoWindows).unwrap();

    let mut samples = Vec::new();
    let mut epoch_seconds = Vec::new();
    for _ in 0..4 {
        let value = receiver
            .recv_timeout(Duration::from_secs(8))
            .expect("no clock tick");
        let text = value["text"]
            .as_str()
            .unwrap_or_else(|| panic!("missing clock text: {value}"));
        let wait = value["nextTickMs"].as_i64().unwrap();
        let before = value["beforeMs"].as_i64().unwrap();
        let after = value["afterMs"].as_i64().unwrap();
        assert!((1..=1000).contains(&wait), "invalid refresh delay: {value}");
        // Text and delay must describe the same instant in the measured host-call interval.
        let second = (((before - precision_ms) / 1000)..=((after + precision_ms) / 1000))
            .find(|&second| {
                let sampled_ms = second * 1000 + 1000 - wait;
                (before - precision_ms..=after + precision_ms).contains(&sampled_ms)
                    && local_text(second, offset_sec) == text
            })
            .unwrap_or_else(|| {
                panic!(
                    "clock disagrees with local offset {offset} and the host-call interval: {value}"
                )
            });
        epoch_seconds.push(second);
        samples.push(value);
    }
    assert!(
        epoch_seconds.windows(2).all(|pair| pair[1] == pair[0] + 1),
        "expected four consecutive wall-clock seconds: {samples:?}"
    );
    let evidence = json!({ "architecture": std::env::consts::ARCH, "appKit": "not exercised",
        "mode": "clock.read through NSH HostChannel and headless setTimeout",
        "configuredTimeZone": std::env::var("TZ").ok(), "systemOffset": offset,
        "samples": samples, "epochSeconds": epoch_seconds, "matchesSystemLocalTime": true,
        "delayMatchesNextSecond": true, "consecutiveSeconds": true });
    if let Some(path) = std::env::var_os("SUPERPOE_SYSTEM_CLOCK_EVIDENCE") {
        std::fs::write(
            path,
            format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
        )
        .unwrap();
    }
    let displayed: Vec<_> = samples
        .iter()
        .map(|value| value["text"].as_str().unwrap())
        .collect();
    println!(
        "PASS system clock: local offset {offset}, consecutive seconds {}, nextTickMs matches each boundary",
        displayed.join(" → ")
    );
}
