import type { AgentEquipmentResult } from '../../../types/agent.js'

export async function compareEquipmentCandidates<T>(
  candidates: readonly T[],
  slotName: string,
  signal: AbortSignal,
  tryOn: (candidate: T, slotName: string) => Promise<AgentEquipmentResult>,
): Promise<AgentEquipmentResult[] | undefined> {
  if (!slotName.trim() || candidates.length < 2 || candidates.length > 3) return undefined
  const results: AgentEquipmentResult[] = []
  for (const candidate of candidates) {
    signal.throwIfAborted()
    try {
      const result = await tryOn(candidate, slotName)
      signal.throwIfAborted()
      if (result.status === 'equipment') {
        const slots = result.evidence.slots.filter(({ id }) => id === slotName)
        results.push(slots.length ? { ...result, evidence: { ...result.evidence, slots } } : { status: 'equipment-error', reason: 'no-valid-slot' })
      } else {
        results.push(result)
      }
    } catch {
      signal.throwIfAborted()
      results.push({ status: 'equipment-error', reason: 'calculation-failed' })
    }
  }
  return results
}
