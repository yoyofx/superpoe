import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { appendFileSync, createReadStream, createWriteStream, mkdirSync, existsSync, unlinkSync, readFileSync } from 'node:fs'
import { get as httpsGet } from 'node:https'
import { get as httpGet, type IncomingMessage } from 'node:http'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { UpdateChannel, UpdateState } from '../src/types/appUpdater.js'
import { pipeline } from 'node:stream/promises'
import { parseLatestYml, pickInstallerFileName, shouldOfferUpdate, getLatestYmlFileName } from './updateVersion.js'

export type { UpdateChannel } from '../src/types/appUpdater.js'

// Built-in GitHub proxy domains
const BUILTIN_PROXY_DOMAINS: string[] = [
  'https://github.boki.moe',
  'https://gh-proxy.com',
]

// User-configured proxy domains (set at runtime via IPC)
let userProxyDomains: string[] = []

export function setUserProxyDomains(domains: string[]): void {
  userProxyDomains = domains.map(d => d.replace(/\/+$/, ''))
}

export function getUserProxyDomains(): string[] {
  return userProxyDomains
}

/** Returns the union of built-in and user proxy domains (deduplicated) */
function getAllProxyDomains(): string[] {
  const set = new Set([...BUILTIN_PROXY_DOMAINS, ...userProxyDomains])
  return Array.from(set)
}

/** Convert a direct GitHub URL to a proxied URL: {proxyDomain}/{originalUrl} */
function toProxiedUrl(proxyDomain: string, originalUrl: string): string {
  return `${proxyDomain}/${originalUrl}`
}



export interface UpdateInfo {
  version: string
  currentVersion: string
  channel: UpdateChannel
  downloadUrl: string
  fileName: string
  size?: number
  releaseDate: string
}

type CheckedUpdate = { info: UpdateInfo; sha512: string; releaseBase?: string }

export type UpdateCheckStatus = 'available' | 'up-to-date' | 'error'

export interface UpdateCheckResult {
  status: UpdateCheckStatus
  channel: UpdateChannel
  currentVersion: string
  /** Present when status === 'available' */
  update?: UpdateInfo
  /** Present when status === 'error' */
  error?: string
}

const DEFAULT_REPO_OWNER = 'yoyofx'
const DEFAULT_REPO_NAME = 'superpoe'
const GITHUB_BASE = 'https://github.com'
const DOWNLOAD_IDLE_TIMEOUT_MS = 15_000
const CHECKSUM_MISMATCH = 'Installer SHA-512 checksum mismatch'

function describeUrl(value: string): string {
  try {
    const url = new URL(value)
    return `${url.origin}${url.pathname}`
  } catch {
    return value.replace(/[?#].*$/, '')
  }
}

function updateLog(event: string, details: Record<string, unknown> = {}): void {
  const line = `${new Date().toISOString()} ${event} ${JSON.stringify(details)}\n`
  try {
    const directory = path.join(app.getPath('userData'), 'logs')
    mkdirSync(directory, { recursive: true })
    appendFileSync(path.join(directory, 'updater.log'), line, { encoding: 'utf8' })
  } catch {
    // Logging must never interrupt update checks or downloads.
  }
  console.info(`[Updater] ${event}`, details)
}

interface GithubRepoIdentity {
  owner: string
  name: string
}

/**
 * Resolve GitHub owner/name for update feeds.
 * Priority:
 * 1) SUPERPOE_GITHUB_OWNER + SUPERPOE_GITHUB_REPO
 * 2) GITHUB_REPOSITORY (owner/name) — set by GitHub Actions / local export
 * 3) package.json repository / superpoe.githubOwner|githubRepo (baked by CI)
 * 4) defaults
 */
function resolveGithubRepo(): GithubRepoIdentity {
  const envOwner = process.env.SUPERPOE_GITHUB_OWNER?.trim()
  const envName = process.env.SUPERPOE_GITHUB_REPO?.trim()
  if (envOwner && envName) return { owner: envOwner, name: envName }

  const githubRepository = process.env.GITHUB_REPOSITORY?.trim()
  if (githubRepository) {
    const [owner, name] = githubRepository.split('/')
    if (owner && name) return { owner, name }
  }

  try {
    const packagePath = path.join(app.getAppPath(), 'package.json')
    const pkg = JSON.parse(readFileSync(packagePath, 'utf8')) as {
      repository?: string | { url?: string; type?: string }
      superpoe?: { githubOwner?: string; githubRepo?: string }
    }

    const fromSuperpoeOwner = pkg.superpoe?.githubOwner?.trim()
    const fromSuperpoeName = pkg.superpoe?.githubRepo?.trim()
    if (fromSuperpoeOwner && fromSuperpoeName) {
      return { owner: fromSuperpoeOwner, name: fromSuperpoeName }
    }

    const repoUrl = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
    if (repoUrl) {
      // Supports:
      // - https://github.com/owner/name.git
      // - git+https://github.com/owner/name.git
      // - git@github.com:owner/name.git
      // - github:owner/name
      const match = repoUrl.match(/(?:github\.com[/:]|github:)([^/]+)\/([^/#?]+?)(?:\.git)?$/i)
      if (match?.[1] && match?.[2]) {
        return { owner: match[1], name: match[2] }
      }
    }
  } catch {
    // Fall through to defaults when package metadata is unavailable.
  }

  return { owner: DEFAULT_REPO_OWNER, name: DEFAULT_REPO_NAME }
}

function getReleaseBaseUrl(): string | undefined {
  let bundledUrl: string | undefined
  try {
    const pkg = JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')) as {
      superpoe?: { releaseBaseUrl?: string }
    }
    bundledUrl = pkg.superpoe?.releaseBaseUrl
  } catch {
    // Use GitHub Releases when no custom feed is configured.
  }
  const value = process.env.SUPERPOE_RELEASE_BASE_URL?.trim() || bundledUrl?.trim()
  if (!value) return undefined
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid custom release URL')
  }
  return url.href.replace(/\/+$/, '')
}

function getGithubAssetUrl(fileName: string, tag?: string): string {
  const { owner, name } = resolveGithubRepo()
  const release = tag ? `download/${encodeURIComponent(tag)}` : 'latest/download'
  return `${GITHUB_BASE}/${owner}/${name}/releases/${release}/${encodeURIComponent(fileName)}`
}

/** Fetch through the configured proxy domains. Direct GitHub access is not
 * attempted because it is unavailable in the target network environment. */
async function fetchWithProxyFallback(originalUrl: string): Promise<string> {
  updateLog('manifest-fetch-start', { url: describeUrl(originalUrl), direct: false })
  const proxies = getAllProxyDomains()
  let lastError: Error | undefined
  for (const proxy of proxies) {
    try {
      const proxyUrl = toProxiedUrl(proxy, originalUrl)
      updateLog('manifest-fetch-attempt', { route: proxy, url: describeUrl(proxyUrl) })
      const result = await httpsFetch(proxyUrl)
      updateLog('manifest-fetch-success', { route: proxy, bytes: Buffer.byteLength(result, 'utf8') })
      return result
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
      updateLog('manifest-fetch-failed', { route: proxy, error: lastError.message })
    }
  }
  throw lastError ?? new Error(`Failed to fetch ${originalUrl} (no proxies configured)`)
}

async function downloadInstaller(
  originalUrl: string,
  destPath: string,
  onProgress: (percent: number) => void,
  expectedSha512: string,
  direct: boolean,
  expectedSize?: number,
): Promise<void> {
  const routes = direct
    ? [{ name: 'direct', url: originalUrl }]
    : getAllProxyDomains().map((name) => ({ name, url: toProxiedUrl(name, originalUrl) }))
  updateLog('download-start', { url: describeUrl(originalUrl), expectedSize, direct })
  let lastError: Error | undefined
  for (const { name, url } of routes) {
    try {
      updateLog('download-attempt', { route: name, url: describeUrl(url), expectedSize })
      await httpsDownload(url, destPath, onProgress, expectedSize)
      await verifyInstaller(destPath, expectedSha512)
      updateLog('download-verified', { route: name })
      updateLog('download-success', { route: name, bytes: expectedSize })
      return
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err))
      if (lastError?.message !== CHECKSUM_MISMATCH) lastError = error
      updateLog('download-failed', { route: name, error: error.message })
      try { unlinkSync(destPath) } catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
          updateLog('download-cleanup-failed', { error: String(cleanupError) })
          throw lastError
        }
      }
    }
  }
  throw lastError ?? new Error(`Failed to download ${originalUrl} (no proxies configured)`)
}

async function verifyInstaller(filePath: string, expectedSha512: string): Promise<void> {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  if (hash.digest('base64') !== expectedSha512) throw new Error(CHECKSUM_MISMATCH)
}

function httpsFetch(url: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const doRequest = (requestUrl: string, redirectCount: number) => {
      if (redirectCount > 5) {
        reject(new Error('Too many redirects'))
        return
      }
      const getter = requestUrl.startsWith('https://') ? httpsGet : httpGet
      getter(requestUrl, (res: IncomingMessage) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const nextUrl = new URL(res.headers.location, requestUrl).toString()
          updateLog('manifest-redirect', { from: describeUrl(requestUrl), to: describeUrl(nextUrl), status: res.statusCode })
          doRequest(nextUrl, redirectCount + 1)
          return
        }
        if (res.statusCode !== 200) {
          res.resume()
          updateLog('manifest-http-error', { url: describeUrl(requestUrl), status: res.statusCode })
          reject(new Error(`HTTP ${res.statusCode}`))
          return
        }
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => { data += chunk })
        res.on('end', () => resolve(data))
        res.on('error', reject)
      }).on('error', reject)
    }
    doRequest(url, 0)
  })
}

function httpsDownload(url: string, destPath: string, onProgress: (percent: number) => void, expectedSize?: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const doRequest = (requestUrl: string, redirectCount: number) => {
      if (redirectCount > 5) {
        reject(new Error('Too many redirects'))
        return
      }
      const getter = requestUrl.startsWith('https://') ? httpsGet : httpGet
      let requestRef: ReturnType<typeof httpsGet> | undefined
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      const clearIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = undefined
      }
      const armIdleTimer = () => {
        clearIdleTimer()
        idleTimer = setTimeout(() => {
          updateLog('download-idle-timeout', { url: describeUrl(requestUrl), timeoutMs: DOWNLOAD_IDLE_TIMEOUT_MS })
          requestRef?.destroy(new Error('Download stalled'))
        }, DOWNLOAD_IDLE_TIMEOUT_MS)
      }
      let responseReceived = false
      requestRef = getter(requestUrl, (res: IncomingMessage) => {
        responseReceived = true
        armIdleTimer()
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          clearIdleTimer()
          const nextUrl = new URL(res.headers.location, requestUrl).toString()
          updateLog('download-redirect', { from: describeUrl(requestUrl), to: describeUrl(nextUrl), status: res.statusCode })
          res.resume()
          doRequest(nextUrl, redirectCount + 1)
          return
        }
        if (res.statusCode !== 200) {
          clearIdleTimer()
          res.resume()
          updateLog('download-http-error', { url: describeUrl(requestUrl), status: res.statusCode })
          reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { statusCode: res.statusCode }))
          return
        }
        const contentLength = parseInt(res.headers['content-length'] || '0', 10)
        const totalSize = contentLength > 0 ? contentLength : (expectedSize && expectedSize > 0 ? expectedSize : 0)
        let downloaded = 0
        const file = createWriteStream(destPath)
        res.on('data', (chunk: Buffer) => {
          armIdleTimer()
          downloaded += chunk.length
          if (totalSize > 0) onProgress(Math.round((downloaded / totalSize) * 100))
        })
        void pipeline(res, file).then(() => {
          clearIdleTimer()
          updateLog('download-stream-finished', { url: describeUrl(requestUrl), downloaded, totalSize })
          resolve()
        }, (error: unknown) => {
          clearIdleTimer()
          updateLog('download-stream-error', { error: error instanceof Error ? error.message : String(error), downloaded })
          reject(error)
        })
      })
      armIdleTimer()
      requestRef.on('error', (error) => {
        if (responseReceived) return
        clearIdleTimer()
        reject(error)
      })
    }
    doRequest(url, 0)
  })
}



type StagedUpdate = { update: CheckedUpdate; filePath: string }

function sendUpdateState(state: UpdateState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send('updater:state', state)
  }
}

async function checkForUpdate(updateChannel: UpdateChannel): Promise<UpdateCheckResult & { checked?: CheckedUpdate }> {
  const currentVersion = app.getVersion()
  try {
    const releaseBase = updateChannel === 'release' ? getReleaseBaseUrl() : undefined
    const manifestName = getLatestYmlFileName()
    const isStable = updateChannel === 'release'
    const url = releaseBase
      ? `${releaseBase}/${manifestName}`
      : getGithubAssetUrl(manifestName, isStable ? undefined : 'dev')
    updateLog('check-start', { channel: updateChannel, currentVersion, url: describeUrl(url) })
    const raw = await (isStable ? httpsFetch(url) : fetchWithProxyFallback(url))
    const yml = parseLatestYml(raw)
    if (!yml || (isStable && !/^\d+\.\d+\.\d+$/.test(yml.version))) {
      return {
        status: 'error',
        channel: updateChannel,
        currentVersion,
        error: 'Failed to parse latest.yml',
      }
    }
    // release: only newer semver; dev: any different rolling build is an update
    const shouldUpdate = shouldOfferUpdate(updateChannel, yml.version, currentVersion)

    if (!shouldUpdate) {
      return {
        status: 'up-to-date',
        channel: updateChannel,
        currentVersion,
      }
    }

    const fileName = pickInstallerFileName(yml)
    if (!fileName || fileName === '.' || fileName === '..' || /[\\/:]/.test(fileName)) {
      throw new Error('Invalid installer filename in update manifest')
    }
    const file = yml.files.find((candidate) => candidate.url === fileName)
    const sha512 = file?.sha512 || (yml.path === fileName ? yml.sha512 : undefined)
    if (!sha512 || !/^[A-Za-z0-9+/]{86}==$/.test(sha512) || Buffer.from(sha512, 'base64').toString('base64') !== sha512) {
      throw new Error('Missing or invalid installer SHA-512 checksum in update manifest')
    }
    const downloadUrl = releaseBase
      ? `${releaseBase}/${encodeURIComponent(fileName)}`
      : getGithubAssetUrl(fileName, isStable ? `v${yml.version}` : 'dev')
    const update: UpdateInfo = {
      version: yml.version,
      currentVersion,
      channel: updateChannel,
      downloadUrl,
      fileName,
      ...(file && Number.isFinite(file.size) && file.size > 0 ? { size: file.size } : {}),
      releaseDate: yml.releaseDate || '',
    }
    updateLog('check-available', { channel: updateChannel, currentVersion, version: yml.version, fileName, size: file?.size, url: describeUrl(downloadUrl) })
    return { status: 'available', channel: updateChannel, currentVersion, update, checked: { info: update, sha512, releaseBase } }
  } catch (err) {
    return {
      status: 'error',
      channel: updateChannel,
      currentVersion,
      error: err instanceof Error ? err.message : 'Update check failed',
    }
  }
}

async function stageInstaller({ info, sha512, releaseBase }: CheckedUpdate, onProgress: (percent: number) => void): Promise<string> {
  const tempDir = path.join(app.getPath('temp'), `superpoe-update-${info.channel}`)
  mkdirSync(tempDir, { recursive: true })
  if (info.channel === 'release') {
    const candidatePath = path.join(tempDir, info.fileName)
    onProgress(0)
    try {
      await downloadInstaller(info.downloadUrl, candidatePath, onProgress, sha512, true, info.size)
    } catch (error) {
      if (!releaseBase || !(error instanceof Error) || !('statusCode' in error) || error.statusCode !== 404) throw error
      // Earlier COS releases were uploaded under their version and checksum.
      const urlHash = Buffer.from(sha512, 'base64').toString('base64url')
      const versionedUrl = `${releaseBase}/v${encodeURIComponent(info.version)}/${urlHash}/${encodeURIComponent(info.fileName)}`
      await downloadInstaller(versionedUrl, candidatePath, onProgress, sha512, true, info.size)
    }
    return candidatePath
  }

  // Some older electron-builder manifests used `-Setup`, while the
  // uploaded Windows installer uses `.Setup`. Try both names so an
  // otherwise valid update is not blocked by a stale/mismatched manifest.
  const fileNames: string[] = []
  if (process.platform === 'win32') {
    const alternates = [
      info.fileName.replace(/-Setup\./i, '.Setup.'),
      info.fileName.replace(/-Setup-/i, '.Setup.'),
      info.fileName.replace(/\s+Setup\s+/i, '.Setup.'),
      info.fileName.replace(/\s+/g, '.'),
    ]
    for (const alternate of alternates) {
      if (alternate !== info.fileName && !fileNames.includes(alternate)) fileNames.push(alternate)
    }
  }
  if (!fileNames.includes(info.fileName)) fileNames.push(info.fileName)

  let lastError: Error | undefined
  for (const fileName of fileNames) {
    const candidatePath = path.join(tempDir, fileName)
    onProgress(0)
    const candidateUrl = fileName === info.fileName
      ? info.downloadUrl
      : getGithubAssetUrl(fileName, 'dev')
    try {
      await downloadInstaller(candidateUrl, candidatePath, onProgress, sha512, false, info.size)
      return candidatePath
    } catch (error) {
      if (lastError?.message !== CHECKSUM_MISMATCH) {
        lastError = error instanceof Error ? error : new Error(String(error))
      }
    }
  }
  throw lastError ?? new Error('Update download failed')
}

async function launchInstaller(filePath: string): Promise<void> {
  if (process.platform === 'win32') {
    const installer = spawn(filePath, ['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: false })
    await new Promise<void>((resolve, reject) => {
      installer.once('spawn', resolve)
      installer.once('error', reject)
    })
    installer.unref()
  } else {
    const error = await shell.openPath(filePath)
    if (error) throw new Error(error)
  }
  if (process.platform === 'win32' || process.platform === 'darwin') setTimeout(() => app.quit(), 1000)
}

export function setupAutoUpdater(getChannel: () => UpdateChannel, getIntervalMinutes: () => number): void {
  const states = new Map<UpdateChannel, UpdateState>()
  const staged = new Map<UpdateChannel, StagedUpdate>()
  const checks = new Map<UpdateChannel, Promise<UpdateCheckResult>>()
  let installing = false
  let checkTimer: ReturnType<typeof setInterval> | undefined
  let automaticChannel: UpdateChannel | undefined

  const publish = (state: UpdateState) => {
    states.set(state.channel, state)
    sendUpdateState(state)
  }

  const download = async (update: CheckedUpdate) => {
    const { channel, version } = update.info
    staged.delete(channel)
    const reportProgress = (percent: number) => publish({ channel, status: 'downloading', version, percent })
    try {
      const filePath = await stageInstaller(update, reportProgress)
      staged.set(channel, { update, filePath })
      publish({ channel, status: 'ready', version })
    } catch (error) {
      publish({ channel, status: 'error', step: 'download', message: String(error) })
    }
  }

  const runCheck = (channel: UpdateChannel): Promise<UpdateCheckResult> => {
    const existing = checks.get(channel)
    if (existing) return existing
    const currentVersion = app.getVersion()
    const current = states.get(channel)
    if (current?.status === 'downloading' || installing) {
      return Promise.resolve({ status: 'available', channel, currentVersion })
    }

    const cached = staged.get(channel)
    if (!cached) publish({ channel, status: 'checking' })
    const check = checkForUpdate(channel).then(({ checked, ...result }) => {
      if (installing) return result
      if (checked) {
        if (cached?.update.sha512 === checked.sha512 && cached.update.info.version === checked.info.version) {
          publish({ channel, status: 'ready', version: checked.info.version })
        } else {
          void download(checked)
        }
      } else if (result.status === 'up-to-date') {
        staged.delete(channel)
        publish({ channel, status: 'up-to-date' })
      } else if (!cached) {
        publish({ channel, status: 'error', step: 'check', message: result.error })
      }
      return result
    }).finally(() => checks.delete(channel))
    checks.set(channel, check)
    return check
  }

  ipcMain.handle('updater:check', (_event, channelOverride?: unknown) => {
    const channel = channelOverride === 'dev' || channelOverride === 'release' ? channelOverride : getChannel()
    return runCheck(channel)
  })

  ipcMain.handle('updater:install', async () => {
    const channel = getChannel()
    const pending = staged.get(channel)
    if (installing || !pending) return
    installing = true
    const { version } = pending.update.info
    publish({ channel, status: 'installing', version })
    let verified = false
    try {
      await verifyInstaller(pending.filePath, pending.update.sha512)
      verified = true
      await launchInstaller(pending.filePath)
      if (process.platform !== 'win32' && process.platform !== 'darwin') {
        installing = false
        publish({ channel, status: 'ready', version })
      }
    } catch (error) {
      installing = false
      if (!verified) staged.delete(channel)
      if (verified) {
        publish({ channel, status: 'ready', version, error: String(error) })
      } else {
        publish({ channel, status: 'error', step: 'install', message: String(error) })
      }
    }
  })

  const runAutomaticCheck = () => {
    automaticChannel = getChannel()
    void runCheck(automaticChannel)
  }

  const startTimer = () => {
    clearInterval(checkTimer)
    checkTimer = setInterval(runAutomaticCheck, getIntervalMinutes() * 60 * 1000)
  }

  ipcMain.on('updater:restart-timer', () => {
    if (automaticChannel === undefined) return
    startTimer()
    if (automaticChannel !== getChannel()) runAutomaticCheck()
  })

  ipcMain.on('updater:renderer-ready', (event) => {
    for (const state of states.values()) event.reply('updater:state', state)
    if (automaticChannel !== undefined) return
    updateLog('renderer-ready')
    runAutomaticCheck()
    startTimer()
  })

  ipcMain.on('updater:set-proxy-domains', (_event, domains: string[]) => {
    if (Array.isArray(domains)) setUserProxyDomains(domains)
  })

  ipcMain.handle('updater:get-proxy-domains', () => ({ builtin: BUILTIN_PROXY_DOMAINS, user: getUserProxyDomains() }))
}
