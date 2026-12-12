import type { CalcResult, SkillCalculationDetails, SkillContributionSourceType, SkillCriticalContribution, SkillDamageBreakdown, SkillDamageStageValues, SkillDamageTransferTotal, SkillGainContribution, SkillConversionContribution, SkillModifierContribution, SkillSpeedContribution } from '@/types/calc'
import type { AnalysisSkillScope } from '@/engine/attributeAnalysis'

export type SourceType = SkillContributionSourceType

export interface SourceValue {
  type: SourceType
  value: number
}

export interface ModifierSourceValue extends SourceValue {
  source: string
  stat: string
  damageType: SkillDamageBreakdown['type']
  bucket: SkillModifierContribution['bucket']
}

export interface DamageFlow {
  from: string
  to: string
  value: number
  kind: 'gain' | 'conversion'
  source: string
  sourceType?: SourceType
}

export interface DamageRange {
  type: Exclude<SkillDamageBreakdown['type'], 'all'>
  min: number
  max: number
  average: number
  source: string
  sourceType?: SourceType
}

interface AddedDamageRange extends DamageRange {
  sourceType: SourceType
}

interface FinalDamageType {
  type: Exclude<SkillDamageBreakdown['type'], 'all'>
  averageHit: number
  finalDps: number
  share: number
  effectiveMultiplier: number | null
}

export interface DamageStructureSkillContext {
  parentSkillName?: string
  formName?: string
  statSetName?: string
  minionSkillName?: string
  actorName?: string
}

export interface DamageStructureReportData {
  skillName: string
  skillContext?: DamageStructureSkillContext
  skillType: SkillCalculationDetails['skillType']
  calculationScope: 'selectedSkill' | 'fullDps' | 'fallback'
  includedSkillCount: number
  totalDps: number | null
  averageHit: number | null
  averageDamage: number | null
  speed: number | null
  effectiveRate: number | null
  hitChance: number | null
  dpsMultiplier: number | null
  quantityMultiplier: number | null
  damageTypes: SkillDamageBreakdown[]
  /** Stage values used by the flow graph; for a full-DPS scope these are summed per skill. */
  stageDamageTypes: SkillDamageBreakdown[]
  baseRanges: DamageRange[]
  addedRanges: AddedDamageRange[]
  /** Starting base plus all separately exposed added damage, grouped by damage type. */
  combinedBaseRanges: DamageRange[]
  /** Sum of the average values in combinedBaseRanges. This is a base-pool value, not final average hit. */
  baseTotalAverage: number | null
  baseRole: 'weapon' | 'skillLevel' | 'mixed' | 'unknown'
  finalDamageTypes: FinalDamageType[]
  /** PoB's final per-type damage transfer totals, independent of source rows. */
  gainTotals: SkillDamageTransferTotal[]
  conversionTotals: SkillDamageTransferTotal[]
  baseSources: SourceValue[]
  gains: DamageFlow[]
  conversions: DamageFlow[]
  dpsVerification: {
    reported: number | null
    recalculated: number | null
    difference: number | null
    relativeDifference: number | null
    status: 'match' | 'difference' | 'unavailable'
  }
  increased: { total: number | null; factor: number | null; sources: SourceValue[]; details: ModifierSourceValue[] }
  more: { factor: number | null; sources: SourceValue[]; nodes: Array<{ type: SourceType; value: number; factor: number }>; details: ModifierSourceValue[] }
  speedModifiers: SkillSpeedContribution[]
  critModifiers: SkillCriticalContribution[]
  critChance: number | null
  critMultiplier: number | null
  effectiveMultipliers: Array<{ type: string; value: number }>
  effectiveBreakdown: string[]
  formula: string[]
}

function cleanSkillTitlePart(value?: string): string {
  return value?.replace(/\s+/g, ' ').trim() || ''
}

function isGenericSkillTitle(value: string): boolean {
  return /^(current skill|selected skill|triggered skill|skill damage summary|damage structure summary|当前技能|当前技能结果|触发技能|技能伤害汇总|伤害结构汇总|目前技能|觸發技能|技能傷害彙總|傷害結構彙總|트리거 스킬)$/i.test(value)
}

function buildReportSkillTitle(
  skill: SkillCalculationDetails['activeSkills'][number] | undefined,
  context: DamageStructureSkillContext | undefined,
  calculationScope: DamageStructureReportData['calculationScope'],
): string {
  const directName = cleanSkillTitlePart(skill?.label)
  const parentName = cleanSkillTitlePart(context?.parentSkillName || skill?.parentSkillName)
  const baseName = parentName && !isGenericSkillTitle(parentName)
    ? parentName
    : directName && !isGenericSkillTitle(directName)
      ? directName
      : cleanSkillTitlePart(context?.minionSkillName)
  const parts = [baseName]
  for (const value of [context?.formName, context?.statSetName, context?.minionSkillName]) {
    const part = cleanSkillTitlePart(value)
    if (part && !isGenericSkillTitle(part) && !parts.includes(part)) parts.push(part)
  }
  if (parts.some(Boolean)) return parts.filter(Boolean).join(' · ')
  return calculationScope === 'fullDps' ? 'Skill damage summary' : 'Damage structure summary'
}

export function sourceType(source: string, hint?: string): SourceType {
  if (hint === 'jewel') return 'jewel'
  if (hint === 'tree') return 'tree'
  if (hint === 'skill') return 'skill'
  if (hint === 'buff') return 'buff'
  if (hint === 'config') return 'config'
  const value = source.toLowerCase()
  if (/jewel|socket|radius|珠宝/.test(value)) return 'jewel'
  if (/tree|passive|talent|天赋/.test(value)) return 'tree'
  if (/skill|gem|support|技能/.test(value)) return 'skill'
  if (/buff|aura|curse|charge|战斗|光环/.test(value)) return 'buff'
  if (/config|enemy|敌人|配置/.test(value)) return 'config'
  return 'equipment'
}

function addSource(target: SourceValue[], source: string, value: number, hint?: SourceType): void {
  if (!Number.isFinite(value) || value === 0) return
  target.push({ type: sourceType(source, hint), value })
}

export function sumSourceValues(values: SourceValue[]): SourceValue[] {
  const grouped = new Map<SourceType, number>()
  for (const entry of values) grouped.set(entry.type, (grouped.get(entry.type) || 0) + entry.value)
  return [...grouped.entries()].map(([type, value]) => ({ type, value })).filter((entry) => Math.abs(entry.value) > 0.0001)
}

export function contributionSources(entries: Array<{ source: string; sourceType?: SourceType; value: number }>): SourceValue[] {
  return sumSourceValues(entries.map((entry) => ({ type: sourceType(entry.source, entry.sourceType), value: entry.value })))
}

function modifierSourceValues(entries: SkillModifierContribution[]): ModifierSourceValue[] {
  const grouped = new Map<string, ModifierSourceValue>()
  for (const entry of entries) {
    if (!Number.isFinite(entry.value) || entry.value === 0) continue
    const type = sourceType(entry.source, entry.sourceType)
    const key = `${entry.bucket}|${entry.damageType}|${entry.stat}|${type}|${entry.source}`
    const current = grouped.get(key)
    if (current) current.value += entry.value
    else grouped.set(key, { type, value: entry.value, source: entry.source, stat: entry.stat, damageType: entry.damageType, bucket: entry.bucket })
  }
  return [...grouped.values()]
}

function uniqueModifierEntries(entries: SkillModifierContribution[]): SkillModifierContribution[] {
  const seen = new Set<string>()
  return entries.filter((entry) => {
    // A broad modifier such as ElementalDamage is returned once for each
    // matching damage type. Keep one logical contribution for source totals.
    const key = `${entry.bucket}|${entry.stat}|${entry.value}|${entry.sourceType || ''}|${entry.source}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function toDamageRange(type: Exclude<SkillDamageBreakdown['type'], 'all'>, min: number, max: number, source: string, hint?: SourceType): DamageRange {
  return { type, min, max, average: (min + max) / 2, source, sourceType: sourceType(source, hint) }
}

function buildAddedDamageRanges(modifiers: SkillModifierContribution[]): AddedDamageRange[] {
  const ranges = new Map<string, AddedDamageRange>()
  for (const entry of modifiers) {
    if (entry.bucket !== 'addedMin' && entry.bucket !== 'addedMax' || entry.damageType === 'all') continue
    const entrySourceType = sourceType(entry.source, entry.sourceType)
    const key = `${entry.damageType}|${entrySourceType}|${entry.source}`
    const current = ranges.get(key) || {
      type: entry.damageType,
      min: 0,
      max: 0,
      average: 0,
      source: entry.source,
      sourceType: entrySourceType,
    }
    if (entry.bucket === 'addedMin') current.min += entry.value
    else current.max += entry.value
    current.average = (current.min + current.max) / 2
    ranges.set(key, current)
  }
  return [...ranges.values()].filter((entry) => entry.min !== 0 || entry.max !== 0)
}

function combineDamageRanges(ranges: Array<DamageRange | AddedDamageRange>): DamageRange[] {
  const grouped = new Map<DamageRange['type'], DamageRange & { sources: Set<string> }>()
  for (const entry of ranges) {
    const current = grouped.get(entry.type) || {
      type: entry.type,
      min: 0,
      max: 0,
      average: 0,
      source: '',
      sources: new Set<string>(),
    }
    current.min += Number.isFinite(entry.min) ? entry.min : 0
    current.max += Number.isFinite(entry.max) ? entry.max : 0
    if (entry.source) current.sources.add(entry.source)
    current.average = (current.min + current.max) / 2
    current.source = [...current.sources].join(' + ')
    grouped.set(entry.type, current)
  }
  return [...grouped.values()].map(({ sources: _sources, ...entry }) => entry)
}

function normalizeStageDamageType(
  entry: SkillDamageBreakdown,
): SkillDamageBreakdown {
  // Stage values are calculated inside PoB's offence pass. A breakdown line
  // is presentation text, so it must never be used to synthesize a stage.
  return { ...entry, stages: entry.stages }
}

const STAGE_NUMBER_KEYS: Array<keyof SkillDamageStageValues> = [
  'baseMin', 'baseMax', 'retainedMin', 'retainedMax', 'conversionMin', 'conversionMax', 'gainMin', 'gainMax',
  'summedMin', 'summedMax', 'increasedMin', 'increasedMax', 'moreStageMin', 'moreStageMax',
  'normalMin', 'normalMax', 'criticalMin', 'criticalMax', 'effectiveMin', 'effectiveMax',
  'normalAverage', 'criticalAverage', 'expectedAverage', 'effectiveAverage',
]

function aggregateStageDamageTypes(entries: Array<{ result: CalcResult; count: number }>): SkillDamageBreakdown[] {
  const grouped = new Map<Exclude<SkillDamageBreakdown['type'], 'all'>, SkillDamageBreakdown & { stages: SkillDamageStageValues }>()
  for (const entry of entries) {
    const count = Math.max(1, entry.count || 1)
    for (const damageType of entry.result.SkillDetails?.damageTypes || []) {
      if (damageType.type === 'all') continue
      const normalized = normalizeStageDamageType(damageType)
      const current = grouped.get(damageType.type) || {
        type: damageType.type,
        increased: 0,
        more: 0,
        finalDps: 0,
        finalAverage: 0,
        stages: {},
      }
      for (const key of STAGE_NUMBER_KEYS) {
        const value = normalized.stages?.[key]
        if (!Number.isFinite(value)) continue
        current.stages[key] = (current.stages[key] || 0) + (value as number) * count
      }
      current.finalDps = (current.finalDps || 0) + (damageType.finalDps || 0) * count
      current.finalAverage = current.stages.effectiveAverage ?? current.finalAverage ?? 0
      current.hitMin = current.stages.effectiveMin
      current.hitMax = current.stages.effectiveMax
      current.nonCritAverage = current.stages.normalAverage
      current.critAverage = current.stages.criticalAverage
      grouped.set(damageType.type, current)
    }
  }
  return [...grouped.values()]
}

export function buildDamageStructureReportData(
  result: CalcResult | null,
  scope?: AnalysisSkillScope,
  options: { totalDps?: number | null; finalDamageDps?: Record<string, number>; calculationScope?: DamageStructureReportData['calculationScope']; includedSkillCount?: number; aggregateSkills?: Array<{ result: CalcResult; count: number }>; skillContext?: DamageStructureSkillContext } = {},
): DamageStructureReportData | null {
  if (!result) return null
  const details = result.SkillDetails
  const skill = details?.activeSkills.find((entry) => entry.index === details.activeSkillIndex) || details?.activeSkills[0]
  const weaponBaseRanges: DamageRange[] = (details?.weaponDamage || []).map((entry) => toDamageRange(entry.damageType, entry.min, entry.max, entry.source || 'Weapon', entry.sourceType))
  const skillBaseRanges: DamageRange[] = (details?.skillDamage || []).map((entry) => toDamageRange(entry.damageType, entry.min, entry.max, entry.source || 'Skill level', entry.sourceType))
  const baseRanges: DamageRange[] = [...weaponBaseRanges, ...skillBaseRanges]
  const addedRanges = buildAddedDamageRanges(details?.modifiers || [])
  const combinedBaseRanges = combineDamageRanges([...baseRanges, ...addedRanges])
  const baseTotalAverage = combinedBaseRanges.length
    ? combinedBaseRanges.reduce((sum, entry) => sum + entry.average, 0)
    : null
  const baseSources: SourceValue[] = []
  for (const entry of [...baseRanges, ...addedRanges]) addSource(baseSources, entry.source, entry.average, entry.sourceType)
  // Some cached/native calculations expose only the top-level result. Keep
  // the report useful in that case without inventing a source split.
  if (!baseSources.length && Number.isFinite(result.AverageHit) && result.AverageHit > 0) {
    addSource(baseSources, 'Skill', result.AverageHit)
  }

  const flows = (entries: Array<SkillGainContribution | SkillConversionContribution>, kind: DamageFlow['kind']): DamageFlow[] => entries
    .filter((entry) => Number.isFinite(entry.value) && entry.value !== 0)
    .map((entry) => ({ from: entry.fromType, to: entry.toType, value: entry.value, kind, source: entry.source, sourceType: entry.sourceType }))
  const totalFlows = (entries: SkillDamageTransferTotal[], kind: DamageFlow['kind']): DamageFlow[] => entries
    .filter((entry) => Number.isFinite(entry.value) && entry.value !== 0)
    .map((entry) => ({
      from: entry.fromType,
      to: entry.toType,
      value: entry.value,
      kind,
      source: kind === 'conversion' ? 'Calculated conversion' : 'Calculated extra damage',
      sourceType: 'skill' as const,
    }))
  const collapseFlows = (entries: Array<SkillGainContribution | SkillConversionContribution>, kind: DamageFlow['kind']): DamageFlow[] => {
    const grouped = new Map<string, { fromTypes: Set<string>; to: string; value: number; source: string; sourceType?: SourceType }>()
    for (const entry of entries) {
      if (!Number.isFinite(entry.value) || entry.value === 0) continue
      const key = `${entry.stat}|${entry.source}|${entry.sourceType || ''}|${entry.toType}|${entry.value}`
      const current = grouped.get(key)
      if (current) current.fromTypes.add(entry.fromType)
      else grouped.set(key, { fromTypes: new Set([entry.fromType]), to: entry.toType, value: entry.value, source: entry.source, sourceType: entry.sourceType })
    }
    return [...grouped.values()].map((entry) => {
      const fromTypes = [...entry.fromTypes]
      // The runtime reports aggregate modifiers together with their expanded
      // elemental rows. Prefer the aggregate semantic so the graph can show
      // one logical source and expand it into source lanes only when rendered.
      const from = fromTypes.includes('all')
        ? 'all'
        : fromTypes.includes('nonChaos')
          ? 'nonChaos'
          : fromTypes.includes('elemental')
            ? 'elemental'
            : fromTypes.length === 1
              ? fromTypes[0]
              : fromTypes.length === 3 && ['fire', 'cold', 'lightning'].every((type) => fromTypes.includes(type))
                ? 'elemental'
                : fromTypes.length >= 4 && !fromTypes.includes('chaos')
                  ? 'nonChaos'
                  : 'all'
      return { from, to: entry.to, value: entry.value, kind, source: entry.source, sourceType: entry.sourceType }
    })
  }
  // The report lists logical modifier rows. The graph separately uses the
  // full transfer matrix from gainTotals/conversionTotals for routing.
  const gainFlows = details?.gains?.length ? collapseFlows(details.gains, 'gain') : details?.gainTotals?.length ? totalFlows(details.gainTotals, 'gain') : []
  const conversionFlows = details?.conversions?.length ? collapseFlows(details.conversions, 'conversion') : details?.conversionTotals?.length ? totalFlows(details.conversionTotals, 'conversion') : []
  const increasedMods = uniqueModifierEntries((details?.modifiers || []).filter((entry) => entry.bucket === 'increased'))
  const moreMods = uniqueModifierEntries((details?.modifiers || []).filter((entry) => entry.bucket === 'more'))
  const increasedTotal = details ? increasedMods.reduce((sum, entry) => sum + entry.value, 0) : null
  const moreFactor = details
    ? moreMods.length
      ? moreMods.reduce((factor, entry) => factor * (1 + entry.value / 100), 1)
      : 1 + ((details.damageTypes || []).find((entry) => entry.type === 'all')?.more || 0) / 100
    : null
  const effectiveRate = Number.isFinite(details?.effectiveRate) ? details!.effectiveRate! : Number.isFinite(details?.speed) ? details!.speed! : Number.isFinite(result.Speed) ? result.Speed : null
  const hitChance = Number.isFinite(details?.hitChance) ? details!.hitChance! : 100
  const dpsMultiplier = Number.isFinite(details?.dpsMultiplier) ? details!.dpsMultiplier! : 1
  const quantityMultiplier = Number.isFinite(details?.quantityMultiplier) ? details!.quantityMultiplier! : 1
  const damageTypes = (details?.damageTypes || []).filter((entry): entry is SkillDamageBreakdown & { type: Exclude<SkillDamageBreakdown['type'], 'all'> } => entry.type !== 'all')
  const normalizedDamageTypes = damageTypes.map((entry) => normalizeStageDamageType(entry)) as Array<SkillDamageBreakdown & { type: Exclude<SkillDamageBreakdown['type'], 'all'> }>
  const resolvedCombinedBaseRanges = combinedBaseRanges
  const resolvedBaseTotalAverage = resolvedCombinedBaseRanges.length
    ? resolvedCombinedBaseRanges.reduce((sum, entry) => sum + entry.average, 0)
    : null
  const calculationScope = options.calculationScope || (scope?.mode === 'full-dps' ? 'fullDps' : scope?.mode === 'fallback' ? 'fallback' : result.FullSkillDPS?.length ? 'fullDps' : 'selectedSkill')
  const stageDamageTypes = calculationScope === 'selectedSkill'
    ? normalizedDamageTypes
    : aggregateStageDamageTypes(options.aggregateSkills || [])
  const aggregateAverageHit = stageDamageTypes.reduce((sum, entry) => sum + (entry.stages?.effectiveAverage || 0), 0)
  const reportAverageHit = calculationScope === 'selectedSkill'
    ? (Number.isFinite(details?.averageHit) ? details!.averageHit! : Number.isFinite(result.AverageHit) ? result.AverageHit : null)
    : stageDamageTypes.length ? aggregateAverageHit : null
  const finalTypeDpsOverride = options.finalDamageDps && Object.keys(options.finalDamageDps).length > 0 ? options.finalDamageDps : null
  const finalTypeTotal = finalTypeDpsOverride
    ? Object.values(finalTypeDpsOverride).reduce((sum, value) => sum + (Number.isFinite(value) && value > 0 ? value : 0), 0)
    : normalizedDamageTypes.reduce((sum, entry) => {
    const average = damageTypeValue(entry)
    return sum + (Number.isFinite(entry.finalDps) ? entry.finalDps! : average * hitChance / 100 * (effectiveRate || 0) * dpsMultiplier * quantityMultiplier)
  }, 0)
  const finalDamageTypes: FinalDamageType[] = normalizedDamageTypes
    .map((entry) => {
      const averageHit = damageTypeValue(entry)
      const finalDps = finalTypeDpsOverride?.[entry.type] ?? (Number.isFinite(entry.finalDps) ? entry.finalDps! : averageHit * hitChance / 100 * (effectiveRate || 0) * dpsMultiplier * quantityMultiplier)
      return { type: entry.type, averageHit, finalDps, share: finalTypeTotal > 0 ? finalDps / finalTypeTotal * 100 : 0, effectiveMultiplier: Number.isFinite(entry.effectiveMultiplier) ? entry.effectiveMultiplier! : null }
    })
    .filter((entry) => entry.finalDps > 0 || normalizedDamageTypes.some((source) => source.type === entry.type && damageTypeValue(source) > 0))
  if (finalTypeDpsOverride) {
    const existingTypes = new Set(finalDamageTypes.map((entry) => entry.type))
    for (const [type, finalDps] of Object.entries(finalTypeDpsOverride)) {
      if (existingTypes.has(type as FinalDamageType['type']) || !Number.isFinite(finalDps) || finalDps <= 0) continue
      finalDamageTypes.push({ type: type as FinalDamageType['type'], averageHit: 0, finalDps, share: finalTypeTotal > 0 ? finalDps / finalTypeTotal * 100 : 0, effectiveMultiplier: null })
    }
  }
  const reportTotalDps = options.totalDps != null
    ? options.totalDps
    : scope?.entries.length
      ? scope.entries.reduce((sum, entry) => sum + entry.dps, 0)
      : preferredDps(result, details)
  const recalculatedDps = finalDamageTypes.length
    ? finalDamageTypes.reduce((sum, entry) => sum + (Number.isFinite(entry.finalDps) ? Math.max(0, entry.finalDps) : 0), 0)
    : null
  const dpsDifference = reportTotalDps != null && recalculatedDps != null ? recalculatedDps - reportTotalDps : null
  const dpsTolerance = reportTotalDps == null ? null : Math.max(1, Math.abs(reportTotalDps) * 0.001)
  const dpsVerification = reportTotalDps == null || recalculatedDps == null
    ? { reported: reportTotalDps, recalculated: recalculatedDps, difference: dpsDifference, relativeDifference: null, status: 'unavailable' as const }
    : { reported: reportTotalDps, recalculated: recalculatedDps, difference: dpsDifference, relativeDifference: reportTotalDps === 0 ? null : dpsDifference! / reportTotalDps * 100, status: Math.abs(dpsDifference!) <= dpsTolerance! ? 'match' as const : 'difference' as const }
  return {
    skillName: buildReportSkillTitle(skill, options.skillContext, calculationScope),
    skillContext: options.skillContext,
    skillType: details?.skillType || 'other',
    calculationScope,
    includedSkillCount: options.includedSkillCount || scope?.entries.length || result.FullSkillDPS?.length || result.AllSkillDPS?.length || 1,
    // The analysis page aggregates the same scope. Do not replace that total
    // with the representative skill's own DPS.
    totalDps: reportTotalDps,
    averageHit: reportAverageHit,
    averageDamage: calculationScope === 'selectedSkill' && Number.isFinite(details?.averageDamage) ? details!.averageDamage! : null,
    speed: calculationScope === 'selectedSkill' ? (Number.isFinite(details?.speed) ? details!.speed! : Number.isFinite(result.Speed) ? result.Speed : null) : null,
    effectiveRate: calculationScope === 'selectedSkill' ? effectiveRate : null,
    hitChance: calculationScope === 'selectedSkill' ? (Number.isFinite(details?.hitChance) ? details!.hitChance! : null) : null,
    dpsMultiplier: calculationScope === 'selectedSkill' ? (Number.isFinite(details?.dpsMultiplier) ? details!.dpsMultiplier! : null) : null,
    quantityMultiplier: calculationScope === 'selectedSkill' ? (Number.isFinite(details?.quantityMultiplier) ? details!.quantityMultiplier! : null) : null,
    damageTypes: normalizedDamageTypes,
    stageDamageTypes,
    baseRanges,
    addedRanges,
    combinedBaseRanges: resolvedCombinedBaseRanges,
    baseTotalAverage: resolvedBaseTotalAverage,
    baseRole: weaponBaseRanges.length && skillBaseRanges.length ? 'mixed' : weaponBaseRanges.length ? 'weapon' : skillBaseRanges.length ? 'skillLevel' : 'unknown',
    finalDamageTypes,
    gainTotals: details?.gainTotals || [],
    conversionTotals: details?.conversionTotals || [],
    baseSources: sumSourceValues(baseSources),
    gains: gainFlows,
    conversions: conversionFlows,
    dpsVerification,
    increased: { total: increasedTotal, factor: increasedTotal == null ? null : 1 + increasedTotal / 100, sources: sumSourceValues(increasedMods.map((entry) => ({ type: sourceType(entry.source, entry.sourceType), value: entry.value }))), details: modifierSourceValues(increasedMods) },
    more: { factor: moreFactor, sources: sumSourceValues(moreMods.map((entry) => ({ type: sourceType(entry.source, entry.sourceType), value: entry.value }))), nodes: moreMods.map((entry) => ({ type: sourceType(entry.source, entry.sourceType), value: entry.value, factor: 1 + entry.value / 100 })), details: modifierSourceValues(moreMods) },
    speedModifiers: details?.speedModifiers || [],
    critModifiers: details?.critModifiers || [],
    critChance: Number.isFinite(details?.critChance) ? details!.critChance! : Number.isFinite(result.CritChance) ? result.CritChance : null,
    critMultiplier: Number.isFinite(details?.critMultiplier) ? details!.critMultiplier! : Number.isFinite(result.CritMultiplier) ? result.CritMultiplier : null,
    effectiveMultipliers: (details?.damageTypes || []).filter((entry) => entry.type !== 'all' && Number.isFinite(entry.effectiveMultiplier)).map((entry) => ({ type: entry.type, value: entry.effectiveMultiplier! })),
    effectiveBreakdown: [...new Set((details?.damageTypes || []).flatMap((entry) => entry.effectiveBreakdown || []))].slice(0, 6),
    formula: details?.dpsFormula || [],
  }
}

export function damageTypeValue(entry: SkillDamageBreakdown): number {
  return entry.finalAverage ?? entry.averageHit ?? ((entry.hitMin || 0) + (entry.hitMax || 0)) / 2
}

function preferredDps(result: CalcResult, details?: SkillCalculationDetails): number | null {
  const candidates = [details?.totalDps, result.TotalDPS, result.FullDPS, result.AllDPS]
  return candidates.find((value) => typeof value === 'number' && Number.isFinite(value) && value > 0)
    ?? candidates.find((value) => typeof value === 'number' && Number.isFinite(value))
    ?? null
}
