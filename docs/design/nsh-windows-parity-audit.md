# Windows NSH 功能差异审计 · 2026-12-12

**结论：Windows x64 `0.1.10` 通过本机并行预览验收，正式入口仍为 Electron。** [安装版集中复验](nsh-windows-0.1.10-acceptance.md)同一安装版 27 组通过（首轮 25 组、复跑 2 组），另验双服官网筛选。本机无游戏，跳过所有依赖真实 PoE2 客户端的验证，不计通过。官网、UAC 和发布条件见下表及[阶段 4 清单](nsh-migration-plan.md#L179)。

**2026-12-13 补充：** `0.1.9` 最大化时集市网页被初始窗口边界裁剪。原 25 组未检查原生裁剪区域。[开发版窗口复验](evidence/windows-dev-market-viewport-2026-12-13.json)已覆盖双服最大化与还原、筛选展开与收起、双服官网登录入口。国服实网确认 QQ、微信入口均完整可见。`0.1.10` 安装版已复验双服原生裁剪区域。

**2026-12-13 登录后补验：** [开发版双服实网复验](evidence/windows-dev-dual-realm-official-session-2026-12-13.json)确认两服冷启动后仍可搜索，物品等级下限 1 时均可读取真实挂单。当时 M01 未通过：两服「物品搜索」「属性筛选组」刷新后仍无原生行，新增组禁用；首次改物品等级可能误报需打开搜索表单，手动刷新后显示已应用的值。国服集市外开到系统浏览器后由官网要求登录，返回目标为 `/trade2`。

**2026-12-13 筛选修复：** [开发版双服官网筛选回归](evidence/windows-dev-official-filter-roundtrip-2026-12-13.json)通过。两服均能选中与取消紫晶戒指、编辑物品等级并即时回显、新增 COUNT 组、为最大生命设置 42–90 并移除该组。`0.1.10` 安装版官网复验范围见下文，数值及组提交仅在安装版回环复验。

**2026-12-13 交易网络复验：** [开发版实网 Search／Fetch 与 Live](evidence/windows-dev-trade-network-live-2026-12-13.json)在双服 3 次搜索中逐条核对首批挂单，30/30 个 ID 与顺序一致。国服两个目标同时连接，收到 1 条真实挂单；停止一个后另一个保持连接，冷开时历史保留且两者暂停。国际服原生监控与官网自带 Live 都在确认握手前报错，未取得握手状态码，原因待查。

## 口径与证据

历史真窗口脚本已移出仓库，以下验收范围以各版本收据为准。

基线为 `nsh-dev` 工作区（HEAD `64033b4` 加未提交改动）。从 [Electron 页面路由](../../src/App.tsx#L1045)、[编辑器工具栏](../../src/components/Toolbar.tsx#L80)、各独立窗口和设置，追到 [NSH 工作区](../../native/nsh-preview/ui/App.tsx#L1116)、原生控件、Rust 宿主和集市脚本。以[既定架构](nsh-migration-plan.md#L5)和[阶段 5 的 12 条工作流](nsh-migration-plan.md#L615)为边界。按用户能否完成任务判断，按钮位置不同本身不算缺陷。

- **缺陷**：已有入口，但能复现错误。**缺口**：Electron 有可用入口，NSH 缺少操作或下游能力。**待决策**：有替代路径或预览限制，需要决定正式版是否保留差异。优先级是修复建议，不代表已决定延期。
- **已验**仅限记录所列版本和场景。**待验**表示已有实现，但缺当前候选的完整流程或真实环境证据。初审以源码、函数级复现和既有记录为准。`0.1.8`、`0.1.9` 安装复验未接入真实官网或游戏。`0.1.10` 已将安装版官网表单与回环分别记录。工作区发现不能直接归因到某个冻结二进制。
- 初审读取本机 `docs/design/evidence/windows-stage{4,5}-candidate-*.json` 共 302 份，按文件名分组并核对 `result`。该目录被 Git 忽略，交付候选时需另附证据索引与原始归档。记录数不是独立功能数，不据此估算完成百分比。

| 安装版记录（文件名含 `-installed-`） | 可复用范围 | 边界 |
| --- | --- | --- |
| `0.1.4`：168 份 | 164 通过，1 部分通过，1 失败，2 受阻 | 剪贴板不可读和快速切换错误见下两行；过滤器快捷键锁屏受阻后同版另有通过记录；`poe.ninja` 正向导入仍缺证。 |
| `0.1.5`：1 份 | 两类报告图片跨进程读取与 PNG 像素一致 | 只关闭图片复制专项。 |
| `0.1.7`：46 份，均标记通过 | 普通查价相关 40、找到更好 4、伤害形态快速切换 1、高 DPI 1 | 46 份的 `artifacts.setup/zip/exe.sha256` 各自一致。查价回环不能证明真实登录、真实挂单或游戏复制；此组没有宝石编辑、剧情编辑或助手整链记录。 |

`0.1.7` 安装版证据身份（SHA-256）：

```text
Setup b462fe0faf5a49d93a2b1be4704493a38a043f0a4751612877a36f38749352e2
ZIP   78f4b947bd1c3ee75269a511b12128d6eb1845ba055a8ba577fd6df8e3aa725d
EXE   acce7d78c0581013cfbaffc4b6c7e1725c1af9abc3e9209c990c00a4e900b55b
```

### 0.1.8 安装复验：撤出候选

[安装记录](evidence/windows-stage5-candidate-0.1.8-installed-parity-2026-12-12.json)：导入章节 ID 与内置库完全不同的资源后，磁盘内容与导入文件逐字节相同，界面仍停留在旧章节并提示 `cannot read property 'flowOrder' of undefined`。原因是旧章节列表与新选中节点被先后发布，地图在过渡状态下读不到章节。[修复](../../native/nsh-preview/ui/StoryGuidePage.tsx#L501)将目录和选择同时发布；真窗口回归从内置库导入另一份库，继续修改区域和主线顺序，冷开后导出比对。该包已卸载，后续版本独立验收。

### 0.1.9 安装复验：历史并行预览候选

[验收报告](nsh-windows-0.1.9-acceptance.md) · [同包收据](evidence/windows-stage5-candidate-0.1.9-installed-parity-2026-12-12.json)。安装器 SHA-256：`53f8caf9fd41ec254b7d7e489d3bf34919e1cd1a374f52339a0ba59e3663a355`。一次安装，25 组通过。使用触发旧版失败的同一文件验证导入、区域与路线编辑、保存、冷开和导出；安装前后核对 Electron 并存，测试卸载已完成。以下分批记录保留原验证环境。

### 0.1.10 安装复验：当前并行预览候选

[验收报告](nsh-windows-0.1.10-acceptance.md) · [同包收据](evidence/windows-stage5-candidate-0.1.10-installed-parity-2026-12-13.json)。安装器 SHA-256：`d3ea3604254dc2a71c9c733a944ad7a7ffdef285f78e1b398e502fc0e100d5eb`。一次安装，双服最大化与还原均无裁剪，回环覆盖压缩路由收藏、筛选恢复、普通与加权查价收藏。两服官网验证默认展开、分区检索及输入框 Esc 返回。国服收藏按钮按实际中文标签复跑；Live 提醒首轮等待期间切到参考资源页，原因未确认，原脚本复跑通过。卸载及 Electron 并存通过。国际服官网 Live 握手仍未通过。

## 可以在本地解决的实现差距

### 第一批 · B01 宝石编辑、B02 构筑区服（Windows 开发版已验）

**B01 原缺陷。** [Electron 技能页](../../src/components/SkillsPanel.tsx#L82)可输入等级和品质。NSH 原先用 `/^d+$/` 匹配字母 d，又要求能转换为安全整数，导致所有数值在到达 [PoB 编辑命令](../../src/engine/pobBuildObject.ts#L411)前被拒绝。以下复现针对修复前的工作区。

复现：用 TypeScript AST 从 `SkillEditor` 提取 `updateInteger` 的原始初始化表达式，转译后以记录调用的 `props.reject` 和 `updateGem` 执行。`level=1,20` 均触发 `Invalid gem level`，`quality=0,20` 均触发 `Invalid gem quality`，`updateGem` 零调用。反例 `level=0`、`quality=ddd` 也被拒绝。此为函数级证据。

**B01 修复。** [NSH 技能编辑器](../../native/nsh-preview/ui/editors.tsx#L150)与 Electron 共用[取整及上下限](../../src/engine/skills.ts#L10)。真窗口拒绝空值和 `ddd`，等级 41→40、0→1；切换到同品质的辅助宝石丢弃未应用的输入。最终 Spark 为等级 19、品质 0，Pierce III 为等级 1、品质 20；通过共享解析器逐组对比技能，其他宝石保持原值。

**B02 修复。** [普通 PoB 导入](../../native/nsh-preview/ui/App.tsx#L1384)默认取应用区服，可单次切换；[构筑名称旁](../../native/nsh-preview/ui/App.tsx#L1434)可改当前区服。修改只影响文件元数据，改回原值撤销该项未保存状态。验证了国服默认、显式国际服导入、价格草稿及加权草稿随改区失效、未保存导出、保存和冷开。原国际服文件与国服库记录各自保留区服。

**证据与边界。** [Windows 调试版真窗口收据](evidence/windows-dev-build-gem-realm-2026-12-12.json)。编辑后导出、库内记录及冷开重导的 XML 均为 52,740 字节，SHA-256 一致。证据仅适用于本次开发版，不追溯到 `0.1.7`；`0.1.9` 已用安装目录中的 LuaJIT 复验。

### P1 · 直接影响用户完成任务

| ID | Electron → NSH 的实际差异 | 关闭条件 |
| --- | --- | --- |
| M01 集市高级筛选 · 开发版核心流程已验 | [NSH 原生面板](../../native/nsh-preview/ui/MarketFilterPanel.tsx)通过[页面适配层](../../native/nsh-preview/market-filter-page.ts)复用 [Electron 表单适配器](../../electron/marketFilterAdapter.ts#L58)。官网表单可用时默认展开，也可从工具栏打开，支持物品、条件和多词缀组、运算切换、权重、启停、清空及提交。 | [双区回环](evidence/windows-dev-market-advanced-filters-2026-12-12.json)验证从空白创建到保存、恢复。双服实网已验证物品与属性组编辑。[开发版词缀与 T 级复验](evidence/windows-dev-market-stat-scope-2026-12-13.json)覆盖紫晶戒指、黑焰、简中检索和 T1 回填。Windows NSH 支持带数量的分区定位、折叠、切换与检索后展开；用户收起后刷新不重开。 |
| P01 普通查价条件 · 开发版已验 | [物品筛选](../../native/nsh-preview/ui/PriceItemFilterEditor.tsx)支持 11 个范围、稀有度和匹配底材。对照 [Electron 请求](../../electron/tradeService.ts#L278)与 [Rust 映射](../../native/nsh-preview/src/price_check.rs#L315)。 | 双区直接查价和词缀审阅共 4 份完整 Search 请求一致；放宽底材后保留同类的其他底材，重新锁定后排除。`0.1.9` 双服回环已验。 |
| P02 普通查价翻页 · 开发版已验 | [报价列表](../../native/nsh-preview/ui/MarketPage.tsx#L782)按 [Search 去重 ID](../../native/nsh-preview/src/market_price_check.js#L62)每页取 10 条，使用[原生批次](../../native/nsh-preview/src/price_check.rs#L2304)校验请求。 | 双区验证 12 个不同 ID、前后翻页、末页、错查询 ID、详情和收藏；修改条件清空结果。`0.1.9` 双服回环已验。 |
| M02 Live 提醒偏好 · 开发版已验 | 对照 [Electron](../../src/components/market/MonitoringWorkspace.tsx#L54)，NSH [提醒设置](../../native/nsh-preview/ui/MarketAlertSound.tsx#L137)支持 10 种音色、音量、独立声音开关、勿扰、浮窗开关和预览。[自动提醒](../../native/nsh-preview/ui/MarketOpportunityWindow.tsx#L145)与[偏好存储](../../native/nsh-preview/src/market_sound.rs)共用双区配置。 | [双区真窗口和 WASAPI 录音](evidence/windows-dev-market-live-alert-preferences-2026-12-12.json)已验。国服已收到真实新挂单并保留批次。国际服实网连接待验；本机跳过游戏前台联调。 |
| A01 助手对话工具 · 开发版已验 | 对照 [Electron 注入](../../electron/main.ts#L1408)，NSH [对话](../../native/nsh-preview/ui/AgentQuestions.tsx#L193)用[原生适配](../../native/nsh-preview/ui/agentWorkflow.ts)接入[共享注册器](../../src/agent/core/agentWorkflowTools.ts#L48)。支持行情、词缀、装备库、试穿、卸装、临时计划和属性收益。装备库默认无权限，显式授权单一来源；按构筑区服读取收藏。 | 普通构筑授权后两端 22 个工具名称一致；验证越权、伪造和跨轮引用被拒绝。真实行情与授权模型留给候选复验。 |
| A02 助手结果操作 · 开发版已验 | 对照 [Electron 导航](../../src/App.tsx#L996)，NSH [快照](../../native/nsh-preview/ui/AgentQuestions.tsx#L37)、[答复](../../native/nsh-preview/ui/AgentQuestions.tsx#L366)与[操作入口](../../native/nsh-preview/ui/App.tsx#L267)支持导航、结构化试穿、普通和加权草稿、来源更新分区预选。 | 验证取消、改区、换构筑、变更版本和冷开。普通查价显式提交一次；加权草稿本轮验到预算预览；来源更新取消及确认均验。候选复验两区真实提交及热键窗口交接。 |

#### 第五批 · A01、A02 验收范围

[Windows 开发版收据](evidence/windows-dev-agent-workflow-2026-12-12.json)。模型回环用真实 LuaJIT 核对同一 Ring 1 两件装备的 Full DPS、EHP，试算前后 XML 和装备库不变。用 Electron Agent Loop 重放，对照工具名称、槽位、两件候选的结构化结果和两种草稿。修复[百分比收益工具](../../src/agent/core/agentBuildTools.ts#L129)漏掉未显式标记单位的项目，防御样本从 0 项恢复为 13 项。另核对双区收藏、词缀目录、国服行情缓存、技能组、属性收益、天赋、装备及仓库导航。最新答复的操作只驻留内存，不从历史重建。

模型生成的两个草稿在用户提交前未触发交易 API；普通查价只提交一次，价格上限 12.5 divine。「找到更好」预览含 40 chaos 预算。来源更新使用保存的角色地址，两次读取都未携带凭据。取消后 XML 与原文一致；确认后与仅合并装备和技能的参考 XML 一致，尚未保存的改动不写库。另通过连接、历史与只读报价真窗口回归。测试使用回环模型、模拟交易站和来源服务。

#### 第四批 · M02 验收范围

真窗口脚本从仅含音量 37 的旧设置开始，无目标时预览浮窗并遍历音色。国际服先勿扰，解除后核对自动「起伏提示」；国服先关闭浮窗，再核对无声浮窗。两区各两条核验挂单保留，关浮窗或开勿扰能收起当前提醒。冷开音量 46、音色和三个开关一致，历史无补播、无重连和文件改写。默认铃声另验同批两次 Fetch 只响一次。使用模拟交易服务和前台许可，音频为实际进程录音。

#### 第三批 · M01 验收范围

Windows 真窗口脚本在国服、国际服分别从模拟官网表单创建搜索。选择传奇与底材、设置护甲 0–120、添加生命 42–90，新增 COUNT 组后改为 WEIGHT，设置组下限 15、魔力权重 2.5。核对单项和组启停、清空、候选翻页及搜索。两区保存的条件与首次提交及恢复后的完整请求一致。本轮回环补测 Vue 挂载节点、两种选中值绑定、底材取消选择和编辑时改写搜索地址。[开发版双服官网筛选回归](evidence/windows-dev-official-filter-roundtrip-2026-12-13.json)另行记录实际官网操作。

**2026-12-13 词缀与 T 级。** [NSH 作用域](../../native/nsh-preview/ui/marketFilterScope.ts)复用 Electron 的解析和分级规则。双服真窗口回环增加类别、稀有度、前后缀计数、中文检索、T1 回填、范围外词缀显式移除、未知传奇回退及完整请求核对。两服官网紫晶戒指均有 46 条候选，前缀 21、后缀 33、其他 1，前后缀可重叠；输入「生命上限」可选择最大生命，T1 回显 100–119。黑焰本地 7 个 ID，官网实际可选 5 条自身属性和 1 条基底固定属性。两服都能切换全部词缀并恢复。简中目录与 Electron 的 8,172 个 ID 一致，其中 7,422 个有简中来源；缺译时保留官网原文。实网只编辑并还原表单；提交、保存和恢复用回环核对。冻结的 `0.1.9` 不含本轮改动。

**2026-12-13 默认筛选与普通收藏。** [开发版筛选交互与收藏回归](evidence/windows-dev-market-entry-favorite-2026-12-13.json)：两服官网进入集市、切服、离开后重新进入，均在表单可用时展开筛选；折叠后切换分区、翻页再定位、中文检索及 Esc 逐层返回已核对。光标位于查找框或数值框时，Esc 也能返回筛选列表。双服回环额外验证主动收起后刷新不重开、选择 T 级前按 Esc 返回数值编辑、提交和恢复搜索。[普通收藏](../../native/nsh-preview/src/market_webview/favorites.rs#L105)用网页卡片和原生列表各验一次。国服夹具把条件压缩到路由，Fetch 使用同服同赛季匹配的 Search ID，持久化来源保留压缩路由。普通查价与「找到更好」各自验证了收藏隔离；实网没有执行收藏。

#### 第二批 · P01、P02 验收范围

[双区回环记录](evidence/windows-dev-price-item-filters-pages-2026-12-12.json)。通过 Windows 窗口分别提交国际服英文和国服简中戒指。直接查价选择不限稀有度、关闭匹配底材；词缀审阅选择非传奇、开启匹配底材。用 Electron 的 `buildTradeQuery` 比较完整请求。两区都在第二页保存第 11 条魔法戒指，原始输入为稀有戒指；此前、此后的翻页均沿用原搜索 ID。自动化使用回环数据，未连接真实交易账号。

| 条件 | 审计结果 |
| --- | --- |
| `itemLevel`、`quality`、`requiredLevel` | 已验普通装备的 `type_filters.ilvl`、`type_filters.quality`、`req_filters.lvl`。技能宝石、特殊区域物品不在本次装备回环内。 |
| `armour`、`energyShield`、`evasion`、`runicWard` | 已验 `equipment_filters` 的 `ar`、`es`、`ev`、`ward`，与词缀范围独立。 |
| `damagePerSecond`、`elementalDps`、`physicalDps`、`runeSockets` | 已验 `dps`、`edps`、`pdps`、`rune_sockets`。留空省略、保留零值与小数，非法或反向范围阻止提交。 |
| 10 个装备状态、价格、计价货币、上架时间 | 有[装备状态控件](../../native/nsh-preview/ui/PriceItemStateFilters.tsx#L6)和[交易条件控件](../../native/nsh-preview/ui/PriceTradeFilterEditor.tsx#L31)。不重复列为缺失。 |
| 词缀覆盖 | [通用映射](../../native/nsh-preview/ui/priceAffixes.ts#L82)受来源、数值、目录和区服限制，另有 Rust 特例。现有 40 份查价记录包含热键和挂单操作，不能换算为词缀覆盖率。后续按同一装备文本对照两端可选项、stat ID、范围与拒绝原因，保留消歧规则。 |

### P2 · 有替代路径或需要明确取舍

| ID | 差异与现有路径 | 决策或验收点 |
| --- | --- | --- |
| B03 导入与冲突 · 开发版已验 | Electron [预览后新建／替换](../../src/components/UnifiedImportDialog.tsx#L222)，[同 ID 文件可替换或复制](../../src/components/NativeBuildOpenDialog.tsx#L66)。NSH [预览与选择](../../native/nsh-preview/ui/BuildImportDialog.tsx#L9)后[创建草稿](../../native/nsh-preview/ui/builds.ts#L139)，同 ID 还可直接打开库内版本。 | 新建与副本使用新 ID。显式选择替换后仍需保存；[保存时复核原版本](../../native/nsh-preview/src/library.rs#L291)。取消保留原草稿和输入。 |
| E01 装备页 · 开发版已验 | 对照 Electron [槽位操作](../../src/components/EquipmentPanel.tsx#L1592)和[角色汇总](../../src/components/EquipmentPanel.tsx#L483)。NSH [普通查价](../../native/nsh-preview/ui/App.tsx#L989)使用构筑区服；[三来源选择器](../../native/nsh-preview/ui/EquipmentReplacementPicker.tsx#L25)按目标槽位试穿并确认。新增[角色与词缀汇总](../../native/nsh-preview/ui/EquipmentSummary.tsx#L17)。 | 直接查价与加权搜索独立。确认替换时复核会话、版本、装备配置和候选原文，显式保存才写库。`0.1.9` 安装版已验。 |
| M03 集市导航 · 开发版已验 | 对照 [Electron](../../src/components/market/MarketPanel.tsx#L291)，[NSH 工具栏](../../native/nsh-preview/ui/MarketPage.tsx#L616)接入 WebView2 历史、停止、图例及系统浏览器。两端复用[结果词缀徽章与范围](../../src/engine/marketAffixTierDisplay.ts#L16)。 | [宿主](../../native/nsh-preview/src/market_webview/navigation.rs#L74)直接读取当前地址，只外开本区官方集市。真实站点和系统浏览器交接待验。 |
| S01 剧情录入 · 开发版已验 | 对照 [Electron 区域候选](../../src/components/story/StoryGuidePage.tsx#L725)，NSH [区域选择器](../../native/nsh-preview/ui/StoryGuidePage.tsx#L256)使用同一份[双服快照](../../src/data/storyGuide/area-snapshot.json)，支持 ID 或双服名称搜索，也可在[名称编辑器](../../native/nsh-preview/ui/StoryGuidePage.tsx#L2250)一键填入。 | 点选仅带入 ID；按需选择双服名称，[保存](../../native/nsh-preview/src/story_guide/node_area_edit.rs#L65)时精确匹配 ID 并检查库版本，一次写入。手填与清空功能保留。 |
| D01 热键启停 · 开发版已验 | 对照 [Electron 设置](../../src/components/GlobalSettingsDialog.tsx#L203)，Windows [设置页](../../native/nsh-preview/ui/PriceHotkey.tsx#L131)支持启用、改键、关闭，[普通启动](../../native/nsh-preview/src/main.rs#L1084)恢复用户选择。首次启动或[旧配置](../../native/nsh-preview/src/price_hotkey_settings.rs#L155)默认关闭。 | [保存前检查占用](../../native/nsh-preview/src/price_hotkey.rs#L399)，持续注册仅限游戏前台。关闭时释放热键、前台事件监听和定时器。`--price-hotkey` 仍可临时启用。见[操作说明](../../native/nsh-preview/REFERENCE.md#原生查价预览)。 |
| D02 桌面集成 · 开发版已验，真实 UAC 待验 | 对照 Electron [游戏目录](../../src/components/GlobalSettingsDialog.tsx#L315)、[运行指示](../../src/components/BuildCenter.tsx#L248)和[关于页](../../src/components/AboutPage.tsx#L37)，NSH 提供[游戏状态](../../native/nsh-preview/ui/DesktopSettings.tsx#L20)、[双服目录、日志跟随与关于](../../native/nsh-preview/ui/DesktopSettings.tsx#L43)、[日志目录](../../native/nsh-preview/src/desktop.rs#L52)及[管理员重启](../../native/nsh-preview/src/desktop.rs#L73)。 | 独立预览版[不接入匿名上报](../analytics-privacy.md#L3)，展示实际状态。清除安装目录不删除游戏文件或改变现有日志跟随。真实游戏、UAC 与默认文件关联按发行范围另验。 |

#### 第六批 · B03 构筑导入与冲突（Windows 开发版已验）

真窗口回归覆盖损坏文件、同 ID 取消、复制、打开库内版本和替换。库内修订 7 用文件修订 2 替换后保存为 8；再用 PoB Code 替换当前构筑后为 9，保留原 ID、名称、标签和备注，移除旧来源链接。副本和外部文件不变。预览后模拟其他写入，保存被拒绝，当前草稿仍未保存。冷开再导出的 XML 与已保存内容一致。[验收收据](evidence/windows-dev-build-import-conflict-2026-12-12.json)另含普通导入、poe.ninja 和 WeGame 隔离回环。

两端按当前装备配置、武器组和实际存在的物品[统计装备](../../src/engine/equipment.ts#L107)，按当前技能配置统计含宝石的技能组。Stormweaver 样本切换武器组前后分别为 15、14 件，均为 139 个天赋节点、33 个武器组节点、17 个技能组。Electron 侧用共享解析逻辑对照；`0.1.9` 已复验本地导入和冲突处理，外部服务实网待验。

#### 第六批 · E01 装备页（Windows 开发版已验）

装备页真窗口核对角色属性、防御、抗性和充能上限。两端共用[槽位选择](../../src/engine/paperDollLayout.ts#L100)、[Lua 检查模块](../../lua/superpoe/EquipmentInspection.lua)与[词缀汇总](../../src/engine/equipmentSemantics.ts#L125)。对同一 Stormweaver 会话，Wasmoon 与 LuaJIT 的两套武器组进攻／防御词缀及来源逐行一致，分别 14／26、11／25 条。PoB 只识别触发条件中的部分数值时不再把它计入常驻属性；样本最大魔力装备加成由误计 2802 修正为 802。

双区槽位查价在手动提交前未请求交易 API；切区清空旧草稿，国服手动提交一次 Search。使用隔离站点；实网登录及挂单另验。替换在构筑、自定义、双区收藏中核对候选；切槽位、改区、取消和确认前归档均未替换。确认后只替换 Ring 1，显式保存、冷开再导出与参考 XML 一致，三类仓库均未改写。见[开发版收据](evidence/windows-dev-equipment-editor-2026-12-12.json)。

#### 第七批 · M03 集市导航（Windows 开发版已验）

双区回环通过网页按钮进入结果，核对后退、前进、无历史时禁用及主页。刷新慢请求后按停止，服务端确认连接断开，再次刷新可用。独立导航事件不覆盖查价或搜索状态。外开只收无参数指令；调试拦截点逐次匹配当前页面的区服、编码赛季、搜索 ID、查询参数和锚点。登录页和加载中不可用。

结果页夹具核对 T4／T5 复合前缀、T8 后缀、色阶、常驻范围及异常组合回退。重绘和中英文切换不重复注入，不丢失当前搜索和历史。见[开发版收据](evidence/windows-dev-market-navigation-2026-12-12.json)。

#### 第八批 · S01 剧情区域录入（Windows 开发版已验）

原生回环在 94 个候选中按 `g4_1_1`、亲眷岛、金氏島找到 `G4_1_1`。更改 ID 后撤销待填名称；取消不写盘，保存只改变 ID 和两个名称，原有标题、说明、扩展元数据与路线保持不变。模拟 `Client.txt` 保存后按新 ID 定位，切到国服冷开后显示亲眷岛。[宿主测试](../../native/nsh-preview/src/story_guide/editor.rs#L1086)覆盖同 ID 更新名称、缺失字段、无效 ID 和过期版本。另验手填 ID、单独编辑双服名称、章内搜索、日志跟随和完整库坐标编辑后导出、空档导入与冷开。见[开发版收据](evidence/windows-dev-story-area-snapshot-2026-12-12.json)。

#### 第九批 · D01 游戏热键启停（Windows 开发版已验）

真窗口验证使用隔离档案和合成 `POEWindowClass`。Electron 同时运行，`Ctrl+D` 已被占用，预览拒绝启用且未写入偏好。改用 `Ctrl+Shift+F11` 启用，再换成 `Ctrl+Shift+F9`；改键冲突保留原键，冷启动冲突可手动重试，运行中遇到占用则在对方释放并[重新聚焦游戏](../../native/nsh-preview/src/price_hotkey.rs#L509)后自动恢复。关闭后及普通冷启动后按键均透传。临时启用不改写关闭偏好。五次有效输入各产生一次复制，仅填查价草稿，构筑库指纹一致。见[开发版收据](evidence/windows-dev-game-hotkey-2026-12-12.json)。

#### 第十批 · D02 桌面集成（Windows 开发版，真实 UAC 待验）

[目录检测](../../native/nsh-preview/src/desktop/detection.rs#L198)依次检查同服游戏窗口、已知卸载项、国际服 Steam 库与常见固定磁盘路径，支持手动选择。真窗口测试验证模拟客户端停止、前后台切换、国际服自动检测、国服手选、跨服拒绝、过期文件及双服冷开。显式切换 `Client.txt` 后，剧情从新追加的日志定位到 `G4_1_1`。已核对资源管理器实际打开的目录及本机脱敏快照。

管理员重启使用当前可执行文件与 Windows 授权对话框。本轮仅模拟取消，并用普通权限的第二个进程验证旧实例退出后的交接。真实 UAC 同意／取消和已提升状态随安装候选复验。另验诊断导出、地图计时器、剧情跟随和热键冲突。见[使用说明](../../native/nsh-preview/REFERENCE.md#桌面与关于)与[开发版收据](evidence/windows-dev-desktop-integration-2026-12-12.json)。

## 12 条工作流的验收去向

| 阶段 5 工作流 | 已有实现和可复用证据 | 下一次需要补的证据或决策 |
| --- | --- | --- |
| 1 构筑中心与规划器 | 新建、筛选、最近、删除、备份、`.spoe` 往返、`.build` 字节对照，B01–B03 已在 `0.1.9` 安装版复验 | 实机读取 `.build` 后核对技能、武器组、天赋。 |
| 2 外部更新 | WeGame 分区合并历史对照；外链导入入口已在 | `poe.ninja` 上游可用后验直导、保存及冷开，或决定本次排除。 |
| 3 集市搜索与 Live | 搜索目录、目标同步、独立启停、历史、批次与恢复，`0.1.9` M01、M02、M03 双服回环；[0.1.9 官网登录前复验](evidence/windows-stage5-candidate-0.1.9-official-prelogin-2026-12-13.json)确认国际服系统浏览器交接、国服登录页禁止外开；开发版已验双服首批挂单顺序和国服双目标 | 国际服 Live 握手与新挂单；最终候选复验 M01 双服筛选、双区真实登录、冷恢复、退出一服、Search／Fetch、多目标、藏身处；自然遇到 429 时核对恢复。 |
| 4 查价与找到更好 | `0.1.7` 双区回环、候选第二页复算及挂单动作；`0.1.9` P01–P02 双服回环和 D01 模拟窗口通过 | 真实国服高级复制、焦点／输入法、剪贴板、石板生成权重、挂单与候选动作。 |
| 5 实时过滤器 | 方案编辑、分享、安装卸载、刷新、预览和音效已有专项 | 下表目录语义与交互差异；实机选中并加载，验证掉落、图标、光柱及声音。 |
| 6 装备工作台 | 三来源、目录／标签／备注、试穿、收藏、找相似和恢复；`0.1.9` 已复验 E01 | 真实来源挂单操作归入 3、4。 |
| 7 剧情与竞速 | 章节、地图、路线和节点已有编辑入口；历史分页和统计有同版对照；`0.1.9` S01 导入→改节点和路线→保存→冷开→导出通过 | 真实 `Client.txt` 长测、计时和跟随。 |
| 8 天赋与分析 | 多 Spec、重做、形态切换、图表、PNG、图片复制及 DPI 各有专项 | `0.1.9` 图片复制和快切均通过；DPI 已验范围为 125% 单屏及 125%／100% 双屏。 |
| 9 助手 | 原生任务、流式问答、会话切换、快捷问答与模型连接，`0.1.9` A01–A02 已复验试穿／草稿／显式提交、取消和冷开、切端点时密钥与历史隔离 | 来源更新和授权实网另验。 |
| 10 通货行情 | 手选赛季、分类和搜索、排序、换算、同区同季缓存回退；[0.1.9 公开行情复验](evidence/windows-stage5-candidate-0.1.9-public-currency-2026-12-12.json)自动选中普通赛季 `conquerors`，444 条报价冷开一致 | 国服应用请求失败，独立请求的 559 条记录无有效报价；待恢复后核对新数据。 |
| 11 桌面与文件 | 缩放、诊断、显式文件交接、安装、升级、回退与故障恢复 | `0.1.9` 已复验 D01、D02 本机流程。真实 UAC、实际游戏目录探测、正式签名、独立 HTTPS 更新及失败恢复、发行入口与关联授权。 |
| 12 SuperPoE 账号 | [`AUTH_ENABLED = false`](../../src/engine/authConfig.ts#L2)，本地工作区可用 | 启用态不在本轮范围。集市登录仍需验收。 |

### 实时过滤器：37 行对照的解释

[原矩阵](live-filter-ui-parity.md#L28)第二列描述改动前的状态，不能把 `missing` 直接当作 NSH 缺口。按原行号分组；`0.1.4-installed-filter-*` 有 66 份通过、1 份锁屏受阻，同版另有快捷键通过记录。新建预览及复制另见 `installed-new-plan-preview`。这里按入口核对，不把收据数量等同于逐行通过。

| 原矩阵行号 | 结果和差异 |
| --- | --- |
| 30–41 | [方案库](../../native/nsh-preview/ui/LiveFilterPage.tsx#L135)有分组折叠、引导、行操作、分享、ZIP、暂停与间隔。Electron 来源只读与本地可编辑方案分开；删除方案保留托管文件，卸载独立确认。 |
| 42–46 | **目录语义有差异**：[Electron 自动探测](../../src/components/market/currency/filter/manager/ManagerInspector.tsx#L156)；[NSH 恢复默认](../../native/nsh-preview/src/live_filter.rs#L1256)清空首选目录，[未配置时扫描返回空](../../native/nsh-preview/src/live_filter.rs#L861)。D02 已决定分开：安装目录下的 `logs/Client.txt` 用于跟随，过滤器目录由用户选择，避免误装到游戏程序目录。仅枚举目录直属 `.filter` 文件；独立赛季模块按原矩阵移除，NeverSink 入口已有。 |
| 47–55 | 清底滤、跳过名单、规则拖动与键盘、引导、摘要、帮助、条件锁定、价格换算和预设画廊均有原生路径，见[规则编辑器](../../native/nsh-preview/ui/LiveFilterRuleEditor.tsx#L574)。 |
| 56–61 | 光柱／图标使用结构化选择；颜色、声音、掉落与[三页签正文预览](../../native/nsh-preview/ui/LiveFilterPreview.tsx#L52)、新建复制有路径。底滤自定义音效复用受原矩阵限制，不等同于规则自定义音效。 |
| 62–66 | 命令面板、检查器、方案时间、保存／预览快捷键与状态栏已有专项；真游戏加载另验。 |

## 收尾顺序

1. **`0.1.9` 本地集中复验已完成**：B01–B03、P01–P02、M01–M03、A01–A02、E01、S01、D01–D02。真实环境待验项见上表。
2. **分开处理交易的三种查询**：M01 通用官网筛选、P01/P02 普通查价、已有「找到更好」加权查询。P2 取舍见上表。
3. **沿用 `0.1.9` 冻结包**。复验前核对散列。本机仅继续不依赖游戏的官网和行情验证，发行条件按[发布清单](nsh-migration-plan.md#L200)处理签名和更新渠道。
4. **已排除项不重新排队**：本机真实 PoE2 客户端联调（表内实机项保留为覆盖边界）、Apple Silicon 验证、`0.1.3` 安装版 WinHTTP 503、`0.1.4` 安装版 WeGame 原生 HTTPS 回环均按既有决定跳过，不计通过。参考站和 KOOK 外部打开、取消外站注入按钮为架构决定。跳过本轮 Authenticode 验证不代表正式签名或更新渠道已放行。
