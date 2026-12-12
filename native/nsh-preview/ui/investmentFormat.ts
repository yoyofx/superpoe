import type { AnalysisText, MetricDefinition, ProbeSeriesResult } from '@/engine/attributeAnalysis'
import type { Translate } from './editors'

export function describe(text: AnalysisText, t: Translate) {
  return t(text.en, text.zhCN, text.zhTW, text.koKR)
}

export function number(value: number | null | undefined, signed = false) {
  if (value == null || !Number.isFinite(value)) return '—'
  return (signed && value >= 0 ? '+' : '') + value.toFixed(2)
}

export function metricValue(value: number | null, metric: MetricDefinition, signed = false) {
  if (value == null || !Number.isFinite(value)) return '—'
  const unit = metric.unit === 'percent' ? (signed ? ' pp' : '%') : metric.unit === 'per-second' ? '/s' : ''
  return number(value * (metric.displayScale ?? 1), signed) + unit
}

export function pointLabel(entry: ProbeSeriesResult, point: number, t: Translate) {
  const unit = entry.probe.pointUnit === 'level' ? t(' level', ' 级', ' 級', ' 레벨')
    : entry.probe.pointUnit === 'flat' ? t(' flat', ' 点', ' 點', ' 점') : '%'
  return '+' + point + unit
}
