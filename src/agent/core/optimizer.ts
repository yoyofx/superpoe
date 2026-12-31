import type { EquipmentLibraryEntry } from '../../types/market.js'
import type { AgentBuildSlot } from '../../types/agent.js'
import { fitsEquipmentLibrarySlot } from '../../engine/equipmentLibrarySlot.js'
import { revise, type PlanMetrics } from './lab.js'

export interface SpendLimit {
  realm: 'cn' | 'global'
  league: string
  currency: string
  max: number
  sort?: 'gain' | 'price' | 'value'
  minimum?: { metric: string; value: number }
}
interface Review {
  label: string
  state: '通过' | '落选' | '待核实' | '未尝试'
  reason: string
  expires?: number
  retryable?: boolean
}
interface Offer {
  xml: string
  price: number
  delta: number
  expires: number
  label: string
  key: string
}
interface Summary {
  reviews: Review[]
  matched: number
  fetched: number
  tested: number
  reused: number
  sources: {
    entryId: string
    sourceKey: string
    label: string
    updatedAt: string
    price?: string
    listingId: string
    state: string
  }[]
  plans: Offer[]
}
export async function shopPlans(
  xml: string,
  slots: AgentBuildSlot[],
  items: EquipmentLibraryEntry[],
  limit: SpendLimit,
  goal: string,
  calculate: (xml: string) => Promise<PlanMetrics>,
  signal: AbortSignal,
  // Scoped to a single lab version, metric, mode, group and budget.
  successful = new Map<string, PlanMetrics>(),
  onProgress?: (snapshot: Summary) => void,
): Promise<Summary> {
  signal.throwIfAborted()
  if (!limit.league.trim() || !Number.isFinite(limit.max) || limit.max <= 0) throw new Error('请指定赛季和预算')
  const reviews: Review[] = []
  const sources: Summary['sources'] = []
  const minimum = limit.minimum
  if (minimum && !Number.isFinite(minimum.value)) throw new Error('最低要求必须为有效数字')
  let fetched = 0,
    matched = 0
  const eligible = items
    .filter((i) => !i.archived)
    .flatMap((item) =>
      item.sources.flatMap((source) => {
        if (source.kind !== 'market-favorite') return []
        fetched++
        const label = item.view.name || item.view.baseType || item.id
        const skip = (reason: string, unknown = false) => {
          reviews.push({ label, state: unknown ? '待核实' : '落选', reason })
          return []
        }
        if (source.realm !== limit.realm || source.leagueId !== limit.league) return skip('区服或赛季不符')
        if (source.sourceKey)
          sources.push({
            entryId: item.id,
            sourceKey: source.sourceKey,
            label,
            updatedAt: source.updatedAt,
            price: source.price?.display,
            listingId: source.listingId,
            state: source.state,
          })
        if (source.state !== 'available')
          return skip(source.state === 'unknown' ? '未确认在售' : '已下架', source.state === 'unknown')
        if (!source.price || !source.listingId) return skip('缺少报价或商品标识', true)
        if (source.price.currency !== limit.currency) return skip('通货不符')
        const price = source.price.amount,
          expires = Date.parse(source.updatedAt) + 300000
        if (!Number.isFinite(price) || price <= 0) return skip('无有效单价', true)
        if (price > limit.max) return skip('超出预算')
        if (!Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + 300000)
          return skip('报价已失效，请刷新收藏', true)
        const usable = slots.filter(
          (s) => (!source.slotName || s.name === source.slotName) && fitsEquipmentLibrarySlot(item, s.name),
        )
        if (!usable.length) return skip('无适用槽位')
        matched++
        return usable.map((slot) => ({ slot, item, price, expires, id: source.listingId }))
      }),
    )
    .sort((a, b) => a.price - b.price || a.id.localeCompare(b.id) || a.slot.name.localeCompare(b.slot.name))
  if (!eligible.length) return { reviews, sources, matched, fetched, tested: 0, reused: 0, plans: [] }
  const remaining = eligible.splice(16)
  for (const c of [...eligible.slice(6), ...remaining])
    reviews.push({
      label: c.slot.name + ' · ' + (c.item.view.name || c.item.view.baseType),
      state: '未尝试',
      reason: '单件试算数量上限',
    })
  const pairs = eligible.flatMap((a, i) =>
    eligible
      .slice(i + 1)
      .filter((b) => a.id !== b.id && a.slot.name !== b.slot.name && a.price + b.price <= limit.max)
      .map((b) => [a, b]),
  )
  const trials = [...eligible.slice(0, 6).map((x) => [x]), ...pairs.slice(0, 6)]
  const before = (await calculate(xml))[goal]
  signal.throwIfAborted()
  if (before == null || !Number.isFinite(before)) throw new Error('请确认输出口径或选择防御目标')
  const results: Offer[] = []
  let tested = 0,
    reused = 0
  const name = (bundle: typeof eligible) =>
    bundle.map((c) => c.slot.name + ' · ' + (c.item.view.name || c.item.view.baseType)).join(' + ')
  const snapshot = (): Summary => ({
    sources,
    reviews: [
      ...reviews,
      ...trials
        .slice(tested)
        .map((bundle) => ({ label: name(bundle), state: '未尝试' as const, reason: '尚未计算', retryable: true })),
    ],
    fetched,
    matched,
    tested,
    reused,
    plans: results
      .filter((p) => p.expires > Date.now() && p.delta > 0)
      .sort(
        (a, b) =>
          (limit.sort === 'price'
            ? a.price - b.price
            : limit.sort === 'value'
              ? b.delta / b.price - a.delta / a.price
              : 0) ||
          b.delta - a.delta ||
          a.price - b.price ||
          a.key.localeCompare(b.key),
      )
      .slice(0, 3),
  })
  for (const bundle of trials) {
    onProgress?.(snapshot())
    signal.throwIfAborted()
    const label = name(bundle)
    tested++
    try {
      let next = xml
      for (const c of bundle)
        next = revise(next, { item: { slot: c.slot.name, set: c.slot.itemSetId, raw: c.item.item.raw } }).xml
      const cached = successful.get(next)
      const metrics = cached ?? (await calculate(next)),
        after = metrics[goal],
        expires = Math.min(...bundle.map((c) => c.expires))
      signal.throwIfAborted()
      if (cached) reused++
      if (expires <= Date.now()) {
        reviews.push({ label, state: '待核实', reason: '报价已过期' })
        continue
      }
      if (after == null || !Number.isFinite(after) || (minimum && !Number.isFinite(metrics[minimum.metric]))) {
        reviews.push({ label, state: '待核实', reason: '指标缺失', retryable: true })
        continue
      }
      successful.set(next, metrics)
      if (minimum && metrics[minimum.metric]! < minimum.value) {
        reviews.push({ label, state: '落选', reason: '低于最低要求 · ' + metrics[minimum.metric] })
        continue
      }
      if (after <= before) {
        reviews.push({ label, state: '落选', reason: '目标指标未提升' })
        continue
      }
      reviews.push({ label, state: '通过', reason: '提升 ' + (after - before).toFixed(2), expires })
      const price = bundle.reduce((a, c) => a + c.price, 0)
      results.push({
        xml: next,
        key: JSON.stringify(bundle.map((c) => [c.id, c.slot.name])),
        price,
        delta: after - before,
        expires: Math.min(...bundle.map((c) => c.expires)),
        label: bundle.map((c) => c.slot.name + ' · ' + (c.item.view.name || c.item.view.baseType)).join(' + '),
      })
    } catch (e) {
      signal.throwIfAborted()
      reviews.push({
        label,
        state: '待核实',
        retryable: true,
        reason: e instanceof Error && /timeout|超时/i.test(e.message) ? '计算超时' : '计算失败',
      })
    }
  }
  signal.throwIfAborted()
  return snapshot()
}
