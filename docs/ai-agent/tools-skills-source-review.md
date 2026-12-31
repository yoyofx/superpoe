# 从失败回答反查工具和 Skills

范围为[双执行器对照](runtime-pair/index.html)的 48 条正式运行，追加复核单列。本次阅读两个项目固定提交，复算使用本地 PoB。没有运行竞品模型，同一批实测也不能分离工具与 Skills 各自贡献的比例。

## 一、防御题要返回两套完整面板

12 次正式回答都取到了状态对比。检查保存的回执，单行只有 mode、skillDps、fullDps、averageHit 和 ehp。模型即使选对工具也看不到无增益火抗。当前 [体检与模式对照](../../electron/agent/agentBuildTools.ts#L95)分别计算面板和两种状态，[体检 Skill](../../src/agent/core/skills/skillRegistry.ts#L89)只转发单次体检。

- [Foundry 导入](https://github.com/11wonder/poe2-foundry/blob/15b26f70a88870ec379c6acb9d44238dd5fa5ecb/build_diagnosis.py#L1078)区分面板缺失与已失效，[诊断提示](https://github.com/11wonder/poe2-foundry/blob/15b26f70a88870ec379c6acb9d44238dd5fa5ecb/build_diagnosis.py#L1720)传达缺失边界。
- [pob4agents 诊断摘要](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tools/diagnose_projection.ts#L161)优先保留警告，压缩时保留抗性问题、机制缺口等。以上均不能证明它们已解决本项目的双状态问题。

**改法**　提取一个读取防御指标的函数，让 T03/T06/T07 同源。沿用 compare_combat_scenarios 已经取得的两次结果，分别带回四抗、面板上限、未封顶总值、五类最大承伤、EHP 和缺项。返回按百分点计算的变化。某状态失败仍展示另一侧，不伪造零值。默认 75% 单列，不能顶替角色上限。共用同一快照和技能配置的读取缓存。

**Skill 和验收**　要求解释会改变优先级的状态差异。样例火抗 44% → 75%，变化 31 个百分点。不足以断定是哪种增益造成。对照卡显示两列，回答须指出火抗依赖状态。增加两侧相等、只缺上限、单侧失败的契约测试。不要把样例数值写入提示词。

## 二、摘除动作与保留方案分开

8 次取得回答，出现两次证据与推荐方向相反。[现有执行器](runtime-pair/91b57a65.json)与 [Pi](runtime-pair/112fc327.json)都将右戒占优说成应保留左戒。[另一次](runtime-pair/ff8db3e8.json)把相对原装的损失当成两方案差额。[当前摘装工具](../../electron/agent/agentWorkflowTools.ts#L250)返回 removed、result、missing，仍要由模型推导保留对象和比较方向。

- [Foundry 汇总提示](https://github.com/11wonder/poe2-foundry/blob/15b26f70a88870ec379c6acb9d44238dd5fa5ecb/multi_agent.py#L553)要求根据已有报告交叉核验。提示有帮助，但无法保证对象对应正确。
- [pob4agents 槽位归因](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/packages/analyzer/src/compare/compare_slots.ts#L26)把主对照物品、槽位、计算方式、差值和需求并列；[Lua 内核](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/assets/lua/compare_slots_kernel.lua#L2)区分普通替换与摘装、授予技能、联动槽等情况。槽位归因不能直接等同于选择要留下的物品。

**改法**　保留单槽和批量独立摘装。仅在确实为二选一时生成明确的两方案表。每行以稳定方案 ID 关联保留物品、移除物品、快照和伤害基准。槽名和物品 ID 同时保留，防同名和换位。宿主算两套差值，分别标为相对原装和方案 A 减方案 B。界面推荐标题和正文中的物品引用由同一 ID 渲染。第三戒或其它槽不能按左右取反。模型选择目标和取舍，宿主核验引用、数值方向和硬约束。若有冲突只要求修正决策，沿用计算结果，仍冲突时保留表格并标明无法确认推荐。

**Skill 和验收**　先说明保留对象，再说明代价。样例留右比留左多 351.14 EHP，火抗少 12、冰抗多 6、雷抗多 42 个百分点。优先火抗可以得出不同取舍，不能反转比较事实。交换左右、同名戒、单侧失败、零伤害、用户改为保火抗都要核对。禁止通过解析自然语言里的左右关键词硬改答案。

## 三、最高技能与首领试算先消除重复

正式主组第 4 题 3 次限流、3 次超时；原档 5 次超时、1 次回答。仅凭此前请求时间戳不能把模型耗时和计算耗时拆开。下表为另做的本地单轮测量，单位秒，不含模型、UI 和启动。

| 样例 | 现有批排 | 逐组 COMBAT | 两次首领条件 | 原连法及五次拆辅助 | 临时 COMBAT 批排 |
|---|---:|---:|---:|---:|---:|
| 95 级空树 | 6.94 | 22.68 | 2.82 | 8.38 | 7.29 |
| 98 级原档 | 8.07 | 23.24 | 2.81 | 9.37 | 7.82 |

[现有排序](../../native/pob-lua-runner.lua#L1403)写死 EFFECTIVE。[最高组选择](../../electron/agent/damageScope.ts#L26)先排序，再对候选逐组调用 COMBAT，最多 24 组。以空树 Firestorm 为例，批排 7608.11，COMBAT 实测 11704.79。现有实现只用前者排试算顺序，因此不能说它直接把错误 DPS 当作答案。

本次只在临时目录复制 Lua runner，限定 rankSkills 内将模式改为 COMBAT。两份样例各 6 个正伤害技能组和独立逐组结果一致。另用 [Infernalist](five-infernalist.json) 复核，14 组原始值一致，但其中 3 组未启用武器组 1，不能进武器组 1 排行。仅限上述实验。两份风暴样例的批排加逐组步骤若只做一次同模式批排，理论差约 22–23 秒，未含额外校验，不能视为实测端到端提速。

- [pob4agents 辅助候选内核](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/assets/lua/support_rank_kernel.lua#L507)在同一会话中评估，恢复原组，返回前后基准、漂移和耗时。它的辅助候选排行与我们逐颗摘除的任务有区别。
- [Foundry 技能关联](https://github.com/11wonder/poe2-foundry/blob/15b26f70a88870ec379c6acb9d44238dd5fa5ecb/skill_links.py#L7)做目录关联清理，不能作为伤害证据。[pob4agents 技能指南](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/skill/references/audit-and-whatif.md#L31)区分基线和未模拟影响，适合借鉴。无需引入新的专家调用链。

**改法**　为批排新增可选模式，保持既有消费者默认行为。先过滤武器组，按模式、配置、角色、技能分段和快照缓存。最高组走一次同模式批排，加一次赢家独立复核。逐项保留有效、零值、未加载和未覆盖状态。如果结果不一致或存在召唤物、触发、技能分段无法对齐等情况，回退逐组。当前批排只读取玩家输出，不能盲替代自动选择伤害主体的详细计算。仅需默认主技能时不跑全排行。

**Skill 和验收**　沿用 compare_supports 的两种实验，返回结构化结果、每行耗时和恢复校验。EFFECTIVE 只比非首领和普通首领，COMBAT 独立拆每颗，回复和消耗分列。请求进入、排队、PoB、模型和渲染分别计时。100 秒内若来不及完成，展示已测项、未测项和原因。限流另计，不能承诺计算优化能消除限流。

## 验收顺序

先补两态证据，再对齐保留对象和结论，最后优化批排。每次只改一个层面，先跑固定快照契约检查，再重放同五题。记录每题是否完整、重复试算、模型调用数及分段耗时。不要把历史 0/5、2/5、3/5 的变化解释成可相加的净提升。以上均为设计与测量，未修改运行时代码。
