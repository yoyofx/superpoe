import type { SpriteIndex } from '@/engine/spriteLoader'
import { FALLBACK_TREE_VERSIONS, parseTreeDataResource } from '@/engine/treeDataResource'
import type { TreeConstants } from '@/types/tree'

const indexPromises = new Map<string, Promise<SpriteIndex>>()
const classCatalogPromises = new Map<string, Promise<TreeConstants['classes'] | undefined>>()

export function loadTreeClassCatalog(version: string): Promise<TreeConstants['classes'] | undefined> {
  if (!/^\d+_\d+$/.test(version)) return Promise.resolve(undefined)
  const cached = classCatalogPromises.get(version)
  if (cached) return cached
  const promise = fetch(`/data/tree-web-${version}.json`)
    .then(async response => {
      if (!response.ok) throw new Error(`Unable to load tree class catalog for ${version}`)
      const tree = parseTreeDataResource(await response.json(), version)
      if (tree.version.version !== version) throw new Error(`Tree class catalog version mismatch for ${version}`)
      return tree.constants.classes
    })
    .catch(() => {
      classCatalogPromises.delete(version)
      return undefined
    })
  classCatalogPromises.set(version, promise)
  return promise
}

export function loadTreeAssetIndex(version: string): Promise<SpriteIndex> {
  const normalizedVersion = version || FALLBACK_TREE_VERSIONS[0]
  const cached = indexPromises.get(normalizedVersion)
  if (cached) return cached

  const promise = fetch(`/assets/dds/${normalizedVersion}/sprite-index.json`)
    .then((response) => {
      if (!response.ok) throw new Error(`Unable to load tree asset index for ${normalizedVersion}`)
      return response.json().then((value: unknown) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
        return Object.fromEntries(Object.entries(value).filter(([, info]) => {
          if (!info || typeof info !== 'object') return false
          const sprite = info as Partial<SpriteIndex[string]>
          return typeof sprite.file === 'string' && typeof sprite.w === 'number' && typeof sprite.h === 'number'
        })) as SpriteIndex
      })
    })
    .catch(() => ({}))
  indexPromises.set(normalizedVersion, promise)
  return promise
}

export function getTreeAssetUrl(index: SpriteIndex, assetName: string | undefined): string | null {
  if (!assetName) return null
  const file = index[assetName]?.file
  if (!file) return null
  const path = file.replace(/^\/+/, '')
  const portrait = /^class([A-Za-z0-9_-]+):Class([0-9]+)$/.exec(assetName)
  if (portrait && /^assets\/dds\/1_0\/atlases\/[A-Za-z0-9_.-]+\.webp$/.test(path) && !path.includes('..')) {
    return `/assets/dds/1_0/backgrounds/Classes${portrait[1]}Class${portrait[2]}.webp`
  }
  return `/${path}`
}
