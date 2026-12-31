import type { CharacterCalculation } from './core/tools/buildSummary'

export function trialClient(
  api: Pick<NonNullable<Window['pob2Desktop']>, 'calculatePobLua' | 'cancelAgentTrial'>,
  signal: AbortSignal,
): CharacterCalculation {
  return async (input) => {
    signal.throwIfAborted()
    const trialId = crypto.randomUUID()
    const job = api.calculatePobLua({ ...input, agentTrial: true, trialId })
    const cancel = () => api.cancelAgentTrial?.(trialId)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const result = await job
      signal.throwIfAborted()
      return result
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
}
