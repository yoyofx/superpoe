import { describe, expect, it } from 'vitest'
import { filterLocalEquipment } from '../../native/nsh-preview/ui/equipmentSearchModel'
import { deriveItemView, librarySearchValues, normalizeEquipmentLibraryQuery } from './equipmentLibrarySearch'

const items = [
  { id: 'root', folderId: null, archived: false },
  { id: 'folder', folderId: 'melee', archived: false },
  { id: 'archived', folderId: 'melee', archived: true },
  { id: 'other', folderId: 'other', archived: false },
]

function makeValues(note = 'Keep for mapping') {
  return librarySearchValues({
    view: deriveItemView({ format: 'pob2-item', raw: 'Rarity: RARE\nSun Knuckle\nIron Ring\nImplicits: 0\n+55 to maximum Life' }),
    sources: [{ display: { locale: 'unknown', name: '烈阳之握', baseType: '铁戒指', modifiers: ['火焰抗性'] } }],
    note, tags: ['Bossing'],
  }, 'Melee')
}

describe('NSH local equipment search', () => {
  const index = new Map(items.map(item => [item.id, makeValues()]))

  it('searches item names, base types, modifiers, localized text, tags, notes and folder names', () => {
    for (const term of [' SUN ', 'iron ring', 'maximum life', '烈阳', '火焰抗性', 'bossing', 'mapping', 'melee']) {
      expect(filterLocalEquipment(items, null, false, normalizeEquipmentLibraryQuery(term), index).map(item => item.id)).toEqual(['root'])
    }
    expect(filterLocalEquipment(items, null, false, 'no match', index)).toEqual([])
  })

  it('keeps folder and archive filters in effect with and without a query', () => {
    expect(filterLocalEquipment(items, 'melee', false, 'life', index).map(item => item.id)).toEqual(['folder'])
    expect(filterLocalEquipment(items, 'melee', true, 'life', index).map(item => item.id)).toEqual(['folder', 'archived'])
    expect(filterLocalEquipment(items, null, false, '', undefined).map(item => item.id)).toEqual(['root'])
    expect(filterLocalEquipment(items, 'other', false, 'life', index).map(item => item.id)).toEqual(['other'])
  })

  it('waits for search data and uses refreshed metadata when the index changes', () => {
    expect(filterLocalEquipment(items, null, false, 'mapping', undefined)).toEqual([])
    expect(filterLocalEquipment(items, null, false, 'mapping', null)).toEqual([])
    expect(filterLocalEquipment(items, null, false, 'mapping', index)).toHaveLength(1)
    const refreshed = new Map([['root', makeValues('Now saved for bosses')]])
    expect(filterLocalEquipment(items, null, false, 'mapping', refreshed)).toEqual([])
    expect(filterLocalEquipment(items, null, false, 'bosses', refreshed)).toHaveLength(1)
  })
})
