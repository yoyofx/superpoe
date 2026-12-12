import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { encodeXmlToCode } from '../../../src/engine/buildCode'
import { PobBuildObject } from '../../../src/engine/pobBuildObject'
import { createSuperPoeBuildFile } from '../../../src/engine/superPoeBuildFile'

const dir = process.argv[3]
const unknown = '<!-- NSH round-trip fixture -->'
const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
  .replace('mainSocketGroup="1"', 'mainSocketGroup="10"') // Exercise Spark DPS instead of the utility skill.
  .replace('</PathOfBuilding2>', unknown + '</PathOfBuilding2>')

function runLuaFixture(xml: string, selections: object[], resources: string) {
  const executable = process.platform === 'darwin' ? 'native/bin/darwin-arm64/luajit' : 'native/bin/win32-x64/luajit.exe'
  const lua = spawnSync(resolve(resources, executable), [
    resolve(resources, 'native/pob-lua-runner.lua'), resolve(resources, 'public/pob-lua'), resolve(resources, 'public/superpoe-lua'),
  ], {
    cwd: resolve(resources, 'public/pob-lua'), encoding: 'utf8', timeout: 60_000, windowsHide: true,
    input: selections.map((selection, index) => JSON.stringify({ id: index + 1, type: 'calculate', payload: { xml, ...selection } })).join('\n') + '\n',
  })
  assert.equal(lua.status, 0, lua.stderr || String(lua.error || ''))
  const [ready, ...replies] = lua.stdout.trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(ready.protocolVersion, 1)
  assert.equal(replies.length, selections.length)
  return replies.map((reply, index) => {
    assert.equal(reply.id, index + 1)
    assert.equal(reply.data.success, true, JSON.stringify(reply))
    return reply.data.data
  })
}

async function main() {
  if (process.argv[2] === 'prepare-system-open') {
    const now = new Date().toISOString()
    const prepared = []
    for (const [name, path] of [['Launch cold fixture', process.argv[4]], ['Launch warm fixture', process.argv[5]]]) {
      const buildXml = xml.replace(unknown, `<!-- ${name} -->`)
      const file = await createSuperPoeBuildFile({
        id: name.toLowerCase().replaceAll(' ', '-'), name, realm: 'global', source: 'pob',
        tags: [], createdAt: now, updatedAt: now, code: encodeXmlToCode(buildXml), xml: buildXml,
        appVersion: '0.5.6', channel: 'dev', platform: 'win32',
      })
      writeFileSync(path, file)
      const canonical = PobBuildObject.fromXml(buildXml).toXml()
      prepared.push({ name, xmlBytes: Buffer.byteLength(canonical), xmlSha256: createHash('sha256').update(canonical).digest('hex') })
    }
    console.log(JSON.stringify(prepared))
    return
  }
  if (process.argv[2] !== 'prepare') throw new Error('Expected prepare or prepare-system-open')
  const code = encodeXmlToCode(xml)
  writeFileSync(join(dir, 'fixture.code'), code)
  const now = new Date().toISOString()
  const file = await createSuperPoeBuildFile({
    id: 'fixture-stormweaver', name: 'Stormweaver file fixture', realm: 'global', source: 'pob',
    tags: ['fixture'], createdAt: now, updatedAt: now, code, xml, appVersion: '0.5.6', channel: 'dev', platform: 'win32',
  })
  writeFileSync(join(dir, 'fixture.spoe'), file)
  const [baseline] = runLuaFixture(xml, [{ includeConfig: true }], process.argv[4])
  const { Life, Mana, Str, Dex, Int, TotalDPS, FullDPS } = baseline
  assert.ok(TotalDPS > 0, 'Stormweaver smoke requires a damaging main skill')
  writeFileSync(join(dir, 'stats.json'), JSON.stringify({ Life, Mana, Strength: Str, Dexterity: Dex, Intelligence: Int, 'Main skill DPS': TotalDPS, 'Full DPS': FullDPS }))
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
