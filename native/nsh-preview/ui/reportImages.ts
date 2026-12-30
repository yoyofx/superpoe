import { getMetricDefinition, getPowerStatValue, rankInvestmentSeries, type ProbeSeriesResult } from '@/engine/attributeAnalysis'
import type { DamageRange, DamageStructureReportData } from '@/engine/damageStructure'
import type { SkillCalculationDetails, SkillCalculationOption } from '@/types/calc'
import type { Translate } from '@/i18n/desktop'
import type { InvestmentReport } from './investment'
import { describe, metricValue, number, pointLabel } from './investmentFormat'

export interface AnalysisImage {
  title: string
  subtitle: string
  sections: Array<{ title: string; rows: string[] }>
}

const join = (parts: Array<string | undefined>) => parts.filter(Boolean).join(' · ')
const multiply = (value?: number | null) => value == null ? '—' : '×' + number(value)
const percent = (value?: number | null) => value == null ? '—' : number(value) + '%'
const heading = (title: string, rows: string[]) => ({ title, rows })

export function damageImage(data: DamageStructureReportData, skill: SkillCalculationDetails | undefined, buildName: string, t: Translate): AnalysisImage {
  const label = (options?: SkillCalculationOption[], index?: number) => options?.find((item) => item.index === index)?.label
  const ranges = (entries: DamageRange[]) => entries.map((entry) => join([
    entry.type, number(entry.min) + ' – ' + number(entry.max), entry.source, entry.sourceType,
  ]))
  const transfers = (entries: DamageStructureReportData['gainTotals']) => entries.map((entry) =>
    entry.fromType + ' → ' + entry.toType + ': ' + percent(entry.value))
  const flows = (entries: DamageStructureReportData['gains']) => entries.map((entry) =>
    join([entry.from + ' → ' + entry.to + ': ' + percent(entry.value), entry.source, entry.sourceType]))
  const summary = [
    join([t('analysis.selectedSkill'), data.skillType, skill?.mode, skill?.actor]),
    join([label(skill?.skillParts, skill?.skillPartIndex), label(skill?.statSets, skill?.statSetIndex), skill?.minionName,
      label(skill?.minionSkills, skill?.minionSkillIndex), label(skill?.minionStatSets, skill?.minionStatSetIndex)]),
    'DPS: ' + number(data.totalDps),
    t('analysis.averageHit') + ': ' + number(data.averageHit),
    t('common.averageDamage') + ': ' + number(data.averageDamage),
    t('analysis.effectiveRate') + ': ' + number(data.effectiveRate) + '/s',
    join([t('analysis.hitChance') + ': ' + percent(data.hitChance),
      t('analysis.dpsMultiplier') + ': ' + multiply(data.dpsMultiplier),
      t('analysis.quantity') + ': ' + multiply(data.quantityMultiplier)]),
  ]
  const source = (entry: { source: string; sourceType?: string }) => join([entry.source, entry.sourceType])
  return {
    title: t('common.damageStructure'),
    subtitle: join([buildName, data.skillName]),
    sections: [
      heading(t('analysis.calculationSummary'), summary),
      heading(t('analysis.finalDamageByType'), data.finalDamageTypes.map((entry) =>
        join([entry.type, number(entry.finalDps) + ' DPS', number(entry.averageHit) + ' / hit', percent(entry.share), multiply(entry.effectiveMultiplier)]))),
      heading(t('analysis.combinedBaseRanges'), [...ranges(data.combinedBaseRanges),
        t('analysis.averageBaseTotal') + ': ' + number(data.baseTotalAverage)]),
      heading(t('analysis.weaponAndSkillBaseRanges'), ranges(data.baseRanges)),
      heading(t('analysis.baseDamageBySource'), data.baseSources.map((entry) => entry.type + ': ' + number(entry.value))),
      heading(t('analysis.addedDamageSources'), ranges(data.addedRanges)),
      heading(t('analysis.damageGainedAsExtra'), [...transfers(data.gainTotals), ...flows(data.gains)]),
      heading(t('analysis.damageConversion'), [...transfers(data.conversionTotals), ...flows(data.conversions)]),
      heading(t('analysis.increasedAndMoreModifiers'), [
        join([t('analysis.increased') + ': ' + percent(data.increased.total), multiply(data.increased.factor),
          ...data.increased.sources.map((entry) => entry.type + ': ' + percent(entry.value))]),
        join([t('analysis.more') + ': ' + multiply(data.more.factor),
          ...data.more.nodes.map((entry) => entry.type + ': ' + multiply(entry.factor))]),
        ...[...data.increased.details, ...data.more.details].map((entry) => join([
          entry.damageType, entry.bucket, entry.stat + ': ' + (entry.bucket === 'more' ? multiply(1 + entry.value / 100) : percent(entry.value)),
          entry.source, entry.type,
        ])),
      ]),
      heading(t('analysis.speedAndCriticalModifiers'), [
        join([t('analysis.critChanceValue', { value: percent(data.critChance) }), t('analysis.critMultiplierValue', { value: multiply(data.critMultiplier) })]),
        ...data.speedModifiers.map((entry) => join(['Speed', entry.bucket, percent(entry.value), source(entry)])),
        ...data.critModifiers.map((entry) => join([entry.stat, entry.bucket,
          entry.bucket === 'more' ? multiply(1 + entry.value / 100) : percent(entry.value), source(entry)])),
      ]),
      heading(t('analysis.damageCalculationStages'), data.stageDamageTypes.flatMap((entry) => [
        entry.type,
        ...(entry.stages ? Object.entries(entry.stages).map(([key, value]) =>
          key.replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase()) + ': ' + number(value)).reduce<string[]>((rows, item, index) => {
            if (index % 4 === 0) rows.push(item)
            else rows[rows.length - 1] += ' · ' + item
            return rows
          }, []) : []),
        ...(entry.breakdown ?? []), ...(entry.effectiveBreakdown ?? []),
      ])),
      heading(t('analysis.effectiveDamageAndDpsVerification'), [
        ...data.effectiveMultipliers.map((entry) => entry.type + ': ' + multiply(entry.value)),
        ...data.effectiveBreakdown,
        ...data.formula,
        join([t('analysis.reportedDps') + ': ' + number(data.dpsVerification.reported),
          t('analysis.recalculatedDps') + ': ' + number(data.dpsVerification.recalculated),
          t('analysis.difference') + ': ' + number(data.dpsVerification.difference)]),
      ]),
    ].filter(({ rows }) => rows.length > 0),
  }
}

export function investmentImage(data: InvestmentReport, buildName: string, t: Translate): AnalysisImage {
  const metricTitle = (key: string) => describe(getMetricDefinition(key)!.label, t)
  const tableRows = (entry: ProbeSeriesResult) => entry.points.flatMap((point) => {
    const name = describe(entry.probe.label, t) + ' · ' + pointLabel(entry, point.input, t)
    if (point.error) return [name + ' · ' + point.error]
    const metrics = entry.probe.affectedMetrics.flatMap((key) => {
      const metric = getMetricDefinition(key)
      const values = point.metrics[key]
      if (!metric || values?.absoluteDelta == null) return []
      const relative = values.relativeDelta == null ? '—' : number(values.relativeDelta, true) + '%'
      return [metricTitle(key) + ': ' + metricValue(values.baseline, metric) + ' → ' + metricValue(values.projected, metric)
        + ' (' + metricValue(values.absoluteDelta, metric, true) + '; ' + relative + ')']
    })
    const sample = point.sampleInput == null ? undefined : t('analysis.estimatedFromPrefix')
      + pointLabel(entry, point.sampleInput, t)
    return [join([name, sample, ...metrics, ...entry.warnings])]
  })
  const table = (dimension: 'attack' | 'defense', key: string, title: string) => {
    const entries = data.series.filter((item) => item.probe.primaryDimension === dimension)
    const ranked = rankInvestmentSeries(entries)
    const unresolved = entries.filter((entry) => !ranked.includes(entry))
    const baseline = dimension === 'attack' ? data.baseline : data.defenseBaseline
    return heading(title, [metricTitle(key) + ': ' + number(getPowerStatValue(baseline, key)), ...ranked.flatMap(tableRows), ...unresolved.flatMap(tableRows)])
  }
  return {
    title: t('analysis.attributeGains'),
    subtitle: join([buildName, data.calcMode, metricTitle(data.damageMetric)]),
    sections: [
      heading(t('analysis.includedDpsSkills'), [
        t('analysis.attributeProbesExcludeDamageOverTimeAilments'),
        ...data.scope.entries.map((entry) => join([entry.parentSkillName, entry.name, entry.skillPart, entry.skillType,
          entry.count > 1 ? multiply(entry.count) : undefined, number(entry.dps) + ' DPS'])),
      ]),
      table('attack', data.damageMetric, t('analysis.attackGains')),
      table('defense', 'TotalEHP', t('analysis.defenseGains')),
    ],
  }
}
