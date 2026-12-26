import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getTreeAssetSprite, getTreeAssetUrl, loadTreeClassCatalog } from '@/engine/treeAssetIndex'
import type { SpriteIndex } from '@/engine/spriteLoader'
import type { TreeData } from '@/types/tree'

describe('getTreeAssetUrl', () => {
  it('crops shared sheets but never crops an already extracted class portrait twice', () => {
    const file = 'assets/dds/1_0/atlases/background-druid.webp'
    const index = {
      left: { file, x: 0, y: 0, w: 100, h: 100 },
      'classDruid:Class2': { file, x: 100, y: 0, w: 100, h: 100 },
    }
    expect(getTreeAssetSprite(index, 'left')).toMatchObject({ cropped: true, sheetWidth: 200 })
    expect(getTreeAssetSprite(index, 'classDruid:Class2')).toMatchObject({
      src: '/assets/dds/1_0/backgrounds/ClassesDruidClass2.webp', cropped: false, x: 0, sheetWidth: 100,
    })
  })

  it('resolves 1.0 class and ascendancy atlas entries to extracted portraits', () => {
    const index: SpriteIndex = {
      'classDruid:Class0': { file: 'assets/dds/1_0/atlases/background-druid.webp', w: 1500, h: 1500 },
      'classDruid:Class2': { file: '/assets/dds/1_0/atlases/background-druid.webp', w: 1500, h: 1500 },
    }
    expect(getTreeAssetUrl(index, 'classDruid:Class0')).toBe('/assets/dds/1_0/backgrounds/ClassesDruidClass0.webp')
    expect(getTreeAssetUrl(index, 'classDruid:Class2')).toBe('/assets/dds/1_0/backgrounds/ClassesDruidClass2.webp')
  })

  it('leaves old and non-portrait paths unchanged and handles absent entries', () => {
    const index: SpriteIndex = {
      ClassesRanger: { file: '/assets/dds/0_5/backgrounds/ClassesRanger.webp', w: 1500, h: 1500 },
      'classRanger:Class1': { file: 'assets/dds/0_5/atlases/background-ranger.webp', w: 1500, h: 1500 },
      Other: { file: 'assets/dds/1_0/atlases/background-ranger.webp', w: 1500, h: 1500 },
    }
    expect(getTreeAssetUrl(index, 'ClassesRanger')).toBe('/assets/dds/0_5/backgrounds/ClassesRanger.webp')
    expect(getTreeAssetUrl(index, 'classRanger:Class1')).toBe('/assets/dds/0_5/atlases/background-ranger.webp')
    expect(getTreeAssetUrl(index, 'Other')).toBe('/assets/dds/1_0/atlases/background-ranger.webp')
    expect(getTreeAssetUrl(index, 'missing')).toBeNull()
    expect(getTreeAssetUrl(index, undefined)).toBeNull()
  })

  it('resolves every 1.0 class and ascendancy to an existing generated portrait', () => {
    const publicRoot = resolve(process.cwd(), 'public')
    const tree = JSON.parse(readFileSync(resolve(publicRoot, 'data/tree-web-1_0.json'), 'utf8')) as TreeData
    const index = JSON.parse(readFileSync(resolve(publicRoot, 'assets/dds/1_0/sprite-index.json'), 'utf8')) as SpriteIndex
    const names = Object.values(tree.constants.classes).flatMap(player => [
      player.background?.image, ...player.ascendancies.map(ascendancy => ascendancy.background?.image),
    ])
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      const url = getTreeAssetUrl(index, name)
      expect(url, name).toMatch(/^\/assets\/dds\/1_0\/backgrounds\/Classes[A-Za-z0-9_-]+\.webp$/)
      expect(existsSync(resolve(publicRoot, url!.slice(1))), name).toBe(true)
    }
  })
})

describe('loadTreeClassCatalog', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the same class index separate across 1.0 and 0.5', async () => {
    const trees = Object.fromEntries(['1_0', '0_5'].map(version => [version,
      JSON.parse(readFileSync(resolve(process.cwd(), `public/data/tree-web-${version}.json`), 'utf8')),
    ]))
    const fetchMock = vi.fn(async (url: string) => ({ ok: true, json: async () => trees[url.match(/(\d+_\d+)\.json$/)![1]] }))
    vi.stubGlobal('fetch', fetchMock)
    const [latest, older] = await Promise.all([loadTreeClassCatalog('1_0'), loadTreeClassCatalog('0_5')])
    expect(latest?.['6'].name).toBe('Witch')
    expect(older?.['6'].name).toBe('Sorceress')
    expect(await loadTreeClassCatalog('1_0')).toBe(latest)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await loadTreeClassCatalog('../1_0')).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('rejects mismatched versions and permits retry', async () => {
    const tree = (version: string) => ({ version: { version }, constants: { classes: {} }, nodes: {}, groups: {} })
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => tree('77_2') })
      .mockResolvedValueOnce({ ok: true, json: async () => tree('77_1') })
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadTreeClassCatalog('77_1')).toBeUndefined()
    expect(await loadTreeClassCatalog('77_1')).toEqual({})
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
