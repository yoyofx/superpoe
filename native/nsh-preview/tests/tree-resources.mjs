// Run after the NSH tree build: node --import tsx native/nsh-preview/tests/tree-resources.mjs
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { Assets } from 'pixi.js'
import { getLocalizedNodeDisplay, loadTranslations } from '../../../src/i18n/translationLoader.ts'
import { parseTreeDataResource } from '../../../src/engine/treeDataResource.ts'
import { fetchTreeTranslation } from '../tree/translations.ts'
import { createLocalBuild } from '../ui/builds.ts'
import { backgroundFiles, treeGraphics, treeScene } from '../ui/nativeTree.ts'
import { paintAllocation, paintBackgrounds, paintBase, paintJewelRadii, paintOverlay } from '../ui/paintTree.ts'
import { isJewelRadiusSocket } from '../../../src/engine/jewelRadius.ts'
import { WEAPON_SET_COLORS } from '../../../src/engine/passiveAllocation.ts'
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
    if (/^asset:\/tree-icons-\d+\.webp$/.test(actual.file)) {
      pages.add(actual.file)
      assert.match(path, /\/icons\//)
      assert.equal(actual.w, sprite.w)
      assert.equal(actual.h, sprite.h)
      assert.ok(actual.x > 0 && actual.y > 0 && actual.x + actual.w < 2048 && actual.y + actual.h < 2048)
    } else assert.deepEqual(actual, { ...sprite, file: path.replace(/^\/assets\//, 'asset:/') })
  }
  if (process.platform === 'win32') assert.ok(pages.size, `No native atlas for ${version}`)
  if (pages.size) {
    for (const page of pages) {
      const data = readFileSync(new URL(page.replace('asset:/', 'assets/'), output))
      assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8L', page)
    }
    assert.ok(new Set(Object.values(native.sprites).map(s => s.file)).size < 512, 'NSH image loader queue')
  }
  assert.ok(Object.keys(native.jewels).length)
  for (const path of Object.values(native.jewels)) assert.ok(existsSync(new URL(path.slice(1), output)), path)
  checkNativeLayers(version, treeGraphics(JSON.stringify(native), JSON.stringify(aliases)))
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
  const state = snapshot(), model = treeScene(tree, classId, ascendancyId)
  const commands = [], transforms = []
  const strokes = [], turns = [], origins = [], filled = []
  let clips = 0, depth = 0
  const cx = {
    beginPath() { this.radius = undefined }, moveTo() {}, lineTo() {}, closePath() {},
    stroke() { strokes.push([this.strokeStyle, this.globalAlpha, this.lineWidth, this.radius]) },
    arc(x, y, r) { this.radius = r },
    save() { depth++ }, translate(x, y) { origins.push([x, y]) }, rotate(t) { turns.push(t) }, scale() {},
    restore() { depth-- }, clip() { clips++ },
    transform(...args) { transforms.push(args) },
    drawImage(...args) { commands.push(args) },
    fillRect(...args) { filled.push([this.fillStyle, ...args]) },
  }
  const files = backgroundFiles(model, assets, { x: 640, y: 360, zoom: 0.2 }, { width: 1280, height: 720 }, 1.25)
  if (process.platform === 'win32') {
    assert.ok(files.some(uri => uri.includes('tree-bg/')), 'No smaller background selected')
    for (const [uri, levels] of Object.entries(assets.backgrounds)) {
      assert.equal(levels.length, 3)
      for (const level of levels) {
        assert.ok(level.w > 0 && level.h > 0 && level.file !== uri)
        assert.ok(existsSync(new URL(level.file.replace('asset:/', 'assets/'), output)), level.file)
      }
    }
  }
  const used = s => commands.some(([file, ...p]) => file === s.file && (s.x == null || (p[0] === s.x && p[1] === s.y)))
  const line = assets.connectors.CharacterLineConnector
  paintBackgrounds(cx, model, files)
  assert.deepEqual(commands.map(c => c[0]), files)
  paintBase(cx, model, assets)
  assert.equal(depth, 0)
  assert.ok(commands.length > 1000 && clips > 1000 && transforms.every(v => v.every(Number.isFinite)))
  assert.ok(used(line.Normal) && !used(line.Intermediate) && !used(line.Active))
  assert.ok(used(assets.sprites.PSSkillFrame) && !used(assets.sprites.PSSkillFrameHighlighted))
  assert.ok(commands.some(([file, ...args]) => file === line.Normal.file && args[4] > 0), 'Long line must repeat its texture')
  if (version === '1_0') {
    const root = model.nodes.get(cls.startNodeId)
    assert.equal(filled.filter(([color]) => color === '#f2d78b').length, 2)
    assert.ok(filled.some(([color, x, y, w, h]) => color === '#f2d78b' && x + w / 2 === root.x && y + h / 2 === root.y))
    const first = model.nodes.get('4739')
    const icon = assets.sprites[first.node.options.Witch.icon]
    assert.ok(commands.some(([file, ...args]) => file === icon.file
      && (icon.x == null || (args[0] === icon.x && args[1] === icon.y))
      && args.at(-4) + args.at(-2) / 2 === first.x && args.at(-3) + args.at(-1) / 2 === first.y))
    // Map the clipped corners back to tree space. Both halves must land on their own kite.
    const pair = model.adjacent.get('151').filter(e => e.b.node.id === '6274')
    assert.equal(pair.length, 2)
    const isolated = { ...model, edges: pair, nodes: new Map() }
    const offset = transforms.length
    paintBase(cx, isolated, assets)
    assert.equal(transforms.length, offset + 2)
    for (const [i, { link }] of pair.entries()) {
      const [a, b, c, d, x, y] = transforms[offset + i]
      const { w, h } = assets.connectors.CharacterOrbit2.Normal
      for (let k = 0; k < 8; k += 2) {
        const u = link.texCoords[k] * w, v = link.texCoords[k + 1] * h
        assert.ok(Math.abs(x + a * u + c * v - link.vert.Normal[k]) < 1e-5)
        assert.ok(Math.abs(y + b * u + d * v - link.vert.Normal[k + 1]) < 1e-5)
      }
    }
  }
  const actual = new Set(commands.map(c => c[0]))
  for (const group of Object.values(assets.connectors)) for (const { file } of Object.values(group)) actual.add(file)
  for (const file of actual) assert.ok(existsSync(new URL(file.replace('asset:/', 'assets/'), output)), file)
  if (process.platform === 'win32') assert.ok(actual.size < 512, 'Cold tree exceeds the image queue')
  commands.length = 0
  const nodeId = state.availableNodes.find(id => tree.nodes[id].isAttribute)
  paintOverlay(cx, model, assets, state, nodeId, 0.2)
  assert.ok(used(line.Intermediate) && used(assets.sprites.PSSkillFrameHighlighted), 'Intermediate nodes use path art')
  assert.ok(used(assets.sprites.PSSkillFrameActive), 'The hovered endpoint has its own lit frame')
  commands.length = 0
  const next = treeEdit(session, 'test', tree, 0, { sessionId: 'test', revision: state.revision,
    type: 'tree.allocateWithAttribute', nodeId, selection: 2 })
  assert.ok(next)
  session.apply({ type: 'replace-tree-state', state: next })
  const edited = snapshot()
  assert.equal(edited.nodeAttributeSelections[nodeId], 2)
  paintAllocation(cx, model, assets, edited)
  const images = commands.length
  assert.ok(used(line.Active) && used(assets.sprites.PSSkillFrameActive), 'Allocation uses active art')
  assert.ok(images > 0 && images < 500, `An edit must not repaint every reachable node: ${images}`)
  for (const mode of [1, 2]) {
    const tint = WEAPON_SET_COLORS[mode]
    const r = model.nodes.get(nodeId).radius
    for (const zoom of [0.05, 0.5]) {
      for (const preview of [false, true]) {
        strokes.length = 0
        if (preview) paintOverlay(cx, model, assets, { ...state, weaponSetMode: mode }, nodeId, zoom)
        else paintAllocation(cx, model, assets, { ...edited, nodeWeaponSets: { [nodeId]: mode } }, zoom)
        assert.ok(strokes.some(([c, a, w]) => c === tint && a === 0.55 && w === 9 + 1.5 / zoom))
        assert.ok(strokes.some(([c, a, , radius]) => c === tint && a === 0.18 && radius > r))
        assert.ok(strokes.some(([c, a, w]) => c === tint && a === 0.7 && w === 6 + 1.25 / zoom))
        assert.equal(cx.globalAlpha, 1)
      }
    }
  }
  commands.length = 0
  const socket = Object.keys(tree.nodes).find(id => isJewelRadiusSocket(tree.nodes[id]))
  const bounds = paintOverlay(cx, model, assets, { ...edited, searchMatchIds: [nodeId],
    jewelRadiusPreview: { nodeId: socket, radiusIndex: 1 },
    jewelRadiusData: { success: true, definitions: [{ index: 1, inner: 5, outer: 55, color: '^xC100FF' }], effects: [], multiplier: 1.2 },
  }, nodeId, 0.2)
  assert.deepEqual(bounds, { inner: 6, outer: 66 })
  assert.ok(strokes.some(([c]) => c === '#C100FF'))
  assert.deepEqual(commands.map(c => c[0]), ['asset:/ui/ring.png', 'asset:/ui/ring.png'])
  const effect = { socketNodeId: socket, itemId: '9', inner: 100, outer: 250, centerNodeIds: [socket, socket] }
  const withJewel = { ...edited, allocatedNodes: [...edited.allocatedNodes, socket], jewels: { [socket]: { itemId: '9' } },
    jewelRadiusData: { success: true, definitions: [], effects: [effect], multiplier: 1.2 } }
  turns.length = origins.length = 0
  paintJewelRadii(cx, model, assets, withJewel)
  assert.deepEqual(turns, [-0.7, 0.7, -0.7, 0.7])
  assert.deepEqual(commands.slice(-4).map(c => c[0]), ['Outer', 'Outer', 'Inner', 'Inner'].map(s => `asset:/ui/Shaded${s}Ring.png`))
  assert.equal(commands.at(-1)[3], 2 * 100 * 1.2 * 1.06)
  const center = [...model.nodes.values()].find(p => p.node.type === 'Keystone')
  effect.visual = 'from-nothing'
  effect.centerNodeIds = [center.node.id]
  paintJewelRadii(cx, model, assets, withJewel)
  assert.deepEqual(origins.at(-1), [center.x, center.y])
  assert.equal(commands.at(-1)[3], 300)
  effect.visual = 'conqueror'
  effect.centerNodeIds = []
  effect.conqueror = 'kalguuran'
  paintJewelRadii(cx, model, assets, withJewel)
  for (const n of [1, 2]) assert.ok(used(assets.sprites[`art/textures/interface/2d/2dart/uiimages/ingame/passiveskillscreenkalguuranjewelcircle${n}.dds`]))
  for (const [uri] of commands) assert.ok(existsSync(new URL(uri.replace('asset:/', 'assets/'), output)), uri)
  commands.length = 0
  paintJewelRadii(cx, model, assets, { ...withJewel, jewels: {} })
  paintJewelRadii(cx, model, assets, { ...withJewel, allocatedNodes: [] })
  paintJewelRadii(cx, model, assets, { ...withJewel, jewels: { [socket]: { itemId: '8' } } })
  paintOverlay(cx, model, assets, withJewel, null, 0.2)
  assert.equal(commands.length, 0, 'No stale effects or repaints on the hover layer')
  assert.equal(depth, 0)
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
