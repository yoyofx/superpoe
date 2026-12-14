import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createActiveBuildSessionFromXml } from '@/engine/pobBuildSession'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { ascendancyEdit, classEdit, createTreeSnapshot, isJewelSocket, jewelEdit, treeEdit } from '../../native/nsh-preview/ui/treeEdits'

describe('NSH passive tree edits', () => {
  it('rejects stale and cross-session canvas actions without changing the canonical XML', () => {
    const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
    const session = createActiveBuildSessionFromXml('fixture', xml)
    const version = session.object.getTreeState().treeVersion
    const data = parseTreeDataResource(JSON.parse(readFileSync('public/data/tree-web-' + version + '.json', 'utf8')), version)
    const initial = createTreeSnapshot(session, 'current-view', data, 'en', 0, '')
    const nodeId = initial.allocatedNodes.find((id) => {
      const node = data.nodes[id]
      return node?.type === 'Normal' && !node.isJewelSocket
    })!
    expect(nodeId).toMatch(/^\d+$/)
    const action = { type: 'tree.toggle', nodeId, sessionId: initial.sessionId, revision: initial.revision } as const
    const next = treeEdit(session, initial.sessionId, data, 0, action)
    expect(next?.nodes).not.toContain(nodeId)
    expect(session.apply({ type: 'replace-tree-state', state: next! }).changed).toBe(true)
    const edited = session.object.snapshot()

    expect(treeEdit(session, initial.sessionId, data, 0, action)).toBeNull()
    expect(treeEdit(session, 'new-view', data, 0, { ...action, revision: edited.revision })).toBeNull()
    expect(treeEdit(session, initial.sessionId, data, 0, { ...action, nodeId: '999999999999', revision: edited.revision })).toBeNull()
    expect(session.object.snapshot()).toEqual(edited)
  })

  it('accepts a PoB jewel only in an allocated socket of the current revision', () => {
    const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
    const session = createActiveBuildSessionFromXml('fixture', xml)
    const tree = session.object.getTreeState()
    const data = parseTreeDataResource(JSON.parse(readFileSync('public/data/tree-web-' + tree.treeVersion + '.json', 'utf8')), tree.treeVersion)
    const socket = '21984'
    const raw = ['Rarity: RARE', 'Test Jewel', 'Ruby', 'Implicits: 0', '3% increased maximum Life'].join('\n')
    const unallocated = Object.keys(data.nodes).find((id) => isJewelSocket(data.nodes[id]) && !tree.nodes.includes(id))!
    expect(jewelEdit(session, data, unallocated, session.revision, raw)).toBeNull()
    const toggle = { type: 'tree.toggle', nodeId: unallocated, sessionId: 'view', revision: session.revision } as const
    expect(treeEdit(session, 'view', data, 0, toggle)).toBeNull()
    expect(treeEdit(session, 'view', data, 0, toggle, true)?.nodes).toContain(unallocated)
    expect(() => jewelEdit(session, data, socket, session.revision, raw.replace('Ruby', 'Steel Plate'))).toThrow('PoB jewel item text')
    const command = jewelEdit(session, data, socket, session.revision, raw)!
    const revision = session.revision
    expect(session.apply(command).changed).toBe(true)
    expect(jewelEdit(session, data, socket, revision)).toBeNull()
    expect(jewelEdit(session, data, socket, session.revision, raw)).toBeNull()
    expect(createTreeSnapshot(session, 'view', data, 'en', 0, '', socket).jewels[socket].name).toBe('Test Jewel')
  })

  it('resets only the current spec on class change and supports exact undo', () => {
    const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
      .replace(/masteryEffects="[^"]*"/, '').replace('<Spec ', '<Spec masteryEffects="{123,456}" ')
      .replace('</Tree>', '<Spec classId="6" treeVersion="0_4" nodes="40721,65413"/></Tree>')
    const session = createActiveBuildSessionFromXml('fixture', xml)
    const original = session.object.toXml()
    const specs = session.object.getTreeSpecStates()
    const data = parseTreeDataResource(JSON.parse(readFileSync('public/data/tree-web-0_4.json', 'utf8')), '0_4')
    const id = Object.keys(data.constants.classes).find(key => data.constants.classes[key].name === 'Ranger')!
    const revision = session.revision
    expect(classEdit(session, data, 'missing', revision)).toBeNull()
    expect(session.apply(classEdit(session, data, id, revision)!).changed).toBe(true)
    expect(classEdit(session, data, '6', revision)).toBeNull()
    expect(classEdit(session, data, id, session.revision)).toBeNull()
    const tree = session.object.getTreeState()
    expect(tree.className).toBe('Ranger')
    expect(tree.nodes).toContain(data.constants.classes[id].startNodeId)
    expect(tree.nodes.length).toBeLessThanOrEqual(2)
    expect(Object.keys(tree.masterySelections ?? {})).toHaveLength(0)
    expect(Object.keys(tree.jewelSockets ?? {})).toHaveLength(0)
    expect(session.object.getTreeSpecStates().specs[1]).toEqual(specs.specs[1])
    session.restoreXml(original)
    expect(session.object.toXml()).toEqual(original)
  })

  it('switches only the active Spec, with a canonical class id and no leftover old ascendancy allocations', () => {
    const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8').replace('</Tree>',
      '<Spec classId="6" ascendClassId="1" ascendancyInternalId="Sorceress1" treeVersion="0_4" nodes="40721,65413"/></Tree>')
    const session = createActiveBuildSessionFromXml('fixture', xml)
    const original = session.object.getTreeSpecStates()
    const data = parseTreeDataResource(JSON.parse(readFileSync('public/data/tree-web-0_4.json', 'utf8')), '0_4')
    const revision = session.revision
    expect(ascendancyEdit(session, data, 'Deadeye', revision)).toBeNull()
    expect(ascendancyEdit(session, data, 'Stormweaver', revision)).toBeNull()
    expect(session.apply(ascendancyEdit(session, data, 'Chronomancer', revision)!).changed).toBe(true)
    const switched = session.object.getTreeSpecStates()
    expect(switched.specs[1]).toEqual(original.specs[1])
    expect(switched.specs[0].nodes).toContain('22147')
    expect(switched.specs[0].nodes).not.toContain('40721')
    expect(ascendancyEdit(session, data, 'Stormweaver', revision)).toBeNull()
    expect(createTreeSnapshot(session, 'view', data, 'en', 0, '').ascendancyId).toBe('Chronomancer')

    expect(session.apply(ascendancyEdit(session, data, '', session.revision)!).changed).toBe(true)
    const unascended = session.object.getTreeState()
    expect(unascended).toMatchObject({ ascendClassId: '0', ascendancyName: 'None' })
    expect(unascended.ascendancyInternalId).toBeUndefined()
    expect(unascended.nodes).not.toContain('22147')
  })
})
