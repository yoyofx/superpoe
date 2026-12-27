import { describe, expect, it } from 'vitest'
import { buildFilterItemTree, filterItemMeta, filterItemName } from '../components/market/currency/filter/shared/itemPickerCatalog'
import { buildNativeFilterCatalog, syncNativeFilterPlan, updateNativeFilterRule } from '../../native/nsh-preview/ui/liveFilterCatalog'
import type { CurrencyMarketSnapshot } from '../types/currencyMarket'
import { defaultFilterPlan } from './filterPlanDefaults'

const data = {
  english: JSON.stringify({ result: [
    { id: 'Currency', entries: [{ id: 'divine', text: 'Divine Orb' }, { id: 'invalid', text: 'No Longer Valid' }] },
    { id: 'NewCategory', entries: [{ id: 'new-item', text: 'New Item' }] },
  ] }),
  localized: null,
  baseTypes: ['Divine Orb', 'New Item', 'Lineage Gem', 'Quoted Item'],
  lineage: [{ name: 'Lineage Gem', localizedNames: { 'zh-rCN': '血脉宝石' } }],
}

const quote: CurrencyMarketSnapshot = {
  schemaVersion: 1, realm: 'global', source: 'poe2scout', sourceLabel: 'poe2scout', leagueId: 'Test',
  fetchedAt: '2026-12-17T00:00:00Z', expiresAt: '2026-12-17T00:10:00Z',
  items: [{ id: 'quoted', name: 'Quoted Item', categoryId: 'currency', categoryLabel: 'Currency', priceExalted: 10,
    quality: 'good', sourceDetails: { kind: 'poe2scout', pairLabel: '' } }],
}

describe('NSH filter catalog', () => {
  it('distinguishes translated gems by level and shows the original name and subgroup', () => {
    const gem = buildNativeFilterCatalog(data, 'en').find(item => item.id === 'uncut-skill-gem-12')!
    const translated = { ...gem, localName: '未切割技能宝石', localSubgroup: '技能' }
    expect(filterItemName(translated)).toBe('未切割技能宝石 · Lv.12')
    expect(filterItemMeta(translated, '未切割宝石')).toBe('未切割宝石 · 技能 · Uncut Skill Gem (Level 12)')
    expect(filterItemMeta(gem, 'Uncut Gems')).toBe('Uncut Gems')
  })

  it('uses client bases, localized lineage and the current market snapshot', () => {
    const catalog = buildNativeFilterCatalog(data, 'zh-rCN', quote)
    expect(catalog.some(item => item.name === 'No Longer Valid')).toBe(false)
    expect(catalog.find(item => item.name === 'Lineage Gem')).toMatchObject({ category: 'LineageSupportGems', localName: '血脉宝石' })
    expect(catalog.find(item => item.name === 'Quoted Item')).toMatchObject({ priceable: true })
    expect(buildFilterItemTree(catalog).map(node => node.key)).toEqual(['Currency', 'LineageSupportGems', 'UncutGems', 'NewCategory'])
    expect(() => buildNativeFilterCatalog({ ...data, baseTypes: [] }, 'en')).toThrow('Missing filter base item types')
  })

  it('keeps translated filter IDs only for client bases missing from the exchange', () => {
    const legacy = { ...data, baseTypes: ['Legacy of Bramblejack'] }
    const catalog = buildNativeFilterCatalog(legacy, 'zh-rCN')
    expect(catalog.filter(item => item.category === 'Runes')).toMatchObject([
      { id: 'Runes:legacy-of-bramblejack', localName: '刺棘宝甲之遗产' },
    ])
    const english = JSON.stringify({ result: [{ id: 'Runes', entries: [{ id: 'current', text: 'Legacy of Bramblejack' }] }] })
    expect(buildNativeFilterCatalog({ ...legacy, english }, 'en').filter(item => item.category === 'Runes'))
      .toMatchObject([{ id: 'Runes:current' }])
  })

  it('refreshes default selections without discarding manually selected unknown items', () => {
    const before = buildNativeFilterCatalog(data, 'en')
    const after = buildNativeFilterCatalog(data, 'en', quote)
    const plan = defaultFilterPlan(before)
    plan.rules[0] = updateNativeFilterRule(plan.rules[0], { items: { enabled: true, ids: ['Currency:saved-elsewhere'] } })
    plan.excluded = ['Currency:skipped-elsewhere']
    const synced = syncNativeFilterPlan(plan, after)
    expect(synced.rules[0].syncItemsWithCatalog).toBeUndefined()
    expect(synced.rules[0].items.ids).toEqual(['Currency:saved-elsewhere'])
    expect(synced.excluded).toEqual(['Currency:skipped-elsewhere'])
    expect(synced.rules[1].items.ids).toContain('Currency:quoted-item')
    expect(updateNativeFilterRule(synced.rules[1], { name: 'Custom name' }).syncItemsWithCatalog).toBe(true)
  })
})
