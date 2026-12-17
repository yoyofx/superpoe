// Run the Rust-generated weighted search or page expression against the saved Windows Fetch responses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const [realm, step] = process.argv.slice(2)
const fixture = JSON.parse(readFileSync(new URL('../fixtures/find-better-details-replay.json', import.meta.url), 'utf8'))
const scoped = fixture.realms[realm]
assert.ok(scoped)
assert.ok(['first', 'second', 'stale', 'foreign'].includes(step))
const hosts = { cn: 'poe.game.qq.com', global: 'www.pathofexile.com' }
const origin = `https://${hosts[realm]}`
const other = realm === 'cn' ? 'global' : 'cn'
const ids = [...new Set(fixture.searchListingIds)]
const api = '/api/trade2'
const page = step === 'first' ? scoped.firstPage : scoped.secondPage
for (const row of page.result) {
  if (row.id === 'candidate-shared' || row.id === 'candidate-second') row.listing.hideout_token = 'private-hideout-token'
}
const fetchPage = {
  kind: step === 'first' ? 'fetch-page-one' : 'fetch-page-two',
  method: 'GET',
  path: `${api}/fetch/${(step === 'first' ? ids.slice(0, 10) : ids.slice(10)).join(',')}`,
  params: { query: page.queryId, realm: 'poe2' },
  reply: step === 'stale' ? { ...page, queryId: 'old-search-response' } : page,
}
const expected = step === 'foreign' ? [] : step === 'first' ? [
  { kind: 'leagues', method: 'GET', path: `${api}/data/leagues`, reply: { result: [{ id: scoped.league }] } },
  { kind: 'search', method: 'POST', path: `${api}/search/poe2/${encodeURIComponent(scoped.league)}`,
    reply: { id: page.queryId, result: fixture.searchListingIds, total: fixture.total } },
  fetchPage,
] : [fetchPage]
const requests = []
let fixtureError
const fetch = async (url, init) => {
  try {
    const request = expected[requests.length]
    assert.ok(request, 'unexpected marketplace request')
    assert.equal(url.origin, origin)
    assert.equal(url.pathname, request.path)
    assert.equal(init.method, request.method)
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'error')
    assert.deepEqual(Object.fromEntries(url.searchParams), request.params ?? {})
    if (request.kind === 'search') assert.equal(JSON.parse(init.body).engine, 'new')
    requests.push(request.kind)
    return new Response(JSON.stringify(request.reply), { headers: { 'content-type': 'application/json' } })
  } catch (error) {
    fixtureError = error
    throw error
  }
}
const expression = readFileSync(0, 'utf8')
const location = new URL('/trade2', step === 'foreign' ? `https://${hosts[other]}` : origin)
const value = await runInNewContext(expression, { location, fetch, URL, URLSearchParams, AbortSignal, TextDecoder, TextEncoder, structuredClone })
if (fixtureError) throw fixtureError
assert.deepEqual(requests, expected.map(request => request.kind))
assert.doesNotMatch(JSON.stringify(value), /private-hideout-token/)
process.stdout.write(JSON.stringify({ value, requests }))
