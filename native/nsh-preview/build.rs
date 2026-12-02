use std::{env, fs, path::PathBuf, process::Command};

fn main() {
    let app = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let repo = app.join("../..");
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    for input in [
        "ui",
        "../../src/engine",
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
    let esbuild = repo.join("node_modules/esbuild/bin/esbuild");
    let mut command = if cfg!(windows) {
        let mut command = Command::new("node");
        command.arg(&esbuild);
        command
    } else {
        Command::new(&esbuild)
    };
    let status = command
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
