import { describe, expect, it } from 'vitest'
import { conversionRates, defaultOptions, fetchPageCount, parseWeights, queryOptions, rankPage, searchBody, selectedLeague } from '../../native/nsh-preview/ui/FindBetterOptions'
import { parseEquipmentItemRaw } from './equipment'

describe('find better options', () => {
  it('forwards explicit weights and advanced filters, preserving a prepared budget', () => {
    const draft = defaultOptions({ max: 5, option: 'chaos' })
    draft.weights = { FullDPS: '0.7', Life: '0.3', PhysicalTakenHit: '0.2' }
    draft.maxLevel = '70'
    draft.sockets = '2'
    draft.includeCorrupted = false
    draft.runeBehavior = 'keep'
    expect(queryOptions(draft)).toMatchObject({ maxPrice: 5, maxPriceCurrency: 'chaos', maxLevel: 70, sockets: 2,
      includeCorrupted: false, runeBehavior: 'keep', statWeights: [
        { stat: 'FullDPS', weightMult: 0.7 }, { stat: 'Life', weightMult: 0.3 },
        { stat: 'PhysicalTakenHit', weightMult: 0.2, lowerIsBetter: true },
      ] })
  })

  it('defaults to divine without adding a currency filter when no price is supplied', () => {
    expect(defaultOptions().maxPriceCurrency).toBe('divine')
    expect(defaultOptions({ max: 5, option: '' }).maxPriceCurrency).toBe('')
    expect(defaultOptions({ max: 5 }).maxPriceCurrency).toBe('')
    expect(defaultOptions({ max: 5, option: 'chaos' }).maxPriceCurrency).toBe('chaos')
    expect(queryOptions(defaultOptions())).not.toHaveProperty('maxPriceCurrency')
    expect(queryOptions({ ...defaultOptions(), maxPrice: '5' })).toMatchObject({ maxPrice: 5, maxPriceCurrency: 'divine' })
    expect(queryOptions({ ...defaultOptions(), maxPrice: '5', maxPriceCurrency: '' })).not.toHaveProperty('maxPriceCurrency')
  })

  it('preserves a chosen league or defaults to the first received league', () => {
    expect(selectedLeague('', [])).toBe('')
    expect(selectedLeague('', ['League A', 'League B'])).toBe('League A')
    expect(selectedLeague(' League B ', ['League A', 'League B'], true)).toBe('League B')
    expect(selectedLeague('', ['League A', 'League B'], true)).toBe('')
  })

  it('rejects malformed numbers, disabled weights and invalid currency identifiers', () => {
    expect(parseWeights({ FullDPS: '0' })).toBeNull()
    expect(parseWeights({ FullDPS: 'NaN' })).toBeNull()
    expect(parseWeights({ FullDPS: '1.1' })).toBeNull()
    expect(queryOptions({ ...defaultOptions(), sockets: '2.5' })).toBeNull()
    expect(queryOptions({ ...defaultOptions(), maxPriceCurrency: 'invalid id' })).toBeNull()
    expect(queryOptions({ ...defaultOptions(), maxPrice: '-1' })).toBeNull()
  })

  it('ranks the current page by requested score or comparable price without mutating it', () => {
    const items = [{ id: 'a', amount: 10, currency: 'chaos' }, { id: 'b', amount: 1, currency: 'chaos' }]
    const scores = { a: 3, b: 2 }
    expect(rankPage(items, 'stat-value', scores).candidates.map(item => item.id)).toEqual(['a', 'b'])
    expect(rankPage(items, 'price', scores).candidates.map(item => item.id)).toEqual(['b', 'a'])
    expect(rankPage(items, 'stat-value-price', scores).candidates.map(item => item.id)).toEqual(['a', 'b'])
    expect(items.map(item => item.id)).toEqual(['a', 'b'])
  })

  it('does not compare different currency units as prices', () => {
    const items = [{ id: 'a', amount: 10, currency: 'chaos' }, { id: 'b', amount: 1, currency: 'divine' }]
    const scores = { a: 1, b: 2 }
    expect(rankPage(items, 'price', scores)).toEqual({ candidates: items, missingConversion: true })
    expect(rankPage(items, 'stat-value-price', scores).candidates.map(item => item.id)).toEqual(['b', 'a'])
  })

  it('restricts page counts to ten and adds listing status and optional exact identity', () => {
    expect(['1', '2', '10', '', '0', '11', '2.5'].map(fetchPageCount)).toEqual([1, 2, 10, null, null, null, null])
    const item = parseEquipmentItemRaw('Rarity: RARE\nName of Power\nRingmail Coat\nItem Level: 80')
    const input = { engine: 'new', query: { name: 'stale name', type: 'stale base', stats: [] } }
    expect(searchBody(input, 'online', false, item, 'global')).toEqual({ engine: 'new', query: { status: { option: 'online' }, stats: [] } })
    expect(searchBody(input, 'available', true, item, 'global')).toEqual({ engine: 'new', query: { type: 'Ringmail Coat', status: { option: 'available' }, stats: [] } })
    expect(input.query.type).toBe('stale base')
    expect(searchBody(input, 'online', true, item, 'cn')).toBeNull()
    const ambiguous = parseEquipmentItemRaw('Rarity: RARE\nUncertain Rare Name\nItem Level: 80')
    expect(searchBody(input, 'online', true, ambiguous, 'global')).toBeNull()
    const names = new Map([['Ringmail Coat', '环甲']])
    expect(searchBody(input, 'online', true, item, 'cn', names)).toMatchObject({ query: { type: '环甲', status: { option: 'online' } } })
    const unique = parseEquipmentItemRaw('Rarity: UNIQUE\nA Unique Name\nRingmail Coat\nItem Level: 80')
    expect(searchBody(input, 'any', true, unique, 'cn', names)).toBeNull()
    names.set('A Unique Name', '独特名称')
    expect(searchBody(input, 'any', true, unique, 'cn', names)).toMatchObject({ query: { name: '独特名称', type: '环甲' } })
  })

  it('only uses fresh same-realm and same-league currency rates and rejects incomplete conversions', () => {
    const now = 100_000_000
    const snapshot = { realm: 'global' as const, league: 'Standard', fetchedAtMs: now - 60_000, divineInExalted: 100,
      rows: [{ id: 'chaos', exalted: 2, anomalous: false }, { id: 'unknown', exalted: 5, anomalous: true }] }
    expect(conversionRates(snapshot, 'fresh', 'global', 'Standard', now)).toEqual({ exalted: 1, divine: 100, chaos: 2 })
    expect(conversionRates(snapshot, 'stale', 'global', 'Standard', now)).toBeNull()
    expect(conversionRates(snapshot, 'fresh', 'global', 'Other', now)).toBeNull()
    expect(conversionRates({ ...snapshot, league: null }, 'fresh', 'global', 'Standard', now)).toBeNull()
    expect(conversionRates({ ...snapshot, fetchedAtMs: now - 600_001 }, 'cached', 'global', 'Standard', now)).toBeNull()
    expect(conversionRates(snapshot, 'fresh', 'cn', 'Standard', now)).toBeNull()
    const items = [{ id: 'p1', amount: 2, currency: 'divine' }, { id: 'p2', amount: 5, currency: 'chaos' },
      { id: 'p3', amount: 50, currency: 'exalted' }]
    const rates = conversionRates(snapshot, 'fresh', 'global', 'Standard', now)!
    expect(rankPage(items, 'price', {}, rates).candidates.map(item => item.id)).toEqual(['p2', 'p3', 'p1'])
    expect(rankPage(items, 'stat-value-price', { p1: 1.1, p2: 1, p3: 1 }, rates).candidates.map(item => item.id)).toEqual(['p2', 'p1', 'p3'])
    expect(rankPage([...items, { id: 'missing', amount: 1, currency: 'unknown' }], 'price', {}, rates).missingConversion).toBe(true)
    expect(rankPage([{ id: 'unpriced', amount: 0, currency: 'chaos' }], 'price', {}, rates).missingConversion).toBe(true)
  })

})
