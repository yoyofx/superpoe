# 专业分析评估附录 · 工具入口索引

[回到评估](analysis-capabilities.md) · 固定读取上游 c7b95cf 的声明。子命令为直接列出的 name，参数分支和运行时生成的选项另计。

## CLI 全部顶级命令

| 顶级命令与定义 | 声明分组 | 显式子命令 |
|---|---|---|
| [`help`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L47) | core | — |
| [`version`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L53) | core | — |
| [`about`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L59) | core | — |
| [`lang`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L66) | core | — |
| [`changelog`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L72) | core | — |
| [`assets`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L79) | core | — |
| [`setup`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L85) | core | — |
| [`bootstrap`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L95) | lifecycle | — |
| [`update`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L102) | lifecycle | — |
| [`status`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L110) | lifecycle | — |
| [`stop`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L116) | lifecycle | — |
| [`serve`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L122) | lifecycle | — |
| [`_daemon`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L128) | lifecycle | 隐藏入口 |
| [`load`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L137) | build_io | — |
| [`export`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L145) | build_io | — |
| [`notes`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L153) | build_io | — |
| [`undo`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L161) | build_io | — |
| [`redo`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L167) | build_io | — |
| [`import`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L175) | import_cmd | — |
| [`summary`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L185) | inspect | — |
| [`diagnose`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L191) | inspect | — |
| [`audit`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L199) | inspect | — |
| [`items`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L206) | inspect | — |
| [`skills`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L212) | inspect | supports |
| [`config`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L227) | inspect | — |
| [`compare`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L235) | compare_diff | — |
| [`diff`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L243) | compare_diff | — |
| [`tree`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L252) | tree | inspect, plan, rank-wheels, prune, steiner, route, weapon-set, jewel-radar, view |
| [`what-if`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L322) | what_if | equip, tree, skill, config, set, apply |
| [`verify`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L380) | verify | item, tree, gem, config |
| [`ablate`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L412) | ablate | — |
| [`extreme`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_core.ts#L422) | extreme | — |
| [`item`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L10) | item | inspect, db |
| [`craft`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L34) | craft | inspect, odds, plan, plan-v2, next, next-v2, sweetspot, buy-vs-craft, for-slot, omens, base-price, verify-playbook, emulate |
| [`rune`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L126) | rune_instill | rank, list, inspect |
| [`instill`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L151) | rune_instill | rank, lookup, bridge |
| [`fix-gaps`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L179) | rebalance | — |
| [`spirit`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L187) | rebalance | — |
| [`tablet`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L197) | tablet | plan, inspect, regex |
| [`regex`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L227) | regex_relic | waystone, starter |
| [`relic`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L248) | regex_relic | plan |
| [`trade`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L267) | trade | stats, link, shopping-list, appraise, search, price, recommend |
| [`ground`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L328) | ground_data | — |
| [`data`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L336) | ground_data | gem, unique, mod, base, rune, companion, translate, tree, supports |
| [`knowledge`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L400) | knowledge | status, audit, show, remember, promote |
| [`cookbook`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_domain.ts#L437) | cookbook | draft |
| [`atlas`](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/cli/src/cli/commands/command_specs_atlas.ts#L7) | atlas | inspect, choices, route |

## 本地领域目录

按 [toolCatalog.ts](../../electron/agent/toolCatalog.ts) 的关联表展开。此表决定章节加载和部分工具延迟展示，不能当作一次会话的工具清单。

| 领域 | 关联名称 |
|---|---|
| game_knowledge | skill_game_knowledge, lookup_game_knowledge, search_poe2db |
| explain_build | skill_explain_build, get_build_summary, compare_affix_investment |
| check_build | skill_check_build, inspect_build_health, compare_combat_scenarios |
| compare_equipment | skill_compare_equipment, search_equipment_library, inspect_equipped_item, evaluate_equipment_removal |
| damage | measure_contributions, resolve_damage_basis, get_damage_structure, get_skill_breakdown |
| supports | list_build_gems, compare_supports, optimize_build |
| passives | plan_growth, plan_passives, plan_refunds, evaluate_passive_path, find_build_passive |
| market | search_official_offers, search_market, fetch_listings, simulate_equipment, compare_results, prepare_trade_query, optimize_loadout, probe_modifier |
| optimization | preview_plan_revision, compare_plan_revisions, optimize_build, simulate_build_plan, export_build_code |
| presentation | capture_equipment, capture_passive_tree, annotate_asset, compose_build_story, revise_story_section, compose_build_deck, revise_build_slide |
| craft | plan_craft |
| knowledge_checks | check_mechanism_sources, search_entities, get_entity, get_related_entities, lookup_game_knowledge |

其他入口包括本地实体详情与关系、行情、历史集市、词缀查找、构筑更新、目标记录、请求构筑和设计构筑。参见[历史工具参数快照](tool-skill-audit.md#工具声明附表)、[工具装配](../../electron/agent/agentTools.ts)、[工作流](../../electron/agent/agentWorkflowTools.ts)和[对话工具](../../electron/agent/agentLoop.ts#L239)。历史快照保留当时的签名，例如当前摘装已支持 slots，辅助试算已支持 experiment，不应套用旧签名。
