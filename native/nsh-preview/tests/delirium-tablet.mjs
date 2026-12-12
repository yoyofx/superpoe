// Drive the same affix review and quote script used by the native marketplace.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const fixtures = JSON.parse(readFileSync(new URL('../fixtures/price-delirium-tablet.json', import.meta.url), 'utf8'))
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../ui/priceAffixes.ts', import.meta.url))],
  tsconfig: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)),
  alias: { '@price-affix-catalog': process.argv[2] }, bundle: true, format: 'esm', platform: 'node', write: false,
})
const { reviewPriceAffixes, selectedPriceAffixes } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

let current
let serverError
const server = createServer(async (request, response) => {
  try {
    const { realm, step, sample, missingStat, statGroups, api, queryId, listingIds, requests } = current
    const url = new URL(request.url, 'http://localhost')
    const method = request.method
    requests.push([method, url.pathname])
    assert.ok(url.pathname.startsWith(api + '/'))
    assert.equal(request.headers.cookie, `fixture_realm=${realm}`)
    assert.equal(request.headers.authorization, undefined)
    const reply = payload => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload))
    const scope = { realm, league: sample.league }
    if (method === 'GET' && !url.search) {
      if (url.pathname === `${api}/data/leagues`) return reply({ realm, result: [{ id: sample.league }] })
      if (url.pathname === `${api}/data/items`) return reply({ realm, result: [{ id: 'map', entries: [{ type: sample.base }] }] })
      if (url.pathname === `${api}/data/stats`) return reply({ realm, result: statGroups })
    }
    assert.ok(!missingStat, 'Missing exact Stat must not issue a Search or Fetch')
    if (method === 'POST') {
      assert.equal(url.pathname, `${api}/search/poe2/${encodeURIComponent(sample.league)}`)
      assert.equal(url.search, '')
      let body = ''
      for await (const chunk of request) body += chunk
      current.search = JSON.parse(body)
      assert.deepEqual(current.search, step === 'default' ? sample.defaultQuery : sample.query)
      return reply({ ...scope, id: queryId, total: listingIds.length, result: listingIds })
    }
    assert.equal(method, 'GET')
    assert.ok(current.search, 'Fetch must follow its own Search')
    assert.equal(url.pathname, `${api}/fetch/${listingIds.join(',')}`)
    assert.deepEqual([...url.searchParams], [['query', queryId], ['realm', 'poe2']])
    current.fetch = { path: url.pathname, params: Object.fromEntries(url.searchParams) }
    const item = { baseType: sample.base, frameType: 1, league: sample.league }
    const row = id => ({ ...scope, id, queryId, item, listing: { price: sample.price } })
    const otherRealm = realm === 'cn' ? 'global' : 'cn'
    reply({ ...scope, queryId, result: [
      { ...row('wrong-base'), item: { ...item, baseType: sample.wrongFetchBase } },
      { ...row('wrong-realm'), realm: otherRealm },
      { ...row('wrong-league'), item: { ...item, league: 'Foreign league' } },
      { ...row('wrong-query'), queryId: `delirium-${otherRealm}-${step}` },
      row('verified'),
    ] })
  } catch (error) {
    serverError = error
    response.writeHead(400).end()
  }
})

const input = createInterface({ input: process.stdin })
const messages = input[Symbol.asyncIterator]()
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
server.listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const { port } = server.address()
  send({ port })
  for (let message = await messages.next(); !message.done; message = await messages.next()) {
    const { realm, step, page, draft } = JSON.parse(message.value)
    const sample = fixtures[realm]
    const direct = step === 'missing-stat-direct'
    const missingStat = direct || step === 'missing-stat'
    const location = new URL(page)
    const origin = `http://localhost:${port}`
    assert.equal(location.href, `${origin}/${realm}/trade2`)
    const review = draft && reviewPriceAffixes(draft)
    if (direct) {
      assert.equal(review, null)
      send(null)
    } else {
      assert.equal(review.omitted, 0)
      assert.deepEqual(review.filters, [{ id: sample.statId, index: 0, text: sample.lines[0],
        observed: sample.observed, unit: 'seconds', selected: true, min: String(sample.observed), max: '' }])
      const filters = step === 'default' ? review.filters : review.filters.map(filter => ({ ...filter,
        min: String(sample.range.min), max: String(sample.range.max),
      }))
      send({ id: review.id, realm, selections: selectedPriceAffixes(filters) })
    }
    const { script } = JSON.parse((await messages.next()).value)
    const api = `/${realm}/api/trade2`
    const peers = [...sample.alternateStats, ...sample.sameTextAlternatives]
    const ids = missingStat ? peers : [...peers, { id: sample.statId, type: 'explicit', text: sample.statText }]
    const statGroups = Object.entries(Object.groupBy(ids, row => row.type)).map(([id, entries]) => ({ id, entries }))
    const queryId = `delirium-${realm}-${step}`
    const listingIds = ['verified', 'wrong-base', 'wrong-realm', 'wrong-league', 'wrong-query']
    current = { realm, step, sample, missingStat, statGroups, api, queryId, listingIds, requests: [] }
    const fixtureFetch = (url, init) => {
      assert.equal(url.origin, origin)
      assert.equal(init.credentials, 'same-origin')
      assert.equal(init.redirect, 'error')
      return fetch(new URL(url.pathname + url.search, `http://127.0.0.1:${port}`), {
        ...init, headers: { ...init.headers, Cookie: `fixture_realm=${realm}` },
      })
    }
    const quote = await runInNewContext(script, { location, fetch: fixtureFetch, URL, URLSearchParams, AbortSignal, TextDecoder })
    if (serverError) throw serverError
    const references = ['leagues', 'items', 'stats'].map(resource => ['GET', `${api}/data/${resource}`])
    const transactions = missingStat ? [] : [
      ['POST', `${api}/search/poe2/${encodeURIComponent(sample.league)}`],
      ['GET', `${api}/fetch/${listingIds.join(',')}`],
    ]
    assert.deepEqual(current.requests, [...references, ...transactions])
    send({ review, quote, statIds: ids.map(({ id }) => id), requests: current.requests, search: current.search, fetch: current.fetch })
  }
} finally {
  input.close()
  process.stdin.destroy()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
