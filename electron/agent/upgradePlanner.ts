import type { AgentBuildSnapshot, OfferReport, SearchProgress } from '../../src/types/agent.js'
import type { AgentWorkflowDependencies } from './agentWorkflowTools.js'
import { createLab } from '../../src/agent/core/lab.js'
import { calculateSlotChange, type EquipmentToolDependencies } from '../../src/agent/core/tools/tryOnEquipment.js'
import { rankOffers } from '../../src/agent/core/offerDecision.js'

// Only use explicit ids present in the shipped PoE2 FiltersTwo catalogue.
// The model can order approved hypotheses, never supply a trade query.
export const stats: [string, number, RegExp, number][] = [
  ['法术等级', 124131830, /to Level of all Spell Skills$/i, 2],
  ['投射物等级', 1202301673, /to Level of all Projectile Skills$/i, 2],
  ['近战等级', 9187492, /to Level of all Melee Skills$/i, 2],
  ['召唤物等级', 2162097452, /to Level of all Minion Skills$/i, 2],
  ['攻击等级', 3035140377, /to Level of all Attack Skills$/i, 2],
  ['法术伤害', 2974417149, /increased Spell Damage$/i, 30],
  ['施法速度', 2891184298, /increased Cast Speed$/i, 10],
  ['攻击速度', 681332047, /increased Attack Speed$/i, 8],
  ['攻击元素伤害', 387439868, /increased Elemental Damage with Attacks$/i, 20],
  ['暴击伤害', 3556824919, /increased Critical Damage Bonus$/i, 20],
  ['法术暴击', 737908626, /increased Critical Hit Chance for Spells$/i, 20],
  ['智慧', 328541901, /to Intelligence$/i, 25],
]
export type TradeTerm = { id: string; min: number }
type Factor = { name: string; term: TradeTerm; weight: number; pattern: RegExp }
type Strategy = { label: string; terms: TradeTerm[]; floor?: number; spirit?: boolean }

export function upgradePlanner(
  build: AgentBuildSnapshot,
  equipment: EquipmentToolDependencies,
  report: OfferReport,
  workflow: AgentWorkflowDependencies | undefined,
  signal: AbortSignal,
) {
  const { slotName, maxPrice, currency } = report
  const raw = build.slots?.find((s) => s.name === slotName)?.raw || ''
  const lines = raw.split(/\r?\n/)
  const lab = workflow?.directive?.lab ?? createLab(build, equipment.calculate!, signal, true)
  const limit = workflow?.preferences?.mode === 'fast' ? 2 : workflow?.preferences?.mode === 'deep' ? 5 : 4
  const history = new Set<string>()
  const factors: Factor[] = []
  const progress = (phase: SearchProgress['phase'], strategy?: string) => {
    const best = rankOffers(report)[0]?.c.metrics.find((m) => m.key.endsWith('DPS'))?.percent
    workflow?.progress?.({
      phase,
      slotName,
      maxPrice,
      currency,
      round: history.size,
      limit,
      fetched: report.fetched || 0,
      assessed: report.candidates.length,
      best,
      strategy,
    })
  }
  async function prepare() {
    progress('basis')
    const key = build.damageBasis === 'full' ? 'FullDPS' : 'SkillDPS'
    if(!build.damageBasis && workflow?.directive && !workflow.directive.damage)return true
    if (!build.damageBasis || !((await lab(build.xml, build.damageBasis.slice(6)))[key]! > 0)) return false
    if(workflow?.directive?.selected)return true
    report.probes = []
    for (const [name, id, pattern, minimum] of stats) {
      const index = lines.findIndex((line) => pattern.test(line.trim()))
      if (index < 0) continue
      const value = Number(lines[index].replace(/\{[^}]+\}/g, '').match(/\d+(?:\.\d+)?/)?.[0]) || minimum
      let weight = 0
      if (report.probes.length < 5 && lines.length > 3) {
        progress('probe', name)
        try {
          const trial = await calculateSlotChange(
            build,
            equipment,
            slotName,
            name,
            signal,
            lines.filter((_, i) => i !== index).join('\n'),
            0,
            undefined,
            true,
            lab,
          )
          const change = trial.status === 'equipment' && trial.evidence.slots[0].metrics.find((m) => m.key === key)
          if (change && change.percent != null) {
            weight = -change.percent
            report.probes.push({ name, delta: weight })
          }
        } catch {
          signal.throwIfAborted()
        }
      }
      factors.push({
        name,
        pattern,
        weight,
        term: { id: 'explicit.stat_' + id, min: Math.max(1, Math.floor(Math.min(value, minimum * 2))) },
      })
    }
    const names = factors.map((f) => f.name)
    const preferred = names.length > 1 ? (await workflow?.planStats?.(names)) || [] : []
    const bonus = (name: string) => (preferred.includes(name) ? 1 / (1 + preferred.indexOf(name)) : 0)
    factors.sort((a, b) => b.weight - a.weight + bonus(b.name) - bonus(a.name))
    return true
  }
  function next(): Strategy | undefined {
    if(workflow?.directive){
      if(history.size)return
      const plan=workflow.directive.strategy
      history.add(plan.label)
      progress('search',plan.label)
      return plan
    }
    const best = rankOffers(report)[0]?.c
    const ranked = factors.slice().sort((a, b) => {
      const useful = (f: Factor) =>
        Number(best?.localRaw?.split(/\r?\n/).some((line) => f.pattern.test(line.trim())) || false)
      return useful(b) - useful(a)
    })
    const plans: Strategy[] = []
    const [first, second, third] = ranked
    if (first) {
      if (second) plans.push({ label: first.name + ' + ' + second.name, terms: [first.term, second.term] })
      // Include the upper budget band even when several cheap modifier pairs match.
      const floor = Math.floor(maxPrice / 2)
      if (floor > 0) plans.push({ label: first.name + ' · 预算分层 ≥ ' + floor, terms: [first.term], floor })
      if (best && third) plans.push({ label: first.name + ' + ' + third.name, terms: [first.term, third.term] })
      plans.push({ label: first.name + ' · 放宽副词缀', terms: [first.term] })
      if (!best && third) plans.push({ label: first.name + ' + ' + third.name, terms: [first.term, third.term] })
      if (second) plans.push({ label: second.name + ' · 交叉验证', terms: [second.term] })
    }
    for (const ratio of [0.5, 0.15, 0.03, 0]) {
      const floor = Math.floor(maxPrice * ratio)
      plans.push({ label: floor ? '预算分层 ≥ ' + floor : '不限最低价', floor, terms: [] })
    }
    if (history.size >= limit) return
    const plan = plans.find((p) => !history.has(p.label))
    const key = plan?.label
    if (plan) {
      // A maximum-output search must sample the upper budget before the cheapest listings.
      // Don't raise the floor for explicitly price-driven requests or small budgets.
      if (!report.preferCheap && currency === 'divine' && maxPrice >= 100) {
        const ratio = [0.5, 0.2, 0.05, 0.01, 0.005][history.size]
        plan.floor = Math.max(2, Math.floor(maxPrice * ratio))
        plan.label = plan.label.replace(/(?: · )?预算分层 ≥ \d+|不限最低价/g, '') || '预算分层'
        plan.label += ' · ≥ ' + plan.floor
      }
      plan.spirit = report.goal?.keepSpirit && slotName === 'Amulet'
      if (plan.spirit) plan.label += ' · 精魂'
    }
    if (plan) {
      history.add(key!)
      progress('search', plan.label)
    }
    return plan
  }
  function score(raw: string) {
    const mods = raw.split(/\r?\n/)
    return factors.reduce((sum, f) => {
      const line = mods.find((m) => f.pattern.test(m.trim()))
      if (!line) return sum
      const magnitude = Number(line.replace(/\{[^}]+\}/g, '').match(/\d+(\.\d+)?/)?.[0]) || 1
      return sum + Math.max(0.1, f.weight) * Math.min(3, magnitude / f.term.min)
    }, 0)
  }
  return { prepare, next, score, lab, progress, limit }
}
