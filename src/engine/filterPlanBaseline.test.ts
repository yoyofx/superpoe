import { describe, expect, it } from 'vitest'
import type { FilterPlanItem } from '../types/filterPlan.js'
import { baselineStyle, filterBlocks, inspectBaseline } from './filterPlanBaseline.js'

const exalted: FilterPlanItem = { id: 'exalted', category: 'Currency', name: 'Exalted Orb', base: 'Exalted Orb', class: 'Stackable Currency', currencyProbe: true }
const annul: FilterPlanItem = { id: 'annul', category: 'Currency', name: 'Orb of Annulment', base: 'Orb of Annulment', class: 'Stackable Currency', currencyProbe: true }
const chaos: FilterPlanItem = { id: 'chaos', category: 'Currency', name: 'Chaos Orb', base: 'Chaos Orb', class: 'Stackable Currency', currencyProbe: true }
const divine: FilterPlanItem = { id: 'divine', category: 'Currency', name: 'Divine Orb', base: 'Divine Orb', class: 'Stackable Currency', currencyProbe: true }

const text = `Show
  Class == "Stackable Currency"
  SetTextColor 200 200 200 255
  Continue
Show
  BaseType == "Exalted Orb" "Orb of Annulment"
  SetFontSize 35
  CustomAlertSoundOptional "shared # sound.ogg" 85 # comment
  Continue
Show
  BaseType == "Exalted Orb"
  SetFontSize 42
  PlayEffect Red Temp
  MinimapIcon 0 Red Star
Hide
  BaseType == "Chaos Orb"
Show
  BaseType == "Divine Orb"
  PlayAlertSoundPositional 6 100
Show`

describe('filter baseline inspection', () => {
  it('inherits effects through first match, Continue and quoted custom paths', () => {
    const { styles } = inspectBaseline(text, [exalted, annul, chaos, divine])
    expect(styles.exalted.effects).toEqual({
      fontSize: 42,
      text: [200, 200, 200, 255],
      beam: { color: 'Red', temporary: true },
      icon: { size: 0, color: 'Red', shape: 'Star' },
      sound: { file: 'shared # sound.ogg', optional: true },
    })
    expect(styles.exalted.actions).toContain('CustomAlertSoundOptional "shared # sound.ogg" 85')
    expect(styles.annul.effects?.fontSize).toBe(35)
    expect(styles.chaos.warning).toContain('Chaos Orb')
    expect(styles.divine.effects?.sound).toEqual({ id: 6, volume: 100, positional: true })
  })

  it('warns instead of guessing when an unknown condition matters', () => {
    const baseline = 'Show\n BaseType == "Exalted Orb"\n AreaLevel >= 10\n SetFontSize 45\nShow'
    const { styles } = inspectBaseline(baseline, [exalted])
    expect(styles.exalted.warning).toBeTruthy()
    expect(styles.exalted.effects).toEqual({})
  })

  it('deduplicates presets by effect and records only resolved source items', () => {
    const baseline = `Show
    Class == "Stackable Currency"
    BaseType == "Exalted Orb" "Orb of Annulment"
    SetFontSize 36
    Continue
  Show
    BaseType == "Exalted Orb" "Orb of Annulment"
    PlayEffect Green
  Show
    BaseType == "Not In Catalog"
    PlayEffect Pink
  Show
    BaseType == "Chaos Orb"
    AreaLevel >= 10
    PlayEffect Red
  Show`
    const { presets, styles } = inspectBaseline(baseline, [exalted, annul, chaos])
    const combined = presets.filter((preset) => preset.beam?.color === 'Green' && preset.fontSize === 36)
    expect(combined).toHaveLength(1)
    expect(combined[0].sourceItemIds).toEqual(['exalted', 'annul'])
    expect(presets.find((preset) => preset.beam?.color === 'Pink')?.sourceItemIds).toBeUndefined()
    expect(presets.find((preset) => preset.beam?.color === 'Red')?.sourceItemIds).toBeUndefined()
    expect(styles.chaos.warning).toContain('Chaos Orb')
  })

  it('keeps the shared resolver consistent with baselineStyle', () => {
    const index = filterBlocks(text)
    const style = baselineStyle(index, exalted)
    const inspected = inspectBaseline(text, [exalted])
    expect(style).toEqual(inspected.styles.exalted.actions)
    expect(style).toContain('SetFontSize 42')
  })

  it('resolves exchange catalog items by name and stackable-currency class', () => {
    const orb: FilterPlanItem = { id: 'Currency:exalted', category: 'Currency', name: 'Exalted Orb' }
    const baseline = 'Show\n    Class == "Stackable Currency"\n    SetFontSize 40\n    Continue\nShow\n    BaseType == "Exalted Orb"\n    PlayEffect Red\nShow'
    const { styles } = inspectBaseline(baseline, [orb])
    expect(styles['Currency:exalted'].effects).toEqual({ fontSize: 40, beam: { color: 'Red' } })
    expect(baselineStyle(filterBlocks(baseline), orb)).toContain('SetFontSize 40')
  })
})
