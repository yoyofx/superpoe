import type { FilterPlanRule } from '@/types/filterPlan'

export function ruleMatchConditions({ items, price }: FilterPlanRule) {
  const hasItems = items.ids.length > 0
  const hasPrice = price.min !== undefined || price.max !== undefined
  const itemOn = items.enabled && hasItems
  const priceOn = price.enabled && hasPrice
  return { hasItems, hasPrice, itemOn, priceOn, itemLocked: itemOn && !priceOn, priceLocked: priceOn && !itemOn }
}
