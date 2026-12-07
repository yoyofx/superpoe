export const NEVER_SINK_REPO = 'NeverSinkDev/NeverSink-Filter-for-PoE2'

const GITHUB_API = `https://api.github.com/repos/${NEVER_SINK_REPO}`
const GITHUB_RAW = `https://raw.githubusercontent.com/${NEVER_SINK_REPO}/main`
const JSDELIVR = `https://cdn.jsdelivr.net/gh/${NEVER_SINK_REPO}@main`
const GITHUB_PROXIES = ['https://gh-proxy.com', 'https://github.boki.moe']
const MAX_FILTER_BYTES = 16 * 1024 * 1024

const FALLBACK_FILTER_NAMES = [
  "NeverSink's filter 2 - 0-SOFT.filter",
  "NeverSink's filter 2 - 1-REGULAR.filter",
  "NeverSink's filter 2 - 2-SEMI-STRICT.filter",
  "NeverSink's filter 2 - 3-STRICT.filter",
  "NeverSink's filter 2 - 4-VERY-STRICT.filter",
  "NeverSink's filter 2 - 5-UBER-STRICT.filter",
  "NeverSink's filter 2 - 6-UBER-PLUS-STRICT.filter",
] as const

export type NeverSinkCatalogSource = 'github' | 'jsdelivr' | 'cache' | 'fallback'

export interface NeverSinkAsset {
  name: string
  size: number
  url: string
}

export interface NeverSinkCatalog {
  tag: string
  assets: NeverSinkAsset[]
  source?: NeverSinkCatalogSource
  stale?: boolean
  checkedAt?: string
}

export interface NeverSinkFetchResponse {
  ok: boolean
  status: number
  json(): Promise<unknown>
  arrayBuffer(): Promise<ArrayBuffer>
}

export type NeverSinkFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<NeverSinkFetchResponse>
type CatalogFetch = (...args: Parameters<NeverSinkFetch>) => Promise<Pick<NeverSinkFetchResponse, 'ok' | 'status' | 'json'>>

interface LoadNeverSinkCatalogOptions {
  fetchImpl: CatalogFetch
  cached?: NeverSinkCatalog
  acceptAsset?: (asset: NeverSinkAsset) => boolean
  now?: Date
  timeoutMs?: number
  onDiagnostic?: (message: string) => void
}

export interface DownloadedNeverSinkFilter {
  bytes: Uint8Array
  sourceUrl: string
}

function encodePath(value: string): string {
  return value.split('/').map((segment) => encodeURIComponent(segment).replace(/'/g, '%27')).join('/')
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return String(cause)
}

function firstFulfilled<T>(tasks: Promise<T>[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const errors: unknown[] = []
    let remaining = tasks.length
    if (!remaining) {
      reject(new Error('没有可用的下载源。'))
      return
    }
    for (const task of tasks) {
      task.then(resolve, (cause) => {
        errors.push(cause)
        remaining -= 1
        if (remaining === 0) reject(new Error(errors.map(errorMessage).join('；')))
      })
    }
  })
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), timeoutMs) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function proxyUrls(url: string): string[] {
  return GITHUB_PROXIES.map((proxy) => `${proxy}/${url}`)
}

async function fetchJsonRoute(fetchImpl: CatalogFetch, url: string, timeoutMs = 4_000): Promise<unknown> {
  return firstFulfilled([url, ...proxyUrls(url)].map(async (candidate) => {
    try {
      const response = await fetchImpl(candidate, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SuperPoE2' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    } catch (cause) {
      throw new Error(`${candidate}: ${errorMessage(cause)}`)
    }
  }))
}

/** 从 GitHub latest release 响应中读取版本号。 */
export function parseNeverSinkRelease(value: unknown): string | undefined {
  const tag = asRecord(value)?.tag_name
  return typeof tag === 'string' && tag.trim() ? tag.trim() : undefined
}

/** 从 GitHub contents API 根目录响应中提取 .filter 文件。 */
export function parseNeverSinkGithubContents(value: unknown): NeverSinkAsset[] {
  if (!Array.isArray(value)) return []
  const assets: NeverSinkAsset[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const entry = asRecord(raw)
    if (!entry || entry.type !== 'file') continue
    const name = typeof entry.name === 'string' ? entry.name : ''
    const entryPath = typeof entry.path === 'string' ? entry.path : ''
    if (!name || entryPath !== name || !/\.filter$/i.test(name) || seen.has(name.toLowerCase())) continue
    const size = typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size >= 0 ? entry.size : 0
    seen.add(name.toLowerCase())
    assets.push({ name, size, url: `${GITHUB_RAW}/${encodePath(name)}` })
  }
  return assets.sort((a, b) => a.name.localeCompare(b.name))
}

/** 从 jsDelivr 的 flat 文件清单中提取根目录 .filter 文件。 */
export function parseNeverSinkJsdelivrFlat(value: unknown): NeverSinkAsset[] {
  const files = asRecord(value)?.files
  if (!Array.isArray(files)) return []
  const assets: NeverSinkAsset[] = []
  const seen = new Set<string>()
  for (const raw of files) {
    const entry = asRecord(raw)
    if (!entry || typeof entry.name !== 'string' || !entry.name.startsWith('/')) continue
    const name = entry.name.slice(1)
    if (!name || name.includes('/') || !/\.filter$/i.test(name) || seen.has(name.toLowerCase())) continue
    const size = typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size >= 0 ? entry.size : 0
    seen.add(name.toLowerCase())
    assets.push({ name, size, url: `${JSDELIVR}/${encodePath(name)}` })
  }
  return assets.sort((a, b) => a.name.localeCompare(b.name))
}

async function loadGithubCatalog(fetchImpl: CatalogFetch, acceptAsset: (asset: NeverSinkAsset) => boolean): Promise<NeverSinkCatalog> {
  const release = fetchJsonRoute(fetchImpl, `${GITHUB_API}/releases/latest`)
    .then(parseNeverSinkRelease)
    .catch(() => undefined)
  const contents = await fetchJsonRoute(fetchImpl, `${GITHUB_API}/contents?ref=main`)
  const assets = parseNeverSinkGithubContents(contents).filter(acceptAsset)
  if (!assets.length) throw new Error('GitHub 没有返回可用的 .filter 文件。')
  const tag = await withTimeout(release, 1_000) ?? 'main'
  return { tag, assets, source: 'github' }
}

async function loadJsdelivrCatalog(fetchImpl: CatalogFetch, acceptAsset: (asset: NeverSinkAsset) => boolean): Promise<NeverSinkCatalog> {
  const value = await fetchJsonRoute(fetchImpl, `https://data.jsdelivr.com/v1/package/gh/${NEVER_SINK_REPO}@main/flat`, 6_000)
  const assets = parseNeverSinkJsdelivrFlat(value).filter(acceptAsset)
  if (!assets.length) throw new Error('jsDelivr 没有返回可用的 .filter 文件。')
  return { tag: 'main', assets, source: 'jsdelivr' }
}

/** 内置的 7 档列表。网络完全不可用时仍能展示可操作项，下载时继续尝试镜像。 */
export function fallbackNeverSinkCatalog(): NeverSinkCatalog {
  return {
    tag: 'main',
    assets: FALLBACK_FILTER_NAMES.map((name) => ({
      name,
      size: 0,
      url: `${GITHUB_RAW}/${encodePath(name)}`,
    })),
    source: 'fallback',
    stale: true,
  }
}

/** 优先取 GitHub API / jsDelivr 中最先返回的列表；失败时回退缓存或内置列表。 */
export async function loadNeverSinkCatalog(options: LoadNeverSinkCatalogOptions): Promise<NeverSinkCatalog> {
  const { fetchImpl, cached, acceptAsset = () => true, now = new Date(), timeoutMs = 8_000, onDiagnostic } = options
  try {
    const catalog = await withTimeout(firstFulfilled([
        loadGithubCatalog(fetchImpl, acceptAsset),
        loadJsdelivrCatalog(fetchImpl, acceptAsset),
      ]), timeoutMs)
    if (!catalog) throw new Error(`在线列表请求超过 ${Math.round(timeoutMs / 1_000)} 秒。`)
    if (!catalog.assets.length) throw new Error('NeverSink 列表为空。')
    return { ...catalog, stale: false, checkedAt: now.toISOString() }
  } catch (cause) {
    onDiagnostic?.(`online catalog failed: ${errorMessage(cause)}`)
    if (cached?.assets.length) {
      return { ...cached, source: 'cache', stale: true }
    }
    return fallbackNeverSinkCatalog()
  }
}

function allowedHost(hostname: string): boolean {
  return hostname === 'raw.githubusercontent.com' || hostname === 'github.com' || hostname === 'cdn.jsdelivr.net'
}

/** 校验并规范化 IPC 传入的 NeverSink 文件 URL。 */
export function normalizeNeverSinkAssetUrl(value: string): string | undefined {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || !allowedHost(url.hostname)) return undefined
    if (!/\.filter$/i.test(decodeURIComponent(url.pathname))) return undefined
    return url.toString()
  } catch {
    return undefined
  }
}

function rawAndCdnPaths(value: URL): { raw: string; cdn: string } | undefined {
  const segments = value.pathname.split('/').filter(Boolean)
  if (value.hostname === 'raw.githubusercontent.com' && segments.length >= 4) {
    const [owner, repo, revision, ...rest] = segments
    const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${revision}/${rest.join('/')}`
    const cdn = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${revision}/${rest.join('/')}`
    return { raw, cdn }
  }
  if (value.hostname === 'cdn.jsdelivr.net' && segments[0] === 'gh' && segments.length >= 3) {
    const owner = segments[1]
    const repoRevision = segments[2]
    const at = repoRevision.indexOf('@')
    if (at < 1 || at === repoRevision.length - 1) return undefined
    const repo = repoRevision.slice(0, at)
    const revision = repoRevision.slice(at + 1)
    const rest = segments.slice(3)
    if (!rest.length) return undefined
    return {
      raw: `https://raw.githubusercontent.com/${owner}/${repo}/${revision}/${rest.join('/')}`,
      cdn: `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${revision}/${rest.join('/')}`,
    }
  }
  return undefined
}

/** 同一个文件在直连、jsDelivr 和代理之间的候选下载地址。 */
export function neverSinkDownloadCandidates(value: string): string[] {
  const normalized = normalizeNeverSinkAssetUrl(value)
  if (!normalized) throw new Error('NeverSink 下载来源无效。')
  const url = new URL(normalized)
  const candidates = [url.toString()]
  const pair = rawAndCdnPaths(url)
  if (pair) {
    candidates.push(pair.raw, pair.cdn)
    for (const proxy of GITHUB_PROXIES) candidates.push(`${proxy}/${pair.raw}`)
  }
  return [...new Set(candidates)]
}

/** 返回内容必须像文本过滤器，避免代理返回 200 的 HTML 错误页。 */
export function looksLikeNeverSinkFilter(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 32 || bytes.byteLength > MAX_FILTER_BYTES) return false
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.byteLength, 8_192))).replace(/^\uFEFF/, '').trimStart()
  if (!head || head.startsWith('<')) return false
  return /(^|\n)\s*(?:#|Show|Hide)\b/i.test(head)
}

/** 并行尝试所有官方/CDN/代理地址，取最先完整返回的过滤器文件。 */
export async function downloadNeverSinkFilter(fetchImpl: NeverSinkFetch, value: string, timeoutMs = 20_000): Promise<DownloadedNeverSinkFilter> {
  const candidates = neverSinkDownloadCandidates(value)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await firstFulfilled(candidates.map(async (sourceUrl): Promise<DownloadedNeverSinkFilter> => {
      const response = await fetchImpl(sourceUrl, { signal: controller.signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (!looksLikeNeverSinkFilter(bytes)) throw new Error('返回内容不是有效的 .filter 文件。')
      return { bytes, sourceUrl }
    }))
  } catch {
    throw new Error('NeverSink 下载失败：GitHub 直连、jsDelivr 与代理均不可用。请稍后重试，或选择本地 .filter 文件。')
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

/** 读取 profiles 缓存文件里的列表；损坏或不安全的数据会被丢弃。 */
export function normalizeNeverSinkCatalog(value: unknown): NeverSinkCatalog | undefined {
  const record = asRecord(value)
  if (!record || typeof record.tag !== 'string' || !Array.isArray(record.assets)) return undefined
  const assets: NeverSinkAsset[] = []
  const seen = new Set<string>()
  for (const raw of record.assets) {
    const asset = asRecord(raw)
    if (!asset || typeof asset.name !== 'string' || !/\.filter$/i.test(asset.name) || seen.has(asset.name.toLowerCase())) continue
    if (typeof asset.url !== 'string') continue
    const url = normalizeNeverSinkAssetUrl(asset.url)
    if (!url) continue
    const size = typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0 ? asset.size : 0
    seen.add(asset.name.toLowerCase())
    assets.push({ name: asset.name, size, url })
  }
  if (!assets.length) return undefined
  const source = record.source === 'github' || record.source === 'jsdelivr' || record.source === 'cache' || record.source === 'fallback'
    ? record.source
    : undefined
  return {
    tag: record.tag,
    assets,
    ...(source ? { source } : {}),
    ...(record.stale === true ? { stale: true } : {}),
    ...(typeof record.checkedAt === 'string' ? { checkedAt: record.checkedAt } : {}),
  }
}
