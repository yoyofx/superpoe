import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { buttons, controls, maxCoopSteps, type CoopMacro, type ControllerSettings, type ControllerMode } from '../src/types/controllerCoop.js'

export function validateMacro(input: CoopMacro, mode: ControllerMode = 'coop'): CoopMacro {
  if (!input || typeof input.id !== 'string' || !input.id || input.id.length > 128
    || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 128
    || typeof input.enabled !== 'boolean' || !controls.includes(input.trigger)
    || !['A', 'B', 'current', 'both'].includes(input.target)
    || !Array.isArray(input.steps) || !input.steps.length || input.steps.length > maxCoopSteps) {
    throw new Error('请检查手柄宏的名称、触发键、目标和动作序列')
  }
  const execution = input.execution ?? { mode: 'count', count: 1 }
  if (mode === 'single' && input.target !== 'A') throw new Error('单手柄宏只能输出到当前设备')
  if (!['count', 'continuous'].includes(execution.mode) || !Number.isInteger(execution.count) || execution.count < 1 || execution.count > 10_000
    || (mode === 'coop' && (execution.mode !== 'count' || execution.count !== 1))) throw new Error('无效的手柄宏执行方式')
  const steps = input.steps.map(step => {
    if (!step || !controls.includes(step.key) || !Number.isInteger(step.waitMs) || step.waitMs < 0 || step.waitMs > 60_000) {
      throw new Error('等待时间须为 0 到 60000 毫秒的整数')
    }
    return { key: step.key, waitMs: step.waitMs }
  })
  return { id: input.id, name: input.name.trim(), enabled: input.enabled, trigger: input.trigger, target: input.target, steps, execution: { mode: execution.mode, count: execution.count } }
}

export function defaultControllerSettings(): ControllerSettings {
  return {
    single: { macros: [], gameOnly: true, globalEnabled: false },
    coop: { switchKey: 'View', macros: [], gameOnly: false, globalEnabled: false },
  }
}

export function parseControllerSettings(data: ControllerSettings & { version: number }): ControllerSettings {
  if (data.version !== 2 || !buttons.includes(data.coop.switchKey)) throw new Error('手柄配置格式错误')
  const profile = (mode: ControllerMode) => {
    const { macros, gameOnly } = data[mode]
    if (!Array.isArray(macros) || typeof gameOnly !== 'boolean') throw new Error('手柄配置格式错误')
    return { macros: macros.map(macro => validateMacro(macro, mode)), gameOnly, globalEnabled: false }
  }
  return { single: profile('single'), coop: { ...profile('coop'), switchKey: data.coop.switchKey } }
}

export class ControllerCoopStore {
  private readonly file: string

  constructor(userData: string, readonly warning?: string, private readonly readOnly = false) {
    this.file = path.join(userData, 'controller', 'settings.v2.json')
  }

  load(): ControllerSettings {
    if (this.readOnly) return defaultControllerSettings()
    return parseControllerSettings(JSON.parse(readFileSync(this.file, 'utf8')))
  }

  save(settings: ControllerSettings) {
    if (this.readOnly) throw new Error(this.warning)
    mkdirSync(path.dirname(this.file), { recursive: true })
    const temporary = this.file + '.tmp'
    writeFileSync(temporary, JSON.stringify({ version: 2, ...settings, single: { ...settings.single, globalEnabled: false }, coop: { ...settings.coop, globalEnabled: false } }, null, 2), 'utf8')
    renameSync(temporary, this.file)
  }
}
