import { describe, expect, it } from 'vitest'
import type { FilterEffects, FilterPlan, FilterPlanItem, FilterPriceUnit } from '../types/filterPlan.js'
import { validateFilterPlan } from './filterPlanConfig.js'
import { defaultFilterPlan, isLegacyDefaultPlan, syncFilterPlanCatalog } from './filterPlanDefaults.js'

const items: FilterPlanItem[] = [
  { id: 'Currency:exalted', category: 'Currency', name: 'Exalted Orb' },
  { id: 'Currency:chaos', category: 'Currency', name: 'Chaos Orb' },
  { id: 'Fragments:emblem', category: 'Fragments', name: 'Example Emblem' },
  { id: 'uncut-skill-gem-5', category: 'UncutGems', name: 'Uncut Skill Gem (Level 5)', gemLevel: 5, base: 'Uncut Skill Gem' },
]

describe('default live filter plan', () => {
  it('mirrors the source default tiers with the whole exchange catalog selected', () => {
    const plan = defaultFilterPlan(items)
    expect(plan.rules.map((rule) => rule.id)).toEqual(['default-exalted', 'default-chaos', 'default-annulment', 'default-divine'])
    expect(plan.rules.map((rule) => rule.name)).toEqual(['崇高石价格档', '混沌石价格档', '剥离石价格档', '神圣石价格档'])
    expect(plan.rules[0].price).toEqual({ enabled: true, min: { value: 1, unit: 'exalted' }, max: { value: 1, unit: 'chaos' } })
    expect(plan.rules[1].price.max).toEqual({ value: 1, unit: 'annulment' })
    expect(plan.rules[2].price.max).toEqual({ value: 1, unit: 'divine' })
    expect(plan.rules[3].price.max).toBeUndefined()
    expect(plan.rules.map((rule) => rule.effects.beam?.color)).toEqual(['White', 'Yellow', 'Red', 'Red'])
    expect(plan.rules.map((rule) => rule.effects.sound)).toEqual([
      { id: 2, volume: 300 }, { id: 2, volume: 300 }, { id: 1, volume: 300 }, { id: 6, volume: 300 },
    ])
    for (const rule of plan.rules) {
      expect(rule.items.enabled).toBe(true)
      expect(rule.items.ids).toEqual(['Currency:exalted', 'Currency:chaos', 'Fragments:emblem'])
      expect(Object.keys(rule.effects).length).toBeGreaterThan(0)
    }
  })

  it('keeps an empty selection when no catalog is available', () => {
    const plan = defaultFilterPlan()
    expect(plan.rules).toHaveLength(4)
    expect(plan.rules[0].items.enabled).toBe(false)
    expect(plan.rules[0].items.ids).toEqual([])
  })

  it('removes stale IDs from untouched default tiers and tracks later catalog changes', () => {
    const plan = defaultFilterPlan(items)
    const withStale = {
      ...plan,
      rules: plan.rules.map(({ syncItemsWithCatalog: _marker, ...rule }) => ({
        ...rule,
        items: { ...rule.items, ids: [...rule.items.ids, 'Runes:rune-of-acrobatics'] },
      })),
    }
    const synced = syncFilterPlanCatalog(validateFilterPlan(withStale), items)
    for (const rule of synced.rules) {
      expect(rule.items.ids).toEqual(['Currency:exalted', 'Currency:chaos', 'Fragments:emblem'])
      expect(rule.syncItemsWithCatalog).toBe(true)
    }

    const expandedCatalog = [...items, { id: 'Currency:mirror', category: 'Currency', name: 'Mirror of Kalandra' }]
    const expanded = syncFilterPlanCatalog(synced, expandedCatalog)
    expect(expanded.rules.every((rule) => rule.items.ids.includes('Currency:mirror'))).toBe(true)
  })

  it('only prunes stale IDs from custom item selections', () => {
    const plan = defaultFilterPlan(items)
    const custom = {
      ...plan,
      rules: plan.rules.map((rule, index) => {
        if (index !== 0) return rule
        const { syncItemsWithCatalog: _marker, ...customRule } = rule
        return { ...customRule, items: { enabled: true, ids: ['Currency:exalted', 'Runes:rune-of-acrobatics'] } }
      }),
    }
    const synced = syncFilterPlanCatalog(custom, items)
    expect(synced.rules[0].items.ids).toEqual(['Currency:exalted'])
    expect(synced.rules[0].syncItemsWithCatalog).toBeUndefined()
    expect(synced.rules[1].items.ids).toEqual(['Currency:exalted', 'Currency:chaos', 'Fragments:emblem'])
  })

  it('recognizes the untouched legacy default plan for migration', () => {
    const legacy = defaultFilterPlan()
    expect(isLegacyDefaultPlan(legacy)).toBe(false)
    expect(isLegacyDefaultPlan(undefined)).toBe(false)
    const legacyEffects: FilterEffects[] = [
      { beam: { color: 'White' }, icon: { size: 1, color: 'Yellow', shape: 'Circle' }, fontSize: 42, text: [0, 0, 0, 255], border: [0, 0, 0, 255], background: [245, 139, 87, 255], sound: { id: 2, volume: 300 } },
      { beam: { color: 'Yellow' }, icon: { size: 1, color: 'Yellow', shape: 'Circle' }, fontSize: 42, text: [0, 0, 0, 255], border: [0, 0, 0, 255], background: [245, 105, 90, 255], sound: { id: 2, volume: 300 } },
      { beam: { color: 'Red' }, icon: { size: 0, color: 'Red', shape: 'Circle' }, fontSize: 45, text: [255, 255, 255, 255], border: [255, 255, 255, 255], background: [245, 105, 90, 255], sound: { id: 1, volume: 300 } },
      { beam: { color: 'Red' }, icon: { size: 0, color: 'Red', shape: 'Star' }, fontSize: 45, text: [255, 0, 0, 255], border: [255, 0, 0, 255], background: [255, 255, 255, 255], sound: { id: 6, volume: 300 } },
    ]
    const legacyShape: FilterPlan = {
      rules: ['exalted', 'chaos', 'annulment', 'divine'].map((unit, index) => ({
        id: `tier-${unit}`, name: ['Exalted', 'Chaos', 'Annulment', 'Divine'][index],
        enabled: true, hidden: false, items: { enabled: false, ids: [] },
        price: {
          enabled: true,
          min: { value: 1, unit: unit as FilterPriceUnit },
          ...(index < 3 ? { max: { value: 1, unit: ['chaos', 'annulment', 'divine'][index] as FilterPriceUnit } } : {}),
        },
        drop: {}, effects: legacyEffects[index],
      })),
      excluded: [], standalone: false,
    }
    expect(isLegacyDefaultPlan(legacyShape)).toBe(true)
    expect(isLegacyDefaultPlan({ ...legacyShape, rules: legacyShape.rules.map((rule, index) => index === 1 ? { ...rule, name: '改过' } : rule) })).toBe(false)
  })
})
