import {
  buildMarketNamedStatDescriptions,
  type MarketNamedStatLocale,
  type Poe2dbNamedModifiersCatalog,
} from './marketNamedStats'

const EMPTY_CATALOG: Poe2dbNamedModifiersCatalog = { schemaVersion: 1, entries: {} }
let catalogPromise: Promise<Poe2dbNamedModifiersCatalog> | null = null

export function loadMarketNamedModifiersCatalog(): Promise<Poe2dbNamedModifiersCatalog> {
  if (!catalogPromise) {
    catalogPromise = fetch('/data/poe2db-named-modifiers.json')
      .then(async (response) => {
        if (!response.ok) return EMPTY_CATALOG
        const parsed = await response.json() as Poe2dbNamedModifiersCatalog
        return parsed && typeof parsed === 'object' && parsed.entries ? parsed : EMPTY_CATALOG
      })
      .catch(() => EMPTY_CATALOG)
  }
  return catalogPromise
}

export function marketNamedStatLocale(language: string): MarketNamedStatLocale {
  return language === 'zh-rCN' ? 'zh-CN'
    : language === 'zh-rTW' ? 'zh-TW'
      : language === 'ko-KR' ? 'ko-KR' : 'en'
}

export function marketNamedStatDescriptionsForLanguage(
  catalog: Poe2dbNamedModifiersCatalog | undefined,
  language: string,
): Record<string, string> {
  return catalog ? buildMarketNamedStatDescriptions(catalog, marketNamedStatLocale(language)) : {}
}
