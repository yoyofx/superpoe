import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeyboardInputSource, KeyboardOutput } from '../../electron/macroKeyboard.js'

const input = vi.hoisted(() => ({ pressed: new Set<number>(), reads: [] as number[], send: vi.fn() }))
vi.mock('koffi', () => ({
  default: { load: () => ({ func: (_abi: string, name: string) => name === 'SendInput' ? input.send : (key: number) => {
    input.reads.push(key)
    return input.pressed.has(key) ? 0x8000 : 0
  } }) },
}))

beforeEach(() => { vi.useFakeTimers(); input.pressed.clear(); input.reads.length = 0 })
afterEach(() => { vi.useRealTimers() })

describe('macro keyboard input', () => {
  it('rejects mouse buttons and retries key-up after a partial tap', () => {
    const output = new KeyboardOutput()
    expect(() => output.tap('vk:1')).toThrow()
    expect(input.send).not.toHaveBeenCalled()
    input.send.mockReturnValueOnce(1)
    expect(() => output.tap('vk:65')).toThrow()
    expect(input.send.mock.calls.map(([count]) => count)).toEqual([2, 1])
    expect(input.send.mock.calls[1][1].readUInt32LE(12)).toBe(2)
  })
  it('stops the current scan when input handling changes the watched keys', async () => {
    const onPress = vi.fn(() => source.start(['vk:66']))
    const source = new KeyboardInputSource(onPress, 16)
    source.start()
    input.pressed.add(65)
    input.pressed.add(66)
    await vi.advanceTimersByTimeAsync(16)
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(input.reads).not.toContain(66)
    await vi.advanceTimersByTimeAsync(16)
    expect(onPress).toHaveBeenCalledTimes(1)
    input.pressed.delete(66)
    await vi.advanceTimersByTimeAsync(16)
    input.pressed.add(66)
    await vi.advanceTimersByTimeAsync(16)
    expect(onPress).toHaveBeenCalledTimes(2)
    source.stop()
  })
  it('reads only configured trigger keys and suppresses a replayed key until release', async () => {
    const onPress = vi.fn()
    const source = new KeyboardInputSource(onPress, 16)
    source.start(['vk:65', 'vk:65', 'vk:1', 'invalid'])
    input.pressed.add(65)
    input.pressed.add(66)
    source.suppress('vk:65')
    await vi.advanceTimersByTimeAsync(16)
    expect(input.reads).toEqual([65])
    expect(onPress).not.toHaveBeenCalled()
    input.pressed.delete(65)
    await vi.advanceTimersByTimeAsync(16)
    input.pressed.add(65)
    await vi.advanceTimersByTimeAsync(16)
    expect(onPress).toHaveBeenCalledExactlyOnceWith({ device: 'keyboard', code: 'vk:65', label: 'A' })
    source.stop()
    const count = input.reads.length
    await vi.advanceTimersByTimeAsync(32)
    expect(input.reads).toHaveLength(count)
  })
})
