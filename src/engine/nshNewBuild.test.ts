import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { translateClassName } from '@/i18n/classNames'
import { FALLBACK_TREE_VERSIONS, parseTreeDataResource } from '@/engine/treeDataResource'
import { createLocalBuild, fromSpoe, serializeBuild } from '../../native/nsh-preview/ui/builds'
import { createTreeSnapshot } from '../../native/nsh-preview/ui/treeEdits'

const resource = (path: string) => JSON.parse(readFileSync(`public/${path}`, 'utf8'))
const versions: string[] = resource('data/tree-versions.json')

describe('NSH new build resources', () => {
  it('defaults to the current PoB tree with matching Lua and planner data', () => {
    const runtime = resource('pob-lua/manifest.json')
    expect(versions).toEqual(FALLBACK_TREE_VERSIONS)
    expect(versions[0]).toBe('1_0')
    expect(runtime.version).toBe(versions[0])
    for (const version of versions) {
      expect(runtime.files.some((file: { path: string }) => file.path === `TreeData/${version}/tree.lua`)).toBe(true)
      expect(resource(`data/build-planner-passives-${version}.json`).treeVersion).toBe(version)
    }
  })

  it.each(versions)('translates every playable class and ascendancy offline in %s', version => {
    const tree = parseTreeDataResource(resource(`data/tree-web-${version}.json`), version)
    for (const player of Object.values(tree.constants.classes)) {
      expect(tree.nodes[player.startNodeId ?? '']?.type).toBe('ClassStart')
      for (const entry of [player, ...player.ascendancies]) {
        const name = entry.displayName || entry.name
        expect(translateClassName(name, 'en')).toBe(name)
        for (const locale of ['zh-rCN', 'zh-rTW', 'ko-KR'] as const) {
          expect(translateClassName(name, locale), `${locale}: ${name}`).not.toBe(name)
        }
      }
    }
    expect(translateClassName('Future Class', 'zh-rCN')).toBe('Future Class')
  })

  it.each([
    ['Duelist', 'Knight', '决斗者', '骑士'],
    ['Shadow', 'Assassin', '暗影', '刺客'],
  ])('preserves PoB IDs for %s after saving and reopening', async (name, asc, cn, ascCn) => {
    const tree = parseTreeDataResource(resource('data/tree-web-1_0.json'), '1_0')
    const [classId, player] = Object.entries(tree.constants.classes).find(([, cls]) => cls.name === name)!
    const ascendancy = player.ascendancies.find(entry => entry.name === asc)!
    const ascendancyId = ascendancy.id || asc
    expect(translateClassName(name, 'zh-rCN')).toBe(cn)
    expect(translateClassName(asc, 'zh-rCN')).toBe(ascCn)
    const draft = createLocalBuild(tree, { name: 'Example', classId, ascendancyId, realm: 'cn' })
    const { content } = await serializeBuild(draft, 'Example', 'cn')
    const { session } = await fromSpoe(content)
    expect(session.object.toXml()).toContain(`className="${name}"`)
    expect(session.object.toXml()).toContain(`ascendClassName="${asc}"`)
    expect(session.object.getTreeState()).toMatchObject({
      treeVersion: '1_0', classId,
      classInternalId: String(player.integerId), ascendancyInternalId: ascendancy.internalId,
    })
    const view = createTreeSnapshot(session, 'test', tree, 'zh-rCN', 0, '')
    expect(view).toMatchObject({ classId, ascendancyId })
    expect(view.availableNodes.length).toBeGreaterThan(0)
  })
})
