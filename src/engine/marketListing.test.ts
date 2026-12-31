import { describe, expect, it, vi } from 'vitest'
import { applyMarketListingPreview, convertOfficialMarketListing, normalizeMarketListing } from '../../electron/marketListing'

describe('official market listing normalization', () => {
  it('stores official stat hashes, fixed options, modifier groups and listing price', () => {
    const result = normalizeMarketListing({ result: [{
      id: 'listing_1234',
      item: {
        rarity: 'RARE', name: 'Doom Shell', baseType: 'Expert Hexer Robe', ilvl: 81,
        properties: [{ name: 'Quality', values: [['+20%', 1]] }],
        implicitMods: ['Grants Skill: Level 20 Test'],
        explicitMods: ['+109 to maximum Life', 'Fire Resistance is 35%'],
        craftedMods: ['+22 to Strength'],
        pseudoMods: ['Sum: 1103', {text:'Sum: 1043'}],
        extended: {
          hashes: {
            implicit: [['implicit.stat_100', [0]]],
            explicit: [['explicit.stat_3299347043', [0]], ['explicit.stat_200|3', [1]]],
            crafted: [['explicit.stat_300', [0]]],
          },
          mods: { explicit: [{ tier: 'Tier 1', magnitudes: [{ min: 100, max: 109 }] }, {}] },
        },
      },
      listing: { indexed: '2026-07-29T00:00:00Z', price: { amount: 2.5, currency: 'divine' } },
    }] }, {
      realm: 'global', listingId: 'listing_1234', queryId: 'query_5678',
      sourceUrl: 'https://www.pathofexile.com/trade2/search/poe2/Standard/query_5678',
    })

    expect(result.source).toMatchObject({ leagueId: 'Standard', price: { amount: 2.5, currency: 'divine' } })
    expect(result.item.preview.quality).toBe(20)
    expect(result.item.preview.modifiers.map((modifier) => modifier.group)).toEqual(['implicit', 'explicit', 'explicit', 'explicit'])
    expect(result.item.preview.modifiers[1].tradeResolutions[0]).toMatchObject({
      queryStatId: 'explicit.stat_3299347043', baseStatId: 'explicit.stat_3299347043', status: 'resolved',
    })
    expect(result.item.preview.modifiers[2].tradeResolutions[0]).toMatchObject({
      queryStatId: 'explicit.stat_200|3', baseStatId: 'explicit.stat_200', optionId: '3', valueMode: 'fixed-option', status: 'resolved',
    })
    expect(result.item.preview.modifiers[2].currentValues).toEqual([])
    expect(result.item.preview.modifiers[3].sourceTags).toEqual(['crafted'])
    expect(result.item.raw).toContain('+109 to maximum Life')
    expect(result.item.raw).not.toContain('Sum:')
    expect(result.item.preview.properties).toBeUndefined()
    expect(result.item.preview.requirements).toBeUndefined()
  })

  it('keeps the current modifier value separate from its embedded tier range', () => {
    const result = normalizeMarketListing({ result: [{
      id: 'listing_1234',
      item: {
        rarity: 'RARE', name: 'Doom Shell', baseType: 'Expert Hexer Robe',
        explicitMods: ['39 (30-40)% increased Attack Speed'],
        extended: { hashes: { explicit: [['explicit.stat_attack_speed', [0]]] } },
      },
      listing: { price: { amount: 1, currency: 'chaos' } },
    }] }, {
      realm: 'global', listingId: 'listing_1234',
      sourceUrl: 'https://www.pathofexile.com/trade2/search/poe2/Standard/query_5678',
    })

    expect(result.item.preview.modifiers[0].currentValues).toEqual([39])
  })

  it('generates PoB affixes from legacy trade wording and keeps the original rolls', () => {
    const explicitMods = [
      'Adds 10 to 16 Cold damage to Attack',
      '20% reduced Attributes Requirements',
      '39 (30-40)% increased Attack Speed',
      'LifeLeech 8.64% of Physical Damage as Life',
      '+12% to Resistances',
      '+14% to Resistances',
      'Adds (1-5) to (6-10) Cold damage to Attacks',
      '26% increased Evasion and EnergyShield',
    ]
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'RARE', name: 'Fixture', baseType: 'Desolate Crossbow', explicitMods,
      extended: { hashes: { explicit: [['explicit.stat_55876295', [3]], ['explicit.stat_2901986750', [4]]] } },
    } }] }, {
      realm: 'global', listingId: 'listing_1234',
      sourceUrl: 'https://www.pathofexile.com/trade2/search/poe2/Standard/query_5678',
    })

    expect(result.item.raw.split('\n').slice(-8)).toEqual([
      'Adds 10 to 16 Cold damage to Attacks',
      '20% reduced Attribute Requirements',
      '39% increased Attack Speed',
      'Leeches 8.64% of Physical Damage as Life',
      '+12% to all Elemental Resistances',
      '+14% to Resistances',
      'Adds (1-5) to (6-10) Cold damage to Attacks',
      '26% increased Evasion and Energy Shield',
    ])
    expect(result.source.display?.modifiers).toEqual(explicitMods)
    expect(result.item.preview.modifiers[2].currentValues).toEqual([39])
  })

  it('keeps complete official item properties, requirements, object modifiers and new modifier groups', () => {
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'RARE', name: 'Doom Shell', baseType: 'Expert Hexer Robe', ilvl: 81,
      properties: [
        { name: 'Armour', values: [['120', 0]] },
        { name: 'Quality', values: [['+20%', 1]] },
      ],
      requirements: [
        { name: 'Level', values: [['65', 0]] },
        { name: 'Strength', values: [['90', 0]] },
      ],
      implicitMods: [{ description: 'Grants Skill: Level 20 Test' }],
      utilityMods: ['Uses 10 charges'],
      explicitMods: ['+109 to maximum Life'],
    }, listing: { price: { amount: 1, currency: 'divine' } } }] }, {
      realm: 'global', listingId: 'listing_1234',
      sourceUrl: 'https://www.pathofexile.com/trade2/search/poe2/Standard/query_5678',
    })

    expect(result.item.preview.properties).toEqual([{ key: 'Armour', values: ['120'] }])
    expect(result.item.preview.requirements).toEqual([
      { key: 'Level', values: ['65'] },
      { key: 'Strength', values: ['90'] },
    ])
    expect(result.item.preview.modifiers.map((modifier) => modifier.original.displayText)).toEqual([
      'Grants Skill: Level 20 Test', '+109 to maximum Life', 'Uses 10 charges',
    ])
    expect(result.item.raw).toContain('Uses 10 charges')
  })

  it('keeps duplicate official candidates ambiguous instead of selecting one', () => {
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'MAGIC', baseType: 'Ring', explicitMods: ['Test'],
      extended: { hashes: { explicit: [['explicit.stat_1', [0]], ['explicit.stat_2', [0]]] } },
    } }] }, {
      realm: 'cn', listingId: 'listing_1234', sourceUrl: 'https://poe.game.qq.com/trade2/search/poe2/Standard/query_5678',
    })
    expect(result.item.preview.modifiers[0].tradeResolutions[0]).toMatchObject({
      status: 'ambiguous', candidateStatIds: ['explicit.stat_1', 'explicit.stat_2'],
    })
  })

  it('normalizes Tencent object modifiers with localized descriptions, hashes and embedded tiers', () => {
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'RARE', name: '巨龙 神袍', baseType: '懦夫护甲',
      implicitMods: ['[Flask|药剂]的魔力回复提高 20%'],
      explicitMods: [{
        description: '+128 [Armour|护甲]', hash: 'stat.explicit.stat_809229260',
        mods: [{ name: '电镀的', tier: 'P6', level: 33, magnitudes: [{ min: '108', max: '140' }] }],
      }],
      extended: { hashes: { explicit: [['explicit.stat_wrong', [0]]] } },
    } }] }, {
      realm: 'cn', listingId: 'listing_1234', queryId: 'query_5678',
      sourceUrl: 'https://poe.game.qq.com/trade2/search/poe2/Standard/query_5678',
    }, (value) => value === '懦夫护甲' ? 'Dastard Armour' : undefined, (value) => ({
      '药剂的魔力回复提高 20%': '20% increased Mana Recovery from Flasks',
      '+128 护甲': '+128 to Armour',
    }[value]))

    expect(result.item.preview.modifiers.map((modifier) => modifier.original.displayText)).toEqual(['药剂的魔力回复提高 20%', '+128 护甲'])
    expect(result.item.preview.modifiers[1]).toMatchObject({
      affixKind: 'prefix', tier: { name: '电镀的', rank: 6, level: 33 }, tierRanges: [{ min: 108, max: 140 }],
      tradeResolutions: [{ queryStatId: 'explicit.stat_809229260', status: 'resolved' }],
    })
    expect(result.item.raw).toContain('Dastard Armour')
    expect(result.item.raw).toContain('+128 to Armour')
  })

  it('never writes an untranslated CN rare name into PoB raw', () => {
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'RARE', name: '\u66b4\u6012 \u4e4b\u672f', baseType: '\u795e\u5723\u957f\u6756', explicitMods: [],
    } }] }, {
      realm: 'cn', listingId: 'listing_1234', sourceUrl: 'https://poe.game.qq.com/trade2/search/poe2/Standard/query_5678',
    }, (value) => ({ '\u66b4\u6012 \u4e4b\u672f': 'Wrath Spell', '\u795e\u5723\u957f\u6756': 'Sanctified Staff' }[value]))

    expect(result.item.raw).toContain('Wrath Spell\nSanctified Staff')
    expect(result.item.raw).not.toMatch(/[\u3400-\u9fff?]/)
  })

  it('recovers placeholder modifier text from the official stat hash', () => {
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'UNIQUE', name: 'Mageblood', baseType: 'Utility Belt',
      explicitMods: ['?????? (??????-??????) 继承'],
      extended: { hashes: { explicit: [['explicit.stat_264262054|4', [0]]] } },
    } }] }, {
      realm: 'cn', listingId: 'listing_1234', sourceUrl: 'https://poe.game.qq.com/trade2/search/poe2/Standard/query_5678',
    }, undefined, undefined, (id) => id === 'explicit.stat_264262054|4'
      ? { displayText: '钻石 继承', canonicalText: 'Legacy of Diamond' }
      : undefined)

    expect(result.item.preview.modifiers[0].original.displayText).toBe('钻石 继承')
    expect(result.item.raw).toContain('Legacy of Diamond')
  })

  it('preserves radius jewel metadata needed by PoB replacement calculations', () => {
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'UNIQUE', name: 'From Nothing', baseType: 'Diamond', ilvl: 82, limit: 1,
      properties: [{ name: 'Radius', values: [['Small', 0]] }],
      explicitMods: ['Passives in Radius of Eldritch Battery can be Allocated without being connected to your tree'],
    } }] }, {
      realm: 'global', listingId: 'listing_1234',
      sourceUrl: 'https://www.pathofexile.com/trade2/search/poe2/Standard/query_5678',
    })

    expect(result.item.raw).toContain('Limited to: 1')
    expect(result.item.raw).toContain('Radius: Small')
  })

  it('persists the Find Better target slot on a market source', () => {
    const result = normalizeMarketListing({ result: [{ id: 'listing_1234', item: {
      rarity: 'RARE', name: 'Doom Shell', baseType: 'Expert Hexer Robe', explicitMods: [],
    } }] }, {
      realm: 'global', listingId: 'listing_1234', slotName: 'Body Armour',
      runeBehavior: 'remove', anointBehavior: 'keep',
      sourceUrl: 'https://www.pathofexile.com/trade2/search/poe2/Standard/query_5678',
    })

    expect(result.source).toMatchObject({ slotName: 'Body Armour', runeBehavior: 'remove', anointBehavior: 'keep' })
  })
})


describe('official hashes and socketed augments', () => {
  const ref = {
    listingId: 'listing_1234', realm: 'cn' as const,
    sourceUrl: 'https://poe.game.qq.com/trade2/search/poe2/Standard/query_5678',
  }

  it('uses direct IDs, keeps merged and negative rolls, and ignores contributor positions', async () => {
    const translateCnStat = vi.fn()
    const form = (text: string, limits: Array<[number | '#', number | '#']>, rules: Array<{ k: string; v: number }> = []) => ({ text, limits, rules })
    const getPobData = vi.fn(async () => ({ forms: {
      '2974417149': [form('{0}% increased Spell Damage', [[1, '#']])],
      '222': [form('{0}% increased Attribute Requirements', [[1, '#']]), form('{0}% reduced Attribute Requirements', [['#', -1]], [{ k: 'negate', v: 1 }])],
      '333': [form('Adds {0} to {1} Cold Damage', [[1, '#'], [1, '#']])],
    }, options: {} }))
    const result = await convertOfficialMarketListing({ result: [{ id: ref.listingId, item: {
      rarity: 'Rare', baseType: 'Sanctified Staff', name: 'Fixture',
      explicitMods: [
        { hash: 'stat.explicit.stat_2974417149', description: '法术伤害提高 198%', mods: [
          { tier: 'P1', magnitudes: [{ min: 100, max: 120 }] }, { magnitudes: [{ min: 78, max: 90 }] },
        ] },
        { hash: 'stat.explicit.stat_222', description: '属性需求降低 15%', mods: [{ magnitudes: [{ min: -20, max: -10 }] }] },
        { hash: 'stat.explicit.stat_333', description: '附加 10（8–12）-16（14–20） 冰霜伤害', mods: [{ magnitudes: [{ min: 8, max: 12 }, { min: 14, max: 20 }] }] },
        { description: 'Prefix01' },
      ],
      extended: { hashes: { explicit: [['explicit.stat_999', [0, 3]]] } },
    } }] }, ref, { getPobData, translateCnStat })

    expect(getPobData).toHaveBeenCalledWith({ statHashes: ['2974417149', '222', '333'], optionIds: [], socketedItemRaw: undefined })
    expect(result.item.raw.split('Implicits: 0\n')[1]).toBe('198% increased Spell Damage\n15% reduced Attribute Requirements\nAdds 10 to 16 Cold Damage\nPrefix01')
    expect(result.item.preview.modifiers[0]).toMatchObject({ currentValues: [198], tier: { rank: 1 }, tradeResolutions: [{ queryStatId: 'explicit.stat_2974417149' }] })
    expect(result.item.preview.modifiers[1].tradeResolutions[0].valueTransform).toBe('negate')
    expect(result.item.preview.modifiers[2].currentValues).toEqual([10, 16])
    expect(result.item.preview.modifiers[3].tradeResolutions[0].candidateStatIds).toEqual([])
    expect(translateCnStat).toHaveBeenCalledExactlyOnceWith('Prefix01')
  })

  it('keeps the empty socket and rune order and attaches IDs after PoB reorders the rune lines', async () => {
    const life = 'Bonded: +40 to maximum Life'
    const defences = '18% increased Armour, Evasion and Energy Shield'
    const result = await convertOfficialMarketListing({ result: [{ id: ref.listingId, item: {
      rarity: 'Unique', baseType: 'Bone Raiment', name: 'Necromantle',
      sockets: [{ group: 0, type: 'rune' }, { group: 1, type: 'rune' }, { group: 2, type: 'rune' }],
      socketedItems: [
        { socket: 2, baseType: '高级钢铁符文' },
        { socket: 0, baseType: '高级幻象符文' },
        // The trade API also reports granted skills here without a socket index.
        { baseType: 'Starborn Onslaught', typeLine: 'Starborn Onslaught' },
      ],
      runeMods: [
        { hash: 'stat.rune.stat_3523867985', description: '护甲、闪避和能量护盾提高 18%' },
        { hash: 'stat.rune.stat_2280525771', description: '[ShamanOnlyMods|羁绊]： +40 生命上限' },
      ],
    } }] }, ref, {
      translateRune: (name) => ({ '高级钢铁符文': 'Greater Iron Rune', '高级幻象符文': 'Greater Vision Rune' }[name]),
      translateCnStat: (text) => text === '+40 生命上限' ? '+40 to maximum Life' : undefined,
      getPobData: async ({ socketedItemRaw }) => {
        expect(socketedItemRaw).toContain('Sockets: S S S\nRune: Greater Vision Rune\nRune: None\nRune: Greater Iron Rune')
        return { forms: {
          '3523867985': [{ text: '{0}% increased Armour, Evasion and Energy Shield', limits: [[1, '#']], rules: [] }],
        }, options: {}, runeLines: [life, defences] }
      },
    })
    expect(result.item.raw).toContain('Rune: None\nRune: Greater Iron Rune\nImplicits: 2')
    expect(result.item.raw.match(/Bonded:/g)).toHaveLength(1)
    const normalized = {
      item: { format: 'pob2-item' as const, raw: result.item.raw },
      view: {
        rarity: 'UNIQUE', name: 'Necromantle', baseType: 'Bone Raiment', corrupted: false, identified: true,
        modifiers: [life, defences].map((text, displayOrder) => ({
          id: String(displayOrder), displayOrder, group: 'rune' as const, sourceTags: ['rune' as const], text, tradeStatIds: [],
        })),
      },
    }
    applyMarketListingPreview(normalized, result)
    expect(normalized.view.modifiers).toMatchObject([
      { tradeStatIds: ['rune.stat_2280525771'], localized: { 'zh-CN': '羁绊： +40 生命上限' } },
      { tradeStatIds: ['rune.stat_3523867985'] },
    ])
  })
})
