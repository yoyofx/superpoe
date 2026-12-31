import { createHash } from 'node:crypto'
import type {
  LibraryModifier,
  LibraryModifierGroup,
  LibraryModifierSource,
  LibraryModifierTag,
  CanonicalItemDisplayStat,
  MarketDomListingRef,
  MarketFavoriteSource,
  MarketPriceSnapshot,
  TradeListingPreview,
} from '../src/types/market.js'
import { marketSourceKey } from './equipmentLibraryRepository.js'
import { marketAffixToPobText } from './marketPobAffix.js'
import { normalizePobItemForLua, type NormalizedPobItem } from './pobItemBridge.js'
import { fillMarketStatOption, listingStatHash, marketRollValues, resolveMarketPobStat, type MarketPobData, type MarketPobDataRequest } from './marketPobData.js'

export interface NormalizedMarketListing {
  item: {
    raw: string
    iconUrl?: string
    localized?: { 'zh-CN': { name: string; baseType: string } }
    preview: {
      rarity: string
      name: string
      baseType: string
      itemLevel?: number
      quality?: number
      sockets?: string
      corrupted: boolean
      identified: boolean
      properties?: CanonicalItemDisplayStat[]
      requirements?: CanonicalItemDisplayStat[]
      modifiers: MarketListingModifier[]
    }
  }
  source: MarketFavoriteSource
}

/** Text recovered from the official stat catalog for a listing hash. */
export interface MarketStatTextResolution {
  displayText?: string
  canonicalText?: string
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/<<[^>]+>>/g, '').trim() : ''
}

function localizedText(value: unknown): string {
  return cleanText(value).replace(/\[([^|\]]+)(?:\|([^\]]+))?\]/g, (_match, global: string, display?: string) => display || global)
}

function englishText(value: unknown): string {
  return cleanText(value).replace(/\[([^|\]]+)(?:\|([^\]]+))?\]/g, '$1')
}

function verifiedEnglishText(value: unknown): string {
  const text = englishText(value)
  return /[\u3400-\u9fff\ufffd?]/.test(text) ? '' : text
}

function hasPlaceholderText(value: string): boolean {
  return /(?:\?{2,}|\uFFFD)/u.test(value)
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function displayStatValues(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const raw = Array.isArray(entry) ? entry[0] : entry
    if (typeof raw === 'string') return [cleanText(raw)]
    if (typeof raw === 'number' && Number.isFinite(raw)) return [String(raw)]
    return []
  }).filter(Boolean)
}

function displayStats(value: unknown): CanonicalItemDisplayStat[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    const property = record(raw)
    const name = localizedText(property.name)
    const values = displayStatValues(property.values)
    return name && values.length ? [{ key: name, values }] : []
  })
}

function modifierDisplayText(value: unknown): string {
  if (typeof value === 'string') return cleanText(value)
  const modifier = record(value)
  return cleanText(modifier.description || modifier.text || modifier.displayText)
}

function sourceForGroup(group: string): LibraryModifierSource {
  if (['implicit', 'enchant', 'rune', 'fractured', 'crafted', 'desecrated', 'explicit'].includes(group)) {
    return group as LibraryModifierSource
  }
  return 'unknown'
}

function displayGroupFor(group: string): LibraryModifierGroup {
  if (group === 'implicit' || group === 'enchant' || group === 'rune') return group
  return 'explicit'
}

function sourceTagsFor(group: string): LibraryModifierTag[] {
  const source = sourceForGroup(group)
  return source === 'unknown' ? [] : [source]
}

function hashesByIndex(hashes: unknown): Map<number, string[]> {
  const result = new Map<number, string[]>()
  if (!Array.isArray(hashes)) return result
  for (const tuple of hashes) {
    if (!Array.isArray(tuple) || typeof tuple[0] !== 'string' || !Array.isArray(tuple[1])) continue
    for (const index of tuple[1]) {
      if (typeof index !== 'number' || !Number.isInteger(index)) continue
      const current = result.get(index) || []
      current.push(tuple[0])
      result.set(index, current)
    }
  }
  return result
}

function tierData(mods: unknown, index: number): LibraryModifier['tier'] | undefined {
  if (!Array.isArray(mods)) return undefined
  const mod = record(mods[index])
  const tier = cleanText(mod.tier)
  const name = cleanText(mod.name)
  const level = numberValue(mod.level)
  const rankMatch = tier.match(/(\d+)/)
  if (!tier && !name && level == null) return undefined
  return {
    ...(name ? { name } : {}),
    ...(rankMatch ? { rank: Number(rankMatch[1]) } : {}),
    ...(level != null ? { level } : {}),
  }
}

function tierRanges(mods: unknown, index: number): Array<{ min: number; max: number }> {
  if (!Array.isArray(mods)) return []
  const mod = record(mods[index])
  const magnitudes = Array.isArray(mod.magnitudes) ? mod.magnitudes : []
  return magnitudes.flatMap((magnitude) => {
    const value = record(magnitude)
    const min = numberValue(value.min)
    const max = numberValue(value.max)
    return min == null || max == null ? [] : [{ min, max }]
  })
}

type Magnitude = { min: number; max: number }
type MarketListingModifier = LibraryModifier & { englishLine: string }

function directStatId(raw: unknown): string {
  return cleanText(record(raw).hash).replace(/^stat\.(?=\w+\.stat_)/, '')
}

function modifierDetails(raw: unknown) {
  const value = record(raw)
  const line = localizedText(modifierDisplayText(raw))
  const nestedMods = Array.isArray(value.mods) ? value.mods : []
  const firstMod = record(nestedMods[0])
  const tierText = cleanText(firstMod.tier)
  const name = localizedText(firstMod.name)
  const level = numberValue(firstMod.level)
  const rankMatch = tierText.match(/(\d+)/)
  const tier = tierText || name || level != null ? {
    ...(name ? { name } : {}),
    ...(rankMatch ? { rank: Number(rankMatch[1]) } : {}),
    ...(level != null ? { level } : {}),
  } : undefined
  const contributions: Magnitude[][] = nestedMods.map((nested) => tierRanges([nested], 0))
  const affixKind = tierText.startsWith('P') ? 'prefix' as const : tierText.startsWith('S') ? 'suffix' as const : undefined
  return { line, tier, contributions, affixKind }
}

function modifierGroups(item: Record<string, unknown>): Array<[string, unknown[]]> {
  const standard = ['enchant', 'rune', 'implicit', 'explicit', 'fractured', 'crafted', 'desecrated']
  // Trade2 pseudoMods are derived search statistics (including weighted Sum).
  // Keep them on the response for ranking, never equip them as modifiers.
  const extra = Object.keys(item).filter((key) => key !== 'pseudoMods' && key.endsWith('Mods') && !standard.includes(key.slice(0, -4)))
  return [...standard, ...extra.map((key) => key.slice(0, -4))].flatMap((group) => {
    const modifiers = item[`${group}Mods`]
    return Array.isArray(modifiers) && modifiers.length ? [[group, modifiers]] : []
  })
}

function translatedModifier(text: string, translateCnStat?: (value: string) => string | undefined): string | undefined {
  const bonded = /^(?:羁绊|羈絆)[:：]\s*/u.exec(text)
  if (bonded) {
    const effect = translateCnStat?.(text.slice(bonded[0].length))
    if (effect) return `Bonded: ${effect}`
  }
  return translateCnStat?.(text)
}

function normalizeModifiers(
  item: Record<string, unknown>,
  realm: MarketDomListingRef['realm'],
  capturedAt: string,
  translateCnStat?: (value: string) => string | undefined,
  resolveStatText?: (queryStatId: string) => MarketStatTextResolution | undefined,
  pobData?: MarketPobData,
): MarketListingModifier[] {
  const extended = record(item.extended)
  const hashGroups = record(extended.hashes)
  const modGroups = record(extended.mods)
  const payloadHash = createHash('sha256').update(JSON.stringify(hashGroups)).digest('hex')
  const modifiers: MarketListingModifier[] = []
  let displayOrder = 0

  for (const [group, rawModifiers] of modifierGroups(item)) {
    // Legacy string arrays used positional metadata. With structured mods,
    // extended indices identify contributors, which may be reordered or merged.
    const legacy = rawModifiers.every((modifier) => typeof modifier === 'string')
    const hashes = legacy ? hashesByIndex(hashGroups[group]) : undefined
    for (const [index, raw] of rawModifiers.entries()) {
      const details = modifierDetails(raw)
      if (!details.line) continue
      const direct = directStatId(raw)
      const statIds = direct ? [direct] : [...new Set(hashes?.get(index) || [])]
      const queryStatId = statIds.length === 1 ? statIds[0] : undefined
      const [baseStatId, optionId] = queryStatId?.split('|') || []
      const source = sourceForGroup(group)
      const officialEnglish = hasPlaceholderText(details.line) ? '' : verifiedEnglishText(details.line)
      const canonical = direct && pobData ? resolveMarketPobStat(pobData, direct, details.line, details.contributions, officialEnglish) : undefined
      const catalog = !canonical && queryStatId ? resolveStatText?.(queryStatId) : undefined
      const optionText = optionId && catalog?.canonicalText ? fillMarketStatOption(catalog.canonicalText, details.line) : undefined
      const translated = !canonical && !optionText && realm === 'cn' && !hasPlaceholderText(details.line)
        ? translatedModifier(details.line, translateCnStat) : undefined
      const fallback = catalog?.canonicalText || (catalog?.displayText ? verifiedEnglishText(catalog.displayText) : '')
      const safeFallback = fallback && !/#|\?{2,}|\uFFFD/u.test(fallback)
        && !marketRollValues(details.line).length && !marketRollValues(fallback).length
        ? fallback : undefined
      const englishLine = canonical?.text || optionText || translated || officialEnglish || safeFallback || ''
      // PoB reconstructs these from the named augments, including Bonded lines
      // that do not have a normal stat descriptor.
      if (!englishLine && !(group === 'rune' && pobData?.runeLines?.length)) {
        throw new Error(`Official trade modifier could not be mapped to PoB English: ${details.line}`)
      }
      const line = legacy && hasPlaceholderText(details.line) ? catalog?.displayText || details.line : details.line
      const rolls = marketRollValues(line)
      const valueMode = optionId ? 'fixed-option' : rolls.length ? 'numeric' : 'presence'
      const values = valueMode === 'numeric' ? rolls : []
      modifiers.push({
        id: `${group}-${index}`,
        displayOrder: displayOrder++,
        group: displayGroupFor(group),
        sourceTags: sourceTagsFor(group),
        affixKind: details.affixKind,
        original: {
          locale: realm === 'cn' ? 'zh-CN' : 'en',
          lines: [line],
          displayText: line,
        },
        valueMode,
        currentValues: values,
        tierRanges: legacy ? tierRanges(modGroups[group], index) : details.contributions.flat(),
        tradeResolutions: [{
          realm,
          queryStatId,
          baseStatId,
          optionId,
          candidateStatIds: statIds,
          source,
          valueMode,
          valueTransform: canonical?.negated ? 'negate' : 'identity',
          resolvedBy: 'official-listing',
          catalogFetchedAt: capturedAt,
          catalogPayloadHash: payloadHash,
          status: statIds.length === 1 ? 'resolved' : statIds.length > 1 ? 'ambiguous' : 'unresolved',
        }],
        tier: details.tier || (legacy ? tierData(modGroups[group], index) : undefined),
        englishLine: canonical?.text || marketAffixToPobText(englishLine, baseStatId),
      })
    }
  }
  return modifiers
}

function propertyNumber(item: Record<string, unknown>, label: RegExp): number | undefined {
  const properties = Array.isArray(item.properties) ? item.properties : []
  for (const rawProperty of properties) {
    const property = record(rawProperty)
    if (!label.test(cleanText(property.name))) continue
    const values = Array.isArray(property.values) ? property.values : []
    const first = Array.isArray(values[0]) ? values[0][0] : undefined
    if (typeof first !== 'string') continue
    const match = first.match(/[-+]?\d+(?:\.\d+)?/)
    if (match) return Number(match[0])
  }
  return undefined
}

function propertyText(item: Record<string, unknown>, label: RegExp): string | undefined {
  const properties = Array.isArray(item.properties) ? item.properties : []
  for (const rawProperty of properties) {
    const property = record(rawProperty)
    if (!label.test(cleanText(property.name))) continue
    const values = Array.isArray(property.values) ? property.values : []
    const first = Array.isArray(values[0]) ? values[0][0] : values[0]
    const value = localizedText(first)
    if (value) return value
  }
  return undefined
}

function listingSockets(
  item: Record<string, unknown>,
  realm: MarketDomListingRef['realm'],
  translateCnItem?: (value: string) => string | undefined,
  translateRune?: (value: string) => string | undefined,
): { sockets?: string; runes: string[] } {
  const slots = Array.isArray(item.sockets) ? item.sockets.map(record) : []
  const augments = Array.isArray(item.socketedItems) ? item.socketedItems.map(record) : undefined
  const byIndex = new Map<number, Record<string, unknown>>()
  for (const augment of augments || []) {
    const index = numberValue(augment.socket)
    // Official trade responses also list granted skills in `socketedItems`.
    // Those entries do not occupy a socket and have no `socket` index.
    if (index == null) continue
    if (!Number.isInteger(index) || index < 0 || index >= slots.length || byIndex.has(index)) {
      throw new Error('Official trade listing contains an invalid socket position')
    }
    byIndex.set(index, augment)
  }
  const runes: string[] = []
  const sockets = slots.map((slot, index) => {
    const colour = cleanText(slot.sColour || slot.colour || slot.attr).toUpperCase()
    if (slot.type === 'jewel' || colour === 'J') return 'J'
    const augment = byIndex.get(index)
    if (!augment) {
      // Without socketedItems, legacy responses only give aggregate rune mods.
      // Leave the Rune headers absent so PoB can infer their augments.
      if (augments) runes.push('None')
    } else {
      const name = localizedText(augment.baseType || augment.typeLine || augment.name)
      const rune = translateRune?.(name) || (realm === 'cn' ? translateCnItem?.(name) : undefined) || verifiedEnglishText(name)
      if (!rune || /[\r\n]/.test(rune)) throw new Error(`Official trade socketed augment could not be mapped to PoB English: ${name}`)
      runes.push(rune)
    }
    return 'S'
  }).join(' ')
  return { sockets: sockets || undefined, runes }
}

function listingItem(payload: unknown, ref: MarketDomListingRef) {
  const root = record(payload)
  const results = Array.isArray(root.result) ? root.result : []
  const result = results.map(record).find((candidate) => cleanText(candidate.id) === ref.listingId) || record(results[0])
  if (!Object.keys(result).length) throw new Error('Official trade listing was not returned')
  const officialId = cleanText(result.id)
  if (officialId && officialId !== ref.listingId) throw new Error('Official trade listing did not match the requested ID')
  return { item: record(result.item), listing: record(result.listing) }
}

function listingIdentity(item: Record<string, unknown>, realm: MarketDomListingRef['realm'], translateCnItem?: (value: string) => string | undefined) {
  const name = cleanText(item.name)
  const baseType = cleanText(item.baseType) || cleanText(item.typeLine)
  if (!name && !baseType) throw new Error('Official trade listing item is invalid')
  const rarity = (cleanText(item.rarity) || 'RARE').toUpperCase()
  const englishBaseType = realm === 'cn' ? (translateCnItem?.(baseType) || verifiedEnglishText(item.baseType) || verifiedEnglishText(item.typeLine)) : baseType
  const englishName = realm === 'cn' ? (translateCnItem?.(name) || verifiedEnglishText(item.name)) : name
  if (!englishBaseType) throw new Error('Official trade listing base type could not be mapped to PoB English')
  const header = [`Rarity: ${rarity}`]
  if (englishName && englishName !== englishBaseType && ['RARE', 'UNIQUE'].includes(rarity)) header.push(englishName)
  header.push(englishBaseType)
  return { name, baseType, rarity, header }
}

function socketLines({ sockets, runes }: ReturnType<typeof listingSockets>): string[] {
  return sockets ? [`Sockets: ${sockets}`, ...runes.map((name) => `Rune: ${name}`)] : []
}

export async function convertOfficialMarketListing(
  payload: unknown,
  ref: MarketDomListingRef,
  converters: {
    getPobData: (request: MarketPobDataRequest) => Promise<MarketPobData>
    translateCnItem?: (value: string) => string | undefined
    translateCnStat?: (value: string) => string | undefined
    resolveStatText?: (queryStatId: string) => MarketStatTextResolution | undefined
    translateRune?: (value: string) => string | undefined
  },
): Promise<NormalizedMarketListing> {
  const { item } = listingItem(payload, ref)
  const { header } = listingIdentity(item, ref.realm, converters.translateCnItem)
  const sockets = listingSockets(item, ref.realm, converters.translateCnItem, converters.translateRune)
  const ids = modifierGroups(item).flatMap(([, modifiers]) => modifiers.map(directStatId).filter(Boolean))
  const statHashes = [...new Set(ids.flatMap((id) => listingStatHash(id) || []))]
  const optionIds = [...new Set(ids.filter((id) => id.includes('|')))]
  const socketedItemRaw = sockets.runes.some((name) => name !== 'None')
    ? [...header, ...socketLines(sockets), 'Implicits: 0', ...(item.corrupted === true ? ['Corrupted'] : [])].join('\n') : undefined
  const pobData = statHashes.length || optionIds.length || socketedItemRaw
    ? await converters.getPobData({ statHashes, optionIds, socketedItemRaw }) : undefined
  return normalizeMarketListing(payload, ref, converters.translateCnItem, converters.translateCnStat, converters.resolveStatText, pobData, converters.translateRune)
}

function normalizePrice(listing: Record<string, unknown>): MarketPriceSnapshot | null {
  const price = record(listing.price)
  const amount = numberValue(price.amount)
  const currency = cleanText(price.currency)
  if (amount == null || !currency) return null
  return { amount, currency, display: `${amount} ${currency}` }
}

function listingRarity(value: unknown): TradeListingPreview['rarity'] {
  const rarity = cleanText(value).toLowerCase()
  if (rarity === 'normal' || rarity === 'white') return 'normal'
  if (rarity === 'magic' || rarity === 'blue') return 'magic'
  if (rarity === 'rare' || rarity === 'yellow') return 'rare'
  if (rarity === 'unique' || rarity === 'orange') return 'unique'
  return 'other'
}

function safeIconUrl(value: unknown): string | undefined {
  const iconUrl = cleanText(value)
  return /^https?:\/\//iu.test(iconUrl) ? iconUrl : undefined
}

function sumNumbers(values: Array<number | undefined>): number | undefined {
  const present = values.filter((value): value is number => value != null && Number.isFinite(value))
  return present.length ? present.reduce((sum, value) => sum + value, 0) : undefined
}

function itemWeaponStats(item: Record<string, unknown>): TradeListingPreview['weaponStats'] {
  const physicalDps = propertyNumber(item, /physical dps|每秒物理伤害|每秒物理傷害/i)
  const elementalDps = propertyNumber(item, /elemental dps|每秒元素伤害|每秒元素傷害/i)
  const chaosDps = propertyNumber(item, /chaos dps|每秒混沌伤害|每秒混沌傷害/i)
  const totalDps = propertyNumber(item, /^dps$|^每秒伤害$|^每秒傷害$/i) || sumNumbers([physicalDps, elementalDps, chaosDps])
  return totalDps == null ? undefined : { totalDps, ...(physicalDps == null ? {} : { physicalDps }), ...(elementalDps == null ? {} : { elementalDps }), ...(chaosDps == null ? {} : { chaosDps }) }
}

function itemDefenseStats(item: Record<string, unknown>): TradeListingPreview['defenseStats'] | undefined {
  const stats = {
    armour: propertyNumber(item, /armour|护甲|護甲/i),
    evasion: propertyNumber(item, /evasion|闪避|閃避/i),
    energyShield: propertyNumber(item, /energy shield|能量护盾|能量護盾/i),
    runicWard: propertyNumber(item, /runic ward|符文结界|符文結界/i),
    block: propertyNumber(item, /block|格挡|格擋/i),
    spirit: propertyNumber(item, /spirit|精魂/i),
  }
  return Object.values(stats).some((value) => value != null) ? stats : undefined
}

function itemSummaryStats(item: Record<string, unknown>): string[] {
  const properties = displayStats(item.properties).flatMap((property) => property.values.map((value) => `${property.key}: ${value}`))
  const requirements = displayStats(item.requirements).flatMap((property) => property.values.map((value) => `${property.key}: ${value}`))
  return [...properties, ...requirements].slice(0, 8)
}

function itemDetailLines(item: Record<string, unknown>): string[] {
  const lines = [
    item.identified === false ? 'Unidentified' : '',
    item.corrupted === true ? 'Corrupted' : '',
    item.fractured === true ? 'Fractured' : '',
    item.crafted === true ? 'Crafted' : '',
  ].filter(Boolean)
  return lines
}

function itemAffixGroups(item: Record<string, unknown>): NonNullable<TradeListingPreview['affixGroups']> {
  const groups: NonNullable<TradeListingPreview['affixGroups']> = []
  for (const [rawGroup, modifiers] of modifierGroups(item)) {
    const defaultKind = rawGroup === 'implicit' || rawGroup === 'enchant' ? 'implicit' : rawGroup === 'explicit' || rawGroup === 'crafted' || rawGroup === 'fractured' ? 'other' : rawGroup === 'prefix' ? 'prefix' : rawGroup === 'suffix' ? 'suffix' : 'other'
    for (const modifier of modifiers) {
      const details = modifierDetails(modifier)
      if (!details.line) continue
      const kind = defaultKind === 'implicit' ? 'implicit' : details.affixKind ?? defaultKind
      const current = groups[groups.length - 1]
      if (!current || current.kind !== kind) {
        groups.push({ kind, values: [details.line], ...(details.tier?.rank == null ? {} : { tierRanks: [details.tier.rank] }) })
        continue
      }
      current.values.push(details.line)
      if (current.tierRanks || details.tier?.rank != null) {
        current.tierRanks = [...(current.tierRanks || Array(current.values.length - 1).fill(null)), details.tier?.rank ?? null]
      }
    }
  }
  return groups
}

function listingPreview(result: Record<string, unknown>): TradeListingPreview | undefined {
  const id = cleanText(result.id)
  const item = record(result.item)
  const name = cleanText(item.name)
  const baseType = cleanText(item.baseType) || cleanText(item.typeLine)
  if (!id || (!name && !baseType)) return undefined
  const listing = record(result.listing)
  const preview: TradeListingPreview = {
    id,
    name,
    baseType,
    price: normalizePrice(listing),
    hideoutAvailable: Boolean(cleanText(listing.hideout_token)),
  }
  try {
    const summaryStats = itemSummaryStats(item)
    const detailLines = itemDetailLines(item)
    const affixGroups = itemAffixGroups(item)
    const weaponStats = itemWeaponStats(item)
    const defenseStats = itemDefenseStats(item)
    return {
      ...preview,
      rarity: listingRarity(item.rarity),
      iconUrl: safeIconUrl(item.icon),
      ...(weaponStats ? { weaponStats } : {}),
      ...(defenseStats ? { defenseStats } : {}),
      ...(summaryStats.length ? { summaryStats } : {}),
      ...(detailLines.length ? { detailLines } : {}),
      ...(affixGroups.length ? { affixGroups } : {}),
    }
  } catch {
    return preview
  }
}

export function tradeListingPreviews(payload: unknown): TradeListingPreview[] {
  const results = record(payload).result
  if (!Array.isArray(results)) throw new Error('Invalid trade listing response')
  return results.flatMap((entry) => {
    try {
      const preview = listingPreview(record(entry))
      return preview ? [preview] : []
    } catch {
      return []
    }
  })
}

export function normalizeMarketListing(
  payload: unknown,
  ref: MarketDomListingRef,
  translateCnItem?: (value: string) => string | undefined,
  translateCnStat?: (value: string) => string | undefined,
  resolveStatText?: (queryStatId: string) => MarketStatTextResolution | undefined,
  pobData?: MarketPobData,
  translateRune?: (value: string) => string | undefined,
): NormalizedMarketListing {
  const { item, listing } = listingItem(payload, ref)
  const capturedAt = new Date().toISOString()
  const { name, baseType, rarity, header } = listingIdentity(item, ref.realm, translateCnItem)
  const sourceUrl = new URL(ref.sourceUrl)
  const pathParts = sourceUrl.pathname.split('/').filter(Boolean)
  const searchIndex = pathParts.indexOf('search')
  const leagueId = searchIndex >= 0 ? pathParts[searchIndex + 2] : undefined
  const modifiers = normalizeModifiers(item, ref.realm, capturedAt, translateCnStat, resolveStatText, pobData)
  const rawProperties = displayStats(item.properties)
  const quality = propertyNumber(item, /quality|品质|品質/i)
  const properties = rawProperties.filter((property) => !/^(?:quality|品质|品質|item level|物品等级|物品等級|requirements?|需求|sockets?|插槽|孔位)$/iu.test(property.key))
  const requirements = displayStats(item.requirements)
  const itemLevel = numberValue(item.ilvl)
  const radius = propertyText(item, /^(?:radius|范围|範圍)$/i)
  const limitedTo = numberValue(item.limit) ?? numberValue(item.limitedTo)
  const socketInfo = listingSockets(item, ref.realm, translateCnItem, translateRune)
  const { sockets } = socketInfo
  const rawLines = [...header]
  if (limitedTo != null) rawLines.push(`Limited to: ${limitedTo}`)
  if (radius) rawLines.push(`Radius: ${radius}`)
  if (itemLevel != null) rawLines.push(`Item Level: ${itemLevel}`)
  if (quality != null) rawLines.push(`Quality: ${quality}`)
  rawLines.push(...socketLines(socketInfo))
  const rebuiltRunes = pobData?.runeLines?.length ? pobData.runeLines : undefined
  const implicitLines: string[] = rebuiltRunes?.map((line) => `{enchant}{rune}${line}`) || []
  const explicitLines: string[] = []
  for (const modifier of modifiers) {
    if (rebuiltRunes && modifier.group === 'rune') continue
    const output = modifier.group === 'explicit' ? explicitLines : implicitLines
    const tags = modifier.sourceTags.filter((tag) => ['enchant', 'fractured', 'crafted', 'desecrated', 'mutated'].includes(tag))
    if (modifier.group === 'rune') tags.push('enchant', 'rune')
    const prefix = tags.map((tag) => `{${tag}}`).join('')
    output.push(...modifier.englishLine.split(/\r?\n/).filter(Boolean).map((line) => prefix + line))
  }
  rawLines.push(`Implicits: ${implicitLines.length}`, ...implicitLines, ...explicitLines)
  if (item.corrupted === true) rawLines.push('Corrupted')

  return {
    item: {
      raw: rawLines.join('\n'),
      iconUrl: cleanText(item.icon) || undefined,
      ...(ref.realm === 'cn' ? { localized: { 'zh-CN': { name: name || baseType, baseType: baseType || name } } } : {}),
      preview: {
        rarity,
        name: name || baseType,
        baseType: baseType || name,
        ...(itemLevel != null ? { itemLevel } : {}),
        ...(quality != null ? { quality } : {}),
        ...(sockets ? { sockets } : {}),
        corrupted: item.corrupted === true,
        identified: item.identified !== false,
        ...(properties.length ? { properties } : {}),
        ...(requirements.length ? { requirements } : {}),
        modifiers,
      },
    },
    source: {
      kind: 'market-favorite',
      sourceKey: marketSourceKey(ref.realm, ref.listingId),
      capturedAt,
      updatedAt: capturedAt,
      realm: ref.realm,
      ...(ref.slotName ? { slotName: ref.slotName } : {}),
      ...(ref.runeBehavior ? { runeBehavior: ref.runeBehavior } : {}),
      ...(ref.anointBehavior ? { anointBehavior: ref.anointBehavior } : {}),
      leagueId: leagueId ? decodeURIComponent(leagueId) : undefined,
      listingId: ref.listingId,
      queryId: ref.queryId,
      sourceUrl: ref.sourceUrl,
      state: 'available',
      price: normalizePrice(listing),
      indexedAt: cleanText(listing.indexed) || undefined,
      display: {
        locale: ref.realm === 'cn' ? 'zh-CN' : 'en',
        name: name || baseType,
        baseType: baseType || name,
        iconUrl: cleanText(item.icon) || undefined,
        modifiers: modifiers.map((modifier) => modifier.original.displayText),
      },
    },
  }
}

/** Attach official evidence by group and exact PoB text after Lua has sorted and rebuilt rune lines. */
export function applyMarketListingPreview(normalized: NormalizedPobItem, imported: NormalizedMarketListing): void {
  const preview = imported.item.preview
  const key = (group: LibraryModifierGroup, tags: LibraryModifierTag[], text: string) => {
    const source = tags.find((tag) => tag === 'fractured' || tag === 'crafted' || tag === 'desecrated' || tag === 'mutated') ?? group
    return `${source}:${text.trim()}`
  }
  const byLine = new Map<string, MarketListingModifier[]>()
  for (const modifier of preview.modifiers) {
    const lines = new Set(normalizePobItemForLua(modifier.englishLine).split(/\r?\n/).filter(Boolean))
    for (const line of lines) {
      const id = key(modifier.group, modifier.sourceTags, line)
      const matches = byLine.get(id) || []
      matches.push(modifier)
      byLine.set(id, matches)
    }
  }
  normalized.view = {
    ...normalized.view,
    iconUrl: imported.item.iconUrl,
    localized: imported.item.localized,
    itemLevel: preview.itemLevel ?? normalized.view.itemLevel,
    quality: preview.quality ?? normalized.view.quality,
    sockets: preview.sockets ?? normalized.view.sockets,
    identified: preview.identified,
    corrupted: preview.corrupted,
    ...(preview.properties ? { properties: preview.properties } : {}),
    ...(preview.requirements ? { requirements: preview.requirements } : {}),
    modifiers: normalized.view.modifiers.map((modifier) => {
      const matches = byLine.get(key(modifier.group, modifier.sourceTags, modifier.text))
      if (matches?.length !== 1) return modifier
      const [official] = matches
      const tradeStatIds = official.tradeResolutions[0].candidateStatIds
      const [tradeValue] = official.currentValues
      return {
        ...modifier,
        affixKind: official.affixKind,
        tier: official.tier,
        tradeStatIds,
        ...(tradeValue != null ? { tradeValue, tradeValueNegated: official.tradeResolutions[0].valueTransform === 'negate' } : {}),
        ...(official.original.locale === 'zh-CN' && official.englishLine.split(/\r?\n/).length === 1
          ? { localized: { 'zh-CN': official.original.displayText } } : {}),
      }
    }),
  }
  normalized.item.modifierSnapshots = structuredClone(normalized.view.modifiers)
}
