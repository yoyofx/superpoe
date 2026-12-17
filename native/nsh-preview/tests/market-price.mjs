// Run the Rust-generated native quote expression against offline official API fixtures.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const [realm, league, statId] = process.argv.slice(2)
const expression = readFileSync(0, 'utf8')
const host = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
const base = realm === 'cn' ? '紫晶戒指' : 'Amethyst Ring'
const origin = 'https://' + host
const listingId = realm + '-listing'
const amount = realm === 'cn' ? 7 : 11
const location = new URL('/trade2', origin)
let requests = []
let wrongListing = false
let listingScope = {}
let itemFields = {}
let hideoutToken = 'private-hideout-token'
let statAvailability = 'present'
const fetch = async (url, init) => {
  assert.equal(url.origin, origin)
  assert.equal(init.credentials, 'same-origin')
  assert.equal(init.redirect, 'error')
  requests.push([init.method, url.pathname])
  let payload
  if (url.pathname.endsWith('/data/leagues')) payload = { result: [{ id: league }] }
  else if (url.pathname.endsWith('/data/items')) payload = { result: [{ id: 'accessory', entries: [{ type: base }] }] }
  else if (url.pathname.endsWith('/data/stats')) {
    assert.ok(statId, 'base-only search must not request Stats')
    const entry = statAvailability === 'other-realm' ? { id: 'explicit.stat_999' }
      : statAvailability === 'option' ? { id: statId, option: { options: [{ id: 1 }] } } : { id: statId }
    payload = { result: [{ id: 'explicit', entries: [entry] }] }
  } else if (init.method === 'POST') {
    assert.equal(decodeURIComponent(url.pathname.split('/').at(-1)), league)
    const body = JSON.parse(init.body)
    assert.equal(body.query.type, base)
    assert.equal(body.query.filters.type_filters.filters.rarity.option, 'rare')
    assert.deepEqual(body.query.stats, statId ? [{ type: "and", filters: [{ id: statId, value: { min: 20 } }] }] : [])
    payload = { id: 'quote-query', total: 1, result: [listingId] }
  } else {
    assert.equal(url.pathname, '/api/trade2/fetch/' + listingId)
    assert.equal(url.searchParams.get('query'), 'quote-query')
    payload = { result: [{ id: wrongListing ? 'foreign-listing' : listingId, ...listingScope,
      item: { baseType: base, frameType: 2, league, ...itemFields },
      listing: { price: { amount, currency: 'exalted' }, account: { name: 'FixtureSeller#1234', online: { status: 'afk' }, token: 'private-account-token' }, whisper: 'private-whisper', hideout_token: hideoutToken } }] }
  }
  return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } })
}

async function evaluate() {
  return JSON.parse(JSON.stringify(await runInNewContext(expression, { location, fetch, URL, URLSearchParams, AbortSignal, TextDecoder })))
}
const quote = await evaluate()
assert.deepEqual(quote, { state: 'price-ready', queryId: 'quote-query', result: { total: 1, listings: [{ id: listingId, amount, currency: 'exalted', hideoutAvailable: true,
  detail: { name: '', rarity: 'rare', seller: 'FixtureSeller#1234', online: true, sellerStatus: 'afk', properties: [], requirements: [], modifiers: [] } }] } })
assert.doesNotMatch(JSON.stringify(quote), /private-account-token|private-whisper|private-hideout-token/)
assert.deepEqual(requests, [['GET', '/api/trade2/data/leagues'], ['GET', '/api/trade2/data/items'],
  ...(statId ? [['GET', '/api/trade2/data/stats']] : []),
  ['POST', '/api/trade2/search/poe2/' + encodeURIComponent(league)], ['GET', '/api/trade2/fetch/' + listingId]])
for (const token of [undefined, '', 'bad token', 'a'.repeat(8193)]) {
  hideoutToken = token
  assert.equal((await evaluate()).result.listings[0].hideoutAvailable, false)
}
hideoutToken = 'private-hideout-token'
wrongListing = true
assert.deepEqual(await evaluate(), { state: 'price-fetch-failed' })
wrongListing = false
listingScope = { realm: realm === 'cn' ? 'global' : 'cn' }
assert.deepEqual(await evaluate(), { state: 'price-fetch-failed' })
listingScope = {}
itemFields = { league: 'Another league', name: 'Wrong league detail' }
assert.deepEqual(await evaluate(), { state: 'price-fetch-failed' })
itemFields = { league: undefined, name: 'Unconfirmed detail' }
assert.deepEqual(await evaluate(), { state: 'price-ready', queryId: 'quote-query', result: { total: 1, listings: [{ id: listingId, amount, currency: 'exalted', hideoutAvailable: false }] } })
itemFields = { name: '<<item>> Fixture Loop', ilvl: 75, explicitMods: ['[Mana|魔力] +20'] }
const detailedQuote = await evaluate()
assert.deepEqual(detailedQuote, { state: 'price-ready', queryId: 'quote-query', result: { total: 1, listings: [{ id: listingId, amount, currency: 'exalted', hideoutAvailable: true,
  detail: { name: 'Fixture Loop', rarity: 'rare', itemLevel: 75, seller: 'FixtureSeller#1234', online: true, sellerStatus: 'afk', properties: [], requirements: [],
    modifiers: [{ kind: 'explicit', lines: [realm === 'cn' ? '魔力 +20' : 'Mana +20'] }] } }] } })
if (statId) {
  for (const availability of ['other-realm', 'option']) {
    requests = []
    statAvailability = availability
    assert.deepEqual(await evaluate(), { state: 'price-affixes-unavailable' })
    assert.deepEqual(requests, [['GET', '/api/trade2/data/leagues'], ['GET', '/api/trade2/data/items'], ['GET', '/api/trade2/data/stats']])
  }
}
requests = []
location.hostname = realm === 'cn' ? 'www.pathofexile.com' : 'poe.game.qq.com'
assert.deepEqual(await evaluate(), { state: 'price-page' })
assert.deepEqual(requests, [])
process.stdout.write(JSON.stringify(detailedQuote))
