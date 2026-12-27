// Prepare the native PNG smoke input from the exact build used in the Windows report evidence.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDamageStructureReportData } from '../../../src/engine/damageStructure'
import { parseSuperPoeBuildFile } from '../../../src/engine/superPoeBuildFile'
import { damageImage } from '../ui/reportImages'

const [out] = process.argv.slice(2)
assert.ok(out, 'Specify an existing output directory')
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const fixturePath = 'native/nsh-preview/fixtures/damage-report-stormweaver.spoe'
const fixture = readFileSync(join(repo, fixturePath), 'utf8').replace(/\r\n/g, '\n')
const sha256 = data => createHash('sha256').update(data).digest('hex')
const build = await parseSuperPoeBuildFile(fixture)
assert.equal(sha256(fixture), '2355e5c03ff141e1dbd659f4c45b9f29ba9e07ae88676c84ea87b96097182327')
assert.equal(sha256(build.xml), 'c8e2d18b23d43bab04fafdf16d048639187fd0292aad15c989b759b2fe581ad6')
assert.equal(build.nodeCount, 136)

const lock = JSON.parse(readFileSync(join(repo, 'pob-runtime.lock.json'), 'utf8'))
const binaries = lock.luajit.binaries.filter(({ platform, arch }) => platform === process.platform && arch === process.arch)
const executable = binaries.find(({ path }) => /\/luajit(?:\.exe)?$/.test(path))
assert.ok(executable, 'Expected a locked LuaJIT executable for this platform')
for (const binary of binaries) assert.equal(sha256(readFileSync(join(repo, binary.path))), binary.sha256)

const bundle = join(repo, 'public/pob-lua')
const lua = spawnSync(join(repo, executable.path), [
  join(repo, 'native/pob-lua-runner.lua'), bundle, join(repo, 'public/superpoe-lua'),
], {
  cwd: bundle, encoding: 'utf8', timeout: 60_000, maxBuffer: 4_000_000, windowsHide: true,
  input: JSON.stringify({ id: 1, type: 'calculate', payload: { xml: build.xml, includeConfig: true } }) + '\n',
})
assert.equal(lua.status, 0, lua.stderr || String(lua.error ?? ''))
const [ready, response, ...extra] = lua.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))
assert.equal(extra.length, 0)
assert.equal(ready.protocolVersion, 1)
assert.equal(response.id, 1)
assert.equal(response.data.success, true, JSON.stringify(response.data))

const stats = response.data.data
const data = buildDamageStructureReportData(stats, undefined, { calculationScope: 'selectedSkill' })
assert.equal(data.skillName, 'Spark')
// Stormweaver on PoB2 0.28.0, verified with the locked Windows x64 LuaJIT.
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`)
closeTo(stats.TotalDPS, 6184.4328129343)
closeTo(data.totalDps, stats.TotalDPS)
closeTo(data.averageHit, 2556.1543275)
closeTo(data.effectiveRate, 2.0857142857143)
closeTo(data.dpsMultiplier, 1.16)
const damageByType = data.finalDamageTypes.map(({ type, finalDps }) => ({ type, finalDps }))
assert.deepEqual(damageByType.map(({ type }) => type), ['lightning', 'fire'])
closeTo(damageByType[0].finalDps, 3807.1277268429)
closeTo(damageByType[1].finalDps, 2377.3050860914)
closeTo(data.dpsVerification.recalculated, stats.TotalDPS)
closeTo(data.dpsVerification.difference, 0)

const report = damageImage(data, stats.SkillDetails, build.envelope.data.metadata.name, en => en)
const checks = [{ row: 0, text: report.title }, { row: 1, text: report.subtitle }]
let row = 2
const sections = report.sections.map(section => {
  checks.push({ row: row++, text: section.title })
  const rows = section.rows.filter(text => text.trim())
  for (const text of rows) {
    const keyLine = /^(DPS:|Average hit:|Average damage:|Effective rate:|Reported DPS:)| DPS · .* \/ hit · /.test(text)
    if (keyLine) checks.push({ row, text })
    row += 1
  }
  return { title: section.title, bodyRows: rows.length }
})
assert.deepEqual(sections.map(section => section.bodyRows), [7, 2, 2, 1, 1, 6, 8, 19, 102, 13])
assert.equal(checks.length, 19)
assert.equal(checks.at(-1).row, row - 1)
const reference = {
  fixture: { path: fixturePath, sha256: sha256(fixture), xmlSha256: sha256(build.xml), nodes: build.nodeCount },
  pob: { version: lock.pob.version, commit: lock.pob.commit },
  luaJit: { sha256: executable.sha256, commit: lock.luajit.commit },
  metrics: { skill: data.skillName, dps: data.totalDps, averageHit: data.averageHit,
    effectiveRate: data.effectiveRate, damageByType, verification: data.dpsVerification },
  rowCount: row, sections, checks, report,
}
writeFileSync(join(out, 'damage-report-reference.json'), JSON.stringify(reference, null, 2) + '\n', { flag: 'wx' })
console.log(`PASS locked LuaJIT ${process.platform}/${process.arch}: ${data.skillName} DPS ${data.totalDps}; ${sections.length} headings, ${row - sections.length - 2} body rows`)
