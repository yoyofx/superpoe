import type { AgentProject } from '../../src/types/agentProject.js'
type Chart = NonNullable<AgentProject['charts']>[number]
type Row = Chart['rows'][number]
const labels: Record<string, string> = { Fire: '火焰', Cold: '冰霜', Lightning: '闪电', Chaos: '混沌' }
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 12).map(object) : [])
export function collectCharts(name: string, value: unknown, publish: (chart: Chart) => void) {
  const v = object(value)
  function draw(
    title: string,
    fn: (add: (label: unknown, value: unknown, unit?: string, note?: string) => void) => void,
  ) {
    const rows: Row[] = []
    fn((label, n, unit, note) => {
      if (typeof label === 'string' && typeof n === 'number' && Number.isFinite(n))
        rows.push({ label: label.slice(0, 90), value: n, unit, note })
    })
    if (rows.length) publish({ title, rows })
  }
  switch (name) {
    case 'inspect_build_health':
      draw('角色抗性', (add) =>
        list(v.resistance).forEach((r) =>
          add(labels[String(r.type)], r.current, '%', typeof r.cap === 'number' ? '上限 ' + r.cap + '%' : undefined),
        ),
      )
      draw('单次最大承伤', (add) => Object.entries(object(v.maximumHits)).forEach(([k, n]) => add(labels[k] || k, n)))
      break
    case 'get_skill_breakdown':
      if(v.fullDpsAvailable===true) draw('完整 DPS',add=>add('已计入技能合计',v.fullDps))
      draw(v.fullDpsAvailable===false?'各技能列表值 · 完整 DPS 未确认':'技能伤害 · DPS', (add) =>
        list(v.skills).forEach((s) =>
          add(s.displayName || s.name, s.dps, '', s.includedInFullDps ? '计入完整 DPS' : '技能列表值'),
        ),
      )
      break
    case 'get_damage_structure':
      draw('伤害构成', (add) => {
        add('平均击中', v.averageHit)
        add('所选技能 DPS', v.totalDps, '', '技能详情单独试算，换装以此为准')
      })
      break
    case 'compare_combat_scenarios':
      for (const [k, title] of Object.entries({ ehp: '有效生命', skillDps: '技能 DPS', fullDps: '完整 DPS' }))
        draw(title, (add) => list(v.scenarios).forEach((r) => add(r.mode === 'COMBAT' ? '战斗' : '无增益', r[k])))
      break
    case 'compare_affix_investment':
      draw('词缀试算 · ' + String(v.metric), (add) =>
        list(v.tested).forEach((r) => add(r.name, object(r.delta).absoluteDelta, '', String(r.point) + String(r.unit))),
      )
  }
}
