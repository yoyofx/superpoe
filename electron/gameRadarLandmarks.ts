import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export type LandmarkDetails = { label: string; kind: 'exit' | 'reward' | 'checkpoint' }

type Point = readonly [number, number]
export type CheckpointRoom = {
  id: string
  checkpoint: Point
  models: Readonly<Record<string, Point>>
  alignedOrigin?: boolean
}

type TerrainPlacement = { tileSize: Point; gridOffset: Point }
type LandmarkRule = LandmarkDetails & { checkpointPlacement?: TerrainPlacement; entityPath?: string; refinesOrigin?: true }
type LandmarkRules = Readonly<Record<string, LandmarkRule | undefined>>
type LandmarkCatalog = {
  overridesByArea: Readonly<Record<string, LandmarkRules | undefined>>
  localRulesByArea: Readonly<Record<string, LandmarkRules | undefined>>
  alternateAreaIds: Readonly<Record<string, string | undefined>>
  checkpointRoomsByArea?: Readonly<Record<string, readonly CheckpointRoom[] | undefined>>
}

let catalog: LandmarkCatalog | null | undefined
let bundledRules: Map<string, LandmarkRules> | undefined
let gameHelperRules: Map<string, LandmarkRules> | undefined
let packagedGameHelperRules: Map<string, LandmarkRules> | undefined

export function normalizeLandmarkTerrainPath(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase().replace(/\.tdtx$/, '.tdt')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isLandmarkRule(value: unknown): value is LandmarkRule {
  if (!isRecord(value) || typeof value.label !== 'string' ||
      (value.kind !== 'exit' && value.kind !== 'reward' && value.kind !== 'checkpoint')) return false
  const entityPath = value.entityPath
  if (entityPath !== undefined && (value.kind !== 'reward' || typeof entityPath !== 'string' ||
      !/^metadata\/monsters\/[^@]+$/i.test(entityPath))) return false
  const placement = value.checkpointPlacement
  return placement === undefined || (value.kind === 'checkpoint' && isRecord(placement) &&
    isPoint(placement.tileSize) && placement.tileSize.every(size => Number.isInteger(size) && size > 0) && isPoint(placement.gridOffset))
}

function isPoint(value: unknown): value is Point {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
}

function isCheckpointRoom(value: unknown): value is CheckpointRoom {
  if (!isRecord(value) || typeof value.id !== 'string' || !isPoint(value.checkpoint) || !isRecord(value.models)) return false
  if (value.alignedOrigin !== undefined && typeof value.alignedOrigin !== 'boolean') return false
  const points = Object.values(value.models)
  return points.length >= (value.alignedOrigin ? 1 : 2) && points.every(isPoint)
}

function isLandmarkCatalog(value: unknown): value is LandmarkCatalog {
  if (!isRecord(value) || !isRecord(value.alternateAreaIds)) return false
  const { overridesByArea, localRulesByArea, alternateAreaIds, checkpointRoomsByArea } = value
  if (checkpointRoomsByArea !== undefined && (!isRecord(checkpointRoomsByArea) ||
      !Object.values(checkpointRoomsByArea).every(rooms => Array.isArray(rooms) && rooms.every(isCheckpointRoom)))) return false
  return [overridesByArea, localRulesByArea].every(areas =>
    isRecord(areas) && Object.values(areas).every(rules => isRecord(rules) && Object.values(rules).every(isLandmarkRule))) &&
    Object.values(alternateAreaIds).every(areaId => typeof areaId === 'string')
}

function bundledRadarFile(filename: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'story-guide', 'map-radar', filename)
    : join(app.getAppPath(), 'src', 'data', 'storyGuide', 'map-radar', filename)
}

function loadLandmarkCatalog(): LandmarkCatalog | null {
  if (catalog !== undefined) return catalog
  const file = bundledRadarFile('landmark-overrides.json')
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (!isLandmarkCatalog(data)) throw new Error('Invalid landmark overrides format')
    catalog = data
  } catch (error) {
    console.warn('[Map radar] Could not load landmark overrides:', file, error)
    catalog = null
  }
  return catalog
}

function terrainRuleKey(rawKey: string): string | undefined {
  const match = /^(Metadata[\\/]Terrain[\\/].+\.tdtx?)(?::|x:)(\d{1,3})-y:(\d{1,3})$/i.exec(rawKey)
  if (!match) return
  const [, path, rawX, rawY] = match
  const x = Number(rawX)
  const y = Number(rawY)
  if (x <= 255 && y <= 255) return `${normalizeLandmarkTerrainPath(path)}/${x}/${y}`
}

function terrainPathForRule(key: string): string {
  return key.slice(0, key.lastIndexOf('/', key.lastIndexOf('/') - 1))
}

function loadTerrainRules(file: string, optional = false): Map<string, LandmarkRules> {
  const areas = new Map<string, LandmarkRules>()
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    if (!isRecord(data)) throw new Error('Invalid terrain rules format')
    for (const [area, rules] of Object.entries(data)) {
      if (!isRecord(rules)) continue
      const parsed: Record<string, LandmarkRule> = Object.create(null)
      for (const [rawKey, label] of Object.entries(rules)) {
        const key = terrainRuleKey(rawKey)
        if (!key || typeof label !== 'string' || !label.trim()) continue
        const path = terrainPathForRule(key)
        const kind = /(?:^|[/_])area_?transitions?(?:[/_]|\d|\.)/.test(path) ? 'exit' : 'reward'
        parsed[key] = { label: label.trim().slice(0, 160), kind }
      }
      if (Object.keys(parsed).length) areas.set(area, parsed)
    }
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[Map radar] Could not load terrain rules:', file, error)
    }
  }
  return areas
}

export function getCheckpointRooms(areaId: string): readonly CheckpointRoom[] {
  return loadLandmarkCatalog()?.checkpointRoomsByArea?.[areaId] ?? []
}

const roomOrientations = [
  ([x, y]: Point): Point => [x, y],
  ([x, y]: Point): Point => [-y, x],
  ([x, y]: Point): Point => [-x, -y],
  ([x, y]: Point): Point => [y, -x],
  ([x, y]: Point): Point => [-x, y],
  ([x, y]: Point): Point => [-y, -x],
  ([x, y]: Point): Point => [x, -y],
  ([x, y]: Point): Point => [y, x],
]
const modelTolerance = 4 // world units, smaller than one grid cell

// Terrain rotation selectors share this orientation order with the room transforms above.
export function terrainGridOffset(placement: TerrainPlacement, rotation: number, tileToGrid: number): Point | undefined {
  const orient = roomOrientations[rotation]
  if (!orient) return
  const [x, y] = orient(placement.gridOffset)
  const [width, height] = orient(placement.tileSize)
  return [x - Math.min(width, 0) * tileToGrid, y - Math.min(height, 0) * tileToGrid]
}

export function locateRoomCheckpoints(
  rooms: readonly CheckpointRoom[],
  positions: ReadonlyMap<string, readonly Point[]>,
  tileSize: number,
): Point[] {
  const matches = new Map<string, Point>()
  const ambiguous = new Set<string>()
  for (const room of rooms) {
    const [[firstModel, firstPoint], ...otherModels] = Object.entries(room.models)
    for (const [anchorX, anchorY] of positions.get(firstModel) ?? []) {
      for (const orient of roomOrientations) {
        const [firstX, firstY] = orient(firstPoint)
        const originX = anchorX - firstX
        const originY = anchorY - firstY
        if (room.alignedOrigin && [originX, originY].some(value =>
          Math.abs(value - Math.round(value / tileSize) * tileSize) > modelTolerance)) continue
        if (!otherModels.every(([model, localPoint]) => {
          const [x, y] = orient(localPoint)
          return positions.get(model)?.some(([px, py]) => Math.hypot(px - x - originX, py - y - originY) <= modelTolerance)
        })) continue
        const [x, y] = orient(room.checkpoint)
        const point: Point = [originX + x, originY + y]
        const previous = matches.get(room.id)
        if (previous && Math.hypot(previous[0] - point[0], previous[1] - point[1]) > modelTolerance) ambiguous.add(room.id)
        matches.set(room.id, point)
      }
    }
  }
  return [...matches].filter(([id]) => !ambiguous.has(id)).map(([, point]) => point)
}

export function getLandmarkRules(areaId: string): LandmarkRules | undefined {
  const data = loadLandmarkCatalog()
  const aliases = data?.alternateAreaIds
  const ruleAreaId = aliases && Object.prototype.hasOwnProperty.call(aliases, areaId) ? aliases[areaId] ?? areaId : areaId
  bundledRules ??= loadTerrainRules(bundledRadarFile('CustomLandmarks.json'))
  gameHelperRules ??= loadTerrainRules(join(app.getPath('userData'), 'game-overlays', 'important_tgt_files.txt'), true)
  packagedGameHelperRules ??= loadTerrainRules(bundledRadarFile('important_tgt_files.txt'), true)
  const rules: Record<string, LandmarkRule | undefined> = Object.create(null)
  for (const scope of new Set(['*', 'common', ruleAreaId, areaId])) {
    const base = bundledRules.get(scope) ?? {}
    const imported = gameHelperRules.get(scope) ?? packagedGameHelperRules.get(scope) ?? {}
    const baseKeys = Object.keys(base)
    const importedKeys = Object.keys(imported)
    const importedCounts = new Map<string, number>()
    for (const key of importedKeys) {
      const path = terrainPathForRule(key)
      importedCounts.set(path, (importedCounts.get(path) ?? 0) + 1)
    }
    const fallbackPaths = new Set<string>()
    for (const key of baseKeys) {
      const path = terrainPathForRule(key)
      if (!importedCounts.has(path)) rules[key] = base[key]
      else if (key.endsWith('/0/0') && !imported[key] && importedCounts.get(path) === 1 &&
          baseKeys.filter(candidate => terrainPathForRule(candidate) === path).length === 1) {
        rules[key] = base[key]
        fallbackPaths.add(path)
      }
    }
    for (const key of importedKeys) {
      const rule = imported[key]
      if (rule) rules[key] = fallbackPaths.has(terrainPathForRule(key)) ? { ...rule, refinesOrigin: true } : rule
    }
  }
  const overrides = { ...data?.overridesByArea[ruleAreaId], ...data?.overridesByArea[areaId] }
  const normalizedOverrides = new Map(Object.entries(overrides).map(([key, rule]) =>
    [terrainRuleKey(key) ?? normalizeLandmarkTerrainPath(key), rule]))
  for (const [key, rule] of Object.entries(rules)) {
    const override = normalizedOverrides.get(key) ?? normalizedOverrides.get(terrainPathForRule(key))
    if (override) rules[key] = { ...rule, ...override }
  }
  const local = { ...data?.localRulesByArea[ruleAreaId], ...data?.localRulesByArea[areaId] }
  for (const [rawKey, rule] of Object.entries(local)) {
    const key = terrainRuleKey(rawKey)
    if (key) rules[key] = rule
  }
  return Object.keys(rules).length ? rules : undefined
}

export type LandmarkPosition = { gridX: number; gridY: number; height: number }
export type LandmarkEntrance = LandmarkPosition & ({ kind: 'exit' | 'arena' } | { kind: 'boss'; entityPath: string })
export type TerrainLandmark = LandmarkDetails & LandmarkPosition & Pick<LandmarkRule, 'entityPath' | 'refinesOrigin'> & {
  tileIndex: number
  estimated?: boolean
  approachRadius?: number
}
export type LandmarkFootprint = { id: number; height: number }

type FootprintTile = { file: number; rotation: number; x: number; y: number; height: number }

export function indexLandmarkFootprints(width: number, height: number, seeds: readonly number[], tileAt: (index: number) => FootprintTile): Map<number, LandmarkFootprint> {
  const footprints = new Map<number, LandmarkFootprint>()
  for (const seed of seeds) {
    if (footprints.has(seed)) continue
    const seedTile = tileAt(seed)
    footprints.set(seed, { id: seed, height: seedTile.height })
    const pending = [seed]
    while (pending.length) {
      const index = pending.pop()!
      const column = index % width
      const tile = tileAt(index)
      const neighbors = [
        column > 0 ? index - 1 : -1,
        column + 1 < width ? index + 1 : -1,
        index - width,
        index + width,
      ]
      for (const next of neighbors) {
        if (next < 0 || next >= width * height || footprints.has(next)) continue
        const candidate = tileAt(next)
        // Neighboring subtiles of a placement advance one local index, regardless of rotation.
        if (candidate.file !== tile.file || candidate.rotation !== tile.rotation ||
            Math.abs(candidate.x - tile.x) + Math.abs(candidate.y - tile.y) !== 1) continue
        footprints.set(next, { id: seed, height: candidate.height })
        pending.push(next)
      }
    }
  }
  return footprints
}

export function selectLandmarkAnchors(
  landmarks: TerrainLandmark[],
  footprints: ReadonlyMap<number, LandmarkFootprint>,
): TerrainLandmark[] {
  const refinedFootprints = new Set<number>()
  for (const landmark of landmarks) {
    const footprint = footprints.get(landmark.tileIndex)
    if (landmark.refinesOrigin && footprint) refinedFootprints.add(footprint.id)
  }
  if (!refinedFootprints.size) return landmarks
  return landmarks.filter(landmark => {
    const footprint = footprints.get(landmark.tileIndex)
    return landmark.kind === 'checkpoint' || landmark.refinesOrigin || !footprint || !refinedFootprints.has(footprint.id)
  })
}

export function matchLandmarkEntrances(
  landmarks: readonly TerrainLandmark[],
  entrances: Iterable<LandmarkEntrance>,
  footprints: ReadonlyMap<number, LandmarkFootprint>,
  tileWidth: number,
  tileSize: number,
  heightTolerance: number,
): Map<TerrainLandmark, LandmarkEntrance> {
  const anchors = new Map<string, TerrainLandmark | null>()
  for (const landmark of landmarks) {
    if (landmark.kind === 'checkpoint') continue
    const footprint = footprints.get(landmark.tileIndex)
    if (!footprint) continue
    const types = [landmark.kind === 'exit' ? 'exit' : 'arena']
    if (landmark.entityPath) types.push(`boss:${landmark.entityPath}`)
    for (const type of types) {
      const key = `${footprint.id}:${type}`
      anchors.set(key, anchors.has(key) ? null : landmark)
    }
  }

  const candidates = new Map<string, LandmarkEntrance | null>()
  for (const entrance of entrances) {
    const tileX = Math.floor(entrance.gridX / tileSize)
    const tileY = Math.floor(entrance.gridY / tileSize)
    if (tileX < 0 || tileX >= tileWidth || tileY < 0) continue
    const footprint = footprints.get(tileY * tileWidth + tileX)
    if (!footprint || Math.abs(footprint.height - entrance.height) > heightTolerance) continue
    const type = entrance.kind === 'boss' ? `boss:${entrance.entityPath}` : entrance.kind
    const key = `${footprint.id}:${type}`
    if (anchors.get(key)) candidates.set(key, candidates.has(key) ? null : entrance)
  }
  const matches = new Map<TerrainLandmark, LandmarkEntrance>()
  for (const [key, entrance] of candidates) {
    const landmark = anchors.get(key)
    if (landmark && entrance && (entrance.kind === 'boss' || !matches.has(landmark))) {
      matches.set(landmark, entrance)
    }
  }
  return matches
}
