#[path = "src/filter_sound_wav.rs"]
mod filter_sound_wav;
#[cfg(windows)]
#[path = "tree/atlas.rs"]
mod tree_atlas;
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn embed_text(output: &Path, name: &str, text: &str) {
    let params = brotli::enc::BrotliEncoderParams {
        quality: if env::var("PROFILE").as_deref() == Ok("release") {
            10
        } else {
            3
        },
        size_hint: text.len(),
        ..Default::default()
    };
    let mut bytes = Vec::new();
    brotli::BrotliCompress(&mut text.as_bytes(), &mut bytes, &params).expect("compress NSH text");
    let mut decoded = Vec::with_capacity(text.len());
    brotli::BrotliDecompress(&mut bytes.as_slice(), &mut decoded).expect("verify NSH text");
    assert!(
        decoded == text.as_bytes(),
        "Brotli round trip failed: {name}"
    );
    fs::write(output.join(format!("{name}.br")), bytes).expect("write NSH text");
}

fn embed_filter_sounds(repo: &Path, output: &Path) {
    println!("cargo:rerun-if-changed=../../public/sounds");
    println!("cargo:rerun-if-changed=src/filter_sound_wav.rs");
    let mut table = String::from("const FILTER_SOUND_OGG: &[&[u8]] = &[\n");
    for id in 1..=16 {
        let path = repo.join(format!("public/sounds/alert-sound-{id}.ogg"));
        // Validate at build time but embed the original stream, not expanded PCM.
        filter_sound_wav::vorbis_to_wav(fs::File::open(&path).expect("open filter sound"), 5)
            .unwrap_or_else(|error| panic!("{}: {error}", path.display()));
        let name = format!("alert-sound-{id}.ogg");
        fs::copy(path, output.join(&name)).expect("stage filter sound");
        table.push_str(&format!("    include_bytes!({name:?}),\n"));
    }
    table.push_str("];\n");
    fs::write(output.join("filter-sounds.rs"), table).expect("write filter sound asset table");
}

fn main() {
    let app = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let repo = app.join("../..");
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    // Direct Cargo builds need the same generated inputs as Electron before include_str!.
    for input in [
        "../../pob-runtime.lock.json",
        "../../scripts/upstreams.py",
        "../../scripts/build_pob_lua_bundle.py",
        "../../scripts/verify_pob_runtime.py",
        "../../lua/superpoe",
        "../../upstreams/PathOfBuilding-PoE2/src",
        "../../upstreams/PathOfBuilding-PoE2/runtime/lua",
        "../../public/pob-lua",
        "../../public/superpoe-lua",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }
    let python = if cfg!(windows) { "python" } else { "python3" };
    let status = Command::new(python)
        .current_dir(&repo)
        .arg("scripts/build_pob_lua_bundle.py")
        .status()
        .expect("Python 3.10+ is required to prepare the Lua bundles");
    assert!(status.success(), "could not prepare the pinned Lua bundles");
    let status = Command::new(python)
        .current_dir(&repo)
        .args(["scripts/verify_pob_runtime.py", "--provenance-only"])
        .status()
        .expect("could not check PoB resource provenance");
    assert!(status.success(), "PoB resource provenance check failed");
    embed_filter_sounds(&repo, &output);
    for locale in ["en-US", "zh-CN", "zh-TW", "ko-KR"] {
        let path = format!("../../public/data/xiletrade/{locale}/CurrencyTwo.json");
        println!("cargo:rerun-if-changed={path}");
        let text = fs::read_to_string(app.join(path)).expect("read filter currency catalog");
        embed_text(&output, &format!("currency-{locale}.json"), &text);
    }
    for input in [
        "ui",
        "shell-assets.mjs",
        "toolbar-assets.mjs",
        "../../CHANGELOG.md",
        "../../src/types/gameOverlays.ts",
        "../../src/types/market.ts",
        "../../src/components/overlays/toolbarIcons.ts",
        "../../src/components/overlays/superpoe2ToolbarLogo.ts",
        "../../build/icon.ico",
        "../../public/assets/ui",
        "../../public/assets/items",
        "../../public/assets/skills",
        "../../public/data/item-icons.json",
        "../../public/data/item-bases.json",
        "../../public/data/client-base-item-types.json",
        "../../public/data/skill-catalog.json",
        "../../public/data/poe2db-unique-catalog.json",
        "../../src/engine",
        "../../src/equipmentDifference/display.ts",
        "../../src/components/market/currency/filter/shared",
        "../../src/agent/core",
        "../../src/i18n",
        "../../tsconfig.json",
        "../../package.json",
        "../../package-lock.json",
    ] {
        println!("cargo:rerun-if-changed={input}");
    }
    let tsx = output.join("App.jsx");
    let windows = env::var("CARGO_CFG_TARGET_OS").unwrap() == "windows";
    #[cfg(windows)]
    if windows && env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rerun-if-changed=app.rc");
        let resource = output.join("app.res");
        let status = find_msvc_tools::find(&env::var("TARGET").unwrap(), "rc.exe")
            .unwrap_or_else(|| Command::new("rc.exe"))
            .args(["/nologo", "/fo"])
            .arg(&resource)
            .arg("app.rc")
            .status()
            .expect("Windows SDK rc.exe is required to embed the application icon");
        assert!(
            status.success(),
            "could not compile the Windows application icon"
        );
        println!("cargo:rustc-link-arg={}", resource.display());
    }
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
    let scopes = output.join("market-scopes.txt");
    if market_enabled {
        for input in [
            "price-check-catalog.ts",
            "market-filter-page.ts",
            "market-labels.ts",
            "../../src/priceCheck/priceFormatting.ts",
            "market-item-catalog.ts",
            "../../electron/itemTranslationIndex.ts",
            "../../electron/marketPageTranslationCatalog.ts",
            "../../public/data/market-item-localizations.json",
            "../../public/data/poe2db-item-localizations.json",
            "../../public/data/Translate/ko-KR",
            "src/market_cards.js",
            "../../website/assets/superpoe2-icon.webp",
            "../../electron/marketFilterAdapter.ts",
            "../../electron/marketFavoriteAffixTiers.ts",
            "../../public/data/poe2db-named-modifiers.json",
            "../../public/data/poe2-passive-modifiers.json",
            "../../electron/marketStatPickerCatalog.ts",
            "../../electron/marketStatScopeCatalog.ts",
            "../../public/data/Translate/zh-rCN",
            "../../public/data/Translate/zh-rTW",
            "../../public/data/xiletrade",
            "../../electron/xiletradeDataCatalog.ts",
            "../../electron/xiletradeItemParser.ts",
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
            .arg(&scopes)
            .arg(output.join("market-item-categories.json"))
            .arg(output.join("market-stat-labels.json"))
            .arg(output.join("market-ui.json"))
            .arg(output.join("market-page.json"))
            .status()
            .expect("could not start the price-check translation build");
        assert!(
            status.success(),
            "could not build the price-check translations"
        );
        for name in [
            "price-check-cn.json",
            "market-item-categories.json",
            "market-stat-labels.json",
            "market-page.json",
        ] {
            let text =
                fs::read_to_string(output.join(name)).expect("read generated market catalog");
            embed_text(&output, name, &text);
        }
        for (entry, name, file) in [
            (
                "native/nsh-preview/market-filter-page.ts",
                "marketFilter",
                "market-filter.js",
            ),
            (
                "native/nsh-preview/src/market_cards.js",
                "marketCards",
                "market-cards.js",
            ),
            (
                "src/engine/weightedTradeSearch.ts",
                "weightedTradeSearch",
                "weighted-trade-search.js",
            ),
        ] {
            let status = esbuild_command()
                .current_dir(&repo)
                .args([
                    entry,
                    "--bundle",
                    "--format=iife",
                    "--loader:.webp=dataurl",
                    "--log-level=warning",
                ])
                .arg(format!("--global-name={name}"))
                .arg(format!("--outfile={}", output.join(file).display()))
                .status()
                .expect("could not start the market adapter build");
            assert!(status.success(), "could not bundle {entry}");
        }
    } else {
        fs::write(&affix_catalog, "{}").unwrap();
        fs::write(&scopes, "{}").unwrap();
    }
    if windows && market_enabled {
        for input in [
            "radar",
            "../../src/types/gameRadar.ts",
            "../../src/types/macro.ts",
            "../../src/types/autoPotion.ts",
            "../bin/win32-x64/vigemclient.dll",
            "../../electron/poe2MemorySession.ts",
            "../../electron/playerResourceMemory.ts",
            "../../src/data/storyGuide/map-radar",
            "../../electron/gameRadarImage.ts",
            "../../electron/gameRadarDiagnostics.ts",
            "../../electron/gameRadarEntities.ts",
            "../../src/types/gameRadarIcons.ts",
            "../../electron/gameRadarMemory.ts",
            "../../electron/gameRadarLandmarks.ts",
            "../../electron/gameRadarOutline.ts",
            "../../electron/gameRadarPath.ts",
        ] {
            println!("cargo:rerun-if-changed={input}");
        }
        let status = Command::new("node")
            .current_dir(&app)
            .arg("radar/build.mjs")
            .arg(output.join("radar.js"))
            .status()
            .expect("start radar build");
        assert!(status.success(), "could not build the native radar engine");
    }
    if tree_enabled {
        for input in [
            "tree",
            "../../src/components/TreePixiCanvas.tsx",
            "../../src/components/NodeTooltipView.tsx",
            "../../public/data",
            "../../public/assets",
        ] {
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
            .env("NSH_PACK_TREE_ATLAS", if windows { "1" } else { "0" })
            .status()
            .expect("could not start the passive tree build");
        assert!(
            status.success(),
            "could not build the passive tree resources"
        );
        #[cfg(windows)]
        if windows {
            tree_atlas::pack(&app.join("target/tree")).expect("pack native passive tree icons");
        }
    }
    let shell_assets = output.join("shell-assets.json");
    let status = Command::new("node")
        .current_dir(&app)
        .args(["--import", "tsx", "shell-assets.mjs"])
        .arg(&shell_assets)
        .status()
        .expect("could not start shell asset generation");
    assert!(status.success(), "could not generate shell assets");
    // Only the Lite packager supplies an encoder. Always start from freshly
    // generated originals when switching profiles, never from prior thumbnails.
    println!("cargo:rerun-if-env-changed=NSH_LITE_ICON_PACKER");
    if windows && let Some(packer) = env::var_os("NSH_LITE_ICON_PACKER") {
        println!("cargo:rerun-if-changed={}", Path::new(&packer).display());
        let status = Command::new(packer)
            .arg("lite-icons")
            .arg(&output)
            .status()
            .expect("start Lite editor icon packer");
        assert!(status.success(), "could not pack Lite editor icons");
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
            "--loader:.png=dataurl",
            "--loader:.jpg=dataurl",
            "--loader:.md=text",
            "--loader:.txt=text",
            "--external:nsh",
            "--external:nsh/*",
            "--log-level=warning",
        ])
        .arg(format!("--define:__SUPERPOE_NSH_WINDOWS__={windows}"))
        .arg(format!("--define:__SUPERPOE_NSH_TREE__={tree_enabled}"))
        .arg(format!("--define:__SUPERPOE_NSH_MARKET__={market_enabled}"))
        .arg(format!("--alias:@shell-assets={}", shell_assets.display()))
        .arg(format!(
            "--alias:@editor-icons={}.lookup.json",
            shell_assets.display()
        ))
        .arg(format!("--alias:@market-scopes={}", scopes.display()))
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
    embed_text(&output, "app.js", &js);
}
