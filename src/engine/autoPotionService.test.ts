import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoPotionService } from '../../electron/autoPotionService.js'
import type { Poe2MemoryConnectionResult, Poe2MemoryCoordinator } from '../../electron/poe2MemorySession.js'
import type { PlayerResourceSnapshot } from '../types/autoPotion.js'

const fakeReader = vi.hoisted(() => ({ snapshot: undefined as PlayerResourceSnapshot | undefined }))

vi.mock('node:fs', () => ({
  existsSync: () => false,
  mkdirSync: vi.fn(), readFileSync: vi.fn(), renameSync: vi.fn(), writeFileSync: vi.fn(),
}))
vi.mock('../../electron/playerResourceMemory.js', () => ({
  PlayerResourceMemoryReader: class { read() { return fakeReader.snapshot } },
}))
vi.mock('../../electron/poe2MemorySession.js', () => ({}))

function snapshot(life: number, mana: number): PlayerResourceSnapshot {
  return {
    life: { current: life, maximum: 100, percent: life },
    mana: { current: mana, maximum: 100, percent: mana },
    updatedAt: Date.now(),
  }
}

function createFixture() {
  let game: { pid: number; foreground: boolean } | undefined = { pid: 123, foreground: true }
  let controllerAvailable = true
  const memory = {
    pid: undefined as number | undefined,
    gameStatesSlot: 0,
    acquire: vi.fn(),
    release: vi.fn(),
    connect: vi.fn(async (pid: number): Promise<Poe2MemoryConnectionResult> => {
      memory.pid = pid
      memory.gameStatesSlot = 0x10000
      return { status: 'connected', pid }
    }),
  }
  const send = vi.fn(async (_device: string, _code: string): Promise<boolean | void> => {})
  const onChanged = vi.fn()
  const service = new AutoPotionService(
    'test-data', memory as unknown as Poe2MemoryCoordinator, () => game,
    () => controllerAvailable, send, onChanged,
  )
  return {
    memory, send, service, onChanged,
    setGame: (value: typeof game) => { game = value },
    setControllerAvailable: (value: boolean) => { controllerAvailable = value },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  fakeReader.snapshot = undefined
})
afterEach(() => { vi.useRealTimers() })

describe('automatic potion service with mocked resources and output', () => {
  it('starts disabled, acquires a lease, and triggers each resource at its own inclusive threshold', async () => {
    const { memory, send, service } = createFixture()
    fakeReader.snapshot = snapshot(60, 35)
    expect(service.getState().config.enabled).toBe(false)
    expect(memory.acquire).not.toHaveBeenCalled()
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(memory.acquire).toHaveBeenCalledExactlyOnceWith('auto-potion')
    expect(memory.connect).toHaveBeenCalledExactlyOnceWith(123)
    expect(send.mock.calls).toEqual([['controller', 'dpad:left'], ['controller', 'dpad:right']])
    expect(service.getState().status).toBe('connected')
    expect(service.getState().snapshot).toEqual(fakeReader.snapshot)
    service.setEnabled(false)
    expect(memory.release).toHaveBeenCalledExactlyOnceWith('auto-potion')
    expect(service.getState().snapshot).toBeNull()
    expect(service.getState().status).toBe('disabled')
    await vi.advanceTimersByTimeAsync(2_000)
    expect(send).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  it('requires recovery and enforces each cooldown independently before firing again', async () => {
    const { send, service } = createFixture()
    fakeReader.snapshot = snapshot(60, 80)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(send.mock.calls).toEqual([['controller', 'dpad:left']])
    await vi.advanceTimersByTimeAsync(1_200)
    expect(send).toHaveBeenCalledTimes(1)

    fakeReader.snapshot = snapshot(61, 35)
    await vi.advanceTimersByTimeAsync(100)
    expect(send.mock.calls[1]).toEqual(['controller', 'dpad:right'])
    fakeReader.snapshot = snapshot(60, 36)
    await vi.advanceTimersByTimeAsync(100)
    expect(send.mock.calls[2]).toEqual(['controller', 'dpad:left'])
    fakeReader.snapshot = snapshot(60, 35)
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(800)
    expect(send.mock.calls[3]).toEqual(['controller', 'dpad:right'])
    service.dispose()
  })

  it('waits for the game and a valid player, and only sends while foreground', async () => {
    const { memory, send, service, setGame } = createFixture()
    setGame(undefined)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState().status).toBe('waiting-game')
    expect(memory.connect).not.toHaveBeenCalled()
    setGame({ pid: 123, foreground: false })
    fakeReader.snapshot = snapshot(10, 10)
    await vi.advanceTimersByTimeAsync(100)
    expect(service.getState().status).toBe('connected')
    expect(send).not.toHaveBeenCalled()
    setGame({ pid: 123, foreground: true })
    fakeReader.snapshot = undefined
    await vi.advanceTimersByTimeAsync(100)
    expect(service.getState().status).toBe('waiting-player')
    expect(service.getState().snapshot).toBeNull()
    expect(send).not.toHaveBeenCalled()
    fakeReader.snapshot = snapshot(10, 10)
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  it('displays zero life while suppressing both outputs until the player revives', async () => {
    const { service, send } = createFixture()
    fakeReader.snapshot = snapshot(0, 10)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState()).toMatchObject({ status: 'connected', snapshot: fakeReader.snapshot })
    expect(send).not.toHaveBeenCalled()
    fakeReader.snapshot = snapshot(10, 10)
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  it('does not consume a trigger while the virtual controller is unavailable', async () => {
    const { send, service, setControllerAvailable } = createFixture()
    fakeReader.snapshot = snapshot(10, 10)
    setControllerAvailable(false)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(send).not.toHaveBeenCalled()
    setControllerAvailable(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  it('retries an action that was suppressed without consuming its cooldown', async () => {
    const { send, service } = createFixture()
    fakeReader.snapshot = snapshot(10, 80)
    send.mockResolvedValueOnce(false)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(service.getState().lastTriggered.life).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(send).toHaveBeenCalledTimes(2)
    expect(service.getState().lastTriggered.life).toEqual(expect.any(Number))
    service.dispose()
  })

  it('resets arming and cooldown when disabled and re-enabled', async () => {
    const { memory, send, service } = createFixture()
    fakeReader.snapshot = snapshot(10, 80)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(1)
    service.setEnabled(false)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(2)
    expect(memory.acquire).toHaveBeenCalledTimes(2)
    expect(memory.release).toHaveBeenCalledTimes(1)
    service.dispose()
  })

  it('clamps resource settings and supports independent keyboard bindings', async () => {
    const { send, service } = createFixture()
    const state = service.updateResource('life', {
      thresholdPercent: 105,
      cooldownMs: 100,
      binding: { device: 'keyboard', code: 'vk:65', label: ' A ' },
    })
    expect(state.config.life).toEqual({ thresholdPercent: 100, cooldownMs: 500, binding: { device: 'keyboard', code: 'vk:65', label: 'A' } })
    expect(state.config.mana.thresholdPercent).toBe(35)
    fakeReader.snapshot = snapshot(100, 80)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledExactlyOnceWith('keyboard', 'vk:65')
    service.dispose()
  })

  it('backs off a failed connection and resumes when a later connection succeeds', async () => {
    const { memory, send, service } = createFixture()
    fakeReader.snapshot = snapshot(10, 80)
    memory.connect.mockImplementationOnce(async pid => ({ status: 'process-access', pid }))
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState().status).toBe('process-access')
    await vi.advanceTimersByTimeAsync(1_900)
    expect(memory.connect).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(100)
    expect(memory.connect).toHaveBeenCalledTimes(2)
    expect(service.getState().status).toBe('connected')
    expect(send).toHaveBeenCalledExactlyOnceWith('controller', 'dpad:left')
    service.dispose()
  })

  it('does not send for a game process replaced during connection', async () => {
    const { memory, send, service, setGame } = createFixture()
    let complete!: (result: Poe2MemoryConnectionResult) => void
    memory.connect.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    fakeReader.snapshot = snapshot(10, 80)
    service.setEnabled(true)
    setGame({ pid: 456, foreground: true })
    memory.pid = 123
    memory.gameStatesSlot = 0x10000
    complete({ status: 'connected', pid: 123 })
    await vi.advanceTimersByTimeAsync(0)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(memory.connect).toHaveBeenCalledWith(456)
    expect(send).toHaveBeenCalledExactlyOnceWith('controller', 'dpad:left')
    service.dispose()
  })

  it('does not publish an obsolete connection error after disposal', async () => {
    const { memory, send, service, onChanged } = createFixture()
    let fail!: (error: Error) => void
    memory.connect.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
    service.setEnabled(true)
    service.dispose()
    const count = onChanged.mock.calls.length
    fail(new Error('late failure'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onChanged).toHaveBeenCalledTimes(count)
    expect(service.getState().status).toBe('disabled')
    expect(send).not.toHaveBeenCalled()
  })

  it('ignores a pending connection result after being disabled', async () => {
    const { memory, send, service } = createFixture()
    let complete!: (result: Poe2MemoryConnectionResult) => void
    memory.connect.mockImplementation(() => new Promise(resolve => { complete = resolve }))
    fakeReader.snapshot = snapshot(10, 10)
    service.setEnabled(true)
    service.setEnabled(false)
    complete({ status: 'connected', pid: 123 })
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState().status).toBe('disabled')
    expect(service.getState().snapshot).toBeNull()
    expect(memory.release).toHaveBeenCalledExactlyOnceWith('auto-potion')
    expect(send).not.toHaveBeenCalled()
    service.dispose()
  })

  it('ignores a pending connection result after disposal', async () => {
    const { memory, send, service } = createFixture()
    let complete!: (result: Poe2MemoryConnectionResult) => void
    memory.connect.mockImplementation(() => new Promise(resolve => { complete = resolve }))
    fakeReader.snapshot = snapshot(10, 10)
    service.setEnabled(true)
    service.dispose()
    complete({ status: 'connected', pid: 123 })
    await vi.advanceTimersByTimeAsync(0)
    expect(memory.release).toHaveBeenCalledExactlyOnceWith('auto-potion')
    expect(send).not.toHaveBeenCalled()
  })

  it('does not send the second resource after the game loses foreground during the first action', async () => {
    const { send, service, setGame } = createFixture()
    let complete!: () => void
    send.mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve }))
    fakeReader.snapshot = snapshot(10, 10)
    service.setEnabled(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledExactlyOnceWith('controller', 'dpad:left')
    setGame({ pid: 123, foreground: false })
    complete()
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(1)
    service.dispose()
  })
})
