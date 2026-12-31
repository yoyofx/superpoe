import { useState } from 'react'
import { Search, MessageSquare, Pin, PinOff, Pencil, Check, X } from 'lucide-react'
import type { AgentConversation } from '@/types/agent'
type Meta = { title?: string; pinned?: boolean }
const key = (id: string) => 'agent.session.' + id
export function metadata(id: string): Meta {
  try {
    const m = JSON.parse(localStorage.getItem(key(id)) || '{}')
    return { title: typeof m?.title === 'string' ? m.title : undefined, pinned: m?.pinned === true }
  } catch {
    return {}
  }
}
export function forgetSession(id: string) {
  try {
    localStorage.removeItem(key(id))
  } catch {}
}
export function nextSession(sessions: AgentConversation['sessions'], current: string) {
  const sorted = sessions.slice().sort((a,b) => Number(!!metadata(b.id).pinned) - Number(!!metadata(a.id).pinned))
  const index = sorted.findIndex(s => s.id === current)
  return sorted[index + 1]?.id ?? sorted[index - 1]?.id ?? ''
}

export function SessionList({
  conversation,
  locked,
  choose,
}: {
  conversation: AgentConversation
  locked: boolean
  choose: (id: string) => void
}) {
  const [query, search] = useState('')
  const [edit, rename] = useState('')
  const [value, set] = useState('')
  const [warning, warn] = useState('')
  const [, refresh] = useState(0)
  function change(id: string, m: Meta) {
    try {
      localStorage.setItem(key(id), JSON.stringify(m))
      refresh((n) => n + 1)
      rename('')
      warn('')
    } catch {
      warn('无法保存会话设置，请检查可用空间')
    }
  }
  const rows = conversation.sessions
    .map((s) => {
      const meta = metadata(s.id)
      return { ...s, meta, label: meta.title || s.title || '新对话' }
    })
    .filter((s) => (s.label + ' ' + s.title).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(!!b.meta.pinned) - Number(!!a.meta.pinned))
  return (
    <>
      <label className="session-find"><Search/><input aria-label="搜索会话" placeholder="搜索会话" value={query} onChange={(e) => search(e.target.value)} /></label><h3>最近会话</h3>
      {warning && <small role="alert">{warning}</small>}
      <div className="desk-scroll">
        {rows.map(({ id, meta, label,running }) => (
          <div key={id} className="desk-row">
            {edit === id ? (
              <form
                className="desk-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (value.trim()) change(id, { ...meta, title: value.trim() })
                }}
              >
                <input
                  autoFocus
                  aria-label="会话名称"
                  value={value}
                  maxLength={60}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') rename('')
                  }}
                  onChange={(e) => set(e.target.value)}
                />
                <button disabled={!value.trim()} aria-label="确认改名">
                  <Check />
                </button>
                <button type="button" onClick={() => rename('')} aria-label="取消改名">
                  <X />
                </button>
              </form>
            ) : (
              <>
                <button
                  disabled={locked}
                  aria-pressed={id === conversation.sessionId}
                  title={label}
                  onClick={() => choose(id)}
                >
                  <MessageSquare/><span>{running&&<strong style={{color:'var(--agent-accent)'}}>进行中 · </strong>}{label}</span>
                </button>
                <button
                  title={meta.pinned ? '取消置顶' : '置顶'}
                  aria-pressed={!!meta.pinned}
                  onClick={() => change(id, { ...meta, pinned: !meta.pinned })}
                >
                  {meta.pinned ? <PinOff /> : <Pin />}
                </button>
                <button
                  title="重命名"
                  onClick={() => {
                    rename(id)
                    set(label)
                  }}
                >
                  <Pencil />
                </button>
              </>
            )}
          </div>
        ))}
        {!rows.length && query && <small>没有匹配的会话</small>}
      </div>
    </>
  )
}
