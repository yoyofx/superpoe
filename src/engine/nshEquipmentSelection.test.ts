import { describe, expect, it } from 'vitest'
import { moveEquipmentSequentially, selectEquipment } from '../../native/nsh-preview/ui/EquipmentSelection'

const ids = ['a', 'b', 'c', 'd']
const plain = { toggle: false, range: false }
const toggle = { toggle: true, range: false }
const range = { toggle: false, range: true }

describe('NSH equipment selection', () => {
  it('replaces the selection for an ordinary click', () => {
    expect(selectEquipment(ids, ['a', 'c'], 'c', 'b', plain)).toEqual(['b'])
  })

  it('toggles an item without changing other selections', () => {
    expect(selectEquipment(ids, ['a', 'c'], 'c', 'b', toggle)).toEqual(['a', 'c', 'b'])
    expect(selectEquipment(ids, ['a', 'c'], 'c', 'a', toggle)).toEqual(['c'])
  })

  it('selects inclusive ranges in either direction', () => {
    expect(selectEquipment(ids, ['b'], 'b', 'd', range)).toEqual(['b', 'c', 'd'])
    expect(selectEquipment(ids, ['d'], 'd', 'b', range)).toEqual(['b', 'c', 'd'])
  })

  it('can add a range and ignores an item outside the visible folder', () => {
    expect(selectEquipment(ids, ['a'], 'b', 'd', { toggle: true, range: true })).toEqual(ids)
    expect(selectEquipment(ids, ['a'], 'a', 'other', plain)).toEqual(['a'])
  })

  it('falls back to an ordinary click for a stale range anchor', () => {
    expect(selectEquipment(ids, ['a'], 'other', 'c', range)).toEqual(['c'])
  })

  it('stops on a failed move and keeps only successful items out of the retry list', async () => {
    let pending = ['a', 'b', 'c']
    const calls: string[] = []
    const completed: string[] = []
    await expect(moveEquipmentSequentially(pending, async id => {
      calls.push(id)
      if (id === 'b') throw new Error('move failed')
      return id.toUpperCase()
    }, (id, result) => {
      pending = pending.filter(entry => entry !== id)
      completed.push(result)
    })).rejects.toThrow('move failed')
    expect(calls).toEqual(['a', 'b'])
    expect(completed).toEqual(['A'])
    expect(pending).toEqual(['b', 'c'])
    await moveEquipmentSequentially(pending, async id => id.toUpperCase(), (id, result) => {
      pending = pending.filter(entry => entry !== id)
      completed.push(result)
    })
    expect(completed).toEqual(['A', 'B', 'C'])
    expect(pending).toEqual([])
  })
})
