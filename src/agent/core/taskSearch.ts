// Candidate work stays local. Callers own permissions and immutable input snapshots.
export type Check = 'pass' | 'unknown' | 'fail'
export type Review<T> = { value: T; checks: Check[]; utility: number; issues: string[] }

export async function searchPlans<P, T>(
  plans: readonly P[],
  key: (plan: P) => string,
  verify: (plan: P) => Promise<Review<T>>,
  limit: number,
  signal: AbortSignal,
) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error('无效试算预算')
  const seen = new Set<string>()
  const attempts: { plan: P; review: Review<T>; status: Check }[] = []
  let stop: 'exhausted' | 'limit' = 'exhausted'
  signal.throwIfAborted()
  for (const plan of plans) {
    const id = key(plan)
    if (seen.has(id)) continue
    if (attempts.length >= limit) {
      stop = 'limit'
      break
    }
    seen.add(id)
    signal.throwIfAborted()
    const review = await verify(plan)
    signal.throwIfAborted()
    const status = review.checks.includes('fail')
      ? 'fail'
      : !review.checks.length || !review.checks.every((c) => c === 'pass')
        ? 'unknown'
        : 'pass'
    attempts.push({ plan, review, status })
  }
  const rank = { pass: 2, unknown: 1, fail: 0 }
  const best = attempts
    .slice()
    .sort((a, b) => rank[b.status] - rank[a.status] || b.review.utility - a.review.utility)[0]
  return { best, attempts, stop }
}

type Listing = { id: string; amount: number }
// Keep the cheapest branch as well as promising alternatives. A listing can fill one slot only.
export function baskets<T extends Listing>(
  slots: readonly T[][],
  budget: number,
  score: (item: T) => number,
) {
  type Basket = { items: T[]; cost: number; score: number }
  let pool: Basket[] = [{ items: [], cost: 0, score: 0 }]
  let pruned = false
  const byPrice = (a: Basket, b: Basket) => a.cost - b.cost || b.score - a.score
  const byScore = (a: Basket, b: Basket) => b.score - a.score || byPrice(a, b)
  for (const slot of slots) {
    const options = [...new Map(slot.map((x) => [x.id, x])).values()]
    const next = pool.flatMap((p) =>
      options.flatMap((x) => {
        const cost = Math.round((p.cost + x.amount) * 1e6) / 1e6
        if (!x.id || !(x.amount > 0) || !(cost <= budget) || p.items.some((y) => y.id === x.id)) return []
        return [{ items: [...p.items, x], cost, score: p.score + score(x) }]
      }),
    )
    if (next.length > 48) {
      pruned = true
      pool = [...new Set([...next.sort(byPrice).slice(0, 24), ...next.sort(byScore).slice(0, 24)])]
    } else pool = next
    if (!pool.length) break
  }
  const cheap = pool.sort(byPrice)[0]
  const ranked = pool.sort(byScore)
  return { plans: cheap && slots.length ? [...new Set([ranked[0], cheap, ...ranked])] : [], pruned }
}
