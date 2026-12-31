# 辅助替换 · 示例

玩家问「换一颗辅助能不能解决耗蓝而且保住伤害？」

先以 search_entities 确认候选在当前版本存在并且适用，再以 list_build_gems 获取实际插槽。下例名称只是参数占位。

关键调用 `optimize_build`

```json
{"objective":"SkillDPS","budget":0,"groupId":"xml:2:4","supports":true,"supportOptions":[[{"index":2,"skill":"Faster Casting"}]],"minimum":{"ManaBalance":0}}
```

演示读法（假设数据，不属于当前角色）　rejected 非空，plans 中有候选。给出新旧连法、每秒魔力净值与伤害差。

示例答复（仅示范表达）

> 先排除净回复仍为负的组合，再与原连法同组比较伤害。没有通过两项检查的方案就不建议更换。
