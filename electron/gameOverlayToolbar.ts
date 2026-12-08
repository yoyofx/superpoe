import { BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import { toolbarDocument, toolbarGlowInset, toolbarTitle } from '../src/components/overlays/gameOverlayDocuments.js'

export type GameOverlayToolbarStatus = {
  text: string
  tone: 'off' | 'waiting' | 'active' | 'failed'
}

export type GameOverlayToolbarEntry = GameOverlayToolbarStatus & { id: string; label: string }

export type GameOverlayToolbarFeature = Pick<GameOverlayToolbarEntry, 'id' | 'label'> & {
  getStatus: () => GameOverlayToolbarStatus
}

export class GameOverlayToolbar {
  private surface?: { window: BrowserWindow; loaded: boolean; bounds?: Rectangle }
  private lastEntries = ''
  private loadFailed = false

  constructor(
    private readonly preload: string,
    private readonly features: readonly GameOverlayToolbarFeature[],
    private readonly raise: (window: BrowserWindow) => void,
  ) {}

  isSender(sender: WebContents): boolean {
    return this.surface?.window.webContents === sender && this.surface.window.isVisible()
  }

  refresh(): void {
    const surface = this.surface
    if (!surface?.loaded) return
    const entries: GameOverlayToolbarEntry[] = this.features.map(({ id, label, getStatus }) => ({ id, label, ...getStatus() }))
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
