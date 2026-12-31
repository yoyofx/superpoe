# Agent 专业构筑分析能力评估

[工具入口索引](analysis-inventory.md) · [五题与独立基准](five-acceptance.md) · [历史执行器实验](runtime-pair/README.md) · [失败回答与回执](tools-skills-source-review.md)

## 集市能力路由

工具可见性和执行条件由 `electron/agent/marketCapabilities.ts` 统一声明。模型决定意图和步骤，Runtime 根据当前请求的实际依赖开放能力。不能按用户文本强制执行购物流程，也不能用历史 BD 填充当前空快照。

| 能力 | 必要条件 | 证据边界 |
| --- | --- | --- |
| lookup_trade_modifiers | 联网偏好开启、当前区服词缀目录可用 | 只验证筛选词缀 ID |
| search_market | 联网偏好开启、官方搜索服务已接入 | 挂单、属性、价格和对应搜索链接。登录与限流问题单独反馈 |
| fetch_listings | 本次搜索返回的有效引用 | 读取当前任务的报价详情，不重复请求集市 |
| probe_modifier | BD 快照、可用装备部位、PoB 计算 | 当前装备的词缀收益，不要求联网 |
| simulate_equipment、compare_results、search_official_offers、optimize_loadout | 官方搜索、BD、装备部位和计算能力 | 仅基于实际试穿结果报告角色变化 |

无 BD 或不能试算时，`routeMarket` 从装备分类目录生成筛选范围，只支持价格排序。词缀白名单、预算、区服、赛季、去重和搜索次数仍然生效。报价不写入试穿候选，UI 标注未试穿，不得声称是对当前角色的提升。无结果、无法访问和未试穿分别处理。

新问题默认清空未固定的旧面板。只有手动固定时保留旧结果，历史问答仍可从右侧下拉列表切换。试穿面板标明快照名称、武器组和本轮时间。

验证入口为 agentDecisions.test.ts、agentResultModels.test.ts。Windows 可见开发实例中设置 SUPERPOE_TEST_NO_BUILD_MARKET=1 后运行 npm.cmd run test:agent:knowledge，可实测无 BD 的 3D 预算、35% 移速鞋搜索、读取挂单和报价卡。该测试会发起真实模型和官方集市请求。

## 判断摘要

最清晰的分界在于**谁负责验证结论**。本地已经能在给定技能、预算和下限后比较多个天赋方向。对「火抗是否常驻」「留下哪件更稳」这类问题，模型分别遇到了两种障碍：拿不到关键字段，或拿到了数据却把对象写反。两者不能用同一个原因解释。

上游 CLI 将单项预测验证、批量移除、交互效应、机制警告做成可检查的结果。它也有明确边界：验证一项指标不能证明整套构筑可靠，部分字段缺失时仍可能出现占位零值，CLI 的能力也不会自动出现在 MCP 客户端。没有同条件上游实测，不能判定哪套 Agent 总体胜率更高。

**证据口径**　上游为 [PoE2 固定提交](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/README.md)，本地为 HEAD d672e8f 上的工作区快照，含未提交文件。索引覆盖所有顶级声明，核心链路检查实现，外围功能按声明标注。场景为源码推演；实际数字只引用本地既有独立复算、回执及测时。未运行竞品、未重新调用模型或在线集市。本文不制定改造方案。

## 一、入口与执行边界

[MCP 注册表](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/register.ts#L14) 固定 10 项。下表省略 poe2_ 前缀。CLI 有 47 个顶级声明，含隐藏的 _daemon 和管理命令。两者存在重叠，不能相加统计分析能力。

| MCP | 关键输入、输出与限制 | 本地最接近的入口 |
|---|---|---|
| [import_build](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/build_tools.ts#L117) | 分享码、XML 或支持的 URL 转为缓存构筑 | 打开的快照、request_build；请求用户提供构筑与直接解析 URL 职责不同 |
| [diagnose_build](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/build_tools.ts#L224) | 缓存构筑，返回压缩诊断、版本与重点警告 | inspect_build_health、compare_combat_scenarios |
| [inspect_build](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/inspect_build_tool.ts#L150) | 单视图或最多三个共享预算的视图；独特物品和摘装需要槽位 | get_build_summary、inspect_equipped_item、list_build_gems 等分开读 |
| [what_if](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/what_if_schema.ts#L33) | build_id 加装备、树、技能、配置或切套；默认试算，提交有条件 | simulate_build_plan、preview_plan_revision 等，后续引用版本 |
| [export_build](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/export_build_tool.ts#L193) | 分享码、XML 或在线链接 | export_build_code 对应分享码 |
| [ground](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/ground_tool.ts#L74) | 机制事实卡、实测记录、引擎补丁；单查可核引擎，批查 1–10 词 | search_entities、get_entity、get_related_entities、在线资料查询 |
| [craft_and_item](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/craft_tool_schema.ts#L24) | 物品检查、制作检查、概率、规划、下一步、涂油和符文排名七个模式 | plan_craft 侧重普通稀有物品的条件检查 |
| [trade_and_regex](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/trade_regex_tool.ts#L55) | 交易链接、石板规划、石板及地图正则 | prepare_trade_query；实时商品另由 search_market 等承担 |
| [get_guide](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/guide_tool.ts#L194) | core、audit、craft、trade、mechanics 五个主题 | activate_skills 和工具调用后自动加载章节 |
| [submit_cookbook](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/cookbook_submit_tool.ts#L422) | 玩家验证的机制差异进入审核队列，提交不代表已采纳 | 关联表中未见对应审核流程 |

本地 [工具装配](../../electron/agent/agentTools.ts#L120) 依赖构筑、树、知识目录、在线策略和工作流服务。[目录](../../electron/agent/toolCatalog.ts#L35) 先隐藏展示、制作和优化域关联工具，再按激活结果展开。一个工具可属于多个域，例如 optimize_build 同时关联 supports 和 optimization。目录说明、首轮可调用、后续激活、执行成功是四件不同的事。activate_skills 只能展开已装配的工具，无法补出缺失的树或在线服务。

## 二、按玩家任务比较

每行从工具与输入、证据与准确性边界、指导与成本看同一个问题。成本指可见调用或内部计算规模，不推算上游耗时。后文的 U1–U7 为上游参考文档编号。

| 领域 | 上游工具与前提 | 本地工具与前提 | 返回证据与准确性边界 | Skill 与成本 |
|---|---|---|---|---|
| 构筑理解 | diagnose、audit 加技能、装备、配置 | 快照加 [摘要与结构](../../electron/agent/agentBuildTools.ts#L41) | 上游检查未模拟文本和配置，本地可查技能结构和词缀敏感度；敏感度不能单独证明机制生效 | U1 / explain_build；组合视图节省请求但共享输出预算 |
| 伤害归因 | ablate 指定对象种类、指标、配对范围 | [伤害基准](../../electron/agent/damageScope.ts)、get_damage_structure、compare_affix_investment | 删掉现有来源的损失与新增一单位词缀的增益不能互换；各项损失不可直接相加 | U5 / damage；全量移除随对象数增加，配对另计 |
| 防御诊断 | [深度审计](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/audit/deep_audit.ts#L438) 结合引擎配置、警告 | [体检和双模式](../../electron/agent/agentBuildTools.ts#L95) | 本地双模式缺各抗与最大承伤；未核实上游一条命令是否能同时返回两份完整面板 | U1 / check_build；本地双模式一次调用内循环两次 |
| 装备取舍 | inspect 的 item_ablate 指定槽位，CLI 另有 compare | [批量摘装](../../electron/agent/agentWorkflowTools.ts#L250) 要求已装备槽 | 同一原装逐件摘除；保留方案需按物品身份重新对应，换装与摘装含义不同 | U1、U5 / compare_equipment；本地一次 1–4 槽，分别试算 |
| 天赋规划 | tree plan、rank-wheels、prune、steiner、route 等 | [升级、退点、固定预算](../../electron/agent/projectTools.ts#L472)，可锁定、排除或指定目标 | 本地支持普通点与武器组分配；多目标寻路、最少连线和实测收益最大是不同目标 | U1、U7 / passives；本地默认至多试 10 条，宽搜 20 条 |
| 技能辅助 | [支持候选排行](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/supports/rank_supports.ts#L446) 与 ablate | [逐拆和首领](../../electron/agent/supportTrials.ts#L23) 需要确认技能组 | 新辅助替换排名与现有辅助重要性不同；本地输出 DPS 和每秒蓝耗，零 DPS 可能令整组无结果 | U5 / supports；两次首领条件加原连法和最多五次拆除 |
| 假设验证 | verify 指明变动、指标和预期方向 | [版本和约束](../../electron/agent/projectTools.ts#L324)、compare_plan_revisions | 上游返回 met、reason；本地可判下限和版本差异，未见通用方向断言 | U5 / optimization；一项断言不覆盖其它副作用 |
| 集市预算 | [trade recommend](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/trade/recommend.ts#L402) 需槽位和构筑，区服、预算决定候选 | [搜索、试穿、比较](../../electron/agent/listingPool.ts#L36) 用真实 refs、价格上限和基准 | 两边都有实际商品链路；未复算的挂牌不能证明提升，样本无解也不能推断全市场无解 | U4 / market；上游默认 fetch 20、limit 5，本地每批试穿 1–4 个 |
| 多目标优化 | extreme 有输入构筑和影子配置 | [optimize_build](../../src/agent/core/optimizeBuild.ts#L35)、optimize_loadout、版本比较 | 联合叠加复核与同一基线下独立两条路线回答不同问题；都没有全局最优证明 | U6 / optimization；本地分支排序后仅部分继续探索 |
| 从核心设计 BD | 开荒文档能描述分阶段构筑，extreme 主要优化已有输入 | [design_build](../../electron/agent/agentLoop.ts#L245) 可无快照调用，[本地设计器](../../src/agent/core/designer.ts#L556) 生成和计算候选 | 已有 BD 优化不能证明从零设计；生成可导入方案也不能证明升级全程可用 | U7 / design_build；用户一次请求可能触发多个候选计算 |
| 制作概率 | craft_odds、craft_plan_v2、craft_next_v2 | [plan_craft](../../electron/agent/agentTools.ts#L108) 需精确底材、等级、已有和目标词缀 ID | 本地权重、互斥组和位置检查不能推出整条制作链成功率或期望花费 | U2、U3 / craft；须先解析实体，模拟次数与工具调用数不同 |


## 三、算法与判断责任

### 路径的成本与收益

[本地路径搜索](../../src/agent/core/lab.ts#L325) 按已分配节点及隐式根的距离选候选，普通模式先取近处 160 项，宽搜混入远处候选。构造路径、去重，再按优先级和成本排序。进入试算循环后，超过 18 秒会停止开始下一次尝试，单次正在进行的计算仍可能更久。目标指标缺失或未达下限的方案被剔除，按目标增量保留前三。[双路线包装层](../../electron/agent/projectTools.ts#L503) 各取首个方案，保留 tested 和错误，但没有逐项转发底层 reachable、valid、stopReason。因而 partial 为否仅说明两边都有结果。

[上游 tree plan](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/tree/plan.ts#L240) 将 maxPoints 限制在 1–30，读取树、等级、拓扑与插槽占用，检查保护节点并评估可裁分支。[rank-wheels](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/tree/plan.ts#L51) 单独处理可达天赋圈的收益。[route](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/builds/tree_route.ts) 和 [steiner](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/builds/tree_steiner.ts) 是另外的入口。能把指定节点连起来，并不能回答哪组节点最适合当前角色。

```mermaid
flowchart LR
  A[同一快照和技能] --> B{玩家要解决什么}
  B -->|升级| C[只升级的对照组]
  B -->|固定点数| D[原级别对照组]
  C --> E[合法候选路径]
  D --> E
  E --> F[副本实测并检查下限]
  F --> G[在已测方案中排序]
  G --> H[说明余点、代价和未测范围]
```

### 证明某个因素有贡献

[上游 ablate](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/ablate/rank.ts#L272) 的组合交互量为「同时移除损失 − 分别移除损失之和」。正值说明一起移除比线性相加损失更大，仍不能单凭符号确定底层机制。配对基于抽样池。[质量标志](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/ablate/rank.ts#L366) 同时考虑执行完整度、跳过的候选和跳过的配对。

[verify](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/verify/expectation.ts#L93) 按变化方向和容差判断。缺一侧时 met 为假，reason 说明缺项，部分数值可被填成 0。实际测得没有提升、反向变化和没有数据都可能表现为 met 为假。[what-if](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/what_if/what_if.ts#L311) 的恢复警告又属于快照可靠性。三种事实需要分别读取。

```mermaid
flowchart TD
  A[固定快照、模式和技能组] --> B[只改变一个因素]
  B --> C{两侧指标齐全且快照可靠}
  C -->|否| D[结论未验证，保留原因]
  C -->|是| E[计算变化和容差]
  E --> F[核对预期方向]
  E --> G[检查资源、抗性等代价]
  F --> H[给出有条件的取舍]
  G --> H
```

### 多项改动叠加

上游 [extreme 执行器](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/extreme/orchestrator.ts) 在快照中审计、采集候选、组合试算，并在导出后核对状态。[七段流程说明](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/extreme-mode.md) 还描述了不同战斗配置、否决规则、贪心与回溯、分档报告。这里核对了调用链，未逐条实测七类否决规则。本地 [联合搜索](../../src/agent/core/optimizeBuild.ts#L35) 从候选连法与天赋分支继续试算，排序后仅取部分分支扩展；[装备预算搜索](../../src/agent/core/optimizer.ts#L46) 还按区服、赛季、币种、价格过滤。两个独立更换各提升 10%，不足以推导一起更换的收益。

## 四、Skills 和案例如何影响判断

上游 [主入口](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/SKILL.md#L46) 引导按需阅读七篇参考资料。MCP 的五个指南主题与这些文件没有一一对应关系。本地 [章节解析](../../electron/agent/agentSkillGuide.ts) 将每章首段作为简介，其余作为详细指导；[运行目录](../../electron/agent/toolCatalog.ts#L35) 根据显式激活或观察到已调用的工具载入内容。首轮选择可能只依靠简介、工具定义和系统提示，不能假定每次都读过所有案例。

| 上游参考资料 | 案例的作用 | 本地 [12 章](../../src/agent/core/skills/SKILL.md) 中的关联 |
|---|---|---|
| [U1 审计与模拟](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/audit-and-whatif.md) | 解释输入、退出码、未模拟文本和路径操作 | explain_build、check_build、compare_equipment、passives |
| [U2 物品与制作](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/craft-and-items.md) | 区分底材、词缀合法性和制作顺序 | craft、knowledge_checks |
| [U3 制作实例](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/craft-playbook.md#L71) | 忆念之戒按材料状态与失败回退分支展开 | craft 对应部分检查；未见同深度的流程案例 |
| [U4 集市与石板](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/trade-and-tablets.md#L8) | 将生命和抗性约束转成具体查询参数，区分降级结果 | market 另受系统提示和商品引用约束 |
| [U5 知识与验证](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/knowledge-and-verify.md#L17) | 区分命令成功与预测成立，讲解损失方向和跳过比例 | game_knowledge、knowledge_checks、damage、supports |
| [U6 综合优化](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/extreme-mode.md) | 列计算阶段、报告和应用边界 | optimization 通过版本句柄延续方案 |
| [U7 开荒](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/campaign-leveling.md) | 阶段构筑与升华选择 | passives 和独立设计入口；presentation 另处理图文与讲解交付 |

调用例子展示参数，业务实例展示决策，机制实测记录提供事实。[Cookbook](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/cookbook/README.md) 属于第三类。它们都不能当作模型已经独立通过相应题目的记录。

## 五、五题执行链对照

以下均从已有可用构筑开始。上游列为可组合入口的推演，未证明其能取回每个必需字段。本地列为可用路径，不代表每次模型都按此顺序运行。数值来自 [95 级控制组](five-acceptance.md)，不外推到玩家实际构筑。

| 场景 | 上游可能路径与不确定项 | 本地路径和核验点 |
|---|---|---|
| 升五级 | summary → tree inspect → rank-wheels 或 plan → what-if。未确认一个调用可构造「只升级」对照 | plan_growth 传 levels=5。EHP 5031.04 → 5178.58 → 5178.58；加点后的增伤不能连同升级的生存收益一起归功给节点 |
| 暴毙 | diagnose → audit → 配置试算。切某一增益与切整体计算模式未证明等价 | inspect_build_health 加 compare_combat_scenarios。物理、混沌单击承伤最低；独立复算火抗 44% → 75%，当前双模式回执不含该列。不能由 EHP 猜火抗 |
| 只能留一戒 | inspect items → 各槽 item_ablate 或独立摘装 → 确认同一基准。未验证每种输出都含三抗 | evaluate_equipment_removal 同传两个槽。摘左留右 4083.96，摘右留左 3732.83，留右多 351.14 EHP，火抗低 12 个百分点。若优先火抗，取舍可以变化 |
| 主力、首领与辅助 | skills → 固定组 → what-if config → ablate gem。尚未证实可直接对齐本地模式和每秒蓝耗 | resolve_damage_basis 选择最高实测组，compare_supports 分 boss 和 remove_each。首领对照用 EFFECTIVE，逐拆用 COMBAT。拆集中效应损伤害，拆 Zarokh's Refrain 耗蓝从 145.5 升至 461.6；两种重要性不同 |
| 固定五点攻防两路 | 两次不同指标的天赋候选 → 分别复算并验证不掉伤害。未证实默认禁用退点 | plan_passives 同传双目标与 preserve=SkillDPS。伤害例花 5 点，DPS 16389.245；生存例花 4 点，EHP 5813，DPS 11704.79。余 1 点不能解释为已证明无合法选择 |

**额外约束推演**　“升五级且生存不降”需要先固定生存定义。以 EHP 为例，相对原级别不降与相对升级后不加点不降，在这份样例中下限分别是 5031.04 和 5178.58。介于两者之间的结果对两个问题会产生相反判定。固定五点题的 preserve=SkillDPS 也不代表锁定全部防御指标。

## 六、可以确认的缺口与现有可用证据

| 层面 | 观察 | 归因边界 |
|---|---|---|
| 工具返回 | 既有 12 次防御题均取得模式对照，但缺无增益抗性 | 已确认该回执不足；未证明所有其它工具组合都取不到 |
| 推理解读 | 戒指题 8 次有回答，其中两次推荐与证据方向相反 | 同一工具已能按槽试算；不能把错误全归于计算引擎 |
| 搜索范围 | 技能基准候选最多 24，辅助逐拆最多 5，天赋有抽样与时间限制 | 有结果与覆盖所有可能性需分开 |
| 执行成本 | 历史空树本地技能批排 6.94 秒，逐组 22.68 秒；首领两种条件另耗 2.82 秒 | 单轮本地测量，批排与逐组口径有差异，不能当作对竞品的速度比较 |
| Skills 和 Runtime | 两执行器共享工具及领域指导，历史主组四项全过各 4/15，含限流和超时 | 无独立变量可拆出 Skills、工具或 Runtime 各自贡献，Pi 与 pob4agents 也不是同一比较对象 |

**本地已有的分析基础**　快照及技能基准能约束比较对象；原装独立摘除能保留对照；升级三态能分离等级收益；同基准双路线能表达硬下限；真实商品引用能连接预算与试穿；版本、天赋图和装备图能让用户核查结果。以上是已存在的组成能力，不等同于整条对话稳定通过。

**仍未确定**　竞品在相同 XML、树版本、计算配置下能否复现五题数值，任一方在真实玩家构筑分布上的成功率，以及示例文本对模型判断的独立影响，均没有本轮实测依据。因此本报告不提供综合排名或百分制评分。

