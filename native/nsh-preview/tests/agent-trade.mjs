// Run native quote validation and history storage with an HTTP fixture, without any windows.
import assert from 'node:assert/strict'
import { execFile, fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { currentTradeQuote, matchesPriceDraft, tradeEvidence, tradeHistoryMatches } from '../ui/agentTrade.ts'
import { createReadTradeResultsTool } from '../../../src/agent/core/tradeResults.ts'
import { createAgentToolRegistry } from '../../../src/agent/core/toolRegistry.ts'

const { values: { evidence: output } } = parseArgs({ options: { evidence: { type: 'string' } } })
const app = fileURLToPath(new URL('../', import.meta.url))
const toolchain = process.platform === 'win32' ? '+stable-x86_64-pc-windows-msvc' : '+stable'
const target = process.platform === 'darwin' ? ['--target', 'aarch64-apple-darwin', '--release'] : []
if (process.platform === 'darwin') assert.equal(process.arch, 'arm64')
const root = await mkdtemp(join(tmpdir(), 'nsh-trade-fixture-'))
const server = fork(join(app, 'tests/agent-model-fixture.mjs'), [root], { execArgv: [] })
const closed = once(server, 'exit')
const read = async (name) => JSON.parse(await readFile(join(root, name), 'utf8'))
const save = (name, value) => writeFile(join(root, name), JSON.stringify(value))
const digest = (value) => createHash('sha256').update(value).digest('hex')

try {
  const [port] = await once(server, 'message', { signal: AbortSignal.timeout(10_000) })
  assert.ok(Number.isInteger(port))
  const run = promisify(execFile)
  async function native(phase) {
    try {
      const { stdout, stderr } = await run('cargo', [toolchain, 'test', '--locked', ...target, '--no-default-features', '--features',
        'tree,market', '--manifest-path', join(app, 'Cargo.toml'), '--', '--exact', 'agent_history::trade_smoke::trade_process', '--ignored', '--nocapture'],
      { env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: '14.0', SUPERPOE_TRADE_FIXTURE_ROOT: root,
        SUPERPOE_TRADE_FIXTURE_PORT: String(port), SUPERPOE_TRADE_FIXTURE_PHASE: phase }, maxBuffer: 2_000_000 })
      process.stdout.write(stderr + stdout)
      assert.ok(stdout.includes('TRADE_FIXTURE_' + phase))
    } catch (error) {
      process.stderr.write((error.stdout ?? '') + (error.stderr ?? ''))
      throw error
    }
  }

  const fixtureOrigin = 'http://localhost:' + port
  async function evaluate({ url, realm, script }, page = url) {
    const fixtureFetch = async (request, init) => {
      assert.equal(request.origin, fixtureOrigin)
      assert.ok(request.pathname.startsWith('/' + realm + '/api/trade2/'))
      assert.equal(init.credentials, 'same-origin')
      assert.equal(init.redirect, 'error')
      // The headless fixture supplies the realm cookie a browser would supply. No browser store is tested.
      return fetch(new URL(request.pathname + request.search, 'http://127.0.0.1:' + port), {
        ...init, headers: { ...init.headers, Cookie: 'fixture_realm=' + realm },
      })
    }
    return JSON.parse(JSON.stringify(await runInNewContext(script, {
      location: new URL(page), fetch: fixtureFetch, URL, URLSearchParams, AbortSignal, TextDecoder,
    })))
  }

  await native('prepare')
  const scripts = await read('scripts.json')
  const responses = {}
  for (const name of ['global', 'cn']) responses[name] = await evaluate(scripts[name])
  const quotesRequested = await read('agent-market-requests.json')
  assert.equal(quotesRequested.filter((path) => path.includes('/fetch/')).length, 2)
  responses.empty = await evaluate(scripts.empty)
  const emptyRequests = await read('agent-market-requests.json')
  assert.deepEqual(emptyRequests.slice(quotesRequested.length), [
    'global/api/trade2/data/leagues', 'global/api/trade2/data/items', 'global/api/trade2/search/poe2/Empty%20Trade%20Fixture',
  ])
  responses.foreignLeague = await evaluate(scripts.foreignLeague)
  const requests = await read('agent-market-requests.json')
  assert.deepEqual(requests.slice(emptyRequests.length), ['cn/api/trade2/data/leagues'])
  assert.equal((await evaluate(scripts.global, scripts.cn.url)).state, 'price-page')
  assert.deepEqual(await read('agent-market-requests.json'), requests)
  await save('responses.json', responses)
  await native('normalize')
  const { global, cn, empty, foreignLeague } = await read('quotes.json')
  assert.equal(global.state, 'price-ready')
  assert.equal(cn.state, 'price-ready')
  assert.equal(empty.state, 'price-empty')
  assert.deepEqual(foreignLeague, { state: 'price-invalid-league', event: null })
  assert.ok(matchesPriceDraft(global.event, 'global', 'global', 'Global Trade Fixture'))
  assert.ok(!matchesPriceDraft(global.event, 'cn', 'cn', 'Global Trade Fixture'))
  assert.ok(!matchesPriceDraft(global.event, 'global', 'global', 'Empty Trade Fixture'))
  assert.ok(!matchesPriceDraft(global.event, 'global', 'cn', 'Global Trade Fixture'))

  let sample
  const registry = createAgentToolRegistry([createReadTradeResultsTool(() => sample && ({ source: 'PoE2 trade', ...sample }))])
  const invoke = (args = '{}') => registry.invoke('read_trade_results', args)
  const globalTrade = tradeEvidence(global.event)
  sample = currentTradeQuote(globalTrade, 'cn')
  assert.deepEqual(await invoke(), { error: 'no_current_trade_results' })
  const turns = []
  for (const [result, expected] of [
    [global, { realm: 'global', league: 'Global Trade Fixture', item: 'Amethyst Ring', total: 12, fetched: 3,
      prices: [{ currency: 'exalted', min: 7, max: 8, count: 2 }, { currency: 'divine', min: 2, max: 2, count: 1 }] }],
    [cn, { realm: 'cn', league: 'China Trade Fixture', item: '紫晶戒指', total: 12, fetched: 1,
      prices: [{ currency: 'chaos', min: 11, max: 11, count: 1 }] }],
    [empty, { realm: 'global', league: 'Empty Trade Fixture', item: 'Amethyst Ring', total: 0, fetched: 0, prices: [] }],
  ]) {
    sample = currentTradeQuote(tradeEvidence(result.event), expected.realm)
    assert.deepEqual(await invoke('{"league":"unrelated"}'), { error: 'invalid_arguments' })
    const { source, fetchedAt, ...summary } = await invoke()
    assert.equal(source, 'PoE2 trade')
    assert.ok(Number.isFinite(Date.parse(fetchedAt)))
    assert.deepEqual(summary, { ...expected, affixCount: 0 })
    turns.push({ question: expected.league, text: 'Verified quote fixture.', modelScope: digest('fixture-model'),
      sources: [], metrics: [], trade: sample, tradeScope: digest(JSON.stringify(sample)) })
  }
  assert.ok(!JSON.stringify(turns).match(/wrong-quote|private-seller-fixture|trade-0/))
  assert.deepEqual(await read('agent-market-requests.json'), requests)

  await save('turns.json', turns)
  await native('seed')
  await native('verify')
  const restored = await read('restored.json')
  assert.deepEqual(restored.turns, turns.map(({ sources, ...turn }) => turn))
  assert.ok(restored.turns.every((turn) => !tradeHistoryMatches(turn, undefined)))
  for (const turn of turns) {
    assert.deepEqual(restored.turns.filter((saved) => tradeHistoryMatches(saved, turn.tradeScope)).map(({ question }) => question), [turn.question])
  }
  const evidence = { platform: process.platform + ' ' + process.arch, ui: 'not exercised', transport: 'loopback HTTP marketplace',
    quoteScript: 'Rust-generated; evaluated in Node VM', realmIsolated: true, leagueIsolated: true,
    wrongLeagueListingsExcluded: true, emptyHasNoPrice: true, noMarketRequestsFromAssistant: true,
    toolPayloadContainsOnlySummary: true, coldProcessRestoredEvidence: true, oldEvidenceExcludedFromNewContext: true,
    samples: restored.turns.map(({ trade: { realm, league, total, fetched, prices } }) => ({ realm, league, total, fetched, prices })) }
  if (output) await writeFile(output, JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence))
} finally {
  server.kill()
  await closed
  await rm(root, { recursive: true, force: true })
}
