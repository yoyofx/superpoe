import type { FindBetterSearchOptions, FindBetterStatWeight, MarketRealm, TradeListedStatus } from '@/types/market'
import type { EquipmentItem } from '@/types/equipment'

export type QueryOptions = Omit<FindBetterSearchOptions, 'sortBy' | 'fetchPages'> & { jewelType: 'base' | 'radius' }
export type WeightEntry = { stat: string; en: string; zh: string; lowerIsBetter?: boolean }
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
  { stat: 'FullDPS', en: 'Full DPS', zh: '完整 DPS' },
  { stat: 'CombinedDPS', en: 'Combined DPS', zh: '合并 DPS' },
  { stat: 'TotalDPS', en: 'Hit DPS', zh: '击中 DPS' },
  { stat: 'WithImpaleDPS', en: 'Impale + Hit DPS', zh: '穿刺 + 击中 DPS' },
  { stat: 'AverageDamage', en: 'Average Hit', zh: '平均击中伤害' },
  { stat: 'Speed', en: 'Attack/Cast Speed', zh: '攻击/施法速度' },
  { stat: 'TotalDot', en: 'DoT DPS', zh: '持续伤害 DPS' },
  { stat: 'BleedDPS', en: 'Bleed DPS', zh: '流血 DPS' },
  { stat: 'IgniteDPS', en: 'Ignite DPS', zh: '点燃 DPS' },
  { stat: 'PoisonDPS', en: 'Poison DPS', zh: '中毒 DPS' },
  { stat: 'CritChance', en: 'Crit Chance', zh: '暴击几率' },
  { stat: 'CritMultiplier', en: 'Crit Multiplier', zh: '暴击伤害' },
  { stat: 'BleedChance', en: 'Bleed Chance', zh: '流血几率' },
  { stat: 'FreezeChance', en: 'Freeze Chance', zh: '冻结几率' },
  { stat: 'IgniteChance', en: 'Ignite Chance', zh: '点燃几率' },
  { stat: 'ShockChance', en: 'Shock Chance', zh: '感电几率' },
  { stat: 'Life', en: 'Life', zh: '生命' },
  { stat: 'Armour', en: 'Armour', zh: '护甲' },
  { stat: 'Evasion', en: 'Evasion', zh: '闪避' },
  { stat: 'EnergyShield', en: 'Energy Shield', zh: '能量护盾' },
  { stat: 'EnergyShieldRecoveryCap', en: 'Recoverable ES', zh: '可恢复能量护盾' },
  { stat: 'EnergyShieldRegen', en: 'Energy Shield regen', zh: '能量护盾回复' },
  { stat: 'EnergyShieldLeechRate', en: 'Energy Shield leech', zh: '能量护盾偷取' },
  { stat: 'Ward', en: 'Ward', zh: '符文结界' },
  { stat: 'TotalEHP', en: 'Effective Hit Pool', zh: '有效生命池' },
  { stat: 'SecondMinimalMaximumHitTaken', en: 'Effective maximum hit', zh: '有效最大承受击中' },
  { stat: 'PhysicalTakenHit', en: 'Taken physical damage', zh: '承受物理伤害', lowerIsBetter: true },
  { stat: 'LightningTakenHit', en: 'Taken lightning damage', zh: '承受闪电伤害', lowerIsBetter: true },
  { stat: 'ColdTakenHit', en: 'Taken cold damage', zh: '承受冰霜伤害', lowerIsBetter: true },
  { stat: 'FireTakenHit', en: 'Taken fire damage', zh: '承受火焰伤害', lowerIsBetter: true },
  { stat: 'ChaosTakenHit', en: 'Taken chaos damage', zh: '承受混沌伤害', lowerIsBetter: true },
  { stat: 'LifeRegen', en: 'Life regen', zh: '生命回复' },
  { stat: 'LifeLeechRate', en: 'Life leech', zh: '生命偷取' },
  { stat: 'Mana', en: 'Mana', zh: '魔力' },
  { stat: 'ManaRegen', en: 'Mana regen', zh: '魔力回复' },
  { stat: 'ManaLeechRate', en: 'Mana leech', zh: '魔力偷取' },
  { stat: 'Spirit', en: 'Spirit', zh: '精神' },
  { stat: 'Str', en: 'Strength', zh: '力量' },
  { stat: 'Dex', en: 'Dexterity', zh: '敏捷' },
  { stat: 'Int', en: 'Intelligence', zh: '智慧' },
  { stat: 'TotalAttr', en: 'Total attributes', zh: '全属性' },
  { stat: 'MeleeAvoidChance', en: 'Melee avoid chance', zh: '近战躲避几率' },
  { stat: 'SpellAvoidChance', en: 'Spell avoid chance', zh: '法术躲避几率' },
  { stat: 'ProjectileAvoidChance', en: 'Projectile avoid chance', zh: '投射物躲避几率' },
  { stat: 'EffectiveMovementSpeedMod', en: 'Move speed', zh: '移动速度' },
  { stat: 'BlockChance', en: 'Block Chance', zh: '格挡几率' },
  { stat: 'SpellBlockChance', en: 'Spell Block Chance', zh: '法术格挡几率' },
  { stat: 'SpellSuppressionChance', en: 'Spell Suppression Chance', zh: '法术压制几率' },
  { stat: 'EffectiveLootRarityMod', en: 'Rarity of Items found', zh: '物品稀有度' },
]

export function parseWeights(values: Record<string, string>): FindBetterStatWeight[] | null {
  const weights: FindBetterStatWeight[] = []
  for (const stat of WEIGHT_STATS) {
    const raw = values[stat.stat]?.trim() ?? ''
    if (!raw) continue
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0 || value > 1) return null
    if (value > 0) weights.push({ stat: stat.stat, label: stat.en, weightMult: value, ...(stat.lowerIsBetter ? { lowerIsBetter: true } : {}) })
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
