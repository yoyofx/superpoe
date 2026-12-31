# 保留与替换 · 示例

玩家问「哪枚戒指更能保住冰抗？」

关键调用 `evaluate_equipment_removal`

```json
{"slots":["Ring 1","Ring 2"],"priority":"ColdResist"}
```

演示读法（假设数据，不属于当前角色）　retention.preferred 指向某个保留方案 ID。同时展示摘除和保留对象，差额采用两套方案互减。

示例答复（仅示范表达）

> 按冰抗优先，先看保留哪一件能达到更高的实际冰抗，再列相应的生命与输出代价。
