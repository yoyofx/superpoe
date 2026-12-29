import { describe, expect, it } from 'vitest'
import { loadAppSettings, normalizeUiScalePercent, saveAppSettings } from '@/engine/appSettings'

function createStorage(initial?: string) {
  const values = new Map<string, string>()
  if (initial !== undefined) values.set('superpoe-global-settings', initial)
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

describe('global app settings', () => {
  it('loads defaults for empty or invalid storage', () => {
    expect(loadAppSettings(createStorage())).toMatchObject({ confirmUnsavedExit: true, uiScalePercent: 100, updateChannel: 'release', updateCheckIntervalMinutes: 60, proxyDomains: [], priceCheckEnabled: true, analyticsEnabled: true })
    expect(loadAppSettings(createStorage('{invalid'))).toMatchObject({ confirmUnsavedExit: true, uiScalePercent: 100, updateChannel: 'release', updateCheckIntervalMinutes: 60, proxyDomains: [], priceCheckEnabled: true, analyticsEnabled: true })
  })

  it('migrates the previous hard-coded 120% default to 100%', () => {
    expect(loadAppSettings(createStorage(JSON.stringify({ uiScalePercent: 120 })))).toMatchObject({ uiScalePercent: 100 })
  })

  it('updates the previous default price-check hotkey and preserves custom shortcuts', () => {
    expect(loadAppSettings(createStorage()).priceCheckHotkey).toBe('Shift+Q')
    const legacy = createStorage(JSON.stringify({ priceCheckHotkey: 'Ctrl+D' }))
    expect(loadAppSettings(legacy).priceCheckHotkey).toBe('Shift+Q')
    saveAppSettings({ ...loadAppSettings(legacy), priceCheckHotkey: 'Ctrl+D' }, legacy)
    expect(loadAppSettings(legacy).priceCheckHotkey).toBe('Ctrl+D')
    expect(loadAppSettings(createStorage(JSON.stringify({ priceCheckHotkey: 'Alt+D' }))).priceCheckHotkey).toBe('Alt+D')
  })

  it('preserves a 120% scale selected after the migration', () => {
    const storage = createStorage()
    saveAppSettings({ defaultRealm: 'global', gameDirectories: { cn: '', global: '' }, confirmUnsavedExit: true, uiScalePercent: 120, updateChannel: 'release', updateCheckIntervalMinutes: 60, proxyDomains: [], priceCheckEnabled: true, priceCheckHotkey: 'Ctrl+D', analyticsEnabled: true }, storage)
    expect(loadAppSettings(storage).uiScalePercent).toBe(120)
  })

  it('persists supported settings', () => {
    const storage = createStorage()
    saveAppSettings({ defaultRealm: 'cn', gameDirectories: { cn: 'F:\\WeGameApps\\rail_apps\\poe2', global: '' }, confirmUnsavedExit: false, uiScalePercent: 125, updateChannel: 'dev', updateCheckIntervalMinutes: 30, proxyDomains: ['https://proxy.example'], priceCheckEnabled: true, priceCheckHotkey: 'Alt+D', analyticsEnabled: true }, storage)
    expect(loadAppSettings(storage)).toEqual({ defaultRealm: 'cn', gameDirectories: { cn: 'F:\\WeGameApps\\rail_apps\\poe2', global: '' }, confirmUnsavedExit: false, uiScalePercent: 125, updateChannel: 'dev', updateCheckIntervalMinutes: 30, proxyDomains: ['https://proxy.example'], priceCheckEnabled: true, priceCheckHotkey: 'Alt+D', analyticsEnabled: true })
  })

  it('normalizes UI scale to supported five-percent steps', () => {
    expect(normalizeUiScalePercent(70)).toBe(80)
    expect(normalizeUiScalePercent(123)).toBe(125)
    expect(normalizeUiScalePercent(200)).toBe(150)
    expect(normalizeUiScalePercent('125')).toBe(100)
  })

  it('clamps invalid updateCheckIntervalMinutes to default', () => {
    const storage = createStorage(JSON.stringify({ updateCheckIntervalMinutes: 5 }))
    expect(loadAppSettings(storage).updateCheckIntervalMinutes).toBe(60)
  })

  it('normalizes proxyDomains entries', () => {
    const storage = createStorage(JSON.stringify({ proxyDomains: [' https://a.example/ ', '', 12, 'https://b.example//'] }))
    expect(loadAppSettings(storage).proxyDomains).toEqual(['https://a.example', 'https://b.example'])
  })

  it('does not fail when persistent storage is unavailable', () => {
    expect(() => saveAppSettings({ defaultRealm: 'global', gameDirectories: { cn: '', global: '' }, confirmUnsavedExit: true, uiScalePercent: 100, updateChannel: 'release', updateCheckIntervalMinutes: 60, proxyDomains: [], priceCheckEnabled: false, priceCheckHotkey: 'Ctrl+D', analyticsEnabled: true }, {
      getItem: () => null,
      setItem: () => { throw new Error('storage unavailable') },
    })).not.toThrow()
  })
})
