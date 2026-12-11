import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { MarketRealm } from '../../src/types/market.js'
import type { CurrencyMarketLeague, CurrencyMarketSnapshot, CurrencyMarketState } from '../../src/types/currencyMarket.js'
import { NoCurrencyMarketQuotesError, normalizeNinjaGemQuotes, normalizePoecurrencySummary, normalizePoe2ScoutSnapshot, selectCurrentSoftcoreLeague } from '../../src/engine/currencyMarketAdapters.js'
import { desktopText, type UiLanguage } from '../uiLocale.js'

const FRESH_MS = 10 * 60_000
const MAX_STALE_MS = 24 * 60 * 60_000
const MAX_RESPONSE_BYTES = 8_000_000
const REQUEST_TIMEOUT_MS = 30_000
const SNAPSHOT_TIMEOUT_MS = 45_000
const REQUEST_ATTEMPTS = 2
const RETRY_DELAY_MS = 400
const DIRECTORY_TTL_MS = 10 * 60_000
const CN_DIRECTORY = 'https://poecurrency.top/api/season_list?version=poe2'
const SCOUT_DIRECTORY = 'https://api.poe2scout.com/poe2/Leagues'
const NINJA_GEM_QUOTES = 'https://poe.ninja/poe2/api/economy/exchange/current/overview'

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

class CurrencyMarketHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'CurrencyMarketHttpError'
  }
}

function isRetryableRequestError(error: unknown): boolean {
  if (error instanceof CurrencyMarketHttpError) return error.status >= 500 || error.status === 429
  return error instanceof TypeError || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isLeagueId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 128 && !/[\x00-\x1f]/.test(value)
}

function isScoutShortName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{1,40}$/i.test(value)
}

interface ScoutLeague extends Record<string, unknown> {
  Value: string
  ShortName: string
}

function isScoutLeague(value: unknown): value is ScoutLeague {
  if (value === null || typeof value !== 'object') return false
  const league = value as Record<string, unknown>
  return isLeagueId(league.Value) && isScoutShortName(league.ShortName)
}

function uniqueLeagues<T>(entries: unknown[], validate: (entry: unknown) => entry is T, id: (entry: T) => string): T[] {
  const valid = entries.filter(validate)
  const byId = new Map<string, T | undefined>()
  for (const entry of valid) {
    const key = id(entry).toLowerCase()
    byId.set(key, byId.has(key) ? undefined : entry)
  }
  return valid.filter((entry) => byId.get(id(entry).toLowerCase()) === entry)
}

function isSnapshot(value: unknown, realm: MarketRealm): value is CurrencyMarketSnapshot {
  if (!value || typeof value !== 'object') return false
  const snapshot = value as Partial<CurrencyMarketSnapshot>
  return snapshot.schemaVersion === 1 && snapshot.realm === realm
    && (snapshot.source === 'poecurrency' || snapshot.source === 'poe2scout')
    && typeof snapshot.fetchedAt === 'string' && Array.isArray(snapshot.items)
}

function errorMessage(error: unknown, language: UiLanguage): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return desktopText(language, 'Currency market request timed out', '行情服务请求超时', '行情服務請求逾時', '통화 시세 요청 시간 초과')
    return error.message
  }
  return String(error)
}

export class CurrencyMarketService {
  private readonly memory = new Map<string, CurrencyMarketSnapshot>()
  private readonly pending = new Map<string, Promise<CurrencyMarketSnapshot>>()
  private readonly refreshErrors = new Map<string, string>()
  private readonly directoryCache = new Map<MarketRealm, { fetchedAt: number; entries: unknown[] }>()
  private readonly directoryPending = new Map<MarketRealm, Promise<unknown[]>>()

  constructor(
    private readonly cacheDirectory: string,
    private readonly fetcher: Fetcher,
    private readonly onChanged?: (state: CurrencyMarketState) => void,
    private readonly getLanguage: () => UiLanguage = () => 'en',
  ) {}

  async listLeagues(realm: MarketRealm): Promise<CurrencyMarketLeague[]> {
    const directory = await this.fetchDirectory(realm)
    if (realm === 'cn') return uniqueLeagues(directory, isLeagueId, (season) => season).map((id) => id === directory[0] ? { id, isDefault: true } : { id })
    const leagues = uniqueLeagues(directory, isScoutLeague, (league) => league.Value)
    const defaultScout = selectCurrentSoftcoreLeague(leagues, false)
    return leagues.map(({ Value: id, ShortName }) => id === defaultScout?.Value && ShortName === defaultScout?.ShortName ? { id, isDefault: true } : { id })
  }

  private key(realm: MarketRealm, leagueId?: string): string {
    return leagueId ? `${realm}.${createHash('sha256').update(leagueId).digest('hex')}` : realm
  }

  // Manual filter actions reference the market snapshot already displayed by the renderer.
  peek(realm: MarketRealm, leagueId: string): CurrencyMarketState | undefined {
    const key = this.key(realm, leagueId)
    const snapshot = this.getCached(key, realm, leagueId)
    if (!snapshot) return undefined
    const error = this.refreshErrors.get(key)
    return { snapshot: structuredClone(snapshot), cacheStatus: this.isFresh(snapshot) ? 'fresh' : 'stale', ...(error ? { error } : {}) }
  }

  async get(realm: MarketRealm, forceRefresh = false, leagueId?: string): Promise<CurrencyMarketState> {
    const key = this.key(realm, leagueId)
    const cached = this.getCached(key, realm, leagueId)
    if (!forceRefresh && cached && this.isFresh(cached)) {
      const error = this.refreshErrors.get(key)
      if (error) {
        void this.refresh(key, realm, leagueId).catch((cause: unknown) => {
          this.onChanged?.({
            snapshot: structuredClone(cached),
            cacheStatus: 'fresh',
            error: errorMessage(cause, this.getLanguage()),
          })
        })
      }
      return { snapshot: structuredClone(cached), cacheStatus: 'fresh', ...(error ? { error } : {}) }
    }
    if (!forceRefresh && cached) {
      void this.refresh(key, realm, leagueId).catch((error) => {
        this.onChanged?.({ snapshot: structuredClone(cached), cacheStatus: 'stale', error: errorMessage(error, this.getLanguage()) })
      })
      return { snapshot: structuredClone(cached), cacheStatus: 'stale', error: this.refreshErrors.get(key) }
    }
    try {
      const snapshot = await this.refresh(key, realm, leagueId)
      return { snapshot: structuredClone(snapshot), cacheStatus: 'fresh' }
    } catch (error) {
      if (cached) {
        const state = {
          snapshot: structuredClone(cached),
          cacheStatus: this.isFresh(cached) ? 'fresh' : 'stale',
          error: errorMessage(error, this.getLanguage()),
        } satisfies CurrencyMarketState
        this.onChanged?.(state)
        return state
      }
      throw error
    }
  }

  private refresh(key: string, realm: MarketRealm, leagueId?: string): Promise<CurrencyMarketSnapshot> {
    const existing = this.pending.get(key)
    if (existing) return existing
    const request = this.fetchRealm(realm, leagueId).catch((error) => {
      if (leagueId && error instanceof NoCurrencyMarketQuotesError) throw this.unavailableLeague()
      throw error
    }).then((snapshot) => {
      snapshot.leagueId = leagueId
      this.save(key, snapshot)
      this.memory.set(key, snapshot)
      this.refreshErrors.delete(key)
      this.onChanged?.({ snapshot: structuredClone(snapshot), cacheStatus: 'fresh' })
      return snapshot
    }).catch((error: unknown) => {
      this.refreshErrors.set(key, errorMessage(error, this.getLanguage()))
      throw error
    }).finally(() => this.pending.delete(key))
    this.pending.set(key, request)
    return request
  }

  private unavailableLeague(): Error {
    return new Error(desktopText(this.getLanguage(), 'No verifiable quotes for this league', '此赛季暂无可验证报价', '此賽季暫無可驗證報價', '이 리그에서 확인 가능한 시세가 없습니다'))
  }

  private async fetchDirectory(realm: MarketRealm, bypassCache = false): Promise<unknown[]> {
    if (!bypassCache) {
      const cached = this.directoryCache.get(realm)
      if (cached && Date.now() - cached.fetchedAt < DIRECTORY_TTL_MS) return cached.entries
      const pending = this.directoryPending.get(realm)
      if (pending) return pending
    }
    let request: Promise<unknown[]>
    request = this.getJson(realm === 'cn' ? CN_DIRECTORY : SCOUT_DIRECTORY).then((directory) => {
      if (!Array.isArray(directory)) {
        throw new Error(desktopText(this.getLanguage(), 'Currency market returned an invalid league list', '报价源返回了无效的赛季列表', '報價來源傳回無效的賽季清單', '시세 제공처가 잘못된 리그 목록을 반환했습니다'))
      }
      this.directoryCache.set(realm, { fetchedAt: Date.now(), entries: directory })
      return directory
    }).finally(() => {
      if (this.directoryPending.get(realm) === request) this.directoryPending.delete(realm)
    })
    if (!bypassCache) this.directoryPending.set(realm, request)
    return request
  }

  private async fetchRealm(realm: MarketRealm, leagueId?: string): Promise<CurrencyMarketSnapshot> {
    const fetchedAt = new Date().toISOString()
    if (realm === 'cn') {
      const base = 'https://poecurrency.top/api/summary?version=2'
      if (!leagueId) return normalizePoecurrencySummary(await this.getJson(base), fetchedAt)
      const seasons = await this.fetchDirectory(realm, true)
      const season = uniqueLeagues(seasons, isLeagueId, (value) => value).find((value) => value.toLowerCase() === leagueId.toLowerCase())
      if (!season) throw this.unavailableLeague()
      const current = seasons[0] === season
      // poecurrency.top serves the current season only when the season parameter is omitted.
      const payload = await this.getJson(current ? base : `${base}&season=${encodeURIComponent(season)}`)
      const confirmed = await this.fetchDirectory(realm, true)
      if (!uniqueLeagues(confirmed, isLeagueId, (value) => value).includes(season) || (confirmed[0] === season) !== current) throw this.unavailableLeague()
      const snapshot = normalizePoecurrencySummary(payload, fetchedAt)
      if (!snapshot.items.some(({ priceExalted }) => typeof priceExalted === 'number' && Number.isFinite(priceExalted) && priceExalted > 0)) throw this.unavailableLeague()
      return { ...snapshot, sourceLeague: season }
    }
    const leagues = await this.fetchDirectory(realm)
    const current = leagueId
      ? uniqueLeagues(leagues, isScoutLeague, (league) => league.Value).find((league) => league.Value.toLowerCase() === leagueId.toLowerCase())
      : selectCurrentSoftcoreLeague(leagues)
    if (!current) throw this.unavailableLeague()
    const shortName = current.ShortName
    if (!isScoutShortName(shortName)) throw new Error(desktopText(this.getLanguage(), 'poe2scout returned an invalid league identifier', 'poe2scout 返回了无效的赛季标识', 'poe2scout 傳回無效的賽季識別碼', 'poe2scout가 잘못된 리그 식별자를 반환했습니다'))
    const base = `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(shortName)}`
    const [references, pairs] = await Promise.all([
      this.getJson(`${base}/ReferenceCurrencies`),
      this.getJson(`${base}/SnapshotPairs`),
    ])
    const snapshot = normalizePoe2ScoutSnapshot(leagues, references, pairs, fetchedAt, current)
    const leagueName = typeof current.Value === 'string' ? current.Value : ''
    const gemQuotes = await this.fetchNinjaGemQuotes(leagueName, snapshot.divineInExalted, fetchedAt)
    return gemQuotes ? { ...snapshot, gemQuotes } : snapshot
  }

  // Uncut gem quotes are an optional enhancement: never fail the whole market
  // refresh when poe.ninja is unreachable or does not know the league name.
  private async fetchNinjaGemQuotes(league: string, divineInExalted: number | undefined, fetchedAt: string) {
    const candidates = [...new Set([league, league.replace(/\s+/g, '')].filter(Boolean))]
    for (const candidate of candidates) {
      try {
        const payload = await this.getJson(`${NINJA_GEM_QUOTES}?league=${encodeURIComponent(candidate)}&type=UncutGems`)
        const quotes = normalizeNinjaGemQuotes(payload, divineInExalted, fetchedAt)
        if (quotes) return { ...quotes, leagueId: candidate }
      } catch {
        // Try the next league-name form.
      }
    }
    return undefined
  }

  private async getJson(url: string): Promise<unknown> {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || !['poecurrency.top', 'api.poe2scout.com', 'poe.ninja'].includes(parsed.hostname)) {
      throw new Error(desktopText(this.getLanguage(), 'Currency market host is not allowed', '不允许访问该通货行情主机', '不允許存取該通貨行情主機', '허용되지 않은 통화 시세 호스트입니다'))
    }
    const timeout = parsed.pathname.endsWith('/SnapshotPairs') ? SNAPSHOT_TIMEOUT_MS : REQUEST_TIMEOUT_MS
    for (let attempt = 1; attempt <= REQUEST_ATTEMPTS; attempt += 1) {
      try {
        return await this.getJsonOnce(url, timeout)
      } catch (error) {
        if (attempt >= REQUEST_ATTEMPTS || !isRetryableRequestError(error)) throw error
        await wait(RETRY_DELAY_MS)
      }
    }
    throw new Error(desktopText(this.getLanguage(), 'Currency market request failed', '行情服务请求失败', '行情服務請求失敗', '통화 시세 요청 실패'))
  }

  private async getJsonOnce(url: string, timeout: number): Promise<unknown> {
    const response = await this.fetcher(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeout),
    })
    if (!response.ok) throw new CurrencyMarketHttpError(response.status, `${desktopText(this.getLanguage(), 'Currency market service returned HTTP', '行情服务返回 HTTP', '行情服務傳回 HTTP', '통화 시세 서비스 HTTP 응답')} ${response.status}`)
    const contentLength = Number(response.headers.get('content-length') || 0)
    if (contentLength > MAX_RESPONSE_BYTES) throw new Error(desktopText(this.getLanguage(), 'Currency market response is too large', '行情服务响应过大', '行情服務回應過大', '통화 시세 응답이 너무 큽니다'))
    const body = await response.text()
    if (body.length > MAX_RESPONSE_BYTES) throw new Error(desktopText(this.getLanguage(), 'Currency market response is too large', '行情服务响应过大', '行情服務回應過大', '통화 시세 응답이 너무 큽니다'))
    try { return JSON.parse(body) as unknown } catch { throw new Error(desktopText(this.getLanguage(), 'Currency market service returned invalid data', '行情服务返回了无效数据', '行情服務傳回無效數據', '통화 시세 서비스가 잘못된 데이터를 반환했습니다')) }
  }

  private getCached(key: string, realm: MarketRealm, leagueId?: string): CurrencyMarketSnapshot | undefined {
    const memory = this.memory.get(key)
    if (memory && this.age(memory) <= MAX_STALE_MS) return memory
    const filePath = this.filePath(key)
    if (!existsSync(filePath)) return undefined
    try {
      const raw = readFileSync(filePath, 'utf8')
      if (raw.length > MAX_RESPONSE_BYTES) return undefined
      const parsed = JSON.parse(raw) as unknown
      if (!isSnapshot(parsed, realm) || parsed.leagueId !== leagueId || this.age(parsed) > MAX_STALE_MS) return undefined
      this.memory.set(key, parsed)
      return parsed
    } catch {
      return undefined
    }
  }

  private save(key: string, snapshot: CurrencyMarketSnapshot): void {
    mkdirSync(this.cacheDirectory, { recursive: true })
    const filePath = this.filePath(key)
    const temporaryPath = `${filePath}.tmp`
    writeFileSync(temporaryPath, JSON.stringify(snapshot), { encoding: 'utf8', mode: 0o600, flush: true })
    renameSync(temporaryPath, filePath)
  }

  private filePath(key: string): string {
    return path.join(this.cacheDirectory, `${key}.v1.json`)
  }

  private age(snapshot: CurrencyMarketSnapshot): number {
    const timestamp = Date.parse(snapshot.fetchedAt)
    return Number.isFinite(timestamp) ? Math.max(0, Date.now() - timestamp) : Number.POSITIVE_INFINITY
  }

  private isFresh(snapshot: CurrencyMarketSnapshot): boolean {
    return this.age(snapshot) < FRESH_MS && Date.now() < Date.parse(snapshot.expiresAt)
  }
}
