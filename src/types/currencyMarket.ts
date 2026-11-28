import type { MarketRealm } from './market.js'

export type CurrencyMarketSource = 'poecurrency' | 'poe2scout'
export type CurrencyMarketQuality = 'good' | 'thin' | 'anomalous' | 'missing'
export type CurrencyQuoteUnit = 'exalted' | 'divine'
export type CurrencyMarketCacheStatus = 'fresh' | 'stale'

export interface CurrencyMarketLeague {
  id: string
  isDefault?: boolean
}

export interface PoecurrencyDetails {
  kind: 'poecurrency'
  latestBuy?: number
  latestSell?: number
  averageBuy?: number
  averageSell?: number
  average12hBuy?: number
  average12hSell?: number
  average24hBuy?: number
  average24hSell?: number
  previousBuy?: number
  previousBuyAt?: string
  buyChangePercent?: number
  sellChangePercent?: number
  anomalyCount?: number
  errorInfo?: string
}

export interface Poe2ScoutDetails {
  kind: 'poe2scout'
  pairLabel: string
  valueTraded?: number
  volumeTraded?: number
  stockValue?: number
  highestStock?: number
}

export interface CurrencyMarketItem {
  id: string
  name: string
  englishName?: string
  iconUrl?: string
  categoryId: string
  categoryLabel: string
  priceExalted?: number
  priceDivine?: number
  originalQuote?: { value: number; unit: string; label: string }
  quality: CurrencyMarketQuality
  qualityReason?: string
  updatedAt?: string
  sourceDetails: PoecurrencyDetails | Poe2ScoutDetails
}

export interface CurrencyGemQuote {
  id: string
  name: string
  priceExalted: number
  /** 折算前的原始单价与单位，来自报价源本身。 */
  amount: number
  currency: 'divine' | 'exalted'
}

export interface CurrencyGemQuotes {
  source: 'poeninja'
  sourceLabel: string
  fetchedAt: string
  leagueId?: string
  items: CurrencyGemQuote[]
}

export interface CurrencyMarketSnapshot {
  schemaVersion: 1
  realm: MarketRealm
  source: CurrencyMarketSource
  sourceLabel: string
  sourceLeague?: string
  leagueId?: string
  fetchedAt: string
  sourceUpdatedAt?: string
  expiresAt: string
  divineInExalted?: number
  /** 逐级未切割宝石报价（国际服 poe.ninja UncutGems），按当前行情神圣石汇率折算为崇高石。 */
  gemQuotes?: CurrencyGemQuotes
  items: CurrencyMarketItem[]
}

export interface CurrencyMarketState {
  snapshot: CurrencyMarketSnapshot
  cacheStatus: CurrencyMarketCacheStatus
  error?: string
}
