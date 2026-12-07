import { formatUiNumber, uiText } from '@/i18n/uiLocale'
import type { DamageStructureReportData } from './damageStructure'
import type { SkillDamageStageValues } from '@/types/calc'

type Language = Parameters<typeof uiText>[0]
type DamageType = 'physical' | 'lightning' | 'cold' | 'fire' | 'chaos'
type GraphStage = 'base' | 'conversion' | 'gain' | 'increased' | 'more' | 'crit' | 'defence' | 'averageHit' | 'rate' | 'final'

export interface GraphNodeModel {
  id: string
  stage: GraphStage
  x: number
  y: number
  width: number
  height: number
  title: string
  value: string
  detail: string
  meta?: string
  metaEmphasis?: boolean
  kind: 'damage' | 'flow' | 'result' | 'shared'
  damageType?: DamageType
  color: string
}

interface GraphEdgeModel {
  id: string
  from: string
  to: string
  label?: string
  labelPlacement?: 'line' | 'target'
  color: string
  dashed?: boolean
  transfer?: { kind: 'gain' | 'conversion'; from: DamageType; to: DamageType; value: number }
}

export interface GraphModel {
  width: number
  height: number
  title: string
  stageHeaders: Array<{ x: number; width: number; title: string; value: string; detail: string; color: string }>
  lanes: Array<{ y: number; height: number; label: string; color: string }>
  nodes: GraphNodeModel[]
  edges: GraphEdgeModel[]
}

const DAMAGE_TYPES: DamageType[] = ['physical', 'fire', 'cold', 'lightning', 'chaos']
const TYPE_COLORS: Record<DamageType, string> = {
  physical: '#c2b18d',
  fire: '#df705c',
  cold: '#dcecff',
  lightning: '#83c8ff',
  chaos: '#b58bd7',
}
const STAGE_COLORS: Record<GraphStage, string> = {
  base: '#b8904d',
  conversion: '#6f9fc0',
  gain: '#c38a66',
  increased: '#d0a85c',
  more: '#d36f63',
  crit: '#aa83c5',
  defence: '#70818c',
  averageHit: '#c3a868',
  rate: '#7eb69c',
  final: '#e05f59',
}
export const GRAPH_TITLE_TOP = 14
export const GRAPH_TITLE_HEIGHT = 42
export const GRAPH_HEADER_TOP = GRAPH_TITLE_TOP + GRAPH_TITLE_HEIGHT + 14
export const GRAPH_HEADER_HEIGHT = 156
const GRAPH_HEADER_GAP = 22
export const GRAPH_SUMMARY_HEIGHT = 96

function l(language: Language, en: string, zhCN: string, zhTW = zhCN, koKR = en): string {
  return uiText(language, en, zhCN, zhTW, koKR)
}

export function formatNumber(value: number | null | undefined, language: Language, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return formatUiNumber(value, language, { maximumFractionDigits: digits })
}

function formatPercent(value: number | null | undefined, language: Language, digits = 1): string {
  return value == null || !Number.isFinite(value) ? '—' : `${formatNumber(value, language, digits)}%`
}

function formatSignedNumber(value: number | null | undefined, language: Language): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${value >= 0 ? '+' : ''}${formatNumber(value, language, 0)}`
}

export function damageTypeLabel(type: string, language: Language): string {
  const labels: Record<string, [string, string, string, string]> = {
    physical: ['Physical', '物理', '物理', '물리'],
    lightning: ['Lightning', '闪电', '閃電', '번개'],
    cold: ['Cold', '冰霜', '冰霜', '냉기'],
    fire: ['Fire', '火焰', '火焰', '화염'],
    chaos: ['Chaos', '混沌', '混沌', '카오스'],
  }
  const [en, zhCN, zhTW, koKR] = labels[type] || [type, type, type, type]
  return l(language, en, zhCN, zhTW, koKR)
}

function isDamageType(value: string): value is DamageType {
  return DAMAGE_TYPES.includes(value as DamageType)
}

export function transferSourceLabel(value: string, language: Language): string {
  if (isDamageType(value)) return damageTypeLabel(value, language)
  if (value === 'elemental') return l(language, 'Elemental damage', '元素伤害')
  if (value === 'nonChaos') return l(language, 'Non-chaos damage', '非混沌伤害')
  return l(language, 'All damage', '全部伤害')
}

export function expandTransferSource(from: string): DamageType[] {
  if (isDamageType(from)) return [from]
  if (from === 'elemental') return ['fire', 'cold', 'lightning']
  if (from === 'nonChaos') return ['physical', 'fire', 'cold', 'lightning']
  if (from === 'all') return DAMAGE_TYPES
  return []
}

function rangeAverage(min: number | null | undefined, max: number | null | undefined): number | null {
  return Number.isFinite(min) && Number.isFinite(max) ? ((min as number) + (max as number)) / 2 : null
}

function averageText(min: number | null | undefined, max: number | null | undefined, language: Language): string {
  const average = rangeAverage(min, max)
  if (average == null) return l(language, 'Value unavailable', '数值不可用')
  return formatNumber(average, language, 0)
}

function averageValueText(min: number | null | undefined, max: number | null | undefined, fallback: number | null | undefined, language: Language): string {
  const average = rangeAverage(min, max)
  return formatNumber(average ?? fallback, language, 0)
}

function sumStageValues(first: number | null | undefined, second: number | null | undefined): number | null {
  if (!Number.isFinite(first) && !Number.isFinite(second)) return null
  return (Number.isFinite(first) ? first as number : 0) + (Number.isFinite(second) ? second as number : 0)
}

function stageConversionPool(stage: SkillDamageStageValues | undefined, bound: 'min' | 'max'): number | null {
  return stage ? sumStageValues(stage[`retained${bound === 'min' ? 'Min' : 'Max'}`], stage[`conversion${bound === 'min' ? 'Min' : 'Max'}`]) : null
}

function hasPositiveRange(min: number | null | undefined, max: number | null | undefined): boolean {
  return [min, max].some((value) => Number.isFinite(value) && Math.abs(value as number) > 0.0001)
}

function averageOfStageRange(stage: NonNullable<SkillDamageStageValues | undefined> | undefined, min: keyof SkillDamageStageValues, max: keyof SkillDamageStageValues): number | null {
  if (!stage) return null
  return rangeAverage(stage[min] as number | undefined, stage[max] as number | undefined)
}

function stageFactor(
  stage: SkillDamageStageValues | undefined,
  factor: keyof SkillDamageStageValues,
  beforeMin: keyof SkillDamageStageValues,
  beforeMax: keyof SkillDamageStageValues,
  afterMin: keyof SkillDamageStageValues,
  afterMax: keyof SkillDamageStageValues,
): number | null {
  const explicit = stage?.[factor]
  if (Number.isFinite(explicit)) return explicit as number
  const before = averageOfStageRange(stage, beforeMin, beforeMax)
  const after = averageOfStageRange(stage, afterMin, afterMax)
  return before != null && before !== 0 && after != null ? after / before : null
}

function stageFactorForTotals(before: number | null, after: number | null): number | null {
  return before != null && before !== 0 && after != null ? after / before : null
}

function transferRows(data: DamageStructureReportData, kind: 'gain' | 'conversion'): Array<{ from: string; to: string; value: number }> {
  const rows = kind === 'gain' ? data.gains : data.conversions
  if (rows.length) return rows.map((entry) => ({ from: entry.from, to: entry.to, value: entry.value }))
  const totals = kind === 'gain' ? data.gainTotals : data.conversionTotals
  return totals.map((entry) => ({ from: entry.fromType, to: entry.toType, value: entry.value }))
}

function hasStageDamage(stage: NonNullable<DamageStructureReportData['stageDamageTypes'][number]['stages']>): boolean {
  return [stage.baseMin, stage.baseMax, stage.summedMin, stage.summedMax, stage.moreStageMin, stage.moreStageMax, stage.expectedAverage, stage.effectiveAverage]
    .some((value) => Number.isFinite(value) && Math.abs(value as number) > 0)
}

function rangeDisplay(min: number | null | undefined, max: number | null | undefined, language: Language): string {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return '—'
  const minValue = min as number
  const maxValue = max as number
  if (Math.abs(maxValue - minValue) < 0.0001) return formatNumber(minValue, language, 0)
  return `[${formatNumber(minValue, language, 0)} - ${formatNumber(maxValue, language, 0)}]`
}

function rangeSummary(min: number | null | undefined, max: number | null | undefined, language: Language): string {
  const average = rangeAverage(min, max)
  if (average == null) return '—'
  const display = rangeDisplay(min, max, language)
  return Math.abs((max as number) - (min as number)) < 0.0001
    ? display
    : `${display} ${l(language, 'average', '平均')} ${formatNumber(average, language, 0)}`
}

function expectedCritRange(stage: SkillDamageStageValues | undefined, critChance: number | null | undefined): { min: number; max: number } | null {
  if (!stage || !Number.isFinite(critChance) || !Number.isFinite(stage.normalMin) || !Number.isFinite(stage.normalMax) || !Number.isFinite(stage.criticalMin) || !Number.isFinite(stage.criticalMax)) return null
  const chance = (critChance as number) / 100
  return {
    min: (stage.normalMin as number) * (1 - chance) + (stage.criticalMin as number) * chance,
    max: (stage.normalMax as number) * (1 - chance) + (stage.criticalMax as number) * chance,
  }
}

function baseFormulaText(stage: SkillDamageStageValues | undefined, skillType: DamageStructureReportData['skillType'], language: Language): string | null {
  if (!stage || !Number.isFinite(stage.baseMin) || !Number.isFinite(stage.baseMax) || !Number.isFinite(stage.baseMultiplier)) return null
  const sourceMin = stage.baseSourceMin
  const sourceMax = stage.baseSourceMax
  const addedMin = stage.flatAddedMin
  const addedMax = stage.flatAddedMax
  const hasSource = hasPositiveRange(sourceMin, sourceMax)
  const hasAdded = hasPositiveRange(addedMin, addedMax)
  if (!hasSource && !hasAdded) return null
  const sourceLabel = skillType === 'attack'
    ? l(language, 'Weapon', '武器')
    : skillType === 'spell'
      ? l(language, 'Skill level', '技能等级')
      : l(language, 'Skill base', '技能基底')
  const terms: string[] = []
  if (hasSource) terms.push(`${sourceLabel} ${rangeDisplay(sourceMin, sourceMax, language)}`)
  if (hasAdded) {
    const addedMultiplier = Number.isFinite(stage.flatAddedMultiplier) ? stage.flatAddedMultiplier as number : 1
    const addedText = `${l(language, 'flat added', '平坦额外')} ${rangeDisplay(addedMin, addedMax, language)}`
    terms.push(addedMultiplier !== 1 ? `${addedText} ×${formatNumber(addedMultiplier, language, 2)}` : addedText)
  }
  const input = terms.length > 1 ? `(${terms.join(' + ')})` : terms[0]
  return `${input} ×${formatNumber(stage.baseMultiplier, language, 2)}\n= ${rangeDisplay(stage.baseMin, stage.baseMax, language)}`
}

export function buildDamageFlowGraph(data: DamageStructureReportData, language: Language, skillLevel?: number): GraphModel {
  const nodeWidth = 168
  const nodeHeight = 108
  const flowWidth = 198
  const stageGap = 16
  const leftRail = 96
  const stageWidths: Array<{ stage: GraphStage; width: number; label: string }> = [
    { stage: 'base', width: nodeWidth, label: l(language, 'Damage base', '伤害基底') },
    { stage: 'conversion', width: flowWidth, label: l(language, 'Conversion', '转换') },
    { stage: 'gain', width: flowWidth, label: l(language, 'Gain as extra', '额外 (Gain)') },
    { stage: 'increased', width: nodeWidth, label: l(language, 'Increased by type', '按类型同类提高') },
    { stage: 'more', width: nodeWidth, label: l(language, 'More by type', '按类型独立增幅') },
    { stage: 'crit', width: nodeWidth, label: l(language, 'Critical expectation', '暴击期望') },
    { stage: 'defence', width: nodeWidth, label: l(language, 'Enemy defence', '敌人防御') },
    { stage: 'averageHit', width: nodeWidth, label: l(language, 'Average hit', '平均命中') },
    { stage: 'rate', width: nodeWidth, label: l(language, 'Output rate', '输出频率') },
    { stage: 'final', width: nodeWidth, label: l(language, 'Final DPS', '最终 DPS') },
  ]
  const stageX = new Map<GraphStage, number>()
  let cursor = leftRail
  for (const entry of stageWidths) {
    stageX.set(entry.stage, cursor)
    cursor += entry.width + stageGap
  }

  const laneHeight = 142
  const laneGap = Math.max(158, Math.min(236, laneHeight + 20))
  const laneTop = GRAPH_HEADER_TOP + GRAPH_HEADER_HEIGHT + GRAPH_HEADER_GAP
  const laneY = new Map<DamageType, number>(DAMAGE_TYPES.map((type, index) => [type, laneTop + index * laneGap]))
  const activeTypes = new Set<DamageType>()
  if (data.calculationScope === 'selectedSkill') {
    for (const range of data.combinedBaseRanges) if (isDamageType(range.type) && range.average !== 0) activeTypes.add(range.type)
  }
  for (const entry of data.finalDamageTypes) if (isDamageType(entry.type) && entry.finalDps > 0) activeTypes.add(entry.type)
  for (const entry of data.stageDamageTypes) if (isDamageType(entry.type) && entry.stages && hasStageDamage(entry.stages)) activeTypes.add(entry.type)

  const nodes: GraphNodeModel[] = []
  const edges: GraphEdgeModel[] = []
  const visibleNodes = new Set<string>()
  const addNode = (node: GraphNodeModel) => {
    nodes.push(node)
    visibleNodes.add(node.id)
  }
  const nodeId = (stage: GraphStage, type: DamageType) => `${stage}-${type}`
  // A selected-skill report already has the same stage rows in damageTypes.
  // Keep that direct payload as a fallback so a stale/partial aggregate cannot
  // turn a valid PoB result into an all-unavailable graph.
  const stageEntries = data.stageDamageTypes.length || data.calculationScope !== 'selectedSkill'
    ? data.stageDamageTypes
    : data.damageTypes
  const damageDetails = new Map(stageEntries.filter((entry) => isDamageType(entry.type)).map((entry) => [entry.type, entry]))
  const stageByType = new Map(DAMAGE_TYPES.map((type) => [type, damageDetails.get(type)?.stages]))
  const gainRows = transferRows(data, 'gain')
  const gainTargetTypes = new Set(gainRows.filter((row) => isDamageType(row.to) && Number.isFinite(row.value) && row.value !== 0).map((row) => row.to as DamageType))
  const stageTotal = (read: (stage: NonNullable<ReturnType<typeof stageByType.get>>) => number | null | undefined): number | null => {
    let total = 0
    let hasValue = false
    for (const stage of stageByType.values()) {
      const value = stage ? read(stage) : null
      if (Number.isFinite(value)) {
        total += value as number
        hasValue = true
      }
    }
    return hasValue ? total : null
  }
  const averageStage = (stage: NonNullable<ReturnType<typeof stageByType.get>> | undefined, min: keyof NonNullable<ReturnType<typeof stageByType.get>>, max: keyof NonNullable<ReturnType<typeof stageByType.get>>) => stage ? rangeAverage(stage[min] as number | undefined, stage[max] as number | undefined) : null

  for (const type of DAMAGE_TYPES) {
    if (!activeTypes.has(type)) continue
    const stage = stageByType.get(type)
    const increasedFactor = stageFactor(stage, 'increasedFactor', 'summedMin', 'summedMax', 'increasedMin', 'increasedMax')
    const moreFactor = stageFactor(stage, 'moreFactor', 'increasedMin', 'increasedMax', 'moreStageMin', 'moreStageMax')
    const conversionMin = stageConversionPool(stage, 'min')
    const conversionMax = stageConversionPool(stage, 'max')
    const hasOriginalBase = hasPositiveRange(stage?.baseMin, stage?.baseMax)
    const hasConversion = hasPositiveRange(stage?.conversionMin, stage?.conversionMax)
    const hasGain = hasPositiveRange(stage?.gainMin, stage?.gainMax)
      && (gainTargetTypes.size === 0 || gainTargetTypes.has(type))
    const critRange = expectedCritRange(stage, data.critChance)
    const moreAverage = averageOfStageRange(stage, 'moreStageMin', 'moreStageMax')
    const increasedAverage = averageOfStageRange(stage, 'increasedMin', 'increasedMax')
    const moreAverageFactor = stageFactorForTotals(increasedAverage, moreAverage)
    const gainBeforeAverage = rangeAverage(conversionMin, conversionMax)
    const gainAfterAverage = averageOfStageRange(stage, 'summedMin', 'summedMax')
    // Gain is an independent branch calculated by PoB. Do not infer it by
    // subtracting two displayed pools: that hides rounding and can mix scales.
    const gainContributionAverage = averageOfStageRange(stage, 'gainMin', 'gainMax')
    const baseFormula = data.calculationScope === 'selectedSkill' ? baseFormulaText(stage, data.skillType, language) : null
    addNode({
      id: nodeId('base', type),
      stage: 'base',
      x: stageX.get('base')!,
      y: laneY.get(type)! - nodeHeight / 2,
      width: nodeWidth,
      height: nodeHeight,
      title: `${damageTypeLabel(type, language)} ${l(language, 'base', '基底')}`,
      value: hasOriginalBase ? rangeSummary(stage?.baseMin, stage?.baseMax, language) : '—',
      detail: stage
        ? hasOriginalBase
          ? baseFormula || `${l(language, 'Average value', '平均值')}: ${averageText(stage.baseMin, stage.baseMax, language)}`
          : l(language, 'No original base; supplied by conversion or Gain', '没有原始基底；由转换或 Gain 提供')
        : l(language, 'PoB stage data unavailable', 'PoB 阶段数据不可用'),
      meta: stage
        ? hasOriginalBase
          ? baseFormula && Number.isFinite(stage.baseMultiplier)
            ? `${l(language, 'Skill base multiplier', '技能基础倍率')} ×${formatNumber(stage.baseMultiplier, language, 2)}`
            : l(language, 'Original base damage', '原始基底点伤')
          : l(language, 'No original base damage', '无原始基底点伤')
        : undefined,
      kind: 'damage',
      damageType: type,
      color: TYPE_COLORS[type],
    })
    if (hasConversion) addNode({
        id: nodeId('conversion', type),
        stage: 'conversion',
        x: stageX.get('conversion')!,
        y: laneY.get(type)! - nodeHeight / 2,
        width: flowWidth,
        height: nodeHeight,
        title: `${damageTypeLabel(type, language)} ${l(language, 'conversion', '转换')}`,
        value: averageValueText(conversionMin, conversionMax, null, language),
        detail: stage ? `${l(language, 'Retained', '保留')} ${averageText(stage.retainedMin, stage.retainedMax, language)} + ${l(language, 'converted in', '转入')} ${averageText(stage.conversionMin, stage.conversionMax, language)} = ${averageText(conversionMin, conversionMax, language)}` : l(language, 'PoB stage data unavailable', 'PoB 阶段数据不可用'),
        meta: stage ? l(language, 'Before Gain', 'Gain 前') : undefined,
        kind: 'flow',
        damageType: type,
        color: STAGE_COLORS.conversion,
      })
    if (hasGain) addNode({
        id: nodeId('gain', type),
        stage: 'gain',
        x: stageX.get('gain')!,
        y: laneY.get(type)! - nodeHeight / 2,
        width: flowWidth,
        height: nodeHeight,
        title: `${damageTypeLabel(type, language)} ${l(language, 'Gain as extra', '额外 (Gain)')}`,
        value: averageValueText(stage?.summedMin, stage?.summedMax, null, language),
        detail: stage && gainBeforeAverage != null && gainAfterAverage != null
          ? `${l(language, 'After conversion', '转换后')} ${formatNumber(gainBeforeAverage, language, 0)} + ${l(language, 'Extra contribution', '额外贡献')} ${formatSignedNumber(gainContributionAverage, language)} = ${formatNumber(gainAfterAverage, language, 0)}`
          : stage ? `${l(language, 'After conversion', '转换后')} ${averageText(conversionMin, conversionMax, language)} + ${l(language, 'Extra contribution', '额外贡献')} ${formatSignedNumber(gainContributionAverage, language)} = ${averageText(stage.summedMin, stage.summedMax, language)}` : l(language, 'PoB stage data unavailable', 'PoB 阶段数据不可用'),
        meta: stage ? l(language, 'New damage pool', '新增伤害池') : undefined,
        kind: 'flow',
        damageType: type,
        color: STAGE_COLORS.gain,
      })
    addNode({
      id: nodeId('increased', type),
      stage: 'increased',
      x: stageX.get('increased')!,
      y: laneY.get(type)! - nodeHeight / 2,
      width: nodeWidth,
      height: nodeHeight,
      title: `${damageTypeLabel(type, language)} ${l(language, 'increased', '同类提高')}`,
      value: averageValueText(stage?.increasedMin, stage?.increasedMax, null, language),
      detail: stage
        ? increasedFactor != null
          ? `${averageText(stage.summedMin, stage.summedMax, language)} × ${formatNumber(increasedFactor, language, 2)} = ${averageText(stage.increasedMin, stage.increasedMax, language)}`
          : `${l(language, 'Summed per-skill stage', '各技能阶段合计')} → ${averageText(stage.increasedMin, stage.increasedMax, language)}`
        : l(language, 'PoB stage data unavailable', 'PoB 阶段数据不可用'),
      meta: increasedFactor == null ? undefined : `×${formatNumber(increasedFactor, language, 2)}`,
      metaEmphasis: increasedFactor != null,
      kind: 'damage',
      damageType: type,
      color: STAGE_COLORS.increased,
    })
    addNode({
      id: nodeId('more', type),
      stage: 'more',
      x: stageX.get('more')!,
      y: laneY.get(type)! - nodeHeight / 2,
      width: nodeWidth,
      height: nodeHeight,
      title: `${damageTypeLabel(type, language)} ${l(language, 'More', '独立增幅')}`,
      value: averageValueText(stage?.moreStageMin, stage?.moreStageMax, null, language),
      detail: stage
        ? moreFactor != null
            ? `${averageText(stage.increasedMin, stage.increasedMax, language)} × ${formatNumber(moreAverageFactor ?? moreFactor, language, 2)} = ${averageText(stage.moreStageMin, stage.moreStageMax, language)}`
            : `${l(language, 'Summed per-skill stage', '各技能阶段合计')} → ${averageText(stage.moreStageMin, stage.moreStageMax, language)}`
        : l(language, 'PoB stage data unavailable', 'PoB 阶段数据不可用'),
      meta: (moreAverageFactor ?? moreFactor) == null ? undefined : `×${formatNumber(moreAverageFactor ?? moreFactor, language, 2)}`,
      metaEmphasis: (moreAverageFactor ?? moreFactor) != null,
      kind: 'damage',
      damageType: type,
      color: STAGE_COLORS.more,
    })
    addNode({
      id: nodeId('crit', type),
      stage: 'crit',
      x: stageX.get('crit')!,
      y: laneY.get(type)! - nodeHeight / 2,
      width: nodeWidth,
      height: nodeHeight,
      title: `${damageTypeLabel(type, language)} ${l(language, 'crit expectation', '暴击期望')}`,
      value: critRange ? averageValueText(critRange.min, critRange.max, stage?.expectedAverage, language) : formatNumber(stage?.expectedAverage, language, 0),
      detail: data.calculationScope === 'selectedSkill' && stage && stage.normalAverage != null && stage.criticalAverage != null && data.critChance != null
        ? `${formatNumber(stage.normalAverage, language, 0)} × ${formatPercent(100 - data.critChance, language)} + ${formatNumber(stage.criticalAverage, language, 0)} × ${formatPercent(data.critChance, language)} = ${formatNumber(stage.expectedAverage, language, 0)}`
        : stage?.expectedAverage != null ? l(language, 'Exact per-skill critical expectation sum', '各技能暴击期望精确合计') : l(language, 'PoB critical stage data unavailable', 'PoB 暴击阶段数据不可用'),
      meta: stage ? data.calculationScope === 'selectedSkill' ? `${l(language, 'Crit chance', '暴击率')} ${formatPercent(data.critChance, language)} · ${l(language, 'Crit multiplier', '暴击倍率')} ×${formatNumber(data.critMultiplier, language, 2)}` : l(language, 'Exact per-skill expectation sum', '各技能期望伤害精确合计') : undefined,
      kind: 'damage',
      damageType: type,
      color: STAGE_COLORS.crit,
    })
    addNode({
      id: nodeId('defence', type),
      stage: 'defence',
      x: stageX.get('defence')!,
      y: laneY.get(type)! - nodeHeight / 2,
      width: nodeWidth,
      height: nodeHeight,
      title: `${damageTypeLabel(type, language)} ${l(language, 'defence', '防御')}`,
      value: stage?.effectiveMin != null && stage?.effectiveMax != null ? averageValueText(stage.effectiveMin, stage.effectiveMax, stage.effectiveAverage, language) : formatNumber(stage?.effectiveAverage, language, 0),
      detail: stage?.effectiveMultiplier != null && stage.expectedAverage != null
        ? `${formatNumber(stage.expectedAverage, language, 0)} × ${formatNumber(stage.effectiveMultiplier, language, 3)} = ${formatNumber(stage.effectiveAverage, language, 0)}`
        : stage?.effectiveAverage != null ? l(language, 'Exact per-skill post-mitigation sum', '各技能减伤后精确合计') : l(language, 'PoB defence stage data unavailable', 'PoB 防御阶段数据不可用'),
      meta: stage?.effectiveMultiplier != null ? `${l(language, 'Effective multiplier', '有效倍率')} ×${formatNumber(stage.effectiveMultiplier, language, 3)}` : undefined,
      kind: 'damage',
      damageType: type,
      color: STAGE_COLORS.defence,
    })
    addNode({
      id: nodeId('averageHit', type),
      stage: 'averageHit',
      x: stageX.get('averageHit')!,
      y: laneY.get(type)! - nodeHeight / 2,
      width: nodeWidth,
      height: nodeHeight,
      title: `${damageTypeLabel(type, language)} ${l(language, 'average hit', '平均命中')}`,
      value: formatNumber(stage?.effectiveAverage, language, 0),
      detail: stage ? `${l(language, 'Contribution to total average hit', '计入总平均命中')} · ${formatNumber(stage.effectiveAverage, language, 0)} / ${formatNumber(data.averageHit, language, 0)}` : l(language, 'PoB average hit stage data unavailable', 'PoB 平均命中阶段数据不可用'),
      meta: stage ? l(language, 'Damage type contribution', '伤害类型贡献') : undefined,
      kind: 'damage',
      damageType: type,
      color: STAGE_COLORS.averageHit,
    })
  }

  for (const type of DAMAGE_TYPES) {
    if (!activeTypes.has(type)) continue
    const stagePath: Array<{ stage: GraphStage; color: string }> = ([
      { stage: 'base', color: TYPE_COLORS[type] },
      { stage: 'conversion', color: STAGE_COLORS.conversion },
      { stage: 'gain', color: STAGE_COLORS.gain },
      { stage: 'increased', color: STAGE_COLORS.increased },
      { stage: 'more', color: STAGE_COLORS.more },
      { stage: 'crit', color: STAGE_COLORS.crit },
      { stage: 'defence', color: STAGE_COLORS.defence },
      { stage: 'averageHit', color: STAGE_COLORS.averageHit },
    ] as Array<{ stage: GraphStage; color: string }>).filter((entry) => visibleNodes.has(nodeId(entry.stage, type)))
    const stage = stageByType.get(type)
    const hasOriginalBase = hasPositiveRange(stage?.baseMin, stage?.baseMax)
    for (let index = 1; index < stagePath.length; index += 1) {
      const previous = stagePath[index - 1]
      const current = stagePath[index]
      // A generated lane starts at the explicit conversion/Gain transfer edge;
      // connecting its empty base placeholder would suggest a false base value.
      if (previous.stage === 'base' && !hasOriginalBase) continue
      edges.push({ id: `${previous.stage}-${type}-${current.stage}`, from: nodeId(previous.stage, type), to: nodeId(current.stage, type), color: current.color })
    }
  }

  // PoB exposes conversion and Gain as source-to-target percentages. Expand
  // broad sources such as "all" only onto lanes that have a real source pool,
  // so a Gain-only chaos lane never looks like it owns a chaos base.
  const sourcePool = (type: DamageType, kind: 'gain' | 'conversion'): number => {
    const stage = stageByType.get(type)
    if (!stage) return 0
    const value = kind === 'conversion'
      ? averageStage(stage, 'baseMin', 'baseMax')
      : rangeAverage(stageConversionPool(stage, 'min'), stageConversionPool(stage, 'max'))
    return value != null && value > 0 ? value : 0
  }
  const transferEdgeValues = new Map<string, { from: DamageType; fromLabel: string; to: DamageType; kind: 'gain' | 'conversion'; value: number }>()
  for (const kind of ['conversion', 'gain'] as const) {
    const rows = kind === 'gain' ? gainRows : transferRows(data, kind)
    for (const row of rows) {
      if (!isDamageType(row.to) || !Number.isFinite(row.value) || row.value === 0) continue
      for (const from of expandTransferSource(row.from)) {
        if (!activeTypes.has(row.to) || !activeTypes.has(from) || sourcePool(from, kind) <= 0) continue
        if (kind === 'conversion' && from === row.to) continue
        const targetStage = kind === 'conversion' ? 'conversion' : 'gain'
        if (!visibleNodes.has(nodeId(targetStage, row.to))) continue
        const key = `${kind}-${from}-${row.to}`
        const current = transferEdgeValues.get(key)
        if (current) current.value += row.value
        else transferEdgeValues.set(key, { from, fromLabel: row.from, to: row.to, kind, value: row.value })
      }
    }
  }
  const broadTransferLabels = new Set<string>()
  for (const edge of transferEdgeValues.values()) {
    const sourceStage = edge.kind === 'conversion'
      ? 'base'
      : visibleNodes.has(nodeId('conversion', edge.from)) ? 'conversion' : 'base'
    const broadSource = !isDamageType(edge.fromLabel)
    const broadLabelKey = `${edge.kind}-${edge.fromLabel}-${edge.to}-${edge.value}`
    const showLabel = !broadSource || !broadTransferLabels.has(broadLabelKey)
    if (broadSource) broadTransferLabels.add(broadLabelKey)
    edges.push({
      id: `transfer-${edge.kind}-${edge.from}-${edge.to}`,
      from: nodeId(sourceStage, edge.from),
      to: nodeId(edge.kind === 'conversion' ? 'conversion' : 'gain', edge.to),
      label: showLabel ? `${transferSourceLabel(edge.fromLabel, language)} → ${damageTypeLabel(edge.to, language)} ${formatPercent(edge.value, language, 0)}` : undefined,
      labelPlacement: 'target',
      color: broadSource ? STAGE_COLORS[edge.kind] : TYPE_COLORS[edge.from],
      dashed: edge.kind === 'gain',
      transfer: { kind: edge.kind, from: edge.from, to: edge.to, value: edge.value },
    })
  }

  const activeLaneY = DAMAGE_TYPES.filter((type) => activeTypes.has(type)).map((type) => laneY.get(type)!)
  const resultY = activeLaneY.length ? activeLaneY.reduce((sum, value) => sum + value, 0) / activeLaneY.length : laneTop + laneGap
  const rateY = resultY - nodeHeight / 2
  const finalY = resultY - nodeHeight / 2
  const aggregateDps = data.finalDamageTypes.reduce((sum, entry) => sum + (Number.isFinite(entry.finalDps) ? entry.finalDps : 0), 0)
  const averageDamage = data.calculationScope === 'selectedSkill'
    ? data.averageDamage != null ? data.averageDamage : data.averageHit != null && data.hitChance != null ? data.averageHit * data.hitChance / 100 : null
    : aggregateDps || null
  const dpsFormula = data.calculationScope === 'selectedSkill' && data.dpsMultiplier != null && data.quantityMultiplier != null && data.effectiveRate != null
    ? `${formatNumber(averageDamage, language, 0)} × ${formatNumber(data.effectiveRate, language, 2)} × ${formatNumber(data.dpsMultiplier, language, 2)} × ${formatNumber(data.quantityMultiplier, language, 2)}`
    : `${data.includedSkillCount} ${l(language, 'skill DPS contributions', '个技能 DPS 贡献')} ${l(language, 'summed', '合计')}`
  const formulaDps = data.calculationScope === 'selectedSkill'
    && averageDamage != null
    && data.effectiveRate != null
    && data.dpsMultiplier != null
    && data.quantityMultiplier != null
    ? averageDamage * data.effectiveRate * data.dpsMultiplier * data.quantityMultiplier
    : null
  const formulaDpsDetail = data.calculationScope !== 'selectedSkill'
    ? `${l(language, 'Exact PoB per-skill DPS sum', 'PoB 各技能 DPS 精确合计')} ${formatNumber(aggregateDps, language, 0)}`
    : formulaDps == null || data.totalDps == null
      ? l(language, 'PoB reported DPS is available', 'PoB 报告 DPS 可用')
    : `${l(language, 'Formula result', '公式结果')} ${formatNumber(formulaDps, language, 0)} · ${l(language, 'Difference', '差值')} ${formatSignedNumber(formulaDps - data.totalDps, language)}`
  const dpsCheckDetail = data.dpsVerification.status === 'unavailable'
    ? l(language, 'DPS check unavailable', 'DPS 校验不可用')
    : `${l(language, 'Checked', '校验')} ${formatSignedNumber(data.dpsVerification.difference, language)}`
  addNode({
    id: 'rate', stage: 'rate', x: stageX.get('rate')!, y: rateY, width: nodeWidth, height: nodeHeight,
    title: l(language, 'Hit × output rate', '命中 × 输出频率'),
    value: data.effectiveRate != null ? `${formatNumber(data.effectiveRate, language, 2)}/s` : '—',
    detail: data.calculationScope === 'selectedSkill'
      ? l(language, 'PoB output frequency used by DPS', 'PoB 用于 DPS 的输出频率')
      : `${l(language, 'Each included skill keeps its own output frequency', '每个计入技能保留自己的输出频率')} · ${data.includedSkillCount} ${l(language, 'skills', '个技能')}`,
    meta: data.effectiveRate != null ? `${l(language, 'Hits per second', '每秒命中')} ${formatNumber(data.effectiveRate, language, 2)}` : undefined,
    kind: 'result', color: STAGE_COLORS.rate,
  })
  addNode({
    id: 'final', stage: 'final', x: stageX.get('final')!, y: finalY, width: nodeWidth, height: nodeHeight,
    title: l(language, 'Final DPS', '最终 DPS'),
    value: formatNumber(data.totalDps, language, 0),
    detail: dpsCheckDetail,
    meta: data.calculationScope === 'selectedSkill' ? dpsFormula : `${data.includedSkillCount} ${l(language, 'skills', '个技能')} · ${l(language, 'PoB total', 'PoB 总 DPS')} ${formatNumber(data.totalDps, language, 0)}`,
    kind: 'result', color: STAGE_COLORS.final,
  })
  for (const type of DAMAGE_TYPES) {
    if (activeTypes.has(type)) edges.push({ id: `averageHit-${type}-rate`, from: nodeId('averageHit', type), to: 'rate', color: TYPE_COLORS[type] })
  }
  edges.push({ id: 'rate-final', from: 'rate', to: 'final', label: `${formatNumber(data.effectiveRate, language, 2)}/s`, labelPlacement: 'line', color: STAGE_COLORS.rate })

  const lastLane = laneY.get('chaos')! + laneHeight / 2
  const height = Math.max(560, lastLane) + 92
  const baseTotal = stageTotal((stage) => rangeAverage(stage.baseMin, stage.baseMax)) ?? data.baseTotalAverage
  const retainedTotal = stageTotal((stage) => rangeAverage(stage.retainedMin, stage.retainedMax))
  const conversionTotal = stageTotal((stage) => rangeAverage(stageConversionPool(stage, 'min'), stageConversionPool(stage, 'max')))
  const summedTotal = stageTotal((stage) => rangeAverage(stage.summedMin, stage.summedMax))
  const gainContributionTotal = stageTotal((stage) => rangeAverage(stage.gainMin, stage.gainMax))
  const increasedTotal = stageTotal((stage) => rangeAverage(stage.increasedMin, stage.increasedMax))
  const moreTotal = stageTotal((stage) => rangeAverage(stage.moreStageMin, stage.moreStageMax))
  const expectedTotal = stageTotal((stage) => stage.expectedAverage)
  const effectiveTotal = stageTotal((stage) => stage.effectiveAverage)
  const stageRangeTotal = (readMin: (stage: SkillDamageStageValues) => number | null | undefined, readMax: (stage: SkillDamageStageValues) => number | null | undefined): { min: number; max: number; average: number } | null => {
    let min = 0
    let max = 0
    let hasValue = false
    for (const stage of stageByType.values()) {
      if (!stage) continue
      const stageMin = readMin(stage)
      const stageMax = readMax(stage)
      if (!Number.isFinite(stageMin) || !Number.isFinite(stageMax)) continue
      min += stageMin as number
      max += stageMax as number
      hasValue = true
    }
    return hasValue ? { min, max, average: (min + max) / 2 } : null
  }
  const baseRangeTotal = stageRangeTotal((stage) => stage.baseMin, (stage) => stage.baseMax)
  const conversionRangeTotal = stageRangeTotal((stage) => stageConversionPool(stage, 'min'), (stage) => stageConversionPool(stage, 'max'))
  const summedRangeTotal = stageRangeTotal((stage) => stage.summedMin, (stage) => stage.summedMax)
  const increasedRangeTotal = stageRangeTotal((stage) => stage.increasedMin, (stage) => stage.increasedMax)
  const moreRangeTotal = stageRangeTotal((stage) => stage.moreStageMin, (stage) => stage.moreStageMax)
  const critRangeTotal = stageRangeTotal((stage) => expectedCritRange(stage, data.critChance)?.min, (stage) => expectedCritRange(stage, data.critChance)?.max)
  const effectiveRangeTotal = stageRangeTotal((stage) => stage.effectiveMin, (stage) => stage.effectiveMax)
  const factorText = (value: number | null): string => value == null ? '—' : `×${formatNumber(value, language, 2)}`
  const graphSkillName = data.skillContext?.parentSkillName || data.skillName
  const title = `${l(language, 'Path of Exile 2 Damage Calculation Flow', '流放之路2 伤害计算流向图')} - ${graphSkillName} ${l(language, 'Level', '等级')} ${skillLevel ?? '—'}`
  const headerData: Record<GraphStage, { title: string; value: string; detail: string; color: string }> = {
    base: { title: l(language, 'Damage base', '伤害基底(点伤)'), value: baseRangeTotal ? rangeSummary(baseRangeTotal.min, baseRangeTotal.max, language) : formatNumber(baseTotal, language, 0), detail: `${l(language, 'PoB base range', 'PoB 基底区间')} · ${l(language, 'average', '平均')} ${formatNumber(baseRangeTotal?.average ?? baseTotal, language, 0)}`, color: STAGE_COLORS.base },
    conversion: { title: l(language, 'Conversion', '转换'), value: averageValueText(conversionRangeTotal?.min, conversionRangeTotal?.max, conversionTotal, language), detail: `${l(language, 'Retained', '保留')} ${formatNumber(retainedTotal, language, 0)} + ${l(language, 'converted in', '转入')} = ${formatNumber(conversionTotal, language, 0)}`, color: STAGE_COLORS.conversion },
    gain: { title: l(language, 'Gain as extra', '额外 (Gain)'), value: averageValueText(summedRangeTotal?.min, summedRangeTotal?.max, summedTotal, language), detail: gainContributionTotal != null ? `${l(language, 'After conversion', '转换后')} ${formatNumber(conversionTotal, language, 0)} + ${l(language, 'Extra contribution', '额外贡献')} ${formatSignedNumber(gainContributionTotal, language)} = ${formatNumber(summedTotal, language, 0)}` : `${l(language, 'After conversion', '转换后')} ${formatNumber(conversionTotal, language, 0)} + ${l(language, 'Extra contribution', '额外贡献')} = ${formatNumber(summedTotal, language, 0)}`, color: STAGE_COLORS.gain },
    increased: { title: l(language, 'Increased', '同类提高 (increase)'), value: averageValueText(increasedRangeTotal?.min, increasedRangeTotal?.max, increasedTotal, language), detail: `${l(language, 'Exact sum after each type increase', '各伤害类型提高后的精确合计')} · ${factorText(stageFactorForTotals(summedTotal, increasedTotal))}`, color: STAGE_COLORS.increased },
    more: { title: l(language, 'More', '独立增幅 (More)'), value: averageValueText(moreRangeTotal?.min, moreRangeTotal?.max, moreTotal, language), detail: `${l(language, 'Exact sum after independent multipliers', '独立倍率后的精确合计')} · ${factorText(stageFactorForTotals(increasedTotal, moreTotal))}`, color: STAGE_COLORS.more },
    crit: { title: l(language, 'Critical expectation', '暴击/暴伤 (期望伤害)'), value: averageValueText(critRangeTotal?.min, critRangeTotal?.max, expectedTotal, language), detail: data.critChance != null ? `${formatPercent(100 - data.critChance, language)} × 普通命中 + ${formatPercent(data.critChance, language)} × 暴击命中 = ${formatNumber(expectedTotal, language, 0)} · ×${formatNumber(data.critMultiplier, language, 2)}` : `${l(language, 'Exact expected damage sum', '精确期望伤害合计')} = ${formatNumber(expectedTotal, language, 0)}`, color: STAGE_COLORS.crit },
    defence: { title: l(language, 'Enemy defence', '敌人有效防御'), value: averageValueText(effectiveRangeTotal?.min, effectiveRangeTotal?.max, effectiveTotal, language), detail: `${l(language, 'Exact post-mitigation expected damage', '减伤后的精确期望伤害')} · ${l(language, 'per damage type sum', '各伤害类型合计')}`, color: STAGE_COLORS.defence },
    averageHit: { title: l(language, 'Average hit damage', '平均命中伤害'), value: formatNumber(data.averageHit ?? effectiveTotal, language, 0), detail: `${l(language, 'PoB output', 'PoB 输出')} · ${formatNumber(effectiveTotal, language, 0)} → ${formatNumber(data.averageHit ?? effectiveTotal, language, 0)}`, color: STAGE_COLORS.averageHit },
    rate: { title: l(language, 'Output rate', '输出频率(攻击与施法)'), value: data.effectiveRate != null ? `${formatNumber(data.effectiveRate, language, 2)}/s` : '—', detail: data.calculationScope === 'selectedSkill' ? l(language, 'PoB output frequency used by DPS', 'PoB 用于 DPS 的输出频率') : `${l(language, 'Each included skill keeps its own output frequency', '每个计入技能保留自己的输出频率')} · ${data.includedSkillCount} ${l(language, 'skills', '个技能')}`, color: STAGE_COLORS.rate },
    final: { title: l(language, 'Final DPS', '最终 DPS'), value: formatNumber(data.totalDps, language, 0), detail: `${dpsFormula} = ${formatNumber(formulaDps ?? data.totalDps, language, 0)} · ${formulaDpsDetail} · ${dpsCheckDetail}`, color: STAGE_COLORS.final },
  }
  return {
    width: cursor + 28,
    height,
    title,
    stageHeaders: stageWidths.map((entry) => ({ x: stageX.get(entry.stage)!, width: entry.width, ...headerData[entry.stage] })),
    lanes: DAMAGE_TYPES.map((type) => ({ y: laneY.get(type)!, height: laneHeight, label: damageTypeLabel(type, language), color: TYPE_COLORS[type] })),
    nodes,
    edges,
  }
}

