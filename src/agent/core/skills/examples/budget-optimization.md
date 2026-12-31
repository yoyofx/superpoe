# 组合预算 · 示例

玩家问「项链和手套共七神圣，想增加有效生命，火抗别掉，最多损失 5% 伤害。」

关键调用 `optimize_loadout`

```json
{"slots":["Amulet","Gloves"],"currency":"divine","maxPrice":7,"basis":"current","objective":"TotalEHP","maxLoss":5,"preserve":["FireResist"]}
```

演示读法（假设数据，不属于当前角色）　upgrades 带组合 cost、物品与变更。给出总成本、最终值和不通过原因，不承诺仍在售。

示例答复（仅示范表达）

> 两件单独穿都合适也不代表合穿可用。最终看同一副本的总价与火抗，确认伤害不低于原来的 95%，再比较有效生命。
