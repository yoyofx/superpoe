import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { BrowserWindow, screen, shell, type Rectangle, type WebContents } from 'electron'
import { ReferenceViewManager, validateReferenceSite, type ReferenceNavigationCommand } from './referenceView.js'
import type {
  ReferenceBrowserState,
  ReferencePoeNinjaImportEvent,
  ReferenceSiteConfig,
} from '../src/types/reference.js'

const OVERLAY_TITLE = '资料参考'
const DEFAULT_WIDTH = 1160
const DEFAULT_HEIGHT = 760
const MIN_WIDTH = 720
const MIN_HEIGHT = 520
const SCREEN_MARGIN = 24
const BOUNDS_WRITE_DELAY = 180
const navigationCommands: readonly ReferenceNavigationCommand[] = ['home', 'back', 'forward', 'reload', 'stop']

interface ReferenceOverlayWindowState {
  bounds?: Rectangle
  opacity?: number
}

export interface ReferenceOverlayWindowOptions {
  preload: string
  rendererUrl?: string
  icon: string
  boundsFile: string
  onPoeNinjaImport: (event: ReferencePoeNinjaImportEvent) => void
  onClosed?: () => void
}

function isRectangle(value: unknown): value is Rectangle {
  if (!value || typeof value !== 'object') return false
  const bounds = value as Partial<Rectangle>
  return [bounds.x, bounds.y, bounds.width, bounds.height].every((entry) => typeof entry === 'number' && Number.isFinite(entry))
    && bounds.width! > 0 && bounds.height! > 0
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(value, maximum))
}

function rendererSurfaceUrl(rendererUrl: string | undefined): string {
  const url = new URL(rendererUrl ?? 'app://localhost/index.html')
  url.searchParams.set('surface', 'reference-overlay')
  return url.href
}

export class ReferenceOverlayWindowManager {
  private window?: BrowserWindow
  private manager?: ReferenceViewManager
  private paused = false
  private restoreOnEnable = false
  private boundsTimer?: NodeJS.Timeout
  private lastSavedBounds?: Rectangle
  private opacity = 1
  private lastSavedOpacity?: number

  constructor(private readonly options: ReferenceOverlayWindowOptions) {}

  owns(sender: WebContents): boolean {
    return Boolean(this.window && !this.window.isDestroyed() && this.window.webContents === sender)
  }

  open(): void {
    const existing = this.window
    if (existing && !existing.isDestroyed()) {
      this.restoreOnEnable = false
      if (existing.isMinimized()) existing.restore()
      existing.setAlwaysOnTop(true, 'screen-saver')
      existing.show()
      existing.focus()
      existing.moveTop()
      return
    }

    const { bounds, minWidth, minHeight } = this.initialBounds()
    const window = new BrowserWindow({
      ...bounds,
      title: OVERLAY_TITLE,
      icon: this.options.icon,
      frame: false,
      resizable: true,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      minWidth,
      minHeight,
      hasShadow: true,
      backgroundColor: '#050505',
      webPreferences: {
        preload: this.options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })
    this.window = window
    this.lastSavedBounds = { ...bounds }
    this.lastSavedOpacity = this.opacity
    window.setOpacity(this.opacity)
    this.paused = false
    this.restoreOnEnable = false
    window.setAlwaysOnTop(true, 'screen-saver')
    let restoreGameFocus = false

    window.on('page-title-updated', (event) => {
      event.preventDefault()
      if (!window.isDestroyed()) window.setTitle(OVERLAY_TITLE)
    })
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:/i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.once('ready-to-show', () => {
      if (window.isDestroyed() || this.paused) return
      window.setAlwaysOnTop(true, 'screen-saver')
      window.show()
      window.focus()
      window.moveTop()
    })
    window.on('focus', () => {
      if (!window.isDestroyed()) window.setAlwaysOnTop(true, 'screen-saver')
    })
    window.on('move', () => this.scheduleBoundsWrite(window))
    window.on('resize', () => this.scheduleBoundsWrite(window))
    window.on('close', () => {
      restoreGameFocus = window.isFocused()
      this.flushBoundsWrite(window)
    })
    window.on('closed', () => {
      if (this.window !== window) return
      this.window = undefined
      this.manager?.dispose()
      this.manager = undefined
      this.restoreOnEnable = false
      this.paused = false
      this.lastSavedBounds = undefined
      this.lastSavedOpacity = undefined
      if (restoreGameFocus) this.options.onClosed?.()
    })

    this.manager = new ReferenceViewManager(window, {
      onStateChanged: (state) => {
        if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
          window.webContents.send('reference-overlay:state-changed', state)
        }
      },
      onPoeNinjaImport: (event) => this.options.onPoeNinjaImport(event),
    })
    void window.loadURL(rendererSurfaceUrl(this.options.rendererUrl)).catch((error: unknown) => {
      console.error('[Reference overlay] Could not load the reference overlay', error)
      if (!window.isDestroyed()) window.destroy()
    })
  }

  close(sender: WebContents): void {
    const window = this.requireWindow(sender)
    this.flushBoundsWrite(window)
    // Hiding the game overlay keeps its renderer and reference tabs alive for the next open.
    window.hide()
    this.options.onClosed?.()
  }

  setOverlayPaused(paused: boolean): void {
    this.paused = paused
    const window = this.window
    if (!window || window.isDestroyed()) return
    if (!paused) {
      if (!this.restoreOnEnable) return
      this.restoreOnEnable = false
      window.showInactive()
      window.setAlwaysOnTop(true, 'screen-saver')
      window.moveTop()
      return
    }
    this.restoreOnEnable = window.isVisible() && !window.isMinimized()
    this.flushBoundsWrite(window)
    if (window.isVisible()) window.hide()
  }

  sendPoeNinjaImport(event: ReferencePoeNinjaImportEvent): void {
    const window = this.window
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send('reference-overlay:poe-ninja-import', event)
    }
  }

  resetPoeNinjaImportButton(): void {
    this.manager?.resetPoeNinjaImportButton()
  }

  readOpenPoeNinjaCharacter(sourceUrl: string): Promise<string> {
    return this.manager?.readOpenPoeNinjaCharacter(sourceUrl) ?? Promise.resolve('')
  }

  async activate(sender: WebContents, value: unknown): Promise<ReferenceBrowserState> {
    return this.requireManager(sender).activate(this.validateBounds(sender, value))
  }

  deactivate(sender: WebContents): void {
    this.requireWindow(sender)
    this.manager?.deactivate()
  }

  setBounds(sender: WebContents, value: unknown): void {
    this.requireManager(sender).setBounds(this.validateBounds(sender, value))
  }

  getOpacity(sender: WebContents): number {
    this.requireWindow(sender)
    return this.opacity
  }

  setOpacity(sender: WebContents, value: unknown): void {
    const window = this.requireWindow(sender)
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid reference overlay opacity')
    this.opacity = clamp(value, 0.45, 1)
    if (!window.isDestroyed()) window.setOpacity(this.opacity)
    this.saveWindowState(window)
  }

  openTab(sender: WebContents, value: unknown): ReferenceBrowserState {
    return this.requireManager(sender).openTab(validateReferenceSite(value))
  }

  activateTab(sender: WebContents, id: unknown): void {
    this.requireManager(sender).activateTab(this.validateTabId(id))
  }

  closeTab(sender: WebContents, id: unknown): ReferenceBrowserState {
    const manager = this.requireManager(sender)
    manager.closeTab(this.validateTabId(id))
    return manager.getState()
  }

  navigate(sender: WebContents, command: unknown): void {
    if (!navigationCommands.includes(command as ReferenceNavigationCommand)) throw new Error('Invalid reference navigation command')
    this.requireManager(sender).navigate(command as ReferenceNavigationCommand)
  }

  openExternal(sender: WebContents): void {
    this.requireManager(sender).openExternal()
  }

  getState(sender: WebContents): ReferenceBrowserState {
    return this.requireManager(sender).getState()
  }

  dispose(): void {
    if (this.boundsTimer) {
      clearTimeout(this.boundsTimer)
      this.boundsTimer = undefined
    }
    const window = this.window
    const manager = this.manager
    this.window = undefined
    this.manager = undefined
    manager?.dispose()
    if (window && !window.isDestroyed()) window.destroy()
  }

  private requireWindow(sender: WebContents): BrowserWindow {
    const window = this.window
    if (!window || window.isDestroyed() || window.webContents !== sender) {
      throw new Error('Unauthorized reference overlay request')
    }
    return window
  }

  private requireManager(sender: WebContents): ReferenceViewManager {
    this.requireWindow(sender)
    if (!this.manager) throw new Error('Reference browser is unavailable')
    return this.manager
  }

  private validateTabId(value: unknown): string {
    if (typeof value !== 'string' || value.length < 1 || value.length > 96) throw new Error('Invalid reference tab')
    return value
  }

  private validateBounds(sender: WebContents, value: unknown): Rectangle {
    const window = this.requireWindow(sender)
    if (!value || typeof value !== 'object') throw new Error('Invalid reference bounds')
    const input = value as Partial<Rectangle>
    const values = [input.x, input.y, input.width, input.height]
    if (values.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))) {
      throw new Error('Invalid reference bounds')
    }
    const zoom = sender.getZoomFactor()
    const bounds = {
      x: Math.round(input.x! * zoom),
      y: Math.round(input.y! * zoom),
      width: Math.round(input.width! * zoom),
      height: Math.round(input.height! * zoom),
    }
    const contentBounds = window.getContentBounds()
    if (bounds.x < 0 || bounds.y < 0 || bounds.width < 1 || bounds.height < 1
      || bounds.x + bounds.width > contentBounds.width + 2
      || bounds.y + bounds.height > contentBounds.height + 2) {
      throw new Error('Reference bounds are outside the overlay window')
    }
    return bounds
  }

  private initialBounds(): { bounds: Rectangle; minWidth: number; minHeight: number } {
    const saved = this.loadWindowState()
    const display = saved.bounds
      ? screen.getDisplayMatching(saved.bounds)
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    const minWidth = Math.min(MIN_WIDTH, area.width)
    const minHeight = Math.min(MIN_HEIGHT, area.height)
    const width = clamp(saved.bounds?.width ?? Math.min(DEFAULT_WIDTH, Math.max(minWidth, area.width - SCREEN_MARGIN * 2)), minWidth, area.width)
    const height = clamp(saved.bounds?.height ?? Math.min(DEFAULT_HEIGHT, Math.max(minHeight, area.height - SCREEN_MARGIN * 2)), minHeight, area.height)
    const x = clamp(saved.bounds?.x ?? Math.round(area.x + (area.width - width) / 2), area.x, area.x + area.width - width)
    const y = clamp(saved.bounds?.y ?? Math.round(area.y + (area.height - height) / 2), area.y, area.y + area.height - height)
    if (saved.opacity !== undefined) this.opacity = saved.opacity
    return { bounds: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }, minWidth, minHeight }
  }

  private loadWindowState(): ReferenceOverlayWindowState {
    try {
      const saved: unknown = JSON.parse(readFileSync(this.options.boundsFile, 'utf8'))
      if (isRectangle(saved)) return { bounds: saved }
      if (!saved || typeof saved !== 'object') return {}
      const state = saved as { bounds?: unknown; opacity?: unknown }
      return {
        bounds: isRectangle(state.bounds) ? state.bounds : undefined,
        opacity: typeof state.opacity === 'number' && Number.isFinite(state.opacity)
          ? clamp(state.opacity, 0.45, 1)
          : undefined,
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[Reference overlay] Could not read saved window state', error)
      }
      return {}
    }
  }

  private scheduleBoundsWrite(window: BrowserWindow): void {
    if (this.boundsTimer) clearTimeout(this.boundsTimer)
    this.boundsTimer = setTimeout(() => {
      this.boundsTimer = undefined
      this.saveWindowState(window)
    }, BOUNDS_WRITE_DELAY)
    this.boundsTimer.unref()
  }

  private flushBoundsWrite(window: BrowserWindow): void {
    if (this.boundsTimer) {
      clearTimeout(this.boundsTimer)
      this.boundsTimer = undefined
    }
    this.saveWindowState(window)
  }

  private saveWindowState(window: BrowserWindow): void {
    if (window.isDestroyed()) return
    const bounds = window.getBounds()
    if (this.lastSavedBounds
      && this.lastSavedBounds.x === bounds.x && this.lastSavedBounds.y === bounds.y
      && this.lastSavedBounds.width === bounds.width && this.lastSavedBounds.height === bounds.height
      && this.lastSavedOpacity === this.opacity) return
    try {
      mkdirSync(dirname(this.options.boundsFile), { recursive: true })
      const temporaryFile = `${this.options.boundsFile}.tmp`
      writeFileSync(temporaryFile, JSON.stringify({ bounds, opacity: this.opacity }), { encoding: 'utf8', flush: true })
      renameSync(temporaryFile, this.options.boundsFile)
      this.lastSavedBounds = { ...bounds }
      this.lastSavedOpacity = this.opacity
    } catch (error) {
      console.warn('[Reference overlay] Could not save window state', error)
    }
  }
}
