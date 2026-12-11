import type { CalcResult } from '../types/calc.js'

export function getPowerStatValue(result: CalcResult | null | undefined, key: string): number | null {
  if (!result) return null
  // Prefer the canonical direct value over stale values from a cached PowerStats result.
  const directValue = (result as unknown as Record<string, unknown>)[key]
  if (typeof directValue === 'number' && Number.isFinite(directValue)) return directValue
  const powerValue = result.PowerStats?.[key]
  if (typeof powerValue === 'number' && Number.isFinite(powerValue)) return powerValue
  if (key === 'AverageDamage' && Number.isFinite(result.AverageHit)) return result.AverageHit
  return null
}
