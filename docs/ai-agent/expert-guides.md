# 构筑分析指南与案例目录

[开发清单](TASKS.md) · [内置 Skills](../../src/agent/core/skills/SKILL.md) · [读取工具](../../electron/agent/analysisGuides.ts) · [案例契约测试](../../src/engine/agentGuides.test.ts)

## 方案基准和引用

[计算核验](../../src/agent/core/skills/verification/calculation.md)记录独立试算、增量比较、升级与节点收益的区分方式。[攻防路线案例](../../src/agent/core/skills/examples/dual-routes.md)演示省略基准字段的比较，以及误用伤害引用后的修正方法。

比较工具先解析引用再计算。如果把伤害依据填到比较基准，返回 `invalid_baseline_reference`、出错字段、收到的引用、可用构筑引用和纠正提示。已识别的伤害依据还会返回所属构筑、技能组和模式。候选引用错误单独指出数组下标。保留模型的选择权，程序不自动替换比较对象。

## 运行方式

工作台的模型通过 read_guide 选择本地资料。保留首轮工具定义和简短领域说明，按需加载方法、机制、案例及验证规则。已有游戏知识库继续负责技能、天赋、装备等实体定义。指南只解释如何分析，不能作为当前角色的实测结果。

```json
{"topics":["analysis/boss-dps","mechanics/triggers","verification/calculation"],"includeExamples":true}
```

一次 1–3 个主题，分析方法默认带同名演示案例。可关闭案例，之后再请求同主题补读。单次提问最多读取 12 份不同文件，每份最长 2400 字符。已加载的内容留在本轮工具消息里，再次读取返回已有标识。未知主题、文件路径和其他参数会被拒绝。单份资料缺失在 unavailable 中列出。读取不触发引擎计算、修改角色、购买或外部查找。它消耗普通工具预算，复杂场景可与数据查询同一轮发起。

## 34 个分析场景

| 方法 | 玩家问题与案例 | 对应机制 |
|---|---|---|
| [构筑体检](../../src/agent/core/skills/analysis/build-diagnosis.md) | [这套角色最先该补什么？](../../src/agent/core/skills/examples/build-diagnosis.md) | [defence](../../src/agent/core/skills/mechanics/defence.md) |
| [核心机制](../../src/agent/core/skills/analysis/core-mechanism.md) | [这个流派靠什么运转？](../../src/agent/core/skills/examples/core-mechanism.md) | [triggers](../../src/agent/core/skills/mechanics/triggers.md) |
| [依赖检查](../../src/agent/core/skills/analysis/dependency.md) | [拆掉这件装备为什么技能没了？](../../src/agent/core/skills/examples/dependency.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [首领输出](../../src/agent/core/skills/analysis/boss-dps.md) | [为什么清图很快，打首领却慢？](../../src/agent/core/skills/examples/boss-dps.md) | [damage](../../src/agent/core/skills/mechanics/damage.md) |
| [伤害瓶颈](../../src/agent/core/skills/analysis/damage-bottleneck.md) | [下一条伤害词缀堆什么？](../../src/agent/core/skills/examples/damage-bottleneck.md) | [damage](../../src/agent/core/skills/mechanics/damage.md) |
| [暴击收益](../../src/agent/core/skills/analysis/crit.md) | [该补暴击率还是暴击伤害？](../../src/agent/core/skills/examples/crit.md) | [critical](../../src/agent/core/skills/mechanics/critical.md) |
| [异常与持续伤害](../../src/agent/core/skills/analysis/ailment.md) | [单次伤害涨了，为什么点燃没变？](../../src/agent/core/skills/examples/ailment.md) | [ailments](../../src/agent/core/skills/mechanics/ailments.md) |
| [触发链](../../src/agent/core/skills/analysis/trigger-chain.md) | [触发技能为什么不稳定？](../../src/agent/core/skills/examples/trigger-chain.md) | [triggers](../../src/agent/core/skills/mechanics/triggers.md) |
| [投射物重叠](../../src/agent/core/skills/analysis/projectiles.md) | [多两枚投射物，单体也会翻倍吗？](../../src/agent/core/skills/examples/projectiles.md) | [projectiles](../../src/agent/core/skills/mechanics/projectiles.md) |
| [召唤物](../../src/agent/core/skills/analysis/minions.md) | [角色施法速度能提升召唤物输出吗？](../../src/agent/core/skills/examples/minions.md) | [minions](../../src/agent/core/skills/mechanics/minions.md) |
| [大击中诊断](../../src/agent/core/skills/analysis/survival.md) | [为什么血池看起来够大却经常被秒？](../../src/agent/core/skills/examples/survival.md) | [defence](../../src/agent/core/skills/mechanics/defence.md) |
| [抗性与上限](../../src/agent/core/skills/analysis/resistances.md) | [换装后总抗高了为什么还是脆？](../../src/agent/core/skills/examples/resistances.md) | [resistance](../../src/agent/core/skills/mechanics/resistance.md) |
| [恢复与持续生存](../../src/agent/core/skills/analysis/sustain.md) | [连续掉血时为什么回不起来？](../../src/agent/core/skills/examples/sustain.md) | [defence](../../src/agent/core/skills/mechanics/defence.md) |
| [法力循环](../../src/agent/core/skills/analysis/mana.md) | [技能按住几秒就断了，怎么排查？](../../src/agent/core/skills/examples/mana.md) | [resources](../../src/agent/core/skills/mechanics/resources.md) |
| [精魂保留](../../src/agent/core/skills/analysis/spirit.md) | [为什么装上新装备后光环开不了？](../../src/agent/core/skills/examples/spirit.md) | [resources](../../src/agent/core/skills/mechanics/resources.md) |
| [主力技能选择](../../src/agent/core/skills/analysis/main-skill.md) | [哪一组技能值得继续投资？](../../src/agent/core/skills/examples/main-skill.md) | [pob-limits](../../src/agent/core/skills/mechanics/pob-limits.md) |
| [辅助拆除](../../src/agent/core/skills/analysis/support-removal.md) | [哪两个辅助一起拆影响最大？](../../src/agent/core/skills/examples/support-removal.md) | [resources](../../src/agent/core/skills/mechanics/resources.md) |
| [辅助替换](../../src/agent/core/skills/analysis/support-swap.md) | [换一颗辅助能不能解决耗蓝而且保住伤害？](../../src/agent/core/skills/examples/support-swap.md) | [resources](../../src/agent/core/skills/mechanics/resources.md) |
| [装备贡献](../../src/agent/core/skills/analysis/gear-value.md) | [我的头盔和项链哪件对生存影响更大？](../../src/agent/core/skills/examples/gear-value.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [保留与替换](../../src/agent/core/skills/analysis/gear-choice.md) | [哪枚戒指更能保住冰抗？](../../src/agent/core/skills/examples/gear-choice.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [升级优先级](../../src/agent/core/skills/analysis/gear-upgrade.md) | [我应该先换武器还是换衣服？](../../src/agent/core/skills/examples/gear-upgrade.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [升级加点](../../src/agent/core/skills/analysis/growth.md) | [接下来四级想更稳，又不想损失伤害。](../../src/agent/core/skills/examples/growth.md) | [passives](../../src/agent/core/skills/mechanics/passives.md) |
| [天赋路线](../../src/agent/core/skills/analysis/passive-planning.md) | [普通点只有六个，能不能接到这个大点？](../../src/agent/core/skills/examples/passive-planning.md) | [passives](../../src/agent/core/skills/mechanics/passives.md) |
| [天赋贡献](../../src/agent/core/skills/analysis/passive-value.md) | [这串小点是不是浪费了？](../../src/agent/core/skills/examples/passive-value.md) | [passives](../../src/agent/core/skills/mechanics/passives.md) |
| [洗点优化](../../src/agent/core/skills/analysis/refunds.md) | [最多洗两点，怎样换到更多生存？](../../src/agent/core/skills/examples/refunds.md) | [passives](../../src/agent/core/skills/mechanics/passives.md) |
| [攻防取舍](../../src/agent/core/skills/analysis/dual-routes.md) | [八点预算想比较输出路线和血池路线。](../../src/agent/core/skills/examples/dual-routes.md) | [passives](../../src/agent/core/skills/mechanics/passives.md) |
| [集市搜索](../../src/agent/core/skills/analysis/market-search.md) | [两神圣内有什么便宜的手套？](../../src/agent/core/skills/examples/market-search.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [报价试穿](../../src/agent/core/skills/analysis/market-trial.md) | [前面找到的两件衣服哪件更划算？](../../src/agent/core/skills/examples/market-trial.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [组合预算](../../src/agent/core/skills/analysis/budget-optimization.md) | [项链和手套共七神圣，想增伤且火抗别掉。](../../src/agent/core/skills/examples/budget-optimization.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [跨领域优化](../../src/agent/core/skills/analysis/mixed-upgrade.md) | [换了这套装备后，再调整两点天赋会怎样？](../../src/agent/core/skills/examples/mixed-upgrade.md) | [pob-limits](../../src/agent/core/skills/mechanics/pob-limits.md) |
| [假设验证](../../src/agent/core/skills/analysis/verify-change.md) | [这次改动能提升护盾而且不损失生命吗？](../../src/agent/core/skills/examples/verify-change.md) | [pob-limits](../../src/agent/core/skills/mechanics/pob-limits.md) |
| [核心装备构筑](../../src/agent/core/skills/analysis/core-item.md) | [围绕我指定的暗金做一套可用的构筑。](../../src/agent/core/skills/examples/core-item.md) | [equipment](../../src/agent/core/skills/mechanics/equipment.md) |
| [核心天赋构筑](../../src/agent/core/skills/analysis/core-passive.md) | [能否围绕这个关键天赋重新构筑？](../../src/agent/core/skills/examples/core-passive.md) | [passives](../../src/agent/core/skills/mechanics/passives.md) |
| [分阶段构筑](../../src/agent/core/skills/analysis/leveling-build.md) | [这套毕业配置怎么过渡到成型？](../../src/agent/core/skills/examples/leveling-build.md) | [resources](../../src/agent/core/skills/mechanics/resources.md) |

## 机制与验证

- [伤害构成](../../src/agent/core/skills/mechanics/damage.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcOffence.lua)
- [暴击](../../src/agent/core/skills/mechanics/critical.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcOffence.lua)
- [防御与恢复](../../src/agent/core/skills/mechanics/defence.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcDefence.lua)
- [抗性](../../src/agent/core/skills/mechanics/resistance.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcDefence.lua)
- [异常状态](../../src/agent/core/skills/mechanics/ailments.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcOffence.lua)
- [触发与冷却](../../src/agent/core/skills/mechanics/triggers.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcOffence.lua)
- [资源与保留](../../src/agent/core/skills/mechanics/resources.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcDefence.lua)
- [投射物](../../src/agent/core/skills/mechanics/projectiles.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcOffence.lua)
- [召唤物](../../src/agent/core/skills/mechanics/minions.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcOffence.lua)
- [装备依赖](../../src/agent/core/skills/mechanics/equipment.md) · [本地引擎核对入口](../../public/pob-lua/Classes/Item.lua)
- [天赋与点池](../../src/agent/core/skills/mechanics/passives.md) · [本地引擎核对入口](../../public/pob-lua/Classes/PassiveSpec.lua)
- [引擎边界](../../src/agent/core/skills/mechanics/pob-limits.md) · [本地引擎核对入口](../../public/pob-lua/Modules/CalcPerform.lua)

- [计算核验](../../src/agent/core/skills/verification/calculation.md)
- [约束管理](../../src/agent/core/skills/verification/constraints.md)
- [结论审查](../../src/agent/core/skills/verification/conclusions.md)

## 更新与回归

当前维护基线为 PoB2 0.28.0 与 1.0 数据。机制页记录本地复核入口，不代表所有例外已经通过游戏实测。升级引擎或游戏数据时按上表查关联机制与方法，复查属性名称、计算模式、返回结构和物品例外。案例为假设数据，替换版本、技能组、装备槽、节点、报价和引用后再执行。方法和例子使用相同文件名；新增主题需同步读取白名单与目录测试。发布包使用 src/agent/core/skills/**/*.md，包含根入口和各层子目录。

### 真实对话抽查

沿用[五题控制组](five-acceptance.md)中的第 2 和第 4 题。真实模型和 LuaJIT，关闭在线搜索。暴毙题在约 33 秒内发起 3 次模型请求，自主读取 analysis/survival 和 analysis/resistances，并调用体检、双状态和摘要工具。首领题约 50 秒，5 次模型请求，选择直接使用技能工具，答出同口径首领下降 34.62%。后续增加了示例答复和两篇方法的条件分支。两次抽查验证工具选择与调用链，不能用来估算整体通过率或证明指南单独带来的增益。其余场景完成示例参数结构核对，未逐一付费实测。

