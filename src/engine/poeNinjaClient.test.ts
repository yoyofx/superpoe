import { describe, expect, it, vi } from 'vitest'
import { parsePoeNinjaCharacterUrl, requestPoeNinjaBuild } from '../../electron/poeNinjaClient'

const characterUrl = 'https://poe.ninja/poe2/profile/deep_darkfantasy-5016/runesofaldur/character/%E7%8C%8E%E9%AD%94%E4%BA%BA%E4%BA%8C%E9%98%B6%E6%AE%B5'

describe('poe.ninja build import', () => {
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

  it('extracts the official Path of Building export from the character model', async () => {
    const fetchImpl = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input)
      expect(url).toContain('/poe2/api/profile/characters/deep_darkfantasy-5016/runesofaldur/')
      expect(url).toContain('/model/0')
      return new Response(JSON.stringify({ type: 'found', charModel: { name: '猎魔人二阶段', pathOfBuildingExport: 'eNrt_test-code' } }), { status: 200 })
    })

    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl as unknown as typeof fetch)).resolves.toMatchObject({
      code: 'eNrt_test-code',
      suggestedName: '猎魔人二阶段',
      sourceUrl: characterUrl,
    })
    expect(fetchImpl).toHaveBeenCalledOnce()
  })

  it('uses the export from the open character page before making network requests', async () => {
    const url = `${characterUrl}?timemachine=hour-6#equipment`
    const fetchImpl = vi.fn()
    const readCharacterPage = vi.fn()
    const readOpenCharacterPage = vi.fn(async () => ' eNrt_open-export ')

    await expect(requestPoeNinjaBuild(url, fetchImpl, readCharacterPage, readOpenCharacterPage)).resolves.toEqual({
      code: 'eNrt_open-export',
      suggestedName: '猎魔人二阶段',
      sourceUrl: url,
    })
    expect(readOpenCharacterPage).toHaveBeenCalledExactlyOnceWith(url)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(readCharacterPage).not.toHaveBeenCalled()
  })

  it('reads the same character page when the legacy model endpoint is gone', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }))
    const readCharacterPage = vi.fn(async () => ' eNrt_page-export ')

    await expect(requestPoeNinjaBuild(characterUrl, fetchImpl, readCharacterPage)).resolves.toEqual({
      code: 'eNrt_page-export',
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
