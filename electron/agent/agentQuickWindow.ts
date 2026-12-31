import { BrowserWindow, screen, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import type { AgentBuildSnapshot, AgentContext, AgentConversation } from '../../src/types/agent.js'

export class AgentQuickWindow {
  private window?: BrowserWindow
  private pending?: { id: string; finish: (build?: AgentBuildSnapshot) => void }
  context: AgentContext = { language: 'en' }

  constructor(private readonly preload: string, private readonly rendererUrl?: string) {}

  private gamePid?: number

  show(gamePid?: number): void {
    if (this.window && !this.window.isDestroyed()) {
      if (!this.window.webContents.isLoadingMainFrame()) this.window.focus()
      return
    }
    this.gamePid = gamePid
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const width = Math.min(520, area.width)
    const height = Math.min(320, area.height)
    const window = new BrowserWindow({
      x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) * 0.22),
      width, height, title: 'PoE2 助手', show: false, frame: false, resizable: false, skipTaskbar: true,
      alwaysOnTop: true, fullscreenable: false, backgroundColor: '#060606',
      webPreferences: { preload: this.preload, sandbox: true, nodeIntegration: false, contextIsolation: true },
    })
    this.window = window
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.once('ready-to-show', () => {
      if (window.isDestroyed()) return
      window.show()
      window.focus()
    })
    window.on('closed', () => { if (this.window === window) this.window = undefined })
    const url = new URL(this.rendererUrl || 'app://localhost/index.html')
    url.searchParams.set('surface', 'agent-quick')
    void window.loadURL(url.href).catch(() => { if (!window.isDestroyed()) window.destroy() })
  }

  owns(event: IpcMainInvokeEvent): boolean {
    const window = this.window
    return Boolean(window && !window.isDestroyed() && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame)
  }

  updateContext(value: AgentContext): void {
    this.context = value
    this.send('agent:context', value)
  }

  publish(conversation: AgentConversation): void {
    this.send('agent:conversation', conversation)
  }

  get returnGamePid() {
    return this.window?.isFocused() ? this.gamePid : undefined
  }

  close(): void {
    if (this.window && !this.window.isDestroyed()) this.window.close()
  }

  requestSnapshot(parent: BrowserWindow): Promise<AgentBuildSnapshot | undefined> {
    if (this.pending || parent.isDestroyed() || parent.webContents.isLoadingMainFrame()) return Promise.reject(new Error('Assistant build snapshot unavailable'))
    return new Promise((resolve, reject) => {
      const id = randomUUID()
      const timeout = setTimeout(() => {
        this.pending = undefined
        reject(new Error('Assistant build snapshot timed out'))
      }, 4000)
      this.pending = { id, finish: (build) => {
        clearTimeout(timeout)
        this.pending = undefined
        resolve(build)
      } }
      try { parent.webContents.send('agent:snapshot-requested', id) } catch (error) {
        clearTimeout(timeout)
        this.pending = undefined
        reject(error)
      }
    })
  }

  acceptSnapshot(id: unknown, build?: AgentBuildSnapshot): void {
    const pending = this.pending
    if (pending?.id === id) pending?.finish(build)
  }

  private send(channel: string, value: AgentContext | AgentConversation): void {
    const window = this.window
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, value)
  }
}
