import type { AgentContext } from '../../src/types/agent.js'
import { createPoe2dbKnowledge, type KnowledgeTopic } from '../../src/agent/core/poe2dbKnowledge.js'
import { readBoundedText } from './modelProvider.js'

export { extractMechanicDescription, KNOWLEDGE_TOPICS, type KnowledgeTopic } from '../../src/agent/core/poe2dbKnowledge.js'

const clients = new WeakMap<typeof fetch, ReturnType<typeof createPoe2dbKnowledge>>()
function knowledge(fetchImpl: typeof fetch) {
  const cached = clients.get(fetchImpl)
  if (cached) return cached
  const client = createPoe2dbKnowledge(async (url, limit, signal) => {
    const response = await fetchImpl(url, { signal, redirect: 'error' })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new Error('PoE2DB request failed')
    }
    return readBoundedText(response, limit)
  })
  clients.set(fetchImpl, client)
  return client
}

export function lookupPoe2dbMechanic(topic: KnowledgeTopic, language: AgentContext['language'], signal: AbortSignal, fetchImpl = fetch) {
  return knowledge(fetchImpl).lookup(topic, language, signal)
}

export function searchPoe2db(query: string, language: AgentContext['language'], signal: AbortSignal, fetchImpl = fetch) {
  return knowledge(fetchImpl).search(query, language, signal)
}
