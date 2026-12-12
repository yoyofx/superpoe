import { host } from 'nsh'
import { normalizeNinjaGemQuotes, normalizePoecurrencySummary, normalizePoe2ScoutSnapshot } from '@/engine/currencyMarketAdapters'
import type { CurrencyMarketSnapshot } from '@/types/currencyMarket'
import type { MarketRealm } from '@/types/market'

export interface QuoteCandidate { id: string; realm: MarketRealm; league: string; lastQuote: number; lastApplied: number; revision: number }
interface PlanQuoteSelection { index: number; revision: number; realm: MarketRealm; league: string }
export interface FilterCurrencySnapshot extends CurrencyMarketSnapshot { gemQuotesUnavailable?: true }
export class FilterRefreshInterrupted extends Error {}

function isLeague(value: unknown): value is string {
  return typeof value === 'string' && !!value && value === value.trim() && value.length <= 128 && !/[\x00-\x1f]/.test(value)
}

function isScoutLeague(value: unknown): value is { Value: string; ShortName: string } {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return isLeague(item.Value) && typeof item.ShortName === 'string' && /^[a-z\d-]{1,40}$/i.test(item.ShortName)
}

function uniqueMatch<T>(list: unknown, league: string, valid: (entry: unknown) => entry is T, name: (entry: T) => string) {
  if (!Array.isArray(list)) throw new Error('Invalid currency league directory.')
  const matches = list.filter(valid).filter(entry => name(entry).toLowerCase() === league.toLowerCase())
  if (matches.length !== 1) throw new Error('No verifiable quotes for this league.')
  return matches[0]
}

export async function fetchFilterQuote(target: QuoteCandidate | PlanQuoteSelection, active = () => true): Promise<FilterCurrencySnapshot> {
  const { realm, league, revision } = target
  const command = 'id' in target ? 'liveFilter.requestQuote' : 'liveFilter.requestPlanQuote'
  const scope = 'id' in target ? { id: target.id, revision } : { index: target.index, realm, league, revision }
  async function read(route: string, selection?: string) {
    if (!active()) throw new FilterRefreshInterrupted()
    const reply = await host.call<{ payload: unknown } | null>(command, { ...scope, route, selection }, { timeout: 0 })
    if (!reply || !active()) throw new FilterRefreshInterrupted()
    return reply.payload
  }
  const fetchedAt = new Date().toISOString()
  const directory = await read('directory')
  if (realm === 'cn') {
    const season = uniqueMatch(directory, league, isLeague, value => value)
    const current = Array.isArray(directory) && directory[0] === season
    const payload = await read('summary', current ? undefined : season)
    const confirmed = await read('directory')
    if (uniqueMatch(confirmed, league, isLeague, value => value) !== season || (Array.isArray(confirmed) && confirmed[0] === season) !== current) {
      throw new Error('The China quote season changed during the request.')
    }
    const snapshot = normalizePoecurrencySummary(payload, fetchedAt)
    if (!snapshot.items.some(item => item.quality === 'good')) throw new Error('No verifiable quotes for this league.')
    return { ...snapshot, leagueId: league, sourceLeague: season }
  }

  const selected = uniqueMatch(directory, league, isScoutLeague, value => value.Value)
  const [references, pairs] = await Promise.all([
    read('ReferenceCurrencies', selected.ShortName),
    read('SnapshotPairs', selected.ShortName),
  ])
  const snapshot = normalizePoe2ScoutSnapshot(directory, references, pairs, fetchedAt, selected)
  if (!snapshot.items.some(item => item.sourceDetails.kind === 'poe2scout' && item.sourceDetails.pairLabel !== 'ReferenceCurrencies')) {
    throw new Error('No verifiable trading pairs for this league.')
  }
  for (const name of new Set([selected.Value, selected.Value.replace(/\s+/g, '')])) {
    try {
      const gems = normalizeNinjaGemQuotes(await read('gems', name), snapshot.divineInExalted, fetchedAt)
      if (gems) return { ...snapshot, leagueId: league, gemQuotes: { ...gems, leagueId: name } }
    } catch (error) {
      if (error instanceof FilterRefreshInterrupted) throw error
      // Try the provider's alternate league name.
    }
  }
  return { ...snapshot, leagueId: league, gemQuotesUnavailable: true }
}

export async function refreshPlanFilterQuote(scope: PlanQuoteSelection, active: () => boolean) {
  const quote = await fetchFilterQuote(scope, active)
  if (!active()) throw new FilterRefreshInterrupted()
  await host.call('liveFilter.savePlanQuote', { ...scope, quote })
}
