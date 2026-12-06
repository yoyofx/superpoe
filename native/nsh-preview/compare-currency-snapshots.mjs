// Replay the same public upstream bytes on Windows or in the headless NSH host.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { CurrencyMarketService } from '../../electron/currencyMarket/currencyMarketService.ts'

const [chinaDir, scoutDir, ...rest] = process.argv.slice(2)
const headless = chinaDir === '--headless' && !scoutDir
assert(!rest.length && (headless || (process.platform === 'win32' && chinaDir && scoutDir)),
  'Usage: node --import tsx native/nsh-preview/compare-currency-snapshots.mjs --headless | <China capture directory> <global capture directory> (Windows UI)')
const archive = headless ? JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/currency-replay-2026-12-06.json.gz', import.meta.url)))) : null

function captureBytes(realm, file) {
  if (archive) {
    const response = archive[realm].responses[file]
    assert(typeof response === 'string', `Missing archived ${realm} response ${file}`)
    return Buffer.from(response, 'base64')
  }
  return readFileSync(resolve(realm === 'cn' ? chinaDir : scoutDir, file))
}

function captureProbe(realm) {
  return archive?.[realm].probe ?? JSON.parse(captureBytes(realm, 'real-filter-quote-verification.json')).independentProbe
}

const CN_DIRECTORY = 'https://poecurrency.top/api/season_list?version=poe2'
const CN_SUMMARY = 'https://poecurrency.top/api/summary?version=2'
const SCOUT_DIRECTORY = 'https://api.poe2scout.com/poe2/Leagues'
const TOLERANCE = 1e-12
const inputs = new Map()
const nativeRoutes = new Map()

function register(url, captureRealm, file, status, expectedHash, servesNative = true) {
  const path = headless ? `${captureRealm}/${file}` : resolve(captureRealm === 'cn' ? chinaDir : scoutDir, file)
  const bytes = captureBytes(captureRealm, file)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  assert.equal(status, 200, `${url} was not captured with HTTP 200`)
  if (expectedHash) assert.equal(sha256, expectedHash, `${path} no longer matches the capture`)
  const input = { url, path, bytes, sha256, status }
  assert(!inputs.has(url), `Duplicate upstream capture for ${url}`)
  inputs.set(url, input)
  if (servesNative) {
    const { pathname, search } = new URL(url)
    nativeRoutes.set(`/${captureRealm}${pathname}${search}`, input)
  }
  return input
}

const chinaProbe = captureProbe('cn')
const scoutProbe = captureProbe('global')
const chinaSeasons = JSON.parse(register(CN_DIRECTORY, 'cn', 'upstream-seasons.json', chinaProbe.directoryStatus, undefined, false).bytes)
assert.deepEqual(chinaSeasons, chinaProbe.seasons, 'China current season directory differs from the verified capture')
const [chinaSeason] = chinaSeasons
assert(chinaSeason, 'Captured China directory has no current season')
register(CN_SUMMARY, 'cn', 'upstream-summary.json', chinaProbe.summaryStatus, chinaProbe.summaryPayloadSha256)

const scoutLeagues = JSON.parse(register(SCOUT_DIRECTORY, 'global', 'upstream-leagues-node.json',
  scoutProbe.leagueDirectoryStatus, scoutProbe.leagueDirectorySha256).bytes)
const { league, shortName } = scoutProbe
assert(/^[a-z0-9-]{1,40}$/i.test(shortName) && scoutLeagues.some(entry =>
  entry.Value === league && entry.ShortName === shortName && entry.IsCurrent === true), 'Captured global league is not in the league directory')
const scoutBase = `${SCOUT_DIRECTORY}/${shortName}`
for (const endpoint of ['ReferenceCurrencies', 'SnapshotPairs']) {
  const url = `${scoutBase}/${endpoint}`
  const report = scoutProbe.reports.find(candidate => candidate.url === url)
  assert(report, `Missing capture for ${url}`)
  register(url, 'global', report.file, report.status, report.sha256)
}
// Electron optionally fetches gems in addition to the common currency universe.
const gemUrl = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=UncutGems`
const gemReport = scoutProbe.reports.find(candidate => candidate.url === gemUrl)
assert(gemReport, `Missing capture for ${gemUrl}`)
register(gemUrl, 'global', gemReport.file, gemReport.status, gemReport.sha256, false)

const output = mkdtempSync(join(tmpdir(), 'superpoe-nsh-currency-compare-'))
const nativeData = join(output, headless ? 'native-profile' : 'SuperPoE2 NSH Preview')
console.log(`Currency comparison evidence: ${output}`)
const electronRequests = []
const nativeRequests = []
const rejected = []
const replayFetch = async (url, init) => {
  electronRequests.push(url)
  const input = inputs.get(url)
  const headers = new Headers(init?.headers)
  if (!input || headers.has('authorization') || headers.has('cookie')) {
    rejected.push(url)
    throw new Error(`Unexpected Electron replay request: ${url}`)
  }
  return new Response(input.bytes, { status: input.status, headers: { 'Content-Type': 'application/json' } })
}
const server = createServer((request, response) => {
  nativeRequests.push(request.url)
  const input = nativeRoutes.get(request.url)
  if (!input || request.method !== 'GET' || request.headers.authorization || request.headers.cookie) {
    rejected.push(request.url)
    response.writeHead(404).end()
    return
  }
  response.writeHead(input.status, { 'Content-Type': 'application/json', 'Content-Length': input.bytes.length }).end(input.bytes)
})

await new Promise((ready, fail) => {
  server.once('error', fail)
  server.listen(0, '127.0.0.1', ready)
})
const service = new CurrencyMarketService(join(output, 'electron-currency-cache'), replayFetch)
function runNative(port) {
  const exec = promisify(execFile)
  if (!headless) {
    return exec('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      fileURLToPath(new URL('./smoke.ps1', import.meta.url)), '-CurrencyTestPort', port,
      '-CurrencyTestData', output, '-CurrencyReplayLeague', league], { timeout: 150_000 })
  }
  const target = process.platform === 'darwin'
    ? ['+stable', '--release', '--target', 'aarch64-apple-darwin']
    : process.platform === 'win32' ? ['+stable-x86_64-pc-windows-msvc', '--offline', '--jobs', '1'] : ['+stable']
  return exec('cargo', [target[0], 'test', ...target.slice(1), '--locked', '--no-default-features', '--features', 'tree,market',
    '--manifest-path', fileURLToPath(new URL('./Cargo.toml', import.meta.url)),
    '--', '--ignored', '--exact', 'currency_market::tests::replay_saved_quotes_through_host', '--nocapture'], {
    timeout: 25 * 60_000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, SUPERPOE_CURRENCY_REPLAY_PORT: port, SUPERPOE_CURRENCY_REPLAY_DATA: nativeData },
  })
}
let electronChina, electronScout
try {
  const results = await Promise.allSettled([
    runNative(String(server.address().port)).then(({ stdout }) => {
      if (headless) assert.match(stdout, /PASS headless currencyMarket\.read/)
      console.log(stdout.trim())
    }),
    service.get('cn', true, chinaSeason),
    service.get('global', true, league),
  ])
  const failures = results.filter(result => result.status === 'rejected')
  if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'A currency replay failed')
  electronChina = results[1].value.snapshot
  electronScout = results[2].value.snapshot
} finally {
  await new Promise(done => server.close(done))
  writeFileSync(join(output, 'requests.json'), JSON.stringify({ electronRequests, nativeRequests, rejected }, null, 2))
}
assert.deepEqual(rejected, [])
assert.deepEqual([...nativeRequests].sort(), [...nativeRoutes.keys()].sort())
assert.deepEqual([...electronRequests].sort(), [CN_DIRECTORY, ...inputs.keys()].sort())

const cacheDir = join(nativeData, 'currency-market-v1')
const chinaCache = join(cacheDir, 'cn.json')
const scoutCache = join(cacheDir, `global.${shortName}.json`)
const nativeChina = JSON.parse(readFileSync(chinaCache))
const nativeScout = JSON.parse(readFileSync(scoutCache))
assert.equal(nativeChina.league, null, 'NSH China summary should have no embedded season label')
assert.equal(nativeScout.league, league)
assert.equal(nativeScout.leagueSlug, shortName)
assert.equal(electronChina.leagueId, chinaSeason)
assert.equal(electronChina.sourceLeague, chinaSeason)
assert.equal(electronScout.leagueId, league)
assert.equal(electronScout.sourceLeague, league)

function quoteMap(rows, key) {
  const map = new Map(rows.map(row => [key(row), row]))
  assert.equal(map.size, rows.length, 'Ambiguous item identity in replay snapshot')
  return map
}

function compare(native, electron) {
  assert.equal(native.realm, electron.realm)
  const cn = native.realm === 'cn'
  const nativeRows = quoteMap(native.rows, row => row.id)
  const electronRows = quoteMap(electron.items, row => cn
    ? (row.englishName ?? row.name).replace(/[A-Z]/g, char => char.toLowerCase())
    : row.id.slice('poe2scout:'.length))
  const fields = ['original', 'originalUnit', 'exalted', 'divine']
  const counts = Object.fromEntries(fields.map(field => [field, { exact: 0, withinTolerance: 0, missingBoth: 0, different: 0, maxAbsDelta: 0 }]))
  const differentQuotes = []
  const samples = []
  function classify(left, right, count) {
    if (left === null && right === null) return 'missingBoth'
    if (left === right) return 'exact'
    if (typeof left === 'number' && typeof right === 'number') {
      const delta = Math.abs(left - right)
      count.maxAbsDelta = Math.max(count.maxAbsDelta, delta)
      if (delta <= TOLERANCE * Math.max(Math.abs(left), Math.abs(right))) return 'withinTolerance'
    }
    return 'different'
  }
  for (const [id, row] of nativeRows) {
    const other = electronRows.get(id)
    if (!other) continue
    const nativeQuote = {
      original: row.original, originalUnit: row.original === null ? null : row.unit, exalted: row.exalted,
      divine: row.exalted === null || native.divineInExalted === null ? null : row.exalted / native.divineInExalted,
    }
    const electronQuote = {
      original: other.originalQuote?.value ?? null, originalUnit: other.originalQuote?.unit ?? null,
      exalted: other.priceExalted ?? null, divine: other.priceDivine ?? null,
    }
    const differences = fields.filter(field => {
      const count = counts[field]
      const kind = classify(nativeQuote[field], electronQuote[field], count)
      count[kind]++
      return kind === 'different'
    })
    const item = { id, name: row.name, native: nativeQuote, electron: electronQuote }
    if (differences.length) differentQuotes.push({ ...item, differences })
    if (['exalted orb', 'divine orb', 'chaos orb', 'mirror of kalandra', 'exalted', 'divine', 'chaos', 'mirror']
      .some(name => name === id || name === (other.englishName ?? row.name).toLowerCase())) samples.push(item)
  }
  const nativeOnly = [...nativeRows.keys()].filter(id => !electronRows.has(id))
  const electronOnly = [...electronRows.keys()].filter(id => !nativeRows.has(id))
  const rate = { native: native.divineInExalted, electron: electron.divineInExalted ?? null, maxAbsDelta: 0 }
  const rateMatch = classify(rate.native, rate.electron, rate)
  return {
    matchedRows: nativeRows.size - nativeOnly.length, nativeRows: nativeRows.size, electronRows: electronRows.size,
    nativeOnly, electronOnly, counts, divineRate: { ...rate, match: rateMatch }, differentQuotes, samples,
    pricesMatch: !nativeOnly.length && !electronOnly.length && !differentQuotes.length && rateMatch !== 'different',
  }
}

writeFileSync(join(output, 'electron-cn.json'), JSON.stringify(electronChina))
writeFileSync(join(output, 'electron-global.json'), JSON.stringify(electronScout))
const china = compare(nativeChina, electronChina)
const global = compare(nativeScout, electronScout)
const result = {
  runtime: { native: headless ? `NSH HostChannel without windows (${process.platform}/${process.arch})` : 'Windows native window via UI Automation',
    electron: 'Electron production CurrencyMarketService in Node with injected replay fetch' },
  ...(headless ? { appKit: 'not exercised', freshThenCachedWithoutRequests: true } : {}),
  relativeTolerance: TOLERANCE,
  sources: Array.from(inputs.values(), ({ bytes, ...input }) => ({ ...input, size: bytes.length })),
  requests: { native: nativeRequests, electron: electronRequests },
  china: { season: chinaSeason, seasonEvidence: 'Same captured current summary bytes; directory first entry, explicitly verified by Electron', ...china },
  global: { season: league, slug: shortName, electronOptionalGemQuotes: electronScout.gemQuotes?.items.length ?? 0, ...global },
}
const evidence = join(output, 'currency-snapshot-comparison.json')
writeFileSync(evidence, JSON.stringify(result, null, 2) + '\n')
if (process.env.SUPERPOE_CURRENCY_REPLAY_EVIDENCE) {
  writeFileSync(process.env.SUPERPOE_CURRENCY_REPLAY_EVIDENCE, JSON.stringify(result, null, 2) + '\n')
}
console.log(`China ${chinaSeason}: ${china.matchedRows} matched item IDs, ${china.differentQuotes.length} rows with price differences outside tolerance`)
console.log(`Global ${league} / ${shortName}: ${global.matchedRows} matched item IDs, ${global.differentQuotes.length} rows with price differences outside tolerance`)
console.log(`Comparison: ${evidence}`)
if (!china.pricesMatch || !global.pricesMatch) process.exitCode = 1
