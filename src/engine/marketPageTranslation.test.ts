import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { MarketPageTranslator, type MarketPageTranslationPayload } from './marketPageTranslation'
import { buildMarketPageTranslation } from '../../electron/marketPageTranslationCatalog'
import { ItemTranslationIndex } from '../../electron/itemTranslationIndex'
import { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog'
import { localizeMarketCategory } from './marketCategoryTranslation'
import { buildOfficialMarketSuggestionCatalog, enrichOfficialItemCandidates, filterOfficialMarketCandidates, localizeOfficialItemCandidate, mergeOfficialItemCategoryPairs, type OfficialMarketCandidate } from './marketOfficialSuggestions'

function payload(
  uiPairs: Array<readonly [string, string]> = [],
  gamePairs: Array<readonly [string, string]> = [],
  itemPairs?: Array<readonly [string, string]>,
  filterPairs?: Array<readonly [string, string]>,
): MarketPageTranslationPayload {
  return {
    schemaVersion: 1,
    language: 'zh-rCN',
    enabled: true,
    source: 'test',
    uiPairs,
    gamePairs,
    ...(itemPairs ? { itemPairs } : {}),
    ...(filterPairs ? { filterPairs } : {}),
  }
}

describe('market page display translator', () => {
  it('translates exact UI text while preserving surrounding whitespace', () => {
    const translator = new MarketPageTranslator(payload([['Search', '搜索']]))

    expect(translator.translate(' Search ')).toBe(' 搜索 ')
    expect(translator.translate('Search')).toBe('搜索')
  })

  it('keeps game catalog text opt-in so user content is not changed accidentally', () => {
    const translator = new MarketPageTranslator(payload([], [['Ring', '戒指']]))

    expect(translator.translate('Ring')).toBe('Ring')
    expect(translator.translate('Ring', true)).toBe('戒指')
  })

  it('translates numeric templates without changing the numeric value', () => {
    const translator = new MarketPageTranslator(payload([], [['+#% increased Fire Damage', '+#% 火焰伤害']]))

    expect(translator.translate('+25% increased Fire Damage', true)).toBe('+25% 火焰伤害')
  })

  it('keeps every value when a template contains multiple placeholders', () => {
    const translator = new MarketPageTranslator(payload([], [[
      '+#% to maximum Life and +#% to maximum Mana',
      '+#% 最大生命与+#% 最大魔力',
    ]]))

    expect(translator.translate('+20% to maximum Life and +30% to maximum Mana', true))
      .toBe('+20% 最大生命与+30% 最大魔力')
  })

  it('supports indexed placeholders used by item descriptions', () => {
    const translator = new MarketPageTranslator(payload([], [[
      'Adds {0} to {1} Fire Damage',
      '附加 {0} 至 {1} 火焰伤害',
    ]]))

    expect(translator.translate('Adds 10 to 20 Fire Damage', true))
      .toBe('附加 10 至 20 火焰伤害')
  })

  it('does not drop a value when a target template has no placeholder', () => {
    const translator = new MarketPageTranslator(payload([], [['# Desecrated Modifiers', '渎灵词缀']]))

    expect(translator.translate('3 Desecrated Modifiers', true)).toBe('3 Desecrated Modifiers')
  })

  it('decodes entities before matching display text', () => {
    const translator = new MarketPageTranslator(payload([['Online & available', '在线且可用']]))

    expect(translator.translate('Online &amp; available')).toBe('在线且可用')
  })

  it('resolves localized filter text back to the canonical English value', () => {
    const translator = new MarketPageTranslator(payload([], [
      ['Fire Damage', '火焰伤害'],
      ['+#% increased Fire Damage', '+#% 火焰伤害'],
    ]))

    expect(translator.findSource('火焰伤害', true)).toBe('Fire Damage')
    expect(translator.findSource('+25% 火焰伤害', true)).toBe('+25% increased Fire Damage')
  })

  it('returns localized candidates for partial filter input', () => {
    const translator = new MarketPageTranslator(payload([], [
      ['Fire Damage', '火焰伤害'],
      ['Lightning Damage', '闪电伤害'],
    ]))

    expect(translator.findMatches('火焰', true)).toEqual([['Fire Damage', '火焰伤害']])
    expect(translator.findMatches('伤害', true)).toHaveLength(2)
  })

  it('supports spaced and unspaced Chinese fuzzy queries', () => {
    const translator = new MarketPageTranslator(payload([], [
      ['Two-Handed Mace', '双手物理大锤'],
      ['One-Handed Mace', '单手锤'],
      ['Two-Handed Axe', '双手斧'],
    ]))

    expect(translator.findMatches('物 锤', true)).toEqual([
      ['Two-Handed Mace', '双手物理大锤'],
    ])
    expect(translator.findMatches('物锤', true)).toEqual([
      ['Two-Handed Mace', '双手物理大锤'],
    ])
  })

  it('keeps item and stat candidates in their respective input scopes', () => {
    const translator = new MarketPageTranslator(payload([], [
      ['Physical Greathammer', '物理大锤'],
      ['Mace Damage', '物理锤类伤害'],
    ], [
      ['Physical Greathammer', '物理大锤'],
    ], [
      ['Mace Damage', '物理锤类伤害'],
    ]))

    expect(translator.findMatches('物 锤', true, 40, 'items')).toEqual([
      ['Physical Greathammer', '物理大锤'],
    ])
    expect(translator.findMatches('物 锤', true, 40, 'filters')).toEqual([
      ['Mace Damage', '物理锤类伤害'],
    ])
  })
})

describe('market page translation catalog', () => {
  const catalog = new XiletradeDataCatalog(path.join(process.cwd(), 'public', 'data', 'xiletrade'))
  const itemIndex = (language: 'zh-rCN' | 'zh-rTW') =>
    new ItemTranslationIndex(path.join(process.cwd(), 'public', 'data', 'Translate', language))

  it('only enables display translation for the two Chinese UI languages', () => {
    expect(buildMarketPageTranslation(catalog, 'en').enabled).toBe(false)
    expect(buildMarketPageTranslation(catalog, 'ko-KR').enabled).toBe(false)
    expect(buildMarketPageTranslation(catalog, 'zh-rCN').enabled).toBe(true)
    expect(buildMarketPageTranslation(catalog, 'zh-rTW').enabled).toBe(true)
  })

  it('includes static UI, currency, and localized game-content pairs', () => {
    const simplified = buildMarketPageTranslation(catalog, 'zh-rCN', {
      itemNames: itemIndex('zh-rCN').getItemNames(),
    })
    const translator = new MarketPageTranslator(simplified)

    expect(translator.translate('Search')).toBe('搜索')
    expect(translator.translate('Type Filters')).toBe('类型筛选')
    expect(translator.translate('Item Category')).toBe('物品类别')
    expect(translator.translate('Item Rarity')).toBe('物品稀有度')
    expect(translator.translate('Item Quality')).toBe('物品品质')
    expect(translator.translate('Equipment Filters')).toBe('装备筛选')
    expect(translator.translate('Attacks per Second')).toBe('每秒攻击次数')
    expect(translator.translate('Physical DPS')).toBe('物理DPS')
    expect(translator.translate('Waystone Packsize')).toBe('引路石怪物群大小')
    expect(translator.translate('Ultimatum Trial')).toBe('最后通牒试炼')
    expect(translator.translate('Gem Level')).toBe('宝石等级')
    expect(translator.translate('Stack Size')).toBe('堆叠数量')
    expect(translator.translate('Other')).toBe('其他')
    expect(translator.translate('Twice Corrupted')).toBe('双重腐化')
    expect(translator.translate('Cultivated Vaal Orb')).toBe('培育瓦尔宝珠')
    expect(translator.translate('Unidentified Tier')).toBe('未鉴定阶级')
    expect(translator.translate('Trade Filters')).toBe('交易筛选')
    expect(translator.translate('Seller Account')).toBe('卖家账号')
    expect(translator.translate('Any Time')).toBe('任意时间')
    expect(translator.translate('Buyout or Fixed Price')).toBe('一口价或固定价格')
    expect(translator.translate('Exalted Orb Equivalent')).toBe('崇高石等价')
    expect(translator.translate('Any One-Handed Melee Weapon')).toBe('任意单手近战武器')
    expect(translator.translate('Crimson Amulet', true)).toBe('赤红项链')
    expect(translator.translate('Accessories', true)).toBe('配饰')
    expect(translator.translate('Scroll of Wisdom', true)).toBe('知识卷轴')
    expect(translator.translate('Andvarius', true)).toBe('贪欲之记')
    expect(simplified.gamePairs.length).toBeGreaterThan(1_000)
    expect(simplified.gamePairs.every((pair) => Array.isArray(pair) && pair.length === 2)).toBe(true)
    expect(simplified.itemPairs?.length).toBeGreaterThan(1_000)
    expect(simplified.filterPairs?.length).toBeGreaterThan(1_000)
  })

  it('keeps values in localized numeric templates', () => {
    const traditional = buildMarketPageTranslation(catalog, 'zh-rTW')
    const translator = new MarketPageTranslator(traditional)
    const source = traditional.gamePairs.find(([value]) => value === '#% increased Movement Speed')

    expect(source).toBeDefined()
    expect(translator.translate('30% increased Movement Speed', true)).toBe('30% 增加移動速度')
  })

  it('translates category families, plural labels, and Any variants in both Chinese locales', () => {
    for (const language of ['zh-rCN', 'zh-rTW'] as const) {
      const translator = new MarketPageTranslator(buildMarketPageTranslation(catalog, language))
      for (const source of ['Focus', 'Foci', 'Any Caster Weapon', 'Any Gem', 'Skill Gem', 'Support Gems', 'Meta Gem',
        'Life Flask', 'Mana Flasks', 'Any Endgame Item', 'Map Fragments', 'Expedition Logbook', 'Djinn Barya',
        'Pinnacle Keys', 'Ultimatum Key', 'Divination Cards', 'Any Relic', 'Any Currency', 'Any Socketable',
        'Any Rune', 'Soul Cores', 'Idols', 'Talismans', 'Fishing Rod']) {
        expect(translator.translate(source, true), `${language}: ${source}`).toMatch(/[\u3400-\u9fff]/u)
      }
    }
    expect(localizeMarketCategory('armour.focus', 'Changed official wording', 'zh-rCN')).toBe('法器')
    expect(localizeMarketCategory('gem.supportgem', 'Support Gems', 'zh-rCN')).toBe('辅助宝石')
    expect(localizeMarketCategory('future.category', 'New category', 'zh-rCN')).toBe('New category')
    expect(localizeMarketCategory('armour.focus', 'Official wording', 'ko-KR')).toBe('Official wording')
  })

  it('composes unique item labels from translated name and base type', () => {
    const payload = buildMarketPageTranslation(catalog, 'zh-rCN', { itemNames: itemIndex('zh-rCN').getItemNames() })
    const translator = new MarketPageTranslator(payload)

    expect(translator.translate('The Hammer of Faith Giant Maul', true))
      .toBe('信仰之锤 伟岸巨锤')
  })

  it.each([
    ['zh-rCN', '深渊胸甲'],
    ['zh-rTW', '深淵胸甲'],
  ] as const)('finds newer official base rows by their %s translation', (language, translation) => {
    const source = 'Unreleased Example Cuirass'
    const itemNames = new Map(itemIndex(language).getItemNames())
    itemNames.set(source, translation)
    const payload = buildMarketPageTranslation(catalog, language, { itemNames })
    const translator = new MarketPageTranslator(payload)
    const official: OfficialMarketCandidate = {
      key: 'official-abyssal-cuirass', field: 'items', source, text: source, value: null, group: 'Armour',
      item: { type: source, category: 'armour.chest' },
    }
    const localize = (value: string) => translator.translate(value, true)
    const candidate = { ...official, ...localizeOfficialItemCandidate(official, localize) }
    expect(candidate.text).toBe(translation)
    expect(filterOfficialMarketCandidates([candidate], translation, '', { category: 'armour.chest', rarity: '' }))
      .toEqual([candidate])
    expect(catalog.get('en-US').items?.some((group) => group.entries.some((item) => item.type === source))).toBe(false)
    const live = { result: [{ entries: [{ type: source }] }] }
    expect(buildOfficialMarketSuggestionCatalog(live, undefined, undefined, localize).itemPairs)
      .toEqual([[source, translation]])
  })

  it('finds Utility Belt by either regional name and either script', () => {
    const payload = buildMarketPageTranslation(catalog, 'zh-rCN', {
      itemNames: itemIndex('zh-rCN').getItemNames(),
      alternateItemNames: itemIndex('zh-rTW').getItemNames(),
    })
    const translator = new MarketPageTranslator(payload)
    const localize = (value: string) => translator.translate(value, true)
    const source = 'Utility Belt'
    const official: OfficialMarketCandidate = {
      key: 'official-utility-belt', field: 'items', source, text: source, value: null, group: 'Accessories',
      item: { type: source, category: 'accessory.belt' },
    }
    const candidate = { ...official, ...localizeOfficialItemCandidate(official, localize,
      (value) => translator.getItemSearchAliases(value)) }
    expect(candidate.text).toBe('万用腰带')
    for (const query of ['万用腰带', '实用腰带', '實用腰帶', 'Utility Belt']) {
      expect(filterOfficialMarketCandidates([candidate], query).map(({ key }) => key)).toEqual([official.key])
    }
    expect(translator.findItemSource('實用腰帶')).toBe(source)
    const officialPairs = [[source, '万用腰带']] as const
    expect(translator.findMatchesInPairs('实用腰带', officialPairs, 40, 'items')).toEqual(officialPairs)
  })

  it('finds supplemented items under the official subtype in both realms', () => {
    const reference = JSON.parse(readFileSync(path.join(process.cwd(), 'public', 'data', 'market-item-localizations.json'), 'utf8')) as {
      lookup: Record<string, Record<string, string>>
      categories: Record<string, Record<string, string>>
    }
    const pairs = mergeOfficialItemCategoryPairs([], reference.categories, reference.lookup)
    const translator = new MarketPageTranslator(buildMarketPageTranslation(catalog, 'zh-rCN', {
      itemNames: itemIndex('zh-rCN').getItemNames(),
      extraItemAliases: Object.values(reference.lookup).flatMap((names) => Object.entries(names)),
    }))
    for (const [type, name, query, category] of [
      ['Phantom Kris', '', '幻影短剑', 'weapon.dagger'],
      ['幻影短剑', '', '幻影曲刃', 'weapon.dagger'],
      ['Adorned Coat', '', '华丽外套', 'armour.chest'],
      ['华丽外套', '', '飾裝大衣', 'armour.chest'],
      ['Bloodstone Amulet', 'Dreadroar', '裂胆之吼', 'accessory.amulet'],
      ['血岩项链', '裂胆之吼', '懼吼', 'accessory.amulet'],
      ['Abyss Tablet', '', '深渊石板', 'map.tablet'],
      ['深渊石板', '', '深渊石板', 'map.tablet'],
    ]) {
      const source = name ? `${name} ${type}` : type
      const official: OfficialMarketCandidate = {
        key: source, field: 'items', source, text: source, value: null, group: '', item: { type, name },
      }
      const [candidate] = enrichOfficialItemCandidates([official], undefined, pairs)
        .map((option) => ({ ...option, ...localizeOfficialItemCandidate(option,
          (text) => translator.translate(text, true), (label) => translator.getItemSearchAliases(label)) }))
      expect(filterOfficialMarketCandidates([candidate], query, '', { category, rarity: '' }), source).toEqual([candidate])
    }
  })

  it('uses compiled names for shields and foci missing from the primary catalog', () => {
    const payload = buildMarketPageTranslation(catalog, 'zh-rCN', { itemNames: itemIndex('zh-rCN').getItemNames() })
    const translator = new MarketPageTranslator(payload)
    expect(translator.translate('Aegis Buckler', true)).toBe('神佑轻盾')
    expect(translator.translate('Antler Focus', true)).toBe('鹿角法器')
  })

  it('uses only stable keys when fallback catalogs have different row orders', () => {
    const payload = buildMarketPageTranslation(catalog, 'zh-rCN')
    const translator = new MarketPageTranslator(payload)
    expect(translator.translate('Accessories', true)).toBe('配饰')
    expect(translator.translate('Pearl Ring', true)).toBe('Pearl Ring')
  })

  it('matches a new unique through its name or base while preserving the official choice', () => {
    const source = 'Example Unique Critical Wand'
    const official: OfficialMarketCandidate = {
      key: 'official-unique', field: 'items', source, text: source, value: 'official-value', group: 'Weapons',
      item: { type: 'Critical Wand', name: 'Example Unique', unique: true },
    }
    const itemNames = new Map([['Critical Wand', '批判法杖'], ['Example Unique', '示例暗金']])
    const localize = (value: string) => itemNames.get(value) || value
    const candidate = { ...official, ...localizeOfficialItemCandidate(official, localize) }
    expect(candidate.text).toBe('示例暗金 批判法杖')
    expect(filterOfficialMarketCandidates([candidate], '批判法杖').map(({ key, value }) => [key, value]))
      .toEqual([['official-unique', 'official-value']])
    const live = { result: [{ entries: [{ ...official.item, text: source }] }] }
    expect(buildOfficialMarketSuggestionCatalog(live, undefined, undefined, localize).itemPairs)
      .toContainEqual([source, '示例暗金 批判法杖'])
    const nameOnly = { ...official, source: 'Example Unique' }
    const localizedNameOnly = { ...nameOnly, ...localizeOfficialItemCandidate(nameOnly, localize) }
    expect(filterOfficialMarketCandidates([localizedNameOnly], '批判法杖')).toEqual([localizedNameOnly])
  })
})
