import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog'
import { runOfficialFilterCommand, type OfficialFilterSnapshot } from '../../electron/marketFilterAdapter'
import { buildMarketItemCatalog } from '../../native/nsh-preview/market-item-catalog'
import { execute } from '../../native/nsh-preview/market-filter-page'
import { marketModifierDescription } from '../../native/nsh-preview/ui/marketModifierDescription'
import { MarketItemAliases, type MarketTranslationLanguage } from './marketPageTranslation'

vi.mock('../../electron/marketFilterAdapter', () => ({ runOfficialFilterCommand: vi.fn() }))

describe('NSH official market form', () => {
  const page = 'https://example.test/trade2'
  const form = () => {
    const frame = { top: {}, scrollTo: vi.fn(), scrollY: 80 }
    frame.top = frame
    vi.stubGlobal('window', frame)
    vi.stubGlobal('location', { href: page })
    vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }))
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callback(0))
    return frame
  }
  const button = (textContent: string, label: string, search: boolean, disabled = false) => ({
    textContent, tagName: 'BUTTON', type: 'submit', click: vi.fn(),
    closest: (selector: string) => selector.startsWith('.search') ? search : selector === 'form',
    matches: () => disabled, getClientRects: () => [1],
    getAttribute: (key: string) => key === 'aria-label' ? label : null,
  })
  afterEach(() => vi.unstubAllGlobals())

  it('submits only the visible official search control and rejects stale pages', async () => {
    form()
    const controls = [button('Search', '', false), button('搜索', '', true, true),
      button('Save search', '', true), button('⌕', '搜尋', true)]
    vi.stubGlobal('document', { querySelectorAll: () => controls })
    expect(await execute(page + '/stale', { action: 'search' })).toBeNull()
    expect(await execute(page, { action: 'search' })).toMatchObject({ total: 0 })
    expect(controls.map(c => c.click.mock.calls.length)).toEqual([0, 0, 0, 1])
    expect(await execute(page, { action: 'clear' })).toBeNull()
  })

  it('keeps short choices inline with their official keys but leaves currency ranges editable', async () => {
    form()
    const options = [{ key: 'all', value: null, label: 'Any' }, { key: 'yes', value: 'true', label: 'Yes' }]
    const choice = { kind: 'choice' as const, source: 'multiselect' as const, options, selected: [] }
    vi.mocked(runOfficialFilterCommand).mockResolvedValueOnce({
      url: page, counts: { conditions: 0, stats: 0 }, groups: [], statGroupOptions: [], statGroups: [], selectedStats: [],
      controls: [
        { ...choice, tab: 'conditions', token: 'sp-c', label: 'Corrupted', field: 'corrupted' },
        { ...choice, tab: 'items', token: 'sp-p', label: 'Price', field: 'price', range: { token: 'sp-r', min: '', max: '5' } },
      ],
    })
    const snapshot = await execute(page, { action: 'view' })
    expect(snapshot?.rows[0].choices).toEqual([{ key: 'all', label: 'Any', selected: true }, { key: 'yes', label: 'Yes', selected: false }])
    expect(snapshot?.rows[1]).toMatchObject({ rangeToken: 'sp-r', max: '5', choices: undefined })
  })

  it('aligns the form, keeps min/max alongside weight and reads the form again after clear', async () => {
    const frame = form()
    const clear = button(' Clear   All ', '', true)
    vi.stubGlobal('document', { querySelectorAll: () => [clear], querySelector: () => ({
      getClientRects: () => [1], getBoundingClientRect: () => ({ top: 110 }),
    }) })
    const view = {
      url: page, counts: { conditions: 1, stats: 1 }, groups: [], statGroupOptions: [],
      controls: [{ kind: 'select' as const, token: 'sp-time', label: 'Time', tab: 'conditions' as const,
        field: 'time', value: '1d', options: [{ value: '1d', label: 'Past day' }] }],
      statGroups: [{ token: 'sp-group', type: 'weight', label: 'Weight', min: '', max: '', statTokens: ['sp-stat'] }],
      selectedStats: [{ token: 'sp-stat', id: 'explicit.stat_1', label: 'Life', groupToken: 'sp-group', total: 1,
        min: '0', max: '20', range: { token: 'sp-stat', min: '0', max: '20' }, weight: { token: 'sp-stat', value: '2' } }],
    }
    vi.mocked(runOfficialFilterCommand).mockResolvedValueOnce(true).mockResolvedValueOnce(view)
      .mockResolvedValueOnce({ ...view, selectedStats: [], statGroups: [] })
    const result = await execute(page, { action: 'open' })
    expect(frame.scrollTo).toHaveBeenCalledWith({ top: 178, behavior: 'smooth' })
    expect(result?.rows[0].value).toBe('Past day')
    expect(result?.rows[2]).toMatchObject({ rangeToken: 'sp-stat', min: '0', max: '20', weight: '2' })
    expect((await execute(page, { action: 'clear' }))?.rows).toHaveLength(1)
    expect(clear.click).toHaveBeenCalledOnce()
  })

  it.each([['zh-rCN', '生命上限'], ['zh-rTW', '最大生命'], ['en', 'Maximum Life'], ['ko-KR', 'Maximum Life']] as const)(
    'keeps the %s stat display independent from the simplified Chinese search alias', async (language, label) => {
      form()
      const id = 'explicit.stat_3299347043'
      vi.mocked(runOfficialFilterCommand).mockResolvedValueOnce({
        field: 'stats', token: 'sp-1', label: 'Stats', tab: 'stats', kind: 'picker', multiple: true,
        disabled: false, selectionLabel: '', selected: [],
        candidates: [{ field: 'stats', key: 'stat-key', value: id, source: 'Maximum Life', text: 'Maximum Life', group: 'explicit' }],
      })
      const result = await execute(page, { action: 'options', picker: 'stats', term: '生命上限', language, token: 'sp-1',
        ids: null, section: 'all', offset: 0 }, { entries: [[id, 'Maximum Life', '生命上限']], affixes: [], traditional: { [id]: '最大生命' } })
      expect(result?.options).toEqual([expect.objectContaining({ key: 'stat-key', label, statId: id })])
    })

  it('combines official stat groups with scope, keyword and affix filters, preserving the selected stat ID', async () => {
    form()
    const candidates = ['explicit.stat_1', 'implicit.stat_1', 'explicit.stat_2'].map(id => ({
      field: 'stats', key: 'key-' + id, value: id, text: 'Life', source: 'Life', group: id.split('.')[0],
    }))
    vi.mocked(runOfficialFilterCommand).mockResolvedValueOnce({
      field: 'stats', token: 'sp-picker', label: 'Stats', tab: 'stats', kind: 'picker', multiple: true,
      disabled: false, selectionLabel: '', selected: ['key-explicit.stat_1'], candidates,
    })
    const result = await execute(page, { action: 'options', picker: 'stats', token: 'sp-picker',
      term: 'life', language: 'en', ids: ['explicit.stat_1', 'implicit.stat_1'], section: 'prefix', group: 'explicit', offset: 0 },
      { entries: [], affixes: [['1', ['prefix', 'suffix']]] })
    expect(result?.groups).toEqual(['explicit', 'implicit'])
    expect(result?.counts).toMatchObject({ prefix: 1, suffix: 1, other: 0, implicit: 0 })
    expect(result?.options).toEqual([expect.objectContaining({ statId: 'explicit.stat_1', key: 'key-explicit.stat_1', selected: true })])
  })
})

describe('NSH official market picker', () => {
  it('explains listing modifiers in the current UI language using the packaged data', () => {
    expect(marketModifierDescription('zh-rCN', 'Lesser Menace Affinity')).toContain('暴击伤害加成')
    expect(marketModifierDescription('en', 'Allocates Paragon')).toContain('Quality of all Skills')
    expect(marketModifierDescription('zh-rCN', 'Allocates Paragon')).toContain('所有技能品质')
    expect(marketModifierDescription('en', 'Unrecognized trade modifier')).toBeUndefined()
  })

  let catalog: ReturnType<typeof buildMarketItemCatalog>
  beforeAll(() => {
    const data = buildMarketItemCatalog(new XiletradeDataCatalog('public/data/xiletrade'), {})
    catalog = JSON.parse(JSON.stringify(data))
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['zh-rCN', 'category', 'accessory.belt', 'New belt wording', '腰带', '腰带'],
    ['zh-rCN', 'status', 'securable', 'Instant Buyout', '购买', '立即购买'],
    ['zh-rCN', 'price', 'divine', 'Divine Orb', 'divine', '神圣石'],
    ['zh-rTW', 'rarity', 'unique', 'Unique', '傳奇', '傳奇'],
    ['en', 'status', 'online', 'Online', 'online', 'Online'],
    ['ko-KR', 'status', 'online', 'Online', 'online', 'Online'],
    ['zh-rCN', 'other', 'future', 'Unknown filter', 'unknown', 'Unknown filter'],
  ] as const)('searches %s %s options by %s or translated text without changing identity', async (language, field, value, source, term, label) => {
    const page = 'https://example.test/trade2'
    const frame = { top: {} }
    frame.top = frame
    vi.stubGlobal('window', frame)
    vi.stubGlobal('location', { href: page })
    vi.mocked(runOfficialFilterCommand).mockResolvedValueOnce({
      field, label: field, token: 'sp-test', tab: 'items', kind: 'picker', multiple: false,
      disabled: false, selectionLabel: source, selected: ['official-key'],
      candidates: [{ field, key: 'official-key', value, source, text: source, group: '' }],
    })
    const result = await execute(page, { action: 'options', picker: 'other', term, language, token: 'sp-test',
      ids: null, section: 'all', offset: 0 }, { ui: catalog.ui })
    expect(result?.options).toEqual([expect.objectContaining({ key: 'official-key', label, selected: true })])
  })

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
    expect(unique?.options[0].rarity).toBe('unique')
    expect(unique?.options[0].label).toBe('裂胆之吼 血岩项链')
    expect((await search('血岩项链', 'Dreadroar', 'accessory.amulet', 'en', '裂胆之吼', 'nonunique'))?.total).toBe(0)
    expect((await search('幻影短剑', '幻影曲刃', 'weapon.dagger', 'zh-rTW'))?.total).toBe(1)
    expect((await search('Abyss Tablet', '深渊石板', 'map.tablet', 'zh-rCN'))?.total).toBe(1)
    expect((await search('Abyss Tablet', '深渊石板', 'armour', 'zh-rCN'))?.total).toBe(0)
    expect((await search('Abyss Tablet', '幻影短剑', 'any', 'zh-rCN'))?.total).toBe(0)
  })

  it.each([
    ['en', 'critical damage', 'Increased critical damage'],
    ['zh-rCN', '暴击伤害', '暴击伤害加成提高'],
    ['zh-rTW', '暴擊傷害', '暴擊傷害加成提高'],
    ['ko-KR', '치명타 피해', '치명타 피해 증가'],
  ] as const)('searches and shows localized named stat descriptions in %s', async (language, term, description) => {
    const page = 'https://example.test/trade2'
    const frame = { top: {} }
    frame.top = frame
    vi.stubGlobal('window', frame)
    vi.stubGlobal('location', { href: page })
    vi.mocked(runOfficialFilterCommand).mockResolvedValueOnce({
      field: 'stats', token: 'sp-1', label: 'Stats', tab: 'stats', kind: 'picker', multiple: false,
      disabled: false, selectionLabel: '', selected: [],
      candidates: [{ field: 'stats', key: 'official-key', value: 'explicit.stat_1',
        source: 'Lesser Menace Affinity', text: 'Lesser Menace Affinity', group: 'explicit' }],
    })
    const result = await execute(page, { action: 'options', picker: 'stats', term, language, token: 'sp-1',
      ids: null, section: 'all', offset: 0 }, {
      entries: [['explicit.stat_1', 'Lesser Menace Affinity', 'Lesser Menace Affinity']], affixes: [],
      namedByLanguage: {
        en: { lessermenaceaffinity: 'Increased critical damage' },
        'zh-rCN': { lessermenaceaffinity: '暴击伤害加成提高' },
        'zh-rTW': { lessermenaceaffinity: '暴擊傷害加成提高' },
        'ko-KR': { lessermenaceaffinity: '치명타 피해 증가' },
      },
    })
    expect(result?.options).toEqual([expect.objectContaining({ key: 'official-key', description })])
  })
})
