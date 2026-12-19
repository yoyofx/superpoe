import { describe, expect, it } from 'vitest'
import type { CurrencyMarketItem, CurrencyMarketSnapshot } from '../types/currencyMarket.js'
import type { FilterPlanItem } from '../types/filterPlan.js'
import { currentFilterBaseTypes, lineageSupportEntries, supplementCatalogFromMarket, supplementLineageSupports } from './filterCatalogSupplement.js'

it('uses only the current client catalog and playable lineage supports on both desktops', () => {
  const versions = { old: { baseTypes: ['Old'] }, live: { baseTypes: ['Divine Orb'] } }
  expect(currentFilterBaseTypes({ current: 'live', versions })).toEqual(['Divine Orb'])
  expect(() => currentFilterBaseTypes({ current: 'missing', versions })).toThrow(/BaseType/)
  expect(lineageSupportEntries({ entries: {
    a: { name: 'Tagged', type: 'support', tags: ['lineage'], localizedNames: { en: 'Tagged', invalid: false } },
    b: { name: 'Artwork', type: 'support', icon: '/Lineage/support.webp' },
    c: { name: '[DNT] Hidden', type: 'support', tags: ['lineage'] },
    d: { name: 'Other', type: 'active', tags: ['lineage'] },
  } })).toEqual([{ name: 'Tagged', localizedNames: { en: 'Tagged' } }, { name: 'Artwork', icon: '/Lineage/support.webp' }])
})

const quote = (name: string, patch: Partial<CurrencyMarketItem> = {}): CurrencyMarketItem => ({
  id: `poecurrency:${name.toLowerCase()}`,
  name,
  englishName: name,
  categoryId: 'currency',
  categoryLabel: '通货仓库',
  priceExalted: 10,
  quality: 'good',
  sourceDetails: { kind: 'poecurrency' },
  ...patch,
})

const snapshot = (items: CurrencyMarketItem[], realm: CurrencyMarketSnapshot['realm'] = 'cn'): CurrencyMarketSnapshot => ({
  schemaVersion: 1,
  realm,
  source: realm === 'cn' ? 'poecurrency' : 'poe2scout',
  sourceLabel: realm === 'cn' ? 'poecurrency.top' : 'poe2scout',
  fetchedAt: '2026-12-17T00:00:00Z',
  expiresAt: '2026-12-17T00:10:00Z',
  items,
})

const base: FilterPlanItem[] = [
  { id: 'Currency:divine', category: 'Currency', name: 'Divine Orb', localName: '神圣石' },
  { id: 'LineageSupportGems:mórrigans-insight', category: 'LineageSupportGems', name: "Mórrigan's Insight" },
]

describe('live filter catalog supplements', () => {
  it('adds missing PoB lineage supports with localization and icons', () => {
    const allowed = new Set(['Divine Orb', "Mórrigan's Insight", "Eonyr's Thunder"])
    const result = supplementLineageSupports(base, [
      { name: 'Divine Orb' },
      { name: "Morrigan's Insight" },
      { name: "Eonyr's Thunder", localizedNames: { 'zh-rCN': '伊奥尼尔的雷霆' }, icon: '/assets/skills/poe2db/eonyr.webp' },
      { name: 'Not In Client' },
    ], allowed, 'zh-rCN')
    expect(result).toHaveLength(3)
    expect(result[2]).toMatchObject({
      id: "LineageSupportGems:eonyrs-thunder",
      category: 'LineageSupportGems',
      name: "Eonyr's Thunder",
      localName: '伊奥尼尔的雷霆',
      icon: '/assets/skills/poe2db/eonyr.webp',
    })
  })

  it('adds currently priced currencies and lineage gems that are missing from Xiletrade', () => {
    const allowed = new Set(['Divine Orb', 'Undying Hide', "Eonyr's Thunder", 'Hawk Idol'])
    const result = supplementCatalogFromMarket(base, snapshot([
      quote('Divine Orb'),
      quote('Undying Hide', { name: '不朽之皮', categoryId: '征服者通货', categoryLabel: '征服者通货', iconUrl: 'https://cdn.example/undying.webp' }),
      quote("Eonyr's Thunder", { name: '伊奥尼尔的雷霆', categoryId: '血脉辅助宝石', categoryLabel: '血脉辅助宝石' }),
      quote('Hawk Idol', { name: '鹰隼雕像', categoryId: 'idol', categoryLabel: '雕像' }),
      quote('No Quote', { priceExalted: undefined, quality: 'missing' }),
      quote('Unsupported Base', { categoryId: '征服者通货', categoryLabel: '征服者通货' }),
    ]), allowed, 'zh-rCN')
    expect(result).toHaveLength(5)
    expect(result[2]).toMatchObject({
      id: 'Currency:undying-hide',
      category: 'Currency',
      name: 'Undying Hide',
      localName: '不朽之皮',
      icon: 'https://cdn.example/undying.webp',
      priceable: true,
    })
    expect(result.find((item) => item.name === "Eonyr's Thunder")).toMatchObject({
      id: "LineageSupportGems:eonyrs-thunder", category: 'LineageSupportGems',
    })
    expect(result.find((item) => item.name === 'Hawk Idol')).toMatchObject({ id: 'Ritual:hawk-idol', category: 'Ritual' })
  })

  it('does not invent localized names from a cross-realm quote', () => {
    const allowed = new Set(['Undying Hide'])
    const result = supplementCatalogFromMarket([], snapshot([
      quote('Undying Hide', { name: '不朽之皮', categoryId: 'conquerors', categoryLabel: 'conquerors' }),
    ], 'global'), allowed, 'zh-rCN')
    expect(result[0]).toMatchObject({ name: 'Undying Hide', category: 'Currency' })
    expect(result[0].localName).toBeUndefined()
  })
})
