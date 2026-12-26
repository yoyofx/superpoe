import { describe, expect, it } from 'vitest'
import { canMoveMarketFolder, canProbeInitialFilter, canSendOfficialFilter, isMarketShortcut, shortcutLoadCommand, visibleMarketFolders, type MarketPanel } from '../../native/nsh-preview/ui/MarketShortcutModel'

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

  it('limits folder moves by destination depth and subtree height', () => {
    const folders = [
      { id: 'a', name: 'A' }, { id: 'b', name: 'B', parentId: 'a' },
      { id: 'c', name: 'C', parentId: 'b' }, { id: 'other', name: 'Other' },
    ]
    expect(canMoveMarketFolder(folders, 'b', 'other')).toBe(true)
    expect(canMoveMarketFolder(folders, 'a', 'other')).toBe(false)
    expect(canMoveMarketFolder(folders, 'a', 'c')).toBe(false)
    expect(canMoveMarketFolder(folders, 'c', null)).toBe(true)
    expect(canMoveMarketFolder(folders, 'missing', null)).toBe(false)
    expect(canMoveMarketFolder(folders, 'c', 'missing')).toBe(false)
  })

  it('reveals nested folders only when their ancestors are expanded', () => {
    const folders = [
      { id: 'a', name: 'A' }, { id: 'b', name: 'B', parentId: 'a' },
      { id: 'c', name: 'C', parentId: 'b' }, { id: 'other', name: 'Other' },
    ]
    const ids = (expanded: string[]) => visibleMarketFolders(folders, new Set(expanded)).map(row => row.folder.id)
    expect(ids([])).toEqual(['a', 'other'])
    expect(ids(['a'])).toEqual(['a', 'b', 'other'])
    expect(ids(['a', 'b'])).toEqual(['a', 'b', 'c', 'other'])
    expect(ids(['b'])).toEqual(['a', 'other'])
  })

  it('allows legacy deep subtrees to move upward without permitting a deeper hierarchy', () => {
    const folders = [
      { id: 'a', name: 'A' }, { id: 'b', name: 'B', parentId: 'a' },
      { id: 'c', name: 'C', parentId: 'b' }, { id: 'd', name: 'D', parentId: 'c' },
      { id: 'e', name: 'E', parentId: 'd' }, { id: 'other', name: 'Other' },
    ]
    expect(canMoveMarketFolder(folders, 'b', null)).toBe(true)
    expect(canMoveMarketFolder(folders, 'b', 'other')).toBe(false)
    expect(canMoveMarketFolder(folders, 'a', 'other')).toBe(false)
    expect(visibleMarketFolders(folders, new Set(['a', 'b', 'c', 'd'])).map(row => row.folder.id))
      .toEqual(['a', 'b', 'c', 'd', 'e', 'other'])
  })
})
