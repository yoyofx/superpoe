import catalog from '@price-affix-catalog'
import { XiletradeModifierMatcher, type XiletradeCatalog } from '@/engine/xiletradeModifierMatcher'
import type { MarketRealm } from '@/types/market'

export interface PriceAffixDraft {
  realm: MarketRealm
  id: number
  base: string
  itemClass: string
  rarity: string
  modifiers: Array<{ text: string; min: number | null }>
}

interface FilterChoice { index: number; id: string; text: string; min: number }
export interface PriceAffixReview { id: number; filters: FilterChoice[]; omitted: number }

let matcher: XiletradeModifierMatcher | undefined
let templates: Map<string, XiletradeCatalog['entries'][number]> | undefined
let china: Set<string> | undefined

export function reviewPriceAffixes(draft: PriceAffixDraft): PriceAffixReview {
  const english: XiletradeCatalog = catalog.english
  const itemMatcher = matcher ??= new XiletradeModifierMatcher({ display: english, canonical: english })
  const byId = templates ??= new Map(english.entries.map((entry) => [entry.id, entry]))
  const chinaIds = china ??= new Set<string>(catalog.china)
  const candidates = draft.modifiers.flatMap((modifier, index) => {
    if (modifier.min == null) return []
    const match = itemMatcher.match(modifier.text, 'explicit', { baseType: draft.base, itemClass: draft.itemClass, rarity: draft.rarity })
    if (!match?.queryStatId) return []
    const id = match.queryStatId
    if (!/^explicit\.stat_\d+$/.test(id) || (draft.realm === 'cn' && !chinaIds.has(id))) return []
    const template = byId.get(id)
    if (!template || template.option?.options?.length || template.text.split('#').length !== 2) return []
    const values = match.canonicalText.match(/[+-]?\d+(?:\.\d+)?/g)
    if (values?.length !== 1 || Number(values[0]) !== modifier.min) return []
    return [{ id, index, text: modifier.text, min: modifier.min }]
  })
  const counts = new Map<string, number>()
  for (const filter of candidates) counts.set(filter.id, (counts.get(filter.id) ?? 0) + 1)
  const filters = candidates.filter((filter) => counts.get(filter.id) === 1).slice(0, 20)
  return { id: draft.id, filters, omitted: draft.modifiers.length - filters.length }
}
