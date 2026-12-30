import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTreeDataResource } from './treeDataResource'
import { createLocalBuild } from '../../native/nsh-preview/ui/builds'
import { createTreeSnapshot } from '../../native/nsh-preview/ui/treeEdits'
import { previewPath, treeScene, zoomAt } from '../../native/nsh-preview/ui/nativeTree'

const tree = parseTreeDataResource(JSON.parse(readFileSync('public/data/tree-web-1_0.json', 'utf8')), '1_0')
const scene = treeScene(tree, '6', 'Lich', [])

describe('NSH native passive tree', () => {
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
