# 实时过滤器 UI 对齐设计（对照 poe2-realtime-filter）

> 目标：把 `D:\sources\poe2-realtime-filter`（参考项目，只读，禁止修改）的过滤器界面
> 1:1 复刻到 SuperPoE2 的「交易中心 → 实时过滤器」页，并核对每个功能是否可用。
> 参考项目是 Tauri + Next.js + Tailwind；SuperPoE2 用 React + Vite + Electron，UI 用项目现有
> 的自定义 CSS 体系重建，不整包复制参考项目的代码与资源。

## 1. 参考项目结构速览

- `app/page.tsx`：`view = manager | editor` 二态切换。
- `app-frame.tsx`：顶栏 + 主滚动区 + 右侧检查器停靠栏 + 底栏。
- `top-bar.tsx`：品牌、视图面包屑（方案库 / 方案名 + 状态徽标）、服务器切换（方案库可改，编辑中只读）、检查更新、命令面板入口（Ctrl+K）、检查器开关。
- `inspector.tsx`：右侧可拖拽调宽（280–440px）的检查器；窄窗口改为侧滑抽屉；`Ctrl+\` 切换。
- `manager/`：方案库（按赛季分组、状态点、徽标、编辑/安装/卸载、更多菜单：重命名/复制/分享码/下载 ZIP/重新生成/删除）+ 检查器（概览、方案详情、刷新设置、过滤器目录）。
- `editor/`：赛季模块 ①、基础过滤器模块 ②（扫描游戏目录 / 隐藏订阅 / NeverSink 下载 / 跳过物品）、规则模块 ③（左规则列表可拖拽排序 + 右规则编辑器：物品 / 价格 / 掉落三块条件 + 特效区），检查器（实时掉落预览、配置摘要、保存 / 预览 / 取消）。
- `preview-view.tsx`：预览对话框四 Tab（安全横幅、代码着色 / 行数 / 换行 / 复制、规则与安全、模板与行情）。
- `item-picker.tsx`：分类树 + 虚拟化物品卡片 +「仅看已选」+ 批量勾选。
- `command-palette.tsx`：Ctrl+K 命令面板。

## 2. SuperPoE2 现状（改动前）

- 入口：`src/components/market/currency/CurrencyMarketPage.tsx` 的 `filter` tab，渲染 `filter/Shell.tsx`；旧版 `LiveFilterWorkspace.tsx`、`FilterPlanWorkspace.tsx` 与“旧版设置”入口已整体移除。
- 引擎已可用：`src/engine/filterPlan.ts`、`filterPlanConfig.ts`、`filterPlanDefaults.ts`、`filterPlanBaseline.ts`；方案生命周期服务 `electron/currencyMarket/liveFilterService.ts` 已支持 新建 / 复制 / 重命名 / 删除 / 暂停 / 卸载 / 预览 / 安装 / 刷新。
- 当前 UI 是嵌入行情页的一个表单页：`<details>` 手风琴 + 上下移动按钮 + 枚举下拉，与参考项目差异很大。

## 3. UI 对照矩阵（available / partial / missing）

| 参考能力 | SuperPoE2 现状 | 本轮目标 |
| --- | --- | --- |
| 管理器 / 编辑器二态切换 | missing | available：页内顶栏「方案库 / 编辑」面包屑 |
| 方案库按赛季分组 + 折叠 + 计数 | missing | available：按 `leagueId` 分组 |
| 方案行状态点 / 已安装徽标 | partial（只有下拉） | available：已安装即自动刷新，不设开关与徽标 |
| 编辑 / 安装 / 卸载 / 更多菜单 | partial | available |
| 重命名 / 复制 / 删除（可选同时删文件） | available（对话框形式） | available（改为检查器对话框） |
| 分享码导出 / 导入 | missing | available：`POE2F` 前缀 + deflate + base64（SuperPoE2 自有格式，不与参考项目互通） |
| 下载 ZIP（生成文件打包） | missing | available：渲染进程用 pako 生成标准 ZIP（Store+Deflate+CRC32） |
| 刷新设置（间隔 + 暂停） | partial（只按计划） | available：库级间隔 + 按区服暂停 |
| 过滤器目录设置（浏览 / 保存 / 恢复默认） | missing | available：`set-filter-directory` 操作 |
| 赛季模块（行情徽标、原始赛季） | partial | removed：与行情页顶部的赛季选择、报价状态重复，编辑器内不再保留独立模块 |
| 基础过滤器：扫描游戏目录 | missing | available：`scan-base-filters` 扫描 `.filter` |
| 基础过滤器：隐藏订阅 | missing | available（扫描结果里过滤订阅目录之外的文件；订阅目录本身不识别） |
| 基础过滤器：NeverSink 下载（版本分组） | missing | available：GitHub Contents API / jsDelivr 并行读取根目录 7 档；下载并行尝试直连、CDN 与镜像；不提供 zipball 全量 / 历史版本分组 |
| 跳过物品 chip + 编辑名单 | partial | available |
| 规则列表拖拽排序 + 键盘可达 | partial（只有上下按钮） | available：HTML5 原生拖拽 + 上下按钮 |
| 规则编辑器三块条件 + 锁定逻辑 + 反转提示 | partial | available |
| 价格区间单位换算提示 | missing | available：剥离石端点显示「按当前行情折算」，反转检测按崇高石跨单位比较 |
| 完整特效预设画廊（读基础过滤器样式） | missing | available：`filterPlanBaseline.inspectBaseline` 解析 `.filter` 文本，检查器弹层展示去重预设，选中即复制为规则固定特效；自定义规则与底滤变化解耦 |
| 光柱 / 小地图原始文本编辑 | partial（枚举下拉） | available：保持结构化下拉（生成文本等价，交互形式见差异说明） |
| 字体 RGB + 色块 | partial | available：颜色输入 + 色块 + 透明度 |
| 音效试听（内置 / 基础 / 自定义上传） | missing | available：内置音效使用打包的 `public/sounds/alert-sound-N.ogg` 试听；自定义上传用对象 URL 即时试听；基础过滤器自定义音效仍不可用（引擎不支持复制依赖文件） |
| 实时掉落预览（LootScene） | partial（示例标签） | available：光晕 + 渐变光柱 + 脉冲动画 + SVG 小地图图标 + 掉落标签 + 特效摘要 |
| 预览对话框 Tab 化 + 语法着色 | partial（纯文本 pre） | available：内容 / 规则与安全 / 模板与行情三 Tab + 着色 |
| 命令面板 Ctrl+K | missing | available |
| 检查器可拖宽 + Ctrl+\ | missing | available |
| 状态栏（方案数 / 行情状态 / 快捷键提示） | missing | available |

## 4. 数据与后端改造（不变更 PoB 上游 Lua）

- 方案保存在 Electron 用户数据目录下的 `live-filter/profiles.json`。按区服与赛季区分方案，同一区服和赛季内的方案名忽略大小写后必须唯一。

- `src/types/liveFilter.ts`：`library` 扩展为跨赛季方案清单（含 `leagueId / installed / ruleCount / needsPrices / base`），新增 `filterDirectory`。
- `liveFilterService.ts` 新操作：`set-base`、`peek-plan`、`set-settings`（库级间隔）、`scan-base-filters`、`set-filter-directory`、`clear-filter-directory`；`profiles.json` 增加可选 `filterDirectory / intervalMinutes`（向前兼容）。
- `electron/main.ts`：`pick-filter-directory`（目录对话框）、`neversink-list` / `neversink-download`（列表带 6 小时成功缓存与内置兜底；`net.fetch` 并行从直连 / CDN / 镜像下载到 `userData/live-filter/downloads` 后 `set-base`）。
- `electron/preload.ts` + `src/electron.d.ts`：暴露上述方法。

## 5. 渲染层新文件（全部在 SuperPoE2 内重写，不复制参考代码）

- `src/engine/filterShareCode.ts` / `filterZip.ts`（+ vitest）。
- `src/components/market/currency/filter/`：`store.ts`、`Shell.tsx`、`manager/`、`editor/`、`shared/`。
- CSS：在 `src/index.css` 追加 `fl-*` 样式（中性石墨灰黑主题，复用项目配色），覆盖顶栏 / 检查器 / 方案库 / 规则编辑 / 掉落预览 / 弹层 / 命令面板。
- `CurrencyMarketPage.tsx`：把过滤器 tab 换成新 Shell，传入 `onSelectLeague / onRefreshQuotes`。

## 6. 验收

第 3 节的对照矩阵是实时过滤器 UI 的验收标准。

- `npx.cmd vitest run src/engine/liveFilter.test.ts src/engine/filterPlan.test.ts src/engine/filterPlanBaseline.test.ts src/engine/filterPlanDefaults.test.ts src/engine/filterShareCode.test.ts src/engine/filterZip.test.ts`
- `npx.cmd tsc -b`、`npx.cmd tsc -p tsconfig.electron.json`。
- Electron 手工验收：方案库分组与操作、编辑器三模块、拖拽排序、物品选择器、预览三 Tab、分享码往返、ZIP 下载、游戏目录扫描、NeverSink 下载、过滤器目录设置、Ctrl+K / Ctrl+\ / Ctrl+S / Ctrl+Enter、↑↓ 切换规则、特效预设画廊、音效试听、实时掉落预览动画。

## 7. 基础过滤器特效检查（本轮补充）

- `src/engine/filterPlanBaseline.ts` 新增 `inspectBaseline(text, items)`：复用 `filterBlocks` 的块解析，逐目录物品求值样式
  （条件无法判定时按分支合并、两端一致才继承），并把 Show 块与可解析物品的特效按内容去重为预设。
  无法确定的物品给出 warning，而不是硬摔。
- 后端：`liveFilterService` 新增 `inspect-base` 操作，主进程读取 `basePath` 后返回
  `{ styles, presets }`；`electron/main.ts` 允许清单、`src/electron.d.ts` 增加重载。
- 渲染层：`filter/store.ts` 在打开方案 / 更换基础过滤器后自动 `refreshBaseInspection`；
  `EffectSection` 的预设弹层、`PresetGallery`、`SoundPreviewButton`（内置音效用 `public/sounds/alert-sound-N.ogg`，
  自定义上传用 object URL）、`LootScene`（渐变光柱 / 光晕 / 脉冲 / SVG 图标）均已接入。
- 音频资源：`public/sounds/*.ogg` 为游戏内置试听音效，随前端打包（`dist/sounds/`），不在 `pob-lua` / `native` 之内。

## 8. 默认自定义规则（对照源项目补齐）

- `src/engine/filterPlanDefaults.ts`：新建方案默认带四个价格档（崇高石 / 混沌石 / 剥离石 / 神圣石），
  与源项目一致：中文规则名、预选整个通货目录（按方案目录取非宝石物品）、价格区间 1 E < 1 C < 1 剥离石 < 1 D，
  每档使用固定的经典显示特效，不随基础过滤器变化。
- 特效预设只复制选择当下的样式快照；基础过滤器与自定义规则保持解耦，自定义规则不再动态继承底滤样式。
- 设计边界：基础过滤器只负责未被自定义规则命中的物品；自定义规则编译时始终使用规则自身的 `effects`，留空表示游戏默认样式。
  生成文件时自定义规则块位于底滤之前，按过滤器的“首个命中生效”规则覆盖底滤；底滤只在生成预设时被读取，运行时不参与自定义规则样式求值。
- `liveFilterService`：新装默认方案与「新建方案」都使用新版默认规则；启动时识别未被改动过的旧版默认方案
  （`tier-*` + 英文名 + 空物品选择 + 写死特效）并自动升级为新版。含旧版 `inheritFrom` 的方案在加载时
  读取一次底滤样式并冻结为显式特效，随后移除动态继承；已编辑过的方案内容不受影响。

## 9. 目录统一与物品选择器对齐（本轮补充）

### 数据口径：Xiletrade 提供目录，客户端 BaseItemTypes 决定可编译底材

- 方案目录以 `public/data/xiletrade/*/CurrencyTwo.json` 提供名称、图标和分组：
  纳入所有交易所分类（含 LineageSupportGems 血脉辅助宝石），由客户端 `BaseItemTypes` 决定最终可编译条目；
  未切割宝石仍由逐级展开逻辑生成，引路石（Waystones）和空分组不纳入。
- PoB2 `skill-catalog.json` 中 `type=support` 且带 `lineage` 标签或图标位于 `/Lineage/` 的辅助宝石会按英文名合并进血脉分类，
  补齐 Xiletrade 尚未收录的新血脉宝石；中文、繁中、韩文名与本地图标同时来自 PoB 技能目录。
- 当前有效行情快照中尚未出现在静态目录、但客户端能识别的报价物品会自动补入目录（例如 1.0「征服者」赛季的新通货）；
  它们会按报价分类归入通货、维金、仪式等分组，并在国服简中界面保留中文名和报价图标。
  行情刷新后实时过滤器会重新读取目录，默认四档的“跟随过滤目录”规则随之同步；没有报价或客户端不认识的名称不会加入。
- 每条英文名还必须存在于项目共享的 `public/data/client-base-item-types.json` 记录的当前客户端 `BaseItemTypes` 中；
  运行时会自动剔除交易站仍收录、但当前游戏过滤器已不认识的旧物品名。该文件按游戏版本保存，
  由 `npm run pipeline:client-base-item-types` 从客户端底材表生成，不能靠针对单个物品打补丁。
  它不是过滤器专用表：PoB2 生成的 `public/data/item-bases.json` 只覆盖装备详情，完整客户端名册同时覆盖通货、符文、
  碎片等所有物品名，项目资源校验也会用它核对装备底材。
- 四档默认规则的物品选择标记为“跟随过滤目录”：加载方案时移除失效 ID，并按当前目录同步新增物品；
  用户手动改过物品选择后即解除跟随，只清理失效 ID，不会覆盖自定义名单。
- 上游对照项目 `graydovee/poe2-realtime-filter` 同样按 `0.5.5` / `1.0.0` 分开维护目录，并用客户端
  `BaseItemTypes` 校验物品。PoE2 1.0 移除了 `Rune of Acrobatics` 等旧底材；如果直接把交易站当前目录
  全部编译进 `.filter`，游戏会在第一条未知 `BaseType` 处停止载入整个过滤器。

### 目录字段扩展

- `LiveFilterItem` 新增 `subgroup / localSubgroup / icon`：
  - `subgroup`：交易站列表里的 sep 行标签（如 Soul Cores / Catalysts / Liquid Emotions），作为二级目录；
    空文本 sep 不开启新分组。
  - `localSubgroup`：按界面语言文件中相同位置的 sep 行对齐翻译；缺失时 UI 回退英文标签。
  - `icon`：交易站物品图标路径（相对 pathofexile.com），用于物品卡片缩略图，加载失败回退占位图标。
- 括号条目（Thaumaturgic Flux (Level 2–20)）不再被丢弃：只要名称存在于当前客户端底材表，
  编译时原样输出 `BaseType == "Thaumaturgic Flux (Level N)"`。

### 物品选择器 UI

- `ItemPickerDialog` 重写为与参考项目一致的两栏布局：左侧目录树（全部分类 → 分组 → 子分组，
  每行带展开箭头、批量复选（全选 / 部分选 / 未选）、已选/总数），右侧为搜索框 +「已选」过滤 + 本类批量
  「全选本类 / 取消所选」+ 双列物品卡片（图标缩略图、本地化名、分组/子分组与英文名备注、选中态图标）。
- 分组名按 `CATEGORY_LABELS` 三语翻译；子分组名走数据内的本地化标签。
- 样式：`.fl-picker` 固定两栏（720px 以下才塌成单列），目录树与物品列表各自独立滚动；条目上限从 400 提高到 800。

### 赛季模块移除

- 编辑器原「赛季与行情」模块只展示当前赛季与报价时间，与行情页顶部工具条（赛季选择、
  刷新行情、报价来源与时间状态行）完全重复；报价获取本身也共享同一个 `CurrencyMarketService`。
  因此该模块整体移除（`SeasonModule.tsx` 删除，检查器摘要去掉赛季行），
  赛季与行情信息统一从行情页工具条获取，不保留第二处入口。

## 10. 自动刷新的调度语义（本轮补充）

数据源调研结论：国服 poecurrency.top 与 poe.ninja 均为小时级快照，国际服 poe2scout 的 currency worker
源码也是 `SnapshotIntervalSeconds = 60*60`（整点后约 5 分钟发布）。据此定下的调度规则：

- **扫描 ≠ 刷新**：全局时钟每 60 秒扫描一次（`TICK_INTERVAL`），只检查各方案是否到期；
  只有到期方案才执行刷新（拉行情 → 重新生成 `.filter` → 覆盖写回游戏目录）。
- **扫描心跳**：未暂停时，每轮扫描按区服+赛季推一帧心跳状态（`scanning=false`、最新 `lastScanAt/nextScanAt`），
  驱动界面上的"下次扫描"倒计时与雷达动画；到期方案再额外推"刷新中"和"完成"两帧。暂停的区服不推心跳。
- **全局统一间隔（默认 60 分钟）**：刷新间隔是全局设置，库级 `intervalMinutes` 对所有方案生效
  （1–1440 分钟），方案本身不单独持有刷新间隔；历史数据里的 `refreshMinutes` 一律忽略。
  已安装的方案始终自动刷新，没有单方案开关，只能按区服整体暂停。
- **倒计时基准 = 最近一次行情获取**：进入行情页/手动刷新获取的新行情也计入倒计时基准；
  详情/库行展示的「文件更新」显示过滤器文件最近一次写入游戏目录的时间；下次刷新按
  「最新行情获取时间 + 全局间隔」排期（取文件写入、行情获取、失败重试三者最新）。
- **行情级最小拉取间隔 45 分钟**：同一轮扫描内，同一区服+赛季的到期方案共用一个请求
  （`quotes` Map 按 scope 去重）；若该 scope 最近 45 分钟内已有快照（`QUOTE_MIN_REFRESH_MS`），
  即使方案间隔更短也直接复用缓存重新生成过滤器，不再打接口。跨轮次的飞行中请求由
  `CurrencyMarketService.pending` 进一步合并。
- **失败快速重试**：刷新失败后前两次按 2 / 5 分钟快速重试（`QUICK_RETRY_DELAYS_MINUTES`），
  第三次起回落到方案/库级正常间隔；成功（含手动安装/刷新成功）即清零连续失败计数。
  `nextRefreshAt` 与到期判断共用同一延迟函数，UI 倒计时与实际触发一致。
- 手动刷新、预览、安装仍要求新鲜报价（`cacheStatus === 'fresh'`），只有自动刷新路径允许复用
  45 分钟窗口内的快照（`requireQuote(allowRecentQuote)`）。
- 保存已安装的方案会立即用**当前行情缓存**重新生成并写回游戏目录（保存本身不拉取行情）；
  价格方案行情缓存超过 45 分钟时只保存数据、不写文件，并提示先刷新行情；未安装的方案只保存数据。

## 11. 新建方案引导（本轮补充）

- 编辑器顶部增加可收起的 4 步使用引导，仅在方案尚未安装时显示；新建方案默认展开，打开已保存但未安装的方案时默认收起。
- 4 个步骤分别是：选择基础过滤器（必选，推荐 NeverSink）、检查规则与特效（默认价格档已预置，可直接使用）、保存方案、安装到游戏。
- 步骤状态由真实数据驱动：底滤路径、草稿是否保存/有未保存修改、`installedPath` 是否存在；按钮只呈现当前可执行动作，避免把安装、保存等操作堆在同一处。
- 安装按钮要求方案已保存且当前没有未保存修改；价格方案还要求行情缓存新鲜，过期时提示先在行情页刷新。
- 安装成功提示与引导底部都会明确说明：安装只负责写入文件，仍需在游戏内的过滤器设置中选中一次同名过滤器；此后行情变化由自动刷新重新生成文件。

## 12. NeverSink 列表与下载可靠性（本轮补充）

- **列表不再抓仓库 HTML**：旧实现依赖 GitHub release 资产；当前 release 没有 `.filter` 附件时再抓仓库主页 HTML，
  在网络被重置的环境下会长时间挂起。现在只请求两个结构化来源：
  - GitHub Contents API：读取仓库默认分支根目录的 `.filter` 文件，并从 latest release 补充版本号；
  - jsDelivr flat API：读取同一仓库的根目录文件清单。
  两个来源并行，另有代理候选；整体最多等待 8 秒，不会无限阻塞。
- **兜底顺序**：6 小时内的上次成功列表缓存 → 过期缓存 → 内置 7 档列表。缓存只保存 GitHub / jsDelivr 的成功结果，
  不把内置备用列表覆盖进缓存；用户可在下载弹窗点「刷新列表」强制重新检查。
- **下载不再单点依赖 raw.githubusercontent.com**：同一个文件会并行尝试 GitHub raw、jsDelivr 与 `gh-proxy.com` /
  `github.boki.moe` 镜像，取最先返回且内容有效的文件。返回内容必须以过滤器指令（`Show` / `Hide` / `#`）开头，
  防止代理的 HTML 错误页被当成 `.filter` 保存。
- **UI 立即可用**：打开 NeverSink 弹窗先显示内置 7 档，在线列表返回后再替换；下载按钮无需等待列表请求。
  弹窗标示当前来源（GitHub / jsDelivr / 缓存 / 内置备用）并显示刷新入口。缓存或内置备用时给出非阻塞提示，
  说明仍可下载；全部镜像失败时明确建议改用本地 `.filter` 文件。

## 13. 规则可理解性（本轮补充）

- 规则区顶部常驻一张「规则决定显示什么、怎么显示」说明卡：一条规则就是“如果条件命中，就显示/隐藏并套用特效”，
  并列出示意流程「匹配条件 → 从上到下首个命中 → 显示/隐藏 + 特效」，不再只把说明藏在帮助弹窗里。
- 规则编辑器在名称栏下方增加「这条规则会做什么」摘要，按当前真实配置生成自然语言句子：
  - 物品条件显示为“属于已选的 N 项物品”；
  - 价格条件显示为“单件价格 ≥/＜ 对应货币”；
  - 掉落条件和稀有度按当前启用值一起用“且”连接；
  - 最后明确动作是显示还是隐藏、是否套用下方特效，并提示靠上的规则优先。
  规则停用或没有启用任何条件时，摘要直接说明它不会命中/不会写入，而不是留空。
- 左侧规则行的摘要统一以动作开头（显示 / 隐藏 / 已停用），货币单位与稀有度按界面语言显示中文，让用户不进入编辑器也能看懂每条规则的目的。
- 帮助入口改为带文字的「规则说明」按钮，弹窗用具体例子解释条件、首个命中、价格档静态生成和隐藏规则的安全兜底；
  新建方案引导的规则步骤也改为“条件命中 → 显示/隐藏 + 特效”的直白表述。

## 14. 模块价值说明（本轮补充）

- 方案库首屏增加常驻的「为什么需要实时过滤器」说明区，先讲清核心问题：普通过滤器是静态物品名单，
  游戏本身读不到行情，因此价格变化后不会自动调整显示与特效。
- 用一个三步流程说明模块做了什么：获取最新行情 → 套用价格档与显示规则 → 重新生成 `.filter` 并写回游戏。
  文案明确「安装一次后自动更新，不用每次手动改文件」，让新用户先理解价值，再进入新建方案或规则编辑。
- 原方案库下方单行自动刷新提示由该说明区取代，避免同一信息重复出现；窄窗口下三步流程改为纵向排列。

## 15. 指引与操作面的视觉分层

- 实时过滤器内统一采用纯中性石墨灰黑分层：中性灰表示说明、引导和自动生成的解释；稍有提亮的石墨表面与中性灰描边表示可操作控件、表单和主操作按钮。
- 新建方案 4 步引导、方案库价值说明、规则教学卡和「这条规则会做什么」摘要改为中性石墨信息面，并用中性灰左边线区分；
  规则列表、输入框、开关、下拉框和保存/安装等操作使用同一套近纯黑石墨阶梯，成功、警告和错误继续保留语义色。
- 引导内的次要按钮使用中性灰描边，主操作按钮使用更亮的中性灰描边与石墨渐变，确保用户先读说明、再执行主操作。
