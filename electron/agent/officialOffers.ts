import { MARKET_CATEGORY_TRANSLATIONS } from '../../src/engine/marketCategoryTranslation.js'
import { upgradePlanner, type TradeTerm } from './upgradePlanner.js'
import type { AgentWorkflowDependencies } from './agentWorkflowTools.js'
import { keepSpirit } from '../../src/agent/core/conversation.js'
import { rankOffers } from '../../src/agent/core/offerDecision.js'
import { ringTrials } from './ringTrials.js'
import { ringRequest, damageUpgrade } from '../../src/agent/core/conversation.js'
import { damageLimit, hasExceededLoss } from '../../src/agent/core/conversation.js'
import { resists, resistTargets, type Resist } from '../../src/agent/core/conversation.js'
import type { OfferReport } from '../../src/types/agent.js'
import { getPowerStatValue } from '../../src/engine/calculationMetrics.js'
import { defineAgentTool } from '../../src/agent/core/toolRegistry.js'
import type { AgentBuildSnapshot } from '../../src/types/agent.js'
import { calculateSlotChange, type EquipmentToolDependencies } from '../../src/agent/core/tools/tryOnEquipment.js'
import type { MarketRealm } from '../../src/types/market.js'

export function fireCap(metrics:OfferReport['candidates'][number]['metrics']){
  const after=(key:string)=>metrics.find(m=>m.key===key)?.after
  const missing=after('MissingFireResist'),total=after('FireResistTotal'),capped=after('FireResist')
  return missing != null ? missing === 0 : total != null && capped != null && total > capped ? true : null
}
export const categories = {
  Boots: 'armour.boots',
  Gloves: 'armour.gloves',
  Helmet: 'armour.helmet',
  'Body Armour': 'armour.chest',
  'Ring 1': 'accessory.ring',
  'Ring 2': 'accessory.ring',
  Amulet: 'accessory.amulet',
  Belt: 'accessory.belt',
}
function isActiveHand(build:AgentBuildSnapshot, slot:string){
  const suffix=build.weaponSet===2?' Swap':''
  return slot==='Weapon 1'+suffix||slot==='Weapon 2'+suffix
}
export function offerSlots(build:AgentBuildSnapshot){
  return (build.slots || []).filter(s=>Object.prototype.hasOwnProperty.call(categories,s.name)||(s.raw&&isActiveHand(build,s.name))).map(s=>s.name)
}
function handCategory(item:Awaited<ReturnType<EquipmentToolDependencies['normalize']>>){
  if(!item.success)return
  const type=item.item?.itemClass||item.view?.itemClass
  const category=item.item?.tradeCategory||item.view?.tradeCategory
  const rows=MARKET_CATEGORY_TRANSLATIONS.filter(([id,en])=>id&&!en.startsWith('Any ')&&
    (id.startsWith('weapon.')||['armour.quiver','armour.shield','armour.focus','armour.buckler'].includes(id)))
  return rows.find(([id])=>id===category)?.[0]||
    rows.find(([,en,...aliases])=>type&&(type===en||aliases.includes(type)||type==='Warstaff'&&en==='Quarterstaff'))?.[0]
}
export async function offerCategory(build:AgentBuildSnapshot, equipment:EquipmentToolDependencies,slotName:string){
  if(!isActiveHand(build,slotName))return categories[slotName as keyof typeof categories]
  const slot=build.slots?.find(s=>s.name===slotName)
  return slot?.raw?handCategory(await equipment.normalize(slot.raw)):undefined
}
const currencies = ['divine', 'exalted', 'chaos']
type Filters = {
  weights?: import('../buildTradeQuery.js').TradeWeights
  base?: string
  unique?: string
  category: string
  maxPrice: number
  currency: string
  fire: boolean
  targets?: Resist[]
  spirit?: boolean
  terms?: TradeTerm[]
  floor?: number
  minimumFire?: number
}
export type OfferSearch = (
  realm: MarketRealm,
  filters: Filters,
  signal: AbortSignal,
) => Promise<{
  league: string
  total: number
  url: string
  fetched: number
  offers: { id: string; raw: string; amount: number; currency: string }[]
}>
export function offerQuery({
  weights,
  base,
  unique,
  category,
  maxPrice,
  currency,
  fire,
  targets,
  spirit,
  terms = [],
  floor,
  minimumFire = 1,
}: Filters) {
  return {
    query: {
      ...(base ? { type: base } : {}),
      ...(unique ? { name: unique } : {}),
      status: { option: 'securable' },
      stats: [
        ...(weights?.length ? [{ type: 'weight', filters: weights }] : []),
        ...(!weights?.length || terms.length || targets?.length || fire ? [{
          type: 'and',
          filters: [
            ...(targets ?? (fire ? ['FireResist' as const] : [])).map((k) => ({
              id: resists[k][1],
              value: { min: k === 'FireResist' ? minimumFire : 1 },
            })),
            ...terms.map((t) => ({ id: t.id, value: { min: t.min } })),
          ],
        }] : []),
        ...(spirit ? [{
          type: 'count', value: { min: 1 },
          filters: ['explicit.stat_3981240776','explicit.stat_2704225257','implicit.stat_3981240776',
            'desecrated.stat_3981240776','fractured.stat_3981240776'].map(id=>({id,value:{min:1}}))
        }] : []),
      ],
      filters: {
        ...(category ? { type_filters: { filters: { category: { option: category } } } } : {}),
        trade_filters: {
          filters: { price: { option: currency, max: maxPrice, ...(floor ? { min: floor } : {}) } },
        },
      },
    },
    sort: weights?.length ? { 'statgroup.0': 'desc' } : { price: 'asc' },
  }
}
export function offerTool(
  build: AgentBuildSnapshot,
  equipment: EquipmentToolDependencies,
  search: OfferSearch,
  realm: () => MarketRealm,
  signal: AbortSignal,
  stage: () => void,
  question: string,
  publish: (report: OfferReport) => void,
  addSource?: (title: string, url: string) => void,
  prior?: OfferReport,
  workflow?: AgentWorkflowDependencies,
) {
  const slots = offerSlots(build)
  let used = false
  return defineAgentTool(
    {
      name: 'search_official_offers',
      description:
        'Default for budgeted upgrades and comparing unspecified shop items. Search live official trade in the active league and simulate replacements locally. Damage upgrades use multiple bounded search rounds. For 火抗 set fire=true (explicit fire resistance sample). Report only verified metrics. Do not claim fire cap without fireCapped=true or damage preservation without positive baseline DPS. No purchase.',
      parameters: {
        type: 'object',
        properties: {
          slotName: { type: 'string', enum: slots },
          maxPrice: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 },
          currency: { type: 'string', enum: currencies },
          fire: { type: 'boolean' },
        },
        required: ['slotName', 'maxPrice', 'currency', 'fire'],
        additionalProperties: false,
      },
    },
    (args) => {
      const { slotName, maxPrice, currency, fire } = args
      if (
        Object.keys(args).length !== 4 ||
        typeof slotName !== 'string' ||
        !slots.includes(slotName) ||
        typeof maxPrice !== 'number' ||
        !Number.isFinite(maxPrice) ||
        maxPrice <= 0 ||
        maxPrice > 1e6 ||
        typeof currency !== 'string' ||
        !currencies.includes(currency) ||
        typeof fire !== 'boolean'
      )
        return
      return { slotName, maxPrice, currency, fire }
    },
    async ({ slotName, maxPrice, currency, fire }) => {
      if (used) return { error: 'search_limit' }
      used = true
      signal.throwIfAborted()
      const server = realm()
      const directive=workflow?.directive
      const targets = directive ? [...directive.targets] : resistTargets(question)
      const capRequested=directive?.cap ?? /补满|封顶|满抗|满火|满冰|满电|满混/.test(question)
      const rings=directive ? directive.rings!=='none' : ringRequest(question)
      const stale=directive?.excludePrevious ?? /下架/.test(question)
      if (fire && !targets.includes('FireResist')) targets.push('FireResist')
      const maxLossPercent = directive ? directive.loss : damageLimit(question)
      const keepDamage = maxLossPercent === 0
      const report: OfferReport = {
        realm: server,
        targets,
        keepDamage,
        preferDamage: directive?.damage ?? damageUpgrade(question, workflow?.preferences),
        preferCheap: directive?.cheap ?? /便宜|省钱|低价/.test(question),
        maxLossPercent,
        maxPrice,
        currency,
        slotName,
        candidates: [],
      }
      function fail(error: string) {
        publish({ ...report, error, candidates: [], url: undefined, rounds: undefined })
        return { error }
      }
      try {
        stage()
        const hand=isActiveHand(build,slotName)
        const category=await offerCategory(build,equipment,slotName)
        signal.throwIfAborted()
        if(!category)return fail('unknown_equipment_category')
        // Resist caps constrain the character after a swap, not the number of affixes on an upgrade.
        const filterResists=!directive || (!directive.damage && !hand && !(capRequested && directive.resists))
        let minimumFire = 1
        if (filterResists && fire && (directive?capRequested:/满|封顶|上限/.test(question)) && equipment.calculate) {
          const base = await equipment.calculate({
            xml: build.xml,
            characterOnly: false,
            configOverrides: build.configOverrides,
          })
          signal.throwIfAborted()
          if (base.success) minimumFire = Math.max(1, getPowerStatValue(base.data, 'MissingFireResist') ?? 1)
        }
        const adaptive = (directive ? !rings : report.preferDamage && !rings) && equipment.calculate
        const planner = adaptive ? upgradePlanner(build, equipment, report, workflow, signal) : undefined
        report.goal = {
          query: question.split('\n')[0],
          basis: build.damageBasis,
          keepSpirit: directive?.spirit ?? keepSpirit(question),
          minGain: directive?.minGain ?? Number(
            question.match(/(?:提升|提高|增加|至少)\s*(?:DPS|输出|伤害)?\s*(\d+(?:\.\d+)?)\s*[%％]/i)?.[1] || 0,
          ),
        }
        if (planner) {
          report.rounds = []
          try {
            if (!(await planner.prepare())) return fail('damage_basis_missing')
          } catch {
            signal.throwIfAborted()
            return fail('damage_basis_missing')
          }
        }
        const seen = new Set<string>(directive?.seen)
        const candidates: (Pick<
          OfferReport['candidates'][number],
          'id' | 'verdict' | 'reasons' | 'name' | 'price' | 'metrics'
        > & { fireCapped: boolean | null })[] = []
        const fetchedAt = new Date().toISOString()
        let result: Awaited<ReturnType<OfferSearch>>
        do {
          const strategy = planner ? planner.next() : directive?.strategy
          if (planner && !strategy) break
          const start = report.candidates.length
          try {
            result = await search(
              server,
              {
                category,
                maxPrice,
                currency,
                fire: filterResists && fire,
                minimumFire,
                targets:filterResists?targets:[],
                ...(strategy ? { terms: strategy.terms, floor: strategy.floor, spirit:strategy.spirit } : {}),
              },
              signal,
            )
          } catch (error) {
            signal.throwIfAborted()
            if (server !== realm()) return fail('realm_changed')
            if (!report.rounds?.length) throw error
            report.stop = /429|rate limit/i.test(String(error))
              ? '集市限流，保留已验证结果'
              : '后续查询中断，保留已验证结果'
            break
          }
          if ((directive?.fresh ?? /换一批/.test(question)) && prior?.slotName === slotName && prior.realm===server && prior.league===result.league)
            for(const c of prior.candidates)seen.add(c.id)
          if (report.league && report.league !== result.league) return fail('league_changed')
          report.league = result.league
          report.fetched = (report.fetched || 0) + result.fetched
          report.url = result.url
          report.total = result.total
          if (strategy)
            report.rounds?.push({
              strategy: strategy.label,
              floor: strategy.floor,
              url: result.url,
              total: result.total,
              fetched: result.fetched,
              assessed: 0,
            })
          const exclude = stale ? prior?.recommendedId || prior?.candidates[0]?.id : undefined
          if (stale && (!exclude || prior?.realm !== server || prior.league !== result.league))
            return fail('missing_previous_listing')
          const pool = planner && !directive?.selected
            ? [...result.offers].sort((a, b) => planner.score(b.raw) - planner.score(a.raw))
            : result.offers
          const reject=(reason:string)=>{
            const counts=report.rejected??={}
            counts[reason]=(counts[reason]??0)+1
          }
          for (const offer of pool) {
            signal.throwIfAborted()
            if (server !== realm()) return fail('realm_changed')
            if (offer.id === exclude || seen.has(offer.id)) continue
            if (
              offer.amount < (strategy?.floor || 0) ||
              offer.currency !== currency ||
              !(offer.amount > 0 && offer.amount <= maxPrice) ||
              candidates.length - start >= (planner ? 4 : 3)
            )
              continue
            try {
              seen.add(offer.id)
              planner?.progress('trial', strategy?.label)
              const normalized = await equipment.normalize(offer.raw)
              signal.throwIfAborted()
              if(!normalized.success||!normalized.item||!normalized.view){reject('parse');continue}
              if(hand&&handCategory(normalized)!==category){reject('category');continue}
              const unsupported=normalized.view.modifiers.filter(m=>m.unsupported)
              const name = normalized.view.name || normalized.view.baseType
              const trial = await calculateSlotChange(
                build,
                equipment,
                slotName,
                name,
                signal,
                normalized.item.raw,
                unsupported.length,
                undefined,
                true,
                planner?.lab,
                unsupported,
              )
              if (trial.status !== 'equipment'){reject('slot');continue}
              const metrics = trial.evidence.slots[0].metrics
              const after = (key: string) => metrics.find((m) => m.key === key)?.after
              const damage = metrics.find((m) => m.key.endsWith('DPS'))
              const reasons: string[] = []
              const unresolved=trial.evidence.unsupportedModifiers
              if(unresolved)reasons.push('PoB 未识别 '+unresolved+' 条词缀，仅供参考')
              let failed = false
              if (report.preferDamage && (!damage || damage.before <= 0 || damage.after <= 0))
                reasons.push('缺少可验证的伤害基准')
              else if (report.preferDamage && damage && damage.delta <= 0) {
                failed = true
                reasons.push('输出没有提升')
              } else if (maxLossPercent !== undefined) {
                if (!damage || damage.before <= 0 || damage.after <= 0) reasons.push('缺少可验证的伤害基准')
                else if (hasExceededLoss(damage.before, damage.after, maxLossPercent)) {
                  failed = true
                  reasons.push('伤害下降 ' + Math.abs(damage.percent ?? 0).toFixed(2) + '%')
                }
              }
              if (report.preferDamage && report.goal.minGain && (damage?.percent ?? -Infinity) < report.goal.minGain) {
                failed = true
                reasons.push('未达到指定提升幅度')
              }
              if (planner) {
                const preserve = (key: string, label: string) => {
                  const metric = metrics.find((m) => m.key === key)
                  if (!metric) reasons.push(label + '未核验')
                  else if (metric.delta < 0) {
                    failed = true
                    reasons.push(label + '下降')
                  }
                }
                if (directive?.ehp ?? /(?:生存|有效生命|EHP)(?:不能掉|不能降|不能下降|不掉|不降)|保持生存/i.test(question))
                  preserve('TotalEHP', '有效生命')
                if (directive?.resists ?? /(?:三抗|元素抗性)(?:不能掉|不能降|不能下降|不掉|不降)/.test(question)) {
                  for (const k of ['FireResist', 'ColdResist', 'LightningResist'] as const) preserve(k, resists[k][0])
                }
                const requirements = metrics.find((m) => m.key === 'RequirementsMet')
                if (requirements?.after === 0) {
                  failed = true
                  reasons.push(requirements.before===0?'原构筑已有等级或属性缺口，换装后仍不足':'换装后等级或属性不足')
                }
              }
              if (report.goal.keepSpirit) {
                const spirit = metrics.find((m) => m.key === 'Spirit')
                if (!spirit) reasons.push('未核验精魂')
                else if (spirit.delta < 0) {
                  failed = true
                  reasons.push('精魂下降')
                }
              }
              if (planner && (after('SpiritUnreserved') ?? 0) < 0) {
                failed = true
                const spirit=metrics.find(m=>m.key==='SpiritUnreserved')!
                reasons.push(spirit.before<0?'原构筑精魂不足（缺 '+Math.abs(spirit.before)+'，换装后缺 '+Math.abs(spirit.after)+'）':'换装后精魂不足')
              }
              for (const k of targets) {
                const metric = metrics.find((m) => m.key === k)
                const cap = capRequested
                const gap = after('Missing' + k)
                if (!metric) reasons.push(resists[k][0] + '未验证')
                else if (cap && gap != null) {
                  if (gap > 0) {
                    failed = true
                    reasons.push(resists[k][0] + '仍缺 ' + gap + '%')
                  }
                } else if (cap && !(k === 'FireResist' && fireCap(metrics)))
                  reasons.push(resists[k][0] + '上限未验证')
                else if (!cap && metric.delta <= 0) {
                  failed = true
                  reasons.push(resists[k][0] + '未提高')
                }
              }
              const verdict = unresolved ? 'unknown' : failed ? 'fail' : reasons.length ? 'unknown' : 'pass'
              const view = normalized.view
              report.candidates.push({
                // Local replay only. The separate provider response below contains no raw item.
                requiredLevel: Number(
                  view.requirements?.find((x) => x.key === 'Level')?.values[0] ??
                    normalized.item.raw.match(/^LevelReq: (\d+)/m)?.[1] ??
                    0,
                ),
                localRaw: normalized.item.raw.length <= 16000 ? normalized.item.raw : undefined,
                searchUrl: result.url,
                id: offer.id,
                name,
                baseType: view.baseType,
                rarity: view.rarity,
                price: offer.amount,
                metrics,
                verdict,
                reasons,
                mods: view.modifiers.map((m) => m.localized?.['zh-CN'] || m.text).slice(0, 18),
              })
              candidates.push({
                verdict,
                reasons,
                id: offer.id,
                name,
                price: offer.amount,
                metrics,
                fireCapped:fireCap(metrics),
              })
            } catch {
              signal.throwIfAborted()
              reject('calculation')
            }
          }
          if (!planner) break
          report.rounds![report.rounds!.length - 1].assessed = candidates.length - start
          planner.progress('review', strategy?.label)
          if (report.goal.minGain && rankOffers(report).length) {
            report.stop = '已达到指定提升目标'
            break
          }
        } while (planner && report.rounds!.length < planner.limit)
        signal.throwIfAborted()
        if (server !== realm()) return fail('realm_changed')
        if (!report.url) return fail('trade_search_unavailable')
        if (planner) {
          report.stop ??= '已完成本轮搜索计划'
          report.recommendedId = rankOffers(report)[0]?.c.id
          report.url = rankOffers(report)[0]?.c.searchUrl || report.url
        }
        if (slotName === 'Ring 1' && rings && equipment.calculate) {
          report.fetchedAt = fetchedAt
          for (const item of report.candidates) {
            item.verdict = 'unknown'
            item.reasons = ['仅为左戒单件预览，达标结论以双槽联合试算为准']
          }
          report.ringSummary = await ringTrials(
            build,
            report,
            equipment.calculate,
            signal,
            directive ? directive.rings==='sides' : /仅左右戒试穿/.test(question),
          )
          if (server !== realm()) return fail('realm_changed')
        }
        report.alreadyCapped =
          targets.length > 0 &&
          capRequested &&
          targets.every((k) => report.candidates[0]?.metrics.find((m) => m.key === 'Missing' + k)?.before === 0)
        publish({
          ...report,
          fetchedAt,
          assessed: candidates.length,
        })
        if (report.rounds) for (const round of report.rounds) addSource?.('官方集市 · ' + round.strategy, round.url)
        else addSource?.('官方集市 · ' + report.league + ' · ' + report.total + ' 件', report.url)
        return {
          maxLossPercent,
          minimumFire: fire ? minimumFire : undefined,
          source: 'Official PoE2 trade',
          realm: server,
          league: report.league,
          url: report.url,
          fetchedAt,
          slotName,
          maxPrice,
          currency,
          explicitFireOnly: fire,
          total: report.rounds ? undefined : report.total,
          fetched: report.fetched,
          assessed: candidates.length,
          candidates,
        }
      } catch (error) {
        signal.throwIfAborted()
        return fail(
          /401|403|login|verification|登录|验证/i.test(String(error))
            ? 'trade_login_required'
            : /429|rate limit/i.test(String(error))
              ? 'rate_limited'
              : /league/i.test(String(error))
                ? 'league_unavailable'
                : 'trade_search_unavailable',
        )
      }
    },
  )
}
