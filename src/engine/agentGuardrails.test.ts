import { createTrialQueue } from '../../electron/agent/trialQueue'
import { expect, it } from 'vitest'
import { createAgentWorkflowTools } from '../../electron/agent/agentWorkflowTools'
import { createAgentToolRegistry } from '../agent/core/toolRegistry'
import type { PriceCheckContextState } from '../types/market'
import { compareCatalog } from '../knowledge/changes'
import type { Entity } from '../knowledge/catalog'
it('drops cancelled waiting jobs immediately and drains in-flight native calls before continuing', async () => {
  const seen: string[] = []
  let release!: () => void
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  const block = new Promise<void>((resolve) => {
    release = resolve
  })
  const queue = createTrialQueue(
    async (q) => {
      seen.push(q.xml)
      if (q.xml === 'busy') {
        started()
        await block
      }
      return { success: false }
    },
    () => false,
  )
  const input = { xml: 'busy', characterOnly: false, configOverrides: {} }
  const controller = new AbortController()
  const busy = queue(input, controller.signal)
  await ready
  controller.abort()
  await expect(busy).rejects.toThrow()
  for (let i = 0; i < 15; i++) {
    const waiting = new AbortController()
    const queued = queue({ ...input, xml: 'cancelled' }, waiting.signal)
    waiting.abort()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
  }
  const last = queue({ ...input, xml: 'next' })
  await new Promise((resolve) => setTimeout(resolve, 35))
  expect(seen).toEqual(['busy'])
  release()
  await last
  expect(seen).toEqual(['busy', 'next'])
})

it('waits for foreground work before starting the next background trial', async () => {
  let busy = true
  const seen: string[] = []
  const queue = createTrialQueue(
    async (q) => {
      seen.push(q.xml)
      return { success: false }
    },
    () => busy,
  )
  const input = { xml: 'A', characterOnly: false, configOverrides: {} }
  const first = queue(input)
  const c = new AbortController()
  const late = queue({ ...input, xml: 'B' }, c.signal)
  c.abort()
  await expect(late).rejects.toThrow()
  await new Promise((resolve) => setTimeout(resolve, 35))
  expect(seen).toEqual([])
  busy = false
  await first
  expect(seen).toEqual(['A'])
})
it('rejects missing catalog categories, measures renames independently of source versions', () => {
  const row = { name: 'A', ref: { id: '1', kind: 'base', source: 'pob' } } as Entity
  expect(compareCatalog([row], [{ ...row, name: 'B', ref: { ...row.ref, version: '2' } }]).base.renamed).toBe(1)
  expect(() => compareCatalog([row], [])).toThrow(/下降/)
})
it('scopes market suggestions to the fetched league, budget, time and exact build', async () => {
  const state = {
    phase: 'results',
    realm: 'cn',
    search: { page: 1, total: 2 },
    searchedLeagueId: 'A',
    listingsFetchedAt: Date.now(),
    buildContext: { xml: 'TEST' },
    listings: [1, 6].map((amount) => ({
      seller: { status: 'online', accountName: 'PRIVATE' },
      price: { currency: 'divine', amount },
      item: { name: 'Ring' },
      candidateMetrics: { totalEhpDelta: 10 },
    })),
  } as unknown as PriceCheckContextState
  const registry = createAgentToolRegistry(
    createAgentWorkflowTools({
      workflow: { listEquipment: () => [], realm: () => 'cn', lastTrade: () => state },
      build: { name: 'T', xml: 'TEST', revision: 1, weaponSet: 1, configOverrides: {} },
      signal: new AbortController().signal,
      addAction: () => {},
      addComparison: () => {},
      publishStage: () => {},
    }),
  )
  const run = (league = 'A') =>
    registry.invoke('read_trade_results', JSON.stringify({ league, currency: 'divine', maxPrice: 3 }))
  expect(await run()).toMatchObject({ eligible: 1, assessed: 1 })
  expect(JSON.stringify(await run())).not.toContain('PRIVATE')
  expect(await run('B')).toHaveProperty('error', 'league_mismatch')
  state.buildContext!.xml = 'OTHER'
  expect(await run()).toMatchObject({ assessed: 0 })
  state.listingsFetchedAt = Date.now() - 400000
  expect(await run()).toHaveProperty('error', 'stale_trade_results')
})
