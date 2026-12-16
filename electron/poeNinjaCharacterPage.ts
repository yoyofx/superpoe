import { BrowserWindow, session, type WebContents } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { parsePoeNinjaCharacterUrl, PoeNinjaImportError } from './poeNinjaClient.js'

const EXPORT_TIMEOUT_MS = 35_000

const READ_EXPORT = `document.querySelector('input[readonly][aria-label="Import code for Path of Building" i]')?.value.trim() || ''`

export async function readPoeNinjaExport(contents: WebContents): Promise<string> {
  if (contents.isDestroyed()) return ''
  const frame = contents.mainFrame
  const url = frame.url
  // The export can be ready while unrelated resources are still loading.
  const code = await frame.executeJavaScript(READ_EXPORT).catch(() => null)
  return typeof code === 'string' && !contents.isDestroyed() && contents.mainFrame === frame && frame.url === url ? code : ''
}

export async function readPoeNinjaCharacterPage(sourceUrl: string): Promise<string> {
  const character = parsePoeNinjaCharacterUrl(sourceUrl)
  const pageUrl = new URL(character.sourceUrl)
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
