import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { CurrencyMarketService } from '../../electron/currencyMarket/currencyMarketService'

const json = (value: unknown) => new Response(JSON.stringify(value))
const cnSummary = (price?: number) => [{
  category_label: '通货仓库',
  items: [{ item_name: '神圣石', engname: 'Divine Orb', currency_unit: 'e', buy_avg: price, sell_avg: price }],
}]

it('lists CN provider seasons and requests current and archived quotes without falling back', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  const fetcher = vi.fn(async (url: string) => {
    const target = new URL(url)
    if (target.pathname === '/api/season_list') return json(['0.5.5', 'RunesofAldur', 'standard', 'unpriced', 123])
    if (target.pathname !== '/api/summary') throw new Error(`Unexpected request: ${url}`)
    switch (target.searchParams.get('season')) {
      case null: return json(cnSummary(350))
      case 'RunesofAldur': return json(cnSummary(180))
      case 'standard': return json([])
      case 'unpriced': return json(cnSummary())
      default: throw new Error(`Unexpected request: ${url}`)
    }
  })
  try {
    const service = new CurrencyMarketService(root, fetcher, undefined, () => 'zh-rCN')
    expect(await service.listLeagues('cn')).toEqual([{ id: '0.5.5', isDefault: true }, { id: 'RunesofAldur' }, { id: 'standard' }, { id: 'unpriced' }])
    expect((await service.get('cn', false, '0.5.5')).snapshot).toMatchObject({ leagueId: '0.5.5', sourceLeague: '0.5.5', divineInExalted: 350 })
    expect((await service.get('cn', false, 'RunesofAldur')).snapshot).toMatchObject({ leagueId: 'RunesofAldur', sourceLeague: 'RunesofAldur', divineInExalted: 180 })
    const providerDefault = (await service.get('cn')).snapshot
    expect(providerDefault.leagueId).toBeUndefined()
    expect(providerDefault.divineInExalted).toBe(350)
    await expect(service.get('cn', false, 'standard')).rejects.toThrow('此赛季暂无可验证报价')
    await expect(service.get('cn', false, 'unpriced')).rejects.toThrow('此赛季暂无可验证报价')
    await expect(service.get('cn', false, '奥杜尔秘符')).rejects.toThrow('此赛季暂无可验证报价')
    expect(fetcher.mock.calls.map(([url]) => new URL(url)).filter(({ pathname }) => pathname === '/api/summary').map(({ search }) => search)).toEqual([
      '?version=2', '?version=2&season=RunesofAldur', '?version=2', '?version=2&season=standard', '?version=2&season=unpriced',
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('does not label the CN default response as a selected season when the directory rotates during the request', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  const publish = vi.fn()
  let seasons = ['0.5.5', 'RunesofAldur']
  try {
    const service = new CurrencyMarketService(root, async (url) => {
      if (new URL(url).pathname === '/api/season_list') return json(seasons)
      seasons = ['0.6.0', ...seasons]
      return json(cnSummary(350))
    }, publish)
    await expect(service.get('cn', true, '0.5.5')).rejects.toThrow('No verifiable quotes for this league')
    expect(publish).not.toHaveBeenCalled()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('deduplicates same-league requests without sharing references, pairs, or cache across leagues', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  const leagues = [{ Value: 'Example', ShortName: 'example', IsCurrent: true }, { Value: 'HC Example', ShortName: 'examplehc', IsCurrent: true }]
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/Leagues')) return json(leagues)
    if (url.endsWith('/ReferenceCurrencies')) return json([
      { ApiId: 'exalted', Text: 'Exalted Orb', RelativePrice: 1 },
      { ApiId: 'divine', Text: 'Divine Orb', RelativePrice: url.includes('/examplehc/') ? 50 : 200 },
    ])
    if (url.endsWith('/SnapshotPairs')) return json([])
    throw new Error(`Unexpected request: ${url}`)
  })
  const publish = vi.fn()
  try {
    const service = new CurrencyMarketService(root, fetcher, publish)
    expect(await service.listLeagues('global')).toEqual([{ id: 'Example', isDefault: true }, { id: 'HC Example' }])
    fetcher.mockClear()
    const [softcore, hardcore, duplicate] = await Promise.all([
      service.get('global', false, 'Example'), service.get('global', false, 'HC Example'), service.get('global', true, 'Example'),
    ])
    expect(softcore.snapshot).toMatchObject({ leagueId: 'Example', sourceLeague: 'Example', divineInExalted: 200 })
    expect(hardcore.snapshot).toMatchObject({ leagueId: 'HC Example', sourceLeague: 'HC Example', divineInExalted: 50 })
    expect(duplicate).toEqual(softcore)
    expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname).sort()).toEqual([
      '/poe2/Leagues/example/ReferenceCurrencies', '/poe2/Leagues/example/SnapshotPairs',
      '/poe2/Leagues/examplehc/ReferenceCurrencies', '/poe2/Leagues/examplehc/SnapshotPairs',
      '/poe2/api/economy/exchange/current/overview', '/poe2/api/economy/exchange/current/overview', '/poe2/api/economy/exchange/current/overview',
    ])
    expect(publish.mock.calls.map(([state]) => state.snapshot.leagueId).sort()).toEqual(['Example', 'HC Example'])

    fetcher.mockClear()
    const reopened = new CurrencyMarketService(root, fetcher)
    expect(reopened.peek('global', 'HC Example')).toEqual(hardcore)
    expect(reopened.peek('global', 'Example')).toEqual(softcore)
    expect(reopened.peek('cn', 'Example')).toBeUndefined()
    expect(reopened.peek('global', 'Unknown')).toBeUndefined()
    expect(fetcher).not.toHaveBeenCalled()
    await expect(reopened.get('global', false, 'Unknown')).rejects.toThrow('No verifiable quotes for this league')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('reads the shared cache without fetching and exposes expiry or refresh failure for the selected league', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  let available = true
  const fetcher = vi.fn(async (url: string) => {
    if (new URL(url).pathname === '/api/season_list') return json(['0.5.5', 'RunesofAldur'])
    return json(available ? cnSummary(350) : [])
  })
  const now = vi.spyOn(Date, 'now')
  try {
    const service = new CurrencyMarketService(root, fetcher)
    expect(service.peek('cn', '0.5.5')).toBeUndefined()
    expect(fetcher).not.toHaveBeenCalled()
    const fresh = await service.get('cn', true, '0.5.5')
    expect(service.peek('cn', '0.5.5')).toEqual(fresh)
    fetcher.mockClear()
    now.mockReturnValue(Date.parse(fresh.snapshot.expiresAt))
    expect(service.peek('cn', '0.5.5')).toEqual({ ...fresh, cacheStatus: 'stale' })
    expect(fetcher).not.toHaveBeenCalled()
    now.mockReturnValue(Date.parse(fresh.snapshot.fetchedAt) + 1)
    available = false
    const refreshFailed = await service.get('cn', true, '0.5.5')
    expect(refreshFailed).toMatchObject({ snapshot: fresh.snapshot, cacheStatus: 'fresh', error: expect.any(String) })
    fetcher.mockClear()
    expect(service.peek('cn', '0.5.5')).toEqual(refreshFailed)
    expect(service.peek('cn', 'RunesofAldur')).toBeUndefined()
    expect(fetcher).not.toHaveBeenCalled()
  } finally {
    now.mockRestore()
    await rm(root, { recursive: true, force: true })
  }
})

it('reuses the league directory and retries transient server failures', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  let directoryAttempts = 0
  const fetcher = vi.fn(async (url: string) => {
    if (new URL(url).pathname !== '/poe2/Leagues') throw new Error(`Unexpected request: ${url}`)
    directoryAttempts += 1
    if (directoryAttempts === 1) return new Response('', { status: 503 })
    return json([{ Value: 'Example', ShortName: 'example', IsCurrent: true }])
  })
  try {
    const service = new CurrencyMarketService(root, fetcher)
    const expected = [{ id: 'Example', isDefault: true }]
    expect(await service.listLeagues('global')).toEqual(expected)
    expect(await service.listLeagues('global')).toEqual(expected)
    expect(fetcher).toHaveBeenCalledTimes(2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('lists archived international leagues even when no current softcore league is available', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  try {
    const service = new CurrencyMarketService(root, async () => json([
      { Value: 'Archive', ShortName: 'archive', IsCurrent: false },
      { Value: 'HC Example', ShortName: 'examplehc', IsCurrent: true },
    ]))
    expect(await service.listLeagues('global')).toEqual([{ id: 'Archive' }, { id: 'HC Example' }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('attaches poe.ninja leveled gem quotes for international and tolerates missing quotes', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  const leagues = [{ Value: 'Dawn of the Hunt', ShortName: 'dawn', IsCurrent: true }]
  const payload = {
    core: { primary: 'divine', items: [] },
    items: [{ id: 'uncut-skill-gem-19', name: 'Uncut Skill Gem (Level 19)' }],
    lines: [{ id: 'uncut-skill-gem-19', maxVolumeCurrency: 'divine', maxVolumeRate: 2, primaryValue: 0.6 }],
  }
  let ninjaCalls = 0
  const fetcher = vi.fn(async (url: string) => {
    const target = new URL(url)
    if (target.pathname === '/poe2/Leagues') return json(leagues)
    if (target.pathname.endsWith('/ReferenceCurrencies')) return json([
      { ApiId: 'exalted', Text: 'Exalted Orb', RelativePrice: 1 },
      { ApiId: 'divine', Text: 'Divine Orb', RelativePrice: 200 },
    ])
    if (target.pathname.endsWith('/SnapshotPairs')) return json([])
    if (target.hostname === 'poe.ninja') {
      ninjaCalls += 1
      if (ninjaCalls === 1 && target.searchParams.get('league') === 'Dawn of the Hunt') return new Response('{}', { status: 404 })
      if (target.searchParams.get('league') === 'DawnoftheHunt') return json(payload)
      return new Response('{}', { status: 404 })
    }
    throw new Error(`Unexpected request: ${url}`)
  })
  try {
    const service = new CurrencyMarketService(root, fetcher)
    const state = await service.get('global', true, 'Dawn of the Hunt')
    expect(state.snapshot.gemQuotes).toMatchObject({
      sourceLabel: 'poe.ninja', leagueId: 'DawnoftheHunt',
      items: [{ id: 'uncut-skill-gem-19', name: 'Uncut Skill Gem (Level 19)', priceExalted: 100, amount: 0.5, currency: 'divine' }],
    })
    expect(ninjaCalls).toBe(2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps international snapshots usable without poe.ninja and never requests gems for CN', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-market-test-'))
  const leagues = [{ Value: 'Dawn of the Hunt', ShortName: 'dawn', IsCurrent: true }]
  const fetcher = vi.fn(async (url: string) => {
    const target = new URL(url)
    if (target.pathname === '/poe2/Leagues') return json(leagues)
    if (target.pathname.endsWith('/ReferenceCurrencies')) return json([
      { ApiId: 'exalted', Text: 'Exalted Orb', RelativePrice: 1 },
      { ApiId: 'divine', Text: 'Divine Orb', RelativePrice: 200 },
    ])
    if (target.pathname.endsWith('/SnapshotPairs')) return json([])
    if (target.hostname === 'poe.ninja') return new Response('{}', { status: 404 })
    if (target.pathname === '/api/season_list') return json(['0.5.5'])
    if (target.pathname === '/api/summary') return json([{ category_label: '通货仓库', items: [{ item_name: '神圣石', engname: 'Divine Orb', currency_unit: 'e', buy_avg: 350, sell_avg: 350 }] }])
    throw new Error(`Unexpected request: ${url}`)
  })
  try {
    const service = new CurrencyMarketService(root, fetcher)
    const global = await service.get('global', true, 'Dawn of the Hunt')
    expect(global.snapshot.gemQuotes).toBeUndefined()
    expect(global.cacheStatus).toBe('fresh')
    expect((await service.get('cn', true, '0.5.5')).snapshot.gemQuotes).toBeUndefined()
    const ninjaCount = fetcher.mock.calls.filter(([url]) => new URL(url).hostname === 'poe.ninja').length
    expect(ninjaCount).toBe(2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

