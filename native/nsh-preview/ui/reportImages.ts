import { getMetricDefinition, getPowerStatValue, rankInvestmentSeries, type ProbeSeriesResult } from '@/engine/attributeAnalysis'
import type { DamageRange, DamageStructureReportData } from '@/engine/damageStructure'
import type { SkillCalculationDetails, SkillCalculationOption } from '@/types/calc'
import type { Translate } from './editors'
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
    join([t('Selected skill', '选中技能', '選中技能', '선택한 스킬'), data.skillType, skill?.mode, skill?.actor]),
    join([label(skill?.skillParts, skill?.skillPartIndex), label(skill?.statSets, skill?.statSetIndex), skill?.minionName,
      label(skill?.minionSkills, skill?.minionSkillIndex), label(skill?.minionStatSets, skill?.minionStatSetIndex)]),
    'DPS: ' + number(data.totalDps),
    t('Average hit', '平均击中', '平均擊中', '평균 명중') + ': ' + number(data.averageHit),
    t('Average damage', '平均伤害', '平均傷害', '평균 피해') + ': ' + number(data.averageDamage),
    t('Effective rate', '有效频率', '有效頻率', '유효 빈도') + ': ' + number(data.effectiveRate) + '/s',
    join([t('Hit chance', '命中率', '命中率', '명중 확률') + ': ' + percent(data.hitChance),
      t('DPS multiplier', 'DPS 倍率', 'DPS 倍率', 'DPS 배율') + ': ' + multiply(data.dpsMultiplier),
      t('Quantity', '数量倍率', '數量倍率', '수량 배율') + ': ' + multiply(data.quantityMultiplier)]),
  ]
  const source = (entry: { source: string; sourceType?: string }) => join([entry.source, entry.sourceType])
  return {
    title: t('Damage structure', '伤害结构', '傷害結構', '피해 구조'),
    subtitle: join([buildName, data.skillName]),
    sections: [
      heading(t('Calculation summary', '计算概览', '計算概覽', '계산 요약'), summary),
      heading(t('Final damage by type', '各类型最终伤害', '各類型最終傷害', '유형별 최종 피해'), data.finalDamageTypes.map((entry) =>
        join([entry.type, number(entry.finalDps) + ' DPS', number(entry.averageHit) + ' / hit', percent(entry.share), multiply(entry.effectiveMultiplier)]))),
      heading(t('Combined base ranges', '合计基础伤害', '合計基礎傷害', '합산 기본 피해'), [...ranges(data.combinedBaseRanges),
        t('Average base total', '基础总均值', '基礎總均值', '평균 기본값 합계') + ': ' + number(data.baseTotalAverage)]),
      heading(t('Weapon and skill base ranges', '武器与技能基础伤害', '武器與技能基礎傷害', '무기 및 스킬 기본 피해'), ranges(data.baseRanges)),
      heading(t('Base damage by source', '基础伤害来源汇总', '基礎傷害來源彙總', '기본 피해 출처별 합계'), data.baseSources.map((entry) => entry.type + ': ' + number(entry.value))),
      heading(t('Added damage sources', '附加伤害来源', '附加傷害來源', '추가 피해 출처'), ranges(data.addedRanges)),
      heading(t('Damage gained as extra', '获得额外伤害', '獲得額外傷害', '추가 피해 획득'), [...transfers(data.gainTotals), ...flows(data.gains)]),
      heading(t('Damage conversion', '伤害转换', '傷害轉換', '피해 전환'), [...transfers(data.conversionTotals), ...flows(data.conversions)]),
      heading(t('Increased and more modifiers', '提高与更多倍率', '提高與更多倍率', '증가 및 증폭 보정'), [
        join([t('Increased', '提高', '提高', '증가') + ': ' + percent(data.increased.total), multiply(data.increased.factor),
          ...data.increased.sources.map((entry) => entry.type + ': ' + percent(entry.value))]),
        join([t('More', '更多', '更多', '증폭') + ': ' + multiply(data.more.factor),
          ...data.more.nodes.map((entry) => entry.type + ': ' + multiply(entry.factor))]),
        ...[...data.increased.details, ...data.more.details].map((entry) => join([
          entry.damageType, entry.bucket, entry.stat + ': ' + (entry.bucket === 'more' ? multiply(1 + entry.value / 100) : percent(entry.value)),
          entry.source, entry.type,
        ])),
      ]),
      heading(t('Speed and critical modifiers', '速度与暴击调整', '速度與暴擊調整', '속도 및 치명타 보정'), [
        join(['Crit chance: ' + percent(data.critChance), 'Crit multiplier: ' + multiply(data.critMultiplier)]),
        ...data.speedModifiers.map((entry) => join(['Speed', entry.bucket, percent(entry.value), source(entry)])),
        ...data.critModifiers.map((entry) => join([entry.stat, entry.bucket,
          entry.bucket === 'more' ? multiply(1 + entry.value / 100) : percent(entry.value), source(entry)])),
      ]),
      heading(t('Damage calculation stages', '伤害计算阶段', '傷害計算階段', '피해 계산 단계'), data.stageDamageTypes.flatMap((entry) => [
        entry.type,
        ...(entry.stages ? Object.entries(entry.stages).map(([key, value]) =>
          key.replace(/[A-Z]/g, (letter) => ' ' + letter.toLowerCase()) + ': ' + number(value)).reduce<string[]>((rows, item, index) => {
            if (index % 4 === 0) rows.push(item)
            else rows[rows.length - 1] += ' · ' + item
            return rows
          }, []) : []),
        ...(entry.breakdown ?? []), ...(entry.effectiveBreakdown ?? []),
      ])),
      heading(t('Effective damage and DPS verification', '有效伤害与 DPS 校验', '有效傷害與 DPS 校驗', '유효 피해 및 DPS 검증'), [
        ...data.effectiveMultipliers.map((entry) => entry.type + ': ' + multiply(entry.value)),
        ...data.effectiveBreakdown,
        ...data.formula,
        join([t('Reported DPS', '报告 DPS', '報告 DPS', '보고된 DPS') + ': ' + number(data.dpsVerification.reported),
          t('Recalculated DPS', '复算 DPS', '複算 DPS', '재계산 DPS') + ': ' + number(data.dpsVerification.recalculated),
          t('Difference', '差值', '差值', '차이') + ': ' + number(data.dpsVerification.difference)]),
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
    const sample = point.sampleInput == null ? undefined : t('Estimated from ', '放大复算折算：', '放大複算折算：', '확대 계산에서 환산: ')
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
    title: t('Attribute gains', '属性收益', '屬性收益', '속성 수익'),
    subtitle: join([buildName, data.calcMode, metricTitle(data.damageMetric)]),
    sections: [
      heading(t('Included DPS skills', '纳入的 DPS 技能', '納入的 DPS 技能', '포함된 DPS 스킬'), [
        t('Attribute probes exclude damage over time, ailments, cooldowns and trigger frequency.', '属性探针不测试持续伤害、异常状态、冷却或触发频率。', '屬性探針不測試持續傷害、異常狀態、冷卻或觸發頻率。', '지속 피해, 상태 이상, 재사용 대기시간 및 발동 빈도는 테스트하지 않습니다.'),
        ...data.scope.entries.map((entry) => join([entry.parentSkillName, entry.name, entry.skillPart, entry.skillType,
          entry.count > 1 ? multiply(entry.count) : undefined, number(entry.dps) + ' DPS'])),
      ]),
      table('attack', data.damageMetric, t('Attack gains', '攻击收益', '攻擊收益', '공격 수익')),
      table('defense', 'TotalEHP', t('Defense gains', '防御收益', '防禦收益', '방어 수익')),
    ],
  }
}
