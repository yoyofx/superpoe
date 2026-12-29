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

  it('reads the same character page when the legacy model endpoint is gone', async () => {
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
