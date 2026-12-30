import type { CanvasRenderingContext2D as Context } from 'nsh'
import { getPassiveNodeDisplay } from '@/engine/attributeNodes'
import { resolveItemIconName } from '@/engine/itemIcons'
import { isJewelRadiusSocket } from '@/engine/jewelRadius'
import { getNodeAllocMode, isConnectorActiveForModes, modeForNode, WEAPON_SET_COLORS } from '@/engine/passiveAllocation'
import { CLASS_START_MARKER, NODE_COLOR, NODE_RADIUS, projectPoint } from '@/engine/treeRenderShared'
import type { ConnectorStateName } from '@/types/tree'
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

function weaponHalo(cx: Context, p: NodePoint, color: string, zoom: number) {
  // Keep both bands outside the icon. A small screen-space component survives zooming out.
  cx.globalAlpha = 0.18
  ring(cx, p, p.radius + 16, color, 14)
  cx.globalAlpha = 0.7
  ring(cx, p, p.radius + 6, color, 6 + 1.25 / zoom)
  cx.globalAlpha = 1
}

// UV (0,0) is vertex 1 on straight strips, vertex 2 on an orbit. The two
// vertices next to it identify the texture axes, including mirrored half-arcs.
function connector(cx: Context, scene: Scene, assets: TreeGraphics, edge: Edge,
  state: ConnectorStateName, tint?: string, zoom = 0.2) {
  const { link, a, b } = edge
  const arc = link.type !== 'LineConnector'
  const image = assets.connectors?.[link.connectionArt + link.type]?.[state]
  const v = link.vert[state] ?? link.vert.Normal
  const t = link.texCoords[arc ? 6 : 4]
  cx.save()
  const p = edge.projected && scene.projection
  if (p) cx.transform(p.scale, 0, 0, p.scale, p.targetX - p.sourceX * p.scale, p.targetY - p.sourceY * p.scale)
  if (image && t > 0) {
    const { file, w, h } = image
    if (arc) {
      if (t < 1) {
        cx.beginPath()
        cx.moveTo(v[0], v[1]); cx.lineTo(v[2], v[3]); cx.lineTo(v[4], v[5]); cx.lineTo(v[6], v[7])
        cx.closePath()
        cx.clip()
      }
      cx.transform((v[6] - v[4]) / (w * t), (v[7] - v[5]) / (w * t),
        (v[2] - v[4]) / (h * t), (v[3] - v[5]) / (h * t), v[4], v[5])
      cx.drawImage(file, 0, 0, w, h)
    } else {
      cx.transform((v[4] - v[2]) / (w * t), (v[5] - v[3]) / (w * t),
        (v[0] - v[2]) / h, (v[1] - v[3]) / h, v[2], v[3])
      for (let i = 0; i < t; i++) {
        const width = w * Math.min(1, t - i)
        cx.drawImage(file, 0, 0, width, h, i * w, 0, width, h)
      }
    }
  }
  cx.restore()
  if (image && t > 0 && !tint) return

  // Weapon colours and the fallback for older manifests follow the same arc.
  cx.beginPath()
  if (arc) {
    const [x, y] = p ? projectPoint(v[0], v[1], p) : v
    const start = Math.atan2(v[3] - v[1], v[2] - v[0])
    const end = Math.atan2(v[7] - v[1], v[6] - v[0])
    cx.arc(x, y, Math.hypot(a.x - x, a.y - y), start, end, Math.sin(end - start) < 0)
  } else {
    cx.moveTo(a.x, a.y)
    cx.lineTo(b.x, b.y)
  }
  if (tint) cx.globalAlpha = 0.55
  cx.strokeStyle = tint ?? (state === 'Active' ? '#e8ca8e' : state === 'Intermediate' ? '#bdcfea' : '#555963')
  cx.lineWidth = tint ? 9 + 1.5 / zoom : state === 'Normal' ? 5 : 9
  cx.stroke()
  if (tint) cx.globalAlpha = 1
}

function paintNode(cx: Context, scene: Scene, assets: TreeGraphics, p: NodePoint,
  state: 'alloc' | 'path' | 'hover' | 'unalloc', snapshot?: TreeRenderSnapshot) {
  const { node, radius } = p, size = node.targetSize, active = state === 'alloc'
  if (node.type === 'ClassStart') {
    cx.fillStyle = scene.roots.has(node.id) ? CLASS_START_MARKER.active : CLASS_START_MARKER.inactive
    for (const [x, y, w, h] of CLASS_START_MARKER.rectangles) cx.fillRect(p.x + x, p.y + y, w, h)
    return
  }
  if (active && node.activeEffectImage) {
    sprite(cx, assets, node.activeEffectImage, p, (size?.effect?.width || radius) * 2, (size?.effect?.height || radius) * 2)
  }
  const selection = snapshot?.nodeAttributeSelections[node.id]
  const key = node.isSwitchable || selection ? getPassiveNodeDisplay(node, selection, scene.className).icon : node.icon
  // Ascendancy starts specify a frame size only. Their icon is smaller than the frame.
  const fallback = NODE_RADIUS[node.type] ?? 6
  const icon = sprite(cx, assets, key, p, (size?.width ?? fallback) * 2, (size?.height ?? fallback) * 2,
    active || state === 'hover' ? 1 : 0.68)
  // Only the endpoint borrows the lit frame. Never preview an allocation effect or hide a socketed jewel.
  const overlay = node.nodeOverlay || scene.context.treeData.nodeOverlay?.[isJewelSocket(node) ? 'Socket' : node.type]
  const frame = overlay?.[state === 'hover' ? 'alloc' : state]
  const border = sprite(cx, assets, frame, p, radius * 2, (size?.overlay?.height || radius) * 2)
  if (!border && (state === 'hover' || state === 'path')) ring(cx, p, radius, state === 'hover' ? '#f8cb76' : '#bdcfea', 7)
  else if (!icon && !border) ring(cx, p, radius * 0.6, active ? '#f4d59b' : NODE_COLOR[node.type] ?? '#888888', 5)
}

export function paintBackgrounds(cx: Context, scene: Scene, files: string[]) {
  scene.backgrounds.forEach((bg, i) => {
    const file = files[i]
    if (!file) return
    cx.save()
    cx.translate(bg.x, bg.y)
    if (bg.angle) cx.rotate(bg.angle)
    cx.globalAlpha = bg.opacity
    cx.drawImage(file, -bg.width / 2, -bg.height / 2, bg.width, bg.height)
    cx.restore()
  })
}

export function paintBase(cx: Context, scene: Scene, assets: TreeGraphics) {
  for (const edge of scene.edges) if (!edge.planned) connector(cx, scene, assets, edge, 'Normal')
  for (const p of scene.nodes.values()) paintNode(cx, scene, assets, p, 'unalloc')
}

export function paintAllocation(cx: Context, scene: Scene, assets: TreeGraphics, state: TreeRenderSnapshot, zoom = 0.2) {
  const allocated = new Set(state.allocatedNodes)
  const active = new Set([...allocated, ...scene.roots, ...state.dynamicJewelSockets])
  for (const id of active) {
    for (const edge of scene.adjacent.get(id) ?? []) {
      const other = edge.b.node.id
      if (edge.a.node.id !== id || !isConnectorActiveForModes(id, other, allocated, scene.roots, state.nodeWeaponSets)) continue
      const mode = getNodeAllocMode(id, state.nodeWeaponSets) || getNodeAllocMode(other, state.nodeWeaponSets)
      connector(cx, scene, assets, edge, 'Active', mode ? WEAPON_SET_COLORS[mode] : undefined, zoom)
    }
  }
  for (const id of active) {
    const p = scene.nodes.get(id)
    if (!p || p.node.type === 'ClassStart') continue
    paintNode(cx, scene, assets, p, 'alloc', state)
    const mode = getNodeAllocMode(id, state.nodeWeaponSets)
    if (mode) weaponHalo(cx, p, WEAPON_SET_COLORS[mode], zoom)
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

// Mirror a second copy of each shaded texture at the opposite angle, as in PoB.
function shadedRing(cx: Context, assets: TreeGraphics, p: Point, r: number, inner: boolean, conqueror?: string) {
  const prefix = 'art/textures/interface/2d/2dart/uiimages/ingame/'
  for (const side of [1, 2]) {
    cx.save()
    cx.translate(p.x, p.y)
    cx.rotate(side === 1 ? -0.7 : 0.7)
    if (side === 2) cx.scale(-1, 1)
    const key = conqueror === 'abyss' ? `${prefix}abyss/abysspassiveskillscreenjewelcircle1.dds`
      : `${prefix}passiveskillscreen${conqueror}jewelcircle${side}.dds`
    if (!conqueror || !sprite(cx, assets, key, { x: 0, y: 0 }, r * 2, r * 2, 0.7)) {
      cx.globalAlpha = 0.7
      cx.drawImage(inner ? 'asset:/ui/ShadedInnerRing.png' : 'asset:/ui/ShadedOuterRing.png', -r, -r, r * 2, r * 2)
    }
    cx.restore()
  }
}

export function paintJewelRadii(cx: Context, scene: Scene, assets: TreeGraphics, state: TreeRenderSnapshot,
  data = state.jewelRadiusData) {
  if (!data?.success) return
  const scale = data.multiplier || 1.2
  for (const effect of data.effects) {
    const id = effect.socketNodeId
    if (!effect.outer || !state.allocatedNodes.includes(id) || !isJewelRadiusSocket(scene.nodes.get(id)?.node)
      || state.jewels[id]?.itemId !== effect.itemId) continue
    const conqueror = effect.visual === 'conqueror' ? effect.conqueror : undefined
    const inner = effect.visual === 'from-nothing' ? 150 : (effect.inner ?? 0) * scale * 1.06
    for (const center of new Set(effect.centerNodeIds.length ? effect.centerNodeIds : [id])) {
      const p = scene.nodes.get(center)
      if (!p) continue
      shadedRing(cx, assets, p, effect.outer * scale, false, conqueror)
      if (inner > 0 && !conqueror) shadedRing(cx, assets, p, inner, true)
    }
  }
}

export function paintOverlay(cx: Context, scene: Scene, assets: TreeGraphics, state: TreeRenderSnapshot, hovered: string | null, zoom: number) {
  const data = state.jewelRadiusData, preview = state.jewelRadiusPreview
  let bounds: { inner: number; outer: number } | undefined
  if (data?.success && preview) {
    const scale = data.multiplier || 1.2
    const center = scene.nodes.get(preview.nodeId)
    const definition = data.definitions.find(d => d.index === preview.radiusIndex)
    if (center && definition && isJewelRadiusSocket(center.node)) {
      bounds = { inner: definition.inner * scale, outer: definition.outer * scale }
      const color = '#' + (definition.color?.match(/[\da-f]{6}$/i)?.[0] ?? '8896AA')
      for (const r of [bounds.inner, bounds.outer]) {
        if (!(r > 0)) continue
        cx.drawImage('asset:/ui/ring.png', center.x - r, center.y - r, r * 2, r * 2)
        ring(cx, center, r, color, 1.5 / zoom)
      }
    }
  }
  const hot = hovered && scene.nodes.get(hovered)
  if (hot) {
    const active = new Set([...state.allocatedNodes, ...scene.roots, ...state.dynamicJewelSockets])
    const path = state.editEnabled ? previewPath(scene, state, hot.node.id) : new Set<string>()
    // A shared allocation can promote nodes already in a weapon set. Keep their current art until the click.
    for (const id of path) if (active.has(id)) path.delete(id)
    const previewMode = (p: NodePoint) => path.has(p.node.id) ? modeForNode(p.node, state.weaponSetMode)
      : getNodeAllocMode(p.node.id, state.nodeWeaponSets)
    for (const id of path) {
      for (const edge of scene.adjacent.get(id) ?? []) {
        const first = edge.a.node.id === id
        const other = first ? edge.b.node.id : edge.a.node.id
        if (!active.has(other) && !(first && path.has(other))) continue
        const a = previewMode(edge.a), b = previewMode(edge.b)
        if (a && b && a !== b) continue
        const tint = a || b
        connector(cx, scene, assets, edge, 'Intermediate', tint ? WEAPON_SET_COLORS[tint] : undefined, zoom)
      }
    }
    for (const id of path) {
      const p = scene.nodes.get(id)
      if (!p) continue
      paintNode(cx, scene, assets, p, p === hot ? 'hover' : 'path')
      const mode = previewMode(p)
      if (mode) weaponHalo(cx, p, WEAPON_SET_COLORS[mode], zoom)
    }
    if (!path.has(hot.node.id)) ring(cx, hot, hot.radius + 3 / zoom, '#f8cb76', 2 / zoom)
  }
  for (const id of state.searchMatchIds) {
    const p = scene.nodes.get(id)
    if (p && id !== state.selectedNodeId) ring(cx, p, 12 / zoom, '#a4c9ff', 2.5 / zoom)
  }
  const selected = state.selectedNodeId && scene.nodes.get(state.selectedNodeId)
  if (selected) ring(cx, selected, 15 / zoom, '#fff1c5', 3 / zoom)
  return bounds
}
