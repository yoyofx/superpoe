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
| 基础过滤器：NeverSink 下载（版本分组） | missing | partial：GitHub 最新 release 资产列表 + 单项下载；不支持 zipball 全量 / 历史版本分组 |
| 跳过物品 chip + 编辑名单 | partial | available |
| 规则列表拖拽排序 + 键盘可达 | partial（只有上下按钮） | available：HTML5 原生拖拽 + 上下按钮 |
| 规则编辑器三块条件 + 锁定逻辑 + 反转提示 | partial | available |
| 价格区间单位换算提示 | missing | available：剥离石端点显示「按当前行情折算」，反转检测按崇高石跨单位比较 |
| 完整特效预设画廊（读基础过滤器样式） | missing | available：`filterPlanBaseline.inspectBaseline` 解析 `.filter` 文本，检查器弹层展示去重预设，选中即套用当前特效；绑定来源物品为可选（跟随底滤更新） |
| 光柱 / 小地图原始文本编辑 | partial（枚举下拉） | available：保持结构化下拉（生成文本等价，交互形式见差异说明） |
| 字体 RGB + 色块 | partial | available：颜色输入 + 色块 + 透明度 |
| 音效试听（内置 / 基础 / 自定义上传） | missing | available：内置音效使用打包的 `public/sounds/alert-sound-N.ogg` 试听；自定义上传用对象 URL 即时试听；基础过滤器自定义音效仍不可用（引擎不支持复制依赖文件） |
| 实时掉落预览（LootScene） | partial（示例标签） | available：光晕 + 渐变光柱 + 脉冲动画 + SVG 小地图图标 + 掉落标签 + 特效摘要 |
| 预览对话框 Tab 化 + 语法着色 | partial（纯文本 pre） | available：内容 / 规则与安全 / 模板与行情三 Tab + 着色 |
| 命令面板 Ctrl+K | missing | available |
| 检查器可拖宽 + Ctrl+\ | missing | available |
| 状态栏（方案数 / 行情状态 / 快捷键提示） | missing | available |

## 4. 数据与后端改造（不变更 PoB 上游 Lua）

- `src/types/liveFilter.ts`：`library` 扩展为跨赛季方案清单（含 `leagueId / installed / ruleCount / needsPrices / base`），新增 `filterDirectory`。
- `liveFilterService.ts` 新操作：`set-base`、`peek-plan`、`set-settings`（库级间隔）、`scan-base-filters`、`set-filter-directory`、`clear-filter-directory`；`profiles.json` 增加可选 `filterDirectory / intervalMinutes`（向前兼容）。
- `electron/main.ts`：`pick-filter-directory`（目录对话框）、`neversink-list` / `neversink-download`（`net.fetch` 下载到 `userData/live-filter/downloads` 后 `set-base`）。
- `electron/preload.ts` + `src/electron.d.ts`：暴露上述方法。

## 5. 渲染层新文件（全部在 SuperPoE2 内重写，不复制参考代码）

- `src/engine/filterShareCode.ts` / `filterZip.ts`（+ vitest）。
- `src/components/market/currency/filter/`：`store.ts`、`Shell.tsx`、`manager/`、`editor/`、`shared/`。
- CSS：在 `src/index.css` 追加 `fl-*` 样式（黑金主题，复用项目配色），覆盖顶栏 / 检查器 / 方案库 / 规则编辑 / 掉落预览 / 弹层 / 命令面板。
- `CurrencyMarketPage.tsx`：把过滤器 tab 换成新 Shell，传入 `onSelectLeague / onRefreshQuotes`。

## 6. 验收

- `npx vitest run src/engine/filterPlanBaseline.test.ts src/engine/filterShareCode.test.ts src/engine/filterZip.test.ts src/engine/liveFilter.test.ts src/engine/filterPlan.test.ts`
- `npx tsc -b`、`npx tsc -p tsconfig.electron.json`。
- Electron 手工验收：方案库分组与操作、编辑器三模块、拖拽排序、物品选择器、预览三 Tab、分享码往返、ZIP 下载、游戏目录扫描、NeverSink 下载、过滤器目录设置、Ctrl+K / Ctrl+\ / Ctrl+S / Ctrl+Enter、↑↓ 切换规则、特效预设画廊与来源物品绑定、音效试听、实时掉落预览动画。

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
  特效通过 `inheritFrom` 跟随对应货币在基础过滤器里的样式（不再写死旧特效）。
- `baselineStyle` 放宽为「base 缺失时按物品名匹配」，并把无 class/rarity 的交易所物品视为可堆叠通货，
  使 `Currency:exalted` 等来源物品在编译路径也能真正继承底滤样式。
- `liveFilterService`：新装默认方案与「新建方案」都使用新版默认规则；启动时识别未被改动过的旧版默认方案
  （`tier-*` + 英文名 + 空物品选择 + 写死特效）并自动升级为新版，已编辑过的方案不受影响。

## 9. 目录统一与物品选择器对齐（本轮补充）

### 数据口径：目录唯一来源为 Xiletrade

- 方案目录不再与参考项目 `item-catalog.json` 融合或打补丁，完全以 `public/data/xiletrade/*/CurrencyTwo.json` 为准：
  白名单从 6 组扩到 11 组（Currency / Fragments / Verisium / Runes / Expedition / Vaal / Delirium / Breach / Ritual / Abyss / Essences），
  未切割宝石仍由逐级展开逻辑生成；Waystones、LineageSupportGems 不属于通货过滤器，不纳入。
- 目录条目从 455 条增至 619 条（去 sep），跨组同名重复为 0，现有 BaseType 唯一性检查不会误删条目。
- 与参考项目目录的集合差异（多 109 条、少 28 条）由 Xiletrade 上游版本决定，随 manifest 更新演进，不做补丁融合。
  少掉的 28 条多为官方交易站不收录的掉落物（Gold、钥匙、Alchemy Shard、部分灵魂核心/Idol、Flux Level 1 等），
  不影响「按价格分档」场景；若要为这类物品单独做显示规则，需要另定数据来源，不在本方案内。

### 目录字段扩展

- `LiveFilterItem` 新增 `subgroup / localSubgroup / icon`：
  - `subgroup`：交易站列表里的 sep 行标签（如 Soul Cores / Catalysts / Liquid Emotions），作为二级目录；
    空文本 sep 不开启新分组。
  - `localSubgroup`：按界面语言文件中相同位置的 sep 行对齐翻译；缺失时 UI 回退英文标签。
  - `icon`：交易站物品图标路径（相对 pathofexile.com），用于物品卡片缩略图，加载失败回退占位图标。
- 括号条目（Thaumaturgic Flux (Level 2–20)）不再被丢弃：参考项目客户端数据证实这些名字就是真实 BaseType，
  编译时原样输出 `BaseType == "Thaumaturgic Flux (Level N)"`。

### 物品选择器 UI

- `ItemPickerDialog` 重写为与参考项目一致的两栏布局：左侧目录树（全部分类 → 分组 → 子分组，
  每行带展开箭头、批量复选（全选 / 部分选 / 未选）、已选/总数），右侧为搜索框 +「已选」过滤 + 本类批量
  「全选本类 / 取消所选」+ 双列物品卡片（图标缩略图、本地化名、分组/子分组与英文名备注、选中态图标）。
- 分组名按 `CATEGORY_LABELS` 三语翻译；子分组名走数据内的本地化标签。
- 特效来源物品仍是单选：点击卡片即选中并关闭，目录树不显示复选。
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
