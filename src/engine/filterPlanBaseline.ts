import type { FilterBaselineInspection, FilterColor, FilterEffectPreset, FilterEffects, FilterPlanItem } from '../types/filterPlan.js'

type Truth = boolean | undefined
type Probe = { base: string; class?: string; gem?: number; rarity: number[]; currency: boolean }
type Test = (item: Probe) => Truth
type Block = { order: number; show: boolean; next: boolean; tests: Test[]; actions: Map<string, string> }
type Index = { common: Block[]; exact: Map<string, Block[]> }
type Outcome = { show: boolean; actions: Map<string, string> }

const rarity = ['Normal', 'Magic', 'Rare', 'Unique']
const ops = new Set(['=', '==', '!=', '<', '<=', '>', '>='])
const actionGroup = new Map(Object.entries({
  PlayEffect: 'beam', MinimapIcon: 'icon', SetFontSize: 'size', SetTextColor: 'text', SetBorderColor: 'border', SetBackgroundColor: 'background',
  PlayAlertSound: 'builtin', PlayAlertSoundPositional: 'builtin', CustomAlertSound: 'custom', CustomAlertSoundOptional: 'custom',
  EnableDropSound: 'drop', DisableDropSound: 'drop', EnableDropSoundIfAlertSound: 'dropIf', DisableDropSoundIfAlertSound: 'dropIf',
}))
const flags = new Set('Corrupted TwiceCorrupted Mirrored Identified FracturedItem SynthesisedItem AnyEnchantment ShapedMap ElderMap BlightedMap UberBlightedMap Replica'.split(' '))
const mods = new Set('HasExplicitMod HasEnchantment EnchantmentPassiveNode HasImplicitMod HasInfluence'.split(' '))
const words = (line: string) => line.match(/"[^"]*"|[^\s"#]+|#[^\r\n]*/g)?.filter(word => !word.startsWith('#')) ?? []
const name = (word: string) => word.replace(/^"|"$/g, '').toLowerCase()
const unknown: Test = () => undefined

function compare(left: number, op: string, right: number) {
  switch (op) {
    case '>': return left > right
    case '>=': return left >= right
    case '<': return left < right
    case '<=': return left <= right
    case '!=': return left !== right
    default: return left === right
  }
}

function test(field: string, args: string[]): Test {
  const op = ops.has(args[0]) ? args.shift()! : '='
  if (!args.length) return unknown
  const equality = ['=', '==', '!='].includes(op)
  if (field === 'Class' || field === 'BaseType') {
    if (!equality) return unknown
    const names = args.map(name)
    return item => {
      const value = field === 'Class' ? item.class : item.base
      if (!value) return undefined
      if (op === '=') return names.some(candidate => value.includes(candidate))
      return names.includes(value) === (op === '==')
    }
  }
  if (field === 'Rarity') {
    const values = args.map(value => rarity.indexOf(value))
    if (values.includes(-1) || (values.length > 1 && !equality)) return unknown
    return item => {
      const outcomes = item.rarity.map(value => values.length === 1 ? compare(value, op, values[0]) : values.includes(value) === (op !== '!='))
      return outcomes.every(outcome => outcome === outcomes[0]) ? outcomes[0] : undefined
    }
  }
  if (field === 'GemLevel' || field === 'StackSize' || field === 'Quality') {
    const threshold = Number(args[0])
    if (args.length !== 1 || !Number.isFinite(threshold)) return unknown
    return item => {
      const value = field === 'GemLevel' ? item.gem : item.currency ? (field === 'StackSize' ? 1 : 0) : undefined
      return value === undefined ? undefined : compare(value, op, threshold)
    }
  }
  if (flags.has(field) && equality && args.length === 1 && /^(True|False)$/.test(args[0])) {
    const match = ((field === 'Identified') === (args[0] === 'True')) === (op !== '!=')
    return item => item.currency ? match : undefined
  }
  if (mods.has(field) && op !== '!=') return item => item.currency ? false : undefined
  return unknown
}

export function filterBlocks(text: string): Index {
  const index: Index = { common: [], exact: new Map() }
  let block: Block | undefined, bases: string[] | undefined, order = 0
  const commit = () => {
    if (!block) return
    if (!bases) index.common.push(block)
    else for (const base of new Set(bases)) {
      const list = index.exact.get(base)
      if (list) list.push(block)
      else index.exact.set(base, [block])
    }
  }
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const [command, ...args] = words(line)
    if (!command) continue
    if (command === 'Show' || command === 'Hide' || command === 'Minimal') {
      commit()
      block = { order: order++, show: command === 'Show', next: false, tests: [], actions: new Map() }
      bases = undefined
    } else if (block) {
      const group = actionGroup.get(command)
      if (command === 'Continue') block.next = true
      else if (group) block.actions.set(group, [command, ...args].join(' '))
      else if (command === 'BaseType' && args[0] === '==' && args.length > 1 && !bases) bases = args.slice(1).map(name)
      else block.tests.push(test(command, args))
    }
  }
  commit()
  return index
}

/** 按块顺序走一遍通用块与匹配基底的块；条件无法判定时按分支合并，两端一致才继承。 */
function resolveStyle(index: Index, probe: Probe): Outcome | undefined {
  const key = (state: Outcome) => JSON.stringify([state.show, [...state.actions.values()].sort()])
  let active: Outcome[] = [{ show: false, actions: new Map() }]
  let completed: Outcome | undefined
  const finish = (state: Outcome) => {
    if (completed && key(completed) !== key(state)) return false
    completed = state
    return true
  }
  const exact = index.exact.get(probe.base) ?? []
  let i = 0, j = 0
  while (active.length && (i < index.common.length || j < exact.length)) {
    const common = index.common[i], specific = exact[j]
    const block = common && (!specific || common.order < specific.order) ? index.common[i++] : exact[j++]
    const answers = block.tests.map(check => check(probe))
    if (answers.includes(false)) continue
    const paths = new Map<string, Outcome>()
    for (const state of active) {
      if (answers.includes(undefined)) paths.set(key(state), state)
      const match = { show: block.show, actions: new Map([...state.actions, ...block.actions]) }
      if (block.next) paths.set(key(match), match)
      else if (!finish(match)) return undefined
    }
    if (paths.size > 32) return undefined
    active = [...paths.values()]
  }
  for (const state of active) if (!finish(state)) return undefined
  return completed
}

export function baselineStyle(index: Index, item: FilterPlanItem | undefined): string[] | undefined {
  if (!item || item.ambiguous || item.members || !(item.base ?? item.name)) return undefined
  const probe = probeOf(item)
  const outcome = resolveStyle(index, probe)
  return outcome?.show ? [...outcome.actions.values()] : undefined
}

function probeOf(item: FilterPlanItem): Probe {
  // 交易所目录里的物品没有 class/rarity 字段，默认按可堆叠通货处理（Stackable Currency）。
  const currency = item.currencyProbe === true || (item.class === undefined && item.rarity === undefined)
  return {
    base: (item.base ?? item.name).toLowerCase(),
    class: (item.class ?? (currency ? 'Stackable Currency' : undefined))?.toLowerCase(),
    gem: item.gemLevel,
    rarity: item.rarity === 'NonUnique' ? [0, 1, 2] : item.rarity ? [rarity.indexOf(item.rarity)] : currency ? [0] : [0, 1, 2, 3],
    currency,
  }
}

function parseColor(args: string[]): FilterColor | undefined {
  const channels = args.slice(0, 3).map(Number)
  if (channels.length !== 3 || channels.some((channel) => !Number.isFinite(channel))) return undefined
  const alpha = args[3] === undefined ? 255 : Number(args[3])
  return [channels[0], channels[1], channels[2], Number.isFinite(alpha) ? alpha : 255]
}

/** 把规则动作解析成结构化特效；按固定键序解析，保证相同特效得到相同的预设键。 */
function parseEffects(actions: Map<string, string>): FilterEffects {
  const ordered = [...actions.entries()].sort(([left], [right]) => left.localeCompare(right))
  const effects: FilterEffects = {}
  let builtin: { id: number; volume: number; positional?: boolean } | undefined
  for (const [group, value] of ordered) {
    const [command, ...args] = words(value)
    if (group === 'beam') {
      if (args[0] && args[0] !== 'None') effects.beam = { color: args[0], ...(args.includes('Temp') ? { temporary: true } : {}) }
    } else if (group === 'icon') {
      const size = Number(args[0])
      if (args[1] && args[2] && Number.isFinite(size) && args[2] !== '-1') effects.icon = { size, color: args[1], shape: args[2] }
    } else if (group === 'size') {
      const size = Number(args[0])
      if (Number.isFinite(size)) effects.fontSize = size
    } else if (group === 'text' || group === 'border' || group === 'background') {
      const color = parseColor(args)
      if (color) effects[group === 'text' ? 'text' : group === 'border' ? 'border' : 'background'] = color
    } else if (group === 'builtin') {
      const id = Number(args[0])
      const volume = Number(args[1] ?? 50)
      if (Number.isInteger(id) && id >= 1 && id <= 16) {
        builtin = { id, volume: Number.isFinite(volume) ? volume : 50, ...(command === 'PlayAlertSoundPositional' ? { positional: true } : {}) }
      }
    } else if (group === 'custom') {
      const file = args[0]?.replace(/^"|"$/g, '')
      if (file && !/^(?:none|0)$/i.test(file)) {
        effects.sound = {
          file, ...(command === 'CustomAlertSoundOptional' ? { optional: true } : {}),
          ...(command === 'CustomAlertSoundOptional' && builtin ? { fallback: builtin } : {}),
        }
      }
    }
  }
  if (builtin && !('sound' in effects)) effects.sound = builtin
  return effects
}

/** 检查基础过滤器的显示特效：目录物品样式 + 去重后的特效预设（带来源物品的预设会随基础过滤器更新）。 */
export function inspectBaseline(text: string, items: FilterPlanItem[]): FilterBaselineInspection {
  const index = filterBlocks(text)
  const styles: FilterBaselineInspection['styles'] = {}
  for (const item of items) {
    if (!item || item.ambiguous || item.members || !(item.base ?? item.name)) continue
    const outcome = resolveStyle(index, probeOf(item))
    const label = item.localName ?? item.name
    if (!outcome?.show) {
      styles[item.id] = { effects: {}, actions: [], warning: `无法确定基础过滤器中「${label}」的显示特效，使用游戏默认显示样式。` }
      continue
    }
    styles[item.id] = { effects: parseEffects(outcome.actions), actions: [...outcome.actions.values()] }
  }
  const presets = new Map<string, FilterEffectPreset>()
  const add = (effects: FilterEffects, sourceItemId?: string) => {
    if (!Object.keys(effects).length) return
    const key = JSON.stringify(effects)
    let preset = presets.get(key)
    if (!preset) {
      preset = { id: `base-${presets.size + 1}`, ...effects }
      presets.set(key, preset)
    }
    if (sourceItemId !== undefined) (preset.sourceItemIds ??= []).push(sourceItemId)
  }
  const seen = new Set<number>()
  for (const block of [...index.common, ...index.exact.values()].flat()) {
    if (seen.has(block.order)) continue
    seen.add(block.order)
    if (block.show) add(parseEffects(block.actions))
  }
  for (const [itemId, style] of Object.entries(styles)) if (!style.warning) add(style.effects ?? {}, itemId)
  return { styles, presets: [...presets.values()] }
}
