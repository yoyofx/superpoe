import {MARKET_CATEGORY_TRANSLATIONS} from '../../src/engine/marketCategoryTranslation.js'
import {categories} from './officialOffers.js'
import {marketCapabilities} from './marketCapabilities.js'
import { listingPool, listingTools } from './listingPool.js'
import { searchLoadout, protections, defensiveGoals } from './loadoutSearch.js'
import { calculateSlotChange } from '../../src/agent/core/tools/tryOnEquipment.js'
import { createLab, skillChoices } from '../../src/agent/core/lab.js'
import { rankOffers } from '../../src/agent/core/offerDecision.js'
import { resists, type Resist, tradeAmount } from '../../src/agent/core/conversation.js'
import type { AgentBuildSnapshot, OfferReport } from '../../src/types/agent.js'
import type { AgentWorkflowDependencies } from './agentWorkflowTools.js'
import { offerTool, fireCap, offerSlots } from './officialOffers.js'
import { stats, type TradeTerm } from './upgradePlanner.js'
import type { ModelTool } from './modelProvider.js'

export type TradeDirective = {
  selected?: boolean
  lab: ReturnType<typeof createLab>
  damage: boolean
  cheap: boolean
  spirit: boolean
  ehp: boolean
  resists: boolean
  cap: boolean
  fresh: boolean
  excludePrevious: boolean
  rings: string
  minGain: number
  loss?: number
  targets: Resist[]
  seen: string[]
  strategy: { label: string; floor: number; terms: TradeTerm[]; spirit: boolean }
}

const objectives = ['damage', 'defence', 'price']
const constraints = ['keepSpirit', 'keepEhp', 'keepElementalResists', 'capTargets', 'excludePrevious', 'excludeBest']
const conditionKeys = [...constraints, ...Object.keys(resists), 'minGain', 'maxLoss']
const currencies = ['divine', 'exalted', 'chaos']
export function statedBudget(text:string){
  const amounts=[...text.matchAll(new RegExp(tradeAmount.source,'gi'))]
  if(amounts.length!==1)return
  const [,number,token]=amounts[0]
  const currency=['d','divine','神圣'].includes(token.toLowerCase())?'divine':
    ['崇高','exalted'].includes(token.toLowerCase())?'exalted':'chaos'
  return {maxPrice:Number(number),currency}
}
function subset(value: unknown, allowed: string[]): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= allowed.length &&
    value.every((x) => allowed.includes(x)) &&
    new Set(value).size === value.length
  )
}
const amount = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max

const termSchema={
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description:
              'Use an explicit.stat_ ID returned by lookup_trade_modifiers this turn, or: ' +
              [...stats.map((s) => s[0]), ...Object.keys(resists)].join(', '),
          },
          min: { type: 'number' },
        },
        required: ['name', 'min'],
        additionalProperties: false,
      },
    }
function modifierCatalog(){
  const known = new Map(stats.map(([name, id]) => [name, 'explicit.stat_' + id]))
  for(const [key,[label,id]] of Object.entries(resists)){
    for(const alias of [key,label,id])known.set(alias,id)
  }
  const catalog = (find: NonNullable<AgentWorkflowDependencies['findModifiers']>) => async (query: string) => {
    const rows = await find(query)
    for (const { id } of rows) if (/^explicit\.stat_\d+$/.test(id)) known.set(id, id)
    return rows
  }
  return {known,catalog}
}

export function routeMarket(build:AgentBuildSnapshot|undefined,workflow:AgentWorkflowDependencies,text:string,signal:AbortSignal,stage:()=>void,publishLoadout?:Parameters<typeof searchLoadout>[5]){
  const caps=marketCapabilities(build,workflow)
  if(build&&caps.allows('probe_modifier')){
    const full=modelMarket(build,workflow,text,signal,stage,publishLoadout)
    if(full)return {...full,tools:full.tools.filter(t=>caps.allows(t.function.name))}
  }
  if(!caps.allows('search_market'))return
  const policy=workflow.preferences!
  const categoryMap=new Map<string,string>(Object.entries(categories))
  for(const [id,en] of MARKET_CATEGORY_TRANSLATIONS){
    if(id&&/^(weapon|armour|accessory)\./.test(id)&&!en.startsWith('Any '))categoryMap.set(en,id)
  }
  const pool=listingPool(undefined,workflow,signal,policy.mode==='deep'?5:policy.mode==='fast'?2:4,categoryMap)
  const {known,catalog}=modifierCatalog()
  const budget=statedBudget(text)??workflow.priorBudget
  const ceiling=budget?.maxPrice??policy.budget
  const unit=budget?.currency??policy.currency
  const tools=listingTools({
    slotName:{type:'string',enum:[...categoryMap.keys()],description:'Equipment category, independent of equipped gear.'},
    currency:{type:'string',enum:currencies},maxPrice:{type:'number',exclusiveMinimum:0,maximum:1e6},
    minPrice:{type:'number',minimum:0},terms:termSchema,sort:{type:'string',enum:['price']},
  }).filter(t=>caps.allows(t.function.name))
  const tried=new Set<string>()
  async function invoke(name:string,input:Record<string,unknown>){
    signal.throwIfAborted()
    const schema=tools.find(t=>t.function.name===name)?.function.parameters
    if(!schema)return {error:'tool_not_offered',missing:caps.missing(name)}
    if(Object.keys(input).some(k=>!Object.prototype.hasOwnProperty.call(schema.properties,k)))return {error:'invalid_arguments'}
    if(name==='fetch_listings')return pool.details(input.refs)
    const {slotName,currency,maxPrice,minPrice=0,terms=[],sort='price'}=input
    if(typeof slotName!=='string'||!categoryMap.has(slotName)||typeof currency!=='string'||!currencies.includes(currency)||
      !amount(maxPrice,1e6)||!maxPrice||!amount(minPrice,maxPrice)||sort!=='price'||!Array.isArray(terms)||terms.length>5)return {error:'invalid_arguments'}
    if((budget||ceiling>0)&&(currency!==unit||maxPrice>ceiling))return {error:'outside_budget',ceiling,unit}
    const filters:TradeTerm[]=[]
    for(const term of terms){
      const id=known.get(term?.name)
      if(!id||!amount(term.min,1e5)||filters.some(f=>f.id===id))return {error:'invalid_modifier'}
      filters.push({id,min:term.min})
    }
    const key=JSON.stringify([slotName,currency,maxPrice,minPrice,filters.sort((a,b)=>a.id.localeCompare(b.id))])
    if(tried.has(key))return {error:'duplicate_strategy'}
    tried.add(key)
    return pool.search({slotName,currency,maxPrice},minPrice,filters,[slotName,...terms.map(t=>t.name+' ≥ '+t.min),minPrice+'–'+maxPrice+' '+currency].join(' · '))
  }
  return {tools,invoke,catalog,report:()=>pool.projected()}
}

export function modelMarket(
  build: AgentBuildSnapshot,
  workflow: AgentWorkflowDependencies,
  text: string,
  signal: AbortSignal,
  stage: () => void,
  publishLoadout?: Parameters<typeof searchLoadout>[5],
) {
  const policy = workflow.preferences
  const prior = workflow.priorOffers
  const slots = offerSlots(build)
  if (!slots.length) return
  const choices = skillChoices(build.xml, build.weaponSet)
  const bases = ['current', 'highest', 'full', ...choices.map((s) => 'group:' + s.id)]
  const properties = {
    sort: { type: 'string', enum: workflow.damageWeights?['damage','price']:['price'], description: 'Candidate retrieval order only. Damage uses PoB weights, price starts with cheapest.' },
    slotName: { type: 'string', enum: slots },
    currency: { type: 'string', enum: currencies },
    maxPrice: { type: 'number', exclusiveMinimum: 0, maximum: 1e6 },
    objective: { type: 'string', enum: objectives, description:'damage requires a strictly positive gain. Use defence plus maxLoss=0 to allow equal DPS while meeting defensive targets.' },
    basis: {
      type: 'string',
      enum: bases,
      description: 'full only for Full DPS. highest compares active skill groups in COMBAT.',
    },
    constraints: {
      type: 'array',
      items: { type: 'string', enum: constraints },
      description:
        'Explicit player requirements only. Use [] for a simple DPS upgrade. Never infer from current stats.',
    },
    evidence: {
      type: 'object',
      description:
        'On first search quote the exact words of this user message for each constraint, named resistance and nondefault gain/loss limit. Example: {"keepSpirit":"精魂不能掉"}. Never quote a previous slot. Omit for a DPS-only request.',
      properties: Object.fromEntries(conditionKeys.map((k) => [k, { type: 'string', maxLength: 100 }])),
      additionalProperties: false,
    },
    continuePrevious: {
      type: 'boolean',
      description: 'True only for a follow-up on the same slot. May reuse previously grounded conditions.',
    },
    targets: {
      type: 'array',
      items: { type: 'string', enum: Object.keys(resists) },
      description: 'Resists the player asks to raise or cap after the swap. Not stats to monitor. Default [].',
    },
    minGain: { type: 'number', description: 'Required DPS gain %, 0 if no explicit threshold.' },
    maxLoss: { type: 'number', description: 'Allowed DPS loss %, 0 to preserve DPS. Omit if unconstrained.' },
    minPrice: { type: 'number', description: 'Select the price band for this round. No fixed bands.' },
    terms:termSchema,
    rings: { type: 'string', enum: ['none', 'pair', 'sides'] },
  }
  const required = ['slotName', 'currency', 'maxPrice', 'objective', 'basis', 'constraints', 'targets', 'minPrice']
  const tool: ModelTool = {
    type: 'function',
    function: {
      name: 'search_official_offers',
      description:
        'One live search and local trial batch. First call requires slotName, currency, maxPrice, objective, basis, targets and constraints. With a known budget and missing quotes a single-item search may return discoveryOnly refs for simulate_equipment. Later calls need only minPrice and terms. Weapon 1 is the main hand (including wands), Weapon 2 the off hand. Use the exact available slot including Swap. The equipped item determines its market category. Inspect current gear first. Choose price band and terms from the build. Review verified results then call again with a different band or terms if useful. Preserve the same objective, budget, slot and constraints across rounds. D = divine. Use Ring 1 for pair/sides. Only for an authorized shopping request.',
      parameters: { type: 'object', properties, required: ['minPrice'], additionalProperties: false },
    },
  }
  const limit = policy?.mode === 'deep' ? 5 : policy?.mode === 'fast' ? 2 : 4
  const pool = listingPool(build, workflow, signal, limit)
  const tools = [...listingTools(properties), tool]
  if(publishLoadout && slots.length>1)tools.push({type:'function',function:{
    name:'optimize_loadout',
    description:'Search official listings for 2–4 different equipped slots under ONE total budget, combine on one PoB copy and maximize the selected metric in COMBAT. For survival choose TotalEHP or the relevant MaximumHitTaken, e.g. maxLoss=5 permits up to 5% DPS loss. Without a DPS constraint a defensive search needs no main skill. Use slots from the snapshot. Only preserve metrics explicitly required by the player. Returned handles can be passed to optimize_build or plan_passives as parentHandle.',
    parameters:{type:'object',properties:{
      slots:{type:'array',items:properties.slotName,minItems:2,maxItems:Math.min(limit,4),uniqueItems:true},
      currency:properties.currency,maxPrice:properties.maxPrice,basis:properties.basis,
      filters:{type:'array',maxItems:4,description:'Optional retrieval terms per slot. For defence look up relevant modifier IDs first. Use minimum for final constraints, not these filters.',items:{
        type:'object',properties:{slotName:properties.slotName,terms:properties.terms},required:['slotName','terms'],additionalProperties:false}},
      objective:{type:'string',enum:['damage',...defensiveGoals],description:'Default damage. Choose the player goal, not a proxy.'},
      maxLoss:{type:'number',minimum:0,maximum:100,description:'Allowed DPS loss in percent on the selected basis. Zero preserves damage.'},
      minimum:{type:'object',additionalProperties:false,properties:Object.fromEntries(protections.map(k=>[k,{type:'number'}])),description:'Absolute floors on the combined build, e.g. FireResist:75.'},
      preserve:{type:'array',items:{type:'string',enum:protections},uniqueItems:true},
    },required:['slots','currency','maxPrice'],additionalProperties:false}
  }})
  const probe: ModelTool = {
    type: 'function',
    function: {
      name: 'probe_modifier',
      description:
        'Measure how removing one existing explicit modifier on the equipped item changes PoB damage. No live request. Do not add estimates together.',
      parameters: {
        type: 'object',
        properties: {
          slotName: properties.slotName,
          basis: properties.basis,
          name: { type:'string',maxLength:140,description:'Exact explicit modifier text including its value from inspect_equipped_item, or one of '+stats.map(s=>s[0]).join(', ') },
        },
        required: ['slotName', 'basis', 'name'],
        additionalProperties: false,
      },
    },
  }
  tools.push(probe)
  let report: OfferReport | undefined
  let measurements: OfferReport | undefined
  let fixed = '',
    rateLimited = false,
    stopped = false,
    round = 0
  const {catalog,known}=modifierCatalog()
  const tried = new Set<string>()
  const plans = new Map<string, import('../buildTradeQuery.js').TradeWeights>()
  let retrievalBasis: AgentBuildSnapshot['damageBasis']
  const read = createLab(build, workflow.equipment!.calculate!, signal, true)
  const budget=statedBudget(text)??workflow.priorBudget??prior
  const ceiling=budget?.maxPrice??policy?.budget
  const unit=budget?.currency??policy?.currency
  async function invoke(name: string, input: Record<string, unknown>) {
    signal.throwIfAborted()
    if (name!=='probe_modifier'&&(!policy?.online||!workflow.searchOffers)) return { error: 'online_disabled' }
    const schema = tools.find((t) => t.function.name === name)?.function.parameters
    if (
      !schema ||
      Object.keys(input).some((k) => !Object.prototype.hasOwnProperty.call(schema.properties, k)) ||
      (schema.required as string[]).some((k) => !(k in input))
    )
      return { error: 'invalid_arguments' }
    if (name === 'fetch_listings') return pool.details(input.refs)
    if(name==='optimize_loadout'&&publishLoadout){
      const {slots:selected,maxPrice,currency,basis='current',preserve=[],objective='damage',maxLoss,minimum={}}=input
      if(typeof objective!=='string'||(objective!=='damage'&&!defensiveGoals.includes(objective))||
        (maxLoss!==undefined&&!amount(maxLoss,100))||!minimum||typeof minimum!=='object'||Array.isArray(minimum)||
        Object.entries(minimum).some(([key,value])=>!protections.includes(key)||!Number.isFinite(value)))
        return {error:'invalid_arguments',hint:'Use an objective from the schema, maxLoss in 0–100 percent and minimum as absolute metric floors.'}
      if(!Array.isArray(selected)||selected.length<2||selected.length>4||new Set(selected).size!==selected.length||
        !selected.every(s=>slots.includes(s))||!subset(preserve,protections)||typeof currency!=='string'||!currencies.includes(currency)||
        !amount(maxPrice,1e6)||!maxPrice||typeof basis!=='string'||!bases.includes(basis))return {error:'invalid_arguments'}
      const filters=new Map<string,TradeTerm[]>()
      const groups=input.filters===undefined?[]:input.filters
      if(!Array.isArray(groups)||groups.length>selected.length)return {error:'invalid_filters'}
      for(const group of groups){
        if(!group||!selected.includes(group.slotName)||filters.has(group.slotName)||!Array.isArray(group.terms)||group.terms.length>5)return {error:'invalid_filters'}
        const terms:TradeTerm[]=[]
        for(const term of group.terms){
          const id=known.get(term?.name)
          if(!id||!amount(term.min,1e5)||terms.some(t=>t.id===id))return {error:'invalid_modifier',hint:'Use lookup_trade_modifiers, then reuse its explicit.stat_ ID.'}
          terms.push({id,min:term.min})
        }
        filters.set(group.slotName,terms)
      }
      if(ceiling!=null&&(budget||ceiling>0)&&(currency!==unit||maxPrice>ceiling))return {error:'outside_budget',ceiling,unit}
      if(rateLimited)return {error:'rate_limited'}
      if(stopped||round+selected.length>limit)return {error:'search_limit',remaining:limit-round}
      if(pool.active()||report)return {error:'use_same_market_workflow'}
      stage()
      const reply=await searchLoadout(build,workflow,signal,{slots:selected,maxPrice,currency,basis,preserve,objective,maxLoss,filters,minimum:minimum as Record<string,number>},
        ()=>round++<limit,publishLoadout)
      if(reply.error==='rate_limited')rateLimited=stopped=true
      return reply
    }
    if (name === 'compare_results') return pool.compare(input, report)
    const searchOnly = name === 'search_market',
      trial = name === 'simulate_equipment',
      probing = name === 'probe_modifier'
    if (!probing && ((name === tool.function.name && pool.active()) || (searchOnly && round > 0 && !pool.active())))
      return { error: 'use_same_market_workflow' }
    if(!trial&&!probing&&rateLimited)return {error:'rate_limited'}
    if (!probing && !trial && (stopped || round >= limit)) return { error: 'search_limit',remaining:0,hint:'Continue local trials of existing refs, or report the sampled coverage. Do not infer market-wide availability.' }
    const selection = trial ? pool.select(input.refs) : undefined
    if (trial && !selection) return { error: 'unknown_or_already_simulated_refs' }
    const { refs: _, ...values } = input
    const a: Record<string, unknown> =
      searchOnly || probing
        ? {
            objective: 'damage',
            basis: 'current',
            constraints: [],
            targets: [],
            minPrice: 0,
            ...(probing ? { currency: 'divine', maxPrice: 1 } : {}),
            ...values,
          }
        : selection
          ? {
              minPrice: 0,
              ...(!report ? { objective: 'damage', basis: retrievalBasis ?? 'current', constraints: [], targets: [] } : {}),
              ...selection.scope,
              ...values,
            }
          : input
    // Later searches can submit only changed filters. Do not require the model to reconstruct the goal.
    const previous = searchOnly || probing ? undefined : report?.decision
    const {
      slotName,
      currency,
      maxPrice,
      objective,
      basis,
      targets,
      minPrice,
      terms = [],
      constraints: rules,
      rings = 'none',
      minGain = 0,
      maxLoss,
      evidence = {},
      continuePrevious = false,
    } = {
      ...(previous && report
        ? {
            slotName: report.slotName,
            currency: report.currency,
            maxPrice: report.maxPrice,
            objective: previous.objective,
            basis: previous.basis,
            targets: previous.targets,
            constraints: previous.constraints,
            minGain: previous.minGain,
            maxLoss: previous.loss,
            rings: previous.rings,
          }
        : {}),
      ...a,
    } as Record<string, unknown>
    if (
      (!previous && required.some((k) => !(k in a))) ||
      !evidence ||
      typeof evidence !== 'object' ||
      Array.isArray(evidence) ||
      typeof continuePrevious !== 'boolean' ||
      typeof slotName !== 'string' ||
      !slots.includes(slotName) ||
      typeof currency !== 'string' ||
      !currencies.includes(currency) ||
      typeof objective !== 'string' ||
      !objectives.includes(objective) ||
      typeof basis !== 'string' ||
      !bases.includes(basis) ||
      !subset(targets, Object.keys(resists)) ||
      !subset(rules, constraints) ||
      !amount(maxPrice, 1e6) ||
      !maxPrice ||
      !amount(minPrice, maxPrice) ||
      !amount(minGain, 1e5) ||
      (maxLoss !== undefined && !amount(maxLoss, 100)) ||
      typeof rings !== 'string' ||
      !['none', 'pair', 'sides'].includes(rings) ||
      (rings !== 'none' && slotName !== 'Ring 1') ||
      !Array.isArray(terms) ||
      terms.length > 5
    )
      return { error: 'invalid_arguments' }
    if (!probing && ceiling!=null && (budget||ceiling>0) && (currency !== unit || maxPrice > ceiling))
      return { error: 'outside_budget', ceiling, unit }
    // Unverified model assumptions must never lock a goal or consume a live search.
    const inherited = continuePrevious && prior?.slotName === slotName ? prior.decision : undefined
    const requested = [
      ...rules,
      ...targets,
      ...(minGain > 0 ? ['minGain'] : []),
      ...(objective !== 'damage' && maxLoss !== undefined ? ['maxLoss'] : []),
    ]
    const sources: Record<string, string> = {}
    let missingEvidence:string[]=[]
    if (!previous) {
      for (const name of requested) {
        const quote = (evidence as Record<string, unknown>)[name]
        const priorQuote = inherited?.evidence?.[name]
        if (typeof quote === 'string' && quote.trim() && quote.length <= 100 && text.includes(quote)) {
          sources[name] = quote
        } else if (
          priorQuote &&
          (name !== 'minGain' || minGain === inherited?.minGain) &&
          (name !== 'maxLoss' || maxLoss === inherited?.loss)
        ) {
          sources[name] = priorQuote
        }
      }
      const missing = requested.filter((name) => !sources[name])
      if(missing.length&&selection){
        // The model already selected concrete refs for local measurement. This
        // does not authorize any new query, recommendation or inherited goal.
        missingEvidence=missing
      }else if(missing.length && name===tool.function.name && budget && !Object.keys(evidence).length && rings==='none'){
        // A missing quote permits neutral discovery only. Never submit unsupported filters or publish a verdict.
        stage()
        const preview=await pool.search({slotName,currency,maxPrice},0,[], 'Budget only')
        round++
        if('error' in preview){
          if(preview.error==='rate_limited')rateLimited=stopped=true
          return preview
        }
        return {...preview,remaining:limit-round,missing,discoveryOnly:true,
          hint:'Only slot and budget were searched. Do not recommend yet. Use simulate_equipment with these refs and exact evidence for the requested constraints. Continue with search_market for more samples.'}
      }else if (missing.length)
        return {
          error: 'ungrounded_constraints',
          missing,
          searched: false,
          hint: 'Retry with the same refs. Supply evidence as an object keyed by each missing field. Reuse a literal quote if it supports several fields. Remove invented requirements. For strict DPS only send constraints: [], targets: [], minGain: 0. Use defence and maxLoss=0 for damage preservation.',
        }
    }
    const filters: TradeTerm[] = []
    for (const t of terms) {
      const id = known.get(t?.name)
      if (!id || !amount(t.min, 1e5) || filters.some((f) => f.id === id)) return { error: 'invalid_modifier' }
      filters.push({ id, min: t.min })
    }
    const decision = {
      objective,
      basis,
      targets: targets.slice().sort(),
      constraints: rules.slice().sort(),
      minGain,
      loss: objective === 'damage' ? 0 : (maxLoss as number | undefined),
      rings,
    }
    const lock = JSON.stringify([slotName, currency, maxPrice, decision])
    if (!probing && !searchOnly && fixed && fixed !== lock)
      return {
        error: 'constraints_changed',
        original: JSON.parse(fixed),
        hint: trial
          ? 'Send only new refs to keep the verified goal.'
          : 'Only send minPrice and terms for the next batch; the verified objective is retained.',
      }
    if (input.sort !== undefined && input.sort !== 'damage' && input.sort !== 'price') return { error: 'invalid_sort' }
    const weighted = !!workflow.damageWeights && !trial && !probing && rings === 'none' &&
      (input.sort === 'damage' || (input.sort === undefined && !!workflow.damageWeights &&
        (searchOnly ? slotName.startsWith('Weapon ') && !terms.length : objective === 'damage')))
    const key = JSON.stringify([
      weighted ? basis : 'price',
      slotName,
      currency,
      maxPrice,
      minPrice,
      filters.sort((x, y) => x.id.localeCompare(y.id)),
    ])
    if (!probing && !trial && tried.has(key))
      return {
        error: 'duplicate_strategy',
        tried: [...tried],
        hint: 'Vary the price floor or try a different subset of affixes.',
      }
    let scope = (trial || weighted) && basis === 'current' ? retrievalBasis ?? build.damageBasis : build.damageBasis
    if (basis === 'full') scope = 'full'
    if (basis.startsWith('group:')) scope = basis as typeof scope
    if ((!searchOnly || weighted) && (basis === 'highest' || (!scope && basis === 'current' && (objective === 'damage'||maxLoss!==undefined)))) {
      stage()
      let best = 0
      scope = undefined
      for (const option of choices.slice(0, 24)) {
        try {
          const dps = (await read(build.xml, option.id)).SkillDPS
          if (dps != null && dps > best) {
            best = dps
            scope = 'group:' + option.id
          }
        } catch {
          signal.throwIfAborted()
        }
      }
      if (!scope) return { error: 'damage_basis_missing' }
    }
    if ((trial || weighted) && retrievalBasis && scope !== retrievalBasis)
      return { error:'damage_basis_changed', basis:retrievalBasis, hint:'Use the same basis as the weighted search.' }
    if ((!searchOnly || weighted) && scope === 'full' && !choices.some((x) => x.full))
      return {
        error: 'no_full_dps_contributors',
        instruction: 'Report missing Full DPS contributors. Do not change basis.',
      }
    let weights: import('../buildTradeQuery.js').TradeWeights | undefined
    if (weighted) {
      const group = scope?.startsWith('group:') ? scope.slice(6) : undefined
      if (scope !== 'full' && (!group || !choices.some(c=>c.id===group))) return { error:'damage_basis_missing' }
      const planKey = JSON.stringify([slotName,scope])
      weights = plans.get(planKey)
      if (!weights) {
        stage()
        try {
          const base = await read(build.xml, group)
          if (((group ? base.SkillDPS : base.FullDPS) ?? 0) <= 0)
            return { error: 'damage_basis_missing', searched:false }
          weights = await workflow.damageWeights?.({ xml:build.xml, configOverrides:build.configOverrides, slotName, skillGroupId:group })
          signal.throwIfAborted()
          if (!weights?.length) throw new Error('missing_weights')
          plans.set(planKey,weights)
        } catch {
          signal.throwIfAborted()
          return { error:'weights_unavailable',searched:false,hint:'Retry sort=price with relevant terms. Keep the original trial basis. No market request was made.' }
        }
      }
    }
    const label = [...(weights ? ['PoB DPS × '+weights.length] : []), ...terms.map((t) => t.name + ' ≥ ' + t.min), minPrice + '–' + maxPrice + ' ' + currency].join(' · ')
    if (searchOnly) {
      const result = await pool.search({ slotName, currency, maxPrice }, minPrice, filters, label, weights)
      if ('error' in result) {
        if (result.error === 'league_changed' || result.error === 'realm_changed') {
          report = undefined
          stopped = true
        }
        return result
      }
      tried.add(key)
      if (weights) retrievalBasis = scope
      round++
      return { ...result, ...(weights ? { basis:scope } : {}) }
    }
    if (probing) {
      if(typeof input.name!=='string'||input.name.length>140||!input.name.trim())return {error:'invalid_modifier'}
      const name=input.name.trim()
      const stat = stats.find((s) => s[0] === name)
      const lines = build.slots?.find((s) => s.name === slotName)?.raw.split(/\r?\n/) || []
      const start = lines.findIndex((line) => line.startsWith('Implicits:'))
      const lastImplicit = start + Number(lines[start]?.split(':')[1])
      const matches=lines.flatMap((line,i)=>{
        const plain=line.replace(/^(?:\{[^}]*\})+/,'').trim()
        if(i<=lastImplicit||line.includes('{rune}')||!/[0-9]/.test(plain)||/^(?:LevelReq|Quality|Sockets|Item Level|Rune):/.test(plain))return []
        return stat?stat[2].test(plain)?[i]:[]:plain===name?[i]:[]
      })
      if(start<0||!Number.isInteger(lastImplicit)||matches.length!==1)
        return {error:'explicit_modifier_not_found',hint:'Use inspect_equipped_item and copy the exact unique explicit line including its numeric value.'}
      const index=matches[0]
      stage()
      const result = await calculateSlotChange(
        { ...build, damageBasis: scope },
        workflow.equipment!,
        slotName,
        name,
        signal,
        lines.filter((_, i) => i !== index).join('\n'),
        0,
        undefined,
        true,
        read,
      )
      const metric =
        result.status === 'equipment' && result.evidence.slots[0]?.metrics.find((m) => m.key.endsWith('DPS'))
      return metric ? { removed:name, basis:scope, metric } : { error: 'probe_failed' }
    }
    const directive: TradeDirective = {
      selected: trial,
      lab: read,
      damage: objective === 'damage',
      cheap: objective === 'price',
      spirit: rules.includes('keepSpirit'),
      ehp: rules.includes('keepEhp'),
      resists: rules.includes('keepElementalResists'),
      cap: rules.includes('capTargets'),
      fresh: rules.includes('excludePrevious'),
      excludePrevious: rules.includes('excludeBest'),
      rings,
      minGain,
      loss: decision.loss,
      targets: targets as Resist[],
      seen: report?.candidates.map((c) => c.id) || [],
      strategy: {
        label,
        floor: minPrice,
        terms: filters,
        spirit: false,
      },
    }
    if(!missingEvidence.length)fixed = lock
    if (!selection) {
      tried.add(key)
      round++
    }
    const batch: { value?: OfferReport } = {}
    const worker = offerTool(
      { ...build, damageBasis: scope },
      workflow.equipment!,
      (missingEvidence.length?selection?.preview:selection?.cached) ?? ((realm, query, abort) =>
        workflow.searchOffers!(realm, weights ? { ...query, weights } : query, abort)),
      workflow.realm,
      signal,
      stage,
      text,
      (value) => {
        batch.value = value
      },
      undefined,
      prior,
      {
        ...workflow,
        directive,
        planStats: undefined,
        progress: (p) =>
          workflow.progress?.({
            ...p,
            round,
            limit,
            fetched: p.fetched + (report?.fetched || 0),
            assessed: p.assessed + (report?.candidates.length || 0),
          }),
      },
    )
    const response = await worker.invoke({ slotName, currency, maxPrice, fire: targets.includes('FireResist') })
    const next = batch.value
    if (!next) return response
    if (next.error) {
      rateLimited=next.error==='rate_limited'
      stopped = true
      if (next.error === 'realm_changed' || !report) report = next
      else report.stop = next.error === 'rate_limited' ? '集市限流，保留已验证结果' : '后续查询未完成，保留已验证结果'
      return response
    }
    if (report && (report.realm !== next.realm || report.league !== next.league)) {
      report = undefined
      stopped = true
      return { error: 'market_changed_discarded' }
    }
    if (selection) for (const candidate of next.candidates) candidate.searchUrl = pool.url(candidate.id)
    if(missingEvidence.length){
      const items=next.candidates.map(c=>({ref:pool.entry(c.id)?.ref,price:c.price,metrics:c.metrics}))
      measurements={...next,measurementOnly:true,goal:undefined,targets:[],keepDamage:false,preferDamage:false,
        recommendedId:undefined,preferredId:undefined,alreadyCapped:false,
        candidates:next.candidates.map(c=>({...c,verdict:'unknown',reasons:['筛选依据待核对，仅展示试穿数值']}))}
      return {error:'ungrounded_constraints',missing:missingEvidence,items,
        hint:'Only local numbers are measured. Retry simulate_equipment with the SAME refs. Supply evidence for every missing field using exact words from this turn. Remove invented conditions. Do not recommend these items yet.'}
    }
    const rejected={...report?.rejected}
    for(const [key,n] of Object.entries(next.rejected??{}))rejected[key]=(rejected[key]??0)+n
    if (next.ringSummary) stopped = true
    report = {
      ...next,
      rejected,
      decision: { ...decision, evidence: previous?.evidence ?? sources },
      stop: undefined,
      fetched: (report?.fetched || 0) + (next.fetched || 0),
      rounds: [...(report?.rounds || []), ...(next.rounds || [])],
      candidates: [...(report?.candidates || []), ...next.candidates],
    }
    report.assessed = report.candidates.length
    const best = rankOffers(report)[0]?.c
    report.recommendedId = best?.id
    report.url = best?.searchUrl || report.url
    return {
      round,
      decision,
      total:selection?undefined:next.total??next.rounds?.[next.rounds.length-1]?.total,
      state:next.candidates.some(c=>c.verdict==='pass')?'verified_match':!next.assessed?'not_verified':
        next.candidates.some(c=>c.verdict==='unknown')?'incomplete':'sample_rejected',
      rejected:next.rejected,
      ...(next.assessed === 0
        ? {
            hint: trial
              ? 'No verified items. Try other refs or a new search_market query.'
              : 'No verified items yet. Retry with only minPrice and terms. Relax or remove optional affix filters. The character checks are retained.',
          }
        : {}),
      remaining: stopped ? 0 : limit - round,
      basis: scope,
      ranking: selection && report.recommendedId ? pool.entry(report.recommendedId)?.ref : report.recommendedId,
      probes: report.probes,
      league: report.league,
      fetched: selection ? pool.projected(report)?.fetched : next.fetched,
      assessed: next.assessed,
      ringSummary: next.ringSummary,
      items: next.candidates.map(({ id, name, price, metrics, reasons, verdict }) => ({
        id: selection ? pool.entry(id)?.ref : id,
        letter: String.fromCharCode(65 + report!.candidates.findIndex((c) => c.id === id)),
        name,
        price,
        verdict,
        reasons,
        fireCapped: fireCap(metrics),
        metrics: metrics.filter(
          (m) =>
            m.delta || m.key.endsWith('DPS') || ['Spirit','SpiritUnreserved','RequirementsMet','MovementSpeed'].includes(m.key) || targets.includes(m.key),
        ),
      })),
    }
  }
  return { tools:policy?.online&&workflow.searchOffers?tools:[probe], invoke, catalog, granular: pool.active, report: () => pool.projected(report??measurements) }
}
