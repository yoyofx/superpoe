import type { CurrencyMarketItem, CurrencyMarketSnapshot } from '../types/currencyMarket.js'
import type { FilterPlanItem } from '../types/filterPlan.js'

export type FilterCatalogLocale = 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'

export interface LineageSupportCatalogEntry {
  name: string
  localizedNames?: Readonly<Record<string, string>>
  icon?: string
}

export function currentFilterBaseTypes(document: {
  current?: unknown
  versions?: Record<string, { baseTypes?: unknown }>
}): string[] {
  const currentBaseItemVersion = typeof document.current === 'string' ? document.current : ''
  const clientBaseItemTypeNames = currentBaseItemVersion ? document.versions?.[currentBaseItemVersion]?.baseTypes : undefined
  if (!Array.isArray(clientBaseItemTypeNames) || !clientBaseItemTypeNames.length || clientBaseItemTypeNames.some((name) => typeof name !== 'string')) {
    throw new Error('client-base-item-types.json 缺少当前游戏版本的 BaseType 清单。')
  }
  return clientBaseItemTypeNames
}

export function lineageSupportEntries(document: { entries?: Record<string, unknown> }): LineageSupportCatalogEntry[] {
  return Object.values(document.entries ?? {}).flatMap((value): LineageSupportCatalogEntry[] => {
    if (!value || typeof value !== 'object') return []
    const entry = value as { name?: unknown; type?: unknown; tags?: unknown; icon?: unknown; localizedNames?: unknown }
    if (entry.type !== 'support' || typeof entry.name !== 'string' || /^\[DNT/i.test(entry.name)) return []
    const lineage = Array.isArray(entry.tags) && entry.tags.includes('lineage')
      || typeof entry.icon === 'string' && /\/Lineage\//i.test(entry.icon)
    if (!lineage) return []
    const localizedNames = entry.localizedNames && typeof entry.localizedNames === 'object'
      ? Object.fromEntries(Object.entries(entry.localizedNames as Record<string, unknown>).filter(([, text]) => typeof text === 'string')) as Record<string, string>
      : undefined
    return [{
      name: entry.name,
      ...(localizedNames ? { localizedNames } : {}),
      ...(typeof entry.icon === 'string' ? { icon: entry.icon } : {}),
    }]
  })
}

const CATEGORY_ORDER = [
  'Currency', 'Fragments', 'Verisium', 'Runes', 'Expedition', 'Vaal',
  'Delirium', 'Breach', 'Ritual', 'Abyss', 'Essences', 'LineageSupportGems',
] as const

const MARKET_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  currency: 'Currency',
  '通货': 'Currency',
  '通货仓库': 'Currency',
  '征服者通货': 'Currency',
  conquerors: 'Currency',
  conquerorsofwraeclast: 'Currency',
  'conquerors of wraeclast': 'Currency',
  fragments: 'Fragments',
  fragment: 'Fragments',
  '碎片': 'Fragments',
  '地图碎片': 'Fragments',
  vaultkeys: 'Fragments',
  '宝库钥匙': 'Fragments',
  soulcore: 'Fragments',
  'currency.soulcore': 'Fragments',
  '灵核': 'Fragments',
  verisium: 'Verisium',
  '维里西姆': 'Verisium',
  '维金': 'Verisium',
  '合金通货': 'Verisium',
  rune: 'Runes',
  runes: 'Runes',
  'currency.rune': 'Runes',
  '符文': 'Runes',
  expedition: 'Expedition',
  'exploration': 'Expedition',
  '探险': 'Expedition',
  '先祖秘藏': 'Expedition',
  vaal: 'Vaal',
  '瓦尔': 'Vaal',
  incursion: 'Vaal',
  '穿越': 'Vaal',
  ultimatum: 'Vaal',
  '终极迷局': 'Vaal',
  '神庙通货': 'Vaal',
  delirium: 'Delirium',
  '迷雾': 'Delirium',
  '惊悸迷雾': 'Delirium',
  breach: 'Breach',
  '裂隙': 'Breach',
  ritual: 'Ritual',
  '祭祀': 'Ritual',
  '驱灵赛季': 'Ritual',
  '预兆': 'Ritual',
  'currency.omen': 'Ritual',
  omen: 'Ritual',
  '雕像': 'Ritual',
  idol: 'Ritual',
  'currency.idol': 'Ritual',
  abyss: 'Abyss',
  '深渊': 'Abyss',
  '深渊骨骸': 'Abyss',
  essences: 'Essences',
  essence: 'Essences',
  '精华': 'Essences',
  lineagesupportgems: 'LineageSupportGems',
  '血脉辅助宝石': 'LineageSupportGems',
  '血脈輔助寶石': 'LineageSupportGems',
}

const SKIPPED_MARKET_CATEGORIES = new Set(['UncutGems', 'Waystones'])

function fold(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFKC')
    .trim().replace(/\s+/g, ' ').toLowerCase().replace(/’/g, "'")
}

function slug(value: string) {
  return fold(value).replace(/['’]/g, '').replace(/[^a-z0-9\u3400-\u9fff]+/g, '-').replace(/^-+|-+$/g, '') || 'item'
}

function uniqueId(category: string, name: string, used: Set<string>) {
  const base = `${category}:${slug(name)}`
  let id = base
  let suffix = 2
  while (used.has(id)) id = `${base}-${suffix++}`
  used.add(id)
  return id
}

function localizedName(name: string, localizedNames: Readonly<Record<string, string>> | undefined, locale: FilterCatalogLocale) {
  if (locale === 'en') return undefined
  const value = localizedNames?.[locale]
  return value && value !== name ? value : undefined
}

export function supplementLineageSupports(
  catalog: readonly FilterPlanItem[],
  entries: readonly LineageSupportCatalogEntry[],
  allowedBaseTypes: ReadonlySet<string> | undefined,
  locale: FilterCatalogLocale,
): FilterPlanItem[] {
  if (!entries.length) return [...catalog]
  const seenNames = new Set(catalog.map((item) => fold(item.name)))
  const usedIds = new Set(catalog.map((item) => item.id))
  const additions: FilterPlanItem[] = []
  for (const entry of entries) {
    const key = fold(entry.name)
    if (!entry.name.trim() || seenNames.has(key)) continue
    if (allowedBaseTypes && !allowedBaseTypes.has(entry.name)) continue
    seenNames.add(key)
    const localName = localizedName(entry.name, entry.localizedNames, locale)
    additions.push({
      id: uniqueId('LineageSupportGems', entry.name, usedIds),
      category: 'LineageSupportGems',
      name: entry.name,
      ...(localName ? { localName } : {}),
      ...(entry.icon ? { icon: entry.icon } : {}),
    })
  }
  if (!additions.length) return [...catalog]
  additions.sort((left, right) => left.name.localeCompare(right.name))
  return [...catalog, ...additions]
}

function marketCategory(quote: CurrencyMarketItem) {
  for (const value of [quote.categoryId, quote.categoryLabel]) {
    const category = MARKET_CATEGORY_ALIASES[fold(value)]
    if (category) return category
  }
  return 'Currency'
}

function categoryRank(category: string) {
  const index = (CATEGORY_ORDER as readonly string[]).indexOf(category)
  return index < 0 ? CATEGORY_ORDER.length : index
}

export function supplementCatalogFromMarket(
  catalog: readonly FilterPlanItem[],
  snapshot: CurrencyMarketSnapshot | null | undefined,
  allowedBaseTypes: ReadonlySet<string> | undefined,
  locale: FilterCatalogLocale,
): FilterPlanItem[] {
  if (!snapshot?.items.length) return [...catalog]
  const seenNames = new Set(catalog.map((item) => fold(item.name)))
  const usedIds = new Set(catalog.map((item) => item.id))
  const additions: FilterPlanItem[] = []
  for (const quote of snapshot.items) {
    const name = quote.englishName?.trim() || quote.name.trim()
    if (!name) continue
    const key = fold(name)
    if (seenNames.has(key) || !(typeof quote.priceExalted === 'number' && quote.priceExalted > 0)) continue
    if (allowedBaseTypes && !allowedBaseTypes.has(name)) continue
    const category = marketCategory(quote)
    if (SKIPPED_MARKET_CATEGORIES.has(category)) continue
    seenNames.add(key)
    const localName = snapshot.realm === 'cn' && locale === 'zh-rCN' && quote.name.trim() && fold(quote.name) !== key
      ? quote.name.trim() : undefined
    additions.push({
      id: uniqueId(category, name, usedIds),
      category,
      name,
      ...(localName ? { localName } : {}),
      ...(quote.iconUrl ? { icon: quote.iconUrl } : {}),
      priceable: true,
    })
  }
  if (!additions.length) return [...catalog]
  additions.sort((left, right) => categoryRank(left.category) - categoryRank(right.category) || left.name.localeCompare(right.name))
  return [...catalog, ...additions]
}
