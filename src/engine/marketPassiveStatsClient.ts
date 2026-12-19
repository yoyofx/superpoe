import { marketNamedStatLocale } from './marketNamedStatsClient'
import type { MarketPassiveStatLocale, PoE2PassiveModifiersCatalog } from './marketPassiveStats'

const EMPTY_CATALOG: PoE2PassiveModifiersCatalog = { schemaVersion: 1, entries: [] }
let catalogPromise: Promise<PoE2PassiveModifiersCatalog> | null = null

export function loadMarketPassiveModifiersCatalog(): Promise<PoE2PassiveModifiersCatalog> {
  if (!catalogPromise) {
    catalogPromise = fetch('/data/poe2-passive-modifiers.json')
      .then(async (response) => {
        if (!response.ok) return EMPTY_CATALOG
        const parsed = await response.json() as PoE2PassiveModifiersCatalog
        return parsed && typeof parsed === 'object' && Array.isArray(parsed.entries) ? parsed : EMPTY_CATALOG
      })
      .catch(() => EMPTY_CATALOG)
  }
  return catalogPromise
}

export function marketPassiveStatLocale(language: string): MarketPassiveStatLocale {
  return marketNamedStatLocale(language)
}
