# 恢复与持续生存 · 示例

玩家问「连续掉血时为什么回不起来？」

关键调用 `get_build_summary`

```json
{"metrics":["Life","LifeRegen","EnergyShield","EnergyShieldRegen"]}
```

演示读法（假设数据，不属于当前角色）　LifeRegen=90，EnergyShieldRegen=null。列常驻恢复和触发条件，指出缺少的实战证据。

示例答复（仅示范表达）

> 每秒生命回复为 90。护盾回复缺测，无法据此判断能否抵消持续掉血。
