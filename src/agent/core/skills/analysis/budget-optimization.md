# 组合预算

固定总预算和明确保底。多个部位用 optimize_loadout。要增伤用 damage，要生存按实际问题选 TotalEHP 或对应伤害的 MaximumHitTaken。maxLoss 是允许损失的伤害百分比，minimum 是最终面板的绝对下限，preserve 指不得低于原值。纯防御可以不指定技能。
按部位用 filters 提高召回率，先用 lookup_trade_modifiers 查词缀。不要把整套要求强加到每一件。核对同穿副本、穿戴需求、精魂和输出。

## 证据不足时

没有通过组合时区分没货、样本太少和硬条件失败。不能相加两次单品提升。报告 tested / eligible 和 timeLimited，区分查询商品数、预算内组合数与实测数。

## 交付

给出总成本、最终值和不通过原因，不承诺仍在售。

[相关机制](../mechanics/equipment.md) · [调用示例](../examples/budget-optimization.md)
