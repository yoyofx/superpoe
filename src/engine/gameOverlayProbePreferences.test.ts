import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getVersion: () => 'test' },
  BrowserWindow: class {
    visible = false
    webContents = {
      on: vi.fn(), setWindowOpenHandler: vi.fn(), send: vi.fn(),
      executeJavaScript: vi.fn(async () => {}),
    }
    setIgnoreMouseEvents = vi.fn()
    setBounds = vi.fn()
    destroy = vi.fn()
    loadURL = vi.fn(async () => {})
    constructor(readonly options: { title: string }) { windows.push(this) }
    on() {}
    getNativeWindowHandle() { return Buffer.alloc(8) }
    isDestroyed() { return this.destroy.mock.calls.length > 0 }
    isVisible() { return this.visible }
    showInactive() { this.visible = true }
    hide() { this.visible = false }
  },
  globalShortcut: { register: () => true, unregister: () => {} },
  screen: { screenToDipRect: (_window: unknown, rect: Record<string, number>) => ({
    x: rect.x / 2, y: rect.y / 2, width: rect.width / 2, height: rect.height / 2,
  }) },
}))

vi.mock('koffi', () => ({
  default: { load: () => ({ func: () => () => false }) },
}))

import { GameOverlayProbe } from '../../electron/gameOverlayProbe.js'
import type { GameWindowService } from '../../electron/gameWindowService.js'
import { Poe2MemoryCoordinator } from '../../electron/poe2MemorySession.js'
import { coopOverlayTitle } from '../components/overlays/gameOverlayDocuments.js'
import type { CoopState } from '../types/controllerCoop.js'
import { neutral } from './controllerCoopRouting.js'

const windows: Array<{
  options: { title: string }
  visible: boolean
  webContents: { executeJavaScript: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> }
  setIgnoreMouseEvents: ReturnType<typeof vi.fn>
  setBounds: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
}> = []
const directories: string[] = []

afterEach(() => {
  windows.length = 0
  vi.useRealTimers()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function createProbe(preferencesFile: string, toolbarSettingsFile: string, getForegroundClient: GameWindowService['getForegroundClient'] = () => undefined): GameOverlayProbe {
  const game = {
    getForegroundClient,
  } as unknown as GameWindowService
  return new GameOverlayProbe(
    game,
    () => {},
    { url: '', preload: '', preferencesFile },
    new Poe2MemoryCoordinator(),
    '',
    toolbarSettingsFile,
    [{
      id: 'controller-coop', getStatus: () => ({ text: '状态条已开启', tone: 'active' }),
      openSettings: vi.fn(), toggle: vi.fn(),
    }],
  )
}

describe('game overlay startup preferences', () => {
  it('shows just the latest coop target in the foreground and follows the master switch', async () => {
    vi.useFakeTimers()
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-overlay-coop-'))
    directories.push(directory)
    let foreground = false
    const bounds = { x: -2000, y: 100, width: 2000, height: 1200 }
    const probe = createProbe(path.join(directory, 'radar.json'), path.join(directory, 'toolbar.json'),
      () => foreground ? { pid: 42, bounds } : undefined)
    const device = { status: 'connected', output: neutral, macroActive: false } as const
    const state: CoopState = {
      sequence: 0, enabled: true, starting: false, source: 0, sources: [0], input: neutral,
      consumed: 0, target: 'both', devices: { A: device, B: device }, running: [],
      driverMissing: false, mode: 'coop', paused: false,
      profiles: {
        single: { gameOnly: true, globalEnabled: false, macros: [] },
        coop: { gameOnly: false, globalEnabled: false, macros: [], switchKey: 'View' },
      },
    }
    try {
      probe.setControllerCoopState(state)
      await vi.advanceTimersByTimeAsync(50)
      expect(windows).toHaveLength(0)
      foreground = true
      vi.advanceTimersByTime(50)
      probe.setControllerCoopState({ ...state, target: 'A' })
      await vi.advanceTimersByTimeAsync(50)
      const badge = windows.find(window => window.options.title === coopOverlayTitle)!
      expect(badge.options).toMatchObject({ x: -604, y: 102, transparent: true, focusable: false })
      expect(badge.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
      expect(badge.visible).toBe(true)
      const toolbar = windows.find(window => window !== badge)!
      expect(toolbar.webContents.send).toHaveBeenLastCalledWith('game-overlays:toolbar-changed', expect.arrayContaining([
        expect.objectContaining({ id: 'controller-coop', label: '手柄双开' }),
      ]))
      probe.setToolbarVisibility('controller-coop', false)
      expect(toolbar.webContents.send).toHaveBeenLastCalledWith('game-overlays:toolbar-changed', expect.not.arrayContaining([
        expect.objectContaining({ id: 'controller-coop' }),
      ]))
      expect(badge.visible).toBe(true)
      const render = badge.webContents.executeJavaScript
      expect(render).toHaveBeenCalledOnce()
      expect(render).toHaveBeenCalledWith('window.setCoopStatus("A")')
      probe.setControllerCoopState({ ...state, target: 'A', sequence: 1 })
      expect(render).toHaveBeenCalledOnce()
      probe.setControllerCoopState({ ...state, target: 'B' })
      expect(render).toHaveBeenLastCalledWith('window.setCoopStatus("B")')
      probe.setControllerCoopState({ ...state, identifying: 'A' })
      expect(render).toHaveBeenLastCalledWith('window.setCoopStatus("核对 A")')
      probe.setControllerCoopState({ ...state, source: undefined })
      expect(render).toHaveBeenLastCalledWith('window.setCoopStatus("等待输入源")')
      probe.setControllerCoopState({ ...state, devices: { A: device, B: { ...device, status: 'disconnected' } } })
      expect(render).toHaveBeenLastCalledWith('window.setCoopStatus("A + B · B 离线")')
      foreground = false
      await vi.advanceTimersByTimeAsync(50)
      expect(badge.visible).toBe(false)
      probe.setControllerCoopState(state)
      foreground = true
      bounds.x = 0
      await vi.advanceTimersByTimeAsync(50)
      expect(badge.visible).toBe(true)
      expect(badge.setBounds).toHaveBeenCalledWith({ x: 396, y: 102, width: 208, height: 44 })
      expect(render).toHaveBeenLastCalledWith('window.setCoopStatus("A + B")')
      probe.setOverlaysEnabled(false)
      expect(badge.destroy).toHaveBeenCalledOnce()
      probe.setOverlaysEnabled(true)
      await vi.advanceTimersByTimeAsync(50)
      const restored = windows.find(window => window !== badge && window.options.title === coopOverlayTitle)!
      expect(restored.visible).toBe(true)
      probe.setControllerCoopOverlayEnabled(false)
      expect(restored.destroy).toHaveBeenCalledOnce()
      expect(probe.getStatus()).toMatchObject({ overlaysEnabled: true, controllerCoopOverlayEnabled: false })
      probe.setControllerCoopState({ ...state, target: 'B' })
      await vi.advanceTimersByTimeAsync(100)
      expect(windows.filter(window => window.options.title === coopOverlayTitle)).toHaveLength(2)
      probe.setControllerCoopOverlayEnabled(true)
      await vi.advanceTimersByTimeAsync(100)
      const reopened = windows.find(window => window.options.title === coopOverlayTitle && window.visible)!
      expect(reopened.webContents.executeJavaScript).toHaveBeenCalledWith('window.setCoopStatus("B")')
      probe.setControllerCoopState({ ...state, enabled: false })
      expect(reopened.destroy).toHaveBeenCalledOnce()
    } finally {
      probe.dispose()
    }
  })
  it('enables overlays by default and restores the persisted switch state', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-overlay-preferences-'))
    directories.push(directory)
    const preferencesFile = path.join(directory, 'radar-settings.json')
    const toolbarSettingsFile = path.join(directory, 'toolbar-settings.json')

    const initial = createProbe(preferencesFile, toolbarSettingsFile)
    expect(initial.getStatus().overlaysEnabled).toBe(true)
    expect(initial.getStatus().controllerCoopOverlayEnabled).toBe(true)
    initial.setToolbarVisibility('controller-coop', false)
    initial.setControllerCoopOverlayEnabled(false)
    initial.setOverlaysEnabled(false)
    expect(JSON.parse(readFileSync(preferencesFile, 'utf8'))).toMatchObject({ overlaysEnabled: false })
    initial.dispose()

    const disabled = createProbe(preferencesFile, toolbarSettingsFile)
    expect(disabled.getToolbarVisibility()['controller-coop']).toBe(false)
    expect(disabled.getStatus().overlaysEnabled).toBe(false)
    disabled.setOverlaysEnabled(true)
    expect(disabled.getStatus().controllerCoopOverlayEnabled).toBe(false)
    disabled.dispose()
    expect(JSON.parse(readFileSync(preferencesFile, 'utf8'))).toMatchObject({ overlaysEnabled: true })
  })

  it('defaults overlays to enabled when reading a legacy settings file', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-overlay-legacy-'))
    directories.push(directory)
    const preferencesFile = path.join(directory, 'radar-settings.json')
    const toolbarSettingsFile = path.join(directory, 'toolbar-settings.json')
    writeFileSync(preferencesFile, JSON.stringify({ markerScale: 125, outlineOpacity: 50 }))

    const probe = createProbe(preferencesFile, toolbarSettingsFile)
    expect(probe.getStatus()).toMatchObject({ overlaysEnabled: true, markerScale: 125, outlineOpacity: 50 })
    probe.setMarkerScale(130)
    expect(JSON.parse(readFileSync(preferencesFile, 'utf8'))).toMatchObject({
      overlaysEnabled: true,
      controllerCoopOverlayEnabled: true,
      markerScale: 130,
      outlineOpacity: 50,
    })
    probe.dispose()
  })
})
