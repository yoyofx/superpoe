# SuperPoE2：Electron → NSH 迁移方案

> 状态：目标架构与实施顺序；不是发布完成声明。Windows x64 先验收，macOS Apple Silicon 独立验收。

## 1. 架构决策

**只有天赋树画布和官方集市使用 WebView。其余应用界面全部用 NSH 原生组件，系统集成和特权操作由 Rust 宿主处理。** 不把现有 React 工作区整页嵌入 NSH，不用隐藏 WebView 执行计算、导出或其他业务，不经 Tauri 中转。Electron 在新客户端通过交付门槛前继续发行。

| 功能 | 目标实现 | 保留或替换 |
| --- | --- | --- |
| **天赋树画布（WebView）** | 专用的本地网页入口；保留 PixiJS/WebGL、节点及连线绘制、缩放平移、命中和悬停提示 | 复用 [`TreePixiCanvas`](../../src/components/TreePixiCanvas.tsx) 的绘制与交互，把构筑工作区、工具栏、珠宝编辑对话框、搜索输入和保存移到 NSH 原生侧。网页仅显示搜索高亮并回传画布操作。 |
| **官方集市（WebView）** | 国服和国际服各自的持久 profile；网页登录弹窗继承来源区服的 profile | 复用 [NSH 双区 PoC](../../native/nsh-trade-poc/) 验证过的 Windows WebView2 路径；集市外壳、区服状态、收藏管理和监控界面用 NSH。 |
| 构筑中心、设置、导入向导、构筑编辑工作台 | NSH 原生窗口、表单和列表 | 替换 React DOM、CSS 布局与路由；保留 PoB Code、`.spoe`、导入契约、多语言和未保存提示。 |
| 装备、技能与配置编辑；仓库、试穿和找到更好 | NSH 原生表单、虚拟列表和详情面板 | 保留装备语义、来源、技能/装备组、Config、查询与计算契约。迁移界面，不另造一套构筑数据模型。 |
| 伤害结构、属性收益、报告与图片导出 | NSH 原生表格、图表/画布；Rust 生成完整报告图片 | 保留口径、分组、单位、技能形态和探针结果。不用 DOM 测量、`html2canvas` 或离屏网页导出。 |
| 查价、实时监控、通货行情、游戏机会提示 | NSH 原生窗体及列表；Rust 宿主管理数据源、会话及系统操作 | 查价与 Live 复用本区集市会话，不额外建立业务 WebView。通货行情通过既有数据源契约读取。 |
| 计时器、剧情向导、Agent 主面板及快捷问答 | NSH 原生窗口与控件；Rust 接管进程、日志、存储及网络边界 | 保留长驻计时、历史、流式回复和现有权限。文本报告用原生文本组件，不新增内嵌浏览器。 |
| 参考资料、社区、账号 | NSH 原生入口；第三方网站交系统浏览器或官方客户端 | 保留链接管理、粘贴 PoE Ninja 角色链接导入、WeGame 导入；不移植向外站注入的导入按钮。KOOK 语音在外部官方客户端或浏览器继续使用，**不再应用内嵌**。账号按现有开关和后端契约迁移，外部授权不占用集市 profile。 |
| 文件、备份、剪贴板、热键、系统窗口、更新 | Rust 宿主及必要的 Win32/AppKit 适配 | 迁移 Electron 主进程职责。不把路径、Cookie、进程控制或任意网络请求开放给网页。 |

## 2. 构筑状态与天赋树边界

- NSH 界面用原生 TSX 组件及信号，Rust 承担文件、计算进程、平台和浏览器容器。TSX 是 NSH 的界面运行时，不引入 ReactDOM。钉住 PoC 使用的 NSH `0.7.2` 开始验证，升级框架须重跑受影响的界面和集市验收。
- 以 [完整 PoB XML 内存对象](../pob-build-object-design.md) 和 [`ActiveBuildSession`](../../src/engine/pobBuildSession.ts) 为权威。先提取可在 NSH TSX 运行时执行的构筑领域代码；对存储、编解码和加密散列等不兼容的宿主 API 做窄适配。不直接搬依赖 React/Zustand、DOM 或 `localStorage` 的整个 store。保留未知 XML 内容；临时试穿或比较使用副本。
- 树网页不持有可单独保存的构筑。宿主提供带 `sessionId`、`revision` 的渲染快照；画布仅回传受限操作（如分配节点、切换属性、撤销请求）。宿主检查构筑和版本、稳定节点 ID 及命令合法性，再修改权威对象；过期操作不改数据，并与当前快照重新同步。缩放、平移、悬停留在画布，不逐帧经过桥接。
- Windows 用固定的本地 HTTPS origin [映射打包资源](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/working-with-local-content)，只读取天赋树产物与既有资源管线生成的文件；发行版无需 Vite、localhost 服务、`file://` 或宽松浏览器安全选项。macOS 用受控本地资源加载单独验收。树视图独立于集市 profile，禁止外站导航与弹窗；桥接校验来源、视图、消息类型、大小和会话，不提供任意 IPC。
- Windows PoC 的子 `HWND` 会盖在 NSH 绘制内容上。NSH 模态框打开、切页或最小化时明确隐藏相关子视图，恢复时按实际 DPI 与容器尺寸重新布置；树的悬停交互在画布内部完成。不要为了叠层问题把整个编辑器塞回网页。

## 3. 计算、报告与交易

**计算与报告。** 继续打包 [锁定版本的 LuaJIT sidecar](../pob-lua-runtime.md)，由 Rust 复用 JSON Lines 协议和同一份资源，在后台处理计算、技能排行、试穿和批量探针。计算请求关联构筑 revision，迟到结果不得覆盖新编辑。NSH 版不使用浏览器中的 Wasmoon Worker；sidecar 异常时保留编辑和保存、明确报告计算不可用并提供重启计算的入口，不展示过期结果为当前结果。报告界面和导出共用同一份结构化结果；验收完整报告而非滚动视口截图，包括中文排版、表格和数值。

**交易。** Windows [NSH 原生预览](../../native/nsh-preview/README.md#阶段-3原生官方集市入口)已接入独立双区会话及官网 Search POST 快照保存和恢复。原生窗口的回环测试覆盖双区隔离、重启、单区清理、同区弹窗、Search → Fetch 和跨区快照拒绝。Windows 原生预览已用两区真实会话验证保存搜索、恢复后的 Search → Fetch、冷重启后恢复及卡片收藏。国际服冷重启后首次恢复失败，官网搜索表单就绪后重试通过；真实账号的国服单区退出已验收：国服显示 QQ／微信登录，国际服通过官网验证后仍可恢复搜索并完成 Fetch。原生集市可从当前结果页选择挂单，经同区 Fetch 核验后入库。可无损转换的装备通过锁定 LuaJIT 往返验证后保存为规范化 PoB 装备，其余保留为待转换来源；回环测试覆盖两种结果、旧记录以及跨区、跨查询和 Fetch ID 不匹配的拒绝。官网结果卡片内的收藏按钮与原生工具栏共用核验和入库流程；卡片适配器在隔离执行环境中运行，回环测试覆盖真实激活、失败重试状态和跨区拒绝。Windows 原生查价预览可手动粘贴英文装备或 PoB 文本，复用 LuaJIT 解析及本区 WebView2 会话，核对官方赛季、底材并呈现同区 Fetch 核验的报价；草稿跨区时拒绝请求。同区仓库的已规范化装备可直接带入 PoB 文本和来源赛季，用户确认后再查价。查价可预览并确认单数值显式词缀，复用 Xiletrade 匹配并在提交前核验本区官方 Stat ID；不支持项明确显示，核验失败不改为底材查询。Windows 游戏查价热键可显式启用：仅在匹配 PoE2 的前台窗口触发 Ctrl+C；默认与 Electron 一致，直接复制并保留装备文本；可用 `--preserve-price-clipboard` 启用快照模式，只在确认本次写入来自游戏时恢复原内容。英文及简繁中文装备可进入当前区服草稿；简繁文本可按底材和稀有度查价，中文词缀解析仍待接入。提交查价须手动确认赛季与查询。Windows 测试确认普通前台不占用 Ctrl+D，隔离 Win32 剪贴板在有效文本、无效文本和按键未发送时保持原内容，其他应用写入时保留新内容。国际服繁中真实游戏已验证默认路径直接按 Ctrl+D 即可填入查价框，无需额外授权；保护模式的恢复仍待实机复测。国服简中热键因当前无可用测试环境暂缓，不阻塞后续迁移；双区中文底材查价已有回环证据。后续补齐更多词缀类型和完整装备工作台。同区管理器共用会话，跨区拒绝请求；官网/登录弹窗不获得文件、Lua、剪贴板或通用宿主 IPC。页面增强只回传经过限定的 listing 引用等事件，经官方 Fetch 验证后入库，不直接信任 DOM 数据。Cookie 与完整登录跳转参数不进入原生 UI、日志或备份。macOS 14+ 使用两个固定 ID 的 [WKWebsiteDataStore](https://webkit.org/blog/14423/building-profiles-with-new-webkit-api/)，不把 Windows 的验证结论移植过去。

**Live 监控。** [Windows 首版](../../native/nsh-preview/README.md#原生-live-预览阶段-3)每区从已保存搜索创建一个独立购买目标，手动启动后在当前集市的隔离上下文中重放 Search 并连接本区 Live，鉴权后用同一查询执行有界 Fetch。启用目标后，切区或离开集市只隐藏对应 WebView2，两个区服仍可独立收单。短暂断线按带抖动的阶梯延迟重连；手动停止会关闭连接并取消等待中的重连。双区真窗口回环覆盖 listing ID 和结果 token、构筑页后台 Fetch、回到集市查看核验挂单、两档断线退避以及停止后无额外连接。2026-12-01 正常预览使用既有国际服会话，通过真实官网 Live 鉴权，原生列表一次读到 6 条 Fetch 核验挂单；随后官网验证页仍可见，尚无持续运行证据。国服由用户重新登录后，正常预览同样显示监控中，原生列表一次读到 5 条 Fetch 核验挂单。同区多目标及长时稳定性另行验收。

**机会浮窗。** Windows 首版将双区经 Fetch 核验的新挂单送入一个 NSH 原生置顶窗，按区服与挂单 ID 去重；正式运行复用查价的 PoE2 前台识别，弹出不请求激活。双区真窗口回环通过构筑页后台展示、同 ID 双区独立展示、跨重连去重以及停用后迟到事件不再触发 Fetch 或弹窗；浮窗内无 WebView。正常预览在无 PoE2 进程时，国服原生列表显示 20 条核验挂单，机会窗口数为 0。本机未安装 PoE2，真实游戏前台焦点和多显示器行为待有游戏的 Windows 环境验收；提示音、藏身处操作及历史另行验收。

**通货行情。** Windows 原生页以同一全局区服选择接入国服 poecurrency.top 和国际服 poe2scout；Rust 负责 HTTPS、赛季、数值校验与分区缓存，NSH 显示第三方参考价。真窗口回环覆盖标准赛季选择、两区报价和单位换算、HTTP 503 降级及冷重启读取缓存、全程无 WebView。另用正常预览窗口实测两家真实数据源：国际服 Forbidden Rites 载入 390 条有效参考价，国服载入 539 条。后续补齐来源明细及长时稳定性观察。

**系统窗口。** Windows 原生系统时钟已接入：Rust 读取本地时分秒，NSH 置顶面板使用独立的原生窗口，复用单实例并随主窗口关闭。真窗口验收通过走秒、本地时间对照、Win32 置顶、关闭重开及无 WebView。同一置顶浮窗已加入异界地图模式。Rust 监听所选 `Client.txt` 的新增区域事件，进图加载后开始，切到藏身处等新区域时停止。日志夹具与真窗口实测通过分段追加、开始／结束、切换显示模式继续监听、冷重启恢复所选日志且不回放历史；全程无 WebView。故事开荒模式也复用同一日志与浮窗：已知区域推进第一至第四章和幕间，手动暂停不计时，切换到其他显示模式自动暂停，运行中退出并重启计入关闭时长。Windows 日志夹具与真窗口覆盖上述流程及无 WebView；NSH 预览记录独立持久化，Electron 历史导入另行验收。计时器的正式游戏长时观察另行验收。

**参考资料与社区。** Windows 已用 NSH 原生列表和表单实现内置资料站、增删改、恢复默认与独立持久化。资料站及 KOOK 邀请使用系统 HTTPS 打开请求。真窗口回归验证准确地址、拒绝本地协议、重启保留和恢复默认，全程无 WebView；测试截获系统分派，不依赖外部浏览器是否安装或登录。Windows 构筑中心已支持粘贴 poe.ninja PoE2 角色链接。Rust 从固定的公开角色 API 请求 PoB Code，规范化来源地址并去除查询参数和片段；原生构筑工作区通过校验后打开未保存构筑。已用隔离真窗口覆盖镜像／角色页路由、Unicode 角色名、非法链接、无导出、损坏 PoB 及 HTTP 跳转拒绝。构筑保存后冷启动重开，主技能 DPS 4022.6755370286 与 LuaJIT fixture 一致；全程不创建 WebView。公开 API 未在本机完成联通验证。Windows 构筑中心也支持 WeGame 分享链接，沿用 PoE2DB 分享码转换与 `pobCode` 提取；Rust 校验返回位置并以静态 HTML 解析提取构筑，不执行页面脚本。导入保存为国服构筑，来源保留规范化的 WeGame 分享链接。隔离真窗口回环通过导入、保存、`.spoe` 导出及冷启动重开，LuaJIT 主技能 DPS 4022.6755370286 与样例一致；拒绝外站结果及脚本文本中的伪字段。共享 `.spoe` 解析器验证了国服归属、来源和原始 PoB XML。资料站备份恢复见第 5 节。

## 4. 实施顺序与验收

| 阶段 | 交付 | 放行条件 |
| --- | --- | --- |
| **1. 原生离线构筑闭环** | 单独的 NSH 预览壳；构筑列表、导入/保存、LuaJIT、装备与技能/配置编辑全部原生，实现首条构筑闭环 | 断网且没有开启 Live 时，冷启动、PoB Code/`.spoe` 导入、编辑、计算和保存全程不创建 WebView。Electron 与 NSH 双向打开同一文件；用仓库内 Stormweaver 等 fixture 比较关键属性、DPS 与 XML 往返；Sidecar 失败不影响编辑和保存。 |
| **2. 接入天赋树与原生分析** | 只在进入天赋页时挂载 PixiJS 画布，接入原生伤害/收益分析与图片导出 | 分配、撤销、武器组、升华、珠宝和多 Spec 状态与宿主一致；快速切树、换构筑、旧计算回包不污染当前构筑；100%/高 DPI 与多屏下缩放、命中和弹窗遮挡正确。对同一份分析核对数值、完整导出及剪贴板。 |
| **3. 接入交易及系统窗口** | 双区集市、交易仓库、查价、Live、通货行情、热键、计时与机会浮窗，补齐原生参考页、社区入口与 Agent | 两区真实登录后 Search → Fetch、重启和单区退出通过；官网搜索可保存并恢复，收藏使用可信 listing；断网重连、限流与去重不串区。游戏前台、多显示器、输入焦点及剪贴板恢复逐项通过。全应用导航只创建天赋树和集市两类 WebView。 |
| **4. 并行预览与发行切换** | Windows 预览安装包和独立更新渠道；补齐 macOS Apple Silicon 的本地树、交易、打包和更新链路 | 独立安装、备份恢复、升级及回退通过；两个平台各自通过发布清单后才替换对应平台 Electron 入口。不把 PoC 或单平台通过当作正式发布许可。 |

验证沿用现有 [`superPoeBuildFile` 测试](../../src/engine/superPoeBuildFile.test.ts)、[`superPoeBackup` 测试](../../src/engine/superPoeBackup.test.ts)、[`test:native:lua` fixture](../../scripts/test_luajit_sidecar.mjs) 和 [NSH 双区 smoke](../../native/nsh-trade-poc/smoke.py)，另用原生 UI 测试覆盖新窗口、桥接和焦点。性能以同机、同一构筑、同一 DPI 的发行构建对照：离线首屏、树视图 P95 帧时间、长驻浮窗 CPU 和完整进程组内存。现有 PoC 不提供性能基线。

**Windows 并行预览包。** `native/nsh-preview/package-windows.py` 构建 Windows x64 release ZIP，内含锁定的 LuaJIT、PoB Lua 与本地天赋树资源。发行 EXE 从解压目录取资源，应用 ID 和数据目录与 Electron 分开。Windows 已从仓库外完整解压 0.1.0 ZIP、使用独立工作目录启动真窗口，确认实际 LuaJIT 子进程来自包内；PoB Code／`.spoe` 导入、Spark DPS 4022.68、保存冷重启、sidecar 恢复和本地天赋树渲染通过。只拷贝发行 EXE 时明确报缺少资源。当前源码另打的 Electron 0.5.6（Electron 43.8.13）与解压的 NSH 0.1.0 已同时打开真实主窗口，NSH 设置写入独立目录。旧 `release/win-unpacked` 中 0.5.1 的 `electron-updater` 启动错误未在新包复现。[当前用户安装器](../../native/nsh-preview/README.md#当前用户安装器)从同一 ZIP 生成，无需提升权限，使用独立安装目录、开始菜单快捷方式及 HKCU 卸载项。Windows 真窗口通过安装、已安装程序启动和卸载；卸载保留 NSH 设置和安装目录中未由安装器部署的文件。现有 Electron 解包目录的 1,265 个程序文件及其实际用户目录的 196 个数据文件前后 SHA-256 一致，Electron 卸载登记与 `.spoe` 关联未变化，卸载后 Electron 主窗口正常打开。本机对照为解包版，未实测已有签名安装版。完整业务备份覆盖与 macOS Apple Silicon 仍是发行放行项。

**Windows 解压版独立更新。** Rust 宿主使用 NSH 预览专属应用 ID 和构建时固定的 Ed25519 公钥验证清单，只接收同源的 Windows x64 整包，先校验大小、SHA-256 与目录结构，再替换解压目录中的程序和配套资源并关闭窗口。使用独立 APPDATA；不接触 Electron 更新清单或程序目录。隔离 APPDATA 的 Windows 真窗口用本地签名更新源验证 0.1.0 → 0.1.1：坏签名、损坏下载及旧 EXE 被锁导致替换失败，均保留全部旧包文件；升级后 3,240 个文件均与更新包散列一致，冷启动重新打开原构筑及国服默认设置，用户数据 SHA-256 未变化。解压版的入口和发布方法见[独立预览更新](../../native/nsh-preview/README.md#独立预览更新)。

**Windows NSIS 安装版升级与主动回退。** 当前用户安装器在同一安装路径按安装清单替换程序、资源及卸载器，使用临时目录保留旧文件以恢复失败的替换。初版 0.1.0 没有安装清单；构建升级器时可提供原 ZIP，核对已安装 EXE 的 SHA-256 后采用旧包清单。旧版本安装器检测到当前版本较新时要求确认，取消不改动安装。Windows 真窗口已经验证原始 0.1.0 → 0.1.1 → 0.1.0，先拒绝降级并验证 0.1.1 未变，再确认降级。各版本的 3,239／3,240 个程序与资源文件均和对应 ZIP 的 SHA-256 一致；两个版本冷启动均打开同一构筑并读取原语言设置。卸载移除 NSH 程序、快捷方式及 HKCU 登记，保留用户数据及程序目录里的两个非安装文件。Electron 解包版 1,265 个程序文件、实际用户目录 196 个文件、卸载登记及 `.spoe` 关联前后相同。另用临时夹具验证替换期间文件被锁时恢复旧文件和登记版本。回退只替换程序，不迁移用户数据格式。

**macOS Apple Silicon 打包准备。** 采用 NSH 0.7.2 AppKit 宿主，按 macOS 14+、arm64 组装自包含 `.app`，复用锁定 LuaJIT、PoB 资源和独立数据目录。提供 Mac 独立签名源配置与本地坏签名／成功更新脚本；详见[实机入口](../../native/nsh-preview/README.md#macos-apple-silicon-预览包阶段-4)。Windows 上已检查 macOS 目标 TSX、包结构、锁定 sidecar 散列及签名清单；Rust 交叉检查在 Apple 工具链依赖处停止。原生构筑包改由 [GitHub Actions 的 Apple Silicon 任务](../../.github/workflows/nsh-macos.yml) 构建、验签、运行包内 LuaJIT fixture 并上传 ZIP。真窗口、应用内更新、Developer ID／公证、WKWebView 双区和天赋树仍待实机验收。

## 5. 数据迁移与回退

**构筑与设置备份。** Windows NSH 复用 `.spoe-backup` v1、SHA-256 和 Electron 的 `pob2-saved-builds`、`pob2-language`、`superpoe-global-settings`、`superpoe-reference-sites` 槽位。构筑与资料站合并，已有同 ID 构筑和同 ID／同 URL 的资料站保留；经用户确认后只应用备份包含的语言、默认集市区服和退出未保存提醒，不导入未接入的 Electron 设置。构筑、设置和资料站共用一次原子写入；旧 `settings.v1.json` 与 `reference-sites-v1.json` 保留，可作为旧数据的读取回退。Windows 真窗口在隔离目录中验证了冷启动恢复，以及保留本地构筑编辑、已有资料站及旧文件；散列被篡改、有效散列但 PoB 无效、或资料站 URL 含凭据的备份均被拒绝，目标文件 SHA-256 不变。合成浏览器会话和登录凭据未进入备份。旧版无 PoB Code 的构筑尚未纳入此恢复范围。

**装备收藏备份。** `main.equipmentLibrary` 采用 `superpoe-nsh-market-favorites` v1 保存 NSH 双区集市收藏，包括规范化 PoB 装备与待转换记录。导出用受校验的区服、赛季和查询 ID 重建来源 URL，不携带网页登录参数、会话或凭据；恢复先校验整个载荷和规范化 PoB，再以区服＋挂单 ID 合并、本地冲突优先，并与构筑及设置同事务落盘。双区真窗口回环验证 3 条导出、2 条新增和 1 条本地冲突保留；冷启动后规范化装备能打开查价草稿，散列篡改及散列有效但来源链接不合法的文件均拒绝且目标文件 SHA-256 不变。Electron 完整 v3 仓库、文件夹、收藏搜索和非集市装备尚未迁移；导入 Electron 备份时保留对其他受支持数据的恢复并提示装备未导入。

**Live 购买目标备份。** `main.marketMonitoring` 使用 `superpoe-nsh-live-targets` v1，只记录区服、赛季和受校验的搜索条件。每区保留一个目标，同区冲突保留本地目标，包括旧版 `live-targets` 文件中的目标；新目标与其他受支持数据同事务写入应用数据。恢复的目标保持停用，只在用户手动启动后用本区当前会话重新 Search。备份不携带运行状态、挂单历史、连接、令牌或凭据。Windows 真窗口回环验证两区导出、新增国际服目标、保留旧国服冲突及冷启动后两区均为停用；再次导出核对了各自搜索条件。散列损坏和散列有效但含凭据字段的备份均被拒绝且目标数据未写入。严格回环确认恢复后没有 Search、Fetch、Live WebSocket 或继承的 Cookie。Electron 多目标监控快照尚未迁移，导入此类备份时跳过监控子数据并提示。

- 预览使用独立应用 ID、数据目录和更新渠道。Electron 数据不原地修改、不与 NSH 共写；NSH 的构筑库与设置由宿主管理，不放入天赋树的 `localStorage`。延续 [持久化设计](../persistent-storage-design.md) 的版本、原子写入与错误恢复约束，不把 `.spoe` 副本改成内部构筑库。
- 用户通过现有 `.spoe` / [`.spoe-backup`](../../src/engine/superPoeBackup.ts) 显式迁移构筑、设置、语言、参考链接、装备仓库和监控数据。先校验格式、版本和散列，再提交导入；计时 SQLite、用户剧情资源等不在现有备份契约内，要单独校验及迁移。浏览器 profile、Cookie 和 Electron `safeStorage` 密文不复制，账号与两区集市在 NSH 中重新授权。
- 回退时启动原 Electron，NSH 新增构筑先导出兼容格式再导入旧版。并行期同一游戏热键和同一 Live 目标只在一个客户端启用；不复用 Electron 更新清单，不自动改系统默认文件关联。参考网站与 KOOK 改为外部打开属于明确的交互变化，随预览验收。

## 参考

- [NSH 官方 Electron 对比与单屏试点](https://github.com/longbridge/nsh/blob/v0.7.2/website/docs/comparison.md#evaluating-it-start-with-a-pilot)
- [NSH Windows 宿主](https://nsh.dev/docs/windows) · [原生组件](https://nsh.dev/zh-CN/docs/native-components) · [应用更新](https://nsh.dev/zh-CN/docs/app-updates)
- [项目路线图](../ROADMAP.md) · [上游资源管线](../resource-pipeline-standard.md) · [集市与仓库设计](../marketplace-browser-design.md) · [统一查价设计](../price-check-design.md)
