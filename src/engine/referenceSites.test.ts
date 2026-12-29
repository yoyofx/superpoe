import { describe, expect, it } from 'vitest'
import {
  DEFAULT_REFERENCE_SITES, loadReferenceFavorites, loadReferenceSites, normalizeReferenceSites,
  parseReferenceSites, saveReferenceFavorites, saveReferenceSites, serializeReferenceSites,
} from '@/engine/referenceSites'

const key = 'superpoe-reference-sites'
const additions = [
  { id: 'qiandao', name: '千岛', url: 'https://qiandao.com/currency/currency-zone?islandId=301000', category: 'trade', builtIn: true },
  { id: 'baicai', name: '白菜', url: 'https://www.poe2ggg.com/?lang=cn', category: 'tools', builtIn: true },
]

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    values,
  }
}

describe('reference site settings', () => {
  it('uses the built-in sites when storage is empty', () => {
    expect(loadReferenceSites(createStorage())).toEqual(DEFAULT_REFERENCE_SITES)
  })

  it('keeps only valid HTTPS sites and unique ids', () => {
    expect(normalizeReferenceSites([
      { id: 'custom', name: 'Custom', url: 'https://example.com' },
      { id: 'custom', name: 'Duplicate', url: 'https://other.example.com' },
      { id: 'insecure', name: 'Insecure', url: 'http://example.com' },
    ])).toEqual([{ id: 'custom', name: 'Custom', url: 'https://example.com', category: 'custom' }])
  })

  it('round-trips custom sites through local storage', () => {
    const storage = createStorage()
    const sites = [{ id: 'custom', name: 'Custom', url: 'https://example.com/docs', category: 'custom' as const }]
    saveReferenceSites(sites, storage)
    expect(loadReferenceSites(storage)).toEqual(sites)
  })

  it('upgrades the unchanged legacy defaults but keeps edited bookmarks', () => {
    const oldDefaults = DEFAULT_REFERENCE_SITES.slice(0, 2)
    const legacy = createStorage({ [key]: JSON.stringify(oldDefaults) })
    expect(loadReferenceSites(legacy)).toEqual(DEFAULT_REFERENCE_SITES)
    expect(loadReferenceSites(legacy)).toEqual(DEFAULT_REFERENCE_SITES)
    const renamed = oldDefaults.map((site, index) => index === 0 ? { ...site, name: 'My ninja' } : site)
    const withoutBuiltIn = oldDefaults.map(({ builtIn: _builtIn, ...site }) => site)
    const recategorized = oldDefaults.map(site => ({ ...site, category: 'custom' }))
    for (const edited of [renamed, withoutBuiltIn, recategorized]) {
      expect(loadReferenceSites(createStorage({ [key]: JSON.stringify(edited) }))).toEqual([...edited, ...additions])
    }
    const savedPair = createStorage({ [key]: JSON.stringify(oldDefaults), 'superpoe-reference-defaults-version': '2' })
    expect(loadReferenceSites(savedPair)).toEqual([...oldDefaults, ...additions])
    const storage = createStorage()
    saveReferenceSites(oldDefaults, storage)
    expect(loadReferenceSites(storage)).toEqual(oldDefaults)
  })

  it('adds the new defaults once and preserves the original Qiandao bookmark and favorite', () => {
    const qiandao = { id: 'site-qiandao', name: '千岛', url: additions[0].url, category: 'custom' }
    const storage = createStorage({
      [key]: JSON.stringify([qiandao]),
      'superpoe-reference-favorites': JSON.stringify([qiandao.id]),
    })
    const sites = loadReferenceSites(storage)
    expect(sites).toEqual([qiandao, additions[1]])
    expect(loadReferenceFavorites(storage)).toEqual([qiandao.id])
    expect(loadReferenceSites(storage)).toEqual(sites)
    saveReferenceSites(sites.filter(site => site.id !== 'baicai'), storage)
    expect(loadReferenceSites(storage)).toEqual([qiandao])
  })

  it('respects existing IDs and equivalent URLs even after the conflicting bookmarks are removed', () => {
    const bookmarks = [
      { id: 'qiandao', name: 'My site', url: 'https://example.com', category: 'custom' },
      { id: 'personal', name: 'My forge', url: 'https://WWW.POE2GGG.COM:443?lang=cn', category: 'custom' },
      DEFAULT_REFERENCE_SITES[0],
    ]
    const storage = createStorage({ [key]: JSON.stringify(bookmarks) })
    expect(loadReferenceSites(storage)).toEqual(bookmarks)
    expect(JSON.parse(storage.getItem(key)!)).toEqual({ version: 1, sites: bookmarks })
    saveReferenceSites([DEFAULT_REFERENCE_SITES[0]], storage)
    expect(loadReferenceSites(storage)).toEqual([DEFAULT_REFERENCE_SITES[0]])
  })

  it('keeps all 24 existing bookmarks when adding both defaults', () => {
    const full = Array.from({ length: 24 }, (_, i) => ({ id: `site-${i}`, name: `Site ${i}`, url: `https://example.com/${i}`, category: 'custom' }))
    const storage = createStorage({ [key]: JSON.stringify(full) })
    expect(loadReferenceSites(storage)).toEqual([...full, ...additions])
    expect(loadReferenceSites(storage)).toEqual([...full, ...additions])
  })

  it('reads legacy and versioned backup lists without discarding native favorites or accepting unknown formats', () => {
    const sites = [{ ...DEFAULT_REFERENCE_SITES[0], favorite: true }]
    expect(parseReferenceSites(JSON.stringify(sites)).sites).toEqual(sites)
    expect(parseReferenceSites(serializeReferenceSites(sites)).sites).toEqual(sites)
    for (const value of [{ version: 2, sites }, { version: 1, sites: null }]) {
      const raw = JSON.stringify(value)
      expect(() => parseReferenceSites(raw)).toThrow('Invalid reference sites')
      const storage = createStorage({ [key]: raw })
      expect(loadReferenceSites(storage)).toEqual(DEFAULT_REFERENCE_SITES)
      expect(storage.getItem(key)).toBe(raw)
    }
  })

  it('normalizes and round-trips favorite site ids', () => {
    const storage = createStorage({ 'superpoe-reference-favorites': JSON.stringify([' wiki ', 'wiki', 'bad id', 42, 'custom']) })
    expect(loadReferenceFavorites(storage)).toEqual(['wiki', 'custom'])

    saveReferenceFavorites([' custom ', 'custom', 'trade', 'bad id'], storage)
    expect(loadReferenceFavorites(storage)).toEqual(['custom', 'trade'])
  })

  it('returns an empty favorite list for invalid storage data', () => {
    expect(loadReferenceFavorites(createStorage({ 'superpoe-reference-favorites': '{broken' }))).toEqual([])
    expect(loadReferenceFavorites(createStorage({ 'superpoe-reference-favorites': JSON.stringify({ id: 'wiki' }) }))).toEqual([])
  })

})
