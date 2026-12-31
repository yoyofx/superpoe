import { type PanelEntry, type State, reconcilePanel, breakdown } from './resultModels'
import { useLayoutEffect, useRef, useState } from 'react'
import type { AgentTask } from '../types/agent'
import { useResultText } from './resultText'
import { X } from 'lucide-react'

export function taskTitle(t?: AgentTask) {
  const r = t?.result
  if (!r) return ''
  if (r.status === 'build-check') return r.health ? '构筑体检' : r.skill ? '技能诊断' : ''
  if (r.status === 'build-comparison' && r.metrics.length) return '计算对比'
  if (r.status !== 'answered' && r.status !== 'model-error') return ''
  if (r.offers?.listings?.length) return '集市报价'
  if (r.offers?.candidates.length) return '换装对比'
  const p = r.project
  return p?.growth
    ? '成长路线'
    : p?.plans.length
      ? '天赋与方案'
      : p?.slides.length
        ? '构筑讲解'
        : p?.assets.length
          ? '构筑图解'
          : r.status === 'answered' && (r.skillTrials?.length || breakdown(r.text))
            ? '技能诊断'
            : p?.charts?.length || r.metrics.length
              ? '计算对比'
              : r.sources.length || (r.status==='answered' && r.trace?.attempts.length)
                ? '资料与证据'
                : ''
}
const blank: State = { active: '', ids: [], seen: '' }
export const tabKey = (session: string) => 'agent.tabs.' + session
function read(session: string): State {
  try {
    const saved = JSON.parse(localStorage.getItem(tabKey(session)) || '{}')
    if (Array.isArray(saved.ids) && typeof saved.active === 'string' && typeof saved.seen === 'string')
      return saved
  } catch {}
  return blank
}
export function useTaskTabs(session: string, tasks: AgentTask[], extras: PanelEntry[] = []) {
  const { l, label } = useResultText()
  const entries = tasks.map((t) => ({ id: t.id, title: taskTitle(t), question: t.question }))
  for (const row of extras.slice().reverse()) {
    const i = row.after ? entries.findIndex((e) => e.id === row.after) : -1
    entries.splice(i + 1, 0, row)
  }
  const signature = JSON.stringify(entries.map((e) => [e.id, !!e.title]))
  const [view, set] = useState({ session, state: blank })
  const tabs = session === view.session ? view.state : blank
  const update = (state: State) => {
    set({ session, state })
    try {
      localStorage.setItem(tabKey(session), JSON.stringify(state))
    } catch {}
  }
  useLayoutEffect(() => {
    if (session)
      update(reconcilePanel(session === view.session && tabs !== blank ? tabs : read(session), entries))
  }, [session, signature])
  const activate = (id: string) => {
    const ids = id ? [...tabs.ids.filter((k) => k !== id), id].slice(-8) : tabs.ids
    update({ ...tabs, active: id, ids, pinned: id === tabs.pinned ? id : undefined })
  }
  const close = (id: string) => {
    const ids = tabs.ids.filter((k) => k !== id)
    update({
      ...tabs,
      ids,
      pinned: tabs.pinned === id ? undefined : tabs.pinned,
      active: tabs.active === id ? ids[ids.length - 1] || '' : tabs.active,
    })
  }
  const active = entries.find((t) => t.id === tabs.active)
  const selected = tasks.find((t) => t.id === tabs.active)
  const togglePin = () =>
    update({
      ...tabs,
      pinned: tabs.pinned ? undefined : active?.id,
      active: tabs.pinned
        ? tabs.ids.includes(tabs.seen)
          ? tabs.seen
          : ''
        : tabs.active,
    })
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const current = strip.current?.querySelector<HTMLElement>('span[aria-current=true]')
    if (current && strip.current)
      strip.current.scrollLeft +=
        current.getBoundingClientRect().left - strip.current.getBoundingClientRect().left - 30
  }, [tabs.active])
  const header = (
    <div ref={strip} className="ev-tabs desk-task-tabs">
      {tabs.ids.map((id) => {
        const row = entries.find((t) => t.id === id)
        if (!row) return null
        const title = label(row.title),
          n = entries.indexOf(row) + 1
        return (
          <span key={id} aria-current={tabs.active === id}>
            <button title={row.question} onClick={() => activate(id)}>
              {title} · {n}
            </button>
            <button
              aria-label={
                tabs.active === id && title === '换装对比'
                  ? '关闭装备详情'
                  : l('Close ', '关闭', '關閉', '닫기 ') + title + ' ' + n
              }
              onClick={() => close(id)}
            >
              <X />
            </button>
          </span>
        )
      })}
    </div>
  )
  return { active, selected, header, activate, ids: tabs.ids, togglePin, pinned: !!tabs.pinned }
}
