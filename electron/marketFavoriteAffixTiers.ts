import type { CanonicalItemModifierView, EquipmentLibraryEntry } from '../src/types/market.js'
import { resolveMarketStatScope, type MarketStatScopeData } from '../src/engine/marketStatScope.js'
import { marketStatRollRange } from '../src/engine/marketStatTiers.js'

type FavoriteView = Pick<EquipmentLibraryEntry, 'collectionRoot' | 'view'>

function needsTier(modifier: CanonicalItemModifierView): boolean {
  return modifier.group === 'explicit' && modifier.tier?.rank == null
    && modifier.tradeStatIds.some((id) => id.startsWith('explicit.'))
    && modifier.sourceTags.every((tag) => tag === 'explicit' || tag === 'fractured')
}

export function hasMissingFavoriteAffixTiers(entry: FavoriteView): boolean {
  return entry.collectionRoot === 'market'
    && /^(?:RARE|MAGIC)$/i.test(entry.view.rarity)
    && entry.view.modifiers.some(needsTier)
}

/** Resolve legacy snapshots for display without rewriting the saved item. */
export function addMissingFavoriteAffixTiers(entries: FavoriteView[], scopes: MarketStatScopeData,
  descriptors: ReadonlyArray<readonly [id: string, canonical: string, localized: string]>): void {
  const canonicalById = new Map(descriptors.map(([id, canonical]) => [id, canonical]))
  for (const entry of entries.filter(hasMissingFavoriteAffixTiers)) {
    const { view } = entry
    const scope = resolveMarketStatScope({ category: '', rarity: view.rarity.toLowerCase(), item: { type: view.baseType } }, scopes)
    const poolKey = scope.tierPoolKeys?.[0]
    const pool = poolKey == null ? undefined : scopes.tierPools?.[poolKey]
    if (!pool?.length) continue

    for (const modifier of view.modifiers.filter(needsTier)) {
      const matches = pool.filter((candidate) => {
        if (!modifier.tradeStatIds.includes(candidate.statId)) return false
        if (view.itemLevel != null && candidate.level > view.itemLevel) return false
        if (modifier.affixKind && candidate.affix !== modifier.affixKind) return false
        const descriptor = canonicalById.get(candidate.statId)
        const rolls = descriptor && marketStatRollRange(modifier.text, descriptor)?.rolls
        const candidateRolls = candidate.rolls
        return rolls && candidateRolls && rolls.length === candidateRolls.length
          && rolls.every(({ min, max }, index) => min >= candidateRolls[index].min && max <= candidateRolls[index].max)
      })
      const first = matches[0]
      if (!first || matches.some((candidate) => candidate.tier !== first.tier || candidate.affix !== first.affix)) continue
      modifier.affixKind = first.affix
      modifier.tier = { ...modifier.tier, rank: first.tier }
    }
  }
}
