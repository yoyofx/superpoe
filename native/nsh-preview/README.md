# SuperPoE2 NSH 离线构筑预览（Windows x64）

对应[迁移方案](../../docs/design/nsh-migration-plan.md#4-实施顺序与验收)的 Windows 构筑、天赋和集市预览。窗口使用 NSH 0.7.2 原生 TSX。构筑由共享的 `ActiveBuildSession` 管理，Rust 通过 JSON Lines 使用锁定版 LuaJIT。可从工作区调试，也可用独立 ZIP 预览包运行。

## 启动和验收

在仓库根目录使用 Node.js、Rust 1.97+ 的 Windows MSVC x64 工具链和 Visual Studio C++ 构建工具。QuickJS 的绑定生成还需要可用的 libclang。

```powershell
npm.cmd ci
cargo +stable-x86_64-pc-windows-msvc build --locked --manifest-path native/nsh-preview/Cargo.toml
& native/nsh-preview/target/debug/superpoe-nsh-preview.exe
```

关闭预览窗口后，在可见的 Windows 桌面执行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1
npm.cmd run test:native:lua
npx.cmd vitest run --config vitest.client.config.ts src/engine/superPoeBuildFile.test.ts src/engine/superPoeBackup.test.ts src/engine/pobBuildObject.test.ts
```

Smoke 使用临时 APPDATA、Stormweaver fixture、真实 NSH 窗口和 Windows UI Automation。它比较原生窗口与直接 LuaJIT 计算的属性和 DPS，编辑装备、技能及配置，终止并重启该窗口自己的 LuaJIT，验证 `.spoe` 导出与共享解析器兼容、未保存提示以及重启后的构筑恢复。

断网验收在断开网络适配器的 Windows 桌面运行同一脚本，加 `-RequireOffline`；这个参数会在用例前后检查系统网络状态。验证 Electron 窗口导出的副本可以用 `-FromElectron <path.spoe>`，它通过原生文件对话框打开副本并执行计算。

## 数据与文件

- 预览的构筑库和语言设置保存到 `%APPDATA%\SuperPoE2 NSH Preview`。核心构筑载荷与 Electron 都使用完整 PoB XML；库文件有独立版本并由宿主原子替换。
- 「构筑库 → 新建构筑」可选择随包天赋树版本、职业、升华（可暂不选择）、名称和区服，从 1 级空白天赋开始。向导无需网络或 WebView；点击「保存构筑」后才写入预览库。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -NewBuildTest`。
- 「搜索构筑」可按名称、标签或区服筛选，忽略大小写和首尾空白。「全部构筑」按最近修改排序，「最近打开」按上次打开时间排序；没有打开时间的旧记录沿用修改时间。打开构筑只记录打开时间，冷启动后能继续按该顺序浏览。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildLibraryTest`。
- 搜索也支持 PoB 的职业和升华名称，可与旁边的天赋树版本筛选叠加。多方案构筑以已保存的当前天赋方案为准；旧库无需重新保存，没有对应树资源的旧版本仍可按版本筛选。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildLibraryFiltersTest`。
- 打开已保存的构筑后，点「删除构筑…」并核对名称。确认后仅移除预览库中的这条记录，已导出的 `.spoe`、备份和装备库来源引用仍可查看。若当前有未保存的更改，取消会保留编辑，确认会连同当前草稿一起关闭。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -DeleteBuildTest`。
- 打开构筑后进入「游戏规划器 → 生成规划器文件」，核对天赋、武器组、技能、辅助和装备提示后点「另存 .build…」。NSH 与 Electron 使用相同的生成和校验逻辑；存在未映射的天赋或技能时不能另存。生成使用当前天赋方案和装备配置，资源随包提供，无需创建 WebView。Windows 复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -GamePlannerTest`；加 `-ElectronPlannerReference <同一夹具的 Electron 导出文件>` 可同时比对两端字节。
- 粘贴 PoB Code 或通过系统文件选择器打开 `.spoe`；保存构筑更新预览库，导出则写可交给 Electron 打开的 `.spoe` 副本。导入文件先走共享的 schema 和散列校验；已有同 ID 构筑时导入为新条目。
- Windows 上可显式用 NSH 预览打开 `.spoe`，例如向 `superpoe-nsh-preview.exe` 传入带引号的文件路径。冷启动加载该文件；已运行时将路径转给现有窗口，有未保存构筑时先询问。打开的文件作为未保存草稿，保存到预览库须另行操作。预览包不注册 `.spoe` 默认关联。真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -SystemBuildOpenTest`。
- 切换构筑或退出时可保存、放弃或取消。计算错误仅影响当前结果；可以继续编辑、保存，并从界面重启计算。

## 剧情指引

未导入剧情资源时，「剧情指引」直接打开随 Windows 和 macOS 预览包提供的内置攻略，从第一章及主线起点开始，章节、路线和地图均可离线浏览。浏览不会创建用户库；已有 `story-guide.v1.json` 时优先读取 NSH 用户库，使用与内置版相同的内容校验。同一份内置 `src/data/storyGuide/library.json` 也由 Electron 使用。

macOS 从同一原生入口浏览章节、路线、地图、节点正文和攻略图。点「选择 Client.txt…」指定游戏日志，预览将路径保存在独立用户目录的 `story-log.v1.json`。启动和切换日志时从文件末尾开始，只处理后续写入的完整日志行；未知区域保留最近匹配。暂停跟随后可以手动浏览，游戏位置仍更新，恢复后定位到最新匹配。

[Apple Silicon 无窗口 CI #47679145989](https://github.com/yoyofx/superpoe/actions/runs/47679145989) 通过：从签名 ZIP 提取的攻略库与仓库源文件逐字节一致（75,656,913 字节）。NSH 读取核对 5 章、5 张内嵌地图、92 个节点、各章主线路线及一张攻略图；用户库优先，错误地图引用被拒绝，读取不写盘。见[证据与散列](../../docs/design/evidence/macos-story-guide-readonly-ci-2026-12-07.json)。

在 Apple Silicon 上可用解压后的 `.app` 资源目录复跑无窗口测试：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="/path/to/SuperPoE2 NSH Preview.app/Contents/Resources"
export SUPERPOE_STORY_REPLAY_EVIDENCE=/tmp/nsh-macos-story-guide-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::read_test::reads_packaged_story_through_readonly_host --nocapture
```

[Apple Silicon 日志跟随无窗口 CI #47681349718](https://github.com/yoyofx/superpoe/actions/runs/47681349718) 通过：实际包内攻略和五章日志夹具产生 7 次节点定位，半行补齐前不跳转，未知区域保留间章 `act5/node_1`，从保存路径冷启不重放旧行。试验未写攻略、计时或历史文件。见[日志复跑证据](../../docs/design/evidence/macos-story-guide-follow-ci-2026-12-07.json)。

单独复跑 macOS 日志跟随（沿用以上资源目录变量）：

```bash
export SUPERPOE_STORY_FOLLOW_EVIDENCE=/tmp/nsh-macos-story-follow-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::follow_test::follows_five_chapters_from_client_log --nocapture
```

Apple Silicon AppKit 真窗口待验：通过原生选择器选择日志，核对章节与地图联动、暂停和恢复跟随、重开后路径保留，并确认未创建 WebView 或用户攻略库。真实游戏日志另验。

### 剧情资源导入

在 Windows 或 macOS 的「剧情指引 → 导入剧情资源」确认后，选取 Electron 用户库 `library.json` 或旧 `.spoe-story` 资源包。Electron 的 Windows 源目录默认为 `%APPDATA%\SuperPoE2\story-guide`。验证通过后将原文件字节原子保存为 NSH 用户目录中的 `story-guide.v1.json`；Windows 用户目录为 `%APPDATA%\SuperPoE2 NSH Preview`，macOS 用户目录为 `~/Library/Application Support/com.yoyofx.superpoe.nshpreview`。成功后立即从新库浏览章节、路线和地图，重启后仍优先读此副本。取消或校验失败时不替换现有用户库。剧情资源单独导入，源文件按只读打开，也不进入 `.spoe-backup`。

Windows x64 真窗口已用 Electron 编辑器生成的 `library.json` 验证导入、冷重开、外链地图拒绝和源文件指纹；带 UTF-8 BOM 的旧 `.spoe-story` v1 也能导入并显示内嵌地图。见[剧情资源验收记录](../../docs/design/evidence/windows-story-guide-import-2026-12-03.json)。

内置攻略真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideBuiltinTest`。验证解压的预览包时，加 `-Packaged -Exe <解压目录下的 superpoe-nsh-preview.exe>`。证据 `story-guide-builtin-verification.json` 记录空配置的第一章、路线和地图，以及显式导入后立即与冷开时的用户库优先顺序。

[Apple Silicon 无窗口 CI #47689083024](https://github.com/yoyofx/superpoe/actions/runs/47689083024) 通过：`library.json` 和带 BOM 的旧 `.spoe-story` 均原字节保存并冷启优先读回；无效 JSON、外链地图和取消不改写已有用户库，源文件及内置库散列不变。[导入与 SHA-256 证据](../../docs/design/evidence/macos-story-guide-import-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（读取仓库内置库，使用临时用户目录和导入夹具）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_IMPORT_EVIDENCE=/tmp/nsh-macos-story-import-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::import_test::imports_story_library_without_changing_sources --nocapture
```

macOS AppKit 真窗口导入待验：确认和原生选择器、取消、导入后的章节与地图、无效文件拒绝及冷开读回。

### 剧情资源导出

Windows 和 macOS 的「导出剧情资源库」另存当前已保存的完整攻略，默认文件名为 `library.json`。有 NSH 用户库时导出用户库，否则导出内置库。导出前核对库版本，拒绝选用当前用户库或内置库作为目标。版本 1 库原字节导出；旧 `.spoe-story` 转换包头，保留章节、内嵌图片和附加字段。另存文件可再次导入 NSH 或 Electron。编辑草稿须先保存或取消。

[Apple Silicon 无窗口 CI #47691345968](https://github.com/yoyofx/superpoe/actions/runs/47691345968) 通过：内置五章原字节另存；从旧 `.spoe-story` 导出的 `library.json` 保留章节原始 JSON 和内嵌地图；两份文件均重新导入，源库散列不变。取消、过期版本、非 JSON 扩展名及受保护文件（含活动库硬链接）均未写入。[证据与散列](../../docs/design/evidence/macos-story-guide-export-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置资源的隔离副本和临时用户目录）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_EXPORT_EVIDENCE=/tmp/nsh-macos-story-export-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::export_test::exports_and_reimports_saved_story_library_without_writing_sources --nocapture
```

macOS AppKit 真窗口导出待验：原生保存对话框、取消、受保护文件拒绝、导入另存文件和源库散列。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideExportTest`。

### 地图浏览与节点坐标编辑

在「路线 → 查找区域」输入当前区服的区域名称、攻略标题、节点 ID 或游戏区域 ID，可筛选本章的主线和支线，匹配不区分大小写。选中结果会切换到对应地图、高亮标记并显示攻略；清除搜索恢复完整路线，切章清空搜索词。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideAreaSearchTest`（[查询与定位验收证据](../../docs/design/evidence/windows-story-guide-area-search-2026-12-09.json)）。

点击地图上的编号或 `+` 标记可选中主线或支线节点，攻略详情随之切换；该节点若在当前路线列表中，列表会滚动到该行并高亮。用路线列表选择也会更新地图上的高亮；同坐标的多个节点并排显示。真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideMapSelectionTest`，证据 `story-guide-map-selection-verification.json`。

地图滚轮以指针为中心缩放，`−` 和 `+` 以视口中心缩放，点击百分比回到居中的 100%。范围为 100%–250%。按住鼠标左键拖动地图背景可平移；图像未超出视口的方向保持居中。缩放和平移保留当前攻略，选中视野外的路线节点时会把对应标记移入视野。真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideMapNavigationTest`，证据 `story-guide-map-navigation-verification.json`。

Windows 和 macOS 均可在选中节点后点「编辑节点坐标」，拖动该节点的地图标记。坐标以原图的 0–100% 表示，精确到 0.1%；编辑期间暂停自动跟随。点「保存节点坐标」才写入 NSH 用户库，点「取消坐标编辑」则恢复原位。从内置攻略开始编辑时，第一次保存会创建用户副本，内置资源保持原样。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideCoordinateEditTest`，证据 `story-guide-coordinate-edit-verification.json`。

[Apple Silicon 无窗口 CI #47692922045](https://github.com/yoyofx/superpoe/actions/runs/47692922045) 通过：保存 `act1/node_1` 的新坐标 `(19.5, 73.1)` 后，用户副本仅两处坐标值变化，旧版本提交未写盘，冷启读回新值，内置库 SHA-256 与修改时间不变。[证据与散列](../../docs/design/evidence/macos-story-guide-position-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_POSITION_EVIDENCE=/tmp/nsh-macos-story-position-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::position_test::saves_story_node_coordinates_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口单独待验：拖动标记、缩放后保存、取消不写盘、当前地图及冷启坐标一致。

### 节点标题编辑

Windows 和 macOS 均可在选中节点后点「编辑节点标题」，输入非空标题，再点「保存节点标题」。标题和双服名称分别保存；有当前区服名称时，路线和地图继续使用该名称，节点详情另列标题。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideTitleTest`，证据 `story-guide-title-verification.json`。

[Apple Silicon 无窗口 CI #47694198414](https://github.com/yoyofx/superpoe/actions/runs/47694198414) 通过：保存只改变 `act1/node_1` 的标题，拒绝过期版本，冷启读回含中文和引号的新标题，内置库 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-title-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_TITLE_EVIDENCE=/tmp/nsh-macos-story-title-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::title_test::saves_only_the_selected_story_title_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：输入和取消、保存后的标题显示、双服名称不变及冷启读回。

### 节点攻略正文编辑

Windows 和 macOS 均可在选中节点后点「编辑攻略正文」，在多行输入框中修改内容，再点「保存攻略正文」。保存只改当前节点的正文，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideDescriptionTest`，证据 `story-guide-description-verification.json`。

[Apple Silicon 无窗口 CI #47695709863](https://github.com/yoyofx/superpoe/actions/runs/47695709863) 通过：只替换 `act1/node_1` 的 `description`，冷启读回含空行、引号和首尾空格的多行正文，过期版本未写盘，内置库 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-description-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_DESCRIPTION_EVIDENCE=/tmp/nsh-macos-story-description-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::description_test::saves_only_the_selected_story_description_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：多行输入、取消、正文详情同步及冷启读回。

### 节点路线提示编辑

Windows 和 macOS 均可在选中节点后点「编辑路线提示」，输入多行提示或清空原有提示，再点「保存路线提示」。保存只改当前节点的提示，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideHintTest`，证据 `story-guide-hint-verification.json`。

[Apple Silicon 无窗口 CI #47697006602](https://github.com/yoyofx/superpoe/actions/runs/47697006602) 通过：只替换 `act1/node_1` 的 `hint`，冷启读回含换行、引号和首尾空格的新提示，过期版本未写盘，内置库 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-hint-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_HINT_EVIDENCE=/tmp/nsh-macos-story-hint-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::hint_test::saves_only_the_selected_story_hint_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：多行输入、取消、详情提示更新及冷启读回。

### 节点普通奖励编辑

Windows 和 macOS 均可在选中节点后点「编辑奖励文本」，输入或清空普通奖励，再点「保存奖励文本」。保存只改当前节点的普通奖励，赛季奖励保持原样；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideRewardsTest`，证据 `story-guide-rewards-verification.json`。

[Apple Silicon 无窗口 CI #47698022468](https://github.com/yoyofx/superpoe/actions/runs/47698022468) 通过：对 `act1/node_1` 新增后再更新普通奖励，两次均只改变 `rewards`；冷启读回新普通奖励及原赛季奖励，过期版本未写盘，夹具 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-rewards-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中加一条赛季奖励作为对照）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_REWARDS_EVIDENCE=/tmp/nsh-macos-story-rewards-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::rewards_test::saves_only_the_selected_story_rewards_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：输入、清空、取消、两类奖励显示及冷启读回。

### 节点赛季奖励编辑

Windows 和 macOS 均可在选中节点后点「编辑赛季奖励」，输入或清空赛季奖励，再点「保存赛季奖励」。详情单独显示赛季奖励，普通奖励保持原样。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideSeasonRewardTest`，证据 `story-guide-season-reward-verification.json`。

[Apple Silicon 无窗口 CI #47699411457](https://github.com/yoyofx/superpoe/actions/runs/47699411457) 通过：对 `act1/node_1` 新增后再更新赛季奖励，两次均只改变 `seasonReward`；冷启读回新赛季奖励及原普通奖励，过期版本未写盘，夹具 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-season-reward-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中加一条普通奖励作为对照）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_SEASON_REWARD_EVIDENCE=/tmp/nsh-macos-story-season-reward-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::season_reward_test::saves_only_the_selected_story_season_reward_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：输入、清空、取消、两类奖励显示及冷启读回。

### 节点标签文字编辑

Windows 和 macOS 均可在选中节点后点「编辑节点标签」，填写或清空标签文字，再点「保存节点标签」。详情显示标签；已有标签只更新 `badge.text`，保留类型和其他属性。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideBadgeTextTest`，证据 `story-guide-badge-text-verification.json`。

[Apple Silicon 无窗口 CI #47700421191](https://github.com/yoyofx/superpoe/actions/runs/47700421191) 通过：只改变 `act1/node_3` 的 `badge.text`，保留 `skill` 类型和嵌套属性，冷启读回新标签，过期版本未写盘，夹具 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-badge-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中给已有标签加入嵌套属性作为对照）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_BADGE_EVIDENCE=/tmp/nsh-macos-story-badge-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::badge_test::saves_only_the_selected_story_badge_text_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：输入、清空、取消、标签显示及冷启读回。

### 节点双服名称编辑

Windows 和 macOS 均可在选中节点后点「编辑双服名称」，填写国际服和国服名称，再点「保存双服名称」。路线、地图和详情按默认区服显示名称；该区名称留空时使用节点标题。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideRealmNamesTest`，证据 `story-guide-realm-names-verification.json`。

[Apple Silicon 无窗口 CI #47701755931](https://github.com/yoyofx/superpoe/actions/runs/47701755931) 通过：只改变 `act1/node_1` 的两个区服名称，保留节点标题和名称对象内的嵌套属性，冷启读回新名称，过期版本未写盘，夹具 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-names-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中给名称对象加入嵌套属性作为对照）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_NAMES_EVIDENCE=/tmp/nsh-macos-story-names-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::names_test::saves_only_the_selected_story_realm_names_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：输入、取消、切换区服后的名称显示、标题回退及冷启读回。

### 节点区域 ID 编辑

Windows 和 macOS 均可在选中节点后点「编辑区域 ID」，填写 `Client.txt` 中的区域 ID，再点「保存区域 ID」。保存后自动跟随立即使用新 ID，留空则取消该节点的区域绑定。取消编辑不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideAreaIdTest`，证据 `story-guide-area-id-verification.json`。

[Apple Silicon 无窗口 CI #47703096688](https://github.com/yoyofx/superpoe/actions/runs/47703096688) 通过：仅修改 `act1/node_1` 的 `areaId`，冷启读回新 ID，过期版本未写盘；保存后和冷启后 `Client.txt` 只按新 ID 定位，内置库 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-area-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本和临时 `Client.txt`）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_AREA_EVIDENCE=/tmp/nsh-macos-story-area-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::area_test::saves_story_area_id_and_follows_the_new_id_from_client_log --nocapture
```

macOS AppKit 真窗口待验：输入、取消、自动跟随后路线／地图／详情同步及冷启读回。

### 节点所属地图编辑

Windows 和 macOS 在本章有多张地图时，均可选中已有节点后点「更换所属地图」，选择本章已有地图，再点「保存所属地图」。标记移至新地图，百分比坐标和路线位置保持原样；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideNodeMapTest`，证据 `story-guide-node-map-verification.json`。

[Apple Silicon 无窗口 CI #47704315372](https://github.com/yoyofx/superpoe/actions/runs/47704315372) 通过：只改变 `act1/node_1` 的 `mapId`，冷启读回新地图，坐标、路线和后继不变，跨章地图与过期版本均未写盘，夹具 SHA-256 不变。[证据与散列](../../docs/design/evidence/macos-story-guide-node-map-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中为第一章加入第二张图）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_NODE_MAP_EVIDENCE=/tmp/nsh-macos-story-node-map-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::node_map_test::saves_only_the_selected_story_map_id_and_rejects_foreign_map_and_stale_revision --nocapture
```

macOS AppKit 真窗口待验：同章地图选择、取消、保存后标记迁移及冷启读回。

### 节点封面编辑

Windows 和 macOS 均可在选中节点后点「编辑节点封面」，选择并预览本地图片后点「保存节点封面」。也可选择「清除封面」后保存。保存只写该节点的 `coverImage` 字段，取消不写盘；浏览时按需解码当前节点的封面。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideNodeCoverTest`，证据 `story-guide-node-cover-verification.json`。

[Apple Silicon 无窗口 CI #47705754189](https://github.com/yoyofx/superpoe/actions/runs/47705754189) 通过：用测试选图器替换 `act1/node_1` 的封面，只更新 `coverImage`，冷启读回 72 字节原 PNG；取消选图、无效图片和过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-cover-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本和测试选图器）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_COVER_EVIDENCE=/tmp/nsh-macos-story-cover-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::cover_test::saves_only_the_selected_story_cover_and_rejects_invalid_images_and_stale_revision --nocapture
```

macOS AppKit 真窗口待验：原生选图、预览、取消、替换、清除及冷启显示。

### 攻略步骤标题编辑

Windows 和 macOS 的攻略步骤均按顺序编号。点击对应条目的「编辑步骤标题」，修改后点「保存步骤标题」。保存只更新所选步骤的 `title`，保留正文、图片和步骤顺序；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideStepTitleTest`，证据 `story-guide-step-title-verification.json`。

[Apple Silicon 无窗口 CI #47707060690](https://github.com/yoyofx/superpoe/actions/runs/47707060690) 通过：只改 `act1/node_1` 两个同名步骤中第 2 步的 `title`；正文和原图保留，冷启读回新标题，越界序号和过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-step-title-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中为同一节点加入两个同名步骤）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_STEP_TITLE_EVIDENCE=/tmp/nsh-macos-story-step-title-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::step_title_test::saves_only_the_selected_story_step_title_by_index_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：同名步骤按序号展开、输入、取消、保存后标题与原图显示及冷启读回。

### 攻略步骤正文编辑

Windows 和 macOS 均可点击对应条目的「编辑步骤正文」可修改多行正文，也可给没有正文的步骤补填内容。保存只更新所选步骤的 `body`，保留步骤标题、图片和顺序；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideStepBodyTest`，证据 `story-guide-step-body-verification.json`。

[Apple Silicon 无窗口 CI #47708372213](https://github.com/yoyofx/superpoe/actions/runs/47708372213) 通过：只改 `act1/node_1` 两个同名步骤中第 2 步的 `body`，保留标题及原图；冷启读回多行正文与空格，越界序号和过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-step-body-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中加入两个同名、同正文的步骤）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_STEP_BODY_EVIDENCE=/tmp/nsh-macos-story-step-body-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::step_body_test::saves_only_the_selected_story_step_body_by_index_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：同名步骤按序号展开、多行输入、取消、保存后正文与原图显示及冷启读回。

### 攻略步骤图片编辑

Windows 和 macOS 均可在选中节点后点「编辑步骤图片」，按序号选择已有步骤，选图并预览后点「保存步骤图片」。也可清除该步骤的图片；清除后的 `image` 为空字符串，兼容 Electron 资源库。每次保存只写所选步骤的 `image` 字段，取消不写盘。在攻略详情里可按步骤打开图片。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideStepImageTest`，证据 `story-guide-step-image-verification.json`。

[Apple Silicon 无窗口 CI #47709561629](https://github.com/yoyofx/superpoe/actions/runs/47709561629) 通过：只改 `act1/node_1` 两个同名步骤中第 2 步的 `image`，冷启分别读回两张 PNG 原文。格式不符、越界序号和过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-step-image-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中加入两个同名、同图片的步骤，使用测试选图器）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_STEP_IMAGE_EVIDENCE=/tmp/nsh-macos-story-step-image-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::step_image_test::saves_only_the_selected_story_step_image_by_index_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：编号选择、原生选图、预览、取消、替换、清除及冷启显示。

### 添加攻略步骤

Windows 和 macOS 均可在节点详情点击「添加攻略步骤」，填写标题和可选的多行正文，再点「保存新步骤」。新步骤追加到当前节点的步骤列表末尾，保留原有步骤及其顺序；没有步骤的节点也可添加首步。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideStepAddTest`，证据 `story-guide-step-add-verification.json`。

[Apple Silicon 无窗口 CI #47710962309](https://github.com/yoyofx/superpoe/actions/runs/47710962309) 通过：仅在 `act1/node_1` 末尾追加一步，旧步骤和图片逐字节不变，冷启读回新标题和多行正文，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-step-add-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（在内置库的隔离副本中加入两个已有步骤及图片）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_STEP_ADD_EVIDENCE=/tmp/nsh-macos-story-step-add-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::step_add_test::appends_only_one_story_step_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：添加首步、追加、取消、新步骤与原图显示及冷启读回。

### 删除攻略步骤

Windows 和 macOS 均可点击对应条目的「删除攻略步骤」，核对序号和标题后确认。确认只移除选中的步骤及必要的分隔符，保留其他步骤的内容和顺序；取消不写盘。删掉最后一步后仍可添加步骤。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideStepDeleteTest`，证据 `story-guide-step-delete-verification.json`。

[Apple Silicon 无窗口 CI #47712313940](https://github.com/yoyofx/superpoe/actions/runs/47712313940) 通过：仅移除 `act1/node_1` 第 2 步及必要逗号，冷启读回原第 1、3 步和各自图片，越界序号和过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-step-delete-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（隔离副本的目标节点有三个步骤，其中两个同名）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_STEP_DELETE_EVIDENCE=/tmp/nsh-macos-story-step-delete-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::step_delete_test::deletes_only_the_selected_story_step_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：按序号区分同名步骤、确认、取消、剩余步骤与原图显示及冷启读回。

### 添加攻略图片

Windows 和 macOS 节点详情的「添加攻略图片」也适用于尚无图片的节点。选择本地图片并预览后，点「保存攻略图片」将新图追加到列表末尾。原有图片、说明和顺序保留，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideImageAddTest`，证据 `story-guide-image-add-verification.json`。

[Apple Silicon 无窗口 CI #47713885783](https://github.com/yoyofx/superpoe/actions/runs/47713885783) 通过：只在 `act1/node_1` 的原两图后追加一项，保留原图、说明与顺序，冷启依次读回三张 PNG 原文；取消、格式不符及过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-image-add-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本、两张已有攻略图和测试选图器）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_GUIDE_IMAGE_ADD_EVIDENCE=/tmp/nsh-macos-story-guide-image-add-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::guide_image_add_test::appends_only_one_guide_image_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：原生选图、预览、取消、保存后打开新图及冷启显示。

### 替换攻略图片

Windows 和 macOS 节点详情的「攻略图片」按列表位置编号。点击对应的「查看攻略图片」可打开原图；点击「替换攻略图片」，选择本地图片并预览后点「保存攻略图片」。保存只更新该条目的 `url`，保留图片说明和顺序；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideImageReplaceTest`，证据 `story-guide-image-replace-verification.json`。

[Apple Silicon 无窗口 CI #47715326956](https://github.com/yoyofx/superpoe/actions/runs/47715326956) 通过：只改 `act1/node_1` 第 2 张图的 `url`，说明、顺序和其他图片保持原样；冷启读回三张 PNG 原文，格式不符、越界序号和过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-image-replace-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用内置库的隔离副本、同说明同原图的条目和测试选图器）：

```bash
export SUPERPOE_STORY_REPLAY_RESOURCES="$PWD"
export SUPERPOE_STORY_GUIDE_IMAGE_REPLACE_EVIDENCE=/tmp/nsh-macos-story-guide-image-replace-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact story_guide::guide_image_replace_test::replaces_only_the_selected_guide_image_url_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：按序号选择、原生选图、预览、取消、相邻图片及冷启显示。

### 编辑图片说明

在 Windows 或 macOS 的节点详情点击对应条目的「编辑图片说明」，修改后点「保存图片说明」。原来没有说明的图片也可补填；留空并保存可清除说明。保存只写所选条目的 `caption`，取消不写盘。打开图片后可在图下方阅读说明。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideImageCaptionTest`，证据 `story-guide-image-caption-verification.json`。

[Apple Silicon 无窗口 CI #47716568037](https://github.com/yoyofx/superpoe/actions/runs/47716568037) 通过：仅 `act1/first` 第 2 张图的 `caption` 改变，冷启读回新多行说明和两张原图，顺序不变；越界序号和过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-image-caption-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用两张说明相同、字节不同的 PNG）：

```bash
export SUPERPOE_STORY_GUIDE_IMAGE_CAPTION_EVIDENCE=/tmp/nsh-macos-story-guide-image-caption-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::guide_image_caption_test::saves_only_the_selected_guide_image_caption_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：按序号定位、原生多行输入、取消及冷启后显示图片和说明。

### 删除攻略图片

在 Windows 或 macOS 的节点详情点击对应条目的「删除攻略图片」，核对序号和说明后确认。保存只移除该条目，保留其他图片、说明和顺序；取消不写盘。删掉最后一张后仍可添加图片。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideImageDeleteTest`，证据 `story-guide-image-delete-verification.json`。

[Apple Silicon 无窗口 CI #47717887258](https://github.com/yoyofx/superpoe/actions/runs/47717887258) 通过：仅移除 `act1/first` 第 2 张图和一个必要的逗号，冷启读回原第 1、3 张图的原始字节和说明；越界序号和过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-image-delete-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用三张攻略图片，其中两张说明和字节相同）：

```bash
export SUPERPOE_STORY_GUIDE_IMAGE_DELETE_EVIDENCE=/tmp/nsh-macos-story-guide-image-delete-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::guide_image_delete_test::deletes_only_the_selected_guide_image_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：按序号确认、取消、剩余图片与说明显示及冷启读回。

### 重命名章节

在 Windows 或 macOS 选中章节后点「重命名章节」，输入新标题并点「保存章节标题」。保存只替换所选章节的标题，章节 ID、路线、地图和节点保持原样；空白标题不可保存，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideChapterRenameTest`，证据 `story-guide-chapter-rename-verification.json`。

[Apple Silicon 无窗口 CI #47719906255](https://github.com/yoyofx/superpoe/actions/runs/47719906255) 通过：只修改 `act2` 的标题，冷启读回新标题和两章原图；空白标题、不存在的章节、未修改标题和过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-chapter-rename-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用两个同名章节及同名的地图、节点和扩展字段）：

```bash
export SUPERPOE_STORY_CHAPTER_RENAME_EVIDENCE=/tmp/nsh-macos-story-chapter-rename-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::chapter_title_test::renames_only_the_selected_chapter_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：原生标题输入、取消及保存和冷启后章节列表与详情显示。

### 编辑章节 ID

选中章节后点击「编辑章节 ID」，输入新 ID 并点击「保存章节 ID」。首尾空白会去掉；只接受英文字母、数字、下划线和短横线，按大小写精确检查重复。保存仅替换该章节的 ID，保留标题、原地图、路线、节点及当前选择；取消或输入无效时不写盘。

Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideChapterIdTest`。隔离验收核对两章 ID 冷开读回，以及 `Client.txt` 进入原区域后仍定位原地图和攻略。[验证报告与文件指纹](../../docs/design/evidence/windows-story-guide-chapter-id-2026-12-09.json)。

### 重命名地图

在 Windows 或 macOS 点「重命名地图」，默认选中正在查看的地图，也可选择本章其他地图。输入新标题后点「保存地图标题」；空白标题不可保存，取消不写盘。保存只改标题，地图 ID、嵌入图片及节点归属保持原样。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideMapRenameTest`，证据 `story-guide-map-rename-verification.json`。

[Apple Silicon 无窗口 CI #47721459671](https://github.com/yoyofx/superpoe/actions/runs/47721459671) 通过：仅修改 `act2/map_2` 的标题，冷启读回新标题和原图；另一章同 ID 地图与本章同名地图保留，跨章目标和过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-map-rename-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（夹具含跨章同 ID 同名地图和本章同名地图）：

```bash
export SUPERPOE_STORY_MAP_RENAME_EVIDENCE=/tmp/nsh-macos-story-map-rename-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::map_title_test::renames_only_the_map_in_the_selected_chapter_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：本章地图选择、原生标题输入、取消，以及保存和冷启后的标题和原图显示。

### 替换地图图片

在 Windows 或 macOS 点「替换地图图片」，选定本章地图后点「选择地图图片」。可选择 16 MiB 以内、能在原生窗口解码的 PNG、JPEG、WebP、GIF 或 AVIF。预览成功后点「保存地图图片」，原文件字节以内嵌形式保存；只替换目标地图的 `image` 字段，取消选择或取消预览不写入资源库。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideMapImageTest`，证据 `story-guide-map-image-verification.json`。

[Apple Silicon 无窗口 CI #47722650079](https://github.com/yoyofx/superpoe/actions/runs/47722650079) 通过：仅替换 `act2/map_2` 的 `image`，冷启读回原始 PNG 字节；另一章同 ID 地图与本章其他地图保持原样，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-map-image-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用测试选图器，夹具含跨章同 ID 地图）：

```bash
export SUPERPOE_STORY_MAP_IMAGE_EVIDENCE=/tmp/nsh-macos-story-map-image-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::map_image_test::replaces_only_the_selected_story_map_image_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：原生选图、预览、取消，以及保存和冷启后的新图与节点标记。

### 新增地图

在 Windows 或 macOS 点「新增地图」，填写标题并预览本地图片后点「保存新地图」。保存会分配章内未使用的 `map_N` ID，将新地图追加到本章，原有节点继续归属原地图。保存后直接查看新图；也可通过「浏览地图」打开没有节点的地图。手动查看地图时暂停自动跟随，可点「恢复自动跟随」回到游戏位置。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideMapAddTest`，证据 `story-guide-map-add-verification.json`。

[Apple Silicon 无窗口 CI #47724096812](https://github.com/yoyofx/superpoe/actions/runs/47724096812) 通过：仅在 `act2` 末尾追加章内唯一的 `map_2`；冷启读回新图原始 PNG 字节，原地图、节点及路线保留，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-map-add-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用测试选图器，夹具含跨章同 ID 和本章 ID 空档）：

```bash
export SUPERPOE_STORY_MAP_ADD_EVIDENCE=/tmp/nsh-macos-story-map-add-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::map_add_test::appends_only_one_story_map_with_a_chapter_local_id_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：标题、原生选图和预览、取消、保存后打开新图及冷启浏览。

### 删除地图

在 Windows 或 macOS 通过「浏览地图」选中目标，再点「删除地图」并确认。只有本章未被任何主线或支线节点引用、且不是本章唯一一张的地图可以删除。取消不写盘；确认仅删除目标地图，随后显示本章第一张剩余地图。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideMapDeleteTest`，证据 `story-guide-map-delete-verification.json`。

[Apple Silicon 无窗口 CI #47725490538](https://github.com/yoyofx/superpoe/actions/runs/47725490538) 通过：仅删除 `act2/map_2` 与必要逗号，冷启保留其余地图、原图字节、节点与路线；唯一地图、节点引用、跨章及过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-map-delete-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（夹具含本章唯一地图、主线和支线引用及跨章同 ID 地图）：

```bash
export SUPERPOE_STORY_MAP_DELETE_EVIDENCE=/tmp/nsh-macos-story-map-delete-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::map_delete_test::deletes_only_the_unused_map_in_the_selected_chapter_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：引用保护、确认、取消、删除后地图切换及冷启浏览。

### 调整主线路线

在 Windows 或 macOS 打开当前章节的「调整主线路线」，用上移／下移调整已有主线节点，点「保存路线顺序」后同时更新主线顺序、地图编号和后继关系，最后一站的后继为空。支线及其后继保持原样，取消不会写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideRouteOrderTest`，证据 `story-guide-route-order-verification.json`。

[Apple Silicon 无窗口 CI #47730880113](https://github.com/yoyofx/superpoe/actions/runs/47730880113) 通过：`act2` 冷启读回 `first → finish → middle`，仅目标章的主线顺序和后继变化；支线、地图和另一章保持原样，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-route-order-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（夹具含同名主线节点、支线和另一章同 ID 节点）：

```bash
export SUPERPOE_STORY_ROUTE_ORDER_EVIDENCE=/tmp/nsh-macos-story-route-order-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::route_order_test::reorders_only_the_selected_main_route_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：同名节点排序、取消、保存后的列表和地图编号，以及冷启恢复。

### 将现有支线加入主线

在 Windows 或 macOS 选中当前章节的支线节点后，点「加入主线」并确认，即可将它追加为主线末站。原末站指向新增末站，新增末站的后继为空，其他支线及其返回关系保持原样。取消不会写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideRouteAddTest`，证据 `story-guide-route-add-verification.json`。

[Apple Silicon 无窗口 CI #47732063996](https://github.com/yoyofx/superpoe/actions/runs/47732063996) 通过：只追加 `act2/selected`，冷启读回 `first → finish → selected`，新末站后继为空；其他支线、地图及另一章保持原样，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-route-add-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（夹具含同名支线及另一章同 ID 节点）：

```bash
export SUPERPOE_STORY_ROUTE_ADD_EVIDENCE=/tmp/nsh-macos-story-route-add-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::route_add_test::appends_only_the_selected_side_node_to_the_main_route_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：支线选择、确认与取消、保存和冷启后的主线编号及后继。

### 移出主线

在 Windows 或 macOS 选中主线节点后点「移出主线」并确认，即可将它保留为支线。剩余主线按原相对顺序重连；移出的节点保留原有后继，其他支线的后继也保持原样。唯一的主线节点不能移出，取消不会写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideRouteRemoveTest`，证据 `story-guide-route-remove-verification.json`。

[Apple Silicon 无窗口 CI #47733394885](https://github.com/yoyofx/superpoe/actions/runs/47733394885) 通过：冷启读回 `act2` 主线 `first → finish`；移出的 `middle` 保留原后继，既有支线仍指向它。唯一主线节点及过期版本均未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-route-remove-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（夹具含单节点主线，以及有支线指向中间节点的三站主线）：

```bash
export SUPERPOE_STORY_ROUTE_REMOVE_EVIDENCE=/tmp/nsh-macos-story-route-remove-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::route_remove_test::removes_only_the_selected_main_route_membership_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：唯一节点禁用、确认与取消、保存和冷启后的主线编号及支线后继。

### 编辑支线后继

在 Windows 或 macOS 选中已有支线节点后点「编辑支线后继」，选择同一章节的其他节点或「无后继」，再点「保存支线后继」。保存只改当前支线的后继，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideSideSuccessorTest`，证据 `story-guide-side-successor-verification.json`。

[Apple Silicon 无窗口 CI #47734811498](https://github.com/yoyofx/superpoe/actions/runs/47734811498) 通过：`act2/selected` 两次冷启分别读回同章的 `finish` 和空后继；主线、其他节点及地图不变，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-side-successor-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（对同一支线先设置后继并冷启，再清空并冷启）：

```bash
export SUPERPOE_STORY_SIDE_SUCCESSOR_EVIDENCE=/tmp/nsh-macos-story-side-successor-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::side_successor_test::sets_and_clears_only_the_selected_side_successor_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：同章候选、设置与清空、取消及冷启后的后继显示。

### 新增支线节点

在 Windows 或 macOS 点「新增支线节点」，填写标题并选择本章已有地图，再点「保存支线节点」。新节点放在所选地图中心，初始后继为空；原主线顺序和已有节点保持原样。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideSideNodeCreateTest`，证据 `story-guide-side-node-create-verification.json`。

[Apple Silicon 无窗口 CI #47736458657](https://github.com/yoyofx/superpoe/actions/runs/47736458657) 通过：`act2/map_2` 只新增一个位于中心且无后继的支线，冷启结果一致；主线、既有节点和图片不变，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-side-node-add-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（夹具含本章另一张地图、两站主线及带封面的既有支线）：

```bash
export SUPERPOE_STORY_SIDE_NODE_ADD_EVIDENCE=/tmp/nsh-macos-story-side-node-add-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::side_node_add_test::appends_one_centered_side_node_to_the_selected_map_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：本章地图选择、取消、保存后选中新节点及冷启后地图中心标记。

### 复制为支线节点

在 Windows 或 macOS 选中已有节点后点「复制为支线节点」并确认。副本保留原地图、攻略、图片和双服名称，标题加「（副本）」，坐标各增加 2 个百分点（最多 100%）。副本不绑定区域 ID，初始后继为空；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideSideNodeCopyTest`，证据 `story-guide-side-node-copy-verification.json`。

[Apple Silicon 无窗口 CI #47738339770](https://github.com/yoyofx/superpoe/actions/runs/47738339770) 通过：`act2` 只追加一个副本，原节点及主线不变；副本没有区域 ID 和后继，冷启读回攻略及三类原图，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-side-node-copy-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（复制含三类图片、双服名称和扩展字段的主线节点）：

```bash
export SUPERPOE_STORY_SIDE_NODE_COPY_EVIDENCE=/tmp/nsh-macos-story-side-node-copy-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::side_node_copy_test::appends_only_one_side_node_copy_with_content_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口待验：确认与取消、复制后定位、攻略与图片及冷启显示。

### 删除支线节点

在 Windows 或 macOS 选中支线后点「删除支线节点」并确认。指向被删节点的支线改接它原来的后继；没有后继或改接会指回自身时，该支线后继清空。主线保留，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideSideNodeDeleteTest`，证据 `story-guide-side-node-delete-verification.json`。

[Apple Silicon 无窗口 CI #47739915588](https://github.com/yoyofx/superpoe/actions/runs/47739915588) 通过：`incoming` 改接 `back`，`back` 清空后继以免自环；冷启主线及其他节点保持原样，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-side-node-delete-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（同时覆盖正常转接和避免自环）：

```bash
export SUPERPOE_STORY_SIDE_NODE_DELETE_EVIDENCE=/tmp/nsh-macos-story-side-node-delete-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::side_node_delete_test::deletes_only_the_selected_side_node_and_reconnects_links_without_self_loops --nocapture
```

macOS AppKit 真窗口待验：确认与取消、地图标记移除、转接显示及冷启结果。

### 删除主线节点

在 Windows 或 macOS 选中主线节点后点「删除主线节点」并确认。该节点从攻略中移除，剩余主线按原相对顺序衔接，指向被删节点的支线改接其原后继；删的是末站时，这些后继清空。唯一的主线节点不可删除，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideMainNodeDeleteTest`，证据 `story-guide-main-node-delete-verification.json`。

[Apple Silicon 无窗口 CI #47741745761](https://github.com/yoyofx/superpoe/actions/runs/47741745761) 通过：`act2` 删除中间节点后冷启读回 `first → finish`，受影响支线改指 `finish`；另一章唯一主线节点保留，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-main-node-delete-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（夹具含单站主线、三站主线和指向中间节点的支线）：

```bash
export SUPERPOE_STORY_MAIN_NODE_DELETE_EVIDENCE=/tmp/nsh-macos-story-main-node-delete-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::main_node_delete_test::deletes_only_the_selected_main_node_and_reconnects_incoming_links --nocapture
```

macOS AppKit 真窗口待验：唯一节点禁用、确认与取消、地图编号及冷启后的后继关系。

### 新增章节

在 Windows 或 macOS 点「新增章节」，填写标题并点「保存新章节」。新章节以未使用的 `chapter_N` ID 追加到资源库，复制当前章节第一张地图的图片，并在图中央创建未绑定游戏区域的起始节点，作为唯一主线站点。保存后直接打开新章节并暂停自动跟随；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideChapterAddTest`，证据 `story-guide-chapter-add-verification.json`。

[Apple Silicon 无窗口 CI #47743119046](https://github.com/yoyofx/superpoe/actions/runs/47743119046) 通过：仅追加 `chapter_2`；冷启读回来源章第一张地图原始字节和无区域绑定的中心起始节点，过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-chapter-add-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（来源章节的第一张地图与相邻地图及另一章同 ID 地图不同）：

```bash
export SUPERPOE_STORY_CHAPTER_ADD_EVIDENCE=/tmp/nsh-macos-story-chapter-add-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::chapter_add_test::appends_only_one_seeded_chapter_and_rejects_stale_revision --nocapture
```

macOS AppKit 真窗口复跑见[章节编辑验收](#macos-appkit-章节编辑验收)。

### 删除章节

在 Windows 或 macOS 选中章节后点「删除当前章节」并确认，程序只移除该章及其地图、节点和攻略，随后打开前一章；如果删的是第一章，就打开后一章。至少保留一章，取消不写盘。删除后暂停自动跟随，已删除章节的区域不再参与匹配。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideChapterDeleteTest`，证据 `story-guide-chapter-delete-verification.json`。

[Apple Silicon 无窗口 CI #47744759558](https://github.com/yoyofx/superpoe/actions/runs/47744759558) 通过：只移除所选章节及必要逗号，两次冷启读回保留章节和原图；唯一章节及过期版本未写盘。[证据与散列](../../docs/design/evidence/macos-story-guide-chapter-delete-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（从三个同名章节中依次删除中间章、第一章，并检查最后一章受保护）：

```bash
export SUPERPOE_STORY_CHAPTER_DELETE_EVIDENCE=/tmp/nsh-macos-story-chapter-delete-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact story_guide::chapter_delete_test::deletes_only_the_selected_story_chapter_and_keeps_at_least_one --nocapture
```

### macOS AppKit 章节编辑验收

本轮因没有可用的 Apple Silicon Mac，跳过新增和删除章节的 AppKit 真窗口验收。

如需补验，在已登录桌面的 Apple Silicon Mac（macOS 14+）退出其他 NSH 预览实例，用当前代码构建的 arm64 ZIP 执行：

```bash
python3 -B native/nsh-preview/smoke-macos.py \
  --story-chapter-edit /path/to/current-arm64.zip \
  --evidence /tmp/nsh-macos-story-chapter-edit-appkit.json
```

脚本验签后用临时 `HOME` 加载[两章三图夹具](fixtures/story-chapter-edit-macos.json)。按终端提示操作三次 AppKit 窗口：取消后新增「试验新章」，冷启核对绿色河图及中心标记，取消删除「河谷」后再确认删除，核对自动切到前一章「北岸」；再删除首章「北岸」，核对自动切到后一章「试验新章」。最后冷启检查剩余章节、地图、标记和删除按钮禁用。窗口观察由操作者确认；脚本独立核对每次保存后的完整攻略内容，以及取消和冷启前后的文件字节与修改时间。所有步骤通过后才写 `story-chapter-edit-verification.json`，每次启动的日志留在终端显示的临时目录。该真窗口结果单独归档；新增和删除章节的无窗口 CI 结果见上文。

### 剧情日志自动跟随

「剧情指引 → 选择 Client.txt」与计时器共用日志路径，无需打开或启动计时器。当前攻略库中已绑定的区域事件会自动切换章节、攻略节点和对应地图；没有绑定的区域会保留上一次匹配。暂停自动跟随后，可手动选择章节或路线节点，顶部仍更新最近一次匹配的区域；恢复后立即定位到该区域。重启时从日志末尾监听新行。

自动跟随真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -StoryGuideFollowTest`。隔离资源和日志夹具覆盖五个章节、同章换图、回到旧章、未知区域、手动浏览和冷开，证据 `story-guide-follow-verification.json`。

## 界面缩放（阶段 5）

「应用设置 → 界面缩放」默认 `100%`，范围 `80%–150%`，每档 `5%`。拖动滑块后松开即可应用，也可用方向键逐档调整。比例用于主窗口内容和应用内对话框，页面按缩放后的可用空间重新排布；天赋树和集市的嵌入区域随布局调整，构筑库中的操作、搜索和列表可以滚动查看。比例独立于系统 DPI，保存在 NSH 用户目录的 `ui-scale.v1.json`，冷启动自动读回。

Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -InterfaceScaleTest`。[窗口几何、文件指纹及原始报告](../../docs/design/evidence/windows-interface-scale-2026-12-09.json)。

## 构筑与设置备份（阶段 4）

在构筑库选择「导出备份」或「恢复备份」。`.spoe-backup` v1 包含已保存的构筑、界面语言、应用设置中的默认集市区服与退出确认，以及资料站。恢复需要确认：新增构筑与资料站，保留本地同 ID 构筑及同 ID／同 URL 资料站；只应用备份中存在的受支持设置。缺少设置或资料站的旧构筑备份仍可恢复。

恢复不含 PoB Code 的旧 Electron 构筑时，按原树版本读取随预览提供的天赋树目录，以 Electron「保存构筑副本」的规则生成完整 PoB XML。保留职业、升华、已分配节点、武器组节点和属性选择；旧树所能恢复的范围以 Electron 的 `.spoe` 导出为准。找不到对应版本资源、旧树无效或备份提供的 PoB Code 无效时，在确认前拒绝整份备份。Windows 真窗口已用 Electron `0.5.6` 重导的 `0.4` 树备份验证恢复和冷启动。见[完整 XML、样本及 `-LegacyBuildBackup` 复跑命令](../../docs/design/evidence/windows-legacy-build-backup-restore-2026-12-09.json)。

通过验证后，构筑和首选项一次原子写入 `build-library.v1.json`。旧 `settings.v1.json` 与 `reference-sites-v1.json` 留作读取回退。未保存的编辑、浏览器 profile、会话和凭据不进入备份。

`main.equipmentLibrary` 保存 NSH 双区集市收藏，含已规范化和待 PoB 转换的记录。仅有集市收藏时沿用 `superpoe-nsh-market-favorites` v1；含集市目录时使用 `superpoe-nsh-equipment` v8，保存两区目录树及收藏归属；包含集市归档收藏时使用 v9，按区服保存归档标记；包含集市收藏标签时使用 v10，包含集市收藏备注时使用 v11。继续读取旧装备备份，同键的本地标签与备注优先。来源链接按区服、赛季和查询 ID 重新生成。恢复保留同键的本地收藏、目录及归属，规范化装备重新经过 PoB 校验，跨区引用会拒绝整份恢复。装备和其他受支持数据在同一次原子写入中提交。从 Electron v3 的 `.spoe-backup` 可导入通过 PoB 往返的集市收藏，保留核对后的官方链接、历史挂牌价、归档状态、合规标签和备注；Electron 的 `items/market` 共用目录树复制到 NSH 的两个区服，收藏依照已校验的来源区服恢复到对应目录。同键冲突保留本地目录、收藏归属、归档状态、标签和备注；无效目录分支跳过，受影响的新收藏回到本区根目录。Windows 回环脚本的 `equipment-restore` 轮次覆盖 Electron v3 导入、归档、标签、备注、冲突保留及冷启动；`favorites-folder-backup` 轮次覆盖 NSH v8 导出、空配置恢复与冷启动。

同一备份入口从 Electron v3 导入每区多条可重放的官网搜索和对应目录。共用目录树恢复到两区，搜索只进原区和原赛季；同搜索码或同搜索条件的本地记录优先，保留其目录和顺序。已有对应 ID 或同级同名目录时合并到本地目录。只带搜索码或无效的条目跳过，无效分支里的有效搜索进入「未分组搜索」。每区最多 32 条搜索和 32 个目录，合并超限拒绝。恢复和冷读不联网，点选搜索卡片后才重放。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-market.py --electron-search-restore`（[验收证据](../../docs/design/evidence/windows-electron-search-restore-2026-12-07.json)）。

`main.marketMonitoring` 保存 NSH 双区 Live 购买目标的区服、赛季、搜索条件和优先级。`superpoe-nsh-live-targets` v4 保存源搜索关联及旧批次的原赛季；只含完成标记或独立 ID 时沿用 v3，其他备份沿用 v1（每区至多一个）或 v2（同区多个）。v1 按区服、v2 按区服／赛季／条件保留本地冲突记录；v3／v4 保留同 ID 的本地记录，并合并同区同赛季同条件的未完成目标，v4 也合并绑定同一收藏的未完成目标。恢复时找不到同区来源收藏则保留目标快照，后续新增收藏不会自动接替该来源。恢复后已完成目标仍为完成，未完成目标保持暂停，须手动启动。已删目标不导出；向原配置恢复旧备份时跳过同区同 ID 的已删目标。Live 连接、挂单历史和认证数据不进入备份。

带集市功能的预览可从 Electron v1／v2 监控备份导入多目标。仅恢复归属区服、赛季和原搜索来源可核对、且条件可重放的目标；界面统计无法恢复或重复的目标。保留本地冲突记录，迁入目标沿用优先级并保持暂停。Electron 的运行状态、批次、机会历史和监控设置不带入。

Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BackupTest`；双区收藏与 Live 目标备份回环：`python -B native/nsh-preview/smoke-market.py`。Electron 多目标迁入专项：`python -B native/nsh-preview/smoke-market.py --electron-live-restore`（[验收证据](../../docs/design/evidence/windows-electron-live-restore-2026-12-07.json)）。

主工具栏的「装备工作台」默认打开「全部装备」，左侧仍可切换「构筑来源」「集市收藏」和「自定义来源」。构筑装备库和自定义装备的原快捷入口会打开同一工作台的对应来源。「集市收藏」按区服读取本地收藏及目录，可离线浏览、搜索，也可编辑收藏的标签、备注和目录归属，或归档、删除收藏；查价及收藏的其他管理操作仍可在官方集市入口使用。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchTest`，证据 `equipment-workbench-verification.json`。

在「装备工作台 → 集市收藏」选定区服后，点击「新建收藏目录」，输入名称并点击「创建收藏目录」。新目录建在当前目录下，保存后停留在当前目录，已有收藏归属不变。工作台与「官方集市 → 装备仓库」共用本区目录树；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchMarketFolderCreateTest`（[双区冷启动验收证据](../../docs/design/evidence/windows-equipment-workbench-market-folder-create-2026-12-09.json)）。

打开本区已有收藏目录后，可点击「重命名收藏目录」并保存新名称。当前路径立即更新，目录层级与收藏归属保持原样。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchMarketFolderRenameTest`（[双区冷启动验收证据](../../docs/design/evidence/windows-equipment-workbench-market-folder-rename-2026-12-09.json)）。

打开本区已有收藏目录后，也可点击「删除收藏目录」。确认框会显示所选目录和提升规则；确认后返回上一级，直属子目录和收藏移到该级，更深的目录与收藏保持原归属。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchMarketFolderDeleteTest`（[双区冷启动验收证据](../../docs/design/evidence/windows-equipment-workbench-market-folder-delete-2026-12-09.json)）。

在收藏目录内点击「移动收藏目录」，浏览本区目标后点「将目录移到此处」。当前父目录、所选目录自身和后代不可确认；移动成功后进入新路径，子目录和收藏仍随原目录保留。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchMarketFolderMoveTest`（[双区冷启动验收证据](../../docs/design/evidence/windows-equipment-workbench-market-folder-move-2026-12-09.json)）。

在本区根目录或已有目录内，直属子目录达到两个时可点击「调整目录顺序」。使用「上移」或「下移」调整后点击「保存目录顺序」；保存只修改本区这组同级目录的顺序。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchMarketFolderOrderTest`（[双区冷启动验收证据](../../docs/design/evidence/windows-equipment-workbench-market-folder-order-2026-12-09.json)）。

总览在同一网格显示构筑、自定义以及当前区服的集市收藏，包含各级目录里的装备。同名或同指纹条目仍按来源分别显示。切换国服／国际服只替换集市卡片，并清除旧区服选择；归档条目默认隐藏。选中卡片可看到来源目录，点「定位到来源目录」可进入对应来源、目录及区服，自动选中并滚动到该装备。编辑和打开原始来源可继续在对应来源页操作。 Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchOverviewTest`（[验收证据](../../docs/design/evidence/windows-equipment-workbench-overview-2026-12-09.json)）。

「全部装备」可输入名称、底材或词缀。搜索沿用 Electron 工作台规则：忽略大小写和首尾空白，在单个字段内匹配完整子串。保存的标签、备注及直接所属目录名也可命中。集市可搜索已保存的原语言词缀，待 PoB 转换的收藏也可按快照原文命中。切换区服会保留搜索词，仅搜索该区的收藏；从结果可直接定位到原来源目录。 Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchAffixSearchTest`（[验收证据](../../docs/design/evidence/windows-equipment-workbench-affix-search-2026-12-09.json)）。

三类来源的装备在当前目录内以固定尺寸卡片显示，列数随可用宽度变化。卡片显示装备名称和底材；构筑和自定义卡片仍可打开原生详情，集市卡片显示规范化状态和已保存的价格。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchGridTest`，证据 `equipment-workbench-grid-verification.json`。

鼠标在装备卡片上停留或用 Tab 聚焦时，可查看原生装备提示。提示读取当前条目的 PoB 文本、来源、标签和备注；集市收藏另显示区服、赛季及已保存价格，未规范化的收藏显示本地快照词缀。切换目录、来源或区服会清除旧提示。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchTooltipTest`，证据 `equipment-workbench-tooltip-verification.json`。

Alt+点击装备卡片，可把装备固定到独立的原生详情窗。可拖动系统标题栏或用右上角的关闭按钮退出；换目录、来源或区服不会替换已固定的装备，再次 Alt+点击会在同一窗口显示新装备。窗口显示稀有度、分组词缀、来源及条目已有的等级、品质、标签、备注和价格。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchDetailWindowTest`，证据 `equipment-workbench-detail-window-verification.json`。

在任一来源单击卡片后，可用「编辑装备标签」逐行修改。显式保存会去掉空行、首尾空白和重复标签；保存空白可清除标签，取消不写盘。构筑、自定义和集市各自保存，集市按区服隔离。自定义标签可从 Electron v3 备份导入；含自定义标签且无自定义备注的 NSH 装备备份使用 `superpoe-nsh-equipment` v13，恢复冲突时保留本地条目及其标签。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchTagsTest`，证据 `equipment-workbench-tags-verification.json`。

在任一来源单击卡片后，也可用「编辑装备备注」录入多行文本。保存统一换行、去掉首尾空白，保留内部缩进；保存空白可移除备注，取消不写盘。备注按来源保存，集市按区服和挂单 ID 隔离。自定义备注可从 Electron v3 备份导入；含自定义备注的 NSH 装备备份使用 `superpoe-nsh-equipment` v14。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchNotesTest`，证据 `equipment-workbench-notes-verification.json`。

在任一来源单击卡片后，点击「移动到目录」，浏览本来源的目录（集市限当前区服），再点「移动到此处」。可选根目录；当前目录不可重复确认。浏览目标不写盘，取消会返回原选中条目；切换集市区服会退出未确认的移动。确认后只更新该条目的目录归属。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchMoveTest`，证据 `equipment-workbench-move-verification.json`。

在任一来源单击卡片后，可点击「删除装备」。确认面板显示条目名称，集市收藏还会标明区服。取消或在确认时切换区服不写盘；确认后只删除该装备库条目及其标签、备注、归档状态和目录归属，保留原构筑及其他来源和区服的条目。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchDeleteTest`，证据 `equipment-workbench-delete-verification.json`。

在任一来源单击卡片后，可用「归档装备」将其从默认列表隐藏。点击「显示归档装备」，可在原目录看到带「已归档」标记的卡片，选中后点击「取消归档装备」即可恢复默认可见。显示与隐藏开关不写盘，归档状态跨重启保留，集市按区服和挂单 ID 隔离。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchArchiveTest`，证据 `equipment-workbench-archive-verification.json`。

在装备工作台选中构筑装备后，在有效来源旁点「打开来源」可打开对应的本地构筑；选中集市收藏后，点「打开来源」会在对应区服的官方集市页打开该收藏保存的赛季和搜索结果。缺失构筑、无有效搜索记录或自定义手动条目不提供跳转。集市跳转只打开原结果页，不重新发起 Search 或 Fetch。Windows 隔离真窗口回环复跑：`python -B native/nsh-preview/smoke-market.py --equipment-workbench-source`，证据 `equipment-workbench-source-verification.json`。

在任一来源选中卡片后，可点「查看原始文本」，在只读面板中查看已保存的完整 PoB 文本。集市收藏按区服和挂单 ID 读取；没有 PoB 原文时显示明确提示。切换卡片、目录、来源或区服会关闭旧面板。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -EquipmentWorkbenchOriginalTextTest`，证据 `equipment-workbench-original-text-verification.json`。

选中带 PoB 原文的卡片后，点「集市找相似」可将选中装备带入集市查价面板。构筑和自定义装备使用设置中的默认区服，赛季需手动填写；集市收藏使用原区服并预填原赛季。可确认词缀及上下限后搜索，也可直接按底材、稀有度和已选筛选条件搜索。打开草稿不会发送 Search 或 Fetch，切换区服会清空旧草稿。Windows 隔离真窗口双区回环复跑：`python -B native/nsh-preview/smoke-market.py --equipment-workbench-similar`，证据 `equipment-workbench-similar-verification.json`。

Electron v3 的「自定义」根中带 `manual` 来源的 PoB 装备可通过同一备份入口导入，保留新条目的归档状态、标签和备注。在主工具栏点「自定义装备」查看底材、稀有度和原文。相同 ID 或指纹保留本地；指纹错误或无法无损重放的条目跳过。自定义目录、嵌套关系及装备归属一起恢复；同 ID 的本地目录保留，无法恢复目录的装备进入自定义根目录。可以进入子目录、返回上一级或根目录。只有自定义装备和目录、没有归档条目、标签或备注时，NSH 备份使用 `superpoe-nsh-equipment` v2，兼容读取无目录 v1。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentBackupTest`。

在「自定义装备」的根目录或已有子目录点击「新增自定义装备」，粘贴 PoB 物品文本，预览 LuaJIT 规范化结果，再点「保存自定义装备」。无法无损解析的文本不可保存；改动输入后须重新预览。相同指纹的自定义装备保留原条目和目录，不影响其他来源根的同指纹装备。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentCreateTest`，证据 `custom-equipment-create-verification.json`。

打开自定义装备详情后点击「编辑 PoB 装备文本」。原文会预填，预览后点击「保存装备更改」。保存保留条目 ID 和目录；过期草稿或与同根其他装备重复的文本会被拒绝。取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentEditTest`，证据 `custom-equipment-edit-verification.json`。

在自定义装备详情点击「归档装备」后，该条目默认隐藏。点击「显示归档装备」可查看带「已归档」标记的条目并取消归档。状态跨重启保留，条目仍在原目录。含自定义归档条目但无自定义标签或备注时，装备备份使用 `superpoe-nsh-equipment` v12；同 ID 或同指纹冲突时保留本地归档状态。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentArchiveTest`，证据 `custom-equipment-archive-verification.json`。

在自定义装备详情点击「移动装备」，浏览到自定义根目录或已有子目录，再点「移动到此处」。移动只保存条目的目录归属，归档状态不变；取消会回到原条目且不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentMoveTest`，证据 `custom-equipment-move-verification.json`。

在「自定义装备」的根目录或已有目录点击「新建目录」，输入名称后点「创建目录」。新目录归属于当前目录，重启后保留层级；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentFolderCreateTest`，证据 `custom-equipment-folder-create-verification.json`。

进入自定义目录后点击「重命名目录」，修改预填的名称并保存。目录 ID、子目录和装备归属保持原样；固定的自定义根不可重命名，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentFolderRenameTest`，证据 `custom-equipment-folder-rename-verification.json`。

进入自定义目录后点击「删除目录」并确认。该目录中的装备和直接子目录移到上一级，子目录内的装备及更深层的目录仍保留原有归属。固定的自定义根不可删除，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentFolderDeleteTest`，证据 `custom-equipment-folder-delete-verification.json`。

进入自定义目录后点击「移动目录」，选择自定义根或同来源的另一个目录，再点「移动到此处」。不能选择当前父目录、目录自身或其任意后代。移动保留子目录及装备归属，取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentFolderMoveTest`，证据 `custom-equipment-folder-move-verification.json`。

自定义根或某个目录下有至少两个直接子目录时，点击「调整目录顺序」，上移或下移后点「保存目录顺序」。顺序跨重启保留，目录层级及装备归属保持原样；取消不写盘。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentFolderOrderTest`，证据 `custom-equipment-folder-order-verification.json`。

Electron v3 的「构筑」根可恢复带 `pob-import` 或 `equipment-favorite` 来源的未归档 PoB 装备。「构筑装备库」显示 PoB 原文、来源构筑和物品引用；来源构筑已恢复时可打开原构筑。构筑文件夹层级与装备归属一起恢复，可在原生页按目录浏览；同 ID 保留本地目录，跨根引用不建立关联。含构筑目录的备份使用 `superpoe-nsh-equipment` v4，仍可读取 v1–v3。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentBackupTest`。

打开构筑后，可以在「构筑装备库」选中已恢复的装备，点「在当前构筑试穿」，再选 PoB2 返回的槽位查看指标前后值与差值。试穿不保存或应用装备。如需使用结果，在选定槽位后点击「替换所选槽位」并确认；执行前会核对构筑会话、版本和当前装备组。这只编辑当前构筑，之后仍需点击「保存构筑」。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LibraryEquipmentApplyTest`（替换）或 `-LibraryTryOnTest`（只读试穿）。

整理已恢复的构筑装备时，在详情点「移动装备」，浏览至构筑根目录或子目录后点「移动到此处」。移动立即保存目录归属，PoB 文本及来源引用保持原样。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentMoveTest`。

可在构筑装备库当前目录点「新建目录」，输入名称后创建一级目录或子目录。保存后可立即把装备移入新目录。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentFolderCreateTest`。

进入构筑装备库的目录后，点「重命名目录」并保存新名称。重命名保留目录 ID、子目录和装备归属。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentFolderRenameTest`。

进入构筑装备库的目录后，点「删除目录」并确认。直接子目录和该目录下的装备移到上一级，更深层的归属关系保持不变。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentFolderDeleteTest`。

构筑装备库支持按当前目录直接收录的装备名称或底材搜索。进入其他目录会保留搜索词并更新结果；点「清除装备搜索」恢复列表。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentSearchTest`。

构筑装备详情可点「编辑装备标签」，每行输入一个标签，点「保存装备标签」提交。清空后保存可移除全部标签。含标签的备份使用装备载荷 v5。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentTagsTest`。

构筑装备详情可点「编辑装备备注」，保存多行文本；清空并保存可移除备注。含备注的备份使用装备载荷 v6。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentNoteTest`。

构筑装备详情可点「归档装备」。归档条目默认从列表和搜索结果隐藏；点「显示归档装备」可在原目录查看并取消归档。含归档构筑装备的备份使用装备载荷 v7。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentArchiveTest`。

构筑装备详情可点「删除装备」，确认后从库中移除该条目及附属数据，原构筑不变。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentDeleteTest`。

构筑装备有多条来源时，可在某条来源旁点「移除来源」并核对后确认。最后一条来源受保护，移除其他来源不会改变装备本体或来源构筑。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentRemoveSourceTest`。

进入构筑装备目录后点「移动目录」，选择构筑根或另一个同根目录并确认。子目录和装备会随目录保留原归属。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentFolderMoveTest`。

构筑根或目录内有多个子目录时，可点「调整目录顺序」，逐项上移或下移后保存。排序保留原目录层级及装备归属。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentFolderOrderTest`。

在构筑工作台的「装备」页选中有装备的槽位后，可点「收藏当前槽位装备」。构筑装备库保存 PoB 装备文本及构筑、装备组、物品和槽位引用；已有相同装备时只补充来源。同一槽位重复收藏不写盘，收藏也不保存或编辑原构筑。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BuildEquipmentFavoriteSlotTest`。

## Windows x64 独立预览包（阶段 4）

安装上面的构建依赖以及 Python 3.11+，在仓库根目录运行：

```powershell
python -B native/nsh-preview/package-windows.py
```

默认输出 `native/nsh-preview/target/superpoe-nsh-preview-<版本>-windows-x64.zip`。完整解压到一个新目录，再运行其中的 `superpoe-nsh-preview.exe`。发行 EXE 从同目录的 `resources` 加载随包的 LuaJIT、PoB 与天赋树；目标机器无需仓库、Node.js 或 Rust。天赋树与集市需要 Windows WebView2 Runtime。打包时逐项校验 LuaJIT 及 Lua bundle 的清单散列；若工作区文本使用 CRLF，仅将恢复为正确散列的 LF 内容写入 ZIP。

包可与 Electron 并行解压运行；它使用独立应用 ID `com.yoyofx.superpoe.nshpreview` 与 `%APPDATA%\SuperPoE2 NSH Preview`。ZIP 可手动解压运行，也可用于生成当前用户安装器。复验解压目录中的版本：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -Packaged -Exe 'C:\Preview\superpoe-nsh-preview.exe'
```

### 独立预览更新

解压版在「应用设置」显示当前版本。配置频道的包可检查更新，再选择安装并关闭。校验、解压和替换程序及配套资源均成功后才关闭窗口，随后从原路径重新打开即可。构筑有未保存更改时仍需确认。更新目录必须是专用解压目录，用户数据继续保存在独立的 APPDATA 下。已有未配置频道的预览版需要先解压一个配置了频道的新包。

配置签名更新源后，可在「应用设置」保存自动检查间隔：`0` 关闭（默认），`1–1440` 为分钟数。首次检查从启动读到设置或保存新间隔后计时，此后从上次检查完成后重新计时；手动检查仍可用。自动检查只核验清单并提示可用版本，下载和安装须确认。间隔独立保存在 NSH 用户目录的 `preview-update-preferences.v1.json`。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-update.py --interval`，使用真实的一分钟间隔，约两分钟内等候两次检查，证据 `update-interval-verification.json`。

「应用设置 → 导出诊断日志」通过原生另存对话框写出 `SuperPoE2-NSH-diagnostics.json`。文件只包含应用版本、平台、架构、调试构建标志及本次运行最近最多 256 条白名单事件（操作、时间和宿主调用成败）。它不读取原始日志、会话文件或构筑记录，不包含输入、输出、错误正文或本地路径。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -DiagnosticExportTest`，证据 `diagnostic-export-verification.json`。

Windows 预览可以在「应用设置」切换发行／开发更新通道，默认发行。程序只提供本包已配置的通道；若保存的通道在新包中未配置，则停止检查，等待用户显式切换。选择保存在 `preview-update-channel.v1.json`，不影响检查间隔。切换清除旧通道的更新提示；下一次手动或自动检查只访问所选通道。切回发行不会自动降级。

发行通道使用 `SUPERPOE_NSH_UPDATE_URL` 与 `SUPERPOE_NSH_UPDATE_PUBLIC_KEY`；开发通道使用 `SUPERPOE_NSH_UPDATE_DEV_URL` 与 `SUPERPOE_NSH_UPDATE_DEV_PUBLIC_KEY`。每对值分别是该通道 NSH 专用 HTTPS `latest.json` 地址和 Ed25519 原始 32 字节公钥的 Base64，均编入程序，配置任意一对即可打包。每个通道的更新包、清单及签名必须同源且不重定向；按通道分别签名和发布，私钥使用离线 PEM，不进入程序或站点。

```powershell
python -B native/nsh-preview/package-windows.py --for-update
node native/nsh-preview/sign-windows-update.mjs <版本> <更新ZIP路径> <私钥PEM路径> <空的暂存发布目录>
```

将更新 ZIP 和生成的 `latest.json`、`latest.json.sig` 一起发布；ZIP 保持生成清单时的原文件名。独立下载入口仍发布普通解压 ZIP。更新只接受更高版本、匹配的 NSH 应用 ID、正确的签名以及通过 SHA-256 和大小校验的整包。

Windows 真窗口本地更新复跑：`python -B native/nsh-preview/smoke-update.py`。测试构建用临时签名密钥和回环 HTTP；发行构建只接受 HTTPS。

Windows 双通道真窗口复跑：`python -B native/nsh-preview/smoke-update.py --channels`。夹具使用两个独立回环端口及签名密钥，验证默认发行、切换、冷开恢复开发通道、自动和手动只检查所选源，以及拒绝用发行密钥给开发清单签名的结果。证据 `update-channels-verification.json`。

### 当前用户安装器

Windows 上安装 NSIS 3，使 `makensis` 可从 PATH 调用（也可传 `--makensis`），然后从已验收的 ZIP 生成安装器，无需重编译 Rust：

```powershell
python -B native/nsh-preview/installer-windows.py --zip native/nsh-preview/target/superpoe-nsh-preview-0.1.0-windows-x64.zip
```

默认生成 `native/nsh-preview/target/superpoe-nsh-preview-0.1.0-windows-x64-setup.exe`。安装无需提升权限，程序位于 `%LOCALAPPDATA%\Programs\SuperPoE2 NSH Preview`，开始菜单和「已安装的应用」中均显示 **SuperPoE2 NSH Preview**。卸载只删除安装器部署的文件、自己的快捷方式和登记，保留 NSH 用户数据。同一 NSIS 安装位支持覆盖升级；使用较早的安装包回退时须在安装器中明确确认。先关闭预览窗口，再运行相应版本的安装器。安装器按文件清单更换程序与资源，保留未纳入清单的文件以及 APPDATA 中的 NSH 数据。保留兼容的当前配置时，回退只替换程序，用户数据格式不会随之降级。

从较新的安装版本回退时，请使用当前打包脚本从旧 ZIP 生成的安装器。确认回退后，在 **Rollback profile** 页可留空以保留通过 v1 预检的当前配置，或选择迁入前另存的 NSH 配置目录。冻结版 `0.1.0` 会拒读带 Live 优先级的配置，也无法完整保留多目标和新版搜索目录；预检未通过时，安装器会停在选择页。[原始兼容性实测](../../docs/design/evidence/windows-installed-electron-mixed-restore-2026-12-07.json)记录了旧版拒读的原因。

选择旧副本后，安装器会复制其中的 `build-library.v1.json` 和存在的 v1 设置、资料站、双区搜索／Live 文件；所选目录不改写，浏览器资料、缓存和密钥不复制。当前整个配置目录原样保留为 `%APPDATA%\SuperPoE2 NSH Preview.kept-…`，安装完成时显示路径。再次升级不会自动切换配置；如需恢复保留的新版数据，先关闭预览，将当前配置目录另存，再把保留目录改回 `SuperPoE2 NSH Preview`。 见[安装版回退验收](../../docs/design/evidence/windows-nsis-profile-rollback-2026-12-07.json)。

从最初不带安装清单的 0.1.0 安装包直接升级时，打包须另外传入 `--legacy-zip <原 0.1.0 ZIP>`。安装器会核对已安装 EXE 的散列，再采用该包的清单。`--version` 可指定打包版本，默认取 `Cargo.toml`；回退使用由新版打包脚本生成的旧版安装器。

使用 `smoke-installer.ps1 -Setup <安装器路径> -ElectronExe <现有 Electron EXE 路径>` 可在空闲的预览安装槽复验安装、启动和卸载。用例前后比较 Electron 程序与用户数据的文件散列；可用 `-ElectronData` 指定现有的 Electron 数据目录。传入 `-UpgradeSetup`、`-RollbackSetup`、`-UpgradeZip` 和 `-RollbackZip` 可继续验证覆盖升级、取消降级、确认降级和卸载；此用例使用 0.1.0 / 0.1.1。

## macOS Apple Silicon 预览包（阶段 4）

在 Apple Silicon、macOS 14+ 上使用原生 arm64 Python 3.11+、Xcode Command Line Tools、Rust stable（至少 1.97）和仓库的 Node/npm 依赖。在仓库根目录运行：

```sh
rustup target add aarch64-apple-darwin --toolchain stable
python3 -B native/nsh-preview/package-macos.py
python3 -B native/nsh-preview/smoke-macos.py --zip native/nsh-preview/target/superpoe-nsh-preview-0.1.0-macos-arm64.zip
```

构建入口显式指定 arm64 和最低系统 macOS 14。ZIP 内是一份 ad-hoc 签名的 `SuperPoE2 NSH Preview.app`，含原生 NSH AppKit 宿主、锁定 LuaJIT 与 PoB 资源。独立数据目录为 `~/Library/Application Support/com.yoyofx.superpoe.nshpreview`。此包面向本地实机验收，当前接入原生构筑、设置、备份及资料站。天赋树按需挂载独立的非持久 WKWebView，由 `superpoe-tree://local/index.html` 加载包内资源，复用 Windows 的快照与编辑协议。官方集市可切换国服／国际服，各使用固定 UUID 的持久 WKWebsiteDataStore；官网登录弹窗继承来源区服，清理只针对当前存储。Mac 提供官网浏览、登录、会话清理及双区搜索快照。先在官网运行搜索，停在当前结果页再点「保存当前搜索」；点「恢复已保存搜索」时用本区官网会话重新 Search，并用 Fetch 核验一条挂单，有效空结果也可打开。搜索条件按区服保存在 `market-searches`，不保存登录参数或 Cookie。在结果页点「读取当前挂单」，再按行号收藏；Rust 使用当前区服的官网 Fetch 验证挂单后，保存到本区「装备仓库」。无损 PoB 往返通过的记录标为 PoB 装备，其余保留为待转换。Mac 集市收藏和各区生效的搜索快照均可写入 `.spoe-backup`；搜索备份恢复待 Mac 真窗口验收。双区原生查价支持粘贴装备文本或从已规范化收藏带入草稿，选择赛季后手动提交；按底材和稀有度查询，并显示本区官方 Fetch 核验的报价。草稿不会在切区时自动改绑。也可点「识别查价词缀」，预览无歧义的单数值显式词缀；手动确认后先校验本区官方 Stat ID，再发 Search。未通过校验时不会自动改为底材查价；简繁中文高级装备文本也可审阅明确标记为普通前缀／后缀的单数值词缀。Live 支持从本区不同的已保存搜索创建目标，手动启动后各自在本区 WKWebView 的隔离上下文执行 Search → Live → Fetch，切区或离开集市时继续在本区运行；同区多目标待 Mac 真窗口验收。目标可备份，重启和恢复后保持暂停。已开放只读通货行情，复用 Windows 的两区分类、搜索、排序、计价切换、来源明细及独立缓存。Live 机会浮窗复用 NSH 原生面板，Mac 侧以 `NSWorkspace` 的前台应用识别 PoE2；AppKit 真窗口待实机验收。Mac 游戏内取物可用 `--price-hotkey` 启用；真实游戏和 AppKit 另行验收。Developer ID 签名及 notarization 待发行验收。

### Mac 更新与实机验收

macOS 预览在 Finder 中声明为 `.spoe` 的备用查看器。使用「打开方式 → SuperPoE2 NSH Preview」打开构筑；冷启动加载文件，运行中交给现有窗口，需要替换未保存构筑时先询问。打开的文件是未保存草稿。预览不设置系统默认打开方式。

在已登录的 Apple Silicon 桌面复验 Finder 交接（用 Launch Services 显式指定预览包）：

```sh
python3 -B native/nsh-preview/package-macos.py
python3 -B native/nsh-preview/smoke-macos.py --finder-open native/nsh-preview/target/superpoe-nsh-preview-0.1.0-macos-arm64.zip --evidence /tmp/nsh-macos-finder-open.json
```

脚本使用隔离 `HOME` 和两份临时构筑，分别检查冷开、在原窗口取消替换、再次交接后确认替换。脚本核对两份导出的完整 PoB XML、源文件散列及进程 ID；窗口观察由操作者确认。无窗口 CI 单独检查包内关联声明，并将启动前及运行中的文件 URL 喂入 NSH 引擎，核对监听器、宿主读取及构筑解析，不替代 Finder 或 AppKit 真窗口验收。

#### 实时过滤器 AppKit 隔离验收

在已登录的 Apple Silicon 桌面，用原生 arm64 Python 3.11+ 运行。使用 [Actions #48022945948 的候选包](https://github.com/yoyofx/superpoe/actions/runs/48022945948/artifacts/16151938937)（下载的外层 artifact 或里面的 arm64 ZIP 均可），以及 [Windows 行内 ZIP 证据](../../docs/design/evidence/windows-live-filter-row-zip-2026-12-08.json)中归档的 `windows-live-filter-row-zip-logs.zip`。脚本核对两个输入的散列，可直接使用候选包，无需重建。

```sh
python3 -B native/nsh-preview/smoke-macos-live-filter.py \
  --zip "$HOME/Downloads/preview-arm64-artifact.zip" \
  --fixture "$HOME/Downloads/windows-live-filter-row-zip-logs.zip"
```

按终端提示操作脚本启动的窗口。验收复用两区两赛季的四个同名方案和 Windows 参考正文。AppKit 操作者观察行菜单、保存面板、目录选择器和安装／重新生成确认；脚本逐字节核对四份 ZIP 正文，核对取消前后的指纹、确认后所选路径的正文及安装记录，并检查冷启动后的可管理路径。脚本使用新建的隔离 `HOME`、合成报价及游戏目录，两区自动刷新均暂停。运行成功后在终端打印的目录生成 `macos-live-filter-appkit-verification.json` 和独立日志包。

可以用同一命令加 `--prepare-only` 在 Windows 或 macOS 预检包和夹具；该模式写出 `preflight.json`，不启动 AppKit。每次运行使用新目录，可用 `--work-dir` 指定。真实游戏加载、焦点和输入法另行验收。

双区集市另做真窗口验收：分别打开官网并登录，确认弹窗仍属来源区服；冷启动后分别确认两区登录状态，再清理其中一区并确认另一区仍可使用。每区再用不同条件保存搜索，重启后分别恢复，观察是否进入各自的结果页；各收藏一条挂单，确认切区及重启后只在本区仓库出现。分别手动启动 Live，确认切区与离开集市后仍能核验新挂单；停止后不再收到挂单。记录区服、步骤和结果，勿记录 Cookie、凭据或完整跳转 URL。

独立的 [NSH macOS Preview workflow](../../.github/workflows/nsh-macos.yml) 在 GitHub Actions 的 arm64 macOS runner 构建 ZIP，并用 `--verify-only` 验签、检查包结构和 WKWebView 树资源、运行包内 LuaJIT fixture，并从签名的应用二进制核对两区持久 WebKit 存储与弹窗配置校验，再上传 `superpoe-nsh-preview-macos-arm64` artifact。该任务适用于相关推送、PR 和手动触发，无需发布密钥；另外运行 `node native/nsh-preview/smoke-market-search.mjs` 、`node native/nsh-preview/smoke-market-favorites.mjs` 和 Rust `market_` 测试，离线验证双区搜索与收藏，包括拒绝跨区引用和 Fetch 挂单 ID 不匹配时不写盘；`node native/nsh-preview/smoke-market-live.mjs` 用离线时钟、HTTP 和 WebSocket 夹具验证双区鉴权、退避重连及停止后无后续请求。Rust `price_check::tests` 另使用锁定 LuaJIT 解析真实装备原文，再用离线官方 API 夹具验证两区底材及词缀报价，并确认过期／跨区草稿和未通过本区 Stats 校验的过滤器不会触发 Search。真窗口官网搜索、登录及应用内更新单独实机验收。

「应用设置」可选择发行／开发更新通道，默认发行。选择保存在 `preview-update-channel.v1.json`；切换清除旧通道的更新提示，下一次手动或自动检查只访问当前通道。已选通道未配置时暂停检查。确认安装后验证 ZIP 并暂存，在 AppKit 退出后使用 NSH 0.7.2 整包换装。打包时用 `SUPERPOE_NSH_MACOS_UPDATE_URL` 和 `SUPERPOE_NSH_MACOS_UPDATE_PUBLIC_KEY` 配置发行源；用 `SUPERPOE_NSH_MACOS_UPDATE_DEV_URL` 和 `SUPERPOE_NSH_MACOS_UPDATE_DEV_PUBLIC_KEY` 配置开发源。每对值为该通道专用的 HTTPS `latest.json` 与 Base64 编码的 32 字节 Ed25519 公钥。将 ZIP、签名和清单放在同一源；各通道单独签名。清单生成命令：

```sh
node native/nsh-preview/sign-macos-update.mjs 0.1.0 /path/to/superpoe-nsh-preview-0.1.0-macos-arm64.zip /path/to/private.pem /path/to/empty-feed-directory
```

arm64 CI 另跑 `python3 -B native/nsh-preview/smoke-macos.py --local-update --verify-only`：使用同一临时签名源和 NSH 更新器核心，在无窗口模式比对坏签名后的旧包、有效更新后的候选包及隔离 `HOME` 里的数据。`superpoe-nsh-preview-macos-update-verification` 产物只记录版本、散列及回环请求路径；此结果不覆盖 AppKit 更新按钮或退出时机。

双通道无窗口 CI：`python3 -B native/nsh-preview/smoke-macos.py --update-channels --verify-only`。两个回环端口使用独立 Ed25519 密钥，核对切换清除旧提示、冷启动恢复开发、拒绝用发行密钥签名的开发清单、显式切回发行后才访问发行源。CI 上传 `superpoe-nsh-preview-macos-update-channels-verification`，不覆盖 AppKit 交互或自动检查计时。

双通道 AppKit 真窗口：在已登录的 Apple Silicon 桌面和交互终端运行 `python3 -B native/nsh-preview/smoke-macos.py --update-channels --evidence /tmp/nsh-macos-update-channels-appkit.json`，按提示核对窗口中的默认通道、切换、重开和提示。脚本另核对请求轨迹、选择落盘和应用包未改写；证据将窗口观察标为人工确认。

实机回环无需发布地址或发行密钥：`python3 -B native/nsh-preview/smoke-macos.py --local-update`。脚本自建临时密钥与回环源，打包两个测试版本，并从仓库外启动应用副本。按终端提示观察窗口，导入／保存 fixture，确认坏签名被拒绝、有效升级能退出并冷启动。脚本自动检查包签名、架构、锁定 LuaJIT、升级前后 EXE 和保存数据 SHA-256；手动 UI 观察与自动文件检查分开记录在临时目录的 `verification.json` 和应用日志中。回环 HTTP 只在测试构建启用。当前没有 Apple Silicon 实机运行记录。

## 原生通货行情（阶段 3）

「通货行情」使用与官方集市共用的区服选择。Rust 对国服请求 poecurrency.top 汇总，对国际服从 poe2scout 发现当前普通赛季后请求参考通货与交易对。界面显示第三方来源、获取时间、可搜索的参考价，以及可用时的崇高石／神圣石换算；无需网页登录。

macOS 同样可从原生工作区进入「通货行情」，使用系统 HTTPS 读取器访问既有数据源，报价和赛季缓存仍位于 NSH 用户目录 `currency-market-v1`。无窗口复跑：`node --import tsx native/nsh-preview/compare-currency-snapshots.mjs --headless`。脚本使用 `fixtures/currency-replay-2026-12-06.json.gz` 中此前保存的公开源响应字节，核对两区原币种、双单位折算和缺价，并确认第二次读取只使用同区缓存。AppKit 真窗口独立验收。

两区独立保存最后成功快照。10 分钟内可直接使用近期缓存；刷新失败时最多回退到 24 小时内本区的快照并明确标记。无有效报价的响应不会覆盖缓存。行情页和请求均不创建 WebView。

「按分类筛选」从当前行情快照列出分类及其条目数，可与通货搜索同时使用。切换区服或行情快照的赛季变化时会恢复「全部分类」，同一快照的筛选不请求行情服务。分类筛选 Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --categories`，证据为 `currency-category-verification.json`。

价格默认从高到低，点击「价格 ↓／↑」可切换升降序。排序按未舍入的有效报价，缺价条目始终置底；与搜索、分类及两种显示货币可同时使用。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --price-sort`，证据 `currency-price-sort-verification.json`。

点击通货名称可查看该行的来源、赛季、原始报价及两种计价单位的换算。国际服显示采用的报价对和可用成交／库存指标，国服显示来源时间及当前买卖报价（汇总接口不提供赛季字段）。详情随当前快照读取，不额外访问供应商。Windows 双区隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --source-details`，证据 `currency-source-details-verification.json`。

国服报价详情另显示上游提供的 12 小时和 24 小时买卖均价，保留原报价单位。一个时段只有一侧有效时，另一侧显示「—」；两侧均无有效值时隐藏该时段。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --period-averages`，证据 `currency-period-averages-verification.json`。

国服买入／卖出涨跌直接显示上游 `buy_avg_ratio`／`sell_avg_ratio` 的百分比。正值带 `+`，负值保留 `-`，零值显示 `0%`；单侧缺失显示「—」，双侧缺失则隐藏。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --changes`，证据 `currency-changes-verification.json`。

国服前次买入价使用上游 `prev_buy1` 和原报价单位，前次买入时间原样显示 `prev_buy1_datetime` 的内容。仅缺一项时显示「—」，两项均缺失时隐藏该组。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --previous-buy`，证据 `currency-previous-buy-verification.json`。

国服报价详情显示上游 `anomaly_count` 和 `error_info`。`0` 是有效次数；无效次数或空白说明视为缺失。仅缺一项时显示「—」，两项均缺失时隐藏该组。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --anomalies`，证据 `currency-anomalies-verification.json`。

国服昨日买卖均价直接读取 `buy_avg_yesterday` 和 `sell_avg_yesterday`，使用原报价单位。单侧缺失显示「—」，双侧缺失隐藏昨日组，无须从 24 小时均价推算。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --yesterday`，证据 `currency-yesterday-verification.json`。

国际服「选择通货行情赛季」读取 poe2scout 验证过的普通赛季目录，可以选择历史赛季或恢复「自动选择赛季」。手选会在重启后恢复；刷新失败只显示同区同赛季的最后成功快照，没有同赛季缓存则显示失败。旧版国际服缓存仅在自动模式并核对目录当前赛季名称后可复用。Windows 隔离真窗口复跑：`python -B native/nsh-preview/smoke-currency.py --seasons`，证据 `currency-season-verification.json`。

真窗口回归：`python -B native/nsh-preview/smoke-currency.py`。夹具分别模拟两家来源、硬核与普通赛季、不同参考价及 HTTP 503。Windows 真窗口实测通过双区隔离、崇高石／神圣石换算、仅本区缓存降级及重启保留；未创建 WebView，也未传送 Cookie 或 Authorization。

Windows 同区同赛季报价对照：`node --import tsx native/nsh-preview/compare-currency-snapshots.mjs <国服采集目录> <国际服采集目录>`。输入为已有两区实网报价验收的上游采集目录；脚本校验响应散列，通过回环重放给 NSH 真窗口，并向 Electron 生产行情服务注入同一响应。输出 `currency-snapshot-comparison.json`，逐项比较原报价、单位、崇高石／神圣石折算及缺价；Electron 的附加宝石报价独立计数。

## 实时过滤器方案与草稿预览（阶段 5）

打开「实时过滤器」后，可按区服浏览已保存的 NSH 方案及可用的 Electron `SuperPoE2/live-filter/profiles.json`。可用「打开 profiles.json」选择另一份 Electron 方案库。选择已有方案后可使用它保存的底滤，或临时选择本地 `.filter`。旧版继承的特效按原始底滤计算，转换只在内存中进行。

方案列表按赛季分组，组标题括号内是当前区服该赛季的方案数，点击标题可折叠或展开。两区在页面打开期间各自记住折叠状态。折叠所选方案所在的赛季后，右侧仍显示当前方案名称，并保留底滤、预览和未保存的规则草稿。见[Windows 隔离真窗口证据](../../docs/design/evidence/windows-live-filter-league-groups-2026-12-08.json)。

在「按名称搜索方案」输入部分方案名即可筛选当前区服，忽略大小写和首尾空白。赛季标题显示匹配数，没有命中的赛季会隐藏。切换区服时沿用关键词，点击「清除」恢复完整列表及计数，各组的折叠状态保留。所选方案被筛掉时，右侧仍可预览和编辑它。见[Windows 名称搜索验收](../../docs/design/evidence/windows-live-filter-plan-search-2026-12-08.json)。

方案库为空时也可以点「新建过滤器方案」。输入名称和当前区服的赛季，选择本地 `.filter` 或下载 NeverSink 底滤，再检查或编辑崇高石、混沌石、剥离石和神圣石四个默认价格档。「保存新过滤器方案」将规则与底滤文本一同写入 `live-filter-plans.v1.json`，重启后可继续编辑和生成预览。取消新建不会创建方案；新建和保存不依赖行情缓存，生成价格方案预览时才检查报价。

点击「生成过滤器预览」默认打开「内容」，可纵向滚动浏览完整正文；虚拟列表按需渲染并为注释行、规则头、指令和值着色。总行数与 Electron 的计数口径一致，包含末尾换行后的空行。默认关闭自动换行，长指令可在该行横向滚动；开启后按预览宽度换行。复制按钮复制完整原文。见 Windows [内容着色验收](../../docs/design/evidence/windows-live-filter-preview-highlighting-2026-12-08.json)、[行数与换行验收](../../docs/design/evidence/windows-live-filter-preview-wrap-2026-12-08.json)和[全文浏览验收](../../docs/design/evidence/windows-live-filter-preview-full-text-2026-12-08.json)。

「规则与安全」显示各规则命中数、警告和安全问题；「模板与行情」显示本次使用的赛季、底滤、报价来源和时间。三个页签共用同一次生成结果；重新生成才采用新的底滤和行情。见[Windows 预览页签验收](../../docs/design/evidence/windows-live-filter-preview-tabs-2026-12-08.json)。

在「编辑规则」中，拖住规则左侧手柄并在目标行上松开，两条规则互换位置。拖到列表上下边沿可滚动到其它规则；在列表外松开会取消本次拖动。也可用「规则上移」或「规则下移」逐行调整。修改进入规则草稿，生成预览时按新顺序匹配。见[Windows 规则排序验收](../../docs/design/evidence/windows-live-filter-rule-order-2026-12-08.json)。

按 Tab 进入规则列表或点击一条规则后，可按 ↑／↓ 选择相邻规则。选中的规则会滚入视口，列表顺序保持原样；焦点在文本框时由文本框处理方向键。见[Windows 规则键盘导航验收](../../docs/design/evidence/windows-live-filter-rule-keyboard-2026-12-08.json)。

在实时过滤器页按 Ctrl+K 或点「命令面板」，可按名称或赛季找方案，也可搜索当前草稿的规则和编辑命令。搜索框自动获得焦点；点击结果，或在只剩一条结果时按 Enter 执行。Esc 关闭面板，重开时从空搜索开始。面板中的保存使用现有保存流程。见[Windows 命令面板验收](../../docs/design/evidence/windows-live-filter-command-palette-2026-12-08.json)。

编辑规则或跳过名单时，将焦点移出文本框即可用 `Ctrl+S` 打开保存确认，或用 `Ctrl+Enter` 预览当前草稿。已有 NSH 方案就地更新，Electron 来源的草稿在 NSH 另存，新建草稿需确认后才保存。选择底滤和赛季后，新建草稿也可在保存前预览。价格预览从缓存读取同区同赛季的新鲜报价；预览不写文件，安装另行操作。见[Windows 保存与预览快捷键验收](../../docs/design/evidence/windows-live-filter-editor-shortcuts-2026-12-08.json)。

底部状态栏在方案库显示当前区服方案总数、刷新间隔及扫描或暂停状态。进入编辑器后，显示当前草稿赛季的报价时间和适用的快捷键；没有同区同赛季的新鲜缓存时显示「暂无可用行情」。报价到期会重查本地缓存，适用的价格折算随之更新。见[Windows 状态栏验收](../../docs/design/evidence/windows-live-filter-status-bar-2026-12-08.json)。

「已安装」按当前区服完整方案库统计由 NSH 安装的方案，同一方案装到多个目录仍计一次。旧版未记录方案身份的静态过滤器可在「管理已安装过滤器」中卸载。下次刷新倒计时显示最早的价格方案预计刷新时间，按应用间隔、可复用报价和主动拉取／重试排期计算；本区暂停时隐藏。实际应用仍由下次符合条件的扫描执行。见[Windows 已安装数与自动刷新时间验收](../../docs/design/evidence/windows-live-filter-install-status-2026-12-08.json)。

在方案库选中方案后，右侧「方案详情」显示该方案的文件更新时间及下次预计刷新时间。安装到多个目录时，文件时间取已验证副本中的最新记录，刷新时间取该方案最早的排期。正文不变的报价应用不会推进文件时间；暂停时保留文件时间，刷新显示「未排期」。见[Windows 方案详情时间验收](../../docs/design/evidence/windows-live-filter-plan-times-2026-12-08.json)。

方案名称下方会显示安装状态、文件更新时间及距今时长、下次刷新倒计时。正在刷新的方案、刷新失败的方案和已暂停区服的价格方案各有行内提示。后台重新写入文件后可直接在对应行看到新时间，无须选中该方案。见[Windows 方案库行验收](../../docs/design/evidence/windows-live-filter-plan-rows-2026-12-08.json)。

在方案库中，点击一行的「编辑」可直接打开该行方案的规则草稿，点击名称只选中方案。按钮可用键盘激活，按行所在区服和赛季打开方案；Electron 来源的草稿沿用另存到 NSH 的入口。见[Windows 方案库行内编辑验收](../../docs/design/evidence/windows-live-filter-row-edit-2026-12-08.json)。

未安装的方案可从行内「安装」生成已保存方案的预览。审阅预览后，点击「选择文件夹并安装」，核对确认区的方案、区服、赛季和目标路径后再确认。当前方案有未保存草稿或临时底滤时，先处理草稿或恢复已保存底滤。见[Windows 方案库行内安装验收](../../docs/design/evidence/windows-live-filter-row-install-2026-12-08.json)。

已安装的方案可从行内「卸载」进入确认；安装到多个目录时先选择一份。核对方案、区服、赛季和完整路径后，确认只移除所选托管安装，取消不改动文件和记录。旧版没有方案身份的安装可从「管理已安装过滤器」进入。见[Windows 方案库行内卸载验收](../../docs/design/evidence/windows-live-filter-row-uninstall-2026-12-08.json)。

从已安装方案行点「更多操作 → 重新生成」，多份安装时先选一条路径。预览使用该方案已保存的规则和底滤；价格方案使用同区同赛季的新鲜缓存。检查预览及完整路径后确认，只更新所选托管文件和相应的安装记录。取消保留当前选择、草稿和文件；底滤、报价或托管文件在确认前变化时需重新检查。正文相同则保留文件修改时间。已有音效保持原样；需要新增或替换音效文件时，须卸载后重新安装。见[Windows 行内重新生成验收](../../docs/design/evidence/windows-live-filter-row-regenerate-2026-12-08.json)。

右侧检查器展示当前方案、赛季、底滤及草稿摘要。宽窗口默认停靠，宽度为 330；拖动左侧分隔线可调至 280–460 逻辑像素，分隔线获焦后也可用 ←／→ 调整。窄窗通过同一入口打开右侧抽屉。Windows 上可用 `Ctrl+\` 或工具栏按钮显隐；再次显示恢复本页上次宽度，保留当前草稿和生成的预览。见[Windows 检查器验收](../../docs/design/evidence/windows-live-filter-inspector-2026-12-08.json)。

编辑已有方案或新建草稿时，可用「收起基础过滤器」和「展开基础过滤器」切换底滤操作区，也可点击底滤标题旁的箭头。收起后仍显示当前底滤名称和已知的跳过物品数量，已选底滤和草稿保留。见[Windows 底滤区展开／收起验收](../../docs/design/evidence/windows-live-filter-base-disclosure-2026-12-08.json)。

本地方案的基础过滤器区提供「清除基础过滤器…」。确认框显示所选方案、区服、赛季和已存底滤。确认后只清除该方案库记录中的底滤，原规则、跳过名单及内存规则草稿保留。清除会移去当前临时底滤和旧预览，再次预览须选新底滤。已有安装继续保留；刷新识别出原安装的底滤已变更后跳过。新建草稿中的同名按钮只取消本次底滤选择，保存前仍需选择底滤。见[Windows 双区清除底滤验收](../../docs/design/evidence/windows-live-filter-base-clear-2026-12-09.json)。

在「编辑规则 → 匹配条件」中，可按分类或子分类浏览物品，并用三态复选框批量勾选；「全选本类」和「取消本类所选」只作用于当前目录。搜索可以匹配全目录的物品名或 ID；与「只看已选物品」同时使用时，只显示符合关键词的已选项。勾选立即更新当前规则草稿，可先生成预览，再显式保存或取消草稿。见[Windows 物品选择验收](../../docs/design/evidence/windows-live-filter-item-selection-2026-12-08.json)。

只有一个已配置并启用的匹配条件时，它的开关会锁定。可在价格条件关闭时先填写并应用上限或下限，再启用价格条件；物品和价格条件都启用后，可以关闭任意一个。关闭条件会保留已选物品和填写的价格端点。见[Windows 匹配条件互锁验收](../../docs/design/evidence/windows-live-filter-condition-locks-2026-12-08.json)。

价格条件启用后，下限等于或高于上限会显示提示。同单位直接比较原值；跨单位用当前区服和赛季的新鲜缓存统一折为崇高石，也用同一汇率显示非零剥离石端点的近似值。缺少某个单位的汇率时，无法判断涉及该单位的跨单位区间。新建草稿切换赛季时重新读取相应缓存。见[Windows 价格区间验收](../../docs/design/evidence/windows-live-filter-price-range-2026-12-08.json)。

在使用底滤的已有方案，或选好底滤的新建草稿里，可点「编辑跳过物品」。名单复用同一分类目录、批量勾选和「只看已选物品」；名单中的物品沿用底滤规则和特效。点「完成名单编辑」保留内存草稿；「取消规则草稿」或「取消新建方案」丢弃本次修改。见[Windows 跳过物品验收](../../docs/design/evidence/windows-live-filter-skipped-items-2026-12-08.json)。

价格方案需要**同区、同赛季**的新鲜报价。选中方案后，可在方案库按 Ctrl+K 执行「刷新行情」，只为该方案的区服和赛季取价并写入 NSH `live-filter-quotes`。自动刷新暂停不影响这项手动操作。请求失败时保留上次成功缓存。已生成的预览继续显示原报价与正文；再次点「生成过滤器预览」才从 NSH 与 Electron `currency-market` 的缓存中读取同区同赛季的最新可用新鲜报价。生成预览时不联网、不写文件。见[Windows 手动刷新行情验收](../../docs/design/evidence/windows-live-filter-manual-quotes-2026-12-08.json)。

「下载 NeverSink 底滤」列出官方七个档位。列表沿用 Electron 的 GitHub／jsDelivr 查询和六小时缓存策略，在线不可用时用上次成功列表或内置档位。下载并行尝试固定仓库的 GitHub raw、jsDelivr 及既有镜像；只接受大小受限的 UTF-8 `.filter` 文本，拒绝错误页、没有过滤区块的内容及外部导入或音效依赖。原始字节保存在 NSH 的 `live-filter-downloads`，同内容再次下载复用已有文件。

在已有方案中，下载成功即用作**预览底滤**，可用「使用已保存的底滤」切回。这个操作保留原方案、原底滤和已安装过滤器，替换底滤的预览不能直接安装。

从方案行点「更多操作 → 分享码」，或选中方案后点「复制已保存方案分享码」，将 Electron 同格式的 `POE2F` 码复制到剪贴板。行内入口可导出 NSH 本地方案和 Electron 来源方案，保留当前选择和草稿。分享码包含已保存的方案名称、规则、排除项和独立模式设置；旧版继承特效按已保存的底滤冻结后编码。导出不需要行情，不包含临时草稿、底滤内容或安装路径，也不写入方案或过滤器文件。见[Windows 行内分享码验收](../../docs/design/evidence/windows-live-filter-row-share-2026-12-08.json)。

点「导入分享码」，粘贴 `POE2F` 码，确认当前区服和目标赛季，再点「导入方案」。方案由与 Electron 共用的解码器校验，通过后保存到 NSH 的 `live-filter-plans.v1.json`，重启后可继续读取。可以指定新名称；同区同赛季内，同名同内容重复导入会选中已有 NSH 方案，不重写文件，同名不同内容则提示改名。分享码不带底滤：独立方案可直接生成预览，非独立方案可临时选底滤预览。导入不修改 Electron 方案或游戏目录，也不会自动安装。

从方案行点「更多操作 → 下载 ZIP」，或选中方案后点「导出已保存方案 ZIP」，再选择保存路径。NSH 从目标方案已保存的规则和底滤重新生成过滤器，与 Electron 共用过滤器打包代码。没有自定义音效时，归档只包含 `<方案名称>.filter`，支持中文文件名。临时底滤和未保存草稿不进入 ZIP；价格方案仍需同区同赛季的新鲜缓存。见[Windows 行内下载 ZIP 验收](../../docs/design/evidence/windows-live-filter-row-zip-2026-12-08.json)。

如生成的指令引用自定义音效，NSH 会按相对路径逐一提示选择对应扩展名的 WAV、MP3 或 Ogg 文件，包括可选音效。相同路径只选一次；音效原始字节由原生端写入归档，条目路径与 `.filter` 指令完全一致。单个音效最多 8 MiB，整个 ZIP 最多 16 MiB。取消选择或保存不会写出 ZIP，已有文件不会被覆盖。其他安全诊断仍会阻止导出；此操作不安装过滤器。

点「编辑规则」在内存中创建当前方案的草稿。可增删和调整规则顺序，修改名称、启用状态、显示／隐藏、物品、价格区间、稀有度、掉落条件、字号、文字／边框／背景的颜色与不透明度、光柱、小地图图标和内置掉落音效；其它已有特效随草稿保留。数值字段用对应的「应用」按钮提交到草稿。生成预览前用与 Electron 相同的方案校验。编辑会使旧预览失效；「取消规则草稿」后再次生成使用原始规则，切换方案、重新读取或离开页面也会丢弃草稿。

编辑或预览草稿时，可在方案库下方点「将草稿另存为 NSH 方案」，输入新名称并保存。新方案沿用当前区服和赛季；非独立方案把实际用于编辑和预览的底滤文本一同写入 `live-filter-plans.v1.json`，冷启动后无需再选择原底滤。保存校验规则和名称，同区同赛季不能覆盖已有方案；取消另存仍可继续编辑草稿。保存后选中新方案，生成预览后可另行安装。

编辑 NSH 已保存的方案时，还可以点「保存方案修改…」并确认更新，保留方案名称、ID、区服和赛季；取消确认会返回原草稿。保存修改只更新方案库。若已安装价格方案的规则或底滤发生变化，自动刷新会保留已有过滤器并提示从方案行重新生成。显式确认后，所选托管副本才使用新版本，并按新方案设置自动刷新。

可从 NSH 本地方案行点「更多操作 → 重命名」，或选中方案后点「重命名 NSH 方案…」。确认区显示目标名称、区服和赛季，取消后保留原来的选择和草稿。名称在同区同赛季不能重复，比较时忽略大小写。重命名保留方案 ID、规则、底滤和当前草稿；已安装的过滤器继续使用原路径和文件名，并按原方案刷新。见[Windows 行内重命名验收](../../docs/design/evidence/windows-live-filter-row-rename-2026-12-08.json)及[原确认流程验收](../../docs/design/evidence/windows-live-filter-plan-rename-2026-12-08.json)。

可从 NSH 本地方案行点「更多操作 → 复制」，或选中方案后点「复制 NSH 方案」。副本在来源方案所在区服和赛季获得新 ID，沿用已保存的规则、排除项和底滤；同名时自动编号。当前选择、预览和未保存草稿可以继续使用。副本可单独打开、生成预览并另行安装。见[Windows 行内复制验收](../../docs/design/evidence/windows-live-filter-row-copy-2026-12-08.json)及[原复制流程验收](../../docs/design/evidence/windows-live-filter-plan-copy-2026-12-08.json)。

从 NSH 本地方案行点「更多操作 → 删除」，或选中方案后点「删除 NSH 方案…」，在确认区核对名称、区服和赛季。确认只删除目标方案；取消或删除其他行时保留当前选择、草稿和预览。已安装的过滤器及安装记录会保留，仍可在「管理已安装过滤器」中卸载。价格刷新找不到来源方案时会跳过。见[Windows 行内删除验收](../../docs/design/evidence/windows-live-filter-row-delete-2026-12-08.json)。

在规则的「外观」中，原生掉落预览随选中规则和草稿即时更新。可从 Electron 同样的 11 种光柱颜色中选择，切换持续／临时，或关闭光柱设置以恢复游戏默认；临时模式预览显示「临时」，生成文本使用 `PlayEffect <颜色> Temp`。预览与 Electron 共用标签配色与字号换算、光柱色、图标轮廓和特效摘要；遵循系统的减少动态效果设置。隐藏或停用规则仍可查看样式，另有对应状态提示。打开预览、切换规则和编辑草稿均不触发过滤器安装或写入。

启用文字颜色后，输入六位十六进制 RGB 和 `0–255` 的整数不透明度，再点「应用文字颜色」，色块和掉落文字会更新。`255` 完全不透明，`0` 完全透明但仍生成 `SetTextColor … 0`；关闭自定义文字颜色才会省略该规则的 `SetTextColor`。无效输入不会覆盖已应用的草稿颜色。

边框和背景使用同样的 RGB 和不透明度输入。`0` 仍生成 `SetBorderColor … 0` 或 `SetBackgroundColor … 0`，关闭对应的自定义颜色才会省略该规则的指令。关闭背景后，掉落预览恢复默认的半透明黑底。文字、边框和背景各自应用，互不提交其他颜色的输入。

同一处可启用小地图图标，从 11 种颜色、12 种形状和三档大小中选择。NSH 和 Electron 共用图标预览尺寸：`0` 最大、`1` 中等、`2` 最小。生成文本写为 `MinimapIcon <大小> <颜色> <形状>`；关闭时该规则不再生成这条指令。

内置掉落音效可选编号 `1–16`、整数音量 `0–300` 和定位开关。掉落预览显示已应用的编号、音量和定位状态；定位开启时生成 `PlayAlertSoundPositional`，关闭定位时生成 `PlayAlertSound`。音量 `0` 仍保留指令，关闭整个内置音效才会省略该规则的音效指令。

在「音效相对路径」输入相对于 `.filter` 的路径，点「应用自定义音效」替换该规则的掉落音效。预览生成 `CustomAlertSound`，打开「可选自定义音效」时生成 `CustomAlertSoundOptional`。可以移除该规则音效，也可以取消规则草稿恢复已保存设置。修改路径或可选状态会保留原有备用音效。

「启用备用音效」默认为内置编号 `1`、音量 `300`；可改编号、音量和定位。生成时备用内置音效指令排在自定义音效指令前。关闭备用音效只移除这条内置指令，取消规则草稿会恢复原备用设置。

「选择特效预设」列出当前底滤的去重样式，可按特效或来源物品筛选。点选后把整套特效复制到当前规则草稿并更新掉落预览。换底滤会更新可选预设；已复制的样式保持固定，取消草稿可恢复原规则。

点「试听音效」播放当前草稿已应用的内置编号和音量；再次点击可停止，离开编辑器或切换编号、音量时也会停止。试听与 Electron 使用同一套 `public/sounds/alert-sound-*.ogg`；NSH 构建时解码后嵌入可执行文件，在运行时用原生播放器离线播放。定位由游戏在实际掉落时处理。

点「选择本地音效」打开 WAV、MP3 或 Ogg Vorbis 文件（最长 5 秒，最大 8 MiB），再点「试听本地音效」。可手动停止，切换规则或离开外观页也会结束试听并清除选择。所选音效内容留在内存里，不会替换规则中的音效，也不会写入方案、行情缓存或游戏过滤器目录。

在「实时过滤器 → 过滤器目录设置」选择两区共用的首选目录。此目录会在冷启动保留，并作为「选择基础 .filter…」和「选择文件夹并安装…」的起始位置。取消选择保留原设置；目录已不可用时使用系统默认位置。点击「恢复默认过滤器目录」清除首选目录，已有过滤器及安装记录保持原位。见[Windows 隔离真窗口证据](../../docs/design/evidence/windows-live-filter-directory-2026-12-08.json)。

在已有方案或新建方案的基础过滤器区点「扫描首选过滤器目录」，可从两区共用的首选目录直接选择底滤。列表只显示本层普通 `.filter` 文件，扩展名大小写均可；选择后才读取和校验文件。已有方案用所选文件生成临时预览，可点「使用已保存的底滤」切回；新建方案在显式保存前只保留草稿。取消列表保留先前选择。见[Windows 只读扫描和预览证据](../../docs/design/evidence/windows-live-filter-base-scan-2026-12-08.json)。

用已保存方案及其底滤生成通过校验的预览后，点「选择文件夹并安装…」，选择游戏过滤器目录，核对显示的完整路径并确认。安装前会重新校验当前预览；确认后新增 `<方案名>.filter`，已有同名文件会保留。然后在游戏的过滤器设置中选中该文件。点「管理已安装过滤器」查看本机 NSH 的安装记录，卸载时同样需要核对路径并确认。只有路径、文件身份和内容均符合记录时才删除文件；Electron 安装、被替换或修改的文件均保留。安装记录仅存在 NSH 配置中，不随备份迁移。

如果预览引用自定义音效，选目录后还需逐一选择指令引用的本地音效，并核对确认页列出的相对路径。确认前不写入游戏目录；如果 `.filter` 或任何音效路径已占用，保留现有文件。确认后先写入音效原始字节，再写入引用它们的 `.filter`。卸载前会核对受管音效的身份与内容，外部修改的音效会阻止卸载，原文件保留。

新安装的含自定义音效价格方案可自动刷新。自动刷新和行内重新生成都会核对所有已安装音效的相对路径、目录和文件身份、SHA-256；只有 `.filter` 会更新，音效不会重写。音效缺失、被修改或替换、或新预览引用尚未安装的音效时，保留现有过滤器与音效。有方案身份的旧安装可用「重新生成」记录当前刷新来源；旧记录无法匹配到方案时，须卸载后重新安装。

NSH 启动后扫描未暂停区服的已安装价格方案，每轮完成后间隔 60 秒再扫描。「自动刷新设置」显示当前选中区服的下一次扫描倒计时，扫描在途时显示「正在扫描已安装的过滤器」。倒计时用实际扫描排程计算，不代表下一轮一定会拉取行情或写文件。

两区共用的刷新间隔可在同一处设置（整数 1–1440 分钟，默认 60），保存在 `live-filter-refresh.v1.json`；修改后从下一轮扫描起生效。托管方案按上次应用时间检查到期，旧安装记录沿用其已应用报价时间。同区同赛季的正常主动拉取还按最新报价时间计算，并保持两次成功取价之间至少 45 分钟；在该窗口内可将更新的缓存用于已到期方案。一轮拉取供同区同赛季的已到期方案共用。

国服从 poecurrency.top 核对赛季后取报价，国际服使用 poe2scout 的指定赛季，并从 poe.ninja 获取逐级宝石报价。成功报价存入 NSH 自己的 `live-filter-quotes`，冷启动可复用；主报价拉取失败后分别在 2、5 分钟后重试，此后按设定间隔调度重试。宝石报价不可用时，涉及宝石价格的方案保留当前文件。

自动刷新只应用晚于上次应用、取得未满 45 分钟的同区同赛季报价，采用安装时确认的方案和底滤；正文未变时不改写游戏文件。报价无效、方案或底滤变化、文件被修改／替换，或拉取及写入失败时，保留现有文件并在「管理已安装过滤器」显示原因。此前没有记录来源的 NSH 安装仍能卸载；要启用自动刷新，须重新确认安装。

在「实时过滤器」选择国服或国际服后，可暂停或恢复本区所有托管方案的自动刷新。暂停状态保存在 NSH 独立配置 `live-filter-refresh.v1.json`，冷启动会恢复；首次使用仍按原来的默认启用行为运行。暂停的区服取消后续扫描并隐藏倒计时，已发出的请求返回后也不会写入报价缓存、安装记录或过滤器。另一服继续独立扫描，恢复的区服重新开始扫描。生成预览和显式安装／卸载照常可用。

Windows x64 `0.1.1` NSIS 安装候选也已通过未启用调试加速的复验。隔离游戏目录中的价格方案可确认安装、冷启应用新报价、冷启保持暂停、恢复后应用待用报价，并在暂停状态下确认卸载；卸载后冷开无记录，原有过滤器保留。报价由隔离夹具提供。见[整包复验证据](../../docs/design/evidence/windows-nsis-live-filter-2026-12-07.json)。

Windows 真窗口复跑：

- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterInstallTest`：使用隔离目录核对安装／卸载确认、拒绝同名文件、冷启动识别安装记录、保留字节相同的替换文件及原位修改文件。安装文件除 NSH 管理注释外与 Electron 的 341 字节预览一致；方案、底滤、行情缓存和其它游戏目录文件的指纹不变。测试未启动游戏或创建 WebView。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterSoundInstallTest`：用 Windows 真窗口在隔离目录核对音效选择和确认取消、过滤器与音效目标冲突、确认后按相对路径安装、源文件指纹、外部修改保护和卸载。证据 `live-filter-sound-install-verification.json`；测试未启动游戏。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterSoundRefreshTest`：用 Windows 真窗口和隔离报价验证含音效价格方案的自动刷新。两轮成功刷新与 Electron 预览对照；冷启动后分别验证音效缺失、原位修改和同字节替换均保留 `.filter` 及安装记录，恢复原文件后重试成功。证据 `live-filter-sound-refresh-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterRefreshTest`：用调试构建缩短扫描间隔，向隔离缓存注入报价。验证离开页面和冷启动后分别刷新为 242、382 字节的 Electron 对照正文；错区、错赛季（含宝石子报价）、损坏缓存、目标被占用和外部编辑均保留已有内容及修改时间。目标解除占用后自动重试成功，刷新后的文件仍可确认卸载。通过时输出证据目录，其中包含 `live-filter-refresh-verification.json`。
- `python -B native/nsh-preview/smoke-live-filter-provider.py`：用 Windows 调试构建和回环服务器验证国服及国际服两个赛季。4 个托管文件共用 3 组报价，同区同赛季的两个方案只发起一轮请求；随后模拟 HTTP `503`，文件和上次成功缓存的 SHA-256 及修改时间不变。证据目录包含 `provider-requests.json` 和 `live-filter-provider-verification.json`。
- `python -B native/nsh-preview/smoke-live-filter-provider.py --pause`：用 Windows 真窗口交换两区的暂停状态并冷重开。检查暂停区零行情请求、托管文件与报价缓存的 SHA-256 和修改时间不变，另一服正常写回。再暂停一条报价响应仍在途的国服任务，验证国际服在该响应返回前独立刷新，国服迟到结果无后续请求或写入。证据 `provider-requests.json`、`live-filter-pause-verification.json`。
- `python -B native/nsh-preview/smoke-live-filter-provider.py --interval`：以 100 ms 代表 1 分钟的回环时钟，验证无效输入、设置 180 分钟冷开后两区同样到期，以及在运行中改为 90 分钟后国际服按新间隔刷新、暂停的国服无请求且文件指纹不变。证据 `provider-requests.json`、`live-filter-interval-verification.json`。
- `python -B native/nsh-preview/smoke-live-filter-provider.py --scan-countdown`：用 3.2 秒扫描间隔，从 Windows 真窗口读取剩余秒数，与 Rust 实际扫描时间对照。暂停国服后验证暂停标签取代倒计时、国服无扫描及行情请求、国际服倒计时和扫描持续，并在延迟报价响应期间显示正在扫描。证据 `scan-countdown-ui.json`、`live-filter-scan-countdown-verification.json` 和 `provider-requests.json`。
- `python -B native/nsh-preview/smoke-neversink.py`：用 Windows 真窗口和回环源验七档、GitHub／jsDelivr 列表及缓存回退；拒绝 HTML、仅注释、外部依赖和无效 UTF-8，验证已通过的下载保留 BOM／CRLF。下载底滤生成的预览与 Electron 逐字节一致，原方案、底滤、已安装过滤器和安装记录的 SHA-256 与修改时间不变。证据 `neversink-requests.json`、`live-filter-neversink-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterShareCodeTest`：从 NSH 真窗口复制国服、国际服、未保存草稿期间及旧继承方案的 `POE2F` 码，由独立 Electron 真窗口的原导入对话框解码并核对内容，验收在保存回调前结束。导出字节与 Electron 的编码结果一致，源方案、原底滤、原有及 NSH 托管过滤器和安装记录的 SHA-256 与修改时间不变。证据 `electron-share-decoded.json`、`live-filter-share-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterShareImportTest`：NSH 真窗口导入 Electron 的 `POE2F` 码，验证区服隔离、冷启后可读取并生成预览、无效码不创建或改写方案库，并核对重复导入、同名冲突及源文件和已安装文件指纹。证据 `live-filter-share-import-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterDraftSaveTest`：Windows 隔离真窗口核对无效草稿、取消、同名拒绝和双区隔离。另存有效草稿后移走所选底滤，冷开生成同样的预览；显式安装的正文逐字节匹配。见[证据](../../docs/design/evidence/windows-live-filter-draft-save-2026-12-07.json)。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterNewPlanTest`：Windows 隔离真窗口从空库新建，核对底滤必选、取消及无效名称不创建方案库、双区隔离与冷启后读取。新方案的四档完整规则与共享默认配置一致。见[证据](../../docs/design/evidence/windows-live-filter-new-plan-2026-12-07.json)。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterPlanUpdateTest`：Windows 隔离真窗口核对取消保存、同一方案 ID 和冷启后新规则。提供更新的同区同赛季报价，确认刷新保留旧安装和安装记录。见[证据](../../docs/design/evidence/windows-live-filter-plan-update-2026-12-07.json)。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterPlanDeleteTest`：Windows 隔离真窗口核对取消不写盘、确认只移除所选方案、同名的其他区服和赛季方案保留，以及冷启动后旧安装仍可管理。提供更新报价，确认刷新跳过缺少来源方案的安装。见[证据](../../docs/design/evidence/windows-live-filter-plan-delete-2026-12-07.json)。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterBaseClearTest`：在两区隔离真窗口分别确认清除，核对只移除所选方案底滤、冷启动为空、两份安装与记录指纹不变。在确认取消、新建草稿清除和更新报价触发刷新跳过后再次比对。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterZipTest`：用 NSH 原生保存框导出 ZIP，对照隔离 Electron 窗口实际触发的 `downloadZip` 下载，逐字节核对归档及解压后的唯一 `.filter`，覆盖中文文件名、旧继承特效、未保存草稿和临时底滤隔离、取消以及错赛季缓存拒绝。证据 `live-filter-zip-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterSoundZipTest`：用 Windows 真窗口选择两份自定义音效，验证 ZIP 条目路径与 Electron 生成的指令一致，并核对原始音频字节、重复引用、草稿隔离、取消、无效音频和文件指纹。证据 `live-filter-sound-zip-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterBeamEditTest`：在 Windows 真窗口切换光柱颜色、持续方式，关闭、重新启用和取消草稿；对照 Electron 真窗口的光柱颜色与临时标记，并逐字节核对草稿生成文本。证据 `beam-pixel-verification.json`、`live-filter-beam-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterIconEditTest`：在 Windows 真窗口编辑小地图图标颜色、形状和三档大小，对照 Electron 真窗口的图标像素及生成的 `MinimapIcon` 文本，验证关闭／重新启用、取消恢复与源方案和已安装文件的指纹。证据 `icon-pixel-verification.json`、`live-filter-icon-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterTextColorEditTest`：在 Windows 真窗口编辑文字 RGB 与不透明度，对照 Electron 真窗口的不透明、半透明、完全透明及默认标签像素，逐字节核对 `SetTextColor` 草稿文本、取消恢复和源文件及安装指纹。证据 `text-color-pixel-verification.json`、`live-filter-text-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterBorderColorEditTest`：在 Windows 真窗口编辑边框 RGB 与不透明度，对照 Electron 真窗口边框的色彩和透明度变化，逐字节核对 `SetBorderColor` 草稿文本，并验证无效输入、关闭／重新启用、取消恢复和文件指纹。证据 `border-color-pixel-verification.json`、`live-filter-border-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterBackgroundColorEditTest`：在 Windows 真窗口编辑背景 RGB 与不透明度，对照 Electron 的不透明、半透明、完全透明和默认背景，逐字节核对 `SetBackgroundColor` 草稿文本，并验证无效输入、取消恢复和文件指纹。证据 `background-color-pixel-verification.json`、`live-filter-background-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterSoundEditTest`：在 Windows 真窗口编辑内置音效编号、音量和定位开关，与 Electron 生成的 `PlayAlertSound`／`PlayAlertSoundPositional` 文本逐字节对照，验证无效音量、音量 `0`、关闭／重新启用、取消恢复以及源文件与安装指纹。证据 `live-filter-sound-verification.json`。
- `python -B native/nsh-preview/smoke-live-filter-audio.py`：在 Windows 真窗口试听，使用 WASAPI 进程回环录制预览进程的实际 PCM。对照 Electron 的原始 Ogg，核对编号 6 和 16、音量 25 相对于 100 的增益、音量 0 静音与手动停止。证据 `sound-preview-audio-verification.json`、五份 WAV 和 `sound-preview-file-verification.json`。复跑需 Windows 11、MSVC／Windows SDK、NumPy 和 FFmpeg；这些采集依赖不进入预览包。
- `python -B native/nsh-preview/smoke-live-filter-audio.py --custom`：在 Windows 真窗口通过原生对话框选中 WAV、MP3、Ogg Vorbis，并将 WASAPI 回环录音与所选文件的波形对照；验证手动停止、切换规则、取消选择、无效文件以及源文件和安装指纹。依赖同上。证据 `custom-sound-audio-verification.json`、五份录音和 `custom-sound-file-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterCustomSoundEditTest`：在 Windows 真窗口设置自定义音效、切换可选状态、拒绝非法路径、移除及取消恢复；读取预览中的音效指令，与 Electron 输出逐字节对照并验证文件指纹。证据 `live-filter-custom-sound-edit-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterFallbackSoundEditTest`：在 Windows 真窗口验证备用内置音效启用、编号／音量／定位修改、无效音量、移除及取消恢复；与 Electron 对照备用指令排在 `CustomAlertSoundOptional` 前，核对文件指纹。证据 `live-filter-fallback-sound-edit-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterPresetTest`：在 Windows 真窗口按来源物品筛选、套用去重预设，换底滤后与 Electron 生成的五条特效指令对照，验证取消草稿恢复及源文件和安装指纹。证据 `live-filter-preset-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterRuleDraftTest`：验证价格、显示动作、字号、添加并移动规则，无效字号被拒绝。原始、编辑后、取消后的输出分别为 341、311、341 字节，与相应 Electron 预览逐字节一致。复核原方案、底滤、行情缓存及游戏目录文件的散列和修改时间，未创建 WebView。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterDropPreviewTest`：用独立 Electron 窗口渲染现有 `LootScene` 与 NSH 真窗口对照，截取两端预览，检查光柱、图标、标签三色、字号变化与默认样式。测试先在隔离游戏目录中显式安装，再核对草稿预览前后底滤、原有和 NSH 托管过滤器及安装记录的 SHA-256 和修改时间；NSH 不创建 WebView。证据目录包含两端 PNG、`drop-pixel-verification.json` 和 `drop-file-verification.json`。
- `powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -LiveFilterPreviewTest`：验证未编辑的新版方案与旧版继承底滤样式方案、区服／赛季隔离及只读输入。

Apple Silicon 真窗口待验。

## 原生 Live 预览（阶段 3）

在本区集市保存搜索后，打开「实时监控」，点击「选择已保存的搜索」创建对应目标；「用已保存搜索创建购买目标」快捷使用本区最近保存的搜索。每区最多保存 32 个目标，两区合计最多同时运行 5 个（含连接中与重连中）。同一收藏或同区同赛季同搜索条件只保留一个未完成目标，修改收藏时已有目标仍使用独立条件。选择一个目标后可单独启动、停止或完成。每个目标在本区同一个 WebView 的独立隔离上下文内重放 Search，并使用返回的查询 ID 经 Live 和有界 Fetch 核验挂单；鉴权后才显示监控中。旧的 `live-targets` 单条文件和配置内单目标继续可读。

切区或离开集市时，已启用目标继续复用本区原来的 WebView 会话；回到本区可查看后台核验的挂单。临时断线按 1、2、5、10、30、60 秒的阶梯延迟加随机抖动重连。单独停止会关闭该目标连接并取消该目标的待重连。集市导航或清理会话时暂停本区目标；Search 或 Fetch HTTP `429` 也会暂停同区其它目标，WebSocket `1013` 保留为对应目标的连接状态。重启不自动启用。直接 listing ID 和官网结果 token 均可核验，token 和卖家数据不进入原生列表。

Fetch 核验后的新挂单也会进入 Windows／macOS 原生机会浮窗。正式运行时仅在识别到 PoE2 前台时弹出，弹出时不请求激活；国服与国际服共用一个置顶窗口，显示区服、装备名和挂牌价，最多六条。按区服与挂单 ID 在进程内去重；关闭提醒会抑制本轮弹出，连续 10 秒无新挂单结束本轮。停止目标后，只移除同区其它活动目标没有命中的机会。

双区回归使用 `python -B native/nsh-preview/smoke-market.py` 的 Live 轮次，真窗口夹具核对每区的搜索条件和 WebSocket／Fetch 会话；离开集市后两区仍各收到并核验新挂单，国际服两次断开后按阶梯延迟重连，在下一次重连前停止后没有再连接。停用两区并离开集市后，WebView 已卸载。

阶段 5 多目标回归：`python -B native/nsh-preview/smoke-market.py --multi-live`。Windows 真窗口从两种旧单目标记录启动，两区各增加一个目标。四个目标各使用自己的 Search 和 WebSocket，共通过七次同区同查询 Fetch，其中三次是在国服一个目标停止后完成。冷启动四个目标均暂停，未重放搜索或建立连接。Apple Silicon 真窗口和真实官网同区多目标待验。

买到装备或不再需要时，在「实时监控」选中该目标并点「完成目标」。完成后只关闭所选连接并保留原目标的批次和机会历史。下次从同一保存搜索创建目标时，新目标用独立 ID 保存为暂停，需显式启动。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-complete`，覆盖同区另一目标继续收取挂单、重复创建、冷开状态与历史。[验收证据](../../docs/design/evidence/windows-market-live-target-completion-2026-12-08.json)

在「实时监控」选中目标后，可点「删除目标…」并确认。确认区标出目标并说明会停止监控；取消或切换选中目标会收起确认。删除移除目标配置并关闭其连接，保留原保存搜索、批次和机会历史；最近 24 小时的机会仍可在「机会历史」查看，标为「目标已删除」。可从原搜索另建暂停目标，新目标不会继承旧机会。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-delete`。[验收证据](../../docs/design/evidence/windows-market-live-target-deletion-2026-12-08.json)

「实时监控」在来源收藏的赛季或条件变化时提供「同步源搜索…」。确认前会显示原目标和新条件摘要；暂停或已完成的目标同步后仍保持停用。活动目标确认后只关闭自己的旧连接；新连接通过鉴权并保存新快照后才核验新挂单。试连遇普通错误会用旧条件恢复连接；限流或登录失效沿用已有停用规则。目标 ID、优先级及原批次保留。跨赛季同步后，旧机会仍按原赛季和查询码核验。仅有搜索码或来源已删除时保留现有条件；旧目标只在变更前的收藏与原赛季和完整条件一致时补关联。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-sync`。[验收证据](../../docs/design/evidence/windows-market-live-source-sync-2026-12-08.json)

在「实时监控」选中目标后，可把优先级设为「高／普通／低」。新目标和未保存优先级的旧目标默认为「普通」。优先级随目标保存，也随 NSH 的 `main.marketMonitoring` 备份恢复；同目标冲突时保留本地设置。修改优先级保留目标 ID、搜索条件和运行状态。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-priority`。分别调整国际服两个目标的优先级，确认国服记录逐项一致；冷启动后核对两区四个目标的配置与暂停状态，零集市 API 请求、零 WebSocket 连接。证据 `market-live-priority-verification.json`。

机会浮窗按命中目标的最高优先级排序，同优先级先显示较新的批次，同批保持顺序。六个位置先为不同目标留位，再按优先级补齐。同区同 ID 的挂单合并为一行并标出命中数；停止一个目标后，该行按其余活动命中重新排序，历史仍保留原关系。

macOS 使用 NSH 的非激活 AppKit 面板，并按 `NSWorkspace` 的前台应用作打开检查；无法识别、通用 Wine 进程或启动器不触发。冷启动读取两区各自的已核验历史，未完成目标保持暂停，旧记录不触发开窗或提示音。

Apple Silicon 无窗口复跑：

```bash
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  market_live::overlay_test -- --nocapture
```

[Apple Silicon 无窗口 CI #47787743391](https://github.com/yoyofx/superpoe/actions/runs/47787743391) 核对编译后界面的双区命中隔离、优先级与留位、暂停后重排；冷启读回两区历史及三个暂停目标，不弹窗、不请求提示音。见[验收证据](../../docs/design/evidence/macos-live-opportunities-ci-2026-12-07.json)。

**AppKit 真窗口：未执行。** 真实客户端焦点、跨屏／全屏与音频输出待 Mac 实机验收。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-overlay-priority`。让低、普通、高目标依次取得挂单，核对浮窗排序、低优先级目标的保留位置，以及共享挂单在高优先级目标停止后重新排序并保留两条历史命中。证据 `market-live-overlay-priority-verification.json`。

「实时监控」显示所选目标最近五个监控批次。一个目标合并一段相邻的 Live 推送；即使需要多次 Fetch，已核验的挂单也归入同一批次。每个区服和目标单独在 `market-searches/live-batches/<realm>/<targetId>.json` 原子保存最近 16 批。停止或完成后仍可查看已保存批次，冷启动也不会自动重连。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-batches`。同区两个目标分别接收包含同一挂单 ID 的推送；测试核对分两次 Fetch 的大批次、停掉一个目标后另一个目标的新批次，以及冷启动后的批次归属。证据 `market-live-batches-verification.json`。

在「官方集市 → 机会历史」可查看本区此前核验过的名称、价格与时间。同一挂单合并为一张卡；打开后可分别查看每个目标和批次的核验记录。缓存随原目标及批次原子保存，每个目标最多保留 24 小时内最近 30 条，界面按核验时间显示本区最近 30 张卡。旧的仅含挂单 ID 的批次仍可查看批次数量。历史记录供回看，打开历史不会启动监控。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-opportunity-history`。核对同一挂单显示一张历史卡、展开显示两个目标各自的原批次；核对后续批次、国服隔离、冷启动零 Search／Fetch／WebSocket 和文件指纹。证据 `market-live-opportunity-history-verification.json`。

在「机会历史」展开挂单后，可对指定目标的命中点「尝试前往藏身处」。预览在原区服会话内，用原查询码重新 Fetch，并核对挂单 ID、原赛季和新返回的藏身处凭据，通过后只发送一次请求。收到确认时显示「已发送藏身处请求」。已发送或结果未确认的记录不会再次发送；未保存原查询码的旧批次仍可查看。原查询码随批次保存，临时藏身处凭据只在该次操作的隔离网页上下文内使用。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-visit-hideout`。核对两区各一次成功请求；空结果、错赛季、错挂单 ID 和缺少新凭据均不发送。冷启动仅显示已保存的结果。证据 `market-live-visit-hideout-verification.json`。

机会浮窗在 PoE2 位于前台且有新核验挂单时播放本地上行双音。每轮提醒和每个 Live 批次最多播放一次；同一批次迟到的 Fetch 可以更新机会，但不会再响。核验失败、关闭本轮提醒或冷启动查看机会历史时不播放。可在「实时监控 → Live 提示音设置」试听或保存 0–100 的音量，默认 70，`0` 静音。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --live-alert-sound`。用 WASAPI 进程回环录音核对同批两次 Fetch 只响一次、核验失败及冷开历史无声，并核对试听波形。证据 `market-live-alert-sound-verification.json`。

## 原生 PoE2 助手（阶段 3）

顶部「PoE2 助手」可展开离线任务。打开构筑后运行「构筑体检」；它读取当前（包括未保存编辑）快照，并沿用内置 Agent 的 PoB2 体检口径。报告可跳转现有装备／技能页；编辑或切换构筑后旧报告会标明快照已过期，重新体检才更新结果。不存在的数值显示为「—」。

Windows 真窗口回归：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentTest
```

脚本将指标与独立 LuaJIT 夹具比对，并验证旧结果标记、重新计算、不创建 WebView 和不修改保存数据。证据保存为临时目录中的 `agent-verification.json`。

「解释当前技能」读取快照中的 PoB 主技能，显示伤害来源、对象、计算模式，以及技能组配置和 PoB 实际 Full DPS 归属。「查看技能组」直接打开该组。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentSkillTest`；证据为 `agent-skill-verification.json`。

「比较所选装备」接受两到三件英文 PoB 装备文本。选一个当前构筑的装备槽位后，助手将每件候选独立试穿到同一个快照上，显示 PoB2 的基准、试穿值和差值；个别候选无效会单独提示。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentEquipmentTest`；证据为 `agent-equipment-verification.json`。

「从装备库试穿」可授权构筑装备库、自定义装备或一个区服的集市收藏，按目录及名称／底材筛选，两到三件候选使用当前构筑的同一槽位。比较前按原来源重读选中的条目，核对区服、目录和归档状态。报告显示候选来源、被替换装备及 PoB2 指标；试穿不修改构筑或装备库。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentLibraryEquipmentTest`；证据为 `agent-library-equipment-verification.json`。

「向模型提问」接受支持 OpenAI 兼容 SSE 的服务，需填写 HTTPS 服务地址（本地模型可用 `http://127.0.0.1:<port>/v1`）、模型名和可选 API Key。构筑问题使用当前只读 PoB2 快照，答复未结束时可取消。Windows 真窗口回归：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentModelTest`。脚本自启回环模型，核对分段回复、服务端取消、限流、截断和 PoB2 证据，写出 `agent-model-verification.json`。

已完成问答保存在预览用户数据目录的 `agent-history.v1.json`，可新建、切换或确认清空会话。重启后会恢复上次选择的会话；使用同一模型连接时，同会话、同模型及同构筑快照的完整问答可用于续问。复跑 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentHistoryTest`；证据为 `agent-history-verification.json`。

Windows 和 macOS 可在「应用设置」里启用「快捷提问」，初始关闭，默认组合为 `Ctrl+Shift+F8`。可直接按键录入；macOS 的 Option 和 Command 分别记录为 `Alt` 和 `Super`。注册新组合失败时提示冲突并保留仍有效的旧组合。配置模型后，可在独立快捷窗继续当前会话；两个窗口显示同一轮进度，可从任一处取消。只关闭快捷窗会保留进行中的回复。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentQuickTest`；证据为 `agent-quick-verification.json`。

Apple Silicon 无窗口复跑在编译后的 NSH 界面注入桌面层注册回执和按键事件，核对设置落盘、冲突保留、恢复与释放注册，以及从快捷窗提交当前构筑问题并在主助手继续。[无窗口 CI #47770272709](https://github.com/yoyofx/superpoe/actions/runs/47770272709) 通过（[独立证据](../../docs/design/evidence/macos-agent-shortcut-ci-2026-12-07.json)）。系统实际注册、后台唤起、AppKit 焦点与输入法行为待真窗口验收。

```bash
export SUPERPOE_AGENT_SHORTCUT_EVIDENCE="$(mktemp -d)"
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact agent_shortcut::workflow_test::quick_question_uses_current_build_after_a_registration_conflict --ignored --nocapture
```

「测试模型连接」使用专用问题检查流式回复和工具调用，不改变连接设置或对话。Windows 可显式保存模型连接，API Key 由当前 Windows 用户的 DPAPI 加密并绑定服务端点；已保存的连接可供重启后的快捷窗使用。macOS 同样支持显式保存模型连接，API Key 由系统 Keychain 保管；密钥绑定当前用户数据目录及服务端点。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentConnectionTest`；证据为 `agent-connection-verification.json`。 Apple Silicon 无窗口复跑：`python3 -B native/nsh-preview/smoke-macos-model.py --evidence nsh-macos-model-verification.json`，使用独立临时 Keychain 和回环 SSE 模型。

开放式问答可以查询 PoE2DB 的机制说明和资料目录。来源和已完成答复一起保存，点来源走系统浏览器。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentKnowledgeTest`，证据为 `agent-knowledge-verification.json`。

问及刚查过的报价时，助手可读取当前区服和赛季已核验的查价样本，按币种显示挂单价区间、样本量和采集时间。切换区服或编辑查价表单后需重新查询。无匹配时显示空样本；助手不主动请求集市。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentTradeTest`，证据为 `agent-trade-verification.json`。 Apple Silicon 无窗口复跑：`node --import tsx native/nsh-preview/smoke-agent-trade.mjs --evidence nsh-macos-agent-trade-verification.json`。测试使用回环 HTTP 集市、Rust 生成的查价脚本、共享助手工具和独立历史读写进程，不启动 AppKit／WKWebView，也不调用模型服务。

「为构筑槽位生成查价草稿」从当前装备组选择已装备的槽位，先在原生助手显示物品、底材、稀有度和构筑区服。将草稿带入查价页会预填装备原文，赛季留空，词缀、装备状态及价格等可选筛选不预选。切换区服或构筑快照会清除该草稿；填写赛季后，点击「查询官方报价」或确认词缀搜索才发起查价请求。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentPriceDraftTest`；证据为 `agent-price-draft-verification.json`。

「为构筑槽位生成『找到更好』草稿」选择当前装备组的已装备槽位，由本地 PoB2 计算 Full DPS × 1、有效生命池 × 0.5 对应的实际查询。助手和集市表单均可查看交易类别、稀有度、最低加权分和各词缀权重；填写赛季后，只有点击「搜索加权候选」才提交。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentFindBetterDraftTest`；证据为 `agent-weighted-draft-verification.json`。

「打开构筑更新预览」使用当前构筑保存的 WeGame 或 `poe.ninja` 来源，打开既有「来源更新」页并检查差异。界面按构筑信息、天赋、装备、技能和其它设置展示变化。预览和勾选分区不修改构筑；只有「应用所选分区」才更新内存草稿，另行保存才写入构筑库。Windows 隔离真窗口复跑：WeGame 用 `python -B native/nsh-preview/smoke-wegame.py --assistant-preview`，`poe.ninja` 用 `python -B native/nsh-preview/smoke-poe-ninja.py --assistant-preview`；证据为 `agent-build-update-preview-verification.json`。

Apple Silicon 真窗口回环：在已登录桌面的 Mac 上从仓库根目录运行 `python3 -B native/nsh-preview/smoke-macos.py --assistant-preview`。脚本构建临时调试 `.app`、以独立 `HOME` 启动，并在回环提供两个已保存角色中的目标角色更新。按终端提示在 AppKit 窗口核对来源和五分区差异，导出预览前、勾选未应用及取消后的三份 `.spoe`。脚本核对目标角色的唯一请求、完整 PoB XML、原 `.spoe` 和构筑库字节，证据 `agent-build-update-preview-verification.json` 分开记录人工窗口确认和自动核对。此入口须在本机图形会话执行；当前仍待 Apple Silicon 实机验收。

## 参考资料与社区（阶段 3）

主窗口的「参考资料」复用 Electron 的内置资料站，支持添加、更名、修改地址、移除和恢复默认。自定义列表原子保存到预览数据目录的 `reference-sites-v1.json`。资料站和 KOOK 邀请通过系统打开 HTTPS 链接，不在 NSH 中创建网页视图。

真窗口回归命令：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -ReferencesTest`。测试捕获系统外部打开请求，核对准确地址、HTTPS 校验、重启保留和恢复默认，不启动外部浏览器。

Windows 和 macOS 的「构筑中心 → 从链接导入」可粘贴 poe.ninja 的 PoE2 角色链接（支持 profile、builds、passive-tree 后缀及既有镜像）。Rust 仅向 poe.ninja 固定 HTTPS API 请求公开 PoB Code，不发送 Cookie 或 Authorization，也不跳转。导入成功后是普通未保存构筑，可继续计算、保存或导出；来源记录为规范化官网链接，查询参数与片段不会保存。Windows 真窗口回环复跑：`python -B native/nsh-preview/smoke-poe-ninja.py`。macOS arm64 CI 运行 `poe_ninja::tests`，使用本机 HTTP 夹具验证固定 API 路径、Unicode、链接规范化、响应上限及禁止跟随跳转。

Windows 和 macOS 的构筑中心也可粘贴 WeGame PoE2 分享链接。Rust 将分享码交给 PoE2DB，再从同源的指定结果页提取 PoB Code；不传 Cookie 或 Authorization，也不执行页面脚本。导入生成未保存的国服构筑，保留可用于重新导入的规范化 WeGame 来源链接。Windows 真窗口回环复跑：`python -B native/nsh-preview/smoke-wegame.py`。macOS arm64 CI 运行 `wegame::tests`，用回环验证两步转换的成功路径、外站位置拒绝，以及不把脚本文本当作 `pobCode` 字段。

打开带来源链接的 WeGame 或 poe.ninja 构筑后，在「来源更新」检查远程版本。差异按构筑信息、天赋、装备、技能和其它设置分区；只将明确选中的分区合并进当前草稿，点击「保存构筑」后才写盘。离开该页会取消预览，迟到的响应不会重新打开它。Windows WeGame 回环复跑：`python -B native/nsh-preview/smoke-wegame.py --update`。poe.ninja 的真实角色刷新仍依赖上游接口恢复。

## 原生计时浮窗（阶段 3）

Windows 和 macOS 的主窗口均可用「系统时间」打开原生置顶计时窗，显示本地 24 小时制时间，精确到秒。`clock.read` 同时返回距下一秒的延迟；关闭浮窗停止刷新，重新打开立即读本地时间。三个计时模式复用同一原生浮窗。

[Apple Silicon 无窗口 CI #47687579176](https://github.com/yoyofx/superpoe/actions/runs/47687579176) 通过：按系统 `UTC+05:45` 偏移核对 `clock.read` 的本地显示，以及 `nextTickMs` 对齐下一秒、连续四次采样没有漏秒。见[实测采样与散列](../../docs/design/evidence/macos-system-clock-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用非 UTC 时区区分本地和 UTC 时间）：

```bash
export TZ=Asia/Kathmandu
export SUPERPOE_SYSTEM_CLOCK_EVIDENCE=/tmp/nsh-macos-system-clock-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact system_clock::headless::reads_local_time_and_refreshes_on_second_boundaries --nocapture
```

AppKit 真窗口单独待验：时间显示与系统一致、置顶、关闭重开、三个模式共用窗口及关闭主窗后退出。

Windows 的「异界地图计时」切换同一个置顶窗。首次使用点「选择 Client.txt」，选择游戏目录下的 `logs/Client.txt`。Rust 从文件末尾开始读取新增行；地图区域生成后等待载入事件（无载入标记时 5 秒后开始），下一个真实区域生成或游戏正常关闭时结算本次停留。切回系统时间不会中断计时。所选文件位置保存在预览设置中；本次停留只保留在内存，不回读历史日志。轮转或截断从新的文件末尾继续监听。

macOS 可从主窗口打开原生「异界地图计时」浮窗，并与「剧情指引」共用所选的 `Client.txt` 和用户目录中的 `story-log.v1.json`，无需重新选择。地图停留计时使用相同的加载和离区规则；关闭浮窗后宿主仍读日志，退出应用后本次停留不会保留。

[Apple Silicon 无窗口 CI #47682532334](https://github.com/yoyofx/superpoe/actions/runs/47682532334) 通过：`MapSavanna` 生成后等到完整加载标记才开始计时，进入藏身处后耗时冻结；共享状态测试另核对 5 秒回退和日志轮转。[实测快照与散列](../../docs/design/evidence/macos-map-timer-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用临时日志夹具，无需游戏日志或 `.app` 资源）：

```bash
export SUPERPOE_MAP_TIMER_EVIDENCE=/tmp/nsh-macos-map-timer-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  map_timer:: -- --nocapture
```

AppKit 真窗口独立待验：原生浮窗打开和重开、日志选择与共享路径、加载后开始计时以及离区冻结。真实游戏长时计时另行验收。

在可见的 Windows 桌面运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -ClockTest`；异界地图用例使用同一脚本加 `-MapTimerTest`，并通过 UI Automation 打开临时日志夹具。Windows x64 真窗口通过：分段追加 `MapSavanna`、载入标记开始计时、离开到藏身处冻结耗时、与系统时钟复用同一 HWND、重启恢复所选文件并跳过历史。主窗与浮窗均未创建 WebView。真实游戏长时观察另行进行。

「故事开荒计时」复用同一原生浮窗和 `Client.txt`。开始、暂停、继续、完成和重置由用户控制；进度按锁定 PoB `WorldAreas.lua` 中已知的区域 ID 向前推进，第一至第四章和幕间分别计时。切换到其他显示模式自动暂停；运行中退出应用则保留计时锚点，重启后计入关闭时长。预览以版本化文件原子保存运行中和已完成的记录。

macOS 的「故事开荒计时」与异界计时、剧情指引共用已选 `Client.txt`。运行中冷启继续累计，暂停后冷启仍暂停；完成的轮次可从「开荒历史」查看本机记录。

[Apple Silicon 无窗口 CI #47683997454](https://github.com/yoyofx/superpoe/actions/runs/47683997454) 通过：按日志从第一章推进到幕间，旧章、未知区域和异界地图不推进；暂停冷启仍为 1 秒，运行中冷启从 2 秒续至 3 秒并保留原分段，完成后保存五段本机轮次。见[状态快照与散列](../../docs/design/evidence/macos-campaign-timer-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（使用临时日志和用户目录）：

```bash
export SUPERPOE_CAMPAIGN_TIMER_EVIDENCE=/tmp/nsh-macos-campaign-timer-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  campaign_timer:: -- --nocapture
```

AppKit 真窗口单独待验：计时窗和五段显示、暂停及继续、切到异界计时自动暂停、重开结果和本机历史。真实游戏长时计时另验。

Windows 和 macOS 可在「开荒历史 → 导入 campaign.sqlite」选取 Electron 关闭后的源库。Windows 默认源路径为 `%APPDATA%\SuperPoE2\timer\campaign.sqlite`。宿主只读复制源库并校验轮次、分段及完整性，拒绝仍被写入或带 WAL／SHM／回滚日志的源文件。通过后原子保存 NSH 用户目录中的 `campaign-history-v1.json`，冷启读回已导入的状态和毫秒级分段；本机计时数据保持独立，导入中的运行轮次只显示原检查点。见 [Windows 真窗口证据](../../docs/design/evidence/windows-campaign-history-import-2026-12-03.json)。

[Apple Silicon 无窗口 CI #47686392250](https://github.com/yoyofx/superpoe/actions/runs/47686392250) 通过：导入和冷启读回三轮，保留运行中检查点及零值／缺失区别；拒绝活动写入、WAL 和损坏库，源库散列与本机计时不变。见[实测记录与 SHA-256](../../docs/design/evidence/macos-campaign-history-import-ci-2026-12-07.json)。

Apple Silicon 无窗口复跑（以 Electron 生产 Schema 生成临时 SQLite 夹具）：

```bash
export SUPERPOE_CAMPAIGN_HISTORY_FIXTURES="$(mktemp -d)"
export SUPERPOE_CAMPAIGN_HISTORY_EVIDENCE=/tmp/nsh-macos-campaign-history-verification.json
node --import tsx native/nsh-preview/campaign-history-fixture.mjs "$SUPERPOE_CAMPAIGN_HISTORY_FIXTURES"
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --ignored --exact campaign_history::headless::imports_checkpointed_sqlite_without_writing_source --nocapture
```

AppKit 真窗口单独待验：原生选择器和取消、导入列表、冷启动读回及源库散列；用隔离夹具核对本机计时文件。

Windows 真窗口验收命令：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CampaignTimerTest`。夹具覆盖章节推进、未知和旧区域不推进、暂停／恢复、重启续计、切换模式自动暂停及无 WebView。 当前 Windows `0.1.1` 安装版另通过了持续追加合成日志的长时真窗口复验，覆盖手动暂停／续计、暂停及运行冷启不重放、五段本机历史，见[计时日志和证据](../../docs/design/evidence/windows-nsis-long-campaign-timer-2026-12-07.json)。

在「开荒历史 → 本机已完成轮次」选一轮「设为基准」，再选另一轮，即可查看总耗时和五个章节的「所选轮次 / 基准 / 差值」，精确到毫秒。正值表示所选轮次更慢，负值表示更快；缺失的分段用 `—`，实录零值照常比较。「导入历史」中的已完成轮次可在该页内比较，未完成的导入检查点只供查看。当前轮次仍在计时页。

章节对比真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CampaignComparisonTest`。同一路线按 `Client.txt` 夹具回放两轮，对照磁盘记录核验总耗时、五段用时及差值，冷开重新选择基准后结果一致。证据 `campaign-comparison-verification.json`。

「开荒历史 → 全程统计」按当前来源显示完整轮次、全程最佳和全程平均。仅已完成且五段均有正耗时的轮次参与；平均显示到毫秒，无样本时耗时显示「—」。本机和导入历史分别计算，浏览不改写记录。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CampaignRouteStatsTest`，证据 `campaign-route-stats-verification.json`。

同页的「累计完成用时」合计当前来源所有已完成轮次的总耗时，包含部分章节和未归入章节的时间。按 Electron 口径先累加毫秒、再截到秒；空来源显示 `00:00:00`，翻页不影响结果。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CampaignCompletedTimeTest`。[SQLite 对照和窗口证据](../../docs/design/evidence/windows-campaign-completed-time-2026-12-09.json)。

「开荒历史 → 分章统计」按当前来源展示第一章至第四章及幕间的最佳、平均、最近用时和样本数。每章只计入已完成且该章有正耗时的轮次，无样本时显示「—」；最近取符合条件的最大轮次 ID，平均显示到毫秒。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CampaignChapterStatsTest`。[五章 SQLite 对照和真窗口报告](../../docs/design/evidence/windows-campaign-chapter-counts-2026-12-09.json)。

「开荒历史」按轮次 ID 倒序，每页最多 20 条。切换本机／导入历史时回到第一页；同一来源可跨页沿用基准。导入的未完成检查点仍可浏览，全程和分章统计继续计算该来源的所有合格轮次。Windows 隔离真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CampaignHistoryPagesTest`，证据 `campaign-history-pages-verification.json`。

## 阶段 2 进度

- 原生「伤害结构」页已读取与 Electron 共用的报告模型。Windows smoke 对照同一构筑的伤害报告 DPS。
- 阶段 5 已在原生「伤害结构」接入技能选择。打开构筑并计算后，可按技能组切换报告技能并查看伤害来源；选择只影响当前报告及其图片。NSH Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -DamageSkillTest`。用 Stormweaver `.spoe` 验证第 8 组 Arc、Ice Nova 和快速切换，核对来源、DPS、平均击中、有效频率、分类型伤害及构筑散列，并用 Windows OCR 核对两份 PNG 的 DPS。Electron 0.5.6 隔离窗口打开同一份 `.spoe` 并显式选择对应基础形态，数值按各自界面精度一致。NSH 证据 `damage-skills-nsh.json`，Electron 证据 `damage-skills-electron.json`。
- 所选技能有多个 PoB 形态时，原生报告显示「技能形态」入口。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -DamageFormTest`。用同一 Stormweaver `.spoe` 对照 NSH 与 Electron 0.5.6 的 Ice Nova 基础／Cold-Infused：技能等级基底、冰冷基础区间、DPS、平均击中、频率和分类型 DPS 一致，仅显示精度不同。测试在同一技能上往返切换、核对两个 PNG 的 DPS，并确认构筑散列不变。证据 `damage-forms-nsh.json`、`damage-forms-electron.json`。
- 「打开伤害计算图」显示当前技能和形态的分类型伤害流向。可选择节点查看阶段数值和来源，沿上下游连线切到关联节点，并缩放、拖动或适应窗口。Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -DamageGraphTest`。用 Ice Nova 夹具核对冰冷基底、冰冷转闪电、冰冷及闪电额外获得火焰，以及最终 DPS；Electron 0.5.6 用同一 `.spoe` 对照流程图及来源面板。证据 `damage-graph-nsh.json`、`damage-graph-electron.json`、`damage-graph-parity.json`，以及 NSH 窗口截图和 Electron 导出的图。
- 原生「属性收益」页通过 Rust 调用 LuaJIT 批量复算，沿用 Electron 的攻击／防御基准、探针和采样规则。有 Full DPS 技能选择时按 Full DPS 排序，否则按实际 DPS 总和排序。使用 `-ProbeTest AllDPS` 和 `-ProbeTest FullDPS` 可分别在实际 Windows 窗口对照独立的 LuaJIT 计算，并验证复算前后导出的 PoB XML SHA-256 一致。
- Windows 两张原生分析页均可保存报告 PNG 或复制报告图片。Rust 根据完整报告排版和生成像素，属性筛选不会删减导出的攻击、防御或技能数据。图片 smoke 使用真实保存对话框、Windows OCR 及 Windows Forms 剪贴板读取，比对 PNG 与粘贴图像的像素；运行时需解锁桌面并安装 Windows OCR 语言包。
- macOS 的「伤害结构」和「属性收益」均提供「保存报告 PNG」与「复制报告图片」。伤害结构使用所选技能和形态；属性收益包含全部攻击、防御探针和纳入的 DPS 技能，页面筛选只影响攻防两表。Core Text 和 Core Graphics 离屏生成完整 PNG，可以通过原生保存对话框写入文件，或在点击复制后以 `public.png` 写入系统剪贴板。
- 天赋树独立入口位于 [tree/](tree/)。默认构建会将画布和生成资源放入 `target/tree/`。只在打开天赋页时创建 WebView2，使用固定的 `https://tree.superpoe.local/index.html` 本地映射和独立 profile。切出、最小化和打开未保存确认时卸载子视图。`--no-default-features` 可构建阶段 1 的纯原生版本。
- 桥接按视图和来源接受受限的节点操作；Rust 与构筑会话都检查 session ID 与 revision，过期消息重新同步。天赋工具栏支持搜索、武器组、Spec、撤销和重做。撤销与重做在当前构筑和 Spec 内恢复完整 PoB XML 快照；撤销后提交新的天赋编辑会清空重做历史。选择画布插槽或打开原生「珠宝插槽」面板，可用 PoB 珠宝文本插入、替换或取下珠宝，撤销恢复当前 Spec 的绑定和原始物品记录。
- 原生升华选择更新当前 Spec 和 PoB 构筑摘要，撤销恢复切换前的完整 XML。升华 smoke 核对 Pixi 实际投影、导出的节点分配和 LuaJIT 读取结果。
- Windows 真窗口重做复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -TreeRedoTest`。在同一构筑切换升华并依次保存编辑、撤销与重做结果；对照节点计数、Pixi 升华投影和持久化 PoB XML，并在冷启动后重开。证据 `tree-redo-verification.json`。
- 双 Spec 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -TreeSpecTest`。同一构筑在 Stormweaver 与 Chronomancer 间切换：两个 Spec 的共享插槽绑定不同珠宝，并各有一个仅本 Spec 分配的插槽。珠宝投影直接读取当前 PoB XML。核对节点计数、独有插槽、原生面板珠宝名和 Pixi 绘制回执，再从每次显式保存的构筑库解压完整 PoB XML，检查只有 `Tree/@activeSpec` 变化。冷开核对最后保存的 Spec。证据 `tree-spec-verification.json` 与各阶段 `.xml`。
- 连续分配普通节点的 Windows 真窗口复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -TreeAllocationTest`。按 WebView2 客户区坐标依次点击与职业起点相连的 `44871` 和下游 `30346`，核对 Pixi 命中与绘制回执；两次分配完成后才显式保存，验证完整 PoB XML 仅当前 `Spec/@nodes` 变化。证据 `tree-allocation-verification.json` 与保存前后的 XML。
- 天赋珠宝撤销和导出复跑：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -JewelTest`。Windows 隔离真窗口核对插槽 `21984` 的五次 Pixi 回执和五份原生 `.spoe` 导出；撤销取下、撤销插入分别逐字节恢复镶嵌后和原始完整 PoB XML，本次未复现 2 秒 JS 超时。证据 `jewel-undo-export-verification.json`。
- 选择支持半径的珠宝插槽后，可查看已镶嵌珠宝的半径效果，或通过「半径选项」在画布上预览 PoB 的半径定义。Windows smoke 对照 Pixi 内外半径和直接 LuaJIT 结果，并核对预览前后 XML。珠宝文本编辑按需展开，紧凑窗口下也能保留画布空间。

```powershell
npx.cmd tsc -p native/nsh-preview/tree/tsconfig.json
cargo +stable-x86_64-pc-windows-msvc test --locked --manifest-path native/nsh-preview/Cargo.toml
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -TreeFixture C:/fixtures/fixture.spoe
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -JewelTest
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AscendancyTest
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -RadiusTest
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -TreeDpiTest -TreeDpiWebViewInput
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -ProbeTest AllDPS
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -ProbeTest FullDPS
powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -ReportImageTest
```

Apple Silicon 无窗口重放使用与 [Windows 专项](../../docs/design/evidence/windows-damage-report-2026-12-03.json) 相同的 [136 节点 Stormweaver 构筑](fixtures/damage-report-stormweaver.spoe)。锁定 LuaJIT 复算数值，宿主保存出口生成 PNG，再以 Apple Vision OCR 核对实际像素中的标题和数值。[无窗口 CI #47759093603](https://github.com/yoyofx/superpoe/actions/runs/47759093603) 通过（[证据](../../docs/design/evidence/macos-damage-report-ci-2026-12-07.json)、[原始 PNG](../../docs/design/evidence/macos-damage-report-ci-2026-12-07.png)）。AppKit 真窗口及保存对话框待独立实机验收。

```bash
export SUPERPOE_DAMAGE_REPORT_EVIDENCE="$(mktemp -d)"
node --import tsx native/nsh-preview/smoke-damage-report.mjs "$SUPERPOE_DAMAGE_REPORT_EVIDENCE"
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact report_image::tests::exports_damage_fixture_without_windows --ignored --nocapture
swift native/nsh-preview/smoke-damage-report.swift "$SUPERPOE_DAMAGE_REPORT_EVIDENCE"
```

「属性收益 → 保存报告 PNG」无窗口复跑与 [Windows 属性收益专项](../../docs/design/evidence/windows-attribute-gains-report-2026-12-03.json) 共用同一 Stormweaver 构筑。编译后的 NSH 界面通过原有 LuaJIT 探针入口计算，分别在未筛选和两张表无匹配项时执行保存。两份 PNG 必须逐字节一致；再用 Apple Vision 核对实际图像中的技能 DPS、攻防基准及代表性探针数值。 [无窗口 CI #47763715266](https://github.com/yoyofx/superpoe/actions/runs/47763715266) 通过（[证据](../../docs/design/evidence/macos-attribute-gains-report-ci-2026-12-07.json)、[原始 PNG](../../docs/design/evidence/macos-attribute-gains-report-ci-2026-12-07.png)）；AppKit 真窗口和保存对话框待实机验收。

```bash
export SUPERPOE_ATTRIBUTE_GAINS_REPORT_EVIDENCE="$(mktemp -d)"
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact report_image::investment_test::saves_full_attribute_gains_from_filtered_page --ignored --nocapture
swift native/nsh-preview/smoke-damage-report.swift "$SUPERPOE_ATTRIBUTE_GAINS_REPORT_EVIDENCE" attribute-gains-report
```

macOS 图片剪贴板无窗口复跑：使用系统分配的独立 `NSPasteboard`，核对两张报告各写入一个 `public.png` 项目，读回字节分别与保存版 PNG 完全一致。[无窗口 CI #47766614461](https://github.com/yoyofx/superpoe/actions/runs/47766614461) 通过（[剪贴板证据](../../docs/design/evidence/macos-report-clipboard-ci-2026-12-07.json)）。真实 AppKit 窗口中的复制按钮和跨应用粘贴待实机验收。

```bash
export SUPERPOE_REPORT_CLIPBOARD_EVIDENCE="$(mktemp -d)"
node --import tsx native/nsh-preview/smoke-damage-report.mjs "$SUPERPOE_REPORT_CLIPBOARD_EVIDENCE"
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact report_image::clipboard_test::copies_both_reports_to_an_isolated_png_pasteboard --ignored --nocapture
```

多屏用例需要 Windows 上两块扩展显示器，一块为 100%，另一块为 125%–200%。它不修改系统缩放。用例在两个屏幕间移动同一个 NSH 窗口，核对 Win32 窗口 DPI、WebView DPR、Pixi 后备缓冲区和原生未保存确认。默认通过 Windows 桌面输入移动鼠标、点击和滚轮，期间需保持预览在前台并让光标空闲。`-TreeDpiWebViewInput` 让测试从 WebView2 的输入分发器注入由子窗口物理坐标换算的移动、点击和滚轮；它覆盖 Pixi 命中与缩放，可以在锁屏时运行。

2026-11-30 Windows x64 实测（Stormweaver，插槽 21984）：

| 路径 | 显示器 | 窗口 DPI | WebView DPR | Pixi 后备缓冲区 |
| --- | --- | ---: | ---: | ---: |
| 起始 | 2560 × 1440，100% | 96 | 1 | 864 × 191 |
| 跨到副屏 | 1920 × 1080，150% | 144 | 1.5 | 1299 × 285 |
| 返回主屏 | 2560 × 1440，100% | 96 | 1 | 864 × 191 |

三次均命中并选中插槽，滚轮放大后仍命中同一插槽。两块屏幕上的原生未保存确认打开时均移除了 WebView2 子窗口，取消后恢复；跨屏移动本身保留同一个 NSH 天赋树子窗口。验收采用 WebView2 测试输入分发，证据目录中的 `tree-dpi.log` 记录了 DPR、坐标和渲染尺寸。

## 阶段 3：原生官方集市入口

顶部「官方集市」不依赖构筑。选择国服或国际服后，Rust 才创建对应的持久 WebView2 profile。两个区使用预览数据目录的 `market-webview` 环境及各自的 `cn`、`global` 命名 profile；登录弹窗沿用发起区服。原生「清理本区」经确认后关闭本区登录弹窗、离开旧页面并清理该 profile。测试与官网 profile 的目录独立，树画布也继续使用独立环境。

在仓库根目录，构建默认 features 的 Windows 调试预览后运行：

```powershell
python -B native/nsh-preview/smoke-market.py
```

脚本驱动同一个 NSH 应用的原生按钮，在同一个回环 origin 分别写入各区的持久 HttpOnly Cookie 和站点存储，检查同区弹窗、跨 origin 弹窗拦截、关闭后重启、国服单区清理和清理后的再次冷启动。该用例使用临时 APPDATA，不读取或更改实际账号数据。真实官网登录与 Search → Fetch 需另行验收。

2026-11-30 Windows x64 实测四轮全部通过：两区初始隔离、重启后双区保留、原生工具栏只清理国服、再次冷启动后国服仍为空且国际服的数据仍保留。每轮退出集市都卸载了子 WebView，应用正常退出。

### 保存和恢复官网搜索

在对应区服的官网运行搜索，看到结果后点击「保存当前搜索」。预览只使用最近两分钟内同区、同赛季成功捕获的 Search POST。官网结果页使用短搜索 ID 时按 ID 匹配；使用 gzip 压缩的查询条件时，解码后必须与捕获的 POST 条件一致。每区最多保存 32 份；按同赛季的当前官网搜索码或相同条件识别重复项；重新保存时更新该项并移到列表顶部。手动替换条件后的旧结果仍可另行收藏。清理登录会话不会删除搜索条件。旧版 `market-searches` 每区单条文件可直接读取，保存第二条不同搜索时才升级该区文件。快照只保存区服、赛季、搜索 ID 和筛选条件，不保存请求头、Cookie 或登录跳转参数。

在该区集市页点击「已保存搜索」并选择一条，或点击「恢复已保存搜索」快捷恢复最近保存项。预览在本区 WebView 会话内重新提交 Search，有结果时使用新的搜索 ID 验证一条 Fetch，然后打开新的结果页。冷启动及打开列表不会自动重放。Windows 真窗口可用 `python -B native/nsh-preview/smoke-market.py --saved-searches` 复跑：两区各从一条旧记录升级到两条，冷启动后分别选择四条记录，核对同区 Search／Fetch、相同搜索 ID 的区服隔离和磁盘文件未重写。

搜索码失效时，在该条已保存搜索旁点「刷新搜索码」。预览按原区服和赛季重放已保存条件；Search 返回空结果或 Fetch 核验通过后，原位保存新搜索码并打开结果页。记录 ID、目录归属和原顺序保留；请求失败时保留旧码。结果页缺少可用请求快照时，可显式选择「仅保存结果页搜索码」；这类条目无法重放，点击恢复或刷新会提示在官网重新执行搜索，再点「保存当前搜索」。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-code-refresh`，证据 `market-search-code-refresh-verification.json`。

在「已保存搜索」点该条搜索的「管理搜索…」，可编辑名称和多行备注、确认删除，或用本区当前官网结果页更新。更新允许更换赛季，保留记录 ID、原名称、备注、目录和卡片排序；确认区会提示当前页若只有搜索码，更新后原有条件会被移除。删除搜索保留已有购买目标及机会历史。管理操作只写本区 NSH 搜索数据，旧搜索文件保留；名称和备注也随备份迁移。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-manage`，证据 `market-saved-search-management-verification.json`。

在「已保存搜索」的「所有搜索」或「未分组搜索」中可新建根目录；选中一个目录后可点「新建搜索子目录」。目录列表显示完整路径，同级目录不能重名。重命名保留目录 ID 和原有搜索成员。删除目录并确认后，该目录的直属搜索移回「未分组搜索」，子目录连同各自的成员移到上一级；若提升会造成同级重名，先改名再删除。也可以用「移动搜索」调整单条搜索的分组；「所有搜索」仍按原保存顺序显示。本地每区最多 32 个目录；目录编辑随本区 `market-searches/<realm>.json` 原子保存，冷启动恢复。已有 v1／v2 搜索文件仍可读取，首次使用目录才写入 v3；原有平面 v3 目录作为根目录读取。以相同搜索条件重新保存并获得新搜索 ID 时，保留原目录。目录操作不发起 Search／Fetch，也不改变已有 Live 目标。

选中目录后，点「移动搜索目录」可将它移至本区根级或其他目录。移动保留该目录的 ID、整个子树及搜索成员关系。自身和后代不能作为目标；目标位置如有同名目录，先改名再移动。

点「调整搜索目录顺序」可上下移动当前层级的目录，再点「保存目录顺序」。在「所有搜索」或「未分组搜索」中调整根目录；选中一个目录后只调整它的直属子目录。顺序随本区目录保存，父子关系、搜索成员和搜索列表顺序不变。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-folders`。验证 v1／v2 升级、两区同名目录及同 ID 搜索隔离、移入和移回未分组、冷开与文件指纹。证据 `market-search-folders-verification.json`。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-folder-rename`。在已有分组上验证改名、重名拒绝、取消、成员不变及名称冷开恢复；另一服文件的 SHA-256 和修改时间始终不变。证据 `market-search-folder-rename-verification.json`。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-folder-delete`。验证取消不写盘、确认后两个成员移回未分组、其他目录和原有查询顺序保留、冷启动后分组正确，并核对另一服文件的 SHA-256 和修改时间。证据 `market-search-folder-delete-verification.json`。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-nested-folders`。从现有根目录创建两级子目录，把搜索移入最深一层，冷启动后核对完整路径、父子关系和成员。另一服文件的 SHA-256 和修改时间不变。证据 `market-search-nested-folders-verification.json`。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-folder-move`。验证禁止移入自身或子目录、取消不写盘、确认目标后整棵子树和搜索成员保持不变，以及冷开后恢复新路径。另一服文件的 SHA-256 和修改时间不变。证据 `market-search-folder-move-verification.json`。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-folder-order`。分别调整根级和同一父级下的目录顺序，验证取消不写盘、保存后冷开恢复、父子关系和搜索成员不变，并核对另一服文件的 SHA-256 和修改时间。证据 `market-search-folder-order-verification.json`。

在选中的目录或「未分组搜索」中，至少有两张卡片时，可点「调整搜索卡片顺序」，用上移／下移调整并保存。排序按赛季和搜索 ID 记录，相同条件重新捕获时保留本组顺序，移到其他组后按目标组的规则显示。「所有搜索」、快捷恢复以及 Live 的选择列表沿用保存顺序。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-card-order`。验证同目录不同赛季的同 ID 卡片能独立排序，取消不写盘，冷开恢复新顺序，查询条件、目录归属及另一服文件不变。证据 `market-search-card-order-verification.json`。

`.spoe-backup` 外层版本保持 v1。含搜索目录或卡片排序时，`main.marketSearches` 使用 v3，保存目录树、同级目录顺序、搜索成员关系和卡片顺序。无目录和卡片排序时，各区至多一条沿用 v1 快照，存在多条时使用 v2 集合。恢复在同一个预览配置事务中完成，无需联网。已有目录或排序记录的区服保留本地分组与顺序（包括有过目录但已清空的情况），新导入的搜索保持未分组。NSH v1 旧版单条备份沿用原有的本区空槽规则；Electron v3 多条搜索及共用目录的合并规则见上方备份说明。Windows 回环脚本的 `nsh-search-backup` 轮次覆盖旧版快照，Rust 单测覆盖 v2 集合恢复、非法 v3 关系整包拒绝及未分组卡片顺序的备份往返。

Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --saved-search-folder-backup`。使用原生对话框导出并恢复到空配置，冷启动后检查两区不同的根级及子级顺序、搜索归属，再重新导出核对完整数据。重复恢复和冷启动不重写配置，恢复未发起集市 API 请求。证据 `market-search-folder-backup-verification.json`。

2026-11-30 Windows 正常预览实测：用户登录国服和国际服后，两区均从真实官网结果页保存并恢复搜索，界面均显示「已恢复搜索，Fetch 已核实一条挂单」。两区也各有一条通过 Fetch 核验的真实挂单写入本区仓库，均保留为待 PoB 转换来源。完全关闭并重启后无需再次输入凭据，两区仍可恢复：国服首次通过，国际服首次失败、官网搜索表单就绪后重试通过。随后按用户确认只清理国服：国服回到 QQ／微信登录，已保存搜索和仓库收藏仍在。国际服官网完成验证后，未重新登录即可恢复保存的搜索，原生界面显示「已恢复搜索，Fetch 已核实一条挂单」。

### 收藏挂单到装备仓库

在官方结果卡片内点击「收藏到装备仓库」。卡片显示核验中、已收藏或可重试状态，刷新后从本区仓库恢复已收藏标记。页面适配器只提交挂单引用；预览校验当前区服、搜索和挂单 ID，用本区会话调用官方 Fetch，只有响应中存在唯一的匹配挂单才写入仓库。若页面改版后卡片按钮无法识别，可用原生「读取当前挂单」按结果顺序选择。「装备仓库」显示本区已保存的物品和价格；清理会话后保留收藏。

收藏位于预览数据目录的 `equipment-library/market`。先原子保存经 Fetch 核验的来源，再通过现有 LuaJIT sidecar 调用 PoB `normalizeItem`。底材、稀有度、装备状态和词缀核对通过，并且 `BuildRaw()` 再解析稳定时，仓库保存规范化的 PoB 文本、版本与指纹。否则保留「待 PoB 转换」来源。转换目前接受 PoB 可无损处理的英文普通、稀有及传奇装备，以及下述可精确核对的国服闪光传奇。未鉴定、带插槽或未支持的词缀与状态仍保留为待转换。旧收藏继续可读，重新收藏可用新版 Fetch 快照尝试转换。

卖家、私聊文本和网页参数不入库。卡片适配器使用 WebView2 隔离执行环境，只接受真实用户激活；官网脚本不可调用收藏绑定。回环脚本覆盖新增卡片、跨区／跨查询卡片拒绝、页面脚本模拟点击不发 Fetch、Fetch ID 不匹配后可重试、真实卡片点击入库和刷新后恢复收藏标记。完整装备工作台仍在后续阶段。

在「装备仓库」可按名称或底材搜索当前区服、当前目录的收藏，忽略大小写及首尾空白；点击「清除收藏搜索」可恢复当前目录完整列表。搜索仅在原生界面过滤已加载的收藏，不请求官网。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py <Windows 预览 exe>`，其中 `favorites-search` 轮次覆盖双区搜索与清除。

「新建收藏目录」可在当前区服的根目录或子目录下创建目录。打开目录后可沿路径浏览、返回上一级或回到本区根目录，冷启动后可继续查看。点击条目旁的「移动收藏」，选择本区目录或根目录后按「将收藏移到此处」；搜索按当前目录过滤。目录和收藏归属保存在预览配置中。上述 Windows 回环脚本的 `favorites-folders` 和 `favorites-move` 轮次覆盖目录创建、同区移动和冷启动浏览。

打开本区收藏目录后可点「重命名收藏目录」。保存立即更新路径和目录列表，并保留子目录及收藏归属。Windows 回环脚本的 `favorites-folder-rename` 轮次覆盖冷启动和另一服数据隔离。

在本区收藏目录内可点「删除收藏目录」并确认。直属子目录和收藏会上移一级，更深层的目录及收藏仍在原处。Windows 回环脚本的 `favorites-folder-delete` 轮次覆盖提升到父目录和根目录，以及冷启动后的归属。

进入本区收藏目录后可点「移动收藏目录」，选择本区根或另一目录，再点「将目录移到此处」。子目录和收藏会随原目录出现在新路径。Windows 回环脚本的 `favorites-folder-move` 轮次覆盖目标校验和冷启动后的目录与收藏归属。

本区根或目录内有多个直属子目录时，可点「调整目录顺序」，用上移、下移调整并保存。Windows 回环脚本的 `favorites-folder-order` 轮次覆盖根目录和嵌套同级排序、取消及冷启动。

在收藏旁点「删除已收藏」并确认，可移除本区该条收藏及其目录归属。Windows 回环脚本的 `favorites-delete` 轮次覆盖取消、旧格式与备份恢复条目的删除、冷启动和另一服同挂单 ID 隔离。

在集市收藏旁点「标签」可逐行编辑并保存；保存空白会清除标签。标签按区服和挂单 ID 存在本地预览配置中，并可随装备载荷 v10 备份。Windows 回环脚本的 `favorites-tags` 轮次覆盖编辑、冷启动和区服隔离；`favorites-tags-backup` 轮次覆盖空配置恢复、原目录、同键冲突及旧 v9 重导。

在集市收藏旁点「备注」可查看和编辑多行文本，保存空白会清除备注。备注按区服和挂单 ID 保存在本地预览配置中，并可随装备载荷 v11 备份。Windows 回环脚本的 `favorites-note` 轮次覆盖原目录冷启动和同挂单 ID 区服隔离；`favorites-note-backup` 轮次覆盖空配置恢复、同键冲突及旧 v10 重导。

收藏可点「归档收藏」从默认列表和搜索隐藏。开启「显示归档收藏」后，仍可在原目录找到该条并取消归档。归档状态保存在本地预览配置，并可随装备载荷 v9 备份。Windows 回环脚本的 `favorites-archive` 轮次覆盖两种状态的冷启动和另一服同挂单 ID 隔离；`favorites-archive-backup` 覆盖空配置恢复、冷启动、v8 重导和跨区引用拒绝。

### 原生查价预览

在本区集市打开「查价」，填入赛季 ID，粘贴英文、简体中文、繁体中文游戏装备或 PoB 文本。普通、魔法和稀有装备按底材与稀有度查价，已鉴定的传奇还按名称查价。英文与 PoB 文本使用 LuaJIT，中文文本使用构建时内置的装备译名。预览复用本区集市会话，先核对官方赛季和 `/data/items`，再执行 Search 并 Fetch 首批至多十个挂单。国际服使用英文目录名称，国服使用简体中文目录名称。

传奇的名称和底材须同时在本区目录中唯一匹配；未鉴定、名称与底材不符或身份有歧义时不会提交 Search。查价识别 `Foil Unique`、简繁中文闪光标记和 PoB 的 `Rarity: RELIC`，普通与闪光传奇分别发送 `unique` 与 `uniquefoil`。报价、收藏和前往藏身处都核对原区服、赛季、Search ID、名称、底材及是否为闪光。收藏保留闪光类型的已核验快照；无法保真转换成 PoB 的挂单显示待转换。

Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-unique-foil`，见[双区普通与闪光的查询、报价及重验对照](../../docs/design/evidence/windows-market-price-unique-foil-2026-12-08.json)。普通传奇名称核对的历史验收：`--price-unique-name`，[三语及同底材拒绝记录](../../docs/design/evidence/windows-market-price-unique-name-2026-12-08.json)。

已核验的闪光传奇若能保真转换，其仓库卡片显示「闪光传奇」和「PoB 装备」，「查看原始文本」读回 `Rarity: RELIC`。国服的名称和底材须能唯一对应固定目录；单行、最多一个实值的隐式或显式词缀须能精确译成 PoB 英文。原语言词缀、闪光外观编号（含 `0`）和来源标记仍保存在核验快照。遇到无法对齐的词缀或未支持的装备状态时，仍显示「待 PoB 转换」。Windows 双区隔离真窗口复跑：`python -B native/nsh-preview/smoke-market.py --foil-favorite-pob`。[保存、拒绝普通版和冷启回读证据](../../docs/design/evidence/windows-market-foil-favorite-pob-2026-12-09.json)

Windows 中文查价可用单独拷贝的预览 EXE 验收，不依赖 LuaJIT；目标电脑须有 WebView2 和可用的本区会话。原生结果不显示卖家数据。

Windows 游戏热键默认关闭。退出预览后，使用 `native\nsh-preview\target\debug\superpoe-nsh-preview.exe --price-hotkey` 启动；与 Electron 并行时，只在一个客户端启用查价热键。默认 `Ctrl+D`。改键时，在「应用设置 → 游戏查价热键」聚焦「按下组合键」，按下新键后点「应用查价热键」。新键通过系统注册检查才保存到预览数据目录的 `price-hotkey.v1.json`；被占用时保留旧键。重新用 `--price-hotkey` 启动会读回已保存组合。

在前台 PoE2 悬停装备并按当前热键，Rust 核对窗口类和进程路径，再发一次 `Ctrl+C`。复制出的英文、简体中文或繁体中文装备文本进入当前区服的原生草稿。中文高级词缀和数值区间原样保留；选定本区赛季后由用户提交查价。默认与 Electron 一样直接复制装备，成功后剪贴板保留新文本。需要保护原剪贴板时，加上 `--preserve-price-clipboard`；该模式在遇到无法备份的格式时不发键，用户可单独授权下一次覆盖。只有核验到游戏进程写入才能恢复原内容；写入方不明时，若游戏仍在前台且剪贴板已更新为完整 PoE2 装备格式，草稿可直接填入，新文本留在剪贴板。

Windows 改键验收使用合成 `POEWindowClass`，可在没有安装 PoE2 的交互式桌面上复跑。脚本验证默认键、改键、系统占用拒绝、冷启动和无启动参数时的按键透传。见[测量与原始报告](../../docs/design/evidence/windows-price-hotkey-settings-2026-12-09.json)。

```powershell
$env:TEMP = $env:TMP = 'D:\opencode-smoke\nsh-price-hotkey-20261209'
New-Item -ItemType Directory -Force -Path $env:TEMP | Out-Null
cargo +stable-x86_64-pc-windows-msvc build --locked --offline --manifest-path native/nsh-preview/Cargo.toml
powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -PriceHotkeySettingsTest
```

保护模式真游戏验收：在有 PoE2 且已进入角色的 Windows 会话中运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -PriceClipboardGameTest`。按提示从纯文本编辑器复制验收标记，回到游戏悬停装备并按一次 `Ctrl+D`。脚本确认原生查价草稿已填、剪贴板序列发生变化且原标记恢复；结果为 `price-clipboard-real-game-verification.json`，不记录装备正文或剪贴板内容，也不提交查询。

Windows 热键与剪贴板验证：在前台为普通应用的 Windows 桌面运行 `cargo +stable-x86_64-pc-windows-msvc test --offline --locked --manifest-path native/nsh-preview/Cargo.toml -- --include-ignored --test-threads=1`。测试分别使用桌面热键注册和隔离的 Win32 剪贴板。真实 Windows 游戏实测：国际服繁体中文客户端在用户点击「允許下次 Ctrl+D 覆蓋剪貼簿」后，悬停装备按 Ctrl+D，装备文本自动填入查价框。改为默认覆盖后，用户复测确认国际服繁中直接按 Ctrl+D 即可填入，未再需要一次性授权。保护模式下恢复原剪贴板的真实游戏复测另行记录。国服简中热键因当前无可用实机测试环境暂缓；简中底材查价已有回环覆盖。

**macOS 游戏内取物。** 默认关闭；退出预览后，可用 `open -a "/path/to/SuperPoE2 NSH Preview.app" --args --price-hotkey` 启用。按 macOS「隐私与安全性」向预览授予输入监控和辅助功能权限后重开。在识别到的前台 PoE2 悬停装备并按当前热键（默认 `Ctrl+D`）时，宿主向该进程发一次复制键（原生客户端用 `Command+C`，识别到的兼容层客户端用 `Ctrl+C`）。普通前台应用的按键原样通过。读取到变化后的完整装备文本才填入当前区服草稿，赛季和提交仍由用户确认。新装备保留在剪贴板，读取不会清空或恢复内容。AppKit 真窗口的改键验收另记。

macOS 的公开剪贴板接口无法核验写入进程。指定 `--preserve-price-clipboard` 时，宿主不发送复制键；用户可读取当前剪贴板，或显式允许下一次覆盖后再按所设热键。本模式不会自动恢复旧内容。

Apple Silicon 无窗口复跑：

```bash
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  market_macos::game_clipboard::headless -- --nocapture
```

[Apple Silicon 无窗口 CI #47800331818](https://github.com/yoyofx/superpoe/actions/runs/47800331818) 验证三种语言取物和剪贴板边界，查价命令为 0（[验收证据](../../docs/design/evidence/macos-price-clipboard-ci-2026-12-07.json)）。测试不安装事件 tap、不向系统发送复制键，也不访问通用剪贴板。

**真实游戏：未执行。AppKit 真窗口：未执行。**

点击「识别查价词缀」可用共享 Xiletrade 目录预览可用条件。当前支持无歧义、无特殊来源标记、单个非负数值的显式词缀，下述双值词缀，以及配置天赋强化和法师之血继承的固定选项。识别成功的词缀默认选中，可以逐条取消选择。数值词缀可编辑上下限，初始最小值取装备当前数值，最大值留空。空白端点不限制数值，两端均空时仅要求存在该词缀；非数字或最小值大于最大值时不能提交。确认后先从同区官方 Stats 核对所选 Stat ID；有缺失则不发 Search，也不会自动改为底材查询。成功结果显示实际使用的词缀数。

两行共用一个数值的显式词缀在完整文本能唯一匹配时显示成一条审阅项。英文支持 PoB 合并后的词缀和有明确词缀标记的高级剪贴板；简繁中文高级文本支持普通前缀／后缀，以及传奇物品的传奇属性标记。实值来自装备文本，括号中的档位区间不参与查询。歧义、未知续行、特殊来源和超出两行的词缀仍省略；同一个双行词缀不会拆成两个条件。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-multiline-affixes`。[双区审阅、请求体和拒绝记录](../../docs/design/evidence/windows-price-multiline-affixes-2026-12-08.json)

血垒障壁（Bloodbarrier）的「格挡时施加腐化之血」也显示为一条审阅项，保留持续时间和伤害百分比的完整描述。按 Electron 的取值规则，范围用秒：`5 秒、50%` 默认只给 `explicit.stat_1695767482` 提交 `min: 5`。英文兼容交易目录的 `second` 和 PoB 的 `seconds`，简繁中文按完整模板匹配，两处档位区间都不参与查询。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-corrupted-blood`。[四次完整请求和拒绝记录](../../docs/design/evidence/windows-market-price-corrupted-blood-2026-12-08.json)

双生视界（Double Vision）的「双灵涌动」按完整两行显示冰霜与火焰次数。`explicit.stat_331648983` 的可编辑范围只用冰霜次数，沿用 Electron 的第一个实值；两个档位范围均只展示。仅在名称和底材能核对为双生视界、词缀为普通显式来源时加入审阅。支持简繁高级文本、英文高级文本及 PoB 的 `Surge`／`Surges` 写法。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-gemini-surge`。[双区完整请求、拒绝记录和隔离复跑命令](../../docs/design/evidence/windows-market-price-gemini-surge-2026-12-09.json)

「攻击附加物理伤害」按完整单行匹配 `explicit.stat_3032590688`，树之指（Treefingers）是本次双区对照样本。审阅显示两个实值和档位区间，编辑的是第一个实值对应的伤害下限。英文高级文本用核对后的原始词缀行恢复实值；简繁高级文本及 PoB 原文可在普通显式来源明确时审阅。Windows 真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-attack-physical`。[样本、完整 Search、同区 Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-attack-physical-2026-12-09.json)。

「物理荆棘伤害」按完整单行匹配 `explicit.stat_2881298780`。刺棘之冠（Crown of Thorns）的双区样本显示两个端点和档位，筛选范围作用于当前伤害下限。英文高级文本会从核对后的原始词缀行取回实值；简繁高级文本和 PoB 原文也可在普通显式来源明确时审阅。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-physical-thorns`。[Electron 解析、完整 Search 与同区 Fetch](../../docs/design/evidence/windows-market-price-physical-thorns-2026-12-09.json)。

「攻击附加混沌伤害」按完整单行匹配 `explicit.stat_674553446`，简中固定目录写作「攻击附加 # - # 基础混沌伤害」。幽暗之语（Blackheart）的审阅显示两个实值和档位范围，按第一个实值设置伤害下限筛选。普通显式来源明确时支持英文和简繁高级装备文本及 PoB 原文。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-attack-chaos`。[Electron 解析、双区完整 Search、Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-attack-chaos-2026-12-09.json)。

「攻击附加火焰伤害」的可编辑范围使用 `explicit.stat_1573130764` 的第一个实值。黑炎之芒（Blackgleam／Fire Quiver）有同文的基底词缀 `implicit.stat_1573130764`，只有显式来源进入审阅。同区 Stats 也须有完整显式 ID。固定目录用于核对「火灵箭袋／火焰箭袋」的底材别名；国服 Search 发送「火灵箭袋」。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-attack-fire`。[显式与基底解析、完整 Search、Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-attack-fire-2026-12-09.json)。

「攻击附加冰霜伤害」按完整单行匹配 `explicit.stat_4067062424`，简中固定目录写作「攻击附加 # - # 基础冰霜伤害」。凛冬之握（Grip of Winter）样本的两个实值和档位区间均显示，筛选范围作用于伤害下限。英文高级文本用核对后的原始词缀行恢复实值；普通显式来源明确的简繁高级文本和 PoB 原文也可审阅。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-attack-cold`。[Electron 解析、完整 Search、同区 Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-attack-cold-2026-12-09.json)。

「攻击附加闪电伤害」按完整单行匹配 `explicit.stat_1754445556`，简中目录写作「攻击附加 # - # 基础闪电伤害」。覆灭之兆（Wake of Destruction）的样本下限固定为 `1`，上限按装备实值和档位展示；筛选范围作用于第一个实值。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-attack-lightning`。[Electron 解析、完整 Search、同区 Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-attack-lightning-2026-12-09.json)。

武器本地附加闪电伤害按底材和完整单行匹配 `explicit.stat_3336890334`；简中目录写作「附加 # - # 闪电伤害」。边缘（Periphery／Heartwood Shortbow）样本保留两个实值及档位，筛选范围作用于第一个实值。同区 Stats 须含本地显式 ID，攻击附加闪电伤害及同文符文使用各自的 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-lightning`。[Electron 解析、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-lightning-2026-12-09.json)。

武器本地附加冰霜伤害按底材和完整单行匹配 `explicit.stat_1037193709`；简中目录写作「附加 # - # 冰霜伤害」。边缘（Periphery／Heartwood Shortbow）的两个实值及档位均显示，筛选范围作用于第一个实值。攻击附加冰霜及同文符文使用各自的 ID，同区 Stats 须含本地显式 ID 才能提交。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-cold`。[Electron 解析、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-cold-2026-12-09.json)。

武器本地附加火焰伤害按底材和完整单行匹配 `explicit.stat_709508406`；简中目录写作「附加 # - # 火焰伤害」。边缘（Periphery／Heartwood Shortbow）样本保留两个实值和档位，筛选范围作用于第一个实值。攻击附加火焰及同文符文使用各自的 ID，同区 Stats 须含本地显式 ID 才能提交。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-fire`。[Electron 解析、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-fire-2026-12-09.json)。

武器本地附加物理伤害按底材和完整单行匹配 `explicit.stat_1940865751`；简中目录写作「附加 # - # 物理伤害」。战壕砥柱（Trenchtimbre／Spiked Club）保留两个实值及档位，以第一个实值预填筛选下限。「单手锤」查询使用 `weapon.onemace`；同区 Stats 须含普通显式的本地 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-physical`。[分类修正、Electron 解析、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-physical-2026-12-09.json)。

攻击速度的同文单行按底材绑定：武器使用本地 `explicit.stat_210067635`，手套对照使用全局 `explicit.stat_681332047`。战壕砥柱（Trenchtimbre／Spiked Club）的实际百分比预填 Search 下限；同区 Stats 必须有本地显式 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-attack-speed`。[英文／简中解析、全局对照、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-attack-speed-2026-12-09.json)。

命中值的同文单行按底材绑定：欧罗瓦萨拉（Olrovasara／Torment Club）使用本地 `explicit.stat_691932474`，光阴虚度（Idle Hands）使用全局 `explicit.stat_803737631`。英文高级文本保留原始正号和档位，Search 默认下限取命中实值。同区 Stats 必须有选中的显式 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-accuracy`。[Electron 解析、全局对照、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-accuracy-2026-12-09.json)。

「闪避值提高」按底材区分本地与全局：马雷格罗的玫红手套（Maligaro's Virtuosity）使用本地 `explicit.stat_124859000`，稀有翡翠（Emerald）的同文普通前缀使用全局 `explicit.stat_2106365538`。实值预填 Search 下限，同区 Stats 须含所选显式 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-evasion`。[Electron 解析、全局对照、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-evasion-2026-12-09.json)。

平值闪避按底材区分本地与全局：金缕帽（Goldrim）使用本地 `explicit.stat_53045048`，亡者呼唤戒指（Death Rush）的同文显式词缀使用全局 `explicit.stat_2144192055`。按单行的平值实数预填 Search 下限，提交时核对同区 Stats 的所选 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-flat-evasion`。[Electron 解析、全局对照、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-flat-evasion-2026-12-09.json)。

「护甲提高」按底材区分本地与全局：黑阳之冠（Black Sun Crest）使用本地 `explicit.stat_1062208444`，信念之砧（The Anvil）的同文显式词缀使用全局 `explicit.stat_2866361420`。实值预填 Search 下限，同区 Stats 须含所选显式 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-armour`。[Electron 解析、全局对照、完整 Search、同区 Fetch 与拒绝记录](../../docs/design/evidence/windows-market-price-local-armour-2026-12-09.json)。

平值护甲按底材区分本地与全局：柏安登的犄角（Horns of Bynden）的固定 `+20` 使用本地 `explicit.stat_3484657501`，天赋扣带（Birthright Buckle）的同文显式词缀使用全局 `explicit.stat_809229260`。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-flat-armour`。[Electron 解析、完整 Search、同区 Fetch 和来源拒绝记录](../../docs/design/evidence/windows-market-price-local-flat-armour-2026-12-09.json)。

「能量护盾提高」匹配护甲件上的本地 `explicit.stat_4015621042`；稀有海玉项链的「能量护盾上限提高」匹配全局 `explicit.stat_2482852589`。按各自原文和底材审阅，提交时核对同区 Stats 的完整显式 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-energy-shield`。[Electron 解析、双区请求及同区 Fetch 记录](../../docs/design/evidence/windows-market-price-local-energy-shield-2026-12-09.json)。

平值能量护盾按底材区分本地与全局：刺棘之冠（Crown of Thorns）使用本地 `explicit.stat_4052037485`，灵魂羁绊（Soul Tether）的同文显式词缀使用全局 `explicit.stat_3489782002`。实值预填下限，同区 Stats 须含所选完整显式 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-flat-energy-shield`。[Electron 解析、完整 Search、同区 Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-local-flat-energy-shield-2026-12-09.json)。

「格挡几率提高」按盾牌和轻盾底材识别本地 `explicit.stat_2481353198`；信念之砧（The Anvil）的同文显式词缀使用全局 `explicit.stat_4147897060`。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-block`。[Electron 解析、双区请求、同区 Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-local-block-2026-12-09.json)。

寒锋之卫（Rearguard／钝矢箭袋）的「直接附加格挡几率」使用普通显式 `explicit.stat_1702195217`。实值预填下限，提交时校验同区 Stats 的完整显式 ID；同文基底词缀不参与该筛选。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-added-block`。[Electron 解析、双区请求、同区 Fetch 和拒绝记录](../../docs/design/evidence/windows-market-price-added-block-2026-12-09.json)。

信念之砧（The Anvil／血岩项链）的「最大格挡几率」使用普通显式 `explicit.stat_480796730`。实值预填下限，提交时核对同区 Stats 的完整显式 ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-maximum-block`。[Electron 解析、完整 Search、同区 Fetch 和同文来源拒绝记录](../../docs/design/evidence/windows-market-price-maximum-block-2026-12-09.json)。

旧版斯瓦林（Svalinn／熔铸塔盾）的「负值最大格挡几率」同样使用 `explicit.stat_480796730`。审阅保留负号；默认下限使用实值，编辑时校验有符号的下限不大于上限。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-negative-maximum-block`。[Electron 解析、完整 Search、同区 Fetch 及档位回归记录](../../docs/design/evidence/windows-market-price-negative-maximum-block-2026-12-09.json)。

「击中时中毒几率」审阅按底材区分武器本地 `explicit.stat_3885634897` 和全局 `explicit.stat_795138349`。罗瑞塔的破片的「必定中毒」保留原文并按固定 PoB 取武器本地 `100%`，Search 与 Electron 的等价目录数值写法对照；蝮吻全局样本使用两端相同的原文。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-local-poison`、`python -B native/nsh-preview/smoke-market.py --price-global-poison`。[固定目录、Search／Fetch 和回归记录](../../docs/design/evidence/windows-market-price-poison-2026-12-09.json)。

「持续时间提高」审阅从档位原文保留实值，按底材为药剂选用 `explicit.stat_1256719186`、为护符选用 `explicit.stat_2541588185`。仅药剂包含 `category.option: flask`。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-flask-duration`、`python -B native/nsh-preview/smoke-market.py --price-charm-duration`。[归档的 Electron 基线与完整 Search／同区 Fetch 对照](../../docs/design/evidence/windows-market-price-duration-2026-12-09.json)。

「额外护符栏位」审阅将腰带显式 `explicit.stat_2582079000` 与艾尔弗雷全局显式 `explicit.stat_554899692` 分开绑定，并保留英文复数与档位原文。固有栏位和符文不作为这两条显式筛选提交。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-belt-charm-slots`、`python -B native/nsh-preview/smoke-market.py --price-helmet-charm-slots`。[归档的 Electron 基线与完整 Search／Fetch 对照](../../docs/design/evidence/windows-market-price-charm-slot-2026-12-09.json)。

锋锥之帽「获得的经验值提高」按装备名称、底材及显式来源绑定 `explicit.stat_3666934677`。同文地图和同哈希符文不能替代该条。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-experience-gain`。[Electron 与 NSH 的完整请求、同区 Fetch 和反例](../../docs/design/evidence/windows-market-price-experience-gain-2026-12-09.json)。

击杀失去／回复魔力按已核实的装备和普通显式来源绑定：阿维尔之轮为 `explicit.stat_1030153674`，保留原文并以 `-1` 搜索；蓝玉为 `explicit.stat_1604736568`，按珠宝分类 Search，Fetch 仍核对底材。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-shield-mana-loss`、`python -B native/nsh-preview/smoke-market.py --price-jewel-mana-recovery`。[八份完整请求、同区 Fetch 与拒绝证据](../../docs/design/evidence/windows-market-price-recover-mana-2026-12-09.json)。

惊悸迷雾额外持续时间的两个 Stat ID 需要原生来源绑定。Windows 双区头盔错来源反例复跑：`python -B native/nsh-preview/smoke-market.py --price-delirium-source-gate`。[来源门禁证据](../../docs/design/evidence/windows-market-price-delirium-source-gate-2026-12-09.json)。

惊悸迷雾石板 `of Eternity` 的普通后缀按 `6–12` 秒的当前石板定义绑定 `explicit.stat_3226351972`。在「查价 → 识别查价词缀」粘贴高级复制文本，按原文秒数审阅后提交；本区目录须同时含普通石板底材和完整 Stat ID。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-delirium-tablet`。[完整请求与拒绝证据](../../docs/design/evidence/windows-market-price-delirium-tablet-2026-12-09.json)。

双区无窗口复跑复用 [`fixtures/price-delirium-tablet.json`](fixtures/price-delirium-tablet.json) 的原文与 Electron 完整请求。先安装 Node 依赖（`npm ci`），再运行 `cargo +stable test --release --locked --target aarch64-apple-darwin --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml -- --exact price_check::delirium_tablet_replay::replays_current_tablet_quotes_and_exact_stat_gate_in_both_realms --ignored --nocapture`。设 `SUPERPOE_NSH_DELIRIUM_TABLET_EVIDENCE` 可保存 Search、Fetch 路由和拒绝结果。

配置天赋的强化词缀（`enchant.stat_2954116742`）按完整天赋名称匹配固定选项。英文支持 PoB 标记或高级剪贴板识别出的强化，简繁高级文本须有「强化／強化」标记。「配置 典范」在审阅里可勾选或取消，没有最小值和最大值；本区 Stats 核对完整的 `enchant.stat_2954116742|20686` 后，仅以该 ID 查询这条词缀。同名多个选项、未知天赋或不明确的来源不会进入筛选。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --price-fixed-option`。[双区完整请求和拒绝记录](../../docs/design/evidence/windows-market-price-fixed-option-2026-12-08.json)

法师之血的继承词缀也按固定选项审阅。「紫晶继承」（Legacy of Amethyst／紫晶之遺）对应 `explicit.stat_264262054|1`，只提供勾选开关；同一继承重复出现时只提供一个存在条件。英文剪贴板使用识别出的显式来源，简繁高级文本按明确的词缀标记分组；PoB 只取当前启用的继承变体。提交前在本区 Stats 核对完整 ID 与名称是否唯一，缺失或同名对应多个编码时停止。Windows 双区回环：`python -B native/nsh-preview/smoke-market.py --price-legacy-amethyst`。[完整请求及拒绝记录](../../docs/design/evidence/windows-market-price-legacy-amethyst-2026-12-09.json)

Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-affix-bounds`。在国际服英文与国服简中高级装备上核对取消选择、双端范围、仅最大值、两端留空及非法范围；实际 Search 的词缀组与 Electron `buildTradeQuery` 输出一致，两区各用同赛季 Fetch 核验结果。证据 `price-affix-bounds-verification.json`。Apple Silicon 无窗口解析复跑：`cargo +stable test --release --locked --target aarch64-apple-darwin --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml -- --exact price_check::tests::localized_affixes_loopback --ignored --nocapture`；可设置 `SUPERPOE_LOCALIZED_AFFIX_EVIDENCE` 输出 JSON。

「装备状态筛选」支持镜像、腐化、双重腐化、已鉴定、分裂、打造、变异、亵渎、未揭示和圣化。每项可选「不限／是／否」，默认不限。直接查价与按词缀查价都使用当前状态选择；改动后清除旧的报价结果，选择不限或清空后不发送相应条件。开启新草稿或切区时清空状态筛选。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-item-states`；两区各执行直接查价、改变一项状态后按词缀查价、清空后直接查价。6 次实际 Search 的 `misc_filters` 与 Electron `buildTradeQuery` 对应输出一致，均完成同区 Fetch。证据 `price-item-states-verification.json`。

「价格与上架时间」支持最低价、最高价、计价货币 ID（如 `chaos`、`exalted`、`divine`）以及最近 1 天、3 天、1 周、2 周或不限时间。价格端点可分别留空，也可只填写货币；负价、无效数值、倒置区间和格式无效的货币 ID 会阻止提交。直接查价和按词缀查价共用这些筛选；清空后只保留原有的一口价条件。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-trade-filters`，验证两区完整预算、仅货币、单端预算加词缀和清空。8 次实际 Search 的 `trade_filters` 与 Electron 一致，且均完成同区 Fetch；证据 `price-trade-filters-verification.json`。

草稿标明所属区服。跨区切换后，原草稿不会访问新会话；可显式选择「改用当前区服查价」，再填写该区赛季。回环脚本同时检查两区各自的请求、结果投影和跨区拒绝。

查价结果中的「查看详情」显示选中挂单的报价、物品名称、物品等级、属性和词缀等已返回字段。详情复用当次已核验的同区同赛季 Fetch，点选或切换挂单不再请求。按底材查价时，物品若缺少赛季字段，保留已核验的报价，但不提供详情；传奇查价要求挂单明确属于本赛季。切区或修改赛季会清除旧结果。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-listing-details`，验证两区各只发 1 次 Search 和 1 次 Fetch，分别点选两个挂单并核对名称、报价、属性和词缀，拒绝外区、错赛季、错底材、重复与未请求 ID。证据 `price-listing-details-verification.json`。

在详情中显式点击「收藏挂单」，会沿用装备库的集市来源写入流程：按本轮搜索 ID 在原区服为选中 ID 单独 Fetch，核对赛季、底材、稀有度和有效报价后保存。仅查看详情不写入；区服或赛季切换后需查询新结果。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-listing-favorite`，验证两区同 ID 各写一条，错区与错赛季不落盘，且国服收藏不修改已保存的国际服文件。证据 `price-listing-favorite-verification.json`。

详情中的「在集市打开」使用选中且已核验挂单的区服、赛季和 Search ID，在相应区服的集市页打开原搜索结果。刷新或导航会使原报价批次失效；旧详情再次打开时会提示重新查价。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-listing-open`，核对两区旧批次无导航，以及重新查价后的实际结果页路径与赛季编码。证据 `price-listing-open-verification.json`。

普通查价详情的「前往藏身处」按本批次的区服、赛季、Search ID 及选中挂单重新 Fetch。核验通过才在本区发送一次请求；成功或结果无法确认后，同批次的同一挂单不再发送。提示仅表示请求结果。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --price-listing-visit`；证据 `price-listing-visit-verification.json`。

在当前构筑的「装备」页选中一个已装备的槽位并点击「找到更好」，再在当前区服填写赛季。显式搜索时，锁定的 LuaJIT 用完整构筑快照和槽位调用与 Electron 共用的 PoB2 权重生成器（默认总 DPS × 1、有效生命池 × 0.5）。官方集市只收到生成的加权查询；先核对赛季，再 Search 一次并 Fetch 首批最多 10 条，按原权重顺序显示核验后的候选。切区需重填赛季，构筑或槽位改动后需重开草稿。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --find-better`，证据 `find-better-verification.json`。

已加载的候选直接使用各页 Fetch 的装备数据自动逐件复算：PoB2 对搜索时的同一构筑快照、同一槽位及原装备计算 Full DPS 和 EHP 的前值、后值与差值。能完整转换成 PoB 装备的英文或简中双语数据进入计算；无法完整转换的候选保留报价，并标明无法复算。切区、切赛季、退出面板或构筑版本变化后，迟到结果不进入当前列表。复算不再发集市请求，也不写构筑或仓库。Windows 真窗口回环：`python -B native/nsh-preview/smoke-market.py --find-better-comparison`，证据 `find-better-comparison-verification.json`。

「找到更好」与 Electron 共用有界加权阈值调整。NSH 保留最多 100 个候选：结果不足时将阈值减半，结果触及 10,000 条上限时 Fetch 本轮首批，取可核验的 `Sum` 权重与原阈值的中点。每次用户搜索最多发 5 次 Search；没有可用权重时保留本轮。末轮仍不足时，先保留末轮候选，再用最近一次成功探测权重的批次补足并去重。Windows 双区真窗口回环：`python -B native/nsh-preview/smoke-market.py --find-better-threshold`，证据 `find-better-threshold-verification.json`。

「上一页／下一页候选」沿用原区服和赛季，并按候选各自的 Search ID 分批 Fetch，每页最多 10 个。访问已加载页面时直接使用内存中的挂单与复算结果；下一页失败时保留当前页，可重试。改换查询后旧页不能再加载，旧候选和复算不会进入新结果。Windows 双区真窗口回环：`python -B native/nsh-preview/smoke-market.py --find-better-pages`，证据 `find-better-pages-verification.json`。

在候选旁点击「查看装备详情」，复用普通查价的只读详情面板，从当页已核验的 Fetch 显示所选装备的底材、稀有度、物品等级、属性和词缀。成功切页时收起旧详情，返回缓存页后可重新选择装备。打开和关闭详情都不会发出新的集市请求。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --find-better-details`（[证据](../../docs/design/evidence/windows-find-better-details-2026-12-07.json)）。

[Apple Silicon 无窗口 CI #47755739609](https://github.com/yoyofx/superpoe/actions/runs/47755739609) 已通过当前 arm64 构建与双区详情／分页重放（[证据与散列](../../docs/design/evidence/macos-find-better-details-ci-2026-12-07.json)）。

Apple Silicon 无窗口复跑同一[双区 Fetch 夹具](fixtures/find-better-details-replay.json)，由 NSH 宿主生成搜索和分页脚本，核对详情字段、异常挂单过滤、过期分页拒绝及重试：

```bash
export SUPERPOE_FIND_BETTER_DETAILS_EVIDENCE=/tmp/nsh-macos-find-better-details-verification.json
MACOSX_DEPLOYMENT_TARGET=14.0 cargo +stable test --release --locked --target aarch64-apple-darwin \
  --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml \
  -- --exact find_better::detail_replay_test::replays_weighted_details_and_isolates_candidate_pages_in_both_realms --nocapture
```

在已核验候选旁点击「前往藏身处」，宿主按该挂单的原区服、赛季和 Search ID 重新 Fetch；补位候选沿用补位批次的 Search ID。只用重验所得的新令牌发送一次请求，成功或结果不明后同轮同挂单不再发送。Windows 双区真窗口回环：`python -B native/nsh-preview/smoke-market.py --find-better-visit`，验证错区拒绝、保留批次来源、重复点击无请求及构筑不写盘（[证据](../../docs/design/evidence/windows-find-better-visit-2026-12-07.json)）。

在已核验候选旁点击「收藏到装备仓库」，宿主按该候选的原区服、赛季和 Search ID 单独重新 Fetch，核验后走普通查价的入库流程。可无损转换的保存为 PoB 装备，其他保留为待转换的集市来源；两区同挂单 ID 独立保存。重启后可在「装备工作台 → 集市收藏」按区读取。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --find-better-favorite`（[冷启动与验证证据](../../docs/design/evidence/windows-find-better-favorite-2026-12-07.json)）。

在已核验候选旁点击「在集市打开」，NSH 在本区集市窗口打开候选原赛季和原 Search ID 的结果页。页面刷新后，旧候选不能导航；重新搜索即可打开当前候选的结果页。成功打开后收起候选面板。Windows 双区真窗口复跑：`python -B native/nsh-preview/smoke-market.py --find-better-open`（[证据](../../docs/design/evidence/windows-find-better-open-2026-12-07.json)）。

在本区「装备仓库」对已规范化的 PoB 装备点击「查价此装备」，可以直接打开查价草稿，带入收藏的 PoB 文本和来源赛季。加载草稿不访问官网；点击「查询官方报价」后仍走当前区服的赛季和底材核验、Search 与 Fetch。待转换来源不提供这个入口。

2026-11-30 Windows 正常预览实测：国际服 Forbidden Rites 和国服周年庆巅峰挑战均通过稀有紫晶戒指底材查价和词缀查价。两区都确认 `+20 to maximum Mana` 的最小值是 20，面板各显示 1 条词缀筛选与经核验的报价；多值伤害词缀未提交。从国际服切到国服直接提交旧草稿时，原生界面明确拒绝；重新绑定本区并填写本区赛季后成功。
