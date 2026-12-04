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
- 粘贴 PoB Code 或通过系统文件选择器打开 `.spoe`；保存构筑更新预览库，导出则写可交给 Electron 打开的 `.spoe` 副本。导入文件先走共享的 schema 和散列校验；已有同 ID 构筑时导入为新条目。
- 切换构筑或退出时可保存、放弃或取消。计算错误仅影响当前结果；可以继续编辑、保存，并从界面重启计算。

## 用户剧情资源（阶段 4，Windows）

在「剧情指引 → 导入剧情资源」确认后，选择 Electron 用户库的 `library.json`（默认在 `%APPDATA%\SuperPoE2\story-guide`），也可选择旧 `.spoe-story` 资源包。验证通过后原子保存到 `%APPDATA%\SuperPoE2 NSH Preview\story-guide.v1.json`。原生页面可浏览章节、路线、攻略和内嵌地图；重启后无需联网即可读取该副本。剧情资源单独导入，源文件以只读方式打开，也不进入 `.spoe-backup`。

Windows x64 真窗口已用 Electron 编辑器生成的 `library.json` 验证导入、冷重开、外链地图拒绝和源文件指纹；带 UTF-8 BOM 的旧 `.spoe-story` v1 也能导入并显示内嵌地图。见[剧情资源验收记录](../../docs/design/evidence/windows-story-guide-import-2026-12-03.json)。

## 构筑与设置备份（阶段 4）

在构筑库选择「导出备份」或「恢复备份」。现有 `.spoe-backup` v1 契约包含已保存且有完整 PoB Code 的构筑、界面语言、应用设置中的默认集市区服与退出确认，以及资料站。恢复需要确认：新增构筑与资料站，保留本地同 ID 构筑及同 ID／同 URL 资料站；只应用备份中存在的受支持设置。缺少设置或资料站的旧构筑备份仍可恢复。

通过验证后，构筑和首选项一次原子写入 `build-library.v1.json`。旧 `settings.v1.json` 与 `reference-sites-v1.json` 留作读取回退。未保存的编辑、浏览器 profile、会话和凭据不进入备份。

`main.equipmentLibrary` 保存 NSH 双区集市收藏，含已规范化和待 PoB 转换的记录。仅有集市收藏时沿用 `superpoe-nsh-market-favorites` v1；含集市目录时使用 `superpoe-nsh-equipment` v8，保存两区目录树及收藏归属；包含集市归档收藏时使用 v9，按区服保存归档标记；包含集市收藏标签时使用 v10，包含集市收藏备注时使用 v11。继续读取旧装备备份，同键的本地标签与备注优先。来源链接按区服、赛季和查询 ID 重新生成。恢复保留同键的本地收藏、目录及归属，规范化装备重新经过 PoB 校验，跨区引用会拒绝整份恢复。装备和其他受支持数据在同一次原子写入中提交。从 Electron v3 的 `.spoe-backup` 可导入通过 PoB 往返的集市收藏，保留核对后的官方链接、历史挂牌价、归档状态、合规标签和备注；Electron 的 `items/market` 共用目录树复制到 NSH 的两个区服，收藏依照已校验的来源区服恢复到对应目录。同键冲突保留本地目录、收藏归属、归档状态、标签和备注；无效目录分支跳过，受影响的新收藏回到本区根目录。同一备份入口可从 Electron v3 的 `searches` 按区服导入最新可重放的官网搜索条件，已有本区快照优先；只带搜索码或无效的条目跳过。导入不联网，打开对应区服后可用「恢复已保存搜索」。Windows 回环脚本的 `electron-search-restore` 轮次核对冷启动和同键冲突。Windows 回环脚本的 `equipment-restore` 轮次覆盖 Electron v3 导入、归档、标签、备注、冲突保留及冷启动；`favorites-folder-backup` 轮次覆盖 NSH v8 导出、空配置恢复与冷启动。

`main.marketMonitoring` 保存 NSH 双区 Live 购买目标（`superpoe-nsh-live-targets` v1）。每区同键保留本地目标，新目标恢复后保持停用，须手动启动；备份只含区服、赛季和搜索条件。Live 连接、挂单历史和认证数据不进入备份。Electron 监控快照会跳过并提示。

Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -BackupTest`；双区收藏与 Live 目标备份回环：`python -B native/nsh-preview/smoke-market.py`。

Electron v3 的「自定义」根中带 `manual` 来源、未归档的 PoB 装备可通过同一备份入口导入。在主工具栏点「自定义装备」查看底材、稀有度和原文。相同 ID 或指纹保留本地；指纹错误或无法无损重放的条目跳过。自定义目录、嵌套关系及装备归属一起恢复；同 ID 的本地目录保留，无法恢复目录的装备进入自定义根目录。可以在只读页进入子目录、返回上一级或根目录。带自定义目录但无构筑来源装备或目录时，NSH 备份使用 `superpoe-nsh-equipment` v2，兼容读取无目录 v1。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CustomEquipmentBackupTest`。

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

发行构建时同时设置 `SUPERPOE_NSH_UPDATE_URL` 和 `SUPERPOE_NSH_UPDATE_PUBLIC_KEY`：前者是 NSH 专用的 HTTPS `latest.json` 地址，后者是 Ed25519 原始 32 字节公钥的 Base64。两个值均编入程序；没有配置时不显示更新操作。更新包、清单和签名放在同一 HTTPS 来源，直出文件，不重定向。私钥使用离线 Ed25519 PEM，不进入程序或站点。

```powershell
python -B native/nsh-preview/package-windows.py --for-update
node native/nsh-preview/sign-windows-update.mjs <版本> <更新ZIP路径> <私钥PEM路径> <空的暂存发布目录>
```

将更新 ZIP 和生成的 `latest.json`、`latest.json.sig` 一起发布；ZIP 保持生成清单时的原文件名。独立下载入口仍发布普通解压 ZIP。更新只接受更高版本、匹配的 NSH 应用 ID、正确的签名以及通过 SHA-256 和大小校验的整包。

Windows 真窗口本地更新复跑：`python -B native/nsh-preview/smoke-update.py`。测试构建用临时签名密钥和回环 HTTP；发行构建只接受 HTTPS。

### 当前用户安装器

Windows 上安装 NSIS 3，使 `makensis` 可从 PATH 调用（也可传 `--makensis`），然后从已验收的 ZIP 生成安装器，无需重编译 Rust：

```powershell
python -B native/nsh-preview/installer-windows.py --zip native/nsh-preview/target/superpoe-nsh-preview-0.1.0-windows-x64.zip
```

默认生成 `native/nsh-preview/target/superpoe-nsh-preview-0.1.0-windows-x64-setup.exe`。安装无需提升权限，程序位于 `%LOCALAPPDATA%\Programs\SuperPoE2 NSH Preview`，开始菜单和「已安装的应用」中均显示 **SuperPoE2 NSH Preview**。卸载只删除安装器部署的文件、自己的快捷方式和登记，保留 NSH 用户数据。同一 NSIS 安装位支持覆盖升级；使用较早的安装包回退时须在安装器中明确确认。先关闭预览窗口，再运行相应版本的安装器。安装器按文件清单更换程序与资源，保留未纳入清单的文件以及 APPDATA 中的 NSH 数据。回退只替换程序，用户数据格式不会随之降级。

从最初不带安装清单的 0.1.0 安装包直接升级时，打包须另外传入 `--legacy-zip <原 0.1.0 ZIP>`。安装器会核对已安装 EXE 的散列，再采用该包的清单。`--version` 可指定打包版本，默认取 `Cargo.toml`；回退使用由新版打包脚本生成的旧版安装器。

使用 `smoke-installer.ps1 -Setup <安装器路径> -ElectronExe <现有 Electron EXE 路径>` 可在空闲的预览安装槽复验安装、启动和卸载。用例前后比较 Electron 程序与用户数据的文件散列；可用 `-ElectronData` 指定现有的 Electron 数据目录。传入 `-UpgradeSetup`、`-RollbackSetup`、`-UpgradeZip` 和 `-RollbackZip` 可继续验证覆盖升级、取消降级、确认降级和卸载；此用例使用 0.1.0 / 0.1.1。

## macOS Apple Silicon 预览包（阶段 4）

在 Apple Silicon、macOS 14+ 上使用原生 arm64 Python 3.11+、Xcode Command Line Tools、Rust stable（至少 1.97）和仓库的 Node/npm 依赖。在仓库根目录运行：

```sh
rustup target add aarch64-apple-darwin --toolchain stable
python3 -B native/nsh-preview/package-macos.py
python3 -B native/nsh-preview/smoke-macos.py --zip native/nsh-preview/target/superpoe-nsh-preview-0.1.0-macos-arm64.zip
```

构建入口显式指定 arm64 和最低系统 macOS 14。ZIP 内是一份 ad-hoc 签名的 `SuperPoE2 NSH Preview.app`，含原生 NSH AppKit 宿主、锁定 LuaJIT 与 PoB 资源。独立数据目录为 `~/Library/Application Support/com.yoyofx.superpoe.nshpreview`。此包面向本地实机验收，当前接入原生构筑、设置、备份及资料站。天赋树按需挂载独立的非持久 WKWebView，由 `superpoe-tree://local/index.html` 加载包内资源，复用 Windows 的快照与编辑协议。官方集市可切换国服／国际服，各使用固定 UUID 的持久 WKWebsiteDataStore；官网登录弹窗继承来源区服，清理只针对当前存储。Mac 提供官网浏览、登录、会话清理及双区搜索快照。先在官网运行搜索，停在当前结果页再点「保存当前搜索」；点「恢复已保存搜索」时用本区官网会话重新 Search，并用 Fetch 核验一条挂单，有效空结果也可打开。搜索条件按区服保存在 `market-searches`，不保存登录参数或 Cookie。在结果页点「读取当前挂单」，再按行号收藏；Rust 使用当前区服的官网 Fetch 验证挂单后，保存到本区「装备仓库」。无损 PoB 往返通过的记录标为 PoB 装备，其余保留为待转换。Mac 集市收藏和各区生效的搜索快照均可写入 `.spoe-backup`；搜索备份恢复待 Mac 真窗口验收。双区原生查价支持粘贴装备文本或从已规范化收藏带入草稿，选择赛季后手动提交；按底材和稀有度查询，并显示本区官方 Fetch 核验的报价。草稿不会在切区时自动改绑。也可点「识别查价词缀」，预览无歧义的单数值显式词缀；手动确认后先校验本区官方 Stat ID，再发 Search。未通过校验时不会自动改为底材查价；简繁中文高级装备文本也可审阅明确标记为普通前缀／后缀的单数值词缀。Live 每区可从已保存搜索创建一个目标，手动启动后复用本区 WKWebView 执行 Search → Live → Fetch，切区或离开集市时继续在本区运行。目标可备份，重启和恢复后保持暂停。Windows 专用的游戏内机会浮窗、行情、计时器、热键与报告 PNG 仍不在这个 Mac 包中开放。Developer ID 签名及 notarization 待发行验收。

### Mac 更新与实机验收

双区集市另做真窗口验收：分别打开官网并登录，确认弹窗仍属来源区服；冷启动后分别确认两区登录状态，再清理其中一区并确认另一区仍可使用。每区再用不同条件保存搜索，重启后分别恢复，观察是否进入各自的结果页；各收藏一条挂单，确认切区及重启后只在本区仓库出现。分别手动启动 Live，确认切区与离开集市后仍能核验新挂单；停止后不再收到挂单。记录区服、步骤和结果，勿记录 Cookie、凭据或完整跳转 URL。

独立的 [NSH macOS Preview workflow](../../.github/workflows/nsh-macos.yml) 在 GitHub Actions 的 arm64 macOS runner 构建 ZIP，并用 `--verify-only` 验签、检查包结构和 WKWebView 树资源、运行包内 LuaJIT fixture，并从签名的应用二进制核对两区持久 WebKit 存储与弹窗配置校验，再上传 `superpoe-nsh-preview-macos-arm64` artifact。该任务适用于相关推送、PR 和手动触发，无需发布密钥；另外运行 `node native/nsh-preview/smoke-market-search.mjs` 、`node native/nsh-preview/smoke-market-favorites.mjs` 和 Rust `market_` 测试，离线验证双区搜索与收藏，包括拒绝跨区引用和 Fetch 挂单 ID 不匹配时不写盘；`node native/nsh-preview/smoke-market-live.mjs` 用离线时钟、HTTP 和 WebSocket 夹具验证双区鉴权、退避重连及停止后无后续请求。Rust `price_check::tests` 另使用锁定 LuaJIT 解析真实装备原文，再用离线官方 API 夹具验证两区底材及词缀报价，并确认过期／跨区草稿和未通过本区 Stats 校验的过滤器不会触发 Search。真窗口官网搜索、登录及应用内更新单独实机验收。

应用内更新复用锁定的 NSH 0.7.2 整包更新器。打包时设置 `SUPERPOE_NSH_MACOS_UPDATE_URL`（专用 HTTPS `latest.json`）和 `SUPERPOE_NSH_MACOS_UPDATE_PUBLIC_KEY`（32 字节 Ed25519 公钥的 Base64）。将 macOS ZIP 同清单和签名发在 Mac 专用更新源；使用独立的 Mac 签名密钥。清单生成命令：

```sh
node native/nsh-preview/sign-macos-update.mjs 0.1.0 /path/to/superpoe-nsh-preview-0.1.0-macos-arm64.zip /path/to/private.pem /path/to/empty-feed-directory
```

arm64 CI 另跑 `python3 -B native/nsh-preview/smoke-macos.py --local-update --verify-only`：使用同一临时签名源和 NSH 更新器核心，在无窗口模式比对坏签名后的旧包、有效更新后的候选包及隔离 `HOME` 里的数据。`superpoe-nsh-preview-macos-update-verification` 产物只记录版本、散列及回环请求路径；此结果不覆盖 AppKit 更新按钮或退出时机。

实机回环无需发布地址或发行密钥：`python3 -B native/nsh-preview/smoke-macos.py --local-update`。脚本自建临时密钥与回环源，打包两个测试版本，并从仓库外启动应用副本。按终端提示观察窗口，导入／保存 fixture，确认坏签名被拒绝、有效升级能退出并冷启动。脚本自动检查包签名、架构、锁定 LuaJIT、升级前后 EXE 和保存数据 SHA-256；手动 UI 观察与自动文件检查分开记录在临时目录的 `verification.json` 和应用日志中。回环 HTTP 只在测试构建启用。当前没有 Apple Silicon 实机运行记录。

## 原生通货行情（阶段 3）

「通货行情」使用与官方集市共用的区服选择。Rust 对国服请求 poecurrency.top 汇总，对国际服从 poe2scout 发现当前普通赛季后请求参考通货与交易对。界面显示第三方来源、获取时间、可搜索的参考价，以及可用时的崇高石／神圣石换算；无需网页登录。

两区独立保存最后成功快照。10 分钟内可直接使用近期缓存；刷新失败时最多回退到 24 小时内本区的快照并明确标记。无有效报价的响应不会覆盖缓存。行情页和请求均不创建 WebView。

真窗口回归：`python -B native/nsh-preview/smoke-currency.py`。夹具分别模拟两家来源、硬核与普通赛季、不同参考价及 HTTP 503。Windows 真窗口实测通过双区隔离、崇高石／神圣石换算、仅本区缓存降级及重启保留；未创建 WebView，也未传送 Cookie 或 Authorization。

## 原生 Live 预览（阶段 3）

在本区集市保存一次搜索，再打开「实时监控」，点击「用已保存搜索创建购买目标」。预览每区保存一个独立目标，更新保存的搜索不会改变已有目标。手动启动时重放目标 Search，用返回的查询 ID 在当前集市 WebView 的隔离上下文连接本区 Live；官网鉴权成功后才显示监控中。新挂单经同区、同一查询的有界 Fetch 核验后，原生列表只显示装备名和参考挂牌价。

切区或离开集市时，已启用目标继续复用本区原来的 WebView2 会话；隐藏的集市不能接收界面输入，回到本区可查看后台核验的挂单。临时断线按 1、2、5、10、30、60 秒的阶梯延迟加随机抖动重连。停止会关闭连接并取消待重连；集市导航、清理会话、鉴权或限流错误会结束本轮。目标仍保留，应用重启不自动启用。直接 listing ID 和官网结果 token 均可核验，token 和卖家数据不进入原生列表。真实官网长时运行及同区多目标另行验收。

Fetch 核验后的新挂单也会进入 Windows 原生机会浮窗。正式运行时仅在识别到 PoE2 前台时弹出，弹出时不请求激活；国服与国际服共用一个置顶窗口，显示区服、装备名和挂牌价，最多六条。按区服与挂单 ID 在进程内去重；关闭提醒会抑制本轮弹出，连续 10 秒无新挂单结束本轮。停止目标会移除本区待展示与已展示的机会。该预览覆盖展示，不包含音效、前往藏身处或历史。

双区回归使用 `python -B native/nsh-preview/smoke-market.py` 的 Live 轮次，真窗口夹具核对每区的搜索条件和 WebSocket／Fetch 会话；离开集市后两区仍各收到并核验新挂单，国际服两次断开后按阶梯延迟重连，在下一次重连前停止后没有再连接。停用两区并离开集市后，WebView 已卸载。

## 原生 PoE2 助手（阶段 3）

顶部「PoE2 助手」可展开离线任务。打开构筑后运行「构筑体检」；它读取当前（包括未保存编辑）快照，并沿用内置 Agent 的 PoB2 体检口径。报告可跳转现有装备／技能页；编辑或切换构筑后旧报告会标明快照已过期，重新体检才更新结果。不存在的数值显示为「—」。

Windows 真窗口回归：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentTest
```

脚本将指标与独立 LuaJIT 夹具比对，并验证旧结果标记、重新计算、不创建 WebView 和不修改保存数据。证据保存为临时目录中的 `agent-verification.json`。

「解释当前技能」读取快照中的 PoB 主技能，显示伤害来源、对象、计算模式，以及技能组配置和 PoB 实际 Full DPS 归属。「查看技能组」直接打开该组。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentSkillTest`；证据为 `agent-skill-verification.json`。

「比较所选装备」接受两到三件英文 PoB 装备文本。选一个当前构筑的装备槽位后，助手将每件候选独立试穿到同一个快照上，显示 PoB2 的基准、试穿值和差值；个别候选无效会单独提示。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentEquipmentTest`；证据为 `agent-equipment-verification.json`。

「向模型提问」接受支持 OpenAI 兼容 SSE 的服务，需填写 HTTPS 服务地址（本地模型可用 `http://127.0.0.1:<port>/v1`）、模型名和可选 API Key。构筑问题使用当前只读 PoB2 快照，答复未结束时可取消。Windows 真窗口回归：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentModelTest`。脚本自启回环模型，核对分段回复、服务端取消、限流、截断和 PoB2 证据，写出 `agent-model-verification.json`。

已完成问答保存在预览用户数据目录的 `agent-history.v1.json`，可新建、切换或确认清空会话。重启后会恢复上次选择的会话；使用同一模型连接时，同会话、同模型及同构筑快照的完整问答可用于续问。复跑 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentHistoryTest`；证据为 `agent-history-verification.json`。

Windows 可在「应用设置」里启用「快捷提问」，默认组合为 `Ctrl+Shift+F8`。配置模型后，可在独立快捷窗继续当前会话；两个窗口显示同一轮进度，可从任一处取消。只关闭快捷窗会保留进行中的回复。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentQuickTest`；证据为 `agent-quick-verification.json`。

「测试模型连接」使用专用问题检查流式回复和工具调用，不改变连接设置或对话。Windows 可显式保存模型连接，API Key 由当前 Windows 用户的 DPAPI 加密并绑定服务端点；已保存的连接可供重启后的快捷窗使用。macOS 同样支持显式保存模型连接，API Key 由系统 Keychain 保管；密钥绑定当前用户数据目录及服务端点。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentConnectionTest`；证据为 `agent-connection-verification.json`。 Apple Silicon 无窗口复跑：`python3 -B native/nsh-preview/smoke-macos-model.py --evidence nsh-macos-model-verification.json`，使用独立临时 Keychain 和回环 SSE 模型。

开放式问答可以查询 PoE2DB 的机制说明和资料目录。来源和已完成答复一起保存，点来源走系统浏览器。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentKnowledgeTest`，证据为 `agent-knowledge-verification.json`。

问及刚查过的报价时，助手可读取当前区服和赛季已核验的查价样本，按币种显示挂单价区间、样本量和采集时间。切换区服或编辑查价表单后需重新查询。无匹配时显示空样本；助手不主动请求集市。Windows 真窗口复跑：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -AgentTradeTest`，证据为 `agent-trade-verification.json`。 Apple Silicon 无窗口复跑：`node --import tsx native/nsh-preview/smoke-agent-trade.mjs --evidence nsh-macos-agent-trade-verification.json`。测试使用回环 HTTP 集市、Rust 生成的查价脚本、共享助手工具和独立历史读写进程，不启动 AppKit／WKWebView，也不调用模型服务。

## 参考资料与社区（阶段 3）

主窗口的「参考资料」复用 Electron 的内置资料站，支持添加、更名、修改地址、移除和恢复默认。自定义列表原子保存到预览数据目录的 `reference-sites-v1.json`。资料站和 KOOK 邀请通过系统打开 HTTPS 链接，不在 NSH 中创建网页视图。

真窗口回归命令：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -ReferencesTest`。测试捕获系统外部打开请求，核对准确地址、HTTPS 校验、重启保留和恢复默认，不启动外部浏览器。

Windows 和 macOS 的构筑中心可粘贴 poe.ninja 的 PoE2 角色链接（支持 profile、builds、passive-tree 后缀及既有镜像）。Rust 仅向 poe.ninja 固定 HTTPS API 请求公开 PoB Code，不发送 Cookie 或 Authorization，也不跳转。导入成功后是普通未保存构筑，可继续计算、保存或导出；来源记录为规范化官网链接，查询参数与片段不会保存。Windows 真窗口回环复跑：`python -B native/nsh-preview/smoke-poe-ninja.py`。macOS arm64 CI 运行 `poe_ninja::tests`，使用本机 HTTP 夹具验证固定 API 路径、Unicode、链接规范化、响应上限及禁止跟随跳转。

Windows 和 macOS 的构筑中心也可粘贴 WeGame PoE2 分享链接。Rust 将分享码交给 PoE2DB，再从同源的指定结果页提取 PoB Code；不传 Cookie 或 Authorization，也不执行页面脚本。导入生成未保存的国服构筑，保留可用于重新导入的规范化 WeGame 来源链接。Windows 真窗口回环复跑：`python -B native/nsh-preview/smoke-wegame.py`。macOS arm64 CI 运行 `wegame::tests`，用回环验证两步转换的成功路径、外站位置拒绝，以及不把脚本文本当作 `pobCode` 字段。

## 原生计时浮窗（阶段 3）

主窗口的「系统时间」打开一个独立的置顶原生窗，显示 Windows 本地时间（24 小时制，精确到秒）。已有的时钟窗口会被复用；窗口位置由 NSH 在预览数据目录中保存。关闭时钟即停止刷新，关闭主窗口会一同关闭时钟。

「异界地图计时」切换同一个置顶窗。首次使用点「选择 Client.txt」，选择游戏目录下的 `logs/Client.txt`。Rust 从文件末尾开始读取新增行；地图区域生成后等待载入事件（无载入标记时 5 秒后开始），下一个真实区域生成或游戏正常关闭时结算本次停留。切回系统时间不会中断计时。所选文件位置保存在预览设置中；本次停留只保留在内存，不回读历史日志。轮转或截断从新的文件末尾继续监听。

在可见的 Windows 桌面运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -ClockTest`；异界地图用例使用同一脚本加 `-MapTimerTest`，并通过 UI Automation 打开临时日志夹具。Windows x64 真窗口通过：分段追加 `MapSavanna`、载入标记开始计时、离开到藏身处冻结耗时、与系统时钟复用同一 HWND、重启恢复所选文件并跳过历史。主窗与浮窗均未创建 WebView。真实游戏长时观察另行进行。

「故事开荒计时」复用同一原生浮窗和 `Client.txt`。开始、暂停、继续、完成和重置由用户控制；进度按锁定 PoB `WorldAreas.lua` 中已知的区域 ID 向前推进，第一至第四章和幕间分别计时。切换到其他显示模式自动暂停；运行中退出应用则保留计时锚点，重启后计入关闭时长。预览以版本化文件原子保存运行中和已完成的记录。

在「开荒历史 → 导入 campaign.sqlite」选择关闭 Electron 后的 `%APPDATA%\SuperPoE2\timer\campaign.sqlite`。宿主只读复制源库并校验轮次、分段及完整性；旁边有 WAL 等 SQLite 文件时拒绝导入，防止漏读尚未合并的数据。通过后原子替换 NSH 的 `campaign-history-v1.json`，可冷启动读回每轮状态和毫秒级分段。源库和 NSH 当前计时保持独立；导入运行中轮次只显示 SQLite 记录的检查点，不补算时间。见[导入、原生读回与源库验收](../../docs/design/evidence/windows-campaign-history-import-2026-12-03.json)。

真窗口验收命令：`powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -File native/nsh-preview/smoke.ps1 -CampaignTimerTest`。夹具覆盖章节推进、未知和旧区域不推进、暂停／恢复、重启续计、切换模式自动暂停及无 WebView。

## 阶段 2 进度

- 原生「伤害结构」页已读取与 Electron 共用的报告模型。Windows smoke 对照同一构筑的伤害报告 DPS。
- 原生「属性收益」页通过 Rust 调用 LuaJIT 批量复算，沿用 Electron 的攻击／防御基准、探针和采样规则。有 Full DPS 技能选择时按 Full DPS 排序，否则按实际 DPS 总和排序。使用 `-ProbeTest AllDPS` 和 `-ProbeTest FullDPS` 可分别在实际 Windows 窗口对照独立的 LuaJIT 计算，并验证复算前后导出的 PoB XML SHA-256 一致。
- 两张原生分析页均可保存报告 PNG 或复制报告图片。Rust 根据完整报告排版和生成像素，属性筛选不会删减导出的攻击、防御或技能数据。图片 smoke 使用真实保存对话框、Windows OCR 及 Windows Forms 剪贴板读取，比对 PNG 与粘贴图像的像素；运行时需解锁桌面并安装 Windows OCR 语言包。
- 天赋树独立入口位于 [tree/](tree/)。默认构建会将画布和生成资源放入 `target/tree/`。只在打开天赋页时创建 WebView2，使用固定的 `https://tree.superpoe.local/index.html` 本地映射和独立 profile。切出、最小化和打开未保存确认时卸载子视图。`--no-default-features` 可构建阶段 1 的纯原生版本。
- 桥接按视图和来源接受受限的节点操作；Rust 与构筑会话都检查 session ID 与 revision，过期消息重新同步。天赋工具栏支持搜索、武器组、Spec 和撤销。选择画布插槽或打开原生「珠宝插槽」面板，可用 PoB 珠宝文本插入、替换或取下珠宝，撤销恢复当前 Spec 的绑定和原始物品记录。
- 原生升华选择更新当前 Spec 和 PoB 构筑摘要，撤销恢复切换前的完整 XML。升华 smoke 核对 Pixi 实际投影、导出的节点分配和 LuaJIT 读取结果。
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

在对应区服的官网运行搜索，看到结果后点击「保存当前搜索」。预览只使用最近两分钟内同区、同赛季成功捕获的 Search POST。官网结果页使用短搜索 ID 时按 ID 匹配；使用 gzip 压缩的查询条件时，解码后必须与捕获的 POST 条件一致。每区保留一个快照，重新保存会替换该区快照；清理登录会话不会删除搜索条件。手动捕获的快照位于预览数据目录的 `market-searches`。Electron 或 NSH 备份导入的快照与其他恢复数据同事务写入预览配置，只在本区没有手动快照时使用。快照只保存区服、赛季、搜索 ID 和筛选条件，不保存请求头、Cookie 或登录跳转参数。NSH 备份的 `main.marketSearches` 只导出各区当前生效的一份快照，旧版备份没有此段时可照常恢复。Windows 回环脚本的 `nsh-search-backup` 轮次覆盖空配置冷启动、冲突、旧版及无效备份。

在该区集市页点击「恢复已保存搜索」。预览在该区 WebView2 会话内重新提交 Search，有结果时使用新的搜索 ID 验证一条 Fetch，然后打开新的结果页。无结果会单独提示，Fetch 未通过也会明确显示。回环验收复用上面的命令，覆盖同赛季并发 Search、冷重启后双区恢复、Fetch 校验，以及拒绝跨区快照和忽略页面的跨源 base URL。

2026-11-30 Windows 正常预览实测：用户登录国服和国际服后，两区均从真实官网结果页保存并恢复搜索，界面均显示「已恢复搜索，Fetch 已核实一条挂单」。两区也各有一条通过 Fetch 核验的真实挂单写入本区仓库，均保留为待 PoB 转换来源。完全关闭并重启后无需再次输入凭据，两区仍可恢复：国服首次通过，国际服首次失败、官网搜索表单就绪后重试通过。随后按用户确认只清理国服：国服回到 QQ／微信登录，已保存搜索和仓库收藏仍在。国际服官网完成验证后，未重新登录即可恢复保存的搜索，原生界面显示「已恢复搜索，Fetch 已核实一条挂单」。

### 收藏挂单到装备仓库

在官方结果卡片内点击「收藏到装备仓库」。卡片显示核验中、已收藏或可重试状态，刷新后从本区仓库恢复已收藏标记。页面适配器只提交挂单引用；预览校验当前区服、搜索和挂单 ID，用本区会话调用官方 Fetch，只有响应中存在唯一的匹配挂单才写入仓库。若页面改版后卡片按钮无法识别，可用原生「读取当前挂单」按结果顺序选择。「装备仓库」显示本区已保存的物品和价格；清理会话后保留收藏。

收藏位于预览数据目录的 `equipment-library/market`。先原子保存经 Fetch 核验的来源，再通过现有 LuaJIT sidecar 调用 PoB `normalizeItem`。底材、稀有度、装备状态和词缀核对通过，并且 `BuildRaw()` 再解析稳定时，仓库保存规范化的 PoB 文本、版本与指纹。否则保留「待 PoB 转换」来源。转换目前接受 PoB 可无损处理的英文普通、稀有及传奇装备；本地化文本、未鉴定、插槽或带未接入特殊词缀的物品保留为待转换。旧收藏继续可读，重新收藏可用新版 Fetch 快照尝试转换。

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

在本区集市打开「查价」，填入赛季 ID，粘贴英文、简体中文、繁体中文游戏装备或 PoB 文本。直接查价按底材与稀有度匹配；英文与 PoB 文本使用 LuaJIT，中文文本使用构建时内置的装备译名，只接受能明确识别的底材名称和普通、魔法或稀有品质。国际服提交英文底材，国服提交简体中文底材。中文底材查价可用单独拷贝的预览 EXE 验收，不依赖 LuaJIT；目标电脑须有 WebView2 和可用的本区会话。预览复用当前区服的 WebView2 会话，先核对本区官方赛季和底材目录，再按底材和稀有度 Search，并 Fetch 首批至多十个挂单。原生结果只显示匹配并核验的挂单报价，不显示卖家数据。

Windows 游戏热键默认关闭。退出预览后，使用 `native\nsh-preview\target\debug\superpoe-nsh-preview.exe --price-hotkey` 启动；与 Electron 并行时，只在一个客户端启用查价热键。在前台 PoE2 窗口悬停装备并按 Ctrl+D，Rust 核对窗口类和进程路径，再触发 Ctrl+C。复制出的英文、简体中文或繁体中文装备文本进入当前区服的原生草稿。中文高级词缀和数值区间原样保留；可填本区赛季后按底材和稀有度查价，或审阅中文高级词缀后再确认查询。默认与 Electron 一样直接复制装备，成功后剪贴板保留新文本。需要保护原剪贴板时，加上 `--preserve-price-clipboard`；该模式在遇到无法备份的格式时不发键，用户可单独授权下一次 Ctrl+D 覆盖。只有核验到游戏进程写入才能恢复原内容；写入方不明时，若游戏仍在前台且剪贴板已更新为完整 PoE2 装备格式，草稿可直接填入，新文本留在剪贴板。

Windows 热键与剪贴板验证：在前台为普通应用的 Windows 桌面运行 `cargo +stable-x86_64-pc-windows-msvc test --offline --locked --manifest-path native/nsh-preview/Cargo.toml -- --include-ignored --test-threads=1`。测试分别使用桌面热键注册和隔离的 Win32 剪贴板。真实 Windows 游戏实测：国际服繁体中文客户端在用户点击「允許下次 Ctrl+D 覆蓋剪貼簿」后，悬停装备按 Ctrl+D，装备文本自动填入查价框。改为默认覆盖后，用户复测确认国际服繁中直接按 Ctrl+D 即可填入，未再需要一次性授权。保护模式下恢复原剪贴板的真实游戏复测另行记录。国服简中热键因当前无可用实机测试环境暂缓；简中底材查价已有回环覆盖。

点击「识别查价词缀」可用共享 Xiletrade 匹配器预览可用条件。当前只接受无歧义、无特殊来源标记、单个非负数值的显式词缀，以装备当前数值作为最小值；面板显示未加入的词缀数量。确认后先从同区官方 Stats 核对全部 Stat ID；有缺失则不发 Search，也不会自动改为底材查询。成功结果显示实际使用的词缀筛选数。中文高级文本复用 Xiletrade 简繁目录，取括号范围前的装备实值。无明确前缀／后缀来源、特殊来源、多值、多行或无法唯一匹配的条目不会进入筛选；只含这些条目的装备仍可走底材查价。 Apple Silicon 无窗口复跑：`cargo +stable test --release --locked --target aarch64-apple-darwin --no-default-features --features tree,market --manifest-path native/nsh-preview/Cargo.toml -- --exact price_check::tests::localized_affixes_loopback --ignored --nocapture`；可设置 `SUPERPOE_LOCALIZED_AFFIX_EVIDENCE` 输出 JSON。

草稿标明所属区服。跨区切换后，原草稿不会访问新会话；可显式选择「改用当前区服查价」，再填写该区赛季。回环脚本同时检查两区各自的请求、结果投影和跨区拒绝。

在本区「装备仓库」对已规范化的 PoB 装备点击「查价此装备」，可以直接打开查价草稿，带入收藏的 PoB 文本和来源赛季。加载草稿不访问官网；点击「查询官方报价」后仍走当前区服的赛季和底材核验、Search 与 Fetch。待转换来源不提供这个入口。

2026-11-30 Windows 正常预览实测：国际服 Forbidden Rites 和国服周年庆巅峰挑战均通过稀有紫晶戒指底材查价和词缀查价。两区都确认 `+20 to maximum Mana` 的最小值是 20，面板各显示 1 条词缀筛选与经核验的报价；多值伤害词缀未提交。从国际服切到国服直接提交旧草稿时，原生界面明确拒绝；重新绑定本区并填写本区赛季后成功。
