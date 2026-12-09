import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { canonicalToLegacySnapshot } from '../../electron/pobItemBridge.js'
import { buildTradeQuery, createPriceCheckDraft } from '../../electron/tradeService.js'
import { XiletradeDataCatalog, XiletradeModifierMatcher } from '../../electron/xiletradeDataCatalog.js'
import { parseXiletradeItemText } from '../../electron/xiletradeItemParser.js'
import { parseCsvRows } from '../../src/engine/itemTranslationCsv.js'

const catalog = new XiletradeDataCatalog('public/data/xiletrade')
const samples = {
  'global-en': { realm: 'global', locale: 'en', name: 'The Everlasting Gaze', base: 'Azure Amulet', otherName: "Ungil's Harmony",
    header: ['Item Class: Amulets', 'Rarity: Unique', 'The Everlasting Gaze', 'Azure Amulet'], level: 'Item Level: 75', mod: '+52 to maximum Mana', review: true },
  'global-tw': { realm: 'global', locale: 'zh-TW', name: "Ungil's Harmony", base: 'Azure Amulet', otherName: 'The Everlasting Gaze',
    header: ['物品類別：項鍊', '稀有度：傳奇', '恩吉爾的和諧', '蒼藍項鍊'], level: '物品等級：75', mod: '+40 最大魔力', review: false },
  'cn-zh': { realm: 'cn', locale: 'zh-CN', name: '永恒凝望', base: '碧蓝项链', otherName: '恩吉尔的和谐',
    header: ['物品类别：项链', '稀有度：传奇', '永恒凝望', '碧蓝项链'], level: '物品等级：75', mod: '+52 魔力上限', review: false },
} as const

function fixture(key: string, sample: (typeof samples)[keyof typeof samples], foil: boolean, review: boolean) {
  const { realm, locale, name, base, otherName, header, level, mod } = sample
  const plain = [...header, '--------', level, '--------', mod].join('\n')
  const marker = locale === 'zh-CN' ? '箔片传奇物品' : 'Foil Unique'
  const raw = foil ? `${plain}\n--------\n${marker}` : plain
  const translations = new Map<string, string>()
  if (locale !== 'en') {
    const directory = locale === 'zh-CN' ? 'zh-rCN' : 'zh-rTW'
    for (const file of ['Items_Accessories', 'Uniques']) {
      const path = `public/data/Translate/${directory}/${file}.txt.csv`
      for (const [english, chinese] of parseCsvRows(readFileSync(path, 'utf8'))) {
        if (english && chinese && !translations.has(chinese)) translations.set(chinese, english)
      }
    }
  }
  const matcher = new XiletradeModifierMatcher(catalog.bundle(locale))
  const parsed = parseXiletradeItemText(plain, {
    strict: true,
    language: { locale, toEnglish: text => translations.get(text), statToEnglish: () => undefined },
    resolveBaseType: text => catalog.resolveBaseType(locale, text),
    canonicalizeStat: (text, group, context, nextLine) => matcher.match(text, group, context, nextLine),
    parsingRules: catalog.get(locale).rules,
    upstreamCommit: catalog.get(locale).upstreamCommit,
  })
  const context = catalog.resolveItemContext(locale, parsed.view)
  // Exercise the shipped Electron query builder with its FoilVariant input.
  const view = { ...parsed.view, rarity: foil ? 'UNIQUEFOIL' : parsed.view.rarity,
    itemClass: context.itemClass ?? parsed.view.itemClass, itemClassOrigin: context.itemClassOrigin,
    tradeCategory: context.tradeCategory, ...(locale === 'en' ? {} : { localized: { [locale]: parsed.localized } }) }
  const item = canonicalToLegacySnapshot({ item: { format: 'pob2-item', raw: parsed.raw }, view }, view, realm)
  const modifiers = review ? createPriceCheckDraft(item, realm).modifiers.map(({ id, currentValue }) => ({ id, min: currentValue })) : []
  if (review) assert.equal(modifiers.length, 1)
  const reference = buildTradeQuery(item, realm, { modifiers })
  assert.equal(reference.resolved, modifiers.length)
  assert.equal(reference.unresolved, 0)
  const query = reference.query as { query: { name: string; type: string; filters: { type_filters: { filters: { rarity: { option: string } } } } } }
  assert.deepEqual({ name: query.query.name, type: query.query.type }, { name, type: base })
  const rarity = foil ? 'uniquefoil' : 'unique'
  assert.equal(query.query.filters.type_filters.filters.rarity.option, rarity)
  const otherBase = realm === 'cn' ? { name: '均衡之符', type: '星辉项链' } : { name: 'Astramentis', type: 'Stellar Amulet' }
  return [key, { realm, locale, name, base, otherName, otherBase, raw, mod, review, query, rarity,
    league: realm === 'cn' ? 'China Unique + 赛季' : 'Global Unique + 赛季',
    amount: foil ? (realm === 'cn' ? 31 : 27) : key.startsWith('cn-') ? 11 : key === 'global-tw' ? 17 : 7,
    currency: realm === 'cn' ? 'chaos' : 'exalted',
    wrongPairRaw: raw.replace(header[2], otherBase.name),
    unidentifiedRaw: [...header.slice(0, 2), header[3], '--------', locale === 'en' ? 'Unidentified' : '未鉴定'].join('\n'),
  }] as const
}

function foilFavoriteFixture(sample: typeof samples['global-en'] | typeof samples['cn-zh']) {
  const [key, reference] = fixture(`${sample.realm}-foil`, sample, true, false)
  const china = sample.realm === 'cn'
  const level = china ? 81 : 75
  const implicit = [china ? '27% increased Mana Regeneration Rate' : '26% increased Mana Regeneration Rate']
  const explicit = [china ? '+58 to maximum Mana' : '+52 to maximum Mana', '50% increased Mana Regeneration Rate',
    `Gain ${china ? 6 : 5}% of maximum Mana as Extra maximum Energy Shield`]
  const itemFields = { ilvl: level, corrupted: !china,
    implicitMods: china ? ['魔力再生率提高 27%'] : implicit,
    explicitMods: china ? ['+58 魔力上限', '魔力再生率提高 50%', '获得等同魔力上限 6% 的额外能量护盾'] : explicit,
  }
  const canonicalRaw = ['Rarity: RELIC', 'The Everlasting Gaze', 'Azure Amulet', `Item Level: ${level}`, 'LevelReq: 0',
    'Implicits: 1', ...implicit, ...explicit, ...(itemFields.corrupted ? ['Corrupted'] : [])].join('\n')
  return [key, { ...reference, itemFields, canonicalRaw }] as const
}

const mode = process.argv[3]
const fixtures = mode === 'foil'
  ? [samples['global-en'], samples['cn-zh']].flatMap(sample => [
    fixture(`${sample.realm}-unique`, sample, false, false),
    fixture(`${sample.realm}-foil`, sample, true, sample.review),
  ])
  : mode === 'foil-favorite-pob'
    ? [samples['global-en'], samples['cn-zh']].map(foilFavoriteFixture)
    : Object.entries(samples).map(([key, sample]) => fixture(key, sample, false, sample.review))

writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(fixtures), null, 2))
