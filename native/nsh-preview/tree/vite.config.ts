import { fileURLToPath } from 'node:url'
import { cpSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import tailwindcss from 'tailwindcss'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const root = fileURLToPath(new URL('.', import.meta.url))
const source = fileURLToPath(new URL('../../../src', import.meta.url))
const publicRoot = fileURLToPath(new URL('../../../public', import.meta.url))
const output = resolve(root, '../target/tree')

function stageTreeResources() {
  const versions: string[] = JSON.parse(readFileSync(resolve(publicRoot, 'data/tree-versions.json'), 'utf8'))
  if (!versions.length || !versions.every((version) => /^\d+_\d+$/.test(version))) throw new Error('Invalid tree resource versions')
  const resources = [
    ...versions.flatMap((version) => [
      'data/tree-web-' + version + '.json',
      'data/build-planner-passives-' + version + '.json',
      ...['dds', 'orbit', 'connectors'].map((kind) => 'assets/' + kind + '/' + version),
    ]),
    'data/item-icons.json', 'data/skill-catalog.json', 'data/Translate',
    'assets/items/poe2db/Art/2DItems/Jewels',
    ...['ring.png', 'small_ring.png', 'ShadedInnerRing.png', 'ShadedOuterRing.png'].map((file) => 'assets/ui/' + file),
  ]
  for (const path of resources) {
    const target = resolve(output, path)
    mkdirSync(dirname(target), { recursive: true })
    cpSync(resolve(publicRoot, path), target, { recursive: true, dereference: true })
  }
}

export default defineConfig({
  root,
  publicDir: false,
  plugins: [react(), { name: 'superpoe-tree-resources', apply: 'build', writeBundle: stageTreeResources }],
  resolve: { alias: { '@': source } },
  css: { postcss: { plugins: [tailwindcss({ content: [source + '/components/TreePixiCanvas.tsx', root + '/canvas.tsx'] })] } },
  build: { outDir: output, emptyOutDir: true },
})
