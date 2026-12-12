// Drive the production affix reviewer and the Rust-generated quote script over loopback.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../ui/priceAffixes.ts', import.meta.url))],
  tsconfig: fileURLToPath(new URL('../../../tsconfig.json', import.meta.url)),
  alias: { '@price-affix-catalog': process.argv[2] }, bundle: true, format: 'esm', platform: 'node', write: false,
})
const { reviewPriceAffixes } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const input = createInterface({ input: process.stdin })
const messages = input[Symbol.asyncIterator]()
const receive = async () => JSON.parse((await messages.next()).value)
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const stat = 'explicit.stat_1050105434'
const api = '/cn/api/trade2'
const leagues = api + '/data/leagues'
const items = api + '/data/items'
const stats = api + '/data/stats'
const fetchPath = api + '/fetch/verified,wrong-league,wrong-base'
const requests = []
let league
let search
let missingStat = false
let serverError

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost')
    requests.push([request.method, url.pathname])
    assert.equal(request.headers.cookie, 'fixture_realm=cn')
    assert.equal(request.headers.authorization, undefined)
    const reply = (value) => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    if (url.pathname === leagues) return reply({ result: [{ id: league }] })
    if (url.pathname === items) return reply({ result: [{ id: 'accessory', entries: [{ type: '金光戒指' }] }] })
    if (url.pathname === stats) return reply({ result: [{ id: 'explicit', entries: [{ id: missingStat ? 'explicit.stat_123' : stat, text: '# 魔力上限' }] }] })
    if (url.pathname === api + '/search/poe2/' + encodeURIComponent(league)) {
      assert.equal(request.method, 'POST')
      let body = ''
      for await (const chunk of request) body += chunk
      search = JSON.parse(body)
      assert.deepEqual(search, { query: { status: { option: 'securable' }, type: '金光戒指',
        stats: [{ type: 'and', filters: [{ id: stat, value: { min: 176 } }] }],
        filters: { type_filters: { disabled: false, filters: { rarity: { option: 'rare' } } },
          trade_filters: { disabled: false, filters: { sale_type: { option: 'priced' } } } } }, sort: { price: 'asc' } })
      return reply({ id: 'cn-affix', total: 3, result: ['verified', 'wrong-league', 'wrong-base'] })
    }
    assert.equal(url.pathname, fetchPath)
    assert.deepEqual(Object.fromEntries(url.searchParams), { query: 'cn-affix', realm: 'poe2' })
    const row = (id, baseType, itemLeague, amount) => ({ id, item: { baseType, league: itemLeague, frameType: 2 }, listing: { price: { amount, currency: 'chaos' } } })
    return reply({ result: [row('wrong-league', '金光戒指', 'Foreign League', 999), row('wrong-base', '紫晶戒指', league, 998), row('verified', '金光戒指', league, 31)] })
  } catch (error) {
    serverError = error
    response.writeHead(400).end()
  }
})
server.listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const { port } = server.address()
  send({ port })
  const { draft, unknown, page, league: fixtureLeague } = await receive()
  league = fixtureLeague
  send({ review: reviewPriceAffixes(draft), unknown: reviewPriceAffixes(unknown) })
  assert.deepEqual(requests, [])
  const { script } = await receive()
  const origin = new URL(page).origin
  const fixtureFetch = (url, init) => {
    assert.equal(url.origin, origin)
    assert.ok(url.pathname.startsWith(api + '/'))
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'error')
    return fetch(new URL(url.pathname + url.search, 'http://127.0.0.1:' + port), {
      ...init, headers: { ...init.headers, Cookie: 'fixture_realm=cn' },
    })
  }
  const run = (url) => runInNewContext(script, { location: new URL(url), fetch: fixtureFetch, URL, URLSearchParams, AbortSignal, TextDecoder })
  const foreignPage = await run(new URL('/global/trade2', origin))
  assert.deepEqual(requests, [])
  missingStat = true
  const missing = await run(page)
  const references = [['GET', leagues], ['GET', items], ['GET', stats]]
  assert.deepEqual(requests, references)
  missingStat = false
  const quote = await run(page)
  assert.deepEqual(requests.slice(references.length), [...references, ['POST', api + '/search/poe2/' + encodeURIComponent(league)], ['GET', fetchPath]])
  if (serverError) throw serverError
  send({ foreignPage, missingStat: missing, quote, search })
} finally {
  input.close()
  process.stdin.destroy()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
