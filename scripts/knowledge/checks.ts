import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatalog, identity } from '../../src/knowledge/catalog.ts'
import { extractKnowledge,preservesParameters } from '../../src/knowledge/extract.ts'
import { archiveReader, directoryReader, openInputs } from './inputs.ts'

const read = process.argv[2] ? await archiveReader(process.argv[2]) : directoryReader()
const input = await openInputs(read, '1_0')
const { catalog, report, rows,edges } = extractKnowledge(input)
const spark = catalog.search('SparkPlayer', { exact: true, kind: 'skill' })[0]
const node = (id: string) => catalog.search(id, { exact: true, kind: 'passive' })[0]

test('K06 protects placeholders, signs, numbers and units in matched templates',()=>{
 assert.equal(preservesParameters('{0}% Damage +30','伤害 {0}% +30'),true)
 assert.equal(preservesParameters('{0}% Damage +30','伤害 {1}% +30'),false)
 assert.equal(preservesParameters('30% life','生命 30'),false)
 assert.equal(preservesParameters('2 seconds','2 秒'),true)
 assert.equal(preservesParameters('2 seconds','2 毫秒'),false)
 assert.equal(preservesParameters('+{amount} metres','-{amount} 米'),false)
 assert.equal(preservesParameters('[[Skill|Fire]]','[[Skill|火]]'),true)
 assert.equal(preservesParameters('[[Skill|Fire]]','[[Other|火]]'),false)
 assert.equal(preservesParameters('https://foo.test/a','https://foo.test/b'),false)
 assert.ok(rows.some(r=>r.statsZhCN?.length))
})
test('K05 preserve modifier ranges, type, level, order and table identity', () => {
  const row = catalog.search('ModItem:Strength1', { exact: true, kind: 'modifier' })[0]
  assert.equal(row.modifier?.type, 'Suffix')
  assert.equal(row.modifier?.level, 1)
  assert.deepEqual(row.modifier?.weights[0], ['ring', 1])
  assert.equal(row.stats[0], '+(5-8) to Strength')
  assert.ok(catalog.search('力量', { kind: 'modifier' }).includes(row))
  assert.ok(catalog.search('explicit.stat_4080418644', { exact: true }).includes(row))
  for (const table of input.modifier) {
    const entries = rows.filter(e => e.evidence.path === table.path)
    assert.equal(entries.length, table.text.split('\n').filter(line => line.trim().startsWith('["')).length)
  }
})

test('Currency names resolve by source ID and verified exchange alias, without separator entries', () => {
  const row = catalog.search('神圣石', { exact: true, kind: 'currency' })[0]
  assert.equal(row.ref.id, 'Metadata/Items/Currency/CurrencyModValues')
  assert.equal(row.currency?.tradeId, 'divine')
  assert.ok(catalog.search('Divine Orb', { exact: true, kind: 'currency' }).includes(row))
  assert.equal(catalog.search('sep', { exact: true, kind: 'currency' }).length, 0)
})

test('K05 generated uniques retain names, provenance and optional modifier references',()=>{
 const generated=rows.filter(row=>row.section==='动态暗金')
 assert.equal(generated.length,8)
 const heart=generated.find(row=>row.name==='Heart of the Well')
 assert.ok(heart?.references?.some(r=>r.label==='候选词缀'))
 assert.ok(heart.evidence.path.endsWith('Special/Generated.lua'))
})

test('Registered equipment, unique variants and crafting outputs retain their base identities', () => {
  assert.equal(report.counts.base, 1937)
  assert.equal(report.coverage['PoB 暗金'], 499)
  const item = catalog.search('Bonemeld', { exact: true, kind: 'unique' })[0]
  assert.equal(catalog.get(item.references![0].target)?.ref.kind, 'base')
  assert.ok(item.description)
  const shoes = catalog.search('Beetlebite', { exact: true, kind: 'unique' })[0]
  assert.deepEqual(shoes.references?.map(link => catalog.get(link.target)?.name), ['Velour Shoes', 'Threaded Shoes'])
  assert.ok(shoes.stats.includes('【版本 2】Threaded Shoes'))
  assert.equal(rows.filter(r => r.section === '符文锻造').reduce((total, r) => total + r.stats.length, 0), 838)
})

test('Craft materials link to slot-specific affixes and preserve the unresolved exception', () => {
  const currency = rows.filter(r => r.currency && r.references?.length)
  assert.equal(currency.length, 82 + 26)
  const essence = currency.find(r => r.ref.id.endsWith('/CurrencyLesserEssenceLife'))!
  const craft = catalog.get(essence.references![0].target)!
  const effect = (slot: string) => catalog.get(craft.references!.find(r => r.label.startsWith(slot + ' ·'))!.target)
  assert.equal(effect('Helmet')?.ref.id, 'ModItem:IncreasedLife3')
  assert.equal(effect('Ring')?.ref.id, 'ModItem:IncreasedLife2')
  assert.equal(report.coverage['未解析制作映射'], 1)
  assert.ok(rows.some(r => r.stats.some(s => s.includes('EssenceGrantedPassive（待核实）'))))
})

test('Skill levels, quality, gem links and static mappings', () => {
  assert.ok(spark.levels?.[0].values.includes('消耗 · Mana = 5'))
  assert.ok(spark.levels?.[1].values.includes('消耗 · Mana = 6'))
  assert.ok(spark.stats.some(s => s.includes('base_projectile_speed_+%')))
  assert.equal(report.coverage['关联宝石'], 1249)
  assert.equal(report.coverage['技能等级'], rows.filter(r => r.levels?.length).length)
  assert.equal(report.coverage['技能消耗'], 19)
  assert.equal(report.coverage['属性描述'], 11450)
  assert.equal(report.coverage['词缀缩放'], 15877)
  assert.equal(report.coverage['技能属性映射'], 1064)
  assert.equal(report.coverage['交易属性'], 9531)
  assert.ok(catalog.search('base_cannot_apply_parried', { kind: 'rule', exact: true }).some(r => r.stats.includes('flag · Condition:CannotParry')))
})

test('PoB preset tables use distinct source keys and linked records cannot dangle', () => {
  assert.equal(report.coverage['灵体'], 609)
  assert.equal(report.coverage['召唤物'], 33)
  assert.equal(report.counts.area, 543)
  assert.equal(report.counts.boss, 32)
  assert.equal(report.counts.map, 74)
  assert.throws(() => createCatalog([rows.find(r => r.references?.length)!], []), /Missing knowledge target/)
})

test('Independent trade manifest rejects altered translations', async () => {
  await assert.rejects(() => openInputs(path => path === input.filtersZh.path ? new Uint8Array() : read(path)), /Invalid resource/)
})

test('K01 stable references, scoped lookups and provenance', () => {
  assert.equal(spark.ref.id, 'SparkPlayer')
  for (const term of ['Ｓｐａｒｋ', ' 电球 ', '电火花', 'Metadata/Items/Gems/SkillGemSpark']) {
    assert.ok(catalog.search(term, { exact: true }).includes(spark), term)
  }
  assert.equal(spark.evidence.digest, input.skill.digest)
  assert.equal(spark.evidence.path, 'data/skill-catalog.json')
  assert.equal(spark.ref.version, input.manifest.commit)
  assert.ok(catalog.search('', { tags: ['Lightning', 'spell'] }).includes(spark))
  assert.ok(catalog.search('', { stat: 'chance to Shock' }).includes(node('4')))
  assert.equal(catalog.search('').length, 0)
})

test('K03 visible active, support and hidden skill metadata', () => {
  assert.equal(spark.skill?.type, 'active')
  assert.equal(spark.skill.naturalMaxLevel, 20)
  assert.ok(spark.icon && spark.descriptionZhCN)
  const support = catalog.search('ArbitersReachWardPlayer', { exact: true })[0]
  assert.equal(support.skill?.type, 'support')
  assert.ok(support.description?.startsWith('Supports'))
  assert.ok(support.tags.includes('persistent'))
  assert.ok(support.icon && support.skill.requirements)
  const hidden = 'ABTTProcessionBannerDrain'
  assert.equal(catalog.search(hidden, { exact: true }).length, 0)
  assert.ok(catalog.search(hidden, { exact: true, includeHidden: true })[0].hidden)
})

test('K12 rejects corrupt geometry, affix weights and mismatched localized lines',()=>{
 const passive=node('4')
 const modifier=rows.find(r=>r.modifier)!
 assert.throws(()=>createCatalog([{...passive,passive:{...passive.passive!,x:NaN}}],[]),/Invalid/)
 assert.throws(()=>createCatalog([{...modifier,modifier:{...modifier.modifier!,weights:[['ring',-1]]}}],[]),/Invalid/)
 assert.throws(()=>createCatalog([{...spark,stats:['1','2'],statsZhCN:['1']}],[]),/Invalid/)
 for(const row of rows){
  if(row.description&&row.descriptionZhCN&&['skill','keyword','passive','rule'].includes(row.ref.kind))
    assert.ok(preservesParameters(row.description,row.descriptionZhCN),row.ref.id)
  row.statsZhCN?.forEach((line,i)=>assert.ok(preservesParameters(row.stats[i],line),row.ref.id))
 }
})
test('K01 homonyms, duplicate ID rejection and missing references', () => {
  const matches = catalog.search('Shock Chance', { kind: 'passive', exact: true })
  assert.ok(matches.length > 1)
  assert.equal(new Set(matches.map(e => identity(e.ref))).size, matches.length)
  assert.throws(() => createCatalog([spark, spark], []), /duplicate/)
  assert.equal(catalog.get({ ...spark.ref, version: 'different' }), undefined)
  assert.throws(() => createCatalog([node('4')], catalog.related(node('4').ref)), /Invalid knowledge relation/)
})

test('K11 incremental passive and translation rebuild agrees with clean generation',async()=>{
 const old=await openInputs(read,'0_5')
 const full=extractKnowledge(old)
 const reuse=extractKnowledge(old,{rows,edges,report})
 assert.equal(JSON.stringify(reuse.rows),JSON.stringify(full.rows))
 assert.deepEqual(reuse.edges,full.edges)
 assert.deepEqual(reuse.report,full.report)
})
test('K11 translated names and item data rebuild agree including modifier link order',()=>{
 const modified={...input,gemNames:input.gemNames.map(f=>({...f,text:f.text.split('电火花').join('电火花测试')})),bodyTranslations:[]}
 const full=extractKnowledge(modified)
 const known=new Map(rows.filter(r=>r.ref.kind==='modifier').map(r=>[r.ref.id,r] as const))
 const reused=extractKnowledge(modified,undefined,known)
 assert.ok(reused.rows.some(r=>r===known.get(r.ref.id)))
 assert.ok(reused.report.coverage.正文与属性翻译命中<report.coverage.正文与属性翻译命中)
 assert.ok(JSON.stringify(full.rows)===JSON.stringify(reused.rows))
 assert.deepEqual(reused.report,full.report)
 assert.deepEqual(reused.edges,full.edges)
})
test('K02 two tree versions coexist without cross-version links', async () => {
  const old = extractKnowledge(await openInputs(read, '0_5')).catalog
  assert.equal(old.get(node('4').ref), undefined)
  assert.ok(old.get({ ...node('4').ref, version: '0_5' }))
  for (const [a, b] of [['48833', '4'], ['4', '11578']]) {
    assert.equal(catalog.related(node(a).ref).filter(e => e.to.id === b).length, 1)
    assert.ok(catalog.related(node(b).ref).some(e => e.to.id === a))
  }
  assert.equal(catalog.search('240', { kind: 'passive', exact: true }).length, 0)
  assert.deepEqual(node('11578').passive?.recipe, ['Guilt', 'Disgust', 'Disgust'])
  for (const link of report.skippedLinks) {
    assert.ok(!catalog.get({ id: link.to, kind: link.kind, source: 'pob',
      version: link.kind === 'passive' ? input.manifest.treeVersion : input.manifest.commit }))
  }
  await assert.rejects(() => openInputs(read, '../tree'), /Unknown tree version/)
  assert.throws(() => extractKnowledge({ ...input, manifest: { ...input.manifest, treeVersion: '0_5' } }), /Tree version/)
})

test('K04 shared roots, ascendancy and jewel sockets use the source topology', () => {
  assert.ok(catalog.search('Monk', { exact: true }).includes(node('44683')))
  assert.ok(node('44683').passive?.classes.includes('Shadow'))
  assert.equal(node('74').passive?.ascendancy, 'Acolyte of Chayula')
  assert.ok(catalog.search('', { tags: ['JewelSocket'] }).length > 0)
  const tree = JSON.parse(input.passive.text)
  const pairs = new Set<string>()
  for (const id of Object.keys(tree.nodes)) {
    const current = tree.nodes[id]
    if (current.type === 'OnlyImage') continue
    for (const target of [...current.in, ...current.out]) {
      if (!tree.nodes[target] || tree.nodes[target].type === 'OnlyImage') continue
      pairs.add([id, target].sort().join(':'))
    }
  }
  for (const pair of pairs) {
    const [from, to] = pair.split(':')
    assert.ok(catalog.related(node(from).ref).some(edge => edge.to.id === to))
    assert.ok(catalog.related(node(to).ref).some(edge => edge.to.id === from))
  }
})

test('K02 mechanism, reverse references, empty entries and malformed Lua', () => {
  const shock = catalog.search('感电', { kind: 'keyword', exact: true })[0]
  assert.equal(shock.ref.id, 'Shock')
  const hit = catalog.related(shock.ref).find(edge => edge.to.id === 'Hit')!
  assert.ok(catalog.related(hit.to, 'in').includes(hit))
  assert.ok(catalog.search('AbsentAmulet', { exact: true })[0].evidence.warnings.includes('missing-description'))
  assert.throws(() => extractKnowledge({ ...input, keyword: { ...input.keyword, text: input.keyword.text + 'return {}' } }), /keyword table/)
})

test('K02 reproducible source manifest, partial coverage and corrupted source rejection', async () => {
  const again = await openInputs(read, '1_0')
  assert.deepEqual(again.manifest, input.manifest)
  assert.deepEqual(extractKnowledge(again).report, report)
  for (const source of input.manifest.sources) {
    assert.match(source.hash, /^[a-f0-9]{64}$/)
    assert.match(source.path, /^(data|pob-lua)\//)
  }
  await assert.rejects(() => openInputs(path => path === input.skill.path ? new Uint8Array() : read(path)), /Invalid resource/)
  await assert.rejects(() => openInputs(path => {
    if (path !== 'data/resource-manifest.json') return read(path)
    const manifest = JSON.parse(new TextDecoder().decode(read(path)))
    manifest.sources.pathOfBuilding.commit = '0'.repeat(40)
    return new TextEncoder().encode(JSON.stringify(manifest))
  }), /Mismatched PoB/)
})
