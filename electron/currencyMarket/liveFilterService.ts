import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import { TextDecoder } from 'node:util'
import { compileFilterPlan } from '../../src/engine/filterPlan.js'
import { inspectBaseline } from '../../src/engine/filterPlanBaseline.js'
import { filterPlanMarket, planNeedsPrices, validateFilterPlan } from '../../src/engine/filterPlanConfig.js'
import { defaultFilterPlan, isLegacyDefaultPlan, syncFilterPlanCatalog } from '../../src/engine/filterPlanDefaults.js'
import type { CurrencyMarketState } from '../../src/types/currencyMarket.js'
import type { FilterBaselineInspection, FilterPlan, FilterPlanItem, FilterPlanRule } from '../../src/types/filterPlan.js'
import type { LiveFilterLibraryPlan, LiveFilterOperation, LiveFilterPeekPlan, LiveFilterState, ScannedBaseFilter } from '../../src/types/liveFilter.js'
import type { MarketRealm } from '../../src/types/market.js'

const TICK_INTERVAL = 60_000
const DEFAULT_REFRESH_MINUTES = 60
// 行情级最小拉取间隔：数据源每小时才更新一次，45 分钟内已有快照时直接复用，
// 避免多个方案（或短间隔方案）在每一轮扫描里重复打接口。
const QUOTE_MIN_REFRESH_MS = 45 * 60_000
// 失败后的快速重试：前两次分别 2 / 5 分钟后重试，之后回到正常间隔。
const QUICK_RETRY_DELAYS_MINUTES = [2, 5]
const MAX_BASE_BYTES = 8 * 1024 * 1024

export function validateLiveFilterBase(text: string): string {
  if (text.includes('\0') || !/^\s*(?:Show|Hide|Minimal)(?:\s|$)/im.test(text)) throw new Error('文件没有有效的过滤器区块。')
  if (/^\s*(?:Import|CustomAlertSound(?:Optional)?)\b/im.test(text)) {
    throw new Error('此基础过滤器含 Import 或自定义音效，生成的文件无法保证相对路径有效。请选择不依赖外部文件的版本。')
  }
  return text
}

async function readBase(file: string) {
  if (path.extname(file).toLowerCase() !== '.filter') throw new Error('请选择 .filter 文件。')
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > MAX_BASE_BYTES) throw new Error('基础过滤器不是普通文件，或超过 8 MB。')
    const data = Buffer.alloc(stat.size + 1)
    let length = 0
    while (length < data.length) {
      const { bytesRead } = await handle.read(data, length, data.length - length, null)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length !== stat.size) throw new Error('基础过滤器正在修改，请重试。')
    return validateLiveFilterBase(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, length)))
  } finally { await handle.close() }
}

/** 只读文件内容，不做 Import / 自定义音效的兼容性校验，供特效检查使用。 */
async function readBaseRaw(file: string) {
  if (path.extname(file).toLowerCase() !== '.filter') throw new Error('请选择 .filter 文件。')
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > MAX_BASE_BYTES) throw new Error('基础过滤器不是普通文件，或超过 8 MB。')
    const data = Buffer.alloc(stat.size + 1)
    let length = 0
    while (length < data.length) {
      const { bytesRead } = await handle.read(data, length, data.length - length, null)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length !== stat.size) throw new Error('基础过滤器正在修改，请重试。')
    return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, length))
  } finally { await handle.close() }
}

async function atomicWrite(file: string, text: string, createOnly = false) {
  const tmp = `${file}.${randomUUID()}.tmp`
  const handle = await open(tmp, 'wx')
  try {
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally { await handle.close() }
    // link() makes first installation exclusive and atomic (including on NTFS).
    if (createOnly) await link(tmp, file)
    else await rename(tmp, file)
  } finally { await unlink(tmp).catch(() => {}) }
}

type Deps = {
  dataDir: string
  gameDir: () => string
  realm: () => MarketRealm
  catalog: (realm: MarketRealm, leagueId: string) => FilterPlanItem[]
  peekQuote: (realm: MarketRealm, leagueId: string) => CurrencyMarketState | undefined
  refreshQuote: (realm: MarketRealm, leagueId: string) => Promise<CurrencyMarketState>
  publish: (state: LiveFilterState) => void
}
type Stored = Omit<LiveFilterState, 'library' | 'plan'> & { plan: FilterPlan; fileId?: string; pendingPath?: string }
type LegacyFilterPlanRule = FilterPlanRule & { inheritFrom?: unknown }
type LegacyFilterPlan = Omit<FilterPlan, 'rules'> & { rules: LegacyFilterPlanRule[] }
type Profiles = { plans: Stored[]; selected: [string, string][] } & (
  | { version: 2; paused: boolean }
  | { version: 3; pausedRealms: MarketRealm[] }
  | { version: 4; pausedRealms: MarketRealm[]; filterDirectory?: string; intervalMinutes?: number }
)
const defaultId = 'default'
const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const missing = (error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; return undefined }
const realms: MarketRealm[] = ['cn', 'global']
const pathKey = (file: string) => process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file)

function validatePlanName(name: string) {
  if (!name || name.length > 80 || /[<>:"/\\|?*\x00-\x1f\x7f]/.test(name) || name.endsWith('.') ||
    /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\s*\.|$)/i.test(name)) {
    throw new Error('方案名称必须为 1–80 个字符，且可用作 Windows 文件名。')
  }
  return name
}

async function moveExclusive(source: string, target: string) {
  try { await link(source, target) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('目标过滤器文件已存在。')
    throw error
  }
  try { await unlink(source) }
  catch (error) { await unlink(target).catch(() => {}); throw error }
}

export class LiveFilterService {
  private states = new Map<string, Stored>()
  private selected = new Map<string, string>()
  private paused = new Set<MarketRealm>()
  private filterDirectory?: string
  private intervalMinutes = DEFAULT_REFRESH_MINUTES
  private loaded = false
  private queue: Promise<unknown> = Promise.resolve()
  private stopped = false
  private lastAttempt = new Map<string, number>()
  private failures = new Map<string, number>()
  private lastTickAt?: number
  private lastScanAt?: number
  private scanning = false
  private refreshing = new Set<string>()
  private timer: ReturnType<typeof setInterval>

  constructor(private deps: Deps) {
    this.timer = setInterval(() => { void this.enqueue(() => this.tick()).catch(() => {}) }, TICK_INTERVAL)
    this.timer.unref()
  }

  dispose() { this.stopped = true; clearInterval(this.timer) }

  get(realm: MarketRealm, league: string) {
    return this.enqueue(async () => {
      const row = await this.state(realm, league)
      const catalog = this.deps.catalog(realm, league)
      const synced = syncFilterPlanCatalog(row.plan, catalog)
      const state = synced === row.plan ? row : await this.persist({ ...row, plan: synced })
      return { state: this.publicState(state), catalog }
    })
  }

  run(realm: MarketRealm, league: string, op: 'scan-base-filters', value?: unknown, expectedId?: string): Promise<ScannedBaseFilter[]>
  run(realm: MarketRealm, league: string, op: 'peek-plan', value?: unknown, expectedId?: string): Promise<LiveFilterPeekPlan>
  run(realm: MarketRealm, league: string, op: 'inspect-base', value?: unknown, expectedId?: string): Promise<FilterBaselineInspection>
  run(realm: MarketRealm, league: string, op: LiveFilterOperation, value?: unknown, expectedId?: string): Promise<LiveFilterState>
  run(realm: MarketRealm, league: string, op: LiveFilterOperation, value?: unknown, expectedId?: string): Promise<LiveFilterState | LiveFilterPeekPlan | ScannedBaseFilter[] | FilterBaselineInspection> {
    return this.enqueue(async () => {
      const state = await this.state(realm, league)
      if (this.stopped || this.deps.realm() !== realm) throw new Error('区服已切换，请重试。')
      if (expectedId !== undefined && expectedId !== state.planId) throw new Error('当前方案已切换，请重试。')
      return this.execute(state, league, op, value)
    })
  }

  /** 跨赛季管理：按方案 ID 定位到它所在的赛季后执行，供方案库直接操作任意方案。 */
  runOnPlan(realm: MarketRealm, planId: string, op: LiveFilterOperation, value?: unknown): Promise<LiveFilterState> {
    return this.enqueue(async () => {
      await this.load()
      if (this.stopped || this.deps.realm() !== realm) throw new Error('区服已切换，请重试。')
      const row = [...this.states.values()].find((entry) => entry.realm === realm && entry.planId === planId)
      if (!row) throw new Error('找不到该方案。')
      if (!['rename-plan', 'duplicate-plan', 'delete-plan', 'uninstall', 'install', 'refresh'].includes(op)) throw new Error('该操作不能跨赛季执行。')
      const result = await this.execute(row, row.leagueId, op, value)
      return result as LiveFilterState
    })
  }

  private async execute(state: Stored, league: string, op: LiveFilterOperation, value?: unknown): Promise<LiveFilterState | LiveFilterPeekPlan | ScannedBaseFilter[] | FilterBaselineInspection> {
    const realm = state.realm
    const scope = this.scope(realm, league)
    const plans = this.plans(state)
    if (op === 'select-plan') {
      const next = plans.find((row) => row.planId === value)
      if (!next) throw new Error('找不到该方案。')
      await this.commit(this.states, new Map(this.selected).set(scope, next.planId))
      return this.publicState(next)
    }
    if (op === 'pause') {
      if (typeof value !== 'boolean') throw new Error('无效的暂停状态。')
      const paused = new Set(this.paused)
      if (value) paused.add(realm)
      else paused.delete(realm)
      await this.commit(this.states, this.selected, paused)
      return this.publicState(state)
    }
    if (op === 'set-settings') {
      if (!value || typeof value !== 'object') throw new Error('无效的刷新设置。')
      const input = value as { intervalMinutes?: unknown; paused?: unknown }
      const interval = input.intervalMinutes === undefined ? this.intervalMinutes : Number(input.intervalMinutes)
      if (!Number.isInteger(interval) || interval < 1 || interval > 1440) throw new Error('刷新间隔必须在 1–1440 分钟之间。')
      if (input.paused !== undefined && typeof input.paused !== 'boolean') throw new Error('无效的暂停状态。')
      this.intervalMinutes = interval
      const paused = input.paused === undefined ? this.paused : (() => {
        const next = new Set(this.paused)
        if (input.paused) next.add(realm)
        else next.delete(realm)
        return next
      })()
      await this.commit(this.states, this.selected, paused)
      return this.publicState(state)
    }
    if (op === 'set-filter-directory' || op === 'clear-filter-directory') {
      if (op === 'clear-filter-directory') {
        this.filterDirectory = undefined
      } else {
        if (typeof value !== 'string' || !value.trim() || value.length > 1024) throw new Error('无效的过滤器目录。')
        this.filterDirectory = value.trim()
      }
      await this.commit(this.states, this.selected, this.paused)
      return this.publicState(state)
    }
    if (op === 'scan-base-filters') {
      return this.scanBaseFilters()
    }
    if (op === 'inspect-base') {
      const basePath = typeof value === 'string' && value ? value : state.basePath
      if (!basePath) return { styles: {}, presets: [] }
      return inspectBaseline(await readBaseRaw(basePath), this.deps.catalog(realm, league))
    }
    if (op === 'peek-plan') {
      if (typeof value !== 'string') throw new Error('无效的方案。')
      const row = [...this.states.values()].find((entry) => entry.realm === realm && entry.planId === value)
      if (!row) throw new Error('找不到该方案。')
      const plan = row.plan
      const peek: LiveFilterPeekPlan = {
        id: row.planId, name: row.planName, leagueId: row.leagueId, plan,
        basePath: row.basePath, installed: !!row.installedPath,
        nextRefreshAt: this.nextRefreshAt(row), refreshedAt: this.fileUpdatedAt(row),
      }
      return peek
    }
    if (op === 'create-plan' || op === 'duplicate-plan' || op === 'rename-plan') {
      const input = typeof value === 'string' ? { name: value } : value && typeof value === 'object' ? value as { name?: unknown; basePath?: unknown } : {}
      const name = validatePlanName(typeof input.name === 'string' ? input.name.trim() : '')
      if (plans.some((row) => row.planName.toLowerCase() === name.toLowerCase() && (op !== 'rename-plan' || row.planId !== state.planId))) throw new Error('已有同名方案。')
      if (op === 'rename-plan') return this.publicState(await this.renamePlan(state, name))
      const copied = op === 'duplicate-plan'
      const inputBasePath = typeof input.basePath === 'string' && input.basePath.trim() ? input.basePath.trim() : undefined
      if (!copied && inputBasePath) await readBase(inputBasePath)
      const next: Stored = { realm, leagueId: league, planId: randomUUID(), planName: name,
        plan: copied ? state.plan : defaultFilterPlan(this.deps.catalog(realm, league)), basePath: copied ? state.basePath : inputBasePath }
      await this.commit(new Map(this.states).set(this.key(state), state).set(this.key(next), next), new Map(this.selected).set(scope, next.planId))
      return this.publicState(next)
    }
    if (op === 'uninstall' || op === 'delete-plan') {
      if (op === 'delete-plan' && value !== true && value !== false) throw new Error('请选择是否同时卸载生成文件。')
      if (op === 'uninstall' || value === true) await this.removeInstalled(state)
      if (op === 'uninstall') {
        this.failures.delete(this.key(state))
        return this.publicState(await this.persist({ ...state, fileId: undefined, pendingPath: undefined, installedPath: undefined, refreshedAt: undefined, error: undefined }))
      }
      const entries = new Map(this.states)
      entries.delete(this.key(state))
      const next = plans.find((row) => row.planId !== state.planId) ?? this.initial(realm, league)
      await this.commit(entries, new Map(this.selected).set(scope, next.planId))
      this.lastAttempt.delete(this.key(state))
      this.failures.delete(this.key(state))
      return this.publicState(next)
    }
    if (op === 'save-plan') {
      const plan = validateFilterPlan(value)
      return this.publicState(await this.persist({ ...state, plan, planPreview: undefined, matched: undefined, error: undefined }))
    } else if (op === 'preview-plan') {
      if (!value || typeof value !== 'object' || !('plan' in value)) throw new Error('无效的预览方案。')
      const input = value as { plan: unknown; quoteAt?: unknown; basePath?: unknown }
      const plan = validateFilterPlan(input.plan)
      const quoteAt = typeof input.quoteAt === 'string' ? input.quoteAt : undefined
      const basePath = typeof input.basePath === 'string' || input.basePath === null ? input.basePath : undefined
      return this.publicState(await this.generate({ ...state, plan }, quoteAt, true, false, basePath))
    } else if (op === 'base' || op === 'set-base') {
      if (typeof value !== 'string') throw new Error('无效的基础过滤器路径。')
      await readBase(value)
      return this.publicState(await this.persist({ ...state, basePath: value, planPreview: undefined, matched: undefined, error: undefined }))
    } else if (op === 'clear-base') {
      return this.publicState(await this.persist({ ...state, basePath: undefined, planPreview: undefined, matched: undefined, error: undefined }))
    } else {
      if (op === 'refresh' && !state.fileId) throw new Error('请先安装生成的过滤器。')
      if (op === 'refresh') {
        const input = value && typeof value === 'object' ? value as { quoteAt?: unknown; allowRecentQuote?: unknown } : undefined
        const quoteAt = typeof value === 'string' ? value : typeof input?.quoteAt === 'string' ? input.quoteAt : undefined
        const expectedAt = quoteAt === undefined ? await this.installQuote(state, undefined) : quoteAt
        return this.publicState(await this.generate(state, expectedAt, false, input?.allowRecentQuote === true))
      }
      return this.publicState(await this.generate(state, await this.installQuote(state, typeof value === 'string' ? value : undefined)))
    }
  }

  /** 安装/更新需要价格行情时，没有展示中的报价就为方案所属赛季自动刷新一次。 */
  private async installQuote(state: Stored, expectedAt: string | undefined): Promise<string | undefined> {
    if (expectedAt || !planNeedsPrices(state.plan)) return expectedAt
    const recent = this.deps.peekQuote(state.realm, state.leagueId)
    if (recent && recent.cacheStatus === 'fresh' && !recent.error) return recent.snapshot.fetchedAt
    const quote = await this.deps.refreshQuote(state.realm, state.leagueId)
    if (!quote || quote.cacheStatus !== 'fresh') throw new Error(quote?.error || '请先刷新行情，获取当前赛季的有效报价。')
    return quote.snapshot.fetchedAt
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => {})
    return result
  }

  private scope(realm: MarketRealm, league: string) { return JSON.stringify([realm, league]) }
  private key(state: Stored) { return JSON.stringify([state.realm, state.leagueId, state.planId]) }
  private initial(realm: MarketRealm, leagueId: string): Stored {
    return { realm, leagueId, planId: defaultId, planName: '默认方案', plan: defaultFilterPlan(this.deps.catalog(realm, leagueId)) }
  }
  private plans(state: Stored) {
    const plans = [...this.states.values()].filter((row) => row.realm === state.realm && row.leagueId === state.leagueId)
    return plans.length ? plans : [state]
  }

  private libraryPlan(row: Stored): LiveFilterLibraryPlan {
    return {
      id: row.planId, name: row.planName, leagueId: row.leagueId, installed: !!row.installedPath,
      nextRefreshAt: this.nextRefreshAt(row),
      refreshedAt: this.fileUpdatedAt(row), lastError: row.error, refreshing: this.refreshing.has(this.key(row)),
      ruleCount: row.plan.rules.length, needsPrices: planNeedsPrices(row.plan), base: row.basePath,
    }
  }

  /** 方案下次自动刷新的预计时间；未安装或本区服已暂停时为空。 */
  private nextRefreshAt(row: Stored): string | undefined {
    if (!row.installedPath || this.paused.has(row.realm)) return undefined
    const last = Math.max(Date.parse(row.refreshedAt ?? '') || 0, this.lastAttempt.get(this.key(row)) ?? 0, this.latestQuoteAt(row))
    return last > 0 ? new Date(last + this.attemptDelayMinutes(this.key(row), this.intervalMinutes) * 60_000).toISOString() : undefined
  }

  /** 方案所在赛季最近一次拉取行情的时间；进入行情页/手动刷新获取的新行情也计入倒计时基准。 */
  private latestQuoteAt(row: Stored): number {
    if (!planNeedsPrices(row.plan)) return 0
    const quote = this.deps.peekQuote(row.realm, row.leagueId)
    const fetchedAt = quote?.snapshot?.fetchedAt ? Date.parse(quote.snapshot.fetchedAt) : Number.NaN
    return Number.isFinite(fetchedAt) ? fetchedAt : 0
  }

  /** 展示用的「文件更新时间」：过滤器文件最近一次写入游戏目录的时间（仅已安装方案）。 */
  private fileUpdatedAt(row: Stored): string | undefined {
    if (!row.installedPath) return undefined
    return row.refreshedAt ? new Date(Date.parse(row.refreshedAt)).toISOString() : undefined
  }

  /** 连续失败的前两次用短间隔快速重试，之后回落到方案/库级正常间隔。 */
  private attemptDelayMinutes(key: string, minutes: number) {
    const fails = this.failures.get(key) ?? 0
    return fails >= 1 && fails <= QUICK_RETRY_DELAYS_MINUTES.length ? QUICK_RETRY_DELAYS_MINUTES[fails - 1] : minutes
  }

  private async scanBaseFilters(): Promise<ScannedBaseFilter[]> {
    const roots = new Set<string>()
    for (const dir of [this.filterDirectory, this.deps.gameDir()]) {
      if (dir && dir.trim()) roots.add(path.resolve(dir))
    }
    const seen = new Map<string, ScannedBaseFilter>()
    for (const dir of roots) {
      try {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.filter') continue
          const full = path.join(dir, entry.name)
          if (seen.has(pathKey(full))) continue
          seen.set(pathKey(full), { name: entry.name, path: full })
        }
      } catch (error) { missing(error as NodeJS.ErrnoException) }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  private async load() {
    if (this.loaded) return
    let raw: string
    try { raw = await readFile(path.join(this.deps.dataDir, 'profiles.json'), 'utf8') }
    catch (error) { missing(error as NodeJS.ErrnoException); this.loaded = true; return }
    const data = JSON.parse(raw) as Profiles | Stored[]
    const legacy = Array.isArray(data)
    if (!legacy && ((data?.version !== 2 && data?.version !== 3 && data?.version !== 4) || !Array.isArray(data.plans) || !Array.isArray(data.selected))) throw new Error('无法读取过滤器方案库。')
    const rows = legacy ? data : data.plans
    const entries = new Map<string, Stored>()
    const baseStyles = new Map<string, Promise<FilterBaselineInspection['styles'] | undefined>>()
    let migrated = false
    for (const row of rows) {
      if (!row || !['cn', 'global'].includes(row.realm) || typeof row.leagueId !== 'string') continue
      let plan = legacy ? { ...row, planId: defaultId, planName: '默认方案' } : row
      // 未改动的旧版默认方案升级为新版默认规则（英文名 → 中文名、全通货目录 + 固定特效）。
      if (isLegacyDefaultPlan(plan.plan)) {
        plan = { ...plan, plan: defaultFilterPlan(this.deps.catalog(plan.realm, plan.leagueId)) }
        migrated = true
      }
      if (!plan.plan) {
        plan = { ...plan, plan: defaultFilterPlan(this.deps.catalog(plan.realm, plan.leagueId)) }
        migrated = true
      }
      const frozen = await this.freezeInheritedEffects(plan.plan, plan.basePath, plan.realm, plan.leagueId, baseStyles)
      if (frozen) {
        plan = { ...plan, plan: frozen }
        migrated = true
      }
      const synced = syncFilterPlanCatalog(plan.plan, this.deps.catalog(plan.realm, plan.leagueId))
      if (synced !== plan.plan) {
        plan = { ...plan, plan: synced }
        migrated = true
      }
      if (plan.planId !== defaultId && !uuidPattern.test(plan.planId)) continue
      entries.set(this.key(plan), plan)
    }
    this.states = entries
    this.selected = legacy ? new Map() : new Map(data.selected)
    this.paused = new Set(legacy ? [] : data.version === 2 ? (data.paused ? realms : []) : realms.filter((realm) => data.pausedRealms?.includes(realm)))
    const profile = legacy ? undefined : data
    this.filterDirectory = profile && 'filterDirectory' in profile ? profile.filterDirectory : undefined
    this.intervalMinutes = profile && 'intervalMinutes' in profile && Number.isInteger(profile.intervalMinutes) ? profile.intervalMinutes! : DEFAULT_REFRESH_MINUTES
    this.loaded = true
    if (migrated) await this.commit(entries, this.selected, this.paused)
  }

  /** 旧版规则曾动态继承底滤样式；升级时读取一次并冻结成显式特效，随后彻底移除继承关系。 */
  private async freezeInheritedEffects(
    plan: FilterPlan,
    basePath: string | undefined,
    realm: MarketRealm,
    leagueId: string,
    baseStyles: Map<string, Promise<FilterBaselineInspection['styles'] | undefined>>,
  ): Promise<FilterPlan | undefined> {
    const legacy = plan as LegacyFilterPlan
    if (!Array.isArray(legacy.rules) || !legacy.rules.some((rule) => typeof rule.inheritFrom === 'string')) return undefined
    let styles: FilterBaselineInspection['styles'] | undefined
    if (basePath) {
      const key = `${realm}\0${pathKey(basePath)}`
      let request = baseStyles.get(key)
      if (!request) {
        request = readBaseRaw(basePath)
          .then((text) => inspectBaseline(text, this.deps.catalog(realm, leagueId)).styles)
          .catch(() => undefined)
        baseStyles.set(key, request)
      }
      styles = await request
    }
    const rules = legacy.rules.map((rule): FilterPlanRule => {
      if (typeof rule.inheritFrom !== 'string') return rule
      const inherited = styles?.[rule.inheritFrom]
      const effects = inherited && !inherited.warning && inherited.effects && Object.keys(inherited.effects).length
        ? inherited.effects
        : rule.effects
      const { inheritFrom: _inheritFrom, ...rest } = rule
      return { ...rest, effects }
    })
    return { ...legacy, rules }
  }

  private async state(realm: MarketRealm, leagueId: string) {
    await this.load()
    const initial = this.initial(realm, leagueId)
    const plans = this.plans(initial)
    return plans.find((row) => row.planId === this.selected.get(this.scope(realm, leagueId))) ?? plans[0]
  }

  private async persist(state: Stored) {
    await this.commit(new Map(this.states).set(this.key(state), state))
    return state
  }

  private async commit(entries: Map<string, Stored>, selected = this.selected, paused = this.paused) {
    await mkdir(this.deps.dataDir, { recursive: true })
    const data: Profiles = { version: 4, selected: [...selected], pausedRealms: [...paused],
      filterDirectory: this.filterDirectory, intervalMinutes: this.intervalMinutes,
      plans: [...entries.values()].map(({ planPreview: _planPreview, ...row }) => row) }
    await atomicWrite(path.join(this.deps.dataDir, 'profiles.json'), JSON.stringify(data))
    this.states = entries
    this.selected = selected
    this.paused = paused
  }

  private publicState(row: Stored): LiveFilterState {
    const { fileId: _fileId, pendingPath: _pendingPath, ...state } = row
    return { ...state, library: {
      paused: this.paused.has(row.realm),
      plans: [...this.states.values()].filter((entry) => entry.realm === row.realm).map((entry) => this.libraryPlan(entry)),
      intervalMinutes: this.intervalMinutes, filterDirectory: this.filterDirectory,
      defaultFilterDirectory: this.deps.gameDir(),
      nextScanAt: new Date((this.lastTickAt ?? Date.now()) + TICK_INTERVAL).toISOString(),
      scanning: this.scanning,
      lastScanAt: this.lastScanAt ? new Date(this.lastScanAt).toISOString() : undefined,
    } }
  }

  /** 把某个区服+赛季的一帧公开状态推给渲染层（库信息随每个状态一起下发）。 */
  private publishScope(scope: string) {
    const row = [...this.states.values()].find((entry) => entry.realm === this.deps.realm() && this.scope(entry.realm, entry.leagueId) === scope)
    if (row) this.deps.publish(this.publicState(row))
  }

  private legacyFileName(state: Stored, fileId: string) {
    if (!uuidPattern.test(fileId)) throw new Error('安装记录无效。')
    return `SuperPoE2-Live-${state.realm}-${fileId}.filter`
  }

  private async recordedTarget(state: Stored) {
    if (!state.fileId) return undefined
    const legacyName = this.legacyFileName(state, state.fileId)
    const recorded = state.installedPath ?? state.pendingPath
    if (!recorded) {
      // Older builds reserved only an ID before writing their UUID-based file.
      const legacy = path.resolve(this.deps.gameDir(), legacyName)
      return (await this.assertOwned(legacy, state)) ? legacy : undefined
    }
    const target = path.resolve(recorded)
    const file = path.basename(target)
    if (file !== legacyName && file !== `${validatePlanName(state.planName)}.filter`) throw new Error('安装记录无效。')
    return target
  }

  private async renamePlan(state: Stored, name: string) {
    if (state.planName === name) return state
    const next = { ...state, planName: name }
    const source = await this.recordedTarget(state)
    if (!source || !(await this.assertOwned(source, state))) {
      return this.persist({ ...next, fileId: undefined, pendingPath: undefined, installedPath: undefined, refreshedAt: undefined })
    }
    if (path.basename(source) === this.legacyFileName(state, state.fileId!)) return this.persist({ ...next, installedPath: source, pendingPath: undefined })
    const target = path.join(path.dirname(source), `${name}.filter`)
    // On case-insensitive Windows directories both names can refer to the same
    // entry. Go through a unique temporary name without replacing any entry.
    const caseOnly = pathKey(source) === pathKey(target)
    const move = async (from: string, to: string) => {
      if (!caseOnly) return moveExclusive(from, to)
      const tmp = path.join(path.dirname(from), `${randomUUID()}.tmp`)
      await moveExclusive(from, tmp)
      try { await moveExclusive(tmp, to) }
      catch (error) { await moveExclusive(tmp, from); throw error }
    }
    await move(source, target)
    try { return await this.persist({ ...next, installedPath: target, pendingPath: undefined }) }
    catch (error) { await move(target, source); throw error }
  }

  private async assertOwned(target: string, state: Stored) {
    const existing = await lstat(target).catch(missing)
    if (!existing) return false
    if (!state.fileId || !existing.isFile() || existing.nlink !== 1 || (state.basePath && pathKey(state.basePath) === pathKey(target))) throw new Error('安装目标与现有文件冲突。')
    const handle = await open(target, 'r')
    try {
      const signature = Buffer.alloc(128)
      const { bytesRead } = await handle.read(signature, 0, signature.length, 0)
      if (!signature.subarray(0, bytesRead).toString('utf8').startsWith(`# SuperPoE2 managed filter ${state.fileId}\n`)) throw new Error('安装目标不是本配置生成的过滤器。')
    } finally { await handle.close() }
    return true
  }

  private async removeInstalled(state: Stored) {
    const target = await this.recordedTarget(state)
    if (target && await this.assertOwned(target, state)) await unlink(target).catch(missing)
  }

  private requireQuote(state: Stored, expectedAt: string | undefined, allowRecentQuote = false) {
    const quote = this.deps.peekQuote(state.realm, state.leagueId)
    if (!expectedAt || !quote || quote.snapshot.realm !== state.realm || quote.snapshot.leagueId !== state.leagueId) {
      throw new Error('请先刷新行情，获取当前赛季的有效报价。')
    }
    // 自动刷新允许复用最近 45 分钟内的快照（行情级最小拉取间隔），手动流程仍要求新鲜报价。
    if (!allowRecentQuote && quote.cacheStatus !== 'fresh') throw new Error('请先刷新行情，获取当前赛季的有效报价。')
    if (quote.snapshot.fetchedAt !== expectedAt) throw new Error('行情报价已更新，请用最新报价重试。')
    return quote.snapshot
  }

  private async generate(state: Stored, expectedAt?: string, draft = false, allowRecentQuote = false, basePathOverride?: string | null) {
    const catalog = this.deps.catalog(state.realm, state.leagueId)
    const syncedPlan = syncFilterPlanCatalog(state.plan, catalog)
    if (syncedPlan !== state.plan) state = { ...state, plan: syncedPlan }
    const plan = validateFilterPlan(state.plan)
    const basePath = basePathOverride === undefined ? state.basePath : basePathOverride
    if (!plan.standalone && !basePath) throw new Error('请先选择基础过滤器。')
    const base = !plan.standalone && basePath ? await readBase(basePath) : undefined
    const needsPrices = planNeedsPrices(plan)
    // A fresh quote is optional for non-priced rules, but allows the hide safety check.
    const snapshot = needsPrices || expectedAt ? this.requireQuote(state, expectedAt, allowRecentQuote) : undefined
    const market = filterPlanMarket(catalog, snapshot)
    const planPreview = compileFilterPlan({ plan, catalog, base, ...market })
    if (needsPrices && !market.prices.size) planPreview.unsafe.push('此赛季没有能安全匹配到过滤器目录的有效报价。')
    if (planPreview.sounds.length) planPreview.unsafe.push('当前安装流程不支持复制自定义音效依赖。')
    if (this.stopped || this.deps.realm() !== state.realm) throw new Error('区服已切换，请在当前区服重试。')
    const generated = { planPreview, matched: market.prices.size, quotedAt: snapshot?.fetchedAt }
    if (planPreview.unsafe.length) {
      const next = { ...state, ...generated, error: '生成结果存在安全问题，未写入文件。' }
      if (draft) return next
      this.states.set(this.key(state), next)
      return next
    }
    if (draft) return { ...state, ...generated, error: undefined }
    const fileId = state.fileId ?? randomUUID()
    const dir = path.resolve(this.filterDirectory ?? this.deps.gameDir())
    await mkdir(dir, { recursive: true })
    const target = await this.recordedTarget(state) ?? path.join(dir, `${validatePlanName(state.planName)}.filter`)
    if (pathKey(path.dirname(target)) !== pathKey(dir)) throw new Error('游戏过滤器目录已更改，请先卸载旧文件。')
    const existing = await this.assertOwned(target, state)
    const next = { ...state, ...generated, fileId, pendingPath: undefined, installedPath: target, refreshedAt: new Date().toISOString(), error: undefined }
    // Reserve the ID before creating a file so a restart can locate the same target.
    if (!state.installedPath && state.pendingPath !== target) await this.persist({ ...state, fileId, pendingPath: target })
    if (this.stopped || this.deps.realm() !== state.realm) throw new Error('区服已切换，请在当前区服重试。')
    if (snapshot) this.requireQuote(state, expectedAt, allowRecentQuote)
    const text = `# SuperPoE2 managed filter ${fileId}\n${planPreview.text}`
    if (!existing || !(await this.hasContents(target, text))) await atomicWrite(target, text, !existing)
    this.failures.delete(this.key(state))
    return this.persist(next)
  }

  private async hasContents(target: string, text: string) {
    const expected = Buffer.from(text)
    const handle = await open(target, 'r')
    try {
      if ((await handle.stat()).size !== expected.length) return false
      const buffer = Buffer.alloc(Math.min(expected.length, 64 * 1024))
      for (let offset = 0; offset < expected.length;) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, expected.length - offset), offset)
        if (!bytesRead || !buffer.subarray(0, bytesRead).equals(expected.subarray(offset, offset + bytesRead))) return false
        offset += bytesRead
      }
      return true
    } finally { await handle.close() }
  }

  private async tick() {
    if (this.stopped) return
    this.lastTickAt = Date.now()
    this.lastScanAt = this.lastTickAt
    await this.load()
    // 心跳：未暂停时每个扫描周期推一帧，让界面上的“下次扫描”倒计时持续滚动；
    // 实际到期的方案再单独推刷新中/完成两帧，空转扫描不推额外状态。
    if (!this.paused.has(this.deps.realm())) {
      const scopes = new Set([...this.states.values()].filter((row) => row.realm === this.deps.realm()).map((row) => this.scope(row.realm, row.leagueId)))
      for (const scope of scopes) this.publishScope(scope)
    }
    const quotes = new Map<string, Promise<CurrencyMarketState>>()
    const touched = new Set<string>()
    try {
      for (const state of [...this.states.values()]) {
        if (this.stopped || this.paused.has(state.realm) || state.realm !== this.deps.realm() || !state.installedPath) continue
        const key = this.key(state)
        const last = Math.max(Date.parse(state.refreshedAt ?? '') || 0, this.lastAttempt.get(key) ?? 0, this.latestQuoteAt(state))
        if (Date.now() - last < this.attemptDelayMinutes(key, this.intervalMinutes) * 60_000) continue
        this.lastAttempt.set(key, Date.now())
        touched.add(this.scope(state.realm, state.leagueId))
        this.scanning = true
        this.refreshing.add(key)
        this.deps.publish(this.publicState(state))
        const result = await (async () => {
          let expectedAt: string | undefined
          if (planNeedsPrices(state.plan)) {
            const scope = this.scope(state.realm, state.leagueId)
            let pending = quotes.get(scope)
            if (!pending) {
              pending = Promise.resolve().then(async () => {
                const recent = this.deps.peekQuote(state.realm, state.leagueId)
                const age = recent ? Date.now() - Date.parse(recent.snapshot.fetchedAt ?? '') : Number.POSITIVE_INFINITY
                if (recent && !recent.error && recent.snapshot.realm === state.realm && recent.snapshot.leagueId === state.leagueId && Number.isFinite(age) && age < QUOTE_MIN_REFRESH_MS) {
                  return { snapshot: recent.snapshot, cacheStatus: 'fresh' as const }
                }
                return this.deps.refreshQuote(state.realm, state.leagueId)
              })
              quotes.set(scope, pending)
            }
            const quote = await pending
            if (quote.cacheStatus !== 'fresh') throw new Error(quote.error || '行情刷新失败，已保留原过滤器。')
            expectedAt = quote.snapshot.fetchedAt
          }
          return this.generate(state, expectedAt, false, true)
        })().catch((error: unknown) => {
          this.failures.set(key, (this.failures.get(key) ?? 0) + 1)
          state.error = error instanceof Error ? error.message : String(error)
          return state
        })
        this.refreshing.delete(key)
        this.deps.publish(this.publicState(result))
      }
    } finally {
      if (this.scanning) {
        this.scanning = false
        for (const scope of touched) this.publishScope(scope)
      }
    }
  }
}
