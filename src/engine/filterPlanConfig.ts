import type { CurrencyMarketItem, CurrencyMarketSnapshot } from '../types/currencyMarket.js'
import type { FilterColor, FilterDropKey, FilterDropOperator, FilterEffects, FilterPlan, FilterPlanItem, FilterPlanRule, FilterPriceBound, FilterPriceUnit, FilterRarity } from '../types/filterPlan.js'

const units = ['exalted', 'divine', 'chaos', 'annulment'] as const
const rarities = ['Normal', 'Magic', 'Rare', 'Unique'] as const
const operators = ['>=', '>', '=', '<', '<='] as const
const dropKeys = ['stackSize', 'itemLevel', 'sockets', 'unidentifiedTier'] as const
export const FILTER_EFFECT_COLORS = ['Red', 'Green', 'Blue', 'Brown', 'White', 'Yellow', 'Cyan', 'Grey', 'Orange', 'Pink', 'Purple'] as const
export const FILTER_ICON_SHAPES = ['Circle', 'Diamond', 'Hexagon', 'Square', 'Star', 'Triangle', 'Cross', 'Moon', 'Raindrop', 'Kite', 'Pentagon', 'UpsideDownHouse'] as const
export const FILTER_BUILTIN_SOUND_COUNT = 16
export const FILTER_BUILTIN_SOUND_MAX_VOLUME = 300

function fail(path: string): never { throw new Error(`Invalid filter plan: ${path}`) }
function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path)
  return value as Record<string, unknown>
}
function list(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) fail(path)
  return value
}
function text(value: unknown, path: string, max = 160): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) fail(path)
  return value
}
function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path)
  return value
}
function number(value: unknown, path: string, min: number, max: number, integer = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) fail(path)
  return value
}
function oneOf<T extends string>(value: unknown, options: readonly T[], path: string): T {
  if (!options.includes(value as T)) fail(path)
  return value as T
}
function ids(value: unknown, path: string): string[] {
  return [...new Set(list(value, path, 15000).map((id) => text(id, path, 300))) ]
}
function bound(value: unknown, path: string): FilterPriceBound {
  const input = object(value, path)
  return { value: number(input.value, path, 0, Number.MAX_SAFE_INTEGER, false), unit: oneOf(input.unit, units, path) }
}
function rgba(value: unknown, path: string): FilterColor {
  const input = list(value, path, 4)
  if (input.length < 3) fail(path)
  return input.map((channel) => number(channel, path, 0, 255)) as FilterColor
}
function builtinSound(value: Record<string, unknown>, path: string) {
  return { id: number(value.id, path, 1, FILTER_BUILTIN_SOUND_COUNT), volume: number(value.volume, path, 0, FILTER_BUILTIN_SOUND_MAX_VOLUME),
    ...(value.positional === undefined ? {} : { positional: bool(value.positional, path) }) }
}

export function validateFilterSoundPath(value: unknown, path = 'sound.file'): string {
  const file = text(value, path, 240)
  if (/["<>:|?*]/.test(file) || file.split(/[/\\]/).some(part => !part || /^\.{1,2}$/.test(part) || /[. ]$/.test(part))) fail(path)
  return file
}

function effects(value: unknown, path: string): FilterEffects {
  const input = object(value, path)
  const style: FilterEffects = {}
  for (const key of ['text', 'border', 'background'] as const) {
    if (input[key] !== undefined) style[key] = rgba(input[key], `${path}.${key}`)
  }
  if (input.fontSize !== undefined) style.fontSize = number(input.fontSize, `${path}.fontSize`, 18, 45)
  if (input.beam !== undefined) {
    const beam = object(input.beam, `${path}.beam`)
    style.beam = { color: oneOf(beam.color, FILTER_EFFECT_COLORS, `${path}.beam.color`), ...(beam.temporary === undefined ? {} : { temporary: bool(beam.temporary, `${path}.beam.temporary`) }) }
  }
  if (input.icon !== undefined) {
    const icon = object(input.icon, `${path}.icon`)
    style.icon = { size: number(icon.size, `${path}.icon.size`, 0, 2), color: oneOf(icon.color, FILTER_EFFECT_COLORS, `${path}.icon.color`), shape: oneOf(icon.shape, FILTER_ICON_SHAPES, `${path}.icon.shape`) }
  }
  if (input.sound !== undefined) {
    const soundPath = `${path}.sound`
    const sound = object(input.sound, soundPath)
    if (sound.file === undefined) style.sound = builtinSound(sound, soundPath)
    else {
      const file = validateFilterSoundPath(sound.file, soundPath)
      style.sound = { file, ...(sound.optional === undefined ? {} : { optional: bool(sound.optional, soundPath) }), ...(sound.fallback === undefined ? {} : { fallback: builtinSound(object(sound.fallback, soundPath), soundPath) }) }
    }
  }
  return style
}

export function validateFilterPlan(value: unknown): FilterPlan {
  const input = object(value, 'plan')
  const rules: FilterPlanRule[] = list(input.rules, 'rules', 500).map((entry, index) => {
    const path = `rules[${index}]`
    const rule = object(entry, path)
    const items = object(rule.items, `${path}.items`)
    const price = object(rule.price, `${path}.price`)
    const sourceDrop = object(rule.drop, `${path}.drop`)
    const drop: FilterPlanRule['drop'] = {}
    for (const key of dropKeys) {
      if (sourceDrop[key] === undefined) continue
      const field = `${path}.drop.${key}`
      const condition = object(sourceDrop[key], field)
      drop[key as FilterDropKey] = {
        enabled: bool(condition.enabled, field),
        clauses: list(condition.clauses, field, 2).map((entry) => {
          const clause = object(entry, field)
          return { op: oneOf<FilterDropOperator>(clause.op, operators, field), value: number(clause.value, field, 0, 100000) }
        }),
      }
      if (drop[key]?.enabled && !drop[key]?.clauses.length) fail(field)
    }
    const min = price.min === undefined ? undefined : bound(price.min, `${path}.price.min`)
    const max = price.max === undefined ? undefined : bound(price.max, `${path}.price.max`)
    if (price.enabled && min && max && min.unit === max.unit && min.value >= max.value) fail(`${path}.price`)
    const rarity = rule.rarity === undefined ? undefined : object(rule.rarity, `${path}.rarity`)
    return {
      id: text(rule.id, `${path}.id`), name: text(rule.name, `${path}.name`),
      enabled: bool(rule.enabled, `${path}.enabled`), hidden: bool(rule.hidden, `${path}.hidden`),
      items: { enabled: bool(items.enabled, `${path}.items.enabled`), ids: ids(items.ids, `${path}.items.ids`) },
      ...(rule.syncItemsWithCatalog === true ? { syncItemsWithCatalog: true } : {}),
      price: { enabled: bool(price.enabled, `${path}.price.enabled`), min, max }, drop,
      ...(rarity ? { rarity: { enabled: bool(rarity.enabled, `${path}.rarity.enabled`), value: oneOf<FilterRarity>(rarity.value, rarities, `${path}.rarity.value`) } } : {}),
      effects: effects(rule.effects, `${path}.effects`),
    }
  })
  if (new Set(rules.map((rule) => rule.id)).size !== rules.length) fail('duplicate rule IDs')
  return {
    rules, excluded: ids(input.excluded, 'excluded'), standalone: bool(input.standalone, 'standalone'),
  }
}

export function planNeedsPrices(plan: FilterPlan): boolean {
  return plan.rules.some((rule) => rule.enabled && rule.price.enabled && (rule.price.min !== undefined || rule.price.max !== undefined))
}

const emptyPlan = { rules: [], excluded: [], standalone: false } satisfies FilterPlan

export function isFilterPlanDirty(draft?: FilterPlan, saved?: FilterPlan): boolean {
  if (!draft) return false
  if (!saved) return JSON.stringify(draft) !== JSON.stringify(emptyPlan)
  try { return JSON.stringify(validateFilterPlan(draft)) !== JSON.stringify(validateFilterPlan(saved)) }
  catch { return true }
}

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const normalize = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const currencyAliases = {
  divine: ['Divine Orb', '神圣石', '神聖石'],
  chaos: ['Chaos Orb', '混沌石'],
  annulment: ['Orb of Annulment', '剥离石', '剝離石'],
} as const

/** 收集常用计价单位相对崇高石的汇率；剥离石/混沌石按其行情报价折算。 */
export function filterPlanRates(snapshot?: CurrencyMarketSnapshot | null): Partial<Record<FilterPriceUnit, number>> {
  const rates: Partial<Record<FilterPriceUnit, number>> = { exalted: 1 }
  if (!snapshot) return rates
  const byName = new Map<string, Set<CurrencyMarketItem>>()
  const add = (map: Map<string, Set<CurrencyMarketItem>>, key: string, quote: CurrencyMarketItem) => {
    if (!key) return
    if (!map.has(key)) map.set(key, new Set())
    map.get(key)!.add(quote)
  }
  for (const quote of snapshot.items) for (const name of [quote.name, quote.englishName]) if (name) add(byName, normalize(name), quote)
  const unique = (matches: Iterable<CurrencyMarketItem>) => {
    const candidates = new Set(matches)
    if (candidates.size !== 1) return undefined
    const quote = candidates.values().next().value
    return quote?.quality === 'good' ? quote : undefined
  }
  const named = (names: readonly string[]) => unique(names.flatMap((name) => [...(byName.get(normalize(name)) ?? [])]))
  const divine = named(currencyAliases.divine)?.priceExalted
  if (positive(snapshot.divineInExalted)) rates.divine = snapshot.divineInExalted
  else if (positive(divine)) rates.divine = divine
  const exaltedValue = (quote?: CurrencyMarketItem) => {
    if (positive(quote?.priceExalted)) return quote.priceExalted
    const converted = (quote?.priceDivine ?? 0) * (rates.divine ?? 0)
    return positive(converted) ? converted : undefined
  }
  for (const unit of ['chaos', 'annulment'] as const) {
    const value = exaltedValue(named(currencyAliases[unit]))
    if (value !== undefined) rates[unit] = value
  }
  return rates
}

/** 把价格端点换算成崇高石，用于跨单位比较（如 1 C 对 1 枚剥离石）。 */
export function filterPlanPriceInExalted(point: FilterPriceBound, rates: Partial<Record<FilterPriceUnit, number>>): number | undefined {
  const rate = rates[point.unit]
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? point.value * rate : undefined
}

export function filterPlanMarket(catalog: readonly FilterPlanItem[], snapshot?: CurrencyMarketSnapshot | null) {
  const rates = filterPlanRates(snapshot)
  const prices = new Map<string, number>()
  const gemQuoteSource = snapshot?.gemQuotes?.items.length
    ? `${snapshot.gemQuotes.sourceLabel} ${snapshot.gemQuotes.leagueId ?? ''}`.trim() : undefined
  if (!snapshot) return { rates, prices, gemQuoteSource }
  const gemPrices = new Map<string, number>()
  for (const quote of snapshot.gemQuotes?.items ?? []) {
    if (positive(quote.priceExalted) && !gemPrices.has(quote.id)) gemPrices.set(quote.id, quote.priceExalted)
  }
  const byId = new Map<string, Set<CurrencyMarketItem>>()
  const byName = new Map<string, Set<CurrencyMarketItem>>()
  const add = (map: Map<string, Set<CurrencyMarketItem>>, key: string, quote: CurrencyMarketItem) => {
    if (!key) return
    if (!map.has(key)) map.set(key, new Set())
    map.get(key)!.add(quote)
  }
  for (const quote of snapshot.items) {
    add(byId, quote.id, quote)
    for (const name of [quote.name, quote.englishName]) if (name) add(byName, normalize(name), quote)
  }
  const unique = (matches: Iterable<CurrencyMarketItem>) => {
    const candidates = new Set(matches)
    if (candidates.size !== 1) return undefined
    const quote = candidates.values().next().value
    return quote?.quality === 'good' ? quote : undefined
  }
  const named = (names: readonly string[]) => unique(names.flatMap((name) => [...(byName.get(normalize(name)) ?? [])]))
  const exaltedValue = (quote?: CurrencyMarketItem) => {
    if (positive(quote?.priceExalted)) return quote.priceExalted
    const converted = (quote?.priceDivine ?? 0) * (rates.divine ?? 0)
    return positive(converted) ? converted : undefined
  }
  const conflicting = new Set<string>()
  for (const item of catalog) {
    if (item.priceable === false || item.ambiguous || item.members?.length) continue
    const key = item.marketId ?? item.id
    // 逐级宝石只认同级的 poe.ninja 报价：基底名称匹配无法确定等级，
    // 主行情里同名但无等级的报价也不能代替。
    const value = item.gemLevel !== undefined
      ? gemPrices.get(key)
      : exaltedValue((() => {
          const exact = byId.get(key)
          return exact ? unique(exact) : named([item.name, ...(item.localName ? [item.localName] : [])])
        })())
    if (value === undefined || conflicting.has(key)) continue
    if (prices.has(key) && prices.get(key) !== value) {
      prices.delete(key)
      conflicting.add(key)
    } else prices.set(key, value)
  }
  return { rates, prices, gemQuoteSource }
}
