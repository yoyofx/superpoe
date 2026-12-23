import { walkable, type WalkGrid } from './gameRadarPath.js'

// Keep normal story maps at full grid resolution. Larger composite areas fall
// back to a coarser sample only after 2048 cells on their longest side.
const maxSampleSide = 2048
const maxSegments = 40_000

type Point = { x: number; y: number }
export type RadarOutline = { rings: number[][]; radius: number }

// Marching squares edges, ordered top, right, bottom, left. In saddle cells,
// keep the two walkable corners separate, as the route planner does.
const contourEdges = [
  [], [0, 3], [1, 0], [1, 3], [2, 1], [0, 3, 2, 1], [2, 0], [2, 3],
  [3, 2], [0, 2], [1, 0, 3, 2], [1, 2], [3, 1], [0, 1], [3, 0], [],
]

/** Trace closed rings in the radar's map plane, before zoom and pan. */
export function buildRadarOutline(grid: WalkGrid, getElevation: (x: number, y: number) => number): RadarOutline {
  let step = Math.max(1, Math.ceil(Math.max(grid.width, grid.height) / maxSampleSide))
  for (;;) {
    const rings = traceRings(grid, getElevation, step)
    if (rings) return { rings, radius: 0.9 * step }
    step *= 2
  }
}

function sampleCenter(index: number, size: number, step: number): number {
  const start = (index - 1) * step
  const end = Math.min(size, start + step)
  return (start + end - 1) / 2
}

function edgePosition(index: number, size: number, step: number): number {
  if (index === 0) return -0.5
  if (index * step >= size) return size - 0.5
  return (sampleCenter(index, size, step) + sampleCenter(index + 1, size, step)) / 2
}

function traceRings(grid: WalkGrid, getElevation: (x: number, y: number) => number, step: number): number[][] | undefined {
  const width = Math.ceil(grid.width / step)
  const height = Math.ceil(grid.height / step)
  const stride = width + 2
  // An empty border lets contours close even where walkability reaches the map edge.
  const elevations = new Float32Array(stride * (height + 2)).fill(NaN)
  for (let row = 1; row <= height; row++) {
    const y = Math.round(sampleCenter(row, grid.height, step))
    for (let col = 1; col <= width; col++) {
      const x = Math.round(sampleCenter(col, grid.width, step))
      if (walkable(grid, x, y)) elevations[row * stride + col] = getElevation(x, y)
    }
  }

  const nextEdge = new Map<number, number>()
  for (let row = 0; row <= height; row++) {
    for (let col = 0; col <= width; col++) {
      const corner = row * stride + col
      const corners = Number(!Number.isNaN(elevations[corner])) |
        (Number(!Number.isNaN(elevations[corner + 1])) << 1) |
        (Number(!Number.isNaN(elevations[corner + stride + 1])) << 2) |
        (Number(!Number.isNaN(elevations[corner + stride])) << 3)
      const edges = contourEdges[corners]
      if (!edges.length) continue
      // Each vertex is the midpoint of a shared sample edge. The low bit marks a vertical edge.
      const ids = [corner * 2, (corner + 1) * 2 + 1, (corner + stride) * 2, corner * 2 + 1]
      for (let i = 0; i < edges.length; i += 2) nextEdge.set(ids[edges[i]], ids[edges[i + 1]])
      if (nextEdge.size > maxSegments) return
    }
  }

  const rings: number[][] = []
  for (const start of nextEdge.keys()) {
    const points: Point[] = []
    let edge: number | undefined = start
    while (edge !== undefined) {
      const sample = edge >> 1
      const col = sample % stride
      const row = Math.floor(sample / stride)
      const vertical = (edge & 1) !== 0
      const x = vertical ? sampleCenter(col, grid.width, step) : edgePosition(col, grid.width, step)
      const y = vertical ? edgePosition(row, grid.height, step) : sampleCenter(row, grid.height, step)
      const elevation = elevations[sample]
      const z = Number.isNaN(elevation) ? elevations[sample + (vertical ? stride : 1)] : elevation
      points.push({ x: x - y, y: -x - y + z })
      const next: number | undefined = nextEdge.get(edge)
      nextEdge.delete(edge)
      if (next === start) {
        rings.push(simplifyRing(points, 0.55 * step).flatMap(({ x, y }) => [x, y]))
        break
      }
      edge = next
    }
  }
  return rings
}

function simplifyRing(points: Point[], tolerance: number): Point[] {
  if (points.length <= 4) return points
  const last = points.length
  const closed = [...points, points[0]]
  let farthest = 1
  let maxDistance = 0
  for (let i = 1; i < last; i++) {
    const distance = Math.hypot(points[i].x - points[0].x, points[i].y - points[0].y)
    if (distance <= maxDistance) continue
    farthest = i
    maxDistance = distance
  }

  // Simplify both arcs independently so the repeated endpoint cannot collapse the ring.
  const keep = new Uint8Array(last)
  keep[0] = keep[farthest] = 1
  const pending = [[0, farthest], [farthest, last]]
  const squaredTolerance = tolerance * tolerance
  while (pending.length) {
    const [start, end] = pending.pop()!
    const from = closed[start]
    const to = closed[end]
    const dx = to.x - from.x
    const dy = to.y - from.y
    const lengthSquared = dx * dx + dy * dy
    let maxDistanceSquared = squaredTolerance
    let next = 0
    for (let i = start + 1; i < end; i++) {
      const x = points[i].x - from.x
      const y = points[i].y - from.y
      const fraction = lengthSquared ? Math.max(0, Math.min(1, (x * dx + y * dy) / lengthSquared)) : 0
      const distanceSquared = (x - fraction * dx) ** 2 + (y - fraction * dy) ** 2
      if (distanceSquared <= maxDistanceSquared) continue
      maxDistanceSquared = distanceSquared
      next = i
    }
    if (next) {
      keep[next] = 1
      pending.push([start, next], [next, end])
    }
  }

  const simplified = points.filter((_, index) => keep[index])
  return simplified.length >= 4 ? simplified : points
}
