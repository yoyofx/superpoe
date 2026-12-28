import { app, BrowserWindow, clipboard, session, type WebContents } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isPoeBuildCode, parsePoeNinjaCharacterUrl, PoeNinjaImportError } from './poeNinjaClient.js'

const EXPORT_TIMEOUT_MS = 35_000

const READ_INPUT_EXPORT = "document.querySelector('input[readonly][aria-label=\"Import code for Path of Building\" i]')?.value.trim() || ''"
const CLICK_EXPORT = `(async () => {
  const candidates = Array.from(document.querySelectorAll('button, [role="button"]'))
  const button = candidates.find((candidate) => {
    const label = candidate.getAttribute('aria-label')?.toLowerCase() || ''
    const text = candidate.textContent?.trim().toLowerCase() || ''
    const content = label + ' ' + text
    return content.includes('path of building') || content.includes('copy pob') || content.includes('pob code') || content.includes('复制 pob') || content.includes('复制构筑') || content.includes('複製 pob') || content.includes('複製構築')
  })
  if (!button) return { kind: 'not-found', buttons: candidates.slice(0, 80).map((candidate) => ({ tag: candidate.tagName, text: candidate.textContent?.trim().slice(0, 120) || '', label: candidate.getAttribute('aria-label') || '', disabled: candidate instanceof HTMLButtonElement ? candidate.disabled : false })) }
  if ((button instanceof HTMLButtonElement && button.disabled) || button.getAttribute('aria-disabled') === 'true') return { kind: 'disabled', text: button.textContent?.trim() || '', label: button.getAttribute('aria-label') || '' }
  let captured = ''
  const clipboardObject = navigator.clipboard
  const originalWriteText = clipboardObject?.writeText
  if (clipboardObject && typeof originalWriteText === 'function') {
    try {
      Object.defineProperty(clipboardObject, 'writeText', {
        configurable: true,
        value: (value) => {
          captured = String(value)
          return Promise.resolve()
        },
      })
    } catch {
      // Fall back to the browser clipboard when the property cannot be replaced.
    }
  }
  try {
    button.click()
    await new Promise((resolve) => setTimeout(resolve, 250))
  } finally {
    if (clipboardObject && typeof originalWriteText === 'function') {
      try {
        Object.defineProperty(clipboardObject, 'writeText', {
          configurable: true,
          value: originalWriteText,
        })
      } catch {
        // Ignore restoration failures. The page can be destroyed during navigation.
      }
    }
  }
  return captured || { kind: 'clicked' }
})()`

function logPoeNinjaImport(message: string, details?: unknown): void {
  try {
    const directory = app.getPath('logs')
    mkdirSync(directory, { recursive: true })
    const suffix = details === undefined ? '' : ' ' + JSON.stringify(details)
    appendFileSync(join(directory, 'poe-ninja-import.log'), new Date().toISOString() + ' ' + message + suffix + '\n')
  } catch {
    // Diagnostics must never interrupt importing.
  }
}

const READ_PAGE_EXPORT = `(async () => {
  const segments = location.pathname.split('/').filter(Boolean)
  const hasPassiveTreeSuffix = segments.length === 7 && segments[6] === 'passive-tree'
  const isProfileCharacter = (segments.length === 6 || hasPassiveTreeSuffix) && segments[0] === 'poe2' && segments[1] === 'profile' && segments[4] === 'character'
  const isBuildCharacter = (segments.length === 6 || hasPassiveTreeSuffix) && segments[0] === 'poe2' && segments[1] === 'builds' && segments[3] === 'character'
  if (!isProfileCharacter && !isBuildCharacter) return { kind: 'not-character' }
  const account = decodeURIComponent(isProfileCharacter ? segments[2] : segments[4])
  const league = decodeURIComponent(isProfileCharacter ? segments[3] : segments[2])
  const character = decodeURIComponent(segments[5])
  let version = 0
  try {
    const initialEvents = JSON.parse(document.querySelector('#ne-initial-events')?.textContent || '{}')
    for (const entry of Object.values(initialEvents)) {
      const events = entry && typeof entry === 'object' && 'events' in entry ? entry.events : []
      if (!Array.isArray(events)) continue
      const characterEvent = events.find((event) => event && typeof event === 'object' && event.event === 'character')
      const candidate = characterEvent && typeof characterEvent === 'object' && 'data' in characterEvent ? characterEvent.data : null
      if (candidate && typeof candidate === 'object' && 'version' in candidate && (typeof candidate.version === 'number' || typeof candidate.version === 'string')) {
        version = candidate.version
        break
      }
    }
  } catch {
    // Version 0 is the current character export fallback supported by poe.ninja.
  }
  try {
    let liveVersion
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8_000)
    const eventsPath = '/api/events?account=' + encodeURIComponent(account) + '&game=poe2&league=' + encodeURIComponent(league) + '&name=' + encodeURIComponent(character) + '&view=character'
    const eventsResponse = await fetch(eventsPath, { credentials: 'include', headers: { Accept: 'text/event-stream' }, signal: controller.signal })
    if (eventsResponse.ok && eventsResponse.body) {
      const reader = eventsResponse.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      try {
        while (true) {
          const chunk = await reader.read()
          if (chunk.done) break
          buffer += decoder.decode(chunk.value, { stream: true })
          const lines = buffer.split(/\\r?\\n/)
          buffer = lines.pop() || ''
          for (const line of lines) {
            if (!line.startsWith('data:')) continue
            try {
              const event = JSON.parse(line.slice(5).trim())
              if (event && (typeof event.version === 'number' || typeof event.version === 'string')) {
                liveVersion = event.version
                break
              }
            } catch {
              // Ignore unrelated SSE payloads.
            }
          }
          if (liveVersion !== undefined) break
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
    }
    if (liveVersion !== undefined) version = liveVersion
    clearTimeout(timeout)
  } catch {
    // Keep the server-rendered version when the live event stream is unavailable.
  }
  const path = '/api/protected/characters/poe2/profile/characters/' + encodeURIComponent(account) + '/' + encodeURIComponent(league) + '/' + encodeURIComponent(character) + '/pob-export/' + encodeURIComponent(String(version))
  return fetch(path, { credentials: 'include', headers: { Accept: 'application/json' } }).then(async (response) => ({
    kind: 'response',
    status: response.status,
    version,
    payload: await response.json().catch(() => null),
  }))
})()`

export async function readPoeNinjaExport(contents: WebContents): Promise<string> {
  if (contents.isDestroyed()) return ''
  const frame = contents.mainFrame
  const url = frame.url
  logPoeNinjaImport('read-export-start', { url })
  const inputCode = await frame.executeJavaScript(READ_INPUT_EXPORT).catch(() => null)
  if (typeof inputCode === 'string' && isPoeBuildCode(inputCode.trim())) {
    logPoeNinjaImport('read-export-input-success', { length: inputCode.trim().length })
    return inputCode.trim()
  }
  if (contents.isDestroyed() || contents.mainFrame !== frame || frame.url !== url) return ''

  const pageExport = await frame.executeJavaScript(READ_PAGE_EXPORT).catch((error: unknown) => ({ kind: 'script-error', error: error instanceof Error ? error.message : String(error) }))
  if (pageExport && typeof pageExport === 'object' && 'kind' in pageExport && pageExport.kind === 'response') {
    const response = pageExport as { kind: 'response'; status?: unknown; version?: unknown; payload?: unknown }
    const payload = response.payload ?? null
    const code = payload && typeof payload === 'object' && 'data' in payload && payload.data && typeof payload.data === 'object' && 'export' in payload.data && typeof payload.data.export === 'string'
      ? payload.data.export.trim()
      : ''
    logPoeNinjaImport('read-export-page-response', { status: response.status, version: response.version, codeLength: code.length })
    if (isPoeBuildCode(code)) return code
  } else {
    logPoeNinjaImport('read-export-page-no-response', pageExport)
  }

  const previousClipboard = clipboard.readText()
  const clicked = await frame.executeJavaScript(CLICK_EXPORT).catch(() => false)
  if (typeof clicked === 'string' && isPoeBuildCode(clicked.trim())) {
    logPoeNinjaImport('read-export-click-capture-success', { length: clicked.trim().length })
    return clicked.trim()
  }
  if (clicked && typeof clicked === 'object' && 'kind' in clicked) {
    logPoeNinjaImport('read-export-click-result', clicked)
  }
  if (!clicked || (typeof clicked === 'object' && 'kind' in clicked && clicked.kind !== 'clicked')) {
    logPoeNinjaImport('read-export-click-failed', clicked)
    return ''
  }

  try {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await delay(100)
      const code = clipboard.readText().trim()
      if (isPoeBuildCode(code)) {
        logPoeNinjaImport('read-export-clipboard-success', { length: code.length })
        return code
      }
    }
    logPoeNinjaImport('read-export-clipboard-empty')
    return ''
  } finally {
    clipboard.writeText(previousClipboard)
  }
}

export async function readPoeNinjaCharacterPage(sourceUrl: string): Promise<string> {
  const character = parsePoeNinjaCharacterUrl(sourceUrl)
  const pageUrl = new URL(character.sourceUrl)
  const segments = pageUrl.pathname.split('/').filter(Boolean)
  if (segments.length === 6 && segments[0] === 'poe2' && segments[1] === 'builds' && segments[3] === 'character') {
    pageUrl.pathname = '/poe2/profile/' + encodeURIComponent(character.account) + '/' + encodeURIComponent(character.league) + '/character/' + encodeURIComponent(character.character)
  }
  pageUrl.pathname = pageUrl.pathname.replace(/\/passive-tree\/?$/, '')
  pageUrl.hash = ''
  const matchesCharacter = (url: string) => {
    try {
      const candidate = parsePoeNinjaCharacterUrl(url)
      return candidate.account === character.account && candidate.league === character.league && candidate.character === character.character
    } catch {
      return false
    }
  }

  const pageSession = session.fromPartition('superpoe-poe-ninja-import')
  pageSession.setPermissionCheckHandler(() => false)
  pageSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  const page = new BrowserWindow({
    show: false,
    webPreferences: {
      session: pageSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  const contents = page.webContents
  const guardNavigation = (event: Electron.Event, url: string) => {
    if (!matchesCharacter(url)) event.preventDefault()
  }
  contents.on('will-navigate', guardNavigation)
  contents.on('will-redirect', guardNavigation)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const read = async () => {
    let failedLoad: unknown
    void contents.loadURL(pageUrl.href).catch((error: unknown) => {
      // Verification can replace the initial document with the character page.
      if (!(error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED')) failedLoad = error
    })
    while (!contents.isDestroyed()) {
      if (failedLoad) throw failedLoad
      if (matchesCharacter(contents.getURL())) {
        const code = await readPoeNinjaExport(contents)
        if (code) return code
      }
      await delay(250)
    }
    throw new PoeNinjaImportError('The poe.ninja character page was closed before the build could be read')
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new PoeNinjaImportError('poe.ninja did not provide a build code in time. Open the character in Reference, complete any site verification, then use the import button on that page.', 504)), EXPORT_TIMEOUT_MS)
    })
    return await Promise.race([read(), timeout])
  } finally {
    clearTimeout(timer)
    if (!page.isDestroyed()) page.destroy()
  }
}
