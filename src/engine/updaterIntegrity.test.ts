import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateCheckResult } from '../../electron/updater'

const desktop = vi.hoisted(() => ({
  directory: '',
  origin: '',
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  listeners: new Map<string, (...args: unknown[]) => void>(),
  send: vi.fn(),
  spawn: vi.fn(() => ({
    once: (event: string, callback: () => void) => { if (event === 'spawn') queueMicrotask(callback) },
    unref() {},
  })),
  openPath: vi.fn().mockResolvedValue(''),
  quit: vi.fn(),
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '0.5.7', getAppPath: () => desktop.directory, getPath: () => desktop.directory, quit: desktop.quit },
  BrowserWindow: { getAllWindows: () => [{ webContents: { send: desktop.send, isDestroyed: () => false } }] },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => desktop.handlers.set(channel, handler),
    on: (channel: string, listener: (...args: unknown[]) => void) => desktop.listeners.set(channel, listener),
  },
  shell: { openPath: desktop.openPath },
}))
vi.mock('node:child_process', () => ({ spawn: desktop.spawn }))
vi.mock('node:https', async () => {
  const { get } = await import('node:http')
  return {
    get(url: string, callback: (response: IncomingMessage) => void) {
      const proxy = new URL(url)
      return get(`${desktop.origin}/${proxy.hostname}${proxy.pathname}`, callback)
    },
  }
})

const installerNames: Partial<Record<NodeJS.Platform, string>> = { win32: 'Fixture.exe', darwin: 'Fixture-arm64.dmg' }
const installerName = installerNames[process.platform] ?? 'Fixture.AppImage'
const installer = 'approved installer'
const damaged = 'damaged installer'
const sha512 = createHash('sha512').update(installer).digest('base64')
let server: ReturnType<typeof createServer>
let manifest: string
let secondaryBody: string
let assetAttempts: string[]
let manifestRequests: string[]
let missingAssetPath: string | undefined
let assetPaths: string[]

function invoke(channel: string, ...args: unknown[]) {
  return desktop.handlers.get(`updater:${channel}`)!(null, ...args)
}

beforeEach(async () => {
  desktop.handlers.clear()
  desktop.listeners.clear()
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('SUPERPOE_RELEASE_BASE_URL', undefined)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.spyOn(console, 'info').mockImplementation(() => {})
  desktop.directory = mkdtempSync(join(tmpdir(), 'superpoe-updater-test-'))
  manifest = `version: 0.5.8\nfiles:\n  - url: ${installerName}\n    sha512: ${sha512}\npath: another-asset.zip\nsha512: ${createHash('sha512').update(damaged).digest('base64')}\n`
  secondaryBody = installer
  assetAttempts = []
  assetPaths = []
  missingAssetPath = undefined
  manifestRequests = []
  server = createServer((request, response) => {
    const url = request.url ?? ''
    if (url.endsWith('.yml')) {
      manifestRequests.push(url)
      response.end(manifest)
    } else {
      const proxy = url.split('/')[1]
      assetAttempts.push(proxy)
      assetPaths.push(url)
      if (url === missingAssetPath) {
        response.statusCode = 404
        response.end()
      } else {
        response.end(proxy === 'github.boki.moe' ? damaged : secondaryBody)
      }
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server address')
  desktop.origin = `http://127.0.0.1:${address.port}`
  const { setupAutoUpdater } = await import('../../electron/updater')
  setupAutoUpdater(() => 'release', () => 60)
})

afterEach(async () => {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()))
  server.closeAllConnections()
  await closed
  for (const folder of readdirSync(desktop.directory)) {
    const directory = join(desktop.directory, folder)
    for (const name of readdirSync(directory)) unlinkSync(join(directory, name))
    rmdirSync(directory)
  }
  rmdirSync(desktop.directory)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function waitForState(state: Record<string, unknown>) {
  return vi.waitFor(() => expect(desktop.send).toHaveBeenCalledWith('updater:state', expect.objectContaining(state)))
}

const stagedFile = () => join(desktop.directory, 'superpoe-update-release', installerName)

function expectNoInstall() {
  expect(desktop.spawn).not.toHaveBeenCalled()
  expect(desktop.openPath).not.toHaveBeenCalled()
  expect(desktop.quit).not.toHaveBeenCalled()
}

describe('installer SHA-512 verification', () => {
  it('uses the default GitHub stable feed at startup and waits for the user before launching the verified installer', async () => {
    desktop.listeners.get('updater:renderer-ready')!({ reply: desktop.send })
    const check = await invoke('check') as UpdateCheckResult
    expect(check.status).toBe('available')
    await waitForState({ channel: 'release', status: 'ready', version: '0.5.8' })
    const repo = '/github.com/yoyofx/superpoe/releases'
    const manifestName = process.platform === 'darwin' ? 'latest-mac.yml'
      : process.platform === 'linux' ? 'latest-linux.yml' : 'latest.yml'
    expect(manifestRequests).toEqual([`${repo}/latest/download/${manifestName}`])
    expect(assetPaths).toEqual([`${repo}/download/v0.5.8/${installerName}`])
    expect(readFileSync(stagedFile(), 'utf8')).toBe(installer)
    expectNoInstall()

    await invoke('install')
    const launch = process.platform === 'win32' ? desktop.spawn : desktop.openPath
    expect(launch).toHaveBeenCalledExactlyOnceWith(stagedFile(), ...(process.platform === 'win32'
      ? [['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: false }]
      : []))
    if (process.platform === 'win32' || process.platform === 'darwin') {
      await vi.advanceTimersByTimeAsync(1000)
      expect(desktop.quit).toHaveBeenCalledOnce()
    }
  })

  it('rechecks a staged file before launching it and downloads it again on retry', async () => {
    await invoke('check')
    await waitForState({ status: 'ready' })
    writeFileSync(stagedFile(), damaged)
    await invoke('install')
    await waitForState({ status: 'error', step: 'install', message: expect.stringContaining('SHA-512') })
    expectNoInstall()

    desktop.send.mockClear()
    await invoke('check')
    await waitForState({ status: 'ready' })
    expect(readFileSync(stagedFile(), 'utf8')).toBe(installer)
  })

  it('discards corrupt files if all GitHub mirrors fail verification', async () => {
    secondaryBody = damaged
    await invoke('check', 'dev')
    await waitForState({ status: 'error', step: 'download', message: expect.stringContaining('SHA-512') })
    expect(assetAttempts).toEqual(['github.boki.moe', 'gh-proxy.com'])
    expect(readdirSync(join(desktop.directory, 'superpoe-update-dev'))).toEqual([])
    await invoke('install')
    expectNoInstall()
  })

  it('rejects a manifest without a checksum for the selected installer', async () => {
    manifest = manifest.replace(`    sha512: ${sha512}\n`, '')
    expect(await invoke('check')).toMatchObject({ status: 'error', error: expect.stringContaining('SHA-512') })
    expect(assetAttempts).toEqual([])
  })
})

describe('update channel sources', () => {
  const cosHost = 'updates.example.com'
  const releaseBase = `https://${cosHost}/updates/release`

  it('does not download a prerelease advertised to the stable channel', async () => {
    manifest = manifest.replace('version: 0.5.8', 'version: 0.5.8-dev.1')
    expect(await invoke('check', 'release')).toMatchObject({ status: 'error' })
    expect(assetAttempts).toEqual([])
  })

  it('checks and downloads stable builds directly from a configured COS feed with integrity verification', async () => {
    vi.stubEnv('SUPERPOE_RELEASE_BASE_URL', releaseBase)
    const check = await invoke('check', 'release') as UpdateCheckResult
    expect(check.update?.downloadUrl).toBe(`${releaseBase}/${installerName}`)
    expect(manifestRequests).toEqual([expect.stringContaining(`/${cosHost}/updates/release/latest`)])
    await waitForState({ channel: 'release', status: 'ready' })
    expect(assetAttempts).toEqual([cosHost])
    expectNoInstall()
  })

  it('falls back to the older versioned COS path when the installer beside the manifest is missing', async () => {
    vi.stubEnv('SUPERPOE_RELEASE_BASE_URL', releaseBase)
    const hash = Buffer.from(sha512, 'base64').toString('base64url')
    missingAssetPath = `/${cosHost}/updates/release/${installerName}`
    await invoke('check', 'release')
    await waitForState({ channel: 'release', status: 'ready' })
    expect(assetPaths).toEqual([missingAssetPath, `/${cosHost}/updates/release/v0.5.8/${hash}/${installerName}`])
    expect(readFileSync(stagedFile(), 'utf8')).toBe(installer)
    expectNoInstall()
  })

  it('refuses a damaged installer beside the COS manifest', async () => {
    vi.stubEnv('SUPERPOE_RELEASE_BASE_URL', releaseBase)
    secondaryBody = damaged
    await invoke('check', 'release')
    await waitForState({ channel: 'release', status: 'error', step: 'download', message: expect.stringContaining('SHA-512') })
    expect(assetPaths).toEqual([`/${cosHost}/updates/release/${installerName}`])
    expect(readdirSync(join(desktop.directory, 'superpoe-update-release'))).toEqual([])
    expectNoInstall()
  })

  it('uses the dev GitHub release even when COS is configured', async () => {
    vi.stubEnv('SUPERPOE_RELEASE_BASE_URL', releaseBase)
    const check = await invoke('check', 'dev') as UpdateCheckResult
    expect(check.update?.downloadUrl).toMatch(/github[.]com.*\/releases\/download\/dev\//)
    expect(manifestRequests).toEqual([expect.stringContaining('/releases/download/dev/latest')])
    await waitForState({ channel: 'dev', status: 'ready' })
    expect(assetAttempts).toEqual(['github.boki.moe', 'gh-proxy.com'])
    await invoke('install')
    expectNoInstall()
  })
})
