import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const version = args.find((arg) => /^\d+_\d+$/.test(arg)) || JSON.parse(readFileSync(new URL('../pob-runtime.lock.json', import.meta.url), 'utf8')).pob.treeVersion
if (!/^\d+_\d+$/.test(version)) throw new Error('Invalid PoB tree version')
const dryRun = args.includes('--dry-run')
const extractFlags = args.filter((arg) => arg.startsWith('--') && arg !== '--dry-run')

function run(name, command, commandArgs) {
  console.log(`\n[${name}]`)
  const result = spawnSync(command, commandArgs, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1)
}

function generatePortraits() {
  if (version !== '1_0' || extractFlags.includes('--skip-dds')) return
  const args = ['run', '--release', '--locked', '--manifest-path', 'native/nsh-preview/pack/Cargo.toml', '--example', 'atlas_portraits', '--', '--version', version]
  if (dryRun) console.log(`[PLAN] Class portraits: cargo ${args.join(' ')}`)
  else run('Class portraits', 'cargo', args)
}

function planned(name, commandArgs, command = 'python') {
  console.log(`[PLAN] ${name}: ${command} ${commandArgs.join(' ')}`)
}

run('Pinned submodules', 'python', ['scripts/upstreams.py', 'status'])

if (dryRun) {
  console.log(`SuperPoE2 full resource pipeline dry run (${version})`)
  run('Pipeline dependencies', 'python', ['scripts/check_pipeline_deps.py'])
  run('Translations', 'python', ['scripts/sync_poecharm_translations.py', '--dry-run'])
  planned('Item base catalog', ['scripts/build_item_base_data.py'])
  planned('Workbench UI assets', ['scripts/sync_wegame_ui_assets.py'])
  run('Tree and visual assets', 'python', [
    'scripts/extract_game_assets.py', '--version', version, ...extractFlags, '--dry-run',
  ])
  generatePortraits()
  planned('Game Build Planner passive ids', ['scripts/sync_build_planner_passives.py', version])
  run('Item and skill images', 'python', ['scripts/sync_poe2db_item_icons.py', '--dry-run'])
  planned('PoE2DB item names', ['scripts/build_poe2db_item_localizations.py'])
  planned('Canonical skill catalog', ['scripts/build_skill_catalog.py'])
  planned('Rune and socket details', ['scripts/build_rune_details.py'])
  planned('PoB Lua bundle', ['scripts/build_pob_lua_bundle.py'])
  planned('PoE2DB unique catalog', ['scripts/build_poe2db_unique_catalog.py'])
  planned('PoE2DB named modifiers', ['scripts/build_poe2db_named_modifiers.py'])
  planned('PoB passive modifier descriptions', ['scripts/build_pob_passive_modifiers.ts', version], 'tsx')
  console.log('[PLAN] Xiletrade parser rules: node scripts/build_xiletrade_parser_catalog.mjs')
  console.log('[PLAN] PoE2 currency localization: node scripts/build-poe2-currency-localization.mjs')
  console.log('[PLAN] Support gem effects: node scripts/build_support_effects.mjs')
  planned('Resource validation and manifest', ['scripts/build_resource_manifest.py', version])
  process.exit(0)
}

run('Pipeline dependencies', 'python', ['scripts/check_pipeline_deps.py'])
run('Translations', 'python', ['scripts/sync_poecharm_translations.py'])
run('Item base catalog', 'python', ['scripts/build_item_base_data.py'])
run('Workbench UI assets', 'python', ['scripts/sync_wegame_ui_assets.py'])
run('Tree and visual assets', 'python', [
  'scripts/extract_game_assets.py', '--version', version, ...extractFlags,
])
generatePortraits()
run('Game Build Planner passive ids', 'python', ['scripts/sync_build_planner_passives.py', version])
run('Item and skill images', 'python', ['scripts/sync_poe2db_item_icons.py'])
run('PoE2DB item names', 'python', ['scripts/build_poe2db_item_localizations.py'])
run('Canonical skill catalog', 'python', ['scripts/build_skill_catalog.py'])
run('Rune and socket details', 'python', ['scripts/build_rune_details.py'])
run('PoB Lua bundle', 'python', ['scripts/build_pob_lua_bundle.py', '--tree-version', version])
run('PoE2DB unique catalog', 'python', ['scripts/build_poe2db_unique_catalog.py'])
run('PoE2DB named modifiers', 'python', ['scripts/build_poe2db_named_modifiers.py'])
run('PoB passive modifier descriptions', 'tsx', ['scripts/build_pob_passive_modifiers.ts', version])
run('Xiletrade parser rules', 'node', ['scripts/build_xiletrade_parser_catalog.mjs'])
run('PoE2 currency localization', 'node', ['scripts/build-poe2-currency-localization.mjs'])
run('Support gem effects', 'node', ['scripts/build_support_effects.mjs'])
run('Resource validation and manifest', 'python', ['scripts/build_resource_manifest.py', version])

console.log(`\nSuperPoE2 resources are complete for ${version}.`)
