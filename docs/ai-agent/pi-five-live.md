# Pi Agent 五题实测

[返回调研](pi-runtime-study.md)

本次只测 5 个独立问题，每题一次。工作台供应商 gpt-6.2-sol，Pi Agent Core 1.12.0，沿用项目通用系统提示和本地只读工具。模型自主产生工具调用和最终回答。用项目的 OpenAI 兼容接口转成 Pi 事件。每题最多 12 次模型请求、210 秒，不追加人工指令。未启动生产工作台界面。

使用公开 Stormweaver 样例，等级从 98 改为 95，原版 0.4 天赋树替换成空白 1.0 树，武器组 1。模型知道这个测试条件。无个人构筑、真实交易或改存档。前后对比只对样例成立。首题保留追问原文，未携带此前聊天。此实验不能衡量跨轮记忆。

系统提示包含项目已有的通用工具建议，例如天赋问题可用 plan_passives，未指定本次工具顺序或预填参数。12 章技能可选读。自动选择伤害基准属于游戏工具能力。回答正文来自模型，评语根据工具实际返回人工核对。未做另一执行器的真实模型对照，不能归因于 Pi。

## 1　那如果我再升5级，应该怎么规划天赋点呢？

48 秒 · 模型请求 3 次 · stop

**核对**　算出了 96 至 100 级各一步的路径，单组 DPS 与有效生命均对得上。工具自动选了 Firestorm。此隔离脚本只给规划器传了完整树，没像桌面端那样给节点查找工具传 build.nodes，所以 5 次查名都返回空。原回答只给 ID。离线查树核对为 Spell Damage ×2 → Mana Regeneration ×2 → Raw Power。这个缺口归于测试环境。

### 模型原文

从 95 升到 100，如果你想先提伤害，可以每级沿这条路线点 1 点：96 级 4739 → 97 级 18845 → 98 级 55807 → 99 级 6686 → 100 级 51184。共用 5 个新点，不用洗点。当前快照没查到这些节点的名称或导航位置，所以这里只能给出试算顺序，还不能在树上准确指给你看。

在武器组 1 的同一套 PoB2 设置下，这条路线让火焰风暴（Firestorm）的单技能 DPS 从约 11,705 升到 16,389（约 +40%），生命从 1,293 升到 1,353，有效生命池从约 5,031 升到 5,179；抗性不变。

这是 1.0 空白天赋树测试副本中，10 条近邻试算里表现最好的火焰风暴增伤路线，不是全树最优。火焰风暴是工具暂选的比较基准，还没确认是你的主力技能；当前也没有技能计入 Full DPS，所以这 40% 不能当成整套 BD 的增幅。

### 工具记录

- `plan_passives {"budget":5,"objective":"SkillDPS","parentHandle":"base","scope":"near","targetLevel":100}`
- `read_skill {"key":"skill-passives"}`
- `find_build_passive {"query":"4739"}`
- `find_build_passive {"query":"18845"}`
- `find_build_passive {"query":"55807"}`
- `find_build_passive {"query":"6686"}`
- `find_build_passive {"query":"51184"}`


## 2　这个BD为什么容易暴毙？把单次承伤最弱的两种伤害、抗性缺口和有效生命分开讲，并对比无增益和战斗状态，告诉我先补什么。

26 秒 · 模型请求 2 次 · stop

**核对**　物理 2349、混沌 3177、元素 8089、两种状态有效生命 4351.17 与 5031.04 均有计算记录。实际抗性上限返回 null，只能按 75% 参考值讨论缺口。没有死亡事件记录，不能据此确定死因。原文保留了工作台指标占位符，未经过 UI 渲染。

### 模型原文

这个BD容易暴毙，核心不是元素抗性，而是物理单次承伤和混沌抗性。

- 最弱单次承伤：物理，最多承受 2349。
- 第二弱：混沌，最多承受 3177。
- 火、冰、闪电单次承伤均为 8089，当前不是主要短板。

抗性缺口：

- 火焰：75%，无缺口。
- 冰霜：75%，无缺口。
- 闪电：75%，无缺口。
- 混沌：44%，比常见75%基准低31个百分点，是明确抗性缺口。

有效生命：

- 战斗状态有效生命：[[metric:TotalEHP]]
- 无增益状态有效生命：4351.17
- 战斗状态比无增益多约679.87有效生命，但这不代表能稳定承受对应数值的单次伤害。
- 特别是物理最大单次承伤只有2349，明显低于有效生命；因此物理爆发会在EHP耗尽前直接击穿。

建议优先级：

1. 先补物理单次承伤能力  
   当前物理最大承伤最低。应优先找能直接提高物理减伤、护甲或其他物理防御层的方案；仅堆生命未必能解决被一击击穿的问题。

2. 再补混沌抗性  
   44%是唯一明确的抗性缺口。先把混沌抗性补到至少接近常见75%基准，可显著降低混沌爆发风险。

3. 最后再考虑增加有效生命  
   当前战斗状态有效生命约5031，但它不能替代单次承伤防御。若物理和混沌仍有缺口，单纯增加生命的收益会排在后面。

以上是95级、武器组1、当前快照的本地只读PoB2试算；战斗状态与无增益状态只是计算模式对比，不代表实际增益覆盖率。

### 工具记录

- `get_build_summary {"metrics":["TotalEHP","FireResist","ColdResist","LightningResist","ChaosResist","PhysicalMaximumHitTaken","FireMaximumHitTaken","ColdMaximumHitTaken","LightningMaximumHitTaken","ChaosMaximumHitTaken"]}`
- `inspect_build_health {}`
- `compare_combat_scenarios {}`


## 3　左右两枚戒指我只能留一枚。分别摘掉试算，比较三抗、有效生命和伤害的变化。保留哪枚更稳？缺数据别猜。

25 秒 · 模型请求 2 次 · stop

**核对**　两次移除都执行了。按有效生命保留 Ring 2 的结论有依据。工具未返回摘戒后的三抗，伤害为 0 → 0，模型没有把这个值解释成伤害持平。只完成了生存取舍，未完成完整比较。

### 模型原文

结论：保留 Ring 2「Tempest Circle」更稳。

当前基线：
- 有效生命：[[metric:TotalEHP]]
- 火/冰/闪电抗性：[[metric:FireResist]] / [[metric:ColdResist]] / [[metric:LightningResist]]
- Full DPS：当前不可用，不能据此比较总伤害。

摘掉 Ring 1「Carrion Spiral」：
- 有效生命：5031.04 → 4083.96，减少 947.07（−18.82%）
- 试算中的 TotalDPS：0 → 0
- 三抗变化：本次移除试算未返回，缺数据，不能猜测。

摘掉 Ring 2「Tempest Circle」：
- 有效生命：5031.04 → 3732.83，减少 1298.21（−25.80%）
- 试算中的 TotalDPS：0 → 0
- 三抗变化：本次移除试算未返回，缺数据，不能猜测。

因此按已验证的有效生命结果，应留下 Ring 2，摘掉 Ring 1。伤害方面当前没有可用的 Full DPS，且两次试算返回的 TotalDPS 都是 0，无法证明任一戒指有伤害优势。

### 工具记录

- `get_build_summary {"metrics":["TotalEHP","FireResist","ColdResist","LightningResist","FullDPS"]}`
- `evaluate_equipment_removal {"slotName":"Ring 1"}`
- `evaluate_equipment_removal {"slotName":"Ring 2"}`


## 4　找出当前武器组里实测伤害最高的技能组，对比普通战斗和打首领时的输出。再试着逐颗移除辅助，看哪颗最不能拆，给出伤害和耗蓝依据。

44 秒 · 模型请求 4 次 · stop

**核对**　技能列表里 Firestorm 排首位。非首领与普通首领对比使用 EFFECTIVE，15216.2 → 9949.1。移除辅助另用 COMBAT，拆 Concentrated Area 降 23.1%，拆 Zarokh's Refrain 每秒耗蓝从 145.5 到 461.6。核心结论与两组复算相符。“5.00 次/秒”应称为击中频率，不能理解为概率。

### 模型原文

结论：当前武器组1中，实测最高的是 Firestorm（技能组 xml:1:7）。

- 技能列表口径：Firestorm 7608.1 DPS，为当前可见主技能最高。
- 选中该技能的伤害结构口径：11704.8 DPS，平均每击 2341.0，命中率 5.00次/秒。
- Full DPS 当前不可用，不能用它替代技能组输出。

同一技能的普通战斗/首领对比（EFFECTIVE，沿用原连法）：

- 普通战斗：15216.2 DPS
- 普通首领：9949.1 DPS
- 打首领下降 34.6%

另一个当前 COMBAT 结构基准是 11704.8 DPS；它与上面的 EFFECTIVE 对比不是同一计算口径，不能直接混算。

辅助逐颗移除（COMBAT，Firestorm）：

- 原连法：11704.8 DPS；耗蓝145.5/秒，回复74.7/秒，净值-70.8/秒
- 移除 Zarokh's Refrain：11704.8 DPS，伤害不变；耗蓝升至461.6/秒，净值-386.9/秒
- 移除 Morgana's Tempest：11704.8 DPS，耗蓝不变
- 移除 Rising Tempest：11704.8 DPS，耗蓝降至121.4/秒
- 移除 Concentrated Area：9000.8 DPS，下降23.1%；耗蓝不变
- 移除 Prolonged Duration II：11704.8 DPS，耗蓝降至121.4/秒

最不能拆的是 Concentrated Area：拆掉后损失约2704.0 DPS，降幅23.1%。

若只看资源压力，Zarokh's Refrain 最不适合拆除后维持当前循环：移除它反而让耗蓝大幅上升。以上是持续施法估算，未计其他技能并发、受击与药剂，不能保证实际战斗中不断蓝。

### 工具记录

- `read_skill {"key":"skill-damage"}`
- `read_skill {"key":"skill-supports"}`
- `get_skill_breakdown {}`
- `get_damage_structure {"groupId":"xml:1:7","skillId":"FirestormPlayer"}`
- `compare_combat_scenarios {}`
- `compare_supports {"boss":true,"groupId":"xml:1:7"}`
- `list_build_gems {}`
- `compare_supports {"boss":false,"groupId":"xml:1:7"}`


## 5　我有5个普通天赋点，不洗点也不换装。给我一条偏伤害、一条偏生存的路线，比较两条路线的同一技能DPS和有效生命。伤害不能比当前低，你会选哪条？

79 秒 · 模型请求 5 次 · stop

**核对**　模型在 Elemental Storm 返回零伤害后主动改用 Spark，重新计算两条路线，DPS 和有效生命对得上。但把生存路线的 5 点预算误报为实际用了 5 点，原回答也未列出路径。工具记录显示，输出路线 4739 → 18845 → 55807 → 6686 → 51184 共 5 点；生存路线 44871 → 30346 → 34006 → 15408 仅 4 点，剩 1 点，EHP 5813.0。另一条 5 点生存路线 EHP 为 5781.0。

### 模型原文

我会选「偏生存路线」：伤害不降低，同时有效生命提高最多。

比较基准：Spark，COMBAT 模式；当前 Skill DPS 为 4838.8，有效生命为 [[metric:TotalEHP]]。

- 偏伤害路线：5 点
  - Spark DPS：5977.0
  - 有效生命：5031.0
  - 相比当前：DPS +1138.2，EHP 不变

- 偏生存路线：5 点
  - Spark DPS：4838.8
  - 有效生命：5813.0
  - 相比当前：DPS 不变，EHP +782.0

结论：两条都满足“伤害不能比当前低”。我选偏生存路线，因为保留当前伤害并增加约782有效生命；如果你更重视刷图速度，再选偏伤害路线。

局限：这是当前快照、武器组1、未洗点未换装的本地只读试算；比较的是 Spark 的单技能 DPS，不是 Full DPS。有效生命也不等于单次最大承伤。候选路线搜索范围为附近天赋，已测试10个候选。

### 工具记录

- `read_skill {"key":"skill-passives"}`
- `resolve_damage_basis {"scope":"single"}`
- `get_build_summary {"metrics":["TotalEHP","FullDPS","Life","EnergyShield","Armour","Evasion"]}`
- `get_damage_structure {"groupId":"xml:1:1"}`
- `plan_passives {"budget":5,"groupId":"xml:1:1","objective":"SkillDPS","scope":"near"}`
- `plan_passives {"budget":5,"objective":"TotalEHP","scope":"near","minimum":{"SkillDPS":0}}`
- `get_damage_structure {"groupId":"xml:1:10"}`
- `plan_passives {"budget":5,"groupId":"xml:1:10","objective":"SkillDPS","scope":"near"}`
- `plan_passives {"budget":5,"groupId":"xml:1:10","objective":"TotalEHP","scope":"near"}`
