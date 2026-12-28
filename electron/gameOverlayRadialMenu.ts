import { app, BrowserWindow, screen, type Rectangle, type WebContents } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import koffi from 'koffi'
import { gameOverlayFeatureIcons } from '../src/components/overlays/gameOverlayDocuments.js'
import type { GameOverlayToolbarEntry } from './gameOverlayToolbar.js'

const radialSize = 438
const radialRadius = radialSize / 2
const menuTitle = 'SuperPoE2 快速菜单'

function radialLog(message: string, details?: unknown): void {
  try {
    const directory = app.getPath('logs')
    mkdirSync(directory, { recursive: true })
    appendFileSync(join(directory, 'game-overlay-radial.log'), new Date().toISOString() + ' ' + message + (details === undefined ? '' : ' ' + JSON.stringify(details)) + '\n')
  } catch {
    // Diagnostics must never interrupt the overlay.
  }
}

function radialDocument(entries: readonly GameOverlayToolbarEntry[]): string {
  const serialized = JSON.stringify(entries).replace(/</g, '\\u003c')
  const icons = JSON.stringify(gameOverlayFeatureIcons).replace(/</g, '\\u003c')
  const sectorAngle = 360 / entries.length
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<title>${menuTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; color: #f1f1f1; font-family: 'Segoe UI', 'Microsoft YaHei UI', sans-serif; user-select: none; }
  .wheel { position: relative; width: 100%; height: 100%; }
  .ring, .separators, .highlight { position: absolute; inset: calc(50% - 179px); border-radius: 50%; pointer-events: none; }
  .ring { background: radial-gradient(ellipse at 50% 0%, #202020, #101010 58%, #080808); border: 1px solid #414141; box-shadow: 0 12px 28px 4px rgba(0,0,0,.78), 0 0 16px 3px rgba(0,0,0,.6), inset 0 1px rgba(255,255,255,.13), inset 0 0 0 5px #0b0b0b; }
  .separators { background: repeating-conic-gradient(from -${sectorAngle / 2}deg, #363636 0 .5deg, transparent .5deg ${sectorAngle}deg); mask: radial-gradient(circle, transparent 74px, #000 76px 172px, transparent 174px); }
  .highlight { background: conic-gradient(from var(--start, 0deg), transparent 0 .6deg, #d4d4d4 1.2deg ${sectorAngle - 1.2}deg, transparent ${sectorAngle - .6}deg); mask: radial-gradient(circle, transparent 74px, rgba(0,0,0,.08) 76px, rgba(0,0,0,.17) 167px, #000 175px 177px, transparent 179px); opacity: 0; transition: opacity .12s ease; }
  .wheel.has-selection .highlight { opacity: 1; }
  .center { position: absolute; inset: calc(50% - 73px); display: grid; place-content: center; justify-items: center; gap: 12px; border: 1px solid #424242; border-radius: 50%; background: radial-gradient(ellipse at 50% 10%, #242424, #111 59%, #080808 92%); text-align: center; box-shadow: 0 0 0 5px #0a0a0a, 0 5px 16px 5px rgba(0,0,0,.58), inset 0 1px rgba(255,255,255,.12); }
  .center::before { content: ''; position: absolute; inset: 5px; border: 1px solid #ffffff0c; border-radius: inherit; pointer-events: none; }
  .center strong { font-size: 16px; font-weight: 650; letter-spacing: .08em; }
  .center-controls { display: flex; align-items: center; gap: 7px; padding: 6px 8px; border: 1px solid #323232; border-radius: 999px; background: #090909; color: #b9b9b9; font-size: 10px; }
  .center-controls span { display: flex; align-items: center; gap: 3px; white-space: nowrap; }
  .center-controls span + span { padding-left: 7px; border-left: 1px solid #363636; }
  kbd { color: #f1f1f1; font: 600 10px 'Segoe UI', 'Microsoft YaHei UI', sans-serif; }
  .item { position: absolute; width: 100px; height: 68px; transform: translate(-50%,-50%); display: grid; justify-items: center; align-content: center; gap: 3px; border: 1px solid transparent; border-radius: 15px; background: transparent; color: #d6d6d6; text-align: center; cursor: pointer; transition: color .12s ease, text-shadow .12s ease; }
  .item:hover, .item:focus-visible { color: #fff; text-shadow: 0 0 10px rgba(255,255,255,.35); }
  .item:focus-visible { outline: 1px solid #b4b4b4; }
  .item-icon { display: grid; place-items: center; height: 24px; color: #c7c7c7; }
  .item-icon svg { display: block; width: 23px; height: 23px; }
  .item:hover .item-icon, .item:focus-visible .item-icon { color: #fff; filter: drop-shadow(0 0 6px rgba(255,255,255,.45)); }
  .item strong { font: 600 13px/1.3 'Segoe UI', 'Microsoft YaHei UI', sans-serif; white-space: nowrap; }
  .item small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #a7a7a7; font: 11px/1.25 'Segoe UI', 'Microsoft YaHei UI', sans-serif; }
  .item[data-tone="active"] small::before, .item[data-tone="waiting"] small::before, .item[data-tone="failed"] small::before { content: ''; display: inline-block; width: 5px; height: 5px; margin-right: 4px; border-radius: 50%; background: #58b787; vertical-align: 2px; }
  .item[data-tone="waiting"] small::before { background: #e8bf80; }
  .item[data-tone="failed"] small::before { background: #f0a792; }
  @media (prefers-reduced-motion: reduce) { .item, .highlight { transition: none; } }
</style>
<div class="wheel">
  <div class="ring"></div>
  ${entries.length > 1 ? '<div class="separators"></div>' : ''}
  <div class="highlight"></div>
  <div class="center">
    <strong>快速菜单</strong>
    <div class="center-controls"><span><kbd>左键</kbd>执行</span><span><kbd>Esc</kbd>取消</span></div>
  </div>
</div>
<script>
  const entries = ${serialized};
  const icons = ${icons};
  const wheel = document.querySelector('.wheel');
  const highlight = document.querySelector('.highlight');
  const radius = 126;
  const cx = ${radialRadius};
  const cy = ${radialRadius};
  const angleStart = -Math.PI / 2;
  entries.forEach((entry, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'item';
    const angle = angleStart + index * Math.PI * 2 / entries.length;
    button.style.left = (cx + Math.cos(angle) * radius) + 'px';
    button.style.top = (cy + Math.sin(angle) * radius) + 'px';
    button.innerHTML = '<span class="item-icon" aria-hidden="true"></span><strong></strong><small></small>';
    button.querySelector('.item-icon').innerHTML = icons[entry.id] || '';
    button.querySelector('strong').textContent = entry.label;
    button.querySelector('small').textContent = entry.kind === 'status' ? entry.text : '打开';
    if (entry.kind === 'status') button.dataset.tone = entry.tone;
    button.title = entry.actionLabel;
    button.addEventListener('mouseenter', () => {
      highlight.style.setProperty('--start', ((index - .5) * ${sectorAngle}) + 'deg');
      wheel.classList.add('has-selection');
    });
    button.addEventListener('mouseleave', () => wheel.classList.remove('has-selection'));
    button.addEventListener('pointerup', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      window.pob2OverlayToolbar.activateFeature(entry.id);
    });
    wheel.append(button);
  });
  wheel.addEventListener('pointerup', event => { if (event.button === 0) window.pob2OverlayToolbar.closeRadialMenu(); });
</script>
</html>`
}

export class GameOverlayRadialMenu {
  private window?: BrowserWindow
  private pollTimer?: NodeJS.Timeout
  private previousLeft = false
  private lastOpenAt = 0
  private readonly getAsyncKeyState = koffi.load('user32.dll').func('__stdcall', 'GetAsyncKeyState', 'int16_t', ['int32_t'])

  constructor(
    private readonly preload: string,
    private readonly game: { getForegroundClient: () => { bounds: Rectangle } | undefined },
    private readonly getEntries: () => GameOverlayToolbarEntry[],
    private readonly activate: (id: string) => void,
    private readonly raiseWindow: (window: BrowserWindow) => boolean,
  ) {
    radialLog('started')
  }

  isSender(sender: WebContents): boolean {
    return this.window?.webContents === sender && !this.window.isDestroyed()
  }

  close(): void {
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.pollTimer = undefined
    const window = this.window
    this.window = undefined
    if (window && !window.isDestroyed()) window.destroy()
  }

  raise(): void {
    if (this.window?.isVisible()) this.raiseWindow(this.window)
  }

  dispose(): void {
    this.close()
  }

  closeFromRenderer(): void {
    this.close()
  }

  activateFeature(id: unknown): void {
    if (typeof id !== 'string') return
    this.activate(id)
    this.close()
  }

  private poll(): void {
    const window = this.window
    if (!window) return
    const left = this.isKeyDown(0x01)
    const leftPressed = left && !this.previousLeft
    this.previousLeft = left

    if (this.isKeyDown(0x1b)) {
      this.close()
    } else if (leftPressed) {
      const { x, y } = screen.getCursorScreenPoint()
      const bounds = window.getBounds()
      if (x < bounds.x || x >= bounds.x + bounds.width || y < bounds.y || y >= bounds.y + bounds.height) this.close()
    }
  }

  private isKeyDown(key: number): boolean {
    return (this.getAsyncKeyState(key) & 0x8000) !== 0
  }

  openAtCursor(): void {
    if (this.window && !this.window.isDestroyed()) return
    if (Date.now() - this.lastOpenAt < 500) return
    this.lastOpenAt = Date.now()
    const entries = this.getEntries()
    if (!entries.length) { radialLog('open-skipped-no-entries'); return }
    const cursor = screen.getCursorScreenPoint()
    const bounds = { x: Math.round(cursor.x - radialRadius), y: Math.round(cursor.y - radialRadius), width: radialSize, height: radialSize }
    const window = new BrowserWindow({
      ...bounds,
      title: menuTitle,
      frame: false,
      transparent: true,
      resizable: false,
      focusable: false,
      skipTaskbar: false,
      alwaysOnTop: true,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: { preload: this.preload, contextIsolation: true, nodeIntegration: false, sandbox: false },
    })
    this.window = window
    this.previousLeft = this.isKeyDown(0x01)
    this.pollTimer = setInterval(() => this.poll(), 16)
    this.pollTimer.unref()
    radialLog('window-created', { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, entries: entries.map(entry => entry.id) })
    window.setIgnoreMouseEvents(false)
    window.on('closed', () => { if (this.window === window) this.close() })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(radialDocument(entries))}`).then(() => {
      if (this.window !== window) return
      if (!this.game.getForegroundClient()) {
        this.close()
        return
      }
      window.showInactive()
      const raised = this.raiseWindow(window)
      radialLog('window-shown', { visible: window.isVisible(), raised, bounds: window.getBounds() })
    }).catch(error => {
      if (this.window !== window) return
      const message = error instanceof Error ? error.message : String(error)
      radialLog('window-show-failed', { message: message.split(" loading 'data:")[0] })
      this.close()
    })
  }
}
