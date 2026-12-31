import { compareCatalog } from '../knowledge/changes'
import { indexBuild } from '../knowledge/buildInstances'
import { runAgentLoop } from '../../electron/agent/agentLoop'
import { parseAgentQuestion } from '../../electron/agent/agentService'
import { expect, it, vi } from 'vitest'
import { createAgentCatalog } from '../knowledge/agentCatalog'
import { createCatalog, type Entity, type EntityRef } from '../knowledge/catalog'
import { knowledgeTools } from '../../electron/agent/localKnowledge'
import { createAgentToolRegistry } from '../agent/core/toolRegistry'

function entity(id: string, name: string): Entity {
  const ref: EntityRef = { source: 'pob', kind: 'skill', id, version: '1' }
  return {
    name,
    ref,
    zhCN: '电火花',
    tags: [],
    stats: ['伤害'],
    aliases: [],
    evidence: { source: 'catalog', subject: ref, path: 'sample', digest: 'v1', warnings: [] },
  }
}
const other = entity('2', 'Spark')
const first = { ...entity('1', 'Spark'), references: [{ label: '关联', target: other.ref }] }
const rows = [first, other, entity('3', '[DNT-UNUSED] test')]
it('rejects empty, duplicate and unexpectedly reduced catalogs and distinguishes coverage changes', () => {
  const five = Array.from({ length: 5 }, (_, i) => entity(String(i), 'Name' + i))
  expect(() => compareCatalog([], [])).toThrow()
  expect(() => compareCatalog([], [first, first])).toThrow()
  expect(() => compareCatalog(five, five.slice(0, 3))).toThrow()
  expect(
    compareCatalog(five, [...five.slice(2), { ...five[0], name: 'Changed' }, entity('10', 'New')]).skill,
  ).toMatchObject({ removed: 1, added: 1, renamed: 1 })
  expect(compareCatalog(five, five.slice(0, 4)).skill.removed).toBe(1)
})
it('marks linked guide candidates in both directions and separates missing data', () => {
  function guide(id: string): Entity {
    const ref: EntityRef = { source: 'poe2db', kind: 'guide', version: '2026', id: 'skills:' + id }
    return { ...entity(id, id), ref, evidence: { ...first.evidence, subject: ref } }
  }
  const a = { ...guide('A'), candidates: [{ label: '推荐辅助', ids: ['B', 'missing'] }] },
    b = guide('B')
  const rows = [a, b]
  const read = createAgentCatalog({ rows, catalog: createCatalog(rows, []) })
  expect(read({ op: 'links', ref: a.ref })).toMatchObject({
    items: [{ evidence: 'candidate', relation: '推荐辅助' }],
    unresolved: 1,
  })
  expect(read({ op: 'links', ref: b.ref, direction: 'in' }).items[0]).toMatchObject({
    ref: a.ref,
    evidence: 'candidate',
  })
})
const view = { rows, catalog: createCatalog(rows, []) }
it('keeps equally named builds and rolls isolated while sharing skill definitions', () => {
  const make = (contextId: string, node: string) =>
    indexBuild(
      {
        contextId,
        revision: 1,
        name: 'same',
        weaponSet: 1,
        configOverrides: {},
        xml:
          '<PathOfBuilding2><Build/><Tree><Spec treeVersion="1_0" classId="0" nodes="' +
          node +
          '"/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill><Gem skillId="1" nameSpec="Spark"/></Skill></SkillSet></Skills></PathOfBuilding2>',
        slots: [1, 2].map((i) => ({
          itemId: String(i),
          itemSetId: '1',
          itemName: 'Gold Ring',
          name: 'Ring ' + i,
          raw: 'private-' + i,
        })),
      },
      view.catalog,
    )
  const a = make('a', '12'),
    b = make('b', '13')
  expect(a.search('Gold Ring')).toHaveLength(2)
  expect(a.search('Spark')[0].definition).toBe(first.ref)
  expect(b.search('Spark')[0].definition).toBe(first.ref)
  expect(a.search('天赋 12')).toHaveLength(1)
  expect(b.search('天赋 12')).toHaveLength(0)
  expect([...a.rows.keys()].some((k) => b.rows.has(k))).toBe(false)
  expect(JSON.stringify([...a.rows.values()])).not.toContain('private-')
})
it('keeps lookup identity and cursor tied to a single index and query', () => {
  const read = createAgentCatalog(view)
  const query = { op: 'search' as const, query: '电火花', limit: 1 }
  const page = read(query)
  expect(page.items[0].ref).toEqual(read({ ...query, query: 'Spark' }).items[0].ref)
  expect(read({ ...query, cursor: page.nextCursor }).items.map((i) => i.ref)).toEqual([other.ref])
  expect(createAgentCatalog(view)({ ...query, cursor: page.nextCursor }).error).toBe('expired_cursor')
  expect(read({ ...query, version: '2' }).items).toHaveLength(0)
  expect(read({ ...query, limit: 13 }).error).toBeTruthy()
  expect(read({ op: 'links', ref: other.ref, direction: 'in' }).items[0].ref).toEqual(first.ref)
  expect(read({ op: 'detail', ref: rows[2].ref }).error).toBeTruthy()
})
it('reveals handles only within an invocation scope and keeps evidence', async () => {
  const read = createAgentCatalog(view)
  const seen: string[] = []
  const create = () =>
    createAgentToolRegistry(
      knowledgeTools(
        async (q) => read(q),
        new AbortController().signal,
        () => {},
        (r) => seen.push(r.ref.id),
        true,
      ),
    )
  const tools = create()
  const run = (name: string, args: object) => tools.invoke(name, JSON.stringify(args))
  expect(await run('search_entities', { query: 'Spark', includeHidden: true })).toHaveProperty('error')
  expect(await run('search_entities', { query: 'Spark' })).toMatchObject({
    items: [
      { ref: 'entity-1', entityId: '1' },
      { ref: 'entity-2', entityId: '2' },
    ],
  })
  expect(await run('check_mechanism_sources',{refs:['entity-1'],version:'unrelated'})).toMatchObject({versionStatus:'mismatch',engineEffect:'unverified'})
  expect(await run('check_mechanism_sources',{refs:['unseen']})).toHaveProperty('error','unknown_reference')
  expect(await run('get_entity', { ref: 'entity-1' })).toMatchObject({
    items: [{ ref: 'entity-1', entityId: '1', fields: { stats: ['伤害'] } }],
  })
  expect(await run('get_related_entities', { ref: 'entity-1' })).toMatchObject({
    items: [{ ref: 'entity-2', entityId: '2', relation: '关联' }],
  })
  expect(await create().invoke('get_entity', '{"ref":"entity-1"}')).toHaveProperty('error')
  expect(seen).toContain('1')
})
it('reviews an expert response with two read-only reviewers and reconciles supported evidence', async () => {
  const read = createAgentCatalog(view)
  const complete = vi.fn().mockResolvedValueOnce({
    role: 'assistant',
    content: null,
    tool_calls: [{ id: 'a', type: 'function', function: { name: 'search_entities', arguments: '{"query":"Spark"}' } }],
  })
  for (const content of ['draft', 'damage review', 'cost review', 'final'])
    complete.mockResolvedValueOnce({ role: 'assistant', content })
  const question = parseAgentQuestion({
    text: 'Spark',
    policy: {
      mode: 'deep',
      depth: 'expert',
      online: false,
      library: false,
      history: false,
      goal: 'balanced',
      currency: 'divine',
      budget: 0,
    },
  })
  const result = await runAgentLoop({
    question,
    provider: { complete },
    language: 'zh-rCN',
    calculate: vi.fn(),
    history: [],
    signal: new AbortController().signal,
    publishStage: () => {},
    workflow: { realm: () => 'global', listEquipment: () => [], readCatalog: async (q) => read(q) },
  })
  expect(result).toMatchObject({ status: 'answered', text: 'final' })
  expect(complete).toHaveBeenCalledTimes(5)
  for (const [request] of complete.mock.calls.slice(2)) expect(request.tools).toBeUndefined()
})
it('routes model lookups to the local index with restricted permissions', async () => {
  const read = createAgentCatalog(view)
  const complete = vi.fn()
  for (const [i, name] of ['search_entities', 'get_entity', 'get_related_entities'].entries()) {
    complete.mockResolvedValueOnce({
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          type: 'function',
          id: String(i),
          function: { name, arguments: JSON.stringify(i ? { ref: 'entity-1' } : { query: 'Spark' }) },
        },
      ],
    })
  }
  complete.mockResolvedValueOnce({ role: 'assistant', content: '电火花' })
  const question = parseAgentQuestion({
    text: 'Spark',
    policy: {
      mode: 'auto',
      online: false,
      library: false,
      history: false,
      goal: 'balanced',
      currency: 'divine',
      budget: 0,
    },
    build: { xml: '<PathOfBuilding2/>', name: 'SECRET', weaponSet: 1, configOverrides: {}, revision: 1 },
  })
  const search = vi.fn()
  const result = await runAgentLoop({
    question,
    provider: { complete },
    language: 'zh-rCN',
    calculate: vi.fn(),
    history: [],
    signal: new AbortController().signal,
    publishStage: () => {},
    search,
    workflow: { realm: () => 'global', listEquipment: () => [], readCatalog: async (q) => read(q) },
  })
  expect(result.status).toBe('answered')
  expect(result.sources[0].entity).toEqual(first.ref)
  expect(search).not.toHaveBeenCalled()
  expect(JSON.stringify(complete.mock.calls)).not.toMatch(/SECRET|<PathOfBuilding|search_poe2db/)
  expect(() => parseAgentQuestion({ text: '<PathOfBuilding2/>' })).toThrow()
  expect(() => parseAgentQuestion({ text: 'x'.repeat(180) })).toThrow()
})
