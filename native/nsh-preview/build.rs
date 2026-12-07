#[path = "src/filter_sound_wav.rs"]
mod filter_sound_wav;
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn embed_filter_sounds(repo: &Path, output: &Path) {
    println!("cargo:rerun-if-changed=../../public/sounds");
    println!("cargo:rerun-if-changed=src/filter_sound_wav.rs");
    let mut table = String::from("const FILTER_SOUND_WAV: &[&[u8]] = &[\n");
    for id in 1..=16 {
        let path = repo.join(format!("public/sounds/alert-sound-{id}.ogg"));
        let wav =
            filter_sound_wav::vorbis_to_wav(fs::File::open(&path).expect("open filter sound"), 5)
                .unwrap_or_else(|error| panic!("{}: {error}", path.display()));
        let name = format!("alert-sound-{id}.wav");
        fs::write(output.join(&name), wav).expect("write filter sound WAV");
        table.push_str(&format!("    include_bytes!({name:?}),\n"));
    }
    table.push_str("];\n");
    fs::write(output.join("filter-sounds.rs"), table).expect("write filter sound asset table");
}

fn main() {
    let app = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let repo = app.join("../..");
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    embed_filter_sounds(&repo, &output);
    for input in [
        "ui",
        "../../src/engine",
        "../../src/components/market/currency/filter/shared",
        "../../src/agent/core",
        "../../src/i18n/uiLocale.ts",
        "../../tsconfig.json",
        "../../package-lock.json",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }
    let tsx = output.join("App.jsx");
    let windows = env::var("CARGO_CFG_TARGET_OS").unwrap() == "windows";
    let tree_enabled = env::var_os("CARGO_FEATURE_TREE").is_some();
    let market_enabled = env::var_os("CARGO_FEATURE_MARKET").is_some();
    let esbuild = repo.join("node_modules/esbuild/bin/esbuild");
    let esbuild_command = || {
        if cfg!(windows) {
            let mut command = Command::new("node");
            command.arg(&esbuild);
            command
        } else {
            Command::new(&esbuild)
        }
    };
    let affix_catalog = output.join("price-affixes.json");
    if market_enabled {
        for input in [
            "price-check-catalog.ts",
            "../../public/data/Translate/zh-rCN",
            "../../public/data/Translate/zh-rTW",
            "../../public/data/xiletrade",
            "../../electron/xiletradeDataCatalog.ts",
        ] {
            println!("cargo:rerun-if-changed={input}");
        }
        let status = Command::new("node")
            .current_dir(&repo)
            .args([
                "--import",
                "tsx",
                "native/nsh-preview/price-check-catalog.ts",
            ])
            .arg(output.join("price-check-cn.json"))
            .arg(&affix_catalog)
            .status()
            .expect("could not start the price-check translation build");
        assert!(
            status.success(),
            "could not build the price-check translations"
        );
        let status = esbuild_command()
            .current_dir(&repo)
            .args([
                "src/engine/weightedTradeSearch.ts",
                "--bundle",
                "--format=iife",
                "--global-name=weightedTradeSearch",
                "--log-level=warning",
            ])
            .arg(format!(
                "--outfile={}",
                output.join("weighted-trade-search.js").display()
            ))
            .status()
            .expect("could not start weighted trade search build");
        assert!(status.success(), "could not bundle weighted trade search");
    } else {
        fs::write(&affix_catalog, "{}").unwrap();
    }
    if tree_enabled {
        for input in ["tree", "../../public/data", "../../public/assets"] {
            println!("cargo:rerun-if-changed={input}");
        }
        let status = Command::new("node")
            .current_dir(&repo)
            .args([
                "node_modules/vite/bin/vite.js",
                "build",
                "--config",
                "native/nsh-preview/tree/vite.config.ts",
            ])
            .status()
            .expect("could not start the passive tree build");
        assert!(
            status.success(),
            "could not build the passive tree resources"
        );
    }
    // Bundle the shared TypeScript domain and npm dependencies, leaving JSX
    // for NSH's compiler (including its signal-aware props and children).
    let status = esbuild_command()
        .current_dir(&repo)
        .args([
            "native/nsh-preview/ui/App.tsx",
            "--bundle",
            "--format=esm",
            "--jsx=preserve",
            "--platform=neutral",
            "--main-fields=browser,module,main",
            "--tsconfig=tsconfig.json",
            "--loader:.md=text",
            "--external:nsh",
            "--external:nsh/*",
            "--log-level=warning",
        ])
        .arg(format!("--define:__SUPERPOE_NSH_WINDOWS__={windows}"))
        .arg(format!("--define:__SUPERPOE_NSH_TREE__={tree_enabled}"))
        .arg(format!("--define:__SUPERPOE_NSH_MARKET__={market_enabled}"))
        .arg(format!(
            "--alias:@price-affix-catalog={}",
            affix_catalog.display()
        ))
        .arg(format!("--outfile={}", tsx.display()))
        .status()
        .expect("install Node.js and the repo npm dependencies before building");
    assert!(status.success(), "could not bundle preview TypeScript");
    let base = nsh_base::registry().into();
    let js = nsh_bundler::compile_module("App.jsx", &fs::read_to_string(tsx).unwrap(), &[base])
        .expect("NSH TSX compilation failed");
    fs::write(output.join("app.js"), js).unwrap();
}
