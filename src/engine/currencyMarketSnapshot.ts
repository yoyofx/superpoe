import type { CurrencyMarketSnapshot } from '../types/currencyMarket.js'
import type { MarketRealm } from '../types/market.js'

export function isCurrencyMarketSnapshot(value: unknown, realm: MarketRealm): value is CurrencyMarketSnapshot {
  if (!value || typeof value !== 'object') return false
  const snapshot = value as Partial<CurrencyMarketSnapshot>
  return snapshot.schemaVersion === 1 && snapshot.realm === realm
    && (snapshot.source === 'poecurrency' || snapshot.source === 'poe2scout')
    && typeof snapshot.fetchedAt === 'string' && Array.isArray(snapshot.items)
}

export function currencyMarketSnapshotFreshUntil(snapshot: CurrencyMarketSnapshot): number {
  return Math.min(Date.parse(snapshot.fetchedAt) + 10 * 60_000, Date.parse(snapshot.expiresAt))
}

export function isFreshCurrencyMarketSnapshot(snapshot: CurrencyMarketSnapshot, now = Date.now()): boolean {
  return now < currencyMarketSnapshotFreshUntil(snapshot)
}
