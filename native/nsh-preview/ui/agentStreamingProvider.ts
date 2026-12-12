import { host } from 'nsh'
import { ModelProviderError, parseModelReply, type ModelProvider, type ModelToolCall } from '@/agent/core/modelProtocol'
import type { AgentModelFailure, AgentModelUpdate } from '@/types/agent'

type Delta = {
  content?: string | null
  reasoning_content?: string | null
  tool_calls?: Array<{ index: number; id?: string; type?: string; function?: Partial<ModelToolCall['function']> }>
}
type Frame = { choices: Array<{ index: number; delta?: Delta; finish_reason?: string | null }> }
type StreamResult = { frames: Frame[]; error?: never } | { frames?: never; error: AgentModelFailure | 'cancelled' }
let nextRequestId = 0

function assembleReply() {
  let content = ''
  let reasoning = ''
  let finish: string | null = null
  const calls = new Map<number, ModelToolCall>()
  return {
    append(frame: Frame) {
      const choice = frame.choices.find(({ index }) => index === 0)
      if (!choice) return content
      if (finish) throw new ModelProviderError('service-error')
      const delta = choice.delta
      if (typeof delta?.content === 'string') content += delta.content
      if (typeof delta?.reasoning_content === 'string') reasoning += delta.reasoning_content
      if (delta?.tool_calls !== undefined && !Array.isArray(delta.tool_calls)) throw new ModelProviderError('tool-calling')
      for (const fragment of delta?.tool_calls ?? []) {
        if (!Number.isInteger(fragment?.index) || fragment.index < 0 || fragment.index > 5 || (fragment.type && fragment.type !== 'function')) {
          throw new ModelProviderError('tool-calling')
        }
        const call = calls.get(fragment.index) ?? { id: '', type: 'function', function: { name: '', arguments: '' } }
        if (typeof fragment.id === 'string') call.id += fragment.id
        if (typeof fragment.function?.name === 'string') call.function.name += fragment.function.name
        if (typeof fragment.function?.arguments === 'string') call.function.arguments += fragment.function.arguments
        calls.set(fragment.index, call)
      }
      if (typeof choice.finish_reason === 'string') finish = choice.finish_reason
      return content
    },
    complete() {
      if (finish !== 'stop' && finish !== 'tool_calls') throw new ModelProviderError('service-error')
      if ((finish === 'tool_calls') !== (calls.size > 0)) throw new ModelProviderError('tool-calling')
      const tool_calls = [...calls.entries()].sort(([x], [y]) => x - y).map(([, call]) => call)
      return parseModelReply({ choices: [{ message: { content, reasoning_content: reasoning || undefined, tool_calls } }] })
    },
  }
}

export function createStreamingProvider(connection: AgentModelUpdate & { useSavedKey?: boolean }): ModelProvider {
  const requestSettings = { ...connection }
  return {
    async complete(request, signal, publishText) {
      signal.throwIfAborted()
      const id = ++nextRequestId
      const progress = assembleReply()
      let progressError = false
      const off = host.on('agent.model.frame', (value) => {
        const event = value as { id: number; frame: Frame }
        if (event.id !== id || signal.aborted || progressError) return
        try { publishText?.(progress.append(event.frame).slice(0, 2400)) }
        catch { progressError = true }
      })
      const cancel = () => { void host.call('agent.model.cancel', { id }).catch(() => {}) }
      signal.addEventListener('abort', cancel, { once: true })
      try {
        const result = await host.call('agent.model.stream', { id, ...requestSettings, request }, { timeout: 0 }) as StreamResult
        signal.throwIfAborted()
        if (result.error) throw new ModelProviderError(result.error === 'cancelled' ? 'service-error' : result.error)
        const reply = assembleReply()
        for (const frame of result.frames) reply.append(frame)
        return reply.complete()
      } finally {
        signal.removeEventListener('abort', cancel)
        off()
      }
    },
  }
}
