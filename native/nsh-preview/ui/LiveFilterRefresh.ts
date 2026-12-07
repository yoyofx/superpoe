import { cleanup, computed, effect, host, signal } from 'nsh'
import { isCurrencyMarketSnapshot } from '@/engine/currencyMarketSnapshot'
import { generateLiveFilterPreview, validateLiveFilterBase } from '@/engine/filterPlanPreview'
import type { MarketRealm } from '@/types/market'
import { filterWriteBlockers, readFilterCatalog, readFilterPlan, type FilterInputs } from './liveFilterInputs'
import { fetchFilterQuote, FilterRefreshInterrupted, type FilterCurrencySnapshot, type QuoteCandidate } from './liveFilterQuotes'

interface RefreshInput { input: FilterInputs; realm: MarketRealm; league: string; quoteKey: string }
export type FilterRefreshStatus = { updatedAt: string } | { error: string }
export interface FilterRefreshSettings { intervalMinutes: number; paused: Record<MarketRealm, boolean> }
export interface FilterScanState { nextAt: number | null }
interface RefreshTiming { scan: number; retries: number[] }
interface RefreshScan { candidates: QuoteCandidate[]; pullInterval: number | null; interval: number }

export function createLiveFilterRefresh() {
  const settings = signal<FilterRefreshSettings | null>(null)
  const settingsError = signal('')
  const timing = signal<RefreshTiming | null>(null)
  let closed = false
  let pendingSettings = Promise.resolve()
  let catalog: Awaited<ReturnType<typeof readFilterCatalog>> | undefined
  cleanup(() => { closed = true })

  function realmScan(realm: MarketRealm) {
    const status = signal<Record<string, FilterRefreshStatus>>({})
    const scanState = signal<FilterScanState | null>(null)
    const enabled = computed(() => settings()?.paused[realm] === false)
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    const failures = new Map<string, { message: string; count: number; failedAt: number }>()
    function clearNextScan() {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    }
    cleanup(clearNextScan)

    async function scan(schedule: RefreshTiming) {
      if (closed || !enabled()) return
      running = true
      scanState.set({ nextAt: null })
      try {
        const { candidates, pullInterval, interval } = await host.call<RefreshScan>('liveFilter.refreshCandidates', { realm })
        const groups = new Map<string, QuoteCandidate[]>()
        for (const candidate of candidates) {
          // Retrying after a pause/resume starts with a new revision and no old provider backoff.
          const key = JSON.stringify([candidate.league, candidate.revision])
          const group = groups.get(key)
          if (group) group.push(candidate)
          else groups.set(key, [candidate])
        }
        for (const key of failures.keys()) if (!groups.has(key)) failures.delete(key)
        const previous = status()
        const next: Record<string, FilterRefreshStatus> = {}
        for (const [key, group] of groups) {
          if (closed || !enabled()) return
          const latest = Math.max(...group.map(candidate => candidate.lastQuote))
          const firstApplied = Math.min(...group.map(candidate => candidate.lastApplied))
          const now = Date.now()
          const due = pullInterval !== null && now - latest >= pullInterval && now - firstApplied >= interval
          if (latest > (failures.get(key)?.failedAt ?? now)) failures.delete(key)
          const failure = failures.get(key)
          if (due && (!failure || now - failure.failedAt >= (schedule.retries[failure.count - 1] ?? interval))) {
            try {
              const { id, revision } = group[0]
              const quote = await fetchFilterQuote(group[0])
              if (closed || !enabled()) return
              await host.call('liveFilter.saveQuote', { id, revision, quote })
              failures.delete(key)
            } catch (error) {
              if (error instanceof FilterRefreshInterrupted) break
              const message = error instanceof Error ? error.message : String(error)
              const count = (failure?.count ?? 0) + 1
              failures.set(key, { message, count, failedAt: Date.now() })
              for (const { id } of group) next[id] = { error: message }
              continue
            }
          } else if (due && failure) {
            for (const { id } of group) next[id] = { error: failure.message }
            continue
          }
          for (const candidate of group) {
            if (closed || !enabled()) return
            const result = await applyQuote(candidate, previous[candidate.id])
            if (result) next[candidate.id] = result
          }
        }
        if (!closed) status.set(next)
      } catch (error) {
        console.warn(`Could not scan installed filters for ${realm}`, error)
      } finally {
        running = false
        if (!closed && enabled()) {
          const nextAt = performance.now() + schedule.scan
          timer = setTimeout(() => {
            timer = undefined
            void scan(schedule)
          }, schedule.scan)
          scanState.set({ nextAt })
        }
      }
    }

    effect(() => {
      const schedule = timing()
      if (!enabled() || !schedule) {
        clearNextScan()
        scanState.set(null)
      } else if (running) {
        scanState.set({ nextAt: null })
      } else if (timer === undefined) {
        void scan(schedule)
      }
    })
    return { status, scanState }
  }

  async function applyQuote({ id, revision }: QuoteCandidate, previous?: FilterRefreshStatus): Promise<FilterRefreshStatus | undefined> {
    try {
      const source = await host.call<RefreshInput | null>('liveFilter.refreshInputs', { id, revision })
      if (!source) return previous && 'updatedAt' in previous ? previous : undefined
      const { input, realm, league, quoteKey } = source
      if (!isCurrencyMarketSnapshot(input.quote, realm) || input.quote.leagueId !== league) throw new Error('Invalid quote for this realm and league.')
      catalog ??= await readFilterCatalog('en')
      const plan = readFilterPlan(input, catalog)
      const quote = input.quote as FilterCurrencySnapshot
      if (quote.gemQuotesUnavailable && plan.rules.some(rule => rule.enabled && rule.price.enabled && (rule.price.min || rule.price.max)
        && (!rule.items.enabled || !rule.items.ids.length || rule.items.ids.some(id => id.startsWith('uncut-'))))) {
        throw new Error('Gem quotes could not be fetched. The installed filter was kept.')
      }
      if (!plan.standalone && input.base === null) throw new Error(input.baseError ?? 'The installed filter base is unavailable.')
      const base = !plan.standalone && input.base !== null ? validateLiveFilterBase(input.base) : undefined
      const { planPreview } = generateLiveFilterPreview(plan, catalog, base, quote)
      const blockers = filterWriteBlockers(planPreview)
      if (blockers.length) throw new Error(blockers.join(' '))
      if (closed) return
      const applied = await host.call<boolean | null>('liveFilter.commitRefresh', { id, revision, quoteKey, text: planPreview.text })
      if (applied !== null) return { updatedAt: quote.fetchedAt }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  const cn = realmScan('cn')
  const global = realmScan('global')
  void Promise.all([
    host.call<FilterRefreshSettings>('liveFilter.readRefreshSettings'),
    host.call<RefreshTiming>('liveFilter.refreshTiming'),
  ]).then(([initial, schedule]) => {
    if (closed) return
    settings.set(initial)
    timing.set(schedule)
  }).catch(error => {
    if (!closed) settingsError.set(error instanceof Error ? error.message : String(error))
  })

  function changeSettings(command: string, args: { realm: MarketRealm; paused: boolean } | { minutes: number }) {
    const saved = pendingSettings.then(async () => {
      if (closed) return
      const next = await host.call<FilterRefreshSettings>(command, args)
      if (!closed) settings.set(next)
    })
    pendingSettings = saved.catch(() => {})
    return saved
  }

  return {
    settings, settingsError,
    status: computed(() => ({ ...cn.status(), ...global.status() })),
    scanState: { cn: cn.scanState, global: global.scanState },
    setPaused: (realm: MarketRealm, paused: boolean) => changeSettings('liveFilter.setRefreshPause', { realm, paused }),
    setInterval: (minutes: number) => changeSettings('liveFilter.setRefreshInterval', { minutes }),
  }
}
