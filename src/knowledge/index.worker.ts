import { localizeKeyword } from './keywordTranslations'
import { compareCatalog } from './changes.ts'
import {
  downloadPack,
  fetchDetail,
  researchRows,
  type ResearchPack,
  type DownloadMode,
  type Draft,
} from './research.ts'
import { createCatalog, identity, type Entity, type Relation } from './catalog.ts'
import { extractKnowledge } from './extract.ts'
import { digest, generatorVersion, openInputs } from './inputs.ts'

type Report = ReturnType<typeof extractKnowledge>['report']
type Manifest = Awaited<ReturnType<typeof openInputs>>['manifest']
export type Operation =
  | 'open'
  | 'refresh'
  | 'check'
  | 'rebuild'
  | DownloadMode
  | 'remove'
  | 'verifyLocal'
  | 'verifyExternal'
  | 'restoreExternal'
  | 'clearLocal'
  | 'detail'
function downloading(action: Operation): action is DownloadMode {
  return ['sync', 'renew', 'download', 'more'].includes(action)
}
export interface Snapshot {
  rows: Entity[]
  edges: Relation[]
  report: Report
  manifest: Manifest
  generated: number
  changes?: ReturnType<typeof compareCatalog>
}
export interface Result extends Snapshot {
  bytes: number
  note: string
  researchError?: string
  research?: {
    coverage: { label: string; ready: boolean }[]
    hash: string
    needsUpdate: boolean
    stale: boolean
    oldest: number
    previous?: number
    saved: number
    bytes: number
    count: number
    matched: number
    counts: Record<string, number>
  }
}
interface Cache {
  signature: string
  checksum: string
  blob: Blob
  parts: { kind: string; size: number; hash: string }[]
  directory: string
}

function progress(stage: string) {
  self.postMessage({ stage })
}

// Dedicated database, independent local and opt-in records. No access to builds, account data or app settings.
function cache<T = Cache>(action: 'get' | 'delete' | 'put', value?: T, key = 'active', backup?: ResearchPack) {
  return new Promise<T | undefined>((resolve, reject) => {
    const open = indexedDB.open('superpoe2-knowledge', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('index')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('index', action === 'get' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('index')
      try {
        if (key === 'active' && action === 'delete') store.delete('previous')
        if (key === 'research' && action !== 'get') {
          store.delete('research-draft')
          if (action === 'delete') store.delete('research-previous')
          else if (backup) store.put(backup, 'research-previous')
        }
        const request = action === 'put' ? store.put(value, key) : store[action](key)
        tx.oncomplete = () => resolve(action === 'get' ? (request.result as T | undefined) : undefined)
        tx.onabort = () => reject(tx.error)
      } catch (error) {
        reject(error)
        try {
          tx.abort()
        } catch {
          /* Transaction may have already aborted. */
        }
      } finally {
        db.close()
      }
    }
  })
}

async function pack(snapshot: Snapshot, signature: string): Promise<Cache> {
  const { rows, edges, ...metadata } = snapshot
  const parts: Cache['parts'] = []
  const blobs: Blob[] = []
  async function add(kind: string, data: unknown) {
    const blob = await new Response(
      new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip')),
    ).blob()
    parts.push({ kind, size: blob.size, hash: await digest(new Uint8Array(await blob.arrayBuffer())) })
    blobs.push(blob)
  }
  await add('manifest', { ...metadata, edges })
  const groups = new Map<string, Entity[]>()
  for (const row of rows) {
    const kind = row.ref.kind
    if (!groups.has(kind)) groups.set(kind, [])
    groups.get(kind)!.push(row)
  }
  for (const [kind, group] of groups) await add(kind, group)
  const blob = new Blob(blobs)
  return {
    signature,
    blob,
    parts,
    directory: await digest(JSON.stringify([signature, parts])),
    checksum: await digest(new Uint8Array(await blob.arrayBuffer())),
  }
}

async function readParts(record: Cache, partial = false) {
  if (!record.parts?.length || record.directory !== (await digest(JSON.stringify([record.signature, record.parts]))))
    throw new Error('索引分片目录损坏')
  if (!partial && (await digest(new Uint8Array(await record.blob.arrayBuffer()))) !== record.checksum)
    throw new Error('索引摘要不匹配')
  let offset = 0
  const missing: string[] = [],
    rows: Entity[] = []
  let meta: Omit<Snapshot, 'rows'> | undefined
  for (const part of record.parts) {
    const blob = record.blob.slice(offset, offset + part.size)
    offset += part.size
    try {
      if (partial && (await digest(new Uint8Array(await blob.arrayBuffer()))) !== part.hash) throw new Error('分片损坏')
      const value = await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).json()
      if (part.kind === 'manifest') meta = value
      else {
        if (!Array.isArray(value) || value.some((r) => r.ref.kind !== part.kind)) throw new Error('分片类别不匹配')
        for (const row of value) rows.push(row)
      }
    } catch (error) {
      if (!partial || part.kind === 'manifest') throw error
      missing.push(part.kind)
    }
  }
  if (!meta || !rows.length) throw new Error('索引内容不可用')
  // Each source/kind run was sorted before packing. Merge runs in original catalog order.
  rows.sort((a, b) =>
    a.ref.source === b.ref.source
      ? a.ref.kind === b.ref.kind
        ? 0
        : a.ref.kind < b.ref.kind
          ? -1
          : 1
      : a.ref.source < b.ref.source
        ? -1
        : 1,
  )
  const snapshot: Snapshot = { ...meta, rows }
  if (partial) {
    if (!missing.length) throw new Error('无法定位受损类别')
    const present = new Set(rows.map((r) => identity(r.ref)))
    snapshot.rows = rows.map((r) =>
      r.references ? { ...r, references: r.references.filter((link) => present.has(identity(link.target))) } : r,
    )
    snapshot.edges = snapshot.edges.filter((e) => present.has(identity(e.from)) && present.has(identity(e.to)))
    snapshot.report.relations = createCatalog(snapshot.rows, snapshot.edges).relationCount
    snapshot.report.coverage = {}
    snapshot.changes = undefined
    for (const kind of missing) {
      snapshot.report.counts[kind as Entity['ref']['kind']] = 0
      snapshot.report.missingNames[kind as Entity['ref']['kind']] = 0
    }
  }
  return { snapshot, missing }
}
async function unpack(record: Cache): Promise<Snapshot> {
  const { snapshot } = await readParts(record)
  const catalog = createCatalog(snapshot.rows, snapshot.edges)
  if (catalog.relationCount !== snapshot.report.relations || !catalog.size) throw new Error('索引关系数量不匹配')
  for (const kind of Object.keys(snapshot.report.counts)) {
    const expected = snapshot.report.counts[kind as Entity['ref']['kind']]
    const group=snapshot.rows.filter(r=>r.ref.kind===kind)
    if(group.length!==expected)throw new Error('索引分类数量不一致 · '+kind)
    if (!expected) continue
    const sample = group[0]
    if (!sample || catalog.get(sample.ref) !== sample) throw new Error('索引分类抽查失败 · ' + kind)
  }
  const spark = catalog.search('Spark', { exact: true }).find((r) => r.ref.id === 'SparkPlayer')
  if (!spark || !catalog.search('电火花', { exact: true }).includes(spark)) throw new Error('索引中英查询校验失败')
  return snapshot
}

let detailId = ''
let response: ((data: { page?: string; failure?: string }) => void) | undefined
function readPage(path: string) {
  return new Promise<string>((resolve, reject) => {
    response = (data) => (data.failure ? reject(new Error(data.failure)) : resolve(data.page || ''))
    self.postMessage({ path })
  })
}

async function publish(base: Snapshot, bytes: number, note: string, action: Operation) {
  const result: Result = { ...base, bytes, note }
  if (action === 'remove') {
    await cache('delete', undefined, 'research')
    result.note = '已移除扩展资料'
  } else {
    try {
      let pack = await cache<ResearchPack>('get', undefined, 'research')
      const original = pack
      let backup = await cache<ResearchPack>('get', undefined, 'research-previous')
      if (action === 'restoreExternal') {
        if (!backup) throw new Error('没有可用的扩展资料备份')
        pack = backup
      }
      if (downloading(action)) {
        const draft = await cache<Draft>('get', undefined, 'research-draft')
        pack = await downloadPack(
          (stage, pages) => self.postMessage({ stage, pages }),
          readPage,
          pack,
          action,
          750,
          draft,
          async (value) => {
            await cache('put', value, 'research-draft')
          },
        )
      } else if (action === 'detail') {
        if (!pack) throw new Error('请先下载目录')
        progress('读取 PoE2DB 详情')
        pack = await fetchDetail(pack, detailId, readPage)
      }
      if (pack) {
        progress('核对扩展资料与本地关联')
        const { rows, count, matched, counts, coverage, oldest } = await researchRows(pack, base.rows)
        createCatalog(rows, base.edges)
        if (downloading(action) || action === 'detail' || action === 'restoreExternal') {
          progress('保存扩展资料')
          if (original && original.hash !== pack.hash) {
            try {
              await researchRows(original, [])
              backup = original
            } catch {
              /* preserve the last known good snapshot */
            }
          }
          await cache('put', pack, 'research', backup)
          result.note = pack.failed?.length
            ? '已保存可用资料，' + pack.failed.length + ' 页待重试，已有内容已保留'
            : '扩展资料已校验并保存'
        }
        result.rows = rows
        const needsUpdate =
          !rows.some((r) => r.ref.kind === 'guide' && r.tags.includes('血脉辅助')) ||
          !rows.some((r) => r.ref.kind === 'guide' && r.tags.includes('宝石切割'))
        result.research = {
          coverage,
          oldest,
          previous: backup && backup.hash !== pack.hash ? backup.saved : undefined,
          hash: pack.hash,
          needsUpdate,
          stale: Date.now() - oldest > 7 * 86400000,
          saved: pack.saved,
          bytes: pack.blob.size,
          count,
          matched,
          counts,
        }
      }
    } catch (error) {
      if (downloading(action) || action === 'detail' || action === 'restoreExternal') throw error
      result.researchError = error instanceof Error ? error.message : String(error)
      result.note = '扩展资料读取失败，已保留原缓存'
    }
  }
  progress('载入知识库')
  self.postMessage({ result: { ...result, rows: result.rows.map(localizeKeyword) } })
}

async function run(action: Operation, expectedHash?: string) {
  if (action === 'refresh') {
    // Another window may have committed a download since this workspace opened.
    // Reuse the already validated snapshot when the stored digest is unchanged.
    const stored = await cache<ResearchPack>('get', undefined, 'research')
    if ((!stored && !expectedHash) || (stored && expectedHash && stored.hash === expectedHash)) {
      self.postMessage({ unchanged: true })
      return
    }
    return run('open')
  }
  if (action === 'clearLocal') {
    await cache('delete')
    self.postMessage({ localCleared: true })
    return
  }
  if (action === 'verifyExternal') {
    progress('验证扩展资料')
    const pack = await cache<ResearchPack>('get', undefined, 'research')
    if (!pack) throw new Error('未找到扩展缓存，请重新下载')
    const { rows } = await researchRows(pack, [])
    createCatalog(rows, [])
    self.postMessage({ notice: '扩展资料校验通过' })
    return
  }
  progress('读取随包资源清单')
  const read = async (path: string) => {
    const response = await fetch('/' + path, { cache: 'no-store' })
    if (!response.ok) throw new Error('无法读取随包文件 ' + path + ' · ' + response.status)
    return new Uint8Array(await response.arrayBuffer())
  }
  const manifestPath = 'data/resource-manifest.json'
  const resource = await read(manifestPath)
  const tradePath = 'data/xiletrade/manifest.json'
  const trade = await read(tradePath)
  const signature = [generatorVersion, await digest(resource), await digest(trade)].join('-')
  if (action === 'check') {
    const saved = await cache('get')
    self.postMessage({
      notice: saved?.signature === signature ? '索引已匹配当前随包资源' : '随包资源已变化或缓存缺失，请重建索引',
    })
    return
  }
  let note = ''
  let damaged: Cache | undefined
  if (downloading(action) || ['open', 'detail', 'remove', 'restoreExternal'].includes(action)) {
    let snapshot: Snapshot | undefined
    let bytes = 0
    try {
      const saved = await cache('get')
      if (saved?.signature === signature) {
        damaged = saved
        progress('校验本地索引')
        snapshot = await unpack(saved)
        bytes = saved.blob.size
      }
    } catch {
      note = '旧缓存不可用，已从随包资料重新生成'
      try {
        const backup = await cache<Cache>('get', undefined, 'previous')
        if (backup?.signature === signature) {
          snapshot = await unpack(backup)
          bytes = backup.blob.size
          note = '当前缓存不可用，已恢复兼容版本'
          await cache('put', backup)
        }
      } catch {
        /* An unreadable backup must not prevent a local rebuild. */
      }
    }
    if (snapshot) return publish(snapshot, bytes, note, action)
  }
  try {
    return await generate()
  } catch (error) {
    if (damaged && action === 'open') {
      let recovered
      try {
        recovered = await readParts(damaged, true)
      } catch {
        throw error
      }
      return publish(
        recovered.snapshot,
        0,
        '部分索引损坏，已暂停 ' + recovered.missing.join('、') + '。请修复随包资源后重建。',
        action,
      )
    }
    throw error
  }
  async function generate() {
    progress('校验资源版本与文件摘要')
    const readPaths = new Set<string>()
    const input = await openInputs(async (path) => {
      const bytes = path === manifestPath ? resource : path === tradePath ? trade : await read(path)
      readPaths.add(path)
      if (readPaths.size % 8 === 0) self.postMessage({ stage: '校验资源版本与文件摘要', files: readPaths.size })
      return bytes
    })
    self.postMessage({ stage: '校验资源版本与文件摘要', files: input.manifest.sources.length })
    progress('提取条目与关联')
    let previous: Cache | undefined, baseline: Snapshot | undefined
    try {
      previous = await cache('get')
      if (previous) baseline = await unpack(previous)
    } catch {
      previous = undefined
    }
    const nonTree = (manifest: Manifest) =>
      JSON.stringify([
        manifest.generatorVersion,
        manifest.commit,
        manifest.locale,
        manifest.sources.filter((s) => s.category !== 'passive' && !s.path.endsWith('/tree_dn.csv')),
      ])
    const reuse =
      action !== 'verifyLocal' &&
      action !== 'rebuild' &&
      baseline &&
      nonTree(baseline.manifest) === nonTree(input.manifest)
        ? baseline
        : undefined
    if (reuse) progress('复用未变化的条目，重建天赋与相关引用')
    const modifierSignature = (m: Manifest) =>
      JSON.stringify([
        m.generatorVersion,
        m.commit,
        m.locale,
        m.sources.filter((s) => s.category === 'trade' || s.category === 'modifier'),
      ])
    const unchangedModifiers =
      !reuse &&
      action !== 'verifyLocal' &&
      action !== 'rebuild' &&
      baseline &&
      modifierSignature(baseline.manifest) === modifierSignature(input.manifest)
        ? new Map(baseline.rows.filter((row) => row.ref.kind === 'modifier').map((row) => [row.ref.id, row] as const))
        : undefined
    if (unchangedModifiers) progress('复用已校验的装备词缀，重建译名与关联')
    const { rows, edges, report } = extractKnowledge(input, reuse, unchangedModifiers)
    const snapshot: Snapshot = { rows, edges, report, manifest: input.manifest, generated: Date.now() }
    self.postMessage({ stage: '验证索引内容', records: rows.length })
    if (action === 'verifyLocal') {
      const saved = await cache('get')
      if (!saved || saved.signature !== signature) throw new Error('缓存缺失或版本变化，请重建索引')
      const current = await unpack(saved)
      if (
        JSON.stringify(current.manifest) !== JSON.stringify(snapshot.manifest) ||
        JSON.stringify(current.report) !== JSON.stringify(report) ||
        current.rows.length !== rows.length ||
        current.edges.length !== edges.length ||
        rows.some((row, i) => JSON.stringify(row) !== JSON.stringify(current.rows[i])) ||
        edges.some((edge, i) => JSON.stringify(edge) !== JSON.stringify(current.edges[i]))
      ) {
        throw new Error('本地索引与随包资料不一致，请重建索引')
      }
      self.postMessage({ notice: '随包资料校验通过' })
      return
    }
    snapshot.changes = compareCatalog(baseline?.rows || [], snapshot.rows)
    const record = await pack(snapshot, signature)
    await unpack(record)
    progress('保存本地索引')
    let bytes = record.blob.size
    try {
      if (previous) await cache('put', previous, 'previous')
      await cache('put', record)
      try {
        const committed = await cache('get')
        if (!committed || committed.signature !== signature || committed.checksum !== record.checksum)
          throw new Error('索引写入验证失败')
        await unpack(committed)
      } catch {
        if (previous) await cache('put', previous)
        else await cache('delete')
        throw new Error('候选索引未通过复查')
      }
    } catch {
      bytes = 0
      note = '缓存写入失败，本次仅使用内存索引'
      self.postMessage({ stage: '保存本地索引', warning: note })
    }
    return publish(snapshot, bytes, note || '索引已生成', action)
  }
}

self.onmessage = ({ data }: MessageEvent<{ op?: Operation; id?: string; page?: string; failure?: string }>) => {
  const action = data.op
  if (!action) {
    const done = response
    response = undefined
    done?.(data)
    return
  }
  detailId = data.id || ''
  navigator.locks
    .request('superpoe2-knowledge', () => run(action, data.id))
    .catch((error) => {
      const reason = String(error.message ?? error)
        .replace('Invalid resource: ', '随包文件校验失败 · ')
        .replace('Mismatched PoB versions', '资源与 PoB 版本不一致')
      self.postMessage({
        error: downloading(action) || action === 'detail' ? '下载失败，原资料保留 · ' + reason : reason,
      })
    })
}
