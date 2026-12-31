import { BrowserWindow, screen, type Rectangle } from 'electron'
import { coopOverlayDocument, coopOverlayTitle } from '../src/components/overlays/gameOverlayDocuments.js'
import { players, type CoopState } from '../src/types/controllerCoop.js'

function statusText(state: CoopState): string {
  if (!state.enabled || state.mode !== 'coop') return ''
  if (state.source === undefined) return '等待输入源'
  if (state.identifying) return `核对 ${state.identifying}`
  const target = state.target === 'both' ? 'A + B' : state.target
  const missing = players.filter(player => state.devices[player].status !== 'connected')
  return missing.length ? `${target} · ${missing.join(' + ')} 离线` : target
}

export class ControllerCoopOverlay {
  private text = ''
  private window?: BrowserWindow
  private loaded = false
  private bounds?: Rectangle
  private loadFailed = false

  constructor(private readonly raise: (window: BrowserWindow) => void) {}

  setState(state: CoopState): void {
    const text = statusText(state)
    if (this.text === text) return
    this.text = text
    if (!text) this.close()
    else if (this.window && this.loaded) this.render(this.window)
  }

  update(clientBounds: Rectangle | undefined, canvasRaised: boolean): void {
    if (!this.text || this.loadFailed) return
    const client = clientBounds && screen.screenToDipRect(null, clientBounds)
    const width = 208
    const height = 44
    if (!client || client.width < width || client.height < height) {
      if (this.window?.isVisible()) this.window.hide()
      return
    }
    const bounds = {
      x: client.x + Math.floor((client.width - width) / 2),
      y: client.y + Math.min(52, client.height - height),
      width, height,
    }
    const window = this.window
    if (!window) {
      this.createWindow(bounds)
      return
    }
    if (!this.loaded) return
    const moved = this.bounds?.x !== bounds.x || this.bounds.y !== bounds.y
    if (moved) {
      window.setBounds(bounds)
      this.bounds = bounds
    }
    const showing = !window.isVisible()
    if (showing) window.showInactive()
    if (showing || moved || canvasRaised) this.raise(window)
  }

  close(): void {
    const window = this.window
    this.window = undefined
    this.loaded = false
    this.loadFailed = false
    if (window && !window.isDestroyed()) window.destroy()
  }

  private createWindow(bounds: Rectangle): void {
    const window = new BrowserWindow({
      ...bounds,
      title: coopOverlayTitle,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      alwaysOnTop: true,
      focusable: false,
      resizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      webPreferences: { sandbox: true },
    })
    this.window = window
    this.bounds = bounds
    window.setIgnoreMouseEvents(true)
    window.on('closed', () => {
      if (this.window === window) this.close()
    })
    window.webContents.on('render-process-gone', () => {
      if (this.window === window) this.close()
    })
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(coopOverlayDocument)}`).then(() => {
      if (this.window !== window) return
      this.loaded = true
      this.render(window)
    }).catch(error => this.fail(window, error))
  }

  private render(window: BrowserWindow): void {
    void window.webContents.executeJavaScript(`window.setCoopStatus(${JSON.stringify(this.text)})`)
      .catch(error => this.fail(window, error))
  }

  private fail(window: BrowserWindow, error: unknown): void {
    if (this.window !== window) return
    console.error('[Game overlays] Controller status failed', error)
    this.close()
    this.loadFailed = true
  }
}
