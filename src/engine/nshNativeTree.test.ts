import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTreeDataResource } from './treeDataResource'
import { createLocalBuild } from '../../native/nsh-preview/ui/builds'
import { createTreeSnapshot, jewelRadiusKey } from '../../native/nsh-preview/ui/treeEdits'
import { backgroundFiles, previewPath, treeGraphics, treeScene, wheelFactor, zoomAt } from '../../native/nsh-preview/ui/nativeTree'

const tree = parseTreeDataResource(JSON.parse(readFileSync('public/data/tree-web-1_0.json', 'utf8')), '1_0')
const scene = treeScene(tree, '6', 'Lich')

describe('NSH native passive tree', () => {
  it('handles fractional trackpad deltas and reversible wheel steps', () => {
    expect(wheelFactor(-1, 'lines')).toBeCloseTo(1.15)
    expect(wheelFactor(-1, 'lines') * wheelFactor(1, 'lines')).toBeCloseTo(1)
    expect(wheelFactor(-0.5, 'points') ** 180).toBeCloseTo(1.2)
  })

  it.each([['44871', 54], ['59636', 80], ['49547', 120], ['3367', 76]] as const)(
    'hits the frame of %s at every zoom, excluding glow and empty space', (id, radius) => {
      const p = scene.nodes.get(id)!
      for (const zoom of [0.01, 0.2, 0.5]) {
        const camera = { x: -p.x * zoom, y: -p.y * zoom, zoom }
        expect(scene.hit(camera, { x: (radius - 1) * zoom, y: 0 })).toBe(id)
        expect(scene.hit(camera, { x: (radius + 1) * zoom, y: 0 })).toBeNull()
      }
    })

  it('retains a socketed radius without the picker and invalidates it on item or spec changes', () => {
    const { session } = createLocalBuild(tree, { name: 'Radius', classId: '6', ascendancyId: 'Lich', realm: 'cn' })
    const state = createTreeSnapshot(session, 'canvas', tree, 'en', 0, '')
    const key = (open = false, spec = 1) => jewelRadiusKey(tree, state, spec, open)
    expect(key()).toBeNull()
    expect(key(true)).not.toBeNull()
    state.allocatedNodes.push('344', '3367')
    const jewel = { itemId: '1', rarity: 'UNIQUE', name: 'Controlled Metamorphosis', baseType: 'Diamond', lines: ['Radius: Variable'] }
    state.jewels['3367'] = jewel
    expect(key()).toBeNull() // Sinister socket
    state.jewels['344'] = jewel
    const bound = key(true)
    state.revision++
    state.allocatedNodes.push('4739')
    expect(key()).toBe(bound)
    expect(key(false, 2)).not.toBe(bound)
    jewel.lines.push('Only affects Passives in Medium Ring')
    expect(key()).not.toBe(bound)
    state.allocatedNodes = ['3367']
    expect(key()).toBeNull()
    session.dispose()
  })

  it('keeps the projected ascendancy under the cursor across the old detail threshold and zoom limits', () => {
    const p = scene.nodes.get('23710')!
    expect(p.node.ascendancyName).toBe('Lich')
    expect(p.y).not.toBe(p.node.y)
    const pointer = { x: 411, y: 207 }
    let camera = { x: pointer.x - p.x * 0.23, y: pointer.y - p.y * 0.23, zoom: 0.23 }
    for (const factor of [1.15, 100, 0.001]) {
      camera = zoomAt(camera, pointer, factor)
      expect(camera.zoom).toBeGreaterThanOrEqual(0.01)
      expect(camera.zoom).toBeLessThanOrEqual(0.5)
      expect(scene.hit(camera, pointer)).toBe('23710')
    }
    expect(scene.hit(camera, { x: 5000, y: 5000 })).toBeNull()
  })

  it('keeps both halves of an orbit and applies the same projection as the nodes', () => {
    const paired = scene.adjacent.get('151')!.filter(e => e.b.node.id === '6274')
    expect(paired.map(e => e.link.type)).toEqual(['Orbit2', 'Orbit2'])
    expect(paired[0].link.vert.Normal).not.toEqual(paired[1].link.vert.Normal)
    const arcs = scene.edges.filter(e => e.projected && e.link.type.startsWith('Orbit'))
    expect(arcs.length).toBeGreaterThan(0)
    for (const e of arcs) {
      expect(e.a.node.ascendancyName).toBe('Lich')
      expect(e.b.node.ascendancyName).toBe('Lich')
    }
  })

  it('resolves aliases after the packer transcodes and merges connector textures', () => {
    const file = '/assets/connectors/1_0/Character_orbit_normal8.png'
    const index = { connectors: { CharacterOrbit2: { Normal: { file, w: 176, h: 176 } } } }
    const aliases = [{ src: '/assets/connectors/0_5/shared.webp', alias: [file] }]
    expect(treeGraphics(JSON.stringify(index), JSON.stringify(aliases)).connectors?.CharacterOrbit2.Normal.file)
      .toBe('asset:/connectors/0_5/shared.webp')
  })

  it('selects background detail by zoom, DPI and visibility without changing screen geometry', () => {
    const image = scene.backgrounds[0]
    const levels = [2, 4, 8].map(n => ({ file: `level-${n}`, w: image.width / n, h: image.height / n }))
    const sprites = { [image.image]: { file: 'full', w: image.width, h: image.height } }
    const assets = { sprites, backgrounds: { full: levels }, jewels: {} }
    const select = (zoom: number, ratio = 1, offset = 0) => backgroundFiles(scene, assets,
      { x: 500 - image.x * zoom + offset, y: 500 - image.y * zoom, zoom }, { width: 1000, height: 1000 }, ratio)[0]
    expect(select(0.125)).toBe('level-8')
    expect(select(0.2)).toBe('level-4')
    expect(select(0.2, 2)).toBe('level-2')
    expect(select(0.5, 2)).toBe('full')
    expect(select(0.5, 2, 3000)).toBe('level-8')
  })

  it('uses the same links and weapon-aware allocation path as tree edits', () => {
    const { session } = createLocalBuild(tree, { name: 'Native', classId: '6', ascendancyId: 'Lich', realm: 'cn' })
    const state = createTreeSnapshot(session, 'canvas', tree, 'en', 1, '')
    const root = tree.constants.classes['6'].startNodeId!
    expect(scene.adjacent.get(root)?.some(e => e.a.node.id === '23710' || e.b.node.id === '23710')).toBe(false)
    expect(scene.adjacent.get(root)?.some(e => e.a.node.id === '4739' || e.b.node.id === '4739')).toBe(true)
    expect(previewPath(scene, state, '4739').has('4739')).toBe(true)
    expect(previewPath(scene, state, root).size).toBe(0)
    session.dispose()
  })
})
