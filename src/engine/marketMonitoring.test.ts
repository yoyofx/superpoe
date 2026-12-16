import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { EquipmentLibraryRepository } from '../../electron/equipmentLibraryRepository'
import { MarketMonitoringCoordinator } from '../../electron/marketMonitoring'
import type { MarketMonitoringSnapshot, MarketOpportunity } from '@/types/market'
import type { MarketViewManager } from '../../electron/marketView'

const temporaryDirectories: string[] = []

function setup() {
  const directory = mkdtempSync(path.join(tmpdir(), 'superpoe-monitor-test-'))
  temporaryDirectories.push(directory)
  const library = new EquipmentLibraryRepository(path.join(directory, 'library.json'))
  const search = library.saveSearch({
    realm: 'global', leagueId: 'Test', searchCode: 'query-1', captureSource: 'code-only',
    canonicalUrl: 'https://www.pathofexile.com/trade2/search/poe2/Test/query-1', name: 'Life amulet',
  })
  const syncCalls: unknown[][] = []
  const manager = {
    ensureMonitoringView: vi.fn(),
    sendMonitorSync: vi.fn((_realm: string, configs: unknown[]) => syncCalls.push(configs)),
    fetchListings: vi.fn(async (_realm: string, listingIds: string[]) => ({
      result: listingIds.map((id) => ({
        id,
        item: { name: 'Doom Beads', baseType: 'Gold Amulet', rarity: 'Rare', explicitMods: ['+100 to maximum Life'] },
        listing: { price: { amount: 5, currency: 'exalted' } },
      })),
    })),
    fetchLiveResult: vi.fn(async () => ({
      result: [{ id: 'live-listing', item: { name: 'Live Beads', baseType: 'Azure Amulet', rarity: 'Rare' }, listing: { price: { amount: 2, currency: 'exalted' } } }],
    })),
    fetchListing: vi.fn(async () => ({ result: [] })),
    visitHideout: vi.fn(async () => ({ ok: true })),
  } as unknown as MarketViewManager
  const snapshots: MarketMonitoringSnapshot[] = []
  const actionable: MarketOpportunity[][] = []
  const coordinator = new MarketMonitoringCoordinator(manager, path.join(directory, 'opportunities.json'), {
    changed: (snapshot) => snapshots.push(snapshot),
    actionable: (opportunities) => actionable.push(opportunities),
  })
  return { library, search, manager, syncCalls, coordinator, snapshots, actionable, directory }
}

afterEach(() => {
  vi.useRealTimers()
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('MarketMonitoringCoordinator', () => {
  it('arms validated targets and suppresses duplicate live listing IDs', async () => {
    vi.useFakeTimers()
    const { coordinator, search, manager, actionable } = setup()
    coordinator.start()
    const target = coordinator.monitorSearch(search)
    coordinator.setTarget(target.id, 'armed', 'high')
    expect(manager.sendMonitorSync).toHaveBeenLastCalledWith('global', [{
      searchId: target.id, realm: 'global', liveUrl: 'wss://www.pathofexile.com/api/trade2/live/poe2/Test/query-1',
    }])
    coordinator.handleLiveResult('global', { searchId: target.id, listingIds: ['listing-1', 'listing-1'] })
    coordinator.handleLiveResult('global', { searchId: target.id, listingIds: ['listing-1'] })
    await vi.advanceTimersByTimeAsync(300)

    expect(manager.fetchListings).toHaveBeenCalledTimes(1)
    expect(actionable).toHaveLength(1)
    expect(coordinator.snapshot().opportunities).toEqual([
      expect.objectContaining({ listingId: 'listing-1', status: 'actionable', batchId: expect.any(String), item: expect.objectContaining({ price: '5 exalted', modifiers: [expect.objectContaining({ original: expect.objectContaining({ displayText: '+100 to maximum Life' }) })] }) }),
    ])
    expect(coordinator.snapshot().batches).toEqual([expect.objectContaining({ targetId: target.id, opportunityIds: [expect.any(String)] })])
    coordinator.dispose()
  })

  it('stops connections when globally paused and restores persisted history', async () => {
    vi.useFakeTimers()
    const { coordinator, search, syncCalls, directory, manager } = setup()
    coordinator.start()
    const target = coordinator.monitorSearch(search)
    coordinator.handleLiveResult('global', { searchId: target.id, listingIds: ['listing-2'] })
    await vi.advanceTimersByTimeAsync(300)
    coordinator.setGlobalPaused(true)
    expect(syncCalls.some((configs) => configs.length === 0)).toBe(true)
    coordinator.dispose()

    const restored = new MarketMonitoringCoordinator(manager, path.join(directory, 'opportunities.json'), {
      changed: () => {}, actionable: () => {},
    })
    expect(restored.snapshot().opportunities).toEqual([expect.objectContaining({ listingId: 'listing-2', status: 'actionable' })])
    expect(restored.snapshot().purchaseTargets).toEqual([target])
    restored.dispose()
  })

  it('redeems signed CN live result tokens before creating opportunities', async () => {
    vi.useFakeTimers()
    const { coordinator, search, manager } = setup()
    coordinator.start()
    const target = coordinator.monitorSearch(search)
    coordinator.handleLiveResult('global', { searchId: target.id, listingIds: [], resultTokens: ['header.payload.signature'] })
    await vi.advanceTimersByTimeAsync(300)

    expect(manager.fetchLiveResult).toHaveBeenCalledTimes(1)
    expect(coordinator.snapshot().opportunities).toEqual([
      expect.objectContaining({ listingId: 'live-listing', status: 'actionable', item: expect.objectContaining({ name: 'Live Beads' }) }),
    ])
    coordinator.dispose()
  })

  it('round-robins actionable opportunities across targets and skips duplicate target matches together', async () => {
    vi.useFakeTimers()
    const { coordinator, search, actionable } = setup()
    coordinator.start()
    const first = coordinator.monitorSearch(search)
    const second = coordinator.monitorSearch({
      ...search, searchCode: 'query-2', canonicalUrl: 'https://www.pathofexile.com/trade2/search/poe2/Test/query-2', name: 'Second target',
    })
    coordinator.setTarget(first.id, 'armed', 'high')
    coordinator.handleLiveResult('global', { searchId: first.id, listingIds: ['shared', 'first-only'] })
    coordinator.handleLiveResult('global', { searchId: second.id, listingIds: ['shared', 'second-only'] })
    await vi.advanceTimersByTimeAsync(300)

    const lastBatch = actionable[actionable.length - 1]
    expect(lastBatch.map((item) => item.searchId)).toEqual([first.id, second.id, first.id, second.id])
    const shared = coordinator.snapshot().opportunities.filter((item) => item.listingId === 'shared')
    coordinator.skipOpportunity(shared[0].id)
    expect(coordinator.snapshot().opportunities.filter((item) => item.listingId === 'shared').every((item) => item.status === 'skipped')).toBe(true)
    coordinator.dispose()
  })

  it('recovers opportunity history from the atomic backup when the primary file is damaged', () => {
    const { coordinator, directory, manager } = setup()
    const filePath = path.join(directory, 'opportunities.json')
    coordinator.updateSettings({ soundVolume: 0.35 })
    coordinator.dispose()
    copyFileSync(filePath, `${filePath}.backup.json`)
    writeFileSync(filePath, '{damaged')

    const restored = new MarketMonitoringCoordinator(manager, filePath, { changed: () => {}, actionable: () => {} })
    expect(restored.snapshot().settings.soundVolume).toBe(0.35)
    restored.dispose()
  })

  it('keeps purchase targets independent when their saved search is edited or deleted', () => {
    const { coordinator, search, library } = setup()
    const target = coordinator.monitorSearch({ ...search, name: 'Custom monitor name' })
    expect(target.id).not.toBe(search.id)
    const edited = library.updateSearch({ id: search.id, name: 'Edited saved search' })
    expect(coordinator.snapshot().purchaseTargets[0].name).toBe('Custom monitor name')
    coordinator.setTarget(target.id, 'paused', 'high')
    expect(coordinator.monitorSearch(edited)).toMatchObject({ id: target.id, status: 'armed', priority: 'high', name: edited.name })
    expect(coordinator.snapshot().purchaseTargets).toEqual([expect.objectContaining({ name: edited.name, search: target.search })])
    expect(coordinator.deleteTarget(target.id)).toBe(true)
    expect(library.getSearch(search.id)).toEqual(edited)
    expect(coordinator.snapshot().purchaseTargets).toEqual([])
    const newTarget = coordinator.monitorSearch(search)
    library.deleteSearch(search.id)
    expect(coordinator.snapshot().purchaseTargets).toEqual([newTarget])
    coordinator.dispose()
  })

  it('imports legacy favorite monitoring once and keeps its hit history after target deletion', () => {
    const { coordinator, search, library, manager, directory } = setup()
    const legacySearch = library.updateSearch({ id: search.id, monitorStatus: 'paused', monitorPriority: 'high' })
    const detectedAt = new Date().toISOString()
    const legacySearches = vi.fn(() => [legacySearch])
    coordinator.restoreData({
      schemaVersion: 1,
      opportunities: [{
        id: 'legacy-hit', searchId: search.id, realm: search.realm, leagueId: search.leagueId,
        searchCode: search.searchCode, listingId: 'legacy-listing', status: 'skipped', detectedAt,
      }],
    }, legacySearches)

    expect(coordinator.snapshot().purchaseTargets).toEqual([
      expect.objectContaining({ id: search.id, status: 'paused', priority: 'high', search: expect.objectContaining({ searchCode: search.searchCode }) }),
    ])
    expect(coordinator.snapshot().batches).toEqual([
      expect.objectContaining({ targetId: search.id, opportunityIds: ['legacy-hit'] }),
    ])
    expect(coordinator.deleteTarget(search.id)).toBe(true)
    coordinator.dispose()

    const restored = new MarketMonitoringCoordinator(manager, path.join(directory, 'opportunities.json'), {
      changed: () => {}, actionable: () => {},
    }, legacySearches)
    expect(legacySearches).toHaveBeenCalledTimes(1)
    expect(restored.snapshot().purchaseTargets).toEqual([])
    expect(restored.snapshot().opportunities).toEqual([
      expect.objectContaining({ id: 'legacy-hit', targetId: search.id, status: 'skipped' }),
    ])
    restored.dispose()
  })

  it('upgrades version 2 monitoring independently of legacy favorite flags', () => {
    const { coordinator, search, library, manager, directory } = setup()
    const target = coordinator.monitorSearch(search)
    const paused = coordinator.setTarget(target.id, 'paused', 'low')
    coordinator.dispose()
    const filePath = path.join(directory, 'opportunities.json')
    const legacySearches = vi.fn(() => [library.updateSearch({ id: search.id, monitorStatus: 'armed' })])
    writeFileSync(filePath, JSON.stringify({
      schemaVersion: 2,
      purchaseTargets: [{ ...paused, sourceSearchId: search.id, sourceSearchUpdatedAt: search.updatedAt, sourceSearchChanged: true }],
      opportunities: [],
      batches: [],
      globalPaused: true,
    }))

    const callbacks = { changed: () => {}, actionable: () => {} }
    const restored = new MarketMonitoringCoordinator(manager, filePath, callbacks, legacySearches)
    expect(restored.snapshot().purchaseTargets).toEqual([paused])
    expect(restored.snapshot().globalPaused).toBe(true)
    restored.restoreData({ schemaVersion: 2, purchaseTargets: [], opportunities: [], batches: [] }, legacySearches)
    expect(restored.snapshot().purchaseTargets).toEqual([])
    expect(legacySearches).not.toHaveBeenCalled()
    restored.dispose()
  })

  it('limits active purchase targets to five', () => {
    const { coordinator, search, library } = setup()
    library.deleteSearch(search.id)
    coordinator.monitorSearch(search)
    for (let index = 2; index <= 6; index += 1) {
      const reference = {
        ...search,
        realm: 'global', leagueId: 'Test', searchCode: `query-${index}`, captureSource: 'code-only',
        canonicalUrl: `https://www.pathofexile.com/trade2/search/poe2/Test/query-${index}`, name: `Target ${index}`,
      } as const
      if (index <= 5) coordinator.monitorSearch(reference)
      else expect(() => coordinator.monitorSearch(reference)).toThrow('At most 5 purchase targets')
    }
    expect(coordinator.snapshot().purchaseTargets.filter((target) => target.status === 'armed')).toHaveLength(5)
    expect(library.sidebarSnapshot().searches).toEqual([])
    coordinator.dispose()
  })
})
