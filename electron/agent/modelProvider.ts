import type { AgentModelSettings } from '../../src/types/agent.js'
import { ModelProviderError, parseModelReply, type ModelProvider } from '../../src/agent/core/modelProtocol.js'
export * from '../../src/agent/core/modelProtocol.js'

export async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(chunks).toString('utf8')
      bytes += value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        throw new ModelProviderError('service-error')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
}

export function createOpenAiCompatibleProvider(settings: AgentModelSettings, apiKey?: string | null, fetchImpl = fetch): ModelProvider {
  return {
    historyScope: JSON.stringify([settings.baseUrl, settings.model]),
    async complete(request, signal) {
      let response: Response
      try {
        response = await fetchImpl(`${settings.baseUrl}/chat/completions`, {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify({ model: settings.model, messages: request.messages, tools: request.tools, tool_choice: request.tool_choice, stream: false }),
        })
      } catch {
        if (signal.aborted) throw signal.reason
        throw new ModelProviderError('network')
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        if (response.status === 401 || response.status === 403) throw new ModelProviderError('auth')
        if (response.status === 404) throw new ModelProviderError('endpoint-not-found')
        if (response.status === 429) throw new ModelProviderError('rate-limit')
        if (response.status === 400 || response.status === 422) throw new ModelProviderError('request-rejected')
        throw new ModelProviderError('service-error')
      }
      try {
        return parseModelReply(JSON.parse(await readBoundedText(response, 262_144)))
      } catch (error) {
        if (signal.aborted) throw signal.reason
        if (error instanceof ModelProviderError) throw error
        throw new ModelProviderError('service-error')
      }
    },
  }
}
