import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import type { EquipmentCalculatorPayload } from '../src/types/equipmentCalculator.js'

interface EquipmentCalculatorWindowState {
  bounds?: Rectangle
  opacity?: number
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(value, maximum))
}

function isRectangle(value: unknown): value is Rectangle {
  if (!value || typeof value !== 'object') return false
  const bounds = value as Partial<Rectangle>
  return [bounds.x, bounds.y, bounds.width, bounds.height].every(entry => typeof entry === 'number' && Number.isFinite(entry))
    && bounds.width! > 0 && bounds.height! > 0
}

function rendererSurfaceUrl(rendererUrl: string | undefined): string {
  const url = new URL(rendererUrl ?? 'app://localhost/index.html')
  url.searchParams.set('surface', 'equipment-calculator')
  return url.href
}

export class EquipmentCalculatorWindowManager {
  private window?: BrowserWindow
  private payload?: EquipmentCalculatorPayload
  private ready = false
  private focusWhenReady = false
  private opacity = 1
  private lastSavedBounds?: Rectangle
  private lastSavedOpacity?: number
  private boundsTimer?: NodeJS.Timeout

  constructor(
    private readonly preload: string,
    private readonly rendererUrl: string | undefined,
    private readonly icon: string,
    private readonly boundsFile: string,
    private readonly onClosed?: () => void,
  ) {}

  open(payload: EquipmentCalculatorPayload | null, options: { focus?: boolean } = {}): void {
    if (payload) this.payload = structuredClone(payload)
    this.focusWhenReady = options.focus !== false
    const window = this.ensure()
    if (!this.ready) return
    this.sendPayload()
    if (window.isMinimized()) window.restore()
    window.setAlwaysOnTop(true, 'screen-saver')
    if (this.focusWhenReady) {
      window.show()
      window.focus()
      window.moveTop()
    } else if (!window.isVisible()) {
      window.showInactive()
    }
  }

  close(sender: WebContents): void {
    const window = this.requireWindow(sender)
    this.flushBoundsWrite(window)
    window.close()
  }

  getPayload(sender: WebContents): EquipmentCalculatorPayload | null {
    this.requireWindow(sender)
    return this.payload ? structuredClone(this.payload) : null
  }

  getOpacity(sender: WebContents): number {
    this.requireWindow(sender)
    return this.opacity
  }

  setOpacity(sender: WebContents, value: unknown): void {
    const window = this.requireWindow(sender)
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid equipment calculator opacity')
    this.opacity = clamp(value, 0.45, 1)
    if (!window.isDestroyed()) window.setOpacity(this.opacity)
    this.saveWindowState(window)
  }

  owns(sender: WebContents): boolean {
    return Boolean(this.window && !this.window.isDestroyed() && this.window.webContents === sender)
  }

  hasWindow(): boolean {
    return Boolean(this.window && !this.window.isDestroyed())
  }

  sendListeningChanged(enabled: boolean): void {
    if (!this.window || this.window.isDestroyed() || this.window.webContents.isDestroyed()) return
    this.window.webContents.send('equipment-calculator:listening-changed', enabled)
  }

  dispose(): void {
    if (this.boundsTimer) clearTimeout(this.boundsTimer)
    this.boundsTimer = undefined
    const window = this.window
    this.window = undefined
    this.payload = undefined
    this.ready = false
    this.focusWhenReady = false
    if (window && !window.isDestroyed()) window.destroy()
  }

  private ensure(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) return this.window
    const { bounds, minWidth, minHeight } = this.initialBounds()
    const window = new BrowserWindow({
      ...bounds,
      minWidth,
      minHeight,
      title: '装备计算器',
      icon: this.icon,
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
      hasShadow: true,
      backgroundColor: '#050505',
      webPreferences: {
        preload: this.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    this.window = window
    this.lastSavedBounds = { ...bounds }
    this.lastSavedOpacity = this.opacity
    window.setOpacity(this.opacity)
    window.on('page-title-updated', event => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.on('move', () => this.scheduleBoundsWrite(window))
    window.on('resize', () => this.scheduleBoundsWrite(window))
    window.webContents.once('did-finish-load', () => {
      this.ready = true
      this.sendPayload()
      if (window.isDestroyed()) return
      window.setAlwaysOnTop(true, 'screen-saver')
      if (this.focusWhenReady) {
        window.show()
        window.focus()
        window.moveTop()
      } else {
        window.showInactive()
      }
    })
    window.on('focus', () => {
      if (!window.isDestroyed()) window.setAlwaysOnTop(true, 'screen-saver')
    })
    window.on('closed', () => {
      if (this.window !== window) return
      this.window = undefined
      this.payload = undefined
      this.ready = false
      this.focusWhenReady = false
      this.onClosed?.()
    })
    void window.loadURL(rendererSurfaceUrl(this.rendererUrl)).catch(error => {
      console.error('[Equipment calculator] Could not load the calculator window', error)
      if (!window.isDestroyed()) window.destroy()
    })
    return window
  }

  private requireWindow(sender: WebContents): BrowserWindow {
    if (!this.window || this.window.isDestroyed() || this.window.webContents !== sender) {
      throw new Error('Unauthorized equipment calculator request')
    }
    return this.window
  }

  private sendPayload(): void {
    if (!this.window || this.window.isDestroyed() || !this.ready || !this.payload) return
    this.window.webContents.send('equipment-calculator:payload', this.payload)
  }

  private initialBounds(): { bounds: Rectangle; minWidth: number; minHeight: number } {
    const saved = this.loadWindowState()
    const display = saved.bounds
      ? screen.getDisplayMatching(saved.bounds)
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    const minWidth = Math.min(390, area.width)
    const minHeight = Math.min(430, area.height)
    const width = clamp(saved.bounds?.width ?? Math.min(520, area.width - 48), minWidth, area.width)
    const height = clamp(saved.bounds?.height ?? Math.min(680, area.height - 48), minHeight, area.height)
    const x = clamp(saved.bounds?.x ?? Math.round(area.x + area.width - width - 24), area.x, area.x + area.width - width)
    const y = clamp(saved.bounds?.y ?? Math.round(area.y + 24), area.y, area.y + area.height - height)
    if (saved.opacity !== undefined) this.opacity = saved.opacity
    return { bounds: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }, minWidth, minHeight }
  }

  private loadWindowState(): EquipmentCalculatorWindowState {
    try {
      const saved = JSON.parse(readFileSync(this.boundsFile, 'utf8')) as unknown
      if (!saved || typeof saved !== 'object') return {}
      const state = saved as EquipmentCalculatorWindowState
      return {
        bounds: isRectangle(state.bounds) ? state.bounds : undefined,
        opacity: typeof state.opacity === 'number' && Number.isFinite(state.opacity)
          ? clamp(state.opacity, 0.45, 1)
          : undefined,
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[Equipment calculator] Could not read window state', error)
      return {}
    }
  }

  private scheduleBoundsWrite(window: BrowserWindow): void {
    if (this.boundsTimer) clearTimeout(this.boundsTimer)
    this.boundsTimer = setTimeout(() => {
      this.boundsTimer = undefined
      this.saveWindowState(window)
    }, 180)
    this.boundsTimer.unref()
  }

  private flushBoundsWrite(window: BrowserWindow): void {
    if (this.boundsTimer) clearTimeout(this.boundsTimer)
    this.boundsTimer = undefined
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
      mkdirSync(dirname(this.boundsFile), { recursive: true })
      const temporaryFile = this.boundsFile + '.tmp'
      writeFileSync(temporaryFile, JSON.stringify({ bounds, opacity: this.opacity }), { encoding: 'utf8', flush: true })
      renameSync(temporaryFile, this.boundsFile)
      this.lastSavedBounds = { ...bounds }
      this.lastSavedOpacity = this.opacity
    } catch (error) {
      console.warn('[Equipment calculator] Could not save window state', error)
    }
  }
}
