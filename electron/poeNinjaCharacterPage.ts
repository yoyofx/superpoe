import { BrowserWindow, clipboard, session, type WebContents } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { isPoeBuildCode, parsePoeNinjaCharacterUrl, PoeNinjaImportError, requestCharacterModel } from './poeNinjaClient.js'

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
  if (!button || (button instanceof HTMLButtonElement && button.disabled) || button.getAttribute('aria-disabled') === 'true') return false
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
  return captured || true
})()`

const READ_INITIAL_VERSION = `(() => {
  try {
    const text = document.querySelector('#ne-initial-events')?.textContent
    if (!text || text.length > 1000000) return
    const initialEvents = JSON.parse(text)
    for (const entry of Object.values(initialEvents)) {
      const events = entry && typeof entry === 'object' && 'events' in entry ? entry.events : []
      if (!Array.isArray(events)) continue
      const characterEvent = events.find((event) => event && typeof event === 'object' && event.event === 'character')
      const candidate = characterEvent && typeof characterEvent === 'object' && 'data' in characterEvent ? characterEvent.data : null
      if (candidate && typeof candidate === 'object' && 'version' in candidate && (typeof candidate.version === 'number' || typeof candidate.version === 'string')) {
        return candidate.version
      }
    }
  } catch {
    // The public export also supports version zero.
  }
})()`

export async function readPoeNinjaExport(contents: WebContents, tryApi = true): Promise<string> {
  if (contents.isDestroyed()) return ''
  const frame = contents.mainFrame
  const url = frame.url
  const current = () => !contents.isDestroyed() && contents.mainFrame === frame && frame.url === url
  const inputCode = await frame.executeJavaScript(READ_INPUT_EXPORT).catch(() => null)
  if (!current()) return ''
  if (typeof inputCode === 'string' && isPoeBuildCode(inputCode)) return inputCode.trim()

  if (tryApi) {
    const initialVersion: unknown = await frame.executeJavaScript(READ_INITIAL_VERSION).catch(() => undefined)
    if (!current()) return ''
    // Reuse the bounded public client rather than running a second SSE parser in the page.
    const result = await requestCharacterModel(parsePoeNinjaCharacterUrl(url),
      (input, init) => contents.session.fetch(input, init), initialVersion).catch(() => null)
    if (!current()) return ''
    if (result) return result.code
  }

  const previousClipboard = clipboard.readText()
  const clicked = await frame.executeJavaScript(CLICK_EXPORT).catch(() => false)
  if (!current()) return ''
  if (typeof clicked === 'string' && isPoeBuildCode(clicked)) return clicked.trim()
  if (clicked !== true) return ''
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await delay(100)
    if (!current()) return ''
    const code = clipboard.readText()
    if (code === previousClipboard) continue
    if (!isPoeBuildCode(code)) return ''
    clipboard.writeText(previousClipboard)
    return code.trim()
  }
  return ''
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
    let failedLoad = false
    let tryApi = true
    void contents.loadURL(pageUrl.href).catch((error: unknown) => {
      // Verification can replace the initial document with the character page.
      if (!(error instanceof Error && 'code' in error && error.code === 'ERR_ABORTED')) failedLoad = true
    })
    while (!contents.isDestroyed()) {
      if (failedLoad) throw new PoeNinjaImportError('poe.ninja could not load this character')
      if (!contents.isLoadingMainFrame() && matchesCharacter(contents.getURL())) {
        const code = await readPoeNinjaExport(contents, tryApi)
        tryApi = false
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
