import { baskets, searchPlans, type Check } from './taskSearch'
import type { AgentBridge } from '../../types/agent'
import type { DesignResult } from './designer'
import { parseEquipmentItemRaw } from '../../engine/equipment'
import { getPowerStatValue } from '../../engine/calculationMetrics'
import { revise } from './lab'
import type { CharacterCalculation } from './tools/buildSummary'

type Search = NonNullable<AgentBridge['quoteGear']>
type Offer = Awaited<ReturnType<Search>>['offers'][number]

export function retrySeconds(error: unknown) {
  const message = String(error)
  if (!/rate.limit|\b429\b/i.test(message)) return 0
  return Number(message.match(/wait (\d+) seconds?/i)?.[1] || 60) + 2
}
export function waitQuote(ms: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export async function gearQuote(
  r: DesignResult,
  search: Search,
  calc: CharacterCalculation,
  signal: AbortSignal,
  progress: (slot: string, wait?: number) => void,
  spacing = 0,
  onTrial?: (attempt: number, total: number) => void,
) {
  const started = Date.now()
  const rows: { slot: string; base: string; options: Offer[]; picked?: Offer }[] = []
  let market = ''
  for (const g of [...r.gear].sort((a, b) => Number(b.core) - Number(a.core))) {
    signal.throwIfAborted()
    const { name, baseType } = parseEquipmentItemRaw(g.raw)
    progress(g.slot)
    if (rows.length && spacing) await waitQuote(spacing, signal)
    const find = () => search(crypto.randomUUID(), baseType, g.core ? name : '', r.budget)
    const result = await find().catch(async (error) => {
      const seconds = retrySeconds(error)
      if (!seconds || seconds > 125) throw error
      progress(g.slot, seconds)
      await waitQuote(seconds * 1000, signal)
      progress(g.slot, 0)
      return find()
    })
    signal.throwIfAborted()
    const current = result.realm + ' · ' + result.league
    if (!result.league || (market && market !== current)) throw Error('区服或赛季发生变化，已放弃本轮报价')
    market = current
    const options = result.offers
      .filter((o) => {
        if (!o.id || o.currency !== 'divine' || !(o.amount > 0 && o.amount <= r.budget)) return false
        const item = parseEquipmentItemRaw(o.raw)
        return (
          item.baseType === baseType &&
          (!item.levelReq || Number(item.levelReq) <= r.level) &&
          (g.core
            ? item.rarity.toUpperCase() === 'UNIQUE' && item.name === name
            : item.rarity.toUpperCase() !== 'UNIQUE')
        )
      })
      .sort((a, b) => a.amount - b.amount)
    rows.push({ slot: g.slot, base: g.core ? name : baseType, options })
  }
  const ids = new Set<string>()
  let cost = 0
  for (const row of rows) {
    const picked = row.options.find((o) => !ids.has(o.id))
    if (picked) {
      row.picked = picked
      ids.add(picked.id)
      cost += picked.amount
    }
  }
  // Only shortlist by affixes. Final comparison uses the actual PoB result.
  const weight = (o: Offer) =>
    [
      ...o.raw.matchAll(
        /\+(\d+)%? to (Fire Resistance|Cold Resistance|Lightning Resistance|all Elemental Resistances|maximum Life)/gi,
      ),
    ].reduce((s, m) => s + Number(m[1]) * (/all /i.test(m[2]) ? 3 : /life/i.test(m[2]) ? 0.2 : 1), 0)
  const pool = baskets(
    rows.map((row) => row.options),
    r.budget,
    weight,
  )
  const missing = rows.filter((x) => !x.picked).length
  const limit = 4
  let count = 0
  const run = await searchPlans(
    pool.plans,
    (p) => JSON.stringify(p.items.map((o) => o.id)),
    async (p) => {
      onTrial?.(++count, Math.min(limit, pool.plans.length))
      const trials: string[] = [],
        issues: string[] = [],
        checks: Check[] = []
      let utility = 0
      for (const [i, c] of r.candidates.entries()) {
        signal.throwIfAborted()
        let xml = c.xml
        for (const [j, x] of rows.entries())
          xml = revise(xml, { item: { slot: x.slot, set: '1', raw: p.items[j].raw } }).xml
        const response = await calc({
          xml,
          skillGroupId: c.group,
          calcMode: 'COMBAT',
          characterOnly: false,
          configOverrides: {},
        })
        signal.throwIfAborted()
        const d = response.data
        if (!response.success || response.error || !d || d.SkillDetails?.groupId !== c.group) {
          checks.push('unknown')
          trials.push(c.name + ' · 无法核验该技能组')
          issues.push(c.name + '试算缺失')
          continue
        }
        const dps = d.SkillDetails.totalDps
        const ehp = getPowerStatValue(d, 'TotalEHP')
        const errors: string[] = []
        function check(value: number | null | undefined, min: number | undefined, label: string) {
          if (value == null || min == null || !Number.isFinite(value) || !Number.isFinite(min)) {
            checks.push('unknown')
            errors.push(label + '未核实')
          } else if (value < min) {
            checks.push('fail')
            errors.push(label + '差 ' + (min - value).toFixed(1))
          } else checks.push('pass')
        }
        check(r.level, d.ReqLevel, '等级')
        check(d.Str, d.ReqStr, '力量')
        check(d.Int, d.ReqInt, '智慧')
        check(d.Dex, d.ReqDex, '敏捷')
        if (!dps || dps < 0 || !Number.isFinite(dps)) {
          checks.push('unknown')
          errors.push('伤害未核实')
        }
        if (/(?:三抗|元素抗性?).{0,5}满|满(?:三抗|元素抗)/.test(r.question)) {
          for (const [key, label] of [
            ['Fire', '火抗'],
            ['Cold', '冰抗'],
            ['Lightning', '电抗'],
          ]) {
            check(0, getPowerStatValue(d, 'Missing' + key + 'Resist') ?? undefined, label)
          }
        }
        issues.push(...errors.map((e) => c.name + ' · ' + e))
        if (!i) utility = (/生存/.test(c.name) ? ehp : dps) ?? 0
        trials.push(
          c.name +
            ' · DPS ' +
            (dps?.toFixed(1) ?? '未知') +
            ' · EHP ' +
            (ehp?.toFixed(1) ?? '未知') +
            ' · 火冰电 ' +
            [d.FireResist, d.ColdResist, d.LightningResist].join('/') +
            '% · ' +
            (errors.join('、') || '已核对等级与力敏智'),
        )
      }
      return { value: trials, checks, issues, utility }
    },
    limit,
    signal,
  )
  if (run.best) {
    cost = run.best.plan.cost
    rows.forEach((row, i) => {
      row.picked = run.best!.plan.items[i]
    })
  }
  const attempts = run.attempts.map(
    (a, i) =>
      '组合 ' +
      (i + 1) +
      ' · ' +
      a.plan.cost +
      ' 神圣 · ' +
      (a.review.issues.join('，') || '已检查项目通过') +
      (a === run.best ? ' · 当前展示' : ''),
  )
  const stop = !run.best
    ? missing
      ? '缺少可用且不重复的挂牌'
      : '未找到预算内组合'
    : run.stop === 'limit'
      ? '达到本轮试穿上限'
      : '已核对本轮候选'
  const verdict =
    run.best?.status === 'fail'
      ? '所有已试组合均有不满足项，仅展示对照。'
      : run.best?.status === 'unknown'
        ? '缺少核验数据，仅展示对照。'
        : ''
  const summary =
    verdict +
    stop +
    (pool.pruned ? '，候选已截取' : '') +
    (run.best
      ? '。两条路线共用一套装备，先核验穿戴与指定满抗条件，再按首条路线的' +
        (/生存/.test(r.candidates[0].name) ? '有效生命' : '技能伤害') +
        '排序。'
      : '')
  return {
    started,
    market,
    missing,
    cost: Math.round(cost * 1e6) / 1e6,
    trials: run.best?.review.value ?? [],
    rows,
    attempts,
    summary,
  }
}
