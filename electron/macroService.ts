import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { KeyboardInputSource, KeyboardOutput, parseKeyboardCode, isMouseKey, type KeyboardInputEvent } from './macroKeyboard.js'
import type { MacroDefinition, MacroExecution, MacroInputFeedback, MacroInputMode, MacroState, MacroStep, MacroTrigger } from '../src/types/macro.js'


export type MacroFile = Pick<MacroState, 'version' | 'globalEnabled' | 'gameOnly' | 'macros'>

const DEFAULT_WAIT_AFTER_MS = 500

function defaultMacroState(): MacroFile {
  return { version: 2, globalEnabled: false, gameOnly: true, macros: [] }
}

function normalizeExecution(value: unknown): MacroExecution {
  const input = value as MacroExecution
  if (!input || !['continuous', 'count'].includes(input.mode) || !Number.isInteger(input.count) || input.count < 1 || input.count > 10_000) throw new Error('无效的执行方式')
  return { mode: input.mode, count: input.count }
}

export function normalizeMacro(value: unknown): MacroDefinition {
  if (!value || typeof value !== 'object') throw new Error('Invalid macro')
  const input = value as Partial<MacroDefinition>
  if (typeof input.id !== 'string' || !input.id || input.id.length > 128) throw new Error('Invalid macro ID')
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 128) throw new Error('Invalid macro name')
  if (input.inputMode !== 'keyboard' && input.inputMode !== 'mouse') throw new Error('Invalid macro input mode')
  const trigger = input.trigger && typeof input.trigger === 'object'
    ? normalizeTrigger(input.trigger)
    : null
  if (!Array.isArray(input.steps) || input.steps.length > 500) throw new Error('Invalid macro steps')
  const steps = input.steps.map(normalizeStep)
  if (!trigger || trigger.device !== input.inputMode || !steps.length || typeof input.enabled !== 'boolean') throw new Error('请设置触发键和操作序列')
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
  if (input.device !== 'keyboard' && input.device !== 'mouse') throw new Error('Invalid macro trigger device')
  if (typeof input.code !== 'string' || !input.code || input.code.length > 96) throw new Error('Invalid macro trigger code')
  if (typeof input.label !== 'string' || !input.label || input.label.length > 96) throw new Error('Invalid macro trigger label')
  const vk = parseKeyboardCode(input.code)
  if (!vk || vk === 3 || isMouseKey(vk) !== (input.device === 'mouse')) throw new Error('无效的键鼠按键')
  return { device: input.device, code: input.code, label: input.label }
}

function normalizeStep(value: unknown): MacroStep {
  if (!value || typeof value !== 'object') throw new Error('Invalid macro step')
  const input = value as Partial<MacroStep>
  if (typeof input.id !== 'string' || !input.id || input.id.length > 128) throw new Error('Invalid macro step ID')
  if (!input.action || typeof input.action !== 'object') throw new Error('Invalid macro action')
  const action = input.action as Partial<MacroStep['action']>
  if (action.device !== 'keyboard' && action.device !== 'mouse') throw new Error('Invalid macro action device')
  if (action.type !== 'click' || typeof action.code !== 'string' || !action.code || action.code.length > 96 || typeof action.label !== 'string' || !action.label) {
    throw new Error('Invalid macro action')
  }
  const waitAfterMs = input.waitAfterMs
  if (typeof waitAfterMs !== 'number' || !Number.isInteger(waitAfterMs) || waitAfterMs < 0 || waitAfterMs > 60_000) throw new Error('无效的等待时间')
  normalizeTrigger(action)
  return { id: input.id, action: { device: action.device, code: action.code, label: action.label, type: 'click' }, waitAfterMs }
}

export function parseMacroFile(parsed: MacroFile): MacroFile {
  if (parsed.version !== 2 || !Array.isArray(parsed.macros) || typeof parsed.gameOnly !== 'boolean') throw new Error('键鼠宏配置格式错误')
  return { version: 2, globalEnabled: false, gameOnly: parsed.gameOnly, macros: parsed.macros.map(normalizeMacro) }
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export class MacroService {
  private readonly filePath: string
  private readonly keyboardOutput = new KeyboardOutput()
  private readonly keyboardInput: KeyboardInputSource
  private stateFile: MacroFile
  private capture?: { mode: MacroInputMode; resolve: (trigger: MacroTrigger | null) => void; timer: NodeJS.Timeout }
  private recording?: { mode: MacroInputMode; macroId: string; triggerCode?: string; steps: MacroStep[] }
  private running = new Map<string, { stop: boolean }>()
  private lastInput: MacroInputFeedback | null = null
  private onChanged?: (state: MacroState) => void
  private onInputFeedback?: (event: MacroInputFeedback) => void

  constructor(
    userDataPath: string,
    private readonly isGameForeground: () => boolean,
    onChanged?: (state: MacroState) => void,
    onInputFeedback?: (event: MacroInputFeedback) => void,
    private readonly migrationWarning?: string,
    private readonly readOnly = false,
  ) {
    this.filePath = path.join(userDataPath, 'macros', 'macros.v2.json')
    this.stateFile = readOnly ? defaultMacroState() : parseMacroFile(JSON.parse(readFileSync(this.filePath, 'utf8')))
    this.onChanged = onChanged
    this.onInputFeedback = onInputFeedback
    this.keyboardInput = new KeyboardInputSource((event) => this.handleInput(event))
  }

  start(): void {
    this.keyboardInput.start()
    this.publish()
  }

  dispose(): void {
    this.stopAll()
    this.keyboardInput.stop()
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

  setChangedListener(listener: (state: MacroState) => void): void {
    this.onChanged = listener
  }

  setInputFeedbackListener(listener: (event: MacroInputFeedback) => void): void {
    this.onInputFeedback = listener
  }

  setGlobalEnabled(enabled: boolean): MacroState {
    if (this.readOnly) throw new Error(this.migrationWarning)
    this.stateFile.globalEnabled = enabled
    if (!enabled) this.stopAll()
    this.publish()
    return this.snapshot()
  }

  setGameOnly(gameOnly: boolean): MacroState {
    if (this.readOnly) throw new Error(this.migrationWarning)
    this.persist({ ...this.stateFile, gameOnly })
    this.publish()
    return this.snapshot()
  }

  sendKeyboardAction(code: string) {
    if (this.isGameForeground()) this.keyboardOutput.tap(code, 'keyboard')
  }

  saveMacro(value: unknown): MacroState {
    if (this.readOnly) throw new Error(this.migrationWarning)
    const macro = normalizeMacro(value)
    const duplicate = this.stateFile.macros.find((entry) => entry.id !== macro.id && entry.name === macro.name)
    if (duplicate) throw new Error('已经存在同名宏')
    const index = this.stateFile.macros.findIndex((entry) => entry.id === macro.id)
    const macros = [...this.stateFile.macros]
    if (index >= 0) macros[index] = macro
    else macros.push(macro)
    this.persist({ ...this.stateFile, macros })
    if (!macro.enabled) this.stopMacro(macro.id)
    this.publish()
    return this.snapshot()
  }

  deleteMacro(id: string): MacroState {
    if (this.readOnly) throw new Error(this.migrationWarning)
    this.persist({ ...this.stateFile, macros: this.stateFile.macros.filter(macro => macro.id !== id) })
    this.stopMacro(id)
    this.publish()
    return this.snapshot()
  }

  async captureTrigger(mode: MacroInputMode): Promise<MacroTrigger | null> {
    if (this.recording) throw new Error('请先停止录制步骤')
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
    this.cancelCapture()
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
    if (run) {
      run.stop = true
      this.running.delete(id)
    }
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
    this.running.clear()
    this.publish()
  }

  private handleInput(event: KeyboardInputEvent): void {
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

    if (this.capture) return
    if (this.recording) {
      if (event.code === 'vk:27' && event.device === 'keyboard') {
        this.stopRecording()
        return
      }
      if (this.recording.triggerCode === event.code || this.recording.steps.length >= 500) return
      this.recording.steps.push({
        id: randomUUID(),
        action: { device: event.device, code: event.code, label: event.label, type: 'click' },
        waitAfterMs: DEFAULT_WAIT_AFTER_MS,
      })
      this.publish()
      return
    }

    if (!this.stateFile.globalEnabled) return
    for (const macro of this.stateFile.macros) {
      if (!macro.enabled || !macro.trigger || macro.trigger.device !== event.device || macro.trigger.code !== event.code) continue
      if (this.stateFile.gameOnly && !this.isGameForeground()) continue
      const running = this.running.get(macro.id)
      if (running) {
        if (macro.execution.mode === 'continuous') this.stopMacro(macro.id)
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
          if (!await this.waitForGame(run) || run.stop) break
          this.keyboardOutput.tap(step.action.code, step.action.device)
          if (step.waitAfterMs > 0) await sleep(step.waitAfterMs)
        }
      }
    } catch (error) {
      console.warn('[Macro] Execution failed:', error)
    } finally {
      if (this.running.get(macro.id) === run) this.running.delete(macro.id)
      this.publish()
    }
  }

  private async waitForGame(run: { stop: boolean }): Promise<boolean> {
    while (!run.stop && this.stateFile.gameOnly && !this.isGameForeground()) {
      await sleep(100)
    }
    return !run.stop
  }

  private persist(next: MacroFile): void {
    const directory = path.dirname(this.filePath)
    mkdirSync(directory, { recursive: true })
    const temporary = this.filePath + '.tmp'
    writeFileSync(temporary, JSON.stringify({ ...next, globalEnabled: false }, null, 2), 'utf8')
    renameSync(temporary, this.filePath)
    this.stateFile = next
  }

  private snapshot(): MacroState {
    return structuredClone({
      ...this.stateFile,
      migrationWarning: this.migrationWarning,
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
