# 模型调用工具时为什么会卡住

[五题实测](pi-five-live.md) · [历史复核](task-audit/live.html) · [工具设计](agent-tools.md) · [Pi 调研](pi-runtime-study.md)

## 结论与范围

应先统一工具输入、业务结果和专业知识的加载方式，再比较执行器。发现的问题包括同一条件在不同工具中行为不一致、模型得先调用才能读到规则、部分结果不够回答原问题。现有材料不能把历史失分按比例分摊给模型、执行器或工具。

检查了工具清单 47 项、12 个章节和编译后的原工作台首轮请求。用本地占位依赖截取工具声明，不发模型或市场请求。N 为无构筑、允许联网与装备库；L 为有构筑、关闭联网和装备库；A 为有构筑、允许联网和装备库。两种构筑配置都声明鞋和项链两个槽位、允许更新、提供树和知识目录。用来探测注册条件，不表示后端均可用。与仅提供部分工具的 Pi 五题隔离脚本分开看。

| 样本 | 首轮可见入口 | 工具 JSON 字符数 | 带顶层参数的入口 | 顶层参数均无字段说明的入口 |
| --- | ---: | ---: | ---: | ---: |
| N | 14 | 7432 | 未统计 | 未统计 |
| L | 39 | 26089 | 34 | 26 |
| A | 51 | 40858 | 46 | 34 |

A 的 172 个顶层参数位置中 31 个写了独立 description。枚举、类型和函数描述仍能提供信息；这个数字只用于找检查重点。51 包括界面动作与 Skill，内部比较函数被包装。维持原样本只给单槽并关闭更新能力，A 降到 49。字符数并非 token 数。工具多本身不证明模型会退化。

历史批次 523612a5a340 的 288 条工具轨迹中，63 条带失败标记。含 invalid_arguments 14、invalid_goal 9、unverified_choice 7、invalid_refund_request 5、search_limit 5、select_damage_basis 4、ungrounded_constraints 4。包含重复尝试和正确拦截，且旧版曾把待选择算成功，不能当作当前失败率。

## 优先处理的调用障碍

| 优先级 | 真实约束与证据 | 建议的工具边界及验收标准 |
| --- | --- | --- |
| P0 伤害基准 | T24 省略技能组可能回 needs_choice；T26 省略时能自动试算，但传零伤害组仍可返回零收益路线；T44 需要组时直接报缺基准；T28 省略组会用空组复算。五题第 5 题先取到三条零伤害路线才另找 Spark。 | 给相关工具同一个可选基准引用，绑定构筑版本、技能、武器组和模式。已指定就验证，不擅自切换。缺省时提供有正伤害的暂定基准和理由。零伤害作为观测保留，禁止当作增伤排名依据。后续比较复用同一基准。 |
| P0 工具结果 | T15 仅收 slotName，底层默认 includeResistance=false，未指定基准且 Full DPS 不可用时回退 TotalDPS。第 3 题两次移除仅有 EHP 和 0→0，模型通过该接口无法补取三抗。 | 让单槽移除、换装和联合试穿共用指标集合与缺失原因。允许同一基准批量独立试算两个槽位，显式区分分别摘除与一起摘除。必须能核对三抗、有效生命、伤害及缺失项。 |
| P0 方案交付 | T26 普通路线只有 path 等字段，无实际花费和余点。第 5 题把 4 点说成 5 点。成长模式已有逐级余额。第 1 题调用 5 次查名均为空，隔离脚本缺 build.nodes，桌面快照支持节点表。 | 在路线里返回预算、实际消耗、余点、退点、逐点名称和效果，区分普通和武器组。由宿主渲染数字。缺节点表时返回明确状态或由已有树解析。四点路线的余点必须为一，禁止靠模型数数组。 |
| P0 失败与停止 | T38 和 T43 限流后可退化为 search_limit，T40 的证据不足已有 missing 和 hint。T42 以工具名判断完成，不区分同工具两次不同槽位。 | 一次调用返回完成、部分、可修复或已阻断，以及缺失字段、可用替代、重试条件。按子目标及对象核验。市场冷却后拒绝新查询，已取样本仍可分析。不要把空列表、禁用、未测和零值混用。 |
| P1 模式过多 | T26 单接口 14 个参数，新增、升级、洗点、武器组共用；T27 操作序列和直接天赋编辑互斥；T47 用 boss 布尔值切换两种不同实验。 | 对外按任务列出互斥模式和最小参数。升级传增量即可推导目标等级、上限与点数，洗点说明回收与可花点。T47 用命名模式区分首领对照和拆辅助。内部保留公共求解器。 |
| P1 声明与执行不同 | T28 数组声明上限 150，运行最多 3，还会把超限归到 unknown_revision。T29 两个数组声明上限均 150，运行时技能组 1–4、装备最多 96，且互斥。 | 从同一验证定义生成 schema 和错误消息。输入四个方案要告知上限及分批方式。互斥字段指明冲突路径。 |
| P1 工具选择与权限 | L 中 T10 仍可见，关闭装备库时 listEquipment 被替换成空数组。T21 返回 entityId 与短期 ref，T22/23 需要当前注册表的 ref，T45 又需要 ModItem ID。 | 关闭的入口应隐藏或返回 disabled。把可传递引用和用途写在结果对象，过期引用允许按稳定 ID 重查。禁止将不可用描述成查无数据。 |
| P1 粒度过细 | T38–41 的检索、取详情、试穿、排名适合探索，简单的预算换装仍需重复传条件。T36、T43 与分步市场流程还有互斥条件。 | 保留细工具供专家任务使用。常规问题可选用已有组合入口，统一共享目标与候选池，允许从组合结果继续细查。无需增加一套平行工具或按问句写路由。 |
| P2 素材与交付 | T29–35 连接图片、锚点、段落和幻灯片。生成草稿不证明文件已导出。 | 每步返回可引用对象、可修改范围、可用锚点和交付状态。锁定页面只允许调整未锁部分。 |

## Skills 逐章评估

原工作台按空段拆分第一段说明与后续正文。四个流程按依赖注册成可调用入口，另外八章由工具映射触发。通用系统提示已提前给出部分策略，但章节正文通常在执行之后才加入；同批后续工具也来不及看到。Pi 实验可选读全文，不能推断桌面版具有相同加载行为。

| 章节 | 发现与建议 |
| --- | --- |
| game_knowledge | 引用规则清楚。与优先查本地资料的通用提示统一，写清在线不可用时返回哪些本地证据。 |
| explain_build | 攻防参数已有示例。可选 topic 却要求注册时具备在线知识工具，L 中入口消失。按实际使用的可选能力降级。 |
| check_build | 与 inspect_build_health 直接重叠。体检应补充优先级判断和证据缺口，避免让模型把两次同源读取当交叉验证。 |
| market | 权重和真实收益区分清楚。补充单槽、联合换装与候选池的切换条件，限流后哪些操作仍可做。 |
| compare_equipment | 包装本地候选比较。明确当前穿戴、仓库引用、在线报价引用不能互换，并说明无仓库权限时的行为。 |
| craft | 已要求英文底材及 ModItem ID，补充如何从中文词缀查到可用 ID，及未知词缀时应停在哪一步。 |
| knowledge_checks | 增加 ref 和 entityId 的实例、有效期、资料版本冲突处理。 |
| damage | 规则强调一致性，但缺少没有主技能、零伤害、指定技能失效三者的差别。应在首次请求伤害数据前可见。 |
| supports | 新辅助替换的 supportOptions 写在第一段。桌面按章节注入时只用后续正文，其中仍强调只报告已插槽选项。要区分移除、启停和替换，统一前后段，覆盖 compare_supports。 |
| passives | 第一段仅说在副本重分配。加点、升级、洗点、保留核心及对比应各有最小输入和不可用示例，强调实际花费。 |
| optimization | 已禁止简单相加。补上跨轮 parentHandle、版本失效、原始与父副本两套差值。 |
| presentation | 已区分草稿和导出。补充全树与局部取图、锚点和局部修订的引用链。 |

建议技能统一包含适用与排除场景、最少输入、宿主默认项、可用工具及替代、完成证据、典型失败与恢复、一个成功和一个失败示例。首次选择前提供短说明，细节可按需读。关键约束在执行器内验证，避免依赖模型记住长提示。

## 怎么验证改造是否有效

保留原五题，不增加题目。先仅改变工具声明与返回，再加入技能说明，最后用相同工具和模型更换执行器。固定构筑、节点索引、配额及模型版本。按题记录首次有效调用、无效调用次数、重复失败、是否要人介入、证据完整性、实际交付和时延。样本少，只用于定位差异。当前未运行改造后的实验。

## 源码索引

- [工具暴露和章节注入](../../electron/agent/agentLoop.ts) · [章节拆分](../../electron/agent/agentSkillGuide.ts) · [流程依赖](../../src/agent/core/skills/skillRegistry.ts) · [技能正文](../../src/agent/core/skills/SKILL.md)
- [天赋和方案](../../electron/agent/projectTools.ts) · [体检及节点查询](../../electron/agent/agentBuildTools.ts) · [装备入口](../../electron/agent/agentWorkflowTools.ts) · [试穿指标](../../src/agent/core/tools/tryOnEquipment.ts)
- [集市](../../electron/agent/modelMarket.ts) · [目标记录](../../electron/agent/taskController.ts) · [知识引用](../../electron/agent/localKnowledge.ts) · [桌面快照](../../src/App.tsx)

## 工具声明附表

列出实际截获的顶层参数。N、L、A 对应上文样本。T13 被 skill_compare_equipment 包装。声明中必填项无法完整表示运行时的条件必填规则。

| 编号 | 入口 | 可见 | 声明必填 | 其他参数 |
| --- | --- | --- | --- | --- |
| extra | request_build | N | — | — |
| extra | design_build | NLA | — | — |
| extra | skill_game_knowledge | NA | — | topic, query |
| extra | skill_check_build | LA | — | — |
| extra | skill_compare_equipment | LA | slotName, ids | — |
| extra | skill_explain_build | A | focus | topic, skill, probe |
| T01 | lookup_game_knowledge | NA | topic | — |
| T02 | search_poe2db | NA | query | — |
| T03 | get_build_summary | LA | metrics | — |
| T04 | get_skill_breakdown | LA | — | query |
| T05 | get_damage_structure | LA | — | groupId, skillId |
| T06 | inspect_build_health | LA | — | — |
| T07 | compare_combat_scenarios | LA | — | — |
| T08 | compare_affix_investment | LA | dimension | query |
| T09 | find_build_passive | LA | query | — |
| T10 | search_equipment_library | NLA | root, query | — |
| T11 | inspect_equipped_item | LA | — | slotName |
| T12 | list_build_gems | LA | — | — |
| T13 | compare_library_candidates | — | — | — |
| T14 | simulate_build_plan | LA | — | itemId, slotName, groupId, gemIndex, gemEnabled, mode |
| T15 | evaluate_equipment_removal | LA | slotName | — |
| T16 | read_currency_market | NA | — | query |
| T17 | read_trade_results | NA | — | league, maxPrice, currency |
| T18 | lookup_trade_modifiers | NLA | query | — |
| T19 | prepare_trade_query | LA | slotName, mode | maxPrice, currency |
| T20 | prepare_build_update | LA | — | sections |
| T21 | search_entities | NLA | query | kind, source, version, limit, cursor |
| T22 | get_entity | NLA | ref | fields |
| T23 | get_related_entities | NLA | ref | direction, relation, limit, cursor |
| T24 | resolve_damage_basis | LA | — | groupId, parentHandle, scope |
| T25 | evaluate_passive_path | LA | budget, targets | basisHandle, refunds, locked, exclude, objective, groupId, parentHandle |
| T26 | plan_passives | LA | budget, objective | basisHandle, targets, refunds, locked, exclude, groupId, parentHandle, scope, allocation, refundCount, targetLevel, minimum |
| T27 | preview_plan_revision | LA | — | basisHandle, budget, targets, refunds, locked, exclude, objective, groupId, parentHandle, operations |
| T28 | compare_plan_revisions | LA | revisionHandles | baselineHandle, groupId, mode |
| T29 | capture_equipment | LA | — | slots, skillGroups |
| T30 | capture_passive_tree | LA | — | nodes, whole |
| T31 | annotate_asset | LA | assetHandle, anchor, label | — |
| T32 | compose_build_story | LA | sections | — |
| T33 | revise_story_section | LA | handle, id, body | title, markNodes |
| T34 | compose_build_deck | LA | storyHandle | — |
| T35 | revise_build_slide | LA | handle, id, body | title, markNodes |
| T36 | search_official_offers | A | minPrice | sort, slotName, currency, maxPrice, objective, basis, constraints, evidence, continuePrevious, targets, minGain, maxLoss, terms, rings |
| T37 | probe_modifier | LA | slotName, basis, name | — |
| T38 | search_market | A | slotName, currency, maxPrice | terms, minPrice, basis, sort |
| T39 | fetch_listings | A | refs | — |
| T40 | simulate_equipment | A | refs | objective, basis, constraints, targets, evidence, continuePrevious, minGain, maxLoss |
| T41 | compare_results | A | metric | refs, preferredRef |
| T42 | update_goal | NLA | checks, requirements | — |
| T43 | optimize_loadout | A | slots, currency, maxPrice, basis, preserve | — |
| T44 | optimize_build | LA | objective, budget, supports | parentHandle, groupId, locked, targets, refundCount, supportOptions, minimum |
| T45 | plan_craft | NLA | base, level, existing, targets | — |
| T46 | export_build_code | LA | — | parentHandle, groupId |
| T47 | compare_supports | LA | groupId, boss | — |
