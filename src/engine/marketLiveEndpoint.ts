import type { MarketRealm, MarketSearchReference } from '../types/market.js'

export function marketLiveEndpoint(realm: MarketRealm): string {
  const host = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
  return `wss://${host}/api/trade2/live/poe2`
}

export function marketLiveUrl(search: Pick<MarketSearchReference, 'realm' | 'leagueId' | 'searchCode'>): string {
  return `${marketLiveEndpoint(search.realm)}/${encodeURIComponent(search.leagueId)}/${encodeURIComponent(search.searchCode)}`
}
