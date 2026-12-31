import { useEffect, useState } from 'react'
import { useAuth } from '@/components/AuthGate'
import { useTreeStore } from '@/store/treeStore'

type Entry = { id: string; label: string; version: string; type: string; search: string }
export function PersonalIndex() {
  const { user } = useAuth()
  return <Scope key={user?.id || 'local'} />
}
function Scope() {
  const [enabled, toggle] = useState(false)
  const [revision, refresh] = useState(0)
  const [query, search] = useState('')
  const [note, report] = useState('')
  const [entries, update] = useState(new Map<string, Entry>())
  const builds = useTreeStore((s) => s.savedBuilds)
  useEffect(() => {
    if (!enabled) return
    let active = true
    report('读取本机条目…')
    const market = window.pob2Market
    void Promise.all([market?.listLibrary(), market?.getSidebar()]).then(
      ([items, sidebar]) => {
        if (!active) return
        update((previous) => {
          const next = new Map<string, Entry>()
          function add(type: string, key: string, version: string, label: string, tags: string[]) {
            const id = type + ':' + key
            const cached = previous.get(id)
            next.set(
              id,
              cached && cached.version === version
                ? cached
                : { id, label, type, version, search: [type, label, ...tags].join(' ').toLowerCase() },
            )
          }
          for (const b of builds) add('构筑', b.id, b.updatedAt, b.name, b.tags || [])
          for (const i of items || [])
            if (!i.archived) add('装备', i.id, i.updatedAt, i.view.name || i.view.baseType, i.tags)
          for (const s of sidebar?.searches || []) add('搜索收藏', s.id, s.updatedAt, s.name, [s.realm, s.leagueId])
          return next
        })
        report('')
      },
      () => {
        if (active) {
          update(new Map())
          report('本地资料暂时不可用')
        }
      },
    )
    return () => {
      active = false
    }
  }, [enabled, revision, builds])
  const hits = Array.from(entries.values()).filter((s) => s.search.includes(query.trim().toLowerCase()))
  return (
    <section className="kw-panel" style={{ padding: 16 }}>
      <h3>个人资料 · {enabled ? entries.size + ' 条' : '未授权'}</h3>
      <p className="kw-muted">
        仅在本页内存检索此设备的构筑、装备和搜索收藏名称与标签。离开管理页即清除，不进入公共索引或模型。
      </p>
      {enabled ? (
        <>
          <input
            aria-label="搜索个人资料"
            placeholder="名称或标签"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <button onClick={() => refresh((r) => r + 1)}>同步变更</button>
          <button
            onClick={() => {
              toggle(false)
              update(new Map())
              search('')
              report('')
            }}
          >
            撤销并清理索引
          </button>
          <p>{note || '匹配 ' + hits.length + ' 条，最多显示 20 条'}</p>
          {hits.slice(0, 20).map((s) => (
            <p key={s.id}>
              {s.type} · {s.label}
            </p>
          ))}
        </>
      ) : (
        <button onClick={() => toggle(true)}>允许本次索引</button>
      )}
    </section>
  )
}
