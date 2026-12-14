import { describe, expect, it } from 'vitest'
import { clipEquipmentDropRectangle, createEquipmentDragSession, equipmentDragSelection, equipmentDragTarget, equipmentDropTargetAt } from '../../native/nsh-preview/ui/EquipmentDragModel'

const targets = [
  { key: 'root', x: 0, y: 0, width: 20, height: 20 },
  { key: 'folder:child', x: 25, y: 0, width: 30, height: 20 },
]

describe('NSH equipment drag targets', () => {
  it('hits measured folders only, including top and left but excluding right and bottom edges', () => {
    expect(equipmentDropTargetAt(0, 0, targets)).toBe('root')
    expect(equipmentDropTargetAt(20, 0, targets)).toBeNull()
    expect(equipmentDropTargetAt(25, 19, targets)).toBe('folder:child')
    expect(equipmentDropTargetAt(25, 20, targets)).toBeNull()
    expect(equipmentDropTargetAt(1, 1, [{ key: 'empty', x: 0, y: 0, width: 0, height: 20 }])).toBeNull()
  })

  it('does not drop on a click and clears the target when the pointer leaves', () => {
    expect(equipmentDragTarget({ x: 2, y: 2 }, { x: 4, y: 4 }, targets)).toBeNull()
    expect(equipmentDragTarget({ x: 2, y: 2 }, { x: 7, y: 2 }, targets)).toBe('root')
    expect(equipmentDragTarget({ x: 2, y: 2 }, { x: 22, y: 2 }, targets)).toBeNull()
  })

  it('clips partially visible folders and rejects offscreen rows', () => {
    const viewport = { x: 10, y: 10, width: 30, height: 30 }
    expect(clipEquipmentDropRectangle({ key: 'partial', x: 0, y: 20, width: 25, height: 30 }, viewport))
      .toEqual({ key: 'partial', x: 10, y: 20, width: 15, height: 20 })
    expect(clipEquipmentDropRectangle({ key: 'hidden', x: 0, y: 40, width: 20, height: 10 }, viewport)).toBeNull()
  })

  it('drags the visible selection only when the grabbed item belongs to it', () => {
    expect(equipmentDragSelection('b', ['a', 'b', 'hidden'], ['a', 'b', 'c'])).toEqual(['a', 'b'])
    expect(equipmentDragSelection('c', ['a', 'b'], ['a', 'b', 'c'])).toEqual(['c'])
    expect(equipmentDragSelection('hidden', ['hidden'], ['a', 'b', 'c'])).toEqual([])
  })
})

describe('NSH equipment drag session', () => {
  const event = (x: number, y: number, touches = 1, identifier = 1) => ({ identifier, touches, point: { x, y } })
  const measurement = { pagePosition: { x: 20, y: 20 }, bounds: { size: { width: 30, height: 30 } } }

  it('commits only the hovered valid folder on release', async () => {
    const drops: string[] = []
    let active: string | null = null, hover: string | null = null
    const session = createEquipmentDragSession({ enabled: () => true, targetKeys: () => ['folder:a'],
      onActive: value => { active = value }, onHover: value => { hover = value },
      onDrop: (id, key) => drops.push(id + ':' + key) })
    session.register('folder:a', { measure: async () => measurement })
    session.begin('item', event(0, 0))
    expect(session.wants(event(0, 0))).toBe(true)
    expect(session.grant()).toBe(true)
    await session.measure()
    session.track(event(25, 25))
    expect(active).toBe('item')
    expect(hover).toBe('folder:a')
    session.release(event(25, 25, 0))
    expect(drops).toEqual(['item:folder:a'])
    expect(active).toBeNull()
    expect(hover).toBeNull()
  })

  it('discards pending measurements when a drag is cancelled', async () => {
    let resolve!: (value: typeof measurement) => void
    const pending = new Promise<typeof measurement>(done => { resolve = done })
    const drops: string[] = []
    let hover: string | null = null
    const session = createEquipmentDragSession({ enabled: () => true, targetKeys: () => ['folder:a'],
      onActive: () => {}, onHover: value => { hover = value }, onDrop: (id, key) => drops.push(id + key) })
    session.register('folder:a', { measure: () => pending })
    session.begin('item', event(0, 0))
    const measured = session.measure()
    session.track(event(25, 25))
    session.cancel()
    resolve(measurement)
    await measured
    session.release(event(25, 25, 0))
    expect(hover).toBeNull()
    expect(drops).toEqual([])
  })

  it('does not use stale measurements for a recycled folder row', async () => {
    let resolve!: (value: typeof measurement) => void
    const pending = new Promise<typeof measurement>(done => { resolve = done })
    let key = 'folder:a', hover: string | null = null
    const drops: string[] = []
    const session = createEquipmentDragSession({ enabled: () => true, targetKeys: () => ['folder:a', 'folder:b'],
      onActive: () => {}, onHover: value => { hover = value }, onDrop: (id, target) => drops.push(id + ':' + target) })
    session.registerDynamic({ measure: () => pending }, () => key)
    session.begin('item', event(0, 0))
    const measured = session.measure()
    key = 'folder:b'
    resolve(measurement)
    await measured
    session.track(event(25, 25))
    expect(hover).toBeNull()
    await session.measure()
    expect(hover).toBe('folder:b')
    session.release(event(25, 25, 0))
    expect(drops).toEqual(['item:folder:b'])
  })

  it('invalidates old hit areas while a scroll remeasurement is pending', async () => {
    let resolve!: (value: typeof measurement) => void
    const pending = new Promise<typeof measurement>(done => { resolve = done })
    let slow = false, hover: string | null = null
    const drops: string[] = []
    const session = createEquipmentDragSession({ enabled: () => true, targetKeys: () => ['folder:a'],
      onActive: () => {}, onHover: value => { hover = value }, onDrop: (id, target) => drops.push(id + target) })
    session.register('folder:a', { measure: () => slow ? pending : Promise.resolve(measurement) })
    session.begin('item', event(0, 0))
    await session.measure()
    session.track(event(25, 25))
    expect(hover).toBe('folder:a')
    slow = true
    const measured = session.measure()
    expect(hover).toBeNull()
    session.release(event(25, 25, 0))
    resolve(measurement)
    await measured
    expect(hover).toBeNull()
    expect(drops).toEqual([])
  })

  it('cancels a drag when another pointer is added', async () => {
    const drops: string[] = []
    const session = createEquipmentDragSession({ enabled: () => true, targetKeys: () => ['folder:a'],
      onActive: () => {}, onHover: () => {}, onDrop: (id, target) => drops.push(id + target) })
    session.register('folder:a', { measure: async () => measurement })
    session.begin('item', event(0, 0))
    await session.measure()
    session.track(event(25, 25))
    session.start(event(25, 25, 2))
    session.release(event(25, 25, 0))
    expect(drops).toEqual([])
  })

  it('cancels if the dragged item or target becomes unavailable', async () => {
    let enabled = true, keys = ['folder:a']
    const drops: string[] = []
    const session = createEquipmentDragSession({ enabled: () => enabled, targetKeys: () => keys,
      onActive: () => {}, onHover: () => {}, onDrop: (id, target) => drops.push(id + target) })
    session.register('folder:a', { measure: async () => measurement })
    session.begin('item', event(0, 0))
    await session.measure()
    session.track(event(25, 25))
    enabled = false
    session.release(event(25, 25, 0))
    enabled = true
    session.begin('item', event(0, 0))
    await session.measure()
    session.track(event(25, 25))
    keys = []
    session.release(event(25, 25, 0))
    expect(drops).toEqual([])
  })
})
