# SuperPoE2 当前任务看板

> 状态：项目当前基线为 SuperPoE2 `0.7.1`，主流程覆盖 Electron 桌面试算与交易工作台、游戏浮层、竞速统计、实时过滤器和双通道自动更新。
> 当前重点：准备 PoE2 `1.0` 上游与内存结构适配，继续补齐 PoB/LuaJIT parity、装备/技能编辑、地图雷达数据和真实环境验收。
> 最后更新：2026-12-19

---

## 当前状态

装备兼容规则的独立维护清单：[`pob-item-compatibility.md`](./pob-item-compatibility.md)。当前只维护已确认的 7 条 WeGame 输入差异，不因单个新样本临时扩展规则。

PoE2 `1.0` 更新的上游项目、外部服务、资源许可证和维护顺序统一登记在 [`game-update-1.0-upstream-reference.md`](./game-update-1.0-upstream-reference.md)。游戏更新时先按该基线冻结版本并核对上游。

- 主渲染层：默认使用 PixiJS 8 / WebGL 2D 渲染天赋树；旧 `TreeCanvas` 仍保留为 fallback 和对照实现。
- 数据与资源：`public/data/tree-web-{version}.json`、`public/assets/`、`public/pob-lua/` 均作为 Electron renderer 运行时资源提交。
- Build code：PoB2 导入/导出已在前端完成；当前构筑保存、导出和计算优先读取 `PobBuildObject` 的最新 Code/XML，`buildCode.ts` 仅保留新建构筑和旧数据兼容投影。
- 计算：桌面端优先通过 `PobLuaService` 调用常驻 LuaJIT sidecar；原生 runtime 缺失或失败时，Web Worker + wasmoon Lua 5.4 WASM 继续提供 fallback。
- 计算 UI：装备面板、技能 DPS/来源详情、召唤物结果和本地计算配置方案已接入；更完整的编辑和 parity 覆盖仍在推进。
- 游戏浮层：Windows 游戏窗口上已接入透明覆盖层、鼠标穿透、DPI/窗口对齐、浮层工具栏和独立设置入口。地图雷达会读取游戏地图数据，地图计时器以客户端日志为数据源。页面已采用圆角浮岛视觉语言，详细规范见 [`design/floating-toolbar-design-language.md`](./design/floating-toolbar-design-language.md)。
- 页面视觉：游戏浮层、构筑中心、构筑编辑器、关于页、全局设置弹窗、公共页面顶部栏、通货行情、竞速统计、语音社区、资料参考、装备仓库与集市增强页面壳已采用圆角浮岛视觉语言；构筑编辑器将两层顶部工具栏合并进同一浮岛并统一构筑信息、文件操作、标签与天赋工具控件，装备内容区的人物面板、纸娃娃舞台、装备详情浮窗、珠宝匣/右键菜单与“更换装备 / 绑定珠宝”选择器也已完成迁移；装备仓库的搜索与装备操作已合并进顶部浮岛，目录与装备网格已改为独立内容浮岛，并重做目录行、卡片、浮动详情窗（含内部属性/词缀/差异分区）、悬停预览以及“添加自定义装备”“暗金补录”子级弹窗；暗金补录弹窗顶层显示并在列表和详情中加载装备图片，宽屏下保持单行，高密度数据区保持紧凑。
- 竞速统计：原剧情竞速入口、路线、地图和编辑器已下线，独立「竞速统计」页面保留故事开荒计时分段、章节汇总和历史成绩；地图雷达继续作为游戏浮层功能维护。
- 构筑更新：WeGame 与 poe.ninja 来源构筑支持手动更新、导入时自动更新和每 5 分钟后台检查；失败会保留当前内容并进入重试。
- 交易：官方集市、统一装备仓库、搜索收藏、Live 购买目标、机会中心、实时过滤器和通货行情已接入交易中心。集市浏览器已提供当前区服状态清理、独立日志和加载诊断。
- 发布与更新：`dev` 通道由 GitHub Actions 构建并滚动更新固定 Pre-release；`release` 正式通道默认从 GitHub 正式 Release 读取清单和安装包。旧 COS 客户端可通过过渡版本迁移。下载安装包会校验 SHA-512。
- 后端：`server/`、Vite `/api` proxy、`dev:server`、`test:server` 仍保留为旧对照/开发路径，不是桌面产品计算的默认依赖。
- 内置 Agent 已接入活动构筑问答、装备分析和反馈入口。游戏知识库和新版工作台进度见 [AI Agent 开发与验收清单](ai-agent/TASKS.md)。
- [`docs/pob-wasm-frontend-migration-plan.md`](./pob-wasm-frontend-migration-plan.md) 已转为历史迁移记录；当前运行时契约见 [`docs/pob-lua-runtime.md`](./pob-lua-runtime.md)。

---

## 当前已完成

| 模块 | 状态 | 说明 |
|------|------|------|
| 天赋树渲染 | [x] | PixiJS 8 主渲染层，绘制背景、orbit、connector quad、节点图标、frame、effect |
| Canvas fallback | [x] | 旧 `TreeCanvas` 保留，用于 fallback 和实现对照 |
| 资源管线 | [x] | tree data、DDS/WebP、orbit、UI、connector、翻译、PoE2DB 图片、Xiletrade 目录和 PoB Lua bundle 管线已接入 |
| 多版本数据 | [x] | 前端读取 `tree-versions.json`，按版本加载 tree data 和资源 |
| 职业/升华 | [x] | 支持职业、升华选择，渲染职业/升华背景 |
| 节点交互 | [x] | 缩放、平移、悬停、tooltip、搜索、高亮、分配/取消分配 |
| 分配规则 | [x] | 支持路径补齐、依赖剪枝、可分配节点计算、撤销/重做 |
| 武器组 | [x] | 支持 auto / weapon set 1 / weapon set 2，并导出到 build XML |
| 属性节点 | [x] | 支持 Str/Dex/Int 属性节点选择、显示和导入导出 |
| PoB code 导入 | [x] | 前端解码 PoB2 build code，恢复节点、职业、升华、武器组、属性覆盖 |
| PoB code 导出 | [~] | 已可从对象直接导出最新 XML/Code；新建构筑和天赋迁移完成前仍保留 Tree 投影兼容路径 |
| 保存/读取 | [~] | 当前构筑库继续由 localStorage 保存；`.spoe` 原生文件的打开、保存副本、校验和系统文件关联已接入，内部构筑库不迁移为文件目录 |
| URL 分享 | [x] | 支持 URL hash 分享当前天赋树状态 |
| 外部构筑更新 | [x] | WeGame 与 poe.ninja 支持手动更新、导入时自动更新、5 分钟后台检查和失败重试 |
| i18n 框架 | [x] | 支持 English、简体中文、繁体中文和韩文，核心工作流已覆盖四种语言 |
| 原生 PoB 计算 | [x] | Electron 优先使用常驻 LuaJIT sidecar，失败时回退到 Wasmoon worker |
| 计算配置/详情 | [x] | 本地配置方案、翻译、伤害来源、breakdown 和技能 DPS 详情已接入 |
| 装备对比与找到更好 | [x] | 装备详情、装备仓库和集市复用 PoB2 装备差异；支持候选查询、复算和来源槽位权重 |
| 官方集市与装备仓库 | [~] | 双区服官方集市、页面收藏、统一多来源仓库、搜索恢复和 Live 监控已接入，真实区服和长时 smoke test 待完成 |
| 集市状态恢复与诊断 | [x] | 支持当前区服部分/全部清除浏览器状态，保留收藏、搜索和设置；app/market 日志分频道导出 |
| 机会中心与通货行情 | [~] | Live 购买目标、机会窗口、提示音、暂停/完成流程和双区服行情已接入，限流与第三方数据源仍需长时观察 |
| 实时过滤器 | [~] | 已有方案库、规则编辑、价格分档、NeverSink 获取、分享码、ZIP 和安装后自动更新，继续按 UI 对照矩阵补齐验收 |
| 游戏浮层 | [~] | 透明覆盖、鼠标穿透、DPI/窗口对齐、工具栏、卡片状态、快捷设置和无游戏预览已接入；页面已完成圆角浮岛视觉试点 |
| 地图雷达 | [~] | 支持大地图/小地图轮廓、兴趣点、稀有怪/Boss、最多 8 条路线、缩放和设置浮层；1.0 内存结构、特征码和规则数据需重新验收 |
| 地图计时器 | [x] | 支持异界地图、故事开荒和系统时钟，日志进入区域后自动开始/结束，并可从浮层工具栏控制 |
| 竞速统计 | [x] | 独立统计页展示故事开荒当前计时、章节最快/平均/最近用时与分页历史成绩；剧情路线、地图和编辑器已下线 |
| 账号、社区与资料参考 | [x] | 账号会话、KOOK 语音社区、资料参考浏览器和 poe.ninja 构筑导入已接入 |
| WeGame 装备兼容 | [x] | 7 条已确认词条规则集中规范化；仅作用于 Item，Prefix Effect 由项目 bridge 解析，不修改上游 Lua |

---

## 当前阻塞

| 优先级 | 任务 | 状态 | 说明 |
|--------|------|------|------|
| P0 | PoE2 1.0 上游与内存结构适配 | [~] | 按 1.0 基线文档执行 Map Radar、PoB2、PoeCharm2、PoE2DB、Xiletrade、剧情资源的固定顺序更新 |
| P0 | 扩大 LuaJIT/PoB parity fixtures | [~] | 关键技能、装备和召唤物已有测试；仍需覆盖更多职业、Config、持续伤害和触发场景 |
| P0 | 地图雷达 1.0 实测门禁 | [~] | 偏移量、特征码、地形网格、记录点、规则表和普通出口/特殊出口需要逐项回归 |
| P1 | 游戏浮层兼容性验收 | [~] | 需要持续验证 DPI、窗口模式、多显示器、游戏前后台切换、全屏模式和崩溃恢复 |
| P1 | 双区服交易长时验收 | [~] | 需要真实登录分区验证 DOM Adapter、Live 重连、限流、断网回退、代理/游戏加速器兼容和 Cloudflare 流程 |
| P1 | 通货行情真实数据源验收 | [~] | 需要验证国服/国际服当前赛季选择、缓存新鲜度、异常报价和第三方接口可用性 |
| P1 | 实时过滤器 UI 与自动更新验收 | [~] | 以 `design/live-filter-ui-parity.md` 为验收矩阵，继续验证赛季切换、规则编辑、分享码和写回游戏 |

---

## 历史记录：前端 WASM 化 PoB

> 以下条目是早期纯前端 WASM 迁移方案的快照，不是当前待办。当前桌面计算以 LuaJIT sidecar 为主，浏览器/原生 runtime 回退契约见 [`docs/pob-lua-runtime.md`](./pob-lua-runtime.md)。

| ID | 任务 | 状态 |
|----|------|------|
| W1 | 修复构建基线，确保 `npm run build` 和客户端测试可稳定运行 | [历史] |
| W2 | 移除产品路径中的 `/api` fallback、Vite proxy、`VITE_CALC_BACKEND_FALLBACK` | [历史] |
| W3 | 将 `pobLuaClient` 抽象为 `PobEngineClient`，统一 Worker RPC、错误处理和 crash recovery | [历史] |
| W4 | 扩展 Worker 能力：`init`、`loadBuild`、`exportBuild`、`calculate`、`getBuildSummary` | [历史] |
| W5 | 扩展 Worker 能力：技能列表/更新、物品列表/更新、配置读写 | [历史] |
| W6 | 将 Worker 从一次性 XML 计算改为持有 build 状态的 PoB 引擎实例 | [历史] |
| W7 | 实现 PoB Lua bundle 懒加载，避免初始化时 mount 全量 Lua 文件 | [历史] |
| W8 | 建立关键指标 parity fixtures，对比属性、生命、护盾、抗性、防御、DPS、SkillDPS | [历史] |
| W9 | 将技能、物品、配置、calculation breakdown 面板逐步融入现有应用 UI | [历史] |
| W10 | 删除或隔离旧 `server/` 后端，更新 README 和开发命令 | [历史] |

详细设计和测试策略维护在 [`docs/pob-wasm-frontend-migration-plan.md`](./pob-wasm-frontend-migration-plan.md)。

---

## 后续功能

| 任务 | 状态 | 说明 |
|------|------|------|
| 技能编辑 UI | [x] | 默认只读；详情编辑模式支持技能组启用/完整 DPS、主技能组、主技能与辅助宝石的等级、品质和启用状态 |
| 物品编辑 UI | [~] | 已支持 ItemSet/武器组切换、槽位替换和 canonical Item Raw 写回；词缀/孔位细粒度编辑仍待完善 |
| 配置面板 | [x] | 已提供本地配置方案、翻译和参与计算的核心条件；继续扩展覆盖面 |
| 计算详情 | [x] | 已展示技能 DPS、伤害链、点伤、暴击、速度和主要来源；继续补齐更多 breakdown |
| 多 spec 完整 UI | [~] | 对象已提供全部 Spec/activeSpec accessor 和 activeSpec 切换命令；Store 可恢复并切换已有 Spec，完整 SpecSelector / Compare UI 仍未接入 |
| 天赋珠宝对象读写 | [x] | active Spec 的 `<Sockets>` 已有对象 accessor、按节点更新命令和 tooltip/Pixi 读取路径；已分配珠宝孔可从装备仓库绑定、替换和解除，绑定 Raw 由 PoB 类别识别且保留旧 Item |
| 专精效果完整数据 | [x] | `PobBuildObject` 读取/写入 active Spec 的 `masteryEffects`；Store 选择专精效果时通过对象命令同步，未识别 XML 内容保持不变 |
| 地图雷达完整数据 | [~] | 继续扩充剧情区域、规则表、稀有怪/Boss、记录点、轮廓和特殊出口覆盖；数据来源与更新方式见 `story-guide-map-radar-maintenance.md` |
| 游戏内查价与提升浮层 | [~] | 查价窗口、词缀筛选、官方 Search/Fetch 和分页已接入；把价格与装备替换后的 DPS/防御差异整合进游戏浮层仍是后续工作 |
| 双构筑比较 | [ ] | 需要统一 Config 后比较天赋、装备、技能、伤害和防御组成 |
| 移动端适配 | [ ] | 当前主要面向桌面视口，后续再做响应式工具布局 |

---

## 历史完成摘要

- Phase 0-9：完成基础 React/Vite/Zustand 项目、天赋树数据生成、Canvas 原型、导入面板、节点交互、撤销/重做、URL hash、LuaJIT 后端计算原型和早期测试。
- Phase 10-14：完成职业/升华、武器组、珠宝孔半径、专精框架、多 spec/对比框架。
- Phase 15：完成 DDS/WebP 资源管线、BC1/BC7 解码、节点 icon/frame/effect、背景、连接线纹理、视觉一致性修复和低 zoom 性能优化。
- Phase 16：完成 build XML 往返、保存/读取、构筑分享、i18n 框架、更多计算结果展示，并开始 PixiJS/WebGL 迁移。
- 2026-06：默认渲染层已切到 PixiJS；前端 PoB code 编解码完成；计算曾迁移到 wasmoon worker，随后在桌面端接入 LuaJIT sidecar，并保留 Wasmoon fallback。

旧研究和实现细节可参考：

- [`docs/pob2_web_headless_research_full.md`](./pob2_web_headless_research_full.md)
- [`docs/rendering_engine_analysis.md`](./rendering_engine_analysis.md)
- [`docs/pob-wasm-frontend-migration-plan.md`](./pob-wasm-frontend-migration-plan.md)

---

## 常用命令

Windows PowerShell 下使用 `.cmd` 入口。以下命令以仓库根目录为工作目录：

```powershell
# 安装依赖
npm.cmd ci

# Electron 桌面开发：首次启动 / 重启已有实例
npm.cmd run dev
npm.cmd run dev:restart

# renderer 与 Electron main 类型检查
npx.cmd tsc -b
npx.cmd tsc -p tsconfig.electron.json

# 构建
npm.cmd run build
npm.cmd run build:electron:main
npm.cmd run dist:electron

# 前端/引擎测试
npm.cmd run test:client-calc

# 旧后端对照测试（仅保留为开发/兼容对照路径）
npm.cmd run test:server

# Lua 脚本与原生 runtime 测试
npm.cmd run test:lua
npm.cmd run test:native:lua

# 资源、翻译和 Lua 完整性管线
npm.cmd run pipeline:check
npm.cmd run pipeline:all -- 0_5
npm.cmd run pipeline:lua
npm.cmd run verify:lua
```

---

## 维护口径

- `TASKS.md` 从现在开始作为当前任务看板维护，不再记录完整历史流水账。
- 已完成的大段历史只保留摘要，避免旧架构描述误导后续开发。
- WASM 迁移的历史设计、接口和测试策略维护在独立计划文档中；新增运行时变更应更新 `docs/pob-lua-runtime.md`。
- 修改地图雷达、游戏浮层、计时器或竞速统计后，同步更新 `story-guide-map-radar-maintenance.md`、`timer-modes-and-campaign-design.md` 或对应设计文档。
- 修改页面级视觉、圆角浮岛组件或新增试点页面时，同步更新 `design/superpoe-ui-design-spec.md` 与 `design/floating-toolbar-design-language.md`，明确页面作用域和验收结果。
- 修改发布、更新、日志或集市浏览器恢复后，同步更新本看板、`ROADMAP.md` 和 `README.md`。
- PoE2 游戏版本变化时先更新 `game-update-1.0-upstream-reference.md` 中的来源快照和执行顺序，再开始功能适配。
- 当某个高层任务拆成可执行 PR 时，再把它展开成更细的 checklist。
