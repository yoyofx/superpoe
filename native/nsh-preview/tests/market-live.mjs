// Drive the exact isolated Live script using an offline clock, HTTP fixtures and sockets.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8').trim()
const settle = () => new Promise(resolve => setImmediate(resolve))
for (const [realm, host, other] of [
  ['cn', 'poe.game.qq.com', 'www.pathofexile.com'],
  ['global', 'www.pathofexile.com', 'poe.game.qq.com'],
]) {
  const origin = 'https://' + host
  const input = { origin, pagePath: '/trade2', generation: 1, league: 'Fixture',
    body: { query: { name: realm } }, searchPath: '/api/trade2/search/poe2/Fixture',
    livePrefix: '/api/trade2/live/poe2/Fixture/', fetchPrefix: '/api/trade2/fetch/' }
  const expression = source('market_live.js') + '(' + JSON.stringify(input) + ', ' + source('market_request.js') + ')'
  let now = 10
  const requests = []
  const sockets = []
  let holdSearch = false
  let pendingSearch
  let failInterruptedFetch
  const location = new URL(input.pagePath, 'https://' + other)
  const window = new EventTarget()
  class Socket extends EventTarget {
    static CLOSING = 2
    readyState = 1
    constructor(url) {
      super()
      assert.equal(url.href, 'wss://' + host + input.livePrefix + 'verified-query')
      sockets.push(this)
    }
    message(payload) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(payload) })) }
    close(code) {
      this.readyState = 3
      this.dispatchEvent(Object.assign(new Event('close'), { code }))
    }
  }
  const listing = (id, league) => ({ id, item: { league, baseType: 'Gold Ring' }, listing: { price: { amount: 2, currency: 'exalted' } } })
  const fetch = async (url, init) => {
    assert.equal(url.origin, origin)
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'manual')
    requests.push(url.pathname)
    let payload
    if (init.method === 'POST') {
      assert.equal(url.pathname, input.searchPath)
      assert.deepEqual(JSON.parse(init.body), input.body)
      if (holdSearch) {
        pendingSearch = init.signal
        await new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
      }
      payload = { id: 'verified-query', result: [] }
    } else {
      assert.equal(url.searchParams.get('query'), 'verified-query')
      assert.ok(url.pathname.startsWith(input.fetchPrefix))
      const ids = url.pathname.slice(input.fetchPrefix.length)
      if (ids === 'interrupted-listing') {
        return new Promise((_, reject) => { failInterruptedFetch = reject })
      }
      if (ids === 'interrupted-listing,recovered-listing') {
        payload = { result: [listing('interrupted-listing', 'Fixture'), listing('recovered-listing', 'Fixture')] }
      } else {
        assert.equal(url.pathname, input.fetchPrefix + 'listing-1,other-league')
        payload = { result: [listing('listing-1', 'Fixture'), listing('other-league', 'Wrong'), listing('unrequested', 'Fixture')] }
      }
    }
    return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } })
  }
  const math = Object.create(Math)
  math.random = () => 0
  const globals = { location, fetch, URL, URLSearchParams, AbortController, AbortSignal, TextDecoder, WebSocket: Socket,
    performance: { now: () => now }, Math: math,
    addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window) }
  const start = () => runInNewContext(expression, globals)
  const snapshot = () => JSON.parse(JSON.stringify(globals.superpoeLiveSession.snapshot()))
  assert.equal(start(), false)
  assert.equal(requests.length, 0)
  assert.equal(sockets.length, 0)
  location.hostname = host
  assert.equal(start(), true)
  await settle()
  assert.equal(sockets.length, 1)
  assert.equal(snapshot().diagnostics.transport, 'connecting')
  assert.equal(snapshot().diagnostics.authentication, 'pending')
  sockets[0].dispatchEvent(new Event('open'))
  assert.equal(snapshot().diagnostics.transport, 'open')
  sockets[0].message({ new: ['pre-auth'] })
  now += 500
  assert.equal(snapshot().phase, 'connecting')
  assert.equal(requests.length, 1)
  sockets[0].message({ auth: true, new: ['listing-1', 'other-league', 'listing-1'] })
  now += 250
  snapshot()
  await settle()
  assert.deepEqual(snapshot().rows, [{ id: 'listing-1', name: 'Gold Ring', amount: 2, currency: 'exalted' }])
  sockets[0].message({ privateToken: 'secret-do-not-record' })
  const diagnostics = snapshot().diagnostics
  assert.equal(diagnostics.authentication, 'authenticated')
  assert.equal(diagnostics.frameCount, 3)
  assert.ok(Number.isSafeInteger(diagnostics.lastFrameAt))
  assert.ok(diagnostics.events.some(event => event.code === 'fetch-complete'))
  assert.ok(!JSON.stringify(diagnostics).includes('secret-do-not-record'))
  for (let index = 0; index < 35; index++) sockets[0].dispatchEvent(new Event('open'))
  assert.equal(snapshot().diagnostics.events.length, 30)
  sockets[0].close(1006)
  assert.equal(snapshot().phase, 'reconnecting')
  assert.equal(snapshot().diagnostics.transport, 'closed')
  assert.equal(snapshot().diagnostics.authentication, 'unknown')
  now += 999
  snapshot()
  assert.equal(sockets.length, 1)
  now += 1
  snapshot()
  assert.equal(sockets.length, 2)
  assert.equal(requests.filter(path => path === input.searchPath).length, 1)
  sockets[1].message({ auth: true, new: ['late-listing'] })
  sockets[1].close(1006)
  assert.equal(snapshot().phase, 'reconnecting')
  globals.superpoeLiveSession.stop()
  now += 120_000
  assert.equal(snapshot().phase, 'paused')
  assert.equal(sockets.length, 2)
  assert.equal(requests.length, 2)
  holdSearch = true
  assert.equal(start(), true)
  assert.equal(pendingSearch.aborted, false)
  globals.superpoeLiveSession.stop()
  assert.equal(pendingSearch.aborted, true)
  await settle()
  now += 120_000
  assert.equal(snapshot().phase, 'paused')
  assert.equal(sockets.length, 2)
  assert.equal(requests.length, 3)
  holdSearch = false
  assert.equal(start(), true)
  await settle()
  assert.equal(sockets.length, 3)
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(sockets[2].readyState, 3)
  assert.equal(snapshot().phase, 'paused')
  console.log('PASS offline Live: foreign realm, Search → Live → Fetch, reconnect, stop and page hide:', realm)

  assert.equal(start(), true)
  await settle()
  const original = sockets.at(-1)
  original.message({ auth: true, new: ['interrupted-listing'] })
  now += 250
  snapshot()
  assert.equal(typeof failInterruptedFetch, 'function')
  original.close(1006)
  assert.equal(snapshot().phase, 'reconnecting')
  now += 1000
  snapshot()
  const replacement = sockets.at(-1)
  assert.notEqual(replacement, original)
  replacement.message({ auth: true, new: ['interrupted-listing', 'recovered-listing'] })
  failInterruptedFetch(new TypeError('Fixture transport was interrupted'))
  await settle()
  assert.equal(snapshot().phase, 'connected')
  now += 1000
  snapshot()
  await settle()
  assert.deepEqual(snapshot().rows.map(row => row.id), ['recovered-listing', 'interrupted-listing'])
  assert.equal(sockets.at(-1), replacement)
  globals.superpoeLiveSession.stop()
  console.log('PASS offline Live: late failure from the old connection keeps the reauthenticated socket and verifies re-delivered listings:', realm)

  assert.equal(start(), true)
  await settle()
  sockets.at(-1).message({ auth: false })
  assert.equal(snapshot().phase, 'auth-required')
  assert.equal(snapshot().diagnostics.authentication, 'rejected')
  assert.equal(snapshot().diagnostics.transport, 'closed')
  assert.ok(snapshot().diagnostics.events.some(event => event.code === 'auth-rejected'))
  console.log('PASS offline Live: bounded connection diagnostics omit message contents:', realm)
}
