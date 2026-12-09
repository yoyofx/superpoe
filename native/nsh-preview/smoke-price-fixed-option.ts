import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { canonicalToLegacySnapshot } from '../../electron/pobItemBridge.js'
import { buildTradeQuery, createPriceCheckDraft } from '../../electron/tradeService.js'
import { XiletradeDataCatalog, XiletradeModifierMatcher } from '../../electron/xiletradeDataCatalog.js'
import { parseXiletradeItemText } from '../../electron/xiletradeItemParser.js'

const catalog = new XiletradeDataCatalog('public/data/xiletrade')
const legacy = process.argv[3] === 'legacy-amethyst'
const baseStatId = legacy ? 'explicit.stat_264262054' : 'enchant.stat_2954116742'
const optionId = legacy ? '1' : '20686'
const statId = `${baseStatId}|${optionId}`
const ambiguousIds = (legacy ? ['4'] : ['14258', '62210']).map(option => `${baseStatId}|${option}`)
const canonicalBase = legacy ? 'Utility Belt' : 'Bloodstone Amulet'
const canonicalName = legacy ? 'Mageblood' : 'Yoke of Suffering'

const fixtures = (['global', 'cn'] as const).map(realm => {
  const china = realm === 'cn'
  const locale = china ? 'zh-CN' : 'en'
  const league = `${china ? 'China' : 'Global'} ${legacy ? 'Mageblood Legacy' : 'Passive Option'} + 赛季`
  const name = china ? (legacy ? '法师之血' : '苦难羁绊') : canonicalName
  const base = china ? (legacy ? '万用腰带' : '血岩项链') : canonicalBase
  const itemClass = legacy ? (china ? '腰带' : 'Belts') : (china ? '项链' : 'Amulets')
  const header = china ? [`物品类别：${itemClass}`, '稀有度：传奇', name, base, '--------', '物品等级：75', '--------']
    : [`Item Class: ${itemClass}`, 'Rarity: Unique', name, base, '--------', 'Item Level: 75', '--------']
  const matcher = new XiletradeModifierMatcher(catalog.bundle(locale))
  const { entries, rules, upstreamCommit } = catalog.get(locale)
  const textFor = (id: string) => entries.find(entry => entry.id === id)!.text
  const line = textFor(statId)
  const annotated = (text: string) => `${text} — ${china ? '数值不可调整' : 'Unscalable Value'}`
  const enhance = china ? '{ 强化 }' : '{ Enhancement }'
  const explicit = china ? '{ 传奇属性 }' : '{ Unique Modifier }'
  const marker = legacy ? explicit : enhance
  const clipboard = (marker: string, text: string) => [...header, marker, annotated(text)].join('\n')
  const raw = clipboard(marker, line)
  const peerLine = textFor(ambiguousIds[0])
  const ambiguousLine = legacy ? `${line}${china ? ' 或 ' : ' or '}${peerLine}` : peerLine
  if (!legacy) assert.equal(ambiguousLine, textFor(ambiguousIds[1]))
  const ambiguousRaw = clipboard(marker, ambiguousLine)
  const unknownLine = legacy ? (china ? '?????? (??????-??????) 继承' : 'Legacy of Unknown Fixture Flask')
    : (china ? '配置 不存在的天赋' : 'Allocates Unknown Fixture Passive')
  const unknownRaw = clipboard(marker, unknownLine)
  const wrongSourceRaw = clipboard(legacy ? enhance : explicit, line)

  const parse = (text: string, strict: boolean) => parseXiletradeItemText(text, {
    strict, language: { locale, toEnglish: value => value === base ? canonicalBase : value === name ? canonicalName : undefined, statToEnglish: () => undefined },
    resolveBaseType: value => catalog.resolveBaseType(locale, value),
    canonicalizeStat: (text, group, context, continuation) => matcher.match(text, group, context, continuation),
    parsingRules: rules, upstreamCommit,
  })
  const [ambiguous] = parse(ambiguousRaw, false).evidence.modifiers
  assert.equal(ambiguous.group, legacy ? 'explicit' : 'enchant')
  assert.equal(ambiguous.status, legacy ? 'unresolved' : 'ambiguous')
  assert.deepEqual([...ambiguous.candidateStatIds].sort(), legacy ? [] : [...ambiguousIds].sort())
  assert.equal(parse(unknownRaw, false).evidence.modifiers[0].status, 'unresolved')

  const parsed = parse(raw, true)
  assert.equal(parsed.evidence.modifiers.length, 1)
  const [modifier] = parsed.evidence.modifiers
  assert.equal(modifier.group, legacy ? 'explicit' : 'enchant')
  assert.equal(modifier.queryStatId, statId)
  assert.equal(modifier.status, 'resolved')
  assert.deepEqual(modifier.currentValues, [])
  const context = catalog.resolveItemContext(locale, parsed.view)
  const view = { ...parsed.view, itemClass: context.itemClass ?? parsed.view.itemClass, itemClassOrigin: context.itemClassOrigin,
    tradeCategory: context.tradeCategory, ...(china ? { localized: { 'zh-CN': parsed.localized } } : {}) }
  const item = canonicalToLegacySnapshot({ item: { format: 'pob2-item', raw: parsed.raw }, view }, view, realm)
  const [affix] = createPriceCheckDraft(item, realm).modifiers
  assert.equal(affix.currentValue, undefined)
  assert.equal(affix.valueMode, 'fixed-option')
  assert.ok(affix.searchable)
  const { query, resolved, unresolved } = buildTradeQuery(item, realm, { modifiers: [{ id: affix.id }] })
  assert.equal(resolved, 1)
  assert.equal(unresolved, 0)
  assert.deepEqual((query as { query: { stats: unknown } }).query.stats, [{ type: 'and', filters: [{ id: statId }] }])
  return [realm, { locale, league, name, base, raw, lines: [line], ambiguousLine, ambiguousRaw, unknownRaw, wrongSourceRaw,
    baseStatId, optionId, statId, ambiguousIds, query, price: { amount: china ? 13 : 9, currency: china ? 'chaos' : 'exalted' },
    ...(legacy ? { peerLine } : {}),
  }] as const
})

writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(fixtures), null, 2))
