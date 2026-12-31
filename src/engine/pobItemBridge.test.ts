import { describe, expect, it } from 'vitest'
import { canonicalToLegacySnapshot, normalizePobItemForLua, PobItemBridge, type NormalizedPobItem } from '../../electron/pobItemBridge'
import { buildTradeQuery, createPriceCheckDraft, projectTradeModifiers } from '../../electron/tradeService'
import { XiletradeDataCatalog, XiletradeModifierMatcher } from '../../electron/xiletradeDataCatalog'
import path from 'node:path'
import type { PobLuaService } from '../../electron/pobLuaService'

function normalized(text: string): NormalizedPobItem {
  return {
    item: { format: 'pob2-item', raw: text },
    view: {
      rarity: 'UNIQUE',
      name: 'Runeseeker\'s Call',
      baseType: 'Runic Fork',
      modifiers: [{
        id: 'implicit-0',
        displayOrder: 0,
        group: 'implicit',
        sourceTags: ['implicit'],
        text,
        tradeStatIds: ['skill.the_stars_answer'],
      }],
    },
  }
}

describe('PoB item trade snapshot conversion', () => {
  it('projects Lua-normalized PoB modifiers through Xiletrade', async () => {
    const lua = {
      normalizeItem: async () => ({
        success: true,
        item: { format: 'pob2-item' as const, raw: 'Rarity: RARE\nEmpyrean Cry\nSinister Quarterstaff' },
        view: {
          rarity: 'RARE', name: 'Empyrean Cry', baseType: 'Sinister Quarterstaff', itemClass: 'Quarterstaff',
          modifiers: [{
            id: 'explicit-0', displayOrder: 0, group: 'explicit' as const, sourceTags: [],
            text: '25% increased Attack Speed', tradeStatIds: [],
          }],
        },
      }),
    } as unknown as PobLuaService
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const result = await new PobItemBridge(lua, catalog).normalize('Rarity: RARE\nEmpyrean Cry\nSinister Quarterstaff')

    expect(result.view).toMatchObject({ itemClass: 'Quarterstaff', tradeCategory: 'weapon.warstaff' })
    expect(result.view.modifiers[0]).toMatchObject({ tradeStatIds: ['explicit.stat_210067635'], tradeValue: 25 })
    expect(result.item.tradeDataVersion).toMatch(/^xiletrade:/)
  })

  it('resolves saved spell damage candidates when pricing an existing item', () => {
    const saved = normalized('20% more Spell Damage')
    saved.view.baseType = 'Withered Wand'
    saved.view.tradeCategory = 'weapon.wand'
    const modifier = saved.view.modifiers[0]
    modifier.group = 'explicit'
    modifier.sourceTags = []
    modifier.tradeValue = 20
    modifier.tradeStatIds = ['explicit.stat_2886964002', 'explicit.stat_3217704906', 'explicit.stat_586295982']
    const snapshot = canonicalToLegacySnapshot(saved, saved.view, 'cn')
    const catalog = new XiletradeDataCatalog('public/data/xiletrade')
    snapshot.modifiers = projectTradeModifiers(snapshot.modifiers, snapshot, new XiletradeModifierMatcher(catalog.bundle('en')), {
      realm: 'cn', entries: catalog.get('zh-CN').entries.map(({ id, text }) => ({ id, text })), fetchedAt: '', payloadHash: '',
    })
    expect(snapshot.modifiers[0].tradeResolutions[0]).toMatchObject({
      status: 'resolved', queryStatId: 'explicit.stat_2886964002',
    })
    expect(snapshot.modifiers[0].currentValues).toEqual([20])
    expect(createPriceCheckDraft(snapshot, 'cn').modifiers[0]).toMatchObject({ searchable: true, currentValue: 20, alternativeCount: 3 })
    expect(buildTradeQuery(snapshot, 'cn').query).toMatchObject({
      query: { stats: [{ type: 'count', value: { min: 1 }, filters: [
        { id: 'explicit.stat_2886964002', value: { min: 20 } },
        { id: 'explicit.stat_3217704906', value: { min: 20 } },
        { id: 'explicit.stat_586295982', value: { min: 20 } },
      ] }] },
    })
    expect(modifier.tradeStatIds).toHaveLength(3)
  })

  it('recovers a range-only stat from a saved PoB modifier with no trade ID', () => {
    const saved = normalized('(47-51)% more Spell Damage')
    saved.view.itemClass = 'Wand'
    saved.view.baseType = 'Withered Wand'
    saved.view.tradeCategory = 'weapon.wand'
    const modifier = saved.view.modifiers[0]
    modifier.group = 'explicit'
    modifier.sourceTags = ['explicit']
    modifier.tradeStatIds = []
    modifier.localized = { 'zh-CN': '法术伤害总增 (47-51)%' }
    const snapshot = canonicalToLegacySnapshot(saved, saved.view, 'cn')
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    snapshot.modifiers = projectTradeModifiers(snapshot.modifiers, snapshot, new XiletradeModifierMatcher(catalog.bundle('zh-CN')), {
      realm: 'cn', entries: catalog.get('zh-CN').entries.map(({ id, text }) => ({ id, text })), fetchedAt: '', payloadHash: '',
    })
    expect(snapshot.modifiers[0]).toMatchObject({ currentValues: [], tierRanges: [{ min: 47, max: 51 }] })
    expect(createPriceCheckDraft(snapshot, 'cn').modifiers[0]).toMatchObject({
      searchable: true, valueMode: 'numeric', alternativeCount: 3,
    })
    expect(createPriceCheckDraft(snapshot, 'cn').modifiers[0]).not.toHaveProperty('currentValue')
    const criteria = { useBaseType: false, listedStatus: 'online' as const, modifiers: [{ id: modifier.id, min: 31, max: 42 }] }
    expect(buildTradeQuery(snapshot, 'cn', criteria).query).toMatchObject({
      query: { stats: [{ type: 'count', value: { min: 1 }, filters: [
        { id: 'explicit.stat_2886964002', value: { min: 31, max: 42 } },
        { id: 'explicit.stat_3217704906', value: { min: 31, max: 42 } },
        { id: 'explicit.stat_586295982', value: { min: 31, max: 42 } },
      ] }] },
    })
    expect(buildTradeQuery(snapshot, 'cn').query).toMatchObject({
      query: { stats: [{ type: 'count', value: { min: 1 }, filters: [
        { id: 'explicit.stat_2886964002' }, { id: 'explicit.stat_3217704906' }, { id: 'explicit.stat_586295982' },
      ] }] },
    })
  })

  it('normalizes legacy item wording before Lua parsing', () => {
    const raw = [
      'Rarity: MAGIC',
      'Arcane',
      'Diamond',
      'Implicits: 0',
      'Cold Resistance is +10%',
      '16% increased Critical Strike Chance for Spells',
    ].join('\n')

    expect(normalizePobItemForLua(raw)).toContain('+10% to Cold Resistance')
    expect(normalizePobItemForLua(raw)).toContain('16% increased Critical Hit Chance for Spells')
    expect(normalizePobItemForLua(raw)).not.toContain('Critical Strike Chance for Spells')
  })

  it('infers granted skill levels as numeric price-check values', () => {
    const snapshot = canonicalToLegacySnapshot(normalized('Grants Skill: Level 19 The Stars Answer'), undefined, 'cn')
    expect(snapshot.modifiers[0]).toMatchObject({
      valueMode: 'numeric',
      currentValues: [19],
    })
    expect(snapshot.modifiers[0].tradeResolutions[0].valueMode).toBe('numeric')
  })

  it('keeps granted skills without a level as presence-only values', () => {
    const snapshot = canonicalToLegacySnapshot(normalized('Grants Skill: Raise Shield'), undefined, 'cn')
    expect(snapshot.modifiers[0]).toMatchObject({ valueMode: 'presence', currentValues: [] })
  })
})
