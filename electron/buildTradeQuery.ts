import type { PobLuaService } from './pobLuaService.js'

type Request = Parameters<PobLuaService['generateTradeQuery']>[0]
type Generator = Pick<PobLuaService, 'generateTradeQuery'>
type Result = { query?: unknown; resolved?: number }
export type TradeWeights = { id: string; value: { weight: number } }[]
export type DamageSearch = Pick<Request, 'xml' | 'configOverrides' | 'slotName' | 'skillGroupId'>

// Shared by Find Better and callers that need only the marginal weights.
export async function generateBuildQuery(engine: Generator, input: Request) {
  const reply = await engine.generateTradeQuery(input) as Result & {
    success?: boolean; data?: Result; error?: string
  }
  const result = reply?.data ?? reply
  if (reply?.success === false || !result?.query)
    throw new Error(reply?.error || 'Unable to calculate build-aware trade weights')
  return { query: result.query, ...(typeof result.resolved === 'number' ? { resolved: result.resolved } : {}) }
}

export async function damageSearchWeights(engine: Generator, input: DamageSearch): Promise<TradeWeights> {
  const stat = input.skillGroupId ? 'TotalDPS' : 'FullDPS'
  const { query } = await generateBuildQuery(engine, {
    ...input,
    options: {
      sortBy: 'weight', statWeights: [{ stat, label: stat, weightMult: 1 }],
      includeCorrupted: true, includeMirrored: true, runeBehavior: 'keep', anointBehavior: 'keep',
    },
  })
  // Never inherit PoB's price threshold, rarity, implicit filters or slot category.
  const first = (query as { query?: { stats?: { type?: string; filters?: TradeWeights }[] } }).query?.stats?.[0]
  if (first?.type !== 'weight' || !Array.isArray(first.filters)) throw new Error('Missing weighted group')
  const result: TradeWeights = []
  const ids = new Set<string>()
  for (const entry of first.filters) {
    const weight = entry?.value?.weight
    if (!Number.isFinite(weight) || weight === 0 || typeof entry.id !== 'string' ||
        !/^[a-z]+\.stat_\d+$/.test(entry.id) || ids.has(entry.id)) continue
    ids.add(entry.id)
    result.push({ id: entry.id, value: { weight } })
  }
  if (!result.some(f => f.value.weight > 0)) throw new Error('No positive damage weights')
  return result
}
