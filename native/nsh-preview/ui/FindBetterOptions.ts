import { desktopMessages, type DesktopMessageKey } from '@/i18n/desktop'
import type { FindBetterSearchOptions, FindBetterStatWeight, MarketRealm, TradeListedStatus } from '@/types/market'
import type { EquipmentItem } from '@/types/equipment'

export type QueryOptions = Omit<FindBetterSearchOptions, 'sortBy' | 'fetchPages'> & { jewelType: 'base' | 'radius' }
export type WeightEntry = { stat: string; labelKey: DesktopMessageKey; lowerIsBetter?: boolean }
export type Augment = 'copy-current' | 'keep' | 'remove'
export interface OptionsDraft {
  weights: Record<string, string>
  fetchPages: string
  listedStatus: TradeListedStatus
  useBaseType: boolean
  maxPrice: string
  maxPriceCurrency: string
  maxLevel: string
  sockets: string
  includeCorrupted: boolean
  includeMirrored: boolean
  runeBehavior: Augment
  anointBehavior: Augment
  jewelType: 'base' | 'radius'
}

export function defaultOptions(price?: { max?: number; option?: string }): OptionsDraft {
  return { weights: { FullDPS: '1', TotalEHP: '0.5' }, fetchPages: '2', listedStatus: 'securable', useBaseType: false, maxPrice: price?.max?.toString() ?? '',
    maxPriceCurrency: price?.option ?? (price?.max !== undefined ? '' : 'divine'), maxLevel: '', sockets: '', includeCorrupted: true,
    includeMirrored: true, runeBehavior: 'copy-current', anointBehavior: 'copy-current', jewelType: 'base' }
}

export function selectedLeague(value: string, leagues: readonly string[], edited = false): string {
  return edited ? value.trim() : leagues[0] || ''
}

export const WEIGHT_STATS: WeightEntry[] = [
  { stat: 'FullDPS', labelKey: 'stats.fullDps' },
  { stat: 'CombinedDPS', labelKey: 'findBetter.metric.combinedDps' },
  { stat: 'TotalDPS', labelKey: 'findBetter.metric.totalDps' },
  { stat: 'WithImpaleDPS', labelKey: 'findBetter.metric.withImpaleDps' },
  { stat: 'AverageDamage', labelKey: 'findBetter.metric.averageDamage' },
  { stat: 'Speed', labelKey: 'findBetter.metric.speed' },
  { stat: 'TotalDot', labelKey: 'findBetter.metric.totalDot' },
  { stat: 'BleedDPS', labelKey: 'findBetter.metric.bleedDps' },
  { stat: 'IgniteDPS', labelKey: 'findBetter.metric.igniteDps' },
  { stat: 'PoisonDPS', labelKey: 'findBetter.metric.poisonDps' },
  { stat: 'CritChance', labelKey: 'findBetter.metric.critChance' },
  { stat: 'CritMultiplier', labelKey: 'findBetter.metric.critMultiplier' },
  { stat: 'BleedChance', labelKey: 'findBetter.metric.bleedChance' },
  { stat: 'FreezeChance', labelKey: 'findBetter.metric.freezeChance' },
  { stat: 'IgniteChance', labelKey: 'findBetter.metric.igniteChance' },
  { stat: 'ShockChance', labelKey: 'findBetter.metric.shockChance' },
  { stat: 'Life', labelKey: 'stats.life' },
  { stat: 'Armour', labelKey: 'stats.armour' },
  { stat: 'Evasion', labelKey: 'stats.evasion' },
  { stat: 'EnergyShield', labelKey: 'stats.es' },
  { stat: 'EnergyShieldRecoveryCap', labelKey: 'findBetter.metric.energyShieldRecoveryCap' },
  { stat: 'EnergyShieldRegen', labelKey: 'findBetter.metric.energyShieldRegen' },
  { stat: 'EnergyShieldLeechRate', labelKey: 'findBetter.metric.energyShieldLeechRate' },
  { stat: 'Ward', labelKey: 'findBetter.metric.ward' },
  { stat: 'TotalEHP', labelKey: 'findBetter.metric.totalEhp' },
  { stat: 'SecondMinimalMaximumHitTaken', labelKey: 'findBetter.metric.secondMinimalMaximumHitTaken' },
  { stat: 'PhysicalTakenHit', labelKey: 'findBetter.metric.physicalTakenHit', lowerIsBetter: true },
  { stat: 'LightningTakenHit', labelKey: 'findBetter.metric.lightningTakenHit', lowerIsBetter: true },
  { stat: 'ColdTakenHit', labelKey: 'findBetter.metric.coldTakenHit', lowerIsBetter: true },
  { stat: 'FireTakenHit', labelKey: 'findBetter.metric.fireTakenHit', lowerIsBetter: true },
  { stat: 'ChaosTakenHit', labelKey: 'findBetter.metric.chaosTakenHit', lowerIsBetter: true },
  { stat: 'LifeRegen', labelKey: 'findBetter.metric.lifeRegen' },
  { stat: 'LifeLeechRate', labelKey: 'findBetter.metric.lifeLeechRate' },
  { stat: 'Mana', labelKey: 'stats.mana' },
  { stat: 'ManaRegen', labelKey: 'findBetter.metric.manaRegen' },
  { stat: 'ManaLeechRate', labelKey: 'findBetter.metric.manaLeechRate' },
  { stat: 'Spirit', labelKey: 'findBetter.metric.spirit' },
  { stat: 'Str', labelKey: 'stats.str' },
  { stat: 'Dex', labelKey: 'stats.dex' },
  { stat: 'Int', labelKey: 'stats.int' },
  { stat: 'TotalAttr', labelKey: 'findBetter.metric.totalAttr' },
  { stat: 'MeleeAvoidChance', labelKey: 'findBetter.metric.meleeAvoidChance' },
  { stat: 'SpellAvoidChance', labelKey: 'findBetter.metric.spellAvoidChance' },
  { stat: 'ProjectileAvoidChance', labelKey: 'findBetter.metric.projectileAvoidChance' },
  { stat: 'EffectiveMovementSpeedMod', labelKey: 'findBetter.metric.effectiveMovementSpeedMod' },
  { stat: 'BlockChance', labelKey: 'market.blockChance' },
  { stat: 'SpellBlockChance', labelKey: 'findBetter.metric.spellBlockChance' },
  { stat: 'SpellSuppressionChance', labelKey: 'findBetter.metric.spellSuppressionChance' },
  { stat: 'EffectiveLootRarityMod', labelKey: 'findBetter.metric.effectiveLootRarityMod' },
]

export function parseWeights(values: Record<string, string>): FindBetterStatWeight[] | null {
  const weights: FindBetterStatWeight[] = []
  for (const stat of WEIGHT_STATS) {
    const raw = values[stat.stat]?.trim() ?? ''
    if (!raw) continue
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0 || value > 1) return null
    if (value > 0) weights.push({ stat: stat.stat, label: desktopMessages[stat.labelKey].en, weightMult: value, ...(stat.lowerIsBetter ? { lowerIsBetter: true } : {}) })
  }
  return weights.length ? weights : null
}

export function optionalPositive(raw: string, maximum: number, integer = false): number | undefined | null {
  if (!raw.trim()) return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 && value <= maximum && (!integer || Number.isInteger(value)) ? value : null
}

export function queryOptions(draft: OptionsDraft): QueryOptions | null {
  const statWeights = parseWeights(draft.weights)
  const maxPrice = optionalPositive(draft.maxPrice, 1_000_000_000)
  const maxLevel = optionalPositive(draft.maxLevel, 100, true)
  const sockets = optionalPositive(draft.sockets, 6, true)
  const currency = draft.maxPriceCurrency.trim()
  if (!statWeights || !fetchPageCount(draft.fetchPages) || maxPrice === null || maxLevel === null || sockets === null
    || (currency && !/^[A-Za-z0-9_-]{1,64}$/.test(currency))) return null
  return { statWeights, includeCorrupted: draft.includeCorrupted, includeMirrored: draft.includeMirrored,
    runeBehavior: draft.runeBehavior, anointBehavior: draft.anointBehavior, jewelType: draft.jewelType,
    ...(maxPrice ? { maxPrice } : {}), ...(maxPrice && currency ? { maxPriceCurrency: currency } : {}),
    ...(maxLevel ? { maxLevel } : {}), ...(sockets ? { sockets } : {}) }
}

export function fetchPageCount(raw: string): number | null {
  if (!/^(?:[1-9]|10)$/.test(raw.trim())) return null
  return Number(raw.trim())
}

/** Preserve PoB weights but use the same listing status/identity policy as the desktop search. */
export function searchBody(body: unknown, status: TradeListedStatus, matchBase: boolean,
  item: EquipmentItem | undefined, realm: MarketRealm, names: ReadonlyMap<string, string> = new Map()): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || !['securable', 'available', 'online', 'any'].includes(status)) return null
  const original = body as { query?: unknown }
  if (!original.query || typeof original.query !== 'object' || Array.isArray(original.query)) return null
  const query: Record<string, unknown> = { ...(original.query as Record<string, unknown>), status: { option: status } }
  delete query.name
  delete query.type
  if (matchBase) {
    if (!item || !item.raw || !item.baseType || item.baseType === 'Unknown item') return null
    const lines = item.raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    const rarity = item.rarity.toUpperCase()
    const magicBase = /^MAGIC\s+(.+?)\s+[a-f0-9]{8,}$/i.exec(lines[1] ?? '')?.[1]
    const explicitBase = rarity === 'NORMAL' ? lines[1] : rarity === 'MAGIC' ? magicBase ?? lines[2] : lines[2]
    if (!/^Rarity:\s*/i.test(lines[0] ?? '') || !['NORMAL', 'MAGIC', 'RARE', 'UNIQUE'].includes(rarity)
      || !explicitBase || explicitBase !== item.baseType || /^(?:Unique ID|Item Level|LevelReq|Quality|Sockets|Rune|Implicits):/i.test(explicitBase)) return null
    const localize = (value: string) => {
      const clean = value.replace(/<<[^>]+>>/g, '').trim()
      if (!clean || /(?:\?{2,}|\uFFFD|[\x00-\x1f])/u.test(clean)) return undefined
      if (realm === 'global') return /[\u3400-\u9fff\uac00-\ud7af]/u.test(clean) ? undefined : clean
      const localized = /[A-Za-z]/.test(clean) ? names.get(clean) : clean
      return localized && !/[A-Za-z]/.test(localized) && /[\u3400-\u9fff]/u.test(localized) ? localized : undefined
    }
    const base = localize(item.baseType)
    if (!base) return null
    query.type = base
    if (item.rarity.toUpperCase() === 'UNIQUE') {
      const name = localize(item.name)
      if (!name) return null
      query.name = name
    }
  }
  return { ...original, query }
}

export type SortMode = 'weight' | 'stat-value' | 'price' | 'stat-value-price'
export interface CurrencySnapshot {
  realm: MarketRealm; league: string | null; leagueSlug?: string; fetchedAtMs: number
  divineInExalted: number | null; rows: { id: string; exalted: number | null; anomalous: boolean }[]
}
export function conversionRates(snapshot: CurrencySnapshot | null, status: string, realm: MarketRealm,
  league: string, now = Date.now()): Record<string, number> | null {
  // CN feeds do not identify the league; stale or cross-league rates are never comparable.
  if (!snapshot || snapshot.realm !== realm || !['fresh', 'cached'].includes(status)
    || ![snapshot.league, snapshot.leagueSlug].some(value => value?.trim().toLowerCase() === league.trim().toLowerCase())
    || !Number.isFinite(snapshot.fetchedAtMs) || now - snapshot.fetchedAtMs > 10 * 60_000
    || snapshot.fetchedAtMs > now + 60_000) return null
  const rates: Record<string, number> = { exalted: 1 }
  for (const quote of snapshot.rows) {
    if (!quote.anomalous && typeof quote.exalted === 'number' && Number.isFinite(quote.exalted) && quote.exalted > 0)
      rates[quote.id.toLowerCase()] = quote.exalted
  }
  if (snapshot.divineInExalted && Number.isFinite(snapshot.divineInExalted) && snapshot.divineInExalted > 0)
    rates.divine = snapshot.divineInExalted
  return rates
}

export function rankPage<T extends { id: string; amount: number; currency: string }>(
  candidates: T[], mode: SortMode, scores: Record<string, number | undefined>, rates?: Record<string, number> | null,
): { candidates: T[]; missingConversion: boolean } {
  const currencies = new Set(candidates.map(candidate => candidate.currency.toLowerCase()))
  const price = (candidate: T) => {
    if (!Number.isFinite(candidate.amount) || candidate.amount <= 0) return undefined
    const rate = rates?.[candidate.currency.toLowerCase()]
    if (rate !== undefined && Number.isFinite(rate) && rate > 0) return candidate.amount * rate
    return currencies.size === 1 ? candidate.amount : undefined
  }
  const missingConversion = (mode === 'price' || mode === 'stat-value-price')
    && candidates.some(candidate => price(candidate) === undefined)
  const effectiveMode = missingConversion ? (mode === 'price' ? 'weight' : 'stat-value') : mode
  const score = (item: T) => {
    const value = scores[item.id]
    if (value === undefined || !Number.isFinite(value)) return Number.NEGATIVE_INFINITY
    if (effectiveMode === 'stat-value-price') return value - 0.1 * Math.log10(price(item)!)
    return value
  }
  const ordered = candidates.map((candidate, index) => ({ candidate, index }))
  ordered.sort((left, right) => {
    if (effectiveMode === 'weight') return left.index - right.index
    if (effectiveMode === 'price') return price(left.candidate)! - price(right.candidate)! || left.index - right.index
    const first = score(left.candidate)
    const second = score(right.candidate)
    return (first === second ? 0 : second - first) || left.index - right.index
  })
  return { candidates: ordered.map(entry => entry.candidate), missingConversion }
}
