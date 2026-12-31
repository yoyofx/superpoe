import { readTree, route, revise, type PlanMetrics } from './lab.js'
import type { TreeData } from '../../types/tree.js'

// Each intermediate step must remain connected in both weapon sets.
export async function planRefunds(
  xml: string,
  tree: TreeData,
  area: string[],
  locked: string[],
  count: number,
  metric: string,
  evaluate: (xml: string) => Promise<PlanMetrics>,
  signal: AbortSignal,
  minimum: PlanMetrics = {},
) {
  const state = readTree(xml)
  const region = [...new Set(area)].filter((id) => state.nodes.includes(id) && !locked.includes(id))
  if (!Number.isSafeInteger(count) || count < 1 || count > region.length)
    throw Error('请框选足够的已分配普通节点，锁定节点不参与回收')
  const base = await evaluate(xml)
  signal.throwIfAborted()
  const before = base[metric]
  if (before == null || !Number.isFinite(before)) throw Error('缺少目标基准，请选择有效技能或防御目标')
  let layer: string[][] = [[]],
    limited = false,
    reason = ''
  let checks = 0
  for (let depth = 0; depth < count; depth++) {
    const unique = new Map<string, string[]>()
    scan: for (const previous of layer) {
      for (const id of region) {
        if (previous.includes(id)) continue
        const refunds = [...previous, id]
        const key = [...refunds].sort().join(',')
        if (unique.has(key)) continue
        if (++checks % 24 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        try {
          route(state, tree, { refunds, locked })
        } catch (e) {
          reason = e instanceof Error ? e.message : ''
          continue
        }
        unique.set(key, refunds)
        if (unique.size >= 20) {
          limited = true
          break scan
        }
      }
    }
    if (!unique.size) throw Error('未找到可安全回收的路线。' + reason)
    layer = [...unique.values()]
  }
  const ranked: { refunds: string[]; delta: number; xml: string }[] = []
  let attempted = 0
  for (const refunds of layer.slice(0, 10)) {
    signal.throwIfAborted()
    const copy = revise(xml, { refunds, locked }, tree)
    attempted++
    let values: PlanMetrics
    try {
      values = await evaluate(copy.xml)
    } catch {
      signal.throwIfAborted()
      continue
    }
    signal.throwIfAborted()
    const after = values[metric]
    if (
      after == null ||
      !Number.isFinite(after) ||
      Object.entries(minimum).some(
        ([key, v]) => v != null && (values[key] == null || !Number.isFinite(values[key]) || values[key]! < v),
      )
    )
      continue
    ranked.push({ xml: copy.xml, refunds, delta: after - before })
  }
  if (!ranked.length) throw Error('没有可验证且满足保底条件的回收方案')
  return {
    plans: ranked.sort((a, b) => b.delta - a.delta).slice(0, 3),
    attempted,
    limited: limited || attempted < layer.length,
  }
}
