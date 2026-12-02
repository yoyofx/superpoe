import type { AgentModelFailure } from '../../types/agent.js'

export interface ModelToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface ModelReply {
  role: 'assistant'
  content: string | null
  reasoning_content?: string
  tool_calls?: ModelToolCall[]
}

export type ModelMessage =
  | { role: 'system' | 'user'; content: string }
  | ModelReply
  | { role: 'tool'; content: string; tool_call_id: string }

export interface ModelTool {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export interface ModelRequest {
  messages: ModelMessage[]
  tools?: ModelTool[]
  tool_choice?: 'auto' | { type: 'function'; function: { name: string } }
}

export interface ModelProvider {
  historyScope?: string
  complete(request: ModelRequest, signal: AbortSignal, publishText?: (text: string) => void): Promise<ModelReply>
}

export class ModelProviderError extends Error {
  constructor(readonly reason: AgentModelFailure) {
    super(reason)
  }
}

export function parseModelReply(value: unknown): ModelReply {
  const message = (value as { choices?: { message?: Partial<ModelReply> }[] } | null)?.choices?.[0]?.message
  if (!message) throw new ModelProviderError('service-error')
  const content = typeof message.content === 'string' ? message.content.trim() : null
  const reasoning = typeof message.reasoning_content === 'string' ? message.reasoning_content : undefined
  const calls = message.tool_calls
  if (calls !== undefined && calls !== null) {
    if (!Array.isArray(calls) || calls.length > 6) throw new ModelProviderError('tool-calling')
    const ids = new Set<string>()
    const tool_calls = calls.map((call) => {
      if (call?.type !== 'function' || typeof call.id !== 'string' || !call.id || call.id.length > 128 || ids.has(call.id)
        || typeof call.function?.name !== 'string' || !call.function.name || call.function.name.length > 64
        || typeof call.function.arguments !== 'string' || call.function.arguments.length > 4096) {
        throw new ModelProviderError('tool-calling')
      }
      ids.add(call.id)
      return { id: call.id, type: 'function' as const, function: { name: call.function.name, arguments: call.function.arguments } }
    })
    if (tool_calls.length) return { role: 'assistant', content, tool_calls, reasoning_content: reasoning }
  }
  if (!content) throw new ModelProviderError('service-error')
  return { role: 'assistant', content, reasoning_content: reasoning }
}
