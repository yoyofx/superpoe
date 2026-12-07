import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { canonicalToLegacySnapshot } from '../../electron/pobItemBridge.js'
import { buildTradeQuery, createPriceCheckDraft } from '../../electron/tradeService.js'
import { XiletradeDataCatalog, XiletradeModifierMatcher } from '../../electron/xiletradeDataCatalog.js'
import { parseXiletradeItemText } from '../../electron/xiletradeItemParser.js'
import type { TradeXiletradeFilters } from '../../src/types/market.js'

const catalog = new XiletradeDataCatalog('public/data/xiletrade')
const mode = process.argv[3]
const layouts = {
  global: {
    locale: 'en', league: 'Global Price Fixture', base: 'Amethyst Ring',
    header: ['Item Class: Rings', 'Rarity: Rare', 'Storm Loop', 'Amethyst Ring', '--------', 'Item Level: 75', '--------'],
    lines: ['+20 to maximum Mana', '+54 to maximum Life', '+29% to Fire Resistance', '+25% to Cold Resistance'],
  },
  cn: {
    locale: 'zh-CN', league: 'China Price Fixture', base: '金光戒指',
    header: ['物品类别：戒指', '稀有度：稀有', '昏暗 神力', '金光戒指', '--------', '物品等级：75', '--------'],
    lines: ['+176 魔力上限', '+54 生命上限', '火焰抗性 +29%', '冰霜抗性 +25%'],
  },
} as const

const cases = (['global', 'cn'] as const).map(realm => {
  const { locale, header, lines, league, base } = layouts[realm]
  const matcher = new XiletradeModifierMatcher(catalog.bundle(locale))
  const modifiersText = realm === 'cn'
    ? lines.flatMap((line, index) => [index < 2 ? '{ 前缀属性 }' : '{ 后缀属性 }', line])
    : lines
  const raw = [...header, ...modifiersText].join('\n')
  const parsed = parseXiletradeItemText(raw, {
    strict: true,
    language: { locale, toEnglish: () => undefined, statToEnglish: () => undefined },
    resolveBaseType: text => catalog.resolveBaseType(locale, text),
    canonicalizeStat: (text, group, context, nextLine) => matcher.match(text, group, context, nextLine),
    parsingRules: catalog.get(locale).rules,
    upstreamCommit: catalog.get(locale).upstreamCommit,
  })
  const itemContext = catalog.resolveItemContext(locale, parsed.view)
  const view = { ...parsed.view, itemClass: itemContext.itemClass ?? parsed.view.itemClass,
    itemClassOrigin: itemContext.itemClassOrigin, tradeCategory: itemContext.tradeCategory,
    ...(locale === 'zh-CN' ? { localized: { 'zh-CN': parsed.localized } } : {}) }
  const item = canonicalToLegacySnapshot({ item: { format: 'pob2-item', raw: parsed.raw }, view }, view, realm)
  const draft = createPriceCheckDraft(item, realm)
  assert.equal(draft.modifiers.length, lines.length)
  assert.ok(draft.modifiers.every(modifier => modifier.searchable && modifier.valueMode === 'numeric'))
  const sample = { realm, league, base, raw, rows: lines }
  const defaultAffixes = draft.modifiers.map(({ id, currentValue }) => ({ id, min: currentValue }))
  if (mode === 'trade-filters') {
    const currency = realm === 'global' ? 'exalted' : 'chaos'
    const direct = realm === 'global'
      ? { price: { min: 0, max: 17.25, currency }, indexed: '3days' } as const
      : { price: { min: 1.25, max: 96.5, currency }, indexed: '1day' } as const
    const reviewed = realm === 'global'
      ? { price: { max: 22.5, currency: 'divine' }, indexed: '1week' } as const
      : { price: { min: 2.25, currency }, indexed: '2weeks' } as const
    const queries = {
      direct: buildTradeQuery(item, realm, { useBaseType: true, modifiers: [], xiletrade: { trade: direct } }).query,
      currency: buildTradeQuery(item, realm, { useBaseType: true, modifiers: [], xiletrade: { trade: { price: { currency } } } }).query,
      reviewed: buildTradeQuery(item, realm, { useBaseType: true, modifiers: defaultAffixes, xiletrade: { trade: reviewed } }).query,
      cleared: buildTradeQuery(item, realm, { useBaseType: true, modifiers: [] }).query,
    }
    return { ...sample, queries }
  }
  if (mode === 'item-states') {
    const states = realm === 'global'
      ? { mirrored: 'false', corrupted: 'true', twiceCorrupted: 'true', identified: 'true', fractured: 'false', crafted: 'false' } as const
      : { corrupted: 'false', identified: 'true', mutated: 'true', desecrated: 'true', veiled: 'false', sanctified: 'false' } as const
    const reviewed: NonNullable<TradeXiletradeFilters['misc']> = { ...states }
    if (realm === 'global') delete reviewed.fractured
    else delete reviewed.veiled
    const queries = {
      direct: buildTradeQuery(item, realm, { useBaseType: true, modifiers: [], xiletrade: { misc: states } }).query,
      reviewed: buildTradeQuery(item, realm, {
        useBaseType: true, modifiers: defaultAffixes, xiletrade: { misc: reviewed },
      }).query,
      cleared: buildTradeQuery(item, realm, { useBaseType: true, modifiers: [] }).query,
    }
    return { ...sample, queries }
  }
  const bounds = [{ min: 12.5, max: 43.5 }, null, { max: 34.5 }, {}]
  const modifiers = draft.modifiers.flatMap(({ id }, index) => bounds[index] ? [{ id, ...bounds[index] }] : [])
  const built = buildTradeQuery(item, realm, { useBaseType: true, modifiers })
  assert.equal(built.resolved, 3)
  assert.equal(built.unresolved, 0)
  const query = built.query as { query: { type: string; status: unknown; stats: unknown }; sort: unknown }
  assert.equal(query.query.type, base)
  return { ...sample, status: query.query.status, stats: query.query.stats, sort: query.sort }
})

writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(cases.map(test => [test.realm, test])), null, 2))
