import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { browseRows, pairedRows, topic, visible } from '../../src/knowledge/browse.ts'
import {createAgentCatalog} from '../../src/knowledge/agentCatalog.ts'
import { createCatalog } from '../../src/knowledge/catalog.ts'
import { extractKnowledge } from '../../src/knowledge/extract.ts'
import { downloadPack, fetchDetail, researchRows, type Draft } from '../../src/knowledge/research.ts'
import {digest} from '../../src/knowledge/inputs.ts'
import { parseDetail, parsePage } from '../../src/knowledge/poe2db.ts'
import { directoryReader, openInputs } from './inputs.ts'
import { emotionMaterials, recipeMatches } from '../../src/knowledge/anoint.ts'
import { morePages, pathFor } from '../../src/knowledge/sources.ts'

test('Visible currencies resolve to bundled WebP icons by name', async () => {
  const { rows } = extractKnowledge(await openInputs(directoryReader()))
  const { lookup } = JSON.parse(readFileSync(join('public', 'data', 'item-icons.json'), 'utf8'))
  const currencies = rows.filter(row => row.currency && visible(row))
  assert.ok(currencies.some(row => row.name === 'Exalted Orb'))
  for (const row of currencies) {
    const path = lookup[row.name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '')]
    assert.ok(path, row.name)
    const bytes = readFileSync(join('public', path))
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', row.name)
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, row.name)
  }
  assert.notEqual(lookup.gildedfossil, lookup.sanctifiedfossil)
})

test('Recipes preserve slot order, repeated bottles and local material names', async () => {
  const { rows, catalog } = extractKnowledge(await openInputs(directoryReader()))
  const oils = emotionMaterials(rows)
  const { lookup } = JSON.parse(readFileSync(join('public', 'data', 'item-icons.json'), 'utf8'))
  const paths = new Set<string>()
  for (const material of oils.values()) {
    const path = lookup[material.name.toLowerCase().replace(/[^a-z0-9]/g, '')]
    assert.match(path, /\/DistilledEmotions\/(?!Timel)[^/]+\.webp$/)
    const bytes = readFileSync(join('public', path))
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length)
    paths.add(path)
  }
  assert.equal(paths.size, oils.size)
  const recipes = rows.filter(row => recipeMatches(row, []))
  assert.ok(recipes.length > 0)
  for (const row of recipes) assert.ok(row.passive!.recipe!.every(k => oils.has(k)))
  const repeated = recipes.find(r => new Set(r.passive!.recipe).size === 2)!
  const slots = repeated.passive!.recipe!
  assert.ok(recipeMatches(repeated, slots))
  assert.ok(recipeMatches(repeated, ['', slots[1], '']))
  assert.ok(!recipeMatches(repeated, [slots[2], slots[0], slots[1]]))
  assert.ok(catalog.search(oils.get(slots[0])!.zhCN!).includes(repeated))
})

test('Reject verification, failed and empty pages', async () => {
  for (const html of ['', '<title>Just a moment</title>', '<title>暂无内容</title>']) {
    await assert.rejects(downloadPack(() => {}, async () => html, undefined, 'download', 0), /验证|异常/)
  }
  await assert.rejects(downloadPack(() => {}, async () => { throw new Error('HTTP 429') }), /429/)
})

test('Parse only the requested sections, without executing page contents', () => {
  const html = '<title>测试</title><div id="QuestRewards" class="tab-pane"><table><tr><td><a href="One">试炼</a><div>Act 6</div></td><td>奖励</td></tr></table></div><div id="Other" class="tab-pane"><tr><td>Other</td></tr></div>'
  const rows = parsePage('quest_rewards', 'Quest', html)
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].tags, ['章节奖励', 'Act 6'])
  const detail = parseDetail('skills', '<title>技能</title>Recommended Support Gems /1<table><tr><td>1</td><td><a href="/cn/Test">测试</a><a href="https://invalid.example/">外链</a></td></tr></table>')
  assert.deepEqual(detail.groups[0].ids, ['Test'])
})

test('Vaal supplement uses shield subtypes and only reads corrupted jewel mods', () => {
  const pages = morePages.vaal_enchants
  for (const slug of ['Tower_Shields', 'Crest_Shields', 'Jewels']) assert.ok(pages.includes(slug))
  for (const slug of ['Shields', 'Flasks', 'Charms']) assert.ok(!pages.includes(slug))
  const tr = '<tr><td>1</td><td><span>被腐化</span></td><td>增加 <span>5%</span> 伤害</td></tr>'
  const html = '<title>珠宝</title><div id="JewelMods" class="tab-pane">' + tr +
    '</div><div id="JewelCorruptMods" class="tab-pane">' + tr + tr.replace('被腐化', '前缀') + '</div>'
  const entries = parsePage('vaal_enchants', 'Jewels', html)
  assert.deepEqual(entries.map(e => e.stats), [['增加 5% 伤害', '等级 · 1']])
})

const root = process.argv[2]
test('PoE2DB saved-page integration and storage isolation', { skip: !root }, async () => {
  const { rows, edges } = extractKnowledge(await openInputs(directoryReader()))
  const read = async (path: string) => readFileSync(join(root, 'db_' + path.slice(1).replace(/\//g, '_') + '.html'), 'utf8')
  const completed: number[] = []
  let total = 0
  let pack = await downloadPack((_, groups) => {
    total = groups.reduce((sum, g) => sum + g.total, 0)
    completed.push(groups.reduce((sum, g) => sum + g.done, 0))
    assert.ok(groups.every(g => !g.skipped && g.done <= g.total))
  }, read, undefined, 'download', 0)
  assert.ok(total > 0)
  assert.deepEqual(completed, Array.from({ length: total + 1 }, (_, i) => i))
  const baseline = await researchRows(pack, [])
  await assert.rejects(researchRows({...pack,schema:2 as 1},[]),/版本/)
  await assert.rejects(researchRows({...pack,saved:Date.now()+120000},[]),/版本/)
  const copy=async (mutate:(pages:{updated:number;slug:string}[])=>void)=>{
    const data=JSON.parse(await pack.blob.text())
    mutate(data)
    const text=JSON.stringify(data)
    return {...pack,hash:await digest(text),blob:new Blob([text])}
  }
  await assert.rejects(researchRows(await copy(p=>p.push(p[0])),[]),/目录/)
  await assert.rejects(researchRows(await copy(p=>p[1].updated=Date.now()+120000),[]),/时间/)
  const old=Date.now()-8*86400000
  assert.equal((await researchRows(await copy(p=>p[0].updated=old),[])).oldest,old)
  const revision=await researchRows({...pack,saved:pack.saved+1},[])
  assert.notEqual(revision.rows[0].ref.version,baseline.rows[0].ref.version)
  const partial = await downloadPack(() => {}, async path => {
    if (path === '/cn/Crafting') throw new Error('HTTP 500')
    return read(path)
  }, undefined, 'download', 0)
  const partialRows = await researchRows(partial, [])
  assert.equal(partialRows.counts['制作通货与预兆'], undefined)
  assert.ok(partialRows.counts['灵体出处'])
  assert.deepEqual(partial.failed, ['Crafting'])
  assert.deepEqual(baseline.coverage.filter(c => !c.ready).map(c => c.label), ['首领补充', '附魔补充'])
  let draft: Draft | undefined
  const checkpoint = async (value: Draft) => { draft = value }
  const requests: string[] = []
  await assert.rejects(downloadPack(() => {}, async path => {
    requests.push(path)
    if (requests.length === 2) throw new Error('HTTP 429')
    return read('/cn/The_Arbiter_of_Ash')
  }, pack, 'sync', 0, undefined, checkpoint), /429/)
  assert.equal(requests[0], '/cn/It_That_Was_Esh')
  assert.ok(draft)
  const resumed = await downloadPack(() => {}, async path => {
    assert.notEqual(path, requests[0])
    throw new Error('HTTP 404')
  }, pack, 'sync', 0, draft)
  assert.equal((await researchRows(resumed, [])).coverage.filter(c => !c.ready).length, 2)
  // Reuse known valid HTML to exercise the entire plan without network calls.
  const bossPaths = new Set(morePages.bosses.map(pathFor))
  const jewelTable = '<title>珠宝</title><div id="JewelCorruptMods" class="tab-pane"><table><tr><td>1</td><td><span>被腐化</span></td><td>增加 <span>5%</span> 伤害</td></tr></table></div>'
  const complete = await downloadPack(() => {}, async path =>
    path === '/cn/Jewels' ? jewelTable : read(bossPaths.has(path) ? '/cn/The_Arbiter_of_Ash' : '/cn/Rings'), pack, 'sync', 0, draft)
  assert.ok((await researchRows(complete, [])).coverage.every(c => c.ready))
  const stale = await downloadPack(() => {}, async path => {
    if (path === '/cn/Crafting') return '<title>空页面</title>'
    return read(path)
  }, complete, 'download', 0)
  const preserved = await researchRows(stale, [])
  assert.equal(preserved.counts['制作通货与预兆'], baseline.counts['制作通货与预兆'])
  assert.deepEqual(preserved.coverage.filter(c => !c.ready).map(c => c.label), ['制作通货与预兆'])
  const retried: string[] = []
  const fixed = await downloadPack(() => {}, async path => {
    retried.push(path)
    return read(path)
  }, stale, 'sync', 0)
  assert.deepEqual(retried, ['/cn/Crafting'])
  assert.ok((await researchRows(fixed, [])).coverage.every(c => c.ready))
  await downloadPack(() => {}, async () => assert.fail('Repeated a completed page'), complete, 'sync', 0)
  pack = await fetchDetail(pack, 'skills:Spark', read)
  pack = await fetchDetail(pack, 'spectres:Malevolent_Newborn', read)
  const expanded = await researchRows(pack, rows)
  const catalog = createCatalog(expanded.rows, edges)
  const readCatalog=createAgentCatalog({rows:expanded.rows,catalog})
  const currencies=expanded.rows.filter(r=>r.currency&&visible(r))
  const uses=currencies.map(row=>readCatalog({op:'detail',ref:row.ref,fields:['currency']}).items[0].fields!.currency as {effects:{source:string;lines:string[]}[]})
  const bundled=uses.filter(u=>u.effects.some(e=>e.source==='pob'&&e.lines.length))
  const external=uses.filter(u=>u.effects.some(e=>e.source==='poe2db'&&e.lines.length))
  console.log('Currency usage coverage',currencies.length,bundled.length,external.length,uses.filter(u=>!u.effects.length).length)
  assert.ok(bundled.length>0&&external.length>0)
  assert.ok(uses.some(u=>!u.effects.length))
  const spark = catalog.search('SparkPlayer', { exact: true })[0]
  assert.ok(spark.references?.some(link => link.target.id === 'skills:Spark'))
  assert.ok(!rows.find(row => row.ref.id === 'SparkPlayer')?.references?.length)
  const guide = catalog.search('skills:Spark', { exact: true })[0]
  assert.ok(guide.stats.some(s => s.startsWith('获取来源')))
  assert.ok(catalog.search('灰烬仲裁官', { kind: 'guide' }).some(r => r.tags.includes('血脉辅助')))
  assert.ok(catalog.search('全局掉落', { kind: 'guide' }).some(r => r.tags.includes('血脉辅助')))
  assert.ok(catalog.search('宝石切割', { kind: 'guide' }).some(r => r.stats.some(s => s.includes('等阶'))))
  const shown = expanded.rows.filter(visible)
  const pairs = pairedRows(shown, catalog.get)
  assert.equal(pairs.get(guide), spark)
  assert.deepEqual(browseRows([guide, spark], pairs, 'all'), [spark])
  assert.deepEqual(browseRows([guide, spark], pairs, 'local'), [spark])
  assert.deepEqual(browseRows([guide, spark], pairs, 'external'), [guide])
  assert.deepEqual(new Set(shown.filter(row => row.ref.kind === 'guide').map(topic)),
    new Set(['skill', 'minion', 'boss', 'craft', 'atlas', 'map', 'quest']))
  assert.ok(guide.candidates?.some(g => g.ids.includes('Projectile_Acceleration')))
  assert.ok(catalog.search('费欧普洛斯贫民窟', { kind: 'guide' }).length)
  assert.ok(expanded.rows.some(r => r.ref.kind === 'unique' && r.references?.some(x => x.target.source === 'poe2db')))
  assert.equal(Object.keys(expanded.counts).length, 9)
  await assert.rejects(researchRows({ ...pack, hash: 'bad' }, rows), /摘要/)
  await assert.rejects(fetchDetail(pack, 'skills:../x', read), /无效/)
  console.log(expanded.counts, expanded.matched)
})
