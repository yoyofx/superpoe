import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { globalShortcut } from 'electron'

vi.mock('electron', () => ({
  app: { getVersion: () => 'test' },
  BrowserWindow: class {},
  globalShortcut: { register: () => true, unregister: () => {} },
  screen: { screenToDipRect: (_window: unknown, rect: unknown) => rect },
}))

vi.mock('koffi', () => ({
  default: { load: () => ({ func: () => () => false }) },
}))

import { GameOverlayProbe } from '../../electron/gameOverlayProbe.js'
import { Poe2MemoryCoordinator } from '../../electron/poe2MemorySession.js'
import type { GameWindowService } from '../../electron/gameWindowService.js'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function createProbe(preferencesFile: string, toolbarSettingsFile: string, getForegroundClient: GameWindowService['getForegroundClient'] = () => undefined): GameOverlayProbe {
  const game = { getForegroundClient } as GameWindowService
  return new GameOverlayProbe(
    game,
    () => {},
    { url: '', preload: '', preferencesFile },
    new Poe2MemoryCoordinator(),
    '',
    toolbarSettingsFile,
    [],
  )
}

describe('game overlay startup preferences', () => {
  it('releases Alt+E when switching applications or turning overlays off', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-overlay-focus-'))
    directories.push(directory)
    const register = vi.spyOn(globalShortcut, 'register')
    const unregister = vi.spyOn(globalShortcut, 'unregister')
    vi.useFakeTimers()
    let focused = false
    const probe = createProbe(path.join(directory, 'overlay.json'), path.join(directory, 'toolbar.json'), () =>
      focused ? { pid: 1, bounds: { x: 0, y: 0, width: 32, height: 32 } } : undefined)
    try {
      expect(register).not.toHaveBeenCalledWith('Alt+E', expect.any(Function))
      focused = true
      vi.advanceTimersByTime(200)
      expect(register.mock.calls.filter(([key]) => key === 'Alt+E')).toHaveLength(1)
      focused = false
      vi.advanceTimersByTime(200)
      expect(unregister).toHaveBeenCalledWith('Alt+E')
      focused = true
      vi.advanceTimersByTime(200)
      probe.setOverlaysEnabled(false)
      expect(unregister.mock.calls.filter(([key]) => key === 'Alt+E')).toHaveLength(2)
    } finally {
      probe.dispose()
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('enables overlays by default and restores the persisted switch state', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-overlay-preferences-'))
    directories.push(directory)
    const preferencesFile = path.join(directory, 'radar-settings.json')
    const toolbarSettingsFile = path.join(directory, 'toolbar-settings.json')

    const initial = createProbe(preferencesFile, toolbarSettingsFile)
    expect(initial.getStatus().overlaysEnabled).toBe(true)
    initial.setOverlaysEnabled(false)
    expect(JSON.parse(readFileSync(preferencesFile, 'utf8'))).toMatchObject({ overlaysEnabled: false })
    initial.dispose()

    const disabled = createProbe(preferencesFile, toolbarSettingsFile)
    expect(disabled.getStatus().overlaysEnabled).toBe(false)
    disabled.setOverlaysEnabled(true)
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
      markerScale: 130,
      outlineOpacity: 50,
    })
    probe.dispose()
  })
})
