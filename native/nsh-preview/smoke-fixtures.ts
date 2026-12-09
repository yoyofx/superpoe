import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { decodeBuildCode, encodeBuildCode, encodeXmlToCode } from '../../src/engine/buildCode'
import { BUILD_UPDATE_SECTIONS, compareBuildCodes } from '../../src/engine/buildDiff'
import { mergeBuildUpdateCode } from '../../src/engine/buildUpdateMerge'
import { getPowerStatValue } from '../../src/engine/calculationMetrics'
import { generateGameBuildPlanner, hasGameBuildPlannerErrors } from '../../src/engine/gameBuildPlanner'
import { validateGameBuildPayload } from '../../src/engine/gameBuildPlannerFile'
import { PobBuildObject } from '../../src/engine/pobBuildObject'
import { createActiveBuildSessionFromXml } from '../../src/engine/pobBuildSession'
import { getPobXmlDirectChildren, parsePobXml, serializePobXml } from '../../src/engine/pobXmlAst'
import { applyEquipmentTrial } from './ui/equipmentTrial'
import type { JewelRadiusSnapshot } from '../../src/types/jewelRadius'
import type { MarketRealm, MonitorTaskPriority, PurchaseTargetStatus } from '../../src/types/market'
import type { SavedBuild } from '../../src/types/tree'
import { buildDamageStructureReportData } from '../../src/engine/damageStructure'
import { buildDamageFlowGraph } from '../../src/engine/damageFlowGraph'
import { analysisSkillDamage, findAnalysisSkill, getAnalysisSkillScope } from '../../src/engine/attributeAnalysis'
import { getImportedCalculationMode } from '../../src/engine/calculationConfig'
import type { CalcResult } from '../../src/types/calc'
import { createSuperPoeBuildFile, parseSuperPoeBuildFile, type SuperPoeBuildRecord } from '../../src/engine/superPoeBuildFile'
import { createSuperPoeBackup, parseSuperPoeBackup } from '../../src/engine/superPoeBackup'
import { createSearchQuerySnapshot } from '../../electron/marketSearch'
import { resolveTreeAscendancy, resolveTreeClass } from '../../src/engine/treeClassResolution'

const dir = process.argv[3]
const unknown = '<!-- NSH round-trip fixture -->'
const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
  .replace('mainSocketGroup="1"', 'mainSocketGroup="10"') // Exercise Spark DPS instead of the utility skill.
  .replace('</PathOfBuilding2>', unknown + '</PathOfBuilding2>')

function assertProfileAfterReopening(actual: { builds: SuperPoeBuildRecord[] }, expected: { builds: SuperPoeBuildRecord[] }, buildId: string) {
  const reopened = actual.builds.find(({ id }) => id === buildId)
  const previous = expected.builds.find(({ id }) => id === buildId)
  assert.ok(reopened && previous)
  assert.ok(Date.parse(reopened.metadata.lastOpenedAt ?? '') > Date.parse(previous.metadata.lastOpenedAt ?? ''))
  reopened.metadata.lastOpenedAt = previous.metadata.lastOpenedAt
  assert.deepEqual(actual, expected)
}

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
    return ['inspectJewelRadius', 'compareEquipment', 'normalizeItem', 'generateTradeQuery'].includes(operation) ? reply.data : reply.data.data
  })
}

function agentFixtureRing(name: string, mana: number, life: number) {
  return ['Rarity: RARE', name, 'Unset Ring', 'Item Level: 81', 'Implicits: 1',
    'Grants 1 additional Skill Slots', `+${mana} to maximum Mana`, `+${life} to maximum Life`,
    `${life}% increased Lightning Damage`].join('\n')
}

function agentEquipmentCandidates() {
  return [agentFixtureRing('Fixture Ember', 100, 40), agentFixtureRing('Fixture Tide', 250, 150)]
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
  if (process.argv[2] === 'verify-system-open') {
    for (const [label, path] of [['cold', process.argv[4]], ['warm', process.argv[5]]]) {
      const source = await parseSuperPoeBuildFile(readFileSync(path, 'utf8'))
      const exported = await parseSuperPoeBuildFile(readFileSync(join(dir, `export-${label}.spoe`), 'utf8'))
      assert.equal(exported.envelope.data.metadata.name, `Launch ${label} fixture`)
      assert.ok(exported.xml === PobBuildObject.fromXml(source.xml).toXml(), `Opened ${label} build changed the canonical XML`)
      console.log(`${label}: ${Buffer.byteLength(exported.xml, 'utf8')} bytes, SHA-256 ${createHash('sha256').update(exported.xml).digest('hex')}`)
    }
    console.log('Electron shared .spoe parser verified both complete canonical PoB XML exports.')
    return
  }
  if (process.argv[2] === 'reference-find-better') {
    const [realm, revision, mode] = process.argv.slice(4)
    const { xml: buildXml } = await parseSuperPoeBuildFile(readFileSync(join(dir, `find-better-${realm}.spoe`), 'utf8'))
    const slotName = 'Ring 1'
    const [reference] = runLuaFixture(buildXml, [{ slotName }], 'generateTradeQuery')
    assert.equal(reference.query.query.stats[0].type, 'weight')
    assert.ok(reference.query.query.stats[0].filters.length > 0)
    const candidates = []
    if (mode === 'compare' || mode === 'pages') {
      const build = parsePobXml(buildXml)
      const items = getPobXmlDirectChildren(build.root, 'Items')[0]
      const activeSet = getPobXmlDirectChildren(items, 'ItemSet').find(set => set.attrib.id === items.attrib.activeItemSet)!
      const itemId = getPobXmlDirectChildren(activeSet, 'Slot').find(slot => slot.attrib.name === slotName)!.attrib.itemId
      const bilingual = (english: string, chinese: string) => realm === 'cn' ? `[${english}|${chinese}]` : english
      const equipment = [
        { id: 'candidate-shared', name: `${realm} weighted candidate`, cnName: '国服加权候选一', life: 75, mana: 120, damage: 60 },
        { id: 'candidate-second', name: `${realm} second candidate`, cnName: '国服加权候选二', life: 150, mana: 250, damage: 150 },
      ]
      if (mode === 'pages' && realm === 'global') {
        equipment.push({ id: 'candidate-second', name: 'global refreshed candidate', cnName: '刷新后的候选', life: 210, mana: 300, damage: 190 })
      }
      const comparisons = runLuaFixture(buildXml, equipment.map(({ name, life, mana, damage }) => ({
        context: { xml: buildXml, buildItemId: itemId }, sourceSlotName: slotName, slotOnlyTooltips: true,
        candidate: { source: 'market-listing', runeBehavior: 'keep', anointBehavior: 'keep', raw:
          `Rarity: RARE\n${name}\nAmethyst Ring\nItem Level: 75\nImplicits: 0\n+${life} to maximum Life\n+${mana} to maximum Mana\n${damage}% increased Lightning Damage` },
        weightSpec: [{ stat: 'FullDPS', weightMult: 1 }, { stat: 'TotalEHP', weightMult: 0.5 }],
      })), 'compareEquipment')
      for (const [index, { id, name, cnName, life, mana, damage }] of equipment.entries()) {
        const groups = comparisons[index].groups
        assert.equal(groups.length, 1)
        const [group] = groups
        assert.equal(group.slotName, slotName)
        assert.equal(group.replacedItemId, itemId)
        const metrics = ['FullDPS', 'TotalEHP'].map((key) => {
          const stat = group.changedStats.find(entry => entry.key === key && entry.actor === 'player')
          assert.ok(stat && Math.abs(stat.delta) > 0.01, 'Expected a meaningful ' + key + ' delta')
          return { key, before: stat.baseValue, after: stat.candidateValue, delta: stat.delta }
        })
        const rows = metrics.map(({ key, before, after, delta }) => (key === 'FullDPS' ? 'Full DPS' : 'EHP') + ': '
          + before.toFixed(2) + ' → ' + after.toFixed(2) + ' (' + (delta > 0 ? '+' : '') + delta.toFixed(2) + ')')
        candidates.push({ id, rows, metrics, name: realm === 'cn' ? cnName : name,
          item: { name: bilingual(name, cnName), baseType: bilingual('Amethyst Ring', '紫晶戒指'), frameType: 2, ilvl: 75,
            explicitMods: [bilingual(`+${life} to maximum Life`, `+${life} 最大生命`), bilingual(`+${mana} to maximum Mana`, `+${mana} 最大魔力`),
              bilingual(`${damage}% increased Lightning Damage`, `闪电伤害提高 ${damage}%`)] } })
      }
      assert.notDeepEqual(candidates[0].rows, candidates[1].rows)
    }
    writeFileSync(join(dir, `find-better-${realm}-reference.json`), JSON.stringify({
      revision: Number(revision), slotName, xmlSha256: createHash('sha256').update(buildXml).digest('hex'), query: reference.query,
      candidates: candidates.slice(0, 2), refreshed: candidates[2],
    }))
    return
  }
  if (process.argv[2] === 'verify-find-better-xml') {
    const readXml = async (name: string) => (await parseSuperPoeBuildFile(readFileSync(join(dir, `find-better-${name}.spoe`), 'utf8'))).xml
    assert.equal(await readXml('global'), await readXml('after-global'))
    assert.equal(await readXml('cn'), await readXml('after-cn'))
    assert.notEqual(await readXml('global'), await readXml('cn'))
    console.log('PASS weighted searches preserved both build XML snapshots')
    return
  }
  if (process.argv[2] === 'wegame-update-prepare' || process.argv[2] === 'poe-ninja-update-prepare') {
    const ninja = process.argv[2] === 'poe-ninja-update-prepare'
    const date = '2026-11-30T00:00:00Z'
    const sourceUrl = 'https://www.wegame.com.cn/helper/poe2/#/share/' + 'A'.repeat(64)
    const profileUrl = 'https://poe.ninja/poe2/profile/fixture-0001/fixture-league/character/'
    const specs = ninja ? [
      { id: 'update-base', name: 'poe.ninja source fixture', source: 'poe-ninja', realm: 'global', sourceUrl: profileUrl + encodeURIComponent('猎人') },
      { id: 'update-unrelated', name: 'Unrelated poe.ninja character', source: 'poe-ninja', realm: 'global', sourceUrl: profileUrl + 'other-character' },
    ] as const : [
      { id: 'update-base', name: 'WeGame source fixture', source: 'wegame', realm: 'cn', sourceUrl },
      { id: 'update-unrelated', name: 'Unrelated local build', source: 'local', realm: 'global' },
    ] as const
    const session = createActiveBuildSessionFromXml('update-base', xml)
    const baseXml = session.object.toXml()
    const baseCode = session.object.toCode()
    session.dispose()
    for (const spec of specs) {
      const content = await createSuperPoeBuildFile({ ...spec, code: baseCode, xml: baseXml, tags: ['fixture'],
        appVersion: '0.5.6', channel: 'dev', platform: 'win32', createdAt: date, updatedAt: date })
      writeFileSync(join(dir, `${spec.id}.spoe`), content)
    }

    const remote = parsePobXml(baseXml)
    const section = (name: string) => getPobXmlDirectChildren(remote.root, name)[0]
    section('Build').attrib.level = '97'
    const spec = getPobXmlDirectChildren(section('Tree'), 'Spec')[0]
    spec.attrib.nodes = spec.attrib.nodes.split(',').slice(ninja ? 2 : 1).join(',')
    const activeItems = getPobXmlDirectChildren(section('Items'), 'ItemSet').find(set => set.attrib.id === section('Items').attrib.activeItemSet)!
    const helmet = getPobXmlDirectChildren(activeItems, 'Slot').find(slot => slot.attrib.name === 'Helmet')!
    helmet.attrib.itemId = '0'
    if (ninja) {
      const ring = getPobXmlDirectChildren(activeItems, 'Slot').find(slot => slot.attrib.name === 'Ring 1')!
      ring.attrib.itemId = '0'
    }
    const spark = getPobXmlDirectChildren(section('Skills'), 'SkillSet').flatMap(set => getPobXmlDirectChildren(set, 'Skill'))
      .flatMap(group => getPobXmlDirectChildren(group, 'Gem')).find(gem => gem.attrib.nameSpec === 'Spark')!
    spark.attrib.level = '18'
    remote.root.children.push({ kind: 'element', elem: 'UpdateFixture', attrib: { source: 'remote' }, children: [] })
    const remoteCode = encodeXmlToCode(serializePobXml(remote))
    const diff = compareBuildCodes(baseCode, remoteCode)
    if (ninja) {
      assert.deepEqual(diff, {
        build: { added: 0, removed: 0, changed: 1 },
        tree: { added: 0, removed: 2, changed: 1 },
        equipment: { added: 0, removed: 0, changed: 2 },
        skills: { added: 0, removed: 0, changed: 1 },
        other: { added: 0, removed: 0, changed: 1 },
        total: 8, hasChanges: true,
      })
    }
    for (const key of BUILD_UPDATE_SECTIONS) assert.ok(diff[key].added + diff[key].removed + diff[key].changed > 0, key)
    writeFileSync(join(dir, 'update-diff.json'), JSON.stringify(diff))
    writeFileSync(join(dir, 'update-remote.code'), remoteCode)
    if (!ninja) writeFileSync(join(dir, 'update-merged.code'), mergeBuildUpdateCode(baseCode, remoteCode, new Set(['equipment', 'skills'])))
    return
  }
  if (process.argv[2] === 'agent-build-update-preview-verify') {
    const open = async (name: string) => parseSuperPoeBuildFile(readFileSync(join(dir, name + '.spoe'), 'utf8'))
    const original = await open('update-base')
    const before = await open('agent-update-before')
    const hash = (xml: string) => createHash('sha256').update(xml).digest('hex')
    assert.equal(before.xml, original.xml)
    assert.equal(before.envelope.data.id, original.envelope.data.id)
    for (const key of ['name', 'source', 'sourceUrl', 'realm'] as const) {
      assert.equal(before.envelope.data.metadata[key], original.envelope.data.metadata[key])
    }
    const snapshots: Record<string, string> = { before: hash(before.xml) }
    for (const phase of ['selected', 'canceled']) {
      const after = await open('agent-update-' + phase)
      assert.equal(after.xml, before.xml)
      assert.equal(after.envelope.data.id, original.envelope.data.id)
      for (const key of ['name', 'source', 'sourceUrl', 'realm'] as const) {
        assert.equal(after.envelope.data.metadata[key], before.envelope.data.metadata[key])
      }
      snapshots[phase] = hash(after.xml)
    }
    const { sourceUrl, realm } = before.envelope.data.metadata
    writeFileSync(join(dir, 'agent-update-xml.json'), JSON.stringify({ snapshots, sourceUrl, realm }))
    console.log('PASS full PoB XML and build source match before preview, with selected sections, and after cancel')
    return
  }
  if (process.argv[2] === 'wegame-update-verify') {
    const read = (name: string) => readFileSync(join(dir, name), 'utf8')
    const original = await parseSuperPoeBuildFile(read('update-base.spoe'))
    const applied = await parseSuperPoeBuildFile(read('update-applied.spoe'))
    const reopened = await parseSuperPoeBuildFile(read('update-reopened.spoe'))
    const expected = decodeBuildCode(read('update-merged.code')).xml
    const section = (xml: string, name: string) => getPobXmlDirectChildren(parsePobXml(xml).root, name)[0]
    assert.equal(applied.xml, expected)
    assert.equal(reopened.xml, expected)
    for (const name of ['Build', 'Tree', 'Config']) assert.deepEqual(section(applied.xml, name), section(original.xml, name))
    assert.equal(section(applied.xml, 'UpdateFixture'), undefined)
    for (const build of [applied, reopened]) {
      const { metadata, id } = build.envelope.data
      assert.equal(id, original.envelope.data.id)
      assert.equal(metadata.name, original.envelope.data.metadata.name)
      assert.equal(metadata.realm, 'cn')
      assert.equal(metadata.source, 'wegame')
      assert.equal(metadata.sourceUrl, original.envelope.data.metadata.sourceUrl)
      assert.deepEqual(metadata.tags, ['fixture'])
    }
    const before = JSON.parse(read('update-before-profile.json'))
    const after = JSON.parse(read('SuperPoE2 NSH Preview/build-library.v1.json'))
    const target = after.builds.find((build: SuperPoeBuildRecord) => build.id === 'update-base')
    const previous = before.builds.find((build: SuperPoeBuildRecord) => build.id === 'update-base')
    assert.equal(target.fileRevision, previous.fileRevision + 1)
    assert.equal(decodeBuildCode(target.pob.code).xml, expected)
    const withoutTarget = (profile: typeof after) => ({ ...profile, builds: profile.builds.filter((build: SuperPoeBuildRecord) => build.id !== 'update-base') })
    assert.deepEqual(withoutTarget(after), withoutTarget(before))
    console.log('PASS complete XML matches shared selective merge; only Equipment and Skills changed; saved source, realm and unrelated build preserved')
    return
  }
  if (process.argv[2] === 'prepare-game-planner') {
    const date = '2026-11-30T00:00:00.000Z'
    for (const [id, name, buildXml] of [
      ['planner-reference', 'Stormweaver Planner Parity', xml],
      ['planner-missing', 'Planner missing node', xml.replace(/(<Spec\b[^>]*?\bnodes=")/, (_, prefix) => `${prefix}999999999,`)],
    ] as const) {
      const content = await createSuperPoeBuildFile({
        id, name, realm: 'global', source: 'pob', createdAt: date, updatedAt: date,
        code: encodeXmlToCode(buildXml), xml: buildXml, appVersion: '0.5.6', channel: 'dev', platform: 'win32',
      })
      writeFileSync(join(dir, `${id}.spoe`), content)
    }
    return
  }
  if (process.argv[2] === 'verify-game-planner') {
    const { envelope, xml: fixtureXml } = await parseSuperPoeBuildFile(readFileSync(join(dir, 'planner-reference.spoe'), 'utf8'))
    const { id, metadata } = envelope.data
    const session = createActiveBuildSessionFromXml(id, fixtureXml)
    const code = session.object.toCode()
    session.dispose()
    const decoded = decodeBuildCode(code)
    const treeData = JSON.parse(readFileSync(`public/data/tree-web-${decoded.treeVersion}.json`, 'utf8'))
    const player = resolveTreeClass(treeData, decoded)
    assert.ok(player)
    const reference = await generateGameBuildPlanner({
      name: metadata.name, sourceUrl: metadata.sourceUrl, treeVersion: decoded.treeVersion, treeData,
      selectedClassId: player[0], selectedAscendancyId: resolveTreeAscendancy(player[1], decoded),
      allocatedNodes: decoded.nodes, nodeWeaponSets: decoded.nodeWeaponSets,
      nodeAttributeSelections: decoded.nodeAttributeSelections, importedBuildCode: code, language: 'en',
    }, async path => new Response(readFileSync(`public${path}`, 'utf8')))
    assert.equal(hasGameBuildPlannerErrors(reference), false)
    const { content } = validateGameBuildPayload({ content: reference.json, fileName: reference.fileName })
    const actual = readFileSync(join(dir, 'nsh-export.build'))
    assert.ok(actual.equals(Buffer.from(content)), 'NSH export differs from the shared generator')
    if (process.argv[4]) assert.ok(actual.equals(readFileSync(process.argv[4])), 'NSH and Electron exports differ')
    console.log('PASS .build byte parity with ' + (process.argv[4] ? 'Electron export and ' : '') + 'shared generator: '
      + JSON.stringify(reference.stats) + '; SHA-256 ' + createHash('sha256').update(actual).digest('hex'))
    return
  }
  if (['prepare-build-library', 'verify-build-library', 'prepare-build-filters'].includes(process.argv[2])) {
    type StoredBuild = SuperPoeBuildRecord & { fileRevision: number }
    const profileDir = join(dir, 'SuperPoE2 NSH Preview')
    const profilePath = join(profileDir, 'build-library.v1.json')
    const originalPath = join(dir, 'build-library-original.json')
    if (process.argv[2] !== 'verify-build-library') {
      const builds: StoredBuild[] = []
      const before = '2026-11-01T00:00:00.000Z'
      const middle = '2026-11-02T00:00:00.000Z'
      const after = '2026-11-03T00:00:00.000Z'
      const filtering = process.argv[2] === 'prepare-build-filters'
      const entries = filtering ? [
        ['fixture-alpha', 'Library build Alpha', 'global', ['starter'], after, before],
        ['fixture-beta', 'Library build Beta', 'global', ['starter'], middle, after],
        ['fixture-gamma', 'Library build Gamma', 'cn', ['trade'], before, undefined],
      ] as const : [
        ['fixture-spark', 'Stormweaver Spark', 'global', ['starter'], before, after],
        ['fixture-arc', 'Stormweaver Arc', 'global', ['starter'], after, before],
        ['fixture-cn', 'CN reference', 'cn', ['trade'], middle, undefined],
      ] as const
      for (const [id, name, realm, tags, updatedAt, lastOpenedAt] of entries) {
        let fixtureXml = xml
        if (filtering) {
          // The outer Build names intentionally still describe the original Sorceress.
          const spec = id === 'fixture-alpha' ? '<Spec treeVersion="0_4" classId="1" ascendClassId="2"/>'
            : id === 'fixture-beta' ? '<Spec treeVersion="0_4" classId="2" ascendClassId="2"/><Spec treeVersion="0_5" classId="1" ascendClassId="3"/>'
              : '<Spec treeVersion="0_3" classId="6" ascendClassId="1"/>'
          fixtureXml = xml.replace(/<Tree\b[^>]*>[\s\S]*?<\/Tree>/, `<Tree activeSpec="${id === 'fixture-beta' ? 2 : 1}">${spec}</Tree>`)
        } else if (id === 'fixture-cn') {
          fixtureXml = encodeBuildCode({ treeVersion: '0_4', classId: '2', className: 'Warrior',
            ascendClassId: '1', ascendancyName: 'Titan', nodes: [] }).xml
        }
        const text = await createSuperPoeBuildFile({
          id, name, realm, tags: [...tags], source: 'pob', createdAt: before, updatedAt, lastOpenedAt,
          code: encodeXmlToCode(fixtureXml), xml: fixtureXml, appVersion: '0.5.6', channel: 'dev', platform: 'win32', revision: 3,
        })
        const { envelope } = await parseSuperPoeBuildFile(text)
        if (!lastOpenedAt) Reflect.deleteProperty(envelope.data.metadata, 'lastOpenedAt')
        builds.push({ ...envelope.data, fileRevision: envelope.revision })
      }
      mkdirSync(profileDir, { recursive: true })
      const profile = JSON.stringify({ schemaVersion: 1, builds, settings: { language: 'en', defaultRealm: 'global', confirmUnsavedExit: true } })
      writeFileSync(profilePath, profile)
      writeFileSync(originalPath, profile)
    } else {
      const { builds: original } = JSON.parse(readFileSync(originalPath, 'utf8')) as { builds: StoredBuild[] }
      const { builds: saved } = JSON.parse(readFileSync(profilePath, 'utf8')) as { builds: StoredBuild[] }
      assert.deepEqual(saved.map(build => build.id), original.map(build => build.id))
      for (const [i, build] of saved.entries()) {
        const { lastOpenedAt, ...metadata } = build.metadata
        const { lastOpenedAt: priorOpenedAt, ...priorMetadata } = original[i].metadata
        assert.deepEqual({ ...build, metadata }, { ...original[i], metadata: priorMetadata })
        if (i === 0) assert.equal(lastOpenedAt, priorOpenedAt)
        else assert.ok(Date.parse(lastOpenedAt) > Date.parse(original[i].metadata.updatedAt))
      }
      assert.ok(Date.parse(saved[2].metadata.lastOpenedAt) > Date.parse(saved[1].metadata.lastOpenedAt))
      console.log('PASS legacy profile: only the successfully opened builds changed lastOpenedAt; PoB payloads and file revisions unchanged')
    }
    return
  }
  if (process.argv[2] === 'verify-new-build') {
    const { envelope, xml } = await parseSuperPoeBuildFile(readFileSync(join(dir, 'new-build.spoe'), 'utf8'))
    const { metadata, pob } = envelope.data
    assert.equal(metadata.name, 'Stage 5 Ritualist')
    assert.equal(metadata.source, 'local')
    assert.equal(metadata.realm, 'cn')
    const build = decodeBuildCode(pob.code)
    assert.equal(build.treeVersion, '0_4')
    assert.equal(build.classId, '1')
    assert.equal(build.ascendClassId, '2')
    assert.equal(build.classInternalId, '8')
    assert.equal(build.ascendancyInternalId, 'Huntress3')
    assert.deepEqual(build.nodes, [])
    assert.match(xml, /<Build level="1"[^>]* className="Huntress" ascendClassName="Ritualist"/)
    console.log('PASS shared .spoe reader: level 1 Huntress/Ritualist, 0.4, empty tree, Tencent CN, local source')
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
    const league = 'Fixture + 赛季'
    const otherLeague = 'Hardcore Fixture'
    const now = '2026-12-07T12:00:00Z'
    const marker = 'fixture-search-session-not-migrated'
    const rootId = '8de405d0-576e-46a0-8458-94002148a84f'
    const budgetId = 'a59d058b-ba0b-4915-a0c6-39cb977561de'
    const folder = (id: string, name: string, sortOrder: number, parentId?: string) => ({
      id, name, sortOrder, scope: 'searches', expanded: true, createdAt: now, updatedAt: now,
      ...(parentId ? { parentId } : {}),
    })
    const folders = [
      folder(budgetId, 'Budget', 0, rootId), folder('empty-folder', 'Later', 1, rootId),
      folder(rootId, 'Migration plans', 0), folder('orphan-folder', 'Orphan', 0, 'absent-folder'),
      folder('cycle-a', 'Cycle A', 0, 'cycle-b'), folder('cycle-b', 'Cycle B', 0, 'cycle-a'),
    ]
    const body = (name: string, price = 'asc') => ({ query: { name }, sort: { price } })
    const record = (realm: MarketRealm, name: string, leagueId: string, searchCode: string, sortOrder: number, folderId?: string,
      capturedAt = now, captureSource: 'official-page' | 'superpoe-query' = 'official-page') => {
      const conditions = body(name, sortOrder === 2 ? 'desc' : 'asc')
      return {
        id: `electron-${name}`, name, realm, leagueId, searchCode, sortOrder, captureSource, validity: 'valid', createdAt: capturedAt, updatedAt: capturedAt,
        ...(folderId ? { folderId } : {}),
        canonicalUrl: `https://${realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'}/trade2/search/poe2/${encodeURIComponent(leagueId)}/${searchCode}?token=${marker}#account`,
        querySnapshot: createSearchQuerySnapshot({ ...conditions, query: { ...conditions.query, POESESSID: marker }, session: marker }, captureSource, capturedAt),
      }
    }
    const conflict = record('cn', 'electron-conflict', league, 'shared-code', 0, budgetId)
    const cnFirst = record('cn', 'cn-first', league, 'season-code', 1, budgetId)
    const cnSecond = record('cn', 'cn-second', otherLeague, 'season-code', 2, budgetId)
    const cnUnfiled = record('cn', 'cn-unfiled', league, 'orphan-card', 0, 'orphan-folder')
    const globalFirst = { ...record('global', 'global-first', league, 'shared-code', 0, budgetId),
      name: 'My Global plan', note: 'Check the price range\n  before searching' }
    const globalSecond = record('global', 'global-second', otherLeague, 'shared-code', 2, budgetId, now, 'superpoe-query')
    const globalUnfiled = record('global', 'global-unfiled', otherLeague, 'global-card', 0)
    const { querySnapshot: _snapshot, ...codeOnly } = cnFirst
    const invalid = [
      record('cn', 'older-cn', league, cnFirst.searchCode, 1, budgetId, '2026-12-06T12:00:00Z'),
      { ...codeOnly, captureSource: 'code-only' }, { ...cnFirst, canonicalUrl: globalFirst.canonicalUrl },
      { ...cnFirst, querySnapshot: { ...cnFirst.querySnapshot, body: { sort: {} } } },
      { ...cnFirst, searchCode: 'mismatched-code' }, { ...cnFirst, validity: 'invalid' },
    ]
    const searches = [...invalid, cnSecond, cnFirst, conflict, cnUnfiled, globalSecond, globalFirst, globalUnfiled]
    const backup = await createSuperPoeBackup({ platform: 'win32', appVersion: '0.5.6', channel: 'dev', rendererStorage: {},
      main: { equipmentLibrary: { schemaVersion: 3, entries: [], folders, searches, selectedFolders: { searches: budgetId } }, marketMonitoring: null },
    })
    await parseSuperPoeBackup(backup)
    writeFileSync(join(dir, 'electron-searches.spoe-backup'), backup)
    const cnRoot = 'Migration Plans'
    const localRootId = 'a'.repeat(32)
    const localChildId = 'b'.repeat(32)
    const local = { schemaVersion: 1, realm: 'cn', league, id: conflict.searchCode, body: body('cn-local') }
    writeFileSync(join(dir, 'electron-search-local.json'), JSON.stringify({ schemaVersion: 3, realm: 'cn', searches: [local], grouping: {
      folders: [{ id: localRootId, name: cnRoot }, { id: localChildId, name: 'Local picks', parentId: localRootId }],
      memberships: [{ league, searchId: local.id, folderId: localChildId }], cardOrders: [{ league, searchId: local.id, sortOrder: 0 }],
    } }))
    const expected = (item: ReturnType<typeof record> & { note?: string }, folderPath: string) => ({
      schemaVersion: 1, realm: item.realm, league: item.leagueId, id: item.searchCode,
      body: body(item.id.slice('electron-'.length), item.sortOrder === 2 ? 'desc' : 'asc'),
      name: item.name, ...(item.note ? { note: item.note } : {}), folderPath,
    })
    writeFileSync(join(dir, 'electron-search-expected.json'), JSON.stringify({
      marker, skippedSearches: invalid.length, folderCopies: folders.length * 2,
      coldReplays: ['cn-local', 'cn-first', 'global-first', 'global-second'],
      paths: { cn: [cnRoot, `${cnRoot} / Local picks`, `${cnRoot} / Budget`, `${cnRoot} / Later`],
        global: ['Migration plans', 'Migration plans / Budget', 'Migration plans / Later'] },
      searches: [{ ...local, folderPath: `${cnRoot} / Local picks` }, expected(cnUnfiled, ''),
        expected(cnFirst, `${cnRoot} / Budget`), expected(cnSecond, `${cnRoot} / Budget`),
        expected(globalFirst, 'Migration plans / Budget'), expected(globalUnfiled, ''), expected(globalSecond, 'Migration plans / Budget')],
    }))
    return
  }
  if (process.argv[2] === 'market-electron-search-verify') {
    const expected = JSON.parse(readFileSync(join(dir, 'electron-search-expected.json'), 'utf8'))
    const local = JSON.parse(readFileSync(join(dir, 'electron-search-local.json'), 'utf8'))
    const raw = readFileSync(join(dir, 'electron-searches-recovered.spoe-backup'), 'utf8')
    const { data } = await parseSuperPoeBackup(raw)
    const profile = readFileSync(join(dir, 'electron-search-recovery/SuperPoE2 NSH Preview/build-library.v1.json'), 'utf8')
    const backup = data.main.marketSearches as { schemaVersion: number; format: string; collections: Record<MarketRealm, object[]>;
      groupings: Record<MarketRealm, { folders: Array<{ id: string; parentId?: string; name: string }>;
        memberships: Array<{ league: string; searchId: string; folderId: string }>; cardOrders?: object[] }> }
    assert.equal(backup.schemaVersion, 3)
    assert.equal(backup.format, 'superpoe-nsh-market-searches')
    assert.equal(data.main.marketMonitoring, null)
    assert.equal(data.main.equipmentLibrary, null)
    for (const realm of ['cn', 'global'] as const) {
      const grouping = backup.groupings[realm]
      const paths = new Map<string, string>()
      const collectPaths = (parentId?: string, parentPath = '') => {
        for (const folder of grouping.folders.filter(item => item.parentId === parentId)) {
          const path = parentPath ? `${parentPath} / ${folder.name}` : folder.name
          paths.set(folder.id, path)
          collectPaths(folder.id, path)
        }
      }
      collectPaths()
      assert.equal(paths.size, grouping.folders.length)
      assert.deepEqual([...paths.values()], expected.paths[realm])
      const found = backup.collections[realm].map((search: { id?: string; league?: string }) => {
        const membership = grouping.memberships.find(entry => entry.searchId === search.id && entry.league === search.league)
        return { ...search, folderPath: membership ? paths.get(membership.folderId) : '' }
      })
      assert.deepEqual(found, expected.searches.filter((search: { realm: MarketRealm }) => search.realm === realm))
    }
    assert.deepEqual(backup.groupings.cn.folders.slice(0, 2), local.grouping.folders)
    assert.deepEqual(backup.groupings.cn.cardOrders, local.grouping.cardOrders)
    for (const content of [raw, profile]) assert.ok(!content.includes(expected.marker) && !content.includes('canonicalUrl'))
    console.log('PASS v3 cold export matches every realm, league, condition, name, note, folder path and local rank; no Electron session fields')
    return
  }
  if (process.argv[2] === 'market-electron-live-fixtures') {
    const league = 'Live Fixture + Season'
    const otherLeague = 'Hardcore Live Fixture'
    const capturedAt = '2026-12-07T00:00:00Z'
    const marker = 'fixture-live-session-not-migrated'
    const target = (realm: MarketRealm, leagueId: string, name: string, priority: MonitorTaskPriority,
      status: PurchaseTargetStatus, captureSource: 'official-page' | 'superpoe-query' = 'official-page') => {
      const searchCode = `code-${name}`
      const host = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
      const body = { query: { name, status: { option: 'online' }, stats: [{ type: 'and', filters: [] }] }, sort: { price: 'asc' } }
      return {
        id: `${realm}-${leagueId}-${name}`, name: `Purchase ${name}`, priority, status,
        createdAt: capturedAt, updatedAt: capturedAt, statusChangedAt: capturedAt,
        search: { realm, leagueId, searchCode, captureSource,
          canonicalUrl: `https://${host}/trade2/search/poe2/${encodeURIComponent(leagueId)}/${searchCode}?token=${marker}#account`,
          querySnapshot: createSearchQuerySnapshot(body, captureSource, capturedAt) },
      }
    }
    const conflict = target('cn', league, 'live-shared', 'low', 'armed')
    const cn = target('cn', otherLeague, 'live-shared', 'normal', 'paused')
    const global = target('global', league, 'live-shared', 'low', 'armed')
    const globalOther = target('global', otherLeague, 'global-v1', 'normal', 'completed')
    const extra = [target('cn', league, 'china-v2', 'low', 'armed', 'superpoe-query'),
      target('global', league, 'global-v2', 'high', 'armed', 'superpoe-query')]
    const { querySnapshot, ...codeOnly } = conflict.search
    const bad = [
      { ...conflict, search: { ...codeOnly, captureSource: 'code-only' } },
      { ...conflict, search: { ...conflict.search, canonicalUrl: global.search.canonicalUrl } },
      { ...conflict, search: { ...conflict.search, leagueId: 'Wrong live league' } },
      { ...conflict, search: { ...conflict.search, searchCode: 'wrong-live-code' } },
      { ...conflict, search: { ...conflict.search, captureSource: 'superpoe-query' } },
      { ...conflict, search: { ...conflict.search, querySnapshot: { ...querySnapshot,
        body: { query: { name: 'unsafe-live', cookie: marker }, sort: { price: 'asc' } } } } },
      { ...cn, id: 'duplicate-electron-target', priority: 'high' },
    ]
    const asNsh = (item: ReturnType<typeof target>) => ({ realm: item.search.realm, league: item.search.leagueId,
      body: item.search.querySnapshot.body, ...(item.priority === 'normal' ? {} : { priority: item.priority }) })
    const local = asNsh({ ...conflict, priority: 'high' })
    const expected = [local, asNsh(cn), asNsh(global), asNsh(globalOther)]
    const { priority: _legacyPriority, ...legacyGlobalOther } = globalOther
    const v1 = [conflict, cn, global, legacyGlobalOther, ...bad]
    for (const [version, purchaseTargets] of [[1, v1], [2, [...v1, ...extra]], [3, [global]]] as const) {
      const backup = await createSuperPoeBackup({ platform: 'win32', appVersion: '0.5.6', channel: 'dev', rendererStorage: {},
        main: { equipmentLibrary: null, marketMonitoring: {
          schemaVersion: version, purchaseTargets, globalPaused: false, updatedAt: capturedAt,
          batches: [{ id: 'fixture-batch', targetId: conflict.id }],
          opportunities: [{ id: 'fixture-opportunity', token: marker }], settings: { soundEnabled: true },
        } },
      })
      await parseSuperPoeBackup(backup)
      writeFileSync(join(dir, `electron-live-v${version}.spoe-backup`), backup)
    }
    const profile = join(dir, 'SuperPoE2 NSH Preview')
    mkdirSync(profile, { recursive: true })
    writeFileSync(join(profile, 'build-library.v1.json'), JSON.stringify({ schemaVersion: 1, builds: [], liveTargets: [local] }))
    writeFileSync(join(dir, 'electron-live-expected.json'), JSON.stringify({
      skipped: bad.length, v1: expected, v2: [...expected, ...extra.map(asNsh)], marker,
    }))
    return
  }
  if (process.argv[2] === 'market-electron-live-verify') {
    const expected = JSON.parse(readFileSync(join(dir, 'electron-live-expected.json'), 'utf8'))
    const raw = readFileSync(join(dir, 'SuperPoE2 NSH Preview/build-library.v1.json'), 'utf8')
    const profile = JSON.parse(raw)
    assert.deepEqual(profile.liveTargets, expected.v2)
    const exported = readFileSync(join(dir, 'electron-live-recovered.spoe-backup'), 'utf8')
    const { data } = await parseSuperPoeBackup(exported)
    assert.deepEqual(data.main.marketMonitoring, { format: 'superpoe-nsh-live-targets', schemaVersion: 2,
      targets: ['cn', 'global'].flatMap(realm => expected.v2.filter((target: { realm: MarketRealm }) => target.realm === realm)),
    })
    for (const text of [raw, exported]) assert.ok(!text.includes(expected.marker) && !text.includes('fixture-opportunity') && !text.includes('fixture-batch'))
    console.log('PASS saved and cold-exported Live targets match both realms, conditions and retained local priority; no Electron runtime or history fields')
    return
  }
  if (process.argv[2] === 'prepare-slot-favorite') {
    const [ring, amulet] = runLuaFixture(xml, [
      { raw: 'Rarity: RARE\nNative fixture ring\nAmethyst Ring\nItem Level: 75\nLevelReq: 20\nImplicits: 0\n+25 to maximum Mana' },
      { raw: 'Rarity: RARE\nImported fixture amulet\nSolar Amulet\nItem Level: 75\nLevelReq: 30\nImplicits: 0\n+30 to maximum Mana' },
    ], 'normalizeItem').map((reply) => reply.item.raw as string)
    const fixtureXml = ['compare', 'pages'].includes(process.argv[4]) ? xml.replace(/<Skill\b[^>]*>[\s\S]*?<\/Skill>/g, (group) =>
      group.includes('nameSpec="Spark"') ? group.replace('includeInFullDPS="nil"', 'includeInFullDPS="true"') : group) : xml
    const document = parsePobXml(fixtureXml)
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
  const workbenchMarketFolderOrder = process.argv[2] === 'equipment-workbench-market-folder-order-fixtures'
  const workbenchMarketSubtree = workbenchMarketFolderOrder || ['equipment-workbench-market-folder-delete-fixtures',
    'equipment-workbench-market-folder-move-fixtures'].includes(process.argv[2])
  if (workbenchMarketSubtree || ['build-equipment-fixtures', 'build-equipment-tag-fixtures', 'build-equipment-note-fixtures',
    'build-equipment-archive-fixtures', 'build-equipment-delete-fixtures', 'build-equipment-source-fixtures',
    'custom-equipment-edit-fixtures', 'custom-equipment-archive-fixtures', 'custom-equipment-folder-rename-fixtures',
    'custom-equipment-folder-delete-fixtures', 'custom-equipment-folder-order-fixtures', 'equipment-workbench-fixtures',
    'equipment-workbench-grid-fixtures', 'equipment-workbench-overview-fixtures', 'equipment-workbench-affix-search-fixtures',
    'equipment-workbench-tag-fixtures', 'equipment-workbench-note-fixtures',
    'equipment-workbench-delete-fixtures', 'equipment-workbench-source-fixtures', 'equipment-workbench-original-text-fixtures',
    'equipment-workbench-similar-fixtures'].includes(process.argv[2])) {
    const deleteFixture = process.argv[2] === 'build-equipment-delete-fixtures'
    const sourceFixture = process.argv[2] === 'build-equipment-source-fixtures'
    const customEditFixture = process.argv[2] === 'custom-equipment-edit-fixtures'
    const customOrderFixture = process.argv[2] === 'custom-equipment-folder-order-fixtures'
    const workbenchDelete = process.argv[2] === 'equipment-workbench-delete-fixtures'
    const workbenchOverview = process.argv[2] === 'equipment-workbench-overview-fixtures'
    const workbenchAffixSearch = process.argv[2] === 'equipment-workbench-affix-search-fixtures'
    const workbenchSource = process.argv[2] === 'equipment-workbench-source-fixtures'
    const workbenchOriginalText = process.argv[2] === 'equipment-workbench-original-text-fixtures'
    const workbenchSimilar = process.argv[2] === 'equipment-workbench-similar-fixtures'
    const gridFixture = workbenchDelete || workbenchOriginalText || workbenchSimilar || process.argv[2] === 'equipment-workbench-grid-fixtures'
    const workbenchTags = process.argv[2] === 'equipment-workbench-tag-fixtures'
    const workbenchNotes = workbenchDelete || process.argv[2] === 'equipment-workbench-note-fixtures'
    const workbenchMetadata = workbenchTags || workbenchNotes
    const workbenchFixture = gridFixture || workbenchMetadata || workbenchSource || workbenchOverview || workbenchAffixSearch
      || workbenchMarketSubtree || process.argv[2] === 'equipment-workbench-fixtures'
    const customTreeFixture = customOrderFixture || process.argv[2] === 'custom-equipment-folder-delete-fixtures'
    const nestedCustomFixture = customTreeFixture || workbenchFixture || process.argv[2] === 'custom-equipment-folder-rename-fixtures'
    const customArchiveFixture = nestedCustomFixture || process.argv[2] === 'custom-equipment-archive-fixtures'
    const archiveSelected = deleteFixture || sourceFixture || customEditFixture
    const archiveFixture = archiveSelected || process.argv[2] === 'build-equipment-archive-fixtures'
    const date = '2026-11-30T00:00:00Z'
    const buildId = 'build-equipment-fixture'
    const secondBuildId = 'build-equipment-second-source'
    const buildName = 'Equipment source Stormweaver'
    const raw = (name: string, mana: number, baseType = 'Amethyst Ring') => ['Rarity: RARE', name, baseType, 'Item Level: 75',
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
    const custom = [folder(localFolder.id, 'Separate custom collection', customTreeFixture ? 'custom-parent' : undefined, 0, 'custom'),
      folder('custom-only', nestedCustomFixture ? 'Archived rings' : 'Custom-only parent',
        nestedCustomFixture ? localFolder.id : undefined, 1, 'custom')]
    if (customTreeFixture) {
      custom.unshift(folder('custom-parent', 'Custom workshop', undefined, 0, 'custom'))
      custom.push(folder('custom-sibling', 'Other custom collection', 'custom-parent', 5, 'custom'),
        folder('custom-grandchild', 'Ring notes', 'custom-only', 7, 'custom'))
    }
    if (customOrderFixture) custom.push(folder('custom-outer', 'Other custom workshop', undefined, 1, 'custom'))
    const entry = (id: string, text: string, references: Array<ReturnType<typeof pob> | typeof favorite>, folderId?: string) => ({
      schemaVersion: 3, id, collectionRoot: 'build', archived: false, tags: [], createdAt: date, updatedAt: date,
      ...(folderId ? { folderId } : {}),
      item: { format: 'pob2-item', raw: text }, fingerprint: createHash('sha256').update(text).digest('hex'),
      sources: references.map((reference, index) => ({ ...reference, sourceKey: 'fixture:' + index, capturedAt: date, updatedAt: date })),
    })
    const localReferences = workbenchSource ? [pob('9998'), { ...pob('9998'), buildId: secondBuildId }, favorite]
      : sourceFixture ? [pob('9998'), pob('9997')] : archiveFixture ? [pob('9998'), favorite] : [pob('9998')]
    const plainLocalRaw = raw('Local build ring', 20)
    const localRaw = workbenchAffixSearch ? plainLocalRaw.replace('Implicits: 0', 'Implicits: 1\n+11% to Chaos Resistance') : plainLocalRaw
    const local = { ...entry('build-equipment-local', localRaw, localReferences, original.id),
      tags: process.argv[2] === 'build-equipment-fixtures' ? [] : ['Imported tag'],
      archived: archiveSelected,
      ...(archiveFixture || workbenchNotes || process.argv[2] === 'build-equipment-note-fixtures' ? { note: 'Imported note' } : {}) }
    const other = { ...entry('build-equipment-new', raw('Imported build ring', 30), [pob('9999'), favorite], deep.id), archived: archiveFixture,
      ...(archiveSelected ? { tags: ['Peer tag'], note: 'Peer note' } : {}) }
    const customTwin = { ...entry(local.id, local.item.raw, [], localFolder.id), collectionRoot: 'custom',
      archived: workbenchDelete,
      tags: workbenchMetadata ? ['Custom imported'] : [],
      ...(workbenchNotes || workbenchAffixSearch ? { note: 'Custom imported note' } : {}),
      sources: [{ kind: 'manual', sourceKey: 'fixture:custom', capturedAt: date, updatedAt: date }] }
    const localEntries = archiveSelected || customArchiveFixture ? [local, customTwin] : [local]
    const sourceLeague = (realm: 'cn' | 'global') => workbenchSource || workbenchSimilar ? (realm === 'cn' ? 'Source + 国服' : 'Source + 国际服') : 'Fixture League'
    const searchId = (realm: 'cn' | 'global') => workbenchSource ? `saved-source-${realm}` : 'custom-edit-query'
    const marketUrl = (realm: 'cn' | 'global') => 'https://' + (realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com')
      + `/trade2/search/poe2/${encodeURIComponent(sourceLeague(realm))}/${searchId(realm)}`
    const marketTwin = {
      ...entry('market-custom-edit-peer', local.item.raw, [], workbenchFixture ? 'custom-only' : undefined),
      collectionRoot: 'market', archived: workbenchDelete, tags: ['Market peer'], note: 'Keep market note.',
      sources: [{ kind: 'market-favorite', realm: 'global', listingId: 'custom-edit-listing', queryId: searchId('global'),
        leagueId: sourceLeague('global'), sourceUrl: marketUrl('global'),
        price: { amount: 4, currency: 'exalted' }, sourceKey: 'fixture:market-edit', capturedAt: date, updatedAt: date }],
    }
    const chinaTwin = {
      ...marketTwin, id: 'market-tag-china-peer', archived: false, tags: ['China peer'],
      ...(workbenchNotes ? { note: 'China peer note' } : {}),
      sources: marketTwin.sources.map((source) => ({
        ...source, realm: 'cn', queryId: searchId('cn'), leagueId: sourceLeague('cn'), sourceUrl: marketUrl('cn'),
      })),
    }
    if (workbenchOverview || workbenchAffixSearch || workbenchMarketSubtree) {
      chinaTwin.item = { ...chinaTwin.item, raw: raw('China overview ring', 125) }
      chinaTwin.fingerprint = createHash('sha256').update(chinaTwin.item.raw).digest('hex')
    }
    if (workbenchOriginalText || workbenchSimilar) {
      chinaTwin.item = { ...chinaTwin.item, raw: raw('Local build ring', 125) }
      chinaTwin.fingerprint = createHash('sha256').update(chinaTwin.item.raw).digest('hex')
      const directory = join(dir, 'SuperPoE2 NSH Preview', workbenchSimilar ? `equipment-library-smoke-${process.argv[4]}` : 'equipment-library/market', 'global')
      const listingId = 'original-text-unresolved'
      mkdirSync(directory, { recursive: true })
      writeFileSync(join(directory, `listing-${createHash('sha256').update(listingId).digest('hex')}.json`), JSON.stringify({
        schemaVersion: 1, kind: 'market-favorite', resolution: 'unresolved', realm: 'global', listingId,
        queryId: searchId('global'), leagueId: sourceLeague('global'), sourceUrl: marketUrl('global'), capturedAtMs: 1,
        snapshot: { id: listingId, itemLeague: sourceLeague('global'), name: 'Saved snapshot without PoB text', baseType: 'Amethyst Ring',
          rarity: 'Rare', itemLevel: null, implicitMods: [], explicitMods: ['+27 to maximum Mana'], price: null },
      }))
    }
    const archivedCustomPeer = { ...entry('legacy-archived-custom-ring', raw('Legacy archived ring', 55), [], 'custom-only'),
      collectionRoot: 'custom', archived: true, sources: customTwin.sources }
    const gridBuildItems = gridFixture ? Array.from({ length: 5 }, (_, index) => {
      const itemId = String(10001 + index)
      return entry('grid-build-' + index, raw(`Build grid ${index + 1}`, 81 + index), [pob(itemId)], original.id)
    }) : []
    const gridCustomItems = gridBuildItems.map((_, index) => ({
      ...entry('grid-custom-' + index, raw(index === 0 ? 'Custom grid 1 with a deliberately long equipment name' : `Custom grid ${index + 1}`,
        91 + index, workbenchSimilar && index === 1 ? 'Gold Ring' : undefined), [], localFolder.id),
      collectionRoot: 'custom', sources: customTwin.sources,
    }))
    const overviewCustomItems = workbenchOverview ? Array.from({ length: 8 }, (_, index) => ({
      ...entry(`overview-custom-${index}`, raw(`Custom filler ring ${index + 1}`, 91 + index), [], localFolder.id),
      collectionRoot: 'custom', sources: customTwin.sources,
    })) : []
    const lifeRing = { ...entry('search-life-ring', raw('Off-topic ring', 33).replace('maximum Mana', 'maximum Life'), [], localFolder.id),
      collectionRoot: 'custom', sources: customTwin.sources }
    const gridMarketItems = gridBuildItems.map((_, index) => ({
      ...entry('grid-market-' + index, raw(`Market grid ${index + 1}`, 101 + index), [], 'custom-only'),
      collectionRoot: 'market', sources: marketTwin.sources.map((source) => ({ ...source, listingId: 'grid-market-listing-' + index })),
    }))
    const backupEntries = customArchiveFixture ? [...localEntries, marketTwin, archivedCustomPeer, ...(workbenchAffixSearch ? [lifeRing] : [])]
      : customEditFixture ? [...localEntries, marketTwin] : localEntries
    const market = workbenchFixture ? [folder(localFolder.id, 'Trading collection', undefined, 0, 'market'),
      folder('custom-only', 'Market rings', localFolder.id, 0, 'market')] : []
    const marketSubtreeItems = workbenchMarketSubtree ? [{
      ...entry('market-folder-delete-deep', raw('Nested market ring', 77), [], 'market-deep'), collectionRoot: 'market',
      sources: marketTwin.sources.map(source => ({ ...source, listingId: 'deep-market-listing', sourceKey: 'fixture:market-deep' })),
    }] : []
    if (workbenchMarketSubtree) {
      market.push(folder('market-child', 'Saved subfolder', 'custom-only', 3, 'market'),
        folder('market-deep', 'Deep rings', 'market-child', 0, 'market'),
        folder('market-sibling', 'Other market rings', localFolder.id, workbenchMarketFolderOrder ? 1 : 0, 'market'))
    }
    if (workbenchMarketFolderOrder) market.push(folder('market-spare-root', 'Spare market collection', undefined, 1, 'market'))
    const conflict = entry(local.id, raw('Conflicting build ring', 40), [pob('9999')], outer.id)
    const invalid = entry('build-equipment-invalid', raw('Invalid build source ring', 50), [pob('')])
    const fallback = entry('build-equipment-fallback', raw('Fallback build ring', 60), [favorite])
    const incomingFolders = [deep, { ...localFolder, name: 'Conflicting build collection', parentId: outer.id },
      imported, outer, folder('build-cross-parent', 'Cross-root parent', 'custom-only'),
      folder('build-cycle-a', 'Cycle A', 'build-cycle-b'), folder('build-cycle-b', 'Cycle B', 'build-cycle-a')]
    const encode = (entry: { item: { raw: string } }, id: string) => '<Item id="' + id + '">\n' + entry.item.raw + '\n</Item>'
    const duplicate = sourceFixture ? encode(local, '9997') : ''
    const gridXml = gridBuildItems.map((item, index) => encode(item, String(10001 + index))).join('')
    const sourceXml = xml.replace('</Items>', encode(local, '9998') + encode(other, '9999') + duplicate + gridXml + '</Items>')
    assert.notEqual(sourceXml, xml)
    const build = { id: buildId, name: buildName, realm: 'global', source: 'pob', createdAt: date,
      updatedAt: date, importedBuildCode: encodeXmlToCode(sourceXml) }
    const builds = workbenchSource ? [build, { ...build, id: secondBuildId, name: 'Second equipment source', lastOpenedAt: date }] : [build]
    const includeChinaTwin = workbenchMetadata || workbenchSource || workbenchOriginalText || workbenchSimilar
      || workbenchOverview || workbenchAffixSearch || workbenchMarketSubtree
    const localBackupEntries = [...backupEntries, ...(includeChinaTwin ? [chinaTwin] : []),
      ...gridBuildItems, ...gridCustomItems, ...gridMarketItems, ...overviewCustomItems, ...marketSubtreeItems]
    const localBackupFolders = [localFolder, original, ...custom, ...market]
    for (const [name, entries, folders, rendererStorage] of [
      ['local', localBackupEntries, localBackupFolders, { 'pob2-saved-builds': JSON.stringify(builds) }],
      ['incoming', [conflict, other, invalid, { ...fallback, folderId: 'build-cross-parent' }], incomingFolders, {}],
    ] as const) {
      const content = await createSuperPoeBackup({ appVersion: '0.5.6', channel: 'dev', platform: 'win32', rendererStorage,
        main: { equipmentLibrary: { schemaVersion: 3, entries, folders, updatedAt: date }, marketMonitoring: null } })
      writeFileSync(join(dir, 'build-equipment-' + name + '.spoe-backup'), content)
    }
    if (workbenchAffixSearch) {
      const { EquipmentLibraryRepository } = await import('../../electron/equipmentLibraryRepository.js')
      const listingId = 'cn-affix-snapshot'
      const snapshot = { id: listingId, itemLeague: sourceLeague('cn'), name: 'Saved affix snapshot', baseType: 'Amethyst Ring',
        rarity: 'Rare', itemLevel: 75, implicitMods: ['+7% 火焰抗性'], explicitMods: ['+27 最大生命'], price: null }
      const directory = join(dir, 'SuperPoE2 NSH Preview', 'equipment-library/market/cn')
      mkdirSync(directory, { recursive: true })
      writeFileSync(join(directory, `listing-${createHash('sha256').update(listingId).digest('hex')}.json`), JSON.stringify({
        schemaVersion: 1, kind: 'market-favorite', resolution: 'unresolved', realm: 'cn', listingId,
        queryId: searchId('cn'), leagueId: sourceLeague('cn'), sourceUrl: marketUrl('cn'), capturedAtMs: 1, snapshot,
      }))
      // Compare the saved snapshot to Electron's original source-display fields; it has no usable PoB text in NSH.
      const localizedReference = { ...entry('localized-reference', `Rarity: RARE\n${snapshot.name}\n${snapshot.baseType}\nImplicits: 0`, []),
        collectionRoot: 'market', sources: [{ ...chinaTwin.sources[0], listingId, display: { locale: 'zh-CN',
          name: snapshot.name, baseType: snapshot.baseType, modifiers: [...snapshot.implicitMods, ...snapshot.explicitMods] } }] }
      const electronPath = join(dir, 'electron-affix-library.json')
      // NSH may reuse IDs across roots; the Electron comparison needs globally distinct directory and entry IDs.
      const electronEntries = [...localBackupEntries, localizedReference].map(row => ({ ...row,
        id: `${row.collectionRoot}-${row.id}`, ...(row.folderId ? { folderId: `${row.collectionRoot}-${row.folderId}` } : {}),
      }))
      const electronFolders = localBackupFolders.map(folder => ({ ...folder, id: `${folder.collectionRoot}-${folder.id}`,
        ...(folder.parentId ? { parentId: `${folder.collectionRoot}-${folder.parentId}` } : {}),
      }))
      writeFileSync(electronPath, JSON.stringify({ schemaVersion: 3, entries: electronEntries, folders: electronFolders, updatedAt: date }))
      const repository = new EquipmentLibraryRepository(electronPath)
      const buildLabel = 'Build: Local build ring', customLabel = 'Custom: Local build ring'
      const globalLabel = 'Global favorites: Local build ring', cnLabel = 'China favorites: China overview ring'
      const snapshotLabel = 'China favorites: Saved affix snapshot', lifeLabel = 'Custom: Off-topic ring'
      const archivedLabel = 'Custom: Legacy archived ring (archived)'
      const cases: Array<[name: string, realm: MarketRealm, query: string, labels: string[], archived?: boolean]> = [
        ['global-mana', 'global', '  mAxImUm MaNa  ', [buildLabel, customLabel, globalLabel]],
        ['china-mana', 'cn', '  mAxImUm MaNa  ', [buildLabel, customLabel, cnLabel]],
        ['global-implicit', 'global', '+11% to CHAOS resistance', [buildLabel, customLabel, globalLabel]],
        ['china-implicit', 'cn', '+11% to CHAOS resistance', [buildLabel, customLabel]],
        ['china-value', 'cn', '+125 to maximum Mana', [cnLabel]],
        ['global-other-value', 'global', '+125 to maximum Mana', []],
        ['china-localized', 'cn', '最大生命', [snapshotLabel]],
        ['global-other-language', 'global', '最大生命', []],
        ['china-localized-implicit', 'cn', '火焰抗性', [snapshotLabel]],
        ['global-header', 'global', 'Item Level: 75', []],
        ['global-life', 'global', 'maximum life', [lifeLabel]],
        ['china-life', 'cn', 'maximum life', [lifeLabel]],
        ['global-note', 'global', 'Custom imported note', [customLabel]],
        ['global-tag', 'global', 'imported TAG', [buildLabel]],
        ['global-folder', 'global', 'Market rings', [globalLabel]],
        ['global-archived-hidden', 'global', '+55 to maximum Mana', []],
        ['global-archived-shown', 'global', '+55 to maximum Mana', [archivedLabel], true],
        ['global-clear', 'global', '', [buildLabel, customLabel, globalLabel, lifeLabel]],
      ]
      const results = cases.map(([name, realm, query, expected, includeArchived]) => {
        const matching = [...repository.list({ collectionRoot: 'build', query, includeArchived }),
          ...repository.list({ collectionRoot: 'custom', query, includeArchived }),
          ...repository.list({ collectionRoot: 'market', realm, query, includeArchived })]
        const labels = matching.map(row => {
          const scope = row.collectionRoot === 'build' ? 'Build' : row.collectionRoot === 'custom' ? 'Custom'
            : realm === 'global' ? 'Global favorites' : 'China favorites'
          return `${scope}: ${row.view.name}${row.archived ? ' (archived)' : ''}`
        }).sort()
        assert.deepEqual(labels, [...expected].sort(), `Electron reference for ${name}`)
        return { name, realm, query, includeArchived: includeArchived ?? false, labels }
      })
      writeFileSync(join(dir, 'electron-equipment-affix-search.json'), JSON.stringify(results, null, 2))
      console.log(`PASS Electron equipment repository returned ${results.length} exact reference result sets in the two realms`)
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
  if (['equipment-workbench-tags-verify', 'equipment-workbench-notes-verify'].includes(process.argv[2])) {
    const notes = process.argv[2] === 'equipment-workbench-notes-verify'
    const prefix = notes ? 'equipment-notes' : 'equipment-tags'
    const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    const expected = read(`${prefix}-before.json`)
    const id = 'build-equipment-local'
    const listing = 'custom-edit-listing'
    const build = expected.buildEquipment.find((item) => item.id === id)
    const custom = expected.customEquipment.find((item) => item.id === id)
    const market = expected.marketFavorites.filter((item) => item.listingId === listing)
    assert.equal(market.length, 2)
    for (const entry of [custom, ...market]) assert.equal(entry.item.fingerprint, build.item.fingerprint)
    assert.deepEqual(expected.buildEquipmentTags[id], ['Imported tag'])
    assert.deepEqual(expected.customEquipmentTags[id], ['Custom imported'])
    assert.deepEqual(expected.marketFavoriteTags.global[listing], ['Market peer'])
    assert.deepEqual(expected.marketFavoriteTags.cn[listing], ['China peer'])
    if (notes) {
      assert.equal(expected.buildEquipmentNotes[id], 'Imported note')
      assert.equal(expected.customEquipmentNotes[id], 'Custom imported note')
      assert.equal(expected.marketFavoriteNotes.global[listing], 'Keep market note.')
      assert.equal(expected.marketFavoriteNotes.cn[listing], 'China peer note')
      expected.buildEquipmentNotes[id] = 'Build only\n  Second line'
      assert.deepEqual(read(`${prefix}-after-build.json`), expected)
      delete expected.customEquipmentNotes
      assert.deepEqual(read(`${prefix}-after-clear.json`), expected)
      expected.customEquipmentNotes = { [id]: 'Custom only\n  Second line' }
      assert.deepEqual(read(`${prefix}-after-custom.json`), expected)
      expected.marketFavoriteNotes.global[listing] = 'Global only\n  Second line'
    } else {
      expected.buildEquipmentTags[id] = ['Build only', 'Second tag']
      assert.deepEqual(read(`${prefix}-after-build.json`), expected)
      expected.customEquipmentTags[id] = ['Custom only', 'Second tag']
      assert.deepEqual(read(`${prefix}-after-custom.json`), expected)
      expected.marketFavoriteTags.global[listing] = ['Global only', 'Second tag']
    }
    assert.deepEqual(read('SuperPoE2 NSH Preview/build-library.v1.json'), expected)

    const backup = await parseSuperPoeBackup(readFileSync(join(dir, `${prefix}.spoe-backup`), 'utf8'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    const version = notes ? 14 : 13
    assert.equal(equipment.schemaVersion, version)
    const recovered = read(`${prefix}-recovery/SuperPoE2 NSH Preview/build-library.v1.json`)
    for (const key of ['buildEquipment', 'buildEquipmentTags', 'buildEquipmentNotes', 'customEquipment', 'customEquipmentTags', 'customEquipmentNotes', 'marketFavoriteTags', 'marketFavoriteNotes',
      'marketFolderMemberships', 'archivedCustomEquipment', 'customFolders', 'buildFolders', 'marketFolders']) {
      assert.deepEqual(recovered[key], expected[key], 'Recovery changed ' + key)
    }
    console.log(`PASS ${prefix}: each save changed only the intended root or realm; v${version} restore preserved metadata and records`)
    return
  }
  if (process.argv[2] === 'equipment-workbench-move-verify') {
    const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    const expected = read('equipment-move-before.json')
    const id = 'build-equipment-local'
    const listing = 'custom-edit-listing'
    const build = expected.buildEquipment.find((item) => item.id === id)
    const custom = expected.customEquipment.find((item) => item.id === id)
    const favorites = expected.marketFavorites.filter((item) => item.listingId === listing)
    assert.deepEqual(favorites.map(({ realm }) => realm).sort(), ['cn', 'global'])
    for (const entry of [custom, ...favorites]) assert.equal(entry.item.fingerprint, build.item.fingerprint)
    assert.equal(build.folderId, 'build-original')
    assert.equal(custom.folderId, 'shared-root')
    assert.deepEqual(expected.marketFolderMemberships, { cn: { [listing]: 'custom-only' }, global: { [listing]: 'custom-only' } })

    build.folderId = 'shared-root'
    assert.deepEqual(read('equipment-move-after-build.json'), expected)
    custom.folderId = 'custom-only'
    assert.deepEqual(read('equipment-move-after-custom.json'), expected)
    delete expected.marketFolderMemberships.global
    assert.deepEqual(read('SuperPoE2 NSH Preview/build-library.v1.json'), expected)
    console.log('PASS equipment workbench moves: each save changed only one folder membership; the same listing in the other realm and all metadata and item records matched')
    return
  }
  if (process.argv[2] === 'equipment-workbench-delete-verify') {
    const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    const expected = read('equipment-delete-before.json')
    const id = 'build-equipment-local'
    const listing = 'custom-edit-listing'
    const build = expected.buildEquipment.find((item) => item.id === id)
    const custom = expected.customEquipment.find((item) => item.id === id)
    const favorites = expected.marketFavorites.filter((item) => item.listingId === listing)
    assert.deepEqual(favorites.map(({ realm }) => realm).sort(), ['cn', 'global'])
    for (const entry of [custom, ...favorites]) assert.equal(entry.item.fingerprint, build.item.fingerprint)
    assert.deepEqual(expected.buildEquipmentTags[id], ['Imported tag'])
    assert.equal(expected.buildEquipmentNotes[id], 'Imported note')
    assert.deepEqual(expected.customEquipmentTags[id], ['Custom imported'])
    assert.equal(expected.customEquipmentNotes[id], 'Custom imported note')
    assert.ok(expected.archivedCustomEquipment.includes(id))
    assert.deepEqual(expected.archivedMarketFavorites, { global: [listing] })
    assert.deepEqual(expected.marketFavoriteTags.global[listing], ['Market peer'])
    assert.equal(expected.marketFavoriteNotes.global[listing], 'Keep market note.')
    assert.equal(expected.marketFolderMemberships.global[listing], 'custom-only')

    expected.buildEquipment = expected.buildEquipment.filter((item) => item.id !== id)
    delete expected.buildEquipmentTags
    delete expected.buildEquipmentNotes
    assert.deepEqual(read('equipment-delete-after-build.json'), expected)

    expected.marketFavorites = expected.marketFavorites.filter((item) => item.realm !== 'global' || item.listingId !== listing)
    delete expected.archivedMarketFavorites
    delete expected.marketFavoriteTags.global
    delete expected.marketFavoriteNotes.global
    delete expected.marketFolderMemberships.global[listing]
    assert.deepEqual(read('equipment-delete-after-global.json'), expected)

    expected.customEquipment = expected.customEquipment.filter((item) => item.id !== id)
    expected.archivedCustomEquipment = expected.archivedCustomEquipment.filter((itemId) => itemId !== id)
    delete expected.customEquipmentTags
    delete expected.customEquipmentNotes
    assert.deepEqual(read('SuperPoE2 NSH Preview/build-library.v1.json'), expected)
    console.log('PASS equipment workbench deletes: each commit removed only the selected record and its metadata; source builds, sibling cards and the other realm matched exactly')
    return
  }
  if (process.argv[2] === 'equipment-workbench-source-verify') {
    const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    const before = read('equipment-source-before.json')
    const after = read('SuperPoE2 NSH Preview/build-library.v1.json')
    const buildId = 'build-equipment-second-source'
    assert.deepEqual(before.buildEquipment.find(({ id }) => id === 'build-equipment-local').buildSources.map(({ buildId }) => buildId),
      ['build-equipment-fixture', buildId, 'not-restored-build'])
    assertProfileAfterReopening(after, before, buildId)
    console.log('PASS equipment workbench sources: only the chosen build’s lastOpenedAt changed; equipment and favorites match')
    return
  }
  if (process.argv[2] === 'equipment-workbench-archive-verify') {
    const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    const original = read('equipment-archive-before.json')
    const expected = structuredClone(original)
    const id = 'build-equipment-local'
    const listing = 'custom-edit-listing'
    const build = original.buildEquipment.find((item) => item.id === id)
    const custom = original.customEquipment.find((item) => item.id === id)
    const favorites = original.marketFavorites.filter((item) => item.listingId === listing)
    assert.deepEqual(favorites.map(({ realm }) => realm).sort(), ['cn', 'global'])
    for (const entry of [custom, ...favorites]) assert.equal(entry.item.fingerprint, build.item.fingerprint)
    assert.deepEqual(original.archivedCustomEquipment, ['legacy-archived-custom-ring'])
    assert.equal(original.archivedBuildEquipment, undefined)
    assert.equal(original.archivedMarketFavorites, undefined)

    expected.archivedBuildEquipment = [id]
    assert.deepEqual(read('equipment-archive-build.json'), expected)
    expected.archivedCustomEquipment = [id, ...original.archivedCustomEquipment]
    assert.deepEqual(read('equipment-archive-custom.json'), expected)
    expected.archivedMarketFavorites = { global: [listing] }
    assert.deepEqual(read('equipment-archive-global.json'), expected)

    delete expected.archivedBuildEquipment
    assert.deepEqual(read('equipment-unarchive-build.json'), expected)
    expected.archivedCustomEquipment = original.archivedCustomEquipment
    assert.deepEqual(read('equipment-unarchive-custom.json'), expected)
    assert.deepEqual(read('SuperPoE2 NSH Preview/build-library.v1.json'), original)
    console.log('PASS equipment workbench archive: each write was scoped to one archive flag; all records, tags, notes and folder memberships matched')
    return
  }
  if (process.argv[2] === 'equipment-workbench-verify') {
    const state = JSON.parse(readFileSync(join(dir, 'SuperPoE2 NSH Preview/build-library.v1.json'), 'utf8'))
    const build = state.buildEquipment.find((item) => item.id === 'build-equipment-local')
    const custom = state.customEquipment.find((item) => item.id === build.id)
    const market = state.marketFavorites.find((item) => item.listingId === 'custom-edit-listing')
    assert.equal(build.folderId, 'build-original')
    assert.equal(custom.folderId, 'shared-root')
    assert.deepEqual(build.buildSources, [{ kind: 'pob-import', buildId: 'build-equipment-fixture', pobItemId: '9998' }])
    assert.equal(market.realm, 'global')
    assert.equal(build.item.fingerprint, custom.item.fingerprint)
    assert.equal(build.item.fingerprint, market.item.fingerprint)
    assert.equal(state.buildFolders.find((folder) => folder.id === 'shared-root')?.name, 'Local build collection')
    assert.equal(state.customFolders.find((folder) => folder.id === 'shared-root')?.name, 'Separate custom collection')
    for (const realm of ['global', 'cn']) {
      assert.equal(state.marketFolders[realm].find((folder) => folder.id === 'shared-root')?.name, 'Trading collection')
      assert.equal(state.marketFolders[realm].find((folder) => folder.id === 'custom-only')?.name, 'Market rings')
    }
    assert.equal(state.customFolders.find((folder) => folder.id === 'custom-only')?.name, 'Archived rings')
    assert.deepEqual(state.marketFolderMemberships, { global: { 'custom-edit-listing': 'custom-only' } })
    console.log('PASS equipment workbench profile: same-fingerprint records, overlapping directory IDs, source references and realm membership remain separate')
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
  if (process.argv[2] === 'custom-equipment-folder-order-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('custom-equipment-before-folder-order.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const workshop = before.customFolders.find((folder) => folder.id === 'custom-parent')
    const outer = before.customFolders.find((folder) => folder.id === 'custom-outer')
    const first = before.customFolders.find((folder) => folder.id === 'shared-root')
    const second = before.customFolders.find((folder) => folder.id === 'custom-sibling')
    assert.equal(workshop.parentId, undefined)
    assert.equal(outer.parentId, undefined)
    assert.equal(first.parentId, workshop.id)
    assert.equal(second.parentId, workshop.id)
    assert.deepEqual([workshop.sortOrder, outer.sortOrder, first.sortOrder, second.sortOrder], [0, 1, 0, 5])
    assert.equal(before.customEquipment.find((item) => item.id === 'build-equipment-local')?.folderId, first.id)
    assert.deepEqual(before.archivedCustomEquipment, ['legacy-archived-custom-ring'])
    assert.equal(before.buildFolders.find((folder) => folder.id === first.id)?.name, 'Local build collection')
    assert.equal(before.marketFavorites[0]?.listingId, 'custom-edit-listing')
    workshop.sortOrder = 1
    outer.sortOrder = 0
    first.sortOrder = 1
    second.sortOrder = 0
    assert.deepEqual(cold, before)
    console.log('PASS custom folder order profile: only four sibling sortOrder fields changed; hierarchy, equipment membership, archive state and other sources match exactly')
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
    assertProfileAfterReopening(cold, before, 'build-equipment-fixture')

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
    assertProfileAfterReopening(after, expected, 'build-equipment-fixture')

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
  if (process.argv[2] === 'custom-equipment-archive-verify') {
    const load = (file: string) => readFileSync(join(dir, file), 'utf8')
    const profile = (file: string) => JSON.parse(load(file))
    const before = profile('custom-equipment-before-archive.json')
    const archived = profile('custom-equipment-archived.json')
    const active = profile('custom-equipment-unarchived.json')
    const { referenceSites: _restoredSites, ...afterConflict } = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const restored = profile('custom-archive-restore/SuperPoE2 NSH Preview/build-library.v1.json')
    const id = 'build-equipment-local'
    const custom = before.customEquipment.find((item) => item.id === id)
    const build = before.buildEquipment.find((item) => item.id === id)
    const market = before.marketFavorites.find((item) => item.listingId === 'custom-edit-listing')
    assert.equal(custom.folderId, 'shared-root')
    assert.equal(build.item.fingerprint, custom.item.fingerprint)
    assert.equal(market.item.fingerprint, custom.item.fingerprint)
    assert.deepEqual(before.archivedCustomEquipment, ['legacy-archived-custom-ring'])
    assert.deepEqual(archived, { ...before, archivedCustomEquipment: [id, 'legacy-archived-custom-ring'] })
    assert.deepEqual(active, before)
    const { referenceSites: _priorSites, ...beforeConflict } = active
    assert.deepEqual(afterConflict, beforeConflict)
    const backup = await parseSuperPoeBackup(load('custom-equipment-archive.spoe-backup'))
    const equipment = backup.data.main.equipmentLibrary as Record<string, unknown>
    assert.equal(equipment.format, 'superpoe-nsh-equipment')
    assert.equal(equipment.schemaVersion, 12)
    assert.deepEqual(equipment.custom, archived.customEquipment)
    for (const key of ['archivedCustomEquipment', 'customFolders']) assert.deepEqual(equipment[key], archived[key], key)
    for (const key of ['archivedCustomEquipment', 'customEquipment', 'customFolders', 'buildEquipment', 'marketFavorites']) {
      assert.deepEqual(restored[key], archived[key], key)
    }
    console.log('PASS custom equipment archive: only archive flags changed; Electron import, same-ID build and market peers, v12 export and restore, local conflict precedence')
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
  if (process.argv[2] === 'custom-equipment-folder-move-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('custom-equipment-before-folder-move.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const moved = before.customFolders.find((folder) => folder.id === 'shared-root')
    const destination = before.customFolders.find((folder) => folder.id === 'custom-sibling')
    const child = before.customFolders.find((folder) => folder.id === 'custom-only')
    assert.equal(moved.parentId, 'custom-parent')
    assert.equal(destination.parentId, moved.parentId)
    assert.equal(child.parentId, moved.id)
    assert.equal(before.customFolders.find((folder) => folder.id === 'custom-grandchild')?.parentId, child.id)
    assert.equal(before.customEquipment.find((item) => item.id === 'build-equipment-local')?.folderId, moved.id)
    assert.equal(before.customEquipment.find((item) => item.id === 'legacy-archived-custom-ring')?.folderId, child.id)
    assert.deepEqual(before.archivedCustomEquipment, ['legacy-archived-custom-ring'])
    assert.equal(before.buildFolders.find((folder) => folder.id === moved.id)?.name, 'Local build collection')
    assert.equal(before.marketFavorites[0]?.listingId, 'custom-edit-listing')
    moved.parentId = destination.id
    moved.sortOrder = 0
    destination.sortOrder = 0
    assert.deepEqual(cold, before)
    console.log('PASS custom folder move profile: only the selected parent link and affected sibling order changed; subtree, equipment, archive state and other sources match exactly')
    return
  }
  if (process.argv[2] === 'custom-equipment-folder-delete-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('custom-equipment-before-delete.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const target = before.customFolders.find((folder) => folder.id === 'shared-root')
    const child = before.customFolders.find((folder) => folder.id === 'custom-only')
    const sibling = before.customFolders.find((folder) => folder.id === 'custom-sibling')
    const direct = before.customEquipment.find((item) => item.id === 'build-equipment-local')
    assert.equal(target.parentId, 'custom-parent')
    assert.equal(child.parentId, target.id)
    assert.equal(before.customFolders.find((folder) => folder.id === 'custom-grandchild')?.parentId, child.id)
    assert.equal(direct.folderId, target.id)
    assert.equal(before.customEquipment.find((item) => item.id === 'legacy-archived-custom-ring')?.folderId, child.id)
    assert.deepEqual(before.archivedCustomEquipment, ['legacy-archived-custom-ring'])
    assert.equal(before.buildFolders.find((folder) => folder.id === target.id)?.name, 'Local build collection')
    assert.equal(before.marketFavorites[0]?.listingId, 'custom-edit-listing')
    before.customFolders = before.customFolders.filter((folder) => folder.id !== target.id)
    child.parentId = target.parentId
    child.sortOrder = 0
    sibling.sortOrder = 1
    direct.folderId = target.parentId
    assert.deepEqual(cold, before)
    console.log('PASS custom folder deletion profile: only the selected directory was removed; direct children and equipment promoted one level, deeper links, archive and other sources intact')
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
  if (process.argv[2] === 'custom-equipment-folder-rename-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('custom-equipment-before-rename.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const parent = before.customFolders.find((folder) => folder.id === 'shared-root')
    const child = before.customFolders.find((folder) => folder.id === 'custom-only')
    assert.equal(parent.name, 'Separate custom collection')
    assert.equal(child.parentId, parent.id)
    assert.equal(before.customEquipment.find((item) => item.id === 'build-equipment-local')?.folderId, parent.id)
    assert.equal(before.customEquipment.find((item) => item.id === 'legacy-archived-custom-ring')?.folderId, child.id)
    assert.deepEqual(before.archivedCustomEquipment, ['legacy-archived-custom-ring'])
    assert.equal(before.buildFolders.find((folder) => folder.id === parent.id)?.name, 'Local build collection')
    assert.equal(before.marketFavorites[0]?.listingId, 'custom-edit-listing')
    parent.name = 'Renamed custom collection'
    assert.deepEqual(cold, before)
    console.log('PASS custom folder rename profile: only selected folder name changed; IDs, descendant links, memberships, archive state and other sources match exactly')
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
  if (process.argv[2] === 'custom-equipment-folder-create-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('custom-equipment-before-folder-create.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const [parent, child] = cold.customFolders.slice(before.customFolders.length)
    const rootOrder = Math.max(...before.customFolders.filter((folder) => !folder.parentId).map((folder) => folder.sortOrder))
    assert.deepEqual(parent, { id: parent.id, name: 'Custom workshop', sortOrder: rootOrder + 1 })
    assert.deepEqual(child, { id: child.id, name: 'Trial rings', parentId: parent.id, sortOrder: 0 })
    assert.notEqual(child.id, parent.id)
    assert.deepEqual(cold, { ...before, customFolders: [...before.customFolders, parent, child] })
    console.log('PASS custom folder profile: only two custom folders added; existing folder membership, archive flags, build equipment and market favorites unchanged')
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
  if (process.argv[2] === 'custom-equipment-move-verify') {
    const profile = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
    const before = profile('custom-equipment-before-move.json')
    const atRoot = profile('custom-equipment-at-root.json')
    const cold = profile('SuperPoE2 NSH Preview/build-library.v1.json')
    const id = 'build-equipment-local'
    const ring = before.customEquipment.find((item) => item.id === id)
    const build = before.buildEquipment.find((item) => item.id === id)
    const market = before.marketFavorites.find((item) => item.listingId === 'custom-edit-listing')
    assert.equal(ring.folderId, 'shared-root')
    assert.equal(build.item.fingerprint, ring.item.fingerprint)
    assert.equal(market.item.fingerprint, ring.item.fingerprint)
    assert.deepEqual(before.archivedCustomEquipment, [id, 'legacy-archived-custom-ring'])
    delete ring.folderId
    assert.deepEqual(atRoot, before)
    ring.folderId = 'custom-only'
    assert.deepEqual(cold, before)
    console.log('PASS custom move profile: only folderId changed (shared-root → custom root → custom-only); archive flags, original PoB text and same-fingerprint build and market entries match exactly')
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
      source: { state: 'saved'; id: string; league: string };
    }> }
    assert.deepEqual(monitoring, {
      format: 'superpoe-nsh-live-targets', schemaVersion: 4,
      targets: ['cn', 'global'].map(realm => ({ realm, league: 'Fixture + 赛季',
        body: { query: { name: 'chosen-' + realm }, sort: { price: 'asc' } },
        source: { state: 'saved', id: 'chosen-' + realm, league: 'Fixture + 赛季' },
      })),
    })
    // Keep the existing v1 per-realm conflict test explicit alongside the current export.
    const legacyLive = { ...monitoring, schemaVersion: 1, targets: monitoring.targets.map(({ realm, league, body }) => ({ realm, league, body })) }
    writeFileSync(join(dir, 'equipment-legacy-live.spoe-backup'), await createSuperPoeBackup({ ...backup.writtenBy,
      rendererStorage: backup.data.rendererStorage, main: { ...backup.data.main, marketMonitoring: legacyLive },
    }))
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
    const source = await parseSuperPoeBackup(readFileSync(join(dir, 'equipment-legacy-live.spoe-backup'), 'utf8'))
    const recovered = await parseSuperPoeBackup(readFileSync(join(dir, 'live-recovered.spoe-backup'), 'utf8'))
    const original = source.data.main.marketMonitoring as { targets: unknown[] }
    assert.deepEqual(recovered.data.main.marketMonitoring, {
      format: 'superpoe-nsh-live-targets', schemaVersion: 1,
      targets: [{ realm: 'cn', league: 'Local China Live target', body: { query: { name: 'local-cn-live' }, sort: { price: 'asc' } } }, original.targets[1]],
    })
    console.log('PASS cold re-export keeps local China conditions and restores original Global conditions')
    return
  }
  if (process.argv[2] === 'prepare-legacy-build-backup' || process.argv[2] === 'verify-legacy-build-backup') {
    const [backupPath, referencePath] = process.argv.slice(4)
    const backup = await parseSuperPoeBackup(readFileSync(backupPath, 'utf8'))
    const builds = JSON.parse(backup.data.rendererStorage['pob2-saved-builds']!) as SavedBuild[]
    assert.equal(builds.length, 1)
    const [legacy] = builds
    assert.ok(legacy.importedBuildCode == null || legacy.importedBuildCode === '', 'The backup already contains PoB Code')
    const reference = await parseSuperPoeBuildFile(readFileSync(referencePath, 'utf8'))
    const { id, metadata, pob } = reference.envelope.data
    assert.equal(id, legacy.id)
    assert.equal(metadata.name, legacy.name)
    const decoded = decodeBuildCode(pob.code)
    assert.equal(decoded.treeVersion, legacy.treeVersion)
    assert.deepEqual(decoded.nodes, [...new Set(legacy.allocatedNodes)])

    if (process.argv[2] === 'prepare-legacy-build-backup') {
      const mixed = await createSuperPoeBackup({ ...backup.writtenBy, rendererStorage: {
        'pob2-language': 'zh-rTW',
        'pob2-saved-builds': JSON.stringify([
          { ...legacy, id: 'legacy-restore-valid-build', name: 'Valid build in rejected backup', importedBuildCode: pob.code },
          { ...legacy, id: 'legacy-restore-unavailable-tree', treeVersion: '9_99' },
        ]),
      }, main: { equipmentLibrary: null, marketMonitoring: null } })
      writeFileSync(join(dir, 'invalid-legacy-build-mixed.spoe-backup'), mixed)
      writeFileSync(join(dir, 'legacy-build-backup-fixture.json'), JSON.stringify({ name: legacy.name }))
      console.log('PASS Electron backup has one saved tree without PoB Code; its .spoe reference contains the same allocated nodes')
      return
    }

    const restored = JSON.parse(readFileSync(join(dir, 'legacy-build-restored-library.json'), 'utf8'))
    const coldProfile = JSON.parse(readFileSync(join(dir, 'SuperPoE2 NSH Preview/build-library.v1.json'), 'utf8'))
    const [stored] = restored.builds as SuperPoeBuildRecord[]
    assert.equal(restored.builds.length, 1)
    assert.equal(stored.id, id)
    assert.deepEqual(stored.metadata, { ...metadata, updatedAt: legacy.updatedAt, lastOpenedAt: legacy.lastOpenedAt || legacy.updatedAt })
    assert.ok(decodeBuildCode(stored.pob.code).xml === reference.xml, 'Restored library XML differs from Electron export')
    assert.equal(stored.pob.contentHash, pob.contentHash)
    assertProfileAfterReopening(coldProfile, restored, id)
    const coldExportedFile = await parseSuperPoeBuildFile(readFileSync(join(dir, 'legacy-build-cold.spoe'), 'utf8'))
    assert.equal(coldExportedFile.envelope.data.id, id)
    assert.ok(coldExportedFile.xml === reference.xml, 'Cold .spoe XML differs from Electron export')
    const coldBackup = await parseSuperPoeBackup(readFileSync(join(dir, 'legacy-build-cold.spoe-backup'), 'utf8'))
    const [coldBuild, ...others] = JSON.parse(coldBackup.data.rendererStorage['pob2-saved-builds']!) as SavedBuild[]
    assert.equal(coldBuild.id, id)
    assert.equal(others.length, 0)
    assert.ok(decodeBuildCode(coldBuild.importedBuildCode!).xml === reference.xml, 'Cold backup XML differs from Electron export')
    assert.deepEqual(coldBuild.nodeWeaponSets, decoded.nodeWeaponSets)
    assert.deepEqual(coldBuild.nodeAttributeSelections, decoded.nodeAttributeSelections)
    const xmlBytes = Buffer.byteLength(reference.xml)
    const xmlSha256 = createHash('sha256').update(reference.xml).digest('hex')
    writeFileSync(join(dir, 'legacy-build-xml-verification.json'), JSON.stringify({ id, treeVersion: decoded.treeVersion,
      classId: decoded.classId, ascendClassId: decoded.ascendClassId, allocatedNodes: decoded.nodes.length,
      weaponSet1Nodes: Object.values(decoded.nodeWeaponSets).filter(mode => mode === 1).length,
      weaponSet2Nodes: Object.values(decoded.nodeWeaponSets).filter(mode => mode === 2).length,
      attributeOverrides: Object.keys(decoded.nodeAttributeSelections).length,
      xmlBytes, xmlSha256, identicalXml: ['Electron .spoe', 'NSH restored library', 'NSH cold .spoe', 'NSH cold .spoe-backup'],
      sourceBackupPayloadHash: backup.payloadHash, coldBackupPayloadHash: coldBackup.payloadHash,
    }, null, 2) + '\n')
    console.log(`PASS identical full PoB XML in Electron and three NSH readbacks: ${xmlBytes} bytes, SHA-256 ${xmlSha256}`)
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
  if (process.argv[2] === 'prepare-damage-graph') {
    mkdirSync(dir, { recursive: true })
    const build = PobBuildObject.fromXml(xml)
    assert.ok(build.apply({ type: 'set-config-input', name: 'customMods', value: '25% of Cold Damage Converted to Lightning Damage' }).changed)
    const fixture = build.toXml()
    const calcMode = getImportedCalculationMode(fixture)
    const groupId = '8'
    const [{ SkillDetails: group }] = runLuaFixture(fixture, [{ skillGroupId: groupId, calcMode }]) as CalcResult[]
    const iceNova = group?.activeSkills.find(skill => skill.skillId === 'IceNovaPlayer')
    assert.ok(iceNova)
    const [result] = runLuaFixture(fixture, [{ skillGroupId: groupId, activeSkillIndex: iceNova.index, statSetIndex: 1, calcMode }]) as CalcResult[]
    const report = buildDamageStructureReportData(result, undefined, { calculationScope: 'selectedSkill' })!
    assert.equal(result.SkillDetails?.activeSkillIndex, iceNova.index)
    assert.equal(result.SkillDetails?.statSetIndex, 1)
    assert.deepEqual(report.conversions.map(flow => [flow.from, flow.to, flow.value, flow.source]), [['cold', 'lightning', 25, 'Custom']])
    assert.deepEqual(report.gains.map(flow => [flow.from, flow.to, flow.value, flow.source]), [['all', 'fire', 71, 'Item:14:Sacred Flame, Shrine Sceptre']])
    const graph = buildDamageFlowGraph(report, 'en', result.SkillLevel)
    assert.deepEqual(graph.edges.flatMap(edge => edge.transfer ? [[edge.from, edge.to, edge.transfer.value, !!edge.dashed]] : []), [
      ['base-cold', 'conversion-lightning', 25, false],
      ['base-cold', 'gain-fire', 71, true],
      ['conversion-lightning', 'gain-fire', 71, true],
    ])
    assert.ok(!graph.edges.some(edge => edge.from === 'base-fire'), 'Gain-only Fire must not have a base path')
    const now = new Date().toISOString()
    writeFileSync(join(dir, 'damage-graph.spoe'), await createSuperPoeBuildFile({
      id: 'damage-graph-fixture', name: 'Damage graph comparison', realm: 'global', source: 'pob',
      createdAt: now, updatedAt: now, code: encodeXmlToCode(fixture), xml: fixture,
      appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    }))
    writeFileSync(join(dir, 'damage-graph-lua.json'), JSON.stringify({
      xmlHash: 'sha256:' + createHash('sha256').update(fixture).digest('hex'), calcMode, groupId, activeSkillIndex: iceNova.index,
      totalDps: report.totalDps, types: report.finalDamageTypes, flowSources: [...report.conversions, ...report.gains],
      transfers: graph.edges.filter(edge => edge.transfer),
      nodes: graph.nodes.filter(node => ['base-cold', 'conversion-lightning', 'gain-fire', 'final'].includes(node.id)),
    }, null, 2))
    return
  }
  if (process.argv[2] === 'prepare-damage-skills' || process.argv[2] === 'prepare-damage-forms') {
    const forms = process.argv[2] === 'prepare-damage-forms'
    const file = forms ? 'damage-forms' : 'damage-skills'
    mkdirSync(dir, { recursive: true })
    const fixture = PobBuildObject.fromXml(xml).toXml()
    const calcMode = getImportedCalculationMode(fixture)
    const groupId = '8'
    const [baseline, group] = runLuaFixture(fixture, [{}, { skillGroupId: groupId, calcMode }]) as CalcResult[]
    const candidates = getAnalysisSkillScope(baseline, false).entries
    const selected = (forms
      ? [{ skillId: 'IceNovaPlayer', statSetIndex: 1 }, { skillId: 'IceNovaPlayer', statSetIndex: 2 }]
      : [{ skillId: 'ArcPlayer', statSetIndex: undefined }, { skillId: 'IceNovaPlayer', statSetIndex: undefined }]
    ).map(({ skillId, statSetIndex }) => {
      const entry = candidates.find(candidate => candidate.groupId === groupId && candidate.skillId === skillId)
      assert.ok(entry)
      const skill = findAnalysisSkill(group.SkillDetails?.activeSkills ?? [], entry)
      assert.ok(skill)
      return { entry, index: skill.index, statSetIndex }
    })
    const reports = runLuaFixture(fixture, selected.map(({ index, statSetIndex }) => ({ skillGroupId: groupId, activeSkillIndex: index, statSetIndex, calcMode }))) as CalcResult[]
    const now = new Date().toISOString()
    const spoe = await createSuperPoeBuildFile({
      id: 'damage-skills-fixture', name: 'Damage skill comparison', realm: 'global', source: 'pob', createdAt: now, updatedAt: now,
      code: encodeXmlToCode(fixture), xml: fixture, appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    })
    writeFileSync(join(dir, file + '.spoe'), spoe)
    writeFileSync(join(dir, file + '-lua.json'), JSON.stringify({
      xmlHash: 'sha256:' + createHash('sha256').update(fixture).digest('hex'), calcMode,
      skills: reports.map((result, i) => {
        const { entry, index, statSetIndex } = selected[i]
        const damage = analysisSkillDamage(result, entry)
        const report = buildDamageStructureReportData(result, undefined, { calculationScope: 'selectedSkill', totalDps: damage.dps, finalDamageDps: damage.finalDamageDps })!
        assert.equal(result.SkillDetails?.activeSkillIndex, index)
        assert.equal(result.SkillDetails?.activeSkills.find(option => option.index === index)?.skillId, entry.skillId)
        assert.equal(report.baseRole, 'skillLevel')
        const form = result.SkillDetails.statSets.find(option => option.index === statSetIndex)?.label
        if (forms) {
          assert.equal(result.SkillDetails.statSetIndex, statSetIndex)
          assert.equal(form, i === 0 ? 'Ice Nova' : 'Cold-Infused')
        }
        return { name: entry.name, groupId, skillId: entry.skillId, index, form, statSetIndex, dps: report.totalDps, averageHit: report.averageHit,
          effectiveRate: report.effectiveRate, baseRole: report.baseRole, damageSource: result.SkillDetails.damageSource, types: report.finalDamageTypes,
          baseRanges: report.combinedBaseRanges }
      }),
    }, null, 2))
    return
  }
  if (process.argv[2] === 'prepare-tree-allocation') {
    const id = 'tree-allocation-fixture'
    const name = 'Consecutive passive allocation'
    const original = PobBuildObject.fromXml(xml).getTreeState()
    const tree = JSON.parse(readFileSync(`public/data/tree-web-${original.treeVersion}.json`, 'utf8'))
    const player = resolveTreeClass(tree, original)
    assert.ok(player)
    const startId = player[1].startNodeId
    assert.ok(startId)
    const start = tree.nodes[startId]
    const ids = ['44871', '30346']
    const adjacent = (from: string, to: string) => [...(tree.nodes[from].in || []), ...(tree.nodes[from].out || [])].includes(to)
    assert.ok(adjacent(startId, ids[0]) && adjacent(ids[0], ids[1]) && !adjacent(startId, ids[1]))
    const targets = ids.map(id => {
      const node = tree.nodes[id]
      assert.ok(node.type === 'Normal' && !node.isAttribute && !node.isJewelSocket && !node.ascendancyName)
      return { id, name: node.name, dx: node.x - start.x, dy: node.y - start.y }
    })
    const document = parsePobXml(xml)
    const [treeSection] = getPobXmlDirectChildren(document.root, 'Tree')
    const [spec] = getPobXmlDirectChildren(treeSection, 'Spec')
    spec.attrib.nodes = ''
    spec.children = spec.children.filter(child => child.kind !== 'element' || !['URL', 'WeaponSet1', 'WeaponSet2', 'Overrides'].includes(child.elem))
    const fixture = PobBuildObject.fromXml(serializePobXml(document)).toXml()
    const now = new Date().toISOString()
    writeFileSync(join(dir, 'tree-allocation.spoe'), await createSuperPoeBuildFile({
      id, name, realm: 'global', source: 'pob', createdAt: now, updatedAt: now,
      code: encodeXmlToCode(fixture), xml: fixture, appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    }))
    writeFileSync(join(dir, 'tree-allocation-reference.json'), JSON.stringify({ id, startId, targets }, null, 2))
    return
  }
  if (process.argv[2] === 'verify-tree-allocation') {
    const fixture = await parseSuperPoeBuildFile(readFileSync(join(dir, 'tree-allocation.spoe'), 'utf8'))
    const reference = JSON.parse(readFileSync(join(dir, 'tree-allocation-reference.json'), 'utf8')) as {
      id: string; startId: string; targets: Array<{ id: string; name: string }>
    }
    const ui = JSON.parse(readFileSync(join(dir, 'tree-allocation-ui.json'), 'utf8')) as Array<{
      stage: string; passives: string
      drawn: { sessionId: string; revision: number; allocation: { count: number; nodeIds: string[] } }
      hit?: { hoveredNode: string; sessionId: string; revision: number; pointer: number[] }
    }>
    const stages = ['initial', 'first', 'second']
    const baseline = PobBuildObject.fromXml(fixture.xml).toXml()
    const nodesAttribute = /(<Spec\b[^>]*\bnodes=")(")/
    assert.match(baseline, nodesAttribute)
    assert.deepEqual(ui.map(observation => observation.stage), stages)
    for (const [index, observed] of ui.entries()) {
      const expected = reference.targets.slice(0, index).map(target => target.id)
      assert.equal(observed.drawn.sessionId, ui[0].drawn.sessionId)
      assert.equal(observed.drawn.revision, index)
      assert.equal(observed.passives, `Passives: ${index} · revision ${index}`)
      assert.equal(observed.drawn.allocation.count, expected.length)
      assert.deepEqual([...observed.drawn.allocation.nodeIds].sort(), [...expected].sort())
      if (index > 0) {
        assert.equal(observed.hit?.hoveredNode, expected[index - 1])
        assert.equal(observed.hit?.sessionId, ui[0].drawn.sessionId)
        assert.equal(observed.hit?.revision, index - 1)
      }
    }
    const saves = [0, 2].map(index => {
      const stage = stages[index]
      const expected = reference.targets.slice(0, index).map(target => target.id)
      const library = JSON.parse(readFileSync(join(dir, `tree-allocation-${stage}-library.json`), 'utf8')) as {
        builds: Array<SuperPoeBuildRecord & { fileRevision: number }>
      }
      assert.equal(library.builds.length, 1)
      const [record] = library.builds
      assert.equal(record.id, reference.id)
      const xml = decodeBuildCode(record.pob.code).xml
      const hash = 'sha256:' + createHash('sha256').update(xml).digest('hex')
      assert.equal(hash, record.pob.contentHash)
      assert.equal(xml, baseline.replace(nodesAttribute, (_match, head, tail) => `${head}${expected.join(',')}${tail}`),
        `${stage}: only Spec/@nodes may change`)
      const tree = PobBuildObject.fromXml(xml).getTreeSpecStates()
      assert.equal(tree.activeSpecIndex, 1)
      assert.equal(tree.specs.length, 1)
      assert.deepEqual(tree.specs[0].nodes, expected)
      const path = `tree-allocation-${stage}.xml`
      writeFileSync(join(dir, path), xml)
      return { stage, path, hash, nodes: expected, fileRevision: record.fileRevision }
    })
    for (let i = 1; i < saves.length; i += 1) assert.equal(saves[i].fileRevision, saves[i - 1].fileRevision + 1)
    writeFileSync(join(dir, 'tree-allocation-verification.json'), JSON.stringify({
      runtime: 'Windows native UI + WebView2 Pixi', input: 'WebView2 pointer dispatch at physical client coordinates',
      activeSpecIndex: 1, ...reference, ui, saves, onlySpecNodesChanged: true,
    }, null, 2))
    console.log('PASS Pixi: [] → [44871] → [44871, 30346]; explicit save changed only the active Spec nodes in the complete PoB XML.')
    return
  }
  if (process.argv[2] === 'prepare-tree-spec') {
    const id = 'tree-spec-fixture'
    const name = 'Dual Spec jewel comparison'
    const original = PobBuildObject.fromXml(xml).getTreeState()
    const tree = JSON.parse(readFileSync(`public/data/tree-web-${original.treeVersion}.json`, 'utf8'))
    const document = parsePobXml(xml)
    const [treeSection] = getPobXmlDirectChildren(document.root, 'Tree')
    const [first] = getPobXmlDirectChildren(treeSection, 'Spec')
    const second = structuredClone(first)
    const shared = '21984'
    const onlyFirst = '26196'
    const onlySecond = '32763'
    for (const node of [shared, onlyFirst, onlySecond]) {
      assert.ok(original.nodes.includes(node) && tree.nodes[node]?.isJewelSocket)
    }
    const nodes1 = original.nodes.filter(node => node !== onlySecond)
    const nodes2 = original.nodes.filter(node => node !== onlyFirst && tree.nodes[node]?.ascendancyName !== 'Stormweaver')
    assert.equal(tree.nodes['22147']?.ascendancyName, 'Chronomancer')
    nodes2.push('22147')
    first.attrib.nodes = nodes1.join(',')
    Object.assign(second.attrib, { nodes: nodes2.join(','), ascendClassId: '2', ascendancyInternalId: 'Sorceress2' })
    treeSection.children.push(second)

    const fixture = PobBuildObject.fromXml(serializePobXml(document))
    const specs = [
      { index: 1, ascendancy: 'Stormweaver', nodes: nodes1, exclusiveSocket: onlyFirst, absentSocket: onlySecond, sockets: [
        { node: shared, name: 'Storm Shared Ruby', base: 'Ruby', mod: '3% increased maximum Life' },
        { node: onlyFirst, name: 'Storm Branch Emerald', base: 'Emerald', mod: '4% increased Global Critical Hit Chance' },
      ] },
      { index: 2, ascendancy: 'Chronomancer', nodes: nodes2, exclusiveSocket: onlySecond, absentSocket: onlyFirst, sockets: [
        { node: shared, name: 'Chrono Shared Sapphire', base: 'Sapphire', mod: '3% increased maximum Mana' },
        { node: onlySecond, name: 'Chrono Branch Ruby', base: 'Ruby', mod: '5% increased Fire Damage' },
      ] },
    ].map(spec => {
      fixture.apply({ type: 'set-active-tree-spec', specIndex: spec.index })
      const sockets = spec.sockets.map(({ node, name: jewelName, base, mod }) => {
        const raw = ['Rarity: RARE', jewelName, base, 'Implicits: 0', mod].join('\n')
        assert.ok(fixture.apply({ type: 'bind-tree-jewel-raw', nodeId: node, raw }).changed)
        const item = fixture.getPassiveJewelRaw(node)
        assert.ok(item)
        return { node, name: jewelName, itemId: item.itemId, raw }
      })
      return { ...spec, sockets }
    })
    assert.equal(new Set(specs.flatMap(spec => spec.sockets.map(socket => socket.itemId))).size, 4)
    fixture.apply({ type: 'set-active-tree-spec', specIndex: 1 })
    const fixtureXml = fixture.toXml()
    const now = new Date().toISOString()
    writeFileSync(join(dir, 'tree-spec.spoe'), await createSuperPoeBuildFile({
      id, name, realm: 'global', source: 'pob', createdAt: now, updatedAt: now,
      code: encodeXmlToCode(fixtureXml), xml: fixtureXml, appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    }))
    writeFileSync(join(dir, 'tree-spec-reference.json'), JSON.stringify({ id, name, specs }, null, 2))
    return
  }
  if (process.argv[2] === 'verify-tree-spec') {
    const fixture = await parseSuperPoeBuildFile(readFileSync(join(dir, 'tree-spec.spoe'), 'utf8'))
    const reference = JSON.parse(readFileSync(join(dir, 'tree-spec-reference.json'), 'utf8')) as {
      id: string
      specs: Array<{ index: number; ascendancy: string; nodes: string[]; exclusiveSocket: string; absentSocket: string
        sockets: Array<{ node: string; name: string; itemId: string; raw: string }> }>
    }
    const observations = JSON.parse(readFileSync(join(dir, 'tree-spec-ui.json'), 'utf8')) as Array<{
      stage: string; index: number; revision: number; passives: string; projectedAscendancy: string
      absentSocket: string; sockets: Array<{ node: string; name: string; canvas: string }>
    }>
    const stages = ['initial', 'second', 'first-again', 'second-again', 'cold']
    const indices = [1, 2, 1, 2, 2]
    assert.deepEqual(observations.map(obs => obs.stage), stages)
    const baseline = PobBuildObject.fromXml(fixture.xml).toXml()
    const treeAttribute = /(<Tree\b[^>]*\bactiveSpec=")1(")/
    assert.match(baseline, treeAttribute)
    const saves = stages.map((stage, i) => {
      const index = indices[i]
      const observation = observations[i]
      const library = JSON.parse(readFileSync(join(dir, `tree-spec-${stage}-library.json`), 'utf8')) as {
        builds: Array<SuperPoeBuildRecord & { fileRevision: number }>
      }
      assert.equal(library.builds.length, 1)
      const [record] = library.builds
      assert.equal(record.id, reference.id)
      const xml = decodeBuildCode(record.pob.code).xml
      const hash = 'sha256:' + createHash('sha256').update(xml).digest('hex')
      assert.equal(hash, record.pob.contentHash)
      assert.equal(xml, baseline.replace(treeAttribute, (_match, head, tail) => `${head}${index}${tail}`), `${stage}: only Tree/@activeSpec may change`)
      const object = PobBuildObject.fromXml(xml)
      const states = object.getTreeSpecStates()
      assert.equal(states.activeSpecIndex, index)
      assert.equal(states.specs.length, 2)
      for (const [position, spec] of reference.specs.entries()) {
        const state = states.specs[position]
        assert.deepEqual(state.nodes, spec.nodes)
        assert.deepEqual(state.jewelSockets, Object.fromEntries(spec.sockets.map(socket => [socket.node, socket.itemId])))
        for (const socket of spec.sockets) assert.equal(object.getItemRaw(socket.itemId), socket.raw)
      }
      const active = reference.specs[index - 1]
      const revision = stage === 'cold' ? 0 : i
      assert.equal(observation.index, index)
      assert.equal(observation.revision, revision)
      assert.equal(observation.passives, `Passives: ${active.nodes.length} · revision ${revision}`)
      assert.equal(observation.projectedAscendancy, `Canvas ascendancy: ${active.ascendancy} · ${revision}`)
      assert.equal(observation.absentSocket, active.absentSocket)
      assert.deepEqual(observation.sockets, active.sockets.map(({ node, name }) => ({ node, name, canvas: `Jewel drawn on tree · ${revision}` })))
      assert.deepEqual(active.sockets.map(socket => object.getPassiveJewelRaw(socket.node)?.itemId), active.sockets.map(socket => socket.itemId))
      const path = `tree-spec-${stage}.xml`
      writeFileSync(join(dir, path), xml)
      return { stage, index, path, hash, fileRevision: record.fileRevision }
    })
    for (let i = 1; i < saves.length; i += 1) {
      assert.equal(saves[i].fileRevision, saves[i - 1].fileRevision + (stages[i] === 'cold' ? 0 : 1))
    }
    assert.equal(saves[0].hash, saves[2].hash)
    assert.equal(saves[1].hash, saves[3].hash)
    assert.equal(saves[1].hash, saves[4].hash)
    writeFileSync(join(dir, 'tree-spec-verification.json'), JSON.stringify({
      runtime: 'Windows native UI + WebView2 Pixi', id: reference.id, specs: reference.specs, observations, saves,
      onlyActiveSpecAttributeChanged: true, roundTripXmlByteIdentical: true, coldXmlByteIdentical: true,
    }, null, 2))
    console.log('PASS saved PoB XML: 1 → 2 → 1 → 2 → cold 2; both complete node and jewel sets are intact, and only Tree/@activeSpec changed.')
    return
  }
  if (process.argv[2] === 'prepare-tree-redo') {
    const id = 'tree-redo-fixture'
    const name = 'Tree redo fixture'
    const original = PobBuildObject.fromXml(xml).getTreeState()
    const tree = JSON.parse(readFileSync(`public/data/tree-web-${original.treeVersion}.json`, 'utf8'))
    const retained = original.nodes.filter((id) => tree.nodes[id]?.ascendancyName !== 'Stormweaver')
    assert.ok(original.nodes.length - retained.length > 1)
    const expectedNodes = [...retained, '22147']
    const now = new Date().toISOString()
    writeFileSync(join(dir, 'tree-redo.spoe'), await createSuperPoeBuildFile({
      id, name, realm: 'global', source: 'pob', createdAt: now, updatedAt: now, code: encodeXmlToCode(xml), xml,
      appVersion: '0.5.6', channel: 'dev', platform: 'win32',
    }))
    writeFileSync(join(dir, 'tree-redo-reference.json'), JSON.stringify({
      id, name, originalCount: original.nodes.length, editedCount: expectedNodes.length, expectedNodes,
    }))
    return
  }
  if (process.argv[2] === 'verify-tree-redo') {
    const fixture = await parseSuperPoeBuildFile(readFileSync(join(dir, 'tree-redo.spoe'), 'utf8'))
    const { id, expectedNodes }: { id: string; expectedNodes: string[] } = JSON.parse(readFileSync(join(dir, 'tree-redo-reference.json'), 'utf8'))
    const observations: { stage: string; caption: string; canvas: string; canUndo: boolean; canRedo: boolean }[] = JSON.parse(readFileSync(join(dir, 'tree-redo-ui.json'), 'utf8'))
    const phases = ['before', 'edited', 'undone', 'redone']
    const persisted = phases.map((stage) => {
      const path = `tree-redo-${stage}-library.json`
      const library = JSON.parse(readFileSync(join(dir, path), 'utf8')) as { builds: Array<SuperPoeBuildRecord & { fileRevision: number }> }
      assert.equal(library.builds.length, 1)
      const [record] = library.builds
      assert.equal(record.id, id)
      const saved = decodeBuildCode(record.pob.code).xml
      const hash = 'sha256:' + createHash('sha256').update(saved).digest('hex')
      assert.equal(hash, record.pob.contentHash)
      const tree = PobBuildObject.fromXml(saved).getTreeState()
      const ascendancy = getPobXmlDirectChildren(parsePobXml(saved).root, 'Build')[0].attrib.ascendClassName
      return { stage, path, saved, hash, fileRevision: record.fileRevision, tree, ascendancy }
    })
    const [before, edited, undone, redone] = persisted
    const reopened = await parseSuperPoeBuildFile(readFileSync(join(dir, 'tree-redo-reopened.spoe'), 'utf8'))
    assert.equal(before.saved === PobBuildObject.fromXml(fixture.xml).toXml(), true, 'Initial save preserves the normalized fixture XML')
    assert.deepEqual(edited.tree.nodes, expectedNodes)
    assert.deepEqual(edited.tree.jewelSockets, before.tree.jewelSockets)
    assert.equal(before.ascendancy, 'Stormweaver')
    assert.equal(before.tree.ascendancyInternalId, 'Sorceress1')
    assert.equal(edited.ascendancy, 'Chronomancer')
    assert.equal(edited.tree.ascendancyInternalId, 'Sorceress2')
    assert.equal(undone.saved === before.saved, true, 'Undo restores the saved initial XML byte for byte')
    assert.equal(redone.saved === edited.saved, true, 'Redo restores the saved edited XML byte for byte')
    assert.equal(reopened.xml === redone.saved, true, 'Cold reopening reads exactly the saved redone XML')
    assert.equal(reopened.envelope.data.id, id)
    assert.deepEqual(observations.map(({ stage }) => stage), [...phases, 'reopened'])
    const buttonStates = [[false, false], [true, false], [false, true], [true, false], [false, false]]
    for (const [index, observation] of observations.entries()) {
      const saved = persisted[Math.min(index, persisted.length - 1)]
      const revision = observation.stage === 'reopened' ? 0 : index
      assert.equal(observation.caption, `Passives: ${saved.tree.nodes.length} · revision ${revision}`)
      assert.equal(observation.canvas, `Canvas ascendancy: ${saved.ascendancy} · ${revision}`)
      assert.deepEqual([observation.canUndo, observation.canRedo], buttonStates[index])
      if (index > 0 && index < persisted.length) assert.equal(saved.fileRevision, persisted[index - 1].fileRevision + 1)
    }
    writeFileSync(join(dir, 'tree-redo-verification.json'), JSON.stringify({
      runtime: 'Windows native UI + WebView2 Pixi', buildId: id, observations,
      saves: persisted.map(({ saved, tree, ...record }) => ({ ...record, nodes: tree.nodes })),
      undoMatchesInitialXml: true, redoMatchesEditedXml: true, coldMatchesRedoneXml: true,
    }, null, 2))
    console.log('PASS saved PoB XML: Stormweaver → Chronomancer → Stormweaver → Chronomancer; node sets and complete XML agree after undo, redo and cold reopening.')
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
  if (['prepare-library-tryon', 'prepare-library-apply', 'prepare-library-delete'].includes(process.argv[2])) {
    const applying = process.argv[2] === 'prepare-library-apply'
    const deleting = process.argv[2] === 'prepare-library-delete'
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
    const builds = applying || deleting
      ? [build, { ...build, id: 'tryon-other-build', name: 'Other preserved build', importedBuildCode: encodeXmlToCode(fixtureXml) }]
      : [build]
    const sourceBuildId = deleting ? build.id : 'different-build'
    const entry = { schemaVersion: 3, id: 'tryon-library-ring', collectionRoot: 'build', archived: false, tags: [],
      folderId: 'tryon-rings-folder', createdAt: date, updatedAt: date,
      item: { format: 'pob2-item', raw: canonical }, fingerprint: createHash('sha256').update(canonical).digest('hex'),
      sources: [{ kind: 'pob-import', sourceKey: 'fixture:unopened', buildId: sourceBuildId, pobItemId: '77', capturedAt: date, updatedAt: date }],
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
  if (process.argv[2] === 'verify-library-delete') {
    const load = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
    const before = load('build-delete-before-profile.json')
    const after = load('SuperPoE2 NSH Preview/build-library.v1.json')
    assert.equal(before.builds.length, 2)
    assert.deepEqual(after, { ...before, builds: before.builds.filter(({ id }: SuperPoeBuildRecord) => id !== 'tryon-active-build') })
    console.log('PASS persisted profile: only the confirmed build was removed; all other data matched')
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
    const load = (name: string) => readFileSync(join(dir, name), 'utf8')
    const read = (phase: string) => parseSuperPoeBuildFile(load('library-tryon-' + phase + '.spoe'))
    const before = await read('before')
    for (const phase of ['cancel', 'exit', 'cold']) {
      const after = await read(phase)
      assert.equal(after.xml, before.xml, 'Try-on changed the active XML after ' + phase)
      assert.equal(after.envelope.data.id, before.envelope.data.id)
      assert.equal(after.envelope.data.pob.contentHash, before.envelope.data.pob.contentHash)
    }
    const savedBefore = JSON.parse(load('library-tryon-before-profile.json'))
    const savedAfter = JSON.parse(load('SuperPoE2 NSH Preview/build-library.v1.json'))
    const id = before.envelope.data.id
    const previous = savedBefore.builds.find((build: SuperPoeBuildRecord) => build.id === id)
    const reopened = savedAfter.builds.find((build: SuperPoeBuildRecord) => build.id === id)
    assert.ok(Date.parse(reopened.metadata.lastOpenedAt) > Date.parse(previous.metadata.lastOpenedAt))
    reopened.metadata.lastOpenedAt = previous.metadata.lastOpenedAt
    assert.deepEqual(savedAfter, savedBefore)
    console.log('PASS library try-on: full PoB XML unchanged; cold open changed only lastOpenedAt')
    return
  }
  if (process.argv[2] === 'prepare-agent-library-equipment') {
    const date = '2026-11-30T00:00:00Z'
    const [ember, tide] = agentEquipmentCandidates()
    const chosen = 'comparison-rings'
    const other = 'other-rings'
    const folder = (id: string, name: string) => ({ id, name, scope: 'items', collectionRoot: 'custom', sortOrder: 0,
      expanded: true, createdAt: date, updatedAt: date })
    const entry = (id: string, raw: string) => ({ schemaVersion: 3, id, archived: false, tags: [], createdAt: date, updatedAt: date,
      item: { format: 'pob2-item', raw }, fingerprint: createHash('sha256').update(raw).digest('hex') })
    const custom = (id: string, raw: string, folderId: string, archived = false) => ({ ...entry(id, raw), folderId, archived,
      collectionRoot: 'custom', sources: [{ kind: 'manual', sourceKey: `manual:${id}`, capturedAt: date, updatedAt: date }] })
    const market = (id: string, realm: 'global' | 'cn', listingId: string, raw: string) => {
      const host = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
      const leagueId = 'Fixture League'
      const queryId = `agent-fixture-${realm}`
      return { ...entry(id, raw), collectionRoot: 'market', sources: [{ kind: 'market-favorite', realm, listingId, queryId, leagueId,
        sourceUrl: `https://${host}/trade2/search/poe2/${encodeURIComponent(leagueId)}/${queryId}`, price: { amount: 4, currency: 'exalted' },
        sourceKey: `${realm}:${listingId}`, capturedAt: date, updatedAt: date }] }
    }
    const build = { ...entry('agent-build-ring', agentFixtureRing('Fixture Build Only', 60, 60)), collectionRoot: 'build',
      sources: [{ kind: 'pob-import', buildId: 'fixture-stormweaver', pobItemId: '8', sourceKey: 'fixture:build:8', capturedAt: date, updatedAt: date }] }
    const entries = [
      custom('agent-custom-ember', ember, chosen), custom('agent-custom-tide', tide, chosen),
      custom('agent-custom-other', agentFixtureRing('Fixture Other Folder', 66, 70), other),
      custom('agent-custom-archive', agentFixtureRing('Fixture Archived', 72, 73), chosen, true),
      build,
      market('agent-market-ember', 'global', 'agent-market-listing-a', ember),
      market('agent-market-tide', 'global', 'agent-market-listing-b', tide),
      market('agent-cn-peer', 'cn', 'agent-market-listing-a', agentFixtureRing('Fixture China Only', 85, 77)),
    ]
    const normalized = runLuaFixture(xml, entries.map(({ item }) => ({ raw: item.raw })), 'normalizeItem')
    for (const [index, item] of entries.entries()) {
      const raw = normalized[index].item?.raw
      assert.ok(raw, `Fixture item ${item.id} did not normalize`)
      item.item.raw = raw
      item.fingerprint = createHash('sha256').update(raw.trim()).digest('hex')
    }
    writeFileSync(join(dir, 'agent-library-candidates.json'), JSON.stringify(entries.slice(0, 2).map(entry => entry.item.raw)))
    const content = await createSuperPoeBackup({ appVersion: '0.5.6', channel: 'dev', platform: 'win32', rendererStorage: {},
      main: { equipmentLibrary: { schemaVersion: 3, entries, folders: [folder(chosen, 'Comparison rings'), folder(other, 'Other rings')],
        updatedAt: date }, marketMonitoring: null } })
    writeFileSync(join(dir, 'agent-library-equipment.spoe-backup'), content)
    return
  }
  if (process.argv[2] === 'reference-agent-equipment' || process.argv[2] === 'reference-agent-library-equipment') {
    // Use the exact active XML: opening a build can normalize older PoB item text.
    const { xml: fixtureXml } = await parseSuperPoeBuildFile(readFileSync(join(dir, 'agent-equipment-before.spoe'), 'utf8'))
    const slotName = 'Ring 1'
    const candidates: string[] = process.argv[2] === 'reference-agent-library-equipment'
      ? JSON.parse(readFileSync(join(dir, 'agent-library-candidates.json'), 'utf8')) : agentEquipmentCandidates()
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
  if (process.argv[2] === 'prepare-agent-price-draft') {
    const fixtureXml = xml.replace(/(Carrion Spiral\r?\n)Unset Ring/, '$1Amethyst Ring')
    assert.notEqual(fixtureXml, xml)
    const code = encodeXmlToCode(fixtureXml)
    const date = '2026-11-30T00:00:00Z'
    for (const realm of ['global', 'cn'] as const) {
      const file = await createSuperPoeBuildFile({ id: `fixture-price-draft-${realm}`, name: `Price draft ${realm} fixture`, realm,
        source: 'pob', tags: [], createdAt: date, updatedAt: date, code, xml: fixtureXml, appVersion: '0.5.6', channel: 'dev', platform: 'win32' })
      writeFileSync(join(dir, `agent-price-draft-${realm}.spoe`), file)
    }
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
