import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
const base = 'docs/ai-agent/'
const tree = JSON.parse(readFileSync('public/data/tree-web-1_0.json', 'utf8'))
const pts = Object.values(tree.nodes).filter(
  (n) => Number.isFinite(n.x) && Number.isFinite(n.y) && !n.ascendancyName && n.type !== 'OnlyImage',
)
const nodes = new Map(pts.map((n) => [String(n.id), [Math.round(n.x / 30), Math.round(n.y / 30)]]))
const xy = [...nodes.values()]
const bounds = [0, 1].map((i) => [Math.min(...xy.map((a) => a[i])) - 5, Math.max(...xy.map((a) => a[i])) + 5])
let lines = '',
  dots = ''
for (const n of pts) {
  const [x, y] = nodes.get(String(n.id))
  for (const to of n.out || []) if (nodes.has(String(to))) lines += `M${x} ${y}L${nodes.get(String(to)).join(' ')}`
  dots += `M${x} ${y}h.1`
}
const [x, y] = bounds
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="${x[0]} ${y[0]} ${x[1] - x[0]} ${y[1] - y[0]}"><path stroke="#877356" fill="none" d="${lines}"/><path stroke="#e6c18a" stroke-width="3" stroke-linecap="round" d="${dots}"/></svg>`
writeFileSync(base + 'agent-tree.svg', svg)
let html = readFileSync(base + 'ai-workspace-prototype.html', 'utf8')
const assets = {}
function add(path) {
  const file = resolve(base, path)
  const mime = path.endsWith('.svg') ? 'svg+xml' : path.split('.').pop()
  assets[path] = 'data:image/' + mime + ';base64,' + readFileSync(file).toString('base64')
}
const vars = Object.fromEntries(
  Array.from(html.matchAll(/const (boots|art|skillArt|items|logo)\s*=\s*'([^']+)'/g), (m) => [m[1], m[2]]),
)
for (const [, prefix, file] of html.matchAll(/image:\s*(?:(boots|art|items|skillArt)\s*\+\s*)?'([^']+)'/g))
  add((vars[prefix] || '') + file)
for (const k of ['criticalstrikechance', 'LightningDamagenode', 'lightningint']) add(vars.art + k + '.webp')
add(vars.logo)
add('agent-tree.svg')
const bundle = readFileSync('node_modules/pptxgenjs/dist/pptxgen.bundle.js', 'utf8').replace(
  /\/\/# sourceMappingURL=.*$/m,
  '',
)
html = html
  .replace(
    '<script src="../../node_modules/pptxgenjs/dist/pptxgen.bundle.js"></script>',
    () => `<script>${bundle}</script>`,
  )
  .replace('const $ = (id)', () => `const embedded=${JSON.stringify(assets)};\nconst $ = (id)`)
  .replace(
    'const sections = {',
    'for(const value of Object.values(entities))if(value.image)value.image=embedded[value.image];\nconst sections = {',
  )
  .replace('${entities[id].image}', '${embedded[entities[id].image]||entities[id].image}')
  .replace(`const logo = '${vars.logo}'`, `const logo = embedded['${vars.logo}']`)
  .replace(`src="${vars.logo}"`, 'src="${logo}"')
  .replace(/const treeImage\s*=\s*'agent-tree.svg'/, "const treeImage = embedded['agent-tree.svg']")
  .replace(
    /\$\{(art \+ \['criticalstrikechance'.+?\.webp")/g,
    (_, code) => '${embedded[' + code.replace('}.webp"', "+'.webp'") + ']}"',
  )
writeFileSync(base + 'exports/SuperPoE2-AI.html', html)
console.log(Object.keys(assets).length, html.length)
