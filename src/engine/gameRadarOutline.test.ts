import { describe, expect, it } from 'vitest'
import { buildRadarOutline } from '../../electron/gameRadarOutline.js'
import type { WalkGrid } from '../../electron/gameRadarPath.js'

function makeGrid(rows: string[]): WalkGrid {
  const width = rows[0].length
  const height = rows.length
  const stride = Math.ceil(width / 2) + 1
  const cells = new Uint8Array(stride * height)
  rows.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      if (row[x] === '#') cells[y * stride + (x >> 1)] |= 1 << ((x & 1) * 4)
    }
  })
  return { width, height, stride, cells }
}

function ringPoints(ring: number[]): [number, number][] {
  const points: [number, number][] = []
  for (let i = 0; i < ring.length; i += 2) points.push([ring[i], ring[i + 1]])
  return points
}

describe('map radar outline', () => {
  it('closes a room at the half-cell boundaries of the map', () => {
    const { rings, radius } = buildRadarOutline(makeGrid(['###', '###']), () => 0)
    expect(rings).toHaveLength(1)
    const points = ringPoints(rings[0])
    const xs = points.map(([u, v]) => (u - v) / 2)
    const ys = points.map(([u, v]) => -(u + v) / 2)
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([-0.5, 2.5, -0.5, 1.5])
    expect(radius).toBeGreaterThan(0)
  })

  it('straightens a staircase boundary into long diagonal edges', () => {
    const rows = Array.from({ length: 40 }, (_, y) => '.'.repeat(y) + '#'.repeat(6) + '.'.repeat(39 - y))
    const { rings } = buildRadarOutline(makeGrid(rows), () => 0)
    expect(rings).toHaveLength(1)
    const points = ringPoints(rings[0])
    expect(points.length).toBeLessThanOrEqual(8)
    const longWalls = points.filter(([x, y], index) => {
      const [nextX, nextY] = points[(index + 1) % points.length]
      return x === nextX && Math.abs(y - nextY) > 70
    })
    expect(longWalls).toHaveLength(2)
  })

  it('keeps interior obstacles and disconnected rooms as separate rings', () => {
    const { rings } = buildRadarOutline(makeGrid(['###..##', '#.#..##', '###....']), () => 0)
    expect(rings).toHaveLength(3)
    expect(rings.some(ring => ring.length === 8)).toBe(true)
  })

  it('keeps single-cell obstacles on larger maps instead of dropping them during resampling', () => {
    const rows = Array.from({ length: 500 }, () => '#'.repeat(500))
    rows[250] = `${'#'.repeat(250)}.${'#'.repeat(249)}`
    const { rings } = buildRadarOutline(makeGrid(rows), () => 0)
    expect(rings).toHaveLength(2)
  })

  it('keeps a narrow passage connected and diagonal-only contacts separate', () => {
    const connected = buildRadarOutline(makeGrid(['###.###', '#######', '###.###']), () => 0)
    const separated = buildRadarOutline(makeGrid(['#.', '.#']), () => 0)
    expect(connected.rings).toHaveLength(1)
    expect(separated.rings).toHaveLength(2)
  })

  it('keeps terrain elevation in the projected rings', () => {
    const grid = makeGrid(['##'])
    const flat = buildRadarOutline(grid, () => 0).rings[0]
    const stepped = buildRadarOutline(grid, x => x * 10).rings[0]
    expect(stepped.every(Number.isFinite)).toBe(true)
    expect(Math.max(...ringPoints(stepped).map(([, y]) => y)) - Math.max(...ringPoints(flat).map(([, y]) => y))).toBeGreaterThan(8)
  })

  it('bounds the point count on densely fragmented terrain', () => {
    const rows = Array.from({ length: 320 }, (_, y) => (y % 2 ? '.#' : '#.').repeat(160))
    const { rings } = buildRadarOutline(makeGrid(rows), () => 0)
    expect(rings.length).toBeGreaterThan(0)
    expect(rings.reduce((count, ring) => count + ring.length / 2, 0)).toBeLessThanOrEqual(20_000)
  })
})
