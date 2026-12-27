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
| 方案库首屏三步价值说明 | available（Electron） | available：NSH 方案库内容区顶部共用文案，宽窗横排、窄窗纵排 |
| 新建方案首屏四步引导 | available（Electron） | available：NSH 新建草稿默认展开，宽窗四列、窄窗两列，使用现有底滤选择和保存确认 |
| 已保存、未安装方案的四步引导 | available（Electron） | available：NSH 本地方案首次打开时默认收起，沿用保存确认和已保存版本的安装预览 |
| 方案库按赛季分组 + 折叠 + 计数 | missing | available：按 `leagueId` 分组 |
| 方案库行：安装状态 / 文件更新 / 刷新摘要 | partial（只有下拉） | available：NSH 行内显示安装状态、文件时间、刷新倒计时和本方案刷新结果 |
| 行内编辑 / 安装 / 卸载 | partial | available：Electron 和 NSH 均可从方案库行进入；NSH 安装先预览，卸载按已备案的路径显式确认 |
| 方案行更多菜单 | available（Electron） | available：NSH 本地方案行支持重命名、复制、分享码、下载 ZIP、已安装方案重新生成和删除；Electron 来源方案保留分享码、ZIP 和托管副本重新生成入口 |
| 重命名 / 复制 / 删除 | available（Electron 删除时可选同时删除文件） | available：NSH 本地方案支持重命名、复制和确认删除；删除方案保留托管文件及安装记录，卸载单独确认 |
| 分享码导出 / 导入 | missing | available：`POE2F` 前缀 + deflate + base64（SuperPoE2 自有格式，不与参考项目互通） |
| 下载 ZIP（生成文件打包） | missing | available：渲染进程用 pako 生成标准 ZIP（Store+Deflate+CRC32） |
| 刷新设置（间隔 + 暂停） | partial（只按计划） | available：库级间隔 + 按区服暂停 |
| 过滤器目录设置（浏览 / 保存 / 恢复默认） | missing | available：`set-filter-directory` 操作 |
| 赛季模块（行情徽标、原始赛季） | partial | removed：与行情页顶部的赛季选择、报价状态重复，编辑器内不再保留独立模块 |
| 基础过滤器：扫描游戏目录 | missing | available：`scan-base-filters` 扫描 `.filter` |
| 基础过滤器：隐藏订阅 | missing | available（扫描结果里过滤订阅目录之外的文件；订阅目录本身不识别） |
| 基础过滤器：NeverSink 下载（版本分组） | missing | available：GitHub Contents API / jsDelivr 并行读取根目录 7 档；下载并行尝试直连、CDN 与镜像；不提供 zipball 全量 / 历史版本分组 |
| 基础过滤器：清除 | available（Electron） | available：NSH 可确认清除本地方案保存的底滤，或在新建草稿中取消已选底滤 |
| 跳过物品 chip + 编辑名单 | partial | available |
| 规则列表拖拽排序 + 键盘可达 | partial（只有上下按钮） | available：HTML5 原生拖拽 + 上下移动按钮 + ↑／↓ 切换规则 |
| 规则编辑区顶部三步引导 | available（Electron） | available：NSH 已保存方案和新建草稿共用引导及文案，窄窗可换行 |
| 规则列表摘要与所选规则用途 | available（Electron） | available：NSH 与 Electron 共用说明，随当前草稿同步变更；原生规则行的完整摘要可由辅助功能读取 |
| 「规则说明」帮助入口 | available（Electron） | available：NSH 在已保存方案和新建草稿共用帮助文案，支持关闭按钮、Esc 和点击遮罩 |
| 规则编辑器三块条件 + 锁定逻辑 + 反转提示 | partial | available |
| 价格区间单位换算提示 | missing | available：剥离石端点显示「按当前行情折算」，反转检测按崇高石跨单位比较 |
| 完整特效预设画廊（读基础过滤器样式） | missing | available：`filterPlanBaseline.inspectBaseline` 解析 `.filter` 文本，检查器弹层展示去重预设，选中即复制为规则固定特效；自定义规则与底滤变化解耦 |
| 光柱 / 小地图原始文本编辑 | partial（枚举下拉） | available：保持结构化下拉（生成文本等价，交互形式见差异说明） |
| 字体 RGB + 色块 | partial | available：颜色输入 + 色块 + 透明度 |
| 音效试听（内置 / 基础 / 自定义上传） | missing | available：内置音效使用打包的 `public/sounds/alert-sound-N.ogg` 试听；自定义上传用对象 URL 即时试听；基础过滤器自定义音效仍不可用（引擎不支持复制依赖文件） |
| 实时掉落预览（LootScene） | partial（示例标签） | available：光晕 + 渐变光柱 + 脉冲动画 + SVG 小地图图标 + 掉落标签 + 特效摘要 |
| 预览对话框 Tab 化 + 语法着色 | partial（纯文本 pre） | available：内容 / 规则与安全 / 模板与行情三 Tab + 着色 |
| 新建草稿预览及复制正文 | available（Electron） | available：选择底滤和赛季后可直接生成预览，或用 `Ctrl+Enter`；安全检查通过时可跨页签复制完整正文 |
| 命令面板 Ctrl+K | missing | available：在方案库和编辑器搜索、执行当前上下文的命令，Esc 关闭 |
| 检查器可拖宽 + Ctrl+\ | missing | available：NSH 阶段 5 支持拖宽、键盘调宽、显隐和窄窗抽屉 |
| 方案详情：文件更新 / 下次自动刷新 | available（Electron） | available：NSH 显示所选方案的磁盘时间和预计刷新时间 |
| 编辑器 Ctrl+S / Ctrl+Enter | available（Electron，文本控件获焦时交还输入） | available：NSH 显式确认保存；按当前草稿只读生成预览 |
| 状态栏（方案数 / 已安装数 / 刷新状态 / 编辑行情与快捷键） | missing | available：NSH 方案库显示本区统计与下次自动刷新，编辑器显示行情和适用的快捷键 |

NSH 阶段 5 规则列表使用原生拖动手柄和边沿滚动。拖放与 Electron 一致，交换源和目标规则；上下移动按钮沿用相邻交换。见 [Windows 规则排序及预览对照](evidence/windows-live-filter-rule-order-2026-12-08.json)。

NSH 规则列表获得焦点后，↑／↓ 选择相邻规则并滚动显示选中行，到达首尾时停住。两端切换只改变选中规则，文本框保留各自的光标操作。见 [Windows 规则键盘导航对照](evidence/windows-live-filter-rule-keyboard-2026-12-08.json)。

NSH 实时过滤器可以用 Ctrl+K 或「命令面板」打开原生搜索，Esc 关闭。两端共用搜索口径，按命令名、方案名、赛季、规则名和启用／隐藏状态筛选。NSH 命令调用现有的方案与草稿操作。见 [Windows 命令面板对照](evidence/windows-live-filter-command-palette-2026-12-08.json)。

方案库中的「刷新行情」采用选中方案的区服和赛季，只写该范围的 NSH 报价缓存。已生成预览保留原报价和正文；再次生成时，读取 NSH 与 Electron 两份缓存中同区同赛季最新的一份新鲜报价。见 [Windows 手动刷新行情对照](evidence/windows-live-filter-manual-quotes-2026-12-08.json)。

NSH 检查器沿用当前 Electron `InspectorDock` 的默认宽度 330 和 280–460 逻辑像素范围；手柄获焦后，←／→ 以 16 为步长调宽。Windows 实时过滤器页按 `Ctrl+\` 或点工具栏按钮显隐，恢复上一次宽度。窄窗使用右侧浮层抽屉，保持主编辑区布局。当前 Electron 可调宽，尚无显隐快捷键和窄窗抽屉。见 [Windows 检查器对照](evidence/windows-live-filter-inspector-2026-12-08.json)。

NSH 编辑器的 `Ctrl+S` 按来源打开更新、另存或新建确认；确认后只写 NSH 方案库。`Ctrl+Enter` 使用当前内存草稿、底滤和同区同季的新鲜缓存生成预览。两端都把文本控件获焦时的按键交还给输入控件。见 [Windows 保存与预览快捷键验收](evidence/windows-live-filter-editor-shortcuts-2026-12-08.json)。

状态栏在方案库显示当前区服全部赛季的方案总数、刷新间隔及暂停或扫描状态。搜索和分组折叠不改变总数。编辑时显示当前草稿区服与赛季的可用报价时间，并提示当前适用的规则切换、保存和预览快捷键。报价状态和价格折算共用缓存；缓存到期时重读，若无新鲜报价则显示「暂无可用行情」。见 [Windows 状态栏对照](evidence/windows-live-filter-status-bar-2026-12-08.json)。

方案库的「已安装」统计当前区服库中有 NSH 安装记录的方案；同一方案装到多个目录仍计一次。旧版无方案身份的静态安装仍在安装管理中。下次刷新显示 NSH 已安装价格方案的最早预计时间，和扫描倒计时分开。估算沿用实际刷新调度：已到应用间隔的方案可复用仍可用的新报价；主动取价受 45 分钟下限及失败重试限制。暂停、没有价格方案或已到预计时间等候扫描时，隐藏刷新倒计时。见 [Windows 已安装数与自动刷新时间对照](evidence/windows-live-filter-install-status-2026-12-08.json)。

方案详情的「文件更新」取所选方案已验证安装文件中最新的磁盘修改时间。应用新报价而正文不变时，文件更新时间也不变。同一方案安装多份时，「下次刷新」显示最早的预计刷新时间，尚未到期时同时显示倒计时；暂停本区、未安装或静态安装显示「未排期」。没有可验证的安装文件时显示「尚未更新」。见 [Windows 方案详情时间对照](evidence/windows-live-filter-plan-times-2026-12-08.json)。

方案库行与详情共用文件时间和预计刷新时间。已安装行显示文件时间和距今时长，并按本方案显示倒计时、刷新中、失败或已暂停状态；失败原因可悬停查看。未安装行只显示安装状态，静态安装显示文件时间。刷新中和失败提示按安装记录归到对应方案，和其他区服、赛季及同名方案隔离。见 [Windows 方案库行对照](evidence/windows-live-filter-plan-rows-2026-12-08.json)。

方案库的行内「编辑」直接打开该行的规则草稿；点击方案名称只选中方案。行内入口和命令面板共用已有方案的编辑流程，保留区服、赛季及来源。返回库后重开同一方案可继续内存草稿；保存仍须显式确认。见 [Windows 方案库行内编辑对照](evidence/windows-live-filter-row-edit-2026-12-08.json)。

未安装方案的行内「安装」生成该行已保存方案的预览。价格方案使用该区服和赛季的新鲜缓存；审阅后选择游戏过滤器目录，并确认方案、区服、赛季和目标路径。取消选目录或取消确认均不写入文件和安装记录；安装后该行收起入口。见 [Windows 方案库行内安装对照](evidence/windows-live-filter-row-install-2026-12-08.json)。

已安装方案的行内「卸载」沿用 NSH 的文件确认，显示方案、区服、赛季和完整路径。同一方案装到多个目录时，先选择一份副本；每次确认只卸载该路径的托管安装，其余副本仍显示已安装。取消保留文件和记录；确认时文件身份或内容不符则保留原文件。见 [Windows 方案库行内卸载对照](evidence/windows-live-filter-row-uninstall-2026-12-08.json)。

NSH 本地方案行的「更多操作 → 重命名」直接打开该行方案的确认，显示原名称、区服和赛季。打开菜单、取消重命名和改名其他行均保留当前选择和草稿；保存只改变目标方案名称。已安装文件保留原路径。见 [Windows 方案库行内重命名对照](evidence/windows-live-filter-row-rename-2026-12-08.json)。

NSH 本地方案行的「更多操作 → 复制」按该行的区服和赛季，为已保存的规则、排除项和底滤创建带新 ID 的副本。当前选择、内存草稿和已有安装均保留，副本显示为未安装。见 [Windows 方案库行内复制对照](evidence/windows-live-filter-row-copy-2026-12-08.json)。

方案行的「更多操作 → 分享码」从该行所属区服和赛季读取已保存方案，复制 `POE2F` 码。NSH 本地方案和 Electron 来源方案均支持；名称、规则、排除项和独立模式随分享码导出，当前选择和草稿保留。见 [Windows 方案库行内分享码对照](evidence/windows-live-filter-row-share-2026-12-08.json)。

方案行的「更多操作 → 下载 ZIP」按该行已保存的规则和底滤生成归档，价格规则使用该区服和赛季的新鲜缓存。NSH 本地方案和 Electron 来源方案均支持；取消系统保存窗口不生成文件，当前选择和草稿保留。见 [Windows 方案库行内下载 ZIP 对照](evidence/windows-live-filter-row-zip-2026-12-08.json)。

已安装方案行的「更多操作 → 重新生成」按该行的区服、赛季和已保存内容生成预览。同一方案有多个托管副本时先选一份；预览确认区显示方案、区服、赛季和完整路径。取消、预览失效或文件被外部修改时保留磁盘状态；确认只更新所选过滤器及其安装记录。正文相同则保留文件修改时间。见 [Windows 方案库行内重新生成对照](evidence/windows-live-filter-row-regenerate-2026-12-08.json)。

NSH 本地方案行的「更多操作 → 删除」直接打开该行的删除确认，显示方案名、区服和赛季。取消或目标已变化时无应用写入；确认只删除该行方案，托管文件和安装记录仍可在「管理已安装过滤器」中操作。删除其他行时保留当前选择、草稿和预览。Electron 对照使用原菜单并保留生成文件。见 [Windows 方案库行内删除对照](evidence/windows-live-filter-row-delete-2026-12-08.json)。

「展开／收起基础过滤器」与标题按钮共用展开状态。收起时仍显示当前底滤和跳过物品数量，并保留规则草稿。已有方案和新建草稿都支持这两种状态。见 [Windows 底滤区展开／收起对照](evidence/windows-live-filter-base-disclosure-2026-12-08.json)。

「清除基础过滤器」按所选方案操作。NSH 已保存方案需确认名称、区服与赛季，确认后只移除保存的底滤，保留规则和跳过名单。旧预览失效，选择新底滤后可再预览；已有安装保留。新建草稿的清除只影响本次选择。见 [Windows 双区清除底滤验收](evidence/windows-live-filter-base-clear-2026-12-09.json)。

NSH 物品与价格条件的开关沿用 Electron 的互锁判定：物品条件需要选中项，价格条件需要至少一个端点（包括 `0`）；唯一已配置且启用的条件锁定。填写另一条件仍需启用它才能解除锁定。见 [Windows 条件互锁对照](evidence/windows-live-filter-condition-locks-2026-12-08.json)。

NSH 与 Electron 共用价格区间比较及剥离石折算显示。同单位直接比较，跨单位按同区服、同赛季的缓存汇率折为崇高石；缺少任一汇率时不判定跨单位反转，非零剥离石端点仅在有汇率时显示近似值。见 [Windows 价格区间对照](evidence/windows-live-filter-price-range-2026-12-08.json)。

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

NSH 的「为当前规则选择物品」命令与规则编辑器按钮打开同一个选择器。分类默认展开，卡片使用与 Electron 共用的等级、分组和原文标签。原生列表按需渲染，选中后点「应用选择」更新规则草稿，取消则保留之前的选项。

选入物品保留当前物品条件开关。新增规则的物品条件默认关闭，需显式启用才按所选物品匹配。选择器内清空全部物品会关闭条件，在同一次选择中重新勾选也保持关闭。编辑器展示前 8 个已选标签，逐个移除标签保留原开关，移除最后一个后没有有效物品条件。打开选择器后未改动就直接应用，仍保留默认规则跟随目录更新的设置。

- `ItemPickerDialog` 重写为与参考项目一致的两栏布局：左侧目录树（全部分类 → 分组 → 子分组，
  每行带展开箭头、批量复选（全选 / 部分选 / 未选）、已选/总数），右侧为搜索框 +「已选」过滤 + 本类批量
  「全选本类 / 取消所选」+ 双列物品卡片（图标缩略图、本地化名、分组/子分组与英文名备注、选中态图标）。
- 分组名按 `ITEM_CATEGORY_LABELS` 翻译；子分组名走数据内的本地化标签。
- 样式：`.fl-picker` 固定两栏（720px 以下才塌成单列），目录树与物品列表各自独立滚动；条目上限从 400 提高到 800。
- NSH 阶段 5 规则物品选择沿用同一目录树和批量更新逻辑。原生目录支持全部分类、分组和子分组复选，按目录增删选中项；「只看已选物品」可与全目录搜索叠加。选中项进入当前规则草稿，取消草稿不写入方案。见 [Windows 原生窗口与 Electron 组件对照](evidence/windows-live-filter-item-selection-2026-12-08.json)。
- NSH「编辑跳过物品」在已有方案或新建草稿使用底滤时开放。这里的批量勾选更新方案草稿的跳过名单，并沿用共享编译器让名单中的物品匹配底滤。见 [Windows 跳过名单与底滤对照](evidence/windows-live-filter-skipped-items-2026-12-08.json)。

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

NSH 阶段 5 的新建草稿在首屏默认展开四步引导，可随时收起。第一步进入现有 NeverSink 或游戏目录底滤选择，选中后显示文件名和就绪状态；「查看规则」滚动到当前草稿规则。填写方案名、赛季并选择底滤后，引导里的保存入口使用现有确认。第四步提示保存后从方案库安装，审阅预览和目标路径，安装后再到游戏内选中同名过滤器。宽窗四列、窄窗两列；见[Windows 真窗口、文案对照、宽窄窗截图与复跑命令](evidence/windows-live-filter-new-plan-guide-2026-12-09.json)。

NSH 已保存、未安装的本地方案共用四步引导，首次打开默认收起，同一草稿切换规则与跳过名单时保留展开状态。修改规则、跳过名单或临时更换底滤后，安装入口禁用，「保存修改」沿用原确认。还原修改后可进入已保存版本的预览，选目录并确认后才写文件。独立方案无需底滤，静态方案无需行情；价格方案须使用同区服、同赛季的新鲜报价，可在引导中刷新。若报价在最终确认前过期，安装仍会被拒绝。已安装方案隐藏引导。见[Windows 真窗口、文件指纹及复跑命令](evidence/windows-live-filter-saved-plan-guide-2026-12-09.json)。

引导内的「刷新行情」已在 Windows 真窗口用两区同名赛季的回环行情验收。每次点击仅更新当前方案的区服与赛季；报价成功后，引导保留展开并启用安装入口。由此生成的预览使用已保存规则、底滤和新报价时间；仍需另行选择目标目录及确认。两区的其他赛季缓存未改写，引导继续禁用安装。见[回环请求、预览正文、文件指纹及复跑命令](evidence/windows-live-filter-guide-refresh-2026-12-09.json)。

引导内的「保存修改」已在 Windows 真窗口验收：确认前不写文件，确认后只更新目标方案的规则字段。退出进程并冷启动后，编辑器和引导打开的安装预览均读到新规则；保存底滤和其他规则保持原样。见[方案文件差异、冷启动预览正文及复跑命令](evidence/windows-live-filter-guide-save-2026-12-09.json)。

引导安装已从同一已保存方案的冷启动预览验收。选定目录后，确认面板显示目标方案、区服、赛季和完整路径；显式确认后才写出 `.filter` 和安装记录。去掉托管标记后，文件正文与保存后的预览逐字节一致。再次冷启动可从管理入口读回同一路径，规则编辑器隐藏该已安装方案的引导；另一赛季和另一服的同名方案仍显示引导。见[安装文件、记录、窗口截图及复跑命令](evidence/windows-live-filter-guide-install-2026-12-09.json)。

新建草稿选择底滤并填写赛季后，可直接点「生成过滤器预览」；无需命名或保存。复制按钮始终对应本次生成的完整正文，切换页签或自动换行不影响内容。重新生成会清除上一次的复制提示，有安全问题时保持禁用。见[Windows 新建草稿预览验收](evidence/windows-live-filter-new-plan-preview-2026-12-09.json)。

保留同一批引导源码的 [Apple Silicon arm64 无窗口构建与过滤器回归](evidence/macos-live-filter-guide-headless-ci-2026-12-09.json)和 [AppKit 隔离复跑预检](evidence/macos-live-filter-guide-appkit-preflight-2026-12-09.json)。按[迁移计划的当前验收范围](nsh-migration-plan.md#apple-silicon-平台补齐)，跳过后续 Apple Silicon 验证；AppKit 真窗口及实际数据源刷新未执行。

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

NSH 阶段 5 的已保存方案和新建草稿都在规则工具栏上方展示三步引导：「匹配物品、价格和掉落条件 → 从上到下，首个命中生效 → 显示或隐藏，再套用特效」。切换规则和条件页、滚动规则详情时引导仍在上方；空草稿也可看到。步骤在窄窗换行，高度不足时整段规则区可滚动到名称和选项卡。见[Windows 真窗口、Electron 文案和复跑证据](evidence/windows-live-filter-rules-primer-2026-12-09.json)。

NSH 阶段 5 已补规则行摘要和「这条规则会做什么」。已保存方案和新建草稿共用原生规则编辑器：行摘要先显示显示／隐藏／已停用，完整说明列出已启用条件及首条命中顺序。空条件、停用规则、掉落或稀有度缺少已选物品时有各自提示。Windows 英文与简中真窗口已核对，见[规则摘要对照](evidence/windows-live-filter-rule-description-2026-12-09.json)。

原生规则编辑器也已接入「规则说明」。弹窗沿用 Electron 关于条件组合、首条命中、价格档静态生成和隐藏高价物品安全兜底的文案，并提示 NSH 保存方案后须另行安装。关闭按钮、Esc 或点击遮罩都会回到原草稿；打开帮助期间暂停编辑器快捷键，关闭后焦点返回入口。英、简中、繁中文案和关闭行为已在 Windows 真窗口核对，见[规则帮助对照与复跑入口](evidence/windows-live-filter-rules-help-2026-12-09.json)。

## 14. 模块价值说明（本轮补充）

- 方案库首屏增加常驻的「为什么需要实时过滤器」说明区，先讲清核心问题：普通过滤器是静态物品名单，
  游戏本身读不到行情，因此价格变化后不会自动调整显示与特效。
- 用一个三步流程说明模块做了什么：获取最新行情 → 套用价格档与显示规则 → 重新生成 `.filter` 并写回游戏。
  文案明确「安装一次后自动更新，不用每次手动改文件」，让新用户先理解价值，再进入新建方案或规则编辑。
- 原方案库下方单行自动刷新提示由该说明区取代，避免同一信息重复出现；窄窗口下三步流程改为纵向排列。

NSH 阶段 5 已在方案库内容区顶部接入该说明，无方案时也可看到。三步在宽窗横向并列、在窄窗或较高界面缩放下纵向排列，窗口较矮时仍可滚动到方案操作。共用文案说明行情和静态 `.filter` 的关系；NSH 另外注明自动刷新适用于已安装、使用价格档且本区启用了自动刷新的方案。当前刷新间隔和暂停状态继续由状态栏显示。见[Windows 宽窄窗截图、Electron 对照及复跑命令](evidence/windows-live-filter-library-purpose-2026-12-09.json)。

## 15. 指引与操作面的视觉分层

- 实时过滤器内统一采用纯中性石墨灰黑分层：中性灰表示说明、引导和自动生成的解释；稍有提亮的石墨表面与中性灰描边表示可操作控件、表单和主操作按钮。
- 新建方案 4 步引导、方案库价值说明、规则教学卡和「这条规则会做什么」摘要改为中性石墨信息面，并用中性灰左边线区分；
  规则列表、输入框、开关、下拉框和保存/安装等操作使用同一套近纯黑石墨阶梯，成功、警告和错误继续保留语义色。
- 引导内的次要按钮使用中性灰描边，主操作按钮使用更亮的中性灰描边与石墨渐变，确保用户先读说明、再执行主操作。
