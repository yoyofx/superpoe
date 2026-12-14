import { describe, expect, it } from 'vitest'
import { canProbeInitialFilter, canSendOfficialFilter, isMarketShortcut, shortcutLoadCommand, type MarketPanel } from '../../native/nsh-preview/ui/MarketShortcutModel'

describe('NSH marketplace shortcuts', () => {
  const panels: MarketPanel[] = [null, 'filters', 'listings', 'favorites', 'searches', 'price', 'find-better', 'live', 'opportunity-history']

  it('treats only the three sidebar tabs as shortcuts and requests the corresponding native data', () => {
    expect(panels.filter(isMarketShortcut)).toEqual(['listings', 'favorites', 'searches'])
    expect(shortcutLoadCommand('listings')).toBe('read-listings')
    expect(shortcutLoadCommand('favorites')).toBe('list-favorites')
    expect(shortcutLoadCommand('searches')).toBe('list-searches')
  })

  it('allows the initial filter probe without taking over another workspace', () => {
    expect(panels.filter(canProbeInitialFilter)).toEqual([null, 'listings'])
  })

  it('sends filter actions only from the market tab or the filter editor', () => {
    expect(panels.filter(canSendOfficialFilter)).toEqual(['filters', 'listings'])
  })
})
