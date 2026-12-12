import rawScopes from '@market-scopes'
import { resolveMarketStatScope, type MarketStatContext, type MarketStatScopeData } from '@/engine/marketStatScope'
import { resolveMarketStatTiers, type MarketStatTier } from '@/engine/marketStatTiers'

let catalog: MarketStatScopeData | undefined

function loadScopes(): MarketStatScopeData {
  if (!catalog) {
    const { bases, uniques, aliases, pools, tiers } = JSON.parse(rawScopes) as MarketStatScopeData & {
      pools: Record<string, number[]>; tiers: MarketStatTier[]
    }
    const tierPools = Object.fromEntries(Object.entries(pools).map(([key, indices]) =>
      [key, indices.map(index => tiers[index])]))
    catalog = { bases, uniques, aliases, tierPools }
  }
  return catalog
}

export function filterScope(context?: MarketStatContext) {
  const current = context?.category === 'any' ? { ...context, category: '' } : context
  const data = current?.item?.type || current?.category ? loadScopes() : undefined
  const scope = resolveMarketStatScope(current, data)
  const allowed = scope.ids && new Set(scope.ids)
  return {
    ...scope,
    label: current?.selectionLabel || current?.item?.type || current?.categoryLabel || current?.category,
    outside: (id?: string) => !!(id && allowed && !allowed.has(id)),
    tiers: (id?: string) => id && allowed?.has(id) ? resolveMarketStatTiers(current, scope, data, id) : [],
  }
}
