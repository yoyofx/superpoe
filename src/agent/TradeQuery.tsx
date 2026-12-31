import { useState } from 'react'
import type { AgentBuildSlot } from '../types/agent'
import type { TradePriceCheckDraft, TradeSearchResult } from '../types/market'
import type { SpendLimit } from './core/optimizer'

export type SearchMemory = {
  version: string
  realm: string
  slot: string
  raw: string
  filters: Record<string, string>
}
export function TradeQuery({
  slots,
  version,
  limit,
  openMarket,
  search,
  setSearch,
  run,
}: {
  slots: AgentBuildSlot[]
  version: string
  limit: SpendLimit
  openMarket: () => void
  search?: SearchMemory
  setSearch: (s: SearchMemory) => void
  run: (job: (signal: AbortSignal) => Promise<void>) => Promise<void>
}) {
  const [draft, setDraft] = useState<TradePriceCheckDraft>()
  const [result, setResult] = useState<{ data: TradeSearchResult; key: string }>()
  const [notice, setNotice] = useState('')
  const api = window.pob2Market
  if (!api?.preparePriceCheck || !api.runPriceCheck) return null
  const equipped = slots.filter((s) => !!s.raw)
  const item = equipped.find((s) => s.name === search?.slot) || equipped[0]
  if (!item) return null
  const saved =
    search?.version === version && search.realm === limit.realm && search.raw === item.raw && search.slot === item.name
      ? search
      : undefined
  const filters = saved?.filters || {}
  const update = (filters: Record<string, string>, slot = item) =>
    setSearch({ slot: slot.name, raw: slot.raw, version, realm: limit.realm, filters })
  const key = JSON.stringify([limit.realm, limit.league, limit.max, limit.currency, version, item.name, filters])
  const target = { kind: 'raw' as const, raw: item.raw }
  const request = { realm: limit.realm, target }
  const load = () =>
    run(async (signal) => {
      setNotice('')
      const next = await api.preparePriceCheck(request)
      signal.throwIfAborted()
      if (next.realm !== limit.realm) throw Error('区服不匹配')
      const valid = new Set(next.modifiers.filter((m) => m.searchable).map((m) => m.id))
      if (Object.keys(filters).some((id) => !valid.has(id))) {
        update({})
        setNotice('原词缀映射已变化，请重新选择需要的条件。')
      }
      setDraft(next)
    })
  const submit = () =>
    run(async (signal) => {
      if (!draft || !limit.league.trim() || !Number.isFinite(limit.max) || limit.max <= 0)
        throw Error('请先选择赛季并填写正数预算')
      const modifiers = Object.entries(filters).map(([id, value]) => {
        const row = draft.modifiers.find((m) => m.id === id && m.searchable)
        if (!row) throw Error('请刷新词缀')
        if (!value.trim()) return { id }
        if (row.valueMode !== 'numeric' || !Number.isFinite(Number(value))) throw Error('无效的词缀下限')
        return { id, min: Number(value) }
      })
      setResult(undefined)
      const data = await api.runPriceCheck({
        ...request,
        leagueId: limit.league.trim(),
        criteria: {
          listedStatus: 'securable',
          useBaseType: true,
          modifiers,
          xiletrade: { trade: { price: { max: limit.max, currency: limit.currency } } },
        },
      })
      signal.throwIfAborted()
      setResult({ data, key })
    })
  return (
    <details>
      <summary>按当前装备搜索官方集市</summary>
      <p>按同底材和预算查找可立即购买的商品。保底面板数值仅在收藏后由本地 PoB 验证。</p>
      <select
        aria-label="搜索装备槽位"
        value={item.name}
        onChange={(e) => {
          const next = equipped.find((s) => s.name === e.target.value)!
          update({}, next)
          setDraft(undefined)
          setResult(undefined)
          setNotice('')
        }}
      >
        {equipped.map((s) => (
          <option value={s.name} key={s.name}>
            {s.name} · {s.itemName}
          </option>
        ))}
      </select>
      <button onClick={() => void load()}>读取集市词缀</button>
      {notice && <p role="status">{notice}</p>}
      {draft && (
        <>
          {draft.modifiers.map((m) => (
            <div key={m.id}>
              <label>
                <input
                  type="checkbox"
                  disabled={!m.searchable}
                  checked={Object.prototype.hasOwnProperty.call(filters, m.id)}
                  onChange={(e) => {
                    const copy = { ...filters }
                    if (e.target.checked) copy[m.id] = ''
                    else delete copy[m.id]
                    update(copy)
                  }}
                />
                {(m.localizedLines || m.lines).join(' · ')}
                {!m.searchable ? ' · 无映射' : ''}
              </label>
              {Object.prototype.hasOwnProperty.call(filters, m.id) && m.valueMode === 'numeric' && (
                <input
                  type="number"
                  placeholder="最低值（留空仅要求存在）"
                  value={filters[m.id]}
                  onChange={(e) => update({ ...filters, [m.id]: e.target.value })}
                />
              )}
            </div>
          ))}
          <button onClick={() => void submit()}>搜索官方集市</button>
        </>
      )}
      {result?.key === key && (
        <>
          <p>
            命中 {result.data.total} · 已映射 {result.data.resolvedModifierCount} · 未映射{' '}
            {result.data.unresolvedModifierCount}
          </p>
          {!!result.data.unresolvedModifierCount && <strong>存在未生效的筛选条件，请逐项核对商品。</strong>}
          <button onClick={openMarket}>前往集市选择商品</button>
        </>
      )}
    </details>
  )
}
