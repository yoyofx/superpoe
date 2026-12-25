import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import koffi from 'koffi'
import type { GameRadarDiagnostics, RadarLogData } from './gameRadarDiagnostics.js'
import { gameRadarRouteLimit, type GameRadarRouteMode, type GameRadarTarget } from '../src/types/gameRadar.js'
import type { GameRadarIconKind, GameRadarIconLayers } from '../src/types/gameRadarIcons.js'
import { classifyRadarMechanic, monsterRadarIcons } from './gameRadarEntities.js'
import { buildRadarOutline, type RadarOutline } from './gameRadarOutline.js'
import { canWalkLine, findRadarPath, type GridPoint, type WalkGrid } from './gameRadarPath.js'
import {
  getDynamicLandmarkRules, getLandmarkRules, getLandmarkRuleRevision, getTerrainMechanicRule, indexLandmarkFootprints,
  matchLandmarkEntrances, normalizeLandmarkEntityPath, normalizeLandmarkTerrainPath,
  type DynamicLandmarkRules, type LandmarkDetails, type LandmarkEntrance, type LandmarkFootprint, type LandmarkPosition, type LandmarkRule, type TerrainLandmark,
} from './gameRadarLandmarks.js'

// Verified PoE2 layout. Sources: GameHelper2 0e20ddc (GameOffsets) and live client checks.
const layout = {
  currentStateEnd: 0x18,
  inGameState: 0x90,
  area: 0x290,
  mapManager: 0x308,
  mapParent: 0x808,
  worldMapParent: 0x7c8,
  areaCodeRow: 0xa8,
  instanceHash: 0x120,
  player: 0x610,
  awakeEntities: 0x750,
  sleepingEntities: 0x760,
  terrain: 0x940,
  tileStride: 0x38,
  walkability: 0xd0,
  walkabilityStride: 0x130,
  renderPosition: 0x138,
  // GameHelper2 v3.0.6 component layouts.
  minimapIconRow: 0x20,
  chestOpened: 0x168,
  chestData: 0x160,
  strongboxData: 0x50,
  currentHealth: 0x1e0,
  monsterRarity: 0x144, // ObjectMagicProperties details at 0xB0, rarity at details + 0x94
  shrineUsed: 0x24,
  targetable: 0x69,
  mapFlags: 0x168,
  mapShift: 0x350,
  mapZoom: 0x394,
  legacyMapZoom: 0x390,
}
const entityNode = {
  left: 0,
  parent: 0x08,
  right: 0x10,
  isNil: 0x19,
  id: 0x20,
  entity: 0x28,
  size: 0x30,
}
const checkpointPath = /^Metadata\/MiscellaneousObjects\/(?:Checkpoints\/)?Checkpoint/i
const arenaDoorPath = /\/(?:BossForceFieldDoor|BossArenaDoor)(?:_[^/]*)?$/i
const transitionObjectPath = /^Metadata\/(?:MiscellaneousObjects|Terrain)\//i
const suppliesChestPath = 'metadata/chests/conquerors/supplieschestcampaign'
const landmarkRefreshMs = 1000
const iconRefreshMs = 250
const reachedDistance = 50
const maxEntityNodes = 8192
const visibleFlag = 0x800
const tileToGrid = 23
const tileToWorld = 250
const terrainApproachRadius = 8 * tileToGrid
const worldToGrid = tileToGrid / tileToWorld
const terrainHeightScale = -7.8125
const mapInclination = 38.7 * Math.PI / 180
const baseResolution = { width: 2560, height: 1600 }
const largeMapScaleBaseline = 0.187812
const miniMapScaleBaseline = 0.748
const largeMapXBias = 0.6
const largeMapYBias = 0.3
const miniMapXBias = -5
const uiElement = {
  self: 0x08,
  children: 0x10,
  parent: 0xb8,
  relativePosition: 0x100,
  positionModifier: 0x108,
  localScaleMultiplier: 0x118,
  flags: 0x168,
  scaleIndex: 0x172,
  unscaledSize: 0x270,
  size: 0x280,
}
const shouldModifyPositionFlag = 0x400

type Landmark = LandmarkDetails & LandmarkPosition & {
  estimated?: boolean
  approachRadius?: number
  tileIndex?: number
  entityId?: number
  ruleId?: string
  supplies?: boolean
}
type LandmarkTerrain = { landmarks: TerrainLandmark[]; derived?: Landmark[]; footprints: Map<number, LandmarkFootprint>; width: number }
type LandmarkEntityKind = LandmarkEntrance['kind'] | 'checkpoint'
type ScreenPoint = { x: number; y: number }
type RouteTarget = GameRadarTarget & Landmark
export type RadarMarker = LandmarkDetails & ScreenPoint & { selected: boolean; routeStyle?: number; edgeDirection?: number }
type RadarEntityIcon = LandmarkPosition & { kind: GameRadarIconKind }
type RadarEntityDetails = { path: string; components: Map<string, number> }
export type RadarFrame = {
  mapVisible: boolean
  viewport?: RadarViewport
  markers: RadarMarker[]
  icons: (ScreenPoint & { kind: GameRadarIconKind })[]
  outline?: { geometry: RadarOutline; x: number; y: number; horizontal: number; vertical: number }
  route?: { origin: ScreenPoint; paths: { points: ScreenPoint[]; style: number; approach?: boolean; detached?: boolean }[]; message?: string }
}
export type RadarViewport = {
  x: number
  y: number
  width: number
  height: number
  kind: 'large' | 'minimap'
}
type MapWidgets = {
  map: number
  mapParent: number
  worldMap: number
  worldMapParent: number
  zoom: number
  miniMap?: number
  miniMapZoom?: number
}
type MiniMapGeometry = {
  mapParent: number
  miniMap: number
  clientWidth: number
  clientHeight: number
  x: number
  y: number
  width: number
  height: number
  cachedAt: number
}
type UiElementGeometry = {
  clientWidth: number
  clientHeight: number
  x: number
  y: number
  width: number
  height: number
  cachedAt: number
}
type UiElementInfo = {
  address: number
  parent: number
  flags: number
  scaleIndex: number
  localScaleMultiplier: number
  relativeX: number
  relativeY: number
  modifierX: number
  modifierY: number
  sizeWidth: number
  sizeHeight: number
}
type MapSurface = { kind: 'large' | 'minimap'; map: number; zoom: number }
type RouteTerrain = { grid: WalkGrid; tiles: Buffer; tileWidth: number; multiplier: number }
type RouteSearch = { start: GridPoint; controller: AbortController; pending: boolean; path?: GridPoint[]; cursor: number }
const emptyFrame: RadarFrame = { mapVisible: false, markers: [], icons: [] }
const emptyMapFrame: RadarFrame = { mapVisible: true, markers: [], icons: [] }

function gridDistance(a: GridPoint, b: GridPoint): number {
  return Math.hypot(a.gridX - b.gridX, a.gridY - b.gridY)
}

function textSection(image: Buffer): { code: Buffer; rva: number } | undefined {
  if (image.length < 64 || image.toString('ascii', 0, 2) !== 'MZ') return
  const pe = image.readUInt32LE(0x3c)
  if (pe + 24 > image.length || image.readUInt32LE(pe) !== 0x4550) return
  const sectionCount = image.readUInt16LE(pe + 6)
  const firstSection = pe + 24 + image.readUInt16LE(pe + 20)
  if (firstSection + 40 * sectionCount > image.length) return
  for (let section = 0; section < sectionCount; section++) {
    const entry = firstSection + section * 40
    if (image.toString('ascii', entry, entry + 8) !== '.text\0\0\0') continue
    const rva = image.readUInt32LE(entry + 12)
    const size = image.readUInt32LE(entry + 16)
    const start = image.readUInt32LE(entry + 20)
    if (start + size > image.length) return
    return { code: image.subarray(start, start + size), rva }
  }
}

function gameStatesRva(image: Buffer): number | undefined {
  const section = textSection(image)
  if (!section) return
  const { code, rva } = section
  // RIP-relative GameStates signature published in GameHelper2 StaticOffsetsPatterns.cs.
  const tail = Buffer.from('488bf84889442450', 'hex')
  let slot: number | undefined
  let end = code.indexOf(tail, 23)
  while (end !== -1) {
    const at = end - 23
    if (code[at] === 0x48 && code[at + 1] === 0x39 && code[at + 2] === 0x2d &&
        code[at + 7] === 0x0f && code[at + 8] === 0x85 && code[at + 13] === 0xb9 && code[at + 18] === 0xe8) {
      if (slot !== undefined) return
      slot = rva + at + 7 + code.readInt32LE(at + 3)
    }
    end = code.indexOf(tail, end + 1)
  }
  return slot
}

function gameCullRva(image: Buffer): number | undefined {
  const section = textSection(image)
  if (!section) return
  const { code, rva } = section
  // GameHelper2 GameCullSizeFallback: the RIP-relative operand holds the black-bar width.
  const prefix = Buffer.from('488d557f2b05', 'hex')
  let address: number | undefined
  let at = code.indexOf(prefix)
  while (at !== -1) {
    if (address !== undefined) return
    address = rva + at + 10 + code.readInt32LE(at + 6)
    at = code.indexOf(prefix, at + 1)
  }
  return address
}

type RadarReadStatus = 'connecting' | 'connected' | 'process-access' | 'game-version' | 'game-read'

export class GameRadarMemory {
  private readonly kernel = koffi.load('kernel32.dll')
  private readonly psapi = koffi.load('psapi.dll')
  private readonly openProcess = this.kernel.func('uintptr_t __stdcall OpenProcess(uint32_t, bool, uint32_t)')
  private readonly closeHandle = this.kernel.func('bool __stdcall CloseHandle(uintptr_t)')
  private readonly queryImage = this.kernel.func('bool __stdcall QueryFullProcessImageNameW(uintptr_t, uint32_t, _Out_ char16_t *, _Inout_ uint32_t *)')
  private readonly enumModules = this.psapi.func('bool __stdcall EnumProcessModules(uintptr_t, _Out_ uintptr_t *, uint32_t, _Out_ uint32_t *)')
  private readonly readMemory = this.kernel.func('bool __stdcall ReadProcessMemory(uintptr_t, uintptr_t, _Out_ uint8_t *, size_t, _Out_ size_t *)')
  private handle: number | bigint = 0
  private pid?: number
  private status: RadarReadStatus = 'connecting'

  get readStatus(): RadarReadStatus {
    return this.status
  }
  private slot = 0
  private generation = 0
  private areaInstance = ''
  private retryLandmarksAfter = 0
  private loadedLandmarkRuleRevision = -1
  private targetLayerMask = -1
  private landmarkTerrain?: LandmarkTerrain
  private readonly entrances = new Map<number, LandmarkEntrance>()
  private checkpoints: Landmark[] = []
  private refreshLandmarksAfter = 0
  private refreshIconsAfter = 0
  private iconLayerMask = 0
  private entityIcons: RadarEntityIcon[] = []
  private readonly radarEntityDetails = new Map<number, RadarEntityDetails>()
  private dynamicRules?: DynamicLandmarkRules
  private readonly dynamicLandmarks = new Map<string, Landmark>()
  private readonly suppliesChests = new Map<number, Landmark>()
  private readonly openedSuppliesChests = new Set<number>()
  private readonly reachedTargets = new Set<string>()
  private footprintTiles = new Map<number, number[]>()
  private readonly runestoneFootprints = new Set<number>()
  private targets: RouteTarget[] = []
  private targetOptions: GameRadarTarget[] = []
  private terrain?: RouteTerrain
  private outline?: RadarOutline
  private retryTerrainAfter = 0
  private readonly searches = new Map<string, RouteSearch>()
  private activeSearch?: RouteSearch
  private moduleBase = 0
  private cullRva?: number
  private readonly uiElementGeometry = new Map<number, UiElementGeometry>()

  private diagnosticAreaInstance = ''
  private diagnosticTargetCount = -1
  private diagnosticRouteReady = false

  constructor(private readonly diagnostics?: GameRadarDiagnostics) {}

  private skipFrame(event: string, frame = emptyFrame, data?: RadarLogData, level: 'info' | 'warn' = 'info'): RadarFrame {
    this.diagnostics?.stage(event, data, level)
    if (!frame.mapVisible) this.clearEntityIcons()
    return frame
  }

  get routeTargets(): GameRadarTarget[] {
    return this.targetOptions
  }

  cancelRoute(): void {
    this.activeSearch?.controller.abort()
    this.searches.clear()
  }

  private clearRouteTerrain(): void {
    this.cancelRoute()
    this.targets = []
    this.dynamicRules = undefined
    this.dynamicLandmarks.clear()
    this.clearEntityIcons()
    this.radarEntityDetails.clear()
    this.suppliesChests.clear()
    this.openedSuppliesChests.clear()
    this.reachedTargets.clear()
    this.footprintTiles.clear()
    this.runestoneFootprints.clear()
    if (this.targetOptions.length) this.targetOptions = []
    this.terrain = undefined
    this.outline = undefined
    this.retryTerrainAfter = 0
  }
  private player = 0
  private render = 0

  close(): void {
    this.generation++
    if (this.handle) this.closeHandle(this.handle)
    this.handle = 0
    this.pid = undefined
    this.status = 'connecting'
    this.slot = 0
    this.moduleBase = 0
    this.cullRva = undefined
    this.uiElementGeometry.clear()
    this.diagnosticAreaInstance = ''
    this.diagnosticTargetCount = -1
    this.diagnosticRouteReady = false
    this.diagnostics?.resetStage()
    this.areaInstance = ''
    this.clearRouteTerrain()
    this.retryLandmarksAfter = 0
    this.landmarkTerrain = undefined
    this.entrances.clear()
    this.checkpoints = []
    this.refreshLandmarksAfter = 0
    this.player = 0
    this.render = 0
  }

  private async connect(pid: number): Promise<void> {
    this.close()
    this.pid = pid
    const generation = this.generation
    try {
      const handle = this.openProcess(0x410, false, pid) // QUERY_INFORMATION | VM_READ
      if (!handle) {
        this.status = 'process-access'
        return
      }
      this.handle = handle
      const fileName = Buffer.alloc(65_536)
      const capacity = [fileName.length / 2]
      const firstModule = Buffer.alloc(8)
      const needed = [0]
      if (!this.queryImage(handle, 0, fileName, capacity)) {
        this.status = 'process-access'
        return
      }
      const exe = fileName.toString('utf16le', 0, capacity[0] * 2)
      const processName = basename(exe)
      this.diagnostics?.setProcessName(pid, processName)
      if (!this.enumModules(handle, firstModule, firstModule.length, needed) || needed[0] < 8) {
        this.status = 'process-access'
        return
      }
      if (!/^PathOfExile(?:_x64)?(?:Steam|EGS)?\.exe$/i.test(processName)) {
        this.status = 'game-version'
        return
      }
      const [image, identity] = await Promise.all([readFile(exe), this.diagnostics ? stat(exe).catch(() => undefined) : undefined])
      const offset = gameStatesRva(image)
      if (this.generation !== generation) return
      this.diagnostics?.record('client-build', { pid, processName, bytes: image.length, modifiedAt: identity?.mtime.toISOString() })
      if (offset === undefined) {
        this.status = 'game-version'
        return
      }
      this.moduleBase = Number(firstModule.readBigUInt64LE())
      this.cullRva = gameCullRva(image)
      this.slot = this.moduleBase + offset
    } catch (error) {
      if (this.generation === generation) {
        this.status = 'process-access'
        console.warn('[Game radar] Unable to initialize the game reader', error)
      }
    } finally {
      if (!this.slot && this.generation === generation && this.handle) {
        this.closeHandle(this.handle)
        this.handle = 0
      }
    }
  }

  private read(address: number, size: number): Buffer | undefined {
    if (address < 0x10000 || address >= 0x800000000000 || !this.handle) return
    const data = Buffer.alloc(size)
    const bytes = [0]
    if (this.readMemory(this.handle, address, data, size, bytes) && Number(bytes[0]) === size) return data
  }

  private pointer(address: number): number {
    const data = this.read(address, 8)
    return data ? Number(data.readBigUInt64LE()) : 0
  }

  private child(parent: number, index: number): number {
    const vector = this.read(parent + 0x10, 16)
    if (!vector) return 0
    const first = Number(vector.readBigUInt64LE(0))
    const last = Number(vector.readBigUInt64LE(8))
    if ((index + 1) * 8 > last - first) return 0
    return this.pointer(first + index * 8)
  }

  private resolveMapWidgets(manager: number): MapWidgets | undefined {
    const resolve = (mapParent: number, worldMapParent: number, zoomOffset: number): MapWidgets | undefined => {
      const map = this.child(mapParent, 0)
      const worldMap = this.child(worldMapParent, 0)
      if (!map || !worldMap || this.pointer(map + 8) !== map || this.pointer(worldMap + 8) !== worldMap) return
      const zoom = this.read(map + zoomOffset, 4)?.readFloatLE()
      if (zoom === undefined || !Number.isFinite(zoom) || zoom < 0.1 || zoom > 4) return
      const rawMiniMap = this.child(mapParent, 1)
      const miniMapZoom = rawMiniMap && this.pointer(rawMiniMap + 8) === rawMiniMap
        ? this.read(rawMiniMap + zoomOffset, 4)?.readFloatLE()
        : undefined
      const miniMap = miniMapZoom !== undefined && Number.isFinite(miniMapZoom) && miniMapZoom >= 0.1 && miniMapZoom <= 4
        ? rawMiniMap
        : 0
      return { map, miniMap, mapParent, worldMap, worldMapParent, zoom, miniMapZoom: miniMap ? miniMapZoom : 0 }
    }

    // The UI manager exposes the panels directly. The Taiwan client places
    // these pointers eight bytes earlier in the manager.
    return resolve(this.pointer(manager + layout.mapParent), this.pointer(manager + layout.worldMapParent), layout.mapZoom)
      ?? resolve(this.pointer(manager + layout.mapParent - 8), this.pointer(manager + layout.worldMapParent - 8), layout.mapZoom)
      ?? resolve(this.child(manager, 6), this.child(manager, 21), layout.legacyMapZoom)
  }

  private readUiElement(address: number): UiElementInfo | undefined {
    const data = this.read(address, uiElement.size)
    if (!data) return
    const self = Number(data.readBigUInt64LE(uiElement.self))
    if (self && self !== address) return
    const info: UiElementInfo = {
      address,
      parent: Number(data.readBigUInt64LE(uiElement.parent)),
      flags: data.readUInt32LE(uiElement.flags),
      scaleIndex: data.readUInt8(uiElement.scaleIndex),
      localScaleMultiplier: data.readFloatLE(uiElement.localScaleMultiplier),
      relativeX: data.readFloatLE(uiElement.relativePosition),
      relativeY: data.readFloatLE(uiElement.relativePosition + 4),
      modifierX: data.readFloatLE(uiElement.positionModifier),
      modifierY: data.readFloatLE(uiElement.positionModifier + 4),
      sizeWidth: data.readFloatLE(uiElement.unscaledSize),
      sizeHeight: data.readFloatLE(uiElement.unscaledSize + 4),
    }
    if (![
      info.localScaleMultiplier, info.relativeX, info.relativeY, info.modifierX, info.modifierY,
      info.sizeWidth, info.sizeHeight,
    ].every(Number.isFinite) || info.localScaleMultiplier <= 0) return
    return info
  }

  private uiScale(scaleIndex: number, multiplier: number, width: number, height: number, cull: number): ScreenPoint | undefined {
    const widthScale = (width - cull * 2) / baseResolution.width
    const heightScale = height / baseResolution.height
    if (![widthScale, heightScale, multiplier].every(value => Number.isFinite(value) && value > 0)) return
    if (scaleIndex === 1) return { x: multiplier * widthScale, y: multiplier * widthScale }
    if (scaleIndex === 2) return { x: multiplier * heightScale, y: multiplier * heightScale }
    if (scaleIndex === 3) return { x: multiplier * widthScale, y: multiplier * heightScale }
    return { x: multiplier, y: multiplier }
  }

  private readGameCull(clientWidth: number): number {
    if (!this.moduleBase || this.cullRva === undefined) return 0
    const cull = this.read(this.moduleBase + this.cullRva, 4)?.readInt32LE()
    return cull !== undefined && cull >= 0 && cull < clientWidth / 2 ? cull : 0
  }

  private readUiElementGeometry(address: number, clientWidth: number, clientHeight: number, now: number): UiElementGeometry | undefined {
    const cached = this.uiElementGeometry.get(address)
    if (cached && cached.clientWidth === clientWidth && cached.clientHeight === clientHeight &&
        now - cached.cachedAt < 1000) return cached

    const cull = this.readGameCull(clientWidth)
    const chain: UiElementInfo[] = []
    const visited = new Set<number>()
    let current = address
    while (current && chain.length < 64) {
      if (visited.has(current)) return
      visited.add(current)
      const info = this.readUiElement(current)
      if (!info) return
      chain.push(info)
      current = info.parent
    }
    if (!chain.length) return
    const root = chain[chain.length - 1]
    let positionX = root.relativeX
    let positionY = root.relativeY
    for (let index = chain.length - 2; index >= 0; index--) {
      const child = chain[index]
      const parent = chain[index + 1]
      if (child.flags & shouldModifyPositionFlag) {
        positionX += parent.modifierX
        positionY += parent.modifierY
      }
      if (parent.scaleIndex === child.scaleIndex && parent.localScaleMultiplier === child.localScaleMultiplier) {
        positionX += child.relativeX
        positionY += child.relativeY
        continue
      }
      const parentScale = this.uiScale(parent.scaleIndex, parent.localScaleMultiplier, clientWidth, clientHeight, cull)
      const childScale = this.uiScale(child.scaleIndex, child.localScaleMultiplier, clientWidth, clientHeight, cull)
      if (!parentScale || !childScale) return
      positionX = positionX * parentScale.x / childScale.x + child.relativeX
      positionY = positionY * parentScale.y / childScale.y + child.relativeY
    }
    const target = chain[0]
    const targetScale = this.uiScale(target.scaleIndex, target.localScaleMultiplier, clientWidth, clientHeight, cull)
    if (!targetScale) return
    const x = positionX * targetScale.x + cull
    const y = positionY * targetScale.y
    const width = target.sizeWidth * targetScale.x
    const height = target.sizeHeight * targetScale.y
    if (![x, y, width, height].every(Number.isFinite) || x >= clientWidth || y >= clientHeight ||
        (width > 0 && x + width <= 0) || (height > 0 && y + height <= 0)) return
    const geometry = { clientWidth, clientHeight, x, y, width, height, cachedAt: now }
    this.uiElementGeometry.set(address, geometry)
    return geometry
  }

  private readMinimapGeometry(mapParent: number, miniMap: number, clientWidth: number, clientHeight: number, now: number): MiniMapGeometry | undefined {
    const geometry = this.readUiElementGeometry(miniMap, clientWidth, clientHeight, now)
    if (!geometry || geometry.width < 32 || geometry.height < 32 ||
        geometry.width > clientWidth || geometry.height > clientHeight) return
    return { mapParent, miniMap, ...geometry }
  }

  private readAreaId(area: number): string | undefined {
    const row = this.pointer(area + layout.areaCodeRow)
    const address = this.pointer(row)
    if (!address) return
    // DAT rows store a pointer to a NUL-terminated UTF-16 string.
    let id = ''
    for (let offset = 0; offset < 128; offset += 2) {
      const code = this.read(address + offset, 2)?.readUInt16LE()
      if (code === undefined) return
      if (code === 0) return /^[A-Za-z0-9_]+$/.test(id) ? id : undefined
      id += String.fromCharCode(code)
    }
  }

  private readWideString(address: number): string | undefined {
    const header = this.read(address, 32)
    if (!header) return
    const length = header.readUInt32LE(16)
    const capacity = header.readUInt32LE(24)
    if (length === 0 || length > capacity || capacity > 1024) return ''
    const text = capacity <= 7
      ? header.subarray(0, length * 2)
      : this.read(Number(header.readBigUInt64LE()), length * 2)
    return text?.toString('utf16le')
  }

  private readLandmarks(area: number, rules: ReturnType<typeof getLandmarkRules>, dynamicRules: DynamicLandmarkRules): LandmarkTerrain | undefined {
    const terrain = area + layout.terrain
    const header = this.read(terrain + 0x18, 40)
    const multiplier = this.read(terrain + 0x134, 2)?.readInt16LE()
    if (!header || multiplier === undefined) return
    const width = Number(header.readBigUInt64LE(0))
    const height = Number(header.readBigUInt64LE(8))
    const first = Number(header.readBigUInt64LE(16))
    const last = Number(header.readBigUInt64LE(24))
    const capacity = Number(header.readBigUInt64LE(32))
    const count = width * height
    if (width < 1 || height < 1 || width > 500 || height > 500 || last > capacity || last - first !== count * layout.tileStride) return
    const table = this.read(first, last - first)
    if (!table) return

    const names = new Map<number, string>()
    const landmarks: TerrainLandmark[] = []
    const blankTiles: Array<{ index: number; gridX: number; gridY: number; height: number }> = []
    const blankPath = 'metadata/terrain/forced_blank_allow_doodads.tdt'
    for (let index = 0; index < count; index++) {
      const at = index * layout.tileStride
      const file = Number(table.readBigUInt64LE(at + 8))
      if (!file) continue
      let name = names.get(file)
      if (name === undefined) {
        const path = this.readWideString(file + 8)
        if (path === undefined) return
        name = normalizeLandmarkTerrainPath(path)
        names.set(file, name)
      }
      if (!name) continue
      const x = table[at + 0x34]
      const y = table[at + 0x35]
      const rotation = table[at + 0x36]
      const gridX = (index % width) * tileToGrid
      const gridY = Math.floor(index / width) * tileToGrid
      const height = table.readInt16LE(at + 0x30) * multiplier * terrainHeightScale
      if (name === blankPath && x === 0 && y === 0) blankTiles.push({ index, gridX, gridY, height })
      const key = rotation % 2 ? `${name}/${y}/${x}` : `${name}/${x}/${y}`
      const mechanic = getTerrainMechanicRule(name, x, y)
      let matches: LandmarkRule[] | undefined
      for (const group of rules) {
        const candidates = group.get(key)
        if (candidates) (matches ??= []).push(...candidates)
      }
      if (mechanic) (matches ??= []).push(mechanic)
      if (!matches) continue
      for (const info of matches) {
        landmarks.push({
          ...info,
          gridX,
          gridY,
          height,
          tileIndex: index,
          estimated: true,
          approachRadius: terrainApproachRadius,
        })
      }
    }
    const seeds = landmarks.map(landmark => landmark.tileIndex)
    const footprints = indexLandmarkFootprints(width, height, seeds, index => {
      const at = index * layout.tileStride
      return {
        file: Number(table.readBigUInt64LE(at + 8)), rotation: table[at + 0x36],
        x: table[at + 0x34], y: table[at + 0x35],
        height: table.readInt16LE(at + 0x30) * multiplier * terrainHeightScale,
      }
    })
    const derived: Landmark[] = []
    const alcoveRule = dynamicRules.landmarkKeys.get('GnawingAlcoveEntrance')
    if (alcoveRule) {
      const byPosition = new Map(blankTiles.map(tile => [`${tile.gridX}:${tile.gridY}`, tile]))
      const centers = blankTiles.filter(tile =>
        (byPosition.has(`${tile.gridX}:${tile.gridY - tileToGrid}`) && byPosition.has(`${tile.gridX}:${tile.gridY + tileToGrid}`))
        || (byPosition.has(`${tile.gridX - tileToGrid}:${tile.gridY}`) && byPosition.has(`${tile.gridX + tileToGrid}:${tile.gridY}`)),
      ).sort((a, b) => a.gridX - b.gridX || a.gridY - b.gridY)
      for (const tile of centers) {
        derived.push({
          ...alcoveRule, gridX: tile.gridX, gridY: tile.gridY, height: tile.height, tileIndex: tile.index,
          estimated: false, approachRadius: terrainApproachRadius,
        })
      }
    }
    return { landmarks, derived, footprints, width }
  }

  private readMinimapIconName(entity: number, index: number): string | undefined {
    const component = this.componentAt(entity, index)
    if (!component) return
    const row = this.pointer(component + layout.minimapIconRow)
    const name = this.read(this.pointer(row), 512)
    if (!name) return
    for (let end = 0; end < name.length; end += 2) {
      if (name.readUInt16LE(end) === 0) return name.toString('utf16le', 0, end)
    }
  }

  private *readEntities(area: number, offset: number): Generator<{ id: number; entity: number }> {
    const header = this.read(area + offset, 16)
    if (!header) return
    const head = Number(header.readBigUInt64LE())
    const size = Number(header.readBigUInt64LE(8))
    if (!head || size < 1 || size > maxEntityNodes) return
    const nodes = [this.pointer(head + entityNode.parent)]
    const visited = new Set<number>()
    while (nodes.length && visited.size < size) {
      const address = nodes.pop()!
      if (!address || address === head || visited.has(address)) continue
      visited.add(address)
      const node = this.read(address, entityNode.size)
      if (!node || node[entityNode.isNil]) continue
      nodes.push(Number(node.readBigUInt64LE(entityNode.left)), Number(node.readBigUInt64LE(entityNode.right)))
      const id = node.readUInt32LE(entityNode.id)
      const entity = Number(node.readBigUInt64LE(entityNode.entity))
      if (id >= 0x40000000) continue
      if (entity) yield { id, entity }
    }
  }

  private readLandmarkEntities(area: number) {
    const rules = this.dynamicRules
    const dynamicLandmarks = new Map<string, Landmark>()
    const suppliesChests = new Map<number, Landmark>()
    const openedSuppliesChests = new Set<number>()
    const located = new Set<number>()
    const checkpoints = new Map<number, Landmark>()
    const entrances = new Map<number, LandmarkEntrance>()
    const entityKinds = new Map<number, {
      kind: LandmarkEntityKind | null
      landmark?: LandmarkRule
      minimapIndex?: number
      supplies: boolean
    }>()
    const scanEntrances = Boolean(this.landmarkTerrain?.footprints.size)
    for (const offset of [layout.awakeEntities, layout.sleepingEntities]) {
      for (const { id, entity } of this.readEntities(area, offset)) {
        if (located.has(id)) continue
        const details = this.pointer(entity + 8)
        if (!details) continue
        let match = entityKinds.get(details)
        if (match === undefined) {
          const path = this.readWideString(details + 8)
          if (path === undefined) continue
          const entityPath = normalizeLandmarkEntityPath(path)
          let kind: LandmarkEntityKind | null = checkpointPath.test(path) ? 'checkpoint' : null
          if (scanEntrances && !kind) {
            if (arenaDoorPath.test(path)) kind = 'arena'
            else if (transitionObjectPath.test(path)) {
              // A sleeping entity may lack a live component. Check its type metadata.
              const transition = this.componentIndex(details, 'AreaTransition')
              if (transition === undefined) continue
              if (transition >= 0 && !/TownPortal|PlayerPortal/i.test(path)) kind = 'exit'
            }
          }
          const landmark = rules?.entityPaths.get(path.toLowerCase())
          const minimapIndex = !landmark && rules?.minimapIcons.size ? this.componentIndex(details, 'MinimapIcon') : -1
          if (minimapIndex === undefined) continue
          match = { kind, landmark, minimapIndex, supplies: entityPath === suppliesChestPath }
          entityKinds.set(details, match)
        }
        const { kind, supplies, minimapIndex = -1 } = match
        if (!kind && !match.landmark && !supplies && minimapIndex < 0) continue
        if (this.read(entity + 0x88, 4)?.readUInt32LE() !== id) continue
        let landmark = match.landmark
        if (minimapIndex >= 0) {
          const name = this.readMinimapIconName(entity, minimapIndex)
          if (name) landmark = rules?.minimapIcons.get(name)
        }
        if (landmark && (dynamicLandmarks.has(landmark.ruleId) || this.dynamicLandmarks.has(landmark.ruleId))) {
          landmark = undefined
        }
        let opened: number | undefined
        if (supplies && !this.openedSuppliesChests.has(id)) {
          const chest = this.findComponent(entity, 'Chest')
          opened = chest ? this.read(chest + layout.chestOpened, 1)?.[0] : undefined
          if (opened === 1) openedSuppliesChests.add(id)
        }
        if (!kind && !landmark && opened !== 0) continue
        const render = this.findComponent(entity, 'Render')
        const position = render ? this.read(render + layout.renderPosition, 12) : undefined
        if (!position) continue
        const x = position.readFloatLE(0)
        const y = position.readFloatLE(4)
        const height = position.readFloatLE(8)
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(height) || x <= 0 || y <= 0) continue
        const location = { gridX: x * worldToGrid, gridY: y * worldToGrid, height }
        if (kind === 'checkpoint') checkpoints.set(id, { entityId: id, label: '记录点', kind, ...location })
        else if (kind) entrances.set(id, { kind, ...location })
        if (landmark) dynamicLandmarks.set(landmark.ruleId, { ...landmark, ...location, entityId: id })
        if (opened === 0) {
          suppliesChests.set(id, { label: '\u5f81\u670d\u8005\u8865\u7ed9\u7bb1', kind: 'reward', ...location, entityId: id, supplies: true })
        }
        located.add(id)
      }
    }
    return { checkpoints: [...checkpoints.values()], entrances, dynamicLandmarks, suppliesChests, openedSuppliesChests }
  }

  private clearEntityIcons(): void {
    this.entityIcons = []
    this.iconLayerMask = 0
    this.refreshIconsAfter = 0
  }

  private readRadarEntityDetails(details: number): RadarEntityDetails | undefined {
    const cached = this.radarEntityDetails.get(details)
    if (cached) return cached
    const path = this.readWideString(details + 8)
    const entries = this.read(this.pointer(details + 0x28) + 0x28, 16)
    if (!path || !entries) return
    const first = Number(entries.readBigUInt64LE())
    const length = Number(entries.readBigUInt64LE(8)) - first
    if (length < 0 || length > 4096 || length % 16) return
    const names = length ? this.read(first, length) : Buffer.alloc(0)
    if (!names) return
    const components = new Map<string, number>()
    for (let offset = 0; offset < length; offset += 16) {
      const index = names.readInt32LE(offset + 8)
      if (index < 0) continue
      const name = this.read(Number(names.readBigUInt64LE(offset)), 24)?.toString('ascii')
      if (!name) return
      components.set(name.split('\0', 1)[0], index)
    }
    const info = { path: normalizeLandmarkEntityPath(path), components }
    if (this.radarEntityDetails.size >= maxEntityNodes) this.radarEntityDetails.clear()
    this.radarEntityDetails.set(details, info)
    return info
  }

  private readEntityIconKind(entity: number, { path, components }: RadarEntityDetails, layers: GameRadarIconLayers): GameRadarIconKind | undefined {
    if (path === suppliesChestPath || !components.has('Render')) return
    const component = (name: string) => this.componentAt(entity, components.get(name) ?? -1)
    const mechanic = classifyRadarMechanic(path)
    if (mechanic) {
      if (!layers.mechanics) return
      if (mechanic === 'azmeri' && !component('MinimapIcon')) return
      if (components.has('Chest')) {
        const chest = component('Chest')
        if (!chest || this.read(chest + layout.chestOpened, 1)?.[0] !== 0) return
      }
      return mechanic
    }
    if (!layers.entities) return
    if (components.has('Player')) return 'player'
    if (components.has('NPC')) return 'npc'
    if (components.has('Chest')) {
      const chest = component('Chest')
      if (!chest || this.read(chest + layout.chestOpened, 1)?.[0] !== 0) return
      const data = this.pointer(chest + layout.chestData)
      return data && this.pointer(data + layout.strongboxData) ? 'strongbox' : 'chest'
    }
    if (components.has('Shrine')) {
      const shrine = component('Shrine')
      const targetable = component('Targetable')
      if (shrine && targetable && this.read(shrine + layout.shrineUsed, 1)?.[0] === 0 &&
          this.read(targetable + layout.targetable, 1)?.[0] === 1) return 'shrine'
      return
    }
    if (!components.has('Monster') || !components.has('Life') || !components.has('ObjectMagicProperties') ||
        components.has('TriggerableBlockage') || path.startsWith('metadata/monsters/leaguedelirium/doodaddaemons/')) return
    const life = component('Life')
    const health = life ? this.read(life + layout.currentHealth, 4)?.readInt32LE() : undefined
    if (health === undefined || health <= 0) return
    const properties = component('ObjectMagicProperties')
    const rarity = properties ? this.read(properties + layout.monsterRarity, 4)?.readInt32LE() : undefined
    return rarity === undefined ? undefined : monsterRadarIcons[rarity]
  }

  private readEntityIcons(area: number, player: number, layers: GameRadarIconLayers): RadarEntityIcon[] {
    const icons: RadarEntityIcon[] = []
    for (const { id, entity } of this.readEntities(area, layout.awakeEntities)) {
      if (entity === player) continue
      const details = this.pointer(entity + 8)
      const info = details ? this.readRadarEntityDetails(details) : undefined
      if (!info || this.read(entity + 0x88, 4)?.readUInt32LE() !== id) continue
      const kind = this.readEntityIconKind(entity, info, layers)
      if (!kind) continue
      const render = this.componentAt(entity, info.components.get('Render') ?? -1)
      const position = render ? this.read(render + layout.renderPosition, 12) : undefined
      if (!position) continue
      const x = position.readFloatLE()
      const y = position.readFloatLE(4)
      const height = position.readFloatLE(8)
      if (![x, y, height].every(Number.isFinite) || x <= 0 || y <= 0) continue
      const gridX = x * worldToGrid
      const gridY = y * worldToGrid
      if (kind === 'runestone' && this.landmarkTerrain && this.runestoneFootprints.size) {
        const { width, footprints } = this.landmarkTerrain
        const tileX = Math.floor(gridX / tileToGrid)
        const tileY = Math.floor(gridY / tileToGrid)
        const footprint = tileX < width ? footprints.get(tileY * width + tileX) : undefined
        if (footprint && this.runestoneFootprints.has(footprint.id) && Math.abs(footprint.height - height) <= tileToWorld) continue
      }
      icons.push({ kind, gridX, gridY, height })
    }
    return icons
  }

  private componentIndex(details: number, componentName: string): number | undefined {
    const lookup = this.pointer(details + 0x28)
    const entries = this.read(lookup + 0x28, 16)
    if (!entries) return
    const first = Number(entries.readBigUInt64LE(0))
    const length = Number(entries.readBigUInt64LE(8)) - first
    if (length === 0) return -1
    if (length < 0 || length > 4096 || length % 16) return
    const names = this.read(first, length)
    if (!names) return
    for (let offset = 0; offset < length; offset += 16) {
      const index = names.readInt32LE(offset + 8)
      if (index < 0) continue
      const name = this.read(Number(names.readBigUInt64LE(offset)), componentName.length + 1)?.toString('ascii')
      if (name === `${componentName}\0`) return index
    }
    return -1
  }

  private findComponent(entity: number, componentName: string): number {
    const index = this.componentIndex(this.pointer(entity + 8), componentName)
    return index === undefined ? 0 : this.componentAt(entity, index)
  }

  private componentAt(entity: number, index: number): number {
    if (index < 0) return 0
    const components = this.read(entity + 0x10, 16)
    if (!components) return 0
    const start = Number(components.readBigUInt64LE(0))
    const size = Number(components.readBigUInt64LE(8)) - start
    if ((index + 1) * 8 > size) return 0
    const component = this.pointer(start + index * 8)
    return component && this.pointer(component + 8) === entity ? component : 0
  }

  private readRouteTerrain(area: number): RouteTerrain | undefined {
    const terrain = area + layout.terrain
    const header = this.read(terrain + 0x18, 40)
    const vector = this.read(terrain + layout.walkability, 24)
    const stride = this.read(terrain + layout.walkabilityStride, 4)?.readUInt32LE()
    const multiplier = this.read(terrain + 0x134, 2)?.readInt16LE()
    if (!header || !vector || !stride || multiplier === undefined) return
    const tileWidth = Number(header.readBigUInt64LE(0))
    const tileHeight = Number(header.readBigUInt64LE(8))
    if (tileWidth < 1 || tileWidth > 500 || tileHeight < 1 || tileHeight > 500) return
    const width = tileWidth * tileToGrid
    const height = tileHeight * tileToGrid
    const size = stride * height
    const first = Number(vector.readBigUInt64LE(0))
    const last = Number(vector.readBigUInt64LE(8))
    const capacity = Number(vector.readBigUInt64LE(16))
    if (stride < Math.ceil(width / 2) || size > 20_000_000 || last - first !== size || last > capacity) return
    const tileStart = Number(header.readBigUInt64LE(16))
    const tileEnd = Number(header.readBigUInt64LE(24))
    if (tileEnd - tileStart !== tileWidth * tileHeight * layout.tileStride || tileEnd > Number(header.readBigUInt64LE(32))) return
    const cells = this.read(first, size)
    const tiles = this.read(tileStart, tileEnd - tileStart)
    if (!cells || !tiles) return
    return { grid: { width, height, stride, cells }, tiles, tileWidth, multiplier }
  }

  private updateTargets(iconLayers: GameRadarIconLayers): void {
    const terrain = this.landmarkTerrain
    const terrainLandmarks = (terrain?.landmarks ?? []).filter(({ kind }) => {
      if (kind === 'boss') return iconLayers.boss
      if (kind === 'temple' || kind === 'runestone') return iconLayers.mechanics
      return true
    })
    const bossTiles = new Set(terrainLandmarks.filter(({ kind }) => kind === 'boss').map(({ tileIndex }) => tileIndex))
    const sharedLabels = new Map<number, Set<string>>()
    const visibleTerrainLandmarks = terrainLandmarks.filter(({ kind, tileIndex, label }) => {
      if (kind !== 'reward' || !bossTiles.has(tileIndex)) return true
      const labels = sharedLabels.get(tileIndex) ?? new Set<string>()
      labels.add(label)
      sharedLabels.set(tileIndex, labels)
      return false
    })
    const matches = terrain && matchLandmarkEntrances(
      visibleTerrainLandmarks, this.entrances.values(), terrain.footprints, terrain.width, tileToGrid, tileToWorld,
    )
    this.runestoneFootprints.clear()
    for (const { kind, tileIndex } of visibleTerrainLandmarks) {
      if (kind !== 'runestone') continue
      const footprint = terrain?.footprints.get(tileIndex)
      if (footprint) this.runestoneFootprints.add(footprint.id)
    }
    const landmarks: Landmark[] = [
      ...visibleTerrainLandmarks, ...this.checkpoints,
      ...this.dynamicLandmarks.values(), ...this.suppliesChests.values(),
    ]
    const targets = new Map<string, RouteTarget>()
    for (const landmark of landmarks) {
      const id = landmark.ruleId
        ? `${this.areaInstance}:rule:${landmark.ruleId}:${landmark.tileIndex ?? 'entity'}`
        : `${this.areaInstance}:${landmark.kind}:${landmark.entityId ?? `${landmark.gridX}:${landmark.gridY}`}`
      const entrance = landmark.tileIndex === undefined ? undefined : matches?.get(landmark as TerrainLandmark)
      const target = { ...landmark, id }
      const contextLabels = landmark.kind === 'boss' && landmark.tileIndex !== undefined ? sharedLabels.get(landmark.tileIndex) : undefined
      if (contextLabels) target.label = [...new Set([target.label, ...contextLabels])].join(' · ')
      if (entrance) {
        const { gridX, gridY, height } = entrance
        Object.assign(target, { gridX, gridY, height, estimated: false })
      }
      targets.set(id, target)
    }
    for (const previous of this.targets) {
      const next = targets.get(previous.id)
      if (next && Math.round(next.gridX) === Math.round(previous.gridX) && Math.round(next.gridY) === Math.round(previous.gridY)) continue
      this.searches.get(previous.id)?.controller.abort()
      this.searches.delete(previous.id)
    }
    this.targets = [...targets.values()]
    if (targets.size !== this.targetOptions.length || this.targetOptions.some(option =>
      option.estimated !== (targets.get(option.id)?.estimated === true) || !targets.has(option.id))) {
      this.targetOptions = this.targets.map(({ id, label, kind, estimated }) => ({ id, label, kind, estimated: estimated === true }))
    }
  }

  private recordReachedTargets(player: GridPoint): void {
    const terrain = this.landmarkTerrain
    for (const target of this.targets) {
      if (target.supplies || this.reachedTargets.has(target.id)) continue
      let reached = gridDistance(player, target) <= reachedDistance
      if (!reached && terrain && target.tileIndex !== undefined) {
        const footprint = terrain.footprints.get(target.tileIndex)
        for (const index of footprint ? this.footprintTiles.get(footprint.id) ?? [] : []) {
          const x = (index % terrain.width) * tileToGrid
          const y = Math.floor(index / terrain.width) * tileToGrid
          const dx = player.gridX - Math.max(x, Math.min(x + tileToGrid, player.gridX))
          const dy = player.gridY - Math.max(y, Math.min(y + tileToGrid, player.gridY))
          if (Math.hypot(dx, dy) > reachedDistance) continue
          reached = true
          break
        }
      }
      if (reached) this.reachedTargets.add(target.id)
    }
  }

  private walkRoute(terrain: RouteTerrain, start: GridPoint, target: RouteTarget): {
    path?: GridPoint[]; approach?: boolean; detached?: boolean; message?: string
  } {
    let search = this.searches.get(target.id)
    const path = search?.path
    let joinIndex: number | undefined
    if (search && path) {
      // A closer point behind a wall must not displace a reachable join.
      let distance = 12
      for (let index = search.cursor; index < Math.min(path.length, search.cursor + 64); index++) {
        const gap = gridDistance(start, path[index])
        if (gap >= 12 || gap > distance || !canWalkLine(terrain.grid, start, path[index])) continue
        distance = gap
        joinIndex = index
      }
      if (joinIndex !== undefined) search.cursor = joinIndex
    }

    const needsSearch = !search || (path ? joinIndex === undefined : gridDistance(search.start, start) >= 12)
    // Seek one target at a time. Keep its last route until the replacement search finishes.
    if (needsSearch && !this.activeSearch) {
      const current: RouteSearch = { start, controller: new AbortController(), pending: true, path, cursor: search?.cursor ?? 0 }
      search = current
      this.searches.set(target.id, current)
      this.activeSearch = current
      void findRadarPath(terrain.grid, start, target, current.controller.signal).catch(error => {
        console.warn('[Game radar] Route calculation failed', error)
      }).then(path => {
        if (!current.controller.signal.aborted) {
          current.path = path ?? undefined
          current.cursor = 0
        }
      }).finally(() => {
        current.pending = false
        if (this.activeSearch === current) this.activeSearch = undefined
      })
    }
    if (!search?.path) return { message: needsSearch || search?.pending ? '正在规划路线…' : '未找到可行路线' }

    const displayedPath = search.path
    const closest = search.cursor
    // Keep corners and sample long straight segments for elevation changes.
    const points: GridPoint[] = []
    for (let index = closest; index < displayedPath.length; index++) {
      const point = displayedPath[index]
      const previous = displayedPath[index - 1]
      const next = displayedPath[index + 1]
      if (index === closest || !next || index % 12 === 0 ||
          next.gridX - point.gridX !== point.gridX - previous.gridX || next.gridY - point.gridY !== point.gridY - previous.gridY) {
        points.push(point)
      }
    }
    const endpoint = displayedPath[displayedPath.length - 1]
    const approach = target.approachRadius !== undefined && (target.estimated ||
      endpoint.gridX !== Math.round(target.gridX) || endpoint.gridY !== Math.round(target.gridY))
    return { path: points, approach, detached: joinIndex === undefined, message: approach ? '路线通往可达接近点' : undefined }
  }

  readFrame(pid: number, width: number, height: number, routeMode: GameRadarRouteMode, routeTarget: string, multiRoute: boolean, showOutline: boolean, iconLayers: GameRadarIconLayers): RadarFrame {
    if (this.pid !== pid) void this.connect(pid)
    if (!this.slot) return emptyFrame
    const statePointer = this.read(this.slot, 8)
    this.status = statePointer ? 'connected' : 'game-read'
    if (!statePointer) return emptyFrame
    const states = Number(statePointer.readBigUInt64LE())
    const inGame = this.pointer(states + layout.inGameState)
    if (!inGame || this.pointer(this.pointer(states + layout.currentStateEnd) - 0x10) !== inGame) {
      this.cancelRoute()
      return this.skipFrame('waiting-for-area')
    }
    const area = this.pointer(inGame + layout.area)
    if (!area) return this.skipFrame('area-unavailable', emptyFrame, undefined, 'warn')
    const instanceHash = this.read(area + layout.instanceHash, 4)?.readUInt32LE()
    if (instanceHash === undefined) return this.skipFrame('area-unavailable', emptyFrame, undefined, 'warn')
    const instance = `${area}:${instanceHash}`
    if (this.diagnostics && this.diagnosticAreaInstance !== instance) {
      this.diagnosticAreaInstance = instance
      this.diagnosticTargetCount = -1
      this.diagnosticRouteReady = false
      this.diagnostics.resetStage()
      this.diagnostics.record('area-changed', { areaId: this.readAreaId(area) })
    }
    const newInstance = instance !== this.areaInstance
    if (newInstance) this.clearRouteTerrain()
    const mapManager = this.pointer(inGame + layout.mapManager)
    const widgets = this.resolveMapWidgets(mapManager)
    let mapStage = 'map-widget-unavailable'
    let mapStageLevel: 'info' | 'warn' = 'warn'
    let surface: MapSurface | undefined
    if (widgets) {
      const { map, mapParent, worldMap, worldMapParent, miniMap = 0, miniMapZoom = 0 } = widgets
      const mapParentFlags = this.read(mapParent + layout.mapFlags, 4)?.readUInt32LE()
      const mapFlags = this.read(map + layout.mapFlags, 4)?.readUInt32LE()
      const worldParentFlags = this.read(worldMapParent + layout.mapFlags, 4)?.readUInt32LE()
      const worldFlags = this.read(worldMap + layout.mapFlags, 4)?.readUInt32LE()
      if (mapParentFlags === undefined || mapFlags === undefined || worldParentFlags === undefined || worldFlags === undefined) {
        mapStage = 'map-visibility-unavailable'
      } else if (worldParentFlags & worldFlags & visibleFlag) {
        mapStage = 'world-map-open'
        mapStageLevel = 'info'
      } else if (!(mapParentFlags & visibleFlag)) {
        mapStage = 'map-closed'
        mapStageLevel = 'info'
      } else if (mapFlags & visibleFlag) {
        mapStage = ''
        surface = { kind: 'large', map, zoom: widgets.zoom }
      } else {
        const miniMapFlags = miniMap ? this.read(miniMap + layout.mapFlags, 4)?.readUInt32LE() : undefined
        if (miniMap && miniMapFlags === undefined) {
          mapStage = 'map-visibility-unavailable'
        } else if (miniMap && (miniMapFlags! & visibleFlag) && miniMapZoom >= 0.1 && miniMapZoom <= 4) {
          mapStage = ''
          surface = { kind: 'minimap', map: miniMap, zoom: miniMapZoom }
        } else {
          mapStage = 'map-canvas-hidden'
        }
      }
    }
    const iconLayerMask = Number(iconLayers.entities) | (Number(iconLayers.mechanics) << 1)
    if (mapStage || !iconLayerMask) this.clearEntityIcons()
    const empty = mapStage ? emptyFrame : emptyMapFrame
    const skipMapFrame = (event: string, data?: RadarLogData, level: 'info' | 'warn' = 'info') =>
      mapStage ? this.skipFrame(mapStage, emptyFrame, undefined, mapStageLevel) : this.skipFrame(event, emptyMapFrame, data, level)
    const ruleRevision = getLandmarkRuleRevision()
    if (newInstance || (ruleRevision !== this.loadedLandmarkRuleRevision && performance.now() >= this.retryLandmarksAfter)) {
      const areaId = this.readAreaId(area)
      if (!areaId) return skipMapFrame('area-id-unavailable', undefined, 'warn')
      const dynamicRules = getDynamicLandmarkRules(areaId)
      const landmarkTerrain = this.readLandmarks(area, getLandmarkRules(areaId), dynamicRules)
      if (this.pointer(inGame + layout.area) !== area ||
          this.read(area + layout.instanceHash, 4)?.readUInt32LE() !== instanceHash) return empty
      if (newInstance) {
        this.areaInstance = instance
        this.loadedLandmarkRuleRevision = -1
        this.landmarkTerrain = undefined
        this.entrances.clear()
        this.checkpoints = []
        this.player = 0
        this.render = 0
        this.refreshLandmarksAfter = 0
      }
      this.dynamicRules = dynamicRules
      if (!landmarkTerrain) {
        this.retryLandmarksAfter = performance.now() + 500
        this.diagnostics?.stage('landmark-terrain-unavailable', { areaId }, 'warn')
      } else {
        this.loadedLandmarkRuleRevision = ruleRevision
        this.retryLandmarksAfter = 0
        this.landmarkTerrain = landmarkTerrain
        for (const landmark of landmarkTerrain.derived ?? []) {
          this.dynamicLandmarks.set(`${landmark.ruleId}:${landmark.tileIndex ?? landmark.gridX}:${landmark.gridY}`, landmark)
        }
        this.footprintTiles.clear()
        for (const [index, { id }] of landmarkTerrain.footprints) {
          const tiles = this.footprintTiles.get(id)
          if (tiles) tiles.push(index)
          else this.footprintTiles.set(id, [index])
        }
        this.refreshLandmarksAfter = 0
        if (!newInstance) this.cancelRoute()
      }
    }
    const now = performance.now()
    const targetLayerMask = Number(iconLayers.boss) | (Number(iconLayers.mechanics) << 1)
    const refreshLandmarks = now >= this.refreshLandmarksAfter
    if (refreshLandmarks) {
      const entities = this.readLandmarkEntities(area)
      if (this.pointer(inGame + layout.area) !== area ||
          this.read(area + layout.instanceHash, 4)?.readUInt32LE() !== instanceHash) return empty
      this.checkpoints = entities.checkpoints
      for (const [id, landmark] of entities.dynamicLandmarks) this.dynamicLandmarks.set(id, landmark)
      for (const id of entities.openedSuppliesChests) {
        this.openedSuppliesChests.add(id)
        this.suppliesChests.delete(id)
      }
      for (const [id, chest] of entities.suppliesChests) {
        if (!this.openedSuppliesChests.has(id)) this.suppliesChests.set(id, chest)
      }
      for (const [id, entrance] of entities.entrances) this.entrances.set(id, entrance)
      this.refreshLandmarksAfter = now + landmarkRefreshMs
    }
    if (refreshLandmarks || targetLayerMask !== this.targetLayerMask) {
      this.targetLayerMask = targetLayerMask
      this.updateTargets(iconLayers)
      if (this.diagnostics && this.diagnosticTargetCount !== this.targetOptions.length) {
        this.diagnosticTargetCount = this.targetOptions.length
        this.diagnostics.record('targets-loaded', { targets: this.targetOptions.length })
      }
    }
    if (!this.targets.length && !showOutline && (!iconLayerMask || mapStage)) {
      this.cancelRoute()
      return skipMapFrame('no-drawable-content')
    }

    if (mapStage && this.searches.size) this.cancelRoute()
    const player = this.pointer(area + layout.player)
    if (!player) return skipMapFrame('player-unavailable', undefined, 'warn')
    if (player !== this.player || !this.render) {
      this.player = player
      this.render = this.findComponent(player, 'Render')
    }
    const position = this.read(this.render + layout.renderPosition, 12)
    if (!position) return skipMapFrame('projection-unavailable', { playerPosition: false, zoom: widgets?.zoom }, 'warn')
    const gridX = position.readFloatLE(0) * worldToGrid
    const gridY = position.readFloatLE(4) * worldToGrid
    const elevation = position.readFloatLE(8)
    if (![gridX, gridY, elevation].every(Number.isFinite) || gridX <= 0 || gridY <= 0) {
      return skipMapFrame('projection-unavailable', { zoom: widgets?.zoom }, 'warn')
    }
    const start = { gridX, gridY }
    this.recordReachedTargets(start)
    if (mapStage || !widgets || !surface) return this.skipFrame(mapStage, emptyFrame, undefined, mapStageLevel)
    const shifts = this.read(surface.map + layout.mapShift, 16)
    if (!shifts) return this.skipFrame('projection-unavailable', emptyMapFrame, { playerPosition: true, mapShift: false, zoom: surface.zoom, map: surface.kind }, 'warn')
    let centerX: number
    let centerY: number
    let horizontal: number
    let vertical: number
    let viewport: RadarViewport
    if (surface.kind === 'large') {
      const geometry = this.readUiElementGeometry(surface.map, width, height, now)
      if (!geometry) return this.skipFrame('map-geometry-unavailable', emptyMapFrame, { map: 'large', zoom: surface.zoom }, 'warn')
      centerX = geometry.x + shifts.readFloatLE(0) + shifts.readFloatLE(8) + largeMapXBias
      centerY = geometry.y + shifts.readFloatLE(4) + shifts.readFloatLE(12) + largeMapYBias
      const projection = Math.hypot(baseResolution.width, baseResolution.height) * (height / baseResolution.height) * surface.zoom * largeMapScaleBaseline / 240
      horizontal = projection * Math.cos(mapInclination)
      vertical = projection * Math.sin(mapInclination)
      viewport = { x: 0, y: 0, width, height, kind: 'large' }
    } else {
      const geometry = this.readMinimapGeometry(widgets.mapParent, surface.map, width, height, now)
      if (!geometry) return this.skipFrame('minimap-geometry-unavailable', emptyFrame, { map: 'minimap', zoom: surface.zoom }, 'warn')
      centerX = geometry.x + geometry.width / 2 + shifts.readFloatLE(8) + shifts.readFloatLE(0) + miniMapXBias
      centerY = geometry.y + geometry.height / 2 + shifts.readFloatLE(12) + shifts.readFloatLE(4)
      const projection = Math.hypot(baseResolution.width, baseResolution.height) * (geometry.height / baseResolution.height) * surface.zoom * miniMapScaleBaseline / 240
      horizontal = projection * Math.cos(mapInclination)
      vertical = projection * Math.sin(mapInclination)
      viewport = { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height, kind: 'minimap' }
    }
    if (![centerX, centerY, horizontal, vertical].every(Number.isFinite)) {
      return this.skipFrame('projection-unavailable', emptyMapFrame, { zoom: surface.zoom, map: surface.kind }, 'warn')
    }
    const viewLeft = viewport.x
    const viewTop = viewport.y
    const viewRight = viewport.x + viewport.width
    const viewBottom = viewport.y + viewport.height
    const project = (point: GridPoint, pointHeight: number): ScreenPoint => {
      const dx = point.gridX - gridX
      const dy = point.gridY - gridY
      return {
        x: Math.round(centerX + (dx - dy) * horizontal),
        y: Math.round(centerY + ((pointHeight - elevation) * worldToGrid - dx - dy) * vertical),
      }
    }
    if (iconLayerMask && (iconLayerMask !== this.iconLayerMask || now >= this.refreshIconsAfter)) {
      const icons = this.readEntityIcons(area, player, iconLayers)
      if (this.pointer(inGame + layout.area) !== area ||
          this.read(area + layout.instanceHash, 4)?.readUInt32LE() !== instanceHash) return emptyMapFrame
      this.entityIcons = icons
      this.iconLayerMask = iconLayerMask
      this.refreshIconsAfter = performance.now() + iconRefreshMs
    }
    const icons = this.entityIcons.map(icon => ({ kind: icon.kind, ...project(icon, icon.height) }))
      .filter(icon => icon.x >= viewLeft && icon.x < viewRight && icon.y >= viewTop && icon.y < viewBottom)
    const routeTargets: RouteTarget[] = []
    if (routeMode !== 'off' && this.targets.length) {
      const nearest = this.targets.filter(candidate => !this.reachedTargets.has(candidate.id))
        .sort((a, b) => gridDistance(start, a) - gridDistance(start, b))
      const selected = this.targets.find(candidate => candidate.id === routeTarget)
      const primary = selected ?? nearest.find(candidate => candidate.kind === 'exit') ??
        nearest.find(candidate => candidate.kind === 'boss') ?? nearest[0]
      if (primary && !this.reachedTargets.has(primary.id)) routeTargets.push(primary)
      if (multiRoute) routeTargets.push(...nearest.filter(candidate => candidate.id !== primary?.id).slice(0, gameRadarRouteLimit - routeTargets.length))
    }
    for (const [id, search] of this.searches) {
      if (routeTargets.some(target => target.id === id)) continue
      search.controller.abort()
      this.searches.delete(id)
    }
    const routeStyles = new Map<string, number>()
    const drawMarkers = (): RadarMarker[] => {
      const markers: RadarMarker[] = []
      for (const target of this.targets) {
        const { label, kind, height: landmarkHeight, id, estimated } = target
        const { x, y } = project(target, landmarkHeight)
        const marker: RadarMarker = {
          x, y, kind,
          label: estimated && kind !== 'checkpoint' ? `${label}（预估）` : label,
          selected: id === (routeTarget || routeTargets[0]?.id),
          routeStyle: routeStyles.get(id),
        }
        if (x >= viewLeft && x < viewRight && y >= viewTop && y < viewBottom) {
          markers.push(marker)
        } else if (surface.kind === 'large' && kind === 'boss' && Number.isFinite(x) && Number.isFinite(y)) {
          const halfWidth = width / 2
          const halfHeight = height / 2
          const dx = x - halfWidth
          const dy = y - halfHeight
          const inset = Math.min(halfWidth / 2, halfHeight / 2, 36 * height / 900)
          const scale = Math.min((halfWidth - inset) / Math.abs(dx), (halfHeight - inset) / Math.abs(dy))
          markers.push({ ...marker, x: halfWidth + dx * scale, y: halfHeight + dy * scale, edgeDirection: Math.atan2(dy, dx) })
        }
      }
      return markers
    }
    if (!routeTargets.length && !showOutline) {
      const markers = drawMarkers()
      this.diagnostics?.stage('frame-ready', { map: surface.kind, markers: markers.length, outline: false, paths: 0 })
      return { mapVisible: true, viewport, icons, markers }
    }
    const origin = project(start, elevation)

    if (!this.terrain && now >= this.retryTerrainAfter) {
      this.retryTerrainAfter = now + 1000
      const terrain = this.readRouteTerrain(area)
      if (this.pointer(inGame + layout.area) !== area ||
          this.read(area + layout.instanceHash, 4)?.readUInt32LE() !== instanceHash) return emptyMapFrame
      this.terrain = terrain
    }
    const terrain = this.terrain
    if (!terrain) {
      this.diagnostics?.stage('walkability-unavailable', undefined, 'warn')
      return { mapVisible: true, viewport, icons, markers: drawMarkers(), route: { origin, paths: [], message: '暂时无法读取可行走地形' } }
    }
    const { tileWidth, tiles, multiplier } = terrain
    const heightAt = (x: number, y: number) => {
      const tileX = Math.floor(x / tileToGrid)
      const tileY = Math.floor(y / tileToGrid)
      const offset = (tileY * tileWidth + tileX) * layout.tileStride + 0x30
      return tiles.readInt16LE(offset) * multiplier * terrainHeightScale
    }
    let outline: RadarFrame['outline']
    if (showOutline) {
      this.outline ??= buildRadarOutline(terrain.grid, (x, y) => heightAt(x, y) * worldToGrid)
      if (this.outline.rings.length) {
        outline = {
          geometry: this.outline, horizontal, vertical,
          x: centerX - (gridX - gridY) * horizontal,
          y: centerY + (gridX + gridY - elevation * worldToGrid) * vertical,
        }
      }
    }
    const paths: NonNullable<RadarFrame['route']>['paths'] = []
    let message: string | undefined
    for (const [style, target] of routeTargets.entries()) {
      const result = this.walkRoute(terrain, start, target)
      if (style === 0) message = result.message
      if (!result.path) continue
      const points = result.path.map((point, index, path) => {
        const atLandmark = index === path.length - 1 && point.gridX === Math.round(target.gridX) && point.gridY === Math.round(target.gridY)
        return atLandmark ? project(target, target.height) : project(point, heightAt(point.gridX, point.gridY))
      })
      paths.push({ points, style, approach: result.approach, detached: result.detached })
      if (multiRoute) routeStyles.set(target.id, style)
    }
    const markers = drawMarkers()
    this.diagnostics?.stage('frame-ready', { map: surface.kind, markers: markers.length, outline: Boolean(outline), paths: paths.length })
    if (this.diagnostics && paths.length && !this.diagnosticRouteReady) {
      this.diagnosticRouteReady = true
      this.diagnostics.record('route-ready', { paths: paths.length })
    }
    return { mapVisible: true, viewport, icons, markers, outline, route: routeTargets.length ? { origin, paths, message } : undefined }
  }
}
