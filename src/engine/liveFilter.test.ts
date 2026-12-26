import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { LiveFilterService, validateLiveFilterBase } from '../../electron/currencyMarket/liveFilterService'
import type { CurrencyMarketItem, CurrencyMarketSnapshot, CurrencyMarketState } from '../types/currencyMarket'
import type { LiveFilterItem, LiveFilterState } from '../types/liveFilter'
import { compileFilterPlan } from './filterPlan'
import { createFilterRule, defaultFilterPlan } from './filterPlanDefaults'
import { buildFilterCatalog, buildFilterPlanCatalog } from './liveFilter'

const league = 'Example League'
const base = 'Show\n    Class "Currency"\n'
const catalog: LiveFilterItem[] = [
  { id: 'Currency:divine', category: 'Currency', name: 'Divine Orb', localName: '神圣石' },
  { id: 'Currency:exalted', category: 'Currency', name: 'Exalted Orb' },
  { id: 'Fragments:emblem', category: 'Fragments', name: 'Example Emblem' },
]
const item = (name: string, priceExalted: number, quality: CurrencyMarketItem['quality'] = 'good'): CurrencyMarketItem => ({
  id: name, name, priceExalted, quality, categoryId: 'currency', categoryLabel: 'Currency', sourceDetails: { kind: 'poe2scout', pairLabel: 'Exalted Orb' },
})

describe('live filter plan lifecycle', () => {
  const fileId = '3aa08d93-07fa-4595-b651-7e5e9de2ddec'
  const standalone = { ...defaultFilterPlan(), standalone: true, rules: [createFilterRule('static', 'Static')] }
  const priced = () => ({
    ...defaultFilterPlan(), standalone: false,
    rules: [{ ...createFilterRule('price', 'Price'), items: { enabled: true, ids: ['Currency:divine'] }, price: { enabled: true, min: { value: 1, unit: 'exalted' as const } } }],
  })

  async function withService(run: (env: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
    const env = await fixture()
    try { await run(env) }
    finally {
      env.close()
      vi.useRealTimers()
      await rm(env.root, { recursive: true, force: true })
    }
  }

  async function fixture() {
    const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-live-test-'))
    const dataDir = path.join(root, 'data')
    const game = path.join(root, 'game')
    await Promise.all([mkdir(dataDir), mkdir(game)])
    const profiles = path.join(dataDir, 'profiles.json')
    let activeRealm: 'cn' | 'global' = 'global'
    let quote: CurrencyMarketState = { cacheStatus: 'fresh', snapshot: snapshot(item('Divine Orb', 80)) }
    let currentCatalog: LiveFilterItem[] = catalog
    const refreshQuote = vi.fn(async () => quote)
    const publish = vi.fn<(state: LiveFilterState) => void>()
    const deps = { dataDir, gameDir: () => game, realm: () => activeRealm, catalog: () => currentCatalog, peekQuote: () => quote, refreshQuote, publish }
    let service = new LiveFilterService(deps)
    const call = (...args: Parameters<LiveFilterService['run']> extends [unknown, unknown, ...infer Rest] ? Rest : never) => service.run(activeRealm, league, ...args)
    return { root, game, profiles, call, refreshQuote, publish, setRealm: (realm: typeof activeRealm) => { activeRealm = realm },
      setCatalog: (value: LiveFilterItem[]) => { currentCatalog = value },
      setQuote: (value: CurrencyMarketState) => { quote = value }, get: (realm = activeRealm, id = league) => service.get(realm, id),
      restart: () => { service.dispose(); service = new LiveFilterService(deps) }, close: () => service.dispose() }
  }

  it.each([true, false])('recovers a legacy UUID file (stored path: %s) without moving it', async (hasPath) => {
    await withService(async ({ game, profiles, restart, call, get }) => {
      const legacy = path.join(game, `SuperPoE2-Live-global-${fileId}.filter`)
      await writeFile(legacy, `# SuperPoE2 managed filter ${fileId}\n${base}`)
      await writeFile(profiles, JSON.stringify([{ realm: 'global', leagueId: league, fileId, plan: standalone,
        installedPath: hasPath ? legacy : undefined }]))
      restart()
      expect((await get()).state.planId).toBe('default')
      expect(await call('rename-plan', '保留旧路径')).toMatchObject({ installedPath: legacy, planName: '保留旧路径' })
      expect(await call('refresh')).toMatchObject({ installedPath: legacy })
      expect(await readdir(game)).toEqual([path.basename(legacy)])
      restart()
      expect((await get()).state.installedPath).toBe(legacy)
      await call('uninstall')
      expect(await readdir(game)).toEqual([])
    })
  })

  it('freezes legacy inherited effects and removes source bindings when loading profiles', async () => {
    await withService(async ({ root, profiles, restart, get }) => {
      const basePath = path.join(root, 'styled.filter')
      await writeFile(basePath, 'Show\n    Class == "Stackable Currency"\n    SetFontSize 42\n    Continue\nShow\n    BaseType == "Divine Orb"\n    PlayAlertSound 6 100')
      const plan = {
        ...defaultFilterPlan(),
        rules: [{
          ...createFilterRule('legacy-source', 'Legacy source'),
          items: { enabled: true, ids: ['Currency:divine'] },
          effects: {},
          inheritFrom: 'Currency:divine',
        }],
      }
      await writeFile(profiles, JSON.stringify({ version: 4, selected: [], pausedRealms: [], plans: [{
        realm: 'global', leagueId: league, planId: 'default', planName: 'Legacy source', plan, basePath,
      }] }))
      restart()
      const loaded = await get()
      expect(loaded.state.plan).toBeDefined()
      expect(loaded.state.plan!.rules[0].effects).toEqual({ fontSize: 42, sound: { id: 6, volume: 100 } })
      expect(loaded.state.plan!.rules[0]).not.toHaveProperty('inheritFrom')
      const persisted = JSON.parse(await readFile(profiles, 'utf8')) as { plans: Array<{ plan: { rules: Array<Record<string, unknown>> } }> }
      expect(persisted.plans[0].plan.rules[0]).not.toHaveProperty('inheritFrom')
    })
  })

  it('synchronizes saved default tier item IDs with the current catalog on load', async () => {
    await withService(async ({ profiles, restart, get }) => {
      const plan = defaultFilterPlan(catalog)
      const stalePlan = {
        ...plan,
        rules: plan.rules.map(({ syncItemsWithCatalog: _marker, ...rule }) => ({
          ...rule,
          items: { ...rule.items, ids: [...rule.items.ids, 'Runes:rune-of-acrobatics'] },
        })),
      }
      await writeFile(profiles, JSON.stringify({ version: 4, selected: [], pausedRealms: [], plans: [{
        realm: 'global', leagueId: league, planId: 'default', planName: '默认方案', plan: stalePlan,
      }] }))
      restart()
      const loaded = await get()
      const expected = catalog.map((entry) => entry.id)
      expect(loaded.state.plan!.rules).toHaveLength(4)
      for (const rule of loaded.state.plan!.rules) {
        expect(rule.items.ids).toEqual(expected)
        expect(rule.syncItemsWithCatalog).toBe(true)
      }
      const persisted = JSON.parse(await readFile(profiles, 'utf8')) as { plans: Array<{ plan: { rules: Array<{ items: { ids: string[] } }> } }> }
      expect(persisted.plans[0].plan.rules.every((rule) => rule.items.ids.length === catalog.length)).toBe(true)
    })
  })

  it('synchronizes marked default items when new priced currencies appear in the catalog', async () => {
    await withService(async ({ get, setCatalog }) => {
      const initial = await get()
      expect(initial.state.plan!.rules.every((rule) => !rule.items.ids.includes('Currency:mirror'))).toBe(true)
      setCatalog([...catalog, { id: 'Currency:mirror', category: 'Currency', name: 'Mirror of Kalandra' }])
      const refreshed = await get()
      for (const rule of refreshed.state.plan!.rules) {
        expect(rule.items.ids).toContain('Currency:mirror')
      }
    })
  })

  it('separates plan state and files, rejects stale IDs, and keeps draft preview read-only', async () => {
    await withService(async ({ call, get, game, profiles, restart }) => {
      const a = await call('create-plan', '第一套')
      await call('save-plan', standalone, a.planId)
      const first = await call('install', undefined, a.planId)
      expect(first.installedPath).toBe(path.join(game, '第一套.filter'))
      const b = await call('duplicate-plan', '第二套', a.planId)
      expect(b.plan).toEqual(standalone)
      expect(b.installedPath).toBeUndefined()
      await expect(call('save-plan', standalone, a.planId)).rejects.toThrow('当前方案已切换')
      const before = await readFile(profiles, 'utf8')
      const draft = { ...standalone, rules: [{ ...standalone.rules[0], name: 'Unsaved', hidden: true }] }
      expect((await call('preview-plan', { plan: draft }, b.planId)).plan).toEqual(draft)
      expect((await get()).state.plan).toEqual(standalone)
      expect(await readFile(profiles, 'utf8')).toBe(before)
      expect(await readdir(game)).toEqual(['第一套.filter'])
      const second = await call('install', undefined, b.planId)
      expect(second.installedPath).toBe(path.join(game, '第二套.filter'))
      restart()
      expect((await get()).state.planId).toBe(b.planId)
      // The manager library lists every plan of the realm (grouped by league in the UI).
      expect((await get('global', 'Different League')).state.library.plans).toHaveLength(3)
      expect((await get('cn')).state.installedPath).toBeUndefined()
      const selected = await call('delete-plan', true, b.planId)
      expect(selected.library.plans.map((plan) => plan.id)).not.toContain(b.planId)
      expect(await readdir(game)).toEqual(['第一套.filter'])
    })
  })

  it('migrates a global pause, persists realm-specific changes, and still allows manual updates', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    await withService(async ({ call, get, profiles, restart, setRealm, publish }) => {
      await writeFile(profiles, JSON.stringify({ version: 2, paused: true, plans: [], selected: [] }))
      restart()
      expect((await get('cn')).state.library.paused).toBe(true)
      expect((await get()).state.library.paused).toBe(true)
      await call('pause', false)
      await call('create-plan', 'International')
      await call('save-plan', standalone)
      const globalFile = await call('install')
      setRealm('cn')
      await call('create-plan', '国服专用')
      await call('save-plan', standalone)
      const cnFile = await call('install')
      restart()
      expect((await get()).state.library.paused).toBe(true)
      expect((await get('global')).state.library.paused).toBe(false)
      expect((await get('cn', 'Other League')).state.library.paused).toBe(true)
      vi.advanceTimersByTime(120 * 60_000)
      expect((await get()).state.refreshedAt).toBe(cnFile.refreshedAt)
      expect(publish).not.toHaveBeenCalled()
      expect((await call('refresh')).refreshedAt).not.toBe(cnFile.refreshedAt)
      setRealm('global')
      vi.advanceTimersByTime(60_000)
      expect((await get()).state.refreshedAt).not.toBe(globalFile.refreshedAt)
      expect(publish.mock.calls.map(([state]) => state).filter((state) => !state.library.plans.find((plan) => plan.id === state.planId)?.refreshing && state.library.scanning)).toHaveLength(1)
      expect(JSON.parse(await readFile(profiles, 'utf8'))).toMatchObject({ version: 4, pausedRealms: ['cn'] })
    })
  })

  it('shares refreshes, reuses quotes inside the 45-minute window, and skips unchanged writes', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const initial = snapshot(item('Divine Orb', 80))
    vi.setSystemTime(new Date(initial.fetchedAt))
    await withService(async ({ call, get, root, setQuote, refreshQuote, publish }) => {
      const basePath = path.join(root, 'base.filter')
      await writeFile(basePath, base)
      await call('base', basePath)
      await call('set-settings', { intervalMinutes: 30, paused: false })
      await call('save-plan', priced())
      const one = await call('install', initial.fetchedAt)
      const copied = await call('duplicate-plan', 'Quote copy')
      const two = await call('install', initial.fetchedAt)
      const targets = [one.installedPath!, two.installedPath!]
      const oldDate = new Date('2026-11-25T00:00:00Z')
      for (const target of targets) await utimes(target, oldDate, oldDate)
      const original = await Promise.all(targets.map((target) => readFile(target, 'utf8')))
      // 行情 30 分钟前刚拉过：45 分钟窗口内直接复用快照，两个方案共用、不打接口。
      publish.mockClear()
      vi.advanceTimersByTime(30 * 60_000)
      expect((await get()).state).toMatchObject({ planId: copied.planId, quotedAt: initial.fetchedAt })
      expect(refreshQuote).not.toHaveBeenCalled()
      expect(publish.mock.calls.map(([state]) => state).filter((state) => state.library.plans.find((plan) => plan.id === state.planId)?.refreshing).map((state) => state.planId)).toEqual([one.planId, two.planId])
      for (const target of targets) expect((await stat(target)).mtimeMs).toBe(oldDate.getTime())

      // 行情已超过 45 分钟：两个到期方案只打一次接口（共享），生成文本未变则不写文件。
      const staleAt = '2026-11-25T23:00:00Z'
      setQuote({ cacheStatus: 'fresh', snapshot: { ...initial, fetchedAt: staleAt, expiresAt: '2026-11-25T23:10:00Z' } })
      publish.mockClear()
      vi.advanceTimersByTime(30 * 60_000)
      expect((await get()).state).toMatchObject({ planId: copied.planId, quotedAt: staleAt })
      expect(refreshQuote).toHaveBeenCalledTimes(1)
      expect(publish.mock.calls.map(([state]) => state).filter((state) => state.library.plans.find((plan) => plan.id === state.planId)?.refreshing).map((state) => state.planId)).toEqual([one.planId, two.planId])
      for (const target of targets) expect((await stat(target)).mtimeMs).toBe(oldDate.getTime())

      // 刷新失败：两个方案记录同一错误并保留原文件；按快速重试间隔（2 分钟）恢复。
      publish.mockClear()
      refreshQuote.mockRejectedValueOnce(new Error('Shared failure'))
      vi.advanceTimersByTime(30 * 60_000)
      expect((await get()).state.error).toBe('Shared failure')
      expect(refreshQuote).toHaveBeenCalledTimes(2)
      expect(publish.mock.calls.map(([state]) => state).filter((state) => state.error === 'Shared failure' && state.library.scanning)).toHaveLength(2)
      expect(await Promise.all(targets.map((target) => readFile(target, 'utf8')))).toEqual(original)
      for (const plan of (await get()).state.library.plans.filter((plan) => plan.installed)) {
        expect(Date.parse(plan.nextRefreshAt ?? '') - Date.now()).toBe(2 * 60_000)
      }
      vi.advanceTimersByTime(60_000)
      expect(refreshQuote).toHaveBeenCalledTimes(2)
      vi.advanceTimersByTime(60_000)
      await get()
      expect(refreshQuote).toHaveBeenCalledTimes(3)
      expect((await get()).state.error).toBeUndefined()
    })
  })

  it('refuses unsafe file names and never replaces or uninstalls an external file', async () => {
    await withService(async ({ call, game, get }) => {
      for (const name of ['CON', 'LPT1.alt', '../outside', 'trailing.']) await expect(call('create-plan', name)).rejects.toThrow('Windows')
      const external = path.join(game, 'Taken.filter')
      await writeFile(external, base)
      await call('create-plan', 'Taken')
      await call('save-plan', standalone)
      await expect(call('install')).rejects.toThrow('冲突')
      await call('uninstall')
      expect(await readFile(external, 'utf8')).toBe(base)
      await call('create-plan', 'Owned')
      await call('save-plan', standalone)
      const owned = await call('install')
      await expect(call('rename-plan', 'TAKEN')).rejects.toThrow('已有同名方案')
      const occupied = path.join(game, 'Occupied.filter')
      await writeFile(occupied, base)
      await expect(call('rename-plan', 'Occupied')).rejects.toThrow('已存在')
      expect((await get()).state.installedPath).toBe(owned.installedPath)
      expect(await readFile(occupied, 'utf8')).toBe(base)
      const renamed = await call('rename-plan', 'Renamed')
      expect(renamed.installedPath).toBe(path.join(game, 'Renamed.filter'))
      await expect(stat(owned.installedPath!)).rejects.toMatchObject({ code: 'ENOENT' })
      await writeFile(renamed.installedPath!, base)
      await expect(call('uninstall')).rejects.toThrow('不是本配置生成')
      expect(await readFile(renamed.installedPath!, 'utf8')).toBe(base)
    })
  })

  it('auto-refreshes quotes when installing a priced plan from the library', async () => {
    await withService(async ({ call, game, root, setQuote, refreshQuote }) => {
      const basePath = path.join(root, 'base.filter')
      await writeFile(basePath, base)
      await call('base', basePath)
      await call('save-plan', priced())
      const fresh = snapshot(item('Divine Orb', 25))
      setQuote({ cacheStatus: 'stale', error: 'Quotes unavailable', snapshot: snapshot(item('Divine Orb', 80)) })
      refreshQuote.mockImplementationOnce(async () => {
        setQuote({ cacheStatus: 'fresh', snapshot: fresh })
        return { cacheStatus: 'fresh' as const, snapshot: fresh }
      })
      const installed = await call('install')
      expect(installed.quotedAt).toBe(fresh.fetchedAt)
      expect(installed.installedPath).toBe(path.join(game, '默认方案.filter'))
      expect(refreshQuote).toHaveBeenCalledTimes(1)
      expect(await readFile(installed.installedPath!, 'utf8')).toContain('BaseType == "Divine Orb"')
      setQuote({ cacheStatus: 'stale', error: 'Quotes unavailable', snapshot: snapshot(item('Divine Orb', 80)) })
      refreshQuote.mockRejectedValueOnce(new Error('Quotes unavailable'))
      await expect(call('install')).rejects.toThrow('Quotes unavailable')
      expect(await readFile(installed.installedPath!, 'utf8')).toContain('BaseType == "Divine Orb"')
    })
  })

  it('applies the global interval to every plan countdown', async () => {
    await withService(async ({ call, get, profiles }) => {
      await call('create-plan', '第一套')
      await call('save-plan', standalone)
      await call('install')
      await call('set-settings', { intervalMinutes: 90, paused: false })
      const state = (await get()).state
      expect(state.library.intervalMinutes).toBe(90)
      const row = state.library.plans.find((plan) => plan.id === state.planId)
      expect(row?.nextRefreshAt).toBe(new Date(Date.parse(state.refreshedAt!) + 90 * 60_000).toISOString())
      const saved = JSON.parse(await readFile(profiles, 'utf8')) as { intervalMinutes?: number }
      expect(saved.intervalMinutes).toBe(90)
    })
  })

  it('anchors the auto-refresh countdown to the latest quote fetch', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const initial = snapshot(item('Divine Orb', 80))
    vi.setSystemTime(new Date(initial.fetchedAt))
    await withService(async ({ call, get, root, setQuote, refreshQuote }) => {
      const basePath = path.join(root, 'base.filter')
      await writeFile(basePath, base)
      await call('base', basePath)
      await call('save-plan', priced())
      await call('install', initial.fetchedAt)
      const newerAt = '2026-11-26T00:20:00Z'
      setQuote({ cacheStatus: 'fresh', snapshot: { ...initial, fetchedAt: newerAt, expiresAt: '2026-11-26T00:30:00Z' } })
      const state = (await get()).state
      const row = state.library.plans.find((plan) => plan.id === state.planId)!
      expect(Date.parse(row.refreshedAt!)).toBe(Date.parse(initial.fetchedAt))
      expect(Date.parse(row.nextRefreshAt!)).toBe(Date.parse(newerAt) + 60 * 60_000)
      vi.advanceTimersByTime(79 * 60_000)
      expect(refreshQuote).not.toHaveBeenCalled()
      vi.advanceTimersByTime(60_000)
      await get()
      expect(refreshQuote).toHaveBeenCalledTimes(1)
    })
  })
})
const snapshot = (...items: CurrencyMarketItem[]): CurrencyMarketSnapshot => ({
  schemaVersion: 1, realm: 'global', source: 'poe2scout', sourceLabel: 'poe2scout', leagueId: league,
  fetchedAt: '2026-11-26T00:00:00Z', expiresAt: '2026-11-26T00:10:00Z', items,
})

describe('live filter catalog', () => {
  const english = { result: [
    { id: 'Currency', entries: [{ id: 'divine', text: 'Divine Orb' }] },
    { id: 'UncutGems', entries: [{ id: 'uncut-skill-gem-19', text: 'Uncut Skill Gem (Level 19)' }] },
  ] }
  const localized = { result: [
    { id: 'Currency', entries: [{ id: 'divine', text: '神圣石' }] },
    { id: 'UncutGems', entries: [{ id: 'uncut-skill-gem-19', text: '未切割的技能宝石（等级 19）' }] },
  ] }

  it('adds 45 leveled gem items while keeping the base catalog unchanged', () => {
    const catalog = buildFilterPlanCatalog(english, localized)
    const gems = catalog.filter((item) => item.category === 'UncutGems')
    expect(gems).toHaveLength(45)
    expect(gems.find((item) => item.id === 'uncut-skill-gem-19')).toMatchObject({
      base: 'Uncut Skill Gem', gemLevel: 19, marketId: 'uncut-skill-gem-19', localName: '未切割的技能宝石（等级 19）', priceable: true,
    })
    const spiritLevelOne = gems.find((item) => item.id === 'uncut-spirit-gem-1')
    expect(spiritLevelOne).toMatchObject({ base: 'Uncut Spirit Gem', gemLevel: 1 })
    expect(spiritLevelOne?.localName).toBeUndefined()
    expect(gems.find((item) => item.id === 'uncut-support-gem-5')).toMatchObject({ base: 'Uncut Support Gem', gemLevel: 5 })
    expect(catalog.filter((item) => item.category !== 'UncutGems')).toEqual(buildFilterCatalog(english, localized))
  })

  it('imports parenthesized BaseTypes and restores localized subgroups from sep rows', () => {
    const groups = { result: [
      { id: 'Expedition', entries: [
        { id: 'flux-2', text: 'Thaumaturgic Flux (Level 2)', image: '/gen/icon.png' },
        { id: 'sep', text: '' },
        { id: 'logbook', text: 'Expedition Logbook' },
        { id: 'sep', text: 'Augments' },
        { id: 'aug-1', text: 'Example Augment' },
      ] },
    ] }
    const local = { result: [
      { id: 'Expedition', entries: [
        { id: 'flux-2', text: '奇术熔剂（等级 2）' },
        { id: 'sep', text: '' },
        { id: 'logbook', text: '探险日志' },
        { id: 'sep', text: '增幅器' },
        { id: 'aug-1', text: '示例增幅器' },
      ] },
    ] }
    const catalog = buildFilterCatalog(groups, local)
    expect(catalog).toHaveLength(3)
    expect(catalog[0]).toMatchObject({ id: 'Expedition:flux-2', name: 'Thaumaturgic Flux (Level 2)', localName: '奇术熔剂（等级 2）', icon: '/gen/icon.png' })
    expect(catalog[0].subgroup).toBeUndefined()
    expect(catalog[1].subgroup).toBeUndefined()
    expect(catalog[2]).toMatchObject({ id: 'Expedition:aug-1', subgroup: 'Augments', localSubgroup: '增幅器' })
  })

  it('includes lineage supports and future exchange groups while excluding waystones', () => {
    const groups = { result: [
      { id: 'LineageSupportGems', entries: [{ id: 'kaoms', text: "Kaom's Madness" }] },
      { id: 'FutureCurrency', entries: [{ id: 'new-orb', text: 'New Orb' }] },
      { id: 'Waystones', entries: [{ id: 'waystone-1', text: 'Waystone (Tier 1)' }] },
    ] }
    const result = buildFilterCatalog(groups, groups)
    expect(result.map((item) => item.category)).toEqual(['LineageSupportGems', 'FutureCurrency'])
  })

  it('keeps only BaseTypes recognized by the current client', async () => {
    const settings = JSON.parse(await readFile(path.join(process.cwd(), 'public', 'data', 'client-base-item-types.json'), 'utf8')) as {
      current: string
      versions: Record<string, { baseTypes: string[] }>
    }
    const allowed = new Set(settings.versions[settings.current]?.baseTypes ?? [])
    const english = JSON.parse((await readFile(path.join(process.cwd(), 'public', 'data', 'xiletrade', 'en-US', 'CurrencyTwo.json'), 'utf8')).replace(/^\uFEFF/, '')) as unknown
    const catalog = buildFilterPlanCatalog(english, english, allowed)
    const names = new Set(catalog.map((entry) => entry.name))

    expect(names.has('Rune of Vitality')).toBe(true)
    expect(names.has('Legacy of Bramblejack')).toBe(true)
    expect(names.has('Thaumaturgic Flux (Level 2)')).toBe(true)
    expect(names.has('Rune of Acrobatics')).toBe(false)
    expect(names.has('Legacy of Horns of Bynden')).toBe(false)
    expect(names.has('Legacy of A Worthy Foe')).toBe(false)
    expect(catalog.find((entry) => entry.id === 'Runes:rune-of-acrobatics')?.name).toBe('Rune of Liberation')

    const rule = {
      ...createFilterRule('all', 'All'),
      items: { enabled: true, ids: catalog.map((entry) => entry.id) },
    }
    const preview = compileFilterPlan({
      plan: { rules: [rule], excluded: [], standalone: true },
      catalog,
    })
    expect(preview.text).toContain('BaseType == "Rune of Vitality"')
    expect(preview.text).toContain('BaseType == "Thaumaturgic Flux (Level 2)"')
    expect(preview.text).not.toContain('BaseType == "Rune of Acrobatics"')
  })
})

describe('live filter file management', () => {
  it.each(['Import "base.filter"\n', '    CustomAlertSoundOptional "alert.mp3" 150\n'])('rejects external dependencies: %s', (directive) => {
    expect(() => validateLiveFilterBase(base + directive)).toThrow('Import 或自定义音效')
  })

  it('uses the exact displayed quote for manual actions and preserves the installed file on failure', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-live-test-'))
    const dataDir = path.join(root, 'data')
    const basePath = path.join(root, 'base.filter')
    const fresh: CurrencyMarketState = { cacheStatus: 'fresh', snapshot: snapshot(item('Divine Orb', 80)) }
    const quotedAt = fresh.snapshot.fetchedAt
    const peekQuote = vi.fn<(_realm: string, _league: string) => CurrencyMarketState | undefined>().mockReturnValue(fresh)
    const refreshQuote = vi.fn(async () => fresh)
    const service = new LiveFilterService({ dataDir, gameDir: () => path.join(root, 'game'), realm: () => 'global', catalog: () => catalog, peekQuote, refreshQuote, publish: () => {} })
    try {
      await writeFile(basePath, base)
      await service.run('global', league, 'base', basePath)
      const plan = { ...defaultFilterPlan(), standalone: false,
        rules: [{ ...createFilterRule('price', 'Price'), items: { enabled: true, ids: ['Currency:divine'] }, price: { enabled: true, min: { value: 1, unit: 'exalted' as const } } }] }
      await service.run('global', league, 'save-plan', plan)
      await expect(service.run('global', league, 'preview-plan', { plan })).rejects.toThrow('请先刷新行情')
      const preview = await service.run('global', league, 'preview-plan', { plan, quoteAt: quotedAt })
      expect(preview.quotedAt).toBe(quotedAt)
      expect(preview.installedPath).toBeUndefined()
      expect(preview.planPreview).toBeDefined()
      const installed = await service.run('global', league, 'install', quotedAt)
      expect(installed.quotedAt).toBe(quotedAt)
      expect(installed.refreshedAt).toBeTruthy()
      expect(installed.installedPath).toBeTruthy()
      const target = installed.installedPath!
      const output = await readFile(target, 'utf8')
      expect(output).toContain('BaseType == "Divine Orb"')
      for (const invalid of [
        undefined,
        { ...fresh, cacheStatus: 'stale' as const, error: 'Quotes unavailable' },
        { ...fresh, snapshot: { ...fresh.snapshot, realm: 'cn' as const } },
        { ...fresh, snapshot: { ...fresh.snapshot, leagueId: 'Another League' } },
      ]) {
        peekQuote.mockReturnValue(invalid)
        await expect(service.run('global', league, 'refresh', quotedAt)).rejects.toThrow('请先刷新行情')
        expect(await readFile(target, 'utf8')).toBe(output)
      }
      const newerAt = '2026-11-26T00:01:00Z'
      const newer = { ...fresh, snapshot: { ...snapshot(item('Divine Orb', 25)), fetchedAt: newerAt } }
      peekQuote.mockReturnValue(newer)
      await expect(service.run('global', league, 'refresh', quotedAt)).rejects.toThrow('行情报价已更新')
      expect(await readFile(target, 'utf8')).toBe(output)
      peekQuote.mockReturnValueOnce(newer).mockReturnValueOnce({ ...newer, cacheStatus: 'stale' })
      await expect(service.run('global', league, 'refresh', newerAt)).rejects.toThrow('请先刷新行情')
      expect(await readFile(target, 'utf8')).toBe(output)
      expect(await service.run('global', league, 'refresh', newerAt)).toMatchObject({ quotedAt: newerAt, matched: 1 })
      expect((await service.get('global', 'Another League')).state.installedPath).toBeUndefined()
      const replacement = '# Not owned by SuperPoE2\n' + base
      await writeFile(target, replacement)
      await expect(service.run('global', league, 'refresh', newerAt)).rejects.toThrow('安装目标不是本配置生成的过滤器')
      expect(await readFile(target, 'utf8')).toBe(replacement)
      expect(peekQuote.mock.calls.every(([realm, id]) => realm === 'global' && id === league)).toBe(true)
      expect(refreshQuote).not.toHaveBeenCalled()
    } finally {
      service.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('can install static rules without reading or refreshing the market', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-live-test-'))
    const basePath = path.join(root, 'base.filter')
    const peekQuote = vi.fn(() => undefined)
    const refreshQuote = vi.fn(async () => { throw new Error('Unexpected market refresh') })
    const service = new LiveFilterService({ dataDir: path.join(root, 'data'), gameDir: () => root, realm: () => 'global', catalog: () => catalog, peekQuote, refreshQuote, publish: () => {} })
    try {
      await writeFile(basePath, base)
      await service.run('global', league, 'base', basePath)
      const plan = { ...defaultFilterPlan(), standalone: false,
        rules: [{ ...createFilterRule('hide', 'Hide'), hidden: true, items: { enabled: true, ids: ['Currency:divine'] }, price: { enabled: false } }] }
      await service.run('global', league, 'save-plan', plan)
      const installed = await service.run('global', league, 'install')
      expect(installed.quotedAt).toBeUndefined()
      expect(await readFile(installed.installedPath!, 'utf8')).toContain('Hide\n    BaseType == "Divine Orb"')
      expect(peekQuote).not.toHaveBeenCalled()
      expect(refreshQuote).not.toHaveBeenCalled()
    } finally {
      service.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('regenerates with the cached quote on refresh without pulling the market', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-live-test-'))
    const basePath = path.join(root, 'base.filter')
    const cachedAt = '2026-11-26T00:00:00Z'
    let current: CurrencyMarketState = { cacheStatus: 'fresh', snapshot: { ...snapshot(item('Divine Orb', 80)), fetchedAt: cachedAt, expiresAt: '2026-11-26T00:10:00Z' } }
    const peekQuote = vi.fn(() => current)
    const refreshQuote = vi.fn(async () => { throw new Error('Unexpected market pull') })
    const service = new LiveFilterService({ dataDir: path.join(root, 'data'), gameDir: () => root, realm: () => 'global', catalog: () => catalog, peekQuote, refreshQuote, publish: () => {} })
    try {
      await writeFile(basePath, base)
      await service.run('global', league, 'base', basePath)
      const plan = { ...defaultFilterPlan(), standalone: false,
        rules: [{ ...createFilterRule('price', 'Price'), items: { enabled: true, ids: ['Currency:divine'] }, price: { enabled: true, min: { value: 1, unit: 'exalted' as const } } }] }
      await service.run('global', league, 'save-plan', plan)
      await service.run('global', league, 'install', cachedAt)
      current = { ...current, cacheStatus: 'stale' }
      await expect(service.run('global', league, 'refresh', { quoteAt: cachedAt, allowRecentQuote: true })).resolves.toMatchObject({ quotedAt: cachedAt })
      expect(refreshQuote).not.toHaveBeenCalled()
      await expect(service.run('global', league, 'refresh', { quoteAt: '2026-11-26T00:05:00Z', allowRecentQuote: true })).rejects.toThrow('行情报价已更新')
      expect(refreshQuote).not.toHaveBeenCalled()
    } finally {
      service.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('refreshes the shared market before automatic writes and retains the last file on failed refresh', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'superpoe-live-test-'))
    const basePath = path.join(root, 'base.filter')
    const initialAt = '2026-11-25T23:00:00Z'
    let current: CurrencyMarketState = { cacheStatus: 'fresh', snapshot: { ...snapshot(item('Divine Orb', 80)), fetchedAt: initialAt, expiresAt: '2026-11-25T23:10:00Z' } }
    const nextAt = '2026-11-26T00:30:00Z'
    const peekQuote = vi.fn(() => current)
    const refreshQuote = vi.fn(async () => current)
    const publish = vi.fn()
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-11-26T00:00:00Z'))
    const service = new LiveFilterService({ dataDir: path.join(root, 'data'), gameDir: () => root, realm: () => 'global', catalog: () => catalog, peekQuote, refreshQuote, publish })
    try {
      await writeFile(basePath, base)
      await service.run('global', league, 'base', basePath)
      await service.run('global', league, 'set-settings', { intervalMinutes: 30, paused: false })
      const plan = { ...defaultFilterPlan(), standalone: false,
        rules: [{ ...createFilterRule('price', 'Price'), items: { enabled: true, ids: ['Currency:divine'] }, price: { enabled: true, min: { value: 1, unit: 'exalted' as const }, max: { value: 50, unit: 'exalted' as const } } }] }
      await service.run('global', league, 'save-plan', plan)
      const installed = await service.run('global', league, 'install', initialAt)
      const target = installed.installedPath!
      const before = await readFile(target, 'utf8')
      peekQuote.mockClear()
      refreshQuote.mockImplementationOnce(async () => {
        expect(await readFile(target, 'utf8')).toBe(before)
        current = { cacheStatus: 'fresh', snapshot: { ...snapshot(item('Divine Orb', 25)), fetchedAt: nextAt, expiresAt: '2026-11-26T00:40:00Z' } }
        return current
      })
      vi.advanceTimersByTime(30 * 60_000)
      expect((await service.get('global', league)).state).toMatchObject({ quotedAt: nextAt, matched: 1 })
      expect(refreshQuote).toHaveBeenCalledWith('global', league)
      expect(peekQuote.mock.invocationCallOrder[0]).toBeLessThan(refreshQuote.mock.invocationCallOrder[0])
      const updated = await readFile(target, 'utf8')
      expect(updated).not.toBe(before)

      refreshQuote.mockResolvedValueOnce({ ...current, cacheStatus: 'stale', error: 'Quotes unavailable' })
      current = { cacheStatus: 'fresh', snapshot: { ...snapshot(item('Divine Orb', 25)), fetchedAt: '2026-11-25T22:00:00Z', expiresAt: '2026-11-25T22:10:00Z' } }
      vi.advanceTimersByTime(30 * 60_000)
      const failed = (await service.get('global', league)).state
      expect(failed).toMatchObject({ quotedAt: nextAt, error: 'Quotes unavailable', installedPath: target })
      expect(publish).toHaveBeenLastCalledWith(failed)
      expect(await readFile(target, 'utf8')).toBe(updated)
    } finally {
      service.dispose()
      vi.useRealTimers()
      await rm(root, { recursive: true, force: true })
    }
  })
})
