import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import { currentFilterBaseTypes, lineageSupportEntries } from '../../src/engine/filterCatalogSupplement.ts'
import { toolbarAssets } from './toolbar-assets.mjs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  Keyboard, Gamepad2, FileText, ShieldCheck, ListChecks, HeartPulse, Droplets, Power, Settings2,
  LayoutDashboard, Archive, Store, ChartNoAxesCombined, ListFilter, BookOpen,
  Layers, Headphones, Coins, Info, Settings, Clock3, Bot, FileInput, Plus, FolderOpen,
  Search, ChevronLeft, ChevronRight, X, Save, FileOutput, Copy, Trash2, ArrowLeft, Globe2,
  Sword, CircleDot, FlaskConical, Crown, Shirt, Hand, Footprints, RectangleHorizontal,
  Swords, Sparkles, Workflow, SlidersHorizontal, ChartPie, TrendingUp, RefreshCw, Calculator,
  NotebookText, Timer, History, RotateCcw, Activity, CircleStop, LoaderCircle, Play, Undo2, Redo2, ZoomIn, ZoomOut, Maximize, Crosshair, Pencil, Gem, PanelLeft, ChevronDown, Menu,
} from 'lucide-react'

const outputPath = process.argv[2]
if (!outputPath) throw new Error('Expected an output JSON path')

const iconFile = readFileSync(new URL('../../build/icon.ico', import.meta.url))
if (iconFile.length < 6 || iconFile.readUInt16LE(0) !== 0 || iconFile.readUInt16LE(2) !== 1) {
  throw new Error('Invalid application ICO header')
}

const entryCount = iconFile.readUInt16LE(4)
if (iconFile.length < 6 + entryCount * 16) throw new Error('Incomplete application ICO directory')

let logo
for (let index = 0; index < entryCount; index += 1) {
  const entryOffset = 6 + index * 16
  if (iconFile[entryOffset] !== 128 || iconFile[entryOffset + 1] !== 128) continue
  const length = iconFile.readUInt32LE(entryOffset + 8)
  const offset = iconFile.readUInt32LE(entryOffset + 12)
  if (offset > iconFile.length || length > iconFile.length - offset) throw new Error('Invalid application icon bounds')
  const image = iconFile.subarray(offset, offset + length)
  if (image.length < 24 || !image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    || image.readUInt32BE(16) !== 128 || image.readUInt32BE(20) !== 128) {
    throw new Error('Application icon is not a 128px PNG')
  }
  logo = `data:image/png;base64,${image.toString('base64')}`
  break
}
if (!logo) throw new Error('Application ICO does not contain a 128px PNG')

const icons = {
  Keyboard, Gamepad2, FileText, ShieldCheck, ListChecks, HeartPulse, Droplets, Power, Settings2,
  LayoutDashboard, Archive, Store, ChartNoAxesCombined, ListFilter, BookOpen,
  Layers, Headphones, Coins, Info, Settings, Clock3, Bot, FileInput, Plus, FolderOpen,
  Search, ChevronLeft, ChevronRight, X, Save, FileOutput, Copy, Trash2, ArrowLeft, Globe2,
  Sword, CircleDot, FlaskConical, Crown, Shirt, Hand, Footprints, RectangleHorizontal,
  Swords, Sparkles, Workflow, SlidersHorizontal, ChartPie, TrendingUp, RefreshCw, Calculator,
  NotebookText, Timer, History, RotateCcw, Activity, CircleStop, LoaderCircle, Play, Undo2, Redo2, ZoomIn, ZoomOut, Maximize, Crosshair, Pencil, Gem, PanelLeft, ChevronDown, Menu,
}
// NSH's compact desktop runtime omits SVG decoding. Rasterize once at build time.
await initWasm(readFileSync(new URL(import.meta.resolve('@resvg/resvg-wasm/index_bg.wasm'))))
const assets = { logo, ...toolbarAssets(outputPath) }
for (const [name, Icon] of Object.entries(icons)) {
  const svg = renderToStaticMarkup(createElement(Icon, { size: 24, color: '#d2d2d2', strokeWidth: 1.8 }))
  const renderer = new Resvg(svg, { fitTo: { mode: 'width', value: 48 } })
  const image = renderer.render()
  assets[name] = `data:image/png;base64,${Buffer.from(image.asPng()).toString('base64')}`
  image.free()
  renderer.free()
}
writeFileSync(outputPath, JSON.stringify(assets))

// Keep WebP bytes outside the startup JS bundle. Only the aliases and numeric
// IDs go through the TSX compiler; native code serves the visible icons by ID.
const publicRoot = new URL('../../public/', import.meta.url)
const catalog = JSON.parse(readFileSync(new URL('data/skill-catalog.json', publicRoot), 'utf8'))
const bases = JSON.parse(readFileSync(new URL('data/client-base-item-types.json', publicRoot), 'utf8').replace(/^\uFEFF/, ''))
writeFileSync(`${outputPath}.filter.json`, JSON.stringify({
  baseTypes: currentFilterBaseTypes(bases), lineage: lineageSupportEntries(catalog),
}))
const items = JSON.parse(readFileSync(new URL('data/item-icons.json', publicRoot), 'utf8'))
const ids = new Map()
const images = []
const offsets = [0]
function iconId(path) {
  if (!ids.has(path)) {
    if (!/^\/assets\/(items|skills)\/[\w.%/-]+\.webp$/.test(path) || path.includes('..')) throw new Error(`Invalid editor icon: ${path}`)
    const bytes = readFileSync(new URL(path.slice(1).replaceAll('%', '%25'), publicRoot))
    if (bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.length > 256 * 1024) throw new Error(`Invalid WebP: ${path}`)
    ids.set(path, String(images.length))
    images.push(bytes)
    offsets.push(offsets.at(-1) + bytes.length)
  }
  return ids.get(path)
}
const skills = Object.create(null)
for (const [alias, key] of Object.entries(catalog.lookup)) {
  const path = catalog.entries[key]?.icon
  if (path) skills[alias] = iconId(path)
}
const equipment = Object.fromEntries(Object.entries(items.lookup).map(([alias, path]) => [alias, iconId(path)]))
writeFileSync(`${outputPath}.icons`, Buffer.concat(images))
writeFileSync(`${outputPath}.offsets`, JSON.stringify(offsets))
// The tree build deduplicates identical textures across versions. Resolve its
// aliases to the staged file; the original sprite index still supplies the
// version-specific semantic mapping.
const textureAliases = new Map()
try {
  const groups = JSON.parse(readFileSync(new URL('./target/tree/data/texture-aliases.json', import.meta.url), 'utf8'))
  for (const group of groups) {
    for (const alias of group.alias) textureAliases.set(alias.replace(/^\/+/, ''), group.src.replace(/^\/+/, ''))
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
const portraitPath = path => /^assets\/dds\/\d+_\d+\/backgrounds\/Classes[A-Za-z0-9_-]+\.webp$/.test(path)
const portraits = Object.create(null)
const currentVersions = JSON.parse(readFileSync(new URL('data/tree-versions.json', publicRoot), 'utf8'))
const legacyVersions = JSON.parse(readFileSync(new URL('./tree/legacy-versions.json', import.meta.url), 'utf8'))
for (const version of new Set([...currentVersions, ...legacyVersions])) {
  if (!/^\d+_\d+$/.test(version)) throw new Error('Invalid portrait version')
  const tree = JSON.parse(readFileSync(new URL(`data/tree-web-${version}.json`, publicRoot), 'utf8'))
  const index = JSON.parse(readFileSync(new URL(`assets/dds/${version}/sprite-index.json`, publicRoot), 'utf8'))
  const images = Object.create(null)
  const classes = Object.create(null)
  const image = name => {
    if (!name || typeof index[name]?.file !== 'string') return ''
    let path = index[name].file.replace(/^\/+/, '')
    if (path.startsWith(`assets/dds/${version}/atlases/`)) {
      const match = /^class([A-Za-z0-9_-]+):Class([0-9]+)$/.exec(name)
      if (!match || !/^assets\/dds\/\d+_\d+\/atlases\/[A-Za-z0-9_.-]+\.webp$/.test(path) || path.includes('..')) {
        throw new Error(`Invalid atlas portrait: ${name}`)
      }
      path = `assets/dds/${version}/backgrounds/Classes${match[1]}Class${match[2]}.webp`
      if (!existsSync(new URL(path, publicRoot))) throw new Error(`Missing atlas portrait: ${path}`)
    }
    const canonical = textureAliases.get(path) ?? path
    if (!portraitPath(path) || !path.startsWith(`assets/dds/${version}/`) || !portraitPath(canonical)) return ''
    images[name] = `asset:/${canonical.slice('assets/dds/'.length)}`
    return name
  }
  const key = name => typeof name === 'string' ? name.trim().toLowerCase() : ''
  for (const cls of Object.values(tree.constants.classes)) {
    const record = { image: image(cls.background?.image), ascendancies: Object.create(null) }
    for (const asc of cls.ascendancies) {
      const name = image(asc.background?.image)
      if (!name) continue
      for (const alias of [asc.name, asc.displayName, asc.id]) if (key(alias)) record.ascendancies[key(alias)] = name
    }
    for (const alias of [cls.name, cls.displayName]) if (key(alias)) classes[key(alias)] = record
  }
  portraits[version] = { images, classes }
}
writeFileSync(`${outputPath}.lookup.json`, JSON.stringify({ skills, equipment, portraits }))
