import { BUILD_METRICS, calculateBuildStats, type BuildMetric, type CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'
import { createAgentToolRegistry, defineAgentTool } from '../../src/agent/core/toolRegistry.js'
import { getPowerStatValue } from '../../src/engine/calculationMetrics.js'
import type { AgentAction, AgentBuildSnapshot, AgentContext, AgentEquipmentComparison, AgentKnowledgeEvidence, AgentMetricEvidence } from '../../src/types/agent.js'
import { KNOWLEDGE_TOPICS, lookupPoe2dbMechanic, searchPoe2db, type KnowledgeTopic } from './poe2dbKnowledge.js'
import { createAgentBuildTools } from './agentBuildTools.js'
import { createAgentWorkflowTools, type AgentWorkflowDependencies } from './agentWorkflowTools.js'

import { projectTools } from './projectTools.js'
import { knowledgeTools } from './localKnowledge.js'

export function createAgentTools({ question,build, language, calculate, version, signal, publishStage, lookup, search = searchPoe2db, workflow,policy }: {
  policy?:import('../../src/types/agent.js').AgentPolicy
  question?:string
  build?: AgentBuildSnapshot
  language: AgentContext['language']
  calculate: CharacterCalculation
  version?: string
  signal: AbortSignal
  publishStage: (stage: 'pob' | 'knowledge') => void
  lookup: typeof lookupPoe2dbMechanic
  search?: typeof searchPoe2db
  workflow?: AgentWorkflowDependencies
}) {
  const metrics = new Map<string, AgentMetricEvidence>()
  let offers:import("../../src/types/agent.js").OfferReport|undefined
  const sources = new Map<string, AgentKnowledgeEvidence>()
  const retrieved = new Map<string, AgentKnowledgeEvidence>()
  const calculations = new Map<boolean, ReturnType<typeof calculateBuildStats>>()
  const knowledgeCache = new Map<KnowledgeTopic, Awaited<ReturnType<typeof lookupPoe2dbMechanic>>>()
  const searches = new Map<string, Awaited<ReturnType<typeof searchPoe2db>>>()
  const actions = new Map<string, AgentAction>()
  const comparisons: AgentEquipmentComparison[] = []
  const addAction = (action: AgentAction) => {
    if (actions.size < 8) actions.set(JSON.stringify(action), action)
  }
  const baseline = async (characterOnly: boolean) => {
    if (!build) return undefined
    if (!calculations.has(characterOnly)) {
      publishStage('pob')
      calculations.set(characterOnly, calculateBuildStats(build, calculate, characterOnly).catch(() => undefined))
    }
    const data = await calculations.get(characterOnly)
    signal.throwIfAborted()
    return data
  }

  const knowledgeTool = defineAgentTool({
    name: 'lookup_game_knowledge',
    description: 'Read a PoE2DB keyword article. Deflect means 偏斜 / 偏转, Evasion means 闪避, Armour means 护甲, Block means 格挡, Energy_Shield means 能量护盾, Shock means 感电, Chill means 冰缓, Ignite means 点燃 and Stun means 晕眩.',
    parameters: { type: 'object', properties: { topic: { type: 'string', enum: KNOWLEDGE_TOPICS } }, required: ['topic'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 1 && KNOWLEDGE_TOPICS.includes(args.topic as KnowledgeTopic) ? args.topic as KnowledgeTopic : undefined,
  async (topic) => {
    if (!knowledgeCache.has(topic)) {
      publishStage('knowledge')
      try { knowledgeCache.set(topic, await lookup(topic, language, signal)) }
      catch { knowledgeCache.set(topic, undefined) }
    }
    signal.throwIfAborted()
    const article = knowledgeCache.get(topic)
    if (!article) return { error: 'source_unavailable' }
    sources.set(article.url, { title: article.title, url: article.url })
    return article
  })

  const searchTool = defineAgentTool({
    name: 'search_poe2db',
    description: 'Search the PoE2DB catalog for a named skill, support gem, item, passive, modifier or keyword. Pass a short name, not the whole question. An entry with an empty description is a source link only.',
    parameters: { type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 100 } }, required: ['query'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 1 && typeof args.query === 'string' && args.query.trim() && args.query.length <= 100 ? args.query.trim() : undefined,
  async (query) => {
    if (!searches.has(query)) {
      publishStage('knowledge')
      searches.set(query, await search(query, language, signal))
    }
    const results = searches.get(query) ?? []
    for (const article of results) sources.set(article.url, { title: article.title, url: article.url })
    return { results }
  })

  const buildTool = build && defineAgentTool({
    name: 'get_build_summary',
    description: 'Read requested metrics for the current PoB2 snapshot. TotalEHP is effective hit pool. MaximumHitTaken is single-hit survivability. Resist, Chance, Effect and DamageReduction are percentages. SkillDPS is not a summary metric. Use resolve_damage_basis or get_skill_breakdown for individual skills. FullDPS only includes skills marked Include in Full DPS. Null means missing.',
    parameters: {
      type: 'object', properties: { metrics: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string', enum: BUILD_METRICS, description:'Choose a summary metric. For SkillDPS use resolve_damage_basis or get_skill_breakdown instead.' } } },
      required: ['metrics'], additionalProperties: false,
    },
  }, (args) => {
    const requested = args.metrics
    if (Object.keys(args).length !== 1 || !Array.isArray(requested) || !requested.length || requested.length > 12 || !requested.every((key) => BUILD_METRICS.includes(key))) return undefined
    return [...new Set<BuildMetric>(requested)]
  }, async (requestedMetrics) => {
    const values: Record<string, number | null> = {}
    for (const metric of requestedMetrics) {
      signal.throwIfAborted()
      const data = await baseline(false)
      const raw = getPowerStatValue(data, metric)
      const value = metric==='FullDPS' && (!data?.FullSkillDPS?.some(s=>s.dps>0)||raw===null||raw<=0) ? null : raw
      values[metric] = value
      if (value !== null) metrics.set(metric, { metric, value, source: 'PoB2', version })
    }
    return { values, source: 'PoB2', version, weaponSet: build.weaponSet, mode:'COMBAT' }
  })

  const project: import('../../src/types/agentProject.js').AgentProject = { assets:[], slides:[], plans:[] }
  const craft=workflow?.craftPlan
  const ids={type:'array',items:{type:'string'},maxItems:6}
  const craftTools=craft?[defineAgentTool({
    name:'plan_craft',description:'Check a hypothetical ordinary rare against local PoB base tags, ordered spawn weights, item level, exclusive groups and affix space. Supply exact English base and ModItem entityId values from search_entities. List all known existing affixes. Never infer a guaranteed method or cost.',
    parameters:{type:'object',properties:{base:{type:'string'},level:{type:'integer',minimum:1,maximum:100},existing:ids,targets:{...ids,minItems:1}},required:['base','level','existing','targets'],additionalProperties:false}
  },a=>{
    const list=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=6&&v.every(x=>typeof x==='string'&&x.length>0&&x.length<=150)
    if(typeof a.base==='string'&&a.base.length<=120&&typeof a.level==='number'&&Number.isInteger(a.level)&&a.level>=1&&a.level<=100&&list(a.existing)&&list(a.targets)&&a.targets.length)
      return {base:a.base,level:a.level,existing:a.existing,targets:a.targets}
  },async a=>{
    signal.throwIfAborted()
    const result=await craft(a.base,a.level,a.existing,a.targets)
    signal.throwIfAborted()
    return result
  })]:[]
  const revealed = new Map<string,import("../../src/types/market.js").EquipmentLibraryEntry>()
  const extra = build && workflow?.tree ? projectTools(build,calculate,workflow.tree,signal,project,()=>publishStage('pob'),revealed,workflow.priorDraft,workflow.priorOffers,workflow.priorPlans,workflow.supports,workflow.rankSkills) : []
  const local = workflow?.readCatalog ? knowledgeTools(workflow.readCatalog, signal, () => publishStage('knowledge'), (row,handle,preferred) => {
    const url = 'entity:' + JSON.stringify(row.ref)
    const source={ title: row.title, entity: row.ref, handle, url }
    retrieved.set(handle,source)
    if (preferred && sources.size < 10) sources.set(url,source)
  },true) : []
  const buildTools = build && buildTool ? [buildTool, ...createAgentBuildTools({ build, language, calculate, batch: workflow?.attributeProbeBatch, baseline, recordSkill:value=>metrics.set("SkillDPS",{metric:"SkillDPS",source:"PoB2",value,version}), recordEhp:value=>metrics.set("TotalEHP",{metric:"TotalEHP",source:"PoB2",value,version}), signal, addAction, publishStage: () => publishStage('pob'), localizeSkill: workflow?.localizeSkill })] : []
  const workflowTools = createAgentWorkflowTools({ question,publishOffers:r=>{offers=r},build, workflow, revealed, addSource: (title,url) => sources.set(url,{title,url}), addAction, addComparison: (comparison) => comparisons.push(comparison), signal, publishStage: () => publishStage('pob') })
  return {
    ...createAgentToolRegistry([...extra, ...local, ...craftTools, ...buildTools, ...(policy?.online===false?[]:[knowledgeTool,searchTool]), ...workflowTools]),
    citedEntries:(text:string)=>[...retrieved].filter(([id])=>text.includes('(entity:'+id+')')).map(([,source])=>source).slice(0,12),
    publishLoadout:(plans:typeof project.plans,urls:string[])=>{
      for(const p of plans){
        p.target='revision-'+(project.plans.length+1)
        project.plans.push(p)
      }
      urls.forEach((url,i)=>sources.set(url,{title:'Official trade · '+(i+1),url}))
    },
    chart:(chart:NonNullable<typeof project.charts>[number])=>{
      project.charts=[...(project.charts||[]).filter(c=>c.title!==chart.title),chart].slice(-6)
    },
    evidence: () => ({ ...(offers?{offers}:{}), ...(project.exportCopy || project.charts?.length || project.assets.length || project.slides.length || project.plans.length ? {project} : {}), metrics: [...metrics.values()], sources: [...sources.values()], ...(actions.size ? { actions: [...actions.values()] } : {}), ...(comparisons.length ? { comparisons } : {}) }),
  }
}
