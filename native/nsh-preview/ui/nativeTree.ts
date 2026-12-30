import { getImplicitRootIds, getPreviewPath } from '@/engine/passiveAllocation'
import { getRenderTreePoint, getSelectedAscendancyProjection, isExternalAscendancyConnector } from '@/engine/treeRenderShared'
import type { SpriteIndex } from '@/engine/spriteLoader'
import type { TreeData, TreeNode } from '@/types/tree'
import type { TreeRenderSnapshot } from '../tree/protocol'

export interface TreeGraphics { sprites: SpriteIndex; jewels: Record<string, string> }
export interface Point { x: number; y: number }
export interface Camera extends Point { zoom: number }

export function zoomAt(camera: Camera, anchor: Point, factor: number): Camera {
  const zoom = Math.max(0.01, Math.min(0.5, camera.zoom * factor))
  const scale = zoom / camera.zoom
  return { x: anchor.x + (camera.x - anchor.x) * scale, y: anchor.y + (camera.y - anchor.y) * scale, zoom }
}

export interface NodePoint extends Point { node: TreeNode; radius: number }
export interface Edge { a: NodePoint; b: NodePoint; planned: boolean }
const cell = 280

// The projected positions are shared by painting, hit tests and camera commands.
export function treeScene(treeData: TreeData, selectedClassId: string, selectedAscendancyId: string, available: string[]) {
  const context = { treeData, selectedClassId, selectedAscendancyId }
  const projection = getSelectedAscendancyProjection(treeData, selectedClassId, selectedAscendancyId)
  const nodes = new Map<string, NodePoint>()
  const grid = new Map<string, NodePoint[]>()
  for (const node of Object.values(treeData.nodes)) {
    if (node.type === 'OnlyImage') continue
    const [x, y] = getRenderTreePoint(node, projection)
    const point = { node, x, y, radius: node.targetSize?.overlay?.width || node.targetSize?.width || 35 }
    nodes.set(node.id, point)
    const key = `${Math.floor(x / cell)}:${Math.floor(y / cell)}`
    const bucket = grid.get(key)
    if (bucket) bucket.push(point)
    else grid.set(key, [point])
  }
  const edges: Edge[] = []
  const adjacent = new Map<string, Edge[]>()
  for (const link of treeData.connectors ?? []) {
    const a = nodes.get(link.nodeId1), b = nodes.get(link.nodeId2)
    if (!a || !b || isExternalAscendancyConnector(a.node, b.node)) continue
    const edge = { a, b, planned: String(link.connectionArt).includes('Planned') }
    edges.push(edge)
    for (const id of [link.nodeId1, link.nodeId2]) {
      const list = adjacent.get(id)
      if (list) list.push(edge)
      else adjacent.set(id, [edge])
    }
  }
  function hit(camera: Camera, pointer: Point) {
    const x = (pointer.x - camera.x) / camera.zoom, y = (pointer.y - camera.y) / camera.zoom
    const reach = 30 / camera.zoom
    let best = reach, id: string | null = null
    for (let i = Math.floor((x - reach) / cell); i <= (x + reach) / cell; i++) {
      for (let j = Math.floor((y - reach) / cell); j <= (y + reach) / cell; j++) {
        for (const p of grid.get(`${i}:${j}`) ?? []) {
          const distance = Math.hypot(p.x - x, p.y - y)
          if (distance < best) { best = distance; id = p.node.id }
        }
      }
    }
    return id
  }
  return { context, projection, nodes, edges, adjacent, hit, roots: getImplicitRootIds(context), baseAvailable: new Set(available) }
}

export type Scene = ReturnType<typeof treeScene>

export function previewPath(scene: Scene, state: TreeRenderSnapshot, id: string | null) {
  return getPreviewPath(scene.context, new Set(state.allocatedNodes), state.nodeWeaponSets, id, state.weaponSetMode)
}
