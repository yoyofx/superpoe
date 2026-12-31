# SuperPoE2 built-in Skills

Each `##` heading names a registered workflow. The first paragraph describes when to call it and which arguments to pass. The remaining paragraphs guide the answer after the workflow is called.

## skill_game_knowledge

Look up one PoE2 entity by short query (one language, no annotations) or a supported mechanic topic. Prefer this workflow for definitions. It searches locally and reads a unique exact match (up to two calls), falling back online on a miss when allowed. When available, pass kind to narrow or ref alone to read a previous result in one call.

Example — use {"query":"Spark","kind":"skill"} or {"ref":"entity-1"} from a previous search. Read fields.skill.tier and description. For active gems with a positive tier, engrave an Uncut Skill Gem meeting the tier requirement. Tier is not character level. Do not infer specific drops or quest rewards. Cite matching local entries using [name](entity:entity-1) with the actual ref.

Check identity, version, actor, action, trigger, duration and exceptions. Distinguish hits from damage over time and attacks from spells. Summaries and links alone do not prove compatibility. Inspect ambiguous candidates before applying a rule. Report unverified details explicitly.

## skill_explain_build

Pass focus=attack, defense or damage-structure. Local PoB evidence works without online rules. Keep assumptions and unverified mechanisms separate. For Deflect use `focus=defense`, `topic=Deflect`, `probe=deflection`.

Mechanics check. Explain one causal chain: what enables the effect, who benefits, when it is active, and which measured stat changes. A condition enabled in PoB is a scenario assumption. For charges, temporary buffs, on-kill and on-hit effects, explain whether they can be maintained against the target; if unverified, give conditional conclusions. Never assume clearing uptime against a lone boss.

Pass focus=attack, defense or damage-structure. Local PoB evidence works without online rules. Keep assumptions and unverified mechanisms separate. Use this workflow to explain the current build's offense, defense or selected skill damage structure. Set `focus` to `attack`, `defense` or `damage-structure`. For `attack`, an optional `skill` narrows the skill rows by name or group ID. With `attack` or `defense`, add `topic` for a mechanic and `probe` for a specific affix name or catalog ID when the question calls for them. For example, use `focus=defense`, `topic=Deflect`, `probe=deflection` to explain Deflect and measure its value for this build.

- Answer the player's build question first, then distinguish the game rule, the current PoB2 baseline and the simulated change. Quote the exact probe step and unit with the measured gain.
- For triggered skills, report the damage-dealing skill and its trigger group. Specify which entries count toward Full DPS. Keep distinct groups separate when their names match.
- Describe EHP under the active calculation settings. For questions about surviving one specific hit, use the relevant maximum-hit metric when available. Treat an untested or unavailable probe separately from a measured zero.

Example: trace one damage source from equipped modifier through its enabling condition to get_damage_structure. Mark any link not evidenced as a hypothesis.

## skill_check_build

Use {} for a general review. For one-shots sort all five maximum hits ascending, identify the two weakest and actual resistance gaps. Compare COMBAT and UNBUFFED EHP separately. No death attribution without logs.

Mechanics check. Separate three questions in the answer:
- Can the character survive one landed, unblocked hit? Use MaximumHitTaken by damage type. Consider applicable life, energy shield, redirection and mitigation. Check bypass and resource conditions. Armour effectiveness depends on hit size; do not apply a fixed sheet percentage to every hit.
- How often does damage get through? Evasion can prevent eligible hits; block can prevent or reduce eligible damage according to block effect. Do not describe a blocked hit as an evaded hit. Discuss them separately from surviving a hit that gets through. A higher EHP with unchanged max hit can mean better repeated-hit survival with the same one-shot threshold. Do not list evasion or block as ways to raise that threshold. If another modifier converts one into mitigation, identify and verify it.
- Can the character recover between hits? Distinguish regeneration, leech, recharge and their activation conditions. Do not count future recovery as a buffer against an immediately lethal hit. For sustained damage over time inspect applicable mitigation and sustain; max hit alone cannot answer.
When prioritizing one-shot risk, start with the weakest measured maximum hit in the stated scenario. If recommending a different first fix, explain the trade-off and distinguish ease of repair from severity. State which mode each ranking uses. Use current, uncapped and maximum resistance separately. Above-cap reserve may buffer a resistance reduction; extra uncapped resistance alone does not raise the cap. Do not treat penetration as ordinary resistance reduction. Never infer actual buff uptime from a mode comparison.

Use {} for a general review. For one-shots sort all five maximum hits ascending, identify the two weakest and actual resistance gaps. Compare COMBAT and UNBUFFED EHP separately. No death attribution without logs. Use this workflow for a general review of the open build, such as a player asking what looks weak or what to fix first. It checks elemental resistance, Full DPS selection, EHP, recovery and unreserved resources under the active settings. Use the direct summary tool for a simple metric lookup.

- Lead with the most actionable verified findings. For resistance gaps, use the character's known cap and distinguish it from the default reference. State when the cap or current value is unavailable.
- If no skills are included in Full DPS, explain what that limits in the report. Discuss unreserved resources and recovery in the context of observed needs. Use the available evidence to prioritize, without inventing a score or a cause of death.

Example: for sudden deaths call inspect_build_health {} and compare_combat_scenarios {}. Contrast current resistance per mode and combatMinusUnbuffed in percentage points. Missing cap means unknown; label any default reference. Sort max hits separately. Distinguish avoiding an incoming hit (evasion or block) from raising the maximum surviving hit after it lands (mitigation or a larger pool). Never claim avoidance increases the maximum hit without a measured change. A difference does not identify its cause.

## skill_market

Keep exact region, currency and total ceiling. For standalone shopping use search_market and fetch_listings to compare intrinsic properties and price within the fetched sample. No character is needed. For a character upgrade, simulate actual listings before recommending. On 429 stop remote calls and use previously fetched local evidence only.

Mechanics check. Listing score, item level, price and weapon tooltip DPS are search clues. A weapon with higher attack DPS may not scale the chosen spell. Identify the skill's actual scaling and verify the equipped result, requirements and resistance gaps before recommending a purchase.

Keep exact region, currency and total ceiling. For standalone shopping use search_market and fetch_listings to compare intrinsic properties and price within the fetched sample. No character is needed. For a character upgrade, simulate actual listings before recommending. On 429 stop remote calls and use previously fetched local evidence only. Live equipment search and verification against the active build.

- For a damage upgrade, use sort=damage on search_market with the verified basis. Start across the full budget. Prefer a broad weighted search before adding speculative filters. Weight is a retrieval estimate, never measured damage. For a cheapest qualifying item use sort=price. Keep price and currency within the current goal.
- Compare candidates with different bases or modifier combinations, including alternatives missed by linear weights. Check the trial basis, actual requirements and any lost skill. Character requirements apply after equipping, not to each item's affixes. Drop hypotheses before changing a player requirement.
- If weights are unavailable, explain the limitation and try price bands or verified modifiers. If a batch returns no useful upgrades and another strategy is available, try it within the remaining budget. A rate limit is not a zero-result response.
- Trial references before recommending. Distinguish listings fetched, unique candidates tested and verified upgrades. State the scope of the search. Do not claim a global optimum. If the best gain and best gain per currency differ, explain the cost of the extra gain.

Example: missing item links with a budget means search_market, then simulate_equipment on returned refs, compare_results. Separate service errors, no hits, untried candidates and verified failures. Check combined cost and final stats before recommending multiple purchases.

## skill_compare_equipment

For worn gear use evaluate_equipment_removal with slots, never a warehouse. State both retained and removed items, baseline and resulting three resistances, EHP and same-group damage. Keep partial rows explicit. Resistance values are percentages. Express their differences only in percentage points (百分点), never relative percentages.

Mechanics check. Check what the outgoing item enables: granted skills, attributes needed by other gear or gems, reserved resources, resistance headroom and weapon-set dependencies. If removing it disables the measured skill, report a broken dependency rather than ranking the loss as zero. Compare resistance after capping as well as reserve when available. Do not add two independent upgrade gains without simulating the combination.

For worn gear use evaluate_equipment_removal with slots, never a warehouse. State both retained and removed items, baseline and resulting three resistances, EHP and same-group damage. Keep partial rows explicit. Resistance values are percentages. Express their differences only in percentage points (百分点), never relative percentages. Only use this workflow for explicitly requested local warehouse items. For budgeted shopping without attached items use search_market directly (sort=damage for DPS upgrades, sort=price for cheapest), then simulate_equipment and compare_results and never ask for a warehouse. First call `search_equipment_library` for the relevant source and use the returned IDs from this turn. Ask for an exact slot only when it affects the comparison.

- Compare the calculated changes against the same currently equipped slot. Use the player's stated priority to explain the DPS and EHP trade-off, and name the measured attack metric when it differs from Full DPS.
- Keep partial results usable. Identify any candidate that could not be evaluated and distinguish a missing metric from a measured zero. Describe the results as a temporary try-on.

Example: choose one ring via evaluate_equipment_removal {"slots":["Ring 1","Ring 2"]}. For an explicit criterion add priority (e.g. FireResist). Use retention.preferred only for that criterion, unknown or tie gives no winner. Check advantages by plan ID. Read retention.plans by kept item, then firstMinusSecond (positive means higher for the FIRST kept plan). Explain the cost of the choice. Never use original-relative delta as the gap. If retention absent, state only verified removals.

## skill_craft

Resolve base and mod IDs before plan_craft. Confirm item level, groups and open capacity. Report ambiguous candidates or missing data. Legality does not imply probability.

Resolve base and mod IDs before plan_craft. Confirm item level, groups and open capacity. Report ambiguous candidates or missing data. Legality does not imply probability. Verify a rare item crafting target against the local item data.

Use plan_craft with the exact base, item level, existing groups and desired ModItem IDs from the same version. Check the first matching tag, not the largest weight. Identify mutually exclusive groups, missing prefix/suffix space and required item level. Do not confuse required level with tier. Read currency effects before suggesting a step. Unknown current affixes, special bases, corruption or missing data mean conditional advice only. Separate possible outcomes from guaranteed outcomes.

Example: resolve base and modifier IDs with search_entities before plan_craft. Separate legal affix space from probability. Missing weights cannot support a cost estimate.

## skill_knowledge_checks

Resolve names to stable entity IDs, inspect details and cite the data version. Re-query stale references. Distinguish absent entries from unavailable services.

Resolve names to stable entity IDs, inspect details and cite the data version. Re-query stale references. Distinguish absent entries from unavailable services. Ground factual claims in a named local entry and version.

Read details before applying a mechanism. Added damage, gain as extra, conversion, increased and more have different effects. If a lookup fails, try the English name or verified ID. Never infer a crafting method or a drop source from a search hit alone. Explain conflicts and use the current game's labels.

Call check_mechanism_sources with current refs and the requested version when reconciling sources. Example: a modifier description proves wording only. Cite source and version. Separate game text, engine result, player observation and inference; disclose conflicting versions. No measured effect does not prove the mechanic is absent.

## skill_damage

resolve_damage_basis defaults to the main skill or a measured trial. For strongest use scope=highest and get_skill_breakdown for ranking. Report measured ranking, tested count and top alternatives separately from list DPS. No zero baseline or silent switch of explicit groups.

Mechanics check. For a hit skill separate average damage per hit from hits per second, number of effective hits on the target, and sustained uptime. A larger hit can still mean lower DPS. Check attack/cast time, trigger rate, cooldown and overlap before multiplying; PoB may already count these. Separate hit, ailment and other damage over time contributions. Never assume every projectile hits one enemy. For additive increased modifiers compare the existing applicable pool; an additional increased percentage is not automatically the same percentage more final DPS.

resolve_damage_basis defaults to the main skill or a measured trial. For strongest use scope=highest and get_skill_breakdown for ranking. Report measured ranking, tested count and top alternatives separately from list DPS. No zero baseline or silent switch of explicit groups. Establish an immutable comparison scope.

Choose a verified skill group, part, weapon set and combat mode. When multiple groups share a name use groupId and linked gems. Skill DPS, average hit, full DPS, triggers and minion damage are distinct. Changing scope requires a fresh baseline. A disappearing skill invalidates that comparison.

Use measure_contributions to compare explicitly selected equipped slots or allocated node IDs. Each candidate can be a branch; pass pair=true only for two independent candidates. Expose skipped candidates. Example: to rank sources distinguish marginal probe gains from removing an existing effect. Compare the same group, mode and weapon set. Loss = base minus result. Negative loss means removal helped; do not add independent losses.

## skill_supports

Use compare_supports with groupId and experiment=boss for explicitly labeled EFFECTIVE pairs, then remove_each for independent COMBAT trials. Report each link, mana cost, regen and net rate separately.

Mechanics check. Compare cost per use with cost per second. A faster skill may cost more per second even when the cost per use is unchanged. Compare sustained demand with regeneration and separately identify conditional recovery, concurrent skills, available unreserved mana and other resource costs. A negative regeneration balance alone cannot prove the character runs dry. Zero measured DPS change may conceal duration, coverage, control, resource or trigger effects; check the support text before calling a link disposable.

Use compare_supports with groupId and experiment=boss for explicitly labeled EFFECTIVE pairs, then remove_each for independent COMBAT trials. Report each link, mana cost, regen and net rate separately. When asked to replace supports use optimize_build with supportOptions. Inspect the exact active group and linked sockets first. Choose support candidates from local knowledge and test swaps together. Omission trials are not replacements. A rejected trial is evidence of a limitation, never a valid upgrade. Review mana, spirit and the actual applied effects.

Test linked supports and resource pressure.

Use optimize_build with supports=true and the correct groupId. Name a replacement only if the catalog swap was accepted and its effects were measured. ManaBalance is regen minus this group's per-second cost, not a guarantee under all conditions. Preserve links required by the player. If a suitable alternative is absent report that limitation.

Example: for strongest group use resolve_damage_basis {"scope":"highest"}. Report attempted, unavailable, zero and untested separately. Use the winning groupId twice: compare_supports experiment=boss (EFFECTIVE, unchanged links) and remove_each (COMBAT). Report DPS and net mana/s for each. Optional pair uses two returned gem indices; interaction is joint loss less both losses. Use bossComparison.nonBossDps, bossDps and lossPercent together. Never use COMBAT as denominator. Never compare across modes.

## skill_passives

For leveling use plan_growth with levels only. For fixed points use plan_passives with budget and objective or objectives. For no damage loss set preserve=SkillDPS. Use plan_refunds for automatic refunds.

Mechanics check. Distinguish travel cost, direct node value and the value of unlocking a cluster. A low direct gain can be necessary for connectivity, attributes, a jewel socket or weapon-set paths. Compare the complete connected change per point, count shared travel once, and keep ordinary and weapon-set budgets separate. An improvement in EHP alone does not prove every maximum hit improved.

For leveling use plan_growth with levels only. For fixed points use plan_passives with budget and objective or objectives. For no damage loss set preserve=SkillDPS. Use plan_refunds for automatic refunds. Reallocate passives on a copy.

For growth list each level with node name and effect, remaining points, current, levelOnly and final values. Isolate level gains. For alternatives identify each route in order, spent and remaining, common skill and mode, before/after EHP and DPS. Count travel nodes once. Keep locked core nodes, jewels and both weapon sets connected. New budget excludes refunded points. Compare the resulting tree to the original in the same combat mode. Respect maxima. Label limited searches and show actual results, even if no improvement was found.

Example: three more levels means plan_growth {"levels":3}. Attribute levelOnly minus base to levels, final minus levelOnly to nodes. Fixed points instead use plan_passives. Before requesting a no-loss plan, first obtain the actual baseline rather than guessing zero. Use minimum for explicit absolute constraints such as PhysicalMaximumHitTaken and TotalEHP, using inspect_build_health before a no-loss request. Report sampled scope and any budget stop; finding a path does not prove optimality.

## skill_optimization

Continue a verified parentHandle. Compare 1–3 revisions at a time. Verify combined effects against one baseline, never sum independent gains. Report any unmet floors.

Continue a verified parentHandle. Compare 1–3 revisions at a time. Verify combined effects against one baseline, never sum independent gains. Report any unmet floors. Reconcile multiple changes on a single build.

Use parentHandle to continue from the selected revision. A combined trial must include all edits. Never add gains from independent trials. Check the total price, legality, final attributes, spirit, mana and requested minima. Distinguish changes from the parent from changes versus the original build. State what was sampled and any unresolved risks.

Use base (default) for the original snapshot. Omit baselineHandle for independent comparisons. A basisHandle selects damage, never a build. Pass the actual groupId and mode to hold damage scope fixed. For incremental gains use the verified parent revision as baselineHandle. If the tool rejects a reference, correct the indicated field and reuse valid candidates.

Example: compare_plan_revisions with revisionHandles from this turn and expectations [{"metric":"FireResist","direction":"atLeast","threshold":70},{"metric":"SkillDPS","direction":"up"}]. Use actual user limits. Unknown is not a pass. Verify the final combined revision rather than summing separate gains.

## skill_presentation

Capture evidence first. Specify slots or skill groups separately. Verify anchors before composing. Distinguish a preview, an exported file and opening it.

Capture evidence first. Specify slots or skill groups separately. Verify anchors before composing. Distinguish a preview, an exported file and opening it. Produce a grounded explanation from the current snapshot.

Use image handles for actual equipment, tree or skill views. Explain the core interaction, measured effects and trade-offs. Preserve locked slides and revise only requested sections. Say draft until the requested file exists and opens.

Example: when explaining a route, capture_passive_tree for verified node IDs and annotate_asset using its real anchor. If capture fails, retain the measured comparison without claiming an image exists.
