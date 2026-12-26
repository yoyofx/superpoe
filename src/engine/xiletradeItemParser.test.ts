import { describe, expect, it } from 'vitest'
import { applyXiletradeParseEvidence, applyXiletradeParsingRules, looksLikeGameClipboardItem, parseXiletradeItemText, XILETRADE_UPSTREAM_COMMIT } from '../../electron/xiletradeItemParser'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { detectItemRawLanguage, ItemTranslationIndex } from '../../electron/itemTranslationIndex'
import { resolveXiletradeItemQueryRouting, XiletradeDataCatalog, XiletradeModifierMatcher } from '../../electron/xiletradeDataCatalog'

const language = {
  locale: 'zh-CN' as const,
  toEnglish(value: string) {
    return ({ '仇恨 神力': 'Hate Power', '符文宏伟护腕': 'Runed Grand Bracers' } as Record<string, string>)[value]
  },
  statToEnglish() { return undefined },
}

describe('Xiletrade-compatible game item parser', () => {
  it('recognizes game clipboard text without Item Class and leaves PoB rune headers intact', () => {
    const input = [
      'Rarity: Rare', 'Onslaught Relic', 'Warmonger Bow', '--------',
      'Sockets: S S S', '--------', 'Item Level: 81', '--------',
      'Adds 9 to 15 Cold Damage (rune)', 'Bonded: 30% increased Freeze Buildup (rune)',
    ].join('\r\n')
    expect(looksLikeGameClipboardItem(input)).toBe(true)
    const parsed = parseXiletradeItemText(input, { language: { ...language, locale: 'en' } })
    expect(parsed.raw.match(/^Rune:.*$/gm)).toEqual(['Rune: Unknown', 'Rune: Unknown', 'Rune: Unknown'])
    expect(parsed.raw).toContain('Bonded: 30% increased Freeze Buildup')
    expect(looksLikeGameClipboardItem(`Item Class: Bows\n${parsed.raw}`)).toBe(false)
  })

  it('resolves the real CN sceptre with the vendored Xiletrade FiltersTwo catalog', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))
    const raw = readFileSync(path.join(process.cwd(), 'docs', 'price-check-fixtures', 'zh-CN', '01-rare-sceptre.txt'), 'utf8')
    const result = parseXiletradeItemText(raw, {
      language: { locale: 'zh-CN', toEnglish: () => 'Translated', statToEnglish: () => undefined },
      canonicalizeStat: (text, group, itemClass, nextLine) => matcher.match(text, group, itemClass, nextLine),
      parsingRules: catalog.get('zh-CN').rules,
      upstreamCommit: catalog.get('zh-CN').upstreamCommit,
    })

    expect(result.unresolved).toEqual([])
    expect(result.evidence.modifiers).toHaveLength(9)
    expect(result.evidence.modifiers.find((modifier) => modifier.original.displayText.includes('攻击速度'))?.queryStatId)
      .toBe('explicit.stat_210067635')
    expect(result.evidence.modifiers.every((modifier) => modifier.status === 'resolved')).toBe(true)
    expect(result.view).toMatchObject({
      rarity: 'RARE',
      baseType: 'Translated',
      modifiers: expect.arrayContaining([expect.objectContaining({ tradeStatIds: ['explicit.stat_210067635'] })]),
    })
  })

  it('normalizes bracket tags and reduced stats using Xiletrade matching rules', () => {
    const matcher = new XiletradeModifierMatcher({
      display: {
        locale: 'en-US', upstreamCommit: 'test', rules: [],
        entries: [{ id: 'explicit.stat_test', text: '#% increased Test Effect', type: 'explicit' }],
      },
      canonical: {
        locale: 'en-US', upstreamCommit: 'test', rules: [],
        entries: [{ id: 'explicit.stat_test', text: '#% increased Test Effect', type: 'explicit' }],
      },
    })
    const match = matcher.match('10% reduced [Test|Test] Effect', 'explicit')
    expect(match).toMatchObject({ queryStatId: 'explicit.stat_test', canonicalText: '-10% increased Test Effect' })
  })

  it('uses the closest upstream template and preserves ambiguous matches', () => {
    const entries = [
      { id: 'explicit.stat_test_speed', text: '#% increased Attack Speed', type: 'explicit' },
      { id: 'explicit.stat_test_spead', text: '#% increased Attack Spead', type: 'explicit' },
    ]
    const catalog = { locale: 'en-US' as const, upstreamCommit: 'test', rules: [], entries }
    const matcher = new XiletradeModifierMatcher({ display: catalog, canonical: catalog })

    expect(matcher.match('12% reduced Attack Speeed', 'explicit')).toMatchObject({
      queryStatId: 'explicit.stat_test_speed', canonicalText: '-12% increased Attack Speed',
    })
    expect(matcher.match('12% increased Attack Spexd', 'explicit')).toMatchObject({
      queryStatId: undefined, candidateStatIds: ['explicit.stat_test_speed', 'explicit.stat_test_spead'],
    })
  })

  it('removes Xiletrade unscalable-value tails before matching the stat catalog', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))

    expect(matcher.match('后缀效果提高 43 (40-60)% — 数值不可调整', 'explicit')).toMatchObject({
      queryStatId: 'explicit.stat_2475221757',
      canonicalText: '43% increased Effect of Suffixes',
    })
  })

  it('removes granted-skill level-cap annotations before matching the skill stat', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))

    expect(matcher.match('获得技能: 等级 19 大法师（最高等级 20）', 'explicit')).toMatchObject({
      queryStatId: 'skill.archmage',
      canonicalText: 'Grants Skill: Level 19 Archmage',
    })
  })

  it('uses item and unique context to disambiguate duplicate PoE2 stat IDs', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('en'))

    expect(matcher.match('+112 to Spirit', 'explicit', {
      itemClass: 'Helmet', rarity: 'UNIQUE', name: 'The Unborn Lich', baseType: 'Ravenous Staff',
    })?.queryStatId).toBe('explicit.stat_2704225257')
    expect(matcher.match('+112 to Spirit', 'explicit', {
      itemClass: 'Helmet', rarity: 'RARE', name: 'Hate Power', baseType: 'Runemastered Plumed Cap',
    })?.queryStatId).toBe('explicit.stat_3981240776')
    expect(matcher.match('25% increased Attack Speed', 'explicit', {
      itemClass: 'Quarterstaff', rarity: 'RARE', name: 'Empyrean Cry', baseType: 'Sinister Quarterstaff',
    })?.queryStatId).toBe('explicit.stat_210067635')
  })

  it('derives trade category and flags from the Xiletrade base catalog', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    expect(catalog.resolveItemContext('en', {
      rarity: 'RARE', name: 'Empyrean Cry', baseType: 'Sinister Quarterstaff',
    })).toMatchObject({ tradeCategory: 'weapon.warstaff', flags: { weapon: true, armourPiece: false } })
    expect(catalog.resolveItemContext('en', {
      rarity: 'RARE', name: 'Hate Power', baseType: 'Runemastered Plumed Cap',
    })).toMatchObject({ tradeCategory: 'armour.helmet', flags: { weapon: false, armourPiece: true } })
  })

  it('follows Xiletrade class resources for CN-only and empty-category classes', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))

    expect(catalog.resolveItemContext('zh-CN', { itemClass: '短杖', rarity: 'RARE' })).toMatchObject({
      tradeCategory: 'weapon.sceptre', flags: { weapon: true, skillWeapon: true, byBase: true },
    })
    expect(catalog.resolveItemContext('zh-CN', { itemClass: '灵柩', rarity: 'RARE' })).toMatchObject({
      tradeCategory: 'corpse', flags: { byBase: false, area: false },
    })
    expect(catalog.resolveItemContext('zh-CN', { itemClass: '禁域研究', rarity: 'RARE' })).toMatchObject({
      tradeCategory: 'sanctum.research', flags: { area: true },
    })
    expect(catalog.resolveItemContext('zh-CN', { itemClass: '异界地图', rarity: 'RARE' })).toMatchObject({
      tradeCategory: 'map.waystone', flags: { waystone: true },
    })
    expect(catalog.resolveItemContext('zh-CN', { itemClass: '咒符', rarity: 'RARE', tradeCategory: 'armour.helmet' })).toMatchObject({
      tradeCategory: '', flags: { byBase: true },
    })
  })

  it('uses ItemClassTwo origins and ItemFlag type checks for edge classes', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))

    expect(catalog.resolveItemContext('en', { itemClass: 'Abyss Jewels', rarity: 'RARE' })).toMatchObject({
      itemClassOrigin: 'AbyssJewel', tradeCategory: 'jewel', flags: { jewel: true, byType: false, byBase: false },
    })
    expect(catalog.resolveItemContext('en', { itemClass: 'Jewels', rarity: 'RARE', baseType: 'Large Cluster Jewel' })).toMatchObject({
      itemClassOrigin: 'Jewel', tradeCategory: 'jewel.cluster', flags: { jewel: true },
    })
    expect(catalog.resolveItemContext('en', { itemClass: 'Expedition Logbook', rarity: 'NORMAL' })).toMatchObject({
      itemClassOrigin: 'Expedition2Logbooks', tradeCategory: '', flags: { logbook: true, area: true, byBase: true },
    })
    expect(resolveXiletradeItemQueryRouting({ itemClass: 'Critical Utility Flasks', rarity: 'RARE' })).toMatchObject({
      tradeCategory: 'flask', flask: true, byBase: true,
    })

    expect(catalog.resolveItemContext('en', { itemClass: 'Trial Coins', rarity: 'NORMAL' })).toMatchObject({
      itemClassOrigin: 'ItemisedSanctum', tradeCategory: 'map.barya', flags: { area: true },
    })
    expect(catalog.resolveItemContext('en', { itemClass: 'Tablet', rarity: 'NORMAL' })).toMatchObject({
      itemClassOrigin: 'TowerAugmentation', tradeCategory: 'map.tablet', flags: { tablet: true },
    })
    expect(catalog.resolveItemContext('en', { itemClass: 'Wombgifts', rarity: 'NORMAL' })).toMatchObject({
      itemClassOrigin: 'BrequelFruit', tradeCategory: 'wombgift', flags: { wombgift: true },
    })
  })

  it('classifies tower shields and targes through their stable base classes', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    for (const [baseType, itemClassOrigin, itemClass] of [
      ['Braced Tower Shield', 'TowerShield', 'Tower Shields'],
      ['Hardwood Targe', 'Targe', 'Targes'],
    ] as const) {
      expect(catalog.resolveItemContext('en', { baseType, rarity: 'UNIQUE' })).toMatchObject({
        itemClassOrigin, tradeCategory: 'armour.shield', flags: { shield: true, armourPiece: true },
      })
      expect(resolveXiletradeItemQueryRouting({ itemClass })).toMatchObject({
        tradeCategory: 'armour.shield', shield: true, armourPiece: true,
      })
    }
  })

  it('ignores a stale category when an Xiletrade item class is available', () => {
    expect(resolveXiletradeItemQueryRouting({
      itemClass: 'Crossbows', tradeCategory: 'armour.helmet', rarity: 'RARE', baseType: 'Expert Crossbow',
    })).toMatchObject({ tradeCategory: 'weapon.crossbow', weapon: true, byBase: false })
    expect(resolveXiletradeItemQueryRouting({
      itemClass: 'Belts', tradeCategory: 'armour.helmet', rarity: 'RARE', baseType: 'Stygian Vise',
    })).toMatchObject({ tradeCategory: 'accessory.belt', specialBase: true, byBase: true })
  })

  it('keeps Xiletrade chart and empty-category classes out of legacy routing', () => {
    expect(resolveXiletradeItemQueryRouting({ itemClass: 'Chart', tradeCategory: 'map' })).toMatchObject({
      tradeCategory: 'chart', byBase: true,
    })
    for (const itemClass of ['Chronicle', 'Filled Coffin', 'Facetor Lens', 'Rune', 'Charged Compass', 'Incubators', 'Breachstones', 'Sanctified Relics']) {
      expect(resolveXiletradeItemQueryRouting({ itemClass, tradeCategory: 'armour.helmet' })).toMatchObject({
        tradeCategory: '', byBase: false,
      })
    }
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    expect(catalog.resolveItemContext('en', {
      itemClass: 'Future Item Class', tradeCategory: 'armour.helmet', baseType: 'Expert Helmet', rarity: 'RARE',
    })).toMatchObject({ tradeCategory: '' })
  })

  it('does not treat invitations as exchange currency', () => {
    expect(resolveXiletradeItemQueryRouting({
      itemClass: 'Currency', name: "Maven's Invitation", exchangeCurrency: true,
    })).toMatchObject({ invitation: true, exchangeCurrency: false })
  })

  it('keeps Xiletrade currency state for currency-piece classes', () => {
    expect(resolveXiletradeItemQueryRouting({ itemClass: 'Pieces', tradeCategory: 'armour.helmet' })).toMatchObject({
      tradeCategory: 'currency.piece', exchangeCurrency: true,
    })
    expect(resolveXiletradeItemQueryRouting({ itemClass: 'Delve Stackable Socketable Currency' })).toMatchObject({
      tradeCategory: '', exchangeCurrency: true,
    })
  })

  it('maps generic weapon adds pseudo stats to the Xiletrade attack variant', () => {
    const entries = [
      { id: 'pseudo.pseudo_adds_fire_damage', text: 'Adds # to # Fire Damage', type: 'pseudo' },
      { id: 'pseudo.pseudo_adds_fire_damage_to_attacks', text: 'Adds # to # Fire Damage with Attacks', type: 'pseudo' },
    ]
    const matcher = new XiletradeModifierMatcher({
      display: { locale: 'en-US', upstreamCommit: 'test', rules: [], entries },
      canonical: { locale: 'en-US', upstreamCommit: 'test', rules: [], entries },
    })

    expect(matcher.match('Adds 10 to 20 Fire Damage', 'explicit', { itemClass: 'Crossbows' })).toMatchObject({
      queryStatId: 'pseudo.pseudo_adds_fire_damage_to_attacks',
    })
    expect(matcher.match('Adds 10 to 20 Fire Damage', 'explicit', { itemClass: 'Rings' })).toMatchObject({
      queryStatId: 'pseudo.pseudo_adds_fire_damage',
    })
  })

  it('uses canonical base identity when checking Xiletrade special bases', () => {
    expect(resolveXiletradeItemQueryRouting({
      itemClass: 'Belts', rarity: 'RARE', baseType: 'Stygian Vise',
    })).toMatchObject({
      specialBase: true, byBase: true,
    })
  })

  it('resolves Traditional Chinese base names from the Xiletrade base catalog', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    expect(catalog.resolveBaseType('zh-TW', '黃金塔盾')).toBe('Goldworked Tower Shield')
    expect(catalog.resolveBaseType('zh-TW', '響聲紋章盾')).toBe('Jingling Crest Shield')
    expect(catalog.resolveBaseType('zh-CN', '響聲紋章盾')).toBe('Jingling Crest Shield')
    expect(catalog.resolveBaseType('zh-TW', '聖域之劍')).toBe('Sanctuary Sword')
    expect(catalog.resolveBaseType('zh-TW', '殘毀手套')).toBe('Destroyer Mitts')

    const result = parseXiletradeItemText([
      '物品類別: 盾牌', '稀有度: 稀有', '蒼空 守護', '黃金塔盾', '--------',
      '物品等級: 84', '--------', '{ 後綴屬性 }', '火焰抗性 +20%',
    ].join('\n'), {
      language: { locale: 'zh-TW', toEnglish: () => undefined, statToEnglish: () => undefined },
      resolveBaseType: (value) => catalog.resolveBaseType('zh-TW', value),
    })

    expect(result.localized.baseType).toBe('黃金塔盾')
    expect(result.raw).toContain('Goldworked Tower Shield')
  })

  it('recognizes the Traditional Chinese 物品種類 clipboard field and canonicalizes its shield base', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-TW'))
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rTW'))
    const raw = [
      '物品種類: 盾', '稀有度: 傳奇', '阿杜拉之冠', '響聲紋章盾', '--------',
      '格擋機率: 25%', '護甲值: 106 (augmented)', '能量護盾: 34 (augmented)', '--------',
      '需求: 等級 28, 21 (augmented) 力量, 21 (augmented) 智慧', '--------',
      '物品等級: 67', '--------', '賦予技能: 舉盾', '--------',
      '{ 傳奇詞綴 — 護甲,能量護盾 }', '增加100(60-100)%護甲值和能量護盾',
      '{ 傳奇詞綴 — 魔力 }', '增加39(30-50)%魔力回復率',
      '{ 傳奇詞綴 — 能力 }', '+10(10-20)點智慧',
      '{ 傳奇詞綴 }', '增加50(30-50)%冷卻時間恢復率',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language: {
        locale: 'zh-TW',
        toEnglish: (value) => translations.toEnglish(value),
        statToEnglish: (value) => translations.statToEnglish(value),
      },
      resolveBaseType: (value) => catalog.resolveBaseType('zh-TW', value),
      canonicalizeStat: (text, group, context, nextLine) => matcher.match(text, group, context, nextLine),
      parsingRules: catalog.get('zh-TW').rules,
    })

    expect(result.localized).toEqual({ name: '阿杜拉之冠', baseType: '響聲紋章盾' })
    expect(result.raw).toContain('Jingling Crest Shield')
    expect(result.raw).not.toContain('響聲紋章盾')
  })

  it('keeps a compact Traditional Chinese unique header anchored to its actual base type', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-TW'))
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rTW'))
    const raw = [
      '物品種類: 腰帶', '稀有度: 傳奇', '測試護符腰帶', '金羽腰帶', '有1(1-2)個護符欄位',
      '物品等級: 80', '{ 傳奇詞綴 }', '有1(1-2)個護符欄位',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language: {
        locale: 'zh-TW',
        toEnglish: (value) => translations.toEnglish(value),
        statToEnglish: (value) => translations.statToEnglish(value),
      },
      resolveBaseType: (value) => catalog.resolveBaseType('zh-TW', value),
      canonicalizeStat: (text, group, context, nextLine) => matcher.match(text, group, context, nextLine),
      parsingRules: catalog.get('zh-TW').rules,
    })

    expect(result.localized.baseType).toBe('金羽腰帶')
    expect(result.raw).toContain('Golden Obi')
    expect(result.raw).not.toContain('Unsupported item base language')
    expect(result.evidence.modifiers.find((modifier) => modifier.original.displayText.includes('護符欄位'))?.queryStatId)
      .toBe('explicit.stat_1416292992')
  })

  it('resolves magic display names by their longest embedded base type', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rTW'))
    const cases = [
      ['殘暴撕裂長杖', 'Rending Staff'],
      ['堅鋼金羽腰帶', 'Golden Obi'],
    ] as const

    expect(catalog.resolveBaseType('zh-TW', cases[0][0])).toBeUndefined()
    expect(catalog.resolveBaseType('en', 'Cruel Rending Staff', { allowContains: true })).toBe('Rending Staff')
    for (const [displayName, canonicalBase] of cases) {
      const raw = ['物品種類: 裝備', '稀有度: 魔法', displayName, '物品等級: 80'].join('\n')
      const result = parseXiletradeItemText(raw, {
        language: {
          locale: 'zh-TW',
          toEnglish: (value) => translations.toEnglish(value),
          statToEnglish: (value) => translations.statToEnglish(value),
        },
        resolveBaseType: (value) => catalog.resolveBaseType('zh-TW', value),
        resolveBaseTypeFromName: (value) => catalog.resolveBaseType('zh-TW', value, { allowContains: true }),
        parsingRules: catalog.get('zh-TW').rules,
      })

      expect(result.raw).toContain(canonicalBase)
    }
  })

  it('matches Xiletrade qualifier removal and longest-base parsing for normal and magic items', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const english = parseXiletradeItemText([
      'Item Class: Helmets', 'Rarity: Normal', 'Superior Plumed Cap', '--------',
      'Item Level: 80', '--------', '{ Explicit Modifier }', '+10 to Strength',
    ].join('\n'), {
      language: { locale: 'en', toEnglish: () => undefined, statToEnglish: () => undefined },
      resolveBaseType: (value) => catalog.resolveBaseType('en', value),
    })
    expect(english.view.baseType).toBe('Plumed Cap')
    expect(english.localized.baseType).toBe('Plumed Cap')

    const chinese = [
      '物品类别: 头盔', '稀 有 度: 一般', '精良的羽毛便帽', '闪避值: 115', '物品等级: 80',
      '{ 基底属性 }', '护甲值提高 10%',
    ].join('\n')
    expect(looksLikeGameClipboardItem(chinese)).toBe(true)
    expect(detectItemRawLanguage(chinese)).toBe('zh-rCN')
    const parsedChinese = parseXiletradeItemText(chinese, {
      language: { locale: 'zh-CN', toEnglish: () => undefined, statToEnglish: () => undefined },
      resolveBaseType: (value) => catalog.resolveBaseType('zh-CN', value),
    })
    expect(parsedChinese.view.baseType).toBe('Plumed Cap')
    expect(parsedChinese.localized.baseType).toBe('羽毛便帽')

    expect(catalog.resolveBaseType('zh-TW', '殘暴符煉撕裂手套', { allowContains: true }))
      .toBe('Runemastered Torn Gloves')
  })

  it('keeps rare and unique bases exact and preserves unknown bases like Xiletrade', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const raw = [
      '物品種類: 長杖', '稀有度: 稀有', '測試長杖', '未知撕裂長杖', '物品等級: 80',
      '{ 後綴屬性 }', '火焰抗性 +20%',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language: { locale: 'zh-TW', toEnglish: () => undefined, statToEnglish: () => undefined },
      resolveBaseType: (value) => catalog.resolveBaseType('zh-TW', value),
      resolveBaseTypeFromName: (value) => catalog.resolveBaseType('zh-TW', value, { allowContains: true }),
    })

    expect(result.view.baseType).toBe('未知撕裂長杖')
    expect(result.localized.baseType).toBe('未知撕裂長杖')
  })

  it('stops header parsing before localized property fields', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rTW'))
    const raw = [
      '物品類別: 長杖', '稀有度: 魔法', '--------',
      '殘暴撕裂長杖', '--------',
      '物理傷害: 10-20', '閃避值: 115', '--------',
      '物品等級: 80',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language: {
        locale: 'zh-TW',
        toEnglish: (value) => translations.toEnglish(value),
        statToEnglish: (value) => translations.statToEnglish(value),
      },
      resolveBaseType: (value) => catalog.resolveBaseType('zh-TW', value),
      resolveBaseTypeFromName: (value) => catalog.resolveBaseType('zh-TW', value, { allowContains: true }),
      parsingRules: catalog.get('zh-TW').rules,
    })

    expect(result.raw).toContain('Rending Staff')
    expect(result.localized.baseType).toBe('殘暴撕裂長杖')
  })

  it('keeps committed CN fixture identities when clipboard separators are omitted', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rCN'))
    const parse = (text: string) => parseXiletradeItemText(text, {
      language: {
        locale: 'zh-CN',
        toEnglish: (value) => translations.toEnglish(value),
        statToEnglish: (value) => translations.statToEnglish(value),
      },
      resolveBaseType: (value) => catalog.resolveBaseType('zh-CN', value),
      resolveBaseTypeFromName: (value) => catalog.resolveBaseType('zh-CN', value, { allowContains: true }),
      parsingRules: catalog.get('zh-CN').rules,
    })

    for (const file of ['01-rare-sceptre.txt', '03-unique-ring.txt', '04-corrupted-rare-boots.txt']) {
      const raw = readFileSync(path.join(process.cwd(), 'docs', 'price-check-fixtures', 'zh-CN', file), 'utf8')
      const compact = raw.replace(/^[ \t]*-{8,}[ \t]*\r?\n?/gm, '')
      expect(compact, file).not.toMatch(/^[ \t]*-{8,}[ \t]*$/m)
      const original = parse(raw)
      const omitted = parse(compact)
      expect(omitted.view.baseType, file).toBe(original.view.baseType)
      expect(omitted.view.name, file).toBe(original.view.name)
      expect(omitted.view.rarity, file).toBe(original.view.rarity)
      expect(omitted.view.baseType, file).not.toBe('')
    }
  })

  it('canonicalizes 0.26 Traditional Chinese base names supplied by the market item reference', () => {
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rTW'))
    const language = {
      locale: 'zh-TW' as const,
      toEnglish: (value: string) => translations.toEnglish(value),
      statToEnglish: (value: string) => translations.statToEnglish(value),
    }
    for (const [localizedBase, canonicalBase] of [
      ['聖域之劍', 'Sanctuary Sword'],
      ['殘毀手套', 'Destroyer Mitts'],
    ] as const) {
      const result = parseXiletradeItemText([
        '物品種類: 裝備', '稀有度: 稀有', '風暴之刃', localizedBase, '--------',
        '物品等級: 80',
      ].join('\n'), { language })

      expect(result.view.baseType).toBe(canonicalBase)
      expect(result.raw).toContain(canonicalBase)
    }
  })

  it('ports Xiletrade PoE2 unique-name disambiguation rules', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const bundle = catalog.bundle('en')
    const matcher = new XiletradeModifierMatcher(bundle)
    const sourceFor = (id: string) => bundle.display.entries.find((entry) => entry.id === id)?.text.replace(/#/g, '10') || ''
    const cases = [
      ['explicit.stat_2704225257', 'The Unborn Lich', 'explicit.stat_2704225257'],
      ['explicit.stat_2704225257', 'Other Item', 'explicit.stat_3981240776'],
      ['explicit.stat_1416406066', 'Grip of Kulemak', 'explicit.stat_1416406066'],
      ['explicit.stat_1416406066', 'Other Item', 'explicit.stat_3984865854'],
      ['explicit.stat_1315418254', "Geofri's Sanctuary", 'explicit.stat_1315418254'],
      ['explicit.stat_1315418254', 'Other Item', 'explicit.stat_3831171903|33'],
      ['explicit.stat_2257118425', "Atziri's Acuity", 'explicit.stat_2257118425'],
      ['explicit.stat_2257118425', 'Other Item', 'explicit.stat_3831171903|20'],
      ['explicit.stat_2933846633', "Nazir's Judgement", 'explicit.stat_2933846633'],
      ['explicit.stat_1157523820', "Hrimnor's Hymn", 'explicit.stat_2045949233'],
      ['explicit.stat_2625554454', 'The Hammer of Faith', 'explicit.stat_2879778895'],
      ['explicit.stat_2582079000', 'Elevore', 'explicit.stat_1416292992'],
      ['skill.corpse_cloud_triggered', 'Corpsewade', 'skill.corpse_cloud_triggered'],
      ['explicit.stat_3831171903|7', 'Flesh Crucible', 'explicit.stat_3831171903|7'],
      ['explicit.stat_3831171903|7', 'Other Item', 'explicit.stat_98977150'],
    ] as const
    for (const [sourceId, name, expected] of cases) {
      expect(matcher.match(sourceFor(sourceId), 'explicit', { rarity: 'UNIQUE', name, baseType: 'Diamond' })?.queryStatId)
        .toBe(expected)
    }
  })

  it('parses the CN From Nothing jewel with an empty modifier placeholder', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rCN'))
    const raw = [
      '物品类别: 珠宝', '稀有度: 传奇', '无根之源', '宝钻', '--------',
      '仅限: 1', '范围: 小', '--------', '物品等级: 82', '--------',
      '{ 传奇属性 }',
      '异能魔力 ()范围内的天赋可以在',
      '未连结至天赋树的情况下配置 — 数值不可调整',
      '--------', '被腐化',
    ].join('\n')

    const result = parseXiletradeItemText(raw, {
      language: {
        locale: 'zh-CN',
        toEnglish: (value) => translations.toEnglish(value),
        statToEnglish: (value) => translations.statToEnglish(value),
      },
      canonicalizeStat: (text, group, context, nextLine) => matcher.match(text, group, context || {}, nextLine),
      parsingRules: catalog.get('zh-CN').rules,
    })

    expect(result.unresolved).toEqual([])
    expect(result.raw).toContain('From Nothing\nDiamond')
    expect(result.raw).toContain('Radius: Small')
    expect(result.raw).toContain('Passives in Radius of Eldritch Battery can be Allocated')
    expect(result.evidence.modifiers).toMatchObject([{
      queryStatId: 'explicit.stat_2422708892|57513',
      status: 'resolved',
    }])
  })

  it('parses the separator-free CN clipboard format and keeps jewel radius metadata', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rCN'))
    const raw = [
      '物品类别: 珠宝', '稀有度: 传奇', '无根之源', '宝钻', '仅限: 1', '范围: 小', '物品等级: 82',
      '{ 传奇属性 }', '异能魔力 ()范围内的天赋可以在', '未连结至天赋树的情况下配置 — 数值不可调整',
      '它们在不曾存在的深渊中挣扎着爬行，', '为一缕意义的光辉而欢欣鼓舞。',
      '放置到一个天赋树的珠宝插槽中以产生效果。右键点击以移出插槽。', '被腐化', '引路石掉落',
    ].join('\n')

    const result = parseXiletradeItemText(raw, {
      language: {
        locale: 'zh-CN',
        toEnglish: (value) => translations.toEnglish(value),
        statToEnglish: (value) => translations.statToEnglish(value),
      },
      canonicalizeStat: (text, group, context, nextLine) => matcher.match(text, group, context || {}, nextLine),
      parsingRules: catalog.get('zh-CN').rules,
    })

    expect(result.unresolved).toEqual([])
    expect(result.localized).toEqual({ name: '无根之源', baseType: '宝钻' })
    expect(result.raw).toContain('Item Level: 82')
    expect(result.raw).toContain('Radius: Small')
    expect(result.raw).toContain('Limited to: 1')
    expect(result.raw).toContain('Passives in Radius of Eldritch Battery can be Allocated')
  })

  it('recognizes the short CN enhance descriptor and resolves an allocated passive enchant', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    const matcher = new XiletradeModifierMatcher(catalog.bundle('zh-CN'))
    const raw = [
      '物品类别: 项链', '稀有度: 稀有', '苍空 安魂符', '失神项链', '--------',
      '物品等级: 80', '--------', '{ 强化 }', '配置 典范 — 数值不可调整',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language: { locale: 'zh-CN', toEnglish: () => 'Translated', statToEnglish: () => undefined },
      canonicalizeStat: (text, group, itemClass, nextLine) => matcher.match(text, group, itemClass, nextLine),
      parsingRules: catalog.get('zh-CN').rules,
    })

    expect(result.evidence.modifiers[0]).toMatchObject({
      group: 'enchant',
      sourceTags: ['enchant'],
      queryStatId: 'enchant.stat_2954116742|20686',
      canonicalText: 'Allocates Paragon',
      status: 'resolved',
    })
  })

  it('cleans spacing artifacts left by tier ranges before exact stat matching', () => {
    const matcher = new XiletradeModifierMatcher({
      display: {
        locale: 'zh-CN', upstreamCommit: 'test', rules: [],
        entries: [{ id: 'explicit.stat_critical', text: '暴击率提高 #%', type: 'explicit' }],
      },
      canonical: {
        locale: 'en-US', upstreamCommit: 'test', rules: [],
        entries: [{ id: 'explicit.stat_critical', text: '#% increased Critical Hit Chance', type: 'explicit' }],
      },
    })

    expect(matcher.match('暴击率提高 14 (10-20)\u3000%', 'explicit')).toMatchObject({
      queryStatId: 'explicit.stat_critical',
      canonicalText: '14% increased Critical Hit Chance',
    })
  })

  it('parses the committed real CN sceptre fixture through the project translation fallback', () => {
    const translations = new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', 'zh-rCN'))
    const raw = readFileSync(path.join(process.cwd(), 'docs', 'price-check-fixtures', 'zh-CN', '01-rare-sceptre.txt'), 'utf8')
    const result = parseXiletradeItemText(raw, {
      language: {
        locale: 'zh-CN',
        toEnglish: (value) => translations.toEnglish(value),
        statToEnglish: (value) => translations.statToEnglish(value),
      },
    })

    expect(result.unresolved).toEqual([])
    expect(result.evidence.modifiers).toHaveLength(9)
    expect(result.evidence.modifiers.find((modifier) => modifier.original.displayText.includes('攻击速度'))?.sourceTags)
      .toEqual(['fractured', 'crafted'])
    expect(result.raw).toContain('Adds 2 to 334 Lightning Damage')
  })

  it('applies Xiletrade equals and contains rules while carrying numeric placeholders', () => {
    expect(applyXiletradeParsingRules('8% Chance to Block', [{
      replace: 'equals', old: '#% Chance to Block', new: '#% Chance to Block (Shields)',
    }])).toBe('8% Chance to Block (Shields)')
    expect(applyXiletradeParsingRules('Map Bosses drop 2 additional Items', [{
      replace: 'contains', old: 'Map Bosses drop', new: 'Unique Boss drops',
    }])).toBe('Unique Boss drops 2 additional Items')
  })

  it('keeps source, values, tier ranges and official stat IDs as persistent evidence', () => {
    const raw = [
      '物品类别: 手套', '稀有度: 稀有', '仇恨 神力', '符文宏伟护腕', '--------',
      '品质: +20% (augmented)', '闪避值: 759 (augmented)', '符文结界: 76 (augmented)', '--------',
      '需求： 等级 70, 84 (augmented) 敏捷', '--------', '插槽: S J', '--------',
      '物品等级: 83', '--------',
      '{ 前缀属性 "梦魇的" (等阶：2) — 闪避 }', '闪避值提高 90 (80-91)%',
      '{ 打造的 后缀属性 "哈斯特之" (等阶：1) — 元素, 冰霜, 抗性 }', '冰霜抗性 +45 (41-45)%',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language,
      now: () => '2026-08-14T00:00:00.000Z',
      canonicalizeStat(text) {
        if (text === '闪避值提高 90 (80-91)%') return { canonicalText: '90% increased Evasion Rating', queryStatId: 'explicit.stat_evasion' }
        if (text === '冰霜抗性 +45 (41-45)%') return { canonicalText: '+45% to Cold Resistance', queryStatId: 'explicit.stat_cold' }
        return undefined
      },
    })

    expect(result.raw).toContain('Hate Power\nRuned Grand Bracers')
    expect(result.raw).toContain('Sockets: S J')
    expect(result.raw).toContain('Evasion: 759')
    expect(result.raw).toContain('Ward: 76')
    expect(result.evidence).toMatchObject({
      parser: 'xiletrade-compatible',
      upstreamCommit: XILETRADE_UPSTREAM_COMMIT,
      locale: 'zh-CN',
    })
    expect(result.evidence.modifiers).toMatchObject([
      { currentValues: [90], tierRanges: [{ min: 80, max: 91 }], queryStatId: 'explicit.stat_evasion', status: 'resolved' },
      { sourceTags: ['crafted'], currentValues: [45], tierRanges: [{ min: 41, max: 45 }], queryStatId: 'explicit.stat_cold', status: 'resolved' },
    ])
  })

  it('recognizes a multi-line affix as one official stat and preserves unresolved lines', () => {
    const raw = [
      '物品类别: 手套', '稀有度: 稀有', '仇恨 神力', '符文宏伟护腕', '--------',
      '物品等级: 83', '--------',
      '{ 亵渎的 前缀属性 "牡鹿的" (等阶：1) — 生命, 闪避 }',
      '闪避值提高 40 (39-42)%', '+44 (42-49) 生命上限', '--------',
      '{ 后缀属性 }', '无法识别的国服词缀 12%',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language,
      canonicalizeStat(text) {
        return text.includes('\n') ? {
          canonicalText: '40% increased Evasion Rating\n+44 to maximum Life',
          queryStatId: 'explicit.stat_hybrid',
        } : undefined
      },
    })

    expect(result.evidence.modifiers[0]).toMatchObject({
      sourceTags: ['desecrated'], queryStatId: 'explicit.stat_hybrid', currentValues: [40, 44],
    })
    expect(result.evidence.modifiers[1]).toMatchObject({
      original: { displayText: '无法识别的国服词缀 12%' }, status: 'unresolved', currentValues: [12],
    })
    expect(result.unresolved).toEqual(['无法识别的国服词缀 12%'])
  })

  it('keeps modifiers that share their final section with a footer marker', () => {
    const raw = [
      '物品类别: 手套', '稀有度: 稀有', '仇恨 神力', '符文宏伟护腕', '--------',
      '物品等级: 83', '--------',
      '{ 后缀属性 }', '冰霜抗性 +45 (41-45)%', '被腐化',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language,
      canonicalizeStat: () => ({ canonicalText: '+45% to Cold Resistance', queryStatId: 'explicit.stat_cold' }),
    })

    expect(result.raw).toContain('+45% to Cold Resistance')
    expect(result.raw).toContain('Corrupted')
    expect(result.evidence.modifiers).toHaveLength(1)
  })

  it('merges resolved stat IDs and localized evidence into the Lua view', () => {
    const parsed = parseXiletradeItemText([
      '物品类别: 手套', '稀有度: 稀有', '仇恨 神力', '符文宏伟护腕', '--------',
      '物品等级: 83', '--------', '{ 后缀属性 }', '冰霜抗性 +45 (41-45)%',
    ].join('\n'), {
      language,
      canonicalizeStat: () => ({ canonicalText: '+45% to Cold Resistance', queryStatId: 'explicit.stat_cold' }),
    })
    const view = {
      rarity: 'RARE', name: 'Hate Power', baseType: 'Runed Grand Bracers',
      modifiers: [{
        id: 'explicit-0', displayOrder: 0, group: 'explicit' as const,
        sourceTags: ['explicit' as const], text: '+45% to Cold Resistance', tradeStatIds: [],
      }],
    }

    applyXiletradeParseEvidence(view, parsed.evidence)

    expect(view.modifiers[0]).toMatchObject({
      tradeStatIds: ['explicit.stat_cold'], tradeValue: 45,
      localized: { 'zh-CN': '冰霜抗性 +45 (41-45)%' },
    })
  })

  it('preserves repeated identical rune modifiers for socketed-item calculation', () => {
    const raw = [
      '物品类别: 法杖', '稀有度: 稀有', '仇恨 神力', '符文宏伟护腕', '--------',
      '插槽: S S S', '--------', '物品等级: 83', '--------',
      '附加 3 - 120 闪电伤害 (rune)',
      '附加 3 - 120 闪电伤害 (rune)',
      '附加 3 - 120 闪电伤害 (rune)',
    ].join('\n')
    const result = parseXiletradeItemText(raw, {
      language,
      canonicalizeStat: (text) => text.includes('\n') ? undefined : ({ canonicalText: 'Adds 3 to 120 Lightning Damage', queryStatId: 'rune.stat_lightning' }),
    })

    expect(result.evidence.modifiers).toHaveLength(3)
    expect(result.raw).toContain('Sockets: S S S\nRune: Unknown\nRune: Unknown\nRune: Unknown\nImplicits: 3')
    expect(result.raw.match(/\{tags:clipboard_rune\}\{enchant\}\{unscalable\}Adds 3 to 120 Lightning Damage/g)).toHaveLength(3)
  })

  it('keeps an item and its evidence when every modifier is unresolved', () => {
    const result = parseXiletradeItemText([
      '物品类别: 手套', '稀有度: 稀有', '仇恨 神力', '符文宏伟护腕', '--------',
      '物品等级: 83', '--------', '{ 后缀属性 }', '全新未知词缀 12%',
    ].join('\n'), { language })

    expect(result.raw).toContain('Implicits: 0')
    expect(result.unresolved).toEqual(['全新未知词缀 12%'])
    expect(result.evidence.modifiers[0]).toMatchObject({ status: 'unresolved', currentValues: [12] })
  })

  it('resolves CN waystones through CurrencyTwo stable IDs', () => {
    const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
    expect(catalog.resolveBaseType('zh-CN', '引路石（ 16 阶）')).toBe('Waystone (Tier 16)')
    expect(catalog.resolveItemContext('zh-CN', {
      itemClass: '引路石', baseType: '引路石（ 16 阶）', rarity: 'RARE',
    })).toMatchObject({
      canonicalBaseType: 'Waystone (Tier 16)',
      tradeCategory: 'map.waystone',
      flags: { waystone: true },
    })
  })
})
