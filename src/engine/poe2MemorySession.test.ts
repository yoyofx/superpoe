import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Poe2MemoryCoordinator, Poe2MemorySession } from '../../electron/poe2MemorySession.js'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  close: vi.fn(),
  query: vi.fn(),
  modules: vi.fn(),
  readMemory: vi.fn(),
  readFile: vi.fn(),
  stat: vi.fn(),
}))

vi.mock('node:fs/promises', () => ({ readFile: mocks.readFile, stat: mocks.stat }))
vi.mock('../../electron/gameRadarImage.js', () => ({
  gameStatesRva: (image: Buffer) => image[0] === 0xa5 ? 0x1234 : undefined,
  gameCullRva: () => undefined,
}))
vi.mock('koffi', () => ({
  default: {
    load: () => ({
      func: (signature: string) => {
        if (signature.includes('OpenProcess')) return mocks.open
        if (signature.includes('CloseHandle')) return mocks.close
        if (signature.includes('QueryFullProcessImageNameW')) return mocks.query
        if (signature.includes('EnumProcessModules')) return mocks.modules
        if (signature.includes('ReadProcessMemory')) return mocks.readMemory
        throw new Error(`Unexpected mock API ${signature}`)
      },
    }),
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.open.mockReset().mockReturnValueOnce(101).mockReturnValueOnce(202)
  mocks.readFile.mockReset()
  mocks.query.mockImplementation((_handle, _flags, data: Buffer, size: number[]) => {
    const path = 'C:\\game\\PathOfExile.exe'
    data.write(path, 'utf16le')
    size[0] = path.length
    return true
  })
  mocks.modules.mockImplementation((_handle, data: Buffer, _size, needed: number[]) => {
    data.writeBigUInt64LE(0x10000n)
    needed[0] = 8
    return true
  })
  mocks.stat.mockResolvedValue({ mtime: new Date(0) })
})

describe('shared PoE2 memory session', () => {
  it('reuses a pending and connected session while radar and automatic potions hold separate leases', async () => {
    let finish!: (value: Buffer) => void
    mocks.readFile.mockImplementation(() => new Promise<Buffer>(resolve => { finish = resolve }))
    const coordinator = new Poe2MemoryCoordinator()
    coordinator.acquire('radar')
    coordinator.acquire('auto-potion')
    const radar = coordinator.connect(123)
    const potion = coordinator.connect(123)
    expect(mocks.open).toHaveBeenCalledTimes(1)
    expect(mocks.open).toHaveBeenCalledWith(0x410, false, 123)
    coordinator.release('radar')
    expect(mocks.close).not.toHaveBeenCalled()
    finish(Buffer.from([0xa5]))
    expect((await radar).status).toBe('connected')
    expect((await potion).status).toBe('connected')
    expect(coordinator.gameStatesSlot).toBe(0x11234)
    expect((await coordinator.connect(123)).status).toBe('connected')
    expect(mocks.open).toHaveBeenCalledTimes(1)
    coordinator.release('auto-potion')
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith(101)
    expect(coordinator.pid).toBeUndefined()
  })

  it('closes a pending session after its final lease is released', async () => {
    let finish!: (value: Buffer) => void
    mocks.readFile.mockImplementation(() => new Promise<Buffer>(resolve => { finish = resolve }))
    const coordinator = new Poe2MemoryCoordinator()
    coordinator.acquire('radar')
    coordinator.acquire('auto-potion')
    const pending = coordinator.connect(123)
    coordinator.release('auto-potion')
    expect(mocks.close).not.toHaveBeenCalled()
    coordinator.release('radar')
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith(101)
    finish(Buffer.from([0xa5]))
    expect((await pending).status).toBe('process-access')
    expect(mocks.close).toHaveBeenCalledTimes(1)
  })

  it('does not close the replacement handle when an earlier connection finishes', async () => {
    const pending: Array<(value: Buffer) => void> = []
    mocks.readFile.mockReset().mockImplementation(() => new Promise<Buffer>(resolve => pending.push(resolve)))
    const session = new Poe2MemorySession()
    const first = session.connect(123)
    const second = session.connect(123)
    expect(mocks.open.mock.calls.map(call => call[0])).toEqual([0x410, 0x410])
    expect(mocks.close.mock.calls).toEqual([[101]])

    pending[0](Buffer.alloc(64))
    expect((await first).status).toBe('process-access')
    expect(mocks.close.mock.calls).toEqual([[101]])

    pending[1](Buffer.alloc(64))
    expect((await second).status).toBe('game-version')
    expect(mocks.close.mock.calls).toEqual([[101], [202]])
  })
})
