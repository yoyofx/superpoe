import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseXiletradeItemText } from '../../electron/xiletradeItemParser'
import { canonicalToLegacySnapshot } from '../../electron/pobItemBridge'
import { buildTradeQuery, createPriceCheckDraft, OfficialTradeProvider, projectTradeModifiers } from '../../electron/tradeService'
import { OfficialTradeRequestError } from '../../electron/officialTradeRequestError'
import type { MarketViewManager } from '../../electron/marketView'
import type { TradeReferenceDataCache } from '../../electron/tradeService'
import { XiletradeDataCatalog, XiletradeModifierMatcher } from '../../electron/xiletradeDataCatalog'
import type { LibraryItemSnapshot } from '@/types/market'

function item(lines: string[]): LibraryItemSnapshot {
  return {
    rarity: 'RARE', name: 'Doom Shell', baseType: 'Expert Hexer Robe',
    modifiers: lines.map((line, index) => ({
      id: `explicit-${index}`, displayOrder: index, group: 'explicit', sourceTags: ['explicit'],
      original: { locale: 'en', lines: [line], displayText: line },
      valueMode: /\d/.test(line) ? 'numeric' : 'presence',
      currentValues: [...line.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map((match) => Number(match[0])),
      tierRanges: [], tradeResolutions: [],
    })),
  }
}

function withResolution(source: LibraryItemSnapshot, index: number, statId: string, realm: 'global' | 'cn' = 'global', valueMode: 'numeric' | 'presence' | 'fixed-option' = 'numeric'): LibraryItemSnapshot {
  const resolved = structuredClone(source)
  resolved.modifiers[index].tradeResolutions = [{
    realm, queryStatId: statId, candidateStatIds: [statId], source: 'explicit',
    valueMode, valueTransform: 'identity', resolvedBy: 'exact-text', status: 'resolved',
  }]
  return resolved
}

describe('trade query builder', () => {
  it('reproduces the pinned Xiletrade ItemFilter IDs and bounds for the three CN equipment fixtures', () => {
    const catalog = new XiletradeDataCatalog('public/data/xiletrade')
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))
    const entries = catalog.get('zh-CN').entries.map(({ id, text }) => ({ id, text }))
    // Xiletrade 7f3041dc on the original fixtures and on the same rolls in compact N(min-max) form.
    const cases = [
      ['01-rare-sceptre.txt', [0, 1, 2, 3, 6, 8], [
        ['explicit.stat_970213192', 8, undefined],
        ['rune.stat_2077615515', 50, undefined],
        ['rune.stat_2621116283', 5, undefined],
        ['explicit.stat_387439868', 136, undefined],
        ['explicit.stat_709508406', 183, undefined],
        ['explicit.stat_3336890334', 168, undefined],
        ['explicit.stat_210067635', 25, undefined],
        ['explicit.stat_518292764', 4.79, undefined],
        ['explicit.stat_3035140377', 3, undefined],
      ]],
      ['03-unique-ring.txt', [0, 3, 4, 5, 7, 8], [
        ['explicit.stat_2646093132', undefined, undefined],
        ['explicit.stat_101878827', undefined, -21],
        ['explicit.stat_1263695895', undefined, -20],
        ['explicit.stat_2748665614', 8, undefined],
        ['explicit.stat_458438597', 12, undefined],
        ['explicit.stat_587431675', 42, undefined],
        ['explicit.stat_1158842087', 11, undefined],
        ['explicit.stat_656461285', 4, undefined],
        ['explicit.stat_227523295', 1, undefined],
      ]],
      ['04-corrupted-rare-boots.txt', [1, 2, 3], [
        ['explicit.stat_1671376347', 23, undefined],
        ['explicit.stat_4220027924', 22, undefined],
        ['explicit.stat_4015621042', 92, undefined],
        ['explicit.stat_2250533757', 30, undefined],
        ['explicit.stat_1050105434', 85, undefined],
        ['explicit.stat_1671376347', 33, undefined],
        ['explicit.stat_378817135', 15, undefined],
        ['explicit.stat_3372524247', 32, undefined],
      ]],
    ] as const
    for (const [file, originalIndices, compactFilters] of cases) {
      const original = readFileSync('docs/price-check-fixtures/zh-CN/' + file, 'utf8')
      const compact = original.replace(/(\d) (?=\([\d.]+-[\d.]+\))/g, '$1')
      const originalFilters = originalIndices.map((index) => compactFilters[index])
      for (const [raw, expected] of [[original, originalFilters], [compact, compactFilters]] as const) {
        const parsed = parseXiletradeItemText(raw, {
          language: { locale: 'zh-CN', toEnglish: () => 'Translated', statToEnglish: () => undefined },
          canonicalizeStat: (line, group, context, next) => matcher.match(line, group, context, next),
          parsingRules: catalog.get('zh-CN').rules,
        })
        const snapshot = canonicalToLegacySnapshot({ item: { format: 'pob2-item', raw: parsed.raw }, view: parsed.view }, parsed.view, 'cn')
        snapshot.modifiers = projectTradeModifiers(snapshot.modifiers, snapshot, matcher, {
          realm: 'cn', entries, fetchedAt: '', payloadHash: '',
        })
        const { query } = buildTradeQuery(snapshot, 'cn')
        const result = query as { query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number; max?: number } }> }> } }
        const filters = result.query.stats.flatMap((group) => group.filters)
        expect(filters.map(({ id, value }) => [id, value?.min, value?.max]), file).toEqual(expected)
      }
    }
  })

  it('merges repeated numeric affixes only after stat resolution', () => {
    const catalog = new XiletradeDataCatalog('public/data/xiletrade')
    const matcher = new XiletradeModifierMatcher(catalog.bundle('en'))
    const source = item(['+15 to maximum Life', '+30 to maximum Life', '+12 to maximum Life'])
    source.modifiers[0].affixKind = 'prefix'
    source.modifiers[1].affixKind = 'prefix'
    const entries = catalog.get('en').entries.map(({ id, text }) => ({ id, text }))
    const projected = projectTradeModifiers(source.modifiers, source, matcher, { realm: 'global', entries, fetchedAt: '', payloadHash: '' })
    expect(projected.map((modifier) => modifier.currentValues)).toEqual([[45], [12]])
    expect(source.modifiers[0].currentValues).toEqual([15])
  })

  it('builds queries only from Xiletrade-resolved snapshots', () => {
    const resolved = withResolution(item(['+109 to maximum Life', 'Unknown modifier']), 0, 'explicit.stat_3299347043')
    const built = buildTradeQuery(resolved, 'global')
    expect(built).toMatchObject({ resolved: 1, unresolved: 1 })
    expect(built.query).toMatchObject({ query: { status: { option: 'securable' }, stats: [{ filters: [{ id: 'explicit.stat_3299347043', value: { min: 109 } }] }] } })
  })

  it('applies weapon rules and selects the first eligible ID for duplicate text', () => {
    const catalog = new XiletradeDataCatalog('public/data/xiletrade')
    const source = withResolution(item(['+109 to maximum Life', '14% increased Critical Hit Chance',
      '20% more Spell Fire Damage', 'Ancestral Bond', 'Unknown modifier']), 0, 'explicit.stat_3299347043')
    source.itemClass = 'Wand'
    const context = catalog.resolveItemContext('en', source)
    const snapshot = { ...source, modifiers: projectTradeModifiers(source.modifiers, context,
      new XiletradeModifierMatcher(catalog.bundle('en')), {
        realm: 'global', entries: catalog.get('en').entries.map(({ id, text }) => ({ id, text })), fetchedAt: '', payloadHash: '',
      }) }
    expect(createPriceCheckDraft(snapshot, 'global').modifiers.map((mod) => mod.searchable))
      .toEqual([true, true, true, true, false])
    const built = buildTradeQuery(snapshot, 'global', {
      useBaseType: false, listedStatus: 'online', modifiers: [
        { id: 'explicit-0', min: 100 }, { id: 'explicit-1', min: 12, max: 16 },
        { id: 'explicit-2', min: 18 }, { id: 'explicit-3' },
      ],
    })
    expect(built).toMatchObject({ resolved: 4, unresolved: 0 })
    expect(built.query).toMatchObject({ query: { stats: [
      { type: 'and', filters: [
        { id: 'explicit.stat_3299347043', value: { min: 100 } },
        { id: 'explicit.stat_2375316951', value: { min: 12, max: 16 } },
        { id: 'explicit.stat_2648570028' },
      ] },
      { type: 'count', value: { min: 1 }, filters: [
        { id: 'explicit.stat_1727490735', value: { min: 18 } },
        { id: 'explicit.stat_2819922232', value: { min: 18 } },
      ] },
    ] } })
    expect(buildTradeQuery(snapshot, 'cn').resolved).toBe(0)
    expect(buildTradeQuery(snapshot, 'global', { useBaseType: false, listedStatus: 'online',
      modifiers: [{ id: 'explicit-1', min: 12 }] }).query).toMatchObject({
      query: { stats: [{ type: 'and', filters: [{ id: 'explicit.stat_2375316951', value: { min: 12 } }] }] },
    })
  })

  it('sends a separate count group for each equivalent template and keeps the same range on every ID', () => {
    const catalog = new XiletradeDataCatalog('public/data/xiletrade')
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))
    const raw = [
      '物品类别: 法杖', '稀有度: 稀有', 'Test', '枯萎法杖', '--------', '物品等级: 83', '--------',
      '法术伤害总增 31 (27-36)%', '法术火焰伤害总增 22%', '法术暴击率提高 43%',
    ].join('\n')
    const parsed = parseXiletradeItemText(raw, {
      language: { locale: 'zh-CN', toEnglish: () => 'Translated', statToEnglish: () => undefined },
      canonicalizeStat: (line, group, context, next) => matcher.match(line, group, context, next),
    })
    const source = canonicalToLegacySnapshot({ item: { format: 'pob2-item', raw: parsed.raw }, view: parsed.view }, parsed.view, 'cn')
    const ids = ['explicit.stat_2886964002', 'explicit.stat_3217704906', 'explicit.stat_586295982']
    expect(parsed.view.modifiers[0].tradeStatIds).toEqual([ids[0]])
    const entries = catalog.get('zh-CN').entries.map(({ id, text }) => ({ id, text }))
    const project = (target: typeof entries) => ({ ...source, modifiers: projectTradeModifiers(source.modifiers, source, matcher, {
      realm: 'cn', entries: target, fetchedAt: '', payloadHash: '',
    }) })
    const snapshot = project(entries)
    expect(createPriceCheckDraft(snapshot, 'cn').modifiers[0]).toMatchObject({ searchable: true, currentValue: 31, alternativeCount: 3 })
    const built = buildTradeQuery(snapshot, 'cn')
    expect(built).toMatchObject({ resolved: 3, unresolved: 0, query: { query: { stats: [
      { type: 'and', filters: [{ id: 'explicit.stat_737908626', value: { min: 43 } }] },
      { type: 'count', value: { min: 1 }, filters: ids.map((id) => ({ id, value: { min: 31 } })) },
      { type: 'count', value: { min: 1 }, filters: [
        { id: 'explicit.stat_1727490735', value: { min: 22 } },
        { id: 'explicit.stat_2819922232', value: { min: 22 } },
      ] },
    ] } } })
    const criteria = { useBaseType: false, listedStatus: 'online' as const, modifiers: [{ id: source.modifiers[0].id, min: 30, max: 35 }] }
    const subset = project(entries.filter((entry) => entry.id !== ids[0]))
    expect(buildTradeQuery(subset, 'cn', criteria).query).toMatchObject({ query: { stats: [
      { type: 'count', value: { min: 1 }, filters: ids.slice(1).map((id) => ({ id, value: { min: 30, max: 35 } })) },
    ] } })
    expect(buildTradeQuery(snapshot, 'cn', criteria, 'find-better').query).toMatchObject({ query: { stats: [
      { type: 'weight', filters: [{ id: ids[0], value: { weight: 1 } }] },
    ] } })
    source.modifiers[0].tradeResolutions[0].resolvedBy = 'user-confirmed'
    source.modifiers[0].tradeResolutions[0].queryStatId = ids[2]
    expect(buildTradeQuery(project(entries), 'cn', criteria).query).toMatchObject({ query: { stats: [
      { type: 'and', filters: [{ id: ids[2], value: { min: 30, max: 35 } }] },
    ] } })
  })

  it('projects saved candidates through StatRulesTwo and checks the target realm', () => {
    const catalog = new XiletradeDataCatalog('public/data/xiletrade')
    const source = item(['14% increased Critical Hit Chance', '20% more Spell Fire Damage'])
    source.itemClass = 'Wand'
    const crit = source.modifiers[0]
    crit.localized = { 'zh-CN': { lines: ['暴击率提高 14%'], displayText: '暴击率提高 14%' } }
    crit.tradeResolutions = [{
      realm: 'global', status: 'ambiguous', resolvedBy: 'exact-text', source: 'explicit',
      candidateStatIds: ['explicit.stat_2375316951', 'explicit.stat_587431675'],
      valueTransform: 'identity', valueMode: 'numeric',
    }]
    const target = {
      realm: 'cn' as const, entries: catalog.get('zh-CN').entries.map(({ id, text }) => ({ id, text })),
      fetchedAt: '', payloadHash: '',
    }
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))
    const english = new XiletradeModifierMatcher(catalog.bundle('en'))
    const modifiers = projectTradeModifiers(source.modifiers, source, matcher, target, english)
    const snapshot = { ...source, modifiers }
    expect(createPriceCheckDraft(snapshot, 'cn').modifiers).toMatchObject([
      { searchable: true, currentValue: 14 },
      { searchable: true, currentValue: 20 },
    ])
    expect(buildTradeQuery(snapshot, 'cn', undefined, 'find-better').query).toMatchObject({
      query: { stats: [{ type: 'weight' }] }, sort: { 'statgroup.0': 'desc' },
    })
    const reduced = { ...target, entries: target.entries.filter((entry) => entry.id !== 'explicit.stat_587431675') }
    const projected = projectTradeModifiers(modifiers, source, matcher, reduced, english)
    expect(projected[0].tradeResolutions.find((r) => r.realm === 'cn')).toMatchObject({
      status: 'resolved', queryStatId: 'explicit.stat_2375316951',
    })
    expect(crit.tradeResolutions).toHaveLength(1)
  })

  it('does not combine different canonical effects or guesses from fuzzy matching', () => {
    const entries = ['explicit.stat_1', 'explicit.stat_2'].map((id) => ({ id, type: 'explicit', text: '#% increased Damage' }))
    const display = { locale: 'zh-CN' as const, entries, upstreamCommit: 'test', rules: [] }
    const canonical = { ...display, locale: 'en-US' as const, entries: [entries[0], { ...entries[1], text: '#% increased Fire Damage' }] }
    const source = item(['10% increased Damage', '10% increased Damag'])
    const catalog = { realm: 'cn' as const, entries, fetchedAt: '', payloadHash: '' }
    const matcher = new XiletradeModifierMatcher({ display, canonical })
    const context = { itemClass: 'Wand' }
    const different = projectTradeModifiers(source.modifiers, context, matcher, catalog)
    expect(createPriceCheckDraft({ ...source, modifiers: different }, 'cn').modifiers[0].searchable).toBe(false)
    const exact = new XiletradeModifierMatcher({ display, canonical: { ...canonical, entries } })
    const fuzzy = projectTradeModifiers(source.modifiers, context, exact, catalog)
    expect(createPriceCheckDraft({ ...source, modifiers: fuzzy }, 'cn').modifiers.map((mod) => mod.searchable))
      .toEqual([true, false])
  })

  it('builds numeric filters from both damage rolls and the sign of reduced stats', () => {
    const source = item(['Adds 147 to 220 Fire Damage', 'Adds 2 to 334 Lightning Damage', '-21% increased Presence Area of Effect'])
    const ids = ['explicit.stat_709508406', 'explicit.stat_3336890334', 'explicit.stat_101878827']
    const snapshot = ids.reduce((saved, id, index) => withResolution(saved, index, id, 'cn'), source)
    // The canonical snapshot carries just the first roll, while the original
    // game text still carries the tier annotations and the displayed magnitude.
    snapshot.modifiers[0].currentValues = [147]
    snapshot.modifiers[1].currentValues = [2]
    snapshot.modifiers[2].currentValues = [21]
    snapshot.modifiers[2].localized = { 'zh-CN': { displayText: '在场范围降低 21(30-20)%', lines: ['在场范围降低 21(30-20)%'] } }
    expect(createPriceCheckDraft(snapshot, 'cn').modifiers.map((mod) => mod.currentValue)).toEqual([183, 168, -21])
    expect(buildTradeQuery(snapshot, 'cn').query).toMatchObject({
      query: { stats: [{ filters: [
        { id: ids[0], value: { min: 183 } }, { id: ids[1], value: { min: 168 } }, { id: ids[2], value: { max: -21 } },
      ] }] },
    })
  })

  it('keeps fixed option IDs intact and does not submit a numeric range', () => {
    const resolved = withResolution(item(['Allocates Beef']), 0, 'enchant.stat_10|42', 'global', 'fixed-option')
    const built = buildTradeQuery(resolved, 'global')
    expect(built.query).toMatchObject({ query: { stats: [{ filters: [{ id: 'enchant.stat_10|42' }] }] } })
  })

  it('uses Tencent status and localized base type without rematching text', () => {
    const source = item(['+109 to maximum Life'])
    source.localized = { 'zh-CN': { name: '灾厄之壳', baseType: '专家咒术长袍' } }
    const resolved = withResolution(source, 0, 'explicit.stat_3299347043', 'cn')
    expect(buildTradeQuery(resolved, 'cn').query).toMatchObject({ query: {
      status: { option: 'securable' },
      stats: [{ filters: [{ id: 'explicit.stat_3299347043', value: { min: 109 } }] }],
    } })
    expect((buildTradeQuery(resolved, 'cn').query as { query: Record<string, unknown> }).query).not.toHaveProperty('type')
  })

  it('uses Xiletrade realm defaults when no listing status is supplied', () => {
    expect(buildTradeQuery(item([]), 'global').query).toMatchObject({ query: { status: { option: 'securable' } } })
    expect(buildTradeQuery(item([]), 'cn').query).toMatchObject({ query: { status: { option: 'securable' } } })
  })

  it('builds a PoB-style query from only the user-selected modifiers and ranges', () => {
    const source = item(['+109 to maximum Life', 'Unknown modifier'])
    source.tradeCategory = 'armour.chest'
    source.itemLevel = 82
    const resolved = withResolution(source, 0, 'explicit.stat_3299347043')
    const draft = createPriceCheckDraft(resolved, 'global')
    expect(draft.modifiers).toMatchObject([
      { id: 'explicit-0', searchable: true, currentValue: 109, sourceTags: ['explicit'] },
      { id: 'explicit-1', searchable: false },
    ])

    const built = buildTradeQuery(resolved, 'global', {
      listedStatus: 'available',
      useBaseType: false,
      itemLevelMin: 80,
      modifiers: [{ id: 'explicit-0', min: 100, max: 120 }],
    })

    expect(built).toMatchObject({ resolved: 1, unresolved: 0 })
    expect(built.query).toMatchObject({
      query: {
        status: { option: 'available' },
        stats: [{ filters: [{ id: 'explicit.stat_3299347043', value: { min: 100, max: 120 } }] }],
        filters: {
          type_filters: { filters: { category: { option: 'armour.chest' }, ilvl: { min: 80 } } },
        },
      },
    })
    expect((built.query as { query: Record<string, unknown> }).query).not.toHaveProperty('type')
  })

  it('maps Xiletrade item, equipment, state, and trade filters to Trade2 sections', () => {
    const source = item(['+109 to maximum Life'])
    source.tradeCategory = 'armour.chest'
    const resolved = withResolution(source, 0, 'explicit.stat_3299347043')
    const built = buildTradeQuery(resolved, 'global', {
      listedStatus: 'online',
      useBaseType: false,
      modifiers: [{ id: 'explicit-0' }],
      xiletrade: {
        rarity: 'rare',
        itemLevel: { min: 80, max: 86 },
        quality: { min: 20 },
        requiredLevel: { max: 70 },
        equipment: {
          armour: { min: 500 },
          energyShield: { min: 100, max: 300 },
          damagePerSecond: { min: 250 },
          runeSockets: { min: 2 },
        },
        misc: { corrupted: 'false', fractured: 'true' },
        trade: { price: { max: 10, currency: 'exalted' }, indexed: '3days' },
      },
    })
    expect(built.query).toMatchObject({ query: {
      filters: {
        type_filters: { disabled: false, filters: {
          category: { option: 'armour.chest' },
          rarity: { option: 'rare' },
          ilvl: { min: 80, max: 86 },
          quality: { min: 20 },
        } },
        req_filters: { filters: { lvl: { max: 70 } } },
        equipment_filters: { filters: { ar: { min: 500 }, es: { min: 100, max: 300 }, dps: { min: 250 }, rune_sockets: { min: 2 } } },
        misc_filters: { filters: { corrupted: { option: 'false' }, fractured_item: { option: 'true' } } },
        trade_filters: { disabled: false, filters: { price: { max: 10, option: 'exalted' }, indexed: { option: '3days' }, sale_type: { option: 'priced' } } },
      },
    } })
  })

  it('retains canonical item text for checker-side weapon metrics', () => {
    const source = item(['+109 to maximum Life'])
    source.rawText = ['Rarity: RARE', 'Doom Shell', 'Expert Hexer Robe', '+109 to maximum Life'].join('\n')
    expect(createPriceCheckDraft(source, 'global').rawText).toBe(source.rawText)
  })

  it('uses Xiletrade priced sale type by default', () => {
    const built = buildTradeQuery(item([]), 'global')
    expect(built.query).toMatchObject({ query: { filters: { trade_filters: { filters: { sale_type: { option: 'priced' } } } } } })
  })

  it('projects waystone filters into Xiletrade map filters', () => {
    const source = item([])
    source.baseType = 'Waystone (Tier 16)'
    source.tradeCategory = 'map.waystone'
    const built = buildTradeQuery(source, 'global', {
      listedStatus: 'online', useBaseType: true, modifiers: [],
      xiletrade: {
      itemLevel: { min: 16, max: 16 },
      map: {
          itemRarity: { min: 20 }, packSize: { min: 15 }, rareMonsters: { min: 20 },
          magicMonsters: { min: 10 }, bonus: { min: 100 }, revives: { min: 1 },
        },
      },
    })
    expect(built.query).toMatchObject({ query: {
      type: 'Waystone (Tier 16)',
        filters: {
          type_filters: { filters: { category: { option: 'map.waystone' } } },
          map_filters: { disabled: false, filters: {
          map_iir: { min: 20 }, map_packsize: { min: 15 }, map_rare_monsters: { min: 20 },
          map_magic_monsters: { min: 10 }, map_bonus: { min: 100 }, map_revives: { min: 1 },
        } },
      },
    } })
  })

  it('fixes unique searches to their name and base type', () => {
    const unique = item([])
    unique.rarity = 'UNIQUE'
    unique.name = 'Svalinn'
    unique.baseType = 'Runemastered Crucible Tower Shield'
    const built = buildTradeQuery(unique, 'global', {
      listedStatus: 'online', useBaseType: false, modifiers: [],
    })
    expect(built.query).toMatchObject({ query: {
      name: 'Svalinn', type: 'Runemastered Crucible Tower Shield', status: { option: 'online' }, stats: [],
    } })
  })

  it('retries a global unique search without an unknown item name', async () => {
    const submitted: unknown[] = []
    const manager = {
      search: async (_realm: string, _leagueId: string, query: unknown) => {
        submitted.push(query)
        if (submitted.length === 1) throw new OfficialTradeRequestError(400, 'Unknown item name')
        return { id: 'fallback-search', total: 3, result: [] }
      },
      rememberGeneratedSearch: () => undefined,
    } as unknown as MarketViewManager
    const cache = {
      get: async () => ({ realm: 'global' as const, fetchedAt: '2026-08-04T00:00:00.000Z', payloadHash: 'test-catalog', entries: [] }),
    } as unknown as TradeReferenceDataCache
    const unique = item([])
    unique.rarity = 'UNIQUE'
    unique.name = 'Legacy Unique Name'
    unique.baseType = 'Diamond'

    const result = await new OfficialTradeProvider(manager, cache, undefined, (_realm, source) => source).search(
      'global', 'Standard', unique,
      { listedStatus: 'securable', useBaseType: true, modifiers: [] },
    )

    expect(result.searchId).toBe('fallback-search')
    expect((submitted[0] as { query: Record<string, unknown> }).query.name).toBe('Legacy Unique Name')
    expect((submitted[1] as { query: Record<string, unknown> }).query).not.toHaveProperty('name')
  })

  it('keeps the lightweight fallback distinct from a price check', () => {
    const resolved = withResolution(item(['+109 to maximum Life']), 0, 'explicit.stat_3299347043')
    const built = buildTradeQuery(resolved, 'global', {
      listedStatus: 'online', useBaseType: false, modifiers: [{ id: 'explicit-0' }],
    }, 'find-better')
    expect(built.query).toMatchObject({ query: {
      stats: [{ type: 'weight', value: { min: 0 }, filters: [{ id: 'explicit.stat_3299347043', value: { weight: 1 } }] }],
    }, sort: { 'statgroup.0': 'desc' } })
    expect((built.query as { query: Record<string, unknown> }).query).not.toHaveProperty('name')
  })

  it('keeps Xiletrade identity in a weighted replacement search', () => {
    const unique = withResolution(item(['+109 to maximum Life']), 0, 'explicit.stat_3299347043')
    unique.rarity = 'UNIQUE'
    unique.name = 'Alpha\'s Howl'
    unique.baseType = 'Secutor Casque'
    unique.tradeCategory = 'armour.helmet'
    const built = buildTradeQuery(unique, 'global', {
      listedStatus: 'online', useBaseType: false, modifiers: [{ id: 'explicit-0' }],
    }, 'find-better')
    const query = (built.query as { query: Record<string, unknown> }).query
    expect(query).toMatchObject({
      name: 'Alpha\'s Howl', type: 'Secutor Casque',
      filters: { type_filters: { filters: { category: { option: 'armour.helmet' }, rarity: { option: 'unique' } } } },
      stats: [{ type: 'weight' }],
    })
  })

  it('follows Xiletrade automatic base-search routing by item flag', () => {
    const uniqueWeapon = item([])
    uniqueWeapon.rarity = 'UNIQUE'
    uniqueWeapon.name = 'Svalinn'
    uniqueWeapon.baseType = 'Runemastered Crucible Tower Shield'
    uniqueWeapon.tradeCategory = 'armour.shield'
    expect(buildTradeQuery(uniqueWeapon, 'global').query).toMatchObject({ query: {
      name: 'Svalinn', type: 'Runemastered Crucible Tower Shield',
      filters: { type_filters: { filters: { category: { option: 'armour.shield' }, rarity: { option: 'unique' } } } },
    } })

    const normalWeapon = item([])
    normalWeapon.rarity = 'NORMAL'
    normalWeapon.baseType = 'Expert Quarterstaff'
    normalWeapon.tradeCategory = 'weapon.warstaff'
    expect(buildTradeQuery(normalWeapon, 'global').query).toMatchObject({ query: {
      type: 'Expert Quarterstaff',
      filters: { type_filters: { filters: { category: { option: 'weapon.warstaff' }, rarity: { option: 'normal' } } } },
    } })

    const rareWeapon = item([])
    rareWeapon.rarity = 'RARE'
    rareWeapon.baseType = 'Expert Quarterstaff'
    rareWeapon.tradeCategory = 'weapon.warstaff'
    const rareQuery = (buildTradeQuery(rareWeapon, 'global').query as { query: Record<string, unknown> }).query
    expect(rareQuery).toMatchObject({
      type: 'Expert Quarterstaff',
      filters: { type_filters: { filters: { category: { option: 'weapon.warstaff' }, rarity: { option: 'rare' } } } },
    })

    const skillWeapon = item([])
    skillWeapon.rarity = 'RARE'
    skillWeapon.baseType = 'Expert Wand'
    skillWeapon.tradeCategory = 'weapon.wand'
    expect(buildTradeQuery(skillWeapon, 'global').query).toMatchObject({ query: { type: 'Expert Wand' } })

    const specialBase = item([])
    specialBase.rarity = 'RARE'
    specialBase.baseType = 'Stygian Vise'
    specialBase.tradeCategory = 'accessory.belt'
    expect(buildTradeQuery(specialBase, 'global').query).toMatchObject({ query: { type: 'Stygian Vise' } })

    const nexusGloves = item([])
    nexusGloves.rarity = 'RARE'
    nexusGloves.baseType = 'Nexus Gloves'
    nexusGloves.tradeCategory = 'armour.gloves'
    expect(buildTradeQuery(nexusGloves, 'global').query).toMatchObject({ query: { type: 'Nexus Gloves' } })

    const foilUnique = item([])
    foilUnique.rarity = 'UNIQUEFOIL'
    foilUnique.name = 'Foil Relic'
    foilUnique.baseType = 'Expert Quarterstaff'
    foilUnique.tradeCategory = 'weapon.warstaff'
    expect(buildTradeQuery(foilUnique, 'global').query).toMatchObject({ query: {
      name: 'Foil Relic', type: 'Expert Quarterstaff',
      filters: { type_filters: { filters: { rarity: { option: 'uniquefoil' } } } },
    } })
  })

  it('does not broaden Xiletrade base routing to unrelated item classes', () => {
    const rareCrossbow = item([])
    rareCrossbow.rarity = 'RARE'
    rareCrossbow.baseType = 'Expert Crossbow'
    rareCrossbow.tradeCategory = 'weapon.crossbow'
    const query = (buildTradeQuery(rareCrossbow, 'global').query as { query: Record<string, unknown> }).query
    expect(query).not.toHaveProperty('type')
    expect(query).toMatchObject({
      filters: { type_filters: { filters: {
        category: { option: 'weapon.crossbow' }, rarity: { option: 'rare' },
      } } },
    })

    const uncutGem = item([])
    uncutGem.rarity = 'NORMAL'
    uncutGem.itemClass = 'Uncut Gems'
    uncutGem.tradeCategory = ''
    uncutGem.baseType = 'Uncut Skill Gem'
    const uncutQuery = (buildTradeQuery(uncutGem, 'global', {
      listedStatus: 'online', useBaseType: false, itemLevelMin: 3, modifiers: [],
    }).query as { query: Record<string, unknown> }).query
    expect(uncutQuery).toHaveProperty('type', 'Uncut Skill Gem')
    expect(uncutQuery).not.toHaveProperty('filters.map_filters')
    expect(uncutQuery).not.toHaveProperty('filters.misc_filters.filters.gem_level')
    expect(uncutQuery).toMatchObject({ filters: { type_filters: { filters: { ilvl: { min: 3 } } } } })

    const charm = item([])
    charm.rarity = 'NORMAL'
    charm.itemClass = 'Charms'
    charm.tradeCategory = ''
    charm.baseType = 'Stellar Charm'
    const charmQuery = (buildTradeQuery(charm, 'global').query as { query: Record<string, unknown> }).query
    expect(charmQuery).not.toHaveProperty('filters.map_filters')
    expect(charmQuery).not.toHaveProperty('filters.misc_filters.filters.gem_level')
  })

  it('lets an explicit Any rarity override Xiletrade automatic rarity', () => {
    const source = item([])
    source.tradeCategory = 'armour.chest'
    const query = (buildTradeQuery(source, 'global', {
      listedStatus: 'online', useBaseType: false, modifiers: [],
      xiletrade: { rarity: 'any' },
    }).query as { query: Record<string, unknown> }).query
    expect(query).toMatchObject({ filters: { type_filters: { filters: { category: { option: 'armour.chest' } } } } })
    expect(query).not.toMatchObject({ filters: { type_filters: { filters: { rarity: expect.anything() } } } })
  })

  it('routes waystone and area levels like JsonDataTwoFactory', () => {
    const waystone = item([])
    waystone.rarity = 'NORMAL'
    waystone.baseType = 'Waystone (Tier 16)'
    waystone.tradeCategory = 'map.waystone'
    waystone.itemLevel = 16
    expect(buildTradeQuery(waystone, 'global', {
      listedStatus: 'online', useBaseType: false, itemLevelMin: 16, modifiers: [],
    }).query).toMatchObject({ query: {
      type: 'Waystone (Tier 16)',
      filters: { type_filters: { filters: { rarity: { option: 'nonunique' } } } },
    } })

    const logbook = item([])
    logbook.rarity = 'NORMAL'
    logbook.itemClass = 'Logbook'
    logbook.tradeCategory = ''
    logbook.itemLevel = 80
    const query = buildTradeQuery(logbook, 'global', {
      listedStatus: 'online', useBaseType: false, itemLevelMin: 80, modifiers: [],
    }).query
    expect(query).toMatchObject({ query: {
      filters: {
        type_filters: { filters: { rarity: { option: 'nonunique' } } },
        misc_filters: { filters: { area_level: { min: 80 } } },
      },
    } })

    const gem = item([])
    gem.rarity = 'NORMAL'
    gem.itemClass = 'Skill Gems'
    gem.tradeCategory = 'gem'
    gem.baseType = 'Spark'
    gem.itemLevel = 20
    expect(buildTradeQuery(gem, 'global', {
      listedStatus: 'online', useBaseType: false, itemLevelMin: 20, modifiers: [],
    }).query).toMatchObject({ query: {
      type: 'Spark',
      filters: {
        type_filters: { filters: { category: { option: 'gem' }, rarity: { option: 'normal' } } },
        misc_filters: { filters: { gem_level: { min: 20 } } },
      },
    } })
  })

  it('combines legacy item-level input with Xiletrade item-state filters', () => {
    const source = item(['+109 to maximum Life'])
    source.tradeCategory = 'armour.chest'
    const resolved = withResolution(source, 0, 'explicit.stat_3299347043')
    const built = buildTradeQuery(resolved, 'global', {
      listedStatus: 'online',
      useBaseType: false,
      itemLevelMin: 80,
      modifiers: [{ id: 'explicit-0' }],
      xiletrade: { misc: { corrupted: 'false' } },
    })
    expect(built.query).toMatchObject({ query: {
      filters: {
        type_filters: { filters: { ilvl: { min: 80 } } },
        misc_filters: { filters: { corrupted: { option: 'false' } } },
      },
    } })
  })

  it('replaces generated identity filters in a weighted query override with Xiletrade routing', async () => {
    const submitted: unknown[] = []
    const manager = {
      fetchStats: async () => ({ result: [{ entries: [] }] }),
      search: async (_realm: string, _leagueId: string, query: unknown) => {
        submitted.push(query)
        return {
          id: 'weighted-search',
          total: 21,
          result: Array.from({ length: 20 }, (_, index) => `candidate-${index}`),
        }
      },
      rememberGeneratedSearch: () => undefined,
    } as unknown as MarketViewManager
    const cache = {
      get: async () => ({
        realm: 'global' as const,
        fetchedAt: '2026-08-04T00:00:00.000Z',
        payloadHash: 'test-catalog',
        entries: [],
      }),
    } as unknown as TradeReferenceDataCache
    const provider = new OfficialTradeProvider(manager, cache, undefined, (_realm, source) => source)
    await provider.search(
      'global',
      'League',
      item([]),
      {
        listedStatus: 'online',
        useBaseType: false,
        modifiers: [],
        findBetter: {
          sortBy: 'weight',
          statWeights: [],
          includeCorrupted: true,
          includeMirrored: true,
          runeBehavior: 'copy-current',
          anointBehavior: 'copy-current',
        },
      },
      'find-better',
      {
        query: {
          query: {
            name: 'Alpha\'s Howl',
            type: 'Secutor Casque',
            status: { option: 'online' },
            stats: [{ type: 'weight', value: { min: 1 }, filters: [] }],
            filters: {
              type_filters: { filters: { category: { option: 'armour.helmet' }, rarity: { option: 'nonunique' }, ilvl: { min: 70 }, damage: { min: 999 } } },
              req_filters: { filters: { lvl: { max: 86 }, str: { min: 100 } } },
              equipment_filters: { filters: { rune_sockets: { min: 2 }, crit: { min: 10 } } },
              misc_filters: { filters: { stack_size: { min: 2 } } },
              trade_filters: { filters: { price: { max: 4 }, account: { input: 'seller' } } },
            },
          },
          sort: { 'statgroup.0': 'desc' },
        },
      },
    )
    const submittedRoot = (submitted[0] as { query: Record<string, unknown> }).query
    expect(submittedRoot).not.toHaveProperty('name')
    expect(submittedRoot).not.toHaveProperty('type')
    expect(submittedRoot).toMatchObject({
      filters: {
        type_filters: { filters: { rarity: { option: 'rare' } } },
        req_filters: { filters: { lvl: { max: 86 } } },
        equipment_filters: { filters: { rune_sockets: { min: 2 } } },
        trade_filters: { filters: { price: { max: 4 }, sale_type: { option: 'priced' } } },
      },
      stats: [{ type: 'weight' }],
    })
    expect(JSON.stringify(submittedRoot)).not.toMatch(/damage|str|crit|stack_size|account/)
  })

  it('matches PoB2 weighted threshold adjustment and bounded candidate batches', async () => {
    const searches: unknown[] = []
    const remembered: unknown[] = []
    const manager = {
      fetchStats: async () => ({ result: [{ entries: [] }] }),
      search: async (_realm: string, _leagueId: string, query: unknown) => {
        searches.push(query)
        if (searches.length === 1) {
          return { id: 'first-search', total: 10000, result: Array.from({ length: 30 }, (_, index) => `first-${index}`) }
        }
        return { id: 'final-search', total: 25, result: Array.from({ length: 25 }, (_, index) => `final-${index}`) }
      },
      fetchListings: async () => ({ result: [{ item: { pseudoMods: ['Sum: 100'] } }] }),
      rememberGeneratedSearch: (_realm: string, _leagueId: string, id: string, query: unknown) => remembered.push({ id, query }),
    } as unknown as MarketViewManager
    const cache = {
      get: async () => ({
        realm: 'global' as const,
        fetchedAt: '2026-08-04T00:00:00.000Z',
        payloadHash: 'test-catalog',
        entries: [],
      }),
    } as unknown as TradeReferenceDataCache
    const provider = new OfficialTradeProvider(manager, cache, undefined, (_realm, source) => source)
    const result = await provider.search(
      'global',
      'League',
      item(['+109 to maximum Life']),
      { listedStatus: 'online', useBaseType: false, modifiers: [] },
      'find-better',
      {
        query: {
          query: {
            status: { option: 'online' },
            stats: [{ type: 'weight', value: { min: 10 }, filters: [{ id: 'explicit.stat_life', value: { weight: 1 } }] }],
          },
          sort: { 'statgroup.0': 'desc' },
        },
        resolved: 1,
      },
    )

    expect(searches).toHaveLength(2)
    expect((searches[1] as { query: { stats: [{ value: { min: number } }] } }).query.stats[0].value.min).toBe(55)
    expect(result.searchId).toBe('final-search')
    expect(result.listingIds).toHaveLength(20)
    expect(remembered).toHaveLength(1)
  })

  it('uses the configured Fetch Pages limit for weighted candidates', async () => {
    const manager = {
      fetchStats: async () => ({ result: [{ entries: [] }] }),
      search: async () => ({
        id: 'fetch-pages-search',
        total: 45,
        result: Array.from({ length: 45 }, (_, index) => `candidate-${index}`),
      }),
      rememberGeneratedSearch: () => undefined,
    } as unknown as MarketViewManager
    const cache = {
      get: async () => ({
        realm: 'global' as const,
        fetchedAt: '2026-08-04T00:00:00.000Z',
        payloadHash: 'test-catalog',
        entries: [],
      }),
    } as unknown as TradeReferenceDataCache
    const result = await new OfficialTradeProvider(manager, cache, undefined, (_realm, source) => source).search(
      'global',
      'League',
      item([]),
      {
        listedStatus: 'online',
        useBaseType: false,
        modifiers: [],
        findBetter: {
          sortBy: 'weight',
          statWeights: [],
          fetchPages: 3,
          includeCorrupted: true,
          includeMirrored: true,
          runeBehavior: 'copy-current',
          anointBehavior: 'copy-current',
        },
      },
      'find-better',
      {
        query: {
          query: {
            status: { option: 'online' },
            stats: [{ type: 'weight', value: { min: 1 }, filters: [] }],
          },
          sort: { 'statgroup.0': 'desc' },
        },
      },
    )

    expect(result.listingIds).toHaveLength(30)
  })

  it('does not fall back to a type-only search when the official API rejects detailed stats', async () => {
    const calls: unknown[] = []
    const manager = {
      fetchStats: async () => ({ result: [{ entries: [{ id: 'explicit.stat_life', text: '# to maximum Life' }] }] }),
      search: async (_realm: string, _leagueId: string, query: unknown) => {
        calls.push(query)
        throw new OfficialTradeRequestError(400, 'invalid query')
      },
      rememberGeneratedSearch: (_realm: string, _leagueId: string, _searchId: string, query: unknown) => calls.push(query),
    } as unknown as MarketViewManager
    const cache = {
      get: async () => ({
        realm: 'global' as const,
        fetchedAt: '2026-08-04T00:00:00.000Z',
        payloadHash: 'test-catalog',
        entries: [{ id: 'explicit.stat_life', text: '# to maximum Life' }],
      }),
    } as unknown as TradeReferenceDataCache
    const search = new OfficialTradeProvider(
      manager,
      cache,
      undefined,
      (_realm, source) => withResolution(source, 0, 'explicit.stat_life'),
    ).search('global', 'Runes of Aldur', item(['+109 to maximum Life']))

    await expect(search).rejects.toThrow('invalid query')
    expect(calls).toHaveLength(1)
  })

})
