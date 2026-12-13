import rawScopes from '@market-scopes'
import { addMissingFavoriteAffixTiers } from '../../../electron/marketFavoriteAffixTiers'
import type { CanonicalItemModifierView } from '@/types/market'
import { resolveMarketStatScope, type MarketStatContext, type MarketStatScopeData } from '@/engine/marketStatScope'
import { resolveMarketStatTiers, type MarketStatTier } from '@/engine/marketStatTiers'

type Catalog = MarketStatScopeData & { descriptors: [string, string, string][] }
let catalog: Catalog | undefined

function loadScopes(): Catalog {
  if (!catalog) {
    const { bases, uniques, aliases, pools, tiers, descriptors } = JSON.parse(rawScopes) as Catalog & {
      pools: Record<string, number[]>; tiers: MarketStatTier[]
    }
    const tierPools = Object.fromEntries(Object.entries(pools).map(([key, indices]) =>
      [key, indices.map(index => tiers[index])]))
    catalog = { bases, uniques, aliases, tierPools, descriptors }
  }
  return catalog
}

export function favoriteTiers(item: {
  baseType: string; rarity: string; itemLevel: number | null; explicitMods: string[]
  explicitTiers?: { index: number; rank?: number; statId?: string; kind?: 'prefix' | 'suffix' }[]
}) {
  const modifiers: CanonicalItemModifierView[] = (item.explicitTiers ?? []).map(({ index, rank, kind, statId }) => ({
    id: String(index), displayOrder: index, group: 'explicit', text: item.explicitMods[index], sourceTags: ['explicit'],
    tradeStatIds: statId ? [statId] : [], affixKind: kind, tier: rank ? { rank } : undefined,
  }))
  if (modifiers.some(mod => mod.tradeStatIds.length) && /^(rare|magic)$/i.test(item.rarity)) {
    const scopes = loadScopes()
    const view = { name: '', baseType: item.baseType, rarity: item.rarity, itemLevel: item.itemLevel ?? undefined, modifiers }
    addMissingFavoriteAffixTiers([{ collectionRoot: 'market', view }], scopes, scopes.descriptors)
  }
  return modifiers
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
