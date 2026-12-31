import type { ModelMessage, ModelProvider, ModelTool, ModelToolCall } from './modelProvider.js'

export type ToolReply<T> = { content: string } | { handoff: T }
export interface TurnContext<T> {
  provider: ModelProvider
  all?: ModelTool[]
  messages: ModelMessage[]
  signal: AbortSignal
  requests: number
  state: () => { system: string; offered: ModelTool[]; toolBudget: number }
  dispatch: (call: ModelToolCall, offered: ModelTool[]) => Promise<ToolReply<T>>
  onRequest: () => void
}

type Completion<T> =
  | { stop: 'answer'; text: string }
  | { stop: 'handoff'; result: T }
  | { stop: 'budget' | 'invalid_response' }

// One assistant turn owns one snapshot of the available tools. Serial dispatch
// preserves dependencies between references, revisions and other mutable tools.
export async function runTurns<T>(ctx: TurnContext<T>): Promise<Completion<T>> {
  const { messages, provider, requests, signal } = ctx
  for (let index = 0; index < requests; index++) {
    signal.throwIfAborted()
    ctx.onRequest()
    const { system, offered, toolBudget } = ctx.state()
    const allowTools = index + 1 < requests && toolBudget > 0
    const reply = await provider.complete({
      messages: [{ role: 'system', content: system }, ...messages],
      tools: allowTools ? offered : undefined,
    }, signal)
    signal.throwIfAborted()
    if (!reply.tool_calls?.length) {
      const text = reply.content?.trim()
      return text ? { stop: 'answer', text } : { stop: 'invalid_response' }
    }
    if (!allowTools) return { stop: 'budget' }
    messages.push(reply)
    for (const call of reply.tool_calls) {
      signal.throwIfAborted()
      const response = await ctx.dispatch(call, offered)
      signal.throwIfAborted()
      if ('handoff' in response) return { stop: 'handoff', result: response.handoff }
      messages.push({ role: 'tool', tool_call_id: call.id, content: response.content })
    }
  }
  return { stop: 'budget' }
}
