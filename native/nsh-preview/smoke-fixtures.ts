import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodeBuildCode, encodeXmlToCode } from '../../src/engine/buildCode'
import { getPowerStatValue } from '../../src/engine/calculationMetrics'
import { PobBuildObject } from '../../src/engine/pobBuildObject'
import { createActiveBuildSessionFromXml } from '../../src/engine/pobBuildSession'
import { getPobXmlDirectChildren, parsePobXml, serializePobXml } from '../../src/engine/pobXmlAst'
import { applyEquipmentTrial } from './ui/equipmentTrial'
import type { JewelRadiusSnapshot } from '../../src/types/jewelRadius'
import { buildDamageStructureReportData } from '../../src/engine/damageStructure'
import { createSuperPoeBuildFile, parseSuperPoeBuildFile } from '../../src/engine/superPoeBuildFile'
import { createSuperPoeBackup, parseSuperPoeBackup } from '../../src/engine/superPoeBackup'
import { createSearchQuerySnapshot } from '../../electron/marketSearch'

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
    return operation === 'inspectJewelRadius' || operation === 'compareEquipment' || operation === 'normalizeItem' ? reply.data : reply.data.data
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
  if (process.argv[2] === 'market-search-backup-fixtures') {
    const text = readFileSync(join(dir, 'market-searches.spoe-backup'), 'utf8')
    const backup = await parseSuperPoeBackup(text)
    const { marketSearches, ...legacyMain } = backup.data.main
    const search = (realm: 'cn' | 'global', name: string) => ({ schemaVersion: 1, realm, league: 'Fixture + 赛季', id: 'electron-shared-code',
      body: { query: { name }, sort: { price: 'asc' } },
    })
    const expected = { format: 'superpoe-nsh-market-searches', schemaVersion: 1,
      snapshots: { cn: search('cn', 'local-cn'), global: search('global', 'electron-global') },
    }
    assert.deepEqual(marketSearches, expected)
    assert.deepEqual(legacyMain, { equipmentLibrary: null, marketMonitoring: null })
    assert.doesNotMatch(text, /fixture-secret|POESESSID|canonicalUrl|monitorStatus/)
    const legacy = await createSuperPoeBackup({ ...backup.writtenBy, rendererStorage: backup.data.rendererStorage, main: legacyMain })
    assert.ok(!('marketSearches' in (await parseSuperPoeBackup(legacy)).data.main))
    writeFileSync(join(dir, 'market-searches-legacy.spoe-backup'), legacy)
    const invalid = {
      'wrong-realm': { ...expected, snapshots: { cn: expected.snapshots.global } },
      'credential-field': { ...expected, snapshots: { cn: { ...expected.snapshots.cn,
        body: { query: { name: 'local-cn', POESESSID: 'fixture-secret' } },
      } } },
      'wrong-version': { ...expected, schemaVersion: 2 },
    }
    for (const [name, payload] of Object.entries(invalid)) {
      const content = await createSuperPoeBackup({ ...backup.writtenBy,
        rendererStorage: { ...backup.data.rendererStorage, 'pob2-language': 'ko-KR' },
        main: { ...legacyMain, marketSearches: payload },
      })
      await parseSuperPoeBackup(content)
      writeFileSync(join(dir, 'market-searches-' + name + '.spoe-backup'), content)
    }
    console.log('PASS NSH market search backup payload: manual China and imported Global snapshots; legacy and invalid fixtures ready')
    return
  }
  if (process.argv[2] === 'market-search-backup-verify') {
    const read = async (file: string) => parseSuperPoeBackup(readFileSync(join(dir, file), 'utf8'))
    const before = await read('market-searches.spoe-backup')
    const after = await read('market-searches-recovered.spoe-backup')
    assert.deepEqual(after.data, before.data)
    console.log('PASS cold market search backup re-export: exact restored snapshot and backup data')
    return
  }
  if (process.argv[2] === 'market-electron-search-fixture') {
    const leagueId = 'Fixture + 赛季'
    const searchCode = 'electron-shared-code'
    const record = (realm: 'cn' | 'global', name: string, capturedAt: string, captureSource: 'official-page' | 'superpoe-query' = 'official-page') => ({
      id: name, name, realm, leagueId, searchCode, captureSource, validity: 'valid', createdAt: capturedAt, updatedAt: capturedAt,
      canonicalUrl: `https://${realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'}/trade2/search/poe2/${encodeURIComponent(leagueId)}/${searchCode}?token=fixture-secret#account`,
      querySnapshot: createSearchQuerySnapshot({ query: { name, POESESSID: 'fixture-secret' }, sort: { price: 'asc' }, session: 'fixture-secret' }, captureSource, capturedAt),
    })
    const cn = record('cn', 'electron-cn', '2026-11-30T10:00:00Z')
    const global = record('global', 'electron-global', '2026-11-30T12:00:00Z', 'superpoe-query')
    const older = record('cn', 'superseded-cn', '2026-11-30T09:00:00Z')
    const { querySnapshot: _snapshot, ...codeOnly } = cn
    const searches = [older, cn, global,
      { ...codeOnly, captureSource: 'code-only' }, { ...cn, canonicalUrl: global.canonicalUrl },
      { ...cn, querySnapshot: { ...cn.querySnapshot, body: { sort: {} } } }, { ...cn, searchCode: 'mismatched-code' },
    ]
    const backup = await createSuperPoeBackup({ platform: 'win32', appVersion: '0.5.6', channel: 'dev', rendererStorage: {},
      main: { equipmentLibrary: { schemaVersion: 3, entries: [], folders: [], searches }, marketMonitoring: null },
    })
    await parseSuperPoeBackup(backup)
    writeFileSync(join(dir, 'electron-searches.spoe-backup'), backup)
    return
  }
  if (process.argv[2] === 'prepare-slot-favorite') {
    const [ring, amulet] = runLuaFixture(xml, [
      { raw: 'Rarity: RARE\nNative fixture ring\nAmethyst Ring\nItem Level: 75\nLevelReq: 20\nImplicits: 0\n+25 to maximum Mana' },
      { raw: 'Rarity: RARE\nImported fixture amulet\nSolar Amulet\nItem Level: 75\nLevelReq: 30\nImplicits: 0\n+30 to maximum Mana' },
    ], 'normalizeItem').map((reply) => reply.item.raw as string)
    const document = parsePobXml(xml)
    const items = getPobXmlDirectChildren(document.root, 'Items')[0]
    const originalSet = getPobXmlDirectChildren(items, 'ItemSet')[0]
    const favoriteSet = structuredClone(originalSet)
    favoriteSet.attrib.id = '2'
    favoriteSet.attrib.title = 'Favorite fixture loadout'
    const assignments = new Map([['Ring 1', '9998'], ['Ring 2', '9998'], ['Ring 3', '0'], ['Amulet', '9999']])
    for (const slot of getPobXmlDirectChildren(favoriteSet, 'Slot')) {
      const itemId = assignments.get(slot.attrib.name)
      if (itemId) slot.attrib.itemId = itemId
    }
    for (const [id, raw] of [['9998', ring], ['9999', amulet]]) {
      items.children.splice(items.children.indexOf(originalSet), 0, { kind: 'element', elem: 'Item', attrib: { id }, children: [{ kind: 'text', value: raw }] })
    }
    items.children.push(favoriteSet)
    items.attrib.activeItemSet = '2'
    const favoriteXml = serializePobXml(document)
    const date = '2026-11-30T00:00:00Z'
    const buildId = 'fixture-slot-favorite-build'
    const entry = (id: string, raw: string, collectionRoot: 'build' | 'custom') => ({
      schemaVersion: 3, id, collectionRoot, createdAt: date, updatedAt: date,
      item: { format: 'pob2-item', raw }, fingerprint: createHash('sha256').update(raw).digest('hex'),
    })
    const equipmentLibrary = { schemaVersion: 3, updatedAt: date,
      entries: [
        { ...entry('imported-slot-amulet', amulet, 'build'), archived: true, folderId: 'favorite-imports', tags: ['Keep tag'], note: 'Keep note',
          sources: [{ kind: 'pob-import', buildId, pobItemId: '9999', sourceKey: 'fixture:amulet', capturedAt: date, updatedAt: date }] },
        { ...entry('same-content-custom-ring', ring, 'custom'), archived: false, tags: [],
          sources: [{ kind: 'manual', sourceKey: 'fixture:custom', capturedAt: date, updatedAt: date }] },
      ],
      folders: [{ id: 'favorite-imports', name: 'Imported favorites', scope: 'items', collectionRoot: 'build', sortOrder: 0,
        expanded: true, createdAt: date, updatedAt: date }],
    }
    const savedBuild = { id: buildId, name: 'Favorite source Stormweaver', realm: 'global', source: 'pob', createdAt: date,
      updatedAt: date, importedBuildCode: encodeXmlToCode(favoriteXml) }
    const backup = await createSuperPoeBackup({ appVersion: '0.5.6', channel: 'dev', platform: 'win32',
      rendererStorage: { 'pob2-saved-builds': JSON.stringify([savedBuild]) }, main: { equipmentLibrary, marketMonitoring: null },
    })
    writeFileSync(join(dir, 'slot-favorite.spoe-backup'), backup)
    return
  }
  if (process.argv[2] === 'verify-slot-favorite') {
    const load = (file: string) => readFileSync(join(dir, file), 'utf8')
    const before = JSON.parse(load('slot-favorite-before-profile.json'))
    const cold = JSON.parse(load('SuperPoE2 NSH Preview/build-library.v1.json'))
    const original = await parseSuperPoeBuildFile(load('slot-favorite-before.spoe'))
    const buildId = original.envelope.data.id
    assert.equal(buildId, 'fixture-slot-favorite-build')
    const source = (itemId: string, slotName: string) => ({ kind: 'equipment-favorite', buildId, equipmentSetId: '2', itemId, slotName })
    const created = cold.buildEquipment.find((entry) => entry.id !== 'imported-slot-amulet')
    assert.ok(created && created.id !== '9998')
    const build = PobBuildObject.fromXml(original.xml)
    assert.equal(created.item.raw, build.getItemRaw('9998'))
    assert.equal(before.buildEquipment[0].item.raw, build.getItemRaw('9999'))
    assert.equal(created.item.fingerprint, createHash('sha256').update(created.item.raw).digest('hex'))
    assert.equal(created.item.fingerprint, before.customEquipment[0].item.fingerprint)
    assert.equal(created.folderId, undefined)
    assert.deepEqual(created.buildSources, [source('9998', 'Ring 1'), source('9998', 'Ring 2')])
    before.buildEquipment[0].buildSources.push(source('9999', 'Amulet'))
    before.buildEquipment.push(created)
    assert.deepEqual(cold, before)
    for (const phase of ['after', 'cold']) {
      const exported = await parseSuperPoeBuildFile(load('slot-favorite-' + phase + '.spoe'))
      assert.equal(exported.envelope.data.id, buildId)
      assert.equal(exported.xml, original.xml)
      assert.equal(exported.envelope.data.pob.contentHash, original.envelope.data.pob.contentHash)
    }
    const backup = await parseSuperPoeBackup(load('slot-favorite-after.spoe-backup'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    assert.equal(equipment.schemaVersion, 7)
    for (const key of ['buildEquipment', 'buildEquipmentTags', 'buildEquipmentNotes', 'archivedBuildEquipment', 'buildFolders']) {
      assert.deepEqual(equipment[key], cold[key], 'Backup changed ' + key)
    }
    console.log('PASS slot favorite: exact PoB raw, one entry per build fingerprint, correct slot references, original XML and existing metadata match')
    return
  }
  if (['build-equipment-fixtures', 'build-equipment-tag-fixtures', 'build-equipment-note-fixtures',
    'build-equipment-archive-fixtures', 'build-equipment-delete-fixtures', 'build-equipment-source-fixtures'].includes(process.argv[2])) {
    const deleteFixture = process.argv[2] === 'build-equipment-delete-fixtures'
    const sourceFixture = process.argv[2] === 'build-equipment-source-fixtures'
    const archiveSelected = deleteFixture || sourceFixture
    const archiveFixture = archiveSelected || process.argv[2] === 'build-equipment-archive-fixtures'
    const date = '2026-11-30T00:00:00Z'
    const buildId = 'build-equipment-fixture'
    const buildName = 'Equipment source Stormweaver'
    const raw = (name: string, mana: number) => ['Rarity: RARE', name, 'Amethyst Ring', 'Item Level: 75',
      'LevelReq: 20', 'Implicits: 0', '+' + mana + ' to maximum Mana'].join('\n')
    const pob = (id: string) => ({ kind: 'pob-import', buildId, pobItemId: id })
    const favorite = { kind: 'equipment-favorite', buildId: 'not-restored-build', equipmentSetId: '2', itemId: '17', slotName: 'Ring 2' }
    const folder = (id: string, name: string, parentId?: string, sortOrder = 0, collectionRoot = 'build') => ({
      id, name, ...(parentId ? { parentId } : {}), scope: 'items', collectionRoot, sortOrder, expanded: true, createdAt: date, updatedAt: date,
    })
    const localFolder = folder('shared-root', 'Local build collection')
    const original = folder('build-original', 'Original loadout', localFolder.id)
    const imported = folder('build-imported', 'Imported loadout', localFolder.id, 1)
    const deep = folder('build-deep', 'Rings', imported.id)
    const outer = folder('build-outer', 'Other build collection', undefined, 1)
    const custom = [folder(localFolder.id, 'Separate custom collection', undefined, 0, 'custom'),
      folder('custom-only', 'Custom-only parent', undefined, 1, 'custom')]
    const entry = (id: string, text: string, references: Array<ReturnType<typeof pob> | typeof favorite>, folderId?: string) => ({
      schemaVersion: 3, id, collectionRoot: 'build', archived: false, tags: [], createdAt: date, updatedAt: date,
      ...(folderId ? { folderId } : {}),
      item: { format: 'pob2-item', raw: text }, fingerprint: createHash('sha256').update(text).digest('hex'),
      sources: references.map((reference, index) => ({ ...reference, sourceKey: 'fixture:' + index, capturedAt: date, updatedAt: date })),
    })
    const localReferences = sourceFixture ? [pob('9998'), pob('9997')] : archiveFixture ? [pob('9998'), favorite] : [pob('9998')]
    const local = { ...entry('build-equipment-local', raw('Local build ring', 20), localReferences, original.id),
      tags: process.argv[2] === 'build-equipment-fixtures' ? [] : ['Imported tag'],
      archived: archiveSelected,
      ...(archiveFixture || process.argv[2] === 'build-equipment-note-fixtures' ? { note: 'Imported note' } : {}) }
    const other = { ...entry('build-equipment-new', raw('Imported build ring', 30), [pob('9999'), favorite], deep.id), archived: archiveFixture,
      ...(archiveSelected ? { tags: ['Peer tag'], note: 'Peer note' } : {}) }
    const customTwin = { ...entry(local.id, local.item.raw, [], localFolder.id), collectionRoot: 'custom',
      sources: [{ kind: 'manual', sourceKey: 'fixture:custom', capturedAt: date, updatedAt: date }] }
    const conflict = entry(local.id, raw('Conflicting build ring', 40), [pob('9999')], outer.id)
    const invalid = entry('build-equipment-invalid', raw('Invalid build source ring', 50), [pob('')])
    const fallback = entry('build-equipment-fallback', raw('Fallback build ring', 60), [favorite])
    const incomingFolders = [deep, { ...localFolder, name: 'Conflicting build collection', parentId: outer.id },
      imported, outer, folder('build-cross-parent', 'Cross-root parent', 'custom-only'),
      folder('build-cycle-a', 'Cycle A', 'build-cycle-b'), folder('build-cycle-b', 'Cycle B', 'build-cycle-a')]
    const encode = (entry: { item: { raw: string } }, id: string) => '<Item id="' + id + '">\n' + entry.item.raw + '\n</Item>'
    const duplicate = sourceFixture ? encode(local, '9997') : ''
    const sourceXml = xml.replace('</Items>', encode(local, '9998') + encode(other, '9999') + duplicate + '</Items>')
    assert.notEqual(sourceXml, xml)
    const build = { id: buildId, name: buildName, realm: 'global', source: 'pob', createdAt: date,
      updatedAt: date, importedBuildCode: encodeXmlToCode(sourceXml) }
    for (const [name, entries, folders, rendererStorage] of [
      ['local', archiveSelected ? [local, customTwin] : [local], [localFolder, original, ...custom], { 'pob2-saved-builds': JSON.stringify([build]) }],
      ['incoming', [conflict, other, invalid, { ...fallback, folderId: 'build-cross-parent' }], incomingFolders, {}],
    ] as const) {
      const content = await createSuperPoeBackup({ appVersion: '0.5.6', channel: 'dev', platform: 'win32', rendererStorage,
        main: { equipmentLibrary: { schemaVersion: 3, entries, folders, updatedAt: date }, marketMonitoring: null } })
      writeFileSync(join(dir, 'build-equipment-' + name + '.spoe-backup'), content)
    }
    const projection = ({ id, name, parentId, sortOrder }: ReturnType<typeof folder>) => ({ id, name, ...(parentId ? { parentId } : {}), sortOrder })
    writeFileSync(join(dir, 'build-equipment-expected.json'), JSON.stringify({ buildId, buildName,
      buildFolders: [localFolder, original, imported, outer, deep].map(projection), customFolders: custom.map(projection),
      items: [local, other, fallback].map(({ id, folderId, item, fingerprint, sources }) => ({
        id, folderId, item: { ...item, fingerprint }, buildSources: sources.map(({ sourceKey, capturedAt, updatedAt, ...reference }) => reference),
      })),
    }))
    return
  }
  if (process.argv[2] === 'build-equipment-folder-order-verify') {
    const load = (file: string) => readFileSync(join(dir, file), 'utf8')
    const before = JSON.parse(load('build-equipment-before-folder-order.json'))
    const cold = JSON.parse(load('SuperPoE2 NSH Preview/build-library.v1.json'))
    const ranks = { 'shared-root': 1, 'build-outer': 0, 'build-original': 1, 'build-imported': 0 }
    for (const [id, rank] of Object.entries(ranks)) {
      const folder = before.buildFolders.find((entry) => entry.id === id)
      assert.ok(folder)
      assert.equal(folder.sortOrder, 1 - rank)
      folder.sortOrder = rank
    }
    assert.deepEqual(cold, before)
    const backup = await parseSuperPoeBackup(load('library-folder-order-after.spoe-backup'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    assert.equal(equipment.schemaVersion, 4)
    for (const key of ['buildFolders', 'buildEquipment', 'customFolders']) {
      assert.deepEqual(equipment[key], before[key], 'Backup changed ' + key)
    }
    console.log('PASS folder order profile: only the four selected sibling sortOrder fields changed; hierarchy, equipment and v4 backup match')
    return
  }
  if (process.argv[2] === 'build-equipment-folder-move-verify') {
    const load = (file: string) => readFileSync(join(dir, file), 'utf8')
    const before = JSON.parse(load('build-equipment-before-folder-move.json'))
    const cold = JSON.parse(load('SuperPoE2 NSH Preview/build-library.v1.json'))
    const folder = before.buildFolders.find(({ id }) => id === 'build-imported')
    assert.equal(folder?.parentId, 'shared-root')
    assert.equal(folder.sortOrder, 1)
    assert.equal(before.buildFolders.find(({ id }) => id === 'build-deep')?.parentId, folder.id)
    assert.equal(before.buildEquipment.find(({ id }) => id === 'build-equipment-local')?.folderId, folder.id)
    assert.equal(before.buildEquipment.find(({ id }) => id === 'build-equipment-new')?.folderId, 'build-deep')
    folder.parentId = 'build-outer'
    folder.sortOrder = 0
    assert.deepEqual(cold, before)
    const backup = await parseSuperPoeBackup(load('library-folder-move-after.spoe-backup'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    assert.equal(equipment.schemaVersion, 4)
    for (const key of ['buildFolders', 'buildEquipment', 'customFolders']) {
      assert.deepEqual(equipment[key], before[key], 'Backup changed ' + key)
    }
    console.log('PASS folder move profile: only the moved folder parent and sort order changed; descendants, equipment memberships, both roots and original builds match')
    return
  }
  if (process.argv[2] === 'build-equipment-source-verify') {
    const load = (file: string) => readFileSync(join(dir, file), 'utf8')
    const before = JSON.parse(load('build-equipment-before-source-removal.json'))
    const cold = JSON.parse(load('SuperPoE2 NSH Preview/build-library.v1.json'))
    const id = 'build-equipment-local'
    const selected = before.buildEquipment.find((item) => item.id === id)
    assert.ok(selected)
    assert.deepEqual(selected.buildSources, ['9998', '9997'].map((pobItemId) => ({
      kind: 'pob-import', buildId: 'build-equipment-fixture', pobItemId,
    })))
    assert.equal(selected.folderId, 'build-original')
    assert.deepEqual(before.buildEquipmentTags[id], ['Imported tag'])
    assert.equal(before.buildEquipmentNotes[id], 'Imported note')
    assert.ok(before.archivedBuildEquipment.includes(id))
    selected.buildSources = selected.buildSources.slice(1)
    assert.deepEqual(cold, before)

    const original = await parseSuperPoeBuildFile(load('library-remove-source-before.spoe'))
    assert.match(original.xml, /<Item id="9998">\s*Rarity: RARE\s*Local build ring/)
    assert.match(original.xml, /<Item id="9997">\s*Rarity: RARE\s*Local build ring/)
    assert.equal(original.envelope.data.id, 'build-equipment-fixture')
    for (const phase of ['after', 'cold']) {
      const exported = await parseSuperPoeBuildFile(load('library-remove-source-' + phase + '.spoe'))
      assert.equal(exported.xml, original.xml)
      assert.equal(exported.envelope.data.id, original.envelope.data.id)
      assert.equal(exported.envelope.data.pob.contentHash, original.envelope.data.pob.contentHash)
    }
    const backup = await parseSuperPoeBackup(load('library-remove-source-after.spoe-backup'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    assert.equal(equipment.schemaVersion, 7)
    for (const key of ['buildEquipment', 'buildEquipmentTags', 'buildEquipmentNotes', 'archivedBuildEquipment', 'buildFolders']) {
      assert.deepEqual(equipment[key], before[key], 'Backup changed ' + key)
    }
    console.log('PASS source removal: only the selected PoB reference was removed; equipment, remaining source, metadata and the original build match')
    return
  }
  if (process.argv[2] === 'build-equipment-delete-verify') {
    const load = (file: string) => readFileSync(join(dir, file), 'utf8')
    const before = JSON.parse(load('build-equipment-before-item-delete.json'))
    const after = JSON.parse(load('SuperPoE2 NSH Preview/build-library.v1.json'))
    const target = 'build-equipment-local'
    const selected = before.buildEquipment.find(({ id }) => id === target)
    const twin = before.customEquipment.find(({ id }) => id === target)
    assert.ok(selected && twin)
    assert.equal(selected.folderId, 'build-original')
    assert.equal(selected.buildSources.length, 2)
    assert.deepEqual(twin.item, selected.item)
    assert.deepEqual(before.archivedBuildEquipment, [target, 'build-equipment-new'])
    assert.deepEqual(before.buildEquipmentTags[target], ['Imported tag'])
    assert.equal(before.buildEquipmentNotes[target], 'Imported note')
    const expected = { ...before, buildEquipment: before.buildEquipment.filter(({ id }) => id !== target),
      buildEquipmentTags: { 'build-equipment-new': ['Peer tag'] }, buildEquipmentNotes: { 'build-equipment-new': 'Peer note' },
      archivedBuildEquipment: ['build-equipment-new'] }
    assert.deepEqual(after, expected)

    const originalBuild = await parseSuperPoeBuildFile(load('library-delete-before.spoe'))
    assert.match(originalBuild.xml, /<Item id="9998">\s*Rarity: RARE\s*Local build ring/)
    assert.equal(originalBuild.envelope.data.id, 'build-equipment-fixture')
    for (const phase of ['after', 'cold']) {
      const build = await parseSuperPoeBuildFile(load('library-delete-' + phase + '.spoe'))
      assert.equal(build.xml, originalBuild.xml)
      assert.equal(build.envelope.data.id, originalBuild.envelope.data.id)
      assert.equal(build.envelope.data.pob.contentHash, originalBuild.envelope.data.pob.contentHash)
    }
    const backup = await parseSuperPoeBackup(load('library-delete-after.spoe-backup'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 7)
    for (const key of ['buildEquipment', 'buildEquipmentTags', 'buildEquipmentNotes', 'archivedBuildEquipment', 'buildFolders']) {
      assert.deepEqual(equipment[key], expected[key], 'Backup changed ' + key)
    }
    assert.deepEqual(equipment.custom, before.customEquipment)
    console.log('PASS item deletion: only selected build entry and metadata were removed; same-ID custom equipment, other equipment and the source PoB XML match')
    return
  }
  if (process.argv[2] === 'build-equipment-archive-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('build-equipment-before-archive.json')
    const archived = profile('build-equipment-archived.json')
    const active = profile('build-equipment-unarchived.json')
    const { referenceSites: _restoredSites, ...afterConflict } = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    assert.deepEqual(before.archivedBuildEquipment, ['build-equipment-new'])
    assert.deepEqual(before.buildEquipmentTags, { 'build-equipment-local': ['Imported tag'] })
    assert.deepEqual(before.buildEquipmentNotes, { 'build-equipment-local': 'Imported note' })
    assert.equal(before.buildEquipment.find(({ id }) => id === 'build-equipment-local')?.folderId, 'build-original')
    assert.equal(before.buildEquipment.find(({ id }) => id === 'build-equipment-local')?.buildSources.length, 2)
    const archivedIds = ['build-equipment-local', 'build-equipment-new']
    assert.deepEqual(archived, { ...before, archivedBuildEquipment: archivedIds })
    assert.deepEqual(active, before)
    // Restoring a full backup also materializes the default reference sites.
    const { referenceSites: _priorSites, ...beforeConflict } = active
    assert.deepEqual(afterConflict, beforeConflict)
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'build-equipment-archive.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    const restored = profile('archive-restore/SuperPoE2 NSH Preview/build-library.v1.json')
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 7)
    for (const key of ['archivedBuildEquipment', 'buildEquipmentTags', 'buildEquipmentNotes', 'buildEquipment', 'buildFolders', 'customFolders']) {
      assert.deepEqual(equipment[key], archived[key], 'Export changed ' + key)
      assert.deepEqual(restored[key], archived[key], 'Restore changed ' + key)
    }
    console.log('PASS equipment archive: only archive status changed; folders, tags, note, PoB text and both source references match')
    return
  }
  if (process.argv[2] === 'build-equipment-note-verify') {
    const profile = (path: string) => JSON.parse(readFileSync(join(dir, path), 'utf8'))
    const before = profile('build-equipment-before-note.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    assert.deepEqual(before.buildEquipmentTags, { 'build-equipment-local': ['Imported tag'] })
    assert.deepEqual(before.buildEquipmentNotes, { 'build-equipment-local': 'Imported note' })
    const notes = { 'build-equipment-local': 'Use for Spark.\nKeep the mana roll.' }
    assert.deepEqual(cold, { ...before, buildEquipmentNotes: notes })
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'build-equipment-note.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as { format: string; schemaVersion: number; buildEquipment: unknown;
      buildEquipmentTags: unknown; buildEquipmentNotes: unknown }
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 6)
    assert.deepEqual(equipment.buildEquipmentNotes, notes)
    assert.deepEqual(equipment.buildEquipmentTags, before.buildEquipmentTags)
    assert.deepEqual(equipment.buildEquipment, before.buildEquipment)
    const restored = profile('note-restore/SuperPoE2 NSH Preview/build-library.v1.json')
    assert.deepEqual(restored.buildEquipmentNotes, notes)
    assert.deepEqual(restored.buildEquipmentTags, before.buildEquipmentTags)
    assert.deepEqual(restored.buildEquipment, before.buildEquipment)
    assert.deepEqual(restored.buildFolders, before.buildFolders)
    console.log('PASS equipment note: only note metadata changed; tags, PoB text, fingerprints, source references and folders match after cold start and v6 recovery')
    return
  }
  if (process.argv[2] === 'build-equipment-tag-verify') {
    const profile = (path: string) => JSON.parse(readFileSync(join(dir, path), 'utf8'))
    const before = profile('build-equipment-before-tags.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    assert.deepEqual(before.buildEquipmentTags, { 'build-equipment-local': ['Imported tag'] })
    const tags = { 'build-equipment-local': ['Mana, budget', 'Spark'] }
    assert.deepEqual(cold, { ...before, buildEquipmentTags: tags })
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'build-equipment-tags.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as { format: string; schemaVersion: number; buildEquipment: unknown; buildEquipmentTags: unknown }
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 5)
    assert.deepEqual(equipment.buildEquipmentTags, tags)
    assert.deepEqual(equipment.buildEquipment, before.buildEquipment)
    const restored = profile('tag-restore/SuperPoE2 NSH Preview/build-library.v1.json')
    assert.deepEqual(restored.buildEquipmentTags, tags)
    assert.deepEqual(restored.buildEquipment, before.buildEquipment)
    assert.deepEqual(restored.buildFolders, before.buildFolders)
    console.log('PASS equipment tags: only tag metadata changed; original items and folders match, including after v5 backup restore')
    return
  }
  if (process.argv[2] === 'build-equipment-folder-delete-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('build-equipment-before-delete.json')
    const afterNested = profile('build-equipment-after-nested-delete.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const direct = before.buildEquipment.find((item) => item.id === 'build-equipment-local')
    assert.equal(direct?.folderId, 'build-imported')
    assert.equal(before.buildEquipment.find((item) => item.id === 'build-equipment-new')?.folderId, 'build-deep')
    before.buildFolders = before.buildFolders.filter((folder) => folder.id !== 'build-imported')
    const rings = before.buildFolders.find((folder) => folder.id === 'build-deep')
    assert.equal(rings.parentId, 'build-imported')
    rings.parentId = 'shared-root'
    rings.sortOrder = 1
    direct.folderId = 'shared-root'
    assert.deepEqual(afterNested, before)

    before.buildFolders = before.buildFolders.filter((folder) => folder.id !== 'shared-root')
    delete before.buildFolders.find((folder) => folder.id === 'build-original').parentId
    delete rings.parentId
    rings.sortOrder = 2
    delete direct.folderId
    assert.deepEqual(cold, before)
    console.log('PASS delete profile: only the chosen folders were removed; direct children and equipment moved up, and remaining memberships, PoB data and custom folders match exactly')
    return
  }
  if (process.argv[2] === 'build-equipment-folder-rename-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('build-equipment-before-rename.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const folder = before.buildFolders.find((entry) => entry.id === 'shared-root')
    assert.equal(folder?.name, 'Local build collection')
    const child = before.buildFolders.find((entry) => entry.id === 'build-imported')
    const grandchild = before.buildFolders.find((entry) => entry.id === 'build-deep')
    assert.equal(child?.parentId, folder.id)
    assert.equal(grandchild?.parentId, child.id)
    assert.equal(before.buildEquipment.find((item) => item.id === 'build-equipment-new')?.folderId, grandchild.id)
    assert.equal(before.customFolders.find((entry) => entry.id === folder.id)?.name, 'Separate custom collection')
    folder.name = 'Renamed build collection'
    assert.deepEqual(cold, before)
    console.log('PASS rename profile: only the name of shared-root in the build library changed; all directory IDs, descendant links, sort orders and equipment match exactly')
    return
  }
  if (process.argv[2] === 'build-equipment-folder-create-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('build-equipment-before-create.json')
    const created = profile('build-equipment-after-create.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const [parent, child] = created.buildFolders.slice(before.buildFolders.length)
    const rootOrder = Math.max(...before.buildFolders.filter((folder) => !folder.parentId).map((folder) => folder.sortOrder))
    assert.deepEqual(parent, { id: parent.id, name: 'Workshop', sortOrder: rootOrder + 1 })
    assert.deepEqual(child, { id: child.id, name: 'Trial rings', parentId: parent.id, sortOrder: 0 })
    assert.notEqual(child.id, parent.id)
    before.buildFolders.push(parent, child)
    assert.deepEqual(created, before)
    const ring = before.buildEquipment.find((item) => item.id === 'build-equipment-local')
    assert.equal(ring?.folderId, 'build-original')
    ring.folderId = child.id
    assert.deepEqual(cold, before)
    console.log('PASS folder profile: added Workshop / Trial rings, then moved only the selected item to the new child; other data match exactly')
    return
  }
  if (process.argv[2] === 'build-equipment-move-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('build-equipment-before-move.json')
    const atRoot = profile('build-equipment-at-root.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const ring = before.buildEquipment.find((item) => item.id === 'build-equipment-new')
    assert.equal(ring?.folderId, 'build-deep')
    assert.equal(ring.buildSources.length, 2)
    delete ring.folderId
    assert.deepEqual(atRoot, before)
    ring.folderId = 'build-original'
    assert.deepEqual(cold, before)
    console.log('PASS move profile: only folderId changed (build-deep → root → build-original); PoB text, fingerprint, source references and other data match exactly')
    return
  }
  if (process.argv[2] === 'build-equipment-export-verify') {
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'build-equipment-export.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as { format: string; schemaVersion: number; favorites: unknown[];
      buildEquipment: Array<{ id: string; folderId?: string; item: { format: string; raw: string; fingerprint: string }; buildSources: unknown[] }>;
      buildFolders: unknown[]; customFolders: unknown[] }
    const expected = JSON.parse(readFileSync(join(dir, 'build-equipment-expected.json'), 'utf8'))
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 4)
    assert.deepEqual(equipment.favorites, [])
    assert.deepEqual(equipment.buildFolders, expected.buildFolders)
    assert.deepEqual(equipment.customFolders, expected.customFolders)
    assert.deepEqual(equipment.buildEquipment.map(({ id, folderId, item: { format, raw, fingerprint }, buildSources }) => ({
      id, ...(folderId ? { folderId } : {}), item: { format, raw, fingerprint }, buildSources,
    })), expected.items)
    const builds = JSON.parse(backup.data.rendererStorage['pob2-saved-builds']!)
    assert.deepEqual(builds.map(({ id, name }) => [id, name]), [[expected.buildId, expected.buildName]])
    assert.match(decodeBuildCode(builds[0].importedBuildCode).xml, /Item id="9999"/)
    console.log('PASS native v4 backup: exact build equipment, folder membership, isolated roots and original build ID')
    return
  }
  if (process.argv[2] === 'custom-equipment-fixtures') {
    const capturedAt = '2026-11-30T00:00:00Z'
    const fingerprint = (raw: string) => createHash('sha256').update(raw).digest('hex')
    const raw = (name: string, mana: number) => ['Rarity: RARE', name, 'Amethyst Ring', 'Item Level: 75',
      'LevelReq: 20', 'Implicits: 0', '+' + mana + ' to maximum Mana'].join('\n')
    const folder = (id: string, name: string, parentId?: string) => ({ id, name, ...(parentId ? { parentId } : {}), scope: 'items',
      collectionRoot: 'custom', sortOrder: 0, expanded: true, createdAt: capturedAt, updatedAt: capturedAt })
    const entry = (id: string, text: string, folderId?: string) => ({ schemaVersion: 3, id, collectionRoot: 'custom', archived: false,
      item: { format: 'pob2-item', raw: text }, fingerprint: fingerprint(text), tags: [], ...(folderId ? { folderId } : {}),
      createdAt: capturedAt, updatedAt: capturedAt,
      sources: [{ kind: 'manual', sourceKey: 'manual:' + id, capturedAt, updatedAt: capturedAt }] })
    const localFolder = folder('local-rings', 'Local collection')
    const originalFolder = folder('local-original', 'Original', localFolder.id)
    const importedFolder = folder('new-valuables', 'Imported collection', localFolder.id)
    const deepFolder = folder('new-deep', 'Rings', importedFolder.id)
    const outerFolder = folder('new-outer', 'Other collection')
    const local = entry('electron-custom-local', raw('Local custom ring', 20), originalFolder.id)
    const other = entry('electron-custom-new', raw('Imported custom ring', 30), deepFolder.id)
    const fallback = entry('electron-custom-fallback', raw('Fallback custom ring', 60))
    const incoming = [entry(local.id, raw('Conflicting custom ring', 40), outerFolder.id),
      { ...local, id: 'electron-custom-alias', folderId: outerFolder.id }, other,
      { ...entry('electron-custom-invalid', raw('Tampered custom ring', 50)), fingerprint: '0'.repeat(64) },
      { ...fallback, folderId: 'orphan' }]
    const incomingFolders = [deepFolder, { ...localFolder, name: 'Conflicting collection', parentId: outerFolder.id },
      importedFolder, outerFolder, folder('cycle-a', 'Cycle A', 'cycle-b'), folder('cycle-b', 'Cycle B', 'cycle-a'),
      folder('orphan', 'Orphan', 'missing-parent')]
    for (const [name, entries, folders] of [['local', [local], [localFolder, originalFolder]], ['incoming', incoming, incomingFolders]] as const) {
      const backup = await createSuperPoeBackup({ appVersion: '0.5.6', channel: 'dev', platform: 'win32', rendererStorage: {},
        main: { equipmentLibrary: { schemaVersion: 3, entries, folders, updatedAt: capturedAt }, marketMonitoring: null } })
      writeFileSync(join(dir, 'custom-' + name + '.spoe-backup'), backup)
    }
    writeFileSync(join(dir, 'custom-expected.json'), JSON.stringify([local, other, fallback]))
    writeFileSync(join(dir, 'custom-expected-folders.json'), JSON.stringify([localFolder, originalFolder, importedFolder, outerFolder, deepFolder]))
    return
  }
  if (process.argv[2] === 'custom-equipment-export-verify') {
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'custom-export.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as { format: string; schemaVersion: number; favorites: unknown[];
      custom: Array<{ id: string; folderId?: string; item: { raw: string; fingerprint: string } }>;
      customFolders: Array<{ id: string; name: string; parentId?: string; sortOrder: number }> }
    const expected = JSON.parse(readFileSync(join(dir, 'custom-expected.json'), 'utf8'))
    const folders = JSON.parse(readFileSync(join(dir, 'custom-expected-folders.json'), 'utf8'))
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 2)
    assert.deepEqual(equipment.favorites, [])
    assert.deepEqual(equipment.custom.map(({ id, folderId, item }) => [id, folderId, item.raw, item.fingerprint]),
      expected.map(({ id, folderId, item, fingerprint }) => [id, folderId, item.raw, fingerprint]))
    assert.deepEqual(equipment.customFolders, folders.map(({ id, name, parentId, sortOrder }) => ({ id, name, ...(parentId ? { parentId } : {}), sortOrder })))
    console.log('PASS custom NSH backup: exact PoB items, verified fingerprints and custom folder hierarchy')
    return
  }
  if (process.argv[2] === 'wegame-verify') {
    const { envelope, xml: imported } = await parseSuperPoeBuildFile(readFileSync(join(dir, 'wegame.spoe'), 'utf8'))
    assert.equal(envelope.data.metadata.source, 'wegame')
    assert.equal(envelope.data.metadata.realm, 'cn')
    assert.equal(envelope.data.metadata.sourceUrl, 'https://www.wegame.com.cn/helper/poe2/#/share/' + 'A'.repeat(64))
    assert.ok(imported.includes(unknown))
    console.log('PASS shared .spoe parser: WeGame source, China realm, SHA-256 and original PoB XML')
    return
  }
  if (process.argv[2] === 'market-notes-backup-fixtures') {
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'market-notes.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as {
      format: string; schemaVersion: number; marketFavoriteNotes: Record<string, Record<string, string>>;
      marketFolderMemberships: Record<string, Record<string, string>>;
    }
    const profile = JSON.parse(readFileSync(join(dir, 'favorite-notes-saved-profile.json'), 'utf8'))
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 11)
    assert.deepEqual(equipment.marketFavoriteNotes, {
      cn: { 'favorite-shared-id': 'Use for Spark.\n  Keep the mana roll.' },
      global: { 'favorite-shared-id': 'Keep this Global ring.' },
    })
    assert.deepEqual(equipment.marketFolderMemberships, profile.marketFolderMemberships)
    const invalid = {
      'wrong-realm': { ...equipment, marketFavoriteNotes: { ...equipment.marketFavoriteNotes, global: { 'fixture-legacy': 'Wrong realm' } } },
      'noncanonical': { ...equipment, marketFavoriteNotes: { cn: { 'favorite-shared-id': 'Unnormalized\r\nNote' } } },
      'wrong-version': { ...equipment, schemaVersion: 10 },
    }
    for (const [name, payload] of Object.entries(invalid)) {
      const content = await createSuperPoeBackup({ ...backup.writtenBy,
        rendererStorage: { ...backup.data.rendererStorage, 'pob2-language': 'ko-KR' },
        main: { ...backup.data.main, equipmentLibrary: payload },
      })
      await parseSuperPoeBackup(content)
      writeFileSync(join(dir, 'market-notes-' + name + '.spoe-backup'), content)
    }
    console.log('PASS v11 market notes payload: both realm notes and exact memberships; valid-hash invalid fixtures ready')
    return
  }
  if (process.argv[2] === 'market-notes-backup-verify') {
    const read = async (file: string) => parseSuperPoeBackup(readFileSync(join(dir, file), 'utf8'))
    const before = await read('market-notes.spoe-backup')
    const after = await read('market-notes-recovered.spoe-backup')
    assert.deepEqual(after.data.main, before.data.main)
    assert.deepEqual(after.data.rendererStorage, before.data.rendererStorage)
    console.log('PASS cold v11 re-export: notes, folders, favorites and other backup data match')
    return
  }
  if (process.argv[2] === 'market-tags-backup-fixtures') {
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'market-tags.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as {
      format: string; schemaVersion: number; marketFavoriteTags: Record<string, Record<string, string[]>>;
      marketFolderMemberships: Record<string, Record<string, string>>;
    }
    const profile = JSON.parse(readFileSync(join(dir, 'favorite-tags-saved-profile.json'), 'utf8'))
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 10)
    assert.deepEqual(equipment.marketFavoriteTags, { cn: { 'favorite-shared-id': ['Mana, budget', 'Spark'] } })
    assert.deepEqual(equipment.marketFolderMemberships, profile.marketFolderMemberships)
    const invalid = {
      'wrong-realm': { ...equipment, marketFavoriteTags: { ...equipment.marketFavoriteTags, global: { 'fixture-legacy': ['Spark'] } } },
      'noncanonical': { ...equipment, marketFavoriteTags: { cn: { 'favorite-shared-id': ['Spark', 'Spark'] } } },
      'wrong-version': { ...equipment, schemaVersion: 9 },
    }
    for (const [name, payload] of Object.entries(invalid)) {
      const content = await createSuperPoeBackup({ ...backup.writtenBy,
        rendererStorage: { ...backup.data.rendererStorage, 'pob2-language': 'ko-KR' },
        main: { ...backup.data.main, equipmentLibrary: payload },
      })
      await parseSuperPoeBackup(content)
      writeFileSync(join(dir, 'market-tags-' + name + '.spoe-backup'), content)
    }
    console.log('PASS v10 market tags payload: scoped tags and original memberships; valid-hash invalid fixtures ready')
    return
  }
  if (process.argv[2] === 'market-tags-backup-verify') {
    const read = async (file: string) => parseSuperPoeBackup(readFileSync(join(dir, file), 'utf8'))
    const before = await read('market-tags.spoe-backup')
    const after = await read('market-tags-recovered.spoe-backup')
    assert.deepEqual(after.data.main, before.data.main)
    assert.deepEqual(after.data.rendererStorage, before.data.rendererStorage)
    console.log('PASS cold v10 re-export: tags, folders, favorites and other backup data match')
    return
  }
  if (process.argv[2] === 'market-archive-backup-fixtures') {
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'market-archive.spoe-backup'), 'utf8'))
    const { archivedMarketFavorites, ...equipment } = backup.data.main.equipmentLibrary as {
      format: string; schemaVersion: number; favorites: { realm: string; listingId: string }[];
      archivedMarketFavorites: Record<string, string[]>; marketFolders: Record<string, { id: string }[]>; marketFolderMemberships: unknown;
    }
    const profile = JSON.parse(readFileSync(join(dir, 'favorite-archive-saved-profile.json'), 'utf8'))
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 9)
    assert.deepEqual(archivedMarketFavorites, { cn: ['favorite-shared-id'] })
    assert.deepEqual(archivedMarketFavorites, profile.archivedMarketFavorites)
    const byId = (folders: { id: string }[]) => Object.fromEntries(folders.map((folder) => [folder.id, folder]))
    assert.deepEqual(Object.keys(equipment.marketFolders).sort(), Object.keys(profile.marketFolders).sort())
    for (const realm of Object.keys(equipment.marketFolders)) {
      assert.deepEqual(byId(equipment.marketFolders[realm]), byId(profile.marketFolders[realm]))
    }
    assert.deepEqual(equipment.marketFolderMemberships, profile.marketFolderMemberships)
    assert.deepEqual(equipment.favorites.map(({ realm, listingId }) => [realm, listingId]), [
      ['cn', 'favorite-shared-id'], ['cn', 'fixture-legacy'], ['global', 'favorite-shared-id'],
    ])
    const legacy = await createSuperPoeBackup({ ...backup.writtenBy, rendererStorage: backup.data.rendererStorage,
      main: { ...backup.data.main, equipmentLibrary: { ...equipment, schemaVersion: 8 } },
    })
    writeFileSync(join(dir, 'market-archive-legacy-v8.spoe-backup'), legacy)
    const invalid = await createSuperPoeBackup({ ...backup.writtenBy,
      rendererStorage: { ...backup.data.rendererStorage, 'pob2-language': 'ko-KR' },
      main: { ...backup.data.main, equipmentLibrary: { ...equipment,
        archivedMarketFavorites: { ...archivedMarketFavorites, global: ['fixture-legacy'] } } },
    })
    await parseSuperPoeBackup(invalid) // The envelope hash is valid; only the realm reference is invalid.
    writeFileSync(join(dir, 'market-archive-invalid.spoe-backup'), invalid)
    console.log('PASS v9 market archive payload: scoped archive flag, exact folders and memberships; v8 and wrong-realm fixtures ready')
    return
  }
  if (process.argv[2] === 'market-archive-backup-verify') {
    const read = async (file: string) => parseSuperPoeBackup(readFileSync(join(dir, file), 'utf8'))
    const before = await read('market-archive.spoe-backup')
    const after = await read('market-archive-recovered.spoe-backup')
    assert.deepEqual(after.data.main, before.data.main)
    assert.deepEqual(after.data.rendererStorage, before.data.rendererStorage)
    console.log('PASS cold v9 re-export: archive state, realm folders, memberships and other backup data match')
    return
  }
  if (process.argv[2] === 'market-favorite-delete-verify') {
    const read = async (file: string) => parseSuperPoeBackup(readFileSync(join(dir, file), 'utf8'))
    const before = await read('market-folders.spoe-backup')
    const after = await read('market-favorite-delete-recovered.spoe-backup')
    const equipment = before.data.main.equipmentLibrary as { schemaVersion: number;
      favorites: { realm: string; listingId: string }[]; marketFolderMemberships: Record<string, Record<string, string>> }
    assert.equal(equipment.schemaVersion, 8)
    const kept = equipment.favorites.filter(({ realm, listingId }) => realm !== 'global' || listingId !== 'favorite-shared-id')
    assert.equal(kept.length, equipment.favorites.length - 1)
    const { global, ...marketFolderMemberships } = equipment.marketFolderMemberships
    assert.deepEqual(Object.keys(global), ['favorite-shared-id'])
    assert.deepEqual(after.data.main, { ...before.data.main, equipmentLibrary: { ...equipment, favorites: kept, marketFolderMemberships } })
    assert.deepEqual(after.data.rendererStorage, before.data.rendererStorage)
    console.log('PASS v8 favorite deletion backup: only the selected Global listing and membership are absent')
    return
  }
  if (process.argv[2] === 'market-folder-backup-fixtures') {
    const text = readFileSync(join(dir, 'market-folders.spoe-backup'), 'utf8')
    const backup = await parseSuperPoeBackup(text)
    const legacy = await parseSuperPoeBackup(readFileSync(join(dir, 'equipment.spoe-backup'), 'utf8'))
    const { marketFolders, marketFolderMemberships, ...base } = backup.data.main.equipmentLibrary as {
      format: string; schemaVersion: number; favorites: unknown[];
      marketFolders: Record<'cn' | 'global', { id: string; name: string; parentId?: string }[]>;
      marketFolderMemberships: Record<'cn' | 'global', Record<string, string>>;
    }
    assert.equal(base.format, 'superpoe-nsh-equipment')
    assert.equal(base.schemaVersion, 8)
    assert.deepEqual({ ...base, format: 'superpoe-nsh-market-favorites', schemaVersion: 1 }, legacy.data.main.equipmentLibrary)
    const profile = JSON.parse(readFileSync(join(dir, 'SuperPoE2 NSH Preview/build-library.v1.json'), 'utf8'))
    assert.deepEqual(marketFolders, profile.marketFolders)
    assert.deepEqual(marketFolderMemberships, profile.marketFolderMemberships)
    const globalRings = marketFolders.global.find(({ name }) => name === 'Global rings')!
    const chinaRings = marketFolders.cn.find(({ name }) => name === 'China rings')!
    const foreignParent = marketFolders.global.find(({ name }) => name === 'Global collection')!
    assert.deepEqual(marketFolderMemberships, {
      cn: { 'favorite-shared-id': chinaRings.id }, global: { 'favorite-shared-id': globalRings.id },
    })
    assert.doesNotMatch(text, /fixture-secret|POESESSID|localhost|127\.0\.0\.1/)
    const payload = { ...base, marketFolders, marketFolderMemberships }
    for (const [kind, equipmentLibrary] of [
      ['foreign-membership', { ...payload, marketFolderMemberships: { ...marketFolderMemberships, cn: { 'favorite-shared-id': globalRings.id } } }],
      ['foreign-parent', { ...payload, marketFolders: { ...marketFolders, cn: marketFolders.cn.map((folder) =>
        folder.id === chinaRings.id ? { ...folder, parentId: foreignParent.id } : folder) } }],
    ]) {
      const altered = await createSuperPoeBackup({ ...backup.writtenBy,
        rendererStorage: { ...backup.data.rendererStorage, 'pob2-language': 'ko-KR' }, main: { ...backup.data.main, equipmentLibrary },
      })
      await parseSuperPoeBackup(altered) // Envelope hash is valid; Rust must reject the relationship.
      writeFileSync(join(dir, 'market-folders-' + kind + '.spoe-backup'), altered)
    }
    console.log('PASS market folder v8: exact realm trees, same-listing memberships and v1 favorite records; valid-hash cross-realm fixtures ready')
    return
  }
  if (process.argv[2] === 'market-folder-backup-verify') {
    const read = async (file: string) => parseSuperPoeBackup(readFileSync(join(dir, file), 'utf8'))
    const before = await read('market-folders.spoe-backup')
    const after = await read('market-folders-recovered.spoe-backup')
    assert.deepEqual(after.data.main, before.data.main)
    assert.deepEqual(after.data.rendererStorage, before.data.rendererStorage)
    console.log('PASS market folder backup: cold export matches the original equipment, directory trees, memberships and backup settings')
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
    const raw = equipment.favorites[2].item!.raw.replace('Verified global item', 'Imported Electron ring')
    const entry = (id: string, sources: unknown[], changes: object = {}, itemRaw = raw) => ({ schemaVersion: 3, id,
      fingerprint: createHash('sha256').update(itemRaw).digest('hex'), item: { format: 'pob2-item', raw: itemRaw }, sources,
      collectionRoot: 'market', tags: [], archived: false, createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z', ...changes })
    const market = (realm: 'cn' | 'global', listingId: string, amount: number) => ({ kind: 'market-favorite', realm, listingId,
      queryId: 'legacy-search', leagueId: 'Electron + League', state: 'available', price: { amount, currency: 'exalted', display: amount + ' exalted' },
      sourceUrl: 'https://' + (realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com') + '/trade2/search/poe2/Electron%20%2B%20League/legacy-search?token=fixture-secret#account',
      sourceKey: 'market:' + realm + ':' + listingId, capturedAt: '2026-11-30T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z',
    })
    const folder = (id: string, name: string, sortOrder: number, parentId?: string) => ({
      id, name, sortOrder, ...(parentId === undefined ? {} : { parentId }),
      scope: 'items', collectionRoot: 'market', expanded: true,
      createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z',
    })
    const { collectionRoot: _marketRoot, ...searchFolder } = folder('electron-search-folder', 'Electron search folder', 0)
    const electronEquipment = {
      schemaVersion: 3, updatedAt: '2026-11-30T00:00:00Z', searches: [], folders: [
        folder('electron-market-rings', 'Electron rings', 7, 'electron-market-collection'),
        folder('electron-market-collection', 'Electron collection', 3),
        folder('electron-market-empty', 'Electron empty folder', 9),
        folder('electron-market-orphan', 'Orphan market folder', 1, 'missing-folder'),
        folder('electron-market-cycle-a', 'Market cycle A', 1, 'electron-market-cycle-b'),
        folder('electron-market-cycle-b', 'Market cycle B', 2, 'electron-market-cycle-a'),
        folder('electron-market-cross-scope', 'Cross-scope market folder', 1, 'electron-search-folder'),
        { ...searchFolder, scope: 'searches' },
      ], entries: [
        entry('electron-eligible', [market('cn', 'electron-shared-id', 41), market('global', 'electron-shared-id', 42), market('cn', 'fixture-legacy', 2)],
          { folderId: 'electron-market-rings', tags: ['  Imported market tag  ', '', 'Mana, budget', 'Imported market tag'],
            note: '  Imported Electron note.\r\n  Keep the mana roll.  ' }),
        entry('electron-active-counterpart', [market('cn', 'electron-archived-listing', 44)],
          { folderId: 'electron-market-rings' }, raw.replace('Imported Electron ring', 'Active China counterpart')),
        entry('electron-folder-fallback', [market('global', 'electron-root-id', 43)],
          { folderId: 'electron-market-cross-scope', tags: ['Discarded with invalid tags', 'x'.repeat(65)], note: 'x'.repeat(4001) },
          raw.replace('Imported Electron ring', 'Fallback Electron ring')),
        entry('electron-build-item', [{ kind: 'pob-import' }], { collectionRoot: 'build' }),
        entry('electron-archived', [market('global', 'electron-archived-listing', 51), market('cn', 'favorite-shared-id', 1)],
          { archived: true, folderId: 'electron-market-rings', tags: ['Archived source tag'], note: 'Archived Electron note.' },
          raw.replace('Imported Electron ring', 'Archived Electron ring')),
        entry('electron-foreign', [{ ...market('global', 'electron-foreign-listing', 52), realm: 'cn' }],
          { archived: true, tags: ['Rejected source tag'], note: 'Rejected source note.' }),
        entry('electron-tampered', [market('cn', 'electron-tampered-listing', 53)],
          { archived: true, tags: ['Rejected source tag'], note: 'Rejected source note.', fingerprint: '0'.repeat(64) }),
      ],
    }
    const electronBackup = await createSuperPoeBackup({ ...backup.writtenBy, rendererStorage: {},
      main: { equipmentLibrary: electronEquipment, marketMonitoring: null } })
    writeFileSync(join(dir, 'electron-equipment.spoe-backup'), electronBackup)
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
  if (process.argv[2] === 'prepare-library-tryon' || process.argv[2] === 'prepare-library-apply') {
    const applying = process.argv[2] === 'prepare-library-apply'
    const date = '2026-11-30T00:00:00Z'
    const fixtureXml = xml.replace(/<Skill\b[^>]*>[\s\S]*?<\/Skill>/g, (group) =>
      group.includes('nameSpec="Spark"') ? group.replace('includeInFullDPS="nil"', 'includeInFullDPS="true"') : group)
    const raw = [
      'Rarity: RARE', 'Library Fixture Tide', 'Unset Ring', 'Item Level: 81', 'Implicits: 1',
      'Grants 1 additional Skill Slots', '+250 to maximum Mana', '+150 to maximum Life', '150% increased Lightning Damage',
    ].join('\n')
    const [normalization] = runLuaFixture(fixtureXml, [{ raw }], 'normalizeItem')
    // normalizeItem is wrapped differently from calculate in the sidecar protocol.
    const canonical = normalization.item.raw as string
    let activeXml = fixtureXml
    if (applying) {
      const original = fixtureXml.match(/<ItemSet id="1"[^>]*>[\s\S]*?<\/ItemSet>/)?.[0]
      assert.ok(original)
      activeXml = fixtureXml.replace('</Items>', original.replace('<ItemSet id="1"', '<ItemSet id="2" title="Parallel set"') + '</Items>')
    }
    const build = { id: 'tryon-active-build', name: 'Active Stormweaver', realm: 'global', source: 'pob', createdAt: date,
      updatedAt: date, importedBuildCode: encodeXmlToCode(activeXml) }
    const builds = applying ? [build, { ...build, id: 'tryon-other-build', name: 'Other preserved build', importedBuildCode: encodeXmlToCode(fixtureXml) }] : [build]
    const entry = { schemaVersion: 3, id: 'tryon-library-ring', collectionRoot: 'build', archived: false, tags: [],
      folderId: 'tryon-rings-folder', createdAt: date, updatedAt: date,
      item: { format: 'pob2-item', raw: canonical }, fingerprint: createHash('sha256').update(canonical).digest('hex'),
      sources: [{ kind: 'pob-import', sourceKey: 'fixture:unopened', buildId: 'different-build', pobItemId: '77', capturedAt: date, updatedAt: date }],
    }
    const folders = [{ id: 'tryon-rings-folder', name: 'Try-on rings', scope: 'items', collectionRoot: 'build', sortOrder: 0,
      expanded: true, createdAt: date, updatedAt: date }]
    const backup = await createSuperPoeBackup({ appVersion: '0.5.6', channel: 'dev', platform: 'win32',
      rendererStorage: { 'pob2-saved-builds': JSON.stringify(builds) },
      main: { equipmentLibrary: { schemaVersion: 3, entries: [entry], folders, updatedAt: date }, marketMonitoring: null },
    })
    writeFileSync(join(dir, 'library-tryon.spoe-backup'), backup)
    return
  }
  if (process.argv[2] === 'reference-library-tryon') {
    const before = await parseSuperPoeBuildFile(readFileSync(join(dir, 'library-tryon-before.spoe'), 'utf8'))
    const backup = await parseSuperPoeBackup(readFileSync(join(dir, 'library-tryon.spoe-backup'), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as { entries: Array<{ item: { raw: string } }> }
    const raw = equipment.entries[0].item.raw
    const slots = ['Ring 1', 'Ring 2']
    const comparisons = runLuaFixture(before.xml, slots.map((slotName) => ({
      context: { xml: before.xml }, candidate: { raw, source: 'custom', runeBehavior: 'keep', anointBehavior: 'keep' },
      sourceSlotName: slotName, slotOnlyTooltips: true,
    })), 'compareEquipment')
    const expected = comparisons.map((comparison, index) => {
      assert.equal(comparison.groups.length, 1)
      const slot = comparison.groups[0]
      assert.equal(slot.slotName, slots[index])
      assert.equal(slot.operation, 'equip')
      const metrics = ['FullDPS', 'TotalEHP'].map((key) => {
        const stat = slot.changedStats.find((entry) => entry.key === key && entry.actor === 'player')
        assert.ok(stat && Math.abs(stat.delta) > 1, 'Expected a meaningful ' + key + ' delta')
        return { key, before: stat.baseValue, after: stat.candidateValue, delta: stat.delta }
      })
      const rows = metrics.map(({ key, before, after, delta }) => (key === 'FullDPS' ? 'Full DPS' : 'EHP') + ': '
        + before.toFixed(2) + ' → ' + after.toFixed(2) + ' (' + (delta > 0 ? '+' : '') + delta.toFixed(2) + ')')
      return { slot: slot.slotName, label: slot.slotLabel, replaces: slot.replacedItemName, rows, metrics }
    })
    assert.notDeepEqual(expected[0].rows, expected[1].rows)
    writeFileSync(join(dir, 'library-tryon-reference.json'), JSON.stringify(expected))
    return
  }
  if (process.argv[2] === 'verify-library-apply') {
    const load = (name: string) => readFileSync(join(dir, name), 'utf8')
    const read = (phase: string) => parseSuperPoeBuildFile(load('library-apply-' + phase + '.spoe'))
    const [before, cancelled, applied, cold] = await Promise.all(['before', 'cancel', 'applied', 'cold'].map(read))
    assert.equal(cancelled.xml, before.xml)
    assert.equal(cold.xml, applied.xml)
    assert.equal(cold.envelope.data.id, before.envelope.data.id)
    const original = parsePobXml(before.xml)
    const changed = parsePobXml(applied.xml)
    const items = (document: typeof original) => getPobXmlDirectChildren(document.root, 'Items')[0]
    const activeSet = (document: typeof original) => {
      const section = items(document)
      return getPobXmlDirectChildren(section, 'ItemSet').find(({ attrib }) => attrib.id === (section.attrib.activeItemSet ?? '1'))!
    }
    const slot = (document: typeof original) => getPobXmlDirectChildren(activeSet(document), 'Slot').find(({ attrib }) => attrib.name === 'Ring 2')!
    const newId = slot(changed).attrib.itemId
    assert.notEqual(newId, slot(original).attrib.itemId)
    assert.ok(!getPobXmlDirectChildren(items(original), 'Item').some(({ attrib }) => attrib.id === newId))
    const added = getPobXmlDirectChildren(items(changed), 'Item').find(({ attrib }) => attrib.id === newId)
    assert.ok(added)
    const backup = await parseSuperPoeBackup(load('library-tryon.spoe-backup'))
    const equipment = backup.data.main.equipmentLibrary as { entries: Array<{ item: { raw: string } }> }
    const raw = equipment.entries[0].item.raw
    const compared = PobBuildObject.fromXml(applied.xml)
    assert.equal(compared.getItemRaw(newId)?.trim(), raw.trim())
    compared.dispose()
    // Undo exactly the expected append and slot assignment, then compare the entire XML document.
    items(changed).children.splice(items(changed).children.indexOf(added), 1)
    slot(changed).attrib.itemId = slot(original).attrib.itemId
    assert.equal(serializePobXml(changed), serializePobXml(original))

    const savedBefore = JSON.parse(load('library-apply-before-profile.json'))
    const savedAfter = JSON.parse(load('SuperPoE2 NSH Preview/build-library.v1.json'))
    const buildId = before.envelope.data.id
    assert.equal(decodeBuildCode(savedAfter.builds.find(({ id }) => id === buildId).pob.code).xml, applied.xml)
    const outside = (state: typeof savedBefore) => ({ ...state, builds: state.builds.filter(({ id }) => id !== buildId) })
    assert.deepEqual(outside(savedAfter), outside(savedBefore))

    const session = createActiveBuildSessionFromXml(buildId, before.xml)
    const other = createActiveBuildSessionFromXml(buildId, before.xml)
    try {
      const target = { session, revision: session.revision, itemSetId: activeSet(original).attrib.id, slotName: 'Ring 2', raw }
      assert.throws(() => applyEquipmentTrial(other, target), /build changed/)
      assert.equal(other.object.toXml(), before.xml)
      assert.throws(() => applyEquipmentTrial(session, { ...target, itemSetId: '2' }), /active equipment set/)
      assert.equal(session.object.toXml(), before.xml)
      session.apply({ type: 'set-equipment-slot', itemSetId: target.itemSetId, slotName: 'Ring 2', itemId: '0' })
      const edited = session.object.toXml()
      assert.notEqual(edited, before.xml)
      assert.throws(() => applyEquipmentTrial(session, target), /build changed/)
      assert.equal(session.object.toXml(), edited)
    } finally { session.dispose(); other.dispose() }
    console.log('PASS apply: only Ring 2 changed; other build, equipment set and library unchanged; stale revision, session and wrong set rejected')
    return
  }
  if (process.argv[2] === 'verify-library-tryon') {
    const read = (phase: string) => parseSuperPoeBuildFile(readFileSync(join(dir, 'library-tryon-' + phase + '.spoe'), 'utf8'))
    const before = await read('before')
    for (const phase of ['cancel', 'exit', 'cold']) {
      const after = await read(phase)
      assert.equal(after.xml, before.xml, 'Try-on changed the active XML after ' + phase)
      assert.equal(after.envelope.data.id, before.envelope.data.id)
      assert.equal(after.envelope.data.pob.contentHash, before.envelope.data.pob.contentHash)
    }
    console.log('PASS library try-on: full PoB XML unchanged after cancel, exit and cold reopen')
    return
  }
  if (process.argv[2] === 'reference-agent-equipment') {
    // Use the exact active XML: opening a build can normalize older PoB item text.
    const { xml: fixtureXml } = await parseSuperPoeBuildFile(readFileSync(join(dir, 'agent-equipment-before.spoe'), 'utf8'))
    const slotName = 'Ring 1'
    const makeRing = (name: string, mana: number, life: number) => [
      'Rarity: RARE', name, 'Unset Ring', 'Item Level: 81', 'Implicits: 1',
      'Grants 1 additional Skill Slots', '+' + mana + ' to maximum Mana', '+' + life + ' to maximum Life',
      life + '% increased Lightning Damage',
    ].join('\n')
    const candidates = [makeRing('Fixture Ember', 100, 40), makeRing('Fixture Tide', 250, 150)]
    const comparisons = runLuaFixture(fixtureXml, candidates.map((raw) => ({
      context: { xml: fixtureXml }, candidate: { raw, source: 'custom', runeBehavior: 'keep', anointBehavior: 'keep' },
      sourceSlotName: slotName, slotOnlyTooltips: true,
    })), 'compareEquipment')
    const expected = comparisons.map((comparison, index) => {
      assert.equal(comparison.groups.length, 1)
      const slot = comparison.groups[0]
      assert.equal(slot.slotName, slotName)
      assert.equal(slot.replacedItemName, 'Carrion Spiral, Unset Ring')
      assert.equal(slot.operation, 'equip')
      return {
        name: index === 0 ? 'Fixture Ember' : 'Fixture Tide',
        metrics: ['FullDPS', 'TotalEHP'].map((key) => {
          const stat = slot.changedStats.find((entry: { key: string; actor: string }) => entry.key === key && entry.actor === 'player')
          assert.ok(stat && Math.abs(stat.delta) > 1, 'Expected a meaningful ' + key + ' delta: ' + JSON.stringify({ sort: slot.sort, changed: slot.changedStats.map(({ key, delta }: { key: string; delta: number }) => [key, delta]) }))
          return { key, before: stat.baseValue, after: stat.candidateValue, delta: stat.delta }
        }),
      }
    })
    const rows = ['Comparison slot: ' + slotName, 'Replaces: Carrion Spiral, Unset Ring']
    for (const [index, candidate] of expected.entries()) {
      rows.push('Candidate ' + (index + 1) + ': ' + candidate.name)
      for (const [metricIndex, metric] of candidate.metrics.entries()) {
        assert.equal(metric.before, expected[0].metrics[metricIndex].before)
        const label = metric.key === 'FullDPS' ? 'Full DPS' : 'EHP'
        rows.push(label + ': ' + metric.before.toFixed(2) + ' → ' + metric.after.toFixed(2) + ' (' + (metric.delta > 0 ? '+' : '') + metric.delta.toFixed(2) + ')')
      }
    }
    assert.notEqual(expected[0].metrics[0].after, expected[1].metrics[0].after)
    assert.notEqual(expected[0].metrics[1].after, expected[1].metrics[1].after)
    writeFileSync(join(dir, 'agent-equipment.json'), JSON.stringify({ candidates, slotName, rows, expected }))
    return
  }
  if (process.argv[2] === 'verify-agent-equipment') {
    const input = await parseSuperPoeBuildFile(readFileSync(join(dir, 'agent-equipment-before.spoe'), 'utf8'))
    const output = await parseSuperPoeBuildFile(readFileSync(join(dir, 'agent-equipment-after.spoe'), 'utf8'))
    assert.equal(output.xml, input.xml, 'Comparing equipment must leave the active PoB XML unchanged')
    console.log('Equipment comparison left the active PoB XML unchanged.')
    return
  }
  if (process.argv[2] === 'verify-probes') {
    const input = await parseSuperPoeBuildFile(readFileSync(join(dir, 'probes-before.spoe'), 'utf8'))
    const output = await parseSuperPoeBuildFile(readFileSync(join(dir, 'probes-export.spoe'), 'utf8'))
    assert.equal(output.envelope.data.pob.contentHash, input.envelope.data.pob.contentHash, 'Probes must not change the canonical XML')
    console.log('Native probe report left the full PoB XML unchanged.')
    return
  }
  if (process.argv[2] === 'prepare' || process.argv[2] === 'prepare-agent' || process.argv[2] === 'prepare-agent-skill' || process.argv[2] === 'prepare-agent-equipment') {
    const fixtureXml = process.argv[2] === 'prepare' ? xml : xml.replace(/<Skill\b[^>]*>[\s\S]*?<\/Skill>/g, (group) =>
      group.includes('nameSpec="Spark"') ? group.replace('includeInFullDPS="nil"', 'includeInFullDPS="true"') : group)
    const code = encodeXmlToCode(fixtureXml)
    writeFileSync(join(dir, 'fixture.code'), code)
    const now = new Date().toISOString()
    const file = await createSuperPoeBuildFile({
      id: 'fixture-stormweaver', name: 'Stormweaver file fixture', realm: 'global', source: 'pob',
      tags: ['fixture'], createdAt: now, updatedAt: now, code, xml: fixtureXml, appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    })
    writeFileSync(join(dir, 'fixture.spoe'), file)
    if (process.argv[2] === 'prepare-agent-equipment') return
    if (process.argv[2] === 'prepare-agent-skill') {
      const [attack] = runLuaFixture(fixtureXml, [{ includeConfig: true }])
      const details = attack.SkillDetails
      const active = details?.activeSkills.find((skill: { index: number }) => skill.index === details.activeSkillIndex)
      assert.ok(active?.label.includes('Spark') && active.skillId)
      assert.equal(details.damageSource, 'skill')
      assert.equal(details.actor, 'player')
      assert.equal(details.skillType, 'spell')
      assert.ok(attack.FullSkillDPS.some((row: { groupId: string; skillId: string }) => row.groupId === '10' && row.skillId === active.skillId))
      assert.ok(details.totalDps > 0)
      writeFileSync(join(dir, 'agent-skill.json'), JSON.stringify([
        'Main skill: ' + active.label, 'Skill group: 10', 'Damage source: Skill', 'Damage actor: Player', 'Skill type: Spell',
        'Skill DPS: ' + details.totalDps.toFixed(2), 'Group Full DPS setting: Included', 'Skill in PoB2 Full DPS: Included',
      ]))
      return
    }
    if (process.argv[2] === 'prepare-agent') {
      const [attack, defence] = runLuaFixture(fixtureXml, [{ includeConfig: true }, { characterOnly: true }])
      const stat = (key: string) => defence[key] ?? defence.PowerStats?.[key]
      const format = (n: number | null | undefined, unit = '') => typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) + unit : '—'
      assert.ok(attack.FullDPS > 0 && stat('TotalEHP') > 0, JSON.stringify({ fullDps: attack.FullDPS, ehp: stat('TotalEHP') }))
      const rows = [
        'EHP: ' + format(stat('TotalEHP')),
        'Full DPS: ' + format(attack.FullDPS),
        'Full DPS entries: ' + (attack.FullSkillDPS ?? attack.SkillDPS ?? []).length,
        'Unreserved mana: ' + format(stat('ManaUnreserved')),
        ...['Fire', 'Cold', 'Lightning'].map((type) => {
          const current = stat(type + 'Resist')
          const cap = stat(type + 'ResistMax') ?? stat('Max' + type + 'Resist')
          const gap = Number.isFinite(current) && Number.isFinite(cap) ? Math.max(0, cap - current) : null
          return type + ' resistance: ' + format(current, '%') + ' / ' + format(cap, '%') + ' · gap ' + format(gap, ' pp')
        }),
      ]
      writeFileSync(join(dir, 'agent-health.json'), JSON.stringify(rows))
      return
    }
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
