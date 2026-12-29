import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { KeyboardInputSource, KeyboardOutput, type KeyboardInputEvent } from './macroKeyboard.js'
import { XInputSource, type ControllerInputEvent } from './macroXInput.js'
import { VirtualGamepad } from './virtualGamepad.js'
import type { MacroDefinition, MacroExecution, MacroInputFeedback, MacroInputMode, MacroState, MacroStep, MacroTrigger } from '../src/types/macro.js'

type MacroInputEvent = KeyboardInputEvent | ControllerInputEvent
type MacroFile = Pick<MacroState, 'version' | 'globalEnabled' | 'gameOnly' | 'macros'>
type MacroRun = { stop: boolean; holdingButton?: boolean; cancelWait?: () => void }

const DEFAULT_WAIT_AFTER_MS = 500

function defaultMacroState(): MacroFile {
  return { version: 1, globalEnabled: false, gameOnly: true, macros: [] }
}

function normalizeExecution(value: unknown): MacroExecution {
  if (!value || typeof value !== 'object') return { mode: 'count', count: 1 }
  const input = value as Partial<MacroExecution>
  return {
    mode: input.mode === 'continuous' ? 'continuous' : 'count',
    count: Number.isInteger(input.count) && Number(input.count) > 0 && Number(input.count) <= 10_000 ? Number(input.count) : 1,
  }
}

function normalizeMacro(value: unknown): MacroDefinition {
  if (!value || typeof value !== 'object') throw new Error('Invalid macro')
  const input = value as Partial<MacroDefinition>
  if (typeof input.id !== 'string' || !input.id || input.id.length > 128) throw new Error('Invalid macro ID')
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 128) throw new Error('Invalid macro name')
  if (input.inputMode !== 'keyboard' && input.inputMode !== 'controller') throw new Error('Invalid macro input mode')
  const trigger = input.trigger && typeof input.trigger === 'object'
    ? normalizeTrigger(input.trigger)
    : null
  if (!Array.isArray(input.steps) || input.steps.length > 500) throw new Error('Invalid macro steps')
  const steps = input.steps.map(normalizeStep)
  return {
    id: input.id,
    name: input.name.trim(),
    enabled: input.enabled === true,
    inputMode: input.inputMode,
    trigger,
    execution: normalizeExecution(input.execution),
    steps,
  }
}

function normalizeTrigger(value: unknown): MacroTrigger {
  const input = value as Partial<MacroTrigger>
  if (input.device !== 'keyboard' && input.device !== 'controller') throw new Error('Invalid macro trigger device')
  if (typeof input.code !== 'string' || !input.code || input.code.length > 96) throw new Error('Invalid macro trigger code')
  if (typeof input.label !== 'string' || !input.label || input.label.length > 96) throw new Error('Invalid macro trigger label')
  return { device: input.device, code: input.code, label: input.label }
}

function normalizeStep(value: unknown): MacroStep {
  if (!value || typeof value !== 'object') throw new Error('Invalid macro step')
  const input = value as Partial<MacroStep>
  if (typeof input.id !== 'string' || !input.id || input.id.length > 128) throw new Error('Invalid macro step ID')
  if (!input.action || typeof input.action !== 'object') throw new Error('Invalid macro action')
  const action = input.action as Partial<MacroStep['action']>
  if (action.device !== 'keyboard' && action.device !== 'controller') throw new Error('Invalid macro action device')
  if (action.type !== 'click' || typeof action.code !== 'string' || !action.code || action.code.length > 96 || typeof action.label !== 'string' || !action.label) {
    throw new Error('Invalid macro action')
  }
  const waitAfterMs = typeof input.waitAfterMs === 'number' && Number.isFinite(input.waitAfterMs)
    ? Math.min(60_000, Math.max(0, Math.round(input.waitAfterMs)))
    : DEFAULT_WAIT_AFTER_MS
  return { id: input.id, action: { device: action.device, code: action.code, label: action.label, type: 'click' }, waitAfterMs }
}

function readMacroFile(filePath: string): MacroFile {
  if (!existsSync(filePath)) return defaultMacroState()
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<MacroFile>
    if (parsed.version !== 1 || !Array.isArray(parsed.macros)) return defaultMacroState()
    return {
      version: 1,
      globalEnabled: false,
      gameOnly: parsed.gameOnly !== false,
      macros: parsed.macros.map(normalizeMacro),
    }
  } catch {
    return defaultMacroState()
  }
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export class MacroService {
  private readonly filePath: string
  private readonly virtualGamepad = new VirtualGamepad()
  private readonly keyboardOutput = new KeyboardOutput()
  private readonly keyboardInput: KeyboardInputSource
  private readonly controllerInput: XInputSource
  private stateFile: MacroFile
  private capture?: { mode: MacroInputMode; resolve: (trigger: MacroTrigger | null) => void; timer: NodeJS.Timeout }
  private recording?: { mode: MacroInputMode; macroId: string; triggerCode?: string; steps: MacroStep[] }
  private running = new Map<string, MacroRun>()
  private started = false
  private gamePid?: number
  private lastInput: MacroInputFeedback | null = null
  private virtualGamepadEnabled = false
  private virtualGamepadGeneration = 0
  private virtualGamepadConnection?: { generation: number; promise: Promise<void> }
  private onChanged?: (state: MacroState) => void
  private onInputFeedback?: (event: MacroInputFeedback) => void

  constructor(
    userDataPath: string,
    private readonly isGameForeground: () => boolean,
    onChanged?: (state: MacroState) => void,
    onInputFeedback?: (event: MacroInputFeedback) => void,
  ) {
    this.filePath = path.join(userDataPath, 'macros', 'macros.v1.json')
    this.stateFile = readMacroFile(this.filePath)
    this.onChanged = onChanged
    this.onInputFeedback = onInputFeedback
    this.keyboardInput = new KeyboardInputSource((event) => this.handleInput(event))
    this.controllerInput = new XInputSource(
      (event) => this.handleInput(event),
      () => this.virtualGamepad.getUserIndex(),
      16,
      (state) => {
        if (!this.virtualGamepadEnabled || !this.virtualGamepad.status().connected) return
        try { this.virtualGamepad.setPhysicalState(state) } catch (error) { console.warn('[Macro] Controller passthrough failed:', error) }
      },
    )
  }

  start(): void {
    this.started = true
    this.syncInputSources()
    this.publish()
  }

  dispose(): void {
    this.started = false
    this.virtualGamepadEnabled = false
    this.virtualGamepadGeneration += 1
    this.virtualGamepadConnection = undefined
    this.cancelCapture()
    this.recording = undefined
    this.stopAll()
    this.syncInputSources()
    this.virtualGamepad.dispose()
  }

  private syncInputSources(): void {
    const mode = this.capture?.mode ?? this.recording?.mode
    const passthrough = this.canSendControllerAction()
    if (!this.started) {
      this.keyboardInput.stop()
      this.controllerInput.stop()
      return
    }
    if (mode) {
      if (mode === 'keyboard') this.keyboardInput.start()
      else this.keyboardInput.stop()
      if (mode === 'controller' && !this.virtualGamepadConnection) this.controllerInput.start()
      else if (passthrough) this.controllerInput.start([])
      else this.controllerInput.stop()
      return
    }
    const triggers = this.stateFile.globalEnabled
      ? this.stateFile.macros.filter(macro => macro.enabled && macro.steps.length > 0 && macro.trigger).map(macro => macro.trigger!)
      : []
    const keyboard = triggers.filter(trigger => trigger.device === 'keyboard').map(trigger => trigger.code)
    const controller = triggers.filter(trigger => trigger.device === 'controller').map(trigger => trigger.code)
    if (keyboard.length) this.keyboardInput.start(keyboard)
    else this.keyboardInput.stop()
    if (passthrough) {
      this.controllerInput.start(controller)
    } else {
      this.controllerInput.stop()
    }
  }

  getState(): MacroState {
    return this.snapshot()
  }

  refresh(pid?: number): void {
    const changedGame = this.gamePid != null && pid !== this.gamePid
    this.gamePid = pid
    if (changedGame && this.stateFile.gameOnly && this.running.size) this.stopAll()
    else this.refreshScope()
  }

  private paused(): boolean {
    return this.stateFile.gameOnly && !this.isGameForeground()
  }

  private refreshScope(): void {
    for (const run of this.running.values()) {
      if (run.holdingButton && this.paused()) this.virtualGamepad.reset()
      run.cancelWait?.()
    }
    this.publish()
  }

  async reconnectVirtualGamepad(): Promise<MacroState> {
    if (!this.virtualGamepadEnabled) return this.snapshot()
    return this.ensureVirtualGamepadConnected()
  }

  async setVirtualGamepadEnabled(enabled: boolean): Promise<MacroState> {
    if (!enabled) {
      this.virtualGamepadEnabled = false
      this.virtualGamepadGeneration += 1
      this.virtualGamepadConnection = undefined
      this.stopAll()
      this.virtualGamepad.dispose()
      this.syncInputSources()
      this.publish()
      return this.snapshot()
    }

    if (!this.virtualGamepadEnabled) {
      this.virtualGamepadEnabled = true
      this.virtualGamepadGeneration += 1
    }
    return this.ensureVirtualGamepadConnected()
  }

  private async ensureVirtualGamepadConnected(): Promise<MacroState> {
    const generation = this.virtualGamepadGeneration
    let attempt = this.virtualGamepadConnection
    if (!attempt || attempt.generation !== generation) {
      this.controllerInput.stop()
      attempt = { generation, promise: this.connectVirtualGamepad(generation) }
      this.virtualGamepadConnection = attempt
    }
    try {
      await attempt.promise
    } catch (error) {
      if (this.virtualGamepadEnabled && this.virtualGamepadGeneration === generation) {
        this.virtualGamepad.dispose()
        this.virtualGamepad.setError(error)
        this.virtualGamepadEnabled = false
      }
    }
    if (this.virtualGamepadConnection === attempt) this.virtualGamepadConnection = undefined
    if (this.virtualGamepadGeneration === generation) {
      this.syncInputSources()
      this.publish()
    }
    return this.snapshot()
  }

  private async connectVirtualGamepad(generation: number): Promise<void> {
    if (generation !== this.virtualGamepadGeneration || !this.virtualGamepadEnabled || this.virtualGamepad.status().connected) return
    const connectedBeforeConnect = this.controllerInput.connectedSlots()
    const slotsBeforeConnect = new Set(connectedBeforeConnect)
    this.virtualGamepad.setExpectedSlot(this.controllerInput.nextAvailableSlot(connectedBeforeConnect))
    this.virtualGamepad.connectDevice()

    const deadline = Date.now() + 2_000
    while (Date.now() < deadline) {
      if (generation !== this.virtualGamepadGeneration || !this.virtualGamepadEnabled) return
      const newSlots = this.controllerInput.connectedSlots().filter((slot) => !slotsBeforeConnect.has(slot))
      const reportedSlot = this.virtualGamepad.getUserIndex()
      const newSlot = reportedSlot != null && newSlots.includes(reportedSlot) ? reportedSlot : newSlots[0]
      if (newSlot != null) {
        this.virtualGamepad.setExpectedSlot(newSlot)
        return
      }
      await sleep(50)
    }

    if (generation === this.virtualGamepadGeneration && this.virtualGamepadEnabled) {
      throw new Error('虚拟手柄已创建，但 XInput 未发现新增槽位')
    }
  }

  setChangedListener(listener: (state: MacroState) => void): void {
    this.onChanged = listener
  }

  setInputFeedbackListener(listener: (event: MacroInputFeedback) => void): void {
    this.onInputFeedback = listener
  }

  setGlobalEnabled(enabled: boolean): MacroState {
    this.stateFile.globalEnabled = enabled
    if (!enabled) this.stopAll()
    this.persist()
    this.syncInputSources()
    this.publish()
    return this.snapshot()
  }

  setGameOnly(gameOnly: boolean): MacroState {
    this.stateFile.gameOnly = gameOnly
    this.persist()
    this.refreshScope()
    return this.snapshot()
  }

  canSendControllerAction(): boolean {
    return !this.virtualGamepadConnection && this.virtualGamepadEnabled && this.virtualGamepad.status().connected && this.virtualGamepad.getUserIndex() != null
  }

  async sendAction(device: MacroInputMode, code: string): Promise<boolean> {
    if (!this.started || this.capture || this.recording || !this.isGameForeground()) return false
    if (device === 'controller' && !this.canSendControllerAction()) return false
    await this.executeAction(device, code)
    return true
  }

  saveMacro(value: unknown): MacroState {
    const macro = normalizeMacro(value)
    const duplicate = this.stateFile.macros.find((entry) => entry.id !== macro.id && entry.name === macro.name)
    if (duplicate) throw new Error('已经存在同名宏')
    this.stopRun(macro.id)
    const index = this.stateFile.macros.findIndex((entry) => entry.id === macro.id)
    if (index >= 0) this.stateFile.macros[index] = macro
    else this.stateFile.macros.push(macro)
    this.persist()
    this.syncInputSources()
    this.publish()
    return this.snapshot()
  }

  deleteMacro(id: string): MacroState {
    this.stopMacro(id)
    this.stateFile.macros = this.stateFile.macros.filter((macro) => macro.id !== id)
    this.persist()
    this.syncInputSources()
    this.publish()
    return this.snapshot()
  }

  async captureTrigger(mode: MacroInputMode): Promise<MacroTrigger | null> {
    this.cancelCapture()
    this.recording = undefined
    this.stopAll()
    this.lastInput = null
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.capture = undefined
        this.syncInputSources()
        this.publish()
        resolve(null)
      }, 15_000)
      this.capture = { mode, resolve, timer }
      this.syncInputSources()
      this.publish()
    })
  }

  cancelCapture(): void {
    if (!this.capture) return
    clearTimeout(this.capture.timer)
    this.capture.resolve(null)
    this.capture = undefined
    this.syncInputSources()
    this.publish()
  }

  startRecording(mode: MacroInputMode, macroId: string, triggerCode?: string): MacroState {
    this.cancelCapture()
    this.stopAll()
    const savedTrigger = this.stateFile.macros.find(macro => macro.id === macroId)?.trigger
    this.recording = { mode, macroId, triggerCode: triggerCode ?? (savedTrigger?.device === mode ? savedTrigger.code : undefined), steps: [] }
    this.lastInput = null
    this.syncInputSources()
    this.publish()
    return this.snapshot()
  }

  stopRecording(): { state: MacroState; steps: MacroStep[] } {
    const steps = this.recording?.steps.map((step) => structuredClone(step)) || []
    this.recording = undefined
    this.syncInputSources()
    this.publish()
    return { state: this.snapshot(), steps }
  }

  private stopRun(id: string): void {
    const run = this.running.get(id)
    if (!run) return
    this.running.delete(id)
    run.stop = true
    run.cancelWait?.()
    if (run.holdingButton) this.virtualGamepad.reset()
  }

  stopMacro(id: string): MacroState {
    this.stopRun(id)
    this.publish()
    return this.snapshot()
  }

  private deviceReady(macro: MacroDefinition): boolean {
    return (macro.inputMode !== 'controller' && macro.trigger?.device !== 'controller' && !macro.steps.some(step => step.action.device === 'controller'))
      || this.canSendControllerAction()
  }

  startMacro(id: string): MacroState {
    if (!this.started) throw new Error('按键精灵输入服务不可用')
    if (this.capture || this.recording) throw new Error('请先结束录制或按键检测')
    if (!this.stateFile.globalEnabled) throw new Error('请先开启按键精灵总开关')
    const macro = this.stateFile.macros.find(entry => entry.id === id)
    if (!macro) throw new Error('找不到按键精灵')
    if (!macro.enabled) throw new Error('请先启用这个按键精灵')
    if (macro.steps.length === 0) throw new Error('请先配置操作步骤')
    if (!this.deviceReady(macro)) throw new Error('请先连接虚拟手柄')
    if (!this.running.has(id)) void this.execute(macro)
    return this.snapshot()
  }

  stopAll(): void {
    for (const id of this.running.keys()) this.stopRun(id)
    this.publish()
  }

  private handleInput(event: MacroInputEvent): void {
    const mode = this.capture?.mode ?? this.recording?.mode
    if (mode) {
      if (mode !== event.device) return
      const feedback: MacroInputFeedback = { ...event, timestamp: Date.now() }
      this.lastInput = feedback
      this.onInputFeedback?.(structuredClone(feedback))
      if (this.capture) {
        const capture = this.capture
        clearTimeout(capture.timer)
        this.capture = undefined
        capture.resolve({ device: event.device, code: event.code, label: event.label })
        this.syncInputSources()
        this.publish()
        return
      }
      if (this.recording && this.recording.triggerCode !== event.code && this.recording.steps.length < 500) {
        this.recording.steps.push({
          id: randomUUID(),
          action: { device: event.device, code: event.code, label: event.label, type: 'click' },
          waitAfterMs: DEFAULT_WAIT_AFTER_MS,
        })
        this.publish()
      }
      return
    }

    if (!this.started || !this.stateFile.globalEnabled || this.paused()) return
    for (const macro of this.stateFile.macros) {
      if (!macro.enabled || !macro.steps.length || !macro.trigger || macro.trigger.device !== event.device || macro.trigger.code !== event.code) continue
      if (!this.deviceReady(macro)) continue
      if (this.running.has(macro.id)) {
        if (macro.execution.mode === 'continuous') this.stopMacro(macro.id)
        continue
      }
      void this.execute(macro)
    }
  }

  private waitForRun(run: MacroRun, milliseconds: number): Promise<void> {
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer)
        if (run.cancelWait === finish) run.cancelWait = undefined
        resolve()
      }
      const timer = setTimeout(finish, milliseconds)
      run.cancelWait = finish
      if (run.stop) finish()
    })
  }

  private async execute(macro: MacroDefinition): Promise<void> {
    if (!macro.steps.length) return
    const run: MacroRun = { stop: false }
    this.running.set(macro.id, run)
    this.publish()
    try {
      const count = macro.execution.mode === 'continuous' ? Number.POSITIVE_INFINITY : macro.execution.count
      for (let iteration = 0; iteration < count && !run.stop; iteration += 1) {
        let waited = false
        for (const step of macro.steps) {
          while (!run.stop && this.paused()) await this.waitForRun(run, 100)
          if (run.stop) break
          run.holdingButton = step.action.device === 'controller'
          await this.executeAction(step.action.device, step.action.code)
          run.holdingButton = false
          let remaining = step.waitAfterMs
          while (!run.stop && remaining > 0) {
            waited = true
            if (this.paused()) {
              await this.waitForRun(run, 100)
            } else {
              const start = Date.now()
              await this.waitForRun(run, remaining)
              remaining -= Math.max(0, Date.now() - start)
            }
          }
        }
        if (!waited && !run.stop) await this.waitForRun(run, 0)
      }
    } catch (error) {
      console.warn('[Macro] Execution failed:', error)
    } finally {
      if (this.running.get(macro.id) === run) {
        this.stopRun(macro.id)
        this.publish()
      }
    }
  }

  private async executeAction(device: MacroInputMode, code: string): Promise<void> {
    if (device === 'keyboard') {
      this.keyboardInput.suppress(code)
      this.keyboardOutput.tap(code)
    }
    else {
      if (!this.canSendControllerAction()) throw new Error('虚拟手柄未开启')
      await this.virtualGamepad.tap(code)
    }
  }

  private persist(): void {
    const directory = path.dirname(this.filePath)
    mkdirSync(directory, { recursive: true })
    const temporary = this.filePath + '.tmp'
    writeFileSync(temporary, JSON.stringify(this.stateFile, null, 2), 'utf8')
    renameSync(temporary, this.filePath)
  }

  private snapshot(): MacroState {
    const virtualGamepad = this.virtualGamepad.status()
    return structuredClone({
      ...this.stateFile,
      virtualGamepad: {
        ...virtualGamepad,
        connected: virtualGamepad.connected && !this.virtualGamepadConnection,
        xInputIndex: this.virtualGamepadConnection ? undefined : virtualGamepad.xInputIndex,
        enabled: this.virtualGamepadEnabled,
        message: !this.virtualGamepadEnabled && virtualGamepad.available ? '虚拟手柄未开启' : virtualGamepad.message,
      },
      capture: this.capture ? { mode: this.capture.mode } : null,
      recording: this.recording ? { mode: this.recording.mode, macroId: this.recording.macroId, steps: this.recording.steps } : null,
      runningMacroIds: [...this.running.keys()],
      pausedMacroIds: this.running.size && this.paused() ? [...this.running.keys()] : [],
      lastInput: this.lastInput,
    })
  }

  private publish(): void {
    this.onChanged?.(this.snapshot())
  }
}
