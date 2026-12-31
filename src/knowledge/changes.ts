import type { Entity } from './catalog.ts'
export function compareCatalog(previous: readonly Entity[], current: readonly Entity[]) {
  if (!previous.length && !current.length) throw new Error('索引不能为空')
  const key = (r: Entity) => JSON.stringify([r.ref.source, r.ref.kind, r.ref.id])
  const seen = new Set<string>()
  const old = new Map(previous.map((r) => [key(r), r]))
  const changes: Record<
    string,
    { before: number; after: number; added: number; removed: number; renamed: number; missing: number }
  > = {}
  const group = (r: Entity) =>
    (changes[r.ref.kind] ??= { before: 0, after: 0, added: 0, removed: 0, renamed: 0, missing: 0 })
  for (const r of previous) group(r).before++
  for (const r of current) {
    if (seen.has(key(r))) throw new Error('索引存在重复条目 · ' + r.ref.kind)
    seen.add(key(r))
    const c = group(r),
      prior = old.get(key(r))
    c.after++
    if (!prior) c.added++
    else if (prior.name !== r.name || prior.zhCN !== r.zhCN) c.renamed++
    if (!r.zhCN) c.missing++
    old.delete(key(r))
  }
  for (const r of old.values()) group(r).removed++
  for (const [kind, c] of Object.entries(changes))
    if (c.before && c.after < c.before * 0.8)
      throw new Error('类别覆盖异常下降 · ' + kind + ' · ' + c.before + ' → ' + c.after)
  return changes
}
