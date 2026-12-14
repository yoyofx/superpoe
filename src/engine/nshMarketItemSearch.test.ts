import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog'
import { runOfficialFilterCommand, type OfficialFilterSnapshot } from '../../electron/marketFilterAdapter'
import { buildMarketItemCatalog, type MarketItemCatalog } from '../../native/nsh-preview/market-item-catalog'
import { execute } from '../../native/nsh-preview/market-filter-page'
import { MarketItemAliases, type MarketTranslationLanguage } from './marketPageTranslation'

vi.mock('../../electron/marketFilterAdapter', () => ({ runOfficialFilterCommand: vi.fn() }))

describe('NSH official market picker', () => {
  let catalog: MarketItemCatalog
  beforeAll(() => {
    const data = buildMarketItemCatalog(new XiletradeDataCatalog('public/data/xiletrade'), {})
    catalog = JSON.parse(JSON.stringify(data))
  })
  afterEach(() => vi.unstubAllGlobals())

  async function search(type: string, term: string, category: string, language: MarketTranslationLanguage, name = '', rarity = '') {
    const page = 'https://example.test/trade2'
    const frame = { top: {} }
    frame.top = frame
    vi.stubGlobal('window', frame)
    vi.stubGlobal('location', { href: page })
    const source = name ? `${name} ${type}` : type
    const picker: OfficialFilterSnapshot = {
      field: 'items', token: 'sp-1', label: 'Item', tab: 'items', kind: 'picker', multiple: false,
      disabled: false, selectionLabel: source, selected: ['site-key'], itemScope: { category, rarity },
      candidates: [{ field: 'items', key: 'site-key', value: null, source, text: source, group: '',
        item: { type, name, unique: !!name } }],
    }
    vi.mocked(runOfficialFilterCommand).mockResolvedValueOnce(picker)
    return execute(page, { action: 'options', picker: 'items', term, language, token: picker.token,
      ids: null, section: 'all', offset: 0 }, catalog)
  }

  it.each([
    ['Utility Belt', '實用腰帶', 'zh-rCN', '万用腰带'],
    ['Utility Belt', '万用腰带', 'zh-rTW', '實用腰帶'],
    ['Utility Belt', '实用腰带', 'en', 'Utility Belt'],
    ['万用腰带', 'Utility Belt', 'zh-rCN', '万用腰带'],
    ['万用腰带', '實用腰帶', 'zh-rCN', '万用腰带'],
  ] as const)('matches %s by %s in %s without replacing the site key', async (type, term, language, label) => {
    const result = await search(type, term, 'accessory.belt', language)
    expect(result?.options).toEqual([expect.objectContaining({ key: 'site-key', label, selected: true })])
  })

  it('does not reverse an ambiguous localized name to either English item', () => {
    const aliases = new MarketItemAliases()
    aliases.add('First', '同名')
    aliases.add('Second', '同名')
    expect(aliases.get('同名')).toEqual([])
  })

  it('combines supplemental categories with the official unique flag and names', async () => {
    const unique = await search('Bloodstone Amulet', '懼吼', 'accessory.amulet', 'zh-rCN', 'Dreadroar', 'unique')
    expect(unique?.options[0].label).toBe('裂胆之吼 血岩项链')
    expect((await search('血岩项链', 'Dreadroar', 'accessory.amulet', 'en', '裂胆之吼', 'nonunique'))?.total).toBe(0)
    expect((await search('幻影短剑', '幻影曲刃', 'weapon.dagger', 'zh-rTW'))?.total).toBe(1)
    expect((await search('Abyss Tablet', '深渊石板', 'map.tablet', 'zh-rCN'))?.total).toBe(1)
    expect((await search('Abyss Tablet', '深渊石板', 'armour', 'zh-rCN'))?.total).toBe(0)
    expect((await search('Abyss Tablet', '幻影短剑', 'any', 'zh-rCN'))?.total).toBe(0)
  })
})
