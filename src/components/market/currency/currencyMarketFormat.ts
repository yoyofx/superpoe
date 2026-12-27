import type { Language } from '@/i18n/translationLoader'
import { formatUiNumber } from '@/i18n/uiLocale'

export function formatPrice(value: number | null | undefined, language: Language): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '--'
  if (value < 0.01) return formatUiNumber(value, language, { maximumSignificantDigits: 4 })
  if (value < 10) return formatUiNumber(value, language, { maximumFractionDigits: 2 })
  return formatUiNumber(value, language, { maximumFractionDigits: 1 })
}

export function formatRaw(value: number | null | undefined, unit: string, language: Language): string {
  return value == null ? '--' : `${formatPrice(value, language)} ${unit}`.trim()
}

export function formatNumber(value: number | null | undefined, language: Language): string {
  return value == null ? '--' : formatUiNumber(value, language, { maximumFractionDigits: 2 })
}

export function formatPercent(value: number | null | undefined, language: Language): string {
  return value == null ? '--' : `${value > 0 ? '+' : ''}${formatNumber(value, language)}%`
}
