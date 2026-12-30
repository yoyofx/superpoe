import { getImplicitRootIds, getPreviewPath } from '@/engine/passiveAllocation'
import { getRenderTreePoint, getSelectedAscendancyProjection, isExternalAscendancyConnector,
  matchesAscendancy, shouldProjectConnector } from '@/engine/treeRenderShared'
import type { SpriteIndex, SpriteInfo } from '@/engine/spriteLoader'
import type { ClassBackground, TreeConnectorQuad, TreeData, TreeNode } from '@/types/tree'
import type { TreeRenderSnapshot } from '../tree/protocol'

export interface TreeGraphics {
  sprites: SpriteIndex
  jewels: Record<string, string>
  connectors?: Record<string, SpriteIndex>
  backgrounds?: Record<string, SpriteInfo[]>
}

// Packaged builds can replace a PNG with a shared WebP after the sprite index is written.
export function treeGraphics(index: string, aliases: string): TreeGraphics {
  const assets: TreeGraphics = JSON.parse(index)
  const paths = new Map<string, string>()
  for (const { src, alias } of JSON.parse(aliases)) {
    for (const name of alias) paths.set(name, src)
  }
  for (const states of Object.values(assets.connectors ?? {})) {
    for (const image of Object.values(states)) {
      const path = paths.get(image.file) ?? image.file
      image.file = path.replace(/^\/assets\//, 'asset:/')
    }
  }
  return assets
}
export interface Point { x: number; y: number }
export interface Camera extends Point { zoom: number }

export function wheelFactor(delta: number, mode: string) {
  return mode === 'lines' ? 1.15 ** -delta : 1.2 ** (-delta / 90)
}

export function zoomAt(camera: Camera, anchor: Point, factor: number): Camera {
  const zoom = Math.max(0.01, Math.min(0.5, camera.zoom * factor))
  const scale = zoom / camera.zoom
  return { x: anchor.x + (camera.x - anchor.x) * scale, y: anchor.y + (camera.y - anchor.y) * scale, zoom }
}

export interface NodePoint extends Point { node: TreeNode; radius: number }
export interface Edge { a: NodePoint; b: NodePoint; link: TreeConnectorQuad; projected: boolean; planned: boolean }
const cell = 280

// The projected positions are shared by painting, hit tests and camera commands.
export function treeScene(treeData: TreeData, selectedClassId: string, selectedAscendancyId: string) {
  const context = { treeData, selectedClassId, selectedAscendancyId }
  const projection = getSelectedAscendancyProjection(treeData, selectedClassId, selectedAscendancyId)
  const nodes = new Map<string, NodePoint>()
  const grid = new Map<string, NodePoint[]>()
  let largestRadius = 0
  for (const node of Object.values(treeData.nodes)) {
    if (node.type === 'OnlyImage') continue
    const [x, y] = getRenderTreePoint(node, projection)
    // PoB exports half sizes in tree units. The effect sprite is decorative.
    const radius = Math.max(node.targetSize?.overlay?.width ?? 0, node.targetSize?.width ?? 0) || 35
    const point = { node, x, y, radius }
    largestRadius = Math.max(largestRadius, point.radius)
    nodes.set(node.id, point)
    const key = `${Math.floor(x / cell)}:${Math.floor(y / cell)}`
    const bucket = grid.get(key)
    if (bucket) bucket.push(point)
    else grid.set(key, [point])
  }
  const backgrounds: (ClassBackground & { opacity: number; angle?: number })[] = []
  const player = treeData.constants.classes[selectedClassId], bg = player?.background
  const asc = player?.ascendancies.find(a => matchesAscendancy(a, selectedAscendancyId))
  if (bg) {
    const image = asc?.background ?? bg, size = projection?.backgroundSize ?? image.width
    backgrounds.push({ ...bg, image: image.image, width: size, height: size, opacity: 0.92 })
    const frame = projection?.frameSize ?? 2000
    const start = nodes.get(player.startNodeId ?? '')
    const angle = start ? Math.PI / 2 + Math.atan2(start.y - bg.y, start.x - bg.x) : 0
    backgrounds.push({ ...bg, image: 'BGTreeActive', width: frame, height: frame, opacity: 0.8, angle },
      { ...bg, image: 'BGTree', width: frame, height: frame, opacity: 0.9 })
  }
  for (const cls of Object.values(treeData.constants.classes)) {
    for (const a of cls.ascendancies) {
      if (a.background) backgrounds.push({ ...a.background, opacity: a === asc ? 0.66 : 0.26 })
    }
  }
  const edges: Edge[] = []
  const adjacent = new Map<string, Edge[]>()
  for (const link of treeData.connectors ?? []) {
    const a = nodes.get(link.nodeId1), b = nodes.get(link.nodeId2)
    if (!a || !b || isExternalAscendancyConnector(a.node, b.node)) continue
    const edge = { a, b, link, projected: shouldProjectConnector(link, projection), planned: String(link.connectionArt).includes('Planned') }
    edges.push(edge)
    for (const id of [link.nodeId1, link.nodeId2]) {
      const list = adjacent.get(id)
      if (list) list.push(edge)
      else adjacent.set(id, [edge])
    }
  }
  function hit(camera: Camera, pointer: Point) {
    const x = (pointer.x - camera.x) / camera.zoom, y = (pointer.y - camera.y) / camera.zoom
    let best = Infinity, id: string | null = null
    for (let i = Math.floor((x - largestRadius) / cell); i <= (x + largestRadius) / cell; i++) {
      for (let j = Math.floor((y - largestRadius) / cell); j <= (y + largestRadius) / cell; j++) {
        for (const p of grid.get(`${i}:${j}`) ?? []) {
          const distance = (p.x - x) ** 2 + (p.y - y) ** 2
          if (distance < best && distance <= p.radius ** 2) {
            best = distance
            id = p.node.id
          }
        }
      }
    }
    return id
  }
  return { context, projection, nodes, backgrounds, edges, adjacent, hit, className: player?.name, roots: getImplicitRootIds(context) }
}

export type Scene = ReturnType<typeof treeScene>

export function previewPath(scene: Scene, state: TreeRenderSnapshot, id: string | null) {
  return getPreviewPath(scene.context, new Set(state.allocatedNodes), state.nodeWeaponSets, id, state.weaponSetMode)
}

// Choose by physical pixels. Keep half a screen of overscan for a short drag.
export function backgroundFiles(scene: Scene, assets: TreeGraphics, camera: Camera,
  size: { width: number; height: number }, ratio: number): string[] {
  const { zoom } = camera
  return scene.backgrounds.map(bg => {
    const original = assets.sprites[bg.image]
    if (!original) return ''
    const levels = assets.backgrounds?.[original.file]
    if (!levels?.length) return original.file
    const x = camera.x + zoom * bg.x, y = camera.y + zoom * bg.y
    const w = bg.width * zoom, h = bg.height * zoom
    const extent = bg.angle ? Math.hypot(w, h) : 0
    if (Math.abs(x - size.width / 2) > size.width + (extent || w) / 2
      || Math.abs(y - size.height / 2) > size.height + (extent || h) / 2) return levels[levels.length - 1].file
    for (let i = levels.length - 1; i >= 0; i--) {
      if (levels[i].w >= w * ratio && levels[i].h >= h * ratio) return levels[i].file
    }
    return original.file
  })
}
