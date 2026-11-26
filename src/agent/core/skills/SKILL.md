# SuperPoE2 built-in Skills

Each `##` heading names a registered workflow. The first paragraph describes when to call it and which arguments to pass. The remaining paragraphs guide the answer after the workflow is called.

## skill_game_knowledge

Use this workflow for a sourced explanation of a PoE2 mechanic or named item, skill, support gem, passive or modifier. Pass a supported `topic` for a known mechanic such as `Deflect` or a short `query` for a named entity. When a mechanic article is unavailable, the workflow searches the PoE2DB catalog.

- Explain the applicable rule using the retrieved description and cite the matching PoE2DB entry. Treat a result with an empty description as a source link.
- For questions about drops, league changes or server differences, state which details the source actually confirms. Ask for clarification if multiple results match the name and would lead to different answers.

## skill_explain_build

Use this workflow to explain the current build's offense, defense or selected skill damage structure. Set `focus` to `attack`, `defense` or `damage-structure`. For `attack`, an optional `skill` narrows the skill rows by name or group ID. With `attack` or `defense`, add `topic` for a mechanic and `probe` for a specific affix name or catalog ID when the question calls for them. For example, use `focus=defense`, `topic=Deflect`, `probe=deflection` to explain Deflect and measure its value for this build.

- Answer the player's build question first, then distinguish the game rule, the current PoB2 baseline and the simulated change. Quote the exact probe step and unit with the measured gain.
- For triggered skills, report the damage-dealing skill and its trigger group. Specify which entries count toward Full DPS. Keep distinct groups separate when their names match.
- Describe EHP under the active calculation settings. For questions about surviving one specific hit, use the relevant maximum-hit metric when available. Treat an untested or unavailable probe separately from a measured zero.

## skill_check_build

Use this workflow for a general review of the open build, such as a player asking what looks weak or what to fix first. It checks elemental resistance, Full DPS selection, EHP, recovery and unreserved resources under the active settings. Use the direct summary tool for a simple metric lookup.

- Lead with the most actionable verified findings. For resistance gaps, use the character's known cap and distinguish it from the default reference. State when the cap or current value is unavailable.
- If no skills are included in Full DPS, explain what that limits in the report. Discuss unreserved resources and recovery in the context of observed needs. Use the available evidence to prioritize, without inventing a score or a cause of death.

## skill_compare_equipment

Use this workflow to try on two or three local warehouse candidates against one explicit equipment slot. First call `search_equipment_library` for the relevant source and use the returned IDs from this turn. Ask which source or exact slot the player means if it is ambiguous.

- Compare the calculated changes against the same currently equipped slot. Use the player's stated priority to explain the DPS and EHP trade-off, and name the measured attack metric when it differs from Full DPS.
- Keep partial results usable. Identify any candidate that could not be evaluated and distinguish a missing metric from a measured zero. Describe the results as a temporary try-on.
