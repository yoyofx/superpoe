import type { Translate } from '@/i18n/desktop'
import { summarizeListingPrices } from '@/agent/core/tradeResults'
import type { MarketRealm } from '@/types/market'

type PriceRarity = 'normal' | 'magic' | 'rare' | 'unique' | 'uniquefoil'

export interface PriceListingDetail {
  name: string
  baseType?: string
  rarity?: PriceRarity
  itemLevel?: number
  socketCount?: number
  indexedAt?: string
  seller?: string
  online?: boolean
  sellerStatus?: 'online' | 'afk' | 'offline'
  corrupted?: boolean
  identified?: boolean
  properties: string[]
  requirements: string[]
  modifiers: Array<{
    kind: 'implicit' | 'enchant' | 'rune' | 'fractured' | 'explicit' | 'crafted' | 'desecrated' | 'mutated'
    lines: string[]
  }>
}

export interface VerifiedPriceResult {
  realm: MarketRealm
  league: string
  base: string
  name?: string
  rarity?: PriceRarity
  total: number
  affixCount: number
  listingBatch?: number
  page?: number
  pageCount?: number
  category?: string
  listings: Array<{ id: string; currency: string; amount: number; hideoutAvailable?: boolean; detail?: PriceListingDetail }>
}

export function priceItemLabel(result: VerifiedPriceResult): string {
  if (result.category) return result.category
  return result.name ? `${result.name} · ${result.base}` : result.base
}

export function listingSeller(t: Translate, detail?: Pick<PriceListingDetail, 'seller' | 'online' | 'sellerStatus'>) {
  const name = detail?.seller?.trim() || t('common.unknownSeller')
  const sellerStatus = detail?.sellerStatus ?? (detail?.online === true ? 'online' : detail?.online === false ? 'offline' : undefined)
  const status = sellerStatus === 'afk' ? t('agent.away')
    : sellerStatus === 'online' ? t('agent.online')
      : sellerStatus === 'offline' ? t('agent.offline') : ''
  return t('agent.sellerLabel') + name + (status ? ' · ' + status : '')
}

export function listingTime(t: Translate, indexedAt?: string, now = Date.now()) {
  if (!indexedAt) return t('common.unknownTime')
  const elapsed = now - Date.parse(indexedAt)
  if (!Number.isFinite(elapsed)) return indexedAt
  const minutes = Math.max(0, Math.floor(elapsed / 60_000))
  if (minutes < 1) return t('common.justNow')
  if (minutes < 60) return t('common.minutesAgo', { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('common.hoursAgo', { hours })
  const days = Math.floor(hours / 24)
  return t('common.daysAgo', { days })
}

export function priceResultForAgent(result: VerifiedPriceResult): VerifiedPriceResult {
  return {
    realm: result.realm, league: result.league, base: result.base, name: result.name,
    rarity: result.rarity, total: result.total, affixCount: result.affixCount, category: result.category,
    listings: result.listings.map(({ id, currency, amount }) => ({ id, currency, amount })),
  }
}

export function tradeEvidence(result: VerifiedPriceResult) {
  return { realm: result.realm, league: result.league, item: priceItemLabel(result), total: result.total,
    fetched: result.listings.length, affixCount: result.affixCount, fetchedAt: new Date().toISOString(),
    prices: summarizeListingPrices(result.listings) }
}

export type TradeEvidence = ReturnType<typeof tradeEvidence>

export function currentTradeQuote(quote: TradeEvidence | undefined, realm: MarketRealm) {
  return quote?.realm === realm ? quote : undefined
}

export function matchesPriceDraft(result: VerifiedPriceResult, realm: MarketRealm, draftRealm: MarketRealm, league: string) {
  return result.realm === realm && result.realm === draftRealm && result.league === league.trim()
}

export function tradeHistoryMatches(turn: { tradeScope?: string }, scope: string | undefined) {
  return !turn.tradeScope || turn.tradeScope === scope
}
