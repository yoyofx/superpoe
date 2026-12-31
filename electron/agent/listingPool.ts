import { parseEquipmentItemRaw } from '../../src/engine/equipment.js'
import type { AgentBuildSnapshot, OfferReport } from '../../src/types/agent.js'
import type { AgentWorkflowDependencies } from './agentWorkflowTools.js'
import { offerCategory, type OfferSearch } from './officialOffers.js'
import type { TradeTerm } from './upgradePlanner.js'
import type { ModelTool } from './modelProvider.js'

type Reply = Awaited<ReturnType<OfferSearch>>
type Entry = { offer: Reply['offers'][number]; batch: number; ref: string }
type Query = { slotName: string; currency: string; maxPrice: number }
type Schema = Record<string, unknown>
export function listingTools(fields: Schema): ModelTool[] {
  const refs = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4, uniqueItems: true }
  const tool = (
    name: string,
    description: string,
    keys: string[],
    required: string[],
    extra: Schema = {},
  ): ModelTool => ({
    type: 'function',
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        properties: { ...Object.fromEntries(keys.map((k) => [k, fields[k]])), ...extra },
        required,
        additionalProperties: false,
      },
    },
  })
  const scope = ['slotName', 'currency', 'maxPrice']
  return [
    tool(
      'search_market',
      !fields.basis?'Search live official equipment listings by category, price and modifiers. No character required. D means divine. Compare prices and item properties only. Inspect references via fetch_listings. Never claim character gains.':
      'Search real listings. For DPS upgrades use sort=damage with the verified basis, no optional terms or floor initially. For lowest cost use sort=price. Keep slot, currency and budget. Returned refs still require trial. D means divine.',
      [...scope, 'terms', 'minPrice',...(fields.basis?['basis']:[]),'sort'],
      scope,
    ),
    tool(
      'fetch_listings',
      'Inspect up to four returned refs for base, mods and limitations. Local, no repeat market request.',
      [],
      ['refs'],
      { refs },
    ),
    tool(
      'simulate_equipment',
      'PoB trial for 1–4 refs across searches, against the original build. First call sets objective and basis. Default constraints and targets are empty. Later calls need only refs. Never simulate an invented ref.',
      ['objective', 'basis', 'constraints', 'targets', 'evidence', 'continuePrevious', 'minGain', 'maxLoss'],
      ['refs'],
      { refs },
    ),
    tool(
      'compare_results',
      'Compare previously simulated refs by chosen metric. Returns verified before, after, delta and cost. Optional preferredRef highlights a passing tradeoff on the card; justify it in your answer.',
      [],
      ['metric'],
      {
        refs: { ...refs, maxItems: 20 },
        metric: {
          type: 'string',
          enum: [
            'damage',
            'value',
            'price',
            'TotalEHP',
            'MovementSpeed',
            'Spirit',
            'FireResist',
            'ColdResist',
            'LightningResist',
            'ChaosResist',
          ],
        },
        preferredRef: { type: 'string' },
      },
    ),
  ]
}

// Only a single model turn owns these handles. Never expose trade raw, seller info or build XML.
export function listingPool(
  build: AgentBuildSnapshot | undefined,
  w: AgentWorkflowDependencies,
  signal: AbortSignal,
  limit: number,
  categories?:ReadonlyMap<string,string>,
) {
  const realm = w.realm()
  const rows = new Map<string, Entry>()
  const ids = new Map<string, Entry>()
  const samples:NonNullable<OfferReport["listings"]>=[]
  const history: NonNullable<OfferReport['rounds']> = []
  const tested = new Set<string>()
  let failure: OfferReport | undefined
  let base: Query | undefined,
    league = '',
    timestamp = '',
    closed = false,
    attempts = 0
  const valid = () => w.realm() === realm
  const projected = (report?: OfferReport): OfferReport | undefined => {
    if (failure) return failure
    if (!base) return report
    if (!valid()) return { ...base, realm, error: 'realm_changed', candidates: [], targets: [], keepDamage: false }
    const result: OfferReport = report ?? { ...base, realm, league, targets: [], keepDamage: false, candidates: [] }
    const rounds = history.map((r, batch) => ({
      ...r,
      assessed: result.candidates.filter((c) => ids.get(c.id)?.batch === batch).length,
    }))
    return {
      ...result,
      rounds,
      ...(!result.candidates.length&&samples.length?{listings:samples.slice()}:{}),
      ...(closed ? { stop: '后续查询中断，仅保留已取回的结果' } : {}),
      fetchedAt: timestamp,
      assessed: result.candidates.length,
      fetched: history.reduce((s, r) => s + r.fetched, 0),
      url: result.url || history[history.length - 1]?.url,
    }
  }
  async function search(q: Query, floor: number, terms: TradeTerm[], strategy: string, weights?: import('../buildTradeQuery.js').TradeWeights) {
    if (closed || attempts >= limit) return { error: 'search_limit' }
    if (base && (q.slotName !== base.slotName || q.currency !== base.currency || q.maxPrice !== base.maxPrice))
      return { error: 'market_scope_changed', original: base }
    if (!valid()) return { error: 'realm_changed' }
    try {
      const category = categories?.get(q.slotName) ?? (build && await offerCategory(build, w.equipment!, q.slotName))
      signal.throwIfAborted()
      if (!category) return { error: 'unknown_equipment_category' }
      if (!valid()) return { error: 'realm_changed' }
      attempts++
      const response = await w.searchOffers!(
        realm,
        { category, maxPrice: q.maxPrice, currency: q.currency, floor, terms, fire: false, targets: [], ...(weights ? { weights } : {}) },
        signal,
      )
      signal.throwIfAborted()
      if (!valid()) return { error: 'realm_changed' }
      if (base && response.league !== league) {
        closed = true
        rows.clear()
        ids.clear()
        history.length = 0
        base = undefined
        failure = { ...q, realm, error: 'league_changed', targets: [], keepDamage: false, candidates: [] }
        return { error: 'league_changed' }
      }
      base = q
      league = response.league
      timestamp = new Date().toISOString()
      const batch = history.length
      history.push({
        strategy,
        floor,
        url: response.url,
        total: response.total,
        fetched: response.fetched,
        assessed: 0,
      })
      const listings = []
      for (const offer of response.offers.slice(0, 10)) {
        if (
          !offer.id ||
          offer.currency !== q.currency ||
          !(offer.amount > 0 && offer.amount >= floor && offer.amount <= q.maxPrice) ||
          ids.has(offer.id)
        )
          continue
        const ref = 'L' + (rows.size + 1)
        const entry = { ref, batch, offer }
        rows.set(ref, entry)
        ids.set(offer.id, entry)
        const item = parseEquipmentItemRaw(offer.raw)
        const mods = (item.modifiers ?? [])
          .map((m) => m.text)
          .filter((t) => /\d/.test(t) && t.length <= 140 && !/https?:|POESESSID|Bearer |sk-|[\\/]{2}/i.test(t))
          .slice(0, 8)
        const listing={ref,price:offer.amount,name:item.name.slice(0,90),base:item.baseType.slice(0,90),mods}
        samples.push({...listing,url:response.url})
        listings.push(listing)
      }
      return {
        realm,
        league,
        ...q,
        total: response.total,
        fetched: response.fetched,
        searched:true,asOf:timestamp,
        state:listings.length?'untried':response.total?'no_new_eligible_sample':'empty_search',
        listings,
        sort: weights ? 'damage' : 'price',
        weightCount: weights?.length ?? 0,
        remaining: limit - attempts,
        assessed: 0,
      }
    } catch (e) {
      signal.throwIfAborted()
      closed = true
      const error = /429|rate limit/i.test(String(e))
        ? 'rate_limited'
        : /401|403|login|verification/i.test(String(e))
          ? 'trade_login_required'
          : 'trade_search_unavailable'
      if (!base) failure = { ...q, realm, error, targets: [], keepDamage: false, candidates: [] }
      return { error }
    }
  }
  function resolve(refs: unknown, max = 4) {
    if (
      !valid() ||
      !Array.isArray(refs) ||
      !refs.length ||
      refs.length > max ||
      new Set(refs).size !== refs.length ||
      !refs.every((r) => typeof r === 'string' && rows.has(r))
    )
      return
    return refs.map((r) => rows.get(r)!)
  }
  async function details(refs: unknown) {
    const entries = resolve(refs)
    if (!entries) return { error: 'invalid_listing_refs' }
    const items = []
    for (const { offer, ref } of entries) {
      signal.throwIfAborted()
      try {
        const view=w.equipment ? (await w.equipment.normalize(offer.raw)).view : parseEquipmentItemRaw(offer.raw)
        signal.throwIfAborted()
        if (!view) throw Error()
        items.push({
          ref,
          price: offer.amount,
          name: view.name,
          base: view.baseType,
          mods: (view.modifiers??[]).filter(m=>!/https?:|POESESSID|Bearer |sk-|[\\/]{2}/i.test(m.text)).slice(0, 18).map((m) => ({ text: m.text.slice(0, 180), unsupported: 'unsupported' in m&&!!m.unsupported })),
        })
      } catch {
        signal.throwIfAborted()
        items.push({ ref, error: 'invalid_item' })
      }
    }
    return valid() ? { items } : { error: 'realm_changed' }
  }
  function select(refs: unknown) {
    const entries = resolve(refs)
    if (!entries || !base || entries.some((e) => tested.has(e.ref)) || tested.size + entries.length > limit * 4) return
    const read = (commit:boolean): OfferSearch => async () => {
      if (!valid()) throw Error('Realm changed')
      if(commit)for (const e of entries) tested.add(e.ref)
      return {
        league,
        total: entries.length,
        fetched: 0,
        url: history[entries[0].batch].url,
        offers: entries.map((e) => e.offer),
      }
    }
    return { scope: base, cached:read(true), preview:read(false) }
  }
  function compare(args: Schema, report?: OfferReport) {
    const { metric, preferredRef } = args
    if (
      !report ||
      !valid() ||
      typeof metric !== 'string' ||
      ![
        'damage',
        'value',
        'price',
        'TotalEHP',
        'MovementSpeed',
        'Spirit',
        'FireResist',
        'ColdResist',
        'LightningResist',
        'ChaosResist',
      ].includes(metric)
    )
      return { error: 'invalid_comparison' }
    const entries = resolve(args.refs ?? report.candidates.map((c) => ids.get(c.id)?.ref), 20)
    if (!entries) return { error: 'invalid_listing_refs' }
    const items = []
    for (const entry of entries) {
      const index = report.candidates.findIndex((c) => c.id === entry.offer.id)
      const c = report.candidates[index]
      if (!c) return { error: 'not_simulated', ref: entry.ref }
      const m = c.metrics.find((m) => (['damage', 'value'].includes(metric) ? m.key.endsWith('DPS') : m.key === metric))
      const score = metric === 'price' ? -c.price : m ? (metric === 'value' ? m.delta / c.price : m.delta) : null
      items.push({
        ref: entry.ref,
        letter: String.fromCharCode(65 + index),
        name: c.name,
        price: c.price,
        verdict: c.verdict,
        reasons: c.reasons,
        measurement: m,
        score,
      })
    }
    if (preferredRef !== undefined) {
      const choice = items.find((i) => i.ref === preferredRef)
      if (!choice || choice.verdict !== 'pass' || choice.score===null)
        return { error: 'unverified_choice',items,hint:'No recommendation applied. Compare the measured items without preferredRef. Only passing items with the requested measurement may be selected.' }
      report.preferredId = rows.get(choice.ref)!.offer.id
    }
    return { metric, state:items.some(i=>i.verdict==='pass'&&i.score!==null)?'verified_match':items.some(i=>i.verdict==='unknown'||i.score===null)?'incomplete':'sample_rejected', items: items.sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity)) }
  }
  return {
    search,
    details,
    select,
    compare,
    projected,
    active: () => !!base || !!failure,
    entry: (id: string) => ids.get(id),
    url: (id: string) => history[ids.get(id)?.batch ?? -1]?.url,
  }
}
