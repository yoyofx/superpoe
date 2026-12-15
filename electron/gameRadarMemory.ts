import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import koffi from 'koffi'
import type { GameRadarDiagnostics, RadarLogData } from './gameRadarDiagnostics.js'
import { gameRadarRouteLimit, type GameRadarRouteMode, type GameRadarTarget } from '../src/types/gameRadar.js'
import { buildRadarOutline, type RadarOutline } from './gameRadarOutline.js'
import { canWalkLine, findRadarPath, type GridPoint, type WalkGrid } from './gameRadarPath.js'
import {
  getCheckpointRooms, getLandmarkRules, indexLandmarkFootprints, locateRoomCheckpoints, matchLandmarkEntrances, normalizeLandmarkTerrainPath, selectLandmarkAnchors, terrainGridOffset,
  type LandmarkDetails, type LandmarkEntrance, type LandmarkFootprint, type LandmarkPosition, type TerrainLandmark,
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
  animatedModelFileRecord: 0x438,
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
const checkpointRefreshMs = 1000
const maxEntityNodes = 8192
const visibleFlag = 0x800
const tileToGrid = 23
const tileToWorld = 250
const terrainApproachRadius = 8 * tileToGrid
const worldToGrid = tileToGrid / tileToWorld
const checkpointMergeRadius = tileToGrid
const terrainHeightScale = -7.8125
const mapInclination = 38.7 * Math.PI / 180

type Landmark = LandmarkDetails & LandmarkPosition & { estimated?: boolean; approachRadius?: number }
type LandmarkTerrain = { landmarks: TerrainLandmark[]; footprints: Map<number, LandmarkFootprint>; width: number }
type LandmarkEntityKind = LandmarkEntrance['kind'] | 'checkpoint'
type ScreenPoint = { x: number; y: number }
type RouteTarget = GameRadarTarget & Landmark
export type RadarMarker = LandmarkDetails & ScreenPoint & { selected: boolean; routeStyle?: number }
export type RadarFrame = {
  mapVisible: boolean
  markers: RadarMarker[]
  outline?: { geometry: RadarOutline; x: number; y: number; horizontal: number; vertical: number }
  route?: { origin: ScreenPoint; paths: { points: ScreenPoint[]; style: number; approach?: boolean; detached?: boolean }[]; message?: string }
}
type MapWidgets = { map: number; mapParent: number; worldMap: number; worldMapParent: number; zoom: number }
type RouteTerrain = { grid: WalkGrid; tiles: Buffer; tileWidth: number; multiplier: number }
type RouteSearch = { start: GridPoint; controller: AbortController; pending: boolean; path?: GridPoint[]; cursor: number }
const emptyFrame: RadarFrame = { mapVisible: false, markers: [] }
const emptyMapFrame: RadarFrame = { mapVisible: true, markers: [] }

function gridDistance(a: GridPoint, b: GridPoint): number {
  return Math.hypot(a.gridX - b.gridX, a.gridY - b.gridY)
}

function gameStatesRva(image: Buffer): number | undefined {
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
    const code = image.subarray(start, start + size)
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
  private landmarkTerrain?: LandmarkTerrain
  private readonly entrances = new Map<number, LandmarkEntrance>()
  private checkpoints: Landmark[] = []
  private roomCheckpoints: Landmark[] = []
  private checkpointRooms: ReturnType<typeof getCheckpointRooms> = []
  private refreshCheckpointsAfter = 0
  private targets: RouteTarget[] = []
  private targetOptions: GameRadarTarget[] = []
  private terrain?: RouteTerrain
  private outline?: RadarOutline
  private retryTerrainAfter = 0
  private readonly searches = new Map<string, RouteSearch>()
  private activeSearch?: RouteSearch

  private diagnosticAreaInstance = ''
  private diagnosticTargetCount = -1
  private diagnosticRouteReady = false

  constructor(private readonly diagnostics?: GameRadarDiagnostics) {}

  private skipFrame(event: string, frame = emptyFrame, data?: RadarLogData, level: 'info' | 'warn' = 'info'): RadarFrame {
    this.diagnostics?.stage(event, data, level)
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
    this.roomCheckpoints = []
    this.checkpointRooms = []
    this.refreshCheckpointsAfter = 0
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
      this.slot = Number(firstModule.readBigUInt64LE()) + offset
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
      return { map, mapParent, worldMap, worldMapParent, zoom }
    }

    // The UI manager exposes the panels directly. The Taiwan client places
    // these pointers eight bytes earlier in the manager.
    return resolve(this.pointer(manager + layout.mapParent), this.pointer(manager + layout.worldMapParent), layout.mapZoom)
      ?? resolve(this.pointer(manager + layout.mapParent - 8), this.pointer(manager + layout.worldMapParent - 8), layout.mapZoom)
      ?? resolve(this.child(manager, 6), this.child(manager, 21), layout.legacyMapZoom)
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

  private readLandmarks(area: number, rules: NonNullable<ReturnType<typeof getLandmarkRules>>): LandmarkTerrain | undefined {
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
      const subtile = rotation % 2 ? `${y}/${x}` : `${x}/${y}`
      const info = rules[`${name}/${subtile}`]
      if (!info) continue
      const placement = info.checkpointPlacement
      const offset = placement ? terrainGridOffset(placement, rotation, tileToGrid) : [0, 0]
      if (!offset) continue
      const gridX = (index % width) * tileToGrid + offset[0]
      const gridY = Math.floor(index / width) * tileToGrid + offset[1]
      const tileX = Math.floor(gridX / tileToGrid)
      const tileY = Math.floor(gridY / tileToGrid)
      if (tileX < 0 || tileY < 0 || tileX >= width || tileY >= height) continue
      const heightAt = (tileY * width + tileX) * layout.tileStride + 0x30
      landmarks.push({
        label: info.label,
        kind: info.kind,
        gridX,
        gridY,
        height: table.readInt16LE(heightAt) * multiplier * terrainHeightScale,
        tileIndex: index,
        refinesOrigin: info.refinesOrigin,
        entityPath: info.entityPath?.toLowerCase(),
        estimated: info.kind !== 'checkpoint' || placement !== undefined,
        approachRadius: info.kind === 'checkpoint' ? undefined : terrainApproachRadius,
      })
    }
    const seeds = landmarks.filter(landmark => landmark.kind !== 'checkpoint').map(landmark => landmark.tileIndex)
    const footprints = indexLandmarkFootprints(width, height, seeds, index => {
      const at = index * layout.tileStride
      return {
        file: Number(table.readBigUInt64LE(at + 8)), rotation: table[at + 0x36],
        x: table[at + 0x34], y: table[at + 0x35],
        height: table.readInt16LE(at + 0x30) * multiplier * terrainHeightScale,
      }
    })
    return { landmarks: selectLandmarkAnchors(landmarks, footprints), footprints, width }
  }

  private readLandmarkEntities(area: number, scanRoomModels: boolean): { checkpoints: Landmark[]; inferred: Landmark[]; entrances: Map<number, LandmarkEntrance> } {
    const roomModels = new Set(scanRoomModels ? this.checkpointRooms.flatMap(room => Object.keys(room.models)) : [])
    const modelPositions = new Map<string, [number, number][]>()
    const checkpoints = new Map<number, Landmark>()
    const entrances = new Map<number, LandmarkEntrance>()
    const bossPaths = new Set(this.landmarkTerrain?.landmarks.flatMap(landmark => landmark.entityPath ? [landmark.entityPath] : []))
    const entityKinds = new Map<number, { kind: LandmarkEntityKind; entityPath: string } | null>()
    const scanEntrances = Boolean(this.landmarkTerrain?.footprints.size)
    for (const offset of [layout.awakeEntities, layout.sleepingEntities]) {
      const header = this.read(area + offset, 16)
      if (!header) continue
      const head = Number(header.readBigUInt64LE())
      const size = Number(header.readBigUInt64LE(8))
      if (!head || size < 1 || size > maxEntityNodes) continue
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
        if (id >= 0x40000000) {
          if (!roomModels.size) continue
          const animated = this.findComponent(entity, 'Animated')
          if (!animated) continue
          const file = this.pointer(animated + layout.animatedModelFileRecord)
          const path = this.readWideString(file + 8)?.split('@', 1)[0].toLowerCase()
          if (!path || !roomModels.has(path)) continue
          const render = this.findComponent(entity, 'Render')
          const position = render ? this.read(render + layout.renderPosition, 12) : undefined
          if (!position || this.read(entity + 0x88, 4)?.readUInt32LE() !== id) continue
          const x = position.readFloatLE(0)
          const y = position.readFloatLE(4)
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue
          const positions = modelPositions.get(path) ?? []
          positions.push([x, y])
          modelPositions.set(path, positions)
          continue
        }
        if (checkpoints.has(id) || entrances.has(id)) continue
        const details = this.pointer(entity + 8)
        if (!details) continue
        let match = entityKinds.get(details)
        if (match === undefined) {
          const path = this.readWideString(details + 8)
          if (path === undefined) continue
          const entityPath = path.replace(/@\d+$/, '').toLowerCase()
          let kind: LandmarkEntityKind | null = checkpointPath.test(path) ? 'checkpoint' : null
          if (scanEntrances && !kind) {
            if (bossPaths.has(entityPath)) kind = 'boss'
            else if (arenaDoorPath.test(path)) kind = 'arena'
            else if (transitionObjectPath.test(path)) {
              // A sleeping entity may lack a live component. Check its type metadata.
              const transition = this.componentIndex(details, 'AreaTransition')
              if (transition === undefined) continue
              if (transition >= 0 && !/TownPortal|PlayerPortal/i.test(path)) kind = 'exit'
            }
          }
          match = kind ? { kind, entityPath } : null
          entityKinds.set(details, match)
        }
        if (!match) continue
        const { kind, entityPath } = match
        const render = this.findComponent(entity, 'Render')
        const position = render ? this.read(render + layout.renderPosition, 12) : undefined
        if (!position || this.read(entity + 0x88, 4)?.readUInt32LE() !== id) continue
        const x = position.readFloatLE(0)
        const y = position.readFloatLE(4)
        const height = position.readFloatLE(8)
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(height) || x <= 0 || y <= 0) continue
        const location = { gridX: x * worldToGrid, gridY: y * worldToGrid, height }
        if (kind === 'checkpoint') checkpoints.set(id, { label: '记录点', kind, ...location })
        else if (kind === 'boss') entrances.set(id, { kind, entityPath, ...location })
        else entrances.set(id, { kind, ...location })
      }
    }
    const inferred = scanRoomModels ? this.projectRoomCheckpoints(area, modelPositions) : this.roomCheckpoints
    return { checkpoints: [...checkpoints.values()], inferred, entrances }
  }

  private projectRoomCheckpoints(area: number, modelPositions: ReadonlyMap<string, readonly [number, number][]>): Landmark[] {
    const terrain = area + layout.terrain
    const header = this.read(terrain + 0x18, 40)
    const multiplier = this.read(terrain + 0x134, 2)?.readInt16LE()
    if (!header || multiplier === undefined) return []
    const width = Number(header.readBigUInt64LE(0))
    const height = Number(header.readBigUInt64LE(8))
    const first = Number(header.readBigUInt64LE(16))
    const last = Number(header.readBigUInt64LE(24))
    if (width < 1 || height < 1 || width > 500 || height > 500 || last - first !== width * height * layout.tileStride) return []
    const landmarks: Landmark[] = []
    for (const [x, y] of locateRoomCheckpoints(this.checkpointRooms, modelPositions, tileToWorld)) {
      const tileX = Math.floor(x / tileToWorld)
      const tileY = Math.floor(y / tileToWorld)
      if (tileX < 0 || tileY < 0 || tileX >= width || tileY >= height) continue
      const heightOffset = (tileY * width + tileX) * layout.tileStride + 0x30
      const tileHeight = this.read(first + heightOffset, 2)?.readInt16LE()
      if (tileHeight === undefined) continue
      landmarks.push({ label: '记录点（预估）', kind: 'checkpoint', gridX: x * worldToGrid, gridY: y * worldToGrid,
        height: tileHeight * multiplier * terrainHeightScale, estimated: true })
    }
    return landmarks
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
    if (index === undefined || index < 0) return 0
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

  private updateTargets(): void {
    const terrain = this.landmarkTerrain
    const matches = terrain && matchLandmarkEntrances(
      terrain.landmarks, this.entrances.values(), terrain.footprints, terrain.width, tileToGrid, tileToWorld,
    )
    const landmarks = [...(terrain?.landmarks ?? []), ...this.roomCheckpoints, ...this.checkpoints].filter(landmark =>
      landmark.kind !== 'checkpoint' || !landmark.estimated ||
      !this.checkpoints.some(checkpoint => gridDistance(landmark, checkpoint) <= checkpointMergeRadius))
    const targets = new Map<string, RouteTarget>()
    for (const landmark of landmarks) {
      const id = `${this.areaInstance}:${landmark.kind}:${Math.round(landmark.gridX)}:${Math.round(landmark.gridY)}:${landmark.label}`
      const entrance = 'tileIndex' in landmark ? matches?.get(landmark as TerrainLandmark) : undefined
      const target = { ...landmark, id }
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

  readFrame(pid: number, width: number, height: number, routeMode: GameRadarRouteMode, routeTarget: string, multiRoute: boolean, showOutline: boolean): RadarFrame {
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
    if (instance !== this.areaInstance) this.clearRouteTerrain()
    const mapManager = this.pointer(inGame + layout.mapManager)
    const widgets = this.resolveMapWidgets(mapManager)
    if (!widgets) return this.skipFrame('map-widget-unavailable', emptyFrame, undefined, 'warn')
    const { map, mapParent, worldMap, worldMapParent, zoom } = widgets
    const mapParentFlags = this.read(mapParent + layout.mapFlags, 4)?.readUInt32LE()
    const mapFlags = this.read(map + layout.mapFlags, 4)?.readUInt32LE()
    const worldParentFlags = this.read(worldMapParent + layout.mapFlags, 4)?.readUInt32LE()
    const worldFlags = this.read(worldMap + layout.mapFlags, 4)?.readUInt32LE()
    if (mapParentFlags === undefined || mapFlags === undefined || worldParentFlags === undefined || worldFlags === undefined) {
      return this.skipFrame('map-visibility-unavailable', emptyFrame, undefined, 'warn')
    }
    if (worldParentFlags & worldFlags & visibleFlag) return this.skipFrame('world-map-open')
    if (!(mapParentFlags & visibleFlag)) return this.skipFrame('map-closed')
    if (!(mapFlags & visibleFlag)) return this.skipFrame('map-canvas-hidden', emptyFrame, undefined, 'warn')
    if (instance !== this.areaInstance) {
      if (performance.now() < this.retryLandmarksAfter) return emptyMapFrame
      const areaId = this.readAreaId(area)
      if (!areaId) return this.skipFrame('area-id-unavailable', emptyMapFrame, undefined, 'warn')
      const rules = getLandmarkRules(areaId)
      const landmarkTerrain = rules ? this.readLandmarks(area, rules) : undefined
      if (rules && !landmarkTerrain) {
        this.retryLandmarksAfter = performance.now() + 500
        return this.skipFrame('landmark-terrain-unavailable', emptyMapFrame, { areaId }, 'warn')
      }
      if (this.pointer(inGame + layout.area) !== area ||
          this.read(area + layout.instanceHash, 4)?.readUInt32LE() !== instanceHash) return emptyMapFrame
      this.areaInstance = instance
      this.retryLandmarksAfter = 0
      this.landmarkTerrain = landmarkTerrain
      this.entrances.clear()
      this.checkpoints = []
      this.roomCheckpoints = []
      this.checkpointRooms = getCheckpointRooms(areaId)
      this.refreshCheckpointsAfter = 0
      this.player = 0
      this.render = 0
    }
    const now = performance.now()
    if (now >= this.refreshCheckpointsAfter) {
      const scanRoomModels = !this.roomCheckpoints.length && this.checkpointRooms.length > 0
      const entities = this.readLandmarkEntities(area, scanRoomModels)
      if (this.pointer(inGame + layout.area) !== area ||
          this.read(area + layout.instanceHash, 4)?.readUInt32LE() !== instanceHash) return emptyMapFrame
      this.checkpoints = entities.checkpoints
      this.roomCheckpoints = entities.inferred
      for (const [id, entrance] of this.entrances) {
        if (entrance.kind === 'boss') this.entrances.delete(id)
      }
      for (const [id, entrance] of entities.entrances) this.entrances.set(id, entrance)
      this.refreshCheckpointsAfter = now + checkpointRefreshMs
      this.updateTargets()
      if (this.diagnostics && this.diagnosticTargetCount !== this.targetOptions.length) {
        this.diagnosticTargetCount = this.targetOptions.length
        this.diagnostics.record('targets-loaded', { targets: this.targetOptions.length })
      }
    }
    if (!this.targets.length && !showOutline) {
      this.cancelRoute()
      return this.skipFrame('no-drawable-content', emptyMapFrame)
    }

    const player = this.pointer(area + layout.player)
    if (!player) return this.skipFrame('player-unavailable', emptyMapFrame, undefined, 'warn')
    if (player !== this.player || !this.render) {
      this.player = player
      this.render = this.findComponent(player, 'Render')
    }
    const position = this.read(this.render + layout.renderPosition, 12)
    const shifts = this.read(map + layout.mapShift, 16)
    if (!position || !shifts) {
      return this.skipFrame('projection-unavailable', emptyMapFrame, { playerPosition: Boolean(position), mapShift: Boolean(shifts), zoom }, 'warn')
    }
    const gridX = position.readFloatLE(0) * worldToGrid
    const gridY = position.readFloatLE(4) * worldToGrid
    const elevation = position.readFloatLE(8)
    const centerX = width / 2 + shifts.readFloatLE(0) + shifts.readFloatLE(8)
    const centerY = height / 2 + shifts.readFloatLE(4) + shifts.readFloatLE(12)
    if (![gridX, gridY, elevation, centerX, centerY].every(Number.isFinite) || gridX <= 0 || gridY <= 0) {
      return this.skipFrame('projection-unavailable', emptyMapFrame, { zoom }, 'warn')
    }
    const projection = Math.hypot(2560, 1600) * (height / 1600) * zoom * 0.187812 / 240
    const horizontal = projection * Math.cos(mapInclination)
    const vertical = projection * Math.sin(mapInclination)
    const project = (point: GridPoint, pointHeight: number): ScreenPoint => {
      const dx = point.gridX - gridX
      const dy = point.gridY - gridY
      return {
        x: Math.round(centerX + (dx - dy) * horizontal),
        y: Math.round(centerY + ((pointHeight - elevation) * worldToGrid - dx - dy) * vertical),
      }
    }
    const start = { gridX, gridY }
    const routeTargets: RouteTarget[] = []
    if (routeMode !== 'off' && this.targets.length) {
      const nearest = this.targets.slice().sort((a, b) => gridDistance(start, a) - gridDistance(start, b))
      const primary = this.targets.find(candidate => candidate.id === routeTarget) ??
        nearest.find(candidate => candidate.kind === 'exit') ?? nearest[0]
      routeTargets.push(primary)
      if (multiRoute) routeTargets.push(...nearest.filter(candidate => candidate.id !== primary.id).slice(0, gameRadarRouteLimit - 1))
    }
    for (const [id, search] of this.searches) {
      if (routeTargets.some(target => target.id === id)) continue
      search.controller.abort()
      this.searches.delete(id)
    }
    const routeStyles = new Map<string, number>()
    const drawMarkers = () => this.targets.map(({ label, kind, height: landmarkHeight, id, estimated, ...point }) => ({
      label: estimated && kind !== 'checkpoint' ? `${label}（预估）` : label,
      kind,
      selected: id === routeTargets[0]?.id,
      routeStyle: routeStyles.get(id),
      ...project(point, landmarkHeight),
    })).filter(marker => marker.x >= 0 && marker.x < width && marker.y >= 0 && marker.y < height)
    if (!routeTargets.length && !showOutline) {
      const markers = drawMarkers()
      this.diagnostics?.stage('frame-ready', { markers: markers.length, outline: false, paths: 0 })
      return { mapVisible: true, markers }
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
      return { mapVisible: true, markers: drawMarkers(), route: { origin, paths: [], message: '暂时无法读取可行走地形' } }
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
    this.diagnostics?.stage('frame-ready', { markers: markers.length, outline: Boolean(outline), paths: paths.length })
    if (this.diagnostics && paths.length && !this.diagnosticRouteReady) {
      this.diagnosticRouteReady = true
      this.diagnostics.record('route-ready', { paths: paths.length })
    }
    return { mapVisible: true, markers, outline, route: routeTargets.length ? { origin, paths, message } : undefined }
  }
}
