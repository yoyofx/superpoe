use super::{export, tests::verify_rgb_png};
use crate::headless_preview_test::{Page, isolated_host, preview_config};
use nsh_core::{EventKind, EventPayload};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    time::Duration,
};

#[test]
#[ignore = "exports report evidence to SUPERPOE_ATTRIBUTE_GAINS_REPORT_EVIDENCE"]
fn saves_full_attribute_gains_from_filtered_page() {
    let app = Path::new(env!("CARGO_MANIFEST_DIR"));
    let output =
        PathBuf::from(std::env::var_os("SUPERPOE_ATTRIBUTE_GAINS_REPORT_EVIDENCE").unwrap());
    let fixture_path = app.join("fixtures/damage-report-stormweaver.spoe");
    let fixture = fs::read_to_string(&fixture_path).unwrap();
    let expected: Value = serde_json::from_str(include_str!(
        "../../fixtures/attribute-gains-report-reference.json"
    ))
    .unwrap();
    assert_eq!(
        format!(
            "{:x}",
            Sha256::digest(fixture.replace("\r\n", "\n").as_bytes())
        ),
        expected["fixtureSha256"]
    );

    let isolated = tempfile::tempdir_in(&output).unwrap();
    let (host, capabilities, _timer) = isolated_host(isolated.path());
    let fixture_text = fixture.clone();
    host.handle("build.pick", move |call| call.resolve(json!(fixture_text)));
    host.handle("settings.read", |call| {
        call.resolve(json!({
            "language": "en", "defaultRealm": "global", "confirmUnsavedExit": true,
        }))
    });
    let (saved, received) = mpsc::channel();
    let sequence = AtomicUsize::new(0);
    let dialog = Mutex::new(());
    let paths = [
        isolated.path().join("unfiltered"),
        output.join("attribute-gains-report"),
    ];
    let destinations = paths.clone();
    crate::bind(&host, "report.image", move |args| {
        let next = sequence.fetch_add(1, Ordering::Relaxed);
        let path = destinations
            .get(next)
            .ok_or("Unexpected attribute export")?;
        let result = export(args.clone(), &dialog, |_| Some(path.clone()))?;
        saved.send(args).map_err(|error| error.to_string())?;
        Ok(result)
    });
    let mut page = Page::start(preview_config(host, capabilities));
    page.press("Open .spoe…");
    page.press("Analysis");
    page.press("Attribute gains");
    page.wait_for("completed attribute probes", |nodes| {
        nodes
            .enabled("Filter attributes")
            .and(nodes.enabled("Save report PNG"))
    });
    let no_results = "No matching calculated results.";
    let sections = &expected["report"]["sections"];
    for text in [
        sections[1]["rows"][0].as_str().unwrap(),
        sections[2]["rows"][0].as_str().unwrap(),
        "EFFECTIVE · 13 DPS skills",
    ] {
        assert_eq!(page.mounted.count_text(text), 1, "missing baseline: {text}");
    }
    assert_eq!(page.mounted.count_text(no_results), 0);
    page.press("Save report PNG");
    let unfiltered = received
        .recv_timeout(Duration::from_secs(30))
        .expect("no unfiltered export");
    assert_eq!(unfiltered["copy"], false);
    assert_eq!(unfiltered["report"], expected["report"]);

    let filter = page.wait_for("attribute filter", |nodes| {
        nodes.enabled("Filter attributes")
    });
    let query = "no-probe-matches-ci";
    page.control.dispatch_event(
        filter,
        EventKind::ChangeText,
        EventPayload::Text {
            text: query.into(),
            count: 1,
        },
    );
    page.wait_for("both tables filtered to zero visible matches", |nodes| {
        (nodes.count_text(no_results) == 2).then_some(())
    });
    page.press("Save report PNG");
    let filtered = received
        .recv_timeout(Duration::from_secs(30))
        .expect("no filtered export");
    assert_eq!(filtered, unfiltered);
    let png = fs::read(paths[1].with_extension("png")).unwrap();
    assert!(
        png == fs::read(paths[0].with_extension("png")).unwrap(),
        "filter changed PNG bytes"
    );
    let info = verify_rgb_png(&png);
    assert_eq!(fs::read_to_string(&fixture_path).unwrap(), fixture);
    assert!(!isolated.path().join("build-library.v1.json").exists());

    let report = &filtered["report"];
    let mut rows = vec![
        report["title"].as_str().unwrap(),
        report["subtitle"].as_str().unwrap(),
    ];
    let mut checks = vec![
        json!({"row": 0, "text": rows[0]}),
        json!({"row": 1, "text": rows[1]}),
    ];
    for section in report["sections"].as_array().unwrap() {
        let title = section["title"].as_str().unwrap();
        checks.push(json!({"row": rows.len(), "text": title}));
        rows.push(title);
        for row in section["rows"].as_array().unwrap() {
            let text = row.as_str().unwrap();
            let skill = title == "Included DPS skills" && text.ends_with(" DPS");
            let key_value = [
                "Actual DPS total:",
                "EHP:",
                "Increased damage ·",
                "Maximum life ·",
                "Maximum chaos resistance ·",
            ]
            .iter()
            .any(|prefix| text.starts_with(prefix));
            if skill || key_value {
                checks.push(json!({"row": rows.len(), "text": text}));
            }
            rows.push(text);
        }
    }
    assert_eq!(rows.len(), 61);
    assert_eq!(checks.len(), 23);
    let evidence = json!({
        "os": std::env::consts::OS, "architecture": std::env::consts::ARCH,
        "fixtureSha256": expected["fixtureSha256"], "xmlSha256": expected["xmlSha256"],
        "windowsReferenceMatched": true, "report": report,
        "filter": {"query": query, "tablesWithoutMatches": 2, "reportPayloadUnchanged": true, "pngByteIdentical": true},
        "fixtureAndLibraryUnchanged": true,
        "png": {"width": info.width, "height": info.height, "bytes": png.len(), "sha256": format!("{:x}", Sha256::digest(&png))},
        "rowCount": rows.len(), "allowWrappedRows": true, "checks": checks,
    });
    fs::write(
        output.join("attribute-gains-report-reference.json"),
        format!("{}\n", serde_json::to_string_pretty(&evidence).unwrap()),
    )
    .unwrap();
    println!(
        "PASS attribute gains: real NSH screen filter empties both tables; unchanged PNG with 13 included skills, 23 attack and 17 defense probes ({}x{})",
        info.width, info.height
    );
}
