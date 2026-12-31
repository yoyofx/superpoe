# 装备贡献 · 示例

玩家问「我的头盔和项链哪件对生存影响更大？」

关键调用 `measure_contributions`

```json
{"kind":"slots","candidates":[["Helmet"],["Amulet"]],"metric":"TotalEHP","pair":true}
```

演示读法（假设数据，不属于当前角色）　rows 中单件损失为正，合拆损失更大。列两项单独损失和交互项，勿直接折算市场价格。

示例答复（仅示范表达）

> 头盔和项链都影响生存。合拆后还要检查属性门槛，避免把连锁失效全部归到某一件。
