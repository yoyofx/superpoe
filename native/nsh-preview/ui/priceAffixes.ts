import catalog from '@price-affix-catalog'
import { XiletradeModifierMatcher, type XiletradeCatalog } from '@/engine/xiletradeModifierMatcher'
import type { MarketRealm } from '@/types/market'

type RollUnit = 'seconds' | 'coldSurges' | 'attackPhysicalMinimum' | 'physicalThornsMinimum'
  | 'attackChaosMinimum' | 'attackFireMinimum' | 'attackColdMinimum' | 'attackLightningMinimum'
  | 'localLightningMinimum' | 'localColdMinimum' | 'localFireMinimum' | 'localPhysicalMinimum'
  | 'localAttackSpeed' | 'globalAttackSpeed' | 'localAccuracy' | 'globalAccuracy'
  | 'localEvasion' | 'globalEvasion' | 'localFlatEvasion' | 'globalFlatEvasion'
  | 'localArmour' | 'globalArmour' | 'localFlatArmour' | 'globalFlatArmour'
  | 'localEnergyShield' | 'globalEnergyShield' | 'localFlatEnergyShield' | 'globalFlatEnergyShield'
  | 'localBlockChance' | 'globalBlockChance' | 'addedBlockChance' | 'maximumBlockChance'
  | 'localPoisonChance' | 'globalPoisonChance'
  | 'flaskDuration' | 'charmDuration'
  | 'beltCharmSlots' | 'globalCharmSlots'
  | 'experienceGain' | 'manaOnKill'

export interface PriceAffixDraft {
  realm: MarketRealm
  league: string
  id: number
  base: string
  itemClass: string
  rarity: string
  localized: boolean
  modifiers: Array<{ text: string; min: number | null; statId?: string; unit?: RollUnit }>
}

interface FilterChoice {
  index: number; id: string; text: string; observed: number | null; unit?: RollUnit; selected: boolean; min: string; max: string
}
export interface PriceAffixReview { id: number; filters: FilterChoice[]; omitted: number }
export interface PriceAffixSelection { index: number; id: string; range?: { min?: number; max?: number } }

export function selectedPriceAffixes(filters: readonly FilterChoice[]): PriceAffixSelection[] | null {
  const selections: PriceAffixSelection[] = []
  for (const filter of filters) {
    if (!filter.selected) continue
    if (filter.observed === null) {
      selections.push({ id: filter.id, index: filter.index })
      continue
    }
    const min = filter.min.trim() ? Number(filter.min) : undefined
    const max = filter.max.trim() ? Number(filter.max) : undefined
    if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))
      || (min !== undefined && max !== undefined && min > max)) return null
    selections.push({ id: filter.id, index: filter.index, range: { min, max } })
  }
  return selections
}

let matcher: XiletradeModifierMatcher | undefined
let localizedMatchers: XiletradeModifierMatcher[] | undefined
let templates: Map<string, XiletradeCatalog['entries'][number]> | undefined
let china: Set<string> | undefined
const boundRollIds = new Set<string>(catalog.boundRollIds)

export function findTradeModifiers(realm: MarketRealm, query: string) {
  const canonical: XiletradeCatalog = catalog.english
  const display: XiletradeCatalog = realm === 'cn' ? catalog.localized[0] : canonical
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  const term = normalize(query)
  const ids = new Set(canonical.entries.filter(entry => normalize(entry.text).includes(term)).map(entry => entry.id))
  return display.entries.filter(entry => ids.has(entry.id) || normalize(entry.text).includes(term))
    .slice(0, 12).map(({ id, text }) => ({ id, text }))
}

export function reviewPriceAffixes(draft: PriceAffixDraft): PriceAffixReview {
  const english: XiletradeCatalog & { templateKeys: string[] } = catalog.english
  const itemMatcher = matcher ??= new XiletradeModifierMatcher({ display: english, canonical: english }, english.templateKeys)
  const byId = templates ??= new Map(english.entries.map((entry) => [entry.id, entry]))
  const chinese: Array<XiletradeCatalog & { templateKeys: string[] }> = catalog.localized
  const chinaIds = china ??= new Set(chinese[0].entries.map(({ id }) => id))
  const matchers = draft.localized
    ? (localizedMatchers ??= chinese.map((display) => new XiletradeModifierMatcher({ display, canonical: english }, display.templateKeys)))
    : [itemMatcher]
  const candidates = draft.modifiers.flatMap((modifier, index) => {
    const observed = modifier.min
    const choice = (id: string) => ({ id, index, text: modifier.text.replaceAll('\n', ' / '), observed,
      unit: modifier.unit, selected: true, min: observed === null ? '' : String(observed), max: '' })
    // Catalog-bound rolls and fixed options belong to a specific row in the current draft.
    if (modifier.statId) return [choice(modifier.statId)]
    if (observed === null) return []
    const matching = matchers.flatMap((matcher) => {
      const match = matcher.match(modifier.text, 'explicit', { baseType: draft.base, itemClass: draft.itemClass, rarity: draft.rarity })
      return match ? [match] : []
    })
    const id = matching[0]?.queryStatId
    if (!id || matching.some((match) => match.queryStatId !== id)) return []
    if (boundRollIds.has(id)) return []
    if (!/^explicit\.stat_\d+$/.test(id) || (draft.realm === 'cn' && !chinaIds.has(id))) return []
    const template = byId.get(id)
    if (!template || template.option?.options?.length || template.text.split('#').length !== 2) return []
    if (matching.some(({ canonicalText }) => {
      const values = canonicalText.match(/[+-]?\d+(?:\.\d+)?/g)
      return values?.length !== 1 || Number(values[0]) !== modifier.min
    })) return []
    return [choice(id)]
  })
  const counts = new Map<string, number>()
  for (const filter of candidates) counts.set(filter.id, (counts.get(filter.id) ?? 0) + 1)
  const filters = candidates.filter((filter) => counts.get(filter.id) === 1).slice(0, 20)
  return { id: draft.id, filters, omitted: draft.modifiers.length - filters.length }
}
