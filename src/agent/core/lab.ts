import { PobBuildObject, type PobTreeState } from '../../engine/pobBuildObject.js'
import { parseSkillsXml } from '../../engine/skills.js'
import { canAssignWeaponMode, getAllocationPath, getImplicitRootIds, type NodeWeaponSets } from '../../engine/passiveAllocation.js'
import { resolveTreeClass, resolveTreeAscendancy } from '../../engine/treeClassResolution.js'
import { getPowerStatValue } from '../../engine/calculationMetrics.js'
import type { TreeData } from '../../types/tree.js'
import type { AgentBuildSnapshot } from '../../types/agent.js'
import type { CharacterCalculation } from './tools/buildSummary.js'

export type Mode = 'COMBAT' | 'UNBUFFED'
export type PlanMetrics = Record<string, number | null>
type DamageEvidence = {
  appliedSupports?:string[]
  groupId: string
  mode: Mode
  actor?: string
  source?: string
  minion?: string
  contributors: import('../../types/calc.js').SkillDpsEntry[]
}
const evidence = new WeakMap<PlanMetrics, DamageEvidence>()
const inactiveBonds = new WeakMap<PlanMetrics,Record<string,string[]>>()
export function unresolvedModifiers(values:PlanMetrics,slot:string,mods:{text:string;group:string}[]){
  const inactive=inactiveBonds.get(values)?.[slot]??[]
  return mods.filter(m=>m.group!=='rune'||!inactive.includes(m.text)).length
}
export const damageEvidence = (metrics: PlanMetrics) => evidence.get(metrics)
export interface PlanChange {
  level?: number
  allocation?: 0 | 1 | 2
  targets?: string[]
  refunds?: string[]
  budget?: number
  locked?: string[]
  exclude?: string[]
  gem?: { groupId: string; index: number; enabled: boolean; level?: number; quality?: number; replacement?:import('../../types/agentProject.js').SupportReplacement }
  item?: { slot: string; set: string; raw: string }
}
export function readTree(xml: string) {
  const obj = PobBuildObject.fromXml(xml)
  try {
    return obj.getTreeState()
  } finally {
    obj.dispose()
  }
}
export function skillChoices(xml: string, weapon: 1 | 2) {
  const { groups } = parseSkillsXml(xml)
  return groups
    .filter((g) => g.enabled && g.weaponSets.includes(weapon) && g.gems.some((g) => g.enabled))
    .map((g) => ({ id: g.id, label: g.label || g.gems.find((g) => g.enabled)!.name, full: g.includeInFullDps }))
}
export function treeContext(state: PobTreeState, tree: TreeData) {
  if (tree.version.version !== state.treeVersion) throw new Error('天赋树版本不匹配')
  const cls = resolveTreeClass(tree, state)
  if (!cls) throw new Error('无法确定职业起点')
  return { treeData: tree, selectedClassId: cls[0], selectedAscendancyId: resolveTreeAscendancy(cls[1], state) }
}
export function route(state: PobTreeState, tree: TreeData, change: PlanChange) {
  const ctx = treeContext(state, tree)
  const roots = getImplicitRootIds(ctx)
  const nodes = new Set(state.nodes)
  const sets: NodeWeaponSets = {}
  for (const id of state.weaponSet1Nodes || []) sets[id] = 1
  for (const id of state.weaponSet2Nodes || []) sets[id] = 2
  const refunds = new Set(change.refunds)
  const budget = change.budget ?? 0
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > 150 || refunds.size > 150) throw new Error('点数预算无效')
  for (const id of refunds) {
    if (
      !nodes.has(id) ||
      roots.has(id) ||
      change.locked?.includes(id) ||
      state.jewelSockets?.[id] ||
      sets[id] ||
      !tree.nodes[id] ||
      tree.nodes[id].ascendancyName ||
      state.masterySelections?.[id] ||
      Object.values(state.attributeOverride || {}).some((list) => list.includes(id))
    )
      throw new Error('节点无法安全移除 · ' + id)
    nodes.delete(id)
  }
  const refundOrder: string[] = []
  const connected = (allocated: Set<string>, mode: 0 | 1 | 2) => {
    const queue = [...roots],
      seen = new Set(queue)
    for (const id of queue) {
      const n = tree.nodes[id]
      for (const next of [...(n?.out || []), ...(n?.in || [])])
        if (!seen.has(next) && allocated.has(next) && (!sets[next] || sets[next] === mode)) {
          seen.add(next)
          queue.push(next)
        }
    }
    return seen
  }
  if (refunds.size) {
    const original = new Set(state.nodes)
    const modes = ([0, 1, 2] as const).map((mode) => ({ mode, required: connected(original, mode) }))
    function conflict(remaining: Set<string>) {
      for (const { mode, required } of modes) {
        const after = connected(remaining, mode)
        for (const id of required) if (remaining.has(id) && !after.has(id)) return id
      }
    }
    const broken = conflict(nodes)
    if (broken) throw new Error('退点会断开已有路线 · ' + broken)
    const pending = new Set(refunds)
    while (pending.size) {
      const next = [...pending].find((id) => {
        original.delete(id)
        if (!conflict(original)) return true
        original.add(id)
        return false
      })
      if (!next) throw new Error('无法逐步退点，请检查武器组连通性')
      refundOrder.push(next)
      pending.delete(next)
    }
  }
  const allocation = change.allocation ?? 0
  if (allocation && refunds.size) throw new Error('普通点数与武器组点数需分别处理')
  const blocked = new Set([...(change.exclude || []), ...refunds])
  if(allocation)for(const [id,node] of Object.entries(tree.nodes)){
    if(!nodes.has(id)&&!roots.has(id)&&!canAssignWeaponMode(node))blocked.add(id)
  }
  const filtered = blocked.size ? { ...tree.nodes } : tree.nodes
  for (const id of blocked) if (!nodes.has(id)) delete filtered[id]
  const graph = blocked.size ? { ...ctx, treeData: { ...tree, nodes: filtered } } : ctx
  const path: string[] = []
  for (const target of change.targets || []) {
    if (refunds.has(target) || (change.exclude?.includes(target) && !nodes.has(target)))
      throw new Error('必取与退点或排除冲突 · ' + target)
    if (nodes.has(target) && (!sets[target] || sets[target] === allocation)) continue
    if (!tree.nodes[target] || tree.nodes[target].ascendancyName || sets[target])
      throw new Error('请选择普通天赋树节点 · ' + target)
    const reachable = connected(nodes, allocation)
    // Other weapon allocations must stay occupied, but cannot serve as path roots.
    const occupied=new Set(reachable)
    for(const id of nodes)if(sets[id]&&sets[id]!==allocation)occupied.add(id)
    const result = getAllocationPath(graph, occupied, sets, target, allocation)
    if (!result) throw new Error('无法连接目标 · ' + target)
    for (const id of result.nodes.slice().reverse()) {
      if (nodes.has(id) && !reachable.has(id)) throw new Error('路线经过未连通节点，请先核对珠宝与连接 · ' + id)
      if (nodes.has(id) || roots.has(id)) continue
      if (change.exclude?.includes(id) || tree.nodes[id].ascendancyName || tree.nodes[id].type === 'OnlyImage')
        throw new Error('路线经过受限节点 · ' + id)
      path.push(id)
      nodes.add(id)
      if (allocation) sets[id] = allocation
    }
    if (path.length > budget + refunds.size) throw new Error('可用点数不足，路线需要 ' + path.length + ' 点')
  }
  return {
    path,
    refundOrder,
    state: {
      ...state,
      nodes: [...nodes],
      weaponSet1Nodes: allocation === 1 ? [...(state.weaponSet1Nodes || []), ...path] : state.weaponSet1Nodes,
      weaponSet2Nodes: allocation === 2 ? [...(state.weaponSet2Nodes || []), ...path] : state.weaponSet2Nodes,
    },
    remaining: budget + refunds.size - path.length,
  }
}
export function revise(xml: string, change: PlanChange, tree?: TreeData) {
  const obj = PobBuildObject.fromXml(xml)
  try {
    if (change.level !== undefined) {
      if (!Number.isSafeInteger(change.level) || change.level < 1 || change.level > 100) throw new Error('等级无效')
      obj.apply({
        type: 'set-attribute-selector',
        selector: { elem: 'Build' },
        name: 'level',
        value: String(change.level),
      })
    }
    let path: string[] = []
    if (change.targets?.length || change.refunds?.length) {
      if (!tree) throw new Error('需要天赋树数据')
      const result = route(obj.getTreeState(), tree, change)
      obj.apply({ type: 'replace-tree-state', state: result.state })
      path = result.path
    }
    if (change.gem) {
      const gem = change.gem
      const { activeSkillSetId, groups } = parseSkillsXml(xml)
      const group = groups.find((g) => g.id === gem.groupId)
      if (!group?.xmlIndex || !group.gems[gem.index - 1] || !Number.isSafeInteger(gem.index))
        throw new Error('宝石位置已失效')
      const attributes: Record<string, string|undefined> = { enabled: String(gem.enabled) }
      if(gem.replacement){
        const {skillId,variantId,gemId,nameSpec}=gem.replacement
        Object.assign(attributes,{skillId,variantId,gemId,nameSpec,level:'1',quality:'0',count:'1',
          skillMinion:undefined,skillMinionSkill:undefined,skillMinionSkillCalcs:undefined,statSetIndex:undefined,statSetIndexCalcs:undefined})
      }
      for (const field of ['level', 'quality'] as const) {
        const n = gem[field]
        if (n === undefined) continue
        if (!Number.isSafeInteger(n) || n < (field === 'level' ? 1 : 0) || n > (field === 'level' ? 40 : 100))
          throw new Error('宝石等级或品质超出范围')
        attributes[field] = String(n)
      }
      obj.apply({
        type: 'update-skill-gem',
        skillSetId: activeSkillSetId,
        skillIndex: group.xmlIndex - 1,
        gemIndex: gem.index - 1,
        attributes,
      })
    }
    if (change.item)
      obj.apply({
        type: 'replace-equipment-slot-raw',
        slotName: change.item.slot,
        itemSetId: change.item.set,
        raw: change.item.raw,
      })
    return { xml: obj.toXml(), path }
  } finally {
    obj.dispose()
  }
}

export function createLab(build: AgentBuildSnapshot, calculate: CharacterCalculation, signal: AbortSignal, resistanceDetails = false) {
  const cache = new Map<string, Promise<PlanMetrics>>()
  let queue = Promise.resolve()
  return function evaluate(xml: string, groupId = '', mode: Mode = 'COMBAT') {
    signal.throwIfAborted()
    const key = JSON.stringify([xml, groupId, mode])
    const existing = cache.get(key)
    if (existing) return existing
    const job = queue.then(async () => {
      signal.throwIfAborted()
      if (groupId && !skillChoices(xml, build.weaponSet).some((g) => g.id === groupId))
        throw new Error('技能组已变更，请重新选择')
      const r = await calculate({
        xml,
        configOverrides: build.configOverrides,
        calcMode: mode,
        characterOnly: false,
        skillGroupId: groupId || undefined,
      })
      signal.throwIfAborted()
      if (!r.success || !r.data || r.error) throw new Error('PoB 未返回有效计算结果')
      const values: PlanMetrics = {}
      for (const k of [
        'TotalEHP',
        'Life',
        'EnergyShield',
        'Mana',
        'Armour',
        'Evasion',
        'FireResist',
        ...(resistanceDetails ? ['FireResistTotal', 'MissingFireResist', 'MissingColdResist', 'MissingLightningResist', 'MissingChaosResist'] : []),
        'ColdResist',
        'LightningResist',
        'ChaosResist',
        'PhysicalMaximumHitTaken','FireMaximumHitTaken','ColdMaximumHitTaken','LightningMaximumHitTaken','ChaosMaximumHitTaken',
        'FullDPS',
      ])
        values[k] = getPowerStatValue(r.data, k)
      if (resistanceDetails) {
        const d=r.data
        if(d.InactiveBonded)inactiveBonds.set(values,d.InactiveBonded)
        const level=Number(xml.match(/<Build\b[^>]*\blevel="(\d+)"/)?.[1])
        const checks=[[level,d.ReqLevel],[d.Str,d.ReqStr],[d.Dex,d.ReqDex],[d.Int,d.ReqInt]]
        const shortage=checks.some(([v,req])=>v!=null&&req!=null&&v<req)
        values.RequirementsMet=shortage?0:checks.every(([v,req])=>Number.isFinite(v)&&Number.isFinite(req))?1:null
        values.Spirit = r.data.Spirit ?? null
        values.SpiritUnreserved = r.data.SpiritUnreserved ?? null
        const speed=d.EffectiveMovementSpeedMod??d.MovementSpeedMod
        values.MovementSpeed=Number.isFinite(speed)?speed*100:null
      }
      const contributors = (r.data.FullSkillDPS || []).filter((s) => Number.isFinite(s.dps) && s.dps > 0)
      if (!skillChoices(xml, build.weaponSet).some((g) => g.full) || !contributors.length || !(values.FullDPS! > 0))
        values.FullDPS = null
      const details = r.data.SkillDetails
      if (resistanceDetails && groupId && details?.groupId===groupId) {
        const cost=details.manaPerSecondCost
        values.ManaBalance=cost!=null&&Number.isFinite(cost)&&Number.isFinite(r.data.ManaRegen)?r.data.ManaRegen-cost:null
      }
      const match = groupId && details?.groupId === groupId ? details : undefined
      evidence.set(values, {
        appliedSupports:match?.appliedSupports,
        groupId,
        mode,
        actor: match?.actor,
        source: match?.damageSource,
        minion: match?.minionName,
        contributors: values.FullDPS === null ? [] : contributors,
      })
      values.SkillDPS =
        groupId && details?.groupId === groupId && Number.isFinite(details.totalDps) ? details.totalDps! : null
      return values
    })
    queue = job.then(
      () => {},
      () => {
        cache.delete(key)
      },
    )
    if (cache.size >= 32) cache.delete(cache.keys().next().value!)
    cache.set(key, job)
    return job
  }
}
export function compareMetrics(base: PlanMetrics, projected: PlanMetrics) {
  return Object.keys(base).map((key) => {
    const before = base[key],
      after = projected[key] ?? null
    const delta =
      before === null || after === null || !Number.isFinite(before) || !Number.isFinite(after) ? null : after - before
    return {
      key,
      before,
      after,
      delta,
      relativePercent: before === null || before === 0 || delta === null ? null : (delta / Math.abs(before)) * 100,
      unit: key.endsWith('Resist') ? 'percentage-points' : 'absolute',
    }
  })
}

export async function suggestPaths(
  xml: string,
  tree: TreeData,
  settings: PlanChange,
  objective: string,
  evaluate: (xml: string) => Promise<PlanMetrics>,
  signal: AbortSignal,
  minimum: PlanMetrics = {},
  broad = false,
  progress?: (message: string) => void,
) {
  const state = readTree(xml)
  const required = [...new Set(settings.targets || [])]
  const direct = route(state, tree, { ...settings, targets: required })
  const chosen = new Set([...state.nodes, ...direct.path])
  // Validate the shared refund sequence once for candidate discovery. Each shortlisted plan is checked again by revise.
  const reduced = direct.refundOrder.length ? route(state, tree, { ...settings, targets: [] }).state : state
  const available = (settings.budget ?? 0) + direct.refundOrder.length
  const searchSettings =
    direct.refundOrder.length && available <= 150
      ? { ...settings, refunds: [], budget: available, exclude: [...(settings.exclude ?? []), ...direct.refundOrder] }
      : settings
  progress?.('核对点数与连通性 · 必取路线 ' + direct.path.length + ' 点')
  const pool = Object.values(tree.nodes).filter(
    (n) =>
      !chosen.has(String(n.id)) &&
      !n.ascendancyName &&
      ['Notable', 'Keystone', 'Normal'].includes(n.type) &&
      n.stats?.length,
  )
  const base = await evaluate(xml)
  if (base[objective] == null) throw new Error('当前目标缺少基准值，请选择有效技能或防御目标')
  const tested: { xml: string; target: string; path: string[]; score: number; metrics: PlanMetrics }[] = []
  const candidates: { id: string; cost: number; priority: number; targets: string[] }[] = []
  const seen = new Set<string>()
  if (direct.path.length) {
    candidates.push({ id: required[required.length - 1], cost: direct.path.length, priority: 100, targets: required })
    seen.add([...direct.path].sort().join(','))
  }
  const affinity =
    objective === 'TotalEHP' || objective === 'Life' || objective === 'EnergyShield'
      ? /life|shield|armour|evasion|block|resist/i
      : /damage|critical|attack speed|cast speed|penetrat/i
  const roots = [...state.nodes, ...getImplicitRootIds(treeContext(state, tree))].map((id) => tree.nodes[id]).filter(Boolean)
  const byDistance = pool.map((n) => ({
    n,
    d: roots.reduce((best, r) => Math.min(best, Math.hypot(n.x - r.x, n.y - r.y)), Infinity),
  }))
  const ordered = byDistance.sort((a, b) => a.d - b.d)
  const sample = broad
    ? [
        ...new Set([
          ...ordered.slice(0, 160),
          ...ordered.filter(({ n }) => n.type !== 'Normal' && affinity.test(n.stats.join(' '))),
        ]),
      ]
    : ordered.slice(0, 160)
  let loops = 0
  for (const { n } of sample) {
    if (++loops % 25 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
    signal.throwIfAborted()
    const id = String(n.id)
    if (settings.refunds?.includes(id) || settings.exclude?.includes(id)) continue
    try {
      const targets = [id, ...required]
      const path = route(searchSettings === settings ? state : reduced, tree, { ...searchSettings, targets }).path
      const signature = [...path].sort().join(',')
      if (seen.has(signature)) continue
      seen.add(signature)
      const cost = path.length
      if (cost)
        candidates.push({
          id,
          targets,
          cost,
          priority: (affinity.test(n.stats.join(' ')) ? 4 : 0) + (n.type === 'Notable' ? 2 : 0),
        })
    } catch {
      continue
    }
  }
  const started = Date.now()
  let attempts = 0
  for (const { id, targets } of candidates
    .sort((a, b) => b.priority - a.priority || a.cost - b.cost)
    .slice(0, broad ? 20 : 10)) {
    signal.throwIfAborted()
    if (Date.now() - started > 18000) break
    attempts++
    progress?.(
      'PoB 复算 ' +
        attempts +
        ' / ' +
        Math.min(candidates.length, broad ? 20 : 10) +
        ' · 已验证 ' +
        tested.length +
        ' 组',
    )
    const plan = revise(xml, { ...settings, targets }, tree)
    let metrics: PlanMetrics
    try {
      metrics = await evaluate(plan.xml)
    } catch (error) {
      signal.throwIfAborted()
      if (attempts === Math.min(candidates.length, broad ? 20 : 10) && !tested.length) throw error
      continue
    }
    signal.throwIfAborted()
    if (
      metrics[objective] == null ||
      Object.entries(minimum).some(([k, v]) => v !== null && (metrics[k] == null || metrics[k]! < v))
    )
      continue
    tested.push({ ...plan, target: id, metrics, score: metrics[objective]! - base[objective]! })
  }
  return {
    plans: tested.sort((a, b) => b.score - a.score).slice(0, 3),
    reachable: candidates.length,
    tested: attempts,
    valid: tested.length,
    stopReason: attempts < candidates.length ? 'budget' : 'sample_complete',
  }
}
