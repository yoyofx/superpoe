import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_REFERENCE_SITES } from '@/engine/referenceSites'
import { filterReferenceSites, referenceSiteLabel, referenceSiteMeta } from '../../native/nsh-preview/ui/referenceCatalog'
import { createReferenceSitesStore } from '../../native/nsh-preview/ui/referenceSitesStore'

import { desktopMessages } from '@/i18n/desktop'
import { createUiTranslator } from '@/i18n/uiLocale'

const english = createUiTranslator(desktopMessages, () => 'en')
const chinese = createUiTranslator(desktopMessages, () => 'zh-rCN')
const traditional = createUiTranslator(desktopMessages, () => 'zh-rTW')
const korean = createUiTranslator(desktopMessages, () => 'ko-KR')

describe('NSH reference directory', () => {
  it('contains all upstream recommendations and category filtering', () => {
    expect(DEFAULT_REFERENCE_SITES.map(site => site.id)).toEqual([
      'ninja', 'poe2db', 'poe-ninja', 'trade', 'wiki', 'craft', 'filterblade', 'pobr', 'skills', 'storyguide', 'official', 'official-patch-notes', 'cn-official', 'qiandao', 'baicai',
    ])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'builds', '', english).map(site => site.id))
      .toEqual(['ninja', 'poe-ninja', 'pobr'])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'tools', 'FILTER', english).map(site => site.id))
      .toEqual(['filterblade', 'baicai'])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'trade', '千島', traditional).map(site => site.id))
      .toEqual(['qiandao'])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'trade', '玩家社区', chinese).map(site => site.id))
      .toEqual(['qiandao'])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'tools', 'Cabbage Forge', english).map(site => site.id))
      .toEqual(['baicai'])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'tools', '시세', korean).map(site => site.id))
      .toEqual(['baicai'])
  })

  it('searches translated names, descriptions and URLs while retaining renamed sites', () => {
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'all', '编年史', chinese).map(site => site.id)).toEqual(['poe2db'])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'all', '天赋规划', chinese).map(site => site.id)).toEqual(['pobr'])
    expect(filterReferenceSites(DEFAULT_REFERENCE_SITES, 'all', 'pobr.win', chinese).map(site => site.id)).toEqual(['pobr'])
    const renamed = { ...DEFAULT_REFERENCE_SITES[0], name: 'My builds' }
    expect(referenceSiteLabel(renamed, chinese)).toBe('My builds')
    expect(referenceSiteMeta({ id: 'custom', name: 'Mine', url: 'https://example.com' }).category).toBe('custom')
  })

  it('filters and prioritizes favorites while honoring edited categories', () => {
    const sites = [DEFAULT_REFERENCE_SITES[0], { ...DEFAULT_REFERENCE_SITES[1], favorite: true, category: 'tools' as const }]
    expect(filterReferenceSites(sites, 'favorites', '', english).map(site => site.id)).toEqual(['poe2db'])
    expect(filterReferenceSites(sites, 'all', '', english).map(site => site.id)).toEqual(['poe2db', 'ninja'])
    expect(filterReferenceSites(sites, 'tools', '', english).map(site => site.id)).toEqual(['poe2db'])
  })
})

describe('NSH reference site synchronization', () => {
  const initial = [{ id: 'a', name: 'A', url: 'https://example.com' }]
  const updated = [{ id: 'a', name: 'Updated', url: 'https://example.com' }]

  it('synchronizes all subscribers and serializes reads after writes', async () => {
    let finishWrite!: (sites: typeof updated) => void
    const bridge = {
      read: vi.fn(async () => updated),
      change: vi.fn(() => new Promise<typeof updated>(resolve => { finishWrite = resolve })),
    }
    const store = createReferenceSitesStore(bridge)
    const first = vi.fn()
    const second = vi.fn()
    store.subscribe(first)
    const unsubscribe = store.subscribe(second)
    const write = store.change({ action: 'save', ...updated[0] })
    const read = store.read()
    await Promise.resolve()
    expect(bridge.read).not.toHaveBeenCalled()
    finishWrite(updated)
    await Promise.all([write, read])
    expect(first).toHaveBeenLastCalledWith(updated)
    expect(second).toHaveBeenLastCalledWith(updated)
    unsubscribe()
    await store.read()
    expect(second).toHaveBeenCalledTimes(2)
    const late = vi.fn()
    store.subscribe(late)
    expect(late).toHaveBeenCalledWith(updated)
  })

  it('continues after a failed operation without publishing a failed result', async () => {
    const bridge = { read: vi.fn().mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce(initial), change: vi.fn() }
    const store = createReferenceSitesStore(bridge)
    const listener = vi.fn()
    store.subscribe(listener)
    await expect(store.read()).rejects.toThrow('read failed')
    expect(listener).not.toHaveBeenCalled()
    await expect(store.read()).resolves.toEqual(initial)
    expect(listener).toHaveBeenCalledOnce()
  })
})
