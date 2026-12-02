import type { AgentConnectionResult } from '../../types/agent.js'
import { ModelProviderError, type ModelProvider } from './modelProtocol.js'

export async function probeAgentModel(provider: ModelProvider, signal: AbortSignal): Promise<AgentConnectionResult> {
  try {
    const reply = await provider.complete({
      messages: [{ role: 'user', content: 'Use the connection_check tool now to verify the connection. Do not answer in text.' }],
      tools: [{ type: 'function', function: { name: 'connection_check', description: 'Confirm tool calling is available.', parameters: { type: 'object', properties: {}, additionalProperties: false } } }],
    }, signal)
    if (reply.tool_calls?.some((call) => call.function.name === 'connection_check' && /^\{\s*\}$/.test(call.function.arguments.trim()))) return 'ok'
    return reply.tool_calls?.length ? 'tool-calling' : 'text-only'
  } catch (error) {
    if (signal.aborted) return 'timeout'
    return error instanceof ModelProviderError ? error.reason : 'network'
  }
}
