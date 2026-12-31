import { identity, type Entity, type EntityRef, type createCatalog } from './catalog.ts'
import { visible } from './browse.ts'
import type { CatalogAnswer, CatalogItem, CatalogQuery } from '../types/agentKnowledge.ts'

type View = { rows: readonly Entity[]; catalog: ReturnType<typeof createCatalog> }
const summarize = (e: Entity, relation?: string): CatalogItem => ({
  ref: e.ref,
  title: (e.zhCN || e.name).slice(0, 160),
  english: e.name.slice(0, 160),
  relation,
  evidence: e.ref.source === 'poe2db' ? 'reference' : 'definition',
  summary: (e.descriptionZhCN || e.description || (e.statsZhCN || e.stats).join(' · ')).slice(0, 240),
  warnings: e.evidence.warnings.slice(0, 4),
})

export function createAgentCatalog({ rows, catalog }: View) {
  const cursors = new Map<string, { key: string; start: number }>()
  let incoming: Map<string, { row: Entity; label: string }[]> | undefined
  function links(row: Entity) {
    return [
      ...(row.references || []),
      ...(row.ref.kind === 'guide' ? row.candidates || [] : []).flatMap((g) =>
        g.ids.map((id) => ({ target: { ...row.ref, id: 'skills:' + id }, label: g.label })),
      ),
    ]
  }
  function references(ref: EntityRef) {
    if (!incoming) {
      incoming = new Map()
      for (const row of rows)
        if (visible(row))
          for (const link of links(row)) {
            const key = identity(link.target)
            const entries = incoming.get(key) || []
            entries.push({ row, label: link.label })
            incoming.set(key, entries)
          }
    }
    return incoming.get(identity(ref)) || []
  }
  return (q: CatalogQuery): CatalogAnswer => {
    const fail = (error: string) => ({ items: [], error })
    if (q.op === 'detail') {
      const row = catalog.get(q.ref)
      if (!row || !visible(row)) return fail('stale_reference')
      const fields: Record<string, unknown> = {
        names: [row.name, row.zhCN, ...row.aliases.slice(0, 8)],
        stats: (row.statsZhCN || row.stats).slice(0, 16).map((s) => s.slice(0, 256)),
        tags: row.tags.slice(0, 16),
        source: row.ref.source,
        recipe: row.passive?.recipe,
        skill: row.skill && {type:row.skill.type,tier:row.skill.tier,naturalMaxLevel:row.skill.naturalMaxLevel,attributeScalingWeights:row.skill.requirements},
        modifier: row.modifier && {type:row.modifier.type,level:row.modifier.level,affix:row.modifier.affix,group:row.modifier.group,weights:row.modifier.weights.slice(0,32)},
        currency: row.currency && {
          ...row.currency,
          effects: (row.references || []).flatMap(link=>{
            const target=catalog.get(link.target)
            if(!target || !visible(target) || !(target.ref.kind==='craft'||(target.ref.kind==='guide'&&/^(crafting|catalysts):/.test(target.ref.id))))return []
            return [{source:target.ref.source,id:target.ref.id,version:target.ref.version,warnings:target.evidence.warnings.slice(0,4),
              lines:(target.statsZhCN||target.stats).slice(0,6).map(s=>s.slice(0,200)),total:target.stats.length}]
          }).slice(0,3),
        },
        description: (row.descriptionZhCN || row.description)?.slice(0, 1200),
      }
      return {
        items: [
          {
            ...summarize(row),
            fields: Object.fromEntries(Object.entries(fields).filter(([k]) => !q.fields || q.fields.includes(k))),
          },
        ],
      }
    }
    const key = JSON.stringify({ ...q, cursor: undefined })
    const cursor = q.cursor ? cursors.get(q.cursor) : undefined
    if (q.cursor && cursor?.key !== key) return fail('expired_cursor')
    const start = cursor?.start ?? 0
    const limit = q.limit ?? 8
    if (!Number.isInteger(limit) || limit < 1 || limit > 12) return fail('invalid_arguments')
    let unresolved = 0
    const matches: { row: Entity; label?: string }[] = []
    if (q.op === 'search') {
      if (!q.query.trim() || q.query.length > 100) return fail('invalid_arguments')
      for (const row of catalog.search(q.query, { kind: q.kind, version: q.version })) {
        if (visible(row) && (!q.source || row.ref.source === q.source)) matches.push({ row })
      }
    } else {
      const row = catalog.get(q.ref)
      if (!row || !visible(row)) return fail('stale_reference')
      const seen = new Set<string>()
      const append = (target: EntityRef, label: string) => {
        if (q.relation && q.relation !== label) return
        const id = identity(target) + label
        if (seen.has(id)) return
        seen.add(id)
        const linked = catalog.get(target)
        if (linked && visible(linked)) matches.push({ row: linked, label })
        else unresolved++
      }
      for (const edge of catalog.related(q.ref, q.direction))
        append(q.direction === 'in' ? edge.from : edge.to, edge.type)
      if (q.direction === 'in') for (const link of references(q.ref)) append(link.row.ref, link.label)
      else for (const link of links(row)) append(link.target, link.label)
    }
    const answer: CatalogAnswer = {
      items: matches.slice(start, start + limit).map(({ row, label }) => {
        const item = summarize(row, label)
        if (q.op === 'links' && (q.ref.source === 'poe2db' || row.ref.source === 'poe2db' || label?.includes('候选'))) {
          item.evidence = 'candidate'
          item.warnings = [...item.warnings, 'not-calculated', 'verify-compatibility']
        }
        return item
      }),
      unresolved,
    }
    if (matches.length > start + limit) {
      if (cursors.size >= 128) cursors.delete(cursors.keys().next().value!)
      answer.nextCursor = crypto.randomUUID()
      cursors.set(answer.nextCursor, { key, start: start + limit })
    }
    return answer
  }
}
