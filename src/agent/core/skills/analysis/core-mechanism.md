# 核心机制

从实际造成伤害的技能反查链接、触发来源和关键装备。用 inspect_equipped_item、get_entity 检查效果作用对象，再看 get_damage_structure。

## 证据不足时

装备文本没有引擎证据时标记为机制假设，不能把词条存在当成已生效。

## 交付

用“来源 → 启动条件 → 输出 → 失效条件”解释，附技能组。

[相关机制](../mechanics/triggers.md) · [调用示例](../examples/core-mechanism.md)
