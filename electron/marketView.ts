import { BrowserWindow, WebContentsView, net, shell, type Rectangle, type WebContents } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MarketDomListingRef, MarketFilterPickerState, MarketPageCommand, MarketSearchReference, MarketVisitHideoutResult, SavedSearchQuerySnapshot } from '../src/types/market.js'
import type {
  MarketFilterChoiceControlView, MarketFilterControlView, MarketFilterMutation, MarketFilterOptionView, MarketFilterView,
} from '../src/types/marketFilter.js'
import { TradeCredentialStore } from './tradeCredentialStore.js'
import { isGameOfflineVisitError, OfficialTradeRequestError } from './officialTradeRequestError.js'
import { createSearchQuerySnapshot, diagnoseOfficialSearchUrl, isValidSearchCode, parseOfficialSearchUrl, withSearchSnapshot } from './marketSearch.js'
import type { ClientLogger } from './clientLogger.js'
import type { UiLanguage } from './uiLocale.js'
import { MarketPageTranslator, type MarketPageTranslationPayload } from '../src/engine/marketPageTranslation.js'
import { localizeOfficialItemCandidate } from '../src/engine/marketOfficialSuggestions.js'
import { resolveMarketStatScope } from '../src/engine/marketStatScope.js'
import { resolveMarketStatTiers } from '../src/engine/marketStatTiers.js'
import { enrichMarketStatCandidates, type MarketStatPickerData } from '../src/engine/marketStatPicker.js'
import { findMarketNamedStatDescription } from '../src/engine/marketNamedStats.js'
import { runOfficialFilterCommand, type OfficialFilterCommand } from './marketFilterAdapter.js'
import type { OfficialSearchCapture } from './marketSearchCapture.js'
import { marketLiveEndpoint } from '../src/engine/marketLiveEndpoint.js'

export type MarketRealm = 'cn' | 'global'
export type MarketNavigationCommand = 'back' | 'forward' | 'reload' | 'stop' | 'home'
export type { MarketPageCommand } from '../src/types/market.js'
export type MarketTranslationProvider = (language: UiLanguage) => MarketPageTranslationPayload
export interface MarketFilterCatalogProvider {
  itemCategories: () => Array<[string, string]>
  statData: (language: UiLanguage, realm: MarketRealm) => Promise<MarketStatPickerData>
}

export interface MarketViewState {
  realm: MarketRealm
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  sessionStatus: 'anonymous' | 'valid' | 'unknown'
  currentSearch?: MarketSearchReference
  error?: string
}

interface MarketRealmProfile {
  realm: MarketRealm
  partition: string
  homeUrl: string
  loginUrl: string
  profileUrl: string
  isAllowedUrl: (url: URL) => boolean
}

const isHttpsHost = (url: URL, hostname: string): boolean => url.protocol === 'https:'
  && (url.hostname === hostname || url.hostname.endsWith(`.${hostname}`))

const MARKET_PROFILES: Record<MarketRealm, MarketRealmProfile> = {
  cn: {
    realm: 'cn',
    partition: 'persist:superpoe-trade-cn',
    homeUrl: 'https://poe.game.qq.com/trade2',
    loginUrl: 'https://poe.game.qq.com/login?redir=%2Ftrade2',
    profileUrl: 'https://poe.game.qq.com/api/profile',
    isAllowedUrl: (url) => isHttpsHost(url, 'game.qq.com')
      || isHttpsHost(url, 'qq.com')
      || isHttpsHost(url, 'wegame.com.cn'),
  },
  global: {
    realm: 'global',
    partition: 'persist:superpoe-trade-global',
    homeUrl: 'https://www.pathofexile.com/trade2',
    loginUrl: 'https://www.pathofexile.com/login?redirect=%2Ftrade2',
    profileUrl: 'https://www.pathofexile.com/api/profile',
    isAllowedUrl: (url) => isHttpsHost(url, 'pathofexile.com')
      || isHttpsHost(url, 'steamcommunity.com'),
  },
}

export function marketBrowserPartition(realm: MarketRealm): string {
  return MARKET_PROFILES[realm].partition
}

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const marketPreloadPath = path.join(currentDir, 'marketPreload.cjs')
const MARKET_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const TRADE_REQUEST_MAX_RETRIES = 3
const TRADE_REQUEST_RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])
const MARKET_LOAD_STALL_LOG_MS = 20_000
const MARKET_SESSION_RESTORE_TIMEOUT_MS = 5_000
const FOCUS_MARKET_SEARCH_SCRIPT = `(() => {
  const targetSelector = '#trade .search-bar, .search-bar, [data-testid="search-bar"], .search-panel'
  let observer
  let timeout
  const stop = () => {
    observer?.disconnect()
    if (timeout) window.clearTimeout(timeout)
  }
  const focus = () => {
    const target = document.querySelector(targetSelector)
    if (!(target instanceof HTMLElement) || !target.getClientRects().length) return false
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({
      top: Math.max(0, window.scrollY + target.getBoundingClientRect().top - 12),
      behavior: reduceMotion ? 'auto' : 'smooth',
    })
    return true
  }
  if (focus()) return
  observer = new MutationObserver(() => {
    if (focus()) stop()
  })
  observer.observe(document.documentElement, { childList: true, subtree: true })
  timeout = window.setTimeout(stop, 8_000)
})()`
const FOCUS_MARKET_RESULTS_SCRIPT = `(() => {
  const targetSelectors = [
    '#trade .resultset',
    '#trade .search-results .resultset',
    '#trade .search-results',
    '.resultset',
    '.search-results',
    '[data-testid="search-results"]',
    '[class*="search-results"]',
  ]
  const cardSelector = [
    '.resultset .row[data-id]',
    '.search-results .row[data-id]',
    '.row[data-listing-id]',
    '.row[data-result-id]',
  ].join(',')
  const visible = (element) => {
    if (element.hidden || element.getAttribute('aria-hidden') === 'true') return false
    const style = window.getComputedStyle(element)
    return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0
  }
  const target = () => {
    for (const selector of targetSelectors) {
      const element = Array.from(document.querySelectorAll(selector)).find(visible)
      if (element) return element
    }
    return document.querySelector(cardSelector)
  }
  const align = () => {
    const element = target()
    if (!(element instanceof HTMLElement)) return false
    const top = Math.max(0, window.scrollY + element.getBoundingClientRect().top - 12)
    if (Math.abs(window.scrollY - top) < 4) return true
    window.scrollTo({ top, behavior: 'auto' })
    return true
  }
  let attempt = 0
  const step = () => {
    align()
    attempt += 1
    if (attempt < 8) window.setTimeout(step, attempt < 3 ? 180 : 360)
  }
  window.setTimeout(step, 120)
})()`

function isReadOnlyTradeRequest(url: string): boolean {
  return /\/api\/trade2\/(?:search\/|fetch\/|data\/)/.test(url)
}

function isCloudflareRequestUrl(url: URL): boolean {
  return isHttpsHost(url, 'cloudflare.com')
}

function isTrustedStoragePermission(
  permission: string,
  requestingUrl: string,
  profile: MarketRealmProfile,
): boolean {
  if (permission !== 'storage-access' && permission !== 'top-level-storage-access') return false
  try {
    const url = new URL(requestingUrl)
    return profile.isAllowedUrl(url) || isCloudflareRequestUrl(url)
  } catch {
    return false
  }
}

function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1_000, 10_000)
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return undefined
  return Math.min(Math.max(0, timestamp - Date.now()), 10_000)
}

function retryDelayMs(attempt: number, retryAfter: string | null): number {
  const serverDelay = retryAfterMs(retryAfter)
  if (serverDelay != null) return serverDelay
  return Math.min(8_000, 500 * (2 ** attempt))
}

function parseAllowedUrl(value: string, profile: MarketRealmProfile): URL | null {
  try {
    const url = new URL(value)
    return profile.isAllowedUrl(url) ? url : null
  } catch {
    return null
  }
}

function errorMessage(code: number, description: string): string | undefined {
  if (code === -3) return undefined
  if (code === -106) return 'The internet connection is unavailable.'
  if (code === -105) return 'The official trade site could not be resolved.'
  if (code === -102) return 'The official trade site refused the connection.'
  if (code === -200 || code === -202) return 'The official trade site certificate could not be verified.'
  return description || `The official trade site failed to load (${code}).`
}

function loggableMarketUrl(value: string): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return `${url.origin}${url.pathname}`
  } catch {
    return 'invalid-url'
  }
}

function errorDetails(error: unknown): { name: string; message: string } {
  return error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: 'Error', message: String(error) }
}

export class MarketViewManager {
  private readonly views = new Map<MarketRealm, WebContentsView>()
  private activeView: WebContentsView | null = null
  private activeRealm: MarketRealm = 'global'
  private stateRevision = 0
  private language: UiLanguage = 'en'
  private attached = false
  private visible = false
  private dialogOpen = false
  private disposed = false
  private bounds: Rectangle = { x: 0, y: 0, width: 1, height: 1 }
  private readonly sessionStates = new Map<MarketRealm, { status: MarketViewState['sessionStatus']; checkedAt: number }>()
  private readonly sessionChecks = new Map<MarketRealm, Promise<MarketViewState['sessionStatus']>>()
  private readonly sessionRestores = new Map<MarketRealm, Promise<void>>()
  private readonly generatedSearches = new Map<string, SavedSearchQuerySnapshot>()
  private readonly recentOfficialQueries = new Map<MarketRealm, { webContentsId: number; leagueId: string; snapshot: SavedSearchQuerySnapshot; capturedAt: number }>()
  private pendingSearchFocus?: { webContentsId: number; timer: ReturnType<typeof setTimeout> }
  private filterOperationQueue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly window: BrowserWindow,
    private readonly emitState: (state: MarketViewState) => void,
    private readonly credentialStore: TradeCredentialStore,
    private readonly translationProvider?: MarketTranslationProvider,
    private readonly emitEscape: () => void = () => {},
    private readonly logger?: ClientLogger,
    private readonly emitFilterPickerState: (state: MarketFilterPickerState) => void = () => {},
    private readonly filterCatalogProvider?: MarketFilterCatalogProvider,
    private readonly handleWindowEscape?: () => boolean,
  ) {
    window.on('minimize', () => this.detach())
    window.on('restore', () => {
      if (this.visible && this.activeView) this.attach(this.activeView)
    })
  }

  setRealm(realm: MarketRealm): void {
    if (realm === this.activeRealm) return
    this.activeRealm = realm
    if (!this.activeView) return
    if (!this.activeView.webContents.isDestroyed()) this.activeView.webContents.send('market-filter-picker:close')
    this.detach()
    const view = this.getOrCreateView(realm)
    this.activeView = view
    if (this.visible) this.attach(view)
    void this.loadHomeIfNeeded(view, MARKET_PROFILES[realm])
    void this.publishState(view, realm)
  }

  setLanguage(language: UiLanguage): void {
    this.language = language
    for (const view of this.views.values()) {
      this.sendLanguage(view.webContents)
    }
  }

  activate(bounds: Rectangle): void {
    this.bounds = bounds
    this.visible = true
    const view = this.getOrCreateView(this.activeRealm)
    if (this.activeView !== view) this.detach()
    this.activeView = view
    this.attach(view)
    view.setBounds(bounds)
    void this.loadHomeIfNeeded(view, MARKET_PROFILES[this.activeRealm])
    void this.publishState(view, this.activeRealm)
  }

  focusMarketSearch(): void {
    const contents = this.activeView?.webContents
    if (!contents || contents.isDestroyed()) return
    const isTradePage = (() => {
      try {
        return new URL(contents.getURL()).pathname.startsWith('/trade2')
      } catch {
        return false
      }
    })()
    if (!isTradePage || contents.isLoadingMainFrame()) {
      this.clearPendingSearchFocus()
      this.pendingSearchFocus = {
        webContentsId: contents.id,
        timer: setTimeout(() => this.clearPendingSearchFocus(), 15_000),
      }
      return
    }
    this.runSearchFocus(contents)
  }

  focusMarketResults(): void {
    const contents = this.activeView?.webContents
    if (!contents || contents.isDestroyed() || !this.visible) return
    void contents.executeJavaScript(FOCUS_MARKET_RESULTS_SCRIPT, true).catch(() => {})
  }

  private runSearchFocus(contents: WebContents): void {
    if (contents.isDestroyed()) return
    void contents.executeJavaScript(FOCUS_MARKET_SEARCH_SCRIPT, true).catch(() => {})
  }

  private clearPendingSearchFocus(): void {
    if (this.pendingSearchFocus) clearTimeout(this.pendingSearchFocus.timer)
    this.pendingSearchFocus = undefined
  }

  private consumePendingSearchFocus(contents: WebContents): void {
    if (this.pendingSearchFocus?.webContentsId !== contents.id) return
    this.clearPendingSearchFocus()
    this.runSearchFocus(contents)
  }

  deactivate(): void {
    this.visible = false
    if (this.activeView && !this.activeView.webContents.isDestroyed()) this.activeView.webContents.send('market-filter-picker:close')
    this.hideActiveView()
    this.detach()
  }

  /** Hide the market immediately when the user needs an emergency escape. */
  handleEscape(): boolean {
    if (!this.visible || this.dialogOpen) return false
    this.deactivate()
    this.emitEscape()
    return true
  }

  setDialogOpen(open: boolean): void {
    this.dialogOpen = open
    const view = this.activeView
    if (view && this.visible && this.attached && !view.webContents.isDestroyed()) {
      // Keep the page at its normal size so its search form can still submit.
      this.setViewVisible(view, !open)
    }
  }

  setBounds(bounds: Rectangle): void {
    this.bounds = bounds
    if (this.activeView && this.attached) this.activeView.setBounds(bounds)
  }

  navigate(command: MarketNavigationCommand): void {
    const view = this.activeView || this.getOrCreateView(this.activeRealm)
    const history = view.webContents.navigationHistory
    if (command === 'back' && history.canGoBack()) history.goBack()
    else if (command === 'forward' && history.canGoForward()) history.goForward()
    else if (command === 'reload') view.webContents.reload()
    else if (command === 'stop') view.webContents.stop()
    else if (command === 'home') void view.webContents.loadURL(MARKET_PROFILES[this.activeRealm].homeUrl)
  }

  login(): void {
    const view = this.activeView || this.getOrCreateView(this.activeRealm)
    void view.webContents.loadURL(MARKET_PROFILES[this.activeRealm].loginUrl)
  }

  openCurrentExternal(): void {
    const url = this.activeView?.webContents.getURL()
    if (url && parseAllowedUrl(url, MARKET_PROFILES[this.activeRealm])) void shell.openExternal(url)
  }

  sendPageCommand(command: MarketPageCommand): Promise<void> {
    if (command === 'open-filter-drawer') {
      if (!this.activeView || this.activeView.webContents.isDestroyed()) return Promise.resolve()
      this.activeView.webContents.focus()
      this.activeView.webContents.send('market-page:command', command)
      return Promise.resolve()
    }
    // Search/clear must observe every queued filter mutation on the official
    // page instead of racing the renderer's last edit.
    return this.enqueueFilterOperation(async () => {
      if (!this.activeView || this.activeView.webContents.isDestroyed()) return
      this.activeView.webContents.send('market-page:command', command)
    })
  }

  closeFilterOverlays(): void {
    if (!this.activeView || this.activeView.webContents.isDestroyed()) return
    this.activeView.webContents.send('market-filter-picker:close')
  }

  async getFilterView(compact = false): Promise<MarketFilterView> {
    return this.enqueueFilterOperation(async () => this.readFilterView(compact))
  }

  async applyFilterMutation(mutation: MarketFilterMutation): Promise<MarketFilterView> {
    return this.enqueueFilterOperation(async () => {
      let command: OfficialFilterCommand
      switch (mutation.action) {
        case 'set-range':
          command = { action: 'set-range', token: mutation.token, textRange: { min: mutation.min, max: mutation.max } }
          break
        case 'set-weight':
          command = { action: 'set-weight', token: mutation.token, value: mutation.value }
          break
        case 'stat-toggle':
          command = { action: 'stat-toggle', token: mutation.token }
          break
        case 'set-text':
          command = { action: 'set-text', token: mutation.token, value: mutation.value }
          break
        case 'set-toggle':
          command = { action: 'set-toggle', token: mutation.token, checked: mutation.checked }
          break
        case 'set-select':
          command = { action: 'set-select', token: mutation.token, value: mutation.value }
          break
        case 'group-toggle':
        case 'group-remove':
        case 'stat-group-toggle':
        case 'stat-group-remove':
          command = { action: mutation.action, token: mutation.token }
          break
        case 'stat-group-add':
          command = { action: 'stat-group-add', key: mutation.key }
          break
        case 'stat-group-operator':
          command = { action: 'stat-group-operator', token: mutation.token, key: mutation.key }
          break
        case 'stat-group-range':
          command = { action: 'stat-group-range', token: mutation.token, textRange: { min: mutation.min, max: mutation.max } }
          break
        case 'prune-stats':
          command = { action: 'prune', statIds: mutation.statIds }
          break
        case 'ensure-instant-buyout':
          command = { action: 'ensure-instant-buyout' }
          break
        case 'select':
        case 'deselect':
          command = { action: mutation.action, token: mutation.token, key: mutation.key }
          break
        case 'stat-remove':
        case 'native-choice':
          command = { action: mutation.action, token: mutation.token }
          break
      }
      const result = await this.runFilterCommand(command)
      if (result === false) throw new Error('The official filter rejected this change. Review the current value and try again.')
      return this.readFilterView()
    })
  }

  private enqueueFilterOperation<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.filterOperationQueue.then(operation, operation)
    this.filterOperationQueue = next.then(() => undefined, () => undefined)
    return next
  }

  private filterPage(): WebContents {
    const contents = this.activeView?.webContents
    if (!contents || contents.isDestroyed()) throw new Error('The market page is not available.')
    let url: URL
    try {
      url = new URL(contents.getURL())
    } catch {
      throw new Error('Open the official market search before using enhanced filters.')
    }
    if (!['poe.game.qq.com', 'www.pathofexile.com', 'pathofexile.com'].includes(url.hostname)
      || !url.pathname.startsWith('/trade2')) {
      throw new Error('Enhanced filters are only available on the official trade search page.')
    }
    return contents
  }

  private async runFilterCommand(command: OfficialFilterCommand): Promise<unknown> {
    const contents = this.filterPage()
    const source = `(${runOfficialFilterCommand.toString()})(${JSON.stringify(command)})`
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        contents.executeJavaScript(source, true),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('The official filter did not respond. Refresh the market and try again.')), 12_000)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private async readFilterView(compact = false): Promise<MarketFilterView> {
    const result = await this.runFilterCommand({ action: 'view', compact })
    if (!result || typeof result !== 'object' || !('controls' in result)) {
      throw new Error('The official filter view could not be read.')
    }
    return this.enrichFilterView(result as MarketFilterView)
  }

  private async enrichFilterView(view: MarketFilterView): Promise<MarketFilterView> {
    const payload = this.translationProvider?.(this.language)
    const translator = payload ? new MarketPageTranslator(payload) : undefined
    const localize = (text: string | undefined, includeGame = true) =>
      text ? translator?.translate(text, includeGame) || text : ''
    const itemAliases = (text: string) => translator?.getItemSearchAliases(text) || []
    const localizedControlLabel = (control: MarketFilterControlView): string => {
      if (control.field === 'status') {
        return this.language === 'zh-rCN' ? '交易状态' : this.language === 'zh-rTW' ? '交易狀態'
          : this.language === 'ko-KR' ? '거래 상태' : 'Trade status'
      }
      return localize(control.label, control.tab === 'items')
    }
    const localizedContext = view.statContext
      ? {
          ...view.statContext,
          ...(view.statContext.categoryLabel
            ? { categoryLabel: localize(view.statContext.categoryLabel, false) }
            : {}),
          ...(view.statContext.rarityLabel
            ? { rarityLabel: localize(view.statContext.rarityLabel, false) }
            : {}),
          ...(view.statContext.selectionLabel
            ? { selectionLabel: localize(view.statContext.selectionLabel) }
            : {}),
        }
      : undefined
    let statData: MarketStatPickerData | undefined
    try {
      statData = await this.filterCatalogProvider?.statData(this.language, this.activeRealm)
    } catch {
      // The official candidates remain usable when the local stat catalog cannot load.
    }
    const statLabels = new Map(statData?.entries.map(([id, source, text]) => [id, { source, text }]) || [])
    const scope = resolveMarketStatScope(localizedContext, statData?.scopes)
    let itemCategories = new Map<string, string>()
    try {
      itemCategories = new Map(this.filterCatalogProvider?.itemCategories() || [])
    } catch {
      // Official item rows remain usable when the local base catalog cannot load.
    }
    const controls: MarketFilterControlView[] = view.controls.map((control): MarketFilterControlView => {
      if (control.kind === 'range') {
        return {
          ...control,
          label: localizedControlLabel(control),
          ...(control.group ? { group: localize(control.group, false) } : {}),
        }
      }
      if (control.kind === 'text') {
        return {
          ...control,
          label: localizedControlLabel(control),
          ...(control.group ? { group: localize(control.group, false) } : {}),
          ...(control.placeholder ? { placeholder: localize(control.placeholder, true) } : {}),
        }
      }
      if (control.kind === 'toggle') {
        return {
          ...control,
          label: localizedControlLabel(control),
          ...(control.group ? { group: localize(control.group, false) } : {}),
        }
      }
      if (control.kind === 'select') {
        return {
          ...control,
          label: localizedControlLabel(control),
          ...(control.group ? { group: localize(control.group, false) } : {}),
          options: control.options.map((option) => ({
            ...option,
            label: localize(option.label, true),
          })),
        }
      }
      const statCandidates = control.field === 'stats' && statData
        ? new Map(enrichMarketStatCandidates(control.options.map((option) => ({
            key: option.key,
            field: 'stats',
            value: option.value,
            source: option.source || option.label,
            text: option.label,
            group: option.group || '',
          })), statData, localize).map((candidate) => [candidate.key, candidate]))
        : undefined
      const options: MarketFilterOptionView[] = control.options.map((option) => {
        const stat = control.field === 'stats' ? statLabels.get(String(option.value ?? '')) : undefined
        const candidate = statCandidates?.get(option.key)
        const item = control.field === 'items' && option.item
          ? (() => {
              const category = itemCategories.get(option.item.type) || option.item.category || ''
              return {
                ...option.item,
                category,
                categoryLabel: option.group,
                equipment: /^(?:weapon|armour|accessory|jewel|flask)(?:\.|$)/.test(category),
              }
            })()
          : option.item
        const localizedItem = control.field === 'items'
          ? localizeOfficialItemCandidate({ ...option, source: option.source || option.label }, localize, itemAliases)
          : undefined
        return {
          ...option,
          label: localizedItem?.text || candidate?.text || stat?.text || localize(option.label),
          ...(option.source || stat?.source ? { source: option.source || stat!.source } : {}),
          ...(localizedItem?.aliases?.length ? { aliases: localizedItem.aliases } : {}),
          ...(candidate?.aliases?.length ? { aliases: candidate.aliases } : {}),
          ...(candidate?.affixes?.length ? { affixes: candidate.affixes } : {}),
          ...(candidate?.description ? { description: candidate.description } : {}),
          ...(item ? { item } : {}),
          ...(control.field === 'items' && item?.categoryLabel
            ? { group: localize(item.categoryLabel, false) }
            : option.group ? { group: localize(option.group, false) } : {}),
        }
      })
      return {
        ...control,
        label: localizedControlLabel(control),
        ...(control.group ? { group: localize(control.group, false) } : {}),
        ...(control.selectionLabel ? { selectionLabel: localize(control.selectionLabel) } : {}),
        options,
      }
    })
    const selectedStats = view.selectedStats.map((stat) => {
      const outsideScope = Boolean(scope.ids && !scope.ids.includes(stat.id))
      const statLabel = statLabels.get(stat.id)
      const localizedLabel = statLabel?.text
        ? localize(statLabel.text)
        : localize(stat.label)
      const description = findMarketNamedStatDescription(statData?.named,
        [stat.id, statLabel?.source, statLabel?.text, stat.label, localizedLabel, localize(stat.label)])
      const tiers = resolveMarketStatTiers(localizedContext, scope, statData?.scopes, stat.id)
        .map((tier) => ({
          id: tier.id,
          label: `T${tier.tier} · ${localize(tier.text).replace(/\s*\n\s*/g, ' / ')} · ${tier.searchMin}—${tier.searchMax}`,
          min: String(tier.searchMin),
          max: String(tier.searchMax),
        }))
      return {
        ...stat,
        label: localizedLabel,
        ...(description ? { description } : {}),
        ...(stat.group ? { group: localize(stat.group, false) } : {}),
        ...(outsideScope ? { outsideScope: true } : {}),
        ...(tiers.length ? { tiers } : {}),
      }
    })
    let statScopeLabel: string | undefined
    if (localizedContext?.item) {
      const item = localizedContext.selectionLabel
        || [localizedContext.item.name, localizedContext.item.type].filter(Boolean).join(' ')
      statScopeLabel = `${this.language === 'zh-rCN' ? '当前物品' : this.language === 'zh-rTW' ? '目前物品' : this.language === 'ko-KR' ? '현재 아이템' : 'Current item'} · ${localize(item)}`
    } else if (localizedContext?.category) {
      const category = localizedContext.categoryLabel || localizedContext.category
      statScopeLabel = `${this.language === 'zh-rCN' ? '当前类别' : this.language === 'zh-rTW' ? '目前類別' : this.language === 'ko-KR' ? '현재 유형' : 'Current category'} · ${localize(category, false)}`
    } else {
      statScopeLabel = this.language === 'zh-rCN' ? '全部物品词缀' : this.language === 'zh-rTW' ? '全部物品詞綴'
        : this.language === 'ko-KR' ? '모든 아이템 속성' : 'All item stats'
    }
    return {
      ...view,
      controls,
      groups: view.groups.map((group) => ({
        ...group,
        label: localize(group.label, false),
      })),
      selectedStats,
      statGroups: view.statGroups.map((group) => ({
        ...group,
        label: localize(group.label, false),
        ...(group.tip ? { tip: localize(group.tip, false) } : {}),
      })),
      statGroupOptions: view.statGroupOptions.map((option) => ({
        ...option,
        label: localize(option.label),
        ...(option.group ? { group: localize(option.group, false) } : {}),
        ...(option.aliases?.length ? { aliases: option.aliases.map((alias) => localize(alias)) } : {}),
      })),
      ...(localizedContext ? { statContext: localizedContext } : {}),
      statScope: {
        key: scope.key,
        kind: scope.kind,
        complete: scope.complete,
        ...(scope.ids ? { ids: scope.ids } : {}),
      },
      statScopeLabel,
      statScopeComplete: scope.complete,
    }
  }

  focusPageListing(listingId: string): void {
    if (!this.activeView || this.activeView.webContents.isDestroyed()) return
    this.activeView.webContents.send('market-page:focus-listing', listingId)
  }

  visitCurrentPageListing(listingId: string): void {
    if (!this.activeView || this.activeView.webContents.isDestroyed()) return
    this.activeView.webContents.send('market-page:visit-hideout', listingId)
  }

  openSource(realm: MarketRealm, value: string): void {
    const profile = MARKET_PROFILES[realm]
    const url = parseAllowedUrl(value, profile)
    if (!url) throw new Error('Invalid market source URL')
    this.setRealm(realm)
    const view = this.getOrCreateView(realm)
    void view.webContents.loadURL(url.toString())
  }

  async getState(): Promise<MarketViewState> {
    const view = this.activeView || this.getOrCreateView(this.activeRealm)
    return this.buildState(view, this.activeRealm)
  }

  getCurrentSearch(): MarketSearchReference | null {
    const contents = this.activeView?.webContents
    if (!contents || contents.isDestroyed()) return null
    return this.resolveSearchReference(contents, this.activeRealm)
  }

  private searchCaptureRequestId = 0

  captureCurrentSearch(): Promise<MarketSearchReference> {
    const realm = this.activeRealm
    return this.enqueueFilterOperation(async () => {
      if (realm !== this.activeRealm) throw new Error('The market realm changed. Try again.')
      const contents = this.filterPage()
      const requestId = ++this.searchCaptureRequestId
      let cleanup: (() => void) | undefined
      try {
        const search = await new Promise<OfficialSearchCapture>((resolve, reject) => {
          const onResult = (event: Electron.IpcMainEvent, channel: string, id: unknown, value: unknown, error: unknown) => {
            if (channel !== 'market-page:captured-search' || id !== requestId || event.senderFrame !== contents.mainFrame) return
            const result = value as Partial<OfficialSearchCapture> | null
            if (typeof result?.leagueId !== 'string' || typeof result.searchCode !== 'string'
              || typeof result.body !== 'string' || result.body.length > 500_000) {
              reject(new Error(typeof error === 'string' ? error : 'The official search did not return a valid query and code.'))
              return
            }
            resolve(result as OfficialSearchCapture)
          }
          const timer = setTimeout(() => reject(new Error('The official search did not respond.')), 12_000)
          cleanup = () => {
            clearTimeout(timer)
            contents.removeListener('ipc-message', onResult)
          }
          contents.on('ipc-message', onResult)
          contents.send('market-page:capture-search', requestId)
        })
        if (this.activeRealm !== realm || this.activeView?.webContents !== contents) {
          throw new Error('The market page changed. Try again.')
        }
        const host = new URL(MARKET_PROFILES[realm].homeUrl).hostname
        const url = `https://${host}/trade2/search/poe2/${encodeURIComponent(search.leagueId)}/${encodeURIComponent(search.searchCode)}`
        const reference = parseOfficialSearchUrl(url, realm)
        if (!reference) throw new Error('The official search returned an invalid search code.')
        const snapshot = createSearchQuerySnapshot(JSON.parse(search.body), 'official-page')
        return withSearchSnapshot(reference, snapshot)
      } finally {
        cleanup?.()
      }
    })
  }

  rememberGeneratedSearch(realm: MarketRealm, leagueId: string, searchCode: string, body: unknown): void {
    const generatedUrl =
      `https://${realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'}/trade2/search/poe2/${encodeURIComponent(leagueId)}/${encodeURIComponent(searchCode)}`
    const diagnostic = diagnoseOfficialSearchUrl(generatedUrl, realm)
    if (!diagnostic.ok) {
      const context = {
        realm,
        leagueLength: leagueId.length,
        searchIdLength: searchCode.length,
        issue: diagnostic.code,
        reason: diagnostic.reason,
      }
      console.error(`[Market search] generated reference rejected ${JSON.stringify(context)}`)
      this.logger?.error('market-search', 'reference-rejected', context)
      throw new Error(`Official trade search returned an invalid reference [${diagnostic.code}]: ${diagnostic.reason}`)
    }
    this.generatedSearches.set(`${realm}:${leagueId}:${searchCode}`, createSearchQuerySnapshot(body, 'superpoe-query'))
    while (this.generatedSearches.size > 100) this.generatedSearches.delete(this.generatedSearches.keys().next().value as string)
  }

  getRealmForSender(contents: WebContents): MarketRealm | null {
    for (const [realm, view] of this.views) {
      if (!view.webContents.isDestroyed() && view.webContents === contents) return realm
    }
    return null
  }

  ensureMonitoringView(realm: MarketRealm): void {
    const view = this.getOrCreateView(realm)
    void this.loadHomeIfNeeded(view, MARKET_PROFILES[realm])
  }

  sendMonitorSync(realm: MarketRealm, configs: Array<{ searchId: string; realm: MarketRealm; liveUrl: string }>): void {
    const view = this.getOrCreateView(realm)
    if (!view.webContents.isDestroyed()) view.webContents.send('market-monitor:sync', configs)
  }

  async fetchListing(ref: MarketDomListingRef): Promise<unknown> {
    if (!MARKET_ID_PATTERN.test(ref.listingId)
      || (ref.queryId != null && !isValidSearchCode(ref.queryId))) {
      throw new Error('Invalid official trade listing reference')
    }
    const origin = ref.realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    const query = ref.queryId ? `?query=${encodeURIComponent(ref.queryId)}&realm=poe2` : '?realm=poe2'
    return this.requestJson(ref.realm,
      `${origin}/api/trade2/fetch/${encodeURIComponent(ref.listingId)}${query}`,
      { credentials: 'include', headers: { Accept: 'application/json' } },
    )
  }

  async fetchListings(realm: MarketRealm, listingIds: string[], searchCode: string): Promise<unknown> {
    const ids = [...new Set(listingIds)].filter((id) => MARKET_ID_PATTERN.test(id)).slice(0, 10)
    if (!ids.length || !isValidSearchCode(searchCode)) throw new Error('Invalid official trade fetch request')
    const origin = realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    return this.requestJson(realm,
      `${origin}/api/trade2/fetch/${ids.map(encodeURIComponent).join(',')}?query=${encodeURIComponent(searchCode)}&realm=poe2`,
      { credentials: 'include', headers: { Accept: 'application/json' } },
    )
  }

  async fetchLiveResult(realm: MarketRealm, resultToken: string, searchCode: string): Promise<unknown> {
    if (resultToken.length > 4_096 || !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/.test(resultToken)
      || !isValidSearchCode(searchCode)) throw new Error('Invalid official live result token')
    const origin = realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    return this.requestJson(realm,
      `${origin}/api/trade2/fetch/${encodeURIComponent(resultToken)}?query=${encodeURIComponent(searchCode)}&realm=poe2`,
      { credentials: 'include', headers: { Accept: 'application/json' } },
    )
  }

  async visitHideout(ref: MarketDomListingRef): Promise<MarketVisitHideoutResult> {
    const payload = await this.fetchListing(ref)
    const result = payload && typeof payload === 'object' && Array.isArray((payload as { result?: unknown }).result)
      ? (payload as { result: unknown[] }).result[0]
      : undefined
    const listing = result && typeof result === 'object' && (result as { listing?: unknown }).listing
    const token = listing && typeof listing === 'object' && typeof (listing as { hideout_token?: unknown }).hideout_token === 'string'
      ? (listing as { hideout_token: string }).hideout_token
      : undefined
    if (!token) throw new Error('This listing does not provide a hideout token')
    const origin = ref.realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    try {
      await this.requestJson(ref.realm, `${origin}/api/trade2/whisper`, {
        method: 'POST', credentials: 'include',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ token }),
      })
      return { ok: true }
    } catch (error) {
      if (isGameOfflineVisitError(error)) return { ok: false, reason: 'game-offline' }
      throw error
    }
  }

  fetchStats(realm: MarketRealm): Promise<unknown> {
    const origin = realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    return this.requestJson(realm, `${origin}/api/trade2/data/stats`, {
      credentials: 'include', headers: { Accept: 'application/json' },
    })
  }

  fetchLeagues(realm: MarketRealm): Promise<unknown> {
    const origin = realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    return this.requestJson(realm, `${origin}/api/trade2/data/leagues`, {
      credentials: 'include', headers: { Accept: 'application/json' },
    })
  }

  search(realm: MarketRealm, leagueId: string, query: unknown): Promise<unknown> {
    if (!leagueId || leagueId.length > 128 || /[/?#\\]/.test(leagueId)) throw new Error('Invalid trade league')
    const body = JSON.stringify(query)
    if (body.length > 500_000) throw new Error('Trade query is too large')
    const origin = realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    return this.requestJson(realm, `${origin}/api/trade2/search/poe2/${encodeURIComponent(leagueId)}`, {
      method: 'POST', credentials: 'include', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body,
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.clearPendingSearchFocus()
    this.visible = false
    this.detach()
    for (const view of this.views.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
    this.views.clear()
    this.activeView = null
  }

  private getOrCreateView(realm: MarketRealm): WebContentsView {
    const existing = this.views.get(realm)
    if (existing && !existing.webContents.isDestroyed()) return existing

    const profile = MARKET_PROFILES[realm]
    const view = new WebContentsView({
      webPreferences: {
        preload: marketPreloadPath,
        partition: profile.partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    })
    view.setBackgroundColor('#040404')
    this.configureWebContents(view.webContents, profile)
    view.webContents.on('did-finish-load', () => {
      this.consumePendingSearchFocus(view.webContents)
      this.sendLanguage(view.webContents)
    })
    this.views.set(realm, view)
    return view
  }

  private sendLanguage(contents: WebContents): void {
    if (contents.isDestroyed()) return
    try {
      contents.send('market-enhancement:set-language', this.translationProvider?.(this.language) || {
        schemaVersion: 1,
        language: this.language,
        enabled: false,
        source: 'disabled',
        uiPairs: [],
        gamePairs: [],
      } satisfies MarketPageTranslationPayload)
    } catch {
      // A page may be closing while the global language preference changes.
    }
  }

  private configureWebContents(contents: WebContents, profile: MarketRealmProfile): void {
    const publish = () => void this.publishStateFor(contents, profile.realm)
    const userAgent = contents.getUserAgent()
    let navigationStartedAt: number | undefined
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const clearStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer)
      stallTimer = undefined
    }
    const finishNavigationLog = (event: string, extra?: Record<string, unknown>) => {
      clearStallTimer()
      const durationMs = navigationStartedAt == null ? undefined : Date.now() - navigationStartedAt
      navigationStartedAt = undefined
      this.logger?.info('market-browser', event, {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
        title: contents.getTitle(),
        ...(durationMs == null ? {} : { durationMs }),
        ...extra,
      })
    }
    this.logger?.info('market-browser', 'user-agent', {
      realm: profile.realm,
      userAgent,
      networkOnline: net.isOnline(),
    })
    void contents.session.resolveProxy(profile.homeUrl).then((proxy) => {
      this.logger?.info('market-browser', 'proxy-resolved', {
        realm: profile.realm,
        proxy,
      })
    }).catch((error: unknown) => {
      this.logger?.warn('market-browser', 'proxy-resolution-failed', {
        realm: profile.realm,
        error: errorDetails(error),
      })
    })
    void contents.session.cookies.get({ url: profile.homeUrl }).then((cookies) => {
      const names = cookies.map((cookie) => cookie.name)
      this.logger?.info('market-browser', 'cookie-summary', {
        realm: profile.realm,
        count: cookies.length,
        hasPoeSession: names.includes('POESESSID'),
        hasCloudflareClearance: names.some((name) => /^(?:cf_clearance|__cf_bm)$/i.test(name)),
      })
    }).catch((error: unknown) => {
      this.logger?.warn('market-browser', 'cookie-summary-failed', {
        realm: profile.realm,
        error: errorDetails(error),
      })
    })
    this.bindEscape(contents)

    contents.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return
      clearStallTimer()
      navigationStartedAt = Date.now()
      this.logger?.info('market-browser', 'navigation-started', {
        realm: profile.realm,
        url: loggableMarketUrl(url),
      })
      stallTimer = setTimeout(() => {
        if (contents.isDestroyed() || !contents.isLoading()) return
        this.logger?.warn('market-browser', 'navigation-stalled', {
          realm: profile.realm,
          url: loggableMarketUrl(contents.getURL()),
          title: contents.getTitle(),
          elapsedMs: navigationStartedAt == null ? undefined : Date.now() - navigationStartedAt,
        })
      }, MARKET_LOAD_STALL_LOG_MS)
    })
    contents.on('did-start-loading', () => {
      publish()
      this.logger?.info('market-browser', 'loading-started', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
      })
    })
    contents.on('did-stop-loading', () => {
      publish()
      this.logger?.info('market-browser', 'loading-stopped', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
        title: contents.getTitle(),
      })
      if (navigationStartedAt != null) finishNavigationLog('navigation-stopped')
    })
    contents.on('did-navigate', () => {
      publish()
      this.logger?.info('market-browser', 'navigation-committed', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
        elapsedMs: navigationStartedAt == null ? undefined : Date.now() - navigationStartedAt,
      })
    })
    contents.on('did-navigate-in-page', publish)
    contents.on('page-title-updated', (_event, title) => {
      publish()
      this.logger?.info('market-browser', 'title-changed', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
        title,
      })
      if (!/(?:just a moment|attention required|access denied)/i.test(title)) return
      this.logger?.warn('market-browser', 'challenge-page-detected', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
        title,
      })
    })
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      clearStallTimer()
      const durationMs = isMainFrame && navigationStartedAt != null ? Date.now() - navigationStartedAt : undefined
      if (isMainFrame) navigationStartedAt = undefined
      if (code !== -3) {
        this.logger?.warn('market-browser', 'navigation-failed', {
          realm: profile.realm,
          code,
          description,
          url: loggableMarketUrl(url),
          isMainFrame,
          ...(durationMs == null ? {} : { durationMs }),
        })
      }
      if (isMainFrame) {
        const message = errorMessage(code, description)
        if (message) void this.publishStateFor(contents, profile.realm, message)
      }
    })
    contents.on('did-fail-provisional-load', (_event, code, description, url, isMainFrame) => {
      if (code === -3) return
      this.logger?.warn('market-browser', 'provisional-navigation-failed', {
        realm: profile.realm,
        code,
        description,
        url: loggableMarketUrl(url),
        isMainFrame,
      })
    })
    contents.on('console-message', (details, level, message, line, sourceId) => {
      const modernDetails = details as unknown as {
        message?: unknown
        level?: unknown
        lineNumber?: unknown
        sourceId?: unknown
      }
      const severity = modernDetails.level
      if (!/^(?:warning|error)$/i.test(String(severity)) && level < 2) return
      const messageText = typeof modernDetails.message === 'string' ? modernDetails.message : message
      const lineNumber = typeof modernDetails.lineNumber === 'number' ? modernDetails.lineNumber : line
      const source = typeof modernDetails.sourceId === 'string' ? modernDetails.sourceId : sourceId
      this.logger?.warn('market-browser', 'page-console', {
        realm: profile.realm,
        level: severity ?? level,
        message: messageText.slice(0, 800),
        line: lineNumber,
        sourceUrl: loggableMarketUrl(source),
      })
    })
    contents.on('did-frame-navigate', (_event, url, httpResponseCode, httpStatusText, isMainFrame) => {
      let parsed: URL
      try { parsed = new URL(url) } catch { return }
      if (isMainFrame && httpResponseCode < 400) return
      if (!profile.isAllowedUrl(parsed) && !isCloudflareRequestUrl(parsed) && httpResponseCode < 400) return
      this.logger?.info('market-browser', 'frame-navigation', {
        realm: profile.realm,
        url: loggableMarketUrl(url),
        httpResponseCode,
        httpStatusText,
        isMainFrame,
      })
    })
    contents.on('dom-ready', () => {
      this.logger?.info('market-browser', 'dom-ready', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
        title: contents.getTitle(),
      })
    })
    contents.on('did-frame-finish-load', (_event, isMainFrame) => {
      this.logger?.info('market-browser', 'frame-finished-loading', {
        realm: profile.realm,
        isMainFrame,
        url: loggableMarketUrl(contents.getURL()),
      })
    })
    contents.on('render-process-gone', (_event, details) => {
      clearStallTimer()
      this.logger?.error('market-browser', 'render-process-gone', {
        realm: profile.realm,
        reason: details.reason,
        exitCode: details.exitCode,
      })
    })
    contents.on('unresponsive', () => {
      this.logger?.warn('market-browser', 'unresponsive', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
      })
    })
    contents.on('responsive', () => {
      this.logger?.info('market-browser', 'responsive', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
      })
    })
    contents.on('preload-error', (_event, preloadPath, error) => {
      this.logger?.error('market-browser', 'preload-error', {
        realm: profile.realm,
        preloadPath,
        error: errorDetails(error),
      })
    })
    contents.on('destroyed', clearStallTimer)
    contents.on('did-finish-load', () => {
      this.logger?.info('market-browser', 'document-finished-loading', {
        realm: profile.realm,
        url: loggableMarketUrl(contents.getURL()),
        title: contents.getTitle(),
      })
      if (navigationStartedAt != null) finishNavigationLog('navigation-finished')
    })

    const guardNavigation = (event: Electron.Event, url: string) => {
      if (parseAllowedUrl(url, profile)) return
      event.preventDefault()
      this.logger?.warn('market-browser', 'navigation-blocked', {
        realm: profile.realm,
        url: loggableMarketUrl(url),
      })
      if (/^https:/i.test(url)) void shell.openExternal(url)
    }
    contents.on('will-navigate', (event, url) => {
      this.logger?.info('market-browser', 'navigation-requested', {
        realm: profile.realm,
        url: loggableMarketUrl(url),
      })
      guardNavigation(event, url)
    })
    contents.on('will-redirect', (event, url) => {
      this.logger?.info('market-browser', 'navigation-redirected', {
        realm: profile.realm,
        url: loggableMarketUrl(url),
      })
      guardNavigation(event, url)
    })

    contents.setWindowOpenHandler(({ url }) => {
      this.logger?.info('market-browser', 'popup-requested', {
        realm: profile.realm,
        url: loggableMarketUrl(url),
        allowed: Boolean(parseAllowedUrl(url, profile)),
      })
      if (!parseAllowedUrl(url, profile)) {
        if (/^https:/i.test(url)) void shell.openExternal(url)
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: this.window,
          autoHideMenuBar: true,
          width: 860,
          height: 760,
          webPreferences: {
            partition: profile.partition,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
          },
        },
      }
    })

    contents.on('did-create-window', (childWindow) => {
      const childContents = childWindow.webContents
      this.bindEscape(childContents)
      this.logger?.info('market-browser', 'child-window-created', {
        realm: profile.realm,
        userAgent: childContents.getUserAgent(),
      })
      childContents.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
        if (!isMainFrame || isInPlace) return
        this.logger?.info('market-browser', 'child-navigation-started', {
          realm: profile.realm,
          url: loggableMarketUrl(url),
        })
      })
      childContents.on('did-finish-load', () => {
        this.logger?.info('market-browser', 'child-document-finished-loading', {
          realm: profile.realm,
          url: loggableMarketUrl(childContents.getURL()),
          title: childContents.getTitle(),
        })
      })
      childContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
        if (code === -3) return
        this.logger?.warn('market-browser', 'child-navigation-failed', {
          realm: profile.realm,
          code,
          description,
          url: loggableMarketUrl(url),
          isMainFrame,
        })
      })
      childContents.on('render-process-gone', (_event, details) => {
        this.logger?.error('market-browser', 'child-render-process-gone', {
          realm: profile.realm,
          reason: details.reason,
          exitCode: details.exitCode,
        })
      })
      childContents.on('unresponsive', () => {
        this.logger?.warn('market-browser', 'child-unresponsive', {
          realm: profile.realm,
          url: loggableMarketUrl(childContents.getURL()),
        })
      })
      childContents.on('will-navigate', (event, url) => {
        this.logger?.info('market-browser', 'child-navigation-requested', {
          realm: profile.realm,
          url: loggableMarketUrl(url),
        })
        guardNavigation(event, url)
      })
      childContents.on('will-redirect', (event, url) => {
        this.logger?.info('market-browser', 'child-navigation-redirected', {
          realm: profile.realm,
          url: loggableMarketUrl(url),
        })
        guardNavigation(event, url)
      })
      childContents.setWindowOpenHandler(({ url }) => {
        const allowed = Boolean(parseAllowedUrl(url, profile))
        this.logger?.info('market-browser', 'child-popup-requested', {
          realm: profile.realm,
          url: loggableMarketUrl(url),
          allowed,
        })
        if (allowed) return { action: 'allow' }
        if (/^https:/i.test(url)) void shell.openExternal(url)
        return { action: 'deny' }
      })
      childWindow.on('closed', () => publish())
    })

    contents.session.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
      const granted = isTrustedStoragePermission(permission, requestingOrigin, profile)
      if (permission === 'storage-access' || permission === 'top-level-storage-access') {
        this.logger?.info('market-browser', 'permission-check', {
          realm: profile.realm,
          permission,
          requestingOrigin: loggableMarketUrl(requestingOrigin),
          granted,
        })
      }
      return granted
    })
    contents.session.setPermissionRequestHandler((_webContents, permission, callback, details) => {
      const requestingUrl = typeof details?.requestingUrl === 'string' ? details.requestingUrl : contents.getURL()
      const granted = isTrustedStoragePermission(permission, requestingUrl, profile)
      this.logger?.info('market-browser', 'permission-request', {
        realm: profile.realm,
        permission,
        requestingUrl: loggableMarketUrl(requestingUrl),
        granted,
      })
      callback(granted)
    })
    const apiOrigin = profile.realm === 'cn' ? 'https://poe.game.qq.com' : 'https://www.pathofexile.com'
    const liveEndpoint = marketLiveEndpoint(profile.realm)
    contents.session.webRequest.onHeadersReceived({ urls: ['*://*/*', `${liveEndpoint}/*`] }, (details, callback) => {
      try {
        if (details.resourceType === 'webSocket' && details.url.startsWith(`${liveEndpoint}/`)) {
          if (details.statusCode === 401 && details.webContentsId === contents.id && !contents.isDestroyed()) {
            contents.send('market-monitor:handshake-unauthorized', details.url)
          }
          return
        }
        const url = new URL(details.url)
        if ((!profile.isAllowedUrl(url) && !isCloudflareRequestUrl(url)) || details.statusCode < 400) return
        this.logger?.warn('market-browser', 'request-http-error', {
          realm: profile.realm,
          statusCode: details.statusCode,
          statusLine: details.statusLine,
          method: details.method,
          resourceType: details.resourceType,
          url: loggableMarketUrl(details.url),
        })
      } catch {
        // Malformed request URLs still need to continue through the network layer.
      } finally {
        callback({})
      }
    })
    contents.session.webRequest.onErrorOccurred({ urls: ['*://*/*'] }, (details) => {
      let url: URL
      try {
        url = new URL(details.url)
      } catch {
        return
      }
      if ((!profile.isAllowedUrl(url) && !isCloudflareRequestUrl(url)) || details.error === 'net::ERR_ABORTED') return
      this.logger?.warn('market-browser', 'request-network-error', {
        realm: profile.realm,
        error: details.error,
        method: details.method,
        resourceType: details.resourceType,
        fromCache: details.fromCache,
        url: loggableMarketUrl(details.url),
      })
    })
    contents.session.webRequest.onBeforeRequest({ urls: [`${apiOrigin}/api/trade2/search/poe2/*`] }, (details, callback) => {
      try {
        if (details.method !== 'POST' || details.webContentsId !== contents.id) return callback({})
        const apiUrl = new URL(details.url)
        const encodedLeague = apiUrl.pathname.match(/^\/api\/trade2\/search\/poe2\/([^/]+)$/)?.[1]
        const bytes = details.uploadData?.length === 1 ? details.uploadData[0].bytes : undefined
        if (!encodedLeague || !bytes || bytes.byteLength > 500_000) return callback({})
        const leagueId = decodeURIComponent(encodedLeague)
        const snapshot = createSearchQuerySnapshot(JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown, 'official-page')
        this.recentOfficialQueries.set(profile.realm, { webContentsId: contents.id, leagueId, snapshot, capturedAt: Date.now() })
      } catch { /* An ambiguous or malformed body remains code-only. */ }
      callback({})
    })
    contents.session.webRequest.onCompleted({ urls: [`${apiOrigin}/api/trade2/search/poe2/*`] }, (details) => {
      if (details.method !== 'POST' || details.webContentsId !== contents.id || details.statusCode >= 400) return
      if (contents !== this.activeView?.webContents || !this.visible) return
      this.focusMarketResults()
    })
    contents.session.cookies.on('changed', (_event, cookie, _cause, removed) => {
      if (!this.credentialStore.matches(profile.realm, cookie)) return
      if (removed) this.credentialStore.remove(profile.realm)
      else this.credentialStore.save(profile.realm, cookie)
      this.sessionStates.delete(profile.realm)
      publish()
    })
  }

  private async loadHomeIfNeeded(view: WebContentsView, profile: MarketRealmProfile): Promise<void> {
    await this.ensureSessionRestored(view.webContents, profile)
    if (!view.webContents.getURL() && !view.webContents.isLoading()) {
      this.logger?.info('market-browser', 'home-load-requested', {
        realm: profile.realm,
        url: loggableMarketUrl(profile.homeUrl),
      })
      const startedAt = Date.now()
      await view.webContents.loadURL(profile.homeUrl).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        this.logger?.error('market-browser', 'load-url-failed', {
          realm: profile.realm,
          url: loggableMarketUrl(profile.homeUrl),
          durationMs: Date.now() - startedAt,
          error: errorDetails(error),
        })
        void this.publishState(view, profile.realm, message)
      })
    }
  }

  private attach(view: WebContentsView): void {
    if (this.disposed || !this.visible || this.window.isDestroyed() || view.webContents.isDestroyed()) return
    if (!this.attached) {
      this.window.contentView.addChildView(view)
      this.attached = true
    }
    this.setViewVisible(view, !this.dialogOpen)
    view.setBounds(this.bounds)
  }

  private hideActiveView(): void {
    if (!this.activeView || this.activeView.webContents.isDestroyed()) return
    this.setViewVisible(this.activeView, false)
    this.activeView.setBounds({ x: 0, y: 0, width: 1, height: 1 })
  }

  private setViewVisible(view: WebContentsView, visible: boolean): void {
    const setVisible = (view as WebContentsView & { setVisible?: (value: boolean) => void }).setVisible
    setVisible?.call(view, visible)
  }

  private detach(): void {
    if (!this.activeView || !this.attached) return
    const view = this.activeView
    this.attached = false
    if (this.window.isDestroyed() || view.webContents.isDestroyed()) return
    this.window.contentView.removeChildView(view)
  }

  private bindEscape(contents: WebContents): void {
    let filterPickerOpen = false
    let filterPresentation: MarketFilterPickerState['presentation'] = 'drawer'
    contents.on('ipc-message', (event, channel, value) => {
      if (event.senderFrame !== contents.mainFrame) return
      if (channel !== 'market-filter-picker:state') return
      const state = typeof value === 'boolean'
        ? { open: value, presentation: 'drawer' as const, reason: value ? 'opened' as const : 'closed' as const }
        : value && typeof value === 'object' && !Array.isArray(value)
          && typeof (value as { open?: unknown }).open === 'boolean'
          && (value as { presentation?: unknown }).presentation === 'drawer'
          ? value as MarketFilterPickerState
          : undefined
      if (!state) return
      try {
        const url = new URL(contents.getURL())
        if (['poe.game.qq.com', 'www.pathofexile.com', 'pathofexile.com'].includes(url.hostname)
          && url.pathname.startsWith('/trade2')) {
          filterPickerOpen = state.open
          filterPresentation = state.presentation
          this.emitFilterPickerState(state)
        }
      } catch { /* A blank or closing view has no picker. */ }
    })
    contents.on('did-start-navigation', (_event, _url, _inPlace, mainFrame) => {
      if (!mainFrame) return
      if (filterPickerOpen) {
        this.emitFilterPickerState({ open: false, presentation: filterPresentation, reason: 'closed' })
      }
      filterPickerOpen = false
    })
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isAutoRepeat || (input.key !== 'Escape' && input.code !== 'Escape')) return
      if (input.alt || input.control || input.meta || input.shift) return
      if (this.handleWindowEscape?.()) {
        event.preventDefault()
        return
      }
      if (filterPickerOpen) return
      if (this.handleEscape()) event.preventDefault()
    })
  }

  private async publishStateFor(contents: WebContents, realm: MarketRealm, error?: string): Promise<void> {
    const view = this.views.get(realm)
    if (!view || view.webContents !== contents || contents.isDestroyed()) return
    await this.publishState(view, realm, error)
  }

  private async publishState(view: WebContentsView, realm: MarketRealm, error?: string): Promise<void> {
    if (realm !== this.activeRealm || view.webContents.isDestroyed()) return
    const revision = ++this.stateRevision
    const state = await this.buildState(view, realm, error)
    if (revision !== this.stateRevision || realm !== this.activeRealm || view.webContents.isDestroyed()) return
    this.emitState(state)
  }

  private async buildState(view: WebContentsView, realm: MarketRealm, error?: string): Promise<MarketViewState> {
    const contents = view.webContents
    const currentSearch = this.resolveSearchReference(contents, realm)
    return {
      realm,
      url: contents.getURL(),
      title: contents.getTitle(),
      loading: contents.isLoading(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      sessionStatus: await this.resolveSessionStatus(contents, MARKET_PROFILES[realm]),
      ...(currentSearch ? { currentSearch } : {}),
      ...(error ? { error } : {}),
    }
  }

  private resolveSearchReference(contents: WebContents, realm: MarketRealm): MarketSearchReference | null {
    const reference = parseOfficialSearchUrl(contents.getURL(), realm)
    if (!reference) return null
    const generated = this.generatedSearches.get(`${realm}:${reference.leagueId}:${reference.searchCode}`)
    if (generated) return withSearchSnapshot(reference, generated)
    const recent = this.recentOfficialQueries.get(realm)
    if (recent && recent.webContentsId === contents.id && recent.leagueId === reference.leagueId && Date.now() - recent.capturedAt <= 120_000) {
      return withSearchSnapshot(reference, recent.snapshot)
    }
    return reference
  }

  private async resolveSessionStatus(contents: WebContents, profile: MarketRealmProfile): Promise<MarketViewState['sessionStatus']> {
    await this.ensureSessionRestored(contents, profile)
    const cached = this.sessionStates.get(profile.realm)
    if (cached && Date.now() - cached.checkedAt < 30_000) return cached.status
    const pending = this.sessionChecks.get(profile.realm)
    if (pending) return pending

    const check = (async (): Promise<MarketViewState['sessionStatus']> => {
      const cookies = await contents.session.cookies.get({ name: 'POESESSID' }).catch(() => [])
      if (!cookies.length) return 'anonymous'
      try {
        const response = await contents.session.fetch(profile.profileUrl, {
          credentials: 'include',
          redirect: 'manual',
        })
        if (response.ok) return 'valid'
        if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
          this.credentialStore.remove(profile.realm)
          return 'anonymous'
        }
        this.logger?.warn('market-browser', 'session-check-unexpected-status', {
          realm: profile.realm,
          status: response.status,
        })
        return 'unknown'
      } catch (error) {
        this.logger?.warn('market-browser', 'session-check-failed', {
          realm: profile.realm,
          error: errorDetails(error),
        })
        return 'unknown'
      }
    })()
    this.sessionChecks.set(profile.realm, check)
    try {
      const status = await check
      this.sessionStates.set(profile.realm, { status, checkedAt: Date.now() })
      return status
    } finally {
      this.sessionChecks.delete(profile.realm)
    }
  }

  private ensureSessionRestored(contents: WebContents, profile: MarketRealmProfile): Promise<void> {
    const existing = this.sessionRestores.get(profile.realm)
    if (existing) return existing
    const restore = (async () => {
      let restored = false
      let restoreTimer: ReturnType<typeof setTimeout> | undefined
      try {
        restored = await Promise.race([
          this.credentialStore.restore(profile.realm, contents.session.cookies),
          new Promise<boolean>((resolve) => {
            restoreTimer = setTimeout(() => {
              this.logger?.warn('market-browser', 'session-restore-timed-out', {
                realm: profile.realm,
                timeoutMs: MARKET_SESSION_RESTORE_TIMEOUT_MS,
              })
              resolve(false)
            }, MARKET_SESSION_RESTORE_TIMEOUT_MS)
          }),
        ])
      } catch (error) {
        this.logger?.warn('market-browser', 'session-restore-failed', {
          realm: profile.realm,
          error: errorDetails(error),
        })
      } finally {
        if (restoreTimer) clearTimeout(restoreTimer)
      }
      if (restored) return
      const existingCookies = await contents.session.cookies.get({ name: 'POESESSID' }).catch(() => [])
      for (const cookie of existingCookies) {
        try {
          this.credentialStore.save(profile.realm, cookie)
        } catch (error) {
          this.logger?.warn('market-browser', 'session-save-failed', {
            realm: profile.realm,
            error: errorDetails(error),
          })
        }
      }
    })()
    this.sessionRestores.set(profile.realm, restore)
    return restore
  }

  private async requestJson(realm: MarketRealm, url: string, init: RequestInit): Promise<unknown> {
    const view = this.views.get(realm) || this.getOrCreateView(realm)
    if (view.webContents.isDestroyed()) throw new Error('Market session is unavailable')
    await this.ensureSessionRestored(view.webContents, MARKET_PROFILES[realm])
    const retryable = isReadOnlyTradeRequest(url)
    const action = /\/api\/trade2\/search\//.test(url)
      ? 'search'
      : /\/api\/trade2\/fetch\//.test(url)
        ? 'fetch'
        : /\/api\/trade2\/whisper/.test(url)
          ? 'whisper'
          : 'reference-data'
    for (let attempt = 0; attempt <= TRADE_REQUEST_MAX_RETRIES; attempt += 1) {
      try {
        const response = await view.webContents.session.fetch(url, init)
        const text = await response.text()
        if (process.env.ELECTRON_RENDERER_URL && /\/api\/trade2\/(fetch|whisper)(?:\/|$)/.test(url)) {
          console.info(`[Market API] ${init.method || 'GET'} ${url} status=${response.status} bytes=${text.length}`)
        }
        if (!response.ok) {
          let detail: string | undefined
          try {
            const payload = JSON.parse(text) as { error?: unknown; message?: unknown }
            const error = payload.error && typeof payload.error === 'object' ? payload.error as { message?: unknown } : undefined
            const message = error?.message ?? payload.message ?? (typeof payload.error === 'string' ? payload.error : undefined)
            if (typeof message === 'string') detail = message
          } catch {
            const compact = text.replace(/\s+/g, ' ').trim()
            if (compact && !/^<!doctype html/i.test(compact)) detail = compact.slice(0, 240)
          }
          this.logger?.warn('market-api', 'response-error', { action, status: response.status, attempt: attempt + 1, ...(detail ? { detail } : {}) })
          if (retryable && attempt < TRADE_REQUEST_MAX_RETRIES && TRADE_REQUEST_RETRYABLE_STATUS.has(response.status)) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs(attempt, response.headers.get('retry-after'))))
            continue
          }
          throw new OfficialTradeRequestError(response.status, detail)
        }
        if (text.length > 5_000_000) throw new Error('Official trade response is too large')
        // The whisper endpoint can acknowledge a request with 204 or an empty
        // body. It is still a successful HTTP response and must not be parsed as
        // JSON, otherwise a sent whisper is reported as a validation failure.
        if (!text.trim()) return null
        const payload = JSON.parse(text) as unknown
        if (action === 'search') {
          const root = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
          const rawId = root.id
          this.logger?.info('market-api', 'search-response', {
            status: response.status,
            bytes: text.length,
            idType: rawId == null ? String(rawId) : Array.isArray(rawId) ? 'array' : typeof rawId,
            ...(typeof rawId === 'string' ? { idLength: rawId.length } : {}),
            ...(typeof root.total === 'number' ? { total: root.total } : {}),
            resultCount: Array.isArray(root.result) ? root.result.length : 0,
          })
        }
        return payload
      } catch (error) {
        if (retryable && attempt < TRADE_REQUEST_MAX_RETRIES && !(error instanceof OfficialTradeRequestError)) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs(attempt, null)))
          continue
        }
        this.logger?.error('market-api', 'request-failed', { action, attempt: attempt + 1, error })
        throw error
      }
    }
    throw new Error('Official trade request could not be completed')
  }
}
