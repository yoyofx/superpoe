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

export function listingSeller(t: (en: string, cn: string, tw: string, ko: string) => string, detail?: Pick<PriceListingDetail, 'seller' | 'online' | 'sellerStatus'>) {
  const name = detail?.seller?.trim() || t('Unknown seller', '未知卖家', '未知賣家', '알 수 없는 판매자')
  const sellerStatus = detail?.sellerStatus ?? (detail?.online === true ? 'online' : detail?.online === false ? 'offline' : undefined)
  const status = sellerStatus === 'afk' ? t('Away', '暂离', '暫離', '자리 비움')
    : sellerStatus === 'online' ? t('Online', '在线', '線上', '온라인')
      : sellerStatus === 'offline' ? t('Offline', '离线', '離線', '오프라인') : ''
  return t('Seller: ', '卖家：', '賣家：', '판매자: ') + name + (status ? ' · ' + status : '')
}

export function listingTime(t: (en: string, cn: string, tw: string, ko: string) => string, indexedAt?: string, now = Date.now()) {
  if (!indexedAt) return t('Unknown time', '时间未知', '時間未知', '시간 알 수 없음')
  const elapsed = now - Date.parse(indexedAt)
  if (!Number.isFinite(elapsed)) return indexedAt
  const minutes = Math.max(0, Math.floor(elapsed / 60_000))
  if (minutes < 1) return t('Just now', '刚刚', '剛剛', '방금')
  if (minutes < 60) return t(`${minutes}m ago`, `${minutes} 分钟前`, `${minutes} 分鐘前`, `${minutes}분 전`)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t(`${hours}h ago`, `${hours} 小时前`, `${hours} 小時前`, `${hours}시간 전`)
  const days = Math.floor(hours / 24)
  return t(`${days}d ago`, `${days} 天前`, `${days} 天前`, `${days}일 전`)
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
