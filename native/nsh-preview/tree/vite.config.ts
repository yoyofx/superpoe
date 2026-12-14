import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import tailwindcss from 'tailwindcss'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { planTreeResources } from './resources'

const root = fileURLToPath(new URL('.', import.meta.url))
const source = fileURLToPath(new URL('../../../src', import.meta.url))
const publicRoot = fileURLToPath(new URL('../../../public', import.meta.url))
const output = resolve(root, '../target/tree')

const resources = planTreeResources(publicRoot)

export default defineConfig({
  root,
  publicDir: false,
  plugins: [react(), { name: 'superpoe-tree-resources', apply: 'build', writeBundle: () => resources.stage(output) }],
  resolve: { alias: { '@': source } },
  css: { postcss: { plugins: [tailwindcss({ content: [source + '/components/TreePixiCanvas.tsx', source + '/components/NodeTooltipView.tsx', root + '/canvas.tsx'] })] } },
  build: { outDir: output, emptyOutDir: true },
})
