import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class MockWindow extends EventEmitter {
    static instances: MockWindow[] = []
    webContents = Object.assign(new EventEmitter(), {
      id: MockWindow.instances.length + 1,
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    })
    visible = false
    minimized = false
    destroyed = false
    constructor(private bounds: { x: number; y: number; width: number; height: number }) {
      super()
      MockWindow.instances.push(this)
    }
    getBounds() { return this.bounds }
    setBounds(bounds: { x: number; y: number; width: number; height: number }) {
      const previous = this.bounds
      const moved = bounds.x !== previous.x || bounds.y !== previous.y
      // Fractional Windows scaling rounds the outer rectangle at odd positions.
      this.bounds = { ...bounds, height: bounds.height + (moved && bounds.y % 2 !== 0 ? 1 : 0) }
      if (previous.width !== this.bounds.width || previous.height !== this.bounds.height) this.emit('resize')
      if (moved) this.emit('move')
    }
    isVisible() { return this.visible }
    isMinimized() { return this.minimized }
    isMaximized() { return false }
    isDestroyed() { return this.destroyed }
    show() { this.visible = true; this.emit('show') }
    showInactive = vi.fn(() => this.show())
    hide() { this.visible = false; this.emit('hide') }
    minimize() { this.minimized = true; this.emit('minimize') }
    restore() { this.minimized = false; this.emit('restore') }
    destroy() { this.destroyed = true; this.emit('closed') }
    setMinimumSize() {}
    setMaximumSize() {}
    setAspectRatio() {}
    setBackgroundColor() {}
    setOpacity() {}
    setAlwaysOnTop() {}
    focus = vi.fn()
    moveTop() {}
    loadURL = vi.fn(async (_url: string) => {})
  }
  return {
    BrowserWindow: MockWindow,
    screen: {
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      screenToDipRect: (_window: unknown, rect: { x: number; y: number; width: number; height: number }) => rect,
    },
    shell: { openExternal: vi.fn() },
  }
})

import { BrowserWindow } from 'electron'
import { GameOverlayToolbar, type GameOverlayToolbarFeature } from '../../electron/gameOverlayToolbar.js'
import { TimerWindowManager } from '../../electron/timerWindow.js'

const directories: string[] = []
const managers: TimerWindowManager[] = []
const windows = () => (BrowserWindow as unknown as { instances: BrowserWindow[] }).instances

afterEach(() => {
  for (const manager of managers.splice(0)) manager.dispose()
  windows().length = 0
  vi.useRealTimers()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function createManager() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-timer-visibility-'))
  directories.push(directory)
  const changed = vi.fn()
  const modeChanged = vi.fn()
  const manager = new TimerWindowManager('', 'http://localhost:3000', '', path.join(directory, 'bounds.json'), path.join(directory, 'campaign.sqlite'), changed, modeChanged)
  managers.push(manager)
  return { manager, changed, modeChanged }
}

describe('timer visibility linkage', () => {
  it('moves the game overlay toolbar, clamps it to the game client and restores its position', async () => {
    const features: GameOverlayToolbarFeature[] = [
      { id: 'map-radar', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: vi.fn(), toggle: vi.fn() },
      { id: 'map-timer', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: vi.fn(), toggle: vi.fn() },
    ]
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-toolbar-position-'))
    directories.push(directory)
    const settingsFile = path.join(directory, 'toolbar-settings.json')
    const client = { x: 100, y: 50, width: 800, height: 600 }
    const createToolbar = () => new GameOverlayToolbar('', features, vi.fn(), settingsFile)
    const toolbar = createToolbar()

    toolbar.show(client, false)
    await Promise.resolve()
    await Promise.resolve()
    toolbar.show(client, false)
    const window = windows()[0]
    expect(window.getBounds()).toMatchObject({ x: 425, y: 54, width: 150, height: 50 })

    toolbar.moveBy(200, 100)
    expect(window.getBounds()).toMatchObject({ x: 625, y: 154, width: 150, height: 50 })
    toolbar.finishMove()

    const resized = { x: 40, y: 20, width: 600, height: 400 }
    toolbar.show(resized, false)
    expect(window.getBounds()).toMatchObject({ x: 490, y: 124, width: 150, height: 50 })
    toolbar.moveBy(1_000, 1_000)
    expect(window.getBounds()).toMatchObject({ x: 490, y: 370, width: 150, height: 50 })
    toolbar.finishMove()

    const restarted = createToolbar()
    restarted.show(resized, false)
    await Promise.resolve()
    await Promise.resolve()
    restarted.show(resized, false)
    expect(windows()[windows().length - 1].getBounds()).toMatchObject({ x: 490, y: 370, width: 150, height: 50 })
  })

  it('keeps legacy toolbar actions when changing icon visibility', () => {
    const features: GameOverlayToolbarFeature[] = [
      { id: 'map-radar', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: vi.fn(), toggle: vi.fn() },
      { id: 'map-timer', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: vi.fn(), toggle: vi.fn() },
    ]
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-toolbar-settings-'))
    directories.push(directory)
    const settingsFile = path.join(directory, 'toolbar-settings.json')
    writeFileSync(settingsFile, JSON.stringify({ 'map-radar': 'toggle', 'map-timer': 'settings' }))

    const toolbar = new GameOverlayToolbar('', features, vi.fn(), settingsFile)
    expect(toolbar.getClickActions()).toMatchObject({ 'map-radar': 'toggle', 'map-timer': 'settings' })
    toolbar.setClickAction('map-radar', 'settings')
    toolbar.setVisibility('map-timer', false)
    const restarted = new GameOverlayToolbar('', features, vi.fn(), settingsFile)
    expect(restarted.getClickActions()).toMatchObject({ 'map-radar': 'settings', 'map-timer': 'settings' })
    expect(restarted.getVisibleEntries().map(entry => entry.id)).toEqual(['map-radar'])
  })

  it('opens macro settings for legacy toggles and honors explicit choices after restart', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-toolbar-macros-'))
    directories.push(directory)
    const file = path.join(directory, 'toolbar-settings.json')
    const openSettings = vi.fn(), toggle = vi.fn()
    const create = () => new GameOverlayToolbar('', [
      { id: 'macros', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings, toggle },
    ], vi.fn(), file)
    writeFileSync(file, JSON.stringify({ clickActions: { macros: 'toggle' } }))
    const toolbar = create()
    toolbar.activateFeature('macros')
    expect(openSettings).toHaveBeenCalledOnce()
    expect(toggle).not.toHaveBeenCalled()
    toolbar.setClickAction('macros', 'toggle')
    toolbar.setVisibility('macros', false)
    expect(create().getVisibleEntries()).toEqual([])
    toolbar.setVisibility('macros', true)
    create().activateFeature('macros')
    expect(toggle).toHaveBeenCalledOnce()
  })

  it('uses each toolbar action and restores the saved choices after restart', () => {
    const { manager, changed } = createManager()
    const openRadarSettings = vi.fn()
    const toggleRadar = vi.fn()
    const openTimerSettings = vi.fn()
    const features: GameOverlayToolbarFeature[] = [
      { id: 'map-radar', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: openRadarSettings, toggle: toggleRadar },
      { id: 'map-timer', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: openTimerSettings, toggle: () => manager.toggleOverlayVisibility() },
    ]
    const settingsFile = path.join(directories[directories.length - 1], 'overlays', 'toolbar-settings.json')
    const createToolbar = () => new GameOverlayToolbar('', features, vi.fn(), settingsFile)
    const toolbar = createToolbar()

    toolbar.activateFeature('map-radar')
    toolbar.activateFeature('map-timer')
    expect(openRadarSettings).toHaveBeenCalledOnce()
    expect(manager.isVisible()).toBe(true)
    expect(changed).toHaveBeenLastCalledWith(true)
    expect(windows()[0].showInactive).toHaveBeenCalledOnce()
    expect(windows()[0].focus).not.toHaveBeenCalled()
    expect(openTimerSettings).not.toHaveBeenCalled()

    toolbar.activateFeature('map-timer')
    expect(manager.isVisible()).toBe(false)
    expect(changed).toHaveBeenLastCalledWith(false)
    toolbar.setClickAction('map-radar', 'toggle')
    toolbar.setClickAction('map-timer', 'settings')
    expect(() => toolbar.setClickAction('map-timer', 'unknown')).toThrow()
    const restarted = createToolbar()
    restarted.activateFeature('map-radar')
    restarted.activateFeature('map-timer')
    expect(toggleRadar).toHaveBeenCalledOnce()
    expect(openTimerSettings).toHaveBeenCalledOnce()
    expect(manager.isVisible()).toBe(false)
  })

  it('runs the market enhancement launcher without exposing click-action settings', async () => {
    const openMarket = vi.fn()
    const toggleRadar = vi.fn()
    const features: GameOverlayToolbarFeature[] = [
      { id: 'map-radar', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: vi.fn(), toggle: toggleRadar },
      { id: 'map-timer', getStatus: () => ({ text: 'off', tone: 'off' }), openSettings: vi.fn(), toggle: vi.fn() },
      { id: 'market-enhancement', activate: openMarket },
    ]
    const directory = mkdtempSync(path.join(os.tmpdir(), 'superpoe-toolbar-market-'))
    directories.push(directory)
    const toolbar = new GameOverlayToolbar('', features, vi.fn(), path.join(directory, 'toolbar-settings.json'))

    toolbar.activateFeature('market-enhancement')
    expect(openMarket).toHaveBeenCalledOnce()
    expect(toggleRadar).not.toHaveBeenCalled()
    expect(() => toolbar.setClickAction('market-enhancement', 'toggle')).toThrow()
    expect(toolbar.getClickActions()).not.toHaveProperty('market-enhancement')

    const client = { x: 100, y: 50, width: 800, height: 600 }
    toolbar.show(client, false)
    await Promise.resolve()
    await Promise.resolve()
    toolbar.show(client, false)
    const window = windows()[0]
    expect(window.getBounds()).toMatchObject({ width: 179, height: 50 })
    expect(window.webContents.send).toHaveBeenCalledWith('game-overlays:toolbar-changed', expect.arrayContaining([
      expect.objectContaining({ id: 'market-enhancement', kind: 'action', label: '集市增强', actionLabel: '打开集市增强' }),
    ]))
  })

  it('only hides the timer display from its toolbar icon and keeps campaign time running', () => {
    vi.useFakeTimers()
    const { manager } = createManager()
    manager.setVisible(true, 'campaign')
    const [timer] = windows()
    const owner = timer.webContents.id
    manager.setStoryArea('G1_town', 'act1')
    manager.start(owner)
    manager.openSettings(owner)
    manager.openCampaign(owner)

    manager.toggleOverlayVisibility()
    vi.advanceTimersByTime(1000)
    expect(timer.isVisible()).toBe(false)
    expect(windows().slice(1).every(window => window.isVisible())).toBe(true)
    manager.toggleOverlayVisibility()
    expect(timer.isVisible()).toBe(true)
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'running', elapsed: 1000 })
  })

  it.each(['map', 'system'] as const)('keeps skins separate and switches both racing entries from %s to campaign without starting time', (mode) => {
    const { manager } = createManager()
    manager.show()
    const owner = windows()[0].webContents.id
    manager.setMode(owner, mode)
    manager.openSettings(owner)
    expect(manager.getState(owner)).toMatchObject({ mode, state: 'idle' })
    expect(windows()[1].loadURL).toHaveBeenCalledWith('http://localhost:3000?surface=timer-settings')

    manager.openCampaign(owner)
    const campaignWindow = windows()[2]
    expect(campaignWindow.loadURL).toHaveBeenCalledWith('http://localhost:3000?surface=timer-campaign')
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'idle', elapsed: 0 })
    manager.setMode(owner, mode)
    manager.enterCampaign(owner)
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'idle', elapsed: 0 })
    manager.openCampaign(owner)
    expect(windows()).toHaveLength(3)
    manager.close(campaignWindow.webContents.id)
    expect(campaignWindow.isVisible()).toBe(false)
    expect(windows()[1].isVisible()).toBe(true)
    expect(manager.isVisible()).toBe(true)
    expect(() => manager.enterCampaign(999)).toThrow()
  })

  it('preserves campaign time across both racing entries and controls the campaign from its dedicated window', () => {
    vi.useFakeTimers()
    const { manager } = createManager()
    manager.show()
    const owner = windows()[0].webContents.id
    manager.openCampaign(owner)
    const campaignOwner = windows()[1].webContents.id
    manager.start(campaignOwner)
    vi.advanceTimersByTime(2000)
    manager.enterCampaign(campaignOwner)
    manager.openCampaign(owner)
    manager.openSettings(owner)
    expect(manager.getState(campaignOwner)).toMatchObject({ mode: 'campaign', state: 'running', elapsed: 2000 })
    manager.setMode(owner, 'system')
    manager.start(campaignOwner)
    vi.advanceTimersByTime(1000)
    manager.pause(campaignOwner)
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'paused', elapsed: 3000 })
    manager.setVisible(false)
    expect(windows().every(window => !window.isVisible())).toBe(true)
  })

  it('reports timer mode transitions and restores the previous non-campaign mode when racing closes', () => {
    vi.useFakeTimers()
    const { manager, modeChanged } = createManager()
    manager.show()
    const owner = windows()[0].webContents.id
    manager.setMode(owner, 'system')
    expect(modeChanged).toHaveBeenLastCalledWith('system')

    manager.enterCampaign(owner)
    expect(modeChanged).toHaveBeenLastCalledWith('campaign')
    manager.setStoryArea('G1_town', 'act1')
    manager.start(owner)
    vi.advanceTimersByTime(1000)
    manager.setVisible(false)
    manager.leaveCampaignMode()

    expect(modeChanged).toHaveBeenLastCalledWith('system')
    expect(manager.isVisible()).toBe(false)
    expect(manager.getState(owner)).toMatchObject({ mode: 'system', state: 'idle', elapsed: 0 })
    manager.setMode(owner, 'system')
    expect(modeChanged).toHaveBeenCalledTimes(3)
    manager.setMode(owner, 'campaign')
    expect(modeChanged).toHaveBeenLastCalledWith('campaign')
    manager.setVisible(false)
    manager.leaveCampaignMode()
    expect(manager.getState(owner)).toMatchObject({ mode: 'system', elapsed: 0, campaign: { status: 'paused', elapsed: 1000 } })
  })

  it.each(['obsidian', 'ember', 'frost', 'strip'] as const)('prevents %s growth from fractional display rounding during repeated moves', (skin) => {
    const { manager } = createManager()
    manager.show()
    const window = windows()[0]
    const owner = window.webContents.id
    manager.setSkin(owner, skin)
    const { width, height } = window.getBounds()
    for (let i = 0; i < 50; i++) {
      manager.moveBy(owner, { x: -2, y: 1 })
      expect(Math.abs(window.getBounds().width - width)).toBeLessThanOrEqual(1)
      expect(Math.abs(window.getBounds().height - height)).toBeLessThanOrEqual(1)
      // Windows may report a resize notification during a native move.
      window.emit('resize')
    }
    expect(window.getBounds()).toMatchObject({ width, height })
  })

  it('moves and resizes the timer within screen and size limits without changing the campaign session', () => {
    const { manager } = createManager()
    manager.setVisible(true, 'campaign')
    const window = windows()[0]
    const owner = window.webContents.id
    manager.moveBy(owner, { x: -100, y: 100 })
    expect(window.getBounds()).toMatchObject({ x: 1644, y: 128, width: 148, height: 148 })
    manager.moveBy(owner, { x: -10000, y: 10000 })
    expect(window.getBounds()).toMatchObject({ x: 0, y: 932 })
    manager.resize(owner, { width: 1000, height: 1000 })
    expect(window.getBounds()).toEqual({ x: 0, y: 760, width: 320, height: 320 })
    manager.resize(owner, { width: 1, height: 1 })
    expect(window.getBounds()).toMatchObject({ width: 128, height: 128 })
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'idle', elapsed: 0 })
    manager.openSettings(owner)
    expect(() => manager.moveBy(windows()[1].webContents.id, { x: 10, y: 10 })).toThrow()
    expect(() => manager.resize(windows()[1].webContents.id, { width: 200, height: 200 })).toThrow()
  })

  it.each(['map', 'system'] as const)('opens in campaign mode from %s without starting a run', (mode) => {
    const { manager } = createManager()
    manager.show()
    const owner = windows()[0].webContents.id
    manager.setMode(owner, mode)
    manager.setVisible(false)

    manager.setVisible(true, 'campaign')

    expect(manager.isVisible()).toBe(true)
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'idle', elapsed: 0 })
  })

  it('preserves running and paused campaign sessions when reopening from the story guide', () => {
    vi.useFakeTimers()
    const { manager } = createManager()
    manager.setVisible(true, 'campaign')
    const owner = windows()[0].webContents.id
    manager.setStoryArea('G1_town', 'act1')
    manager.start(owner)
    vi.advanceTimersByTime(1000)
    manager.setVisible(false, 'campaign')
    vi.advanceTimersByTime(2000)
    manager.setVisible(true, 'campaign')
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'running', elapsed: 3000 })

    manager.setMode(owner, 'system')
    manager.setVisible(false, 'campaign')
    expect(manager.getState(owner).mode).toBe('system')
    vi.advanceTimersByTime(2000)
    manager.setVisible(true, 'campaign')
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'paused', elapsed: 3000 })
  })

  it('allows repeated and reentrant shutdown with both timer windows open', () => {
    vi.useFakeTimers()
    const { manager, changed } = createManager()
    manager.show()
    const owner = windows()[0].webContents.id
    manager.setMode(owner, 'campaign')
    manager.start(owner)
    manager.openSettings(owner)
    manager.openCampaign(owner)
    vi.advanceTimersByTime(1_000)
    changed.mockImplementation(() => manager.dispose())

    expect(() => manager.dispose()).not.toThrow()
    expect(windows().every(window => window.isDestroyed())).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2_000)
    expect(() => manager.dispose()).not.toThrow()
  })

  it('reports native show, minimize, restore and close without creating a window for the initial query', () => {
    const { manager, changed } = createManager()
    expect(manager.isVisible()).toBe(false)
    expect(windows()).toHaveLength(0)
    manager.setVisible(true)
    const window = windows()[0]
    expect(changed).toHaveBeenLastCalledWith(true)
    manager.minimize(window.webContents.id)
    expect(manager.isVisible()).toBe(false)
    expect(changed).toHaveBeenLastCalledWith(false)
    window.restore()
    expect(changed).toHaveBeenLastCalledWith(true)
    const preventDefault = vi.fn()
    window.emit('close', { preventDefault })
    expect(preventDefault).toHaveBeenCalled()
    expect(manager.isVisible()).toBe(false)
    expect(changed).toHaveBeenLastCalledWith(false)
    manager.setVisible(true)
    expect(windows()).toHaveLength(1)
  })

  it('keeps campaign time running while hidden and hides both timer surfaces', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-16T00:00:00Z'))
    const { manager } = createManager()
    manager.show()
    const owner = windows()[0].webContents.id
    manager.setMode(owner, 'campaign')
    manager.setStoryArea('G1_town', 'act1')
    manager.start(owner)
    manager.openSettings(owner)
    manager.close(windows()[1].webContents.id)
    expect(manager.isVisible()).toBe(true)
    manager.openSettings(owner)
    vi.advanceTimersByTime(1000)
    manager.setVisible(false)
    expect(windows().every((window) => !window.isVisible())).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'running', elapsed: 3000 })
    manager.setVisible(true)
    expect(manager.getState(owner)).toMatchObject({ mode: 'campaign', state: 'running', elapsed: 3000 })
    expect(windows()[1].isVisible()).toBe(false)
  })
})
