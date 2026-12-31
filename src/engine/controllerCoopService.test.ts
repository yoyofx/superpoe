import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ControllerCoopService } from '../../electron/controllerCoopService.js'
import { defaultControllerSettings } from '../../electron/controllerCoopStore.js'
import type { Scan } from '../../electron/controllerGamepadService.js'
import { buttonMasks, maxCoopSteps, type ControllerState, type CoopMacro, type ControllerSettings, type Player } from '../types/controllerCoop.js'
import { neutral } from './controllerCoopRouting.js'

function setup(foreground = () => true) {
  let scan: (states: Scan) => void
  let settings = defaultControllerSettings()
  settings.coop.globalEnabled = true
  const connected = new Map<Player, number>()
  const submit = vi.fn<(player: Player, report: ControllerState) => void>()
  const gamepads = {
    bindCoop: (callback: typeof scan) => { scan = callback },
    physicalSlots: () => [0],
    takeOver: vi.fn(),
    releaseCoop: vi.fn(async () => { connected.clear() }),
    connect: vi.fn(async (player: Player) => {
      const slot = player === 'A' ? 1 : 2
      connected.set(player, slot)
      return slot
    }),
    disconnect: (player: Player) => { connected.delete(player) },
    submit,
  }
  const store = { load: () => settings, save: (next: ControllerSettings) => { settings = next } }
  const service = new ControllerCoopService(gamepads, store, () => {}, foreground)
  function sample(input?: Partial<ControllerState>) {
    const states: Scan = new Map()
    if (input) states.set(0, { ...neutral, ...input })
    for (const slot of connected.values()) states.set(slot, { ...neutral, wButtons: buttonMasks.Y })
    scan(states)
  }
  return { service, gamepads, sample, connected, submit, store }
}

const macro: CoopMacro = {
  id: 'first', name: '测试宏', trigger: 'Y', enabled: true, target: 'current',
  steps: [{ key: 'X', waitMs: 100 }, { key: 'B', waitMs: 0 }],
}

describe('手柄双开服务', () => {
  let test: ReturnType<typeof setup>
  beforeEach(() => {
    vi.useFakeTimers()
    test = setup()
  })
  afterEach(() => {
    test.service.dispose()
    vi.useRealTimers()
  })

  it('双开关闭时自动选择唯一真实手柄，忽略已按住的键并捕捉短按', async () => {
    const { service, sample } = test
    sample({ wButtons: buttonMasks.X })
    const capture = service.captureTrigger()
    sample({ wButtons: buttonMasks.X })
    sample({ wButtons: buttonMasks.X | buttonMasks.RB })
    sample({})
    expect(await capture).toBe('RB')
    expect(service.getState().enabled).toBe(false)
  })

  it('录制期间屏蔽切换和宏触发，扳机松开后再次按下恢复正常输出', async () => {
    const { service, sample } = test
    await service.command({ type: 'save', macro: { ...macro, trigger: 'LT' } })
    await service.command({ type: 'enable', enabled: true })
    sample({})
    const conflict = expect(service.captureTrigger()).rejects.toThrow('切换目标')
    sample({ wButtons: buttonMasks.View })
    await conflict
    expect(service.getState().target).toBe('both')
    sample({})
    const capture = service.captureTrigger()
    sample({ bLeftTrigger: 32 })
    sample({ bLeftTrigger: 128 })
    expect(await capture).toBe('LT')
    sample({ bLeftTrigger: 255 })
    expect(service.getState().devices.A.output).toEqual(neutral)
    expect(service.getState().running).toEqual([])
    sample({})
    sample({ bLeftTrigger: 128 })
    expect(service.getState().devices.A.output.bLeftTrigger).toBe(128)
    expect(service.getState().running).toHaveLength(1)
  })

  it('取消、超时和断开都结束录制', async () => {
    const { service, sample } = test
    sample({})
    const cancelled = service.captureTrigger()
    service.cancelCapture()
    expect(await cancelled).toBeNull()
    const timeout = expect(service.captureTrigger()).rejects.toThrow('超时')
    vi.advanceTimersByTime(15_000)
    await timeout
    const disconnected = expect(service.captureTrigger()).rejects.toThrow('断开')
    sample()
    await disconnected
  })

  it('双开关闭时按顺序录制短按和扳机，长按只记一次，松开可重复录制', async () => {
    const { service, sample, store } = test
    sample({ wButtons: buttonMasks.A })
    const recording = service.recordSteps('Y')
    sample({ wButtons: buttonMasks.A })
    sample({ wButtons: buttonMasks.A | buttonMasks.X })
    sample({ wButtons: buttonMasks.X, sThumbLX: 12000 })
    sample({})
    sample({ wButtons: buttonMasks.X })
    sample({ bRightTrigger: 160 })
    sample({})
    const steps = [{ key: 'X', waitMs: 500 }, { key: 'X', waitMs: 500 }, { key: 'RT', waitMs: 500 }]
    expect(service.getState().recording?.steps).toEqual(steps)
    service.cancelCapture()
    expect((await recording).steps).toEqual(steps)
    expect(service.getState().recording).toBeUndefined()
    expect(store.load().coop.macros).toEqual([])
  })

  it('录制步骤跳过触发键和切换键，停止后仍屏蔽本次按压直到松开', async () => {
    const { service, sample } = test
    await service.command({ type: 'save', macro })
    await service.command({ type: 'enable', enabled: true })
    sample({})
    const recording = service.recordSteps('Y')
    sample({ wButtons: buttonMasks.Y | buttonMasks.View })
    sample({ wButtons: buttonMasks.RB | buttonMasks['↑'] })
    service.cancelCapture()
    expect((await recording).steps).toEqual([{ key: 'RB', waitMs: 500 }, { key: '↑', waitMs: 500 }])
    sample({ wButtons: buttonMasks.RB, sThumbLY: 12000 })
    const state = service.getState()
    expect(state.target).toBe('both')
    expect(state.running).toEqual([])
    expect(state.devices.A.output.wButtons).toBe(0)
    sample({})
    sample({ wButtons: buttonMasks.Y })
    expect(service.getState().running).toHaveLength(1)
  })

  it('录制中断保留已录步骤，空录制返回空序列', async () => {
    const { service, sample } = test
    sample({})
    const empty = service.recordSteps()
    service.cancelCapture()
    expect((await empty).steps).toEqual([])
    const recording = service.recordSteps()
    sample({})
    sample({ wButtons: buttonMasks.B })
    sample()
    const result = await recording
    expect(result.steps).toEqual([{ key: 'B', waitMs: 500 }])
    expect(result.message).toContain('断开')
    expect(service.getState().recording).toBeUndefined()
  })

  it('录满上限时自动停止，同一采样中的额外按键不会超出上限', async () => {
    const { service, sample } = test
    sample({})
    const recording = service.recordSteps()
    sample({})
    for (let i = 0; i < maxCoopSteps - 1; i++) {
      sample({ wButtons: buttonMasks.X })
      sample({})
    }
    sample({ wButtons: buttonMasks.A | buttonMasks.B })
    expect(service.getState().recording).toBeUndefined()
    const result = await recording
    expect(result.steps).toHaveLength(maxCoopSteps)
    expect(result.message).toContain('已录满')
  })

  it('第二台创建失败时释放第一台并关闭手柄模式', async () => {
    const { service, gamepads, connected } = test
    gamepads.connect.mockImplementationOnce(async player => { connected.set(player, 1); return 1 })
      .mockRejectedValueOnce(new Error('第二台创建失败'))
    const state = await service.command({ type: 'enable', enabled: true })
    expect(state.enabled).toBe(false)
    expect(state.error).toBe('第二台创建失败')
    expect(connected.size).toBe(0)
    expect(gamepads.releaseCoop).toHaveBeenCalledOnce()
  })

  it('按住 X 和 LT 切换时先释放原目标，宏锁定切换后的目标', async () => {
    const { service, sample, submit } = test
    await service.command({ type: 'save', macro })
    await service.command({ type: 'enable', enabled: true })
    sample({ wButtons: buttonMasks.X, bLeftTrigger: 128 })
    await service.command({ type: 'cycleTarget' })
    submit.mockClear()
    sample({ wButtons: buttonMasks.X | buttonMasks.View | buttonMasks.Y, bLeftTrigger: 128 })
    expect(submit.mock.calls[0]).toEqual(['A', neutral])
    expect(submit.mock.calls[1]).toEqual(['B', { ...neutral, wButtons: buttonMasks.X | buttonMasks.Y, bLeftTrigger: 128 }])
    expect(service.getState().running).toEqual([{ id: macro.id, targets: ['B'] }])
    await service.command({ type: 'target', target: 'A' })
    vi.advanceTimersByTime(150)
    expect(service.getState().devices.B.output.wButtons).toBe(buttonMasks.B)
    expect(service.getState().devices.A.output.wButtons).toBe(buttonMasks.X | buttonMasks.Y)
  })

  it('手柄和页面共用 A+B → A → B → A+B 的切换顺序，长按只切一次', async () => {
    const { service, sample } = test
    await service.command({ type: 'save', macro: { ...macro, trigger: 'View' } })
    const initial = await service.command({ type: 'enable', enabled: true })
    expect(initial.target).toBe('both')
    sample({})
    sample({ wButtons: buttonMasks.View | buttonMasks.X, sThumbRX: 12000 })
    const sticks = { sThumbLX: -9000, sThumbLY: 8000, sThumbRX: 13000, sThumbRY: -7000 }
    sample({ wButtons: buttonMasks.View | buttonMasks.X, ...sticks })
    const selected = service.getState()
    expect(selected.target).toBe('A')
    expect(selected.running).toEqual([])
    expect(selected.devices.A.output.wButtons).toBe(buttonMasks.X)
    expect(selected.devices.B.output.wButtons).toBe(0)
    expect(selected.devices.A.output).toMatchObject(sticks)
    expect(selected.devices.B.output).toEqual(neutral)
    const switched = await service.command({ type: 'cycleTarget' })
    expect(switched.target).toBe('B')
    expect(switched.devices.A.output).toEqual(neutral)
    expect(switched.devices.B.output).toEqual({ ...neutral, ...sticks, wButtons: buttonMasks.X })
    sample({ wButtons: buttonMasks.X, ...sticks })
    sample({ wButtons: buttonMasks.View | buttonMasks.X, ...sticks })
    expect(service.getState().devices.B.output).toMatchObject({ sThumbLX: 13000, sThumbLY: -7000, sThumbRX: 0, sThumbRY: 0 })
    expect(service.getState().target).toBe('both')
    for (const device of Object.values(service.getState().devices)) expect(device.output.wButtons).toBe(buttonMasks.X)
  })

  it('左摇杆持续前推时，右摇杆可单独修正 B，松开后 B 立即跟回 A', async () => {
    const { service, sample, submit } = test
    await service.command({ type: 'enable', enabled: true })
    const forward = { ...neutral, sThumbLY: 23000 }
    sample(forward)
    expect(service.getState().devices.B.output).toEqual(forward)
    submit.mockClear()
    sample({ ...forward, sThumbRX: -16000 })
    expect(submit.mock.calls).toEqual([['B', { ...neutral, sThumbLX: -16000 }]])
    sample({ ...forward, sThumbRX: 300, sThumbRY: -500 })
    expect(submit.mock.calls[1]).toEqual(['B', forward])
    expect(service.getState().devices.A.output).toEqual(forward)
  })

  it('当前目标宏在同时控制时锁定两台设备，切换后继续向两台输出', async () => {
    const { service, sample } = test
    await service.command({ type: 'save', macro })
    await service.command({ type: 'enable', enabled: true })
    sample({})
    sample({ wButtons: buttonMasks.Y })
    sample({})
    const state = await service.command({ type: 'cycleTarget' })
    expect(state.running).toEqual([{ id: macro.id, targets: ['A', 'B'] }])
    expect(state.devices.A.output.wButtons).toBe(buttonMasks.X)
    expect(state.devices.B.output.wButtons).toBe(buttonMasks.X)
  })

  it('重叠宏停止一条时保留另一条，单台重连取消旧动作', async () => {
    const { service, sample } = test
    await service.command({ type: 'enable', enabled: true })
    sample({})
    await service.command({ type: 'save', macro: { ...macro, target: 'both' } })
    await service.command({ type: 'save', macro: { ...macro, id: 'second', name: '叠加', target: 'A' } })
    sample({ wButtons: buttonMasks.Y })
    sample({})
    const state = await service.command({ type: 'stop', id: 'second' })
    expect(state.devices.A.output.wButtons).toBe(buttonMasks.X)
    const reconnected = await service.command({ type: 'reconnect', player: 'B' })
    expect(reconnected.running).toHaveLength(0)
    expect(reconnected.devices.A.output).toEqual(neutral)
    vi.advanceTimersByTime(160)
    expect(service.getState().devices.B.output).toEqual(neutral)
  })

  it('真实手柄断开时释放手动输入，重插后需重新选择且旧按压不触发宏', async () => {
    const { service, sample } = test
    await service.command({ type: 'save', macro: { ...macro, target: 'A' } })
    await service.command({ type: 'enable', enabled: true })
    sample({ wButtons: buttonMasks.X })
    sample()
    expect(service.getState().devices.A.output).toEqual(neutral)
    sample({ wButtons: buttonMasks.Y })
    expect(service.getState().source).toBeUndefined()
    await service.command({ type: 'source', slot: 0 })
    sample({ wButtons: buttonMasks.Y })
    expect(service.getState().running).toHaveLength(0)
    sample({})
    sample({ wButtons: buttonMasks.Y })
    expect(service.getState().running).toHaveLength(1)
  })

  it('核对设备名时暂停宏，保存后恢复走位映射，重连清除名称', async () => {
    const { service, sample } = test
    await service.command({ type: 'enable', enabled: true })
    sample({ sThumbRX: 10000 })
    const direct = await service.command({ type: 'identify', player: 'A' })
    expect(direct.devices.A.output.sThumbRX).toBe(10000)
    expect(direct.devices.B.output).toEqual(neutral)
    const saved = await service.command({ type: 'confirm', name: 'Xbox Controller #2' })
    expect(saved.devices.A.gameName).toBe('Xbox Controller #2')
    expect(saved.devices.B.output.sThumbLX).toBe(10000)
    const reconnected = await service.command({ type: 'reconnect', player: 'A' })
    expect(reconnected.devices.A.gameName).toBeUndefined()
  })

  it('单手柄保留 View 和右摇杆直通，持续宏再次触发停止，双开配置独立', async () => {
    const { service, sample, connected } = test
    await service.command({ type: 'save', mode: 'single', macro: { ...macro, target: 'A', trigger: 'View', execution: { mode: 'continuous', count: 1 } } })
    await service.command({ type: 'enable', enabled: true, mode: 'single' })
    sample({})
    sample({ wButtons: buttonMasks.View, sThumbRX: 18000 })
    expect(service.getState().devices.A.output).toMatchObject({ wButtons: buttonMasks.View, sThumbRX: 18000 })
    expect(service.getState().running).toEqual([])
    expect([...connected.keys()]).toEqual(['A'])
    await service.command({ type: 'options', mode: 'single', globalEnabled: true })
    sample({})
    sample({ wButtons: buttonMasks.View })
    vi.advanceTimersByTime(201)
    expect(service.getState().devices.A.output.wButtons).toBe(buttonMasks.View | buttonMasks.X)
    sample({})
    sample({ wButtons: buttonMasks.View })
    expect(service.getState().running).toEqual([])
    expect(service.getState().profiles.coop.macros).toEqual([])
    await service.command({ type: 'enable', enabled: true, mode: 'coop' })
    expect([...connected.keys()]).toEqual(['A', 'B'])
    sample({ wButtons: buttonMasks.View })
    expect(service.getState().target).toBe('both')
    expect(service.canSendControllerAction()).toBe(false)
  })

  it('单手柄宏按次执行，失焦释放宏按键，喝药与手动输入合成', async () => {
    let foreground = true
    test.service.dispose()
    test = setup(() => foreground)
    const { service, sample } = test
    await service.command({ type: 'save', mode: 'single', macro: { ...macro, target: 'A', execution: { mode: 'count', count: 2 } } })
    await service.command({ type: 'options', mode: 'single', globalEnabled: true })
    await service.command({ type: 'enable', enabled: true, mode: 'single' })
    sample({})
    sample({ wButtons: buttonMasks.Y })
    service.tapPotion('dpad:left')
    expect(service.getState().devices.A.output.wButtons).toBe(buttonMasks.X | buttonMasks.Y | buttonMasks['←'])
    foreground = false
    service.refresh()
    vi.advanceTimersByTime(250)
    expect(service.getState().devices.A.output.wButtons).toBe(buttonMasks.Y)
    expect(service.getState().paused).toBe(true)
    foreground = true
    service.refresh()
    vi.advanceTimersByTime(100)
    expect(service.getState().devices.A.output.wButtons).toBe(buttonMasks.Y | buttonMasks.B)
    vi.advanceTimersByTime(51)
    expect(service.getState().devices.A.output.wButtons).toBe(buttonMasks.Y | buttonMasks.X)
    vi.advanceTimersByTime(201)
    expect(service.getState().running).toEqual([])
  })

  it('写入失败时只断开故障设备，健康设备继续输出', async () => {
    const { service, sample, submit } = test
    await service.command({ type: 'enable', enabled: true })
    submit.mockImplementationOnce(() => { throw new Error('写入失败') })
    sample({ wButtons: buttonMasks.X })
    expect(service.getState().devices.A.status).toBe('disconnected')
    expect(service.getState().devices.B.output.wButtons).toBe(buttonMasks.X)
  })
})
