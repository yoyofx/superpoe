// Run after the NSH tree build: node --import tsx native/nsh-preview/tests/tree-resources.mjs
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { Assets } from 'pixi.js'
import { getLocalizedNodeDisplay, loadTranslations } from '../../../src/i18n/translationLoader.ts'
import { parseTreeDataResource } from '../../../src/engine/treeDataResource.ts'
import { fetchTreeTranslation } from '../tree/translations.ts'
import { createLocalBuild } from '../ui/builds.ts'
import { treeScene } from '../ui/nativeTree.ts'
import { paintAllocation, paintBase, paintOverlay } from '../ui/paintTree.ts'
import { createTreeSnapshot, treeEdit } from '../ui/treeEdits.ts'

const source = new URL('../../../public/', import.meta.url)
const output = new URL('../target/tree/', import.meta.url)
// Use the canvas loader, not Node's broader set of compression codecs.
const node = JSON.parse(readFileSync(new URL('data/tree-web-1_0.json', source))).nodes['49220']
const originalFetch = globalThis.fetch
const OriginalStream = globalThis.DecompressionStream
try {
  globalThis.fetch = async path => new Response(readFileSync(new URL(path.slice(1), output)))
  globalThis.DecompressionStream = class extends OriginalStream {
    constructor(format) {
      if (format === 'brotli') throw new TypeError('Unsupported compression format: brotli')
      super(format)
    }
  }
  for (const [language, name, stats] of [
    ['zh-rCN', '势如流水', ['技能速度提高 8%', '+5 敏捷与智慧']],
    ['zh-rTW', '行雲流水', ['增加8%技能速度', '+5點敏捷與智慧']],
    ['en', node.name, node.stats],
  ]) {
    await loadTranslations(language, fetchTreeTranslation)
    const display = getLocalizedNodeDisplay(node, language)
    assert.equal(display.name, name, language)
    assert.deepEqual(display.stats, stats, language)
  }
} finally {
  globalThis.fetch = originalFetch
  globalThis.DecompressionStream = OriginalStream
}

const active = JSON.parse(readFileSync(new URL('data/tree-versions.json', source)))
const legacy = JSON.parse(readFileSync(new URL('../tree/legacy-versions.json', import.meta.url)))
const versions = new Set([...active, ...legacy])
assert.ok(versions.has('0_4'), 'Stormweaver fixture needs the original 0.4 tree')
assert.ok(!active.includes('0_4'), 'Legacy trees must not be offered for new builds')
const aliases = JSON.parse(readFileSync(new URL('data/texture-aliases.json', output)))
const icons = 'data/item-icons.json'
assert.deepEqual(Object.entries(JSON.parse(readFileSync(new URL(icons, output))).lookup),
  Object.entries(JSON.parse(readFileSync(new URL(icons, source))).lookup))
Assets.add(aliases)
const indexed = new Set()
for (const version of versions) {
  const index = `assets/dds/${version}/sprite-index.json`
  const sprites = JSON.parse(readFileSync(new URL(index, source)))
  assert.ok(!existsSync(new URL(`data/tree-sprites-${version}.json.gz.pending`, output)))
  const native = JSON.parse(gunzipSync(readFileSync(new URL(`data/tree-sprites-${version}.json.gz`, output))))
  assert.deepEqual(Object.keys(native.sprites).sort(), Object.keys(sprites).sort())
  const pages = new Set()
  for (const [key, sprite] of Object.entries(sprites)) {
    const path = Assets.resolver.resolve('/' + sprite.file.replace(/^\/+/, '')).src
    const actual = native.sprites[key]
    if (/^asset:\/tree-icons-\d+\.png$/.test(actual.file)) {
      pages.add(actual.file)
      assert.match(path, /\/icons\//)
      assert.equal(actual.w, sprite.w)
      assert.equal(actual.h, sprite.h)
      assert.ok(actual.x > 0 && actual.y > 0 && actual.x + actual.w < 2048 && actual.y + actual.h < 2048)
    } else assert.deepEqual(actual, { ...sprite, file: path.replace(/^\/assets\//, 'asset:/') })
  }
  if (process.platform === 'win32') assert.ok(pages.size, `No native atlas for ${version}`)
  if (pages.size) {
    for (const page of pages) assert.ok(existsSync(new URL(page.replace('asset:/', 'assets/'), output)))
    assert.ok(new Set(Object.values(native.sprites).map(s => s.file)).size < 512, 'NSH image loader queue')
  }
  assert.ok(Object.keys(native.jewels).length)
  for (const path of Object.values(native.jewels)) assert.ok(existsSync(new URL(path.slice(1), output)), path)
  checkNativeLayers(version, native)
  assert.deepEqual(JSON.parse(readFileSync(new URL(index, output))), sprites)
  for (const sprite of Object.values(sprites)) indexed.add(sprite.file.replace(/^\/+/, ''))
}
function checkNativeLayers(version, assets) {
  const tree = parseTreeDataResource(JSON.parse(readFileSync(new URL(`data/tree-web-${version}.json`, source))), version)
  const [classId, cls] = Object.entries(tree.constants.classes).find(([, player]) => player.name === 'Witch')
  const asc = cls.ascendancies.find(a => a.name === 'Lich')
  const ascendancyId = asc.id || asc.name
  const { session } = createLocalBuild(tree, { name: 'Tree', classId, ascendancyId, realm: 'cn' })
  const snapshot = () => createTreeSnapshot(session, 'test', tree, 'en', 0, '')
  const state = snapshot(), model = treeScene(tree, classId, ascendancyId, state.availableNodes)
  let images = 0
  const strokes = new Set()
  const cx = {
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() { strokes.add(this.strokeStyle) }, arc() {},
    save() {}, translate() {}, rotate() {}, restore() {},
    drawImage() { images++ },
  }
  paintBase(cx, model, assets)
  assert.ok(images > 1000)
  images = 0
  const nodeId = state.availableNodes.find(id => tree.nodes[id].isAttribute)
  const next = treeEdit(session, 'test', tree, 0, { sessionId: 'test', revision: state.revision,
    type: 'tree.allocateWithAttribute', nodeId, selection: 2 })
  assert.ok(next)
  session.apply({ type: 'replace-tree-state', state: next })
  const edited = snapshot()
  assert.equal(edited.nodeAttributeSelections[nodeId], 2)
  paintAllocation(cx, model, assets, edited)
  assert.ok(images > 0 && images < 500, `An edit must not repaint every reachable node: ${images}`)
  const drawn = images
  const socket = Object.keys(tree.nodes).find(id => tree.nodes[id].isJewelSocket)
  const bounds = paintOverlay(cx, model, { ...edited, searchMatchIds: [nodeId],
    jewelRadiusPreview: { nodeId: socket, radiusIndex: 1 },
    jewelRadiusData: { success: true, definitions: [{ index: 1, inner: 5, outer: 55, color: '^xC100FF' }], effects: [], multiplier: 1.2 },
  }, nodeId, 0.2)
  assert.deepEqual(bounds, { inner: 6, outer: 66 })
  assert.ok(strokes.has('#C100FF'))
  assert.equal(images, drawn, 'Search and hover should not reload sprites')
  session.dispose()
}
for (const path of indexed) {
  const resolved = Assets.resolver.resolve('/' + path).src.slice(1)
  assert.ok(existsSync(new URL(resolved, output)), `Missing indexed sprite: ${path}`)
}
async function checkData(path) {
  assert.ok(!existsSync(new URL(path, output)), `Uncompressed data: ${path}`)
  const response = new Response(readFileSync(new URL(path + '.gz', output)))
  const decoded = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  assert.ok(readFileSync(new URL(path, source)).equals(new Uint8Array(decoded)), path)
}
for (const kind of ['normal', 'notable', 'keystone', 'ascendancy', 'jewel']) {
  for (const side of ['left', 'middle', 'right']) checkTexture(`assets/ui/${kind}passiveheader${side}.png`)
}
await checkData('data/skill-catalog.json')
let shared = 0
let skipped = 0
function checkTexture(path) {
  const resolved = Assets.resolver.resolve('/' + path).src.slice(1)
  if (resolved !== path) {
    assert.ok(!existsSync(new URL(path, output)), `Redundant texture: ${path}`)
    shared++
  }
  assert.ok(readFileSync(new URL(resolved, output)).equals(readFileSync(new URL(path, source))), path)
}
for (const version of versions) {
  await checkData(`data/tree-web-${version}.json`)
  await checkData(`data/build-planner-passives-${version}.json`)
  for (const kind of ['dds', 'connectors', 'orbit']) {
    const folder = `assets/${kind}/${version}/`
    for (const file of readdirSync(new URL(folder, source), { recursive: true })) {
      if (!/\.(png|webp)$/.test(file)) continue
      const path = folder + file.replaceAll('\\', '/')
      if (kind === 'orbit' && !file.startsWith('Character_orbit_')) {
        assert.ok(!existsSync(new URL(path, output)), `Unused orbit: ${path}`)
      } else if (path.startsWith(`assets/dds/${version}/atlases/`) && !indexed.has(path)) {
        assert.ok(!existsSync(new URL(path, output)), `Unused atlas: ${path}`)
        skipped++
      } else {
        checkTexture(path)
      }
    }
  }
}
const { languages } = JSON.parse(readFileSync(new URL('data/Translate/translation-files.json', output)))
let translated = 0
for (const [locale, files] of Object.entries(languages)) {
  for (const file of files) {
    const path = `data/Translate/${locale}/${file}`
    assert.ok(!existsSync(new URL(path + '.br', output)), `Redundant Brotli: ${path}`)
    await checkData(path)
    translated++
  }
}
console.log(`PASS tree resources: ${indexed.size} indexed sprites, ${skipped} unused atlases omitted, ${shared} texture aliases, ${translated} translation files`)
