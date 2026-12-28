import { BrowserWindow, shell, WebContentsView, type Rectangle, type WebContents } from 'electron'
import { readPoeNinjaExport } from './poeNinjaCharacterPage.js'
import { parsePoeNinjaCharacterUrl } from './poeNinjaClient.js'

import type {
  ReferenceBrowserState,
  ReferenceCategory,
  ReferenceConnectionStatus,
  ReferenceNavigationCommand,
  ReferencePoeNinjaImportEvent,
  ReferenceSiteConfig,
  ReferenceTabState,
} from '../src/types/reference.js'

export type { ReferenceNavigationCommand, ReferenceSiteConfig, ReferenceSiteId } from '../src/types/reference.js'

const HOME_TAB_ID = 'home'
const REFERENCE_PARTITION = 'persist:superpoe-reference'
const MAX_REFERENCE_SITE_NAME_LENGTH = 80
const MAX_REFERENCE_SITE_URL_LENGTH = 2_048
const POE_NINJA_IMPORT_SCHEME = 'superpoe:'
const POE_NINJA_IMPORT_HOST = 'import-poe-ninja'
const POE_NINJA_IMPORT_RESET_SCRIPT = "document.getElementById('superpoe-poe-ninja-import')?.remove()"
const REFERENCE_CATEGORIES: readonly ReferenceCategory[] = ['builds', 'database', 'trade', 'tools', 'official', 'custom']

function isReferenceCategory(value: unknown): value is ReferenceCategory {
  return typeof value === 'string' && REFERENCE_CATEGORIES.includes(value as ReferenceCategory)
}

function isPoeNinjaReferenceSite(siteId: string | undefined): boolean {
  return siteId === 'ninja' || siteId === 'poe-ninja'
}

function isSamePoeNinjaCharacter(sourceUrl: string, currentUrl: string): boolean {
  try {
    const expected = parsePoeNinjaCharacterUrl(sourceUrl)
    const current = parsePoeNinjaCharacterUrl(currentUrl)
    if (expected.account !== current.account || expected.league !== current.league || expected.character !== current.character) return false
    return new URL(sourceUrl).search === new URL(currentUrl).search
  } catch {
    return false
  }
}

const POE_NINJA_IMPORT_SCRIPT = String.raw`(() => {
  const hostId = 'superpoe-poe-ninja-import'
  const segments = location.pathname.split('/').filter(Boolean)
  const hasPassiveTreeSuffix = segments.length === 7 && segments[6] === 'passive-tree'
  const isProfileCharacter = (segments.length === 6 || hasPassiveTreeSuffix) && segments[0] === 'poe2' && segments[1] === 'profile' && segments[4] === 'character'
  const isBuildCharacter = (segments.length === 6 || hasPassiveTreeSuffix) && segments[0] === 'poe2' && segments[1] === 'builds' && segments[3] === 'character'
  const existing = document.getElementById(hostId)
  if (!isProfileCharacter && !isBuildCharacter) {
    existing?.remove()
    return
  }
  if (existing) return

  const host = document.createElement('div')
  host.id = hostId
  host.style.position = 'fixed'
  host.style.top = '18px'
  host.style.right = '18px'
  host.style.zIndex = '2147483647'
  host.style.fontFamily = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
  const shadow = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = '.import-button { align-items: center; background: linear-gradient(135deg, #080808, #141414 58%, #080808); border: 1px solid #5b5b5b; border-radius: 5px; box-shadow: 0 0 0 1px rgba(195, 195, 195, .10), 0 0 14px rgba(195, 195, 195, .12), 0 5px 20px rgba(0, 0, 0, .52); color: #f1f1f1; cursor: pointer; display: inline-flex; font: 600 14px/1 system-ui, sans-serif; gap: 8px; letter-spacing: .02em; padding: 11px 15px; text-shadow: 0 1px 2px #000000; transition: background .15s ease, border-color .15s ease, box-shadow .15s ease, color .15s ease, transform .15s ease; animation: superpoe-graphite-glow 2.8s ease-in-out infinite; } .import-button::before { background: #cfcfcf; box-shadow: 0 0 8px rgba(195, 195, 195, .62); content: ""; display: block; height: 5px; transform: rotate(45deg); width: 5px; } .import-button:hover { background: linear-gradient(135deg, #0e0e0e, #202020 58%, #0e0e0e); border-color: #9e9e9e; box-shadow: 0 0 0 1px rgba(195, 195, 195, .16), 0 0 22px rgba(195, 195, 195, .26), 0 7px 24px rgba(0, 0, 0, .58); color: #ffffff; transform: translateY(-1px); } .import-button:active { transform: translateY(0); } .import-button.is-loading { cursor: wait; animation: none; border-color: #868686; box-shadow: 0 0 0 1px rgba(195, 195, 195, .14), 0 0 20px rgba(195, 195, 195, .22); color: #f7f7f7; } .import-button.is-loading::before { animation: superpoe-graphite-spin .9s linear infinite; } @keyframes superpoe-graphite-glow { 0%, 100% { box-shadow: 0 0 0 1px rgba(195, 195, 195, .10), 0 0 12px rgba(195, 195, 195, .10), 0 5px 20px rgba(0, 0, 0, .52); } 50% { box-shadow: 0 0 0 1px rgba(195, 195, 195, .16), 0 0 23px rgba(195, 195, 195, .24), 0 5px 20px rgba(0, 0, 0, .52); } } @keyframes superpoe-graphite-spin { to { transform: rotate(405deg); } } @media (prefers-reduced-motion: reduce) { .import-button, .import-button.is-loading::before { animation: none; } }'
  const button = document.createElement('button')
  button.className = 'import-button'
  button.type = 'button'
  button.textContent = '导入到 SuperPoE'
  button.addEventListener('click', () => {
    button.disabled = true
    button.classList.add('is-loading')
    button.textContent = '正在导入...'
    button.setAttribute('aria-busy', 'true')
    const url = 'superpoe://import-poe-ninja?url=' + encodeURIComponent(location.href)
    window.open(url, '_blank')
  })
  shadow.append(style, button)
  document.documentElement.append(host)
})()`

interface ReferenceTabRecord {
  id: string
  kind: 'home' | 'site'
  site?: ReferenceSiteConfig
  view?: WebContentsView
  error?: string
}

function liveWebContents(view: WebContentsView | undefined): WebContents | undefined {
  try {
    const contents = view?.webContents
    return contents && !contents.isDestroyed() ? contents : undefined
  } catch {
    return undefined
  }
}

export function validateReferenceSite(value: unknown): ReferenceSiteConfig {
  if (!value || typeof value !== 'object') throw new Error('Invalid reference site')
  const candidate = value as Partial<ReferenceSiteConfig>
  const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 64) : ''
  const name = typeof candidate.name === 'string' ? candidate.name.trim().slice(0, MAX_REFERENCE_SITE_NAME_LENGTH) : ''
  const rawUrl = typeof candidate.url === 'string' ? candidate.url.trim() : ''
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) || !name || !rawUrl || rawUrl.length > MAX_REFERENCE_SITE_URL_LENGTH) {
    throw new Error('Invalid reference site')
  }
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'https:' || !url.hostname) throw new Error('Invalid reference site URL')
    return {
      id,
      name,
      url: url.toString(),
      ...(isReferenceCategory(candidate.category) ? { category: candidate.category } : {}),
      ...(candidate.builtIn === true ? { builtIn: true } : {}),
    }
  } catch {
    throw new Error('Reference sites must use HTTPS URLs')
  }
}

function isAllowedUrl(value: string, site: ReferenceSiteConfig): URL | null {
  try {
    const url = new URL(value)
    const base = new URL(site.url)
    if (url.protocol !== 'https:' || url.port !== base.port) return null
    if (url.hostname !== base.hostname && !url.hostname.endsWith(`.${base.hostname}`)) return null
    return url
  } catch {
    return null
  }
}

function errorMessage(code: number, description: string): string | undefined {
  if (code === -3) return undefined
  if (code === -106) return 'The reference site is unavailable while offline.'
  if (code === -105) return 'The reference site could not be resolved.'
  if (code === -102) return 'The reference site refused the connection.'
  if (code === -200 || code === -202) return 'The reference site certificate could not be verified.'
  return description || `The reference site failed to load (${code}).`
}

export interface ReferenceViewManagerOptions {
  onStateChanged: (state: ReferenceBrowserState) => void
  onPoeNinjaImport: (event: ReferencePoeNinjaImportEvent) => void
}

export class ReferenceViewManager {
  private tabs: ReferenceTabRecord[] = [{ id: HOME_TAB_ID, kind: 'home' }]
  private activeTabId = HOME_TAB_ID
  private attachedView: WebContentsView | null = null
  private nextTabId = 1
  private visible = false
  private disposed = false
  private bounds: Rectangle = { x: 0, y: 0, width: 1, height: 1 }
  private readonly onMinimize = () => this.detachActiveView()
  private readonly onRestore = () => {
    if (this.visible) this.syncActiveView()
  }

  constructor(
    private readonly mainWindow: BrowserWindow,
    private readonly options: ReferenceViewManagerOptions,
  ) {
    mainWindow.on('minimize', this.onMinimize)
    mainWindow.on('restore', this.onRestore)
  }

  async activate(bounds: Rectangle): Promise<ReferenceBrowserState> {
    if (this.disposed) throw new Error('Reference browser is unavailable')
    this.visible = true
    this.bounds = bounds
    this.syncActiveView()
    this.publishCurrentState()
    return this.getState()
  }

  deactivate(): void {
    this.visible = false
    this.detachActiveView()
  }

  openTab(site: ReferenceSiteConfig): ReferenceBrowserState {
    if (this.disposed) throw new Error('Reference browser is unavailable')
    this.createSiteTab(validateReferenceSite(site))
    this.publishCurrentState()
    return this.getState()
  }

  activateTab(id: string): void {
    const target = this.tabs.find(tab => tab.id === id)
    if (!target || target.id === this.activeTabId) return
    this.activeTabId = target.id
    this.syncActiveView()
    this.publishCurrentState()
  }

  closeTab(id: string): void {
    if (id === HOME_TAB_ID) return
    const index = this.tabs.findIndex(tab => tab.id === id)
    if (index < 0) return
    const [closed] = this.tabs.splice(index, 1)
    if (closed?.view && this.attachedView === closed.view) this.detachActiveView()
    liveWebContents(closed?.view)?.close()
    if (this.activeTabId === id) {
      const next = this.tabs[Math.min(index, this.tabs.length - 1)] ?? this.tabs[0]!
      this.activeTabId = next.id
    }
    this.syncActiveView()
    this.publishCurrentState()
  }

  handleEscape(): boolean {
    if (!this.visible) return false
    const active = this.tabs.find(tab => tab.id === this.activeTabId)
    if (active?.kind !== 'site') return false
    this.activeTabId = HOME_TAB_ID
    this.syncActiveView()
    this.publishCurrentState()
    return true
  }

  setBounds(bounds: Rectangle): void {
    this.bounds = bounds
    const contents = liveWebContents(this.attachedView ?? undefined)
    if (!contents) return
    this.attachedView?.setBounds(bounds)
  }

  navigate(command: ReferenceNavigationCommand): void {
    if (command === 'home') {
      this.activateTab(HOME_TAB_ID)
      return
    }
    const tab = this.getActiveSiteTab()
    const contents = liveWebContents(tab?.view)
    if (!tab || !contents) return
    const history = contents.navigationHistory
    if (command === 'back' && history.canGoBack()) history.goBack()
    else if (command === 'forward' && history.canGoForward()) history.goForward()
    else if (command === 'reload') contents.reload()
    else if (command === 'stop') contents.stop()
  }

  openExternal(): void {
    const tab = this.getActiveSiteTab()
    if (!tab?.site) return
    const url = liveWebContents(tab.view)?.getURL()
    if (url && isAllowedUrl(url, tab.site)) void shell.openExternal(url)
    else if (isAllowedUrl(tab.site.url, tab.site)) void shell.openExternal(tab.site.url)
  }

  getState(): ReferenceBrowserState {
    if (!this.tabs.some(tab => tab.id === this.activeTabId)) this.activeTabId = HOME_TAB_ID
    return {
      activeTabId: this.activeTabId,
      tabs: this.tabs.map(tab => this.buildTabState(tab)),
    }
  }

  publishPoeNinjaImport(event: ReferencePoeNinjaImportEvent): void {
    this.options.onPoeNinjaImport(event)
  }

  async readOpenPoeNinjaCharacter(sourceUrl: string): Promise<string> {
    for (const tab of this.tabs) {
      const contents = liveWebContents(tab.view)
      if (!isPoeNinjaReferenceSite(tab.site?.id) || !contents) continue
      // Profile and builds routes can represent the same character. Hashes only point to sections, while the query can select a different snapshot.
      if (!isSamePoeNinjaCharacter(sourceUrl, contents.getURL())) continue
      const build = await readPoeNinjaExport(contents)
      if (build) return build
    }
    return ''
  }

  resetPoeNinjaImportButton(): void {
    for (const tab of this.tabs) {
      const contents = liveWebContents(tab.view)
      if (!isPoeNinjaReferenceSite(tab.site?.id) || !contents) continue
      void contents.mainFrame.executeJavaScript(POE_NINJA_IMPORT_RESET_SCRIPT, true)
        .then(() => this.injectPoeNinjaImportButton(tab))
        .catch(() => {
          // The tab may have been closed while the import completed.
        })
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.visible = false
    this.mainWindow.removeListener('minimize', this.onMinimize)
    this.mainWindow.removeListener('restore', this.onRestore)
    this.detachActiveView()
    for (const tab of this.tabs) {
      liveWebContents(tab.view)?.close()
    }
    this.tabs = [{ id: HOME_TAB_ID, kind: 'home' }]
    this.activeTabId = HOME_TAB_ID
  }

  private createSiteTab(site: ReferenceSiteConfig): ReferenceTabRecord {
    const tab: ReferenceTabRecord = {
      id: `tab-${this.nextTabId++}`,
      kind: 'site',
      site: { ...site },
    }
    this.tabs.push(tab)
    this.activeTabId = tab.id
    const view = this.createView(tab)
    tab.view = view
    this.syncActiveView()
    void view.webContents.loadURL(site.url).catch(error => {
      if (this.disposed || !this.tabs.includes(tab) || !liveWebContents(tab.view)) return
      tab.error = error instanceof Error ? error.message : String(error)
      this.publish(tab)
    })
    return tab
  }

  private createView(tab: ReferenceTabRecord): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        partition: REFERENCE_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    })
    view.setBackgroundColor('#040404')
    this.configureWebContents(tab, view.webContents)
    return view
  }

  private configureWebContents(tab: ReferenceTabRecord, contents: WebContents): void {
    const publish = () => this.publish(tab)
    this.bindEscape(contents)
    contents.on('did-start-loading', () => {
      tab.error = undefined
      publish()
    })
    contents.on('did-stop-loading', publish)
    contents.on('dom-ready', () => void this.injectPoeNinjaImportButton(tab))
    contents.on('did-navigate', () => {
      publish()
      void this.injectPoeNinjaImportButton(tab)
    })
    contents.on('did-navigate-in-page', () => {
      publish()
      void this.injectPoeNinjaImportButton(tab)
    })
    contents.on('page-title-updated', publish)
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame) return
      tab.error = errorMessage(code, description)
      publish()
    })

    const guardNavigation = (event: Electron.Event, url: string) => {
      if (this.handlePoeNinjaImportUrl(tab, url)) {
        event.preventDefault()
        return
      }
      if (tab.site && isAllowedUrl(url, tab.site)) return
      event.preventDefault()
      if (/^https:/i.test(url)) void shell.openExternal(url)
    }
    contents.on('will-navigate', (event, url) => guardNavigation(event, url))
    contents.on('will-redirect', (event, url) => guardNavigation(event, url))
    contents.setWindowOpenHandler(({ url }) => {
      if (this.handlePoeNinjaImportUrl(tab, url)) return { action: 'deny' }
      if (tab.site && isAllowedUrl(url, tab.site)) {
        void contents.loadURL(url)
        return { action: 'deny' }
      }
      if (/^https:/i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
  }

  private handlePoeNinjaImportUrl(tab: ReferenceTabRecord, value: string): boolean {
    if (!isPoeNinjaReferenceSite(tab.site?.id)) return false
    try {
      const url = new URL(value)
      if (url.protocol !== POE_NINJA_IMPORT_SCHEME || url.hostname !== POE_NINJA_IMPORT_HOST) return false
      const sourceUrl = url.searchParams.get('url')?.trim() || ''
      if (!sourceUrl || sourceUrl.length > MAX_REFERENCE_SITE_URL_LENGTH) return true
      this.publishPoeNinjaImport({ status: 'loading', sourceUrl })
      return true
    } catch {
      return false
    }
  }

  private async injectPoeNinjaImportButton(tab: ReferenceTabRecord): Promise<void> {
    const contents = liveWebContents(tab.view)
    if (!isPoeNinjaReferenceSite(tab.site?.id) || !contents || contents.getURL() === '') return
    try {
      await contents.mainFrame.executeJavaScript(POE_NINJA_IMPORT_SCRIPT, true)
    } catch {
      // Pages can be destroyed between navigation events and script execution.
    }
  }

  private bindEscape(contents: WebContents): void {
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.isAutoRepeat || (input.key !== 'Escape' && input.code !== 'Escape')) return
      if (input.alt || input.control || input.meta || input.shift) return
      if (this.handleEscape()) event.preventDefault()
    })
  }

  private getActiveSiteTab(): ReferenceTabRecord | undefined {
    const active = this.tabs.find(tab => tab.id === this.activeTabId)
    return active?.kind === 'site' ? active : undefined
  }

  private syncActiveView(): void {
    if (!this.visible || this.disposed || this.mainWindow.isDestroyed()) return
    const active = this.getActiveSiteTab()
    if (this.attachedView && this.attachedView !== active?.view) this.detachActiveView()
    const view = active?.view
    if (!active || !view || !liveWebContents(view)) return
    if (this.attachedView !== view) {
      this.mainWindow.contentView.addChildView(view)
      this.setViewVisible(view, true)
      this.attachedView = view
    }
    view.setBounds(this.bounds)
  }

  private detachActiveView(): void {
    const view = this.attachedView
    this.attachedView = null
    if (!view) return
    if (liveWebContents(view)) {
      this.setViewVisible(view, false)
      view.setBounds({ x: 0, y: 0, width: 1, height: 1 })
    }
    if (!this.mainWindow.isDestroyed()) this.mainWindow.contentView.removeChildView(view)
  }

  private setViewVisible(view: WebContentsView, visible: boolean): void {
    const setVisible = (view as WebContentsView & { setVisible?: (value: boolean) => void }).setVisible
    setVisible?.call(view, visible)
  }

  private publish(tab: ReferenceTabRecord): void {
    if (this.disposed || !this.tabs.includes(tab)) return
    this.publishCurrentState()
  }

  private publishCurrentState(): void {
    this.options.onStateChanged(this.getState())
  }

  private buildTabState(tab: ReferenceTabRecord): ReferenceTabState {
    if (tab.kind === 'home') {
      return {
        id: tab.id,
        kind: 'home',
        siteId: null,
        siteName: '',
        url: '',
        title: '',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        connectionStatus: 'idle',
      }
    }
    const contents = liveWebContents(tab.view)
    if (!contents) {
      return {
        id: tab.id,
        kind: 'site',
        siteId: tab.site?.id ?? null,
        siteName: tab.site?.name ?? '',
        url: tab.site?.url ?? '',
        title: '',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        connectionStatus: 'idle',
      }
    }
    const loading = contents.isLoading()
    const url = contents.getURL()
    const error = tab.error
    const connectionStatus: ReferenceConnectionStatus = error ? 'error' : loading ? 'loading' : url ? 'connected' : 'idle'
    return {
      id: tab.id,
      kind: 'site',
      siteId: tab.site?.id ?? null,
      siteName: tab.site?.name ?? '',
      url,
      title: contents.getTitle(),
      loading,
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      connectionStatus,
      ...(error ? { error } : {}),
    }
  }
}
