import { app } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

const POE_NINJA_ORIGINS = new Set(['https://poe.ninja', 'https://www.poe.ninja', 'https://ninja.710421059.xyz'])
const POE_NINJA_API_ORIGIN = 'https://poe.ninja'
const FETCH_TIMEOUT_MS = 20_000

function logPoeNinjaImport(message: string, details?: unknown): void {
  try {
    const directory = app.getPath('logs')
    mkdirSync(directory, { recursive: true })
    const suffix = details === undefined ? '' : ' ' + JSON.stringify(details)
    appendFileSync(join(directory, 'poe-ninja-import.log'), new Date().toISOString() + ' ' + message + suffix + '\\n')
  } catch {
    // Diagnostics must never interrupt importing.
  }
}

export interface PoeNinjaImportResult {
  code: string
  sourceUrl: string
  suggestedName: string
}

export interface PoeNinjaCharacterRef {
  account: string
  league: string
  character: string
}

export class PoeNinjaImportError extends Error {
  constructor(message: string, readonly statusCode = 502) {
    super(message)
    this.name = 'PoeNinjaImportError'
  }
}

function decodeSegment(value: string, name: string): string {
  try {
    const decoded = decodeURIComponent(value)
    if (!decoded || decoded.includes('/')) throw new Error()
    return decoded
  } catch {
    throw new PoeNinjaImportError(`Invalid poe.ninja ${name}`, 400)
  }
}

export function parsePoeNinjaCharacterUrl(value: unknown): PoeNinjaCharacterRef & { sourceUrl: string } {
  if (typeof value !== 'string' || !value.trim()) {
    throw new PoeNinjaImportError('A poe.ninja character link is required', 400)
  }

  let parsed: URL
  try {
    parsed = new URL(value.trim())
  } catch {
    throw new PoeNinjaImportError('Invalid poe.ninja character link', 400)
  }

  if (parsed.protocol !== 'https:' || !POE_NINJA_ORIGINS.has(parsed.origin)) {
    throw new PoeNinjaImportError('Only HTTPS poe.ninja links are supported', 400)
  }

  const segments = parsed.pathname.split('/').filter(Boolean)
  if (segments[0] !== 'poe2') {
    throw new PoeNinjaImportError('Only poe.ninja PoE2 character links are supported', 400)
  }

  const hasPassiveTreeSuffix = segments.length === 7 && segments[6] === 'passive-tree'
  const isProfileCharacter = (segments.length === 6 || hasPassiveTreeSuffix) && segments[1] === 'profile' && segments[4] === 'character'
  const isBuildCharacter = (segments.length === 6 || hasPassiveTreeSuffix) && segments[1] === 'builds' && segments[3] === 'character'
  if (!isProfileCharacter && !isBuildCharacter) {
    throw new PoeNinjaImportError('Only poe.ninja PoE2 character links are supported', 400)
  }

  const accountSegment = isProfileCharacter ? segments[2] : segments[4]
  const leagueSegment = isProfileCharacter ? segments[3] : segments[2]
  const characterSegment = segments[5]

  return {
    account: decodeSegment(accountSegment, 'account'),
    league: decodeSegment(leagueSegment, 'league'),
    character: decodeSegment(characterSegment, 'character'),
    sourceUrl: parsed.toString(),
  }
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string): Promise<Response> {
  try {
    return await fetchImpl(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: 'error',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        Referer: 'https://poe.ninja/',
      },
    })
  } catch {
    throw new PoeNinjaImportError('poe.ninja request timed out or could not be reached', 504)
  }
}

export function isPoeBuildCode(code: string): boolean {
  const trimmed = code.trim()
  if (trimmed.length < 8 || trimmed.length > 2_000_000 || !/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed)) return false
  try {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (trimmed.length % 4)) % 4)
    const xml = inflateSync(Buffer.from(normalized, 'base64')).toString('utf8')
    return /<PathOfBuilding2\b|<PathOfBuilding\b/i.test(xml)
  } catch {
    return false
  }
}

async function requestCharacterVersion(ref: PoeNinjaCharacterRef, fetchImpl: typeof fetch): Promise<string> {
  const apiUrl = POE_NINJA_API_ORIGIN + '/api/events?account=' + encodeURIComponent(ref.account) + '&game=poe2&league=' + encodeURIComponent(ref.league) + '&name=' + encodeURIComponent(ref.character) + '&view=character'
  let response: Response
  try {
    response = await fetchImpl(apiUrl, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: 'error',
      headers: {
        Accept: 'text/event-stream',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        Referer: 'https://poe.ninja/',
      },
    })
  } catch {
    throw new PoeNinjaImportError('poe.ninja character events timed out or could not be reached', 504)
  }
  if (response.status === 404) {
    throw new PoeNinjaImportError('poe.ninja could not find this character', 404)
  }
  if (!response.ok || !response.body) throw new PoeNinjaImportError('poe.ninja could not load the current character version')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() || ''
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        let payload: { type?: unknown; version?: unknown }
        try {
          payload = JSON.parse(line.slice(5).trim()) as { type?: unknown; version?: unknown }
        } catch {
          // Ignore non JSON SSE events and continue until the version event arrives.
          continue
        }
        if (payload.type === 'notfound') {
          throw new PoeNinjaImportError('poe.ninja could not find this character', 404)
        }
        if (typeof payload.version === 'number' || typeof payload.version === 'string') return String(payload.version)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  throw new PoeNinjaImportError('poe.ninja did not return a current character version')
}

async function requestCharacterModel(ref: PoeNinjaCharacterRef & { sourceUrl: string }, fetchImpl: typeof fetch): Promise<PoeNinjaImportResult> {
  let version = '0'
  try {
    version = await requestCharacterVersion(ref, fetchImpl)
  } catch (error: unknown) {
    if (error instanceof PoeNinjaImportError && error.statusCode === 404) throw error
  }
  const apiUrl = POE_NINJA_API_ORIGIN + '/api/protected/characters/poe2/profile/characters/' + encodeURIComponent(ref.account) + '/' + encodeURIComponent(ref.league) + '/' + encodeURIComponent(ref.character) + '/pob-export/' + encodeURIComponent(version)
  const response = await fetchWithTimeout(fetchImpl, apiUrl)
  if (!response.ok) throw new PoeNinjaImportError('poe.ninja could not load this character')

  let payload: {
    ok?: unknown
    data?: { export?: unknown }
    type?: unknown
    charModel?: { name?: unknown; pathOfBuildingExport?: unknown }
  }
  try {
    payload = await response.json() as typeof payload
  } catch {
    throw new PoeNinjaImportError('poe.ninja returned invalid character data')
  }

  const model = payload.type === 'found' ? payload.charModel : undefined
  const code = typeof payload.data?.export === 'string'
    ? payload.data.export.trim()
    : typeof model?.pathOfBuildingExport === 'string'
      ? model.pathOfBuildingExport.trim()
      : ''
  if (!isPoeBuildCode(code)) {
    throw new PoeNinjaImportError('This poe.ninja character has no usable Path of Building code')
  }

  const suggestedName = typeof model?.name === 'string' && model.name.trim() ? model.name.trim() : ref.character
  return { code, sourceUrl: ref.sourceUrl, suggestedName }
}

export async function requestPoeNinjaBuild(
  value: unknown,
  fetchImpl: typeof fetch = fetch,
  readCharacterPage?: (sourceUrl: string) => Promise<string>,
  readOpenCharacterPage?: (sourceUrl: string) => Promise<string>,
): Promise<PoeNinjaImportResult> {
  const ref = parsePoeNinjaCharacterUrl(value)
  logPoeNinjaImport('import-start', { sourceUrl: ref.sourceUrl, account: ref.account, league: ref.league, character: ref.character })
  const openPageCode = (await readOpenCharacterPage?.(ref.sourceUrl))?.trim()
  if (openPageCode && isPoeBuildCode(openPageCode)) {
    logPoeNinjaImport('import-open-page-success', { length: openPageCode.length })
    return { code: openPageCode, sourceUrl: ref.sourceUrl, suggestedName: ref.character }
  }
  logPoeNinjaImport('import-open-page-empty')
  try {
    const result = await requestCharacterModel(ref, fetchImpl)
    logPoeNinjaImport('import-api-success', { length: result.code.length })
    return result
  } catch (error: unknown) {
    logPoeNinjaImport('import-api-failed', { message: error instanceof Error ? error.message : String(error), statusCode: error instanceof PoeNinjaImportError ? error.statusCode : undefined })
    if (!readCharacterPage) throw error
    logPoeNinjaImport('import-hidden-page-start')
    const code = (await readCharacterPage(ref.sourceUrl)).trim()
    if (!isPoeBuildCode(code)) {
      logPoeNinjaImport('import-hidden-page-invalid', { length: code.length })
      throw new PoeNinjaImportError('The poe.ninja character page has no usable Path of Building code')
    }
    logPoeNinjaImport('import-hidden-page-success', { length: code.length })
    return { code, sourceUrl: ref.sourceUrl, suggestedName: ref.character }
  }
}
