export const WEIGHTED_SEARCH_PAGE_SIZE = 10
const MAX_ATTEMPTS = 5
const RESULT_CAP = 10_000

export interface TradeSearchListingReference {
  listingId: string
  queryId: string
}

interface SearchBatch<Response> {
  response: Response
  queryId: string
  ids: string[]
  total: number
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function firstGroup(query: unknown) {
  const stats = record(record(query).query).stats
  return record(Array.isArray(stats) ? stats[0] : undefined)
}

function weightedMin(query: unknown): number | undefined {
  const group = firstGroup(query)
  const min = record(group.value).min
  return group.type === 'weight' && typeof min === 'number' && Number.isFinite(min) ? min : undefined
}

export function isWeightedQuery(query: unknown): boolean {
  return weightedMin(query) !== undefined
}

function withWeightedMin(query: unknown, min: number) {
  const next = structuredClone(query)
  const group = firstGroup(next)
  group.value = { ...record(group.value), min }
  return next
}

function listedWeight(value: unknown): number | undefined {
  const item = record(record(value).item)
  for (const candidate of [item.weight, item.pseudoMods, item.pseudo_mods]) {
    const values = Array.isArray(candidate) ? candidate : [candidate]
    for (const entry of values) {
      const raw = record(entry).text || record(entry).description
      const text = typeof entry === 'string' ? entry : typeof raw === 'string' ? raw.replace(/<<[^>]+>>/g, '').trim() : ''
      const match = text.match(/(?:^|\b)Sum:\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/i)
      if (match) {
        const weight = Number(match[1])
        if (Number.isFinite(weight)) return weight
      }
    }
  }
  return undefined
}

function references(batch: SearchBatch<unknown>, limit: number): TradeSearchListingReference[] {
  return batch.queryId ? batch.ids.slice(0, limit).map(listingId => ({ listingId, queryId: batch.queryId })) : []
}

/** PoB2's bounded SearchWithQueryWeightAdjusted, shared by both marketplace sessions. */
export async function searchWeightedTrade<Response>(
  initialQuery: unknown,
  limit: number,
  search: (query: unknown) => Promise<SearchBatch<Response>>,
  fetchWeights?: (queryId: string, ids: string[]) => Promise<unknown[]>,
) {
  let query = structuredClone(initialQuery)
  let previous: SearchBatch<Response> | undefined
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const batch = await search(query)
    const { response, ids, queryId, total } = batch
    const min = weightedMin(query)
    const current = references(batch, limit)
    if (min === undefined) return { query, response, listingReferences: current }

    const finish = () => {
      if (!previous || total >= limit) return { query, response, listingReferences: current }
      const seen = new Set<string>()
      const listingReferences = [...current, ...references(previous, limit)].filter(({ listingId }) => {
        if (seen.has(listingId) || seen.size >= limit) return false
        seen.add(listingId)
        return true
      })
      return { query, response, listingReferences }
    }

    if ((ids.length > 0 && total > limit && total < RESULT_CAP) || attempt === MAX_ATTEMPTS) return finish()
    if (total < limit || ids.length === 0) {
      query = withWeightedMin(query, min / 2)
      continue
    }

    // Bisect between the bound and the first ranked listing with a usable score.
    if (!queryId || !fetchWeights) return finish()
    const rows = await fetchWeights(queryId, ids.slice(0, WEIGHTED_SEARCH_PAGE_SIZE))
    const highest = rows.map(listedWeight).find(weight => weight !== undefined)
    if (highest === undefined) return finish()
    previous = batch
    query = withWeightedMin(query, (highest + min) / 2)
  }
  throw new Error('Weighted search attempt limit exceeded')
}
