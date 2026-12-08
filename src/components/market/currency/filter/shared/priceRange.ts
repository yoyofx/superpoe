import { filterPlanPriceInExalted, type filterPlanRates } from '@/engine/filterPlanConfig'
import type { FilterPlanRule, FilterPriceBound } from '@/types/filterPlan'

export type FilterPriceRates = ReturnType<typeof filterPlanRates>

export function isFilterPriceRangeInverted({ enabled, min, max }: FilterPlanRule['price'], rates: FilterPriceRates): boolean {
  if (!enabled || !min || !max) return false
  if (min.unit === max.unit) return min.value >= max.value
  const lower = filterPlanPriceInExalted(min, rates)
  const upper = filterPlanPriceInExalted(max, rates)
  return lower !== undefined && upper !== undefined && Number.isFinite(lower) && Number.isFinite(upper) && lower >= upper
}

export function formatAnnulmentInExalted(point: FilterPriceBound | undefined, rates: FilterPriceRates): string | undefined {
  if (point?.unit !== 'annulment' || point.value === 0) return undefined
  const converted = filterPlanPriceInExalted(point, rates)
  if (converted === undefined || !Number.isFinite(converted)) return undefined
  return converted.toFixed(converted >= 100 ? 0 : 2)
}
