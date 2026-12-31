import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { buttons, controlForCode, type CoopMacro } from '../src/types/controllerCoop.js'
import type { MacroDefinition } from '../src/types/macro.js'
import { defaultControllerSettings, parseControllerSettings, validateMacro } from './controllerCoopStore.js'
import { normalizeMacro, parseMacroFile, type MacroFile } from './macroService.js'

function read(file: string) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function write(file: string, data: unknown) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = file + '.tmp'
  writeFileSync(temporary, JSON.stringify(data, null, 2), { encoding: 'utf8', flush: true })
  renameSync(temporary, file)
}

function checksum(file: string) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

type LegacyMacro = Omit<MacroDefinition, 'inputMode' | 'trigger' | 'steps'> & {
  inputMode: string
  trigger: { device: string; code: string; label: string }
  steps: { id: string; waitAfterMs: number; action: { device: string; code: string; label: string; type: string } }[]
}

function convertController(raw: LegacyMacro): CoopMacro {
  const key = (action: LegacyMacro['trigger']) => {
    const control = controlForCode(action.code)
    if (!action.label || action.device !== 'controller' || !control) throw new Error('混合设备或未知手柄按键')
    return control
  }
  if (!raw.trigger || !raw.execution || !Array.isArray(raw.steps)) throw new Error('手柄宏缺少必要配置')
  return validateMacro({
    id: raw.id, name: raw.name, enabled: raw.enabled, trigger: key(raw.trigger), target: 'A', execution: raw.execution,
    steps: raw.steps.map(step => {
      if (typeof step.id !== 'string' || !step.id || step.action.type !== 'click') throw new Error('无效的手柄动作')
      return { key: key(step.action), waitMs: step.waitAfterMs }
    }),
  }, 'single')
}

function migrateOldFiles(root: string) {
  const oldMacros = path.join(root, 'macros', 'macros.v1.json')
  const oldCoop = path.join(root, 'controller-coop', 'settings.v1.json')
  const keyboard: MacroFile = { version: 2, globalEnabled: false, gameOnly: true, macros: [] }
  const controller = { version: 2, ...defaultControllerSettings() }
  const pending: { source: string; index: number; reason: string; original: unknown }[] = []
  function collect<T extends { id: string; name: string }>(source: string, list: T[], raw: unknown, index: number, convert: () => T) {
    try {
      const entry = convert()
      if (list.some(item => item.id === entry.id || item.name === entry.name)) throw new Error('同一模式下的名称或 ID 重复')
      list.push(entry)
    } catch (error) {
      pending.push({ source, index, reason: String(error), original: raw })
    }
  }
  if (existsSync(oldMacros)) {
    const data = read(oldMacros)
    if (data.version !== 1 || !Array.isArray(data.macros)) throw new Error('旧按键精灵配置损坏')
    controller.single.gameOnly = keyboard.gameOnly = data.gameOnly !== false
    data.macros.forEach((raw: LegacyMacro, index: number) => {
      if (raw?.inputMode === 'controller') collect(oldMacros, controller.single.macros, raw, index, () => convertController(raw))
      else collect(oldMacros, keyboard.macros, raw, index, () => {
        const entry = normalizeMacro(raw)
        if (entry.inputMode !== 'keyboard' || entry.steps.some(step => step.action.device !== 'keyboard')) throw new Error('混合设备或未知输入')
        return entry
      })
    })
  }
  if (existsSync(oldCoop)) {
    const data = read(oldCoop)
    if (data.version !== 1 || !buttons.includes(data.switchKey) || !Array.isArray(data.macros)) throw new Error('旧双开配置损坏')
    controller.coop.switchKey = data.switchKey
    data.macros.forEach((raw: CoopMacro, index: number) => collect(oldCoop, controller.coop.macros, raw, index, () => validateMacro(raw)))
  }
  return { keyboard, controller, pending }
}

export function migrateMacros(root: string) {
  const manifest = path.join(root, 'controller', 'migration.v2.json')
  const files = [path.join(root, 'macros', 'macros.v2.json'), path.join(root, 'controller', 'settings.v2.json')]
  const staged = files.map(file => file + '.migration')
  const validate = (paths: string[]) => {
    parseMacroFile(read(paths[0]))
    parseControllerSettings(read(paths[1]))
  }
  try {
    if (!existsSync(manifest)) {
      if (files.some(existsSync)) throw new Error('存在未登记的新配置')
      const { keyboard, controller, pending } = migrateOldFiles(root)
      write(staged[0], keyboard)
      write(staged[1], controller)
      validate(staged)
      write(manifest, { complete: false, files: files.map((file, i) => ({ file, checksum: checksum(staged[i]) })), pending })
    }
    const record = read(manifest)
    if (typeof record.complete !== 'boolean' || !Array.isArray(record.pending) || record.files?.length !== files.length) throw new Error('迁移清单损坏')
    if (!record.complete) {
      const sources = files.map((file, i) => existsSync(file) ? file : staged[i])
      if (sources.some((file, i) => checksum(file) !== record.files[i].checksum)) throw new Error('配置与迁移清单不一致')
      validate(sources)
      files.forEach((file, i) => { if (sources[i] !== file) renameSync(sources[i], file) })
      write(manifest, { ...record, complete: true })
    }
    validate(files)
    return { readOnly: false, warning: record.pending.length ? '有 ' + record.pending.length + ' 条旧宏待处理，原始配置见 ' + manifest : undefined }
  } catch (error) {
    return { readOnly: true, warning: '宏配置读取失败，已暂停保存。请检查 ' + manifest + ' · ' + String(error) }
  }
}
