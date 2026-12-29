import { inflateSync } from 'node:zlib'

const POE_NINJA_ORIGINS = new Set(['https://poe.ninja', 'https://www.poe.ninja', 'https://ninja.710421059.xyz'])
const POE_NINJA_API_ORIGIN = 'https://poe.ninja'
const FETCH_TIMEOUT_MS = 20_000

const MAX_EVENTS_BYTES = 64 * 1024
const MAX_RESPONSE_BYTES = 10_000_000
const MAX_XML_BYTES = 30_000_000

type FetchUrl = (url: string, init: RequestInit) => Promise<Response>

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
    if (!decoded.trim() || /[\\/\p{Cc}]/u.test(decoded)) throw new Error()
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

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !POE_NINJA_ORIGINS.has(parsed.origin)) {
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

async function fetchWithTimeout(fetchImpl: FetchUrl, url: string, accept: string): Promise<Response> {
  try {
    return await fetchImpl(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: 'error',
      credentials: 'omit',
      headers: {
        Accept: accept,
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
    const compressed = Buffer.from(trimmed, 'base64url')
    if (compressed.toString('base64url') !== trimmed.replace(/=+$/, '') || (trimmed.endsWith('=') && trimmed.length % 4)) return false
    const bytes = inflateSync(compressed, { maxOutputLength: MAX_XML_BYTES })
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim().replace(/^<\?xml\s[^?]*\?>\s*/, '')
    const root = /^<(PathOfBuilding2?)(?=[\s/>])/.exec(xml)?.[1]
    return !!root && (xml.endsWith(`</${root}>`) || xml === `<${root}/>`)
  } catch {
    return false
  }
}

async function* readText(response: Response, limit: number): AsyncGenerator<string> {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new PoeNinjaImportError('poe.ninja could not load this character', response.status)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      limit -= chunk.value.byteLength
      if (limit < 0) throw new PoeNinjaImportError('poe.ninja response exceeded the size limit')
      yield decoder.decode(chunk.value, { stream: true })
    }
    yield decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function validVersion(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)) return value
}

async function requestCharacterVersion(ref: PoeNinjaCharacterRef, fetchImpl: FetchUrl): Promise<string> {
  const apiUrl = POE_NINJA_API_ORIGIN + '/api/events?account=' + encodeURIComponent(ref.account) + '&game=poe2&league=' + encodeURIComponent(ref.league) + '&name=' + encodeURIComponent(ref.character) + '&view=character'
  const response = await fetchWithTimeout(fetchImpl, apiUrl, 'text/event-stream')
  let pending = ''
  for await (const text of readText(response, MAX_EVENTS_BYTES)) {
    const lines = text.split(/[\r\n]/)
    if (lines.length === 1) {
      pending += text
      continue
    }
    lines[0] = pending + lines[0]
    pending = lines.pop() || ''
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      let event: { type?: unknown; version?: unknown } | null
      try {
        event = JSON.parse(line.slice(5))
      } catch {
        continue
      }
      if (event?.type === 'notfound') throw new PoeNinjaImportError('poe.ninja could not find this character', 404)
      const version = validVersion(event?.version)
      if (version) return version
    }
  }
  throw new PoeNinjaImportError('poe.ninja did not return a current character version')
}

export async function requestCharacterModel(ref: PoeNinjaCharacterRef & { sourceUrl: string }, fetchImpl: FetchUrl, initialVersion?: unknown): Promise<PoeNinjaImportResult> {
  let version = validVersion(initialVersion) ?? '0'
  try {
    version = await requestCharacterVersion(ref, fetchImpl)
  } catch (error: unknown) {
    if (error instanceof PoeNinjaImportError && error.statusCode === 404) throw error
  }
  const apiUrl = POE_NINJA_API_ORIGIN + '/api/protected/characters/poe2/profile/characters/' + encodeURIComponent(ref.account) + '/' + encodeURIComponent(ref.league) + '/' + encodeURIComponent(ref.character) + '/pob-export/' + encodeURIComponent(version)
  const response = await fetchWithTimeout(fetchImpl, apiUrl, 'application/json')
  let payload: {
    ok?: unknown
    data?: { export?: unknown }
    type?: unknown
    charModel?: { name?: unknown; pathOfBuildingExport?: unknown }
  }
  try {
    let text = ''
    for await (const chunk of readText(response, MAX_RESPONSE_BYTES)) text += chunk
    payload = JSON.parse(text)
    if (!payload || payload.ok === false) throw new PoeNinjaImportError('poe.ninja could not load this character')
  } catch (error) {
    if (error instanceof PoeNinjaImportError) throw error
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
  fetchImpl: FetchUrl = fetch,
  readCharacterPage?: (sourceUrl: string) => Promise<string>,
  readOpenCharacterPage?: (sourceUrl: string) => Promise<string>,
): Promise<PoeNinjaImportResult> {
  const ref = parsePoeNinjaCharacterUrl(value)
  const openPageCode = (await readOpenCharacterPage?.(ref.sourceUrl))?.trim()
  if (openPageCode && isPoeBuildCode(openPageCode)) {
    return { code: openPageCode, sourceUrl: ref.sourceUrl, suggestedName: ref.character }
  }
  try {
    return await requestCharacterModel(ref, fetchImpl)
  } catch (error: unknown) {
    if (!readCharacterPage) throw error
    const code = (await readCharacterPage(ref.sourceUrl)).trim()
    if (!isPoeBuildCode(code)) {
      throw new PoeNinjaImportError('The poe.ninja character page has no usable Path of Building code')
    }
    return { code, sourceUrl: ref.sourceUrl, suggestedName: ref.character }
  }
}
