import type { CanvasRenderingContext2D as Context } from 'nsh'
import { getAttributeNodeDisplay } from '@/engine/attributeNodes'
import { resolveItemIconName } from '@/engine/itemIcons'
import { getNodeAllocMode, isConnectorActiveForModes, WEAPON_SET_COLORS } from '@/engine/passiveAllocation'
import { matchesAscendancy, NODE_COLOR, NODE_RADIUS } from '@/engine/treeRenderShared'
import type { TreeRenderSnapshot } from '../tree/protocol'
import { isJewelSocket } from './treeEdits'
import { previewPath, type NodePoint, type Point, type TreeGraphics, type Edge, type Scene } from './nativeTree'

function sprite(cx: Context, assets: TreeGraphics, key: string | undefined, p: Point, w: number, h: number, alpha = 1) {
  if (!key) return false
  const image = assets.sprites[key] ?? assets.sprites[key.replace(/\.(dds|webp|png)$/i, '')]
  if (!image?.file) return false
  if (alpha !== 1) cx.globalAlpha = alpha
  const x = p.x - w / 2, y = p.y - h / 2
  if (image.x != null || image.y != null) cx.drawImage(image.file, image.x ?? 0, image.y ?? 0, image.w, image.h, x, y, w, h)
  else cx.drawImage(image.file, x, y, w, h)
  if (alpha !== 1) cx.globalAlpha = 1
  return true
}

function ring(cx: Context, p: Point, radius: number, color: string, width: number) {
  cx.beginPath()
  cx.arc(p.x, p.y, radius, 0, Math.PI * 2)
  cx.strokeStyle = color
  cx.lineWidth = width
  cx.stroke()
}

function line(cx: Context, { a, b }: Edge) {
  cx.moveTo(a.x, a.y)
  cx.lineTo(b.x, b.y)
}

function paintNode(cx: Context, scene: Scene, assets: TreeGraphics, p: NodePoint, state: 'alloc' | 'path' | 'unalloc', snapshot?: TreeRenderSnapshot) {
  const { node, radius } = p, size = node.targetSize, active = state === 'alloc'
  if (active && node.activeEffectImage) {
    sprite(cx, assets, node.activeEffectImage, p, (size?.effect?.width || radius) * 2, (size?.effect?.height || radius) * 2)
  }
  const key = snapshot ? getAttributeNodeDisplay(node, snapshot.nodeAttributeSelections[node.id]).icon : node.icon
  // Ascendancy starts specify a frame size only. Their icon is smaller than the frame.
  const fallback = NODE_RADIUS[node.type] ?? 6
  const icon = sprite(cx, assets, key, p, (size?.width ?? fallback) * 2, (size?.height ?? fallback) * 2, active ? 1 : 0.68)
  const overlay = node.nodeOverlay || scene.context.treeData.nodeOverlay?.[node.type]
  const frame = isJewelSocket(node) && !node.nodeOverlay
    ? (active ? 'JewelFrameAllocated' : state === 'path' ? 'JewelFrameCanAllocate' : 'JewelFrameUnallocated')
    : overlay?.[state]
  const border = sprite(cx, assets, frame, p, radius * 2, (size?.overlay?.height || radius) * 2)
  if (!icon && !border) ring(cx, p, radius * 0.6, active ? '#f4d59b' : NODE_COLOR[node.type] ?? '#888888', 5)
}

export function paintBase(cx: Context, scene: Scene, assets: TreeGraphics) {
  const { treeData, selectedClassId, selectedAscendancyId } = scene.context
  const player = treeData.constants.classes[selectedClassId], bg = player?.background
  const asc = player?.ascendancies.find(a => matchesAscendancy(a, selectedAscendancyId))
  if (bg) {
    const image = asc?.background ?? bg, size = scene.projection?.backgroundSize ?? image.width
    sprite(cx, assets, image.image, bg, size, size, 0.92)
    const frame = scene.projection?.frameSize ?? 2000
    const start = scene.nodes.get(player.startNodeId ?? '')
    cx.save()
    cx.translate(bg.x, bg.y)
    if (start) cx.rotate(Math.PI / 2 + Math.atan2(start.y - bg.y, start.x - bg.x))
    sprite(cx, assets, 'BGTreeActive', { x: 0, y: 0 }, frame, frame, 0.8)
    cx.restore()
    sprite(cx, assets, 'BGTree', bg, frame, frame, 0.9)
  }
  for (const cls of Object.values(treeData.constants.classes)) {
    for (const a of cls.ascendancies) {
      const art = a.background
      if (art) sprite(cx, assets, art.image, art, art.width, art.height, a === asc ? 0.66 : 0.26)
    }
  }
  // Fixed world-space strokes keep the same drawing on either side of the old 0.26 threshold.
  cx.strokeStyle = '#555963'
  cx.lineWidth = 5
  cx.beginPath()
  for (const edge of scene.edges) if (!edge.planned) line(cx, edge)
  cx.stroke()
  for (const [id, p] of scene.nodes) paintNode(cx, scene, assets, p, scene.baseAvailable.has(id) ? 'path' : 'unalloc')
}

export function paintAllocation(cx: Context, scene: Scene, assets: TreeGraphics, state: TreeRenderSnapshot) {
  const allocated = new Set(state.allocatedNodes)
  const active = new Set([...allocated, ...scene.roots, ...state.dynamicJewelSockets])
  for (const id of active) {
    for (const edge of scene.adjacent.get(id) ?? []) {
      const other = edge.b.node.id
      if (edge.a.node.id !== id || !isConnectorActiveForModes(id, other, allocated, scene.roots, state.nodeWeaponSets)) continue
      const mode = getNodeAllocMode(id, state.nodeWeaponSets) || getNodeAllocMode(other, state.nodeWeaponSets)
      cx.strokeStyle = mode ? WEAPON_SET_COLORS[mode] : '#e8ca8e'
      cx.lineWidth = 9
      cx.beginPath()
      line(cx, edge)
      cx.stroke()
    }
  }
  // Reachability includes most of the tree. Only paint differences from the cached layer.
  const available = new Set(state.availableNodes)
  for (const [id, p] of scene.nodes) {
    const reachable = available.has(id)
    if (reachable !== scene.baseAvailable.has(id) && !active.has(id)) {
      paintNode(cx, scene, assets, p, reachable ? 'path' : 'unalloc', state)
    }
  }
  for (const id of active) {
    const p = scene.nodes.get(id)
    if (!p) continue
    paintNode(cx, scene, assets, p, 'alloc', state)
    const mode = getNodeAllocMode(id, state.nodeWeaponSets)
    if (mode) ring(cx, p, p.radius, WEAPON_SET_COLORS[mode], 6)
    const jewel = state.jewels[id]
    if (!jewel) continue
    const key = jewel.rarity === 'UNIQUE' ? jewel.name : jewel.baseType
    const index = { lookup: assets.jewels }
    const path = resolveItemIconName(key, index) || resolveItemIconName(jewel.baseType, index)
    const r = p.radius
    if (path) cx.drawImage('asset:/' + path.slice('/assets/'.length), p.x - r, p.y - r, r * 2, r * 2)
    else if (!sprite(cx, assets, key, p, r * 2, r * 2)) ring(cx, p, r * 0.3, '#bf7eed', r * 0.5)
  }
}

export function paintOverlay(cx: Context, scene: Scene, state: TreeRenderSnapshot, hovered: string | null, zoom: number) {
  const data = state.jewelRadiusData, preview = state.jewelRadiusPreview
  let bounds: { inner: number; outer: number } | undefined
  if (data?.success) {
    const scale = data.multiplier || 1.2
    for (const effect of data.effects) {
      if (!state.allocatedNodes.includes(effect.socketNodeId) || !effect.outer) continue
      for (const id of new Set(effect.centerNodeIds.length ? effect.centerNodeIds : [effect.socketNodeId])) {
        const p = scene.nodes.get(id)
        if (!p) continue
        const inner = effect.visual === 'from-nothing' ? 150 : (effect.inner ?? 0) * scale * 1.06
        const outer = effect.outer * scale
        if (outer > inner) ring(cx, p, (inner + outer) / 2, '#dce8ff20', outer - inner)
        ring(cx, p, outer, '#dce8ffab', 2 / zoom)
        if (inner > 0) ring(cx, p, inner, '#dce8ffab', 2 / zoom)
      }
    }
    const center = preview && scene.nodes.get(preview.nodeId)
    const definition = preview && data.definitions.find(d => d.index === preview.radiusIndex)
    if (center && definition) {
      bounds = { inner: definition.inner * scale, outer: definition.outer * scale }
      // PoB encodes the RGB value as ^xRRGGBB.
      const color = '#' + (definition.color?.match(/[\da-f]{6}$/i)?.[0] ?? '8896AA')
      for (const r of [bounds.inner, bounds.outer]) if (r > 0) ring(cx, center, r, color, 3 / zoom)
    }
  }
  if (hovered && state.editEnabled) {
    const path = previewPath(scene, state, hovered)
    const color = state.weaponSetMode ? WEAPON_SET_COLORS[state.weaponSetMode] : '#bdcfea'
    const active = new Set([...state.allocatedNodes, ...scene.roots])
    for (const id of path) {
      const p = scene.nodes.get(id)
      if (!p) continue
      ring(cx, p, p.radius, color, 2 / zoom)
      cx.beginPath()
      for (const edge of scene.adjacent.get(id) ?? []) {
        const other = edge.a === p ? edge.b : edge.a
        if (active.has(other.node.id) || (edge.a === p && path.has(other.node.id))) line(cx, edge)
      }
      cx.stroke()
    }
  }
  for (const id of state.searchMatchIds) {
    const p = scene.nodes.get(id)
    if (p && id !== state.selectedNodeId) ring(cx, p, 12 / zoom, '#a4c9ff', 2.5 / zoom)
  }
  const selected = state.selectedNodeId && scene.nodes.get(state.selectedNodeId)
  if (selected) ring(cx, selected, 15 / zoom, '#fff1c5', 3 / zoom)
  const hot = hovered && scene.nodes.get(hovered)
  if (hot) ring(cx, hot, hot.radius + 3 / zoom, '#f8cb76', 2 / zoom)
  return bounds
}
