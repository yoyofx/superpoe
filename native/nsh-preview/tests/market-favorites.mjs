// Offline fixtures for the shared listing adapter, including the Mac isolated-world invocation.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8').trim()
const favorites = source('market_favorites.js')
const snapshot = source('market_listing_snapshot.js')
const references = source('market_listing_refs.js')
const requester = source('market_request.js')
const itemIdentity = source('market_item_identity.js')
const card = dataset => ({ dataset, getClientRects: () => [1] })

const { matches } = runInNewContext(itemIdentity + '()')
const unique = { name: 'The Everlasting Gaze', base: 'Azure Amulet', rarity: 'unique' }
const foil = { ...unique, rarity: 'uniquefoil' }
const amulet = { name: unique.name, baseType: unique.base, frameTypeId: 'Unique' }
for (const [fields, expected] of [
  [{}, 'unique'], [{ foilVariation: 0 }, 'uniquefoil'], [{ isRelic: true }, 'uniquefoil'],
  [{ frameType: 9 }, 'uniquefoil'], [{ frameType: 10 }, 'uniquefoil'],
  [{ foilVariation: '0' }, null], [{ foilVariation: -1 }, null], [{ isRelic: 'true' }, null],
  [{ frameType: 2, foilVariation: 1 }, null], [{ frameTypeId: 'Rare', isRelic: true }, null], [{ identified: false }, null],
]) {
  assert.equal(matches({ ...amulet, ...fields }, unique), expected === 'unique')
  assert.equal(matches({ ...amulet, ...fields }, foil), expected === 'uniquefoil')
}
console.log('PASS offline unique identity: zero-valued foil, relic, legacy frames and contradictory metadata')

for (const [realm, foreign, host] of [['cn', 'global', 'poe.game.qq.com'], ['global', 'cn', 'www.pathofexile.com']]) {
  const input = { realm, origin: 'https://' + host, pagePath: '/trade2/search/poe2/Fixture/query-id', queryId: 'query-id' }
  const cards = [card({ listingId: 'listing-id', realm, queryId: 'query-id' }),
    card({ listingId: 'foreign-id', realm: foreign }), card({ listingId: 'wrong-query-id', queryId: 'other-query' })]
  const location = new URL(input.pagePath, input.origin)
  let calls = 0
  const item = { league: 'Fixture', name: 'Offline Ring', baseType: 'Gold Ring', frameType: 2 }
  const result = { id: 'listing-id', item, listing: { price: { amount: 2, currency: 'divine' } } }
  let entries = [result]
  const fetch = async (url, init) => {
    ++calls
    assert.equal(url.origin, input.origin)
    assert.equal(url.pathname, '/api/trade2/fetch/listing-id')
    assert.equal(url.searchParams.get('query'), input.queryId)
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'error')
    return new Response(JSON.stringify({ result: entries }), { headers: { 'content-type': 'application/json' } })
  }
  const document = { querySelectorAll: () => cards }
  async function evaluate(args) {
    const expression = favorites + '(' + JSON.stringify(args) + ', ' + requester + '(' + JSON.stringify(input.origin) + '), ' + references + '(), ' + snapshot + ', ' + itemIdentity + '())'
    return JSON.parse(JSON.stringify(await runInNewContext(expression, { location, document, fetch, URL, URLSearchParams, AbortSignal, TextDecoder })))
  }
  assert.deepEqual(await evaluate(input), [{ position: 1, realm, queryId: 'query-id', listingId: 'listing-id' }])
  assert.equal(calls, 0)
  const favorite = { ...input, listingId: 'listing-id', fetchPrefix: '/api/trade2/fetch/' }
  assert.equal((await evaluate(favorite)).id, 'listing-id')
  entries = [{ ...result, id: 'different-id' }]
  assert.equal(await evaluate(favorite), null)
  entries = [result, result]
  assert.equal(await evaluate(favorite), null)
  assert.equal(calls, 3)
  assert.equal(await evaluate({ ...favorite, origin: 'https://example.test' }), null)
  assert.equal(calls, 3)
  console.log('PASS offline favorite: same-realm Fetch, foreign cards/origin and mismatched listing ID rejected:', realm)
}
