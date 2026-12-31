import type { Entity, EntityKind, EntityRef } from './catalog.ts'
import { digest } from './inputs.ts'
import { morePages, pathFor, slugPattern, sources, tables, type Table } from './sources.ts'
import { parseDetail, parsePage, type Entry } from './poe2db.ts'

export type PageReader = (path: string) => Promise<string>
type Page = { key: Table; slug: string; updated: number; entries: Entry[] }
export type ResearchPack = { schema: 1; saved: number; hash: string; blob: Blob; failed?: string[] }
const minimum: Record<Table, number> = { skills: 300, bosses: 1, crafting: 20, catalysts: 10, vaal_enchants: 1,
  atlas_tree: 100, waystones: 80, quest_rewards: 40, spectres: 300 }

function pages(extended: boolean) {
  return tables.flatMap(key => {
    const slugs = extended ? key === 'bosses' || key === 'vaal_enchants' ? morePages[key] : [] : sources[key].pages
    return slugs.map(slug => ({ key, slug }))
  })
}
async function pack(data: Page[], saved: number, failed: string[] = []): Promise<ResearchPack> {
  const text = JSON.stringify(data)
  return { schema: 1, saved, failed, hash: await digest(text), blob: new Blob([text]) }
}
async function unpack(value: ResearchPack, partial = false): Promise<Page[]> {
  if (value.schema !== 1 || !Number.isFinite(value.saved) || value.saved<=0 || value.saved>Date.now()+60000 || value.blob.size > 30000000) throw new Error('资料版本不匹配')
  const text = await value.blob.text()
  if (await digest(text) !== value.hash) throw new Error('扩展资料摘要不匹配')
  const data: Page[] = JSON.parse(text)
  if (!data.length || (!partial && !pages(false).every(p =>
    value.failed?.includes(p.slug) || data.some(d => p.key === d.key && p.slug === d.slug)))) throw new Error('资料目录不完整')
  const allowed=new Map([...pages(false),...pages(true)].map(p=>[p.slug,p.key]))
  const seen=new Set<string>()
  if(value.failed&&(!Array.isArray(value.failed)||value.failed.some(slug=>!allowed.has(slug))))throw new Error('资料目录不匹配')
  for (const p of data) {
    if(allowed.get(p.slug)!==p.key||seen.has(p.slug))throw new Error('资料目录不匹配')
    seen.add(p.slug)
    if(!Number.isFinite(p.updated)||p.updated<=0||p.updated>value.saved+60000)throw new Error('扩展资料时间无效')
    if (!sources[p.key] || p.entries.length < minimum[p.key] || p.entries.some(e => !e.id || !e.name || e.path !== pathFor(p.slug))) {
      throw new Error('资料字段不完整')
    }
  }
  return data
}

const hasSource = (page: Page) => page.key !== 'skills' ||
  page.entries.some(e => e.tags.includes(page.slug === 'Support_Gems' ? '血脉辅助' : '宝石切割'))

function completeness(data: Page[], failed: string[] = []) {
  const covered = (key: Table, slug: string) => !failed.includes(slug) && data.some(p => p.key === key && p.slug === slug)
  return [
    ...tables.map(key => ({ label: sources[key].label, ready: sources[key].pages.every(slug => covered(key, slug)) })),
    { label: '技能来源', ready: sources.skills.pages.every(slug => data.some(p => p.key === 'skills' && p.slug === slug && hasSource(p))) },
    { label: '首领补充', ready: morePages.bosses.every(slug => covered('bosses', slug)) },
    { label: '附魔补充', ready: morePages.vaal_enchants.every(slug => covered('vaal_enchants', slug)) },
  ]
}

export type DownloadMode = 'download' | 'more' | 'sync' | 'renew'
export type Draft = { base: string; mode: DownloadMode; snapshot: ResearchPack }
export interface PageProgress {
  label: string
  done: number
  total: number
  skipped: number
  failures: string[]
  page: string
}
export async function downloadPack(progress: (s: string, pages: PageProgress[]) => void, read: PageReader, previous?: ResearchPack,
  mode: DownloadMode = 'download', delay = 750, draft?: Draft, save?: (value: Draft) => Promise<void>) {
  let old: Page[] = []
  if (previous) {
    try { old = await unpack(previous) } catch (error) {
      // A full refresh can repair a broken cache. Never merge an unverified previous snapshot.
      if (mode === 'more') throw error
    }
  }
  if (mode === 'more' && !old.length) throw new Error('请先下载目录')
  const base = previous?.hash || ''
  const completed = new Map<string, Page>()
  if (draft && draft.base === base && draft.mode === mode && Date.now() - draft.snapshot.saved < 86400000) {
    try {
      for (const p of await unpack(draft.snapshot, true)) if (hasSource(p)) completed.set(p.slug, p)
    } catch { completed.clear() }
  }
  const failed = new Set(old.length ? previous?.failed : [])
  const next = new Map(old.map(p => [p.slug, p]))
  const plan = [...(mode === 'more' ? [] : pages(false)), ...(mode === 'download' ? [] : pages(true))]
  const list = plan.filter(({ key, slug }) => {
    const saved = completed.get(slug)
    if (saved?.key === key) { next.set(slug, saved); failed.delete(slug); return false }
    const current = next.get(slug)
    return mode !== 'sync' || failed.has(slug) || !current || !hasSource(current)
  })
  const groups = new Map(list.map(({ key }) => [key, {
    label: sources[key].label, total: list.filter(p => p.key === key).length, done: 0, skipped: 0, failures: [] as string[], page: '',
  }]))
  let firstFailure = ''
  for (const [i, { key, slug }] of list.entries()) {
    if (i && delay) await new Promise(resolve => setTimeout(resolve, delay))
    const group = groups.get(key)!
    group.page = decodeURIComponent(slug).replace(/_/g, ' ')
    progress('PoE2DB · 正在下载第 ' + (i + 1) + ' 页 · ' + group.label, [...groups.values()])
    let entries: Entry[]
    try {
      entries = parsePage(key, slug, await read(pathFor(slug)))
      const prior = next.get(slug)?.entries || []
      if (key === 'skills') {
        const tag = slug === 'Support_Gems' ? '血脉辅助' : '宝石切割'
        const count = (items: Entry[]) => items.filter(item => item.tags.includes(tag)).length
        if (count(entries) < Math.max(1, count(prior) * 0.8)) throw new Error(tag + '来源校验异常，请稍后重试')
      }
      if (entries.length < Math.max(minimum[key], prior.length * 0.8)) throw new Error(slug + ' · 条目缺失或数量异常')
      const existing = new Map(prior.map(e => [e.id, e]))
      for (const entry of entries) {
        const before = existing.get(entry.id)
        if (before?.name === entry.name && before.detail) entry.detail = before.detail
        if (before?.drops?.length && !entry.drops?.length) throw new Error(slug + ' · 掉落表缺失')
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (/HTTP (401|403|429|503)|请求过于频繁|需要验证/.test(reason)) throw error
      firstFailure ||= reason
      failed.add(slug)
      group.skipped++
      group.failures.push(group.page + ' · ' + reason)
      continue
    }
    failed.delete(slug)
    const page = { key, slug, updated: Date.now(), entries }
    next.set(slug, page)
    completed.set(slug, page)
    if (save) await save({ base, mode, snapshot: await pack([...completed.values()], Date.now()) })
    group.done++
  }
  progress('整理扩展目录', [...groups.values()])
  if (list.length && !completed.size) throw new Error(firstFailure || '没有可用的页面')
  return pack([...next.values()], Date.now(), [...failed])
}

export async function fetchDetail(value: ResearchPack, id: string, read: PageReader) {
  const data = await unpack(value)
  const [key, slug] = id.split(':')
  if ((key !== 'skills' && key !== 'spectres') || !slugPattern.test(slug)) throw new Error('无效的详情')
  const entry = data.find(p => p.key === key && p.entries.some(e => e.id === slug))?.entries.find(e => e.id === slug)
  if (!entry) throw new Error('请先更新目录')
  entry.detail = parseDetail(key, await read(pathFor(slug)))
  return pack(data, value.saved, value.failed)
}

const norm = (s: string) => s.replace(/_/g, ' ').replace(/[’']/g, '').trim().toLowerCase()

export async function researchRows(value: ResearchPack, local: readonly Entity[]) {
  const data = await unpack(value)
  const names = new Map<string, Entity | null>()
  for (const row of local) {
    if (row.hidden || !['skill', 'unique', 'currency', 'minion'].includes(row.ref.kind)) continue
    for (const name of [row.name, row.zhCN]) {
      if (!name) continue
      const key = (row.skill?.type === 'granted' ? 'granted' : row.ref.kind) + ':' + norm(name)
      if (names.get(key) !== row) names.set(key, names.has(key) ? null : row)
    }
  }
  const links = new Map<Entity, { label: string; target: EntityRef }[]>()
  const added: Entity[] = []
  const seen = new Set<string>()
  const counts: Record<string, number> = {}
  for (const { key, entries, updated } of data) {
    const section = sources[key].label
    for (const entry of entries) {
      const id = key + ':' + entry.id
      if (seen.has(id)) continue
      seen.add(id)
      counts[section] = (counts[section] || 0) + 1
      const ref: EntityRef = { source: 'poe2db', kind: 'guide', version: String(value.saved), id }
      const references: { label: string; target: EntityRef }[] = []
      function pair(kind: EntityKind, label: string, ...terms: string[]) {
        const lookup = (prefix: string) => new Set(terms.flatMap(term => names.get(prefix + ':' + norm(term)) || []))
        let matches = lookup(kind)
        if (kind === 'skill' && !terms.some(term => names.has('skill:' + norm(term)))) matches = lookup('granted')
        if (matches.size !== 1) return
        const item = [...matches][0]
        if (references.some(x => x.target === item.ref)) return
        references.push({ label: '本地候选 · ' + (item.zhCN || item.name), target: item.ref })
        if (!links.has(item)) links.set(item, [])
        links.get(item)!.push({ label: label + ' · ' + entry.name, target: ref })
      }
      if (key === 'skills') pair('skill', section, entry.id, entry.name)
      if (key === 'spectres') pair('minion', section, entry.id, entry.name)
      if (key === 'crafting' || key === 'catalysts') pair('currency', section, entry.id, entry.name)
      for (const d of entry.drops || []) pair('unique', section, d.slug, d.name)
      const stats = [...entry.stats, ...(entry.detail?.stats || [])]
      added.push({ ref, name: entry.name, zhCN: entry.name, section, tags: entry.tags,
        aliases: [entry.id, norm(entry.id), section, ...entry.tags, ...entry.aliases, ...(key === 'skills' ? stats : entry.detail?.stats || [])],
        stats, references, candidates: entry.detail?.groups, fetchedAt: entry.detail?.updated,
        evidence: { source: 'catalog', path: 'https://poe2db.tw' + (entry.detail ? pathFor(entry.id) : entry.path),
          digest: value.hash, subject: ref, warnings: ['unverified-game-version', 'snapshot-' + updated] } })
    }
  }
  const rows = local.map(row => links.has(row)
    ? { ...row, references: [...(row.references || []), ...links.get(row)!] } : row)
  const oldest=data.reduce((n,page)=>Math.min(n,page.updated),value.saved)
  if(!Number.isFinite(oldest)||oldest<=0||oldest>Date.now()+60000)throw new Error('扩展资料时间无效')
  return { oldest,rows: rows.concat(added), count: added.length, counts, matched: links.size, coverage: completeness(data, value.failed) }
}
