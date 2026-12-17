// Run after the NSH tree build: node --import tsx native/nsh-preview/tests/tree-resources.mjs
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { Assets } from 'pixi.js'
import { getLocalizedNodeDisplay, loadTranslations } from '../../../src/i18n/translationLoader.ts'
import { fetchTreeTranslation } from '../tree/translations.ts'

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
  assert.deepEqual(JSON.parse(readFileSync(new URL(index, output))), sprites)
  for (const sprite of Object.values(sprites)) indexed.add(sprite.file.replace(/^\/+/, ''))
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
