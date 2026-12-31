import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migrateMacros } from '../../electron/macroMigration.js'
import { ControllerCoopStore } from '../../electron/controllerCoopStore.js'
import { MacroService } from '../../electron/macroService.js'
import { KeyboardInputSource, KeyboardOutput, mouseButton, mouseInputBuffer } from '../../electron/macroKeyboard.js'

const keyboard = {
  id: '1', name: '测试', enabled: true, inputMode: 'keyboard',
  trigger: { device: 'keyboard', code: 'vk:113', label: 'F2' }, execution: { mode: 'count', count: 2 },
  steps: [{ id: 'a', action: { device: 'keyboard', code: 'vk:81', label: 'Q', type: 'click' }, waitAfterMs: 123 }],
}
const controller = {
  ...keyboard, inputMode: 'controller', execution: { mode: 'continuous', count: 4 },
  trigger: { device: 'controller', code: 'button:back', label: 'Back' },
  steps: [{ id: 'a', action: { device: 'controller', code: 'trigger:rt', label: 'RT', type: 'click' }, waitAfterMs: 0 }],
}
const coop = { id: '1', name: '测试', enabled: true, trigger: 'X', target: 'current', steps: [{ key: 'Y', waitMs: 25 }] }
let root: string
const file = (relative: string) => path.join(root, relative)
const read = (relative: string) => JSON.parse(readFileSync(file(relative), 'utf8'))
const write = (relative: string, data: unknown) => writeFileSync(file(relative), JSON.stringify(data))
const manifest = 'controller/migration.v2.json'
const keyboardFile = 'macros/macros.v2.json'
const controllerFile = 'controller/settings.v2.json'

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'superpoe-macros-'))
  mkdirSync(file('macros'))
  mkdirSync(file('controller-coop'))
  write('macros/macros.v1.json', { version: 1, globalEnabled: true, gameOnly: false, macros: [keyboard, controller] })
  write('controller-coop/settings.v1.json', { version: 1, switchKey: 'Menu', macros: [coop] })
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

describe('手柄和键鼠宏拆分', () => {
  it('同名同 ID 宏分区迁移，保留时间和执行方式，删除后重启不恢复', () => {
    expect(migrateMacros(root).readOnly).toBe(false)
    const store = new ControllerCoopStore(root)
    const settings = store.load()
    expect(settings.single).toEqual({ gameOnly: false, globalEnabled: false, macros: [{
      id: '1', name: '测试', enabled: true, target: 'A', trigger: 'View', execution: controller.execution, steps: [{ key: 'RT', waitMs: 0 }],
    }] })
    expect(settings.coop).toMatchObject({ switchKey: 'Menu', gameOnly: false, globalEnabled: false, macros: [{ ...coop, execution: { mode: 'count', count: 1 } }] })
    expect(read(keyboardFile)).toMatchObject({ gameOnly: false, globalEnabled: false, macros: [keyboard] })
    settings.single.macros = []
    store.save(settings)
    migrateMacros(root)
    expect(store.load().single.macros).toEqual([])
    expect(read('macros/macros.v1.json').macros).toEqual([keyboard, controller])
  })

  it('混合输入和未知编码保留原始条目，其他宏照常迁移', () => {
    const mixed = { ...controller, steps: keyboard.steps }
    const unknown = { ...keyboard, trigger: { ...keyboard.trigger, code: 'unknown' } }
    write('macros/macros.v1.json', { version: 1, macros: [mixed, unknown, keyboard, controller] })
    expect(migrateMacros(root).warning).toContain('2 条')
    expect(read(manifest).pending.map((item: { original: unknown }) => item.original)).toEqual([mixed, unknown])
    expect(read(keyboardFile).macros).toEqual([keyboard])
  })

  it('中断后续写缺失文件，已提交文件被改动时保留现场', () => {
    migrateMacros(root)
    write(manifest, { ...read(manifest), complete: false })
    renameSync(file(controllerFile), file(controllerFile + '.migration'))
    expect(migrateMacros(root).readOnly).toBe(false)
    expect(read(manifest).complete).toBe(true)
    write(manifest, { ...read(manifest), complete: false })
    write(keyboardFile, { edited: true })
    expect(migrateMacros(root).readOnly).toBe(true)
    expect(read(keyboardFile)).toEqual({ edited: true })
  })

  it('无清单的新文件和损坏的旧文件均阻止覆盖', () => {
    write(keyboardFile, { macros: [] })
    expect(migrateMacros(root).readOnly).toBe(true)
    expect(read(keyboardFile)).toEqual({ macros: [] })
    rmSync(file(keyboardFile))
    write('macros/macros.v1.json', null)
    expect(migrateMacros(root).readOnly).toBe(true)
  })

  it('键鼠混合录制按顺序记录，录制期间不触发宏，拒绝手柄写入', () => {
    migrateMacros(root)
    const tap = vi.spyOn(KeyboardOutput.prototype, 'tap').mockImplementation(() => {})
    const service = new MacroService(root, () => true)
    const input = service as unknown as { keyboardInput: { onPress: ConstructorParameters<typeof KeyboardInputSource>[0] } }
    try {
      service.setGlobalEnabled(true)
      service.startRecording('keyboard', '1')
      input.keyboardInput.onPress({ device: 'mouse', code: 'vk:6', label: '侧键 2' })
      input.keyboardInput.onPress({ device: 'keyboard', code: 'vk:113', label: 'F2' })
      expect(service.stopRecording().steps.map(step => step.action.device)).toEqual(['mouse', 'keyboard'])
      expect(tap).not.toHaveBeenCalled()
      expect(service.getState().runningMacroIds).toEqual([])
      expect(() => service.saveMacro(controller)).toThrow()
      expect(() => service.saveMacro({ ...keyboard, steps: controller.steps })).toThrow()
    } finally {
      service.dispose()
    }
  })

  it('五个鼠标按钮的按下、释放和侧键编码匹配 Windows INPUT', () => {
    expect([0x201, 0x204, 0x207, 0x20b, 0x20b].map((message, i) => mouseButton(message, i === 4 ? 0x20000 : 0x10000))).toEqual([1, 2, 4, 5, 6])
    for (const [vk, flag] of [[1, 2], [2, 8], [4, 32], [5, 128], [6, 128]]) {
      const down = mouseInputBuffer(vk, false)
      expect(down.readUInt32LE(16)).toBe(vk > 4 ? vk - 4 : 0)
      expect(down.readUInt32LE(20)).toBe(flag)
      expect(mouseInputBuffer(vk, true).readUInt32LE(20)).toBe(flag * 2)
    }
  })
})
