import type { AnalysisText, MetricDefinition, ProbeSeriesResult } from '@/engine/attributeAnalysis'
import type { Translate } from '@/i18n/desktop'

export function describe(text: AnalysisText, t: Translate) {
  switch (t.language()) {
    case 'zh-rCN': return text.zhCN
    case 'zh-rTW': return text.zhTW
    case 'ko-KR': return text.koKR
    default: return text.en
  }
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
  const unit = entry.probe.pointUnit === 'level' ? t('analysis.levelSuffix')
    : entry.probe.pointUnit === 'flat' ? t('analysis.flatSuffix') : '%'
  return '+' + point + unit
}
