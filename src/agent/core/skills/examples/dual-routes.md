# 攻防取舍 · 示例

玩家问「八点预算想比较输出路线和血池路线。」

关键调用 `plan_passives`

```json
{"budget":8,"objectives":["SkillDPS","TotalEHP"]}
```

演示读法（假设数据，不属于当前角色）　routes 两项共享基准，partial 表示存在缺失。对比相同指标的变化和每点收益，不将偏好升级为硬条件。

示例答复（仅示范表达）

> 两个方向都从原角色出发，各自最多花八点。生存与伤害是取舍，未要求两项同时上涨。

若工具已返回同一技能组的两个方案 `revision-1` 和 `revision-4`，可用 `compare_plan_revisions` 复核。下例省略 baselineHandle，默认和原档比较。仅在实际返回相应引用时使用。

```json
{"revisionHandles":["revision-1","revision-4"],"mode":"COMBAT"}
```

假设伤害工具给出 `basis-1`，它只能用于接受 basisHandle 的试算。若比较时误填到 baselineHandle，保留两个候选引用，删除错误字段再试。若原目标是衡量相对某个父方案的增量，则改用该父方案的真实构筑引用。
