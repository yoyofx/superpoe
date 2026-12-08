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
interface ScheduledCandidate extends QuoteCandidate { cachedQuote: number | null; appliedQuote: number }
interface RefreshScan { candidates: ScheduledCandidate[]; pullInterval: number | null; interval: number; quoteReuseMs: number }
interface QuoteFailure { message: string; count: number; failedAt: number }

function quoteGroups(candidates: ScheduledCandidate[]) {
  const groups = new Map<string, ScheduledCandidate[]>()
  for (const candidate of candidates) {
    // A pause/resume starts a new revision without the previous provider backoff.
    const key = JSON.stringify([candidate.league, candidate.revision])
    const group = groups.get(key)
    if (group) group.push(candidate)
    else groups.set(key, [candidate])
  }
  return groups
}

function pullSchedule(group: ScheduledCandidate[], scan: RefreshScan, timing: RefreshTiming, previousFailure?: QuoteFailure) {
  const latest = Math.max(...group.map(candidate => candidate.lastQuote))
  const firstApplied = Math.min(...group.map(candidate => candidate.lastApplied))
  const failure = previousFailure && latest <= previousFailure.failedAt ? previousFailure : undefined
  const pullAt = scan.pullInterval === null ? null : Math.max(latest + scan.pullInterval, firstApplied + scan.interval)
  const retryAt = failure ? failure.failedAt + (timing.retries[failure.count - 1] ?? scan.interval) : 0
  return { pullAt, retryAt, failure }
}

export function createLiveFilterRefresh() {
  const settings = signal<FilterRefreshSettings | null>(null)
  const settingsError = signal('')
  const timing = signal<RefreshTiming | null>(null)
  const quoteRevision = signal(0)
  const quotesChanged = () => quoteRevision.set(quoteRevision() + 1)
  let closed = false
  let pendingSettings = Promise.resolve()
  let catalog: Awaited<ReturnType<typeof readFilterCatalog>> | undefined
  cleanup(() => { closed = true })

  function realmScan(realm: MarketRealm) {
    const status = signal<Record<string, FilterRefreshStatus>>({})
    const idle = new Set<string>()
    const refreshing = signal<ReadonlySet<string>>(idle)
    const scanState = signal<FilterScanState | null>(null)
    const enabled = computed(() => settings()?.paused[realm] === false)
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    const failures = new Map<string, QuoteFailure>()
    function clearNextScan() {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    }
    cleanup(clearNextScan)

    async function readRefreshSchedule(installedIds: ReadonlySet<string>) {
      const schedule = timing()
      const deadlines = new Map<string, number>()
      if (!schedule) return deadlines
      const scan = await host.call<RefreshScan>('liveFilter.refreshCandidates', { realm, statusOnly: true })
      const now = Date.now()
      for (const [key, group] of quoteGroups(scan.candidates)) {
        const { pullAt, retryAt } = pullSchedule(group, scan, schedule, failures.get(key))
        for (const candidate of group) {
          if (!installedIds.has(candidate.id)) continue
          const applicationAt = candidate.lastApplied + scan.interval
          let nextAt = pullAt === null ? Infinity : Math.max(applicationAt, pullAt, retryAt)

          // An unapplied cached quote can be used ahead of the next provider pull.
          const cachedAt = candidate.cachedQuote
          if (cachedAt !== null && cachedAt > candidate.appliedQuote) {
            let cacheApplicationAt = Math.max(applicationAt, cachedAt)
            if (pullAt !== null && Math.max(now, cacheApplicationAt) >= pullAt) {
              cacheApplicationAt = Math.max(cacheApplicationAt, retryAt)
            }
            if (Math.max(now, cacheApplicationAt) < cachedAt + scan.quoteReuseMs) nextAt = Math.min(nextAt, cacheApplicationAt)
          }
          if (Number.isFinite(nextAt)) deadlines.set(candidate.id, nextAt)
        }
      }
      return deadlines
    }

    async function scan(schedule: RefreshTiming) {
      if (closed || !enabled()) return
      running = true
      scanState.set({ nextAt: null })
      try {
        const snapshot = await host.call<RefreshScan>('liveFilter.refreshCandidates', { realm })
        const groups = quoteGroups(snapshot.candidates)
        for (const key of failures.keys()) if (!groups.has(key)) failures.delete(key)
        const previous = status()
        const next: Record<string, FilterRefreshStatus> = {}
        for (const [key, group] of groups) {
          if (closed || !enabled()) return
          const { pullAt, retryAt, failure } = pullSchedule(group, snapshot, schedule, failures.get(key))
          const now = Date.now()
          const due = pullAt !== null && now >= pullAt
          if (!failure) failures.delete(key)
          if (due && now >= retryAt) {
            refreshing.set(new Set(group.filter(candidate => now >= candidate.lastApplied + snapshot.interval).map(candidate => candidate.id)))
            try {
              const { id, revision } = group[0]
              const quote = await fetchFilterQuote(group[0])
              if (closed || !enabled()) return
              await host.call('liveFilter.saveQuote', { id, revision, quote })
              if (!closed) quotesChanged()
              failures.delete(key)
            } catch (error) {
              if (error instanceof FilterRefreshInterrupted) break
              const message = error instanceof Error ? error.message : String(error)
              const count = (failure?.count ?? 0) + 1
              failures.set(key, { message, count, failedAt: Date.now() })
              for (const { id } of group) next[id] = { error: message }
              continue
            } finally {
              refreshing.set(idle)
            }
          } else if (due && failure) {
            for (const { id } of group) next[id] = { error: failure.message }
            continue
          }
          for (const candidate of group) {
            if (closed || !enabled()) return
            const result = await applyQuote(candidate, previous[candidate.id], () => refreshing.set(new Set([candidate.id])))
            refreshing.set(idle)
            if (result) next[candidate.id] = result
          }
        }
        if (!closed) status.set(next)
      } catch (error) {
        console.warn(`Could not scan installed filters for ${realm}`, error)
      } finally {
        running = false
        refreshing.set(idle)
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
        refreshing.set(idle)
        scanState.set(null)
      } else if (running) {
        scanState.set({ nextAt: null })
      } else if (timer === undefined) {
        void scan(schedule)
      }
    })
    return { status, refreshing, scanState, readRefreshSchedule }
  }

  async function applyQuote({ id, revision }: QuoteCandidate, previous: FilterRefreshStatus | undefined, onApply: () => void): Promise<FilterRefreshStatus | undefined> {
    try {
      const source = await host.call<RefreshInput | null>('liveFilter.refreshInputs', { id, revision })
      if (!source) return previous && 'updatedAt' in previous ? previous : undefined
      onApply()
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
    settings, settingsError, quoteRevision, quotesChanged,
    status: computed(() => ({ ...cn.status(), ...global.status() })),
    refreshing: computed(() => new Set([...cn.refreshing(), ...global.refreshing()])),
    scanState: { cn: cn.scanState, global: global.scanState },
    readRefreshSchedule: (realm: MarketRealm, installedIds: ReadonlySet<string>) => (realm === 'cn' ? cn : global).readRefreshSchedule(installedIds),
    setPaused: (realm: MarketRealm, paused: boolean) => changeSettings('liveFilter.setRefreshPause', { realm, paused }),
    setInterval: (minutes: number) => changeSettings('liveFilter.setRefreshInterval', { minutes }),
  }
}
