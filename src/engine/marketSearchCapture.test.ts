import { afterEach, expect, it, vi } from 'vitest'
import { captureOfficialSearch } from '../../electron/marketSearchCapture'

afterEach(() => vi.unstubAllGlobals())

it('captures a fetch response even when the page reads it before the request body is captured', async () => {
  const origin = 'https://www.pathofexile.com'
  const body = JSON.stringify({ query: { status: { option: 'online' } } })
  const response = { id: 'search-code', result: [] }
  const requestBody = new TransformStream<Uint8Array>()
  const writer = requestBody.writable.getWriter()
  const requestInit = { method: 'POST', body: requestBody.readable, duplex: 'half' } as const
  const request = new Request(`${origin}/api/trade2/search/poe2/Standard`, requestInit)
  const pendingResponse = Promise.resolve(Response.json(response))
  const fetch = vi.fn(() => pendingResponse)
  const page = { fetch: fetch as typeof globalThis.fetch, setTimeout, clearTimeout }
  let pageJson: Promise<unknown> | undefined
  class SearchButton {
    click() {
      pageJson = page.fetch(request).then(result => result.json())
    }
  }
  class FakeXMLHttpRequest {
    open() {}
    send() {}
  }
  vi.stubGlobal('window', page)
  vi.stubGlobal('location', new URL(origin))
  vi.stubGlobal('HTMLElement', SearchButton)
  vi.stubGlobal('HTMLFormElement', class {})
  vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest)
  vi.stubGlobal('document', { querySelector: () => new SearchButton() })

  const capture = captureOfficialSearch('button')
  const capturedSearch = expect(capture).resolves.toEqual({ leagueId: 'Standard', searchCode: 'search-code', body })
  await expect(pageJson).resolves.toEqual(response)
  await writer.write(new TextEncoder().encode(body))
  await writer.close()
  await capturedSearch
  expect(fetch).toHaveBeenCalledOnce()
  expect(page.fetch).toBe(fetch)
})
