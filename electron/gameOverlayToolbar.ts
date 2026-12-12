import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import { toolbarDocument, toolbarGlowInset, toolbarTitle } from '../src/components/overlays/gameOverlayDocuments.js'
import { defaultGameOverlayClickActions, gameOverlayFeatures, isGameOverlayClickAction, type GameOverlayClickActions, type GameOverlayFeatureId } from '../src/types/gameOverlays.js'

export type GameOverlayToolbarStatus = {
  text: string
  tone: 'off' | 'waiting' | 'active' | 'failed'
}

export type GameOverlayToolbarEntry = GameOverlayToolbarStatus & { id: GameOverlayFeatureId; label: string; actionLabel: string }

export type GameOverlayToolbarFeature = Pick<GameOverlayToolbarEntry, 'id'> & {
  getStatus: () => GameOverlayToolbarStatus
  openSettings: () => void
  toggle: () => void
}

export class GameOverlayToolbar {
  private surface?: { window: BrowserWindow; loaded: boolean; bounds?: Rectangle }
  private lastEntries = ''
  private loadFailed = false
  private clickActions = { ...defaultGameOverlayClickActions }

  constructor(
    private readonly preload: string,
    private readonly features: readonly GameOverlayToolbarFeature[],
    private readonly raise: (window: BrowserWindow) => void,
    private readonly settingsFile: string,
  ) {
    try {
      const saved = JSON.parse(readFileSync(settingsFile, 'utf8')) as Partial<GameOverlayClickActions> | null
      for (const { id } of features) {
        const action = saved?.[id]
        if (isGameOverlayClickAction(action)) this.clickActions[id] = action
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

  setClickAction(id: unknown, action: unknown): GameOverlayClickActions {
    const feature = this.features.find(entry => entry.id === id)
    if (!feature || !isGameOverlayClickAction(action)) throw new Error('Invalid toolbar click action')
    const next = { ...this.clickActions, [feature.id]: action }
    const temporaryFile = `${this.settingsFile}.tmp`
    mkdirSync(dirname(this.settingsFile), { recursive: true })
    writeFileSync(temporaryFile, JSON.stringify(next), { encoding: 'utf8', flush: true })
    renameSync(temporaryFile, this.settingsFile)
    this.clickActions = next
    this.refresh()
    return this.getClickActions()
  }

  activateFeature(id: unknown): void {
    const feature = this.features.find(entry => entry.id === id)
    if (!feature) throw new Error('Unknown game overlay feature')
    if (this.clickActions[feature.id] === 'settings') feature.openSettings()
    else feature.toggle()
  }

  refresh(): void {
    const surface = this.surface
    if (!surface?.loaded) return
    const entries: GameOverlayToolbarEntry[] = this.features.map(({ id, getStatus }) => {
      const { label, toggleLabel } = gameOverlayFeatures[id]
      return {
        id, label, ...getStatus(),
        actionLabel: this.clickActions[id] === 'settings' ? `打开${label}设置` : toggleLabel,
      }
    })
    const serialized = JSON.stringify(entries)
    if (serialized === this.lastEntries) return
    this.lastEntries = serialized
    surface.window.webContents.send('game-overlays:toolbar-changed', entries)
  }

  hide(): void {
    const window = this.surface?.window
    if (window?.isVisible()) window.hide()
  }

  close(): void {
    const surface = this.surface
    this.surface = undefined
    this.lastEntries = ''
    this.loadFailed = false
    surface?.window.destroy()
  }

  show(clientBounds: Rectangle, canvasRaised: boolean): void {
    if (this.loadFailed) return
    const client = screen.screenToDipRect(null, clientBounds)
    const width = Math.min(client.width, 48 + 29 * this.features.length + toolbarGlowInset * 2)
    const height = 34 + toolbarGlowInset * 2
    if (width < 76 || client.height < height) {
      this.hide()
      return
    }
    const bounds = {
      x: client.x + Math.floor((client.width - width) / 2),
      y: client.y + Math.min(12 - toolbarGlowInset, client.height - height),
      width,
      height,
    }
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

  private fail(error: unknown): void {
    console.error('[Game overlays] Could not load the toolbar', error)
    this.close()
    this.loadFailed = true
  }
}
