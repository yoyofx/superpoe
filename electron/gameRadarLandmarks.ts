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

type CheckpointPlacement = { tileSize: Point; gridOffset: Point }
type LandmarkRule = LandmarkDetails & { checkpointPlacement?: CheckpointPlacement }
type LandmarkRules = Readonly<Record<string, LandmarkRule | undefined>>
type LandmarkCatalog = {
  rulesByArea: Readonly<Record<string, LandmarkRules | undefined>>
  alternateAreaIds: Readonly<Record<string, string | undefined>>
  checkpointRoomsByArea?: Readonly<Record<string, readonly CheckpointRoom[] | undefined>>
}

let catalog: LandmarkCatalog | null | undefined

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isLandmarkRule(value: unknown): value is LandmarkRule {
  if (!isRecord(value) || typeof value.label !== 'string' ||
      (value.kind !== 'exit' && value.kind !== 'reward' && value.kind !== 'checkpoint')) return false
  const placement = value.checkpointPlacement
  if (placement === undefined) return true
  return value.kind === 'checkpoint' && isRecord(placement) && isPoint(placement.tileSize) &&
    placement.tileSize.every(size => Number.isInteger(size) && size > 0) && isPoint(placement.gridOffset)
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
  if (!isRecord(value) || !isRecord(value.rulesByArea) || !isRecord(value.alternateAreaIds)) return false

  const { rulesByArea, alternateAreaIds, checkpointRoomsByArea } = value
  if (checkpointRoomsByArea !== undefined && (!isRecord(checkpointRoomsByArea) ||
      !Object.values(checkpointRoomsByArea).every(rooms => Array.isArray(rooms) && rooms.every(isCheckpointRoom)))) return false
  return Object.values(rulesByArea).every(rules => isRecord(rules) && Object.values(rules).every(isLandmarkRule)) &&
    Object.values(alternateAreaIds).every(areaId => typeof areaId === 'string' && Object.hasOwn(rulesByArea, areaId))
}

function loadLandmarkCatalog(): LandmarkCatalog | null {
  if (catalog !== undefined) return catalog

  const directory = app.isPackaged
    ? join(process.resourcesPath, 'story-guide', 'map-radar')
    : join(app.getAppPath(), 'src', 'data', 'storyGuide', 'map-radar')
  const filePath = join(directory, 'landmarks.json')

  try {
    const data: unknown = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''))
    if (!isLandmarkCatalog(data)) throw new Error('Invalid landmark catalog format')
    catalog = data
  } catch (error) {
    console.warn('[Map radar] Could not load landmark rules:', filePath, error)
    catalog = null
  }

  return catalog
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
export function checkpointGridOffset(placement: CheckpointPlacement, rotation: number, tileToGrid: number): Point | undefined {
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
  if (!data) return undefined

  const { alternateAreaIds, rulesByArea } = data
  const ruleAreaId = Object.hasOwn(alternateAreaIds, areaId) ? alternateAreaIds[areaId] ?? areaId : areaId
  return Object.hasOwn(rulesByArea, ruleAreaId) ? rulesByArea[ruleAreaId] : undefined
}
