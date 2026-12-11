import { describe, expect, it } from 'vitest'
import type { FilterPlan, FilterPlanItem, FilterPlanRule } from '../types/filterPlan.js'
import { compileFilterPlan } from './filterPlan.js'
import { filterPlanMarket, filterPlanPriceInExalted, filterPlanRates } from './filterPlanConfig.js'

const orb: FilterPlanItem = { id: 'orb', category: 'Currency', name: 'Example Orb', base: 'Example Orb', class: 'Stackable Currency', currencyProbe: true }
const gem = (level: number): FilterPlanItem => ({ id: `gem-${level}`, category: 'Gems', name: 'Example Gem', base: 'Example Gem', gemLevel: level })
const rule = (id: string, settings: Partial<FilterPlanRule> = {}): FilterPlanRule => ({
  id, name: id, enabled: true, hidden: false, items: { enabled: true, ids: ['orb'] }, price: { enabled: false }, drop: {}, effects: {}, ...settings,
})
const plan = (rules: FilterPlanRule[], settings: Partial<FilterPlan> = {}): FilterPlan => ({ rules, standalone: true, excluded: [], ...settings })

describe('native live filter plan rules', () => {
  it('gives the first match priority and does not make an unreachable hide unsafe', () => {
    const result = compileFilterPlan({ plan: plan([rule('show'), rule('hide', { hidden: true })]), catalog: [orb], prices: new Map([['orb', 100]]), rates: { divine: 100 } })
    expect(result.covered).toEqual(['hide'])
    expect(result.unsafe).toEqual([])
    expect(result.text).not.toContain('Hide')
  })

  it('uses exact gem quotes and includes only the lower price boundary', () => {
    const result = compileFilterPlan({ plan: plan([rule('price', {
      items: { enabled: false, ids: [] }, price: { enabled: true, min: { value: 10, unit: 'exalted' }, max: { value: 20, unit: 'exalted' } },
    })]), catalog: [gem(1), gem(2), gem(3)], prices: new Map([['gem-1', 10], ['gem-2', 20]]) })
    expect(result.applied[0].count).toBe(1)
    expect(result.text).toContain('GemLevel = 1\n')
    expect(result.text).not.toMatch(/GemLevel = [23]/)
  })

  it('restricts unidentified tier to unidentified rares', () => {
    const rare = { ...orb, drop: ['unidentifiedTier'] as const }
    const result = compileFilterPlan({ catalog: [{ ...rare, drop: [...rare.drop] }], plan: plan([rule('tier', {
      drop: { unidentifiedTier: { enabled: true, clauses: [{ op: '>=', value: 3 }] } },
    })]) })
    expect(result.text).toMatch(/Rarity = Rare\n.*UnidentifiedItemTier >= 3\n.*Identified False/)
  })

  it('merges complete classes but keeps an excluded member out of generated overrides', () => {
    const second = { ...orb, id: 'second', base: 'Second Orb' }
    const group = { ...orb, id: 'group', members: ['orb', 'second'] }
    const rules = [rule('group', { items: { enabled: true, ids: ['group'] } })]
    const catalog = [orb, second, group]
    expect(compileFilterPlan({ catalog, plan: plan(rules) }).text).not.toContain('BaseType')
    const partial = compileFilterPlan({ catalog, plan: plan(rules, { standalone: false, excluded: ['second'] }), base: 'Hide' })
    expect(partial.applied[0].count).toBe(1)
    expect(partial.text).toContain('BaseType == "Example Orb"')
    expect(partial.text).not.toContain('Second Orb')
  })

  it('uses explicit rule effects instead of copying base styles', () => {
    const base = 'Show\n    Class == "Stackable Currency"\n    SetFontSize 42\n    Continue\nShow\n    BaseType == "Example Orb"\n    PlayAlertSound 2 300\nHide'
    const result = compileFilterPlan({ catalog: [orb], plan: plan([rule('hide', { hidden: true, effects: { fontSize: 38 } })], { standalone: false }), base, prices: new Map([['orb', 100]]), rates: { divine: 100 } })
    expect(result.text.split('\n\n')[0]).toContain('SetFontSize 38')
    expect(result.text.split('\n\n')[0]).not.toContain('PlayAlertSound 2 300')
    expect(result.unsafe).toEqual([expect.stringContaining('Example Orb')])
  })

  it('prices leveled gems only from same-level poe.ninja quotes, never from bare-name matches', () => {
    const gems = [gem(19), { ...gem(19), id: 'gem-19b' }]
    const snapshot = {
      schemaVersion: 1 as const,
      realm: 'global' as const,
      source: 'poe2scout' as const,
      sourceLabel: 'poe2scout',
      fetchedAt: '2026-11-26T00:00:00Z',
      expiresAt: '2026-11-26T00:10:00Z',
      divineInExalted: 200,
      items: [{ id: 'bare', name: 'Example Gem', priceExalted: 7, quality: 'good' as const, categoryId: 'gems', categoryLabel: 'Gems', sourceDetails: { kind: 'poe2scout' as const, pairLabel: 'x' } }],
      gemQuotes: {
        source: 'poeninja' as const, sourceLabel: 'poe.ninja', fetchedAt: '2026-11-26T00:00:00Z',
        items: [{ id: 'gem-19', name: 'Example Gem (Level 19)', priceExalted: 30, amount: 0.15, currency: 'divine' as const }],
      },
    }
    const market = filterPlanMarket(gems, snapshot)
    expect(market.prices.get('gem-19')).toBe(30)
    expect(market.prices.has('gem-19b')).toBe(false)
  })

  it('labels the leveled gem quote source and reports missing quotes for item-only gem rules', () => {
    const priceRule = rule('price', { items: { enabled: false, ids: [] }, price: { enabled: true, min: { value: 5, unit: 'exalted' } } })
    const quoted = compileFilterPlan({ plan: plan([priceRule]), catalog: [gem(19)], prices: new Map([['gem-19', 30]]), gemQuoteSource: 'poe.ninja DawnoftheHunt' })
    expect(quoted.text).toContain('GemLevel = 19')
    expect(quoted.warnings).toEqual([expect.stringContaining('poe.ninja DawnoftheHunt')])

    const itemOnly = rule('item', { items: { enabled: true, ids: ['gem-19'] } })
    const unquoted = compileFilterPlan({ plan: plan([itemOnly]), catalog: [gem(19)] })
    expect(unquoted.warnings).toContain('未切割宝石没有同级的有效报价，只能按物品条件匹配。')
  })

  it('converts annulment price bounds through live market rates for cross-unit comparison', () => {
    const snapshot = {
      schemaVersion: 1 as const,
      realm: 'global' as const,
      source: 'poe2scout' as const,
      sourceLabel: 'poe2scout',
      fetchedAt: '2026-11-26T00:00:00Z',
      expiresAt: '2026-11-26T00:10:00Z',
      divineInExalted: 200,
      items: [
        { id: 'chaos', name: 'Chaos Orb', priceExalted: 0.5, quality: 'good' as const, categoryId: 'currency', categoryLabel: 'Currency', sourceDetails: { kind: 'poe2scout' as const, pairLabel: 'x' } },
        { id: 'annul', name: 'Orb of Annulment', priceExalted: 8, quality: 'good' as const, categoryId: 'currency', categoryLabel: 'Currency', sourceDetails: { kind: 'poe2scout' as const, pairLabel: 'x' } },
      ],
    }
    const rates = filterPlanRates(snapshot)
    expect(rates).toMatchObject({ exalted: 1, divine: 200, chaos: 0.5, annulment: 8 })
    expect(filterPlanPriceInExalted({ value: 2, unit: 'annulment' }, rates)).toBe(16)
    expect(filterPlanPriceInExalted({ value: 10, unit: 'divine' }, filterPlanRates(undefined))).toBeUndefined()
  })
})
