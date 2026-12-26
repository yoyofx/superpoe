import { describe, expect, it } from 'vitest'
import { buildMarketStatScopeData, marketModSpawnWeight, resolveMarketStatScope, scopeMarketStatCandidates,
  type MarketStatScopeData, type PobScopeMod, type PobScopeSource } from './marketStatScope'
import { loadMarketStatScopes } from '../../electron/marketStatScopeCatalog'
import { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog'
import { ItemTranslationIndex } from '../../electron/itemTranslationIndex'
import { resolveMarketStatTiers } from './marketStatTiers'
import type { OfficialMarketCandidate } from './marketOfficialSuggestions'

const mod = (keys: string[], weights: number[], hashes: string[], lines = ['test']): PobScopeMod =>
  ({ weightKey: keys, weightVal: weights, hashes, lines })
const row = (id: string): OfficialMarketCandidate => ({ key: id, field: 'stats', value: id, source: 'same', text: 'same', group: id.split('.')[0] })
const context = (type: string, name?: string) => ({ category: '', rarity: '', item: { type, name, unique: Boolean(name) } })

describe('market item to official stat scope', () => {
  it('honours ordered zero exclusions and weight multipliers', () => {
    const base = { tags: { wand: true, no_fire: true, default: true } }
    expect(marketModSpawnWeight(base, mod(['no_fire', 'wand', 'default'], [0, 1, 0], []))).toBe(0)
    expect(marketModSpawnWeight(base, { ...mod(['wand'], [2], []), weightMultiplierKey: ['default'], weightMultiplierVal: [50] })).toBe(1)
  })

  it('joins full IDs, keeps implicit and explicit distinct and never guesses ambiguous text', () => {
    const source: PobScopeSource = {
      bases: { 'Test Amulet': { type: 'Amulet', tags: { amulet: true }, implicit: '+(5-7) to all Attributes' } },
      mods: { ModItem: [mod(['amulet'], [1], ['100'], ['+(10-20) to Life'])] },
      exclusive: [mod([], [], ['200'], ['+(5-7) to all Attributes']), mod([], [], ['300'], ['+(50-100) to all Attributes'])],
      uniques: ['Test Unique\nTest Amulet\nImplicits: 1\n+(5-7) to all Attributes\n+(50-100) to all Attributes\n10% increased mystery'],
    }
    const data = buildMarketStatScopeData(source, [
      ['explicit.stat_100', '+(10-20) to Life'],
      ['implicit.stat_200', '+(5-7) to all Attributes'],
      ['explicit.stat_300', '+(50-100) to all Attributes'],
      ['explicit.stat_400', '#% increased mystery'],
      ['explicit.stat_401', '#% increased mystery'],
    ],
      [(name) => name === 'Test Amulet' ? '测试项链' : name === 'Test Unique' ? '测试暗金' : name])
    expect(data.uniques[0].ids).toEqual(['implicit.stat_200', 'explicit.stat_300'])
    expect(data.uniques[0].complete).toBe(false)
    const scope = resolveMarketStatScope(context('测试项链', '测试暗金'), data)
    expect(scope.kind).toBe('unique')
    const rows = ['implicit.stat_200', 'explicit.stat_200', 'explicit.stat_300', 'explicit.stat_400'].map(row)
    expect(scopeMarketStatCandidates(rows, scope).map((entry) => entry.value)).toEqual(['implicit.stat_200', 'explicit.stat_300'])
    expect(scopeMarketStatCandidates(rows, scope, true)).toEqual(rows)
    expect(rows).toHaveLength(4)
  })

  it('uses category unions and falls back to all for unknown identities', () => {
    const data: MarketStatScopeData = { aliases: [], uniques: [], bases: [
      { name: 'Wand', category: 'weapon.wand', ids: ['explicit.stat_1'], complete: true },
      { name: 'Sceptre', category: 'weapon.sceptre', ids: ['explicit.stat_2'], complete: true },
      { name: 'Belt', category: 'accessory.belt', ids: ['explicit.stat_3'], complete: true },
    ] }
    expect(resolveMarketStatScope({ category: 'weapon.caster', rarity: '' }, data).ids).toEqual(['explicit.stat_1', 'explicit.stat_2'])
    expect(resolveMarketStatScope(context('Unknown'), data).kind).toBe('unknown')
    expect(scopeMarketStatCandidates([row('explicit.stat_3')], resolveMarketStatScope(context('Unknown'), data))).toHaveLength(1)
    expect(resolveMarketStatScope(context('Wand'), data).ids).toEqual(['explicit.stat_1'])
    expect(resolveMarketStatScope({ ...context('Wand'), rarity: 'normal' }, data).ids).toEqual([])
  })

  it('selects current variants and matches multiline properties through their own trade hash descriptions', () => {
    const data = buildMarketStatScopeData({
      bases: { Diamond: { type: 'Jewel', tags: { jewel: true } } },
      mods: {},
      exclusive: [{ ...mod([], [], ['10', '20'], ['first line', 'second line']), descriptions: [['10', ['first line']], ['20', ['second line']]] },
        mod([], [], ['30'], ['(0-150)% increased Effect\ncontaining Magic Jewels'])],
      uniques: ['Current Jewel\nDiamond\nVariant: Pre 0.4.0\nVariant: Current\n{variant:1}Unmatched legacy line\n{variant:2}first line',
        'Multiline Jewel\nDiamond\n(0-150)% increased Effect\ncontaining Magic Jewels'],
    }, [
      ['explicit.stat_10', 'first line'],
      ['explicit.stat_20', 'second line'],
      ['explicit.stat_30', '(0-150)% increased Effect\ncontaining Magic Jewels'],
    ])
    expect(data.uniques[0].ids).toEqual(['explicit.stat_10'])
    expect(data.uniques[0].complete).toBe(true)
    expect(data.uniques[1].ids).toEqual(['explicit.stat_30'])
    expect(data.uniques[1].complete).toBe(true)
  })

  it('unions all current variants across independent groups while excluding historical variants', () => {
    const data = buildMarketStatScopeData({
      bases: { 'Test Armour': { type: 'Body Armour', tags: { armour: true } } },
      mods: {},
      exclusive: [mod([], [], ['10'], ['old explicit']), mod([], [], ['20'], ['current explicit']),
        mod([], [], ['30'], ['spirit explicit']), mod([], [], ['40'], ['life explicit']),
        mod([], [], ['50'], ['shared implicit'])],
      uniques: ['Multi Variant\nTest Armour\nHas Alt Variant: true\nHas Alt Variant Two: true\n'
        + 'Selected Variant: 2\nSelected Alt Variant: 4\nSelected Alt Variant Two: 5\n'
        + 'Variant: Old (Pre 0.4.0)\nVariant: Current\nVariant: Spirit (Pre 0.2.0)\nVariant: Spirit\nVariant: Life\n'
        + 'Requires Level 60\nImplicits: 1\nshared implicit\n{variant:1}old explicit\n'
        + '{variant:2}current explicit\n{variant:4}spirit explicit\n{variant:5}life explicit'],
    }, [
      ['implicit.stat_50', 'shared implicit'],
      ['explicit.stat_10', 'old explicit'],
      ['explicit.stat_20', 'current explicit'],
      ['explicit.stat_30', 'spirit explicit'],
      ['explicit.stat_40', 'life explicit'],
    ])
    expect(data.uniques[0].complete).toBe(true)
    expect(new Set(data.uniques[0].ids)).toEqual(new Set(['implicit.stat_50', 'explicit.stat_20',
      'explicit.stat_30', 'explicit.stat_40']))
  })

  it('completes exclusive official option pools without expanding shared pools', () => {
    const data = buildMarketStatScopeData({
      bases: { Diamond: { type: 'Jewel', tags: { jewel: true } } },
      mods: {},
      exclusive: [],
      uniques: ['Solo\nDiamond\nFirst option', 'Shared A\nDiamond\nFirst shared', 'Shared B\nDiamond\nSecond shared'],
    }, [
      ['explicit.stat_1|1', 'First option'],
      ['explicit.stat_1|2', 'Second option'],
      ['explicit.stat_1|3', 'Third official option'],
      ['explicit.stat_2|1', 'First shared'],
      ['explicit.stat_2|2', 'Second shared'],
    ])
    const ids = (name: string) => data.uniques.find((entry) => entry.name === name)!.ids
    expect(ids('Solo')).toEqual(['explicit.stat_1|1', 'explicit.stat_1|2', 'explicit.stat_1|3'])
    expect(ids('Shared A')).toEqual(['explicit.stat_2|1'])
    expect(ids('Shared B')).toEqual(['explicit.stat_2|2'])
  })

  it('maps randomly granted option pools to every matching official option', () => {
    const data = buildMarketStatScopeData({
      bases: { Diamond: { type: 'Jewel', tags: { jewel: true } } },
      mods: {},
      exclusive: [],
      uniques: ['Pale Test\nDiamond\n'
        + 'Grants a random Lesser Affinity\n'
        + 'Grants a random Moderate Affinity\n'
        + 'Grants (0-1) random Greater Affinity'],
    }, [
      ['explicit.stat_1|1', 'Grants Lesser Menace Affinity'],
      ['explicit.stat_1|2', 'Grants Lesser Aegis Affinity'],
      ['explicit.stat_2|1', 'Grants Moderate Horde Affinity'],
      ['explicit.stat_2|2', 'Grants Moderate Molten Affinity'],
      ['explicit.stat_3|1', 'Grants Greater Arcana Affinity'],
      ['explicit.stat_3|2', 'Grants Greater Glacial Affinity'],
    ])
    expect(data.uniques[0].complete).toBe(true)
    expect(new Set(data.uniques[0].ids)).toEqual(new Set([
      'explicit.stat_1|1', 'explicit.stat_1|2', 'explicit.stat_2|1', 'explicit.stat_2|2',
      'explicit.stat_3|1', 'explicit.stat_3|2',
    ]))
  })

  it('associates runic uniques strictly by original base, preserves actual fixed stats and prefers exact records', () => {
    const base = { type: 'Amulet', tags: { amulet: true } }
    const rune = { ...base, tags: { amulet: true, runeforged: true }, implicit: '+(7-9) to Strength' }
    const data = buildMarketStatScopeData({
      bases: { Amber: { ...base, implicit: '+(5-7) to Strength' },
        'Runeforged Amber': rune, 'Runemastered Amber': rune, Other: base },
      baseVariants: { 'Runemastered Amber': [rune, { ...rune, implicit: '+(10-15) to Dexterity' }] },
      mods: { ModItem: [mod(['runeforged', 'amulet'], [1, 0], ['999'])] },
      exclusive: [mod([], [], ['10'], ['+(5-7) to Strength']), mod([], [], ['20'], ['+(7-9) to Strength']),
        mod([], [], ['30'], ['+(10-15) to Dexterity']), mod([], [], ['40'], ['+(50-100) to maximum Life'])],
      uniques: ['Golden\nAmber\nImplicits: 2\n+(5-7) to Strength\nGrants Skill: Level (1-20) Test Skill\n+(50-100) to maximum Life',
        'Exact\nAmber\n+(50-100) to maximum Life', 'Exact\nRuneforged Amber\n+(10-15) to Dexterity'],
    }, [
      ['implicit.stat_10', '+(5-7) to Strength'],
      ['implicit.stat_20', '+(7-9) to Strength'],
      ['implicit.stat_30', '+(10-15) to Dexterity'],
      ['explicit.stat_30', '+(10-15) to Dexterity'],
      ['explicit.stat_40', '+(50-100) to maximum Life'],
      ['skill.test', 'Grants Skill: Level # Test Skill'],
    ], [(name) => ({
      'Runemastered Amber': '符文师匠琥珀', Golden: '黄金',
    })[name] || name])
    const scope = resolveMarketStatScope(context('符文师匠琥珀', '黄金'), data)
    expect(scope.kind).toBe('unique')
    expect(scope.complete).toBe(true)
    expect(new Set(scope.ids)).toEqual(new Set(['explicit.stat_40', 'skill.test', 'implicit.stat_20', 'implicit.stat_30']))
    expect(scope.ids).not.toContain('explicit.stat_999')
    expect(resolveMarketStatScope(context('Runeforged Amber', 'Golden'), data).ids).toContain('implicit.stat_20')
    expect(resolveMarketStatScope(context('Runeforged Amber', 'Exact'), data).ids).toEqual(['explicit.stat_30'])
    expect(resolveMarketStatScope(context('Other', 'Golden'), data).kind).toBe('unknown')
    expect(resolveMarketStatScope(context('Runemastered Other', 'Golden'), data).kind).toBe('unknown')
    const legacy = resolveMarketStatScope(context('Runemastered Amber', 'Golden'), { ...data,
      bases: data.bases.filter((entry) => entry.name !== 'Runemastered Amber') })
    expect(legacy.kind).toBe('unique')
    expect(legacy.complete).toBe(false)
    expect(legacy.ids).toContain('explicit.stat_40')
    expect(resolveMarketStatScope(context('Runemastered Amber', 'Unknown'), data).kind).toBe('unknown')
    expect(resolveMarketStatScope({ ...context('Runemastered Amber'), rarity: 'unique' }, data).ids).toContain('explicit.stat_40')
    const baseScope = resolveMarketStatScope(context('Runemastered Amber'), data)
    expect(baseScope.complete).toBe(false)
    expect(baseScope.ids).not.toContain('explicit.stat_999')
    expect(baseScope.ids).toEqual(['implicit.stat_20', 'implicit.stat_30'])
    expect(resolveMarketStatScope({ ...context('Runemastered Amber'), rarity: 'normal' }, data).ids).toEqual(['implicit.stat_20', 'implicit.stat_30'])
  })

  it('resolves the current base of uniques with variant-tagged base lines', () => {
    const data = buildMarketStatScopeData({ bases: {
      Old: { type: 'One Hand Mace', tags: {} }, Current: { type: 'One Hand Mace', tags: {} },
    }, mods: {}, exclusive: [mod([], [], ['10'], ['current property'])],
    uniques: ['Stars\nVariant: Legacy\nVariant: Current\n{variant:1}Old\n{variant:2}Current\n{variant:1}old property\n{variant:2}current property'],
    }, [['explicit.stat_10', 'current property']])
    expect(data.uniques).toEqual([{ name: 'Stars', base: 'Current', category: 'weapon.onemace', ids: ['explicit.stat_10'], complete: true }])
  })

  it('supplements PoB with missing 1.0 uniques from the bundled PoE2DB catalog', async () => {
    const data = await loadMarketStatScopes('public/pob-lua/Data', [
      ['explicit.stat_1867001943|12', 'Grants Lesser Menace Affinity'],
      ['explicit.stat_3850797892|1', 'Grants Moderate Molten Affinity'],
      ['explicit.stat_2541588780|1', 'Grants Greater Molten Affinity'],
    ], [], 'public/data/poe2db-unique-catalog.json')
    const scope = resolveMarketStatScope(context('Diamond', "Pale Sovereign's Demand"), data)
    expect(scope.kind).toBe('unique')
    expect(scope.complete).toBe(true)
    expect(scope.ids).toHaveLength(97)
    expect(scope.ids).toContain('explicit.stat_1867001943|12')
    expect(scope.ids).toContain('explicit.stat_3850797892|1')
    expect(scope.ids).toContain('explicit.stat_2541588780|1')
  })

  it('evaluates production PoB data and reproduces the researched base/unique mappings', async () => {
    const catalog = new XiletradeDataCatalog('public/data/xiletrade')
    const descriptors = catalog.get('en-US').entries.map((entry): [string,string] => [entry.id, entry.text])
    const translations = new ItemTranslationIndex('public/data/Translate/zh-rCN')
    const data = await loadMarketStatScopes('public/pob-lua/Data', descriptors, [(name) => translations.toChinese(name) || name])
    const counts: Record<string, number> = { 'Amber Amulet': 33, 'Azure Amulet': 33, 'Rusted Cuirass': 17,
      'Leather Vest': 17, 'Tattered Robe': 17, 'Withered Wand': 20, 'Bone Wand': 19, 'Attuned Wand': 30 }
    for (const [name, count] of Object.entries(counts)) {
      expect(data.bases.find((entry) => entry.name === name)?.ids.filter((id) => id.startsWith('explicit.')), name).toHaveLength(count)
    }
    const life = 'explicit.stat_3299347043'
    const beltContext = { ...context('Heavy Belt'), rarity: 'rare' }
    const beltTiers = resolveMarketStatTiers(beltContext, resolveMarketStatScope(beltContext, data), data, 'explicit.stat_4080418644')
    expect(beltTiers[0]).toMatchObject({ tier: 1, min: 34, max: 36, level: 81 })
    expect(beltTiers[1]).toMatchObject({ tier: 2, min: 31, max: 33, level: 74 })
    const amuletContext = { ...context('Amber Amulet'), rarity: 'rare' }
    expect(resolveMarketStatTiers(amuletContext, resolveMarketStatScope(amuletContext, data), data, 'explicit.stat_4080418644')[0])
      .toMatchObject({ tier: 1, min: 31, max: 33, level: 74 })
    const hunter = resolveMarketStatScope(context('Heavy Belt', 'Headhunter'), data)
    expect(hunter.ids).toHaveLength(6)
    expect(hunter.ids).toContain(life)
    expect(resolveMarketStatScope(context('Crude Bow', 'Widowhail'), data).ids).toEqual(['explicit.stat_1200678966'])
    const astramentis = resolveMarketStatScope(context('Stellar Amulet', 'Astramentis'), data)
    expect(astramentis.ids).toContain('explicit.stat_1379411836')
    expect(astramentis.ids).not.toContain('explicit.stat_2897413282')
    const anvil = resolveMarketStatScope(context('Bloodstone Amulet', 'The Anvil'), data)
    expect(anvil.ids).toContain('explicit.stat_2866361420')
    expect(anvil.ids).not.toContain('explicit.stat_1062208444')
    const morior = resolveMarketStatScope(context('Grand Regalia', 'Morior Invictus'), data)
    expect(morior.kind).toBe('unique')
    expect(morior.complete).toBe(true)
    expect(morior.ids).toContain('explicit.stat_4163415912')
    expect(morior.ids).toContain('explicit.stat_150391334')
    expect(morior.ids).toContain('explicit.stat_1036267537')
    expect(morior.ids).toContain('explicit.stat_3523867985')
    expect(morior.ids).not.toContain('explicit.stat_313223231')
    const megalomaniac = resolveMarketStatScope(context('Diamond', 'Megalomaniac'), data)
    expect(megalomaniac.kind).toBe('unique')
    expect(megalomaniac.complete).toBe(true)
    expect(megalomaniac.ids!.length).toBeGreaterThan(0)
    expect(megalomaniac.ids!.every((id) => id.startsWith('enchant.stat_2954116742|'))).toBe(true)
    expect(megalomaniac.ids).not.toContain('explicit.stat_2954116742')
    const heart = resolveMarketStatScope(context('Diamond', 'Heart of the Well'), data)
    expect(heart.kind).toBe('unique')
    expect(heart.complete).toBe(true)
    expect(heart.ids!.length).toBeGreaterThan(0)
    expect(heart.ids!.every((id) => id.startsWith('desecrated.'))).toBe(true)
    const unborn = resolveMarketStatScope(context('Ravenous Staff', 'The Unborn Lich'), data)
    expect(unborn.kind).toBe('unique')
    expect(unborn.ids!.some((id) => id.startsWith('desecrated.'))).toBe(true)
    expect(unborn.ids).not.toContain('explicit.stat_1772929282')
    const flesh = resolveMarketStatScope(context('Diamond', 'Flesh Crucible'), data)
    expect(flesh.kind).toBe('unique')
    expect(flesh.ids).toContain('explicit.stat_3831171903|37')
    expect(flesh.ids).toContain('explicit.stat_3831171903|17')
    expect(flesh.ids!.filter((id) => id.startsWith('explicit.stat_3831171903|'))).toHaveLength(38)
    expect(flesh.complete).toBe(true)
    const pale = resolveMarketStatScope(context('Diamond', "Pale Sovereign's Demand"), data)
    expect(pale.kind).toBe('unique')
    expect(pale.complete).toBe(true)
    expect(pale.ids).toHaveLength(97)
    expect(pale.ids).toContain('explicit.stat_1867001943|12')
    const fromNothing = resolveMarketStatScope(context('Diamond', 'From Nothing'), data)
    expect(fromNothing.kind).toBe('unique')
    expect(fromNothing.ids).toContain('explicit.stat_2422708892|59451')
    expect(fromNothing.ids).toContain('explicit.stat_2422708892|55208')
    expect(fromNothing.ids).not.toContain('explicit.stat_2422708892|14226')
    expect(fromNothing.ids!.filter((id) => id.startsWith('explicit.stat_2422708892|'))).toHaveLength(38)
    const prism = resolveMarketStatScope(context('Diamond', 'Prism of Belief'), data)
    expect(prism.kind).toBe('unique')
    expect(prism.ids).toContain('explicit.stat_448592698|65')
    expect(prism.ids).toContain('explicit.stat_448592698|64')
    expect(prism.ids).toContain('explicit.stat_448592698|249')
    expect(prism.ids!.filter((id) => id.startsWith('explicit.stat_448592698|'))).toHaveLength(301)
    for (const name of ['Against the Darkness', 'Grip of Kulemak', 'Loreweave']) {
      const entry = data.uniques.find((candidate) => candidate.name === name)!
      const scope = resolveMarketStatScope(context(entry.base!, name), data)
      expect(scope.ids, name).toEqual(entry.ids)
      expect(scope.complete, name).toBe(true)
    }
    // Bundled official descriptors are the reproducible baseline.
    const official = new Set(descriptors.map(([id]) => id))
    for (const name of ['Headhunter', 'Widowhail', 'Astramentis', 'The Anvil']) {
      for (const id of data.uniques.find((entry) => entry.name === name)!.ids) expect(official.has(id), `${name}: ${id}`).toBe(true)
    }
    const twister = resolveMarketStatScope(context('符文师匠畸变巨锤', '扭曲天穹'), data)
    expect(twister.kind).toBe('unique')
    expect(twister.complete).toBe(true)
    expect(twister.ids).toContain('skill.starborn_onslaught')
    expect(twister.ids).toContain('implicit.stat_2544540062') // additional Fissure
    expect(twister.ids).toContain('implicit.stat_473429811') // Freeze Buildup
    expect(twister.ids).toContain('explicit.stat_1683568809')
    expect(twister.ids!.filter((id) => id.startsWith('explicit.'))).toHaveLength(7)
    const enItems = (catalog.get('en-US').items || []).flatMap((group) => group.entries)
    const samples = ['Twisted Empyrean', 'Waistgate', 'Blackbraid', "Atziri's Acuity", "Alpha's Howl", 'Seeing Stars',
      'Hand of Wisdom and Action', 'Pillar of the Caged God', 'Matsya']
    for (const name of samples) {
      const items = enItems.filter((item) => item.name === name && /^(Runeforged|Runemastered) /.test(item.type))
      expect(items.length, name).toBeGreaterThan(0)
      for (const item of items) {
        const scope = resolveMarketStatScope(context(item.type, name), data)
        expect(scope.kind, `${name} ${item.type}`).toBe('unique')
        const chineseScope = resolveMarketStatScope(context(translations.toChinese(item.type) || item.type,
          translations.toChinese(name) || name), data)
        expect(chineseScope.ids, `Chinese identity: ${name} ${item.type}`).toEqual(scope.ids)
        const original = resolveMarketStatScope(context(item.type.replace(/^(Runeforged|Runemastered) /, ''), name), data)
        expect(scope.ids!.filter((id) => id.startsWith('explicit.'))).toEqual(original.ids!.filter((id) => id.startsWith('explicit.')))
        for (const locale of ['en-US', 'zh-CN'] as const) {
          const rows = catalog.get(locale).entries.map((entry) => row(entry.id))
          expect(scopeMarketStatCandidates(rows, scope).length, `${locale} ${name}`).toBeGreaterThan(0)
        }
      }
    }
    const runic = enItems.filter((item) => item.name && /^(Runeforged|Runemastered) /.test(item.type))
    const unresolved = runic.filter((item) => data.bases.some((base) =>
      base.name === item.type.replace(/^(?:Runeforged|Runemastered) /, ''))
      && resolveMarketStatScope(context(item.type, item.name), data).kind === 'unknown')
    // The official catalog includes historical base variants that PoB no longer
    // identifies under those bases. Keep their scopes unknown instead of guessing.
    const historicalBases = new Set([
      'Beetlebite|Runemastered Velour Shoes',
      'Irongrasp|Runemastered Vagabond Armour',
      'Killjoy|Runemastered Linen Wraps',
      'Pragmatism|Runemastered Explorer Armour',
      'Rathpith Globe|Runemastered Plumed Focus',
      "Voll's Protector|Runemastered Ironclad Vestments",
      "Zerphi's Serape|Runemastered Scalper's Jacket",
    ])
    expect(unresolved.map(({ name, type }) => `${name}|${type}`).sort()).toEqual([...historicalBases].sort())
  })
})
