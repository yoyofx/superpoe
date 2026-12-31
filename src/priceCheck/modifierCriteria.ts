import type { TradePriceCheckModifier, TradePriceCheckModifierCriteria } from '@/types/market'

export const DEFAULT_MODIFIER_PERCENTAGE = 100

export function defaultModifierSelection(modifiers: readonly TradePriceCheckModifier[]): Record<string, boolean> {
  return Object.fromEntries(modifiers.map(({ id, searchable, group }) => [id, searchable && group !== 'rune']))
}

export function buildModifierCriteria(
  modifiers: readonly TradePriceCheckModifier[],
  selected: Readonly<Record<string, boolean>>,
  percentage: number,
): TradePriceCheckModifierCriteria[] {
  return modifiers.flatMap<TradePriceCheckModifierCriteria>(({ id, searchable, valueMode, currentValue }) => {
    if (!searchable || !selected[id]) return []
    if (valueMode !== 'numeric' || currentValue == null || !Number.isFinite(currentValue)) return [{ id }]

    const threshold = Number((currentValue * (percentage / 100)).toPrecision(15))
    return [currentValue < 0 ? { id, max: threshold } : { id, min: threshold }]
  })
}
