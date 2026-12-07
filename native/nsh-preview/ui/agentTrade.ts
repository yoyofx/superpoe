import { summarizeListingPrices } from '@/agent/core/tradeResults'
import type { MarketRealm } from '@/types/market'

export interface PriceListingDetail {
  name: string
  baseType?: string
  rarity?: 'normal' | 'magic' | 'rare' | 'unique'
  itemLevel?: number
  socketCount?: number
  indexedAt?: string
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
  total: number
  affixCount: number
  listingBatch?: number
  listings: Array<{ id: string; currency: string; amount: number; detail?: PriceListingDetail }>
}

export function tradeEvidence(result: VerifiedPriceResult) {
  return { realm: result.realm, league: result.league, item: result.base, total: result.total,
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
