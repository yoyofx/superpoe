import { describe, expect, it } from 'vitest'
import { canWalkLine, findRadarPath, type GridPoint, type WalkGrid } from '../../electron/gameRadarPath.js'

function gridWithRow(width: number, islands: number[] = []): WalkGrid {
  const stride = Math.ceil(width / 2)
  const cells = new Uint8Array(stride * 3)
  for (const x of islands) cells[x >> 1] |= 1 << ((x & 1) * 4)
  for (let x = 0; x <= 20; x++) cells[stride + (x >> 1)] |= 1 << ((x & 1) * 4)
  return { width, height: 3, stride, cells }
}

const start = { gridX: 0, gridY: 1 }
const endOfRow = { gridX: 20, gridY: 1 }

function find(grid: WalkGrid, gridX: number, gridY: number, approachRadius?: number) {
  return findRadarPath(grid, start, { gridX, gridY, approachRadius }, new AbortController().signal)
}

function endpoint(path: GridPoint[] | undefined) {
  return path?.[path.length - 1]
}

describe('map radar route to a landmark', () => {
  it('reaches the original destination if it is walkable and connected', async () => {
    const path = await find(gridWithRow(220), 15, 1, 184)
    expect(endpoint(path)).toEqual({ gridX: 15, gridY: 1 })
  })

  it('routes to the closest reachable cell for an anchor more than 35 cells from terrain', async () => {
    const grid = gridWithRow(220)
    const path = await find(grid, 182, 1, 184)
    expect(endpoint(path)).toEqual(endOfRow)
    expect(path?.every((point, index) => index === 0 || canWalkLine(grid, path[index - 1], point))).toBe(true)
    expect(await find(grid, 182, 1)).toBeUndefined()
  })

  it('uses the nearest connected approach when an island is closer to the anchor', async () => {
    const grid = gridWithRow(220, [47, 48, 49])
    expect(endpoint(await find(grid, 50, 0, 184))).toEqual(endOfRow)
    expect(endpoint(await find(grid, 49, 0, 184))).toEqual(endOfRow)
  })

  it('rejects routes when the closest reachable cell is outside the allowed radius', async () => {
    expect(await find(gridWithRow(220, [208]), 209, 1, 184)).toBeUndefined()
  })
})
