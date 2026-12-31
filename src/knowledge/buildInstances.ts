import { parseSkillsXml } from '../engine/skills'
import { readTree } from '../agent/core/lab'
import type { AgentBuildSnapshot } from '../types/agent'
import type { EntityRef, createCatalog } from './catalog'

export type BuildInstance = { key: string; label: string; position: string; definition?: EntityRef }
export function indexBuild(build: AgentBuildSnapshot, catalog?: ReturnType<typeof createCatalog>) {
  const rows = new Map<string, BuildInstance>()
  const context = JSON.stringify([build.contextId, build.revision, build.weaponSet])
  function add(kind: string, ids: string[], label: string, position: string, definition?: EntityRef) {
    const key = JSON.stringify([context, kind, ...ids])
    rows.set(key, { key, label, position, definition })
  }
  const resolve = (kind: EntityRef['kind'], name: string, id?: string) => {
    if (!catalog) return
    const matches = catalog.search(id || name, { kind, exact: true })
    if (id) return matches.find((r) => r.ref.id === id)?.ref
    return matches.length === 1 ? matches[0].ref : undefined
  }
  for (const s of build.slots || []) {
    if (!s.raw || !s.itemId) continue
    const label = s.itemName || s.name
    add('equipment', [s.itemSetId, s.name, s.itemId], label, s.name, resolve('unique', label) ?? resolve('base', label))
  }
  try {
    const { groups, activeSkillSetId } = parseSkillsXml(build.xml)
    for (const group of groups)
      group.gems.forEach((gem, i) => {
        const ref = gem.skillId ? resolve('skill', gem.name, gem.skillId) : resolve('skill', gem.name)
        add('gem', [String(activeSkillSetId), group.id, String(i + 1)], gem.name, group.id + ' #' + (i + 1), ref)
      })
  } catch {
    /* Equipment remains available for older imports. */
  }
  try {
    const tree = readTree(build.xml)
    const labels = new Map(build.nodes?.map((n) => [n.id, n.name]))
    for (const id of tree.nodes) {
      const ref: EntityRef = { source: 'pob', kind: 'passive', version: tree.treeVersion, id }
      const row = catalog?.get(ref)
      add('passive', [id], labels.get(id) || row?.zhCN || row?.name || id, '天赋 ' + id, row?.ref)
    }
  } catch {
    /* Never assume the currently installed tree matches a missing version. */
  }
  return {
    context,
    rows,
    search(query: string) {
      const term = query.trim().toLowerCase()
      return [...rows.values()].filter((r) =>
        [r.label, r.position, r.definition?.id, r.definition && catalog?.get(r.definition)?.zhCN].some((v) =>
          v?.toLowerCase().includes(term),
        ),
      )
    },
  }
}
