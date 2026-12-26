import { build } from 'esbuild'
import { resolve } from 'node:path'

// Only the transport, packaged resources and event-loop adapter differ from Electron.
await build({
  entryPoints: ['radar/engine.ts'], bundle: true, platform: 'neutral', format: 'iife',
  globalName: 'radar', outfile: process.argv[2], loader: { '.json': 'text' },
  plugins: [{ name: 'nsh-radar', setup(builder) {
    builder.onResolve({ filter: /^(?:(?:\.\/|(?:\.\.\/){3}electron\/)poe2MemorySession\.js|\.\/gameRadar(?:Files|RuleSource)\.js|node:timers\/promises)$/ },
      () => ({ path: resolve('radar/platform.ts') }))
  } }],
})
