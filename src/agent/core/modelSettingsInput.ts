import type { AgentModelInputError, AgentModelUpdate } from '../../types/agent.js'

export function normalizeAgentModelInput(input: unknown, allowEmpty = false): AgentModelUpdate | AgentModelInputError {
  if (!input || typeof input !== 'object') return 'missing-address'
  const { baseUrl, model, apiKey } = input as Partial<AgentModelUpdate>
  if (typeof baseUrl !== 'string' || baseUrl.length > 2048) return 'invalid-address'
  const address = baseUrl.trim()
  const modelId = typeof model === 'string' ? model.trim() : ''
  if (allowEmpty && !address && !modelId && apiKey == null) return { baseUrl: '', model: '' }
  if (!address) return 'missing-address'

  let url: URL
  try { url = new URL(address) } catch { return 'invalid-address' }
  const supportedProtocol = url.protocol === 'http:' || url.protocol === 'https:'
  if (!supportedProtocol || url.username || url.password || url.search || url.hash || /\s/.test(address)) return 'invalid-address'
  if (!modelId) return 'missing-model'
  if (modelId.length > 256 || /[\r\n]/.test(modelId)) return 'invalid-model'

  if (apiKey != null && (typeof apiKey !== 'string' || apiKey.length > 2048 || /[^!-~]/.test(apiKey.trim()) || !apiKey.trim())) return 'invalid-key'
  return {
    baseUrl: url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, ''),
    model: modelId,
    apiKey: apiKey?.trim() ?? apiKey,
  }
}
