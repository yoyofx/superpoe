import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { KeyboardInputSource, KeyboardOutput, type KeyboardInputEvent } from './macroKeyboard.js'
import { XInputSource, type ControllerInputEvent } from './macroXInput.js'
import { VirtualGamepad } from './virtualGamepad.js'
import type { MacroDefinition, MacroExecution, MacroInputFeedback, MacroInputMode, MacroState, MacroStep, MacroTrigger } from '../src/types/macro.js'

type MacroInputEvent = KeyboardInputEvent | ControllerInputEvent
type MacroFile = Pick<MacroState, 'version' | 'globalEnabled' | 'gameOnly' | 'macros'>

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
  private running = new Map<string, { stop: boolean }>()
  private lastInput: MacroInputFeedback | null = null
  private virtualGamepadEnabled = false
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
        try { this.virtualGamepad.setPhysicalState(state) } catch (error) { console.warn('[Macro] Controller passthrough failed:', error) }
      },
    )
  }

  start(): void {
    this.keyboardInput.start()
    this.controllerInput.start()
    this.publish()
  }

  dispose(): void {
    this.stopAll()
    this.keyboardInput.stop()
    this.controllerInput.stop()
    this.virtualGamepad.dispose()
    if (this.capture) {
      clearTimeout(this.capture.timer)
      this.capture.resolve(null)
      this.capture = undefined
    }
  }

  getState(): MacroState {
    return this.snapshot()
  }

  refresh(): void {
    this.publish()
  }

  async reconnectVirtualGamepad(): Promise<MacroState> {
    if (!this.virtualGamepadEnabled) return this.snapshot()
    try {
      await this.connectVirtualGamepad()
    } catch (error) {
      this.virtualGamepad.dispose()
      this.virtualGamepad.setError(error)
      this.virtualGamepadEnabled = false
    }
    this.publish()
    return this.snapshot()
  }

  async setVirtualGamepadEnabled(enabled: boolean): Promise<MacroState> {
    if (!enabled) {
      this.virtualGamepadEnabled = false
      this.stopAll()
      this.virtualGamepad.dispose()
      this.publish()
      return this.snapshot()
    }

    this.virtualGamepadEnabled = true
    try {
      await this.connectVirtualGamepad()
    } catch (error) {
      this.virtualGamepad.dispose()
      this.virtualGamepad.setError(error)
      this.virtualGamepadEnabled = false
    }
    this.publish()
    return this.snapshot()
  }

  private async connectVirtualGamepad(): Promise<void> {
    if (this.virtualGamepad.status().connected) return
    const connectedBeforeConnect = this.controllerInput.connectedSlots()
    const slotsBeforeConnect = new Set(connectedBeforeConnect)
    this.virtualGamepad.setExpectedSlot(this.controllerInput.nextAvailableSlot(connectedBeforeConnect))
    this.virtualGamepad.connectDevice()

    const deadline = Date.now() + 2_000
    while (Date.now() < deadline) {
      const newSlots = this.controllerInput.connectedSlots().filter((slot) => !slotsBeforeConnect.has(slot))
      const reportedSlot = this.virtualGamepad.getUserIndex()
      const newSlot = reportedSlot != null && newSlots.includes(reportedSlot) ? reportedSlot : newSlots[0]
      if (newSlot != null) {
        this.virtualGamepad.setExpectedSlot(newSlot)
        return
      }
      await sleep(50)
    }

    throw new Error('虚拟手柄已创建，但 XInput 未发现新增槽位')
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
    this.publish()
    return this.snapshot()
  }

  setGameOnly(gameOnly: boolean): MacroState {
    this.stateFile.gameOnly = gameOnly
    this.persist()
    this.publish()
    return this.snapshot()
  }

  canSendControllerAction(): boolean {
    return this.virtualGamepadEnabled && this.virtualGamepad.status().connected
  }

  async sendAction(device: MacroInputMode, code: string): Promise<void> {
    if (!this.isGameForeground()) return
    await this.executeAction(device, code)
  }

  saveMacro(value: unknown): MacroState {
    const macro = normalizeMacro(value)
    const duplicate = this.stateFile.macros.find((entry) => entry.id !== macro.id && entry.name === macro.name)
    if (duplicate) throw new Error('已经存在同名宏')
    const index = this.stateFile.macros.findIndex((entry) => entry.id === macro.id)
    if (index >= 0) this.stateFile.macros[index] = macro
    else this.stateFile.macros.push(macro)
    this.persist()
    this.publish()
    return this.snapshot()
  }

  deleteMacro(id: string): MacroState {
    this.stopMacro(id)
    this.stateFile.macros = this.stateFile.macros.filter((macro) => macro.id !== id)
    this.persist()
    this.publish()
    return this.snapshot()
  }

  async captureTrigger(mode: MacroInputMode): Promise<MacroTrigger | null> {
    this.cancelCapture()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.capture = undefined
        this.publish()
        resolve(null)
      }, 15_000)
      this.capture = { mode, resolve, timer }
      this.publish()
    })
  }

  cancelCapture(): void {
    if (!this.capture) return
    clearTimeout(this.capture.timer)
    this.capture.resolve(null)
    this.capture = undefined
    this.publish()
  }

  startRecording(mode: MacroInputMode, macroId: string, triggerCode?: string): MacroState {
    this.recording = { mode, macroId, triggerCode, steps: [] }
    this.publish()
    return this.snapshot()
  }

  stopRecording(): { state: MacroState; steps: MacroStep[] } {
    const steps = this.recording?.steps.map((step) => structuredClone(step)) || []
    this.recording = undefined
    this.publish()
    return { state: this.snapshot(), steps }
  }

  stopMacro(id: string): MacroState {
    const run = this.running.get(id)
    if (run) run.stop = true
    this.publish()
    return this.snapshot()
  }

  startMacro(id: string): MacroState {
    if (!this.stateFile.globalEnabled) throw new Error('请先开启按键精灵总开关')
    const macro = this.stateFile.macros.find(entry => entry.id === id)
    if (!macro) throw new Error('找不到按键精灵')
    if (!macro.enabled) throw new Error('请先启用这个按键精灵')
    if (macro.steps.length === 0) throw new Error('请先配置操作步骤')
    if (!this.running.has(id)) void this.execute(macro)
    return this.snapshot()
  }

  stopAll(): void {
    for (const run of this.running.values()) run.stop = true
    this.virtualGamepad.reset()
    this.publish()
  }

  private handleInput(event: MacroInputEvent): void {
    const feedback: MacroInputFeedback = { ...event, timestamp: Date.now() }
    this.lastInput = feedback
    this.onInputFeedback?.(structuredClone(feedback))

    if (this.capture && this.capture.mode === event.device) {
      const capture = this.capture
      clearTimeout(capture.timer)
      this.capture = undefined
      capture.resolve({ device: event.device, code: event.code, label: event.label })
      this.publish()
      return
    }

    if (this.recording && this.recording.mode === event.device && this.recording.triggerCode !== event.code) {
      this.recording.steps.push({
        id: randomUUID(),
        action: { device: event.device, code: event.code, label: event.label, type: 'click' },
        waitAfterMs: DEFAULT_WAIT_AFTER_MS,
      })
      this.publish()
    }

    if (!this.stateFile.globalEnabled) return
    for (const macro of this.stateFile.macros) {
      if (!macro.enabled || !macro.trigger || macro.trigger.device !== event.device || macro.trigger.code !== event.code) continue
      const usesController = macro.inputMode === 'controller' || macro.trigger.device === 'controller' || macro.steps.some((step) => step.action.device === 'controller')
      if (usesController && !this.virtualGamepadEnabled) continue
      if (this.stateFile.gameOnly && !this.isGameForeground()) continue
      const running = this.running.get(macro.id)
      if (running) {
        if (macro.execution.mode === 'continuous') running.stop = true
        continue
      }
      void this.execute(macro)
    }
  }

  private async execute(macro: MacroDefinition): Promise<void> {
    const run = { stop: false }
    this.running.set(macro.id, run)
    this.publish()
    try {
      const count = macro.execution.mode === 'continuous' ? Number.POSITIVE_INFINITY : macro.execution.count
      for (let iteration = 0; iteration < count && !run.stop; iteration += 1) {
        if (!await this.waitForGame(run)) break
        for (const step of macro.steps) {
          if (!await this.waitForGame(run)) break
          await this.executeAction(step.action.device, step.action.code)
          if (step.waitAfterMs > 0) await sleep(step.waitAfterMs)
        }
      }
    } catch (error) {
      console.warn('[Macro] Execution failed:', error)
    } finally {
      this.virtualGamepad.reset()
      this.running.delete(macro.id)
      this.publish()
    }
  }

  private async waitForGame(run: { stop: boolean }): Promise<boolean> {
    while (!run.stop && this.stateFile.gameOnly && !this.isGameForeground()) {
      this.virtualGamepad.reset()
      await sleep(100)
    }
    return !run.stop
  }

  private async executeAction(device: MacroInputMode, code: string): Promise<void> {
    if (device === 'keyboard') this.keyboardOutput.tap(code)
    else {
      if (!this.virtualGamepadEnabled || !this.virtualGamepad.status().connected) throw new Error('虚拟手柄未开启')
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
        enabled: this.virtualGamepadEnabled,
        message: !this.virtualGamepadEnabled && virtualGamepad.available ? '虚拟手柄未开启' : virtualGamepad.message,
      },
      capture: this.capture ? { mode: this.capture.mode } : null,
      recording: this.recording ? { mode: this.recording.mode, macroId: this.recording.macroId, steps: this.recording.steps } : null,
      runningMacroIds: [...this.running.keys()],
      pausedMacroIds: this.stateFile.gameOnly && !this.isGameForeground() ? [...this.running.keys()] : [],
      lastInput: this.lastInput,
    })
  }

  private publish(): void {
    this.onChanged?.(this.snapshot())
  }
}
