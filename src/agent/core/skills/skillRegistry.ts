import { entityKinds } from '../../../types/agentKnowledge.js'
import { createAgentToolRegistry, defineAgentTool, type AgentToolSchema, type RegisteredAgentTool } from '../toolRegistry.js'

type InvokeTool = (name: string, args: string) => unknown

export const AGENT_SKILLS = {
  knowledge: 'skill_game_knowledge',
  explainBuild: 'skill_explain_build',
  checkBuild: 'skill_check_build',
  compareEquipment: 'skill_compare_equipment',
} as const

// A resolved candidate comparison is an internal operation of the equipment skill.
export const COMPARE_CANDIDATES_TOOL = 'compare_library_candidates'

const shortText = { type: 'string', minLength: 1, maxLength: 100 }
const validText = (value: unknown): value is string => typeof value === 'string' && value.length <= 100 && Boolean(value.trim())
const defenseMetrics = ['TotalEHP', 'Life', 'EnergyShield', 'Armour', 'Evasion', 'DeflectionRating', 'DeflectChance', 'DeflectEffect', 'BlockChance']

export function createAgentSkillRegistry({ toolSchemas, invokeTool, signal, knowledgeTopics }: {
  toolSchemas: readonly AgentToolSchema[]
  invokeTool: InvokeTool
  signal: AbortSignal
  knowledgeTopics: readonly string[]
}) {
  const available = new Map(toolSchemas.map(({ function: tool }) => [tool.name, tool]))
  const skills: RegisteredAgentTool[] = []

  function register<T>(
    definition: Pick<AgentToolSchema['function'], 'name' | 'parameters'>,
    requiredTools: readonly string[],
    parse: (input: Record<string, unknown>) => T | undefined,
    run: (input: T, call: (tool: string, args: Record<string, unknown>) => Promise<unknown>) => Promise<unknown>,
  ) {
    const optional=(name:string)=>definition.name===AGENT_SKILLS.explainBuild&&name==='lookup_game_knowledge'
    if (!requiredTools.every((name) => available.has(name)||optional(name))) return
    skills.push(defineAgentTool({ ...definition, description: '' }, parse, (input) => run(input, async (tool, args) => {
      signal.throwIfAborted()
      if (!requiredTools.includes(tool)) throw new Error(`Undeclared skill tool: ${tool}`)
      const result = await invokeTool(tool, JSON.stringify(args))
      signal.throwIfAborted()
      return result
    })))
  }

  const topicParam = { type: 'string', enum: knowledgeTopics }
  const validTopic = (topic: unknown): topic is string => typeof topic === 'string' && knowledgeTopics.includes(topic)

  const local = available.has('search_entities') && available.has('get_entity')
  const online = available.has('lookup_game_knowledge') && available.has('search_poe2db')
  type KnowledgeResult = {
    error?: string
    description?: string
    items?: {ref:string; title:string; english:string; entityId:string}[]
    results?: unknown[]
  }
  if (local || online) register({
    name: AGENT_SKILLS.knowledge,
    parameters: { type: 'object', properties: {
      query: shortText, topic: topicParam,
      ...(local ? { ref: shortText, kind: { enum: entityKinds } } : {}),
    }, additionalProperties: false },
  }, [...(local ? ['search_entities', 'get_entity'] : []), ...(online ? ['lookup_game_knowledge', 'search_poe2db'] : [])], (args) => {
    const { topic, query, ref, kind } = args
    if (Object.keys(args).some(key => !['topic','query','ref','kind'].includes(key))) return
    if (ref !== undefined || kind !== undefined) {
      if (!local || (kind !== undefined && !entityKinds.some(k => k === kind))) return
      if (ref !== undefined && (!validText(ref) || query !== undefined || topic !== undefined || kind !== undefined)) return
    }
    if ((topic !== undefined && !validTopic(topic)) || (query !== undefined && !validText(query)) || (!topic && !query && !ref)) return
    return { topic, query: query?.trim(), ref, kind }
  }, async ({ topic, query, ref, kind }, call) => {
    const term = query ?? topic?.replace(/_/g, ' ')
    let localError: string | undefined
    if (local) {
      if (ref) return call('get_entity', { ref })
      const found = await call('search_entities', { query: term, kind }) as KnowledgeResult
      if (found.error && found.error !== 'catalog_unavailable') return found
      localError = found.error
      if (found.items?.length) {
        const matches = found.items.filter(row => [row.title,row.english,row.entityId].some(v => v?.toLowerCase() === term?.toLowerCase()))
        if (matches.length !== 1) return { ...found, partial:true, hint:'Check candidate identities and use ref for details.' }
        const detail = await call('get_entity', { ref:matches[0].ref }) as KnowledgeResult
        if (detail.error) return { ...detail, candidates:matches }
        if (detail.items?.length) return detail
        return { ...found, partial:true, hint:'Detail unavailable. Only summaries verified.' }
      }
      if (!online) return found
    }
    const article = topic ? await call('lookup_game_knowledge', { topic }) as KnowledgeResult : undefined
    if (article?.description?.trim()) return { article }
    if (article?.error === 'tool_budget_exceeded') return article
    const catalog = await call('search_poe2db', { query:term }) as KnowledgeResult
    if (catalog.error) return { article, catalog, error:catalog.error }
    if (!catalog.results?.length && (localError || article?.error)) return {article,catalog,error:localError ?? article?.error}
    return { article, catalog }
  })

  register({
    name: AGENT_SKILLS.explainBuild,
    parameters: {
      type: 'object',
      properties: { focus: { type: 'string', enum: ['attack', 'defense', 'damage-structure'] }, topic: topicParam, skill: shortText, probe: shortText },
      required: ['focus'], additionalProperties: false,
    },
  }, ['get_build_summary', 'get_skill_breakdown', 'get_damage_structure', 'compare_affix_investment', 'lookup_game_knowledge'], (args) => {
    const { focus, topic, skill, probe } = args
    if (Object.keys(args).some((key) => !['focus', 'topic', 'skill', 'probe'].includes(key))) return undefined
    if (focus !== 'attack' && focus !== 'defense' && focus !== 'damage-structure') return undefined
    if (skill !== undefined && (focus !== 'attack' || !validText(skill))) return undefined
    if (probe !== undefined && (focus === 'damage-structure' || !validText(probe))) return undefined
    if (topic !== undefined && (focus === 'damage-structure' || !validTopic(topic))) return undefined
    return { focus, topic, skill: skill?.trim(), probe: probe?.trim() } as const
  }, async ({ focus, topic, skill, probe }, call) => {
    if (focus === 'damage-structure') return call('get_damage_structure', {})
    const summary = await call('get_build_summary', { metrics: focus === 'attack' ? ['FullDPS'] : defenseMetrics })
    const skills = focus === 'attack' ? await call('get_skill_breakdown', skill ? { query: skill } : {}) : undefined
    const investment = probe ? await call('compare_affix_investment', { dimension: focus, query: probe }) : undefined
    const mechanic = topic && available.has('lookup_game_knowledge') ? await call('lookup_game_knowledge', { topic }) : undefined
    return { summary, skills, investment, mechanic }
  })

  register({
    name: AGENT_SKILLS.checkBuild,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  }, ['inspect_build_health'], (args) => !Object.keys(args).length ? true : undefined,
  async (_input, call) => call('inspect_build_health', {}))

  const compare = available.get(COMPARE_CANDIDATES_TOOL)
  if (compare) register({ name: AGENT_SKILLS.compareEquipment, parameters: compare.parameters }, [COMPARE_CANDIDATES_TOOL], (args) => args,
    async (args, call) => call(COMPARE_CANDIDATES_TOOL, args))

  return createAgentToolRegistry(skills)
}
