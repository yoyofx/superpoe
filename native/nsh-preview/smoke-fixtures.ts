import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodeBuildCode, encodeXmlToCode } from '../../src/engine/buildCode'
import { getPowerStatValue } from '../../src/engine/calculationMetrics'
import { PobBuildObject } from '../../src/engine/pobBuildObject'
import type { JewelRadiusSnapshot } from '../../src/types/jewelRadius'
import { buildDamageStructureReportData } from '../../src/engine/damageStructure'
import { createSuperPoeBuildFile, parseSuperPoeBuildFile } from '../../src/engine/superPoeBuildFile'
import { createSuperPoeBackup, parseSuperPoeBackup } from '../../src/engine/superPoeBackup'

const dir = process.argv[3]
const unknown = '<!-- NSH round-trip fixture -->'
const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
  .replace('mainSocketGroup="1"', 'mainSocketGroup="10"') // Exercise Spark DPS instead of the utility skill.
  .replace('</PathOfBuilding2>', unknown + '</PathOfBuilding2>')

function runLuaFixture(xml: string, selections: object[], operation = 'calculate', resources = '.') {
  const executable = process.platform === 'darwin' ? 'native/bin/darwin-arm64/luajit' : 'native/bin/win32-x64/luajit.exe'
  const lua = spawnSync(resolve(resources, executable), [
    resolve(resources, 'native/pob-lua-runner.lua'), resolve(resources, 'public/pob-lua'), resolve(resources, 'public/superpoe-lua'),
  ], {
    cwd: resolve(resources, 'public/pob-lua'), encoding: 'utf8', timeout: 60_000, windowsHide: true,
    input: selections.map((selection, index) => JSON.stringify({ id: index + 1, type: operation, payload: { xml, ...selection } })).join('\n') + '\n',
  })
  assert.equal(lua.status, 0, lua.stderr || String(lua.error || ''))
  const [ready, ...replies] = lua.stdout.trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(ready.protocolVersion, 1)
  assert.equal(replies.length, selections.length)
  return replies.map((reply, index) => {
    assert.equal(reply.id, index + 1)
    assert.equal(reply.data.success, true, JSON.stringify(reply))
    return operation === 'inspectJewelRadius' ? reply.data : reply.data.data
  })
}

async function prepareProbes() {
  const key = process.argv[4] === 'FullDPS' ? 'FullDPS' : 'AllDPS'
  const mods = '+37 to maximum Life'
  let probeXml = xml.replace('<ConfigSet id="1">', '<ConfigSet id="1"><Input name="customMods" string="' + mods + '"/>')
  probeXml = probeXml.replace(/<Skill\b[^>]*>[\s\S]*?<\/Skill>/g, (group) => group.replace(
    /(<Skill\b[^>]*includeInFullDPS=")[^"]+/, '$1' + (key === 'FullDPS' && group.includes('nameSpec="Spark"') ? 'true' : 'false'),
  ))
  const now = new Date().toISOString()
  writeFileSync(join(dir, 'probes.spoe'), await createSuperPoeBuildFile({
    id: 'fixture-native-probes', name: 'Stormweaver native probes', realm: 'global', source: 'pob',
    createdAt: now, updatedAt: now, code: encodeXmlToCode(probeXml), xml: probeXml,
    appVersion: '0.5.6', channel: 'dev', platform: 'win32',
  }))
  const attack = { calcMode: 'EFFECTIVE' }
  const defense = { characterOnly: true }
  const mutation = (line: string) => ({ configOverrides: { customMods: [mods, line].join('\n') } })
  // Reference the single-calculation API independently of NSH's batch operation.
  const [attackBase, defenseBase, attackGain, defenseGain] = runLuaFixture(probeXml, [
    attack, defense, { ...attack, ...mutation('1% increased Damage') }, { ...defense, ...mutation('1% increased maximum Life') },
  ])
  const rows = [
    { id: 'generic-damage', label: 'Increased damage', metric: key, baseline: getPowerStatValue(attackBase, key), projected: getPowerStatValue(attackGain, key) },
    { id: 'maximum-life', label: 'Maximum life', metric: 'TotalEHP', baseline: getPowerStatValue(defenseBase, 'TotalEHP'), projected: getPowerStatValue(defenseGain, 'TotalEHP') },
  ].map((row) => {
    assert.ok(row.baseline != null && row.baseline > 0 && row.projected != null)
    const delta = row.projected - row.baseline
    assert.ok(delta > 1, 'Comparison needs an effective direct probe: ' + JSON.stringify(row))
    return { ...row, delta, relative: delta / row.baseline * 100 }
  })
  writeFileSync(join(dir, 'probe-reference.json'), JSON.stringify(rows))
}

async function main() {
  if (process.argv[2] === 'wegame-verify') {
    const { envelope, xml: imported } = await parseSuperPoeBuildFile(readFileSync(join(dir, 'wegame.spoe'), 'utf8'))
    assert.equal(envelope.data.metadata.source, 'wegame')
    assert.equal(envelope.data.metadata.realm, 'cn')
    assert.equal(envelope.data.metadata.sourceUrl, 'https://www.wegame.com.cn/helper/poe2/#/share/' + 'A'.repeat(64))
    assert.ok(imported.includes(unknown))
    console.log('PASS shared .spoe parser: WeGame source, China realm, SHA-256 and original PoB XML')
    return
  }
  if (process.argv[2] === 'equipment-backup-verify') {
    const text = readFileSync(join(dir, 'equipment.spoe-backup'), 'utf8')
    const backup = await parseSuperPoeBackup(text)
    const equipment = backup.data.main.equipmentLibrary as { format: string; schemaVersion: number; favorites: Array<{
      realm: 'cn' | 'global'; listingId: string; queryId: string; resolution: string; sourceUrl: string;
      snapshot: { id: string; name: string }; item?: { raw: string; fingerprint: string };
    }> }
    assert.equal(equipment.format, 'superpoe-nsh-market-favorites')
    assert.equal(equipment.schemaVersion, 1)
    assert.deepEqual(equipment.favorites.map(({ realm, listingId, resolution }) => [realm, listingId, resolution]), [
      ['cn', 'favorite-shared-id', 'unresolved'], ['cn', 'fixture-legacy', 'unresolved'], ['global', 'favorite-shared-id', 'normalized'],
    ])
    assert.match(equipment.favorites[2].item!.raw, /\+20 to maximum Mana/)
    for (const record of equipment.favorites) {
      const url = new URL(record.sourceUrl)
      assert.equal(url.hostname, record.realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com')
      assert.equal(url.search + url.hash + url.username + url.password, '')
      assert.ok(url.pathname.endsWith('/' + record.queryId))
    }
    assert.doesNotMatch(text, /fixture-secret|POESESSID|localhost|127\.0\.0\.1/)
    const monitoring = backup.data.main.marketMonitoring as { format: string; schemaVersion: number; targets: Array<{
      realm: string; league: string; body: { query: { name: string }; sort: { price: string } };
    }> }
    assert.deepEqual(monitoring, {
      format: 'superpoe-nsh-live-targets', schemaVersion: 1,
      targets: ['cn', 'global'].map((realm) => ({ realm, league: 'Fixture + 赛季', body: { query: { name: 'chosen-' + realm }, sort: { price: 'asc' } } })),
    })
    assert.doesNotMatch(text, /superpoe_market_fixture|shared-live-listing|fixture\.result\.token/)
    const corruptLive = JSON.parse(text)
    corruptLive.data.main.marketMonitoring.targets[1].league = 'Tampered Live target'
    const corruptLiveText = JSON.stringify(corruptLive)
    await assert.rejects(parseSuperPoeBackup(corruptLiveText), /payload hash/)
    writeFileSync(join(dir, 'live-corrupt.spoe-backup'), corruptLiveText)
    const invalidLive = await createSuperPoeBackup({ ...backup.writtenBy,
      rendererStorage: { ...backup.data.rendererStorage, 'pob2-language': 'ko-KR' },
      main: { ...backup.data.main, marketMonitoring: { ...monitoring, targets: [
        monitoring.targets[0], { ...monitoring.targets[1], body: { ...monitoring.targets[1].body,
          query: { ...monitoring.targets[1].body.query, POESESSID: 'fixture-secret' } } },
      ] } },
    })
    await parseSuperPoeBackup(invalidLive)
    writeFileSync(join(dir, 'live-invalid.spoe-backup'), invalidLive)
    console.log('PASS Live backup payload: two validated query snapshots, no connection state, listing history, or session material')
    const corrupt = text.replace('Verified global item', 'Hash-tampered item')
    await assert.rejects(parseSuperPoeBackup(corrupt), /payload hash/)
    writeFileSync(join(dir, 'equipment-corrupt.spoe-backup'), corrupt)
    const extra = { ...equipment.favorites[0], listingId: 'fixture-never-committed',
      snapshot: { ...equipment.favorites[0].snapshot, id: 'fixture-never-committed', name: 'Never committed item' } }
    const invalid = { ...equipment.favorites[2], sourceUrl: equipment.favorites[2].sourceUrl + '?token=fixture-secret' }
    const invalidContent = await createSuperPoeBackup({ ...backup.writtenBy,
      rendererStorage: { ...backup.data.rendererStorage, 'pob2-language': 'ko-KR' },
      main: { ...backup.data.main, equipmentLibrary: { ...equipment, favorites: [extra, invalid] } },
    })
    await parseSuperPoeBackup(invalidContent)
    writeFileSync(join(dir, 'equipment-invalid.spoe-backup'), invalidContent)
    console.log('PASS shared backup contract: three verified favorites, canonical and unresolved, official URLs only, no session material')
    return
  }
  if (process.argv[2] === 'live-backup-recovered') {
    const source = await parseSuperPoeBackup(readFileSync(join(dir, 'equipment.spoe-backup'), 'utf8'))
    const recovered = await parseSuperPoeBackup(readFileSync(join(dir, 'live-recovered.spoe-backup'), 'utf8'))
    const original = source.data.main.marketMonitoring as { targets: unknown[] }
    assert.deepEqual(recovered.data.main.marketMonitoring, {
      format: 'superpoe-nsh-live-targets', schemaVersion: 1,
      targets: [{ realm: 'cn', league: 'Local China Live target', body: { query: { name: 'local-cn-live' }, sort: { price: 'asc' } } }, original.targets[1]],
    })
    console.log('PASS cold re-export keeps local China conditions and restores original Global conditions')
    return
  }
  if (process.argv[2] === 'backup-verify') {
    const text = readFileSync(join(dir, 'builds.spoe-backup'), 'utf8')
    const backup = await parseSuperPoeBackup(text)
    assert.deepEqual(Object.keys(backup.data.rendererStorage).sort(),
      ['pob2-language', 'pob2-saved-builds', 'superpoe-global-settings', 'superpoe-reference-sites'])
    assert.equal(backup.data.rendererStorage['pob2-language'], 'en')
    assert.deepEqual(JSON.parse(backup.data.rendererStorage['superpoe-global-settings']!),
      { defaultRealm: 'cn', confirmUnsavedExit: false })
    const sites = JSON.parse(backup.data.rendererStorage['superpoe-reference-sites']!)
    assert.ok(sites.some((site: { name: string; url: string }) => site.name === 'Backup reference' && site.url === 'https://example.test/guide'))
    assert.equal(backup.data.main.marketMonitoring, null)
    if (backup.data.main.equipmentLibrary !== null) assert.deepEqual(backup.data.main.equipmentLibrary, {
      format: 'superpoe-nsh-market-favorites', schemaVersion: 1, favorites: [],
    })
    assert.equal(backup.data.urlHash, '')
    assert.doesNotMatch(text, /backup-fixture-secret|POESESSID|market-webview|credentials\.v1\.json/)
    const builds = JSON.parse(backup.data.rendererStorage['pob2-saved-builds']!)
    assert.deepEqual(builds.map((build: { name: string }) => build.name), ['Backup first build', 'Backup second build'])
    const saved = JSON.parse(readFileSync(join(dir, 'SuperPoE2 NSH Preview/build-library.v1.json'), 'utf8')).builds
    for (const [index, build] of builds.entries()) {
      assert.equal(build.importedBuildCode, saved[index].pob.code)
      assert.ok(decodeBuildCode(build.importedBuildCode).xml.includes(unknown))
    }

    writeFileSync(join(dir, 'corrupt.spoe-backup'), text.replace('Backup first build', 'Tampered build'))
    await assert.rejects(parseSuperPoeBackup(readFileSync(join(dir, 'corrupt.spoe-backup'), 'utf8')), /payload hash/)
    const invalid = await createSuperPoeBackup({ ...backup.writtenBy,
      main: backup.data.main,
      rendererStorage: { 'pob2-saved-builds': JSON.stringify([
        { ...builds[0], id: 'backup-fixture-should-not-write', name: 'Should not be created' },
        { ...builds[1], importedBuildCode: 'Invalid-PoB-Code' },
      ]) },
    })
    await parseSuperPoeBackup(invalid)
    writeFileSync(join(dir, 'bad-build.spoe-backup'), invalid)
    const badSite = await createSuperPoeBackup({ ...backup.writtenBy, main: backup.data.main,
      rendererStorage: { ...backup.data.rendererStorage,
        'pob2-language': 'ko-KR',
        'pob2-saved-builds': JSON.stringify([{ ...builds[0], id: 'backup-fixture-should-not-write', name: 'Should not be created' }]),
        'superpoe-global-settings': JSON.stringify({ defaultRealm: 'global', confirmUnsavedExit: true }),
        'superpoe-reference-sites': JSON.stringify([{ id: 'bad-site', name: 'Invalid site', url: 'https://user:password@example.test/' }]),
      },
    })
    await parseSuperPoeBackup(badSite)
    writeFileSync(join(dir, 'bad-reference.spoe-backup'), badSite)
    writeFileSync(join(dir, 'backup-labels.json'), JSON.stringify({ restore: '還原備份…', confirm: '確認還原備份' }))
    writeFileSync(join(dir, 'legacy-settings.json'), JSON.stringify({ schemaVersion: 1, language: 'zh-rTW' }))
    writeFileSync(join(dir, 'legacy-sites.json'), JSON.stringify({ version: 1, sites: [{
      id: 'legacy-local', name: 'Local reference', url: 'https://example.test/local',
    }] }))
    console.log('PASS shared backup parser: SHA-256, complete PoB XML, no profile or credentials')
    return
  }
  if (process.argv[2] === 'prepare-radius') {
    const build = PobBuildObject.fromXml(xml)
    const nodeId = '21984'
    build.apply({ type: 'bind-tree-jewel-raw', nodeId, raw: [
      'Rarity: UNIQUE', 'Controlled Metamorphosis', 'Diamond', 'Radius: Variable', 'Implicits: 0',
      'Only affects Passives in Medium Ring', 'Passives in Radius can be Allocated without being connected to your tree',
    ].join('\n') })
    const radiusXml = build.toXml()
    const now = new Date().toISOString()
    writeFileSync(join(dir, 'radius.spoe'), await createSuperPoeBuildFile({
      id: 'fixture-native-radius', name: 'Stormweaver jewel radius', realm: 'global', source: 'pob',
      createdAt: now, updatedAt: now, code: encodeXmlToCode(radiusXml), xml: radiusXml,
      appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    }))
    const [geometry] = runLuaFixture(radiusXml, [{}], 'inspectJewelRadius') as JewelRadiusSnapshot[]
    const socketed = geometry.effects.find((effect) => effect.socketNodeId === nodeId)
    assert.equal(socketed?.radiusIndex, 8, 'Expected a socketed Medium Ring in the reference build')
    assert.deepEqual(socketed.centerNodeIds, [nodeId])
    const choices = ['Medium Ring', 'Small'].map((label) => {
      const def = geometry.definitions.find((definition) => definition.label === label)
      assert.ok(def && def.outer > def.inner)
      if (label === 'Medium Ring') assert.deepEqual([socketed.inner, socketed.outer], [def.inner, def.outer])
      return { label, inner: def.inner * geometry.multiplier, outer: def.outer * geometry.multiplier }
    })
    writeFileSync(join(dir, 'radius-reference.json'), JSON.stringify({ nodeId, choices, multiplier: geometry.multiplier }))
    return
  }
  if (process.argv[2] === 'verify-radius') {
    const read = async (suffix: string) => (await parseSuperPoeBuildFile(readFileSync(join(dir, 'radius-' + suffix + '.spoe'), 'utf8'))).xml
    assert.equal(await read('before') === await read('after'), true, 'Radius previews must not change the authoritative XML')
    console.log('The build XML before and after radius previews is byte-identical.')
    return
  }
  if (process.argv[2] === 'verify-ascendancy') {
    const read = async (suffix: string) => (await parseSuperPoeBuildFile(readFileSync(join(dir, 'ascendancy-' + suffix + '.spoe'), 'utf8'))).xml
    const [before, switched, undone] = await Promise.all([read('before'), read('switched'), read('undone')])
    const original = PobBuildObject.fromXml(before).getTreeState()
    const updated = PobBuildObject.fromXml(switched).getTreeState()
    assert.equal(original.ascendancyInternalId, 'Sorceress1')
    assert.equal(updated.ascendClassId, '2')
    assert.equal(updated.ascendancyInternalId, 'Sorceress2')
    assert.equal(updated.ascendancyName, 'Chronomancer')
    assert.match(switched, /<Build\b[^>]*\bascendClassName="Chronomancer"/)
    const data = JSON.parse(readFileSync('public/data/tree-web-' + original.treeVersion + '.json', 'utf8'))
    const retained = original.nodes.filter((id) => data.nodes[id]?.ascendancyName !== 'Stormweaver')
    const removed = original.nodes.length - retained.length
    assert.ok(removed > 1)
    assert.deepEqual(updated.nodes, [...retained, '22147'])
    assert.deepEqual(updated.jewelSockets, original.jewelSockets)
    assert.equal(undone === before, true, 'Undo restores the original PoB XML byte for byte')
    const names = [before, switched, undone].map((snapshot) => runLuaFixture(snapshot, [{ characterOnly: true }])[0].AscendClassName)
    assert.deepEqual(names, ['Stormweaver', 'Chronomancer', 'Stormweaver'])
    console.log('LuaJIT read the exported XML: ' + names.join(' -> ') + '. Removed ' + removed + ' old ascendancy nodes; undo XML is byte-identical.')
    return
  }
  if (process.argv[2] === 'verify-jewels') {
    const read = async (suffix: string) => (await parseSuperPoeBuildFile(readFileSync(join(dir, 'jewel-' + suffix + '.spoe'), 'utf8'))).xml
    const [before, inserted, removed, undoRemove, undoInsert] = await Promise.all([
      read('before'), read('inserted'), read('removed'), read('undo-remove'), read('undo-insert'),
    ])
    const original = PobBuildObject.fromXml(before)
    const withJewel = PobBuildObject.fromXml(inserted)
    const withoutJewel = PobBuildObject.fromXml(removed)
    const node = '21984'
    assert.equal(original.getPassiveJewelRaw(node), null)
    const jewel = withJewel.getPassiveJewelRaw(node)
    assert.ok(jewel?.raw.includes('Native Smoke Jewel') && jewel.raw.includes('3% increased maximum Life'))
    assert.equal(original.getItemRaw(jewel!.itemId), null)
    assert.equal(withJewel.getTreeState().jewelSockets?.[node], jewel!.itemId)
    assert.deepEqual(withJewel.getTreeState().nodes, original.getTreeState().nodes)
    assert.deepEqual(withoutJewel.getTreeState(), original.getTreeState())
    assert.equal(withoutJewel.getItemRaw(jewel!.itemId), jewel!.raw)
    assert.equal(undoRemove === inserted, true, 'Undo removal restores the inserted XML exactly')
    assert.equal(undoInsert === before, true, 'Undo insertion removes the new Item and restores the original XML exactly')
    console.log('Shared .spoe parser verified active Spec socket 21984 and Items; both undo exports byte-match their previous PoB XML.')
    return
  }
  if (process.argv[2] === 'prepare-probes') return prepareProbes()
  if (process.argv[2] === 'verify-probes') {
    const input = await parseSuperPoeBuildFile(readFileSync(join(dir, 'probes-before.spoe'), 'utf8'))
    const output = await parseSuperPoeBuildFile(readFileSync(join(dir, 'probes-export.spoe'), 'utf8'))
    assert.equal(output.envelope.data.pob.contentHash, input.envelope.data.pob.contentHash, 'Probes must not change the canonical XML')
    console.log('Native probe report left the full PoB XML unchanged.')
    return
  }
  if (process.argv[2] === 'prepare') {
    const code = encodeXmlToCode(xml)
    writeFileSync(join(dir, 'fixture.code'), code)
    const now = new Date().toISOString()
    const file = await createSuperPoeBuildFile({
      id: 'fixture-stormweaver', name: 'Stormweaver file fixture', realm: 'global', source: 'pob',
      tags: ['fixture'], createdAt: now, updatedAt: now, code, xml, appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    })
    writeFileSync(join(dir, 'fixture.spoe'), file)
    const [baseline] = runLuaFixture(xml, [{ includeConfig: true }], 'calculate', process.argv[4])
    const { Life, Mana, Str, Dex, Int, TotalDPS, FullDPS } = baseline
    assert.ok(TotalDPS > 0, 'Stormweaver smoke requires a damaging main skill')
    writeFileSync(join(dir, 'stats.json'), JSON.stringify({ Life, Mana, Strength: Str, Dexterity: Dex, Intelligence: Int, 'Main skill DPS': TotalDPS, 'Full DPS': FullDPS }))
    const report = buildDamageStructureReportData(baseline, undefined, { calculationScope: 'selectedSkill' })
    assert.ok(report?.totalDps)
    writeFileSync(join(dir, 'report-dps.txt'), 'DPS: ' + Number(report.totalDps.toFixed(2)))
    return
  }

  const exported = await parseSuperPoeBuildFile(readFileSync(join(dir, 'edited.spoe'), 'utf8'))
  assert.equal(exported.envelope.data.metadata.name, 'Stormweaver native smoke')
  assert.ok(exported.xml.includes(unknown))
  assert.match(exported.xml, /<Slot [^>]*itemId="0"[^>]*name="Helmet"/)
  assert.match(exported.xml, /<Gem [^>]*level="19"[^>]*>/)
  assert.match(exported.xml, /<Input name="enemyLevel" number="80"/)
  console.log('Electron shared .spoe parser verified NSH export, SHA-256, equipment, skill, config, and unknown XML.')
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
