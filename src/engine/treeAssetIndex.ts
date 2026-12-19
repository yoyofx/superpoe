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

const sheetBoundsCache = new WeakMap<SpriteIndex, Map<string, { width: number; height: number }>>()

export interface TreeAssetSprite {
  src: string
  x: number
  y: number
  width: number
  height: number
  sheetWidth: number
  sheetHeight: number
  cropped: boolean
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

function getSheetBounds(index: SpriteIndex, file: string) {
  let boundsByFile = sheetBoundsCache.get(index)
  if (!boundsByFile) {
    boundsByFile = new Map()
    for (const sprite of Object.values(index)) {
      const bounds = boundsByFile.get(sprite.file) || { width: 0, height: 0 }
      bounds.width = Math.max(bounds.width, (sprite.x || 0) + sprite.w)
      bounds.height = Math.max(bounds.height, (sprite.y || 0) + sprite.h)
      boundsByFile.set(sprite.file, bounds)
    }
    sheetBoundsCache.set(index, boundsByFile)
  }
  return boundsByFile.get(file) || { width: 0, height: 0 }
}

export function getTreeAssetSprite(index: SpriteIndex, assetName: string | undefined): TreeAssetSprite | null {
  if (!assetName) return null
  const info = index[assetName]
  if (!info?.file || info.w <= 0 || info.h <= 0) return null

  const path = info.file.replace(/^\/+/, '')
  const portrait = /^class([A-Za-z0-9_-]+):Class([0-9]+)$/.exec(assetName)
  if (portrait && /^assets\/dds\/1_0\/atlases\/[A-Za-z0-9_.-]+\.webp$/.test(path) && !path.includes('..')) {
    const src = `/assets/dds/1_0/backgrounds/Classes${portrait[1]}Class${portrait[2]}.webp`
    return { src, x: 0, y: 0, width: info.w, height: info.h, sheetWidth: info.w, sheetHeight: info.h, cropped: false }
  }
  const x = info.x || 0
  const y = info.y || 0
  const hasAtlasOffset = typeof info.x === 'number' || typeof info.y === 'number'
  const sheet = hasAtlasOffset ? getSheetBounds(index, info.file) : { width: info.w, height: info.h }
  const sheetWidth = Math.max(sheet.width, x + info.w)
  const sheetHeight = Math.max(sheet.height, y + info.h)

  return {
    src: `/${path}`,
    x,
    y,
    width: info.w,
    height: info.h,
    sheetWidth,
    sheetHeight,
    cropped: x > 0 || y > 0 || sheetWidth > info.w || sheetHeight > info.h,
  }
}

export function getTreeAssetUrl(index: SpriteIndex, assetName: string | undefined): string | null {
  return getTreeAssetSprite(index, assetName)?.src ?? null
}
