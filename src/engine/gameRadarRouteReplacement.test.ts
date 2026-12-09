import { setImmediate } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'
import { GameRadarMemory } from '../../electron/gameRadarMemory.js'

vi.mock('koffi', () => ({ default: { load: () => ({ func: vi.fn() }) } }))

const player = { gridX: 1, gridY: 0 }
const target = { id: 'exit', label: 'Exit', kind: 'exit' as const, gridX: 23, gridY: 0, height: 0 }
const separatedPlayer = { gridX: 1, gridY: 2 }

function terrainWithWall(connected: boolean) {
  const cells = new Uint8Array(36)
  cells.fill(0x11, 0, 12)
  cells.fill(0x11, 24)
  if (connected) cells[23] = 0x10
  return { grid: { cells, width: 24, height: 3, stride: 12 }, tiles: Buffer.alloc(0), tileWidth: 1, multiplier: 1 }
}

describe('map radar route replacement', () => {
  it('keeps the last path during replanning and reconnects when the replacement is ready', async () => {
    const radar = new GameRadarMemory()
    const terrain = terrainWithWall(true)
    radar['walkRoute'](terrain, player, target)
    await setImmediate()
    const previous = radar['walkRoute'](terrain, player, target)
    expect(previous.detached).toBe(false)
    expect(previous.path?.[0]).toEqual(player)

    const replanning = radar['walkRoute'](terrain, separatedPlayer, target)
    expect(replanning.path).toEqual(previous.path)
    expect(replanning.detached).toBe(true)
    expect(radar['walkRoute'](terrain, separatedPlayer, target)).toEqual(replanning)

    await setImmediate()
    const next = radar['walkRoute'](terrain, separatedPlayer, target)
    expect(next.detached).toBe(false)
    expect(next.path?.[0]).toEqual(separatedPlayer)
    expect(next.path?.slice(-1)[0]).toEqual({ gridX: target.gridX, gridY: target.gridY })
  })

  it('clears the previous route after the replacement search confirms no path', async () => {
    const radar = new GameRadarMemory()
    const terrain = terrainWithWall(false)
    const exactTarget = { ...target, approachRadius: 0 }
    radar['walkRoute'](terrain, player, exactTarget)
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, exactTarget).path).toBeDefined()
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, exactTarget).path).toBeUndefined()
  })

  it('drops retained paths when the route cache is cleared', async () => {
    const radar = new GameRadarMemory()
    const terrain = terrainWithWall(true)
    radar['walkRoute'](terrain, player, target)
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, target).path).toBeDefined()
    radar.cancelRoute()
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, target).path).toBeUndefined()
  })
})
