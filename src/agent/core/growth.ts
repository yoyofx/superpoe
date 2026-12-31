import { parseEquipmentXml } from '../../engine/equipment.js'
import { readTree, revise, route, type PlanChange } from './lab.js'
import type { TreeData } from '../../types/tree.js'

export function growthSteps(xml: string, tree: TreeData, settings: PlanChange, from: number, to: number) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to <= from || to > 100)
    throw new Error('目标等级需更高且不超过 100')
  if (settings.refunds?.length || settings.allocation) throw new Error('升级只分配普通点数，请单独处理洗点及武器组')
  const state = readTree(xml)
  const eq = parseEquipmentXml(xml)
  const set = eq?.itemSets.find((s) => s.id === eq.activeItemSetId) ?? eq?.itemSets[0]
  for (const slot of set?.slots ?? []) {
    if (!slot.active) continue
    const item = eq?.itemsById[slot.itemId]
    const level = Number(item?.levelReq)
    if (Number.isFinite(level) && level > from + 1)
      throw new Error(slot.name + ' 的装备需要 Lv.' + level + '，请先为 Lv.' + (from + 1) + ' 选择可用装备')
  }
  const plan = route(state, tree, { ...settings, budget: to - from })
  return Array.from({ length: to - from }, (_, i) => ({
    level: from + i + 1,
    node: plan.path[i],
    remaining: Math.max(0, i + 1 - plan.path.length),
  }))
}

export async function growthCopies(
  xml: string,
  tree: TreeData,
  settings: PlanChange,
  from: number,
  to: number,
  signal: AbortSignal,
  verify: (xml: string, level: number) => Promise<void>,
) {
  const steps = growthSteps(xml, tree, settings, from, to)
  const copies = []
  const targets: string[] = []
  for (const step of steps) {
    signal.throwIfAborted()
    if (step.node) targets.push(step.node)
    if ((step.level - from) % 5 && step.level !== to) continue
    const part = revise(xml, { ...settings, targets, budget: step.level - from, level: step.level }, tree)
    if (part.path.join(',') !== targets.join(',')) throw new Error('路线已发生变化，请重新规划')
    await verify(part.xml, step.level)
    signal.throwIfAborted()
    copies.push({ ...part, label: 'Lv.' + step.level + ' · 余 ' + step.remaining + ' 点' })
  }
  return copies
}

export function refundPreview(xml: string, tree: TreeData, settings: PlanChange, count: number, defensive: boolean) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 150 || settings.allocation)
    throw new Error('请选择普通点数，并设置 1 到 150 的回收上限')
  const initial = readTree(xml)
  const keep = new Set([...(settings.locked || []), ...(settings.targets || [])])
  const affinity = defensive
    ? /life|shield|armour|evasion|block|resist/i
    : /damage|critical|attack speed|cast speed|penetrat/i
  const possible = initial.nodes
    .filter((id) => {
      const n = tree.nodes[id]
      return n && !keep.has(id) && !n.ascendancyName && !n.isJewelSocket && ['Normal', 'Notable'].includes(n.type)
    })
    .sort(
      (a, b) =>
        Number(affinity.test(tree.nodes[a].stats?.join(' '))) - Number(affinity.test(tree.nodes[b].stats?.join(' '))),
    )
  const result: string[] = []
  let state = initial
  while (result.length < count) {
    const found = possible.find((id) => {
      if (result.includes(id)) return false
      try {
        state = route(state, tree, { refunds: [id], locked: settings.locked }).state
        return true
      } catch {
        return false
      }
    })
    if (!found) break
    result.push(found)
  }
  if (!result.length) throw new Error('没有可安全回收的节点，已保留锁定分支和核心节点')
  return result
}
