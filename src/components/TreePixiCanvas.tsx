import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  Application,
  Container,
  Graphics,
  Mesh,
  MeshGeometry,
  Sprite,
  Texture,
} from 'pixi.js'
import { screenToTree } from '@/engine/coordinate'
import { getPassiveNodeDisplay } from '@/engine/attributeNodes'
import { getSinisterJewelSocketIds, isSinisterJewelSocket } from '@/engine/sinisterJewelSockets'
import { getConnectorState } from '@/engine/connectorSprites'
import {
  getEffectiveAllocationPath,
  getImplicitRootIds,
  getNodeAllocMode,
  getPreviewPath,
  isConnectorActiveForModes,
  isEffectivelyAllocated,
  WEAPON_SET_COLORS,
  type AllocMode,
  type NodeWeaponSets,
} from '@/engine/passiveAllocation'
import type { AttributeSelection, NodeAttributeSelections } from '@/engine/attributeNodes'
import { getSpriteLoader } from '@/engine/spriteLoader'
import type { NodeJewels } from '@/engine/buildCode'
import { loadItemIconIndex, resolveItemIconName, type ItemIconIndex } from '@/engine/itemIcons'
import type { SpriteInfo } from '@/engine/spriteLoader'
import {
  requestConnectorTexture,
  requestOrbitSegmentTexture,
  requestPixiTexture,
  requestSpriteTexture,
} from '@/engine/pixiTreeAssets'
import {
  CLASS_START_MARKER,
  getRenderTreePoint,
  getSelectedAscendancyProjection,
  isExternalAscendancyConnector,
  matchesAscendancy,
  NODE_COLOR,
  NODE_RADIUS,
  projectPoint,
  shouldProjectConnector,
} from '@/engine/treeRenderShared'
import type { TreeConnectorQuad, TreeData, TreeNode } from '@/types/tree'
import type { JewelRadiusDefinition, JewelRadiusEffect, JewelRadiusPreview, JewelRadiusSnapshot } from '@/types/jewelRadius'
import { isJewelRadiusSocket } from '@/engine/jewelRadius'
import type { Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'

const ORBIT_SPRITE_NODE_TYPES = new Set(['Notable', 'Keystone', 'ClassStart', 'AscendClassStart'])
const CONNECTOR_ALPHA = {
  active: 0.96,
  preview: 0.72,
  normal: 0.56,
}
const ASCENDANCY_CONNECTOR_ALPHA = {
  active: 0.88,
  preview: 0.64,
  normal: 0.46,
}
const PIXEL_RATIO_CAP = 3
const HOVER_RADIUS_MULTIPLIER = 1.18
const HIT_GRID_CELL_SIZE = 280
const VIEWPORT_CULL_PADDING = 96
const TEXTURE_REBUILD_DELAY_MS = 120
const TEXTURE_CONNECTOR_MIN_ZOOM = 0.26
const NORMAL_SIMPLIFIED_CONNECTOR_SCREEN_WIDTH = 0.75
const ALLOCATED_SIMPLIFIED_CONNECTOR_SCREEN_WIDTH = 1.45
const SIMPLIFIED_CONNECTOR_BATCH_QUADS = 512
const ALLOCATED_PATH_COLOR = 0xC3C6CD
const NORMAL_CONNECTOR_COLOR = 0x4D5057
const PREVIEW_CACHE_LIMIT = 256
const JEWEL_RADIUS_MULTIPLIER_FALLBACK = 1.2
const JEWEL_RADIUS_ACTUAL_COLOR = 0xDCE8FF
const JEWEL_RADIUS_RING_TEXTURE = '/assets/ui/ring.png'
const JEWEL_RADIUS_SHADED_OUTER_TEXTURE = '/assets/ui/ShadedOuterRing.png'
const JEWEL_RADIUS_SHADED_INNER_TEXTURE = '/assets/ui/ShadedInnerRing.png'
const JEWEL_RADIUS_ROTATION = 0.7

interface NodeHit {
  id: string
  x: number
  y: number
  radius: number
}

interface NodeCullRecord {
  x: number
  y: number
  targets: Array<{ visible: boolean }>
}

interface ConnectorCullRecord {
  minX: number
  minY: number
  maxX: number
  maxY: number
  target: { visible: boolean }
}

interface ConnectorQuadBatch {
  positions: number[]
  indices: number[]
  quadCount: number
}

interface SimplifiedConnectorSegment {
  from: [number, number]
  to: [number, number]
  state: 'active' | 'normal'
}

interface AttributeAllocationMenu {
  nodeId: string
  left: number
  top: number
}

function hitGridKey(x: number, y: number): string {
  return `${Math.floor(x / HIT_GRID_CELL_SIZE)}:${Math.floor(y / HIT_GRID_CELL_SIZE)}`
}

function findClosestNodeInGrid(
  hitGrid: Map<string, NodeHit[]>,
  x: number,
  y: number,
  maxDistance: number,
): NodeHit | null {
  const minCellX = Math.floor((x - maxDistance) / HIT_GRID_CELL_SIZE)
  const maxCellX = Math.floor((x + maxDistance) / HIT_GRID_CELL_SIZE)
  const minCellY = Math.floor((y - maxDistance) / HIT_GRID_CELL_SIZE)
  const maxCellY = Math.floor((y + maxDistance) / HIT_GRID_CELL_SIZE)
  let closest: NodeHit | null = null
  let closestDist = maxDistance

  for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
    for (let cellY = minCellY; cellY <= maxCellY; cellY += 1) {
      for (const hit of hitGrid.get(`${cellX}:${cellY}`) ?? []) {
        const distance = Math.hypot(hit.x - x, hit.y - y)
        if (distance < closestDist) {
          closestDist = distance
          closest = hit
        }
      }
    }
  }

  return closest
}

function getRendererResolution(): number {
  if (typeof window === 'undefined') return 1
  return Math.max(1, Math.min(PIXEL_RATIO_CAP, window.devicePixelRatio || 1))
}

function resizeRendererToHost(app: Application, host: HTMLElement): void {
  const rect = host.getBoundingClientRect()
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))
  app.renderer.resize(width, height, getRendererResolution())
}

function hexToNumber(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16)
}

function jewelRadiusColor(value: string | undefined, fallback: number): number {
  const match = value?.match(/([0-9a-f]{6})$/i)
  return match ? Number.parseInt(match[1], 16) : fallback
}

function drawRadiusDisc(graphics: Graphics, x: number, y: number, radius: number, color: number, fillAlpha: number, strokeAlpha: number): void {
  if (!(radius > 0)) return
  graphics
    .circle(x, y, radius)
    .fill({ color, alpha: fillAlpha })
    .stroke({ color, width: Math.max(4, radius * 0.004), alpha: strokeAlpha })
}

function drawRadiusRing(graphics: Graphics, x: number, y: number, inner: number, outer: number, color: number, alpha: number): void {
  if (!(outer > inner && outer > 0)) return
  const width = Math.max(5, outer - inner)
  graphics
    .circle(x, y, (inner + outer) / 2)
    .stroke({ color, width, alpha })
}

function makeRadiusSprite(texture: Texture, x: number, y: number, diameter: number, alpha: number, tint: number, rotation: number, flipped: boolean): Sprite {
  const sprite = new Sprite(texture)
  sprite.anchor.set(0.5)
  sprite.position.set(x, y)
  sprite.width = diameter
  sprite.height = diameter
  sprite.alpha = alpha
  sprite.tint = tint
  sprite.rotation = rotation
  if (flipped) sprite.scale.x *= -1
  return sprite
}

function addRadiusTexturePair(container: Container, texture: Texture, x: number, y: number, diameter: number, alpha: number, tint: number): void {
  container.addChild(
    makeRadiusSprite(texture, x, y, diameter, alpha, tint, -JEWEL_RADIUS_ROTATION, false),
    makeRadiusSprite(texture, x, y, diameter, alpha, tint, JEWEL_RADIUS_ROTATION, true),
  )
}

function addRadiusTexture(container: Container, texture: Texture, x: number, y: number, diameter: number, alpha: number, tint: number): void {
  container.addChild(makeRadiusSprite(texture, x, y, diameter, alpha, tint, 0, false))
}

function drawShadedRadius(
  container: Container,
  fallback: Graphics,
  x: number,
  y: number,
  inner: number,
  outer: number,
  multiplier: number,
  fallbackColor: number,
  alpha: number,
  requestRender: () => void,
): void {
  const outerSize = Math.max(0, outer * multiplier)
  const innerSize = Math.max(0, inner * multiplier)
  const outerTexture = requestPixiTexture(JEWEL_RADIUS_SHADED_OUTER_TEXTURE, requestRender)
  if (outerTexture) {
    addRadiusTexturePair(container, outerTexture, x, y, outerSize * 2, alpha, 0xFFFFFF)
  } else if (innerSize === 0) {
    drawRadiusDisc(fallback, x, y, outerSize, fallbackColor, 0.055, alpha)
  }

  if (innerSize > 0) {
    const innerTexture = requestPixiTexture(JEWEL_RADIUS_SHADED_INNER_TEXTURE, requestRender)
    if (innerTexture) {
      addRadiusTexturePair(container, innerTexture, x, y, innerSize * 2, alpha, 0xFFFFFF)
    } else if (!outerTexture) {
      drawRadiusRing(fallback, x, y, innerSize, outerSize, fallbackColor, alpha)
    }
  }
}

function drawRingRadius(
  container: Container,
  fallback: Graphics,
  x: number,
  y: number,
  inner: number,
  outer: number,
  multiplier: number,
  color: number,
  alpha: number,
  requestRender: () => void,
) {
  const outerSize = Math.max(0, outer * multiplier)
  const innerSize = Math.max(0, inner * multiplier)
  const texture = requestPixiTexture(JEWEL_RADIUS_RING_TEXTURE, requestRender)
  if (texture) {
    addRadiusTexture(container, texture, x, y, outerSize * 2, alpha, color)
    if (innerSize > 0) addRadiusTexture(container, texture, x, y, innerSize * 2, alpha, color)
  } else if (innerSize === 0) {
    drawRadiusDisc(fallback, x, y, outerSize, color, 0.025, alpha)
  } else {
    drawRadiusRing(fallback, x, y, innerSize, outerSize, color, alpha)
  }
  return { inner: innerSize, outer: outerSize }
}

function conquerorRadiusUrl(treeVersion: string, conqueror: string, index: 1 | 2): string {
  if (conqueror === 'abyss') {
    return `/assets/dds/${treeVersion}/icons/art_textures_interface_2d_2dart_uiimages_ingame_abyss_abysspassiveskillscreenjewelcircle1.webp`
  }
  return `/assets/dds/${treeVersion}/icons/art_textures_interface_2d_2dart_uiimages_ingame_passiveskillscreen${conqueror}jewelcircle${index}.webp`
}

function drawConquerorRadius(
  container: Container,
  fallback: Graphics,
  x: number,
  y: number,
  outer: number,
  multiplier: number,
  conqueror: string,
  treeVersion: string,
  requestRender: () => void,
): void {
  const diameter = Math.max(0, outer * multiplier * 2)
  const circle1 = requestPixiTexture(conquerorRadiusUrl(treeVersion, conqueror, 1), requestRender)
  const circle2 = requestPixiTexture(conquerorRadiusUrl(treeVersion, conqueror, 2), requestRender)
  if (circle1 || circle2) {
    if (circle1) container.addChild(makeRadiusSprite(circle1, x, y, diameter, 0.7, 0xFFFFFF, -JEWEL_RADIUS_ROTATION, false))
    if (circle2) container.addChild(makeRadiusSprite(circle2, x, y, diameter, 0.7, 0xFFFFFF, JEWEL_RADIUS_ROTATION, true))
    return
  }
  drawShadedRadius(container, fallback, x, y, 0, outer, multiplier, JEWEL_RADIUS_ACTUAL_COLOR, 0.7, requestRender)
}

function drawRadiusDefinition(
  container: Container,
  fallback: Graphics,
  x: number,
  y: number,
  definition: JewelRadiusDefinition,
  multiplier: number,
  requestRender: () => void,
) {
  const color = jewelRadiusColor(definition.color, 0x8896AA)
  return drawRingRadius(container, fallback, x, y, definition.inner, definition.outer, multiplier, color, 1, requestRender)
}

function drawJewelRadiusEffect(
  container: Container,
  fallback: Graphics,
  x: number,
  y: number,
  effect: JewelRadiusEffect,
  multiplier: number,
  treeVersion: string,
  requestRender: () => void,
): void {
  if (effect.inner == null || effect.outer == null) return
  if (effect.visual === 'conqueror' && effect.conqueror) {
    drawConquerorRadius(container, fallback, x, y, effect.outer, multiplier, effect.conqueror, treeVersion, requestRender)
    return
  }
  const inner = effect.visual === 'from-nothing' ? 150 / multiplier : effect.inner * 1.06
  drawShadedRadius(container, fallback, x, y, inner, effect.outer, multiplier, JEWEL_RADIUS_ACTUAL_COLOR, 0.7, requestRender)
}

function jewelColor(jewel: NodeJewels[string]): number {
  const type = `${jewel.name} ${jewel.baseType}`.toLowerCase()
  if (type.includes('crimson')) return 0xE13A3A
  if (type.includes('viridian') || type.includes('emerald')) return 0x36C46A
  if (type.includes('cobalt') || type.includes('sapphire')) return 0x3E8BEB
  if (type.includes('prismatic')) return 0xF0D06A
  if (type.includes('timeless')) return 0xA86BE0
  if (type.includes('abyss')) return 0x6B5CD6
  return 0xB45DE8
}

function jewelSpriteName(jewel: NodeJewels[string]): string {
  return jewel.rarity === 'UNIQUE' && jewel.name !== 'Grand Spectrum'
    ? jewel.name
    : jewel.baseType
}

function jewelSocketFrameName(allocated: boolean, available: boolean): string {
  if (allocated) return 'JewelFrameAllocated'
  if (available) return 'JewelFrameCanAllocate'
  return 'JewelFrameUnallocated'
}

function assetHalfSize(
  size: { width?: number; height?: number } | undefined,
  fallbackWidth: number,
  fallbackHeight = fallbackWidth,
): [number, number] {
  return [
    size?.width ?? fallbackWidth,
    size?.height ?? fallbackHeight,
  ]
}

function buildScreenLineQuad(
  from: [number, number],
  to: [number, number],
  halfWidth: number,
): [number, number][] {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const dist = Math.hypot(dx, dy) || 1
  const nx = -dy / dist * halfWidth
  const ny = dx / dist * halfWidth
  return [
    [from[0] - nx, from[1] - ny],
    [from[0] + nx, from[1] + ny],
    [to[0] + nx, to[1] + ny],
    [to[0] - nx, to[1] - ny],
  ]
}

function appendConnectorQuad(batch: ConnectorQuadBatch, points: [number, number][]): void {
  const vertexOffset = batch.positions.length / 2
  for (const [x, y] of points) batch.positions.push(x, y)
  batch.indices.push(
    vertexOffset,
    vertexOffset + 1,
    vertexOffset + 2,
    vertexOffset,
    vertexOffset + 2,
    vertexOffset + 3,
  )
  batch.quadCount += 1
}

function makeConnectorQuadBatchMesh(batch: ConnectorQuadBatch, tint: number, alpha: number): Mesh | null {
  if (batch.quadCount === 0) return null
  const geometry = new MeshGeometry({
    positions: new Float32Array(batch.positions),
    uvs: new Float32Array(batch.positions.length).fill(0.5),
    indices: new Uint32Array(batch.indices),
  })
  const mesh = new Mesh({ geometry, texture: Texture.WHITE })
  mesh.tint = tint
  mesh.alpha = alpha
  return mesh
}

function makeConnectorMesh(texture: Texture, points: [number, number][], texCoords?: number[], tint?: number): Mesh {
  const uvs = texCoords?.length === 8
    ? [
      texCoords[0], texCoords[1],
      texCoords[2], texCoords[3],
      texCoords[4], texCoords[5],
      texCoords[6], texCoords[7],
    ]
    : [0, 1, 0, 0, 1, 0, 1, 1]

  const geometry = new MeshGeometry({
    positions: new Float32Array([
      points[0][0], points[0][1],
      points[1][0], points[1][1],
      points[2][0], points[2][1],
      points[3][0], points[3][1],
    ]),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  })
  const mesh = new Mesh({ geometry, texture })
  if (tint != null) mesh.tint = tint
  return mesh
}

function configureSprite(sprite: Sprite, x: number, y: number, width: number, height: number, alpha = 1): void {
  sprite.anchor.set(0.5)
  sprite.position.set(x, y)
  sprite.width = width
  sprite.height = height
  sprite.alpha = alpha
}

function getOrbitTextureState(isAllocated: boolean, isAvailable: boolean, isPreview: boolean): 'normal' | 'intermediate' | 'intermediateactive' {
  if (isAllocated) return 'intermediateactive'
  if (isPreview || isAvailable) return 'intermediate'
  return 'normal'
}

function isPlannedConnector(connectionArt: string | boolean): boolean {
  return typeof connectionArt === 'string' && connectionArt.includes('Planned')
}

function isAscendancyConnectorArt(connectionArt: string | boolean): boolean {
  return connectionArt === true || (typeof connectionArt === 'string' && connectionArt.includes('Ascendancy'))
}

function connectorAlpha(connectionArt: string | boolean, active: boolean, preview: boolean): number {
  const table = isAscendancyConnectorArt(connectionArt) ? ASCENDANCY_CONNECTOR_ALPHA : CONNECTOR_ALPHA
  if (active) return table.active
  if (preview) return table.preview
  return table.normal
}

function clearStage(stage: Container): void {
  for (const child of stage.removeChildren()) {
    child.destroy({ children: true })
  }
}

function updateWorldTransform(app: Application, worldLayer: Container, offsetX: number, offsetY: number, zoom: number): void {
  worldLayer.position.set(app.screen.width / 2 + offsetX * zoom, app.screen.height / 2 + offsetY * zoom)
  worldLayer.scale.set(zoom)
}

function getQuadBounds(points: [number, number][]): Pick<ConnectorCullRecord, 'minX' | 'minY' | 'maxX' | 'maxY'> {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return { minX, minY, maxX, maxY }
}

function updateViewportCulling(
  app: Application,
  nodeRecords: NodeCullRecord[],
  connectorRecords: ConnectorCullRecord[],
  offsetX: number,
  offsetY: number,
  zoom: number,
): void {
  const width = app.screen.width
  const height = app.screen.height
  const minScreenX = -VIEWPORT_CULL_PADDING
  const maxScreenX = width + VIEWPORT_CULL_PADDING
  const minScreenY = -VIEWPORT_CULL_PADDING
  const maxScreenY = height + VIEWPORT_CULL_PADDING
  const halfWidth = width / 2
  const halfHeight = height / 2

  for (const record of nodeRecords) {
    const screenX = (record.x + offsetX) * zoom + halfWidth
    const screenY = (record.y + offsetY) * zoom + halfHeight
    const visible = screenX >= minScreenX && screenX <= maxScreenX && screenY >= minScreenY && screenY <= maxScreenY
    for (const target of record.targets) target.visible = visible
  }

  const worldMinX = (minScreenX - halfWidth) / zoom - offsetX
  const worldMaxX = (maxScreenX - halfWidth) / zoom - offsetX
  const worldMinY = (minScreenY - halfHeight) / zoom - offsetY
  const worldMaxY = (maxScreenY - halfHeight) / zoom - offsetY
  for (const record of connectorRecords) {
    record.target.visible = record.maxX >= worldMinX
      && record.minX <= worldMaxX
      && record.maxY >= worldMinY
      && record.minY <= worldMaxY
  }
}

export interface TreePixiCanvasState {
  treeData: TreeData | null
  treeVersion: string
  offsetX: number
  offsetY: number
  zoom: number
  hoveredNodeId: string | null
  selectedNodeId: string | null
  jewelRadiusPreview: JewelRadiusPreview | null
  jewelRadiusData?: JewelRadiusSnapshot | null
  searchMatchIds: string[]
  treeEditMode: boolean
  weaponSetMode: AllocMode
  nodeWeaponSets: NodeWeaponSets
  nodeAttributeSelections: NodeAttributeSelections
  getActivePobTreeJewelItems: () => NodeJewels
  getActivePobXml: () => string | null
  dynamicJewelSockets?: string[]
  pobBuildRevision: number
  selectedClassId: string
  selectedAscendancyId: string
  allocatedNodes: Set<string>
  availableNodes: Set<string>
  setHoveredNode: (id: string | null) => void
  setSelectedNode: (id: string | null) => void
  setMousePos: (x: number, y: number) => void
  panBy: (dx: number, dy: number) => void
  zoomAt: (cx: number, cy: number, factor: number, viewportW?: number, viewportH?: number) => void
  toggleNode: (id: string) => void
  allocateNodeWithAttribute: (id: string, selection: AttributeSelection) => void
  cycleAttributeNode: (id: string) => void
}

interface TreePixiCanvasProps {
  lang: Language
  useCanvasState: <Value>(select: (state: TreePixiCanvasState) => Value) => Value
  getCanvasState: () => TreePixiCanvasState
  inspectJewelRadius?: (xml: string) => Promise<JewelRadiusSnapshot>
  diagnoseAllocations?: boolean
  onTreeDrawn?: (jewelIds: ReadonlySet<string>, projectedAscendancy: string | null,
    allocation?: { count: number; nodeIds: string[] }) => void
  onRadiusPreviewDrawn?: (preview: JewelRadiusPreview, bounds: { inner: number; outer: number }) => void
}

export function TreePixiCanvas({ lang, useCanvasState, getCanvasState, inspectJewelRadius, diagnoseAllocations,
  onTreeDrawn, onRadiusPreviewDrawn }: TreePixiCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const worldLayerRef = useRef<Container | null>(null)
  const jewelRadiusLayerRef = useRef<Container | null>(null)
  const previewConnectorLayerRef = useRef<Container | null>(null)
  const previewNodeLayerRef = useRef<Container | null>(null)
  const interactionLayerRef = useRef<Container | null>(null)
  const hoverLayerRef = useRef<Container | null>(null)
  const nodeRenderCacheRef = useRef<Map<string, NodeHit> | null>(null)
  const nodeHitGridRef = useRef<Map<string, NodeHit[]> | null>(null)
  const connectorsByNodeRef = useRef<Map<string, TreeConnectorQuad[]> | null>(null)
  const nodeCullRecordsRef = useRef<NodeCullRecord[]>([])
  const connectorCullRecordsRef = useRef<ConnectorCullRecord[]>([])
  const previewPathCacheRef = useRef(new Map<string, Set<string>>())
  const previewCacheScopeRef = useRef('')
  const overlayLayerRef = useRef<Container | null>(null)
  const simplifiedConnectorLayerRef = useRef<Container | null>(null)
  const simplifiedConnectorSegmentsRef = useRef<SimplifiedConnectorSegment[]>([])
  const pendingHoverPointerRef = useRef<{
    x: number
    y: number
    screenX: number
    screenY: number
    width: number
    height: number
  } | null>(null)
  const hoverFrameRef = useRef<number | null>(null)
  const hoveredNodeIdRef = useRef<string | null>(null)
  const renderTokenRef = useRef(0)
  const pendingTextureRenderRef = useRef<number | null>(null)
  const pendingPixiRenderFrameRef = useRef<number | null>(null)
  const pendingWheelFrameRef = useRef<number | null>(null)
  const pendingWheelZoomRef = useRef<{
    clientX: number
    clientY: number
    steps: number
  } | null>(null)
  const isDragging = useRef(false)
  const lastPos = useRef({ x: 0, y: 0 })
  const cameraRef = useRef({ offsetX: 0, offsetY: 0, zoom: 0.2 })
  const [pixiReady, setPixiReady] = useState(false)
  const [textureRenderTick, setTextureRenderTick] = useState(0)
  const [resizeTick, setResizeTick] = useState(0)
  const [nodeRenderRevision, setNodeRenderRevision] = useState(0)
  const [itemIconIndex, setItemIconIndex] = useState<ItemIconIndex | null>(null)
  const [attributeAllocationMenu, setAttributeAllocationMenu] = useState<AttributeAllocationMenu | null>(null)
  const [inspectedRadius, setJewelRadiusSnapshot] = useState<JewelRadiusSnapshot | null>(null)

  const treeData = useCanvasState((s) => s.treeData)
  const treeVersion = useCanvasState((s) => s.treeVersion)
  const offsetX = useCanvasState((s) => s.offsetX)
  const offsetY = useCanvasState((s) => s.offsetY)
  const zoom = useCanvasState((s) => s.zoom)
  const hoveredNodeId = useCanvasState((s) => s.hoveredNodeId)
  const selectedNodeId = useCanvasState((s) => s.selectedNodeId)
  const jewelRadiusPreview = useCanvasState((s) => s.jewelRadiusPreview)
  const jewelRadiusSnapshot = useCanvasState((s) => s.jewelRadiusData) ?? inspectedRadius
  const searchMatchIds = useCanvasState((s) => s.searchMatchIds)
  const treeEditMode = useCanvasState((s) => s.treeEditMode)
  const weaponSetMode = useCanvasState((s) => s.weaponSetMode)
  const nodeWeaponSets = useCanvasState((s) => s.nodeWeaponSets)
  const nodeAttributeSelections = useCanvasState((s) => s.nodeAttributeSelections)
  const getActivePobTreeJewelItems = useCanvasState((s) => s.getActivePobTreeJewelItems)
  const getActivePobXml = useCanvasState((s) => s.getActivePobXml)
  const dynamicJewelSockets = useCanvasState((s) => s.dynamicJewelSockets)
  const pobBuildRevision = useCanvasState((s) => s.pobBuildRevision)
  const selectedClassId = useCanvasState((s) => s.selectedClassId)
  const selectedAscendancyId = useCanvasState((s) => s.selectedAscendancyId)
  const allocatedNodes = useCanvasState((s) => s.allocatedNodes)
  const availableNodes = useCanvasState((s) => s.availableNodes)
  const previewNodeId = treeEditMode ? hoveredNodeId : null
  const passiveJewels = useMemo(() => {
    return getActivePobTreeJewelItems() as NodeJewels
  }, [getActivePobTreeJewelItems, pobBuildRevision])
  const activePobXml = useMemo(() => {
    return getActivePobXml() || ''
  }, [getActivePobXml, pobBuildRevision])
  const dynamicSinisterSocketIds = useMemo(() => {
    return dynamicJewelSockets ? new Set(dynamicJewelSockets) : getSinisterJewelSocketIds(treeData || undefined, getActivePobXml())
  }, [dynamicJewelSockets, getActivePobXml, pobBuildRevision, treeData])
  const detailedConnectors = zoom >= TEXTURE_CONNECTOR_MIN_ZOOM

  useEffect(() => {
    let cancelled = false
    const selectedNode = selectedNodeId ? treeData?.nodes[selectedNodeId] || undefined : undefined
    if (!activePobXml || !inspectJewelRadius || !isJewelRadiusSocket(selectedNode)) {
      setJewelRadiusSnapshot(null)
      return () => { cancelled = true }
    }

    setJewelRadiusSnapshot(null)
    void inspectJewelRadius(activePobXml).then((snapshot) => {
      if (!cancelled) setJewelRadiusSnapshot(snapshot.success ? snapshot : null)
    })
    return () => { cancelled = true }
  }, [activePobXml, inspectJewelRadius, pobBuildRevision, selectedNodeId, treeData, treeVersion])
  const previewCacheScope = [
    treeVersion,
    selectedClassId,
    selectedAscendancyId,
    [...allocatedNodes].sort().join(','),
    Object.entries(nodeWeaponSets).sort(([a], [b]) => a.localeCompare(b)).map(([id, mode]) => `${id}:${mode}`).join(','),
  ].join('|')
  const setHoveredNode = useCanvasState((s) => s.setHoveredNode)
  const setSelectedNode = useCanvasState((s) => s.setSelectedNode)
  const setMousePos = useCanvasState((s) => s.setMousePos)
  const panBy = useCanvasState((s) => s.panBy)
  const zoomAt = useCanvasState((s) => s.zoomAt)
  const toggleNode = useCanvasState((s) => s.toggleNode)
  const allocateNodeWithAttribute = useCanvasState((s) => s.allocateNodeWithAttribute)
  const cycleAttributeNode = useCanvasState((s) => s.cycleAttributeNode)

  useEffect(() => {
    cameraRef.current = { offsetX, offsetY, zoom }
  }, [offsetX, offsetY, zoom])

  useEffect(() => {
    hoveredNodeIdRef.current = hoveredNodeId
  }, [hoveredNodeId])

  const schedulePixiRender = useCallback(() => {
    if (pendingPixiRenderFrameRef.current != null) return
    pendingPixiRenderFrameRef.current = window.requestAnimationFrame(() => {
      pendingPixiRenderFrameRef.current = null
      const app = appRef.current
      if (!app?.renderer) return
      app.renderer.render({ container: app.stage, clear: true })
    })
  }, [])

  useEffect(() => {
    let destroyed = false
    let initialized = false
    const host = hostRef.current
    if (!host) return

    const app = new Application()

    app.init({
      background: '#000000',
      antialias: true,
      autoDensity: true,
      resolution: getRendererResolution(),
      resizeTo: host,
      preference: 'webgl',
      autoStart: false,
      backgroundAlpha: 1,
    }).then(() => {
      initialized = true
      if (destroyed) {
        app.destroy(true)
        return
      }
      appRef.current = app
      app.canvas.style.width = '100%'
      app.canvas.style.height = '100%'
      app.canvas.style.display = 'block'
      app.canvas.dataset.renderer = 'pixi'
      host.replaceChildren(app.canvas)
      resizeRendererToHost(app, host)
      setPixiReady(true)
      renderTokenRef.current += 1
    }).catch((err) => {
      console.error('Failed to initialize Pixi renderer', err)
    })

    return () => {
      destroyed = true
      if (appRef.current === app) {
        appRef.current = null
      }
      jewelRadiusLayerRef.current = null
      if (initialized) {
        app.destroy(true)
      }
      appRef.current = null
      if (pendingTextureRenderRef.current != null) {
        window.clearTimeout(pendingTextureRenderRef.current)
        pendingTextureRenderRef.current = null
      }
      if (pendingPixiRenderFrameRef.current != null) {
        window.cancelAnimationFrame(pendingPixiRenderFrameRef.current)
        pendingPixiRenderFrameRef.current = null
      }
      if (pendingWheelFrameRef.current != null) {
        window.cancelAnimationFrame(pendingWheelFrameRef.current)
        pendingWheelFrameRef.current = null
      }
      pendingWheelZoomRef.current = null
      if (hoverFrameRef.current != null) {
        window.cancelAnimationFrame(hoverFrameRef.current)
        hoverFrameRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const app = appRef.current
    const host = hostRef.current
    if (!pixiReady || !app || !host) return

    const syncRendererSize = () => {
      resizeRendererToHost(app, host)
      const worldLayer = worldLayerRef.current
      const cam = cameraRef.current
      if (worldLayer) updateWorldTransform(app, worldLayer, cam.offsetX, cam.offsetY, cam.zoom)
      updateViewportCulling(
        app,
        nodeCullRecordsRef.current,
        connectorCullRecordsRef.current,
        cam.offsetX,
        cam.offsetY,
        cam.zoom,
      )
      setResizeTick((tick) => tick + 1)
      schedulePixiRender()
    }

    const resizeObserver = new ResizeObserver(syncRendererSize)
    resizeObserver.observe(host)
    window.addEventListener('resize', syncRendererSize)

    let mediaQuery: MediaQueryList | null = null
    let removeMediaQueryListener: (() => void) | null = null
    const watchDevicePixelRatio = () => {
      removeMediaQueryListener?.()
      const dpr = window.devicePixelRatio || 1
      mediaQuery = window.matchMedia(`(resolution: ${dpr}dppx)`)
      const onChange = () => {
        syncRendererSize()
        watchDevicePixelRatio()
      }
      mediaQuery.addEventListener('change', onChange)
      removeMediaQueryListener = () => mediaQuery?.removeEventListener('change', onChange)
    }
    watchDevicePixelRatio()
    syncRendererSize()

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', syncRendererSize)
      removeMediaQueryListener?.()
    }
  }, [pixiReady, schedulePixiRender])

  const requestRender = useCallback(() => {
    if (pendingTextureRenderRef.current != null) return
    pendingTextureRenderRef.current = window.setTimeout(() => {
      pendingTextureRenderRef.current = null
      setTextureRenderTick((tick) => tick + 1)
    }, TEXTURE_REBUILD_DELAY_MS)
  }, [])

  useEffect(() => {
    if (!treeData) return
    const spriteLoader = getSpriteLoader(treeVersion)
    void spriteLoader.init()
  }, [treeData, treeVersion])

  useEffect(() => {
    void loadItemIconIndex().then(setItemIconIndex)
  }, [])

  useEffect(() => {
    const app = appRef.current
    if (!pixiReady || !app?.stage || !treeData) return

    const token = ++renderTokenRef.current
    const render = () => {
      const spriteLoader = getSpriteLoader(treeVersion)
      if (token !== renderTokenRef.current || !app.stage) return

      clearStage(app.stage)
      const W = app.screen.width
      const H = app.screen.height
      const selectedAscendancyProjection = getSelectedAscendancyProjection(treeData, selectedClassId, selectedAscendancyId)
      const allocationContext = { treeData, selectedClassId, selectedAscendancyId }
      const implicitRoots = getImplicitRootIds(allocationContext)

      const screenLayer = new Container()
      const worldLayer = new Container()
      const backgroundLayer = new Container()
      const orbitLayer = new Container()
      const simplifiedConnectorLayer = new Container()
      const connectorLayer = new Container()
      const previewConnectorLayer = new Container()
      const nodeLayer = new Container()
      const jewelRadiusLayer = new Container()
      const overlayLayer = new Container()
      const jewelLayer = new Container()
      const previewNodeLayer = new Container()
      const interactionLayer = new Container()
      const hoverLayer = new Container()
      const nodeCullTargets = new Map<string, Array<{ visible: boolean }>>()
      const connectorCullRecords: ConnectorCullRecord[] = []
      const addNodeCullTarget = (id: string, target: { visible: boolean }) => {
        const targets = nodeCullTargets.get(id)
        if (targets) targets.push(target)
        else nodeCullTargets.set(id, [target])
      }
      worldLayerRef.current = worldLayer
      overlayLayerRef.current = overlayLayer
      simplifiedConnectorLayerRef.current = simplifiedConnectorLayer
      jewelRadiusLayerRef.current = jewelRadiusLayer
      previewConnectorLayerRef.current = previewConnectorLayer
      previewNodeLayerRef.current = previewNodeLayer
      interactionLayerRef.current = interactionLayer
      hoverLayerRef.current = hoverLayer
      const camera = cameraRef.current
      updateWorldTransform(app, worldLayer, camera.offsetX, camera.offsetY, camera.zoom)
      app.stage.addChild(screenLayer, worldLayer)
      worldLayer.addChild(
        backgroundLayer,
        orbitLayer,
        simplifiedConnectorLayer,
        connectorLayer,
        jewelRadiusLayer,
        previewConnectorLayer,
        nodeLayer,
        overlayLayer,
        jewelLayer,
        previewNodeLayer,
        interactionLayer,
        hoverLayer,
      )

      const starfield = new Graphics()
      const starSeed = 83791
      for (let i = 0; i < 120; i += 1) {
        let s = (starSeed + i * 2663) | 0
        s = ((s * 1103515245 + 12345) >>> 0)
        const sx = (s % 10000) / 10000 * W
        s = ((s * 1103515245 + 12345) >>> 0)
        const sy = (s % 10000) / 10000 * H
        s = ((s * 1103515245 + 12345) >>> 0)
        const alpha = 0.08 + (s % 40) / 400
        s = ((s * 1103515245 + 12345) >>> 0)
        const size = 0.4 + (s % 15) / 15
        starfield.rect(sx, sy, size, size).fill({ color: 0xffffff, alpha })
      }
      screenLayer.addChild(starfield)

      const clsData = selectedClassId ? treeData.constants.classes?.[selectedClassId] : undefined
      if (spriteLoader.isAvailable()) {
        const selectedAsc = clsData?.ascendancies?.find((asc) => matchesAscendancy(asc, selectedAscendancyId))
        const centerBg = selectedAsc?.background || clsData?.background
        if (clsData?.background && centerBg?.image) {
          const info = spriteLoader.getByName(centerBg.image)
          if (info) {
            const tex = requestSpriteTexture(info, requestRender)
            if (tex) {
              const sprite = new Sprite(tex)
              const backgroundSize = selectedAscendancyProjection?.backgroundSize ?? centerBg.width
              configureSprite(sprite, clsData.background.x, clsData.background.y, backgroundSize, backgroundSize, 0.92)
              backgroundLayer.addChild(sprite)
            }
          }
        }

        if (clsData?.background) {
          const activeInfo = spriteLoader.getByName('BGTreeActive')
          const activeTexture = activeInfo ? requestSpriteTexture(activeInfo, requestRender) : null
          if (activeTexture) {
            const startNode = clsData.startNodeId ? treeData.nodes[clsData.startNodeId] : undefined
            const sprite = new Sprite(activeTexture)
            const frameSize = selectedAscendancyProjection?.frameSize ?? 2000
            configureSprite(sprite, clsData.background.x, clsData.background.y, frameSize, frameSize, 0.8)
            if (startNode) {
              sprite.rotation = Math.PI / 2 + Math.atan2(startNode.y - clsData.background.y, startNode.x - clsData.background.x)
            }
            backgroundLayer.addChild(sprite)
          }

          const treeInfo = spriteLoader.getByName('BGTree')
          const treeTexture = treeInfo ? requestSpriteTexture(treeInfo, requestRender) : null
          if (treeTexture) {
            const sprite = new Sprite(treeTexture)
            const frameSize = selectedAscendancyProjection?.frameSize ?? 2000
            configureSprite(sprite, clsData.background.x, clsData.background.y, frameSize, frameSize, 0.9)
            backgroundLayer.addChild(sprite)
          }
        }

        for (const cls of Object.values(treeData.constants.classes || {})) {
          for (const asc of cls.ascendancies || []) {
            const bg = asc.background
            if (!bg?.image) continue
            const info = spriteLoader.getByName(bg.image)
            if (!info) continue
            const tex = requestSpriteTexture(info, requestRender)
            if (!tex) continue
            const sprite = new Sprite(tex)
            const isSelected = cls === clsData && matchesAscendancy(asc, selectedAscendancyId)
            configureSprite(sprite, bg.x, bg.y, bg.width, bg.height, isSelected ? 0.66 : 0.26)
            backgroundLayer.addChild(sprite)
          }
        }
      }

      const nodeScreenCache = new Map<string, [number, number]>()
      const nodeList: [string, TreeNode][] = []
      for (const [id, node] of Object.entries(treeData.nodes)) {
        if (node.type === 'OnlyImage') continue
        const [renderX, renderY] = getRenderTreePoint(node, selectedAscendancyProjection)
        nodeScreenCache.set(id, [renderX, renderY])
        nodeList.push([id, node])
      }

      for (const [id, node] of nodeList) {
        if (!ORBIT_SPRITE_NODE_TYPES.has(node.type)) continue
        const [sx, sy] = nodeScreenCache.get(id)!
        const isAllocated = isEffectivelyAllocated(id, allocatedNodes, implicitRoots)
        const isAvailable = !isAllocated && availableNodes.has(id)
        const r = NODE_RADIUS[node.type] ?? 9
        const segWidth = r * 5
        const segHeight = r * 1.5
        const sourceWidth = segWidth
        const tex = requestOrbitSegmentTexture(treeVersion, node.orbit, getOrbitTextureState(isAllocated, isAvailable, false), sourceWidth, requestRender)
        if (!tex) continue
        const sprite = new Sprite(tex)
        configureSprite(sprite, sx, sy, segWidth, segHeight)
        if (!isAllocated && !isAvailable) sprite.alpha = 0.82
        orbitLayer.addChild(sprite)
        addNodeCullTarget(id, sprite)
      }

      const simplifiedConnectorSegments: SimplifiedConnectorSegment[] = []
      if (treeData.connectors?.length) {
        for (const connector of treeData.connectors) {
          const node1 = treeData.nodes[connector.nodeId1]
          const node2 = treeData.nodes[connector.nodeId2]
          if (isExternalAscendancyConnector(node1, node2)) continue
          const activeConnector = isConnectorActiveForModes(connector.nodeId1, connector.nodeId2, allocatedNodes, implicitRoots, nodeWeaponSets)
          if (isPlannedConnector(connector.connectionArt) && !activeConnector) continue
          const state = activeConnector ? 'Active' : getConnectorState(false, false)
          if (!detailedConnectors) {
            if (!node1 || !node2) continue
            const connectorState = state === 'Active' ? 'active' : 'normal'
            const from = getRenderTreePoint(node1, selectedAscendancyProjection)
            const to = getRenderTreePoint(node2, selectedAscendancyProjection)
            simplifiedConnectorSegments.push({ from, to, state: connectorState })
            continue
          }
          const vert = connector.vert[state] || connector.vert.Normal
          if (!vert) continue
          const projectConnector = shouldProjectConnector(connector, selectedAscendancyProjection)
          const selectedAscendancyName = selectedAscendancyProjection?.ascendancyName
          const mixedProjectedConnector = projectConnector
            && node1
            && node2
            && !(node1.ascendancyName === selectedAscendancyName && node2.ascendancyName === selectedAscendancyName)
          let points: [number, number][]
          if (mixedProjectedConnector) {
            const from = getRenderTreePoint(node1, selectedAscendancyProjection)
            const to = getRenderTreePoint(node2, selectedAscendancyProjection)
            points = buildScreenLineQuad(from, to, 2)
          } else {
            const p1 = projectConnector ? projectPoint(vert[0], vert[1], selectedAscendancyProjection!) : [vert[0], vert[1]]
            const p2 = projectConnector ? projectPoint(vert[2], vert[3], selectedAscendancyProjection!) : [vert[2], vert[3]]
            const p3 = projectConnector ? projectPoint(vert[4], vert[5], selectedAscendancyProjection!) : [vert[4], vert[5]]
            const p4 = projectConnector ? projectPoint(vert[6], vert[7], selectedAscendancyProjection!) : [vert[6], vert[7]]
            points = [
              [p1[0], p1[1]],
              [p2[0], p2[1]],
              [p3[0], p3[1]],
              [p4[0], p4[1]],
            ]
          }

          if (!mixedProjectedConnector) {
            const texture = requestConnectorTexture(treeVersion, connector.connectionArt, connector.type, state, requestRender)
            if (!texture || token !== renderTokenRef.current) continue
            const connectorMode1 = getNodeAllocMode(connector.nodeId1, nodeWeaponSets)
            const connectorMode2 = getNodeAllocMode(connector.nodeId2, nodeWeaponSets)
            const connectorMode = connectorMode1 || connectorMode2
            const overlayMode = activeConnector ? connectorMode : 0
            const tint = overlayMode === 1 || overlayMode === 2 ? hexToNumber(WEAPON_SET_COLORS[overlayMode]) : undefined
            const mesh = makeConnectorMesh(texture, points, connector.texCoords, tint)
            mesh.alpha = connectorAlpha(connector.connectionArt, activeConnector, false)
            connectorLayer.addChild(mesh)
            connectorCullRecords.push({ ...getQuadBounds(points), target: mesh })
          }
        }
      }
      simplifiedConnectorSegmentsRef.current = simplifiedConnectorSegments

      const drawnAllocation = diagnoseAllocations ? { count: 0, nodeIds: [] as string[] } : undefined
      for (const [id, node] of nodeList) {
          const [sx, sy] = nodeScreenCache.get(id)!
          if (node.type === 'ClassStart') {
            const marker = new Graphics()
            const color = implicitRoots.has(id) ? CLASS_START_MARKER.active : CLASS_START_MARKER.inactive
            for (const [x, y, w, h] of CLASS_START_MARKER.rectangles) {
              marker.rect(sx + x, sy + y, w, h).fill(color)
            }
            nodeLayer.addChild(marker)
            addNodeCullTarget(id, marker)
            continue
          }
          // PoB grants Sinister sockets from Voices item modifiers at runtime;
          // they are intentionally absent from Spec.nodes. Treat only the
          // dynamically granted sockets as allocated for their own frame and
          // jewel overlay, without adding them to ordinary passive allocation.
          const isDynamicSinisterSocket = isSinisterJewelSocket(node) && dynamicSinisterSocketIds.has(id)
          const isAllocated = isEffectivelyAllocated(id, allocatedNodes, implicitRoots) || isDynamicSinisterSocket
          if (drawnAllocation && isAllocated && allocatedNodes.has(id)) {
            drawnAllocation.count += 1
            if (drawnAllocation.nodeIds.length < 8) drawnAllocation.nodeIds.push(id)
          }
          const isAvailable = !isAllocated && availableNodes.has(id)
          const allocMode = getNodeAllocMode(id, nodeWeaponSets)
          const weaponSetColor = allocMode === 1 || allocMode === 2 ? WEAPON_SET_COLORS[allocMode] : undefined
          const r = NODE_RADIUS[node.type] ?? 6
          const sr = r
          const useNodeDetails = true

          if (spriteLoader.isAvailable()) {
            if (useNodeDetails && ['Notable', 'Keystone'].includes(node.type)) {
              const ringUrl = `/assets/ui/${node.type === 'Keystone' ? 'small_ring.png' : 'ring.png'}`
              const tex = requestPixiTexture(ringUrl, requestRender)
              if (tex) {
                const ring = new Sprite(tex)
                const size = r * 3.5
                configureSprite(ring, sx, sy, size, size)
                nodeLayer.addChild(ring)
                addNodeCullTarget(id, ring)
              }
            }

            if (useNodeDetails && node.activeEffectImage && isAllocated) {
              const effInfo = spriteLoader.getByIconPath(node.activeEffectImage)
              if (effInfo) {
                const tex = requestSpriteTexture(effInfo, requestRender)
                if (tex) {
                  const [effW, effH] = assetHalfSize(node.targetSize?.effect, r * 1.4, r * 1.4)
                  const eff = new Sprite(tex)
                  configureSprite(eff, sx, sy, effW * 2, effH * 2, isAllocated ? 1 : 0.15)
                  nodeLayer.addChild(eff)
                  addNodeCullTarget(id, eff)
                }
              }
            }

            let drewSprite = false
            const displayNode = getPassiveNodeDisplay(node, nodeAttributeSelections[id], clsData?.name)
            if (displayNode.icon) {
              const iconInfo = spriteLoader.getByIconPath(displayNode.icon)
              if (iconInfo) {
                const tex = requestSpriteTexture(iconInfo, requestRender)
                if (tex) {
                  const [iconW, iconH] = assetHalfSize(node.targetSize, r, r)
                  const icon = new Sprite(tex)
                  configureSprite(icon, sx, sy, iconW * 2, iconH * 2, !isAllocated ? 0.68 : 1)
                  nodeLayer.addChild(icon)
                  addNodeCullTarget(id, icon)
                  drewSprite = true
                }
              }
            }

            if ((node.type === 'JewelSocket' || node.isJewelSocket) && !node.nodeOverlay) {
              const jewelFrame = jewelSocketFrameName(isAllocated, isAvailable)
              const tex = requestPixiTexture(`/assets/dds/${treeVersion}/backgrounds/${jewelFrame}.webp`, requestRender)
              if (tex) {
                const [frameW, frameH] = assetHalfSize(node.targetSize?.overlay, r * 1.2, r * 1.2)
                const frame = new Sprite(tex)
                configureSprite(frame, sx, sy, frameW * 2, frameH * 2)
                nodeLayer.addChild(frame)
                addNodeCullTarget(id, frame)
                drewSprite = true
              }
            }

            const overlay = node.nodeOverlay || treeData.nodeOverlay?.[node.type]
            const stateKey = isAllocated ? 'alloc' : (isAvailable ? 'path' : 'unalloc')
            const frameName = overlay?.[stateKey]
            if (useNodeDetails && frameName) {
              const frameInfo = spriteLoader.getByName(frameName)
              if (frameInfo) {
                const tex = requestSpriteTexture(frameInfo, requestRender)
                if (tex) {
                  const [frameW, frameH] = assetHalfSize(node.targetSize?.overlay, r * 1.2, r * 1.2)
                  const frame = new Sprite(tex)
                  configureSprite(frame, sx, sy, frameW * 2, frameH * 2, !isAllocated && node.type === 'AscendClassStart' ? 0.68 : 1)
                  nodeLayer.addChild(frame)
                  addNodeCullTarget(id, frame)
                  drewSprite = true
                }
              }
            }

            if (!drewSprite) {
              const fallback = new Graphics()
              fallback.circle(sx, sy, sr).fill({ color: hexToNumber(isAllocated ? (weaponSetColor ?? '#BDBDBD') : NODE_COLOR[node.type] ?? '#888') })
              fallback.circle(sx, sy, sr).stroke({ color: 0xffffff, alpha: 0.12, width: 0.8 })
              nodeLayer.addChild(fallback)
              addNodeCullTarget(id, fallback)
            }
          }

        }

      const drawnJewels = new Set<string>()
      for (const [id, jewel] of Object.entries(passiveJewels)) {
        const node = treeData.nodes[id]
        const point = nodeScreenCache.get(id)
        const dynamicSocketAllocated = Boolean(node && isSinisterJewelSocket(node) && dynamicSinisterSocketIds.has(id))
        if (!node || !point || (!isEffectivelyAllocated(id, allocatedNodes, implicitRoots) && !dynamicSocketAllocated)) continue
        drawnJewels.add(id)
        const radius = (NODE_RADIUS[node.type] ?? 9) * 0.92
        const itemIconUrl = resolveItemIconName(jewel.rarity === 'UNIQUE' ? jewel.name : jewel.baseType, itemIconIndex)
          || resolveItemIconName(jewel.baseType, itemIconIndex)
        const itemTexture = itemIconUrl ? requestPixiTexture(itemIconUrl, requestRender) : null
        if (itemTexture) {
          const [width, height] = assetHalfSize(node.targetSize?.overlay, radius, radius)
          const sprite = new Sprite(itemTexture)
          configureSprite(sprite, point[0], point[1], width * 2, height * 2)
          jewelLayer.addChild(sprite)
          addNodeCullTarget(id, sprite)
          continue
        }
        const spriteInfo = spriteLoader.getByName(jewelSpriteName(jewel))
        const spriteTexture = spriteInfo ? requestSpriteTexture(spriteInfo, requestRender) : null
        if (spriteTexture) {
          const [width, height] = assetHalfSize(node.targetSize?.overlay, radius, radius)
          const sprite = new Sprite(spriteTexture)
          configureSprite(sprite, point[0], point[1], width * 2, height * 2)
          jewelLayer.addChild(sprite)
          addNodeCullTarget(id, sprite)
          continue
        }
        const gem = new Graphics()
        gem
          .circle(point[0], point[1], radius)
          .fill({ color: jewelColor(jewel), alpha: 0.96 })
        gem
          .circle(point[0], point[1], radius + 2)
          .stroke({ color: 0xECEEF2, width: 1.5, alpha: 0.95 })
        gem
          .circle(point[0] - radius * 0.25, point[1] - radius * 0.3, Math.max(1.5, radius * 0.22))
          .fill({ color: 0xFFFFFF, alpha: 0.8 })
        jewelLayer.addChild(gem)
        addNodeCullTarget(id, gem)
      }
      const nodeRenderCache = new Map<string, NodeHit>()
      const nodeHitGrid = new Map<string, NodeHit[]>()
      for (const [id, node] of nodeList) {
        const [x, y] = nodeScreenCache.get(id)!
        const hit = { id, x, y, radius: NODE_RADIUS[node.type] ?? 6 }
        nodeRenderCache.set(id, hit)
        const key = hitGridKey(x, y)
        const bucket = nodeHitGrid.get(key)
        if (bucket) bucket.push(hit)
        else nodeHitGrid.set(key, [hit])
      }
      nodeRenderCacheRef.current = nodeRenderCache
      nodeHitGridRef.current = nodeHitGrid
      const nodeCullRecords: NodeCullRecord[] = []
      for (const [id, targets] of nodeCullTargets) {
        const point = nodeScreenCache.get(id)
        if (point) nodeCullRecords.push({ x: point[0], y: point[1], targets })
      }
      nodeCullRecordsRef.current = nodeCullRecords
      connectorCullRecordsRef.current = connectorCullRecords
      updateViewportCulling(app, nodeCullRecords, connectorCullRecords, camera.offsetX, camera.offsetY, camera.zoom)
      const connectorsByNode = new Map<string, TreeConnectorQuad[]>()
      for (const connector of treeData.connectors ?? []) {
        for (const id of [connector.nodeId1, connector.nodeId2]) {
          const list = connectorsByNode.get(id)
          if (list) list.push(connector)
          else connectorsByNode.set(id, [connector])
        }
      }
      connectorsByNodeRef.current = connectorsByNode
      setNodeRenderRevision((revision) => revision + 1)
      schedulePixiRender()
      onTreeDrawn?.(drawnJewels, selectedAscendancyProjection?.ascendancyName ?? null, drawnAllocation)
    }

    const spriteLoader = getSpriteLoader(treeVersion)
    void spriteLoader.init().then(() => {
      if (token === renderTokenRef.current) render()
    })
  }, [pixiReady, detailedConnectors, textureRenderTick, resizeTick, treeData, treeVersion, nodeWeaponSets, nodeAttributeSelections, passiveJewels, itemIconIndex, selectedClassId, selectedAscendancyId, allocatedNodes, availableNodes, dynamicSinisterSocketIds, requestRender, schedulePixiRender, diagnoseAllocations, onTreeDrawn])

  useEffect(() => {
    if (!pixiReady || detailedConnectors) return
    const layer = simplifiedConnectorLayerRef.current
    if (!layer) return

    layer.removeChildren().forEach((child) => child.destroy({ children: true }))
    const segments = simplifiedConnectorSegmentsRef.current
    if (!segments.length) {
      schedulePixiRender()
      return
    }

    const normalLayer = new Container()
    const activeLayer = new Container()
    layer.addChild(normalLayer, activeLayer)
    const batches: Record<'active' | 'normal', ConnectorQuadBatch> = {
      active: { positions: [], indices: [], quadCount: 0 },
      normal: { positions: [], indices: [], quadCount: 0 },
    }
    const flush = (state: 'active' | 'normal') => {
      const mesh = makeConnectorQuadBatchMesh(
        batches[state],
        state === 'active' ? ALLOCATED_PATH_COLOR : NORMAL_CONNECTOR_COLOR,
        state === 'active' ? 0.96 : 0.3,
      )
      if (mesh) (state === 'active' ? activeLayer : normalLayer).addChild(mesh)
      batches[state] = { positions: [], indices: [], quadCount: 0 }
    }

    for (const segment of segments) {
      const lineWidth = segment.state === 'active'
        ? ALLOCATED_SIMPLIFIED_CONNECTOR_SCREEN_WIDTH
        : NORMAL_SIMPLIFIED_CONNECTOR_SCREEN_WIDTH
      appendConnectorQuad(
        batches[segment.state],
        buildScreenLineQuad(segment.from, segment.to, lineWidth / zoom / 2),
      )
      if (batches[segment.state].quadCount >= SIMPLIFIED_CONNECTOR_BATCH_QUADS) {
        flush(segment.state)
      }
    }
    flush('normal')
    flush('active')
    schedulePixiRender()
  }, [pixiReady, detailedConnectors, nodeRenderRevision, zoom, schedulePixiRender])

  useEffect(() => {
    const layer = overlayLayerRef.current
    if (!pixiReady || !layer || !treeData) return

    layer.removeChildren().forEach((child) => child.destroy({ children: true }))
    const nodeCache = nodeRenderCacheRef.current
    if (!nodeCache) {
      schedulePixiRender()
      return
    }

    const implicitRoots = getImplicitRootIds({ treeData, selectedClassId, selectedAscendancyId })
    const overlayGraphics = new Graphics()
    let drewOverlay = false

    for (const [id, node] of Object.entries(treeData.nodes)) {
      const hit = nodeCache.get(id)
      if (!hit) continue

      const dynamicSocketAllocated = isSinisterJewelSocket(node) && dynamicSinisterSocketIds.has(id)
      const isAllocated = isEffectivelyAllocated(id, allocatedNodes, implicitRoots) || dynamicSocketAllocated
      const isAvailable = !isAllocated && availableNodes.has(id)
      const allocMode = getNodeAllocMode(id, nodeWeaponSets)
      const weaponSetColor = allocMode === 1 || allocMode === 2 ? WEAPON_SET_COLORS[allocMode] : undefined

      if (isAllocated) {
        overlayGraphics
          .circle(hit.x, hit.y, hit.radius + 2 / zoom)
          .stroke({ color: weaponSetColor ? hexToNumber(weaponSetColor) : ALLOCATED_PATH_COLOR, width: 2.4 / zoom, alpha: 0.98 })
          .circle(hit.x, hit.y, hit.radius + 5 / zoom)
          .stroke({ color: weaponSetColor ? hexToNumber(weaponSetColor) : ALLOCATED_PATH_COLOR, width: 1 / zoom, alpha: 0.34 })
        drewOverlay = true
      }
      if (isAvailable) {
        overlayGraphics
          .circle(hit.x, hit.y, hit.radius + 1)
          .stroke({ color: 0x3AAE72, width: 2.5, alpha: 0.62 })
        drewOverlay = true
      }
      if ((node.isJewelSocket || node.type === 'JewelSocket' || node.type === 'Socket') && isAllocated && !passiveJewels[id]) {
        overlayGraphics
          .circle(hit.x, hit.y, hit.radius + 4 / zoom)
          .stroke({ color: 0xF59E0B, width: 2 / zoom, alpha: 0.95 })
        drewOverlay = true
      }
    }

    if (drewOverlay) layer.addChild(overlayGraphics)
    else overlayGraphics.destroy()
    schedulePixiRender()
  }, [
    pixiReady,
    treeData,
    selectedClassId,
    selectedAscendancyId,
    allocatedNodes,
    availableNodes,
    nodeWeaponSets,
    passiveJewels,
    dynamicSinisterSocketIds,
    nodeRenderRevision,
    zoom,
    schedulePixiRender,
  ])

  useEffect(() => {
    const layer = jewelRadiusLayerRef.current
    if (!layer) return
    layer.removeChildren().forEach((child) => child.destroy({ children: true }))
    schedulePixiRender()
    if (!pixiReady || !treeData || !jewelRadiusSnapshot?.success) return

    const projection = getSelectedAscendancyProjection(treeData, selectedClassId, selectedAscendancyId)
    const multiplier = jewelRadiusSnapshot.multiplier || JEWEL_RADIUS_MULTIPLIER_FALLBACK
    const radiusLayer = new Container()
    const radiusGraphics = new Graphics()
    const roots = getImplicitRootIds({ treeData, selectedClassId, selectedAscendancyId })

    for (const effect of jewelRadiusSnapshot.effects) {
      const socket = treeData.nodes[effect.socketNodeId]
      if (!isJewelRadiusSocket(socket)) continue
      if (!isEffectivelyAllocated(effect.socketNodeId, allocatedNodes, roots)) continue

      const centers = effect.centerNodeIds.length > 0 ? effect.centerNodeIds : [effect.socketNodeId]
      const drawnCenters = new Set<string>()
      for (const centerNodeId of centers) {
        if (drawnCenters.has(centerNodeId)) continue
        drawnCenters.add(centerNodeId)
        const centerNode = treeData.nodes[centerNodeId]
        if (!centerNode) continue
        const [x, y] = getRenderTreePoint(centerNode, projection)
        drawJewelRadiusEffect(radiusLayer, radiusGraphics, x, y, effect, multiplier, treeVersion, requestRender)
      }
    }

    let bounds: { inner: number; outer: number } | undefined
    if (jewelRadiusPreview) {
      const previewNode = treeData.nodes[jewelRadiusPreview.nodeId]
      const definition = jewelRadiusSnapshot.definitions.find((item) => item.index === jewelRadiusPreview.radiusIndex)
      if (previewNode && definition && isJewelRadiusSocket(previewNode)) {
        const [x, y] = getRenderTreePoint(previewNode, projection)
        bounds = drawRadiusDefinition(radiusLayer, radiusGraphics, x, y, definition, multiplier, requestRender)
      }
    }

    layer.addChild(radiusLayer)
    layer.addChild(radiusGraphics)
    schedulePixiRender()
    if (jewelRadiusPreview && bounds) onRadiusPreviewDrawn?.(jewelRadiusPreview, bounds)
  }, [
    pixiReady,
    treeData,
    selectedClassId,
    selectedAscendancyId,
    allocatedNodes,
    dynamicSinisterSocketIds,
    jewelRadiusPreview,
    jewelRadiusSnapshot,
    nodeRenderRevision,
    requestRender,
    schedulePixiRender,
    onRadiusPreviewDrawn,
  ])

  useEffect(() => {
    const connectorLayer = previewConnectorLayerRef.current
    const nodeLayer = previewNodeLayerRef.current
    if (!pixiReady || !connectorLayer || !nodeLayer) return

    connectorLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
    nodeLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
    schedulePixiRender()
    if (!treeData || !treeEditMode || !previewNodeId) return

    if (previewCacheScopeRef.current !== previewCacheScope) {
      previewPathCacheRef.current.clear()
      previewCacheScopeRef.current = previewCacheScope
    }

    const cacheKey = `${weaponSetMode}:${previewNodeId}`
    let previewPath = previewPathCacheRef.current.get(cacheKey)
    if (!previewPath) {
      const context = { treeData, selectedClassId, selectedAscendancyId }
      previewPath = getPreviewPath(context, allocatedNodes, nodeWeaponSets, previewNodeId, weaponSetMode as AllocMode)
      previewPathCacheRef.current.set(cacheKey, previewPath)
      if (previewPathCacheRef.current.size > PREVIEW_CACHE_LIMIT) {
        const oldestKey = previewPathCacheRef.current.keys().next().value
        if (oldestKey) previewPathCacheRef.current.delete(oldestKey)
      }
    }
    if (previewPath.size === 0) return

    const nodeCache = nodeRenderCacheRef.current
    const connectorsByNode = connectorsByNodeRef.current
    if (!nodeCache || !connectorsByNode) return

    const roots = getImplicitRootIds({ treeData, selectedClassId, selectedAscendancyId })
    const previewColor = weaponSetMode === 1 || weaponSetMode === 2
      ? hexToNumber(WEAPON_SET_COLORS[weaponSetMode])
      : 0x8896AA
    const previewLines = new Graphics()
    const drawnConnectors = new Set<TreeConnectorQuad>()

    for (const id of previewPath) {
      for (const connector of connectorsByNode.get(id) ?? []) {
        if (drawnConnectors.has(connector)) continue
        drawnConnectors.add(connector)
        const node1 = treeData.nodes[connector.nodeId1]
        const node2 = treeData.nodes[connector.nodeId2]
        if (isExternalAscendancyConnector(node1, node2)) continue
        const node1InPath = previewPath.has(connector.nodeId1)
        const node2InPath = previewPath.has(connector.nodeId2)
        const node1Active = isEffectivelyAllocated(connector.nodeId1, allocatedNodes, roots)
        const node2Active = isEffectivelyAllocated(connector.nodeId2, allocatedNodes, roots)
        if (!((node1InPath && (node2InPath || node2Active)) || (node2InPath && (node1InPath || node1Active)))) continue
        const from = nodeCache.get(connector.nodeId1)
        const to = nodeCache.get(connector.nodeId2)
        if (!from || !to) continue
        previewLines.moveTo(from.x, from.y).lineTo(to.x, to.y)
      }
    }
    previewLines.stroke({ color: previewColor, width: 5, alpha: 0.9 })
    connectorLayer.addChild(previewLines)

    const previewNodes = new Graphics()
    for (const id of previewPath) {
      const hit = nodeCache.get(id)
      if (!hit) continue
      previewNodes
        .circle(hit.x, hit.y, hit.radius + 5)
        .fill({ color: previewColor, alpha: 0.18 })
        .stroke({ color: previewColor, width: 2.5, alpha: 0.98 })
    }
    nodeLayer.addChild(previewNodes)
    schedulePixiRender()
  }, [
    pixiReady,
    treeData,
    treeEditMode,
    previewNodeId,
    previewCacheScope,
    weaponSetMode,
    selectedClassId,
    selectedAscendancyId,
    allocatedNodes,
    nodeWeaponSets,
    nodeRenderRevision,
    schedulePixiRender,
  ])

  useEffect(() => {
    const interactionLayer = interactionLayerRef.current
    if (!pixiReady || !interactionLayer) return

    interactionLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
    schedulePixiRender()
    const cache = nodeRenderCacheRef.current
    if (!cache) return

    const highlights = new Graphics()
    const searchRadius = 10 / zoom
    const searchStrokeWidth = 2.5 / zoom
    for (const id of searchMatchIds) {
      if (id === selectedNodeId) continue
      const hit = cache.get(id)
      if (!hit) continue
      highlights
        .circle(hit.x, hit.y, hit.radius + searchRadius)
        .fill({ color: 0x8896AA, alpha: 0.18 })
        .stroke({ color: 0xA4B0C2, width: searchStrokeWidth, alpha: 0.98 })
    }

    if (selectedNodeId) {
      const hit = cache.get(selectedNodeId)
      if (hit) {
        highlights
          .circle(hit.x, hit.y, hit.radius + 13 / zoom)
          .fill({ color: 0xE6E8EC, alpha: 0.16 })
          .stroke({ color: 0xE6E8EC, width: 3 / zoom, alpha: 1 })
      }
    }
    interactionLayer.addChild(highlights)
    schedulePixiRender()
  }, [pixiReady, searchMatchIds, selectedNodeId, nodeRenderRevision, zoom, schedulePixiRender])

  useEffect(() => {
    const hoverLayer = hoverLayerRef.current
    if (!pixiReady || !hoverLayer) return
    hoverLayer.removeChildren().forEach((child) => child.destroy({ children: true }))
    schedulePixiRender()
    if (!hoveredNodeId) return
    const hit = nodeRenderCacheRef.current?.get(hoveredNodeId)
    if (!hit) return
    const hover = new Graphics()
    hover
      .circle(hit.x, hit.y, hit.radius * HOVER_RADIUS_MULTIPLIER)
      .stroke({ color: 0xffffff, width: 1.6, alpha: 0.95 })
    hoverLayer.addChild(hover)
    schedulePixiRender()
  }, [pixiReady, hoveredNodeId, schedulePixiRender])

  useEffect(() => {
    const app = appRef.current
    const worldLayer = worldLayerRef.current
    if (!pixiReady || !app || !worldLayer) return
    updateWorldTransform(app, worldLayer, offsetX, offsetY, zoom)
    updateViewportCulling(
      app,
      nodeCullRecordsRef.current,
      connectorCullRecordsRef.current,
      offsetX,
      offsetY,
      zoom,
    )
    schedulePixiRender()
  }, [pixiReady, offsetX, offsetY, zoom, schedulePixiRender])

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault()
    const pending = pendingWheelZoomRef.current
    const step = e.deltaY < 0 ? 1 : -1
    if (pending) {
      pending.clientX = e.clientX
      pending.clientY = e.clientY
      pending.steps += step
    } else {
      pendingWheelZoomRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        steps: step,
      }
    }
    if (pendingWheelFrameRef.current != null) return

    pendingWheelFrameRef.current = window.requestAnimationFrame(() => {
      pendingWheelFrameRef.current = null
      const wheel = pendingWheelZoomRef.current
      pendingWheelZoomRef.current = null
      const rect = hostRef.current?.getBoundingClientRect()
      if (!wheel || !rect || wheel.steps === 0) return

      const factor = wheel.steps > 0
        ? 1.15 ** wheel.steps
        : 0.87 ** -wheel.steps
      zoomAt(wheel.clientX - rect.left, wheel.clientY - rect.top, factor, rect.width, rect.height)
    })
  }, [zoomAt])

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return
    isDragging.current = true
    lastPos.current = { x: e.clientX, y: e.clientY }
  }, [])

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const rect = hostRef.current?.getBoundingClientRect()
    if (!rect) return
    if (isDragging.current) {
      const dx = e.clientX - lastPos.current.x
      const dy = e.clientY - lastPos.current.y
      panBy(dx / zoom, dy / zoom)
      lastPos.current = { x: e.clientX, y: e.clientY }
      return
    }
    if (!treeData) return

    pendingHoverPointerRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      screenX: e.clientX,
      screenY: e.clientY,
      width: rect.width,
      height: rect.height,
    }
    if (hoverFrameRef.current != null) return

    hoverFrameRef.current = window.requestAnimationFrame(() => {
      hoverFrameRef.current = null
      const pointer = pendingHoverPointerRef.current
      const hitGrid = nodeHitGridRef.current
      if (!pointer || !hitGrid) return

      const [tx, ty] = screenToTree(pointer.x, pointer.y, { offsetX, offsetY, zoom }, pointer.width, pointer.height)
      const closest = findClosestNodeInGrid(hitGrid, tx, ty, 30 / zoom)?.id ?? null
      if (closest !== hoveredNodeIdRef.current) {
        hoveredNodeIdRef.current = closest
        setHoveredNode(closest)
      }
      if (closest) setMousePos(pointer.screenX, pointer.screenY)
    })
  }, [panBy, offsetX, offsetY, zoom, treeData, setHoveredNode, setMousePos])

  const handleMouseUp = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return
    if (isDragging.current) {
      const moved = Math.abs(e.clientX - lastPos.current.x) > 3 || Math.abs(e.clientY - lastPos.current.y) > 3
      isDragging.current = false
      if (moved) return
    }
    if (hoveredNodeId && (treeEditMode || treeData?.nodes[hoveredNodeId]?.isJewelSocket || treeData?.nodes[hoveredNodeId]?.type === 'JewelSocket' || treeData?.nodes[hoveredNodeId]?.type === 'Socket')) {
      const targetNode = treeData?.nodes[hoveredNodeId]
      const state = getCanvasState()
      const isJewelSocket = Boolean(targetNode && (targetNode.isJewelSocket || targetNode.type === 'JewelSocket' || targetNode.type === 'Socket'))
      if (isJewelSocket) {
        // Jewel assignment is intentionally separate from passive allocation.
        // Clicking a socket only selects it for the binding panel.
      } else if (targetNode && !state.allocatedNodes.has(hoveredNodeId) && treeData) {
        const path = getEffectiveAllocationPath(
          { treeData, selectedClassId, selectedAscendancyId },
          state.allocatedNodes,
          state.nodeWeaponSets,
          hoveredNodeId,
          state.weaponSetMode,
        )
        const hasAttributeNode = path?.nodes.some((id) => !state.allocatedNodes.has(id) && treeData.nodes[id]?.isAttribute)
        if (hasAttributeNode) {
          setAttributeAllocationMenu({ nodeId: hoveredNodeId, left: e.clientX, top: e.clientY })
        } else {
          toggleNode(hoveredNodeId)
        }
      } else {
        toggleNode(hoveredNodeId)
      }
    }
    setSelectedNode(hoveredNodeId)
  }, [getCanvasState, hoveredNodeId, selectedAscendancyId, selectedClassId, setSelectedNode, toggleNode, treeData, treeEditMode])

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    isDragging.current = false
    if (!treeEditMode || !hoveredNodeId) return
    cycleAttributeNode(hoveredNodeId)
  }, [cycleAttributeNode, hoveredNodeId, treeEditMode])

  const handleMouseLeave = useCallback(() => {
    isDragging.current = false
    pendingHoverPointerRef.current = null
    if (hoverFrameRef.current != null) {
      window.cancelAnimationFrame(hoverFrameRef.current)
      hoverFrameRef.current = null
    }
    setHoveredNode(null)
  }, [setHoveredNode])

  const chooseAttributeForAllocation = useCallback((selection: AttributeSelection) => {
    if (!attributeAllocationMenu) return
    allocateNodeWithAttribute(attributeAllocationMenu.nodeId, selection)
    setAttributeAllocationMenu(null)
  }, [allocateNodeWithAttribute, attributeAllocationMenu])

  const handleSearchMarkerClick = useCallback((event: MouseEvent, id: string) => {
    if (treeEditMode && treeData) {
      const state = getCanvasState()
      const targetNode = treeData.nodes[id]
      const isJewelSocket = Boolean(targetNode && (targetNode.isJewelSocket || targetNode.type === 'JewelSocket' || targetNode.type === 'Socket'))
      if (isJewelSocket) {
        // Selection is enough; jewel binding is handled by the detail panel.
      } else if (targetNode && !state.allocatedNodes.has(id)) {
        const path = getEffectiveAllocationPath(
          { treeData, selectedClassId, selectedAscendancyId },
          state.allocatedNodes,
          state.nodeWeaponSets,
          id,
          state.weaponSetMode,
        )
        if (path?.nodes.some((nodeId) => !state.allocatedNodes.has(nodeId) && treeData.nodes[nodeId]?.isAttribute)) {
          setAttributeAllocationMenu({ nodeId: id, left: event.clientX, top: event.clientY })
        } else {
          toggleNode(id)
        }
      } else {
        toggleNode(id)
      }
    }
    setSelectedNode(id)
  }, [getCanvasState, selectedAscendancyId, selectedClassId, setSelectedNode, toggleNode, treeData, treeEditMode])

  const searchProjection = treeData
    ? getSelectedAscendancyProjection(treeData, selectedClassId, selectedAscendancyId)
    : null
  const hostBounds = hostRef.current?.getBoundingClientRect()
  const searchViewportWidth = hostBounds?.width ?? (typeof window !== 'undefined' ? window.innerWidth : 0)
  const searchViewportHeight = hostBounds?.height ?? (typeof window !== 'undefined' ? window.innerHeight : 0)
  const searchMarkers = treeData && typeof window !== 'undefined'
    ? searchMatchIds.flatMap((id) => {
      const node = treeData.nodes[id]
      if (!node || node.type === 'OnlyImage') return []
      const [x, y] = getRenderTreePoint(node, searchProjection)
      return [{
        id,
        left: (x + offsetX) * zoom + searchViewportWidth / 2,
        top: (y + offsetY) * zoom + searchViewportHeight / 2,
        selected: id === selectedNodeId,
      }]
    })
    : []

  return (
    <>
      <div
        ref={hostRef}
        className="absolute inset-0 cursor-grab active:cursor-grabbing"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onContextMenu={handleContextMenu}
        onMouseLeave={handleMouseLeave}
      />
      <div className="pointer-events-none absolute inset-0 z-10">
        {searchMarkers.map((marker) => {
          const size = marker.selected ? 34 : 24
          return (
            <div
              key={marker.id}
              className={marker.selected
                ? 'pointer-events-auto absolute cursor-pointer rounded-full border-[3px] border-[#e9e9e9] bg-[#e9e9e9]/15 shadow-[0_0_16px_rgba(233,233,233,0.55)]'
                : 'pointer-events-auto absolute cursor-pointer rounded-full border-2 border-[#989898] bg-[#989898]/15 shadow-[0_0_10px_rgba(152,152,152,0.5)]'}
              style={{
                width: size,
                height: size,
                left: marker.left - size / 2,
                top: marker.top - size / 2,
              }}
              onClick={(event) => handleSearchMarkerClick(event, marker.id)}
            />
          )
        })}
      </div>
      {attributeAllocationMenu && (
        <div
          className="pointer-events-auto fixed z-50 min-w-40 rounded-md border border-[#1f1f1f] bg-[#060606]/[.98] p-1.5 text-sm text-[#e7e7e7] shadow-2xl"
          style={{ left: Math.min(attributeAllocationMenu.left + 10, window.innerWidth - 180), top: Math.min(attributeAllocationMenu.top + 10, window.innerHeight - 150) }}
          role="menu"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <div className="px-2 pb-1 text-[11px] uppercase tracking-wide text-[#939393]">{uiText(lang, 'Choose attribute', '选择属性', '選擇屬性', '속성 선택')}</div>
          {([
            [1, `${uiText(lang, 'Strength', '力量', '力量', '힘')} +5`],
            [2, `${uiText(lang, 'Dexterity', '敏捷', '敏捷', '민첩')} +5`],
            [3, `${uiText(lang, 'Intelligence', '智慧', '智慧', '지능')} +5`],
          ] as Array<[AttributeSelection, string]>).map(([selection, label]) => (
            <button
              key={selection}
              type="button"
              className="block w-full rounded px-2 py-1.5 text-left hover:bg-[#989898]/15"
              onClick={() => chooseAttributeForAllocation(selection)}
            >
              {label}
            </button>
          ))}
          <button type="button" className="mt-1 block w-full rounded border-t border-[#181818] px-2 py-1.5 text-left text-[#939393] hover:bg-[#989898]/10" onClick={() => setAttributeAllocationMenu(null)}>{uiText(lang, 'Cancel', '取消', '取消', '취소')}</button>
        </div>
      )}
    </>
  )
}
