import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MacroService } from '../../electron/macroService.js'
import type { MacroDefinition } from '../types/macro.js'

const fakes = vi.hoisted(() => ({
  keyboards: [] as any[],
  controllers: [] as any[],
  outputs: [] as any[],
  pads: [] as any[],
  slots: [] as number[],
  padInitiallyConnected: true,
}))

vi.mock('node:fs', () => ({
  existsSync: () => false,
  mkdirSync: vi.fn(), readFileSync: vi.fn(), renameSync: vi.fn(), writeFileSync: vi.fn(),
}))
vi.mock('../../electron/macroKeyboard.js', () => ({
  KeyboardInputSource: class {
    start = vi.fn()
    stop = vi.fn()
    suppress = vi.fn()
    constructor(public emit: (event: any) => void) { fakes.keyboards.push(this) }
  },
  KeyboardOutput: class {
    tap = vi.fn()
    constructor() { fakes.outputs.push(this) }
  },
}))
vi.mock('../../electron/macroXInput.js', () => ({
  XInputSource: class {
    start = vi.fn()
    stop = vi.fn()
    connectedSlots = vi.fn(() => [...fakes.slots])
    nextAvailableSlot = vi.fn(() => 0)
    constructor(public emit: (event: any) => void, _ignored: unknown, _interval: number, public onState: (state: unknown) => void) { fakes.controllers.push(this) }
  },
}))
vi.mock('../../electron/virtualGamepad.js', () => ({
  VirtualGamepad: class {
    connected = fakes.padInitiallyConnected
    status() { return { supported: true, driver: 'vigembus', available: true, connected: this.connected, message: 'ok' } }
    getUserIndex() { return 3 }
    connectDevice = vi.fn(() => { this.connected = true })
    setExpectedSlot = vi.fn()
    setError = vi.fn()
    reset = vi.fn()
    dispose = vi.fn(() => { this.connected = false })
    tap = vi.fn(async () => {})
    setPhysicalState = vi.fn()
    constructor() { fakes.pads.push(this) }
  },
}))

function macro(steps: MacroDefinition['steps'] = [], waitAfterMs = 0): MacroDefinition {
  return {
    id: 'm1', name: 'Test', enabled: true, inputMode: 'keyboard',
    trigger: { device: 'keyboard', code: 'vk:65', label: 'A' },
    execution: { mode: 'continuous', count: 1 },
    steps: steps.length ? steps : [{ id: 's1', action: { device: 'keyboard', type: 'click', code: 'vk:66', label: 'B' }, waitAfterMs }],
  }
}

function createService(feedback = vi.fn(), foreground = () => true) {
  const service = new MacroService('test-data', foreground, undefined, feedback)
  return { service, feedback, keyboard: fakes.keyboards[fakes.keyboards.length - 1], controller: fakes.controllers[fakes.controllers.length - 1], output: fakes.outputs[fakes.outputs.length - 1] }
}

beforeEach(() => {
  vi.useFakeTimers()
  fakes.keyboards.length = 0
  fakes.controllers.length = 0
  fakes.outputs.length = 0
  fakes.pads.length = 0
  fakes.slots.length = 0
  fakes.padInitiallyConnected = true
})
afterEach(() => { vi.useRealTimers() })

describe('macro service input and execution boundaries', () => {
  it('only sends potion input outside capture and recording, independently of the macro switch', async () => {
    const { service, keyboard, output } = createService()
    service.start()
    expect(await service.sendAction('keyboard', 'vk:49')).toBe(true)
    expect(keyboard.suppress).toHaveBeenCalledWith('vk:49')
    const capture = service.captureTrigger('keyboard')
    expect(await service.sendAction('keyboard', 'vk:49')).toBe(false)
    service.cancelCapture()
    await capture
    service.startRecording('keyboard', 'one')
    expect(await service.sendAction('keyboard', 'vk:49')).toBe(false)
    service.dispose()
    expect(await service.sendAction('keyboard', 'vk:49')).toBe(false)
    expect(output.tap).toHaveBeenCalledExactlyOnceWith('vk:49')
  })

  it('does not poll by default and detects only the explicitly requested device', async () => {
    const { service, keyboard, controller, feedback } = createService()
    service.start()
    expect(keyboard.start).not.toHaveBeenCalled()
    expect(controller.start).not.toHaveBeenCalled()
    const capture = service.captureTrigger('keyboard')
    expect(keyboard.start).toHaveBeenLastCalledWith()
    expect(controller.start).not.toHaveBeenCalled()
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    expect(await capture).toEqual({ device: 'keyboard', code: 'vk:65', label: 'A' })
    expect(feedback).toHaveBeenCalledTimes(1)
    service.dispose()
  })

  it('polls enabled trigger keys only and emits no feedback while running normally', async () => {
    const { service, keyboard, controller, output, feedback } = createService()
    service.start()
    service.saveMacro(macro())
    service.setGlobalEnabled(true)
    expect(keyboard.start).toHaveBeenLastCalledWith(['vk:65'])
    expect(controller.start).not.toHaveBeenCalled()
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    expect(output.tap).toHaveBeenCalledWith('vk:66')
    expect(keyboard.suppress).toHaveBeenCalledWith('vk:66')
    expect(feedback).not.toHaveBeenCalled()
    service.stopAll()
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState().runningMacroIds).toEqual([])
    service.dispose()
  })

  it('preserves explicitly enabled controller passthrough without enabling trigger feedback', async () => {
    const { service, controller, output, feedback } = createService()
    service.start()
    await service.setVirtualGamepadEnabled(true)
    expect(controller.start).toHaveBeenLastCalledWith([])
    const physical = { wButtons: 0x1000, bLeftTrigger: 0, bRightTrigger: 0, sThumbLX: 0, sThumbLY: 0, sThumbRX: 0, sThumbRY: 0 }
    controller.onState(physical)
    expect(fakes.pads[0].setPhysicalState).toHaveBeenCalledWith(physical)
    expect(feedback).not.toHaveBeenCalled()

    service.saveMacro({ ...macro(), trigger: { device: 'controller', code: 'button:a', label: 'A' } })
    service.setGlobalEnabled(true)
    expect(controller.start).toHaveBeenLastCalledWith(['button:a'])
    controller.emit({ device: 'controller', code: 'button:b', label: 'B' })
    expect(output.tap).not.toHaveBeenCalled()
    controller.emit({ device: 'controller', code: 'button:a', label: 'A' })
    expect(output.tap).toHaveBeenCalledWith('vk:66')
    expect(feedback).not.toHaveBeenCalled()
    service.dispose()
    await vi.advanceTimersByTimeAsync(0)
  })

  it('does not let an obsolete connection timeout disable a newer virtual gamepad connection', async () => {
    fakes.padInitiallyConnected = false
    const { service } = createService()
    service.start()
    const oldAttempt = service.setVirtualGamepadEnabled(true)
    await service.setVirtualGamepadEnabled(false)
    await vi.advanceTimersByTimeAsync(1_950)
    const newAttempt = service.setVirtualGamepadEnabled(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(service.getState().virtualGamepad.enabled).toBe(true)
    expect(fakes.pads[0].dispose).toHaveBeenCalledTimes(1)
    expect(fakes.pads[0].setError).not.toHaveBeenCalled()
    fakes.slots.push(0)
    await vi.advanceTimersByTimeAsync(50)
    await Promise.all([oldAttempt, newAttempt])
    expect(service.getState().virtualGamepad.enabled).toBe(true)
    service.dispose()
  })
  it('shares a pending connection and confirms the XInput slot before completing', async () => {
    fakes.padInitiallyConnected = false
    const { service, controller } = createService()
    service.start()
    const first = service.setVirtualGamepadEnabled(true)
    const second = service.setVirtualGamepadEnabled(true)
    expect(fakes.pads[0].connectDevice).toHaveBeenCalledTimes(1)
    service.setGlobalEnabled(true)
    expect(service.getState().virtualGamepad.connected).toBe(false)
    expect(await service.sendAction('controller', 'dpad:left')).toBe(false)
    expect(fakes.pads[0].tap).not.toHaveBeenCalled()
    expect(controller.start).not.toHaveBeenCalled()
    fakes.slots.push(0)
    await vi.advanceTimersByTimeAsync(50)
    await Promise.all([first, second])
    expect(fakes.pads[0].setExpectedSlot).toHaveBeenLastCalledWith(0)
    expect(await service.sendAction('controller', 'dpad:left')).toBe(true)
    expect(fakes.pads[0].tap).toHaveBeenCalledExactlyOnceWith('dpad:left')
    expect(controller.start).toHaveBeenCalledWith([])
    expect(service.getState().virtualGamepad.enabled).toBe(true)
    service.dispose()
  })

  it('reports an active connection timeout but ignores one after disposal', async () => {
    fakes.padInitiallyConnected = false
    const first = createService().service
    first.start()
    const timedOut = first.setVirtualGamepadEnabled(true)
    await vi.advanceTimersByTimeAsync(2_050)
    await timedOut
    expect(first.getState().virtualGamepad.enabled).toBe(false)
    expect(fakes.pads[0].setError).toHaveBeenCalledTimes(1)
    first.dispose()

    const second = createService().service
    second.start()
    const cancelled = second.setVirtualGamepadEnabled(true)
    second.dispose()
    await vi.advanceTimersByTimeAsync(2_050)
    await cancelled
    expect(fakes.pads[1].dispose).toHaveBeenCalledTimes(1)
    expect(fakes.pads[1].setError).not.toHaveBeenCalled()
  })

  it('switches capture to recording, excludes its trigger, and limits recording to 500 steps', async () => {
    const { service, keyboard, controller } = createService()
    service.start()
    service.saveMacro(macro())
    const capture = service.captureTrigger('controller')
    expect(controller.start).toHaveBeenLastCalledWith()
    service.startRecording('keyboard', 'm1')
    expect(await capture).toBeNull()
    expect(keyboard.start).toHaveBeenLastCalledWith()
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    for (let index = 0; index < 501; index += 1) keyboard.emit({ device: 'keyboard', code: 'vk:66', label: 'B' })
    expect(service.stopRecording().steps).toHaveLength(500)
    expect(service.getState().recording).toBeNull()
    service.dispose()
  })

  it('cancels an outstanding wait and yields during zero-delay continuous execution', async () => {
    const { service, keyboard, output } = createService()
    service.start()
    service.saveMacro(macro([], 60_000))
    service.setGlobalEnabled(true)
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    await Promise.resolve()
    expect(service.getState().runningMacroIds).toEqual(['m1'])
    service.stopMacro('m1')
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState().runningMacroIds).toEqual([])
    service.saveMacro(macro())
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    await vi.advanceTimersByTimeAsync(2)
    expect(output.tap.mock.calls.length).toBeGreaterThan(1)
    service.stopMacro('m1')
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState().runningMacroIds).toEqual([])
    service.dispose()
  })

  it('cancels an active sequence when its saved definition is disabled', async () => {
    const { service, keyboard, output } = createService()
    service.start()
    service.saveMacro(macro([], 60_000))
    service.setGlobalEnabled(true)
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    await Promise.resolve()
    service.saveMacro({ ...macro(), enabled: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(service.getState().runningMacroIds).toEqual([])
    expect(output.tap).toHaveBeenCalledTimes(1)
    service.dispose()
  })

  it('starts without a trigger only when enabled, configured, idle and ready for the device', async () => {
    const { service, output } = createService()
    const manual = { ...macro([], 60_000), trigger: null }
    service.start()
    service.saveMacro(manual)
    expect(() => service.startMacro('m1')).toThrow('总开关')
    service.setGlobalEnabled(true)
    expect(() => service.startMacro('unknown')).toThrow('找不到')
    service.saveMacro({ ...manual, enabled: false })
    expect(() => service.startMacro('m1')).toThrow('启用')
    service.saveMacro({ ...manual, steps: [] })
    expect(() => service.startMacro('m1')).toThrow('操作步骤')
    service.saveMacro({ ...manual, inputMode: 'controller' })
    expect(() => service.startMacro('m1')).toThrow('虚拟手柄')
    service.saveMacro(manual)
    const capture = service.captureTrigger('keyboard')
    expect(() => service.startMacro('m1')).toThrow('录制或按键检测')
    service.cancelCapture()
    await capture
    service.startRecording('keyboard', 'm1')
    expect(() => service.startMacro('m1')).toThrow('录制或按键检测')
    service.stopRecording()
    expect(service.startMacro('m1').runningMacroIds).toEqual(['m1'])
    service.startMacro('m1')
    expect(output.tap).toHaveBeenCalledExactlyOnceWith('vk:66')
    expect(service.stopMacro('m1').runningMacroIds).toEqual([])
    service.startMacro('m1')
    await vi.advanceTimersByTimeAsync(1)
    expect(service.getState().runningMacroIds).toEqual(['m1'])
    service.dispose()
    expect(vi.getTimerCount()).toBe(0)
    expect(() => service.startMacro('m1')).toThrow('不可用')
  })

  it('pauses before the first action and across iterations, ignoring background triggers and preserving waits', async () => {
    let foreground = false
    const { service, keyboard, output } = createService(vi.fn(), () => foreground)
    service.start()
    service.saveMacro({ ...macro([], 100), execution: { mode: 'count', count: 2 } })
    service.setGlobalEnabled(true)
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    expect(service.getState().runningMacroIds).toEqual([])
    expect(service.startMacro('m1').pausedMacroIds).toEqual(['m1'])
    await vi.advanceTimersByTimeAsync(300)
    expect(output.tap).not.toHaveBeenCalled()
    foreground = true
    service.refresh(42)
    await vi.advanceTimersByTimeAsync(40)
    expect(output.tap).toHaveBeenCalledTimes(1)
    foreground = false
    service.refresh(42)
    await vi.advanceTimersByTimeAsync(500)
    expect(service.getState().pausedMacroIds).toEqual(['m1'])
    foreground = true
    service.refresh(42)
    await vi.advanceTimersByTimeAsync(59)
    expect(output.tap).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(output.tap).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(100)
    expect(service.getState().runningMacroIds).toEqual([])
    service.dispose()
  })

  it('does not resume a stopped, changed or retired game run after a focus change', async () => {
    let foreground = false
    const { service, keyboard, output } = createService(vi.fn(), () => foreground)
    service.start()
    service.refresh(1)
    service.saveMacro(macro([], 100))
    service.setGlobalEnabled(true)
    service.startMacro('m1')
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    expect(service.getState().pausedMacroIds).toEqual(['m1'])
    expect(service.stopMacro('m1').pausedMacroIds).toEqual([])
    service.startMacro('m1')
    expect(service.saveMacro(macro()).runningMacroIds).toEqual([])
    service.startMacro('m1')
    service.refresh(2)
    expect(service.getState().runningMacroIds).toEqual([])
    service.startMacro('m1')
    service.refresh(undefined)
    expect(service.getState().runningMacroIds).toEqual([])
    service.startMacro('m1')
    service.setGlobalEnabled(false)
    foreground = true
    service.refresh(3)
    await vi.advanceTimersByTimeAsync(200)
    expect(output.tap).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    service.dispose()
  })

  it('releases a held controller button on blur and resumes at the next step when scope changes', async () => {
    let foreground = true
    const { service, output } = createService(vi.fn(), () => foreground)
    service.start()
    await service.setVirtualGamepadEnabled(true)
    const pad = fakes.pads[0]
    const item = macro([], 100)
    item.steps.unshift({ id: 'pad', action: { device: 'controller', type: 'click', code: 'button:a', label: 'A' }, waitAfterMs: 0 })
    service.saveMacro(item)
    service.setGlobalEnabled(true)
    service.startMacro('m1')
    foreground = false
    service.refresh(7)
    expect(pad.reset).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(output.tap).not.toHaveBeenCalled()
    expect(service.setGameOnly(false).pausedMacroIds).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(output.tap).toHaveBeenCalledExactlyOnceWith('vk:66')
    expect(pad.tap).toHaveBeenCalledExactlyOnceWith('button:a')
    service.dispose()
  })

  it('does not start an empty continuous macro', () => {
    const { service, keyboard, output } = createService()
    service.start()
    service.saveMacro({ ...macro(), steps: [] })
    service.setGlobalEnabled(true)
    expect(keyboard.start).not.toHaveBeenCalled()
    keyboard.emit({ device: 'keyboard', code: 'vk:65', label: 'A' })
    expect(output.tap).not.toHaveBeenCalled()
    expect(service.getState().runningMacroIds).toEqual([])
    service.dispose()
  })
})
