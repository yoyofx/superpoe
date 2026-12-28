import { describe, expect, it } from 'vitest'
import { DEFAULT_REFERENCE_SITES, loadReferenceFavorites, loadReferenceSites, normalizeReferenceSites, saveReferenceFavorites, saveReferenceSites } from '@/engine/referenceSites'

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

  it('adds the new defaults to an existing list once and preserves a saved Qiandao favorite', () => {
    const qiandao = {
      id: 'site-qiandao',
      name: '千岛',
      url: 'https://qiandao.com/currency/currency-zone?islandId=301000',
      category: 'custom',
    }
    const storage = createStorage({
      'superpoe-reference-sites': JSON.stringify([qiandao]),
      'superpoe-reference-favorites': JSON.stringify([qiandao.id]),
    })
    const sites = loadReferenceSites(storage)
    expect(sites).toEqual([
      qiandao,
      { id: 'baicai', name: '白菜', url: 'https://www.poe2ggg.com/?lang=cn', category: 'tools', builtIn: true },
    ])
    expect(loadReferenceFavorites(storage)).toEqual([qiandao.id])
    expect(loadReferenceSites(storage)).toEqual(sites)

    saveReferenceSites(sites.filter(site => site.id !== 'baicai'), storage)
    expect(loadReferenceSites(storage)).toEqual([qiandao])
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
