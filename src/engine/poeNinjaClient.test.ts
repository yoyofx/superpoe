import { describe, expect, it, vi } from 'vitest'
import { deflateSync } from 'node:zlib'
import { isPoeBuildCode, parsePoeNinjaCharacterUrl, requestPoeNinjaBuild } from '../../electron/poeNinjaClient'

const characterUrl = 'https://poe.ninja/poe2/profile/deep_darkfantasy-5016/runesofaldur/character/%E7%8C%8E%E9%AD%94%E4%BA%BA%E4%BA%8C%E9%98%B6%E6%AE%B5'
const buildCode = deflateSync(Buffer.from('<PathOfBuilding2><Build/></PathOfBuilding2>')).toString('base64url')

describe('poe.ninja build import', () => {
  it('rejects short or non PoB clipboard text', () => {
    expect(isPoeBuildCode('some text')).toBe(false)
    expect(isPoeBuildCode(buildCode)).toBe(true)
  })

  it('rejects oversized inflation, truncated zlib and non-PoB roots', () => {
    const compressed = Buffer.from(buildCode, 'base64url')
    expect(isPoeBuildCode(compressed.subarray(0, -1).toString('base64url'))).toBe(false)
    expect(isPoeBuildCode(deflateSync('<html><PathOfBuilding2/></html>').toString('base64url'))).toBe(false)
    const xml = Buffer.alloc(30_000_001, ' ')
    xml.write('<PathOfBuilding2>')
    xml.write('</PathOfBuilding2>', xml.length - '</PathOfBuilding2>'.length)
    expect(isPoeBuildCode(deflateSync(xml, { level: 1 }).toString('base64url'))).toBe(false)
  })

  it('parses a PoE2 character link', () => {
    expect(parsePoeNinjaCharacterUrl(characterUrl)).toMatchObject({
      account: 'deep_darkfantasy-5016',
      league: 'runesofaldur',
      character: '猎魔人二阶段',
    })
  })

  it('parses the build character route and passive-tree suffix', () => {
    expect(parsePoeNinjaCharacterUrl('https://poe.ninja/poe2/builds/runesofaldur/character/deep_darkfantasy-5016/%E7%8C%8E%E9%AD%94%E4%BA%BA%E4%BA%8C%E9%98%B6%E6%AE%B5/passive-tree')).toMatchObject({
      account: 'deep_darkfantasy-5016',
      league: 'runesofaldur',
      character: '猎魔人二阶段',
    })
  })

  it('accepts the configured Ninja mirror character link', () => {
    expect(parsePoeNinjaCharacterUrl('https://ninja.710421059.xyz/poe2/profile/account/league/character/character')).toMatchObject({
      account: 'account',
      league: 'league',
      character: 'character',
    })
  })

  it('rejects non-character or non-poe.ninja links', () => {
    expect(() => parsePoeNinjaCharacterUrl('https://poe.ninja/poe2/builds')).toThrow('PoE2 character links')
    expect(() => parsePoeNinjaCharacterUrl('https://example.com/poe2/profile/a/b/character/c')).toThrow('HTTPS poe.ninja links')
    expect(() => parsePoeNinjaCharacterUrl('https://user:pass@poe.ninja/poe2/profile/a/b/character/c')).toThrow('HTTPS poe.ninja links')
    expect(() => parsePoeNinjaCharacterUrl('https://poe.ninja/poe2/profile/a/b/character/c%5Cd')).toThrow('Invalid poe.ninja character')
  })

  it('gets the current version from SSE before loading the official Path of Building export', async () => {
    const fetchImpl = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input)
      if (url.includes('/api/events?')) {
        expect(url).toContain('account=deep_darkfantasy-5016')
        expect(url).toContain('game=poe2')
        expect(url).toContain('league=runesofaldur')
        expect(url).toContain('view=character')
        return new Response('data: {"version":324381537}\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
      }
      expect(url).toContain('/api/protected/characters/poe2/profile/characters/deep_darkfantasy-5016/runesofaldur/')
      expect(url).toContain('/pob-export/324381537')
      return new Response(JSON.stringify({ ok: true, data: { export: buildCode } }), { status: 200 })
    })

    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl as unknown as typeof fetch)).resolves.toMatchObject({
      code: buildCode,
      suggestedName: '猎魔人二阶段',
      sourceUrl: characterUrl,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('stops a live split SSE response and keeps both requests on the public origin without credentials', async () => {
    const cancel = vi.fn()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        controller.enqueue(encoder.encode(': keepalive\r\ndata: null\r\ndata: {"version":".."}\r\ndata: {"ver'))
        controller.enqueue(encoder.encode('sion":"v_12"}\r\n\r\n'))
      },
      cancel,
    })
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(stream))
      .mockResolvedValueOnce(Response.json({ type: 'found', charModel: { name: 'Legacy', pathOfBuildingExport: buildCode } }))
    const url = 'https://ninja.710421059.xyz/poe2/profile/a%26b/league/character/c%23d?ignored=1'
    await expect(requestPoeNinjaBuild(url, fetchImpl)).resolves.toMatchObject({ code: buildCode, suggestedName: 'Legacy' })
    expect(cancel).toHaveBeenCalledOnce()
    const options = expect.objectContaining({ credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal) })
    expect(fetchImpl).toHaveBeenNthCalledWith(1, 'https://poe.ninja/api/events?account=a%26b&game=poe2&league=league&name=c%23d&view=character', options)
    expect(fetchImpl).toHaveBeenNthCalledWith(2, 'https://poe.ninja/api/protected/characters/poe2/profile/characters/a%26b/league/c%23d/pob-export/v_12', options)
  })

  it('bounds unterminated event data and rejects an oversized export before parsing', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('x'.repeat(65537) + '\ndata: {"version":9}\n'))
      .mockResolvedValueOnce(new Response(new Uint8Array(10_000_001)))
    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl)).rejects.toThrow('size limit')
    expect(fetchImpl.mock.calls[1][0]).toMatch(/\/pob-export\/0$/)
  })

  it('does not accept a code attached to a failed export', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('data: {"version":1}\n'))
      .mockResolvedValueOnce(Response.json({ ok: false, data: { export: buildCode } }))
    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl)).rejects.toThrow('could not load')
  })

  it('uses the export from the open character page before making network requests', async () => {
    const url = `${characterUrl}?timemachine=hour-6#equipment`
    const fetchImpl = vi.fn()
    const readCharacterPage = vi.fn()
    const readOpenCharacterPage = vi.fn(async () => ' ' + buildCode + ' ')

    await expect(requestPoeNinjaBuild(url, fetchImpl, readCharacterPage, readOpenCharacterPage)).resolves.toEqual({
      code: buildCode,
      suggestedName: '猎魔人二阶段',
      sourceUrl: url,
    })
    expect(readOpenCharacterPage).toHaveBeenCalledExactlyOnceWith(url)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(readCharacterPage).not.toHaveBeenCalled()
  })

  it('falls back to export version 0 when the character events request fails', async () => {
    const fetchImpl = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input)
      if (url.includes('/api/events?')) return new Response('temporary failure', { status: 500 })
      expect(url).toContain('/pob-export/0')
      return new Response(JSON.stringify({ ok: true, data: { export: buildCode } }), { status: 200 })
    })

    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl as unknown as typeof fetch)).resolves.toMatchObject({
      code: buildCode,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('does not fall back when poe.ninja reports that the character does not exist', async () => {
    const fetchImpl = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input)
      if (url.includes('/api/events?')) return new Response('data: {"type":"notfound"}\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
      throw new Error('export endpoint should not be requested')
    })

    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl as unknown as typeof fetch)).rejects.toThrow('could not find this character')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('reads the same character page when the events endpoint is unavailable', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }))
    const readCharacterPage = vi.fn(async () => ' ' + buildCode + ' ')

    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl, readCharacterPage)).resolves.toEqual({
      code: buildCode,
      suggestedName: '猎魔人二阶段',
      sourceUrl: characterUrl,
    })
    expect(readCharacterPage).toHaveBeenCalledExactlyOnceWith(characterUrl)
  })

  it('rejects an invalid link before loading a character page', async () => {
    const fetchImpl = vi.fn()
    const readCharacterPage = vi.fn()

    await expect(requestPoeNinjaBuild('https://example.com/poe2/builds', fetchImpl, readCharacterPage)).rejects.toThrow('HTTPS poe.ninja links')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(readCharacterPage).not.toHaveBeenCalled()
  })
})
