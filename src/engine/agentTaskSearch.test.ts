import { describe, expect, it } from 'vitest'
import { baskets, searchPlans, type Check } from '../agent/core/taskSearch'

const signal = new AbortController().signal
const review = (checks: Check[], utility = 1) => ({ checks, utility, value: utility, issues: [] })
const item = (id: string, amount: number) => ({ id, amount })

describe('agent task search', () => {
  it('reserves a shared item for the only slot that can use it', () => {
    const shared = item('a', 2)
    const { plans } = baskets([[shared, item('b', 3)], [shared]], 5, () => 0)
    expect(plans.map((p) => p.items.map((o) => o.id))).toEqual([['b', 'a']])
  })
  it('rejects overspend, empty searches and missing slots', () => {
    expect(baskets([[item('a', 2)], [item('b', 3)]], 4, () => 1).plans).toHaveLength(0)
    expect(baskets([], 10, () => 1).plans).toHaveLength(0)
    expect(baskets([[item('a', 1)], []], 10, () => 1).plans).toHaveLength(0)
  })
  it('keeps both cheapest and highest scoring alternatives after pruning', () => {
    const slots = ['a', 'b', 'c'].map((k) => Array.from({ length: 10 }, (_, n) => item(k + n, n + 1)))
    const { plans, pruned } = baskets(slots, 30, (x) => x.amount)
    expect(pruned).toBe(true)
    expect(plans.length).toBeLessThanOrEqual(48)
    expect(plans.slice(0, 2).map((x) => x.cost)).toEqual([30, 3])
  })
  it('valid evidence beats a larger metric, duplicates never consume a trial', async () => {
    const r = await searchPlans(
      [7, 7, 6, 1, 8],
      String,
      async (x) => review([x === 7 ? 'fail' : x === 6 ? 'unknown' : 'pass'], x),
      3,
      signal,
    )
    expect(r.best?.plan).toBe(1)
    expect(r.attempts).toHaveLength(3)
    expect(r.stop).toBe('limit')
  })
  it('does not turn absence of checks into success', async () => {
    const r = await searchPlans([1], String, async () => review([]), 1, signal)
    expect(r.best?.status).toBe('unknown')
    expect(r.stop).toBe('exhausted')
  })
  it('ignores late evidence after cancellation', async () => {
    const controller = new AbortController()
    await expect(
      searchPlans(
        [1],
        String,
        async () => {
          controller.abort()
          return review(['pass'])
        },
        1,
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})
