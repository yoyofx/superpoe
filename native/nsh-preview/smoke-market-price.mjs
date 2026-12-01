// Run the Rust-generated native quote expression against offline official API fixtures.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const [realm, league] = process.argv.slice(2)
const expression = readFileSync(0, 'utf8')
const host = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
const base = realm === 'cn' ? '紫晶戒指' : 'Amethyst Ring'
const origin = 'https://' + host
const listingId = realm + '-listing'
const amount = realm === 'cn' ? 7 : 11
const location = new URL('/trade2', origin)
let requests = []
let wrongListing = false
const fetch = async (url, init) => {
  assert.equal(url.origin, origin)
  assert.equal(init.credentials, 'same-origin')
  assert.equal(init.redirect, 'error')
  requests.push([init.method, url.pathname])
  let payload
  if (url.pathname.endsWith('/data/leagues')) payload = { result: [{ id: league }] }
  else if (url.pathname.endsWith('/data/items')) payload = { result: [{ id: 'accessory', entries: [{ type: base }] }] }
  else if (init.method === 'POST') {
    assert.equal(decodeURIComponent(url.pathname.split('/').at(-1)), league)
    const body = JSON.parse(init.body)
    assert.equal(body.query.type, base)
    assert.equal(body.query.filters.type_filters.filters.rarity.option, 'rare')
    assert.deepEqual(body.query.stats, [])
    payload = { id: 'quote-query', total: 1, result: [listingId] }
  } else {
    assert.equal(url.pathname, '/api/trade2/fetch/' + listingId)
    assert.equal(url.searchParams.get('query'), 'quote-query')
    payload = { result: [{ id: wrongListing ? 'foreign-listing' : listingId,
      item: { baseType: base, frameType: 2, league }, listing: { price: { amount, currency: 'exalted' } } }] }
  }
  return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } })
}

async function evaluate() {
  return JSON.parse(JSON.stringify(await runInNewContext(expression, { location, fetch, URL, URLSearchParams, AbortSignal, TextDecoder })))
}
const quote = await evaluate()
assert.deepEqual(quote, { state: 'price-ready', result: { total: 1, listings: [{ id: listingId, amount, currency: 'exalted' }] } })
assert.deepEqual(requests, [['GET', '/api/trade2/data/leagues'], ['GET', '/api/trade2/data/items'],
  ['POST', '/api/trade2/search/poe2/' + encodeURIComponent(league)], ['GET', '/api/trade2/fetch/' + listingId]])
wrongListing = true
assert.deepEqual(await evaluate(), { state: 'price-fetch-failed' })
requests = []
location.hostname = realm === 'cn' ? 'www.pathofexile.com' : 'poe.game.qq.com'
assert.deepEqual(await evaluate(), { state: 'price-page' })
assert.deepEqual(requests, [])
process.stdout.write(JSON.stringify(quote))
