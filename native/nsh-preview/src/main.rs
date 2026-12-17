#![cfg_attr(windows, windows_subsystem = "windows")]

macro_rules! embedded_text {
    ($name:literal) => {
        crate::decode_text(include_bytes!(concat!(env!("OUT_DIR"), "/", $name, ".br")))
    };
}

mod agent_history;
mod agent_knowledge;
mod agent_model;
#[cfg_attr(target_os = "macos", path = "agent_model_keychain.rs")]
mod agent_model_settings;
mod agent_shortcut;
#[cfg(test)]
mod equipment_comparison_test;
#[cfg(test)]
mod headless_preview_test;
#[cfg(all(test, feature = "tree"))]
mod planner_assets_test;
#[cfg(feature = "tree")]
mod planner_install;

mod backup;
mod build_launch;
mod campaign_history;
mod campaign_timer;
mod client_log;
mod currency_market;
#[cfg(all(windows, feature = "market"))]
mod desktop;
mod diagnostics;
mod editor_icons;
#[cfg(feature = "market")]
mod find_better;
#[cfg(all(windows, feature = "market"))]
mod game_clipboard;
#[cfg(windows)]
mod http;
#[cfg(target_os = "macos")]
#[path = "http_macos.rs"]
mod http;
mod library;
#[cfg(feature = "market")]
mod live_batches;
mod live_filter;
mod live_filter_install;
mod live_filter_quotes;
#[cfg(feature = "market")]
mod live_targets;
#[cfg(feature = "market")]
mod local_equipment;
#[cfg(all(test, target_os = "macos"))]
mod macos_file_open_test;
#[cfg(target_os = "macos")]
mod macos_update;
#[cfg(all(target_os = "macos", debug_assertions))]
mod macos_update_smoke;
mod map_timer;
#[cfg(feature = "market")]
mod market_favorites;
#[cfg(feature = "market")]
mod market_filter;
#[cfg(feature = "market")]
mod market_item;
#[cfg(feature = "market")]
mod market_live;
#[cfg(all(target_os = "macos", feature = "market"))]
mod market_macos;
mod market_realm;
#[cfg(feature = "market")]
mod market_search;
#[cfg(feature = "market")]
mod market_sound;
#[cfg(feature = "market")]
mod market_visit;
#[cfg(all(windows, feature = "market"))]
mod market_webview;
mod never_sink;
#[cfg(all(windows, feature = "market"))]
mod overlays;
mod poe_ninja;
mod preferences;
#[cfg(windows)]
mod preview_update;
#[cfg(feature = "market")]
mod price_check;
#[cfg(feature = "market")]
mod price_clipboard;
#[cfg(all(windows, feature = "market"))]
mod price_hotkey;
#[cfg(feature = "market")]
mod price_hotkey_settings;
mod reference_sites;
mod report_image;
mod sidecar;
mod story_guide;
mod system_clock;
#[cfg(feature = "tree")]
mod tree_bridge;
#[cfg(all(target_os = "macos", feature = "tree"))]
mod tree_macos;
#[cfg(all(feature = "tree", any(target_os = "macos", test)))]
mod tree_resources;
#[cfg(all(windows, feature = "tree"))]
mod tree_webview;
mod wegame;

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
};

use nsh_core::{
    access::{Capabilities, OpenUrlGrant, WindowsGrant},
    desktop::{WindowKind, WindowLevel},
};
use nsh_engine::{Bundle, HostChannel};
#[cfg(target_os = "macos")]
use nsh_platform_macos::{AppOptions, AppSource, run_app};
#[cfg(windows)]
use nsh_platform_windows::{AppOptions, AppSource, run_app};
use serde_json::{Value, json};
use sidecar::Sidecar;

const ID: &str = "com.yoyofx.superpoe.nshpreview";
const TITLE: &str = "SuperPoE2 · NSH Preview";

#[cfg(feature = "tree")]
fn tree_resources(resources: &Path) -> PathBuf {
    resources.join("native/nsh-preview/target/tree")
}

#[cfg(feature = "tree")]
fn valid_tree_version(version: &str) -> bool {
    version.len() <= 16
        && version.split_once('_').is_some_and(|(major, minor)| {
            [major, minor]
                .iter()
                .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
        })
}

#[cfg(feature = "tree")]
fn read_tree_data(directory: &Path, args: &Value) -> Result<String, String> {
    let version = required_string(args, "version", 16)?;
    if !valid_tree_version(version) {
        return Err("Invalid passive tree version".into());
    }
    read_tree_asset(directory, &format!("tree-web-{version}.json"), 10_000_000)?
        .ok_or_else(|| format!("Missing passive tree {version}"))
}

#[cfg(feature = "tree")]
fn read_tree_asset(directory: &Path, relative: &str, limit: u64) -> Result<Option<String>, String> {
    if relative.ends_with(".csv") {
        let brotli = directory.join(format!("{relative}.br"));
        if brotli.try_exists().map_err(|e| e.to_string())? {
            let file = std::fs::File::open(brotli).map_err(|e| e.to_string())?;
            let decoder = brotli_decompressor::Decompressor::new(file, 32 * 1024);
            return library::read_limited_text(decoder, limit).map(Some);
        }
    }
    let compressed = directory.join(format!("{relative}.gz"));
    if compressed.try_exists().map_err(|e| e.to_string())? {
        let file = std::fs::File::open(compressed).map_err(|e| e.to_string())?;
        return library::read_limited_text(flate2::read::GzDecoder::new(file), limit).map(Some);
    }
    let resource = directory.join(relative);
    if !resource.try_exists().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    library::read_text(&resource, limit).map(Some)
}

#[cfg(feature = "tree")]
fn read_planner_asset(directory: &Path, args: &Value) -> Result<Value, String> {
    const MAX_ASSET_BYTES: u64 = 8_000_000;
    let path = required_string(args, "path", 256)?;
    let relative = path
        .strip_prefix("/data/")
        .ok_or("Invalid planner asset path")?;
    let allowed = match relative.split('/').collect::<Vec<_>>().as_slice() {
        ["skill-catalog.json" | "poe2db-item-localizations.json"]
        | ["Translate", "translation-files.json"] => true,
        [file] => file
            .strip_prefix("build-planner-passives-")
            .and_then(|name| name.strip_suffix(".json"))
            .is_some_and(valid_tree_version),
        ["Translate", "zh-rCN" | "zh-rTW" | "ko-KR", file] => {
            file.ends_with(".csv")
                && file
                    .chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-'))
        }
        _ => false,
    };
    if !allowed {
        return Err("Invalid planner asset path".into());
    }
    Ok(read_tree_asset(directory, relative, MAX_ASSET_BYTES)?
        .map(Value::String)
        .unwrap_or(Value::Null))
}

fn decode_text(bytes: &[u8]) -> String {
    use std::io::Read;
    let mut text = String::new();
    brotli_decompressor::Decompressor::new(bytes, 32 * 1024)
        .read_to_string(&mut text)
        .expect("invalid embedded NSH text");
    text
}

fn app_source() -> String {
    embedded_text!("app.js")
}

fn resource_root() -> std::io::Result<PathBuf> {
    let exe = std::env::current_exe()?;
    #[cfg(windows)]
    let resources = exe.with_file_name("resources");
    #[cfg(target_os = "macos")]
    let resources = exe
        .parent()
        .and_then(Path::parent)
        .map(|contents| contents.join("Resources"))
        .ok_or_else(|| std::io::Error::other("Missing bundle resource path"))?;
    if resources.try_exists()? {
        return Ok(resources);
    }
    if cfg!(debug_assertions) {
        return Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."));
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::NotFound,
        "Missing packaged NSH preview resources",
    ))
}

struct StderrLogger;

impl log::Log for StderrLogger {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }
    fn log(&self, record: &log::Record) {
        use std::io::Write;
        let _ = writeln!(
            std::io::stderr().lock(),
            "{}: {}",
            record.level(),
            record.args()
        );
    }
    fn flush(&self) {}
}

fn bind(
    host: &HostChannel,
    name: &str,
    handler: impl Fn(Value) -> Result<Value, String> + Send + Sync + 'static,
) {
    let handler = std::sync::Arc::new(handler);
    let operation = diagnostics::Operation::lookup(name);
    host.handle(name, move |call| {
        let handler = handler.clone();
        thread::spawn(move || {
            let result = handler(call.data().clone());
            if let Some(operation) = operation {
                operation.finished(result.is_ok());
            }
            match result {
                Ok(value) => call.resolve(value),
                Err(error) => call.reject(error),
            }
        });
    });
}

fn required_string<'a>(value: &'a Value, key: &str, max: u64) -> Result<&'a str, String> {
    value[key]
        .as_str()
        .filter(|text| !text.is_empty() && text.len() as u64 <= max)
        .ok_or_else(|| format!("Invalid {key}"))
}

fn equipment_comparison_payload(args: &Value) -> Result<(Value, Option<String>), String> {
    let xml = required_string(args, "xml", library::MAX_BUILD_BYTES)?;
    let raw = required_string(args, "raw", 100_000)?;
    let mut payload = json!({"context":{"xml":xml}, "candidate":{"raw":raw,"source":"custom",
        "runeBehavior":"keep","anointBehavior":"keep"}});
    if args.get("slotName").is_some() {
        let slot = required_string(args, "slotName", 200)?;
        if slot.chars().any(char::is_control) {
            return Err("Invalid equipment slot".into());
        }
        payload["sourceSlotName"] = json!(slot);
        payload["slotOnlyTooltips"] = json!(true);
    }
    let Some(_) = args.get("buildItemId") else {
        return Ok((payload, None));
    };
    let id = required_string(args, "buildItemId", 16)?;
    let valid = id.parse::<u64>().ok().filter(|number| {
        *number > 0 && *number <= 9_007_199_254_740_991 && number.to_string() == id
    });
    if valid.is_none() || payload.get("sourceSlotName").is_none() {
        return Err("Invalid equipped item identity".into());
    }
    payload["context"]["buildItemId"] = json!(id);
    payload["candidate"]["buildItemId"] = json!(id);
    payload["candidate"]["source"] = json!("equipment-slot");
    Ok((payload, Some(id.to_owned())))
}

fn finish_equipment_comparison(mut result: Value, id: Option<&str>, slot: Option<&str>) -> Value {
    let Some(id) = id else { return result };
    let group = result["groups"]
        .as_array()
        .filter(|groups| groups.len() == 1)
        .and_then(|groups| groups.first());
    // Require proof from the loaded PoB slot, not just the requested identity.
    let verified = result["success"] == true
        && group.is_some_and(|group| {
            let actual_id = match group["operation"].as_str() {
                Some("remove") => group["replacedItemId"].as_str(),
                Some("toggle-on" | "toggle-off") => group["toggledItemId"].as_str(),
                _ => None,
            };
            actual_id == Some(id)
                && group["slotName"]
                    .as_str()
                    .zip(slot)
                    .is_some_and(|(actual, expected)| {
                        actual
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                            .eq_ignore_ascii_case(
                                &expected.split_whitespace().collect::<Vec<_>>().join(" "),
                            )
                    })
        });
    if let Some(object) = result.as_object_mut() {
        object.remove("comparedItemId");
        if verified {
            object.insert("comparedItemId".into(), json!(id));
        }
    }
    result
}

fn is_encoded_pob_code(code: &str) -> bool {
    let body = code.trim_end_matches('=');
    !body.is_empty()
        && code.len() <= 10_000_000
        && code.len() - body.len() <= 2
        && body
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn run_lua(
    repo: &Path,
    runtime: &Mutex<Option<Sidecar>>,
    restart: bool,
    run: impl FnOnce(&mut Sidecar) -> Result<Result<Value, String>, String>,
) -> Result<Value, String> {
    let mut runtime = runtime.lock().map_err(|error| error.to_string())?;
    if restart {
        *runtime = None;
    }
    if runtime.is_none() {
        *runtime = Some(Sidecar::start(repo)?);
    }
    match run(runtime.as_mut().expect("initialized sidecar")) {
        Ok(result) => result,
        Err(error) => {
            *runtime = None;
            Err(error)
        }
    }
}

type LuaRuntime = Arc<Mutex<Option<Sidecar>>>;
#[cfg(windows)]
type TimerGuard = map_timer::MapTimer;
#[cfg(target_os = "macos")]
type TimerGuard = story_guide::log::StoryLog;

fn build_host(
    #[cfg(windows)] data: &Path,
    repo: PathBuf,
    runtime: LuaRuntime,
    #[cfg(windows)] currency_fixture: Option<u16>,
    #[cfg(windows)] filter_quote_fixture: Option<u16>,
    #[cfg(windows)] never_sink_fixture: Option<u16>,
    profile: Arc<library::Profile>,
    #[cfg(feature = "market")] equipment: Arc<market_favorites::EquipmentRepository>,
    #[cfg(feature = "market")] live_targets: Arc<live_targets::LiveTargetStore>,
    #[cfg(feature = "market")] searches: Arc<market_search::SearchStore>,
) -> (HostChannel, Capabilities, TimerGuard) {
    let host = HostChannel::new();
    build_launch::register(&host);
    let model_settings = agent_model_settings::Store::new(&profile.root);
    model_settings.register(&host);
    agent_model::register(&host, model_settings);
    agent_history::register(&host, &profile.root);
    agent_shortcut::register(&host, &profile.root);
    let list_profile = profile.clone();
    let index_profile = profile.clone();
    let open_profile = profile.clone();
    let recent_profile = profile.clone();
    let save_profile = profile.clone();
    let delete_profile = profile.clone();
    let calculation_runtime = runtime.clone();
    let calculation_repo = repo.clone();
    #[cfg(feature = "tree")]
    let (radius_repo, radius_runtime) = (repo.clone(), runtime.clone());
    #[cfg(feature = "tree")]
    let tree_data = tree_resources(&repo).join("data");
    let dialog = Mutex::new(());
    let import_dialog = std::sync::Arc::new(dialog);
    let export_dialog = import_dialog.clone();
    diagnostics::register(&host, import_dialog.clone());
    #[cfg(not(windows))]
    let filter_quote_fixture = None;
    live_filter::register(
        &host,
        &profile.root,
        import_dialog.clone(),
        filter_quote_fixture,
    );
    #[cfg(not(windows))]
    let never_sink_fixture = None;
    never_sink::register(&host, &profile.root, never_sink_fixture);
    #[cfg(feature = "tree")]
    let planner_dialog = export_dialog.clone();
    let report_dialog = import_dialog.clone();
    let story_location = story_guide::register(&host, &profile.root, &repo, import_dialog.clone());
    campaign_history::register(&host, &profile.root, import_dialog.clone());
    #[cfg(feature = "market")]
    local_equipment::register(&host, profile.clone(), repo.clone(), runtime.clone());
    #[cfg(feature = "market")]
    {
        let reader = equipment.clone();
        bind(&host, "equipment.market.list", move |args| {
            let realm = serde_json::from_value(args["realm"].clone())
                .map_err(|_| "Invalid marketplace realm")?;
            let library = reader
                .favorite_library(realm)
                .map_err(|_| "Could not read marketplace favorites")?;
            serde_json::to_value(library).map_err(|error| error.to_string())
        });
        let detail_reader = equipment.clone();
        bind(&host, "equipment.market.read", move |args| {
            detail_reader.favorite_detail(&args)
        });
        let search_reader = equipment.clone();
        bind(&host, "equipment.searchFields", move |args| {
            search_reader.search_fields(&args).map(Value::Array)
        });
        let mover = equipment.clone();
        bind(&host, "equipment.market.moveFavorite", move |args| {
            mover.move_favorite(&args)
        });
        let remover = equipment.clone();
        bind(&host, "equipment.market.deleteFavorite", move |args| {
            remover.delete_favorite(&args)
        });
        let archiver = equipment.clone();
        bind(&host, "equipment.market.setArchived", move |args| {
            archiver.set_favorite_archived(&args)
        });
        let tag_editor = equipment.clone();
        bind(&host, "equipment.market.saveTags", move |args| {
            tag_editor.save_favorite_tags(&args)
        });
        let note_reader = equipment.clone();
        bind(&host, "equipment.market.readNote", move |args| {
            note_reader.favorite_note(&args)
        });
        let note_editor = equipment.clone();
        bind(&host, "equipment.market.saveNote", move |args| {
            note_editor.save_favorite_note(&args)
        });
    }
    #[cfg(feature = "market")]
    market_search::bind_search_library(&host, searches.clone());
    backup::bind_backup(
        &host,
        profile.clone(),
        import_dialog.clone(),
        #[cfg(feature = "market")]
        equipment,
        #[cfg(feature = "market")]
        live_targets,
        #[cfg(feature = "market")]
        searches,
    );
    #[cfg(windows)]
    let timer = map_timer::MapTimer::start(data, &host, import_dialog.clone(), story_location);
    #[cfg(target_os = "macos")]
    let timer = story_guide::log::StoryLog::start(
        &profile.root,
        &host,
        import_dialog.clone(),
        story_location,
    );
    #[cfg(all(windows, feature = "market"))]
    desktop::register(
        &host,
        data,
        profile.clone(),
        import_dialog.clone(),
        timer.log_selector(),
    );
    preferences::bind_preferences(&host, profile.clone());
    preferences::bind_ui_scale(&host, &profile.root);
    preferences::bind_update_interval(&host, &profile.root);
    #[cfg(target_os = "macos")]
    let currency_fixture = None;
    currency_market::bind_quotes(&host, &profile.root, currency_fixture);
    system_clock::register_appearance(&host, &profile.root);
    reference_sites::bind_sites(&host, profile);

    bind(&host, "build.list", move |_| {
        let builds = list_profile.read()?.builds;
        Ok(Value::Array(
            builds
                .into_iter()
                .map(|build| {
                    let metadata = &build["metadata"];
                    let sync = &build["autoUpdate"];
                    json!({
                        "id": build["id"], "name": metadata["name"], "realm": metadata["realm"],
                        "fileRevision": build["fileRevision"],
                        "source": metadata["source"], "sourceUrl": metadata["sourceUrl"],
                        "sync": {
                            "enabled": sync["enabled"] == true,
                            "lastCheckedAt": sync["lastCheckedAt"], "lastAppliedAt": sync["lastAppliedAt"],
                            "lastError": sync["lastError"],
                            "pending": sync["pending"].is_object(), "backup": sync["backup"].is_object(),
                        },
                        "tags": metadata["tags"], "updatedAt": metadata["updatedAt"],
                        "lastOpenedAt": metadata["lastOpenedAt"], "contentHash": build["pob"]["contentHash"],
                    })
                })
                .collect(),
        ))
    });
    bind(&host, "build.indexBatch", move |args| {
        index_profile
            .read()?
            .build_index_batch(&args)
            .map(Value::Array)
    });
    bind(&host, "build.open", move |args| {
        let id = required_string(&args, "id", 384)?;
        open_profile
            .read()?
            .builds
            .into_iter()
            .find(|build| build["id"].as_str() == Some(id))
            .ok_or_else(|| "Build not found".into())
    });
    bind(&host, "build.markOpened", move |args| {
        let id = required_string(&args, "id", 384)?;
        recent_profile
            .update(|state| state.mark_build_opened(id))
            .map(Value::String)
    });
    bind(&host, "build.save", move |mut args| {
        let record = args["record"].take();
        let expected = args.get("expected").ok_or("Missing saved build version")?;
        save_profile.update(|state| state.save_build(record, expected))?;
        Ok(Value::Null)
    });
    bind(&host, "build.delete", move |args| {
        let id = required_string(&args, "id", 384)?;
        let revision = args["fileRevision"]
            .as_u64()
            .ok_or("Invalid build revision")?;
        delete_profile.update(|state| state.delete_build(id, revision))?;
        Ok(Value::Null)
    });
    bind(&host, "build.pick", move |_| {
        let _lock = import_dialog.lock().map_err(|e| e.to_string())?;
        let Some(path) = rfd::FileDialog::new()
            .add_filter("SuperPoE Build", &["spoe"])
            .pick_file()
        else {
            return Ok(Value::Null);
        };
        Ok(Value::String(library::read_text(
            &path,
            library::MAX_BUILD_BYTES,
        )?))
    });
    bind(&host, "build.export", move |args| {
        let content = required_string(&args, "content", library::MAX_BUILD_BYTES)?;
        let name = required_string(&args, "name", 350)?;
        let (label, ext) = if args.get("format").and_then(Value::as_str) == Some("txt") {
            if !is_encoded_pob_code(content) {
                return Err("Invalid PoB code".into());
            }
            ("PoB Code", "txt")
        } else {
            ("SuperPoE Build", "spoe")
        };
        let _lock = export_dialog.lock().map_err(|e| e.to_string())?;
        let Some(path) = rfd::FileDialog::new()
            .add_filter(label, &[ext])
            .set_file_name(name)
            .save_file()
        else {
            return Ok(Value::Bool(false));
        };
        let path = if path.extension().is_none() {
            path.with_extension(ext)
        } else {
            path
        };
        library::write_atomic(&path, content.as_bytes()).map_err(|error| error.to_string())?;
        Ok(Value::Bool(true))
    });
    bind(&host, "report.image", move |args| {
        report_image::export(args, &report_dialog, |name| {
            rfd::FileDialog::new()
                .add_filter("PNG image", &["png"])
                .set_file_name(name)
                .save_file()
        })
    });
    bind(&host, "build.editorIcons", editor_icons::read);
    bind(&host, "build.calculate", move |args| {
        let xml = required_string(&args, "xml", library::MAX_BUILD_BYTES)?;
        let payload = sidecar::calculation_payload(&args, xml)?;
        run_lua(
            &calculation_repo,
            &calculation_runtime,
            args["restart"] == true,
            |sidecar| sidecar.calculate(payload),
        )
    });
    #[cfg(feature = "market")]
    {
        let trade_repo = repo.clone();
        let trade_runtime = runtime.clone();
        bind(&host, "build.generateTradeQuery", move |args| {
            let payload = find_better::trade_query_payload(&args)?;
            let result = run_lua(&trade_repo, &trade_runtime, false, |sidecar| {
                sidecar.generate_trade_query(payload)
            })?;
            find_better::weighted_body(&result["query"])
                .ok_or_else(|| "PoB did not generate a usable weighted query".into())
        });
        let candidate_repo = repo.clone();
        let candidate_runtime = runtime.clone();
        bind(&host, "build.compareMarketCandidate", move |args| {
            find_better::compare_candidate(args, &candidate_repo, &candidate_runtime)
        });
    }
    let inspection_repo = repo.clone();
    let inspection_runtime = runtime.clone();
    bind(&host, "build.inspectEquipment", move |args| {
        let items = args["items"]
            .as_array()
            .filter(|items| (1..=32).contains(&items.len()))
            .ok_or("Invalid equipment batch")?;
        for item in items {
            required_string(item, "raw", 100_000)?;
        }
        let raw: Vec<_> = items.iter().map(|item| &item["raw"]).collect();
        run_lua(&inspection_repo, &inspection_runtime, false, |sidecar| {
            sidecar.inspect_equipment(json!({"items": raw}))
        })
    });
    let item_repo = repo.clone();
    let item_runtime = runtime.clone();
    bind(&host, "build.normalizeEquipment", move |args| {
        let raw = required_string(&args, "raw", 100_000)?;
        run_lua(&item_repo, &item_runtime, false, |sidecar| {
            sidecar
                .normalize_item(raw)
                .map(|result| Ok(result.unwrap_or_else(|_| json!({"success":false}))))
        })
    });
    let comparison_repo = repo.clone();
    let comparison_runtime = runtime.clone();
    bind(&host, "build.compareEquipment", move |args| {
        // The build's serialized item set, weapon set and calculation configuration are authoritative.
        let (payload, compared_id) = equipment_comparison_payload(&args)?;
        let result = run_lua(&comparison_repo, &comparison_runtime, false, |sidecar| {
            sidecar.compare_equipment(payload)
        })?;
        Ok(finish_equipment_comparison(
            result,
            compared_id.as_deref(),
            args["slotName"].as_str(),
        ))
    });
    bind(&host, "build.probe", move |args| {
        let xml = required_string(&args, "xml", library::MAX_BUILD_BYTES)?;
        let payload = sidecar::probe_payload(&args, xml)?;
        run_lua(&repo, &runtime, false, |sidecar| {
            sidecar.attribute_probe_batch(payload)
        })
    });

    let mut capabilities = Capabilities::default();
    capabilities.audio = true;
    capabilities.host = [
        "build.list",
        "build.indexBatch",
        "build.open",
        "build.markOpened",
        "build.save",
        "build.delete",
        "build.pick",
        #[cfg(windows)]
        "build.launchPath",
        "build.readLaunch",
        "build.export",
        "backup.snapshot",
        "backup.restore",
        "backup.pick",
        "backup.export",
        "settings.read",
        "settings.change",
        "settings.readUiScale",
        "settings.saveUiScale",
        "currencyMarket.read",
        "currencyMarket.icon",
        "previewUpdate.readInterval",
        "previewUpdate.saveInterval",
        "build.editorIcons",
        "build.calculate",
        "build.probe",
        "agent.history.read",
        "agent.history.change",
        "agent.shortcut.placement",
        "agent.shortcut.read",
        "agent.shortcut.save",
        "agent.model.stream",
        "agent.model.cancel",
        "build.inspectEquipment",
        "build.normalizeEquipment",
        "build.compareEquipment",
    ]
    .map(str::to_owned)
    .to_vec();
    capabilities
        .host
        .extend(live_filter::COMMANDS.map(str::to_owned));
    capabilities
        .host
        .extend(never_sink::COMMANDS.map(str::to_owned));
    capabilities
        .host
        .extend(story_guide::READ_COMMANDS.map(str::to_owned));
    capabilities.host.extend([
        story_guide::IMPORT_COMMAND.into(),
        story_guide::EXPORT_COMMAND.into(),
        story_guide::POSITION_COMMAND.into(),
        story_guide::NODE_TITLE_COMMAND.into(),
        story_guide::NODE_DESCRIPTION_COMMAND.into(),
        story_guide::NODE_HINT_COMMAND.into(),
        story_guide::NODE_REWARDS_COMMAND.into(),
        story_guide::NODE_SEASON_REWARD_COMMAND.into(),
        story_guide::NODE_BADGE_TEXT_COMMAND.into(),
        story_guide::NODE_NAMES_COMMAND.into(),
        story_guide::NODE_AREA_ID_COMMAND.into(),
        story_guide::NODE_MAP_COMMAND.into(),
        story_guide::PICK_IMAGE_COMMAND.into(),
        story_guide::NODE_COVER_COMMAND.into(),
        story_guide::STEP_TITLE_COMMAND.into(),
        story_guide::STEP_BODY_COMMAND.into(),
        story_guide::STEP_IMAGE_COMMAND.into(),
        story_guide::STEP_ADD_COMMAND.into(),
        story_guide::STEP_DELETE_COMMAND.into(),
        story_guide::GUIDE_IMAGE_ADD_COMMAND.into(),
        story_guide::GUIDE_IMAGE_REPLACE_COMMAND.into(),
        story_guide::GUIDE_IMAGE_CAPTION_COMMAND.into(),
        story_guide::GUIDE_IMAGE_DELETE_COMMAND.into(),
        story_guide::CHAPTER_TITLE_COMMAND.into(),
        story_guide::MAP_TITLE_COMMAND.into(),
        story_guide::MAP_IMAGE_COMMAND.into(),
        story_guide::MAP_ADD_COMMAND.into(),
        story_guide::MAP_DELETE_COMMAND.into(),
        story_guide::ROUTE_ORDER_COMMAND.into(),
        story_guide::ROUTE_ADD_COMMAND.into(),
        story_guide::ROUTE_REMOVE_COMMAND.into(),
        story_guide::SIDE_SUCCESSOR_COMMAND.into(),
        story_guide::SIDE_NODE_ADD_COMMAND.into(),
        story_guide::SIDE_NODE_COPY_COMMAND.into(),
        story_guide::SIDE_NODE_DELETE_COMMAND.into(),
        story_guide::MAIN_NODE_DELETE_COMMAND.into(),
        story_guide::CHAPTER_ID_COMMAND.into(),
        story_guide::CHAPTER_ADD_COMMAND.into(),
        story_guide::CHAPTER_DELETE_COMMAND.into(),
    ]);
    capabilities
        .host
        .extend(map_timer::COMMANDS.map(str::to_owned));
    capabilities
        .host
        .extend(campaign_timer::COMMANDS.map(str::to_owned));
    capabilities
        .host
        .extend(campaign_history::COMMANDS.map(str::to_owned));
    system_clock::register(&host);
    capabilities
        .host
        .extend(system_clock::APPEARANCE_COMMANDS.map(str::to_owned));
    capabilities.host.push(system_clock::COMMAND.into());
    #[cfg(target_os = "macos")]
    capabilities
        .host
        .extend(story_guide::log::COMMANDS.map(str::to_owned));
    #[cfg(feature = "market")]
    capabilities.host.extend([
        "build.generateTradeQuery".into(),
        "build.compareMarketCandidate".into(),
        "market.searches.createFolder".into(),
        "market.searches.renameFolder".into(),
        "market.searches.deleteFolder".into(),
        "market.searches.moveFolder".into(),
        "market.searches.reorderFolders".into(),
        "market.searches.reorderCards".into(),
        "market.searches.move".into(),
        "market.searches.edit".into(),
        "market.searches.delete".into(),
        "equipment.market.createFolder".into(),
        "equipment.market.renameFolder".into(),
        "equipment.market.deleteFolder".into(),
        "equipment.market.moveFolder".into(),
        "equipment.market.list".into(),
        "equipment.market.read".into(),
        "equipment.searchFields".into(),
        "equipment.market.listFolders".into(),
        "equipment.market.reorderFolders".into(),
        "equipment.market.moveFavorite".into(),
        "equipment.market.deleteFavorite".into(),
        "equipment.market.setArchived".into(),
        "equipment.market.saveTags".into(),
        "equipment.market.readNote".into(),
        "equipment.market.saveNote".into(),
        "equipment.custom.list".into(),
        "equipment.custom.read".into(),
        "equipment.custom.saveTags".into(),
        "equipment.custom.saveNote".into(),
        "equipment.custom.preview".into(),
        "equipment.custom.save".into(),
        "equipment.custom.update".into(),
        "equipment.custom.setArchived".into(),
        "equipment.custom.move".into(),
        "equipment.custom.createFolder".into(),
        "equipment.custom.renameFolder".into(),
        "equipment.custom.deleteFolder".into(),
        "equipment.custom.deleteItem".into(),
        "equipment.custom.moveFolder".into(),
        "equipment.custom.reorderFolders".into(),
        "equipment.build.list".into(),
        "equipment.build.read".into(),
        "equipment.build.move".into(),
        "equipment.build.moveFolder".into(),
        "equipment.build.reorderFolders".into(),
        "equipment.build.createFolder".into(),
        "equipment.build.renameFolder".into(),
        "equipment.build.deleteFolder".into(),
        "equipment.build.saveTags".into(),
        "equipment.build.saveNote".into(),
        "equipment.build.setArchived".into(),
        "equipment.build.deleteItem".into(),
        "equipment.build.removeSource".into(),
        "equipment.build.favoriteSlot".into(),
        "equipment.build.favoriteJewel".into(),
    ]);
    #[cfg(all(windows, feature = "market"))]
    capabilities
        .host
        .extend(desktop::COMMANDS.map(String::from));
    capabilities.host.extend([
        "agent.model.settings".into(),
        "agent.model.saveSettings".into(),
        "diagnostics.export".into(),
    ]);
    #[cfg(feature = "tree")]
    {
        bind(&host, "tree.jewelRadius", move |args| {
            let xml = required_string(&args, "xml", library::MAX_BUILD_BYTES)?;
            run_lua(&radius_repo, &radius_runtime, false, |sidecar| {
                sidecar.jewel_radius(xml)
            })
        });
        capabilities.host.push("tree.jewelRadius".into());
        let tree_catalog_data = tree_data.clone();
        let planner_data = tree_data.clone();
        bind(&host, "tree.data", move |args| {
            read_tree_data(&tree_data, &args).map(Value::String)
        });
        bind(&host, "tree.classes", move |args| {
            let text = read_tree_data(&tree_catalog_data, &args)?;
            let mut tree: Value = serde_json::from_str(&text).map_err(|error| error.to_string())?;
            let classes = tree["constants"]["classes"].take();
            if !classes.is_object() {
                return Err("Invalid passive tree class catalog".into());
            }
            Ok(classes)
        });
        capabilities.host.push("tree.data".into());
        capabilities.host.push("tree.classes".into());
        bind(&host, "build.plannerAsset", move |args| {
            read_planner_asset(&planner_data, &args)
        });
        planner_install::register(&host);
        capabilities.host.push("build.installPlanner".into());
        bind(&host, "build.exportPlanner", move |args| {
            let content = required_string(&args, "content", 15_000_000)?;
            let build: Value = serde_json::from_str(content).map_err(|e| e.to_string())?;
            if content.encode_utf16().count() > 5_000_000 || !build["name"].is_string() {
                return Err("Invalid game build content".into());
            }
            let name = required_string(&args, "fileName", 350)?;
            if !name.to_ascii_lowercase().ends_with(".build") || name.contains(['/', '\\', ':']) {
                return Err("Invalid game build filename".into());
            }
            let _lock = planner_dialog.lock().map_err(|e| e.to_string())?;
            let Some(path) = rfd::FileDialog::new()
                .add_filter("Path of Exile 2 Build Planner", &["build"])
                .set_file_name(name)
                .save_file()
            else {
                return Ok(Value::Bool(false));
            };
            if !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("build"))
            {
                return Err("Choose a file with the .build extension".into());
            }
            library::write_atomic(&path, content.as_bytes()).map_err(|e| e.to_string())?;
            Ok(Value::Bool(true))
        });
        capabilities
            .host
            .extend(["build.plannerAsset".into(), "build.exportPlanner".into()]);
    }
    #[cfg(all(windows, feature = "market"))]
    {
        bind(&host, "price.returnToGame", |_| {
            Ok(json!(price_hotkey::return_to_game()))
        });
        capabilities.host.push("price.returnToGame".into());
    }
    #[cfg(all(windows, feature = "market"))]
    bind(&host, "price.readClipboard", |_| {
        Ok(match game_clipboard::read_current_equipment() {
            Ok(item) => json!({"state":"captured", "text":item.text, "localized":item.localized}),
            Err(state) => json!({"state":state}),
        })
    });
    #[cfg(all(target_os = "macos", feature = "market"))]
    market_macos::bind_read_clipboard(&host);
    #[cfg(feature = "market")]
    {
        capabilities.host.extend([
            "price.readClipboard".into(),
            "market.opportunitiesAllowed".into(),
            "market.alertSettings".into(),
            "market.setAlertSettings".into(),
        ]);
    }
    capabilities.host.push("report.image".into());
    capabilities
        .host
        .extend(["referenceSites.read".into(), "referenceSites.change".into()]);
    capabilities.clipboard = true;
    capabilities.application = true;
    let mut open_url = OpenUrlGrant::default();
    open_url.schemes.push("https".into());
    capabilities.open_url = Some(open_url);
    let mut windows = WindowsGrant::default();
    windows.max = Some(if cfg!(all(windows, feature = "market")) {
        7
    } else if cfg!(feature = "market") {
        4
    } else {
        2
    });
    windows.kinds = vec![WindowKind::Normal, WindowKind::Panel];
    windows.levels = vec![WindowLevel::Normal, WindowLevel::Floating];
    capabilities.windows = Some(windows);
    (host, capabilities, timer)
}

#[cfg(target_os = "macos")]
fn macos_data_dir() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    home.is_absolute()
        .then(|| home.join("Library/Application Support").join(ID))
}

#[cfg(target_os = "macos")]
fn macos_version() -> &'static str {
    if cfg!(debug_assertions) {
        option_env!("SUPERPOE_NSH_MACOS_TEST_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"))
    } else {
        env!("CARGO_PKG_VERSION")
    }
}

#[cfg(any(windows, target_os = "macos"))]
fn fixture_port(flag: &str) -> Result<Option<u16>, ()> {
    let mut args = std::env::args().skip(1);
    if !args.any(|arg| arg == flag) {
        return Ok(None);
    }
    args.next()
        .and_then(|port| port.parse().ok())
        .filter(|port| cfg!(debug_assertions) && *port >= 1024)
        .map(Some)
        .ok_or(())
}

fn window_profile(width: i32, height: i32) -> (i32, i32) {
    let (w, h) = match width {
        3000.. => (2200, 1300),
        2200.. => (1850, 1100),
        _ => (1600, 900),
    };
    ((width - 48).clamp(1024, w), (height - 48).clamp(680, h))
}

fn initial_size() -> (i32, i32) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::{
            Foundation::RECT,
            UI::{
                HiDpi::GetDpiForSystem,
                WindowsAndMessaging::{SPI_GETWORKAREA, SystemParametersInfoW},
            },
        };
        let mut rect = RECT::default();
        if unsafe { SystemParametersInfoW(SPI_GETWORKAREA, 0, (&mut rect as *mut RECT).cast(), 0) }
            != 0
        {
            let dpi = unsafe { GetDpiForSystem() }.max(96) as i32;
            return window_profile(
                (rect.right - rect.left) * 96 / dpi,
                (rect.bottom - rect.top) * 96 / dpi,
            );
        }
    }
    (1600, 900)
}

#[test]
fn main_window_fits_the_work_area_in_points() {
    assert_eq!(window_profile(1366, 728), (1318, 680));
    assert_eq!(window_profile(1920, 1040), (1600, 900));
    assert_eq!(window_profile(2560, 1400), (1850, 1100));
    assert_eq!(window_profile(3840, 2100), (2200, 1300));
}

#[cfg(all(windows, target_env = "msvc"))]
#[test]
fn windows_taskbar_icon_loads_from_nsh_resource_one() {
    use windows_sys::Win32::{
        System::LibraryLoader::GetModuleHandleW, UI::WindowsAndMessaging::LoadIconW,
    };

    // Match the lookup used by nsh-platform-windows when it registers NshWindow.
    let module = unsafe { GetModuleHandleW(std::ptr::null()) };
    assert!(!module.is_null());
    assert!(!unsafe { LoadIconW(module, 1 as _) }.is_null());
}

fn main() -> std::process::ExitCode {
    #[cfg(all(target_os = "macos", feature = "market"))]
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--verify-market-profiles")
    {
        if market_macos::verify_profiles() {
            println!(
                "PASS separate persistent WKWebsiteDataStore IDs and rejection of wrong/default popup profiles"
            );
            return std::process::ExitCode::SUCCESS;
        }
        eprintln!("Marketplace WKWebsiteDataStore verification failed");
        return std::process::ExitCode::FAILURE;
    }
    #[cfg(all(windows, feature = "market"))]
    if !desktop::wait_for_previous_instance() {
        return std::process::ExitCode::FAILURE;
    }
    let _ = log::set_logger(&StderrLogger);
    log::set_max_level(log::LevelFilter::Warn);
    #[cfg(windows)]
    let Some(app_data) = std::env::var_os("APPDATA") else {
        eprintln!("APPDATA is required for the NSH preview");
        return std::process::ExitCode::FAILURE;
    };
    #[cfg(windows)]
    let data = PathBuf::from(app_data).join("SuperPoE2 NSH Preview");
    #[cfg(target_os = "macos")]
    let Some(data) = macos_data_dir() else {
        eprintln!("HOME is required for the NSH preview");
        return std::process::ExitCode::FAILURE;
    };
    let runtime = Arc::new(Mutex::new(None));
    #[cfg(windows)]
    let updater = match preview_update::Updater::new(&data, runtime.clone()) {
        Ok(updater) => Arc::new(updater),
        Err(error) => {
            eprintln!("Cannot initialize preview updater: {error}");
            return std::process::ExitCode::FAILURE;
        }
    };
    let repo = match resource_root() {
        Ok(root) => root,
        Err(error) => {
            eprintln!("Cannot load NSH preview resources: {error}");
            return std::process::ExitCode::FAILURE;
        }
    };
    #[cfg(all(target_os = "macos", debug_assertions))]
    if let Some(
        command @ ("--verify-local-update"
        | "--verify-local-update-profile"
        | "--verify-local-update-channel"),
    ) = std::env::args().nth(1).as_deref()
    {
        return match macos_update_smoke::run(&repo, &data, runtime.clone(), command) {
            Ok(result) => {
                println!("{result}");
                std::process::ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("{error}");
                std::process::ExitCode::FAILURE
            }
        };
    }
    #[cfg(windows)]
    let (
        Ok(currency_fixture),
        Ok(ninja_fixture),
        Ok(wegame_fixture),
        Ok(filter_quote_fixture),
        Ok(never_sink_fixture),
    ) = (
        fixture_port("--currency-smoke"),
        fixture_port("--poe-ninja-smoke"),
        fixture_port("--wegame-smoke"),
        fixture_port("--live-filter-provider-smoke"),
        fixture_port("--live-filter-neversink-smoke"),
    )
    else {
        return std::process::ExitCode::FAILURE;
    };
    #[cfg(all(windows, feature = "market"))]
    let smoke = {
        let args: Vec<String> = std::env::args().skip(1).collect();
        match args.as_slice() {
            [] => None,
            [flag, port] if cfg!(debug_assertions) && flag == "--market-smoke" => {
                match port.parse::<u16>().ok().filter(|port| *port >= 1024) {
                    Some(port) => Some(port),
                    None => return std::process::ExitCode::FAILURE,
                }
            }
            _ if args.iter().any(|arg| arg == "--market-smoke") => {
                return std::process::ExitCode::FAILURE;
            }
            _ => None,
        }
    };
    let profile = Arc::new(library::Profile::new(&data));
    #[cfg(feature = "market")]
    let search_root = data.join("market-searches");
    #[cfg(all(windows, feature = "market"))]
    let search_root = smoke.map_or(search_root, |port| {
        data.join(format!("market-search-smoke-{port}"))
    });
    #[cfg(feature = "market")]
    let live_targets = Arc::new(live_targets::LiveTargetStore::new(
        profile.clone(),
        search_root.join("live-targets"),
    ));
    #[cfg(feature = "market")]
    let searches = Arc::new(market_search::SearchStore::with_profile(
        search_root,
        profile.clone(),
    ));
    #[cfg(feature = "market")]
    let equipment_root = data.join("equipment-library").join("market");
    #[cfg(all(windows, feature = "market"))]
    let equipment_root = smoke.map_or(equipment_root, |port| {
        data.join(format!("equipment-library-smoke-{port}"))
    });
    #[cfg(feature = "market")]
    let equipment = Arc::new(market_favorites::EquipmentRepository::new(
        equipment_root,
        profile.clone(),
        repo.clone(),
        runtime.clone(),
    ));
    let (host, mut capabilities, _timer) = build_host(
        #[cfg(windows)]
        &data,
        repo.clone(),
        runtime.clone(),
        #[cfg(windows)]
        currency_fixture,
        #[cfg(windows)]
        filter_quote_fixture,
        #[cfg(windows)]
        never_sink_fixture,
        profile,
        #[cfg(feature = "market")]
        equipment.clone(),
        #[cfg(feature = "market")]
        live_targets.clone(),
        #[cfg(feature = "market")]
        searches.clone(),
    );
    if cfg!(debug_assertions) && std::env::args().any(|arg| arg == "--references-smoke") {
        let evidence = data.join("external-link.txt");
        host.handle_open_url(move |request| {
            let _ = library::write_atomic(&evidence, request.url().as_bytes());
            request.handled();
        });
    }
    #[cfg(windows)]
    let Ok(knowledge_fixture) = fixture_port("--agent-knowledge-smoke") else {
        return std::process::ExitCode::FAILURE;
    };
    #[cfg(target_os = "macos")]
    let knowledge_fixture = None;
    agent_knowledge::register(&host, knowledge_fixture);
    capabilities.host.push("agent.knowledge.read".into());
    if knowledge_fixture.is_some() {
        let evidence = data.join("agent-knowledge-link.txt");
        host.handle_open_url(move |request| {
            if agent_knowledge::is_source_url(request.url()) {
                let _ = library::write_atomic(&evidence, request.url().as_bytes());
            }
            request.handled();
        });
    }
    #[cfg(target_os = "macos")]
    let Ok(ninja_fixture) = fixture_port("--poe-ninja-smoke") else {
        eprintln!("--poe-ninja-smoke requires a debug build and a loopback port of 1024 or higher");
        return std::process::ExitCode::FAILURE;
    };
    #[cfg(target_os = "macos")]
    let wegame_fixture = None;
    poe_ninja::install(&host, ninja_fixture);
    wegame::install(&host, wegame_fixture);
    capabilities
        .host
        .extend(["build.importPoeNinja".into(), "build.importWeGame".into()]);
    #[cfg(target_os = "macos")]
    let updater = Arc::new(macos_update::Updater::new(&repo, &data, runtime.clone()));
    #[cfg(windows)]
    updater.clean_old_executables();
    {
        updater.bind(&host);
        capabilities.host.extend(
            [
                "previewUpdate.status",
                "previewUpdate.changeChannel",
                "previewUpdate.check",
                "previewUpdate.install",
            ]
            .map(String::from),
        );
    }
    #[cfg(windows)]
    capabilities.host.extend([
        "previewUpdate.testDownload".into(),
        "previewUpdate.cancelDownloadTest".into(),
        "previewUpdate.downloadTestStatus".into(),
    ]);
    #[cfg(all(windows, feature = "market"))]
    let _overlays = {
        capabilities.host.extend([
            "overlays.read".into(),
            "overlays.change".into(),
            "overlays.timerVisible".into(),
        ]);
        overlays::start(&host, &data)
    };
    #[cfg(feature = "market")]
    let _price_hotkey = {
        use std::sync::atomic::{AtomicBool, Ordering};
        let market_smoke = std::env::args().any(|arg| arg == "--market-smoke");
        let session_hotkey = std::env::args().any(|arg| arg == "--price-hotkey");
        let preserve_clipboard = std::env::args().any(|arg| arg == "--preserve-price-clipboard");
        let allow_replacement = preserve_clipboard.then(|| Arc::new(AtomicBool::new(false)));
        let hotkey_settings = price_hotkey_settings::Settings::open(&data);
        #[cfg(windows)]
        let result = (!market_smoke)
            .then(|| {
                price_hotkey::PriceHotkey::start(
                    host.clone(),
                    allow_replacement.clone(),
                    hotkey_settings.clone(),
                    session_hotkey,
                )
                .ok_or("hotkey-unavailable")
            })
            .transpose();
        #[cfg(target_os = "macos")]
        let result = (session_hotkey && !market_smoke)
            .then(|| {
                market_macos::PriceHotkey::start(
                    host.clone(),
                    allow_replacement.clone(),
                    hotkey_settings.clone(),
                )
            })
            .transpose();
        capabilities.host.push(price_hotkey_settings::READ.into());
        let worker = match result {
            Ok(Some(worker)) => {
                capabilities.host.push(price_hotkey_settings::SAVE.into());
                Some(worker)
            }
            result => {
                let status = result.err().unwrap_or("disabled");
                host.handle(price_hotkey_settings::READ, move |call| {
                    call.resolve(hotkey_settings.snapshot(status));
                });
                None
            }
        };
        if let Some(allow_replacement) = allow_replacement.filter(|_| worker.is_some()) {
            bind(&host, "price.allowNextClipboardReplacement", move |_| {
                allow_replacement.store(true, Ordering::Relaxed);
                Ok(Value::Null)
            });
            capabilities
                .host
                .push("price.allowNextClipboardReplacement".into());
        }
        worker
    };
    let mut bundle = Bundle::source(app_source())
        .with_app_id(Some(ID))
        .with_main_window(Some(r#"{"closeOnPress":false}"#));
    #[cfg(target_os = "macos")]
    let mut bundle = build_launch::with_macos_file_events(bundle);
    bundle.policy.declared = Some(capabilities);
    let options = AppOptions {
        app_id: ID.into(),
        title: TITLE.into(),
        size: initial_size(),
        data_dir: Some(data.clone()),
        #[cfg(feature = "tree")]
        asset_base: Some(nsh_core::image::loader::AssetBase::Directory(
            tree_resources(&repo).join("assets/dds"),
        )),
        #[cfg(windows)]
        single_instance: true,
        host,
        ..AppOptions::default()
    };
    #[cfg(all(windows, feature = "tree"))]
    {
        let environment =
            tree_webview::Environment::new(tree_resources(&repo), data.join("tree-webview"));
        options.components.register(
            "superpoe.passive-tree",
            std::rc::Rc::new(move |context| {
                Box::new(tree_webview::Pane::new(context, environment.clone()))
            }),
        );
    }
    #[cfg(all(target_os = "macos", feature = "tree"))]
    {
        let resources = tree_resources(&repo);
        options.components.register(
            "superpoe.passive-tree",
            std::rc::Rc::new(move |context| Box::new(tree_macos::Pane::new(context, &resources))),
        );
    }
    #[cfg(feature = "market")]
    market_sound::bind_settings(&options.host, data.join("market-live-sound.v1.json"));
    #[cfg(all(windows, feature = "market"))]
    {
        use market_webview::{Environment, Pane, Realm};
        options
            .host
            .handle("market.opportunitiesAllowed", move |call| {
                call.resolve(json!(smoke.is_some() || price_hotkey::game_is_foreground()));
            });
        let profile_root = match smoke {
            Some(port) => data.join(format!("market-smoke-{port}")),
            None => data.join("market-webview"),
        };
        let manager = std::rc::Rc::new(Environment::new(
            profile_root,
            searches,
            live_targets,
            equipment,
            repo,
            runtime.clone(),
        ));
        for (realm, component) in [
            (Realm::Cn, "superpoe.market-cn"),
            (Realm::Global, "superpoe.market-global"),
        ] {
            let manager = manager.clone();
            options.components.register(
                component,
                std::rc::Rc::new(move |context| {
                    Box::new(Pane::new(context, realm, &manager, smoke))
                }),
            );
        }
    }
    #[cfg(all(target_os = "macos", feature = "market"))]
    market_macos::bind_opportunities(&options.host);
    #[cfg(all(target_os = "macos", feature = "market"))]
    let price_check = Arc::new(price_check::PriceCheck::new(repo, runtime));
    #[cfg(all(target_os = "macos", feature = "market"))]
    for (realm, component) in [
        (market_realm::Realm::Cn, "superpoe.market-cn"),
        (market_realm::Realm::Global, "superpoe.market-global"),
    ] {
        let searches = searches.clone();
        let equipment = equipment.clone();
        let price_check = price_check.clone();
        let live_targets = live_targets.clone();
        options.components.register(
            component,
            std::rc::Rc::new(move |context| {
                Box::new(market_macos::Pane::new(
                    context,
                    realm,
                    searches.clone(),
                    equipment.clone(),
                    price_check.clone(),
                    live_targets.clone(),
                ))
            }),
        );
    }
    let mut base = nsh_base::registry_of([nsh_base::parts::core as nsh_base::parts::Part]);
    base.register::<nsh_base::Tooltip>();
    base.register::<nsh_base::Menu>();
    base.register::<nsh_base::MenuItem>();
    #[cfg(windows)]
    nsh_platform_windows::set_ui_sets(vec![base]);
    #[cfg(target_os = "macos")]
    nsh_platform_macos::set_ui_sets(vec![base]);
    let result = run_app(AppSource::Bundle(bundle), options);
    #[cfg(target_os = "macos")]
    if let Err(error) = updater.finish_on_exit() {
        eprintln!("Cannot install the preview update on exit: {error}");
        return std::process::ExitCode::FAILURE;
    }
    result
}
