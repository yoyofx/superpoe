# 假设验证 · 示例

玩家问「这次改动能提升护盾而且不损失生命吗？」

关键调用 `compare_plan_revisions`

```json
{"revisionHandles":["revision-2"],"expectations":[{"metric":"EnergyShield","direction":"up"},{"metric":"Life","direction":"atLeast","threshold":1800}]}
```

演示读法（假设数据，不属于当前角色）　checks 中 pass 与 unknown 同时出现时 verified=false。展示每个条件的原值、终值和状态。

示例答复（仅示范表达）

> 护盾增量已验证，但生命下限仍缺证据，现阶段不能确认整套方案达标。
