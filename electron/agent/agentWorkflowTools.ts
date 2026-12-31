import { removalPlans,retentionMetrics } from '../../src/agent/core/analysisEvidence.js'
import { createLab } from '../../src/agent/core/lab.js'
import { damageScope } from './damageScope.js'
import { offerTool, offerSlots, type OfferSearch } from './officialOffers.js'
import { defineAgentTool } from '../../src/agent/core/toolRegistry.js'
import { compareEquipmentCandidates } from '../../src/agent/core/skills/compareEquipment.js'
import { COMPARE_CANDIDATES_TOOL } from '../../src/agent/core/skills/skillRegistry.js'
import { calculateSlotChange, tryOnEquipment, type EquipmentToolDependencies } from '../../src/agent/core/tools/tryOnEquipment.js'
import type { AgentAction, AgentBuildSnapshot, AgentEquipmentComparison } from '../../src/types/agent.js'
import type { CurrencyMarketState } from '../../src/types/currencyMarket.js'
import type { EquipmentCollectionRoot, EquipmentLibraryEntry, PriceCheckContextState } from '../../src/types/market.js'
import type { AttributeProbeBatchInput, AttributeProbeBatchResponse } from '../../src/types/calc.js'
import { PobBuildObject } from '../../src/engine/pobBuildObject.js'
import {parseEquipmentItemRaw} from '../../src/engine/equipment.js'
import { parseSkillsXml } from '../../src/engine/skills.js'
import { getPowerStatValue } from '../../src/engine/calculationMetrics.js'

const roots = ['market', 'build', 'custom'] as const
const sections = ['build', 'tree', 'equipment', 'skills', 'other'] as const
const currencies = ['divine', 'exalted', 'chaos'] as const
const shortText = { type: 'string', minLength: 1, maxLength: 120 }
const rootParam = { type: 'string', enum: roots }
type Section = typeof sections[number]
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 120
const isRoot = (value: unknown): value is EquipmentCollectionRoot => roots.includes(value as EquipmentCollectionRoot)

export interface AgentWorkflowDependencies {
  priorOffers?: import('../../src/types/agent.js').OfferReport
  priorBudget?:{maxPrice:number;currency:string}
  priorDraft?: import('../../src/types/agentProject.js').StorySlide[]
  priorPlans?: import('../../src/types/agentProject.js').AgentProject['plans']
  tree?: (version:string) => Promise<import('../../src/types/tree.js').TreeData>
  readCatalog?: import('../../src/types/agentKnowledge.js').CatalogReader
  listEquipment: (root: EquipmentCollectionRoot, query: string) => EquipmentLibraryEntry[]
  equipment?: EquipmentToolDependencies
  realm: () => 'global' | 'cn'
  preferences?:import('../../src/types/agent.js').AgentPolicy
  rankSkills?:(xml:string,groupIds:string[],configOverrides:AgentBuildSnapshot['configOverrides'],calcMode?:'COMBAT')=>Promise<{groupId:string;dps:number;valid:boolean;mode?:string}[]>
  progress?:(p:import('../../src/types/agent.js').SearchProgress)=>void
  directive?: import('./modelMarket.js').TradeDirective
  planStats?:(names:string[])=>Promise<string[]>
  searchOffers?: OfferSearch
  craftPlan?: ReturnType<typeof import('../craftPlanner.js').createCraftPlanner>
  supports?: ReturnType<typeof import('./supportOptions.js').supportCatalog>
  damageWeights?: (input: import('../buildTradeQuery.js').DamageSearch) => Promise<import('../buildTradeQuery.js').TradeWeights>
  lastTrade?: () => PriceCheckContextState | undefined
  findModifiers?: (query: string) => Promise<Array<{ id: string; text: string }>>
  currencyMarket?: () => Promise<CurrencyMarketState | undefined>
  localizeSkill?: (name: string, language: 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR') => string
  attributeProbeBatch?: (input: AttributeProbeBatchInput) => Promise<AttributeProbeBatchResponse>
  version?: string
}

export function createAgentWorkflowTools({ build, workflow, question="",publishOffers=()=>{}, addSource, revealed = new Map<string, EquipmentLibraryEntry>(), addAction, addComparison, signal, publishStage }: {
  revealed?: Map<string, EquipmentLibraryEntry>
  build?: AgentBuildSnapshot
  workflow?: AgentWorkflowDependencies
  question?:string
  publishOffers?:(report:import("../../src/types/agent.js").OfferReport)=>void
  addSource?: (title:string,url:string)=>void
  addAction: (action: AgentAction) => void
  addComparison: (comparison: AgentEquipmentComparison) => void
  signal: AbortSignal
  publishStage: () => void
}) {
  const tools = []

  if (workflow?.currencyMarket) tools.push(defineAgentTool({
    name: 'read_currency_market',
    description: 'Read currency exchange quotes from the current realm. Pass a currency name, or omit it to get the Divine-to-Exalted reference rate. Includes source, date and quote quality.',
    parameters: { type: 'object', properties: { query: shortText }, additionalProperties: false },
  }, (args) => Object.keys(args).every((key) => key === 'query') && (args.query === undefined || isText(args.query)) ? { query: args.query?.trim().toLowerCase() } : undefined, async ({ query }) => {
    try {
      const state = await workflow.currencyMarket?.()
      signal.throwIfAborted()
      if (!state) return { error: 'currency_market_unavailable' }
      const { source, realm, sourceLeague, fetchedAt, sourceUpdatedAt, divineInExalted, items } = state.snapshot
      const quotes = query ? items.filter((item) => [item.name, item.englishName, item.id].some((value) => value?.toLowerCase().includes(query))).slice(0, 10) : []
      return { source, realm, league: sourceLeague, fetchedAt, sourceUpdatedAt, cache: state.cacheStatus, divineInExalted,
        quotes: quotes.map(({ name, priceDivine, priceExalted, quality, updatedAt }) => ({ name, priceDivine, priceExalted, quality, updatedAt })) }
    } catch { signal.throwIfAborted(); return { error: 'currency_market_unavailable' } }
  }))
  if (workflow?.lastTrade) tools.push(defineAgentTool({
    name: 'read_trade_results',
    description: 'Read the last result page from the regular price check or Find Better dialog, including fetched listing price ranges grouped by currency. Only use when the player asks about that search. No listings are fetched by this tool.',
    parameters: { type: 'object', properties: {league:shortText,maxPrice:{type:'number',minimum:0,maximum:1000000},currency:{type:'string',enum:currencies}}, additionalProperties: false },
  }, args=>{
    if(Object.keys(args).some(k=>!['maxPrice','currency','league'].includes(k))||args.league!==undefined&&!isText(args.league))return
    const maxPrice=args.maxPrice??workflow.preferences?.budget??0
    const currency=args.currency??workflow.preferences?.currency
    if(typeof maxPrice!=='number'||!Number.isFinite(maxPrice)||maxPrice<0||maxPrice>1000000||maxPrice&&!currencies.some(c=>c===currency))return
    return {maxPrice,currency,league:args.league}
  }, async ({maxPrice,currency,league}) => {
    const state = workflow.lastTrade?.()
    if (!state || state.realm !== workflow.realm() || state.phase !== 'results' || !state.search) return { error: 'no_current_trade_results' }
    const fetchedAt=state.listingsFetchedAt
    if(!fetchedAt||fetchedAt>Date.now()||Date.now()-fetchedAt>300000)return {error:'stale_trade_results',refreshRequired:true}
    if(!state.searchedLeagueId||league&&state.searchedLeagueId!==league)return {error:'league_mismatch'}
    const matchesBuild=!!build&&state.buildContext?.xml===build.xml&&(!state.buildContext.activeWeaponSet||state.buildContext.activeWeaponSet===build.weaponSet)&&JSON.stringify(state.buildContext.configOverrides??{})===JSON.stringify(build.configOverrides)
    const eligible=state.listings.filter(l=>l.seller.status!=='offline'&&l.price&&Number.isFinite(l.price.amount)&&l.price.amount>0&&(!maxPrice||l.price.currency===currency&&l.price.amount<=maxPrice))
    const byCurrency = new Map<string, { currency: string; count: number; min: number; max: number }>()
    for (const { price } of eligible) {
      if (!price || !Number.isFinite(price.amount)) continue
      const row = byCurrency.get(price.currency) ?? { currency: price.currency, count: 0, min: price.amount, max: price.amount }
      row.count += 1
      row.min = Math.min(row.min, price.amount)
      row.max = Math.max(row.max, price.amount)
      byCurrency.set(price.currency, row)
    }
    const evaluated = (matchesBuild?eligible:[]).filter(({ candidateMetrics }) => candidateMetrics?.fullDpsDelta != null || candidateMetrics?.totalEhpDelta != null)
    const candidates = evaluated.slice(0, 8).map(({ item, price, tradeScore, candidateMetrics }) => ({ name: item.name || item.baseType, price, tradeScore, ...candidateMetrics }))
    return { source: 'PoE2 trade',fetchedAt:new Date(fetchedAt).toISOString(),matchesBuild,eligible:eligible.length,budget:maxPrice?{currency,maxPrice}:undefined, mode: state.mode, item: state.draft?.name, realm: state.realm, league: state.searchedLeagueId,
      total: state.search.total, page: state.search.page, fetched: state.listings.length, assessed: evaluated.length, prices: [...byCurrency.values()], candidates }
  }))

  if (workflow?.findModifiers) tools.push(defineAgentTool({
    name: 'lookup_trade_modifiers',
    description: 'Find exact stat texts and IDs in the current realm’s trade stat catalog. This is a stat name index, so detailed mechanics still need a PoE2DB or PoB2 source.',
    parameters: { type: 'object', properties: { query: shortText }, required: ['query'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 1 && isText(args.query) ? args.query.trim() : undefined, async (query) => {
    const modifiers = await workflow.findModifiers?.(query)
    signal.throwIfAborted()
    return { realm: workflow.realm(), modifiers }
  }))
  if (workflow && workflow.preferences?.library!==false) tools.push(defineAgentTool({
    name: 'search_equipment_library',
    description: 'Search one source in the local equipment library by item, base, modifier or folder name. Only for explicit local inventory requests. Never ask for warehouse sources on budget or shopping questions. Returns up to 12 candidate references and an editable library search.',
    parameters: { type: 'object', properties: { root: rootParam, query: shortText }, required: ['root', 'query'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 2 && isRoot(args.root) && isText(args.query) ? { root: args.root, query: args.query.trim() } : undefined,
  async ({ root, query }) => {
    const entries = workflow.listEquipment(root, query)
    const results = entries.slice(0, 12).map((entry) => {
      revealed.set(entry.id, entry)
      return { id: entry.id, name: entry.view.name || entry.view.baseType, base: entry.view.baseType, folder: entry.folder }
    })
    addAction({ kind: 'library', root, query })
    return { source: root, count: entries.length, items: results }
  }))

  if (!build) return tools
  const slotParam = { ...shortText, description: 'Exact slot ID, such as Helmet, Ring 1, Ring 2 or Weapon 1' }
  tools.push(defineAgentTool({
    name: 'inspect_equipped_item',
    description: 'List occupied slots in the current weapon set, or inspect one slot and offer navigation. Pass no slotName to list slots.',
    parameters: { type: 'object', properties: { slotName: slotParam }, additionalProperties: false },
  }, (args) => Object.keys(args).every((key) => key === 'slotName') && (args.slotName === undefined || isText(args.slotName)) ? { slotName: args.slotName } : undefined,
  async ({ slotName }) => {
    const slots = (build.slots ?? []).filter((entry) => entry.raw && (!slotName || entry.name === slotName))
    if (slots.length === 1) addAction({ kind: 'equipment', slotName: slots[0].name })
    return { slots: slots.map(({name,itemName,raw})=>{
      if(!slotName)return {name,itemName}
      const item=parseEquipmentItemRaw(raw)
      const modifiers=(item.modifiers??[]).filter(m=>/\d/.test(m.text)&&m.text.length<=140&&!/https?:|POESESSID|Bearer |sk-|[\\/]{2}/i.test(m.text)).slice(0,16).map(m=>({group:m.group,text:m.text}))
      return {name,itemName,baseType:item.baseType.slice(0,90),rarity:item.rarity,modifiers}
    }) }
  }))

  const equipment = workflow?.equipment
  if (workflow && workflow.preferences?.online && workflow.searchOffers && equipment?.calculate && offerSlots(build).length)
    tools.push(offerTool(build, equipment, workflow.searchOffers, workflow.realm, signal, publishStage,question,publishOffers, addSource,workflow.priorOffers,workflow))
  let candidateBudget = 3
  const skillGroups = () => parseSkillsXml(build.xml)
  tools.push(defineAgentTool({
    name: 'list_build_gems',
    description: 'Read the current socketed gem groups and the 1-based gem indexes for a temporary plan.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  }, (args) => !Object.keys(args).length ? true : undefined, async () => {
    const { activeSkillSetId, groups } = skillGroups()
    return { activeSkillSetId, groups: groups.slice(0, 30).map(({ id, gems }) => ({ groupId: id, gems: gems.map(({ name, enabled }, index) => ({ name, enabled, gemIndex: index + 1 })) })) }
  }))
  if (equipment) {
    tools.push(defineAgentTool({
      name: 'simulate_build_plan',
      description: 'When explicitly requested, calculate a combined temporary plan: one revealed warehouse replacement, one existing gem toggle, and/or a different calculation mode. Get gem indexes from list_build_gems. Only valid slot replacements and existing gems are allowed. No edit is saved.',
      parameters: { type: 'object', properties: {
        itemId: shortText, slotName: slotParam, groupId: shortText, gemIndex: { type: 'integer', minimum: 1, maximum: 30 }, gemEnabled: { type: 'boolean' }, mode: { type: 'string', enum: ['UNBUFFED', 'COMBAT'] },
      }, additionalProperties: false },
    }, (args) => {
      const { itemId, slotName, groupId, gemIndex, gemEnabled, mode } = args
      if (Object.keys(args).some((key) => !['itemId', 'slotName', 'groupId', 'gemIndex', 'gemEnabled', 'mode'].includes(key))) return undefined
      const entry = typeof itemId === 'string' ? revealed.get(itemId) : undefined
      const slot = build.slots?.find(({ name }) => name === slotName)
      if ((itemId !== undefined || slotName !== undefined) && (!entry || !slot || /^Jewel /i.test(slot.name))) return undefined
      let gemChange: { skillSetId: string; skillIndex: number; gemIndex: number; enabled: boolean; name: string } | undefined
      if (groupId !== undefined || gemIndex !== undefined || gemEnabled !== undefined) {
        if (!isText(groupId) || typeof gemIndex !== 'number' || !Number.isSafeInteger(gemIndex) || gemIndex < 1 || typeof gemEnabled !== 'boolean') return undefined
        const { activeSkillSetId, groups } = skillGroups()
        const group = groups.find(({ id }) => id === groupId)
        const gem = group?.gems[gemIndex - 1]
        if (!gem || !group?.xmlIndex || !activeSkillSetId) return undefined
        gemChange = { skillSetId: activeSkillSetId, skillIndex: group.xmlIndex - 1, gemIndex: gemIndex - 1, enabled: gemEnabled, name: gem.name }
      }
      if (mode !== undefined && mode !== 'UNBUFFED' && mode !== 'COMBAT') return undefined
      return entry || gemChange || mode ? { entry, slot, gemChange, mode: mode as 'UNBUFFED' | 'COMBAT' | undefined } : undefined
    }, async ({ entry, slot, gemChange, mode }) => {
      if (!equipment.calculate) return { error: 'calculation_unavailable' }
      publishStage()
      const object = PobBuildObject.fromXml(build.xml)
      let xml: string
      try {
        if (entry && slot) {
          const trial = await tryOnEquipment(build, entry.item.raw, equipment, signal, workflow?.version, slot.name)
          if (trial.status !== 'equipment' || !trial.evidence.slots.some(({ id }) => id === slot.name)) return { error: 'invalid_slot_replacement' }
          const normalized = await equipment.normalize(entry.item.raw)
          signal.throwIfAborted()
          if (!normalized.success || !normalized.item) return { error: 'invalid_item' }
          object.apply({ type: 'replace-equipment-slot-raw', itemSetId: slot.itemSetId, slotName: slot.name, raw: normalized.item.raw })
        }
        if (gemChange) object.apply({ type: 'update-skill-gem', skillSetId: gemChange.skillSetId, skillIndex: gemChange.skillIndex, gemIndex: gemChange.gemIndex, attributes: { enabled: String(gemChange.enabled) } })
        xml = object.toXml()
      } finally { object.dispose() }
      const calculate = (inputXml: string, calcMode: 'UNBUFFED' | 'COMBAT') => equipment.calculate!({ xml: inputXml, configOverrides: build.configOverrides, characterOnly: false, calcMode })
      const base = await calculate(build.xml, 'COMBAT')
      signal.throwIfAborted()
      const projected = await calculate(xml, mode ?? 'COMBAT')
      signal.throwIfAborted()
      if (!base.success || !base.data || !projected.success || !projected.data) return { error: 'calculation_unavailable' }
      const values = ['FullDPS', 'TotalEHP'].map((key) => {
        const before = getPowerStatValue(base.data, key)
        const after = getPowerStatValue(projected.data, key)
        return { key, before, after, delta: before === null || after === null ? null : after - before }
      })
      return { source: 'PoB2', baselineMode: 'COMBAT', projectedMode: mode ?? 'COMBAT', item: entry?.view.name || entry?.view.baseType, slot: slot?.name, gem: gemChange && { name: gemChange.name, enabled: gemChange.enabled }, values }
    }))
    if(workflow.preferences?.library!==false) tools.push(defineAgentTool({
      name: COMPARE_CANDIDATES_TOOL,
      description: 'Try on 2–3 candidates from search_equipment_library against the same explicit slot. The candidates must be from one source. Do not compare across different slots.',
      parameters: { type: 'object', properties: { slotName: slotParam, ids: { type: 'array', items: shortText, minItems: 2, maxItems: 3, uniqueItems: true } }, required: ['slotName', 'ids'], additionalProperties: false },
    }, (args) => {
      if (Object.keys(args).length !== 2 || !isText(args.slotName) || !Array.isArray(args.ids) || args.ids.length < 2 || args.ids.length > 3 || !args.ids.every(isText) || new Set(args.ids).size !== args.ids.length) return undefined
      const entries = args.ids.map((id) => revealed.get(id))
      if (entries.some((entry) => !entry || entry.collectionRoot !== entries[0]?.collectionRoot)) return undefined
      return { slotName: args.slotName, entries: entries as EquipmentLibraryEntry[] }
    }, async ({ slotName, entries }) => {
      if (!build.slots?.some(({ name }) => name === slotName)) return { error: 'unknown_equipment_slot' }
      if (candidateBudget < entries.length) return { error: 'candidate_budget_exceeded' }
      candidateBudget -= entries.length
      publishStage()
      const results = await compareEquipmentCandidates(entries, slotName, signal, (entry, slot) =>
        tryOnEquipment(build, entry.item.raw, equipment, signal, workflow?.version, slot))
      if (!results) return { error: 'invalid_arguments' }
      const candidates = results.map((result, index) => ({ name: entries[index].view.name || entries[index].view.baseType, result }))
      addComparison({ slotName, candidates })
      addAction({ kind: 'equipment', slotName })
      return { source: 'PoB2', slotName, candidates }
    }))

    if(equipment.calculate){
      const lab=createLab(build,equipment.calculate,signal,true)
      const select=damageScope(build,lab,signal,workflow?.rankSkills)
      tools.push(defineAgentTool({
        name:'evaluate_equipment_removal',
        description:'Remove each occupied slot independently from the same original build. Use slots for comparing rings. Includes elemental resistances, EHP and verified damage where available. Each row names the REMOVED item. For a ring choice use retention.plans by kept slot and firstMinusSecond for the difference between plans, never the original delta.',
        parameters:{type:'object',properties:{
          slotName:slotParam,slots:{type:'array',items:slotParam,minItems:1,maxItems:4,uniqueItems:true,description:'Independent trials, e.g. Ring 1 and Ring 2. Do not combine with slotName.'},
          priority:{enum:retentionMetrics,description:'Optional explicit criterion to maximize when keeping one of two rings. Report tradeoffs even for the preferred ID.'},
          groupId:{...shortText,description:'Explicit active skill group only. Omit to resolve once for the entire batch.'}
        },additionalProperties:false}
      },a=>{
        const slots=a.slots??[a.slotName]
        if((a.slots!==undefined&&a.slotName!==undefined)||!Array.isArray(slots)||!slots.length||slots.length>4||
          new Set(slots).size!==slots.length||!slots.every(isText)||(a.groupId!==undefined&&!isText(a.groupId)))return
        if(a.priority!==undefined&&(typeof a.priority!=='string'||!retentionMetrics.includes(a.priority)))return
        return {slots,groupId:a.groupId,priority:a.priority}
      },async({slots,groupId,priority})=>{
        const equipped=build.slots?.filter(s=>s.raw)??[]
        if(slots.some(id=>!equipped.some(s=>s.name===id)))return {error:'slot_not_equipped',available:equipped.map(s=>s.name)}
        publishStage()
        const full=!groupId&&build.damageBasis==='full'
        const trial=full?undefined:await select(build.xml,'COMBAT',groupId||build.damageBasis?.slice(6))
        const snapshot:AgentBuildSnapshot={...build,damageBasis:full?'full':trial?`group:${trial.groupId}`:undefined}
        const rows=[]
        for(const slotName of slots){
          signal.throwIfAborted()
          const slot=equipped.find(s=>s.name===slotName)!
          const result=await calculateSlotChange(snapshot,equipment,slotName,slot.itemName,signal,undefined,0,workflow?.version,true,lab)
            .catch(()=>{signal.throwIfAborted();return {status:'equipment-error',reason:'calculation-failed'} as const})
          const metrics=result.status==='equipment'?result.evidence.slots[0].metrics:[]
          if(!trial&&!full)metrics.splice(0,metrics.length,...metrics.filter(m=>!m.key.endsWith('DPS')))
          const missing=['FireResist','ColdResist','LightningResist','TotalEHP',full?'FullDPS':'SkillDPS'].filter(k=>!metrics.some(m=>m.key===k))
          if(result.status==='equipment')addAction({kind:'equipment',slotName})
          rows.push({removed:slotName,result,missing})
        }
        const plans=removalPlans(equipped,rows,priority)
        addComparison({operation:"remove",removalPlans:plans,candidates:rows.map(r=>({name:r.removed,result:r.result}))})
        return {source:'PoB2',operation:'remove',retention:plans,independent:true,autoBasis:trial,status:rows.some(r=>r.missing.length)?'partial':'complete',
          ...(rows.length===1?rows[0]:{rows})}
      }))
    }
  }

  tools.push(defineAgentTool({
    name: 'prepare_trade_query',
    description: 'Only for explicit manual filter drafts. For live prices or upgrades use search_market instead. Prepare a price-check or Find Better query for one currently equipped item. This opens the regular app filters on click and shows the active server and league. Do not claim a search or purchase occurred.',
    parameters: { type: 'object', properties: { slotName: slotParam, mode: { type: 'string', enum: ['price-check', 'find-better'] }, maxPrice: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 }, currency: { type: 'string', enum: currencies } }, required: ['slotName', 'mode'], additionalProperties: false },
  }, (args) => {
    if (!Object.keys(args).every((key) => ['slotName', 'mode', 'maxPrice', 'currency'].includes(key)) || !isText(args.slotName) || (args.mode !== 'price-check' && args.mode !== 'find-better')) return undefined
    if (args.maxPrice !== undefined && (typeof args.maxPrice !== 'number' || !Number.isFinite(args.maxPrice) || args.maxPrice <= 0 || args.maxPrice > 1_000_000)) return undefined
    if (args.currency !== undefined && !currencies.includes(args.currency as typeof currencies[number])) return undefined
    return { kind: args.mode, slotName: args.slotName, maxPrice: args.maxPrice as number | undefined, currency: args.currency as string | undefined } as const
  }, async (action) => {
    const slot = build.slots?.find((entry) => entry.name === action.slotName && entry.raw)
    if (!slot) return { error: 'slot_not_equipped' }
    addAction(action)
    return { status: 'draft', item: slot.itemName, realm: workflow?.realm(), ...action }
  }))

  if (build.canUpdate) tools.push(defineAgentTool({
    name: 'prepare_build_update',
    description: 'Offer the app’s update preview for the current linked build. Optional sections selects matching changed parts in the preview. Applying changes always requires the user to confirm in the app.',
    parameters: { type: 'object', properties: { sections: { type: 'array', items: { type: 'string', enum: sections }, maxItems: sections.length, uniqueItems: true } }, additionalProperties: false },
  }, (args) => {
    if (!Object.keys(args).every((key) => key === 'sections')) return undefined
    const selected = args.sections ?? []
    if (!Array.isArray(selected) || selected.length > sections.length || !selected.every((entry) => sections.includes(entry))) return undefined
    return [...new Set<Section>(selected)]
  }, async (selected) => {
    addAction({ kind: 'update', sections: selected })
    return { status: 'preview_available', sections: selected }
  }))
  return tools
}
