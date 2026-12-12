// Offline fixtures for the exact WebKit capture and shared Search → Fetch scripts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8').trim()
const capture = source('market_search_capture.js')
const replay = source('market_search_replay.js')
const requester = source('market_request.js')
const searchPath = '/api/trade2/search/poe2/Fixture'
const pagePath = '/trade2/search/poe2/Fixture/result-id'

function response(url, body, { status = 200, redirected = false } = {}) {
  const res = new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
  Object.defineProperties(res, { url: { value: url }, redirected: { value: redirected } })
  return res
}

for (const host of ['poe.game.qq.com', 'www.pathofexile.com']) {
  const origin = 'https://' + host
  const location = new URL(pagePath, origin)
  const body = JSON.stringify({ query: { name: host } })
  class Xhr extends EventTarget {
    open(_method, path) { this.responseURL = new URL(path, origin).href }
    send() {
      this.status = 200
      this.responseText = JSON.stringify({ id: 'xhr-id', result: [] })
      this.dispatchEvent(new Event('loadend'))
    }
    getResponseHeader() { return 'application/json' }
  }
  const window = {
    fetch(input) {
      const url = new URL(input instanceof Request ? input.url : input, origin)
      const id = url.searchParams.get('id') || 'result-id'
      return Promise.resolve(response(url.href, { id, result: url.searchParams.has('oversize') ? ['x'.repeat(260_000)] : [] }, {
        redirected: url.searchParams.has('redirected'), status: url.searchParams.has('failed') ? 429 : 200,
      }))
    },
  }
  const globals = { window, location, XMLHttpRequest: Xhr, Request, TextEncoder, TextDecoder, URL }
  runInNewContext(capture + '(' + JSON.stringify(origin) + ')', globals)
  const original = await window.fetch(searchPath, { method: 'POST', body })
  assert.equal((await original.json()).id, 'result-id', 'observer leaves the original response usable')
  await window.fetch(new Request(origin + searchPath + '?id=request-id', { method: 'POST', body }))
  await window.fetch(searchPath + '?id=redirected&redirected', { method: 'POST', body })
  await window.fetch(searchPath + '?id=limited&failed', { method: 'POST', body })
  await window.fetch(searchPath + '?id=oversize&oversize', { method: 'POST', body })
  await window.fetch(searchPath + '?id=get')
  await window.fetch('https://example.test' + searchPath + '?id=foreign', { method: 'POST', body })
  await window.fetch('/login?id=login', { method: 'POST', body })
  const xhr = new Xhr()
  xhr.open('POST', searchPath)
  xhr.send(body)
  await new Promise(resolve => setImmediate(resolve))
  const snapshots = JSON.parse(window.__superpoeSearchCandidates())
  assert.deepEqual(snapshots.map(item => item.id).sort(), ['request-id', 'result-id', 'xhr-id'])
  for (const item of snapshots) assert.deepEqual(item, { path: searchPath, body, id: item.id })
  const loginWindow = {}
  runInNewContext(capture + '(' + JSON.stringify(origin) + ')', { window: loginWindow, location: new URL('/login', origin) })
  assert.equal(loginWindow.__superpoeSearchCandidates, undefined)

  let requests = []
  let failure = null
  const fetch = async (url, init) => {
    assert.equal(url.origin, origin)
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'error')
    requests.push([init.method, url.pathname])
    if (init.method === 'POST') {
      assert.equal(init.body, body)
      return response(url.href, { id: 'new-id', result: failure === 'empty' ? [] : ['listing-id'] }, { status: failure === 'search' ? 403 : 200 })
    }
    assert.equal(url.searchParams.get('query'), 'new-id')
    return response(url.href, { result: [{ id: failure === 'fetch' ? 'wrong-id' : 'listing-id', item: {}, listing: {} }] })
  }
  const input = { origin, pagePath, searchPath, fetchPrefix: '/api/trade2/fetch/', body: JSON.parse(body) }
  async function restore() {
    const expression = replay + '(' + JSON.stringify(input) + ', ' + requester + '(' + JSON.stringify(origin) + '))'
    const result = await runInNewContext(expression, { fetch, location, URL, URLSearchParams, AbortSignal, TextDecoder })
    return JSON.parse(JSON.stringify(result))
  }
  assert.deepEqual(await restore(), { state: 'restored', id: 'new-id' })
  assert.deepEqual(requests, [['POST', searchPath], ['GET', '/api/trade2/fetch/listing-id']])
  requests = []
  failure = 'empty'
  assert.deepEqual(await restore(), { state: 'restored-empty', id: 'new-id' })
  assert.equal(requests.length, 1)
  failure = 'fetch'
  assert.deepEqual(await restore(), { state: 'restore-fetch-failed' })
  failure = 'search'
  assert.deepEqual(await restore(), { state: 'restore-search-failed' })
  requests = []
  location.pathname = '/login'
  assert.deepEqual(await restore(), { state: 'restore-page' })
  assert.deepEqual(requests, [])
  console.log('PASS offline WebKit capture and Search → Fetch fixtures:', host)
}
