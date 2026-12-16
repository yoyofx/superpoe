export interface OfficialSearchCapture {
  leagueId: string
  searchCode: string
  body: string
}

// Runs in the official page's main world. Keep all dependencies inside this function.
export function captureOfficialSearch(selector: string): Promise<OfficialSearchCapture> {
  return new Promise((resolve, reject) => {
    const control = document.querySelector(selector)
    if (!(control instanceof HTMLElement)) {
      reject(new Error('The official search button is unavailable.'))
      return
    }
    const originalFetch = window.fetch
    const originalOpen = XMLHttpRequest.prototype.open
    const originalSend = XMLHttpRequest.prototype.send
    const requests = new WeakMap<XMLHttpRequest, string>()
    let claimed = false

    const restore = () => {
      if (window.fetch === fetchSearch) window.fetch = originalFetch
      if (XMLHttpRequest.prototype.open === openSearch) XMLHttpRequest.prototype.open = originalOpen
      if (XMLHttpRequest.prototype.send === sendSearch) XMLHttpRequest.prototype.send = originalSend
    }
    const timer = window.setTimeout(() => fail(new Error('The official search did not respond.')), 10_000)
    const fail = (error: unknown) => {
      window.clearTimeout(timer)
      restore()
      reject(error)
    }
    const searchLeague = (method: string, url: string | URL) => {
      const endpoint = new URL(url, location.href)
      if (method.toUpperCase() !== 'POST' || endpoint.origin !== location.origin) return undefined
      return /^\/api\/trade2\/search\/poe2\/([^/]+)\/?$/.exec(endpoint.pathname)?.[1]
    }
    const accept = (league: string, body: unknown, status: number, response: unknown) => {
      if (status < 200 || status >= 300) throw new Error(`Official search failed (HTTP ${status}).`)
      const id = (response as { id?: unknown } | null)?.id
      if (typeof id !== 'string' || typeof body !== 'string' || body.length > 500_000) {
        throw new Error('The official search did not return a valid query and code.')
      }
      window.clearTimeout(timer)
      resolve({ leagueId: decodeURIComponent(league), searchCode: id, body })
    }
    const claim = () => {
      claimed = true
      restore()
    }
    const fetchSearch: typeof fetch = function (input, init) {
      const request = input instanceof Request ? input : undefined
      const league = searchLeague(init?.method ?? request?.method ?? 'GET', request?.url ?? String(input))
      if (!league || claimed) return originalFetch.call(window, input, init)
      claim()
      const body = init?.body === undefined && request ? request.clone().text() : Promise.resolve(init?.body)
      const pending = originalFetch.call(window, input, init)
      // Clone as soon as fetch resolves, before the page can consume the response.
      const capturedResponse = pending.then(async (response) => ({
        status: response.status,
        payload: response.ok ? await response.clone().json() : null,
      }))
      void Promise.all([capturedResponse, body]).then(([response, query]) => {
        accept(league, query, response.status, response.payload)
      }).catch(fail)
      return pending
    }
    const openSearch = function (this: XMLHttpRequest, ...args: Parameters<typeof originalOpen>) {
      const league = searchLeague(args[0], args[1])
      if (league) requests.set(this, league)
      else requests.delete(this)
      Reflect.apply(originalOpen, this, args)
    } as typeof originalOpen
    const sendSearch: typeof originalSend = function (this: XMLHttpRequest, body) {
      const league = requests.get(this)
      if (league && !claimed) {
        claim()
        this.addEventListener('loadend', () => {
          try {
            const response = this.status >= 200 && this.status < 300
              ? this.responseType === 'json' ? this.response : JSON.parse(this.responseText)
              : null
            accept(league, body, this.status, response)
          } catch (error) {
            fail(error)
          }
        }, { once: true })
      }
      originalSend.call(this, body)
    }

    window.fetch = fetchSearch
    XMLHttpRequest.prototype.open = openSearch
    XMLHttpRequest.prototype.send = sendSearch
    try {
      if (control instanceof HTMLFormElement) control.requestSubmit()
      else control.click()
    } catch (error) {
      fail(error)
    }
  })
}
