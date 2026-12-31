import { combineOutput, heldMask, neutral, nextTarget, readEdges, resolveTargets, routeInput, sameReport } from '../src/engine/controllerCoopRouting.js'
import { buttonMasks, buttons, controlForCode, controls, maxCoopSteps, players, type Control, type ControllerState, type CoopCommand, type CoopDevice, type CoopMacro, type CoopRecording, type ControllerMode, type ControllerSettings, type CoopState, type Player } from '../src/types/controllerCoop.js'
import type { ControllerGamepadService, Scan } from './controllerGamepadService.js'
import { ControllerCoopMacroService } from './controllerCoopMacroService.js'
import { validateMacro, type ControllerCoopStore } from './controllerCoopStore.js'

function inactiveDevice(): CoopDevice {
  return { status: 'off', output: { ...neutral }, macroActive: false }
}

function validatePlayer(player: Player) {
  if (!players.includes(player)) throw new Error('请选择虚拟手柄 A 或 B')
}

type Gamepads = Pick<ControllerGamepadService, 'bindCoop' | 'physicalSlots' | 'takeOver' | 'releaseCoop' | 'connect' | 'disconnect' | 'submit'>

export class ControllerCoopService {
  private readonly state: CoopState
  private readonly macros = new ControllerCoopMacroService(() => this.renderOutputs(true), () => this.state.paused)
  private capture?: { resolve: (key: Control | null) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  private recording?: { trigger?: Control; resolve: (result: CoopRecording) => void }
  private recordingMode?: ControllerMode
  private potion?: { key: Control; timer: NodeJS.Timeout }
  private firstSample = true
  private disposed = false
  private refreshTimer?: NodeJS.Timeout
  private lastUpdate = 0

  constructor(
    private readonly gamepads: Gamepads,
    private readonly store: Pick<ControllerCoopStore, 'load' | 'save' | 'warning'>,
    private readonly changed: (state: CoopState) => void,
    private readonly isGameForeground = () => true,
  ) {
    this.state = {
      profiles: store.load(), mode: 'coop', paused: false, migrationWarning: store.warning, sequence: 0, enabled: false, starting: false, driverMissing: false,
      sources: [], input: { ...neutral }, consumed: 0, target: 'both', running: [], devices: { A: inactiveDevice(), B: inactiveDevice() },
    }
    gamepads.bindCoop(states => this.sample(states))
  }

  getState(): CoopState {
    if (!this.state.enabled && !this.state.starting) this.updateSources(this.gamepads.physicalSlots())
    return structuredClone(this.state)
  }

  private get activePlayers(): readonly Player[] {
    return this.state.mode === 'single' ? ['A'] : players
  }

  private prepareRecording(mode: ControllerMode) {
    if (mode !== 'coop' && mode !== 'single') throw new Error('无效的手柄模式')
    const state = this.state
    if (this.disposed || state.starting || state.identifying) throw new Error('当前无法录制')
    if (state.source === undefined && state.sources.length === 1) this.selectSource(state.sources[0])
    if (state.source === undefined) throw new Error('请连接并选择真实手柄后再录制')
    this.cancelCapture()
    this.recordingMode = mode
  }

  async captureTrigger(mode: ControllerMode = 'coop'): Promise<Control | null> {
    this.prepareRecording(mode)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.finishCapture(new Error('录制超时，请重新录制')), 15_000)
      this.capture = { resolve, reject, timer }
    })
  }

  async recordSteps(trigger?: Control, mode: ControllerMode = 'coop'): Promise<CoopRecording> {
    if (trigger !== undefined && !controls.includes(trigger)) throw new Error('无效的触发键')
    this.prepareRecording(mode)
    return new Promise(resolve => {
      this.recording = { trigger, resolve }
      this.state.recording = { steps: [] }
      this.publish(true)
    })
  }

  cancelCapture() {
    this.finishCapture(null)
    this.finishRecording()
    this.recordingMode = undefined
  }

  private finishRecording(message?: string) {
    if (!this.recording || !this.state.recording) return
    this.recording.resolve({ steps: this.state.recording.steps, message })
    this.recording = undefined
    this.state.recording = undefined
    this.publish(true)
  }

  private finishCapture(result: Control | null | Error) {
    if (!this.capture) return
    clearTimeout(this.capture.timer)
    if (result instanceof Error) this.capture.reject(result)
    else this.capture.resolve(result)
    this.capture = undefined
  }

  dispose() {
    this.disposed = true
    this.cancelCapture()
    clearTimeout(this.refreshTimer)
    this.macros.cancelFor()
    this.clearPotion()
    for (const player of players) this.gamepads.disconnect(player)
  }

  async command(command: CoopCommand): Promise<CoopState> {
    if (!command || typeof command !== 'object' || this.disposed) throw new Error('手柄服务不可用')
    const state = this.state
    if (state.starting || (command.type === 'enable' && players.some(player => state.devices[player].status === 'connecting'))) {
      throw new Error('正在切换手柄，请稍候')
    }
    const mode = 'mode' in command ? command.mode ?? state.mode : state.mode
    if (mode !== 'single' && mode !== 'coop') throw new Error('无效的手柄模式')
    const profile = state.profiles[mode]
    if (command.type !== 'enable') state.error = undefined
    switch (command.type) {
      case 'enable':
        if (typeof command.enabled !== 'boolean') throw new Error('无效的手柄开关')
        if (!command.enabled && mode !== state.mode) throw new Error('请关闭当前运行的手柄模式')
        if (command.enabled !== state.enabled || (command.enabled && mode !== state.mode)) await this.setEnabled(command.enabled, mode)
        break
      case 'options': {
        const { gameOnly = profile.gameOnly, globalEnabled = profile.globalEnabled } = command
        if (typeof gameOnly !== 'boolean' || typeof globalEnabled !== 'boolean') throw new Error('无效的手柄宏设置')
        this.save(mode, { gameOnly, globalEnabled })
        if (mode === state.mode) {
          if (!globalEnabled) this.macros.cancelFor()
          this.refresh()
        }
        break
      }
      case 'source':
        if (state.identifying) throw new Error('请先结束设备核对')
        if (!state.enabled) this.updateSources(this.gamepads.physicalSlots())
        if (!state.sources.includes(command.slot)) throw new Error('输入源已断开，请重新选择')
        this.selectSource(command.slot)
        break
      case 'cycleTarget':
      case 'target': {
        if (!state.enabled || state.mode !== 'coop' || state.identifying) throw new Error('当前无法切换目标')
        const target = command.type === 'cycleTarget' ? nextTarget(state.target) : command.target
        if (target !== 'both') validatePlayer(target)
        state.target = target
        break
      }
      case 'switchKey':
        if (state.identifying || !buttons.includes(command.key)) throw new Error('请选择有效的切换键')
        this.save('coop', { switchKey: command.key })
        this.blockHeldSwitch()
        break
      case 'reconnect':
        validatePlayer(command.player)
        if (!this.activePlayers.includes(command.player)) throw new Error('当前模式没有该手柄')
        if (!state.enabled || state.identifying || this.activePlayers.some(p => state.devices[p].status === 'connecting')) throw new Error('当前无法重连')
        this.firstSample = true
        this.disconnect(command.player)
        this.renderOutputs(true)
        await this.connect(command.player)
        break
      case 'identify':
        validatePlayer(command.player)
        if (!state.enabled || state.source === undefined || state.identifying || this.activePlayers.some(p => state.devices[p].status !== 'connected')) {
          throw new Error('请先连接真实手柄和虚拟手柄')
        }
        this.cancelCapture()
        this.macros.cancelFor()
        this.clearPotion()
        state.identifying = command.player
        for (const player of players) {
          if (!this.submit(player, neutral, false)) break
        }
        break
      case 'confirm': {
        if (!state.identifying || typeof command.name !== 'string' || !command.name.trim() || command.name.length > 80) throw new Error('请输入游戏中显示的设备名')
        const name = command.name.trim()
        if (players.some(p => p !== state.identifying && state.devices[p].gameName === name)) throw new Error('另一台手柄已使用该名称')
        state.devices[state.identifying].gameName = name
        state.identifying = undefined
        break
      }
      case 'cancel':
        state.identifying = undefined
        break
      case 'save': {
        const macro = validateMacro(command.macro, mode)
        if (profile.macros.some(item => item.id !== macro.id && item.name === macro.name)) throw new Error('已经存在同名手柄宏')
        const macros = profile.macros.some(item => item.id === macro.id)
          ? profile.macros.map(item => item.id === macro.id ? macro : item) : [...profile.macros, macro]
        this.save(mode, { macros })
        if (!macro.enabled && mode === state.mode) this.macros.stop(macro.id)
        break
      }
      case 'delete':
      case 'start':
      case 'stop': {
        const macro = profile.macros.find(item => item.id === command.id)
        if (!macro) throw new Error('找不到手柄宏')
        if (mode !== state.mode && command.type !== 'delete') throw new Error('请先开启当前手柄模式')
        if (command.type === 'start') this.startMacro(macro)
        else {
          if (command.type === 'delete') this.save(mode, { macros: profile.macros.filter(item => item.id !== macro.id) })
          if (mode === state.mode) this.macros.stop(macro.id)
        }
        break
      }
      case 'stopAll':
        this.macros.cancelFor()
        break
      default: throw new Error('未知的手柄操作')
    }
    this.renderOutputs(true)
    return structuredClone(state)
  }

  private save(mode: ControllerMode, patch: Partial<ControllerSettings['coop']>) {
    const profiles = { ...this.state.profiles, [mode]: { ...this.state.profiles[mode], ...patch } }
    this.store.save(profiles)
    this.state.profiles = profiles
  }

  refresh() {
    const state = this.state
    const paused = state.enabled && state.profiles[state.mode].gameOnly && !this.isGameForeground()
    if (paused === state.paused) return
    state.paused = paused
    if (paused) {
      this.macros.pause()
      this.clearPotion()
    }
    this.renderOutputs(true)
  }

  canSendControllerAction() {
    const state = this.state
    return state.enabled && state.mode === 'single' && !state.identifying && state.source !== undefined && state.devices.A.status === 'connected'
  }

  tapPotion(code: string) {
    const key = controlForCode(code)
    if (!key || !this.canSendControllerAction() || !this.isGameForeground()) throw new Error('单手柄输出不可用')
    this.clearPotion()
    this.potion = { key, timer: setTimeout(() => {
      this.potion = undefined
      this.renderOutputs(true)
    }, 50) }
    this.renderOutputs(true)
  }

  private clearPotion() {
    clearTimeout(this.potion?.timer)
    this.potion = undefined
  }

  private async setEnabled(enabled: boolean, mode: ControllerMode) {
    const state = this.state
    this.cancelCapture()
    state.starting = true
    state.error = undefined
    state.driverMissing = false
    this.publish(true)
    try {
      if (enabled) {
        if (state.enabled) await this.shutdown()
        state.mode = mode
        this.updateSources(this.gamepads.physicalSlots())
        if (state.source === undefined && state.sources.length === 1) this.selectSource(state.sources[0])
        if (state.source === undefined) throw new Error('请连接并选择真实手柄')
        if (state.sources.length + this.activePlayers.length > 4) throw new Error('XInput 槽位不足，请释放其他手柄后重试')
        this.gamepads.takeOver()
        this.firstSample = true
        for (const player of this.activePlayers) {
          if (state.source === undefined) throw new Error('真实手柄已断开，请重新选择')
          await this.connect(player)
        }
        if (state.source === undefined || !this.gamepads.physicalSlots().includes(state.source)) throw new Error('真实手柄已断开，请重新选择')
        if (this.activePlayers.some(player => state.devices[player].status !== 'connected')) throw new Error('虚拟手柄在启动过程中断开')
        state.enabled = true
        state.target = mode === 'single' ? 'A' : 'both'
        this.firstSample = true
        this.refresh()
        this.blockHeldSwitch()
      } else {
        await this.shutdown()
      }
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error)
      state.driverMissing = state.error.includes('驱动未安装')
      if (enabled) await this.shutdown()
    } finally {
      state.starting = false
    }
  }

  private async shutdown() {
    this.state.enabled = false
    this.state.paused = false
    this.clearPotion()
    this.state.target = 'both'
    this.state.identifying = undefined
    this.state.input = { ...neutral }
    this.firstSample = true
    this.state.consumed = 0
    this.macros.cancelFor()
    for (const player of players) this.state.devices[player] = inactiveDevice()
    await this.gamepads.releaseCoop()
    this.updateSources(this.gamepads.physicalSlots())
  }

  private async connect(player: Player) {
    const device: CoopDevice = { ...inactiveDevice(), status: 'connecting' }
    this.state.devices[player] = device
    this.publish(true)
    try {
      const slot = await this.gamepads.connect(player)
      if (this.disposed || this.state.devices[player] !== device) return
      device.slot = slot
      device.status = 'connected'
    } catch (error) {
      device.status = 'disconnected'
      device.error = error instanceof Error ? error.message : String(error)
      if (!this.state.enabled) throw error
    }
  }

  private disconnect(player: Player, error?: string) {
    this.gamepads.disconnect(player)
    this.clearPotion()
    this.macros.cancelFor(player)
    this.state.identifying = undefined
    this.state.devices[player] = { ...inactiveDevice(), status: 'disconnected', error }
  }

  private updateSources(sources: number[]) {
    const state = this.state
    if (sources.join() === state.sources.join()) return false
    state.sources = sources
    for (const player of players) state.devices[player].gameName = undefined
    if (state.source !== undefined && !sources.includes(state.source)) {
      this.finishCapture(new Error('真实手柄已断开，请重新选择输入源'))
      this.finishRecording('真实手柄已断开，录制已停止')
      this.macros.cancelFor()
      this.clearPotion()
      state.source = undefined
      this.firstSample = true
      state.input = { ...neutral }
      state.identifying = undefined
      this.state.consumed = 0
    }
    return true
  }

  private selectSource(slot: number) {
    if (this.state.source === slot) return
    this.cancelCapture()
    this.macros.cancelFor()
    this.clearPotion()
    this.state.source = slot
    this.state.error = undefined
    this.state.input = { ...neutral }
    this.state.consumed = 0
    this.firstSample = true
  }

  private blockHeldSwitch() {
    if (this.state.mode === 'coop') this.state.consumed |= this.state.input.wButtons & buttonMasks[this.state.profiles.coop.switchKey]
  }

  private sample(states: Scan) {
    const state = this.state
    if (this.disposed) return
    let changed = false
    for (const player of players) {
      const slot = state.devices[player].slot
      if (slot === undefined) continue
      if (!states.delete(slot)) {
        this.disconnect(player, '虚拟手柄已断开')
        changed = true
      }
    }
    const connecting = players.some(player => state.devices[player].status === 'connecting')
    const sources = [...states.keys()].filter(slot => !connecting || state.sources.includes(slot))
    if (this.updateSources(sources)) changed = true
    const input = state.source === undefined ? neutral : states.get(state.source) ?? neutral
    if (!changed && !this.firstSample && sameReport(input, state.input)) return
    const previous = state.input
    state.input = input
    if (state.starting || state.identifying || this.firstSample) {
      this.firstSample = false
      state.consumed &= heldMask(input)
      if (state.enabled) {
        this.blockHeldSwitch()
        this.renderOutputs(changed)
      } else this.publish(changed)
      return
    }
    const recording = this.capture || this.recording
    const mode = recording ? this.recordingMode : state.mode
    const switchKey = mode === 'coop' ? state.profiles.coop.switchKey : undefined
    const edges = readEdges(input, previous, switchKey, state.consumed)
    if ((this.capture || this.recording) && edges.newlyPressed) {
      if (state.enabled) state.consumed = edges.blocked | edges.newlyPressed
      if (this.recording && state.recording) {
        const { steps } = state.recording
        for (const key of edges.triggers) {
          if (key === this.recording.trigger) continue
          steps.push({ key, waitMs: 500 })
          if (steps.length === maxCoopSteps) {
            this.finishRecording('已录满 ' + maxCoopSteps + ' 步，录制已停止')
            break
          }
        }
      } else if (edges.triggers.length) this.finishCapture(edges.triggers[0])
      else if (edges.switched) this.finishCapture(new Error(switchKey + ' 已用于切换目标，请重新录制'))
      if (state.enabled) this.renderOutputs(true)
      else this.publish(true)
      return
    }
    if (!state.enabled) {
      state.consumed = 0
      this.publish(changed)
      return
    }
    state.consumed = edges.blocked
    if (edges.switched) state.target = nextTarget(state.target)
    this.renderOutputs(changed || edges.switched)
    const profile = state.profiles[state.mode]
    if (!profile.globalEnabled || state.paused) return
    for (const macro of profile.macros) {
      if (!macro.enabled || !edges.triggers.includes(macro.trigger)) continue
      if (macro.execution?.mode === 'continuous' && state.running.some(run => run.id === macro.id)) {
        this.macros.stop(macro.id)
        continue
      }
      try { this.startMacro(macro) } catch (error) {
        state.error = error instanceof Error ? error.message : String(error)
        this.publish(true)
      }
    }
  }

  private startMacro(macro: CoopMacro) {
    const state = this.state
    if (!state.enabled || !state.profiles[state.mode].globalEnabled || state.identifying || !macro.enabled || state.source === undefined) throw new Error('请连接手柄、开启宏总开关和该手柄宏，并结束设备核对')
    const targets = resolveTargets(macro.target, state.target)
    for (const player of targets) {
      if (state.devices[player].status !== 'connected') throw new Error(`虚拟手柄 ${player} 未连接`)
    }
    state.error = undefined
    this.macros.start(macro, targets)
  }

  private renderOutputs(immediate: boolean) {
    const state = this.state
    if (this.disposed) return
    if (state.enabled) {
      const manual = routeInput(state.input, state.target, state.consumed, state.identifying)
      const destination = state.identifying ?? state.target
      const order: Player[] = destination === 'A' ? ['B', 'A'] : ['A', 'B']
      for (const player of order) {
        const held = this.macros.held(player)
        if (player === 'A' && this.potion) held.push(this.potion.key)
        if (!this.submit(player, combineOutput(manual[player], held), held.length > 0)) return
      }
    }
    state.running = this.macros.running
    this.publish(immediate)
  }

  private submit(player: Player, report: ControllerState, macroActive: boolean) {
    const device = this.state.devices[player]
    if (device.status !== 'connected') return true
    if (!sameReport(report, device.output)) {
      try {
        this.gamepads.submit(player, report)
        device.output = report
      } catch (error) {
        this.disconnect(player, error instanceof Error ? error.message : String(error))
        this.renderOutputs(true)
        return false
      }
    }
    device.macroActive = macroActive
    return true
  }

  private publish(immediate: boolean) {
    if (this.disposed) return
    const wait = 33 - (Date.now() - this.lastUpdate)
    if (!immediate && wait > 0) {
      this.refreshTimer ??= setTimeout(() => this.publish(true), wait)
      return
    }
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    this.lastUpdate = Date.now()
    this.state.sequence++
    this.changed(structuredClone(this.state))
  }
}
