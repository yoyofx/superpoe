import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import { toolbarBaseWidth, toolbarDocument, toolbarGlowInset, toolbarTitle } from '../src/components/overlays/gameOverlayDocuments.js'
import { defaultGameOverlayClickActions, defaultGameOverlayToolbarVisibility, gameOverlayActionFeatures, gameOverlayClickFeatures, isGameOverlayClickAction, type GameOverlayActionFeatureId, type GameOverlayClickActions, type GameOverlayClickFeatureId, type GameOverlayFeatureId, type GameOverlayToolbarVisibility } from '../src/types/gameOverlays.js'

type GameOverlayToolbarPosition = { x: number; y: number }

function isGameOverlayToolbarPosition(value: unknown): value is GameOverlayToolbarPosition {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { x, y } = value as { x?: unknown; y?: unknown }
  return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)
}

export type GameOverlayToolbarStatus = {
  text: string
  tone: 'off' | 'waiting' | 'active' | 'failed'
}

export type GameOverlayToolbarEntry =
  | (GameOverlayToolbarStatus & { id: GameOverlayClickFeatureId; kind: 'status'; label: string; actionLabel: string })
  | { id: GameOverlayActionFeatureId; kind: 'action'; label: string; actionLabel: string }

export type GameOverlayToolbarFeature =
  | {
      id: GameOverlayClickFeatureId
      getStatus: () => GameOverlayToolbarStatus
      openSettings: () => void
      toggle: () => void
    }
  | {
      id: GameOverlayActionFeatureId
      activate: () => void
    }

export class GameOverlayToolbar {
  private surface?: { window: BrowserWindow; loaded: boolean; bounds?: Rectangle }
  private client?: { bounds: Rectangle; width: number; height: number }
  private lastEntries = ''
  private loadFailed = false
  private clickActions = { ...defaultGameOverlayClickActions }
  private visibility = { ...defaultGameOverlayToolbarVisibility }
  private position?: GameOverlayToolbarPosition
  private persistTimer?: NodeJS.Timeout

  constructor(
    private readonly preload: string,
    private readonly features: readonly GameOverlayToolbarFeature[],
    private readonly raise: (window: BrowserWindow) => void,
    private readonly settingsFile: string,
  ) {
    try {
      const saved: unknown = JSON.parse(readFileSync(settingsFile, 'utf8'))
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        const record = saved as Record<string, unknown>
        const savedActions = 'clickActions' in record ? record.clickActions : record
        if (savedActions && typeof savedActions === 'object' && !Array.isArray(savedActions)) {
          const actions = savedActions as Record<string, unknown>
          const legacyToolbarSettings = record.version !== 2
          for (const feature of features) {
            if (!('toggle' in feature)) continue
            const action = actions[feature.id]
            if (isGameOverlayClickAction(action)) {
              this.clickActions[feature.id] = legacyToolbarSettings && feature.id === 'macros' && action === 'toggle'
                ? 'settings'
                : action
            }
          }
        }
        const savedVisibility = record.visibility
        if (savedVisibility && typeof savedVisibility === 'object' && !Array.isArray(savedVisibility)) {
          for (const feature of features) {
            const value = (savedVisibility as Record<string, unknown>)[feature.id]
            if (typeof value === 'boolean') this.visibility[feature.id] = value
          }
        }
        if (isGameOverlayToolbarPosition(record.position)) {
          this.position = { x: record.position.x, y: record.position.y }
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[Game overlays] Could not read toolbar settings', error)
      }
    }
  }

  isSender(sender: WebContents): boolean {
    return this.surface?.window.webContents === sender && this.surface.window.isVisible()
  }

  getClickActions(): GameOverlayClickActions {
    return { ...this.clickActions }
  }

  getVisibility(): GameOverlayToolbarVisibility {
    return { ...this.visibility }
  }

  setVisibility(id: unknown, visible: unknown): GameOverlayToolbarVisibility {
    const feature = this.features.find(entry => entry.id === id)
    if (!feature || typeof visible !== 'boolean') throw new Error('Invalid toolbar visibility')
    this.visibility[feature.id] = visible
    this.writeSettings()
    this.refresh()
    return this.getVisibility()
  }

  setClickAction(id: unknown, action: unknown): GameOverlayClickActions {
    const feature = this.features.find(entry => entry.id === id)
    if (!feature || !('toggle' in feature) || !isGameOverlayClickAction(action)) throw new Error('Invalid toolbar click action')
    const next = { ...this.clickActions, [feature.id]: action }
    this.writeSettings(next)
    this.cancelScheduledWrite()
    this.clickActions = next
    this.refresh()
    return this.getClickActions()
  }

  moveBy(dx: unknown, dy: unknown): void {
    if (typeof dx !== 'number' || !Number.isFinite(dx) || typeof dy !== 'number' || !Number.isFinite(dy)) return
    const target = this.client
    const surface = this.surface
    if (!target || !surface) return
    const current = this.resolvePosition(target.bounds, target.width, target.height)
    const next = this.clampPosition({ x: current.x + dx, y: current.y + dy }, target.bounds, target.width, target.height)
    if (next.x === current.x && next.y === current.y) return
    this.position = next
    const bounds = this.boundsFor(target.bounds, target.width, target.height, next)
    if (surface.bounds?.x !== bounds.x || surface.bounds.y !== bounds.y) {
      surface.window.setBounds(bounds)
      surface.bounds = bounds
    }
    this.scheduleSettingsWrite()
  }

  finishMove(): void {
    this.flushSettingsWrite()
  }

  activateFeature(id: unknown): void {
    const feature = this.features.find(entry => entry.id === id)
    if (!feature) throw new Error('Unknown game overlay feature')
    if ('activate' in feature) {
      feature.activate()
      return
    }
    if (this.clickActions[feature.id] === 'settings') feature.openSettings()
    else feature.toggle()
  }

  getVisibleEntries(): GameOverlayToolbarEntry[] {
    return this.getEntries().filter(entry => this.visibility[entry.id])
  }

  getEntries(): GameOverlayToolbarEntry[] {
    return this.features.map((feature): GameOverlayToolbarEntry => {
      if ('activate' in feature) {
        const { label, actionLabel } = gameOverlayActionFeatures[feature.id]
        return { id: feature.id, kind: 'action', label, actionLabel }
      }
      const { label, toggleLabel } = gameOverlayClickFeatures[feature.id]
      return {
        id: feature.id,
        kind: 'status',
        label,
        ...feature.getStatus(),
        actionLabel: this.clickActions[feature.id] === 'settings' ? `打开${label}设置` : toggleLabel,
      }
    })
  }

  refresh(): void {
    const surface = this.surface
    if (!surface?.loaded) return
    const entries = this.getEntries().filter(entry => this.visibility[entry.id])
    const serialized = JSON.stringify(entries)
    if (serialized === this.lastEntries) return
    this.lastEntries = serialized
    surface.window.webContents.send('game-overlays:toolbar-changed', entries)
  }

  hide(): void {
    this.client = undefined
    const window = this.surface?.window
    if (window?.isVisible()) window.hide()
  }

  close(): void {
    if (this.persistTimer) {
      try {
        this.flushSettingsWrite()
      } catch (error) {
        console.warn('[Game overlays] Could not save toolbar position', error)
      }
    }
    this.client = undefined
    const surface = this.surface
    this.surface = undefined
    this.lastEntries = ''
    this.loadFailed = false
    surface?.window.destroy()
  }

  show(clientBounds: Rectangle, canvasRaised: boolean): void {
    if (this.loadFailed) return
    const client = screen.screenToDipRect(null, clientBounds)
    const visibleFeatureCount = this.features.filter(feature => this.visibility[feature.id]).length
    const width = Math.min(client.width, toolbarBaseWidth + 29 * visibleFeatureCount + toolbarGlowInset * 2)
    const height = 34 + toolbarGlowInset * 2
    if (width < 76 || client.height < height) {
      this.hide()
      return
    }
    this.client = { bounds: client, width, height }
    const position = this.resolvePosition(client, width, height)
    const bounds = this.boundsFor(client, width, height, position)
    const surface = this.surface
    if (!surface) {
      try {
        this.createWindow(bounds)
      } catch (error) {
        this.fail(error)
      }
      return
    }
    if (!surface.loaded) return
    const previous = surface.bounds
    const moved = previous?.x !== bounds.x || previous.y !== bounds.y || previous.width !== width || previous.height !== height
    if (moved) {
      surface.window.setBounds(bounds)
      surface.bounds = bounds
    }
    const showing = !surface.window.isVisible()
    if (showing) surface.window.showInactive()
    if (showing || moved || canvasRaised) this.raise(surface.window)
  }

  private createWindow(bounds: Rectangle): void {
    const window = new BrowserWindow({
      ...bounds,
      title: toolbarTitle,
      frame: false,
      focusable: false,
      resizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: { preload: this.preload, contextIsolation: true, nodeIntegration: false, sandbox: false },
    })
    const surface = { window, loaded: false, bounds }
    this.surface = surface
    window.on('closed', () => {
      if (this.surface !== surface) return
      this.surface = undefined
      this.lastEntries = ''
    })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(toolbarDocument)}`).then(() => {
      if (this.surface !== surface) return
      surface.loaded = true
      this.refresh()
    }).catch(error => {
      if (this.surface !== surface) return
      this.fail(error)
    })
  }

  private resolvePosition(client: Rectangle, width: number, height: number): GameOverlayToolbarPosition {
    const position = this.position ?? {
      x: Math.floor((client.width - width) / 2),
      y: Math.min(12 - toolbarGlowInset, client.height - height),
    }
    return this.clampPosition(position, client, width, height)
  }

  private clampPosition(position: GameOverlayToolbarPosition, client: Rectangle, width: number, height: number): GameOverlayToolbarPosition {
    return {
      x: Math.max(0, Math.min(position.x, client.width - width)),
      y: Math.max(0, Math.min(position.y, client.height - height)),
    }
  }

  private boundsFor(client: Rectangle, width: number, height: number, position: GameOverlayToolbarPosition): Rectangle {
    return {
      x: client.x + Math.round(position.x),
      y: client.y + Math.round(position.y),
      width,
      height,
    }
  }

  private scheduleSettingsWrite(): void {
    this.cancelScheduledWrite()
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined
      try {
        this.writeSettings()
      } catch (error) {
        console.warn('[Game overlays] Could not save toolbar position', error)
      }
    }, 120)
    this.persistTimer.unref()
  }

  private cancelScheduledWrite(): void {
    if (!this.persistTimer) return
    clearTimeout(this.persistTimer)
    this.persistTimer = undefined
  }

  private flushSettingsWrite(): void {
    if (!this.persistTimer) return
    this.cancelScheduledWrite()
    this.writeSettings()
  }

  private writeSettings(clickActions = this.clickActions): void {
    const settings: { version: 2; clickActions: GameOverlayClickActions; visibility: GameOverlayToolbarVisibility; position?: GameOverlayToolbarPosition } = {
      version: 2,
      clickActions,
      visibility: this.visibility,
      ...(this.position ? { position: { x: Math.round(this.position.x), y: Math.round(this.position.y) } } : {}),
    }
    const temporaryFile = `${this.settingsFile}.tmp`
    mkdirSync(dirname(this.settingsFile), { recursive: true })
    writeFileSync(temporaryFile, JSON.stringify(settings), { encoding: 'utf8', flush: true })
    renameSync(temporaryFile, this.settingsFile)
  }

  private fail(error: unknown): void {
    console.error('[Game overlays] Could not load the toolbar', error)
    this.close()
    this.loadFailed = true
  }
}
