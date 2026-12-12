import { setImmediate as yieldToMain } from 'node:timers/promises'

export type GridPoint = { gridX: number; gridY: number }
export type WalkGrid = { width: number; height: number; stride: number; cells: Uint8Array }

type RouteDestination = GridPoint & { approachRadius?: number }

type SearchNode = { cell: number; cost: number; score: number; closed?: boolean; parent?: SearchNode }

class SearchQueue {
  private readonly nodes: SearchNode[] = []

  push(node: SearchNode): void {
    const nodes = this.nodes
    let index = nodes.length
    nodes.push(node)
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (nodes[parent].score <= node.score) break
      nodes[index] = nodes[parent]
      index = parent
    }
    nodes[index] = node
  }

  pop(): SearchNode | undefined {
    const nodes = this.nodes
    const first = nodes[0]
    const last = nodes.pop()
    if (!last || !nodes.length) return first
    let index = 0
    while (index * 2 + 1 < nodes.length) {
      let child = index * 2 + 1
      if (child + 1 < nodes.length && nodes[child + 1].score < nodes[child].score) child++
      if (last.score <= nodes[child].score) break
      nodes[index] = nodes[child]
      index = child
    }
    nodes[index] = last
    return first
  }
}

const steps = [
  [1, 0], [0, 1], [-1, 0], [0, -1],
  [1, 1], [-1, 1], [-1, -1], [1, -1],
] as const
const diagonalCost = Math.SQRT2
const maxVisits = 1_500_000

export function walkable(grid: WalkGrid, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) return false
  const packed = grid.cells[y * grid.stride + (x >> 1)]
  return ((packed >> ((x & 1) * 4)) & 15) !== 0
}

function canStep(grid: WalkGrid, x: number, y: number, dx: number, dy: number): boolean {
  return walkable(grid, x + dx, y + dy) &&
    (!dx || !dy || (walkable(grid, x + dx, y) && walkable(grid, x, y + dy)))
}

export function canWalkLine(grid: WalkGrid, from: GridPoint, to: GridPoint): boolean {
  let x = Math.round(from.gridX)
  let y = Math.round(from.gridY)
  const targetX = Math.round(to.gridX)
  const targetY = Math.round(to.gridY)
  const dx = Math.abs(targetX - x)
  const dy = Math.abs(targetY - y)
  const stepX = x < targetX ? 1 : -1
  const stepY = y < targetY ? 1 : -1
  let error = dx - dy
  if (!walkable(grid, x, y) || !walkable(grid, targetX, targetY)) return false
  while (x !== targetX || y !== targetY) {
    const twice = 2 * error
    const moveX = twice > -dy ? stepX : 0
    const moveY = twice < dx ? stepY : 0
    if (!canStep(grid, x, y, moveX, moveY)) return false
    if (moveX) error -= dy
    if (moveY) error += dx
    x += moveX
    y += moveY
  }
  return true
}

function gridDistance(dx: number, dy: number): number {
  return Math.max(dx, dy) + (diagonalCost - 1) * Math.min(dx, dy)
}

function closestWalkableDistance(grid: WalkGrid, x: number, y: number, radius: number): number {
  let closest = Infinity
  for (let row = Math.max(0, y - radius); row <= Math.min(grid.height - 1, y + radius); row++) {
    for (let column = Math.max(0, x - radius); column <= Math.min(grid.width - 1, x + radius); column++) {
      const distance = gridDistance(Math.abs(column - x), Math.abs(row - y))
      if (distance <= radius && distance < closest && walkable(grid, column, row)) closest = distance
    }
  }
  return closest
}

function reconstructPath(node: SearchNode, width: number): GridPoint[] {
  const path: GridPoint[] = []
  for (let step: SearchNode | undefined = node; step; step = step.parent) {
    path.push({ gridX: step.cell % width, gridY: Math.floor(step.cell / width) })
  }
  return path.reverse()
}

/** A* on the static terrain grid. Yield in slices so overlay and IPC updates stay responsive. */
export async function findRadarPath(grid: WalkGrid, from: GridPoint, to: RouteDestination, signal: AbortSignal): Promise<GridPoint[] | undefined> {
  const startX = Math.round(from.gridX)
  const startY = Math.round(from.gridY)
  const goalX = Math.round(to.gridX)
  const goalY = Math.round(to.gridY)
  if (signal.aborted || !walkable(grid, startX, startY) || goalX < 0 || goalY < 0 || goalX >= grid.width || goalY >= grid.height) return
  const distance = (x: number, y: number) => gridDistance(Math.abs(x - goalX), Math.abs(y - goalY))
  const approachRadius = to.approachRadius
  const goalRadius = walkable(grid, goalX, goalY) ? 0
    : approachRadius === undefined ? 35 : closestWalkableDistance(grid, goalX, goalY, approachRadius)
  if (!Number.isFinite(goalRadius)) return
  const start: SearchNode = { cell: startY * grid.width + startX, cost: 0, score: 0 }
  const queue = new SearchQueue()
  const visited = new Map<number, SearchNode>([[start.cell, start]])
  queue.push(start)
  let closestApproach: SearchNode | undefined
  let closestDistance = Infinity
  let sliceEnd = performance.now() + 4
  for (let visit = 0; visit < maxVisits; visit++) {
    if (signal.aborted) return
    if ((visit & 255) === 0 && performance.now() >= sliceEnd) {
      await yieldToMain()
      if (signal.aborted) return
      sliceEnd = performance.now() + 4
    }
    const node = queue.pop()
    if (!node) break
    if (visited.get(node.cell) !== node) continue
    node.closed = true
    const x = node.cell % grid.width
    const y = Math.floor(node.cell / grid.width)
    const gap = distance(x, y)
    if (gap <= goalRadius) return reconstructPath(node, grid.width)
    // The geometrically closest cells can be on a disconnected island. Remember the
    // closest cell actually reached by the search in case the preferred goal is unreachable.
    if (approachRadius !== undefined && gap <= approachRadius && gap < closestDistance) {
      closestApproach = node
      closestDistance = gap
    }
    for (const [dx, dy] of steps) {
      if (!canStep(grid, x, y, dx, dy)) continue
      const cell = node.cell + dy * grid.width + dx
      const cost = node.cost + (dx && dy ? diagonalCost : 1)
      const previous = visited.get(cell)
      if (previous && (previous.closed || previous.cost <= cost)) continue
      const remaining = Math.max(0, distance(x + dx, y + dy) - goalRadius)
      const step = { cell, cost, score: cost + remaining * 1.6, parent: node }
      visited.set(cell, step)
      queue.push(step)
    }
  }
  return closestApproach && reconstructPath(closestApproach, grid.width)
}
