import { describe, expect, it, vi } from 'vitest'
import { GameRadarMemory } from '../../electron/gameRadarMemory.js'
import type { Poe2MemoryConnectionResult, Poe2MemoryCoordinator } from '../../electron/poe2MemorySession.js'

vi.mock('koffi', () => ({ default: { load: () => ({ func: vi.fn() }) } }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
}))

function makeCoordinator() {
  const consumers = new Set<string>()
  const pending = new Map<number, (result: Poe2MemoryConnectionResult) => void>()
  let pid: number | undefined
  let releases = 0
  const memory = {
    get pid() { return pid },
    gameStatesSlot: 0,
    moduleBase: 0,
    cullRva: undefined,
    acquire(consumer: string) { consumers.add(consumer) },
    release(consumer: string) { consumers.delete(consumer); releases += 1 },
    connect: vi.fn((nextPid: number) => {
      pid = nextPid
      return new Promise<Poe2MemoryConnectionResult>(resolve => pending.set(nextPid, resolve))
    }),
    read: vi.fn(() => undefined),
    pointer: vi.fn(() => 0),
  }
  return {
    memory: memory as unknown as Poe2MemoryCoordinator,
    consumers,
    connect: memory.connect,
    releases: () => releases,
    resolve(pid: number, status: Poe2MemoryConnectionResult['status'] = 'connected') {
      const complete = pending.get(pid)
      if (!complete) throw new Error(`No pending connection for ${pid}`)
      complete({ status, pid })
    },
  }
}

const layers = { entities: false, mechanics: false, boss: false }
function sample(radar: GameRadarMemory, pid: number) {
  return radar.readFrame(pid, 1600, 900, 'off', '', false, false, layers)
}

describe('map radar shared read-only session', () => {
  it('keeps its lease during connection and leaves another consumer attached when closed', async () => {
    const fake = makeCoordinator()
    fake.memory.acquire('auto-potion')
    const radar = new GameRadarMemory(undefined, fake.memory)

    sample(radar, 10)
    expect(fake.consumers).toEqual(new Set(['auto-potion', 'radar']))
    expect(fake.releases()).toBe(0)
    sample(radar, 10)
    expect(fake.connect).toHaveBeenCalledTimes(1)

    radar.close()
    expect(fake.consumers).toEqual(new Set(['auto-potion']))
    expect(fake.releases()).toBe(1)
    fake.resolve(10)
    await Promise.resolve()
    expect(radar.readStatus).toBe('connecting')
  })

  it('ignores results from a connection replaced by another PID', async () => {
    const fake = makeCoordinator()
    const radar = new GameRadarMemory(undefined, fake.memory)
    sample(radar, 10)
    sample(radar, 20)
    fake.resolve(10, 'game-version')
    await Promise.resolve()
    expect(radar.readStatus).toBe('connecting')
    fake.resolve(20)
    await Promise.resolve()
    expect(radar.readStatus).toBe('connected')
    expect(fake.consumers).toEqual(new Set(['radar']))
  })
})
