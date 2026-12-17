import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import legacyVersions from './legacy-versions.json'

export function planTreeResources(publicRoot: string) {
  const active: string[] = JSON.parse(readFileSync(resolve(publicRoot, 'data/tree-versions.json'), 'utf8'))
  // Keep current textures canonical even when a legacy tree shares their bytes.
  const versions = [...new Set([...active.sort(), ...legacyVersions])]
  if (!active.length || !versions.every((version) => /^\d+_\d+$/.test(version))) throw new Error('Invalid tree resource versions')
  const files = [
    ...['normal', 'notable', 'keystone', 'ascendancy', 'jewel'].flatMap(kind =>
      ['left', 'middle', 'right'].map(side => `assets/ui/${kind}passiveheader${side}.png`)),
    'data/item-icons.json', 'data/skill-catalog.json', 'data/poe2db-item-localizations.json',
    ...['ring.png', 'small_ring.png', 'ShadedInnerRing.png', 'ShadedOuterRing.png'].map((file) => 'assets/ui/' + file),
  ]
  // Only sprite-index can address atlases; icons and backgrounds also have direct URLs.
  const indexed = new Set(versions.flatMap((version) => {
    const index: Record<string, { file: string }> = JSON.parse(readFileSync(resolve(publicRoot, `assets/dds/${version}/sprite-index.json`), 'utf8'))
    return Object.values(index).map(({ file }) => file.replace(/^\/+/, ''))
  }))
  const textures = new Map<string, string[]>()
  function list(folder: string) {
    return readdirSync(resolve(publicRoot, folder), { recursive: true, encoding: 'utf8' })
      .map((name) => `${folder}/${name.split(sep).join('/')}`)
      .filter((path) => statSync(resolve(publicRoot, path)).isFile()).sort()
  }
  files.push(...list('data/Translate'), ...list('assets/items/poe2db/Art/2DItems/Jewels'))
  for (const version of versions) {
    files.push(`data/tree-web-${version}.json`, `data/build-planner-passives-${version}.json`)
    for (const kind of ['dds', 'connectors', 'orbit']) {
      for (const path of list(`assets/${kind}/${version}`)) {
        // pixiTreeAssets.orbitUrl only requests Character; other styles use connectors.
        if (kind === 'orbit' && !path.startsWith(`assets/orbit/${version}/Character_orbit_`)) continue
        if (/\.(png|webp)$/.test(path)) {
          if (path.startsWith(`assets/dds/${version}/atlases/`) && !indexed.has(path)) continue
          const digest = createHash('sha256').update(readFileSync(resolve(publicRoot, path))).digest('hex')
          const aliases = textures.get(digest)
          if (aliases) {
            aliases.push('/' + path)
            continue
          }
          textures.set(digest, ['/' + path])
        }
        files.push(path)
      }
    }
  }
  const aliases = [...textures.values()].filter((group) => group.length > 1).map((alias) => ({ src: alias[0], alias }))
  return {
    stage(output: string) {
      mkdirSync(resolve(output, 'data'), { recursive: true })
      writeFileSync(resolve(output, 'data/texture-aliases.json'), JSON.stringify(aliases))
      for (const path of files) {
        const source = resolve(publicRoot, path)
        const target = resolve(output, path)
        mkdirSync(dirname(target), { recursive: true })
        if (path.startsWith('data/Translate/') && path.endsWith('.csv')) {
          // WebView2 supports gzip streams but not necessarily Brotli.
          writeFileSync(target + '.gz', gzipSync(readFileSync(source), { level: 9 }))
        } else if (path === 'data/item-icons.json') {
          // The WebView's normalizeItemIconIndex consumes only the ordered lookup.
          const { lookup } = JSON.parse(readFileSync(source, 'utf8'))
          writeFileSync(target, JSON.stringify({ lookup }))
        } else if (path === 'data/skill-catalog.json'
          || path.startsWith('data/tree-web-') || path.startsWith('data/build-planner-passives-')) {
          writeFileSync(target + '.gz', gzipSync(readFileSync(source)))
        } else {
          copyFileSync(source, target)
        }
      }
    },
  }
}
