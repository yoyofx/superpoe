import { ATTRIBUTE_PROBE_CATALOG, buildProbePoint, getAnalysisSkillScope, isProbeApplicable } from '../../src/engine/attributeAnalysis.js'
import { getPowerStatValue } from '../../src/engine/calculationMetrics.js'
import { defineAgentTool } from '../../src/agent/core/toolRegistry.js'
import { encodeXmlToCode } from '../../src/engine/buildCode.js'
import type { CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'
import type { AgentAction, AgentBuildSnapshot, AgentContext } from '../../src/types/agent.js'
import type { AttributeProbeBatchInput, AttributeProbeBatchResponse, CalcResult, SkillCalculationSelection } from '../../src/types/calc.js'

const empty = { type: 'object', properties: {}, additionalProperties: false }
const shortText = { type: 'string', minLength: 1, maxLength: 100 }
const missing = { error: 'calculation_unavailable' }
const validText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 100
const matches = (text: string | undefined, query: string) => text?.normalize('NFKC').toLowerCase().includes(query.normalize('NFKC').toLowerCase()) ?? false

export function createAgentBuildTools({ build, language, calculate, batch, baseline, signal, addAction, publishStage, localizeSkill }: {
  build: AgentBuildSnapshot
  language: AgentContext['language']
  calculate: CharacterCalculation
  batch?: (input: AttributeProbeBatchInput) => Promise<AttributeProbeBatchResponse>
  baseline: (characterOnly: boolean) => Promise<CalcResult | undefined>
  signal: AbortSignal
  addAction: (action: AgentAction) => void
  publishStage: () => void
  localizeSkill?: (name: string, language: AgentContext['language']) => string
}) {
  const localized = (name?: string) => name ? localizeSkill?.(name, language) ?? name : undefined
  const recalculate = async (selection: SkillCalculationSelection) => {
    signal.throwIfAborted()
    publishStage()
    const response = await calculate({ xml: build.xml, characterOnly: false, configOverrides: build.configOverrides, ...selection })
    signal.throwIfAborted()
    return response.success && !response.error ? response.data : undefined
  }

  const skills = defineAgentTool({
    name: 'get_skill_breakdown',
    description: 'List current damage skills, damage sources, exact trigger group IDs and Full DPS membership. Query may be the skill name, parent name, or exact group ID. Identically named groups remain separate.',
    parameters: { type: 'object', properties: { query: shortText }, additionalProperties: false },
  }, (args) => Object.keys(args).every((key) => key === 'query') && (args.query === undefined || validText(args.query)) ? { query: args.query || '' } : undefined, async ({ query }) => {
    const data = await baseline(false)
    if (!data) return missing
    const full = data.FullSkillDPS ?? data.SkillDPS ?? []
    const all = data.AllSkillDPS?.length ? data.AllSkillDPS : full
    const rows = all.filter((entry) => entry.dps > 0 && (!query || [entry.name, entry.parentSkillName, localized(entry.name), localized(entry.parentSkillName), entry.skillId, entry.groupId].some((label) => matches(label, query))))
      .sort((a, b) => b.dps * b.count - a.dps * a.count)
    for (const row of rows.slice(0, 3)) addAction({ kind: 'skill', groupId: row.groupId, skillId: row.skillId })
    if (!rows.length) addAction({ kind: 'skill' })
    return { source: 'PoB2', fullDps: data.FullDPS, allDps: data.AllDPS, matchingCount: rows.length, skills: rows.slice(0, 14).map((entry) => ({
      ...entry, displayName: localized(entry.name), parentDisplayName: localized(entry.parentSkillName), includedInFullDps: full.some((candidate) => candidate.groupId === entry.groupId && candidate.skillId === entry.skillId && candidate.name === entry.name && candidate.skillPart === entry.skillPart),
    })) }
  })

  const damage = defineAgentTool({
    name: 'get_damage_structure',
    description: 'Read actual PoB2 damage factors and their sources for one skill. Use get_skill_breakdown to identify groupId and skillId for a triggered skill.',
    parameters: { type: 'object', properties: { groupId: shortText, skillId: shortText }, additionalProperties: false },
  }, (args) => Object.entries(args).every(([key, value]) => ['groupId', 'skillId'].includes(key) && validText(value)) ? args as { groupId?: string; skillId?: string } : undefined, async ({ groupId, skillId }) => {
    const seed = await baseline(false)
    if (!seed) return missing
    const candidates = [...(seed.AllSkillDPS || []), ...(seed.FullSkillDPS || seed.SkillDPS || [])]
    if (groupId && !candidates.some((entry) => entry.groupId === groupId)) return { error: 'unknown_skill_group' }
    let data = groupId ? await recalculate({ skillGroupId: groupId }) : seed
    if (skillId) {
      const option = data?.SkillDetails?.activeSkills.find((entry) => entry.skillId === skillId)
      if (!option) return { error: 'unknown_skill_in_group' }
      data = await recalculate({ skillGroupId: groupId, activeSkillIndex: option.index })
    }
    const details = data?.SkillDetails
    if (!details) return missing
    addAction({ kind: 'analysis', page: 'structure' })
    addAction({ kind: 'skill', groupId, skillId })
    const strongest = <T extends { value: number }>(values?: T[]) => values?.slice().sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 18)
    return {
      source: 'PoB2', skill: details.activeSkills.find((option) => option.index === details.activeSkillIndex)?.label,
      actor: details.actor, type: details.skillType, damageSource: details.damageSource,
      damageTypes: details.damageTypes.map(({ breakdown: _breakdown, effectiveBreakdown: _effectiveBreakdown, ...entry }) => entry),
      averageHit: details.averageHit, totalDps: details.totalDps, dpsFormula: details.dpsFormula, critChance: details.critChance,
      critMultiplier: details.critMultiplier, effectiveRate: details.effectiveRate,
      weaponDamage: details.weaponDamage, spellBase: details.skillDamage, gains: strongest(details.gains),
      conversions: strongest(details.conversions), damageModifiers: strongest(details.modifiers),
      speedModifiers: strongest(details.speedModifiers), critModifiers: strongest(details.critModifiers),
    }
  })

  const health = defineAgentTool({
    name: 'inspect_build_health',
    description: 'Check current PoB2 build for verified elemental resistance gaps, no Full DPS selection, recovery and unreserved resources. No generic score or death prediction.', parameters: empty,
  }, (args) => !Object.keys(args).length ? true : undefined, async () => {
    const [attack, defence] = await Promise.all([baseline(false), baseline(true)])
    if (!attack || !defence) return missing
    const resistance = ['Fire', 'Cold', 'Lightning'].map((type) => {
      const current = getPowerStatValue(defence, `${type}Resist`)
      const total = getPowerStatValue(defence, `${type}ResistTotal`)
      const cap = getPowerStatValue(defence, `${type}ResistMax`) ?? getPowerStatValue(defence, `Max${type}Resist`)
      return { type, current, total, cap, gap: cap !== null && current !== null ? Math.max(0, cap - current) : null, belowDefaultReference: current !== null && current < 75 }
    })
    const unreservedMana = getPowerStatValue(defence, 'ManaUnreserved')
    const fullDpsCount = (attack.FullSkillDPS ?? attack.SkillDPS ?? []).length
    addAction({ kind: 'equipment', slotName: '' })
    if (!fullDpsCount) addAction({ kind: 'skill' })
    return { source: 'PoB2', resistance, ehp: getPowerStatValue(defence, 'TotalEHP'), fullDps: attack.FullDPS, fullDpsCount,
      resources: { unreservedMana, manaRegen: defence.ManaRegen, unreservedLife: defence.LifeUnreserved, lifeRegen: defence.LifeRegen, spirit: defence.Spirit },
    }
  })

  const scenarios = defineAgentTool({
    name: 'compare_combat_scenarios',
    description: 'Compare unbuffed and combat PoB2 calculation modes for the same active build and skill. Existing configuration and gear stay fixed. These modes are not measured real-world buff uptime.', parameters: empty,
  }, (args) => !Object.keys(args).length ? true : undefined, async () => {
    const rows = []
    for (const mode of ['UNBUFFED', 'COMBAT'] as const) {
      const data = await recalculate({ calcMode: mode })
      rows.push({ mode, skillDps: data?.SkillDetails?.totalDps ?? null, averageHit: data?.SkillDetails?.averageHit ?? null, ehp: getPowerStatValue(data, 'TotalEHP') })
    }
    addAction({ kind: 'skill' })
    return { source: 'PoB2', comparison: 'same settings, PoB2 UNBUFFED vs COMBAT calculation mode', scenarios: rows }
  })

  const investment = defineAgentTool({
    name: 'compare_affix_investment',
    description: 'Run PoB2 marginal probes from the investment catalog. Use attack or defense. The default compares percentage steps, and an optional query tests a specific affix by name or catalog ID. Compare only equivalent units and report any missing results.',
    parameters: { type: 'object', properties: { dimension: { enum: ['attack', 'defense'], type: 'string' }, query: shortText }, required: ['dimension'], additionalProperties: false },
  }, (args) => Object.keys(args).every((key) => key === 'dimension' || key === 'query') && (args.dimension === 'attack' || args.dimension === 'defense') && (args.query === undefined || validText(args.query))
    ? { dimension: args.dimension, query: args.query } : undefined, async ({ dimension, query }) => {
    const characterOnly = dimension === 'defense'
    const data = await baseline(characterOnly)
    if (!data) return missing
    const full = (data.FullSkillDPS ?? data.SkillDPS ?? []).length > 0
    const scope = getAnalysisSkillScope(data, full)
    const primaryMetric = characterOnly ? 'TotalEHP' : full ? 'FullDPS' : 'AllDPS'
    const locale = { en: 'en', 'zh-rCN': 'zhCN', 'zh-rTW': 'zhTW', 'ko-KR': 'koKR' }[language] as 'en' | 'zhCN' | 'zhTW' | 'koKR'
    const dimensionProbes = ATTRIBUTE_PROBE_CATALOG.filter((probe) => probe.primaryDimension === dimension)
    const exactId = query && dimensionProbes.find((probe) => probe.id === query.trim().toLowerCase())
    const matching = exactId ? [exactId] : dimensionProbes.filter((probe) =>
      !query || [probe.id, ...Object.values(probe.label)].some((label) => matches(label, query)))
    const candidates = matching.filter((probe) => isProbeApplicable(probe, data, full, scope))
    const comparable = candidates.filter((probe) => query || probe.pointUnit === 'percent')
    const jobs = (batch ? comparable : comparable.slice(0, 6)).map((probe) => {
      const point = probe.points[0] ?? 1
      const customMods = [build.configOverrides.customMods, probe.mutation.format(point)].filter((value) => typeof value === 'string' && value).join('\n')
      return { probe: { ...probe, primaryMetric, affectedMetrics: [primaryMetric] }, point,
        job: { id: probe.id, characterOnly, configOverrides: { ...build.configOverrides, customMods }, includeAllDps: primaryMetric === 'AllDPS' },
      }
    })
    const projections = new Map<string, CalcResult>()
    if (batch && jobs.length) {
      const code = encodeXmlToCode(build.xml)
      for (let start = 0; start < jobs.length; start += 8) {
        signal.throwIfAborted()
        publishStage()
        const result = await batch({ xml: build.xml, code, jobs: jobs.slice(start, start + 8).map(({ job }) => job) })
        signal.throwIfAborted()
        for (const entry of result.data ?? []) if (entry.success && entry.data) projections.set(entry.id, entry.data)
      }
    } else {
      for (const { job } of jobs) {
        const projected = await recalculate(job)
        if (projected) projections.set(job.id, projected)
      }
    }
    const rows = jobs.map(({ probe, point }) => {
      const projected = projections.get(probe.id)
      const delta = projected ? buildProbePoint(probe, point, data, projected).metrics[primaryMetric] : null
      return { id: probe.id, name: probe.label[locale], point, unit: probe.unit[locale], delta }
    })
    rows.sort((a, b) => (b.delta?.absoluteDelta ?? -Infinity) - (a.delta?.absoluteDelta ?? -Infinity))
    addAction({ kind: 'analysis', page: 'investment' })
    return { source: 'PoB2', metric: primaryMetric, applicableCount: comparable.length, calculatedCount: projections.size, tested: rows.slice(0, 12) }
  })

  const passive = defineAgentTool({
    name: 'find_build_passive',
    description: 'Find a passive by exact ID or name and report allocation in the current build. Returns a navigation link for each match.',
    parameters: { type: 'object', properties: { query: shortText }, required: ['query'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 1 && validText(args.query) ? args.query : undefined, async (query) => {
    const rows = (build.nodes ?? []).filter((node) => node.id === query || matches(node.name, query) || matches(node.englishName, query)).slice(0, 5)
    for (const row of rows) addAction({ kind: 'passive', nodeId: row.id })
    return { nodes: rows }
  })

  return [skills, damage, health, scenarios, investment, passive]
}
