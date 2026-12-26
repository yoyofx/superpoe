import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { XInputSource } from '../../electron/macroXInput.js'

const input = vi.hoisted(() => ({ state: null as any, slots: [] as number[] }))
vi.mock('koffi', () => ({
  default: {
    struct: () => ({}), out: (value: unknown) => value, pointer: (value: unknown) => value,
    alloc: () => ({}), free: () => {}, decode: (state: any) => ({ Gamepad: state.value }),
    load: () => ({ func: () => (slot: number, state: any) => {
      input.slots.push(slot)
      if (slot !== 0 || !input.state) return 1167
      state.value = input.state
      return 0
    } }),
  },
}))

beforeEach(() => { vi.useFakeTimers(); input.state = null; input.slots.length = 0 })
afterEach(() => { vi.useRealTimers() })

describe('macro controller input', () => {
  it('stops processing the current controller frame when capture ends', async () => {
    const onPress = vi.fn(() => source.start(['button:b']))
    const source = new XInputSource(onPress, () => 3, 16)
    input.state = { wButtons: 0x3000, bLeftTrigger: 0, bRightTrigger: 0, sThumbLX: 0, sThumbLY: 0, sThumbRX: 0, sThumbRY: 0 }
    source.start()
    await vi.advanceTimersByTimeAsync(16)
    expect(onPress).toHaveBeenCalledExactlyOnceWith({ device: 'controller', code: 'button:a', label: 'A' })
    source.stop()
  })
  it('forwards physical state with no input events for an empty trigger list', async () => {
    const onPress = vi.fn()
    const onState = vi.fn()
    const source = new XInputSource(onPress, () => 3, 16, onState)
    const physical = { wButtons: 0x3000, bLeftTrigger: 0, bRightTrigger: 0, sThumbLX: 1, sThumbLY: 2, sThumbRX: 3, sThumbRY: 4 }
    input.state = physical
    source.start([])
    await vi.advanceTimersByTimeAsync(16)
    expect(onPress).not.toHaveBeenCalled()
    expect(onState).toHaveBeenLastCalledWith(physical)
    expect(input.slots).not.toContain(3)
    input.state = { ...physical, wButtons: 0 }
    await vi.advanceTimersByTimeAsync(16)
    source.start(['button:a'])
    input.state = physical
    await vi.advanceTimersByTimeAsync(16)
    expect(onPress).toHaveBeenCalledExactlyOnceWith({ device: 'controller', code: 'button:a', label: 'A' })
    source.stop()
  })
})
