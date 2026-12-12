import { runAgentLoop as runSharedAgentLoop } from '../../src/agent/core/agentLoop.js'
import { loadBuiltinSkillGuide } from './agentSkillGuide.js'
import { KNOWLEDGE_TOPICS, lookupPoe2dbMechanic, searchPoe2db } from './poe2dbKnowledge.js'

type LoopOptions = Omit<Parameters<typeof runSharedAgentLoop>[0], 'guide' | 'knowledge'>

export function runAgentLoop({ lookup = lookupPoe2dbMechanic, search = searchPoe2db, ...options }: LoopOptions & {
  lookup?: typeof lookupPoe2dbMechanic
  search?: typeof searchPoe2db
}) {
  return runSharedAgentLoop({
    ...options,
    guide: loadBuiltinSkillGuide(),
    knowledge: { topics: KNOWLEDGE_TOPICS, lookup: (topic, language, signal) => lookup(topic as (typeof KNOWLEDGE_TOPICS)[number], language, signal), search },
  })
}
