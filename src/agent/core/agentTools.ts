import { createReadTradeResultsTool } from './tradeResults.js'
import { ATTACK_METRICS, BUILD_METRICS, calculateBuildStats, type BuildMetric, type CharacterCalculation } from './tools/buildSummary.js'
import { createAgentToolRegistry, defineAgentTool } from './toolRegistry.js'
import { getPowerStatValue } from '../../engine/calculationMetrics.js'
import type { AgentAction, AgentBuildSnapshot, AgentContext, AgentEquipmentComparison, AgentKnowledgeEvidence, AgentMetricEvidence } from '../../types/agent.js'
import { createAgentBuildTools } from './agentBuildTools.js'
import { createAgentWorkflowTools, type AgentWorkflowDependencies } from './agentWorkflowTools.js'

export interface AgentKnowledge {
  topics: readonly string[]
  lookup(topic: string, language: AgentContext['language'], signal: AbortSignal): Promise<(AgentKnowledgeEvidence & { description: string }) | undefined>
  search(query: string, language: AgentContext['language'], signal: AbortSignal): Promise<Array<AgentKnowledgeEvidence & { description: string }>>
}

export function createAgentTools({ build, language, calculate, version, signal, publishStage, knowledge, workflow, readTradeResults }: {
  build?: AgentBuildSnapshot
  language: AgentContext['language']
  calculate: CharacterCalculation
  version?: string
  signal: AbortSignal
  publishStage: (stage: 'pob' | 'knowledge') => void
  knowledge?: AgentKnowledge
  workflow?: AgentWorkflowDependencies
  readTradeResults?: () => object | undefined
}) {
  const metrics = new Map<string, AgentMetricEvidence>()
  const sources = new Map<string, AgentKnowledgeEvidence>()
  const calculations = new Map<boolean, ReturnType<typeof calculateBuildStats>>()
  const knowledgeCache = new Map<string, Awaited<ReturnType<AgentKnowledge['lookup']>>>()
  const searches = new Map<string, Awaited<ReturnType<AgentKnowledge['search']>>>()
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

  const knowledgeTool = knowledge && defineAgentTool({
    name: 'lookup_game_knowledge',
    description: 'Read a PoE2DB keyword article. Deflect means 偏斜 / 偏转, Evasion means 闪避, Armour means 护甲, Block means 格挡, Energy_Shield means 能量护盾, Shock means 感电, Chill means 冰缓, Ignite means 点燃 and Stun means 晕眩.',
    parameters: { type: 'object', properties: { topic: { type: 'string', enum: knowledge.topics } }, required: ['topic'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 1 && knowledge.topics.includes(args.topic as string) ? args.topic as string : undefined,
  async (topic) => {
    if (!knowledgeCache.has(topic)) {
      publishStage('knowledge')
      try { knowledgeCache.set(topic, await knowledge.lookup(topic, language, signal)) }
      catch { knowledgeCache.set(topic, undefined) }
    }
    signal.throwIfAborted()
    const article = knowledgeCache.get(topic)
    if (!article) return { error: 'source_unavailable' }
    sources.set(article.url, { title: article.title, url: article.url })
    return article
  })

  const searchTool = knowledge && defineAgentTool({
    name: 'search_poe2db',
    description: 'Search the PoE2DB catalog for a named skill, support gem, item, passive, modifier or keyword. Pass a short name, not the whole question. An entry with an empty description is a source link only.',
    parameters: { type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 100 } }, required: ['query'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 1 && typeof args.query === 'string' && args.query.trim() && args.query.length <= 100 ? args.query.trim() : undefined,
  async (query) => {
    if (!searches.has(query)) {
      publishStage('knowledge')
      searches.set(query, await knowledge.search(query, language, signal))
    }
    const results = searches.get(query) ?? []
    for (const article of results) sources.set(article.url, { title: article.title, url: article.url })
    return { results }
  })

  const buildTool = build && defineAgentTool({
    name: 'get_build_summary',
    description: 'Read requested metrics for the current PoB2 snapshot. TotalEHP is effective hit pool. MaximumHitTaken is single-hit survivability. Resist, Chance, Effect and DamageReduction are percentages. FullDPS only includes skills marked Include in Full DPS. Null means missing.',
    parameters: {
      type: 'object', properties: { metrics: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string', enum: BUILD_METRICS } } },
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
      const characterOnly = !ATTACK_METRICS.some((attack) => attack === metric)
      const value = getPowerStatValue(await baseline(characterOnly), metric)
      values[metric] = value
      if (value !== null) metrics.set(metric, { metric, value, source: 'PoB2', version })
    }
    return { values, source: 'PoB2', version, weaponSet: build.weaponSet }
  })

  const buildTools = build && buildTool ? [buildTool, ...createAgentBuildTools({ build, language, calculate, batch: workflow?.attributeProbeBatch, loadNodes: workflow?.loadNodes, baseline, signal, addAction, publishStage: () => publishStage('pob'), localizeSkill: workflow?.localizeSkill })] : []
  const workflowTools = createAgentWorkflowTools({ build, workflow, addAction, addComparison: (comparison) => comparisons.push(comparison), signal, publishStage: () => publishStage('pob') })
  return {
    ...createAgentToolRegistry([...buildTools, ...(knowledgeTool && searchTool ? [knowledgeTool, searchTool] : []), ...workflowTools, ...(readTradeResults ? [createReadTradeResultsTool(readTradeResults)] : [])]),
    evidence: () => ({ metrics: [...metrics.values()], sources: [...sources.values()], ...(actions.size ? { actions: [...actions.values()] } : {}), ...(comparisons.length ? { comparisons } : {}) }),
  }
}
