import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { app, BrowserWindow, globalShortcut, screen, type Rectangle, type WebContents } from 'electron'
import koffi from 'koffi'
import { radarDocument, radarTitle } from '../src/components/overlays/gameOverlayDocuments.js'
import { defaultGameRadarMarkerScale, defaultGameRadarOutlineOpacity, isGameRadarMarkerScale, isGameRadarOutlineOpacity, type GameRadarConnection, type GameRadarRouteMode, type GameRadarStatus } from '../src/types/gameRadar.js'
import { defaultGameRadarIconLayers, gameRadarIconLayers, type GameRadarIconLayer } from '../src/types/gameRadarIcons.js'
import type { CoopState } from '../src/types/controllerCoop.js'
import { ControllerCoopOverlay } from './controllerCoopOverlay.js'
import type { GameWindowService } from './gameWindowService.js'
import { GameOverlayToolbar, type GameOverlayToolbarFeature, type GameOverlayToolbarStatus } from './gameOverlayToolbar.js'
import { GameOverlayRadialMenu } from './gameOverlayRadialMenu.js'
import { GameRadarMemory, type RadarFrame } from './gameRadarMemory.js'
import { GameRadarDiagnostics } from './gameRadarDiagnostics.js'
import { prepareLandmarkRules } from './gameRadarLandmarks.js'
import { Poe2MemoryCoordinator } from './poe2MemorySession.js'

const settingsShortcut = 'Control+Shift+F9'
const radialMenuShortcut = 'Alt+E'
const settingsTitle = '地图雷达设置'
const topmost = -1 // HWND_TOPMOST
const keepFocus = 0x0210 // SWP_NOACTIVATE | SWP_NOOWNERZORDER
const radarToolbarStatus = {
  off: { text: '已关闭', tone: 'off' },
  'waiting-game': { text: '等待游戏', tone: 'waiting' },
  'waiting-focus': { text: '等待前台', tone: 'waiting' },
  connecting: { text: '连接中', tone: 'waiting' },
  connected: { text: '已连接', tone: 'active' },
  failed: { text: '连接失败', tone: 'failed' },
} satisfies Record<GameRadarStatus['phase'], GameOverlayToolbarStatus>

function sameBounds(first: Rectangle | undefined, second: Rectangle): boolean {
  return first?.x === second.x && first.y === second.y && first.width === second.width && first.height === second.height
}

export class GameOverlayProbe {
  private window?: BrowserWindow
  private readonly controllerCoop = new ControllerCoopOverlay(window => this.raiseOverlayWindow(window))
  private readonly toolbar: GameOverlayToolbar
  private readonly radialMenu: GameOverlayRadialMenu
  private settingsWindow?: BrowserWindow
  private diagnosticsWindow?: BrowserWindow
  private timer?: NodeJS.Timeout
  private loaded = false
  private frame = ''
  private drawnOutline?: NonNullable<RadarFrame['outline']>['geometry']
  private rendering = false
  private readonly diagnostics = new GameRadarDiagnostics(app.getVersion())
  private readonly memory: GameRadarMemory
  private previousForeground?: boolean
  private hasDrawn = false
  private clientBounds?: Rectangle
  private lastClient?: { pid: number; seenAt: number }
  private overlaysEnabled = true
  private radarRequested = false
  private status: GameRadarStatus = { overlaysEnabled: true, controllerCoopOverlayEnabled: true, enabled: false, phase: 'off', multiRoute: true, showOutline: true, outlineOpacity: defaultGameRadarOutlineOpacity, iconLayers: { ...defaultGameRadarIconLayers }, markerScale: defaultGameRadarMarkerScale, routeMode: 'walk', routeTarget: '', routeTargets: [] }
  private readonly setWindowPos = koffi.load('user32.dll').func(
    'bool __stdcall SetWindowPos(uintptr_t, intptr_t, int, int, int, int, uint32_t)',
  )
  private readonly registered: boolean
  private readonly radialMenuRegistered: boolean

  constructor(
    private readonly game: GameWindowService,
    private readonly onStatusChanged: (status: GameRadarStatus) => void,
    private readonly settings: { url: string; preload: string; preferencesFile: string },
    memoryCoordinator: Poe2MemoryCoordinator,
    toolbarPreload: string,
    toolbarSettingsFile: string,
    extraFeatures: readonly GameOverlayToolbarFeature[],
  ) {
    this.memory = new GameRadarMemory(this.diagnostics, memoryCoordinator)
    try {
      const saved = JSON.parse(readFileSync(settings.preferencesFile, 'utf8')) as { overlaysEnabled?: unknown; controllerCoopOverlayEnabled?: unknown; markerScale?: unknown; outlineOpacity?: unknown; iconLayers?: Partial<Record<GameRadarIconLayer, unknown>> } | null
      if (typeof saved?.overlaysEnabled === 'boolean') this.overlaysEnabled = saved.overlaysEnabled
      if (typeof saved?.controllerCoopOverlayEnabled === 'boolean') this.status.controllerCoopOverlayEnabled = saved.controllerCoopOverlayEnabled
      if (isGameRadarMarkerScale(saved?.markerScale)) this.status.markerScale = saved.markerScale
      if (isGameRadarOutlineOpacity(saved?.outlineOpacity)) this.status.outlineOpacity = saved.outlineOpacity
      for (const layer of gameRadarIconLayers) {
        const enabled = saved?.iconLayers?.[layer]
        if (typeof enabled === 'boolean') this.status.iconLayers[layer] = enabled
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[Game radar] Could not read radar settings', error)
      }
    }
    this.status.overlaysEnabled = this.overlaysEnabled
    this.toolbar = new GameOverlayToolbar(toolbarPreload, [{
      id: 'map-radar',
      openSettings: () => this.openSettings(),
      toggle: () => this.setEnabled(!this.status.enabled),
      getStatus: () => {
        if (this.status.phase === 'failed' && this.status.reason === 'overlay') {
          return { text: '启动失败', tone: 'failed' }
        }
        if (this.status.phase === 'failed' && this.status.reason === 'game-read') {
          return { text: '读取失败', tone: 'failed' }
        }
        return radarToolbarStatus[this.status.phase]
      },
    }, ...extraFeatures], window => this.raiseOverlayWindow(window), toolbarSettingsFile)
    this.radialMenu = new GameOverlayRadialMenu(
      toolbarPreload,
      this.game,
      () => this.toolbar.getVisibleEntries(),
      id => this.toolbar.activateFeature(id),
      window => this.raiseOverlayWindow(window),
    )
    this.registered = globalShortcut.register(settingsShortcut, () => {
      if (this.settingsWindow) this.settingsWindow.close()
      else this.openSettings()
    })
    this.radialMenuRegistered = globalShortcut.register(radialMenuShortcut, () => {
      if (this.overlaysEnabled && this.game.getForegroundClient()) this.radialMenu.openAtCursor()
    })
    if (!this.registered) console.warn(`[Game radar] ${settingsShortcut} is unavailable`)
    if (!this.radialMenuRegistered) console.warn(`[Game overlays] ${radialMenuShortcut} is unavailable`)
    this.syncEnabled()
  }

  dispose(): void {
    if (this.registered) globalShortcut.unregister(settingsShortcut)
    if (this.radialMenuRegistered) globalShortcut.unregister(radialMenuShortcut)
    this.settingsWindow?.destroy()
    this.diagnosticsWindow?.destroy()
    this.radialMenu.dispose()
    this.stopOverlays()
    this.stopRadar()
  }

  isSettingsSender(sender: WebContents): boolean {
    return this.settingsWindow?.webContents === sender
  }

  isDiagnosticsSender(sender: WebContents): boolean {
    return this.diagnosticsWindow?.webContents === sender
  }

  getDiagnostics() {
    return this.diagnostics.getLog()
  }

  openDiagnostics(): void {
    if (this.diagnosticsWindow) {
      this.diagnosticsWindow.show()
      return
    }
    const url = new URL(this.settings.url)
    url.searchParams.set('surface', 'game-radar-diagnostics')
    const window = new BrowserWindow({
      title: '地图雷达日志',
      width: 760,
      height: 520,
      minWidth: 480,
      minHeight: 330,
      show: false,
      backgroundColor: '#060606',
      webPreferences: { preload: this.settings.preload, contextIsolation: true, nodeIntegration: false, sandbox: false },
    })
    this.diagnosticsWindow = window
    window.on('closed', () => { this.diagnosticsWindow = undefined })
    window.on('page-title-updated', event => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.once('ready-to-show', () => window.show())
    void window.loadURL(url.href).catch(error => {
      if (window.isDestroyed()) return
      console.error('[Game radar] Could not load the diagnostics window', error)
      window.destroy()
    })
  }

  refreshToolbar(): void {
    this.toolbar.refresh()
  }

  isToolbarSender(sender: WebContents): boolean {
    return this.overlaysEnabled && this.toolbar.isSender(sender) && Boolean(this.game.getForegroundClient())
  }

  isRadialMenuSender(sender: WebContents): boolean {
    return this.overlaysEnabled && this.radialMenu.isSender(sender)
  }

  getToolbarClickActions() {
    return this.toolbar.getClickActions()
  }

  getToolbarVisibility() {
    return this.toolbar.getVisibility()
  }

  setToolbarClickAction(id: unknown, action: unknown) {
    return this.toolbar.setClickAction(id, action)
  }

  setToolbarVisibility(id: unknown, visible: unknown) {
    return this.toolbar.setVisibility(id, visible)
  }

  activateToolbarFeature(id: unknown): void {
    this.toolbar.activateFeature(id)
  }

  activateRadialFeature(id: unknown): void {
    this.radialMenu.activateFeature(id)
  }

  closeRadialMenu(): void {
    this.radialMenu.closeFromRenderer()
  }

  moveToolbar(dx: unknown, dy: unknown): void {
    this.toolbar.moveBy(dx, dy)
  }

  finishToolbarMove(): void {
    this.toolbar.finishMove()
  }

  openSettings(): void {
    if (this.settingsWindow) {
      if (this.settingsWindow.isVisible()) this.settingsWindow.focus()
      return
    }
    const game = this.game.getForegroundClient()
    const display = game
      ? screen.getDisplayMatching(screen.screenToDipRect(null, game.bounds))
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const area = display.workArea
    const width = 365
    const height = Math.min(480, area.height - 28)
    const window = new BrowserWindow({
      title: settingsTitle,
      x: Math.max(area.x, area.x + area.width - width - 24),
      y: area.y + 28,
      width,
      height,
      frame: false,
      resizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      backgroundColor: '#060606',
      webPreferences: { preload: this.settings.preload, contextIsolation: true, nodeIntegration: false, sandbox: false },
    })
    this.settingsWindow = window
    let restoreGameFocus = false
    window.on('close', () => { restoreGameFocus = Boolean(game) && window.isFocused() })
    window.on('closed', () => {
      this.settingsWindow = undefined
      if (restoreGameFocus) this.game.focusGame()
    })
    window.on('page-title-updated', event => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.key !== 'Escape') return
      event.preventDefault()
      window.close()
    })
    window.once('ready-to-show', () => window.show())
    void window.loadURL(this.settings.url).catch(error => {
      if (window.isDestroyed()) return
      console.error('[Game radar] Could not load the settings window', error)
      window.close()
    })
  }

  getStatus(): GameRadarStatus {
    return this.status
  }

  setControllerCoopState(state: CoopState): void {
    this.controllerCoop.setState(state)
  }

  setControllerCoopOverlayEnabled(enabled: boolean): void {
    if (this.status.controllerCoopOverlayEnabled === enabled) return
    this.savePreferences({ ...this.status, controllerCoopOverlayEnabled: enabled })
    if (!enabled) this.controllerCoop.close()
  }

  setOverlaysEnabled(enabled: boolean): void {
    if (this.overlaysEnabled === enabled) return
    const previous = this.overlaysEnabled
    this.overlaysEnabled = enabled
    try {
      this.writePreferences({ ...this.status, overlaysEnabled: enabled })
    } catch (error) {
      this.overlaysEnabled = previous
      throw error
    }
    if (this.radarRequested) {
      if (enabled) this.diagnostics.beginSession()
      this.diagnostics.record(enabled ? 'overlays-enabled' : 'overlays-disabled')
    }
    this.syncEnabled()
  }

  setEnabled(enabled: boolean): void {
    if (!this.overlaysEnabled) throw new Error('Game overlays are turned off')
    if (this.radarRequested === enabled) return
    this.radarRequested = enabled
    if (enabled) this.diagnostics.beginSession()
    this.diagnostics.record(enabled ? 'radar-enabled' : 'radar-disabled')
    this.syncEnabled()
  }

  private syncEnabled(): void {
    if (!this.overlaysEnabled || !this.radarRequested) {
      this.stopRadar()
      this.publish({ enabled: false, phase: 'off' })
    } else {
      void prepareLandmarkRules()
    }
    if (this.overlaysEnabled) {
      this.timer ??= setInterval(() => this.update(), 50)
      this.update()
    } else {
      this.stopOverlays()
    }
  }

  setRoute(mode: GameRadarRouteMode, target: string): void {
    if (mode === this.status.routeMode && target === this.status.routeTarget) return
    if (mode === 'off') this.memory.cancelRoute()
    this.publish(this.status, { ...this.status, routeMode: mode, routeTarget: target })
    if (this.status.enabled) this.update()
  }

  setMultiRoute(multiRoute: boolean): void {
    if (multiRoute === this.status.multiRoute) return
    this.publish(this.status, { ...this.status, multiRoute })
    if (this.status.enabled) this.update()
  }

  setShowOutline(showOutline: boolean): void {
    if (showOutline === this.status.showOutline) return
    this.publish(this.status, { ...this.status, showOutline })
    if (this.status.enabled) this.update()
  }

  setMarkerScale(markerScale: number): void {
    if (markerScale === this.status.markerScale) return
    this.savePreferences({ ...this.status, markerScale })
  }

  setOutlineOpacity(outlineOpacity: number): void {
    if (outlineOpacity === this.status.outlineOpacity) return
    this.savePreferences({ ...this.status, outlineOpacity })
  }

  setIconLayer(layer: GameRadarIconLayer, enabled: boolean): void {
    if (enabled === this.status.iconLayers[layer]) return
    this.savePreferences({ ...this.status, iconLayers: { ...this.status.iconLayers, [layer]: enabled } })
    if (this.status.enabled) this.update()
  }

  private savePreferences(settings: GameRadarStatus): void {
    this.writePreferences(settings)
    this.publish(this.status, settings)
  }

  private writePreferences(settings: GameRadarStatus): void {
    const { overlaysEnabled, controllerCoopOverlayEnabled, markerScale, outlineOpacity, iconLayers } = settings
    const file = this.settings.preferencesFile
    const temporaryFile = `${file}.tmp`
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temporaryFile, JSON.stringify({ overlaysEnabled, controllerCoopOverlayEnabled, markerScale, outlineOpacity, iconLayers }), { encoding: 'utf8', flush: true })
    renameSync(temporaryFile, file)
  }

  private publish(
    connection: GameRadarConnection,
    settings: Pick<GameRadarStatus, 'controllerCoopOverlayEnabled' | 'multiRoute' | 'routeMode' | 'routeTarget' | 'showOutline' | 'outlineOpacity' | 'markerScale' | 'iconLayers'> = this.status,
  ): void {
    const previous = this.status
    const routeTargets = this.memory.routeTargets
    const { controllerCoopOverlayEnabled, multiRoute, routeMode, showOutline, outlineOpacity, markerScale, iconLayers } = settings
    const routeTarget = routeTargets.some(option => option.id === settings.routeTarget) ? settings.routeTarget : ''
    if (previous.overlaysEnabled === this.overlaysEnabled && previous.phase === connection.phase &&
        previous.controllerCoopOverlayEnabled === controllerCoopOverlayEnabled &&
        previous.enabled === connection.enabled && previous.routeMode === routeMode &&
        previous.multiRoute === multiRoute && previous.showOutline === showOutline && previous.outlineOpacity === outlineOpacity && previous.markerScale === markerScale &&
        previous.iconLayers === iconLayers && previous.routeTarget === routeTarget && previous.routeTargets === routeTargets &&
        (previous.phase !== 'failed' || connection.phase !== 'failed' || previous.reason === connection.reason)) return
    if (previous.phase !== connection.phase || (previous.phase === 'failed' && connection.phase === 'failed' && previous.reason !== connection.reason)) {
      const failure = connection.phase === 'failed' ? connection.reason : undefined
      this.diagnostics.record(failure ?? connection.phase, undefined, failure ? 'error' : 'info')
    }
    this.status = { ...connection, overlaysEnabled: this.overlaysEnabled, controllerCoopOverlayEnabled, multiRoute, showOutline, outlineOpacity, markerScale, iconLayers, routeMode, routeTarget, routeTargets }
    this.onStatusChanged(this.status)
    this.settingsWindow?.webContents.send('game-radar:status-changed', this.status)
    this.toolbar.refresh()
  }

  private failOverlay(error: unknown): void {
    console.error('[Game radar] Overlay failed', error)
    this.radarRequested = false
    this.stopRadar()
    this.publish({ enabled: false, phase: 'failed', reason: 'overlay' })
  }

  private waitForForeground(): void {
    const runtime = this.game.getState()
    const lastClient = this.lastClient
    const gameRunning = runtime.status === 'foreground' || runtime.status === 'background'
    if (lastClient) {
      const checkedAt = Date.parse(runtime.checkedAt ?? '')
      const clientChanged = checkedAt >= lastClient.seenAt &&
        (runtime.status === 'stopped' || (gameRunning && runtime.pid !== lastClient.pid))
      if (!clientChanged) {
        if (this.status.phase === 'connecting') this.publish({ enabled: true, phase: 'waiting-focus' })
        return
      }
      this.memory.close()
      this.lastClient = undefined
    }
    this.publish({ enabled: true, phase: gameRunning ? 'waiting-focus' : 'waiting-game' })
  }

  private stopOverlays(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.controllerCoop.close()
    this.toolbar.close()
    this.radialMenu.close()
  }

  private stopRadar(): void {
    this.loaded = false
    this.frame = ''
    this.drawnOutline = undefined
    this.rendering = false
    this.hasDrawn = false
    this.previousForeground = undefined
    this.memory.close()
    this.clientBounds = undefined
    this.lastClient = undefined
    const window = this.window
    this.window = undefined
    window?.destroy()
  }

  private update(): void {
    const client = this.game.getForegroundClient()
    if (!client) this.radialMenu.close()
    let canvasRaised = false
    if (this.radarRequested) {
      try {
        canvasRaised = this.updateRadar(client)
      } catch (error) {
        this.failOverlay(error)
      }
    }
    if (this.status.controllerCoopOverlayEnabled) this.controllerCoop.update(client?.bounds, canvasRaised)
    if (client) {
      this.toolbar.show(client.bounds, canvasRaised)
      if (canvasRaised) this.radialMenu.raise()
    } else {
      this.toolbar.hide()
    }
  }

  private updateRadar(client: ReturnType<GameWindowService['getForegroundClient']>): boolean {
    if (!client) {
      if (this.previousForeground) this.diagnostics.record('focus-lost')
      this.previousForeground = false
      if (this.window?.isVisible()) this.window.hide()
      this.waitForForeground()
      return false
    }

    const { bounds: clientBounds, pid } = client
    if (this.lastClient?.pid !== pid) {
      this.hasDrawn = false
      this.frame = ''
      const runtime = this.game.getState()
      const processName = (runtime.status === 'foreground' || runtime.status === 'background') && runtime.pid === pid
        ? runtime.processName
        : undefined
      this.diagnostics.detectProcess(pid, processName)
      this.publish({ enabled: true, phase: 'connecting' })
    } else if (!this.previousForeground) {
      this.diagnostics.record('focus-restored')
    }
    this.previousForeground = true
    this.lastClient = { pid, seenAt: Date.now() }
    const window = this.window
    if (!window) {
      const probe = new BrowserWindow({
        ...screen.screenToDipRect(null, clientBounds),
        title: radarTitle,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        show: false,
        alwaysOnTop: true,
        focusable: false,
        skipTaskbar: true,
        fullscreenable: false,
        webPreferences: { sandbox: true },
      })
      this.window = probe
      probe.setIgnoreMouseEvents(true)
      void probe.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(radarDocument)}`).then(() => {
        if (this.window !== probe) return
        this.loaded = true
        this.update()
      }).catch((error: unknown) => {
        if (this.window !== probe) return
        this.failOverlay(error)
      })
      return false
    }

    if (!this.loaded) return false
    const { width, height } = clientBounds
    const { routeMode, routeTarget, multiRoute, showOutline, iconLayers } = this.status
    const frame = this.memory.readFrame(pid, width, height, routeMode, routeTarget, multiRoute, showOutline, iconLayers)
    const readStatus = this.memory.readStatus
    if (readStatus === 'connecting' || readStatus === 'connected') {
      this.publish({ enabled: true, phase: readStatus })
    } else {
      this.publish({ enabled: true, phase: 'failed', reason: readStatus })
    }
    if (!frame.markers.length && !frame.icons.length && !frame.route && !frame.outline) {
      if (window.isVisible()) window.hide()
      return false
    }

    const showing = !window.isVisible()
    if (showing) window.showInactive()
    this.draw(window, width, height, frame)

    const repositioned = showing || !sameBounds(this.clientBounds, clientBounds)
    if (repositioned) this.positionCanvas(window, clientBounds)
    return repositioned
  }

  private positionCanvas(window: BrowserWindow, clientBounds: Rectangle): void {
    const { x, y, width, height } = clientBounds

    // Electron bounds are integer DIPs, which can round away physical pixels at non-100% scale.
    // Restore topmost placement after showInactive, which can reopen a click-through window lower in the Z order.
    if (this.setWindowPos(this.nativeHandle(window), topmost, x, y, width, height, keepFocus)) this.clientBounds = clientBounds
  }

  private nativeHandle(window: BrowserWindow): number | bigint {
    const handle = window.getNativeWindowHandle()
    return handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE()
  }

  private raiseOverlayWindow(window: BrowserWindow): boolean {
    // Restore the topmost layer after showInactive without taking focus from the game.
    const keepBounds = 0x0003 // SWP_NOMOVE | SWP_NOSIZE
    return this.setWindowPos(this.nativeHandle(window), topmost, 0, 0, 0, 0, keepFocus | keepBounds)
  }

  private draw(window: BrowserWindow, width: number, height: number, radar: RadarFrame): void {
    if (this.rendering) return
    const { viewport, outline, markers, icons, route } = radar
    const { geometry, ...outlineTransform } = outline ?? {}
    const frame = JSON.stringify({ width, height, viewport, markers, icons, route, outline: outline && outlineTransform, markerScale: this.status.markerScale, outlineOpacity: this.status.outlineOpacity })
    const changedOutline = geometry !== undefined && this.drawnOutline !== geometry
    if (frame === this.frame && !changedOutline) return
    this.frame = frame
    this.rendering = true
    const pid = this.lastClient?.pid
    const updateOutline = changedOutline ? `window.setRadarOutline(${JSON.stringify(geometry)});` : ''
    if (changedOutline) this.drawnOutline = geometry
    void window.webContents.executeJavaScript(`${updateOutline}window.drawRadar(${frame})`).then(() => {
      if (this.window !== window || this.lastClient?.pid !== pid || !window.isVisible() || this.hasDrawn) return
      this.hasDrawn = true
      this.diagnostics.record('drawn', { markers: markers.length, outline: Boolean(outline), paths: route?.paths.length ?? 0 })
    }).catch(error => {
      if (this.window !== window) return
      this.failOverlay(error)
    }).finally(() => {
      if (this.window === window) this.rendering = false
    })
  }
}
