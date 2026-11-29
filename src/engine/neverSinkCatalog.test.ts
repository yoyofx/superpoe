import { describe, expect, it, vi } from 'vitest'
import {
  downloadNeverSinkFilter,
  fallbackNeverSinkCatalog,
  loadNeverSinkCatalog,
  looksLikeNeverSinkFilter,
  neverSinkDownloadCandidates,
  normalizeNeverSinkAssetUrl,
  normalizeNeverSinkCatalog,
  parseNeverSinkGithubContents,
  parseNeverSinkJsdelivrFlat,
  type NeverSinkCatalog,
  type NeverSinkFetch,
  type NeverSinkFetchResponse,
} from './neverSinkCatalog.js'

function jsonResponse(value: unknown): NeverSinkFetchResponse {
  return {
    ok: true,
    status: 200,
    json: async () => value,
    arrayBuffer: async () => new ArrayBuffer(0),
  }
}

function bytesResponse(value: string): NeverSinkFetchResponse {
  const bytes = new TextEncoder().encode(value)
  return {
    ok: true,
    status: 200,
    json: async () => undefined,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  }
}

const githubEntry = {
  type: 'file',
  name: "NeverSink's filter 2 - 2-SEMI-STRICT.filter",
  path: "NeverSink's filter 2 - 2-SEMI-STRICT.filter",
  size: 253_000,
}

describe('NeverSink catalog', () => {
  it('parses only root .filter files from the GitHub contents API', () => {
    const assets = parseNeverSinkGithubContents([
      githubEntry,
      { ...githubEntry, name: "NeverSink's filter 2 - 1-REGULAR.filter", path: "NeverSink's filter 2 - 1-REGULAR.filter", size: 240_000 },
      { type: 'file', name: 'nested.filter', path: 'styles/nested.filter', size: 10 },
      { type: 'dir', name: 'styles', path: 'styles' },
      { type: 'file', name: 'README.md', path: 'README.md', size: 10 },
    ])

    expect(assets.map((asset) => asset.name)).toEqual([
      "NeverSink's filter 2 - 1-REGULAR.filter",
      "NeverSink's filter 2 - 2-SEMI-STRICT.filter",
    ])
    expect(assets[0].url).toContain("NeverSink%27s%20filter%202%20-%201-REGULAR.filter")
  })

  it('parses only root .filter files from the jsDelivr flat listing', () => {
    const assets = parseNeverSinkJsdelivrFlat({
      files: [
        { name: "/NeverSink's filter 2 - 3-STRICT.filter", size: 250_000 },
        { name: '/styles/example.filter', size: 100 },
        { name: '/README.md', size: 100 },
      ],
    })

    expect(assets).toHaveLength(1)
    expect(assets[0]).toMatchObject({
      name: "NeverSink's filter 2 - 3-STRICT.filter",
      size: 250_000,
    })
    expect(assets[0].url).toContain('cdn.jsdelivr.net')
  })

  it('returns the GitHub catalog with a release tag when online', async () => {
    const fetchImpl: NeverSinkFetch = vi.fn(async (url) => {
      if (url.includes('releases/latest')) return jsonResponse({ tag_name: '0.10.4a' })
      if (url.includes('/contents')) return jsonResponse([githubEntry])
      return jsonResponse({ files: [] })
    })

    const catalog = await loadNeverSinkCatalog({ fetchImpl, timeoutMs: 500 })

    expect(catalog).toMatchObject({
      tag: '0.10.4a',
      source: 'github',
      stale: false,
    })
    expect(catalog.checkedAt).toBeTruthy()
    expect(catalog.assets).toHaveLength(1)
  })

  it('falls back to the last successful cached catalog', async () => {
    const cached: NeverSinkCatalog = {
      tag: '0.10.3',
      checkedAt: '2026-11-01T00:00:00.000Z',
      source: 'github',
      assets: [{
        name: "NeverSink's filter 2 - 2-SEMI-STRICT.filter",
        size: 250_000,
        url: "https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/NeverSink's%20filter%202%20-%202-SEMI-STRICT.filter",
      }],
    }
    const fetchImpl: NeverSinkFetch = vi.fn(async () => {
      throw new Error('net::ERR_CONNECTION_RESET')
    })

    const catalog = await loadNeverSinkCatalog({ fetchImpl, cached, timeoutMs: 500 })

    expect(catalog.source).toBe('cache')
    expect(catalog.stale).toBe(true)
    expect(catalog.tag).toBe('0.10.3')
    expect(catalog.assets).toHaveLength(1)
  })

  it('provides all seven tiers when every online source fails', async () => {
    const fetchImpl: NeverSinkFetch = vi.fn(async () => {
      throw new Error('net::ERR_CONNECTION_RESET')
    })
    const diagnostic = vi.fn()

    const catalog = await loadNeverSinkCatalog({ fetchImpl, timeoutMs: 500, onDiagnostic: diagnostic })

    expect(catalog.source).toBe('fallback')
    expect(catalog.stale).toBe(true)
    expect(catalog.assets.map((asset) => asset.name)).toEqual(fallbackNeverSinkCatalog().assets.map((asset) => asset.name))
    expect(catalog.assets).toHaveLength(7)
    expect(diagnostic).toHaveBeenCalledWith(expect.stringContaining('ERR_CONNECTION_RESET'))
  })

  it('returns the built-in catalog before a hung request blocks the UI', async () => {
    const fetchImpl: NeverSinkFetch = vi.fn(() => new Promise<NeverSinkFetchResponse>(() => {}))

    const catalog = await loadNeverSinkCatalog({ fetchImpl, timeoutMs: 10 })

    expect(catalog.source).toBe('fallback')
    expect(catalog.assets).toHaveLength(7)
  })

  it('validates and normalizes persisted asset URLs', () => {
    expect(normalizeNeverSinkAssetUrl("https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/NeverSink's%20filter%202%20-%202-SEMI-STRICT.filter"))
      .toContain('raw.githubusercontent.com')
    expect(normalizeNeverSinkAssetUrl('https://cdn.jsdelivr.net/gh/NeverSinkDev/NeverSink-Filter-for-PoE2@main/test.filter'))
      .toContain('cdn.jsdelivr.net')
    expect(normalizeNeverSinkAssetUrl('http://raw.githubusercontent.com/owner/repo/main/test.filter')).toBeUndefined()
    expect(normalizeNeverSinkAssetUrl('https://example.com/test.filter')).toBeUndefined()
    expect(normalizeNeverSinkAssetUrl('https://raw.githubusercontent.com/owner/repo/main/test.txt')).toBeUndefined()
  })

  it('normalizes cached data and drops unsafe or duplicate entries', () => {
    const catalog = normalizeNeverSinkCatalog({
      tag: '0.10.4a',
      checkedAt: '2026-11-28T00:00:00.000Z',
      source: 'github',
      assets: [
        {
          name: 'A.filter',
          size: 10,
          url: 'https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/A.filter',
        },
        {
          name: 'a.filter',
          size: 11,
          url: 'https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/a.filter',
        },
        { name: 'bad.filter', size: 12, url: 'https://example.com/bad.filter' },
      ],
    })

    expect(catalog?.tag).toBe('0.10.4a')
    expect(catalog?.assets).toHaveLength(1)
    expect(catalog?.assets[0].name).toBe('A.filter')
  })

  it('generates direct, jsDelivr and proxy candidates for a raw URL', () => {
    const candidates = neverSinkDownloadCandidates("https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/NeverSink's%20filter%202%20-%202-SEMI-STRICT.filter")

    expect(candidates[0]).toContain('raw.githubusercontent.com')
    expect(candidates.some((url) => url.includes('cdn.jsdelivr.net'))).toBe(true)
    expect(candidates.some((url) => url.includes('gh-proxy.com'))).toBe(true)
    expect(new Set(candidates).size).toBe(candidates.length)
  })

  it('rejects HTML error pages returned by a proxy', () => {
    expect(looksLikeNeverSinkFilter(new TextEncoder().encode('<!doctype html><html><body>proxy error</body></html>'))).toBe(false)
    expect(looksLikeNeverSinkFilter(new TextEncoder().encode('# NeverSink\nShow\n    Class "Currency"\n    SetFontSize 40\n'))).toBe(true)
  })

  it('downloads from the next mirror when the first mirror returns an HTML page', async () => {
    const fetchImpl: NeverSinkFetch = vi.fn(async (url) => {
      if (url.includes('cdn.jsdelivr.net')) return bytesResponse('# NeverSink\nShow\n    SetFontSize 40\n')
      if (url.includes('raw.githubusercontent.com')) return bytesResponse('<!doctype html><html>blocked</html>')
      throw new Error('proxy unavailable')
    })

    const downloaded = await downloadNeverSinkFilter(
      fetchImpl,
      "https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/NeverSink's%20filter%202%20-%202-SEMI-STRICT.filter",
    )

    expect(downloaded.sourceUrl).toContain('cdn.jsdelivr.net')
    expect(new TextDecoder().decode(downloaded.bytes)).toContain('Show')
  })

  it('reports a useful error when all download mirrors fail', async () => {
    const fetchImpl: NeverSinkFetch = vi.fn(async () => {
      throw new Error('net::ERR_CONNECTION_RESET')
    })

    await expect(downloadNeverSinkFilter(
      fetchImpl,
      "https://raw.githubusercontent.com/NeverSinkDev/NeverSink-Filter-for-PoE2/main/NeverSink's%20filter%202%20-%202-SEMI-STRICT.filter",
      100,
    )).rejects.toThrow('GitHub 直连、jsDelivr 与代理均不可用')
  })
})
