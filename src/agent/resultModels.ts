import type { AgentTask } from '@/types/agent'
export function breakdown(text: string) {
  const [head, ...lines] = text.split('\n')
  const header = head.match(
    /^(.+?) · (\S+) · (战斗模式 COMBAT，逐个移除已装辅助并复算，保留原构筑。|有效伤害模式 EFFECTIVE，仅切换 enemyIsBoss，.+)$/,
  )
  if (
    !header ||
    lines.pop() !== '仅为该技能的持续使用估算，未计其他技能并发、受击和药剂，不能保证不断蓝。' ||
    lines.length < 2 ||
    lines.length > 6
  )
    return
  const boss = header[3].startsWith('有效')
  if (boss && lines.length !== 2) return
  const rows = []
  for (const [i, line] of lines.entries()) {
    const m = line.match(
      /^(当前连法|去掉 .+|普通首领|非首领) · DPS (\d+\.\d)（(-?\d+\.\d)%） · (?:每秒蓝耗未知|每秒耗蓝 (-?\d+\.\d) \/ 回复 (-?\d+\.\d) · 净值 (-?\d+\.\d))$/,
    )
    if (
      !m ||
      (boss ? m[1] !== ['非首领', '普通首领'][i] : i === 0 ? m[1] !== '当前连法' : !m[1].startsWith('去掉 '))
    )
      return
    rows.push({
      name: m[1].slice(3),
      dps: +m[2],
      delta: +m[3],
      cost: m[4] ? +m[4] : null,
      regen: m[5] ? +m[5] : null,
      net: m[6] ? +m[6] : null,
    })
  }
  return { skill: header[1], group: header[2], boss, rows }
}
export function ringLines(summary: string) {
  return summary.split('\n').flatMap((line) => {
    const match = line.match(
      /^(优先 )?左([ABC]|原装) \/ 右([ABC]|原装) · ([\d.]+) (\w+) · (?:余 [\d.]+ · )?DPS (\d+) · EHP (\d+|未知) · 火冰电 ([-.\d/]+)% · 溢出 ([-.?\d/]+)%(?: · (.+))?$/,
    )
    if (!match) return []
    const [, priority, left, right, cost, currency, dps, ehp, resists, over, reason] = match
    return [{ priority, left, right, cost, currency, dps, ehp, resists, over, reason, line }]
  })
}
export function revisedSlide(tasks: AgentTask[], task: AgentTask) {
  const slides = 'project' in task.result ? task.result.project?.slides : undefined
  if (!slides?.length || !task.build?.contextId) return 0
  for (let i = tasks.indexOf(task) - 1; i >= 0; i--) {
    const { result, build } = tasks[i]
    if (
      build?.contextId !== task.build.contextId ||
      build.revision !== task.build.revision ||
      build.weaponSet !== task.build.weaponSet
    )
      continue
    const prior = 'project' in result ? result.project?.slides : undefined
    if (!prior?.length) continue
    if (prior.length !== slides.length) return 0
    const changed = slides.flatMap(({ title, body, notes, image }, j) => {
      const old = prior[j]
      return title !== old.title ||
        body !== old.body ||
        notes !== old.notes ||
        JSON.stringify(image) !== JSON.stringify(old.image)
        ? [j]
        : []
    })
    return changed.length === 1 ? changed[0] : 0
  }
  return 0
}
export type PanelEntry = { id: string; title: string; question: string; after?: string }
export type State = { active: string; ids: string[]; seen: string; pinned?: string }
export function reconcilePanel(old: State, entries: PanelEntry[]): State {
  const ids = old.ids.filter((id) => entries.some((e) => e.id === id && e.title))
  const pinned = old.pinned && ids.includes(old.pinned) ? old.pinned : undefined
  const last=entries[entries.length-1]
  // A text-only or pending turn owns an empty pane until its own evidence arrives.
  if(last&&!last.title)return {active:pinned||'',pinned,ids,seen:''}
  if (last?.title && last.id !== old.seen) {
    const next = [...ids.filter((id) => id !== last.id), last.id]
    while (next.length > 8) next.splice(next[0] === pinned ? 1 : 0, 1)
    return { active: pinned || last.id, pinned, ids: next, seen: last.id }
  }
  return {
    active: pinned || (ids.includes(old.active) ? old.active : ids[ids.length - 1] || ''),
    pinned,
    ids,
    seen: old.seen,
  }
}
