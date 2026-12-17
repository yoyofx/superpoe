# SuperPoE2 NSH 桌面预览版

所有命令都在**仓库根目录**执行。Windows 使用 PowerShell。首次构建先做[环境准备](#环境准备)；功能说明、数据位置和验收记录见[详细参考](REFERENCE.md)。

## Windows 打包速查

日常测试推荐 **Lite 快速包**。已初始化环境时，直接运行这一条即可：

```powershell
cargo +stable-x86_64-pc-windows-msvc run --release --locked --manifest-path native/nsh-preview/pack/Cargo.toml -- windows --lite --fast
```

要切换组合或继续校验、制作安装器，先在当前 PowerShell 窗口构建打包器并设置路径：

```powershell
cargo +stable-x86_64-pc-windows-msvc build --release --locked --manifest-path native/nsh-preview/pack/Cargo.toml
$pack = '.\native\nsh-preview\pack\target\release\nsh-pack.exe'
$target = '.\native\nsh-preview\target'
```

| 用途 | 命令（任选一条） | 默认 ZIP 后缀 |
| --- | --- | --- |
| 日常测试 · Lite | `& $pack windows --lite --fast` | `-lite-fast.zip` |
| 日常测试 · 完整版 | `& $pack windows --fast` | `-fast.zip` |
| 发布 · Lite | `& $pack windows --lite` | `-lite.zip` |
| 发布 · 完整版 | `& $pack windows` | `.zip` |
| 自动更新 · 完整版 | `& $pack windows --for-update` | `-update.zip` |

默认产物在 `native/nsh-preview/target/`，文件名前缀为 `superpoe-nsh-preview-<版本>-windows-x64`。**已有文件不会被覆盖**，可用 `--out` 换一个文件名。解压普通包或 Lite 主包到新目录，运行 `superpoe-nsh-preview.exe`，保留同目录的 `resources/`。

- `--fast` 只改变编译配置：`release-fast` 使用 Thin LTO 和 16 个代码生成单元；默认 `release` 使用 Fat LTO 和 1 个代码生成单元。两者分开缓存，首次切换需重编依赖。Windows 主程序默认最多并行 16 个任务，可用 `$env:CARGO_BUILD_JOBS = '8'` 调整。
- `--lite` 压缩图片和 Lua 数据，额外生成 `*-story-hd.zip`，用于[恢复无损剧情图](REFERENCE.md#windows-lite-与可选无损剧情包)。它不是独立运行包。
- `--offline` 可追加到各条 `windows` 命令。离线前须缓存两份 Cargo 锁文件的依赖；若还需编译打包器，也给 `cargo build` 或 `cargo run` 加 `--offline`。
- `--for-update` 不能与 `--lite` 或 `--fast` 组合。先配置[更新通道和公钥](REFERENCE.md#更新通道与签名)，生成 ZIP 后再签名发布。

### 打包、校验和制作安装器

以下示例使用上面的 `$pack` 和 `$target`。先选一组打包并校验，成功后再按需生成安装器。安装器需要 NSIS 3，确保 `makensis` 在 PATH 中。

```powershell
# 完整版
$base = "$target\full"
& $pack windows --out "$base.zip"
& $pack verify "$base.zip"
```

```powershell
# Lite 版：校验时同时传入配套的无损剧情包
$base = "$target\lite"
& $pack windows --lite --out "$base.zip"
& $pack verify "$base.zip" --story-hd "$base-story-hd.zip"
```

```powershell
# 复用刚校验的主包，不重新编译应用
& $pack installer --zip "$base.zip" --out "$base-setup.exe"
```

## 环境准备

Windows x64 需要 Node.js、Python 3.10+、Rust 1.97+、Visual Studio C++ 构建工具（含 Windows SDK）和 libclang。天赋树和集市需要 WebView2 Runtime。

MSVC 构建时使用 Windows SDK 的 `rc.exe`，将与 Electron 共用的 [build/icon.ico](../../build/icon.ico) 嵌入 EXE 的 1 号图标组。NSH 窗口、任务栏和开始菜单快捷方式使用该图标，无需另附 ICO 文件。

```powershell
rustup toolchain install stable-x86_64-pc-windows-msvc
npm.cmd ci
npm.cmd run upstream:init
```

切换上游依赖版本后重新运行 `npm.cmd run upstream:init`。Cargo 构建时自动生成 Lua 包。

### Windows 开发与测试

```powershell
cargo +stable-x86_64-pc-windows-msvc run --locked --manifest-path native/nsh-preview/Cargo.toml
cargo +stable-x86_64-pc-windows-msvc test --locked --manifest-path native/nsh-preview/Cargo.toml
cargo +stable-x86_64-pc-windows-msvc test --release --locked --manifest-path native/nsh-preview/pack/Cargo.toml
```

### macOS 打包与校验

仅适用于 Apple Silicon、macOS 14+。需要 Xcode Command Line Tools、Rust stable 1.97+、Node.js 和原生 arm64 Python 3.11+。详见 [Mac 更新与实机验收](REFERENCE.md#mac-更新与实机验收)。

```sh
npm ci
npm run upstream:init
rustup target add aarch64-apple-darwin --toolchain stable
zip=native/nsh-preview/target/preview-macos-arm64.zip
cargo +stable run --release --locked --manifest-path native/nsh-preview/pack/Cargo.toml -- macos --out "$zip"
cargo +stable run --release --locked --manifest-path native/nsh-preview/pack/Cargo.toml -- verify "$zip"
```

[数据与文件](REFERENCE.md#数据与文件) · [游戏悬浮层](REFERENCE.md#游戏悬浮层windows默认构建) · [剧情指引](REFERENCE.md#剧情指引) · [安装与回退](REFERENCE.md#当前用户安装器) · [迁移方案](../../docs/design/nsh-migration-plan.md)
