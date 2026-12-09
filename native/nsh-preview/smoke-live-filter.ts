import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { build } from 'esbuild'
import { CurrencyMarketService } from '../../electron/currencyMarket/currencyMarketService.js'
import { LiveFilterService } from '../../electron/currencyMarket/liveFilterService.js'
import { describeEffects, stripPreset } from '../../src/components/market/currency/filter/shared/effects.js'
import { validateFilterPlan } from '../../src/engine/filterPlanConfig.js'
import { createFilterRule, defaultFilterPlan } from '../../src/engine/filterPlanDefaults.js'
import { FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED } from '../../src/engine/filterPlanPreview.js'
import { decodeFilterShareCode, encodeFilterShareCode } from '../../src/engine/filterShareCode.js'
import { buildFilterPlanCatalog } from '../../src/engine/liveFilter.js'
import type { CurrencyMarketItem, CurrencyMarketSnapshot } from '../../src/types/currencyMarket.js'
import type { FilterEffects, FilterPlan } from '../../src/types/filterPlan.js'
import type { MarketRealm } from '../../src/types/market.js'

const [, , mode, root] = process.argv
const game = join(root, 'game-fixture')
const electron = join(root, 'SuperPoE2')
const legacy = join(root, 'legacy-electron')
const libraryPath = (directory: string) => join(directory, 'live-filter', 'profiles.json')
const basePath = join(root, 'base.filter')
const presetBasePath = join(root, 'replacement-presets.filter')
const installedPath = join(game, 'Installed.filter')
const collision = join(root, 'collision-game', 'Parity prices.filter')
const other = join(root, 'other-game', 'Parity prices.filter')
const installTest = mode === 'prepare-install' || mode === 'verify-install'
const preparePlanDelete = mode === 'prepare-plan-delete'
const prepareBaseClear = mode === 'prepare-base-clear'
const prepareLocalPlan = mode === 'prepare-plan-update' || preparePlanDelete || prepareBaseClear
const refreshTest = mode === 'prepare-refresh' || prepareLocalPlan || mode === 'verify-refresh' || mode.startsWith('refresh-')
const providerTest = ['prepare-provider', 'verify-provider', 'verify-pause', 'verify-interval'].includes(mode)
const effect = (['beam', 'icon', 'text', 'border', 'background', 'sound'] as const).find(name => mode === `prepare-${name}` || mode === `verify-${name}`)
const customSoundEdit = mode === 'prepare-custom-sound-edit' || mode === 'verify-custom-sound-edit'
const fallbackSoundEdit = mode === 'prepare-fallback-sound-edit' || mode === 'verify-fallback-sound-edit'
const soundDraftTest = customSoundEdit || fallbackSoundEdit
const customSoundPreview = mode === 'prepare-custom-sound-preview' || mode === 'verify-custom-sound-preview'
const soundZipTest = mode === 'prepare-sound-zip' || mode === 'verify-sound-zip'
const soundInstallTest = mode === 'prepare-sound-install' || mode === 'verify-sound-install'
const soundRefreshTest = mode === 'prepare-sound-refresh' || mode === 'verify-sound-refresh' || mode.startsWith('sound-refresh-')
const soundPackageTest = soundZipTest || soundInstallTest || soundRefreshTest
const soundPreviewTest = mode === 'prepare-sound-preview' || mode === 'verify-sound-preview' || customSoundPreview
const presetTest = mode === 'prepare-presets' || mode === 'verify-presets'
const dropTest = mode === 'prepare-drop' || effect !== undefined || soundPreviewTest || presetTest || soundDraftTest
const soundDirectives = ['CustomAlertSound', 'CustomAlertSoundOptional', 'PlayAlertSound', 'PlayAlertSoundPositional']
const requiredSound = { file: 'sounds\\Loot Bell.ogg' }
const soundZipPlanName = 'Sound package'
const soundZipSources = [
  { entry: 'sounds/Loot Bell.ogg', file: 'selected-primary.ogg', sample: 6 },
  { entry: '音效/备用.ogg', file: 'selected-optional.ogg', sample: 16 },
]
const soundGame = join(root, 'sound-install-game')
const soundTarget = join(soundGame, `${soundZipPlanName}.filter`)
const soundFilterConflict = join(root, 'sound-filter-conflict', `${soundZipPlanName}.filter`)
const soundAudioConflict = join(root, 'sound-audio-conflict', soundZipSources[1].entry)
const optionalSound = { ...requiredSound, optional: true }
const savedFallbackSound = { ...optionalSound, fallback: { id: 3, volume: 80 } }
const withPackageSounds = (plan: FilterPlan): FilterPlan => ({ ...plan, rules: plan.rules.map((rule, index) => ({
  ...rule, effects: { ...rule.effects, sound: index === 0 ? requiredSound
    : { ...savedFallbackSound, file: soundZipSources[1].entry } },
})) })
const defaultFallbackSound = { ...optionalSound, fallback: { id: 1, volume: 300 } }
const fallbackSoundCases = {
  removed: optionalSound,
  enabled: defaultFallbackSound,
  invalid: defaultFallbackSound,
  edited: { ...optionalSound, fallback: { id: 16, volume: 0, positional: true } },
  discarded: savedFallbackSound,
}
const effectDirectives = {
  beam: ['PlayEffect'], icon: ['MinimapIcon'], text: ['SetTextColor'], border: ['SetBorderColor'], background: ['SetBackgroundColor'],
  sound: ['PlayAlertSound', 'PlayAlertSoundPositional'],
} as const
const evidenceFields = { beam: 'playEffect', icon: 'minimapIcon', text: 'setTextColor', border: 'setBorderColor', background: 'setBackgroundColor', sound: 'playAlertSound' } as const
const dropEffectEdits: Record<NonNullable<typeof effect>, Record<string, Partial<FilterEffects>>> = {
  beam: {
    'beam-temporary': { beam: { color: 'Orange', temporary: true } },
    'beam-persistent': { beam: { color: 'Orange', temporary: false } },
    'beam-default': { beam: undefined },
  },
  icon: {
    'icon-color': { icon: { size: 1, color: 'Green', shape: 'Star' } },
    'icon-shape': { icon: { size: 1, color: 'Green', shape: 'Square' } },
    'icon-large': { icon: { size: 0, color: 'Green', shape: 'Square' } },
    'icon-small': { icon: { size: 2, color: 'Green', shape: 'Square' } },
    'icon-default': { icon: undefined },
  },
  text: {
    'text-opaque': { text: [255, 64, 255, 255] },
    'text-translucent': { text: [255, 64, 255, 112] },
    'text-transparent': { text: [255, 64, 255, 0] },
    'text-default': { text: undefined },
  },
  border: {
    'border-opaque': { border: [64, 255, 64, 255] },
    'border-translucent': { border: [64, 255, 64, 112] },
    'border-transparent': { border: [64, 255, 64, 0] },
    'border-default': { border: undefined },
  },
  background: {
    'background-opaque': { background: [64, 255, 64, 255] },
    'background-translucent': { background: [64, 255, 64, 112] },
    'background-transparent': { background: [64, 255, 64, 0] },
    'background-default': { background: undefined },
  },
  sound: {
    'sound-id-volume': { sound: { id: 16, volume: 237 } },
    'sound-positional': { sound: { id: 16, volume: 237, positional: true } },
    'sound-zero-volume': { sound: { id: 16, volume: 0, positional: false } },
    'sound-disabled': { sound: undefined },
    'sound-enabled': { sound: { id: 1, volume: 300 } },
  },
}
const nsh = join(root, 'SuperPoE2 NSH Preview')
const updatePlanName = 'Local plan to update'
const updatePlanRuleName = 'Updated price rule'
const updatePlanFontSize = 36
const deletePlanName = 'Local plan to delete'
const clearBasePlanName = 'Local plan to clear'
const priceLeague = 'Fixture League'
const otherLeague = 'Other Fixture'
const legacyLeague = 'Legacy League'
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const directiveLines = (text: string, directives: readonly string[]) => text.split('\n\n# NeverSink', 1)[0].split('\n')
  .filter(line => directives.some(directive => line.startsWith(`    ${directive} `)))
function quotePath(realm: MarketRealm, league = priceLeague) {
  return join(electron, 'currency-market', `${realm}.${hash(league)}.v1.json`)
}

function put(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function fingerprints(paths: string[]) {
  return paths.map(path => ({ path, sha256: hash(readFileSync(path)), size: statSync(path).size, modified: statSync(path).mtimeMs }))
}

function files() {
  const paths = [libraryPath(electron), libraryPath(legacy), basePath, quotePath('global'), quotePath('cn'), installedPath]
  if (installTest) paths.push(collision, other)
  if (providerTest) paths.push(quotePath('global', otherLeague))
  if (mode === 'prepare-zip' || mode === 'verify-zip') paths.push(join(root, 'zip-preview-base.filter'))
  if (presetTest) paths.push(presetBasePath)
  if (soundPackageTest) paths.push(...soundZipSources.map(sound => join(root, sound.file)), join(root, 'not-a-sound.ogg'))
  if (soundInstallTest) paths.push(soundFilterConflict, soundAudioConflict)
  if (customSoundPreview) paths.push(...['local-drop.wav', 'local-drop.mp3', 'local-drop.ogg', 'invalid-drop.ogg'].map(name => join(root, name)))
  return fingerprints(paths)
}

function refreshSnapshot() {
  const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  const { installed } = readJson(join(nsh, 'live-filter-installations.v1.json')) as {
    installed: { path: string; source: { realm: string; quotedAt: string; appliedAtMs?: number } }[]
  }
  const { cn, global, intervalMinutes } = readJson(join(nsh, 'live-filter-refresh.v1.json'))
  const capture = (realm: MarketRealm) => {
    const record = installed.find(row => row.source.realm === realm)
    assert.ok(record)
    const cache = join(nsh, 'live-filter-quotes', `${realm}.${hash(priceLeague)}.v1.json`)
    return { file: fingerprints([record.path])[0], cache: existsSync(cache) ? fingerprints([cache])[0] : null, record }
  }
  return { intervalMinutes, paused: { cn: cn.paused, global: global.paused }, cn: capture('cn'), global: capture('global') }
}

function englishFilterCatalog() {
  const english = JSON.parse(readFileSync('public/data/xiletrade/en-US/CurrencyTwo.json', 'utf8').replace(/^\uFEFF/, ''))
  return buildFilterPlanCatalog(english, english)
}

function electronFilterService(directory: string, realm: MarketRealm) {
  const catalog = englishFilterCatalog()
  const market = new CurrencyMarketService(join(directory, 'currency-market'), async () => { throw new Error('Unexpected network request') })
  const service = new LiveFilterService({ dataDir: dirname(libraryPath(directory)), gameDir: () => game, realm: () => realm,
    catalog: () => catalog, peekQuote: (realm, league) => market.peek(realm, league),
    refreshQuote: async () => { throw new Error('Preview must not refresh prices') }, publish() {} })
  return { service, market }
}

async function electronPreview(directory: string, realm: MarketRealm, league: string, cached: boolean, edit?: (plan: FilterPlan) => FilterPlan, unsafe: string[] = []) {
  const { service, market } = electronFilterService(directory, realm)
  try {
    const { state } = await service.get(realm, league)
    assert.ok(state.plan)
    const quoteAt = cached ? market.peek(realm, league)?.snapshot.fetchedAt : undefined
    if (cached) assert.ok(quoteAt, 'Electron must find the original per-league quote file')
    const plan = edit ? edit(state.plan) : state.plan
    const preview = await service.run(realm, league, 'preview-plan', { plan, quoteAt }, state.planId)
    assert.ok(preview.planPreview)
    assert.deepEqual(preview.planPreview.unsafe, unsafe)
    return preview
  } finally { service.dispose() }
}

async function prepareShareWindow() {
  copyFileSync('src/index.css', join(root, 'filter-share.css'))
  put(join(root, 'filter-share.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="filter-share.css"><div id="root"></div><script src="filter-share.js"></script>')
  await build({ bundle: true, outfile: join(root, 'filter-share.js'), define: { 'import.meta.env': '{}' },
    logOverride: { 'empty-import-meta': 'silent' }, stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import { SchemeDialogs } from './src/components/market/currency/filter/manager/SchemeDialogs'
      import { useLiveFilterStore } from './src/components/market/currency/filter/store'
      import { useTreeStore } from './src/store/treeStore'
      useTreeStore.setState({ language: 'en' })
      const root = createRoot(document.querySelector('#root'))
      window.submitFixtureShare = code => {
        let decoded = null
        flushSync(() => {
          useLiveFilterStore.setState({ dialog: { kind: 'import' }, dialogValue: code, dialogName: '',
            importShare: async (name, plan) => { decoded = { name, plan }; return true } })
          root.render(<SchemeDialogs />)
        })
        const dialog = document.querySelector('[role=dialog]')
        if (dialog?.querySelector('textarea')?.value !== code) throw new Error('Electron import dialog did not receive the code')
        const button = Array.from(dialog.querySelectorAll('button')).find(item => item.textContent === 'Import plan')
        if (!button || button.disabled) throw new Error('Electron import button is unavailable')
        flushSync(() => button.click())
        return decoded
      }
    ` } })
}

async function prepareZipWindow() {
  const modern = join(root, 'zip-reference-modern')
  put(libraryPath(modern), readFileSync(libraryPath(electron), 'utf8'))
  put(join(modern, 'currency-market', `global.${hash(priceLeague)}.v1.json`), readFileSync(quotePath('global'), 'utf8'))
  const references = [
    { sample: 'global', directory: modern, realm: 'global', league: priceLeague },
    { sample: 'legacy', directory: join(root, 'legacy-reference'), realm: 'cn', league: legacyLeague },
  ] as const
  const fixtures: Record<string, unknown> = {}
  for (const { sample, directory, realm, league } of references) {
    const { service, market } = electronFilterService(directory, realm)
    try {
      const { state } = await service.get(realm, league)
      const detail = await service.run(realm, league, 'peek-plan', state.planId, state.planId)
      assert.ok(detail.plan)
      const quoteAt = realm === 'global' ? market.peek(realm, league)?.snapshot.fetchedAt : undefined
      if (realm === 'global') assert.ok(quoteAt)
      const result = await service.run(realm, league, 'preview-plan', { plan: detail.plan, quoteAt }, state.planId)
      assert.ok(result.planPreview)
      assert.deepEqual(result.planPreview.unsafe, [])
      fixtures[sample] = { detail, result, scope: { realm, leagueId: league, quoteAt } }
    } finally { service.dispose() }
  }
  put(join(root, 'electron-filter-zip-fixtures.json'), JSON.stringify(fixtures))
  put(join(root, 'filter-zip.html'), '<!doctype html><meta charset="utf-8"><title>Filter ZIP</title><p>Electron filter ZIP download</p><script src="filter-zip.js"></script>')
  await build({ bundle: true, outfile: join(root, 'filter-zip.js'), define: { 'import.meta.env': '{}' },
    logOverride: { 'empty-import-meta': 'silent' }, stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
      import { useLiveFilterStore } from './src/components/market/currency/filter/store'
      window.downloadFixtureZip = async ({ detail, result, scope }) => {
        useLiveFilterStore.setState({ state: { planId: detail.id }, scope,
          bridge: { run: async (realm, league, action, value, id) => {
            if (realm !== scope.realm || league !== scope.leagueId || id !== detail.id) throw new Error('Unexpected Electron ZIP scope')
            if (action === 'peek-plan' && value === detail.id) return detail
            if (action === 'preview-plan' && value.plan === detail.plan && value.quoteAt === scope.quoteAt) return result
            throw new Error('Unexpected Electron ZIP preview arguments')
          } } })
        await useLiveFilterStore.getState().downloadZip(detail.id)
      }
    ` } })
}

async function prepare() {
  put(basePath, '\uFEFF# NeverSink v0.10.3 · fixture\r\nShow\r\n    BaseType == "Orb of Alchemy"\r\n    SetFontSize 39\r\n    SetTextColor 80 100 120\r\n\r\nShow\r\n')
  if (presetTest) {
    const style = '\n    SetFontSize 35\n    SetTextColor 12 200 80 180\n    PlayEffect Purple Temp\n    MinimapIcon 0 Green Diamond\n    PlayAlertSoundPositional 3 80\n'
    const base = readFileSync(basePath, 'utf8')
    put(basePath, base.replace(/\r\nShow\r\n$/, `\nShow\n    BaseType == "Chaos Orb"${style}\nShow\n    BaseType == "Orb of Transmutation"${style}\nShow\n`))
    put(presetBasePath, 'Show\n    BaseType == "Chaos Orb"\n    SetFontSize 31\n    PlayEffect Red\n\nShow\n')
  }
  put(installedPath, '# Existing installed filter\nShow\n')
  if (mode === 'prepare-zip') put(join(root, 'zip-preview-base.filter'), '# Temporary ZIP preview base\nShow\n')
  if (prepareBaseClear) put(join(root, 'temporary-base.filter'), '# Temporary preview base\nShow\n')
  if (installTest) {
    put(collision, '# SuperPoE2 managed filter 00000000-0000-4000-8000-000000000001\nShow\n')
    put(other, '# Same name, outside the chosen folder\nShow\n')
  }
  const effects: FilterEffects = dropTest ? {
    fontSize: 44, text: [255, 240, 180], border: [255, 100, 70], background: [32, 50, 100, 224],
    beam: { color: 'Cyan', temporary: true }, icon: { color: 'Purple', shape: 'Star', size: 1 }, sound: { id: 6, volume: 150 },
  } : { fontSize: 44, beam: { color: 'Yellow' } }
  const priced: FilterPlan = { standalone: false, excluded: ['Currency:wisdom'], rules: [
    { ...createFilterRule('priced', dropTest ? 'Currency drop' : 'Priced currencies and gems'), items: { enabled: true,
      ids: ['Currency:chaos', 'Currency:wisdom', 'Currency:alch', 'uncut-skill-gem-14'] },
    price: { enabled: true, min: { value: 1, unit: 'chaos' } }, effects },
    { ...createFilterRule('static', 'Hide inexpensive alchemy'), hidden: true, items: { enabled: true, ids: ['Currency:alch'] } },
  ] }
  const plans: { realm: MarketRealm; leagueId: string; planName: string; planId: string; basePath: string; installedPath?: string; plan: FilterPlan }[] =
  ([['global', 'Parity prices'], ['cn', 'China quote guard']] as const).map(([realm, planName]) => ({
    realm, leagueId: priceLeague, planId: 'default', planName, basePath, installedPath: realm === 'global' ? installedPath : undefined, plan: priced,
  }))
  if (providerTest) {
    const [primary, china] = plans
    china.plan = { ...priced, rules: priced.rules.map(rule => rule.price.enabled ? {
      ...rule, items: { ...rule.items, ids: [...rule.items.ids.filter(id => !id.startsWith('uncut-')), 'Currency:transmute'] },
    } : rule) }
    plans.push({ ...primary, planName: 'Parity prices copy', planId: '00000000-0000-4000-8000-000000000002', installedPath: undefined },
      { ...primary, leagueId: otherLeague, planName: 'Other league prices', installedPath: undefined })
  }
  if (fallbackSoundEdit) {
    plans.push({ ...plans[0], planName: 'Fallback sounds', planId: '00000000-0000-4000-8000-000000000004', installedPath: undefined,
      plan: { ...priced, rules: [{ ...priced.rules[0], effects: { ...effects, sound: savedFallbackSound } }, priced.rules[1]] } })
  }
  if (soundPackageTest) {
    plans.push({ ...plans[0], planName: soundZipPlanName, planId: '00000000-0000-4000-8000-000000000005', installedPath: undefined,
      plan: withPackageSounds(priced) })
    for (const sound of soundZipSources) copyFileSync(`public/sounds/alert-sound-${sound.sample}.ogg`, join(root, sound.file))
    put(join(root, 'not-a-sound.ogg'), 'This is not audio.')
    put(join(root, 'sound-zip-sources.json'), JSON.stringify(soundZipSources))
    if (soundInstallTest || soundRefreshTest) mkdirSync(soundGame, { recursive: true })
    if (soundInstallTest) {
      put(soundFilterConflict, '# Existing game filter\nShow\n')
      put(soundAudioConflict, 'Existing external audio')
    }
  }
  put(libraryPath(electron), JSON.stringify({ version: 4, plans, selected: [], pausedRealms: ['cn', 'global'], filterDirectory: game }))
  if (prepareLocalPlan) {
    const savedBase = { name: basename(basePath), text: readFileSync(basePath, 'utf8').replace(/^\uFEFF/, '') }
    const target = { realm: 'global', leagueId: priceLeague, planId: '00000000-0000-4000-8000-000000000010',
      planName: prepareBaseClear ? clearBasePlanName : preparePlanDelete ? deletePlanName : updatePlanName, plan: priced, savedBase }
    const otherRealm = { ...target, realm: 'cn', planId: '00000000-0000-4000-8000-000000000011' }
    const localPlans = [target, otherRealm]
    if (preparePlanDelete || prepareBaseClear) localPlans.push({ ...target, leagueId: otherLeague, planId: '00000000-0000-4000-8000-000000000012' })
    if (prepareBaseClear) localPlans.push({ ...otherRealm, leagueId: otherLeague, planId: '00000000-0000-4000-8000-000000000013' })
    const local = JSON.stringify({ schemaVersion: 1, plans: localPlans })
    put(join(nsh, 'live-filter-plans.v1.json'), local)
    const initial = prepareBaseClear ? 'local-plans-before-clear.json' : preparePlanDelete ? 'local-plans-before-delete.json' : 'local-plans-before-update.json'
    put(join(root, initial), local)
  }

  const fetchedAt = new Date().toISOString()
  const price = (id: string, name: string, priceExalted: number): CurrencyMarketItem => ({ id, name, priceExalted,
    categoryId: 'Currency', categoryLabel: 'Currency', quality: 'good', sourceDetails: { kind: 'poe2scout', pairLabel: 'Fixture / Exalted Orb' } })
  const global: CurrencyMarketSnapshot = { schemaVersion: 1, realm: 'global', source: 'poe2scout', sourceLabel: 'Fixture quotes',
    leagueId: priceLeague, sourceLeague: priceLeague, fetchedAt, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), divineInExalted: 30,
    items: [price('Currency:chaos', 'Chaos Orb', 3), price('Currency:alch', 'Orb of Alchemy', 1)],
    gemQuotes: { source: 'poeninja', sourceLabel: 'Fixture gem quotes', leagueId: priceLeague, fetchedAt,
      items: [{ id: 'uncut-skill-gem-14', name: 'Uncut Skill Gem', priceExalted: 9, amount: 9, currency: 'exalted' }] } }
  put(quotePath('global'), JSON.stringify(global))
  if (refreshTest) put(join(root, 'original-quote.json'), JSON.stringify(global))
  put(quotePath('cn'), JSON.stringify({ ...global, realm: 'cn', source: 'poecurrency',
    leagueId: providerTest || prepareBaseClear ? priceLeague : 'Different League', gemQuotes: prepareBaseClear ? global.gemQuotes : undefined }))
  if (providerTest) put(quotePath('global', otherLeague), JSON.stringify({ ...global, leagueId: otherLeague, sourceLeague: otherLeague,
    gemQuotes: { ...global.gemQuotes!, leagueId: otherLeague } }))

  const legacyPlan = { standalone: false, excluded: [], rules: [{ ...createFilterRule('inherited', 'Inherit once'),
    items: { enabled: true, ids: ['Currency:alch'] }, effects: { fontSize: 24 }, inheritFrom: 'Currency:alch' }] }
  put(libraryPath(legacy), JSON.stringify([{ realm: 'cn', leagueId: legacyLeague, basePath, plan: legacyPlan }]))
  const legacyReference = join(root, 'legacy-reference')
  mkdirSync(dirname(libraryPath(legacyReference)), { recursive: true })
  copyFileSync(libraryPath(legacy), libraryPath(legacyReference))

  const primary = await electronPreview(electron, 'global', priceLeague, true)
  assert.equal(primary.matched, 3)
  assert.equal(primary.quotedAt, fetchedAt)
  assert.deepEqual(primary.planPreview!.applied.map(rule => rule.count), [2, 1])
  assert.match(primary.planPreview!.text, /BaseType == "Uncut Skill Gem"\n    GemLevel = 14/)
  assert.match(primary.planPreview!.text, /Hide\n    BaseType == "Orb of Alchemy"/)
  assert.ok(primary.planPreview!.warnings.some(text => text.includes('NeverSink')))
  put(join(root, 'electron-priced.filter'), primary.planPreview!.text)
  if (soundPackageTest) {
    const { planPreview } = await electronPreview(electron, 'global', priceLeague, true, withPackageSounds, [FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED])
    assert.ok(planPreview)
    assert.deepEqual(planPreview.sounds, soundZipSources.map(sound => sound.entry))
    assert.deepEqual(directiveLines(planPreview.text, soundDirectives), [
      '    CustomAlertSound "sounds/Loot Bell.ogg"', '    CustomAlertSound "sounds/Loot Bell.ogg"',
      '    PlayAlertSound 3 80', '    CustomAlertSoundOptional "音效/备用.ogg"',
    ])
    put(join(root, 'electron-sound-zip.filter'), planPreview.text)
  }
  if (soundDraftTest) {
    const updates: Record<string, FilterEffects['sound']> = fallbackSoundEdit ? fallbackSoundCases : {
      set: requiredSound, optional: optionalSound, invalid: optionalSound, removed: undefined, discarded: effects.sound,
    }
    const optional = '    CustomAlertSoundOptional "sounds/Loot Bell.ogg"'
    const expected: Record<string, string[]> = fallbackSoundEdit ? {
      removed: [optional], enabled: ['    PlayAlertSound 1 300', optional], invalid: ['    PlayAlertSound 1 300', optional],
      edited: ['    PlayAlertSoundPositional 16 0', optional], discarded: ['    PlayAlertSound 3 80', optional],
    } : {
      set: ['    CustomAlertSound "sounds/Loot Bell.ogg"'],
      optional: [optional], invalid: [optional],
      removed: [], discarded: ['    PlayAlertSound 6 150'],
    }
    for (const [name, sound] of Object.entries(updates)) {
      const unsafe = sound && 'file' in sound ? ['当前安装流程不支持复制自定义音效依赖。'] : []
      const result = await electronPreview(electron, 'global', priceLeague, true, ({ rules: [rule, ...rest], ...plan }) => ({
        ...plan, rules: [{ ...rule, effects: { ...rule.effects, sound } }, ...rest],
      }), unsafe)
      const text = result.planPreview!.text
      assert.deepEqual(directiveLines(text, soundDirectives), [...expected[name], ...expected[name]])
      put(join(root, `electron-custom-sound-${name}.filter`), text)
    }
  }
  if (presetTest) {
    const { service } = electronFilterService(electron, 'global')
    try {
      const inspection = await service.run('global', priceLeague, 'inspect-base', basePath)
      const candidates = inspection.presets.filter(preset => preset.beam?.color === 'Purple')
      assert.equal(candidates.length, 1)
      assert.deepEqual(candidates[0].sourceItemIds?.sort(), ['Currency:chaos', 'Currency:transmute'])
      const effects = stripPreset(candidates[0])
      const replacement = await service.run('global', priceLeague, 'inspect-base', presetBasePath)
      assert.equal(replacement.presets.length, 1)
      const { state } = await service.get('global', priceLeague)
      const plan = { ...state.plan, rules: [{ ...state.plan.rules[0], effects }, ...state.plan.rules.slice(1)] }
      const preview = await service.run('global', priceLeague, 'preview-plan', { plan, quoteAt: fetchedAt, basePath: presetBasePath }, state.planId)
      assert.ok(preview.planPreview)
      assert.deepEqual(preview.planPreview.unsafe, [])
      const directives = preview.planPreview.text.split('\n\n')[0].split('\n').slice(2)
      assert.deepEqual(directives, ['    SetFontSize 35', '    SetTextColor 12 200 80 180', '    PlayEffect Purple Temp',
        '    MinimapIcon 0 Green Diamond', '    PlayAlertSoundPositional 3 80'])
      put(join(root, 'electron-preset-reference.json'), JSON.stringify({ label: describeEffects(en => en, effects),
        replacementLabel: describeEffects(en => en, stripPreset(replacement.presets[0])), directives }))
    } finally { service.dispose() }
  }
  if (mode === 'prepare-share-import') {
    const name = 'Electron standalone share'
    const standalone: FilterPlan = { standalone: true, excluded: ['Currency:wisdom'], rules: [
      { ...createFilterRule('share-fixture', 'Imported alchemy rule'), items: { enabled: true, ids: ['Currency:alch'] },
        effects: { fontSize: 42, text: [90, 120, 150, 255], beam: { color: 'Cyan', temporary: true } } },
    ] }
    const reference = join(root, 'share-import-electron-reference')
    put(libraryPath(reference), JSON.stringify({ version: 4, plans: [{ ...plans[0], planName: name, plan: standalone }], selected: [] }))
    const { service } = electronFilterService(reference, 'global')
    try {
      const { state } = await service.get('global', priceLeague)
      const detail = await service.run('global', priceLeague, 'peek-plan', state.planId, state.planId)
      assert.ok(detail.plan)
      put(join(root, 'electron-export.poe2f'), encodeFilterShareCode(detail.name, detail.plan))
      const different = { ...detail.plan, rules: detail.plan.rules.map(rule => ({ ...rule, effects: { fontSize: 33 } })) }
      put(join(root, 'electron-export-conflict.poe2f'), encodeFilterShareCode(detail.name, different))
    } finally { service.dispose() }
  }
  if (dropTest) {
    const rule = priced.rules[0]
    const effectEdits = effect ? dropEffectEdits[effect] : {}
    const scenes: Record<string, FilterPlanRule> = effect ? Object.fromEntries(Object.entries(effectEdits).map(([sample, edit]) => [sample, {
      ...rule, effects: { ...rule.effects, ...edit },
    }])) : {
      styled: priced.rules[0],
      edited: { ...priced.rules[0], effects: { ...effects, fontSize: 30 } },
      defaults: { ...priced.rules[1], enabled: false },
    }
    if (effect) {
      const directives = effectDirectives[effect]
      for (const [sample, { beam, icon, text: color, border, background, sound }] of Object.entries(effectEdits)) {
        const preview = await electronPreview(electron, 'global', priceLeague, true, ({ rules, ...plan }) => ({
          ...plan, rules: [scenes[sample], ...rules.slice(1)],
        }))
        const text = preview.planPreview!.text
        const builtin = sound && 'id' in sound ? sound : undefined
        const directive = builtin?.positional ? 'PlayAlertSoundPositional' : directives[0]
        const args = (color ?? border ?? background)?.join(' ') ?? (icon && `${icon.size} ${icon.color} ${icon.shape}`)
          ?? (beam && `${beam.color}${beam.temporary ? ' Temp' : ''}`) ?? (builtin && `${builtin.id} ${builtin.volume}`)
        assert.deepEqual(directiveLines(text, directives), args ? Array(2).fill(`    ${directive} ${args}`) : [])
        put(join(root, `electron-${sample}.filter`), text)
      }
    }
    if (effect !== 'sound' && !soundPreviewTest && !presetTest && !soundDraftTest) {
      put(join(root, 'drop-scenes.json'), JSON.stringify(scenes))
      copyFileSync('src/index.css', join(root, 'drop.css'))
      put(join(root, 'drop.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="drop.css"><div id="root" style="padding:16px"></div><script src="drop.js"></script>')
      await build({ bundle: true, outfile: join(root, 'drop.js'), define: { 'import.meta.env': '{}' },
        logOverride: { 'empty-import-meta': 'silent' }, stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
        import React from 'react'
        import { createRoot } from 'react-dom/client'
        import { flushSync } from 'react-dom'
        import { EffectSummary, LootScene } from './src/components/market/currency/filter/shared/LootScene'
        import { useTreeStore } from './src/store/treeStore'
        useTreeStore.setState({ language: 'en' })
        const root = createRoot(document.querySelector('#root'))
        window.renderDrop = rule => flushSync(() => root.render(<>
          <LootScene rule={rule} effects={rule.effects} />
          <EffectSummary effects={rule.effects} />
        </>))
      ` } })
    }
  }
  if (mode === 'prepare-draft') {
    const modified = await electronPreview(electron, 'global', priceLeague, true, ({ rules: [priced, staticRule], ...plan }) => ({
      ...plan,
      rules: [
        { ...priced, name: 'Draft-priced gems', hidden: true, price: { ...priced.price, min: { value: 2, unit: 'chaos' } }, effects: { ...priced.effects, fontSize: 36 } },
        { ...createFilterRule('fixture-added', 'Draft added rule'), items: { enabled: true, ids: ['Currency:transmute'] } },
        staticRule,
      ],
    }))
    assert.deepEqual(modified.planPreview!.applied.map(rule => rule.count), [1, 1, 1])
    assert.match(modified.planPreview!.text, /^Hide\n    BaseType == "Uncut Skill Gem"\n    GemLevel = 14\n    SetFontSize 36/)
    assert.ok(!modified.planPreview!.text.includes('BaseType == "Chaos Orb"'))
    assert.notEqual(modified.planPreview!.text, primary.planPreview!.text)
    put(join(root, 'electron-edited.filter'), modified.planPreview!.text)
    console.log('PASS Electron reference: changed price and display, edited font size, inserted rule order')
  }
  const inherited = await electronPreview(legacyReference, 'cn', legacyLeague, false)
  assert.match(inherited.planPreview!.text, /SetFontSize 39\n    SetTextColor 80 100 120/)
  put(join(root, 'electron-legacy.filter'), inherited.planPreview!.text)
  put(join(root, 'source-fingerprints.json'), JSON.stringify(files()))
  console.log('PASS Electron preview entry: exact league quotes (including gems), exclusions, hide rule, baseline and legacy inherited effects')
}

async function changeQuote(kind: string) {
  const original: CurrencyMarketSnapshot = JSON.parse(readFileSync(join(root, 'original-quote.json'), 'utf8'))
  const fetchedAt = new Date().toISOString()
  const alchemy = kind === 'second' ? 5 : 1
  const gem = kind === 'first' ? 1 : 9
  const items = original.items.map(item => item.id === 'Currency:alch' ? { ...item, priceExalted: alchemy } : item)
  const quote: CurrencyMarketSnapshot = { ...original, fetchedAt, expiresAt: new Date(Date.now() + 600_000).toISOString(), items,
    gemQuotes: original.gemQuotes ? { ...original.gemQuotes, fetchedAt, items: original.gemQuotes.items.map(item => ({
      ...item, amount: gem, priceExalted: gem,
    })) } : undefined,
  }
  if (kind === 'league') quote.leagueId = 'Different League'
  if (kind === 'realm') quote.realm = 'cn'
  if (kind === 'gem-league' && quote.gemQuotes) quote.gemQuotes.leagueId = 'Different League'
  if (kind === 'first' && quote.gemQuotes) quote.gemQuotes.leagueId = priceLeague.replace(/\s+/g, '')
  const text = kind === 'invalid' ? '{' : JSON.stringify(quote)
  const cache = quotePath('global')
  put(`${cache}.tmp`, text)
  renameSync(`${cache}.tmp`, cache)
  put(join(root, 'last-quote.json'), JSON.stringify(files().find(file => file.path === cache)))
  if (kind === 'first' || kind === 'second') {
    const reference = join(root, 'refresh-reference')
    put(libraryPath(reference), readFileSync(libraryPath(electron), 'utf8'))
    put(join(reference, 'currency-market', `global.${hash(priceLeague)}.v1.json`), text)
    const preview = await electronPreview(reference, 'global', priceLeague, true)
    const originalText = readFileSync(join(root, 'electron-priced.filter'), 'utf8')
    assert.notEqual(preview.planPreview!.text, originalText)
    assert.equal(preview.planPreview!.text.includes('Hide\n    BaseType == "Orb of Alchemy"'), kind === 'first')
    assert.equal(preview.planPreview!.text.includes('GemLevel = 14'), kind === 'second')
    put(join(root, `electron-${kind}.filter`), preview.planPreview!.text)
  }
  console.log(fetchedAt)
}

if (mode === 'prepare-base-clear') {
  await prepare()
  const reference = join(root, 'base-clear-electron-reference')
  const source = readFileSync(libraryPath(electron), 'utf8')
  put(libraryPath(reference), source)
  const results = []
  for (const realm of ['global', 'cn'] as const) {
    const { service } = electronFilterService(reference, realm)
    try {
      const { state } = await service.get(realm, priceLeague)
      assert.equal(state.basePath, basePath)
      const next = await service.run(realm, priceLeague, 'clear-base', undefined, state.planId)
      assert.equal(next.basePath, undefined)
      assert.deepEqual(next.plan, state.plan)
      assert.equal(next.installedPath, state.installedPath)
      await assert.rejects(service.run(realm, priceLeague, 'preview-plan', { plan: next.plan }, next.planId), /请先选择基础过滤器/)
      results.push({ realm, league: priceLeague, removedBasePath: basePath, installedPath: next.installedPath ?? null, previewRequiresBase: true })
    } finally { service.dispose() }
  }
  const expected = JSON.parse(source).plans
  for (const row of expected) delete row.basePath
  assert.deepEqual(JSON.parse(readFileSync(libraryPath(reference), 'utf8')).plans, expected)
  put(join(root, 'electron-base-clear-verification.json'), JSON.stringify(results, null, 2))
  console.log('PASS Electron clear-base in both realms removed only basePath and required a base for the next preview')
} else if (mode === 'base-clear-new-quotes') {
  const fetchedAt = new Date().toISOString()
  for (const realm of ['global', 'cn'] as const) {
    const before: CurrencyMarketSnapshot = JSON.parse(readFileSync(quotePath(realm), 'utf8'))
    const next = { ...before, fetchedAt, expiresAt: new Date(Date.now() + 600_000).toISOString(),
      items: before.items.map(item => item.id === 'Currency:chaos' ? { ...item, priceExalted: 0.25 } : item) }
    put(join(nsh, 'live-filter-quotes', `${realm}.${hash(priceLeague)}.v1.json`), JSON.stringify(next))
  }
  console.log(fetchedAt)
} else if (mode === 'verify-base-clear') {
  const before = readFileSync(join(root, 'local-plans-before-clear.json'))
  const afterGlobal = readFileSync(join(root, 'local-plans-after-global-clear.json'))
  const afterBoth = readFileSync(join(nsh, 'live-filter-plans.v1.json'))
  const expected = JSON.parse(before.toString())
  const targets = (expected.plans as { realm: MarketRealm; leagueId: string; planId: string; planName: string; savedBase?: { name: string } }[])
    .filter(row => row.leagueId === priceLeague)
  assert.deepEqual(targets.map(row => row.realm), ['global', 'cn'])
  for (const [index, bytes] of [afterGlobal, afterBoth].entries()) {
    assert.equal(targets[index].planName, clearBasePlanName)
    assert.equal(targets[index].savedBase?.name, basename(basePath))
    delete targets[index].savedBase
    assert.deepEqual(JSON.parse(bytes.toString()), expected)
  }
  const recordPath = join(nsh, 'live-filter-installations.v1.json')
  const { installed } = JSON.parse(readFileSync(recordPath, 'utf8'))
  assert.equal(installed.length, 2)
  const retained = targets.map(target => {
    const installation = installed.find(({ source }: typeof installed[number]) => source.planId === target.planId)
    assert.ok(installation)
    assert.equal(installation.source.realm, target.realm)
    assert.equal(installation.source.league, target.leagueId)
    const file = fingerprints([installation.path])[0]
    assert.equal(file.sha256, installation.sha256)
    return { realm: target.realm, planId: target.planId, file, installationId: installation.id, quotedAt: installation.source.quotedAt }
  })
  const unchanged = files()
  assert.deepEqual(unchanged, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  put(join(root, 'live-filter-base-clear-verification.json'), JSON.stringify({
    librarySha256: { original: hash(before), afterGlobalClear: hash(afterGlobal), afterBothAndColdOpen: hash(afterBoth) },
    plans: expected.plans.map(({ realm, leagueId, planId, savedBase }: typeof targets[number]) => ({ realm, leagueId, planId, baseName: savedBase?.name ?? null })),
    retained, installationRecord: fingerprints([recordPath])[0], unchanged,
  }, null, 2))
  console.log('PASS only the two confirmed savedBase fields were removed; both same-name season peers, rules, exclusions and two installation identities were retained')
} else if (mode === 'prepare-share') {
  await prepare()
  await prepareShareWindow()
} else if (mode === 'prepare-share-import') {
  await prepare()
} else if (mode === 'prepare-zip') {
  await prepare()
  await prepareZipWindow()
} else if (mode === 'prepare-sound-zip' || mode === 'prepare-sound-install' || mode === 'prepare-sound-refresh') {
  await prepare()
} else if (mode === 'snapshot-zip') {
  put(join(root, 'managed-before-zip.json'), JSON.stringify(fingerprints(process.argv.slice(4))))
} else if (mode === 'verify-zip') {
  const fixtures = JSON.parse(readFileSync(join(root, 'electron-filter-zip-fixtures.json'), 'utf8'))
  const archives = ['global', 'global-draft', 'legacy'].map(sample => {
    const reference = sample === 'global-draft' ? 'global' : sample
    const path = join(root, 'zip-output', `nsh-zip-${sample}.zip`)
    const archive = readFileSync(path)
    assert.deepEqual(archive, readFileSync(join(root, `electron-zip-${reference}.zip`)))
    const entry = fixtures[reference].detail.name + '.filter'
    const text = readFileSync(join(root, `nsh-zip-${sample}.filter`))
    assert.deepEqual(text, Buffer.from(fixtures[reference].result.planPreview.text))
    return { sample, entry, archiveBytes: archive.length, sha256: hash(archive), filterBytes: text.length }
  })
  const sources = files()
  const managed = fingerprints(process.argv.slice(4))
  assert.deepEqual(sources, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(managed, JSON.parse(readFileSync(join(root, 'managed-before-zip.json'), 'utf8')))
  assert.deepEqual(readdirSync(game).sort(), ['Installed.filter', 'Parity prices.filter'])
  assert.deepEqual(readdirSync(join(root, 'zip-output')).sort(), ['nsh-zip-global-draft.zip', 'nsh-zip-global.zip', 'nsh-zip-legacy.zip'])
  put(join(root, 'live-filter-zip-verification.json'), JSON.stringify({ archives, unchanged: [...sources, ...managed] }, null, 2))
  console.log('PASS all three ZIPs match Electron byte-for-byte and contain only the generated .filter; source and installed files unchanged')
} else if (mode === 'verify-sound-zip') {
  const names = JSON.parse(readFileSync(join(root, 'nsh-sound-zip-entries.json'), 'utf8').replace(/^\uFEFF/, ''))
  assert.deepEqual(names, [`${soundZipPlanName}.filter`, ...soundZipSources.map(sound => sound.entry)])
  const text = readFileSync(join(root, 'nsh-sound-zip.filter'), 'utf8')
  assert.equal(text, readFileSync(join(root, 'electron-sound-zip.filter'), 'utf8'))
  const sounds = soundZipSources.map((sound, index) => {
    const bytes = readFileSync(join(root, `nsh-sound-zip-${index}.ogg`))
    assert.deepEqual(bytes, readFileSync(join(root, sound.file)))
    return { entry: sound.entry, bytes: bytes.length, sha256: hash(bytes) }
  })
  const archive = readFileSync(join(root, 'zip-output', 'nsh-sound.zip'))
  const sources = files(), managed = fingerprints(process.argv.slice(4))
  assert.deepEqual(sources, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(managed, JSON.parse(readFileSync(join(root, 'managed-before-zip.json'), 'utf8')))
  assert.deepEqual(readdirSync(game).sort(), ['Installed.filter', 'Parity prices.filter'])
  assert.deepEqual(readdirSync(join(root, 'zip-output')), ['nsh-sound.zip'])
  put(join(root, 'live-filter-sound-zip-verification.json'), JSON.stringify({
    names, archiveSha256: hash(archive), directives: directiveLines(text, soundDirectives), sounds, unchanged: [...sources, ...managed],
  }, null, 2))
  console.log('PASS custom sound ZIP entry paths match Electron filter directives; archived audio and file fingerprints are unchanged')
} else if (mode === 'verify-sound-install') {
  const [recordPath, stage] = process.argv.slice(4)
  const target = join(soundGame, `${soundZipPlanName}.filter`)
  const unchanged = files()
  assert.deepEqual(unchanged, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(readdirSync(game), ['Installed.filter'])
  assert.deepEqual(readdirSync(dirname(soundFilterConflict)), [`${soundZipPlanName}.filter`])
  assert.deepEqual(readdirSync(join(root, 'sound-audio-conflict')), [dirname(soundZipSources[1].entry)])
  assert.deepEqual(readdirSync(dirname(soundAudioConflict)), [soundZipSources[1].entry.split('/').at(-1)])
  const records = JSON.parse(readFileSync(recordPath, 'utf8'))
  if (stage === 'uninstalled') {
    assert.deepEqual(records.installed, [])
    assert.deepEqual(readdirSync(soundGame, { recursive: true }).sort(), soundZipSources.map(sound => dirname(sound.entry)).sort())
    console.log('PASS uninstall removed the recorded filter and its audio files; conflict targets and sources unchanged')
  } else {
    const content = readFileSync(target, 'utf8')
    assert.match(content, /^# SuperPoE2 NSH managed filter [0-9a-f]{32}\n/)
    const text = content.slice(content.indexOf('\n') + 1)
    assert.equal(text, readFileSync(join(root, 'electron-sound-zip.filter'), 'utf8'))
    assert.equal(records.installed.length, 1)
    const [installed] = records.installed
    assert.equal(installed.sha256, hash(content))
    assert.equal(installed.source.realm, 'global')
    assert.equal(installed.source.league, priceLeague)
    const assets = soundZipSources.map((sound, index) => {
      const bytes = readFileSync(join(soundGame, sound.entry))
      assert.deepEqual(bytes, readFileSync(join(root, sound.file)))
      assert.equal(installed.sounds[index].relative, sound.entry)
      assert.equal(installed.sounds[index].sha256, hash(bytes))
      return { path: sound.entry, bytes: bytes.length, sha256: hash(bytes) }
    })
    assert.equal(installed.sounds.length, assets.length)
    put(join(root, 'live-filter-sound-install-verification.json'), JSON.stringify({
      target, directives: directiveLines(text, soundDirectives), assets, unchanged,
    }, null, 2))
    console.log('PASS installed .filter matches Electron preview and references the two byte-exact managed sounds')
  }
} else if (mode === 'sound-refresh-quote') {
  const phase = process.argv[4]
  assert.ok(phase === 'first' || phase === 'second')
  const original: CurrencyMarketSnapshot = JSON.parse(readFileSync(quotePath('global'), 'utf8'))
  const fetchedAt = new Date().toISOString()
  const gem = phase === 'first' ? 1 : 9
  const quote: CurrencyMarketSnapshot = { ...original, fetchedAt, expiresAt: new Date(Date.now() + 600_000).toISOString(),
    items: original.items.map(item => item.id === 'Currency:alch' ? { ...item, priceExalted: phase === 'first' ? 1 : 5 } : item),
    gemQuotes: { ...original.gemQuotes!, fetchedAt, items: original.gemQuotes!.items.map(item => ({ ...item, amount: gem, priceExalted: gem })) },
  }
  const cacheName = `global.${hash(priceLeague)}.v1.json`
  const reference = join(root, 'sound-refresh-reference')
  put(libraryPath(reference), readFileSync(libraryPath(electron), 'utf8'))
  put(join(reference, 'currency-market', cacheName), JSON.stringify(quote))
  const { planPreview } = await electronPreview(reference, 'global', priceLeague, true, withPackageSounds, [FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED])
  assert.ok(planPreview)
  assert.deepEqual(planPreview.sounds, soundZipSources.slice(0, phase === 'first' ? 2 : 1).map(sound => sound.entry))
  put(join(root, `electron-sound-refresh-${phase}.filter`), planPreview.text)
  const cache = join(nsh, 'live-filter-quotes', cacheName)
  put(`${cache}.tmp`, JSON.stringify(quote))
  renameSync(`${cache}.tmp`, cache)
  console.log(fetchedAt)
} else if (mode === 'sound-refresh-snapshot') {
  const stage = process.argv[4]
  assert.ok(['initial', 'first', 'missing', 'edited', 'replaced', 'second'].includes(stage))
  const identityFingerprint = (file: string) => ({ ...fingerprints([file])[0], ino: statSync(file, { bigint: true }).ino.toString() })
  const recordPath = join(nsh, 'live-filter-installations.v1.json')
  const { installed: [installation] } = JSON.parse(readFileSync(recordPath, 'utf8'))
  const assets = soundZipSources.map(sound => {
    const path = join(soundGame, sound.entry)
    return existsSync(path) ? identityFingerprint(path) : null
  })
  put(join(root, `sound-refresh-${stage}.json`), JSON.stringify({ target: identityFingerprint(soundTarget),
    record: fingerprints([recordPath])[0], installation, assets }))
  copyFileSync(soundTarget, join(root, `nsh-sound-refresh-${stage}.filter`))
} else if (mode === 'verify-sound-refresh') {
  const stages = ['initial', 'first', 'missing', 'edited', 'replaced', 'second'] as const
  const snapshots = Object.fromEntries(stages.map(stage => [stage, JSON.parse(readFileSync(join(root, `sound-refresh-${stage}.json`), 'utf8'))]))
  const { initial, first, missing, edited, replaced, second } = snapshots
  assert.notEqual(first.target.sha256, initial.target.sha256)
  assert.notEqual(second.target.sha256, first.target.sha256)
  assert.deepEqual(first.assets, initial.assets)
  assert.deepEqual(second.assets, initial.assets)
  assert.deepEqual(second.installation.sounds, initial.installation.sounds)
  const installedQuotes = [initial, first, second].map(stage => stage.installation.source.quotedAt)
  assert.ok(installedQuotes[0] < installedQuotes[1] && installedQuotes[1] < installedQuotes[2])
  for (const stage of [missing, edited, replaced]) {
    assert.deepEqual(stage.target, first.target)
    assert.deepEqual(stage.record, first.record)
  }
  assert.deepEqual(missing.assets, [initial.assets[0], null])
  assert.equal(edited.assets[0].ino, initial.assets[0].ino)
  assert.notEqual(edited.assets[0].sha256, initial.assets[0].sha256)
  assert.deepEqual(edited.assets[1], initial.assets[1])
  assert.deepEqual(replaced.assets[0], initial.assets[0])
  assert.notEqual(replaced.assets[1].ino, initial.assets[1].ino)
  assert.equal(replaced.assets[1].sha256, initial.assets[1].sha256)
  for (const stage of ['initial', 'first', 'second']) {
    const installed = readFileSync(join(root, `nsh-sound-refresh-${stage}.filter`), 'utf8')
    const reference = stage === 'initial' ? 'electron-sound-zip.filter' : `electron-sound-refresh-${stage}.filter`
    assert.match(installed, new RegExp(`^# SuperPoE2 NSH managed filter ${initial.installation.id}\\n`))
    assert.equal(installed.slice(installed.indexOf('\n') + 1), readFileSync(join(root, reference), 'utf8'))
  }
  const unchanged = files()
  assert.deepEqual(unchanged, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  put(join(root, 'live-filter-sound-refresh-verification.json'), JSON.stringify({ snapshots, installedQuotes, unchanged }, null, 2))
  console.log('PASS both refreshes match Electron preview text; sound identity, SHA-256 and mtime unchanged on success')
  console.log('PASS missing, edited and byte-identical replacement sound kept filter and ownership record unchanged')
} else if (mode === 'verify-share-import') {
  const [target, record] = process.argv.slice(4)
  const path = join(nsh, 'live-filter-plans.v1.json')
  const { name, plan } = decodeFilterShareCode(readFileSync(join(root, 'electron-export.poe2f'), 'utf8'))
  const saved = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(saved.schemaVersion, 1)
  assert.equal(saved.plans.length, 1)
  const [row] = saved.plans
  assert.match(row.planId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(row, { realm: 'global', leagueId: 'Import Fixture', planId: row.planId, planName: name,
    plan: JSON.parse(JSON.stringify(plan)) })
  const [local, ...managed] = fingerprints([path, target, record])
  assert.deepEqual([local], JSON.parse(readFileSync(join(root, 'imported-before-rejections.json'), 'utf8')))
  assert.deepEqual(managed, JSON.parse(readFileSync(join(root, 'managed-before-share.json'), 'utf8')))
  const sources = files()
  assert.deepEqual(sources, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(readdirSync(game).sort(), ['Installed.filter', 'Parity prices.filter'])
  put(join(root, 'live-filter-share-import-verification.json'), JSON.stringify({ imported: row, local, unchanged: [...sources, ...managed] }, null, 2))
  console.log('PASS local library contains exactly the Electron-decoded plan; no rewrites after duplicate, invalid or conflicting import or cold reopen')
} else if (mode === 'snapshot-share-import') {
  put(join(root, 'imported-before-rejections.json'), JSON.stringify(fingerprints([join(nsh, 'live-filter-plans.v1.json')])))
} else if (mode === 'verify-new-plan') {
  const [name, league, base] = process.argv.slice(4)
  const library = readFileSync(join(nsh, 'live-filter-plans.v1.json'))
  const saved = JSON.parse(library.toString('utf8'))
  const expected = validateFilterPlan(defaultFilterPlan(englishFilterCatalog()))
  const baseText = readFileSync(base, 'utf8')
  assert.equal(saved.schemaVersion, 1)
  assert.equal(saved.plans.length, 1)
  const [row] = saved.plans
  assert.match(row.planId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(row, {
    planId: row.planId, planName: name, realm: 'global', leagueId: league,
    savedBase: { name: basename(base), text: baseText }, plan: JSON.parse(JSON.stringify(expected)),
  })
  assert.ok(!existsSync(libraryPath(electron)))
  assert.ok(!existsSync(join(electron, 'currency-market')))
  assert.ok(!existsSync(join(nsh, 'live-filter-installations.v1.json')))
  put(join(root, 'live-filter-new-plan-verification.json'), JSON.stringify({
    name, league, realm: row.realm, planId: row.planId, librarySha256: hash(library), libraryBytes: library.length,
    baseName: row.savedBase.name, baseSha256: hash(baseText), standalone: expected.standalone,
    tiers: expected.rules.map(rule => ({ id: rule.id, name: rule.name, price: rule.price, selectedItems: rule.items.ids.length })),
  }, null, 2))
  console.log(`PASS first NSH plan exactly matches the shared default rules (${expected.rules.length} price tiers), with the selected base and no Electron library or quotes`)
} else if (mode === 'verify-plan-update') {
  const initial = readFileSync(join(root, 'local-plans-before-update.json'), 'utf8')
  const expected = JSON.parse(initial)
  const [target] = expected.plans
  assert.equal(target.planName, updatePlanName)
  target.plan.rules[0].name = updatePlanRuleName
  target.plan.rules[0].effects.fontSize = updatePlanFontSize
  const updated = readFileSync(join(nsh, 'live-filter-plans.v1.json'), 'utf8')
  assert.deepEqual(JSON.parse(updated), expected)
  const { installed } = JSON.parse(readFileSync(join(nsh, 'live-filter-installations.v1.json'), 'utf8'))
  assert.equal(installed.length, 1)
  assert.equal(installed[0].source.planId, target.planId)
  assert.equal(installed[0].source.realm, target.realm)
  assert.equal(installed[0].source.league, target.leagueId)
  const installedFile = readFileSync(join(game, `${updatePlanName}.filter`))
  assert.equal(hash(installedFile), installed[0].sha256)
  assert.match(installedFile.toString(), /^    SetFontSize 44$/m)
  assert.ok(!installedFile.toString().includes('SetFontSize 36'))
  put(join(root, 'live-filter-plan-update-verification.json'), JSON.stringify({
    planId: target.planId, name: target.planName, realm: target.realm, league: target.leagueId,
    ruleName: updatePlanRuleName, fontSize: updatePlanFontSize, installedFontSize: 44,
    initialLibrarySha256: hash(initial), updatedLibrarySha256: hash(updated), installedSha256: hash(installedFile),
  }, null, 2))
  console.log('PASS only the selected NSH rule changed; plan identity, base, other realm and installed filter stayed intact')
} else if (mode === 'verify-plan-delete') {
  const initial = readFileSync(join(root, 'local-plans-before-delete.json'), 'utf8')
  const expected = JSON.parse(initial)
  assert.equal(expected.plans.length, 3)
  const [target, ...remaining] = expected.plans
  assert.equal(target.planName, deletePlanName)
  assert.equal(target.realm, 'global')
  assert.equal(target.leagueId, priceLeague)
  const updated = readFileSync(join(nsh, 'live-filter-plans.v1.json'), 'utf8')
  assert.deepEqual(JSON.parse(updated), { ...expected, plans: remaining })
  const { installed } = JSON.parse(readFileSync(join(nsh, 'live-filter-installations.v1.json'), 'utf8'))
  assert.equal(installed.length, 1)
  assert.equal(installed[0].source.planId, target.planId)
  assert.equal(installed[0].source.realm, target.realm)
  assert.equal(installed[0].source.league, target.leagueId)
  const installedFile = readFileSync(join(game, `${deletePlanName}.filter`))
  assert.equal(hash(installedFile), installed[0].sha256)
  put(join(root, 'live-filter-plan-delete-verification.json'), JSON.stringify({
    deletedPlanId: target.planId, name: target.planName, realm: target.realm, league: target.leagueId,
    remaining: remaining.map(({ planId, planName, realm, leagueId }: typeof target) => ({ planId, planName, realm, leagueId })),
    initialLibrarySha256: hash(initial), updatedLibrarySha256: hash(updated), installedSha256: hash(installedFile),
  }, null, 2))
  console.log('PASS only the selected plan was removed; same-name plans in the other realm and season and the old installation stayed intact')
} else if (mode === 'prepare' || mode === 'prepare-draft' || mode === 'prepare-install' || mode === 'prepare-refresh' || prepareLocalPlan || mode === 'prepare-provider' || (dropTest && mode.startsWith('prepare-'))) {
  await prepare()
} else if (mode === 'snapshot-drop') {
  put(join(root, 'managed-before-drop.json'), JSON.stringify(fingerprints(process.argv.slice(4))))
} else if (mode === 'snapshot-share') {
  put(join(root, 'managed-before-share.json'), JSON.stringify(fingerprints(process.argv.slice(4))))
} else if (mode === 'verify-share') {
  const decoded = JSON.parse(readFileSync(join(root, 'electron-share-decoded.json'), 'utf8'))
  const modern = join(root, 'share-reference-modern')
  put(libraryPath(modern), readFileSync(libraryPath(electron), 'utf8'))
  const rows = [
    { name: 'global', directory: modern, realm: 'global', league: priceLeague },
    { name: 'global-draft', directory: modern, realm: 'global', league: priceLeague },
    { name: 'cn', directory: modern, realm: 'cn', league: priceLeague },
    { name: 'legacy', directory: join(root, 'legacy-reference'), realm: 'cn', league: legacyLeague },
  ] as const
  const exports = []
  for (const row of rows) {
    const { service } = electronFilterService(row.directory, row.realm)
    try {
      const { state } = await service.get(row.realm, row.league)
      const detail = await service.run(row.realm, row.league, 'peek-plan', state.planId, state.planId)
      assert.ok(detail.plan)
      const code = readFileSync(join(root, `nsh-share-${row.name}.txt`), 'utf8')
      const expected = encodeFilterShareCode(detail.name, detail.plan)
      assert.equal(code, expected, `${row.name}: same POE2F bytes as Electron's saved-plan export`)
      const payload = decodeFilterShareCode(expected)
      assert.deepEqual(decoded[row.name], JSON.parse(JSON.stringify(payload)), `${row.name}: Electron renderer received the saved plan`)
      exports.push({ sample: row.name, name: payload.name, codeBytes: Buffer.byteLength(code), sha256: hash(code), rules: payload.plan.rules.length })
    } finally { service.dispose() }
  }
  assert.deepEqual(decoded['global-draft'], decoded.global)
  assert.equal(decoded.legacy.plan.rules[0].effects.fontSize, 39)
  assert.deepEqual(decoded.legacy.plan.rules[0].effects.text, [80, 100, 120, 255])
  const sources = files()
  const managed = fingerprints(process.argv.slice(4))
  assert.deepEqual(sources, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(managed, JSON.parse(readFileSync(join(root, 'managed-before-share.json'), 'utf8')))
  assert.deepEqual(readdirSync(game).sort(), ['Installed.filter', 'Parity prices.filter'])
  put(join(root, 'live-filter-share-verification.json'), JSON.stringify({ exports, unchanged: [...sources, ...managed] }, null, 2))
  console.log('PASS real Electron dialog decoded the NSH exports; codes matched Electron byte-for-byte, source and installed files unchanged')
} else if (mode === 'snapshot-neversink') {
  put(join(root, 'managed-before-neversink.json'), JSON.stringify(fingerprints(process.argv.slice(4))))
} else if (mode === 'verify-neversink') {
  const [target, record] = process.argv.slice(4)
  const expectedBase = join(root, 'neversink-fixture.filter')
  const body = readFileSync(expectedBase)
  const directory = join(nsh, 'live-filter-downloads')
  const name = `${hash(body)}-NeverSink's filter 2 - 2-SEMI-STRICT.filter`
  assert.deepEqual(readdirSync(directory), [name], 'only the verified tier was saved')
  assert.deepEqual(readFileSync(join(directory, name)), body, 'download kept the exact BOM and CRLF bytes')
  const reference = join(root, 'neversink-electron-reference')
  const profiles = JSON.parse(readFileSync(libraryPath(electron), 'utf8'))
  const plan = profiles.plans.find((row: { realm: string }) => row.realm === 'global')
  assert.ok(plan)
  plan.basePath = expectedBase
  put(libraryPath(reference), JSON.stringify(profiles))
  const quote = quotePath('global')
  put(join(reference, 'currency-market', `global.${hash(priceLeague)}.v1.json`), readFileSync(quote, 'utf8'))
  const preview = (await electronPreview(reference, 'global', priceLeague, true)).planPreview!.text
  assert.match(preview, /BaseType == "Gold Ring"\r?\n    SetFontSize 41/)
  assert.deepEqual(readFileSync(join(root, 'nsh-neversink.filter')), Buffer.from(preview))
  assert.deepEqual(readFileSync(join(root, 'nsh-neversink-restored.filter')), readFileSync(join(root, 'electron-priced.filter')))
  const sources = files()
  const managed = fingerprints([target, record])
  assert.deepEqual(sources, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(managed, JSON.parse(readFileSync(join(root, 'managed-before-neversink.json'), 'utf8')))
  assert.deepEqual(readdirSync(game).sort(), ['Installed.filter', 'Parity prices.filter'])
  const cache = JSON.parse(readFileSync(join(nsh, 'live-filter-neversink-catalog.v1.json'), 'utf8'))
  assert.equal(cache.tag, 'fixture-v1')
  assert.equal(cache.source, 'github')
  assert.equal(cache.assets.length, 7)
  assert.equal(cache.stale, false)
  put(join(root, 'live-filter-neversink-verification.json'), JSON.stringify({
    catalog: { tag: cache.tag, tiers: cache.assets.map((item: { name: string }) => item.name) },
    downloaded: fingerprints([join(directory, name)])[0], preview: { bytes: Buffer.byteLength(preview), sha256: hash(preview) },
    unchanged: [...sources, ...managed],
  }, null, 2))
  console.log('PASS NeverSink cached byte-for-byte; generated preview matched Electron, original base and installed files unchanged')
} else if (mode === 'verify-drop' || effect || mode === 'verify-sound-preview' || mode === 'verify-custom-sound-preview' || mode === 'verify-presets' || soundDraftTest) {
  const [target, record] = process.argv.slice(4)
  const installed = readFileSync(target)
  assert.deepEqual(installed.subarray(installed.indexOf(0x0a) + 1), readFileSync(join(root, 'electron-priced.filter')))
  const sources = files()
  assert.deepEqual(sources, JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  const managed = fingerprints([target, record])
  assert.deepEqual(managed, JSON.parse(readFileSync(join(root, 'managed-before-drop.json'), 'utf8')))
  assert.deepEqual(readdirSync(game).sort(), ['Installed.filter', 'Parity prices.filter'])
  if (effect) {
    const baselineSamples = [`${effect}-discarded`]
    if (effect === 'border' || effect === 'background' || effect === 'sound') baselineSamples.unshift(`${effect}-invalid`)
    const samples = [...Object.keys(dropEffectEdits[effect]), ...baselineSamples]
    const previews = samples.map(sample => {
      const reference = baselineSamples.includes(sample) ? 'priced' : sample
      const bytes = readFileSync(join(root, `nsh-${sample}.filter`))
      assert.deepEqual(bytes, readFileSync(join(root, `electron-${reference}.filter`)), `${sample}: exact Electron draft text`)
      return { sample, bytes: bytes.length, sha256: hash(bytes),
        [evidenceFields[effect]]: directiveLines(bytes.toString(), effectDirectives[effect]) }
    })
    put(join(root, `live-filter-${effect}-verification.json`), JSON.stringify({ previews, unchanged: [...sources, ...managed] }, null, 2))
    console.log(`PASS ${effect} draft and discarded filter text match Electron byte-for-byte`)
  } else if (soundDraftTest) {
    const samples = fallbackSoundEdit ? Object.keys(fallbackSoundCases) : ['set', 'optional', 'invalid', 'removed', 'discarded']
    const previews = samples.map(sample => {
      const path = join(root, `nsh-custom-sound-${sample}.json`)
      const directives = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
      const text = readFileSync(join(root, `electron-custom-sound-${sample}.filter`), 'utf8')
      assert.deepEqual(directives, directiveLines(text, soundDirectives), `${sample}: exact Electron sound directives`)
      return { sample, directives }
    })
    const kind = fallbackSoundEdit ? 'fallback' : 'custom'
    put(join(root, `live-filter-${kind}-sound-edit-verification.json`), JSON.stringify({ previews, unchanged: [...sources, ...managed] }, null, 2))
    console.log(`PASS ${kind} sound draft edits and discard match Electron sound directives in order`)
  } else if (presetTest) {
    const expected = JSON.parse(readFileSync(join(root, 'electron-preset-reference.json'), 'utf8').replace(/^\uFEFF/, ''))
    const captured = JSON.parse(readFileSync(join(root, 'nsh-preset-directives.json'), 'utf8').replace(/^\uFEFF/, ''))
    assert.deepEqual(captured, expected.directives)
    put(join(root, 'live-filter-preset-verification.json'), JSON.stringify({ ...expected, unchanged: [...sources, ...managed] }, null, 2))
    console.log('PASS deduplicated preset and copied draft directives match Electron after choosing another base')
  } else {
    const file = customSoundPreview ? 'custom-sound-file-verification.json'
      : soundPreviewTest ? 'sound-preview-file-verification.json' : 'drop-file-verification.json'
    put(join(root, file), JSON.stringify([...sources, ...managed], null, 2))
  }
  console.log('PASS drop preview kept plan, base, quotes, both installed filters and NSH installation records (SHA-256 and mtime)')
} else if (mode === 'snapshot-pause') {
  const stage = process.argv[4]
  assert.ok(['baseline', 'cn-paused', 'global-paused', 'in-flight'].includes(stage))
  put(join(root, `pause-${stage}.json`), JSON.stringify(refreshSnapshot(), null, 2))
} else if (mode === 'verify-pause') {
  const read = (stage: string): ReturnType<typeof refreshSnapshot> => JSON.parse(readFileSync(join(root, `pause-${stage}.json`), 'utf8'))
  const baseline = read('baseline'), cnPaused = read('cn-paused'), globalPaused = read('global-paused'), inFlight = read('in-flight')
  assert.deepEqual(baseline.paused, { cn: true, global: false })
  assert.deepEqual(cnPaused.paused, baseline.paused)
  assert.deepEqual(cnPaused.cn, baseline.cn, 'paused CN: installation, file hash/mtime, and cache')
  assert.equal(cnPaused.cn.cache, null)
  assert.ok(cnPaused.global.cache)
  assert.notEqual(cnPaused.global.file.sha256, baseline.global.file.sha256)
  assert.deepEqual(globalPaused.paused, { cn: false, global: true })
  assert.deepEqual(globalPaused.global, cnPaused.global, 'paused Global: installation, file hash/mtime, and cache')
  assert.ok(globalPaused.cn.cache)
  assert.notEqual(globalPaused.cn.file.sha256, baseline.cn.file.sha256)
  assert.match(readFileSync(globalPaused.cn.file.path, 'utf8'), /BaseType == "Orb of Transmutation"/)
  assert.deepEqual(inFlight.paused, { cn: true, global: true })
  assert.deepEqual(inFlight.cn, globalPaused.cn, 'in-flight CN: installation, file hash/mtime, and cache')
  assert.notEqual(inFlight.global.file.sha256, globalPaused.global.file.sha256)
  assert.doesNotMatch(readFileSync(inFlight.global.file.path, 'utf8'), /Show\n    BaseType == "Orb of Alchemy"/)
  assert.deepEqual(refreshSnapshot(), inFlight, 'both realms retain state across a cold open')
  assert.deepEqual(files(), JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  put(join(root, 'live-filter-pause-verification.json'), JSON.stringify({ baseline, cnPaused, globalPaused, inFlight }, null, 2))
  console.log('PASS realm-local pause persisted; paused cache, filter and installation stayed identical; other realm refreshed, including during a held CN response')
} else if (mode === 'snapshot-interval') {
  const stage = process.argv[4]
  assert.ok(['before', 'cold', 'changed'].includes(stage))
  put(join(root, `interval-${stage}.json`), JSON.stringify({ ...refreshSnapshot(), capturedAt: Date.now() }, null, 2))
} else if (mode === 'verify-interval') {
  const read = (stage: string): ReturnType<typeof refreshSnapshot> & { capturedAt: number } => JSON.parse(readFileSync(join(root, `interval-${stage}.json`), 'utf8'))
  const before = read('before'), cold = read('cold'), changed = read('changed')
  assert.equal(before.intervalMinutes, 180)
  assert.equal(cold.intervalMinutes, 180)
  assert.equal(changed.intervalMinutes, 90)
  assert.deepEqual(cold.paused, { cn: false, global: false })
  assert.deepEqual(changed.paused, { cn: true, global: false })
  for (const realm of ['cn', 'global'] as const) {
    assert.equal(before[realm].cache, null)
    assert.ok(cold[realm].cache)
    assert.notEqual(cold[realm].file.sha256, before[realm].file.sha256)
  }
  assert.deepEqual(changed.cn, cold.cn, 'paused CN cache, filter hash/mtime and installation are unchanged')
  assert.notEqual(changed.global.file.sha256, cold.global.file.sha256)
  assert.notEqual(changed.global.cache?.sha256, cold.global.cache?.sha256)
  assert.deepEqual(files(), JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  put(join(root, 'live-filter-interval-verification.json'), JSON.stringify({ before, cold, changed }, null, 2))
  console.log('PASS interval persisted on cold open, changed live, and kept paused China cache, filter and installation unchanged')
} else if (mode === 'verify-provider') {
  const expected = [
    { name: 'Parity prices', gem: false }, { name: 'Parity prices copy', gem: false },
    { name: 'Other league prices', gem: true }, { name: 'China quote guard', gem: false },
  ]
  const results = expected.map(({ name, gem }) => {
    const installed = readFileSync(join(game, `${name}.filter`), 'utf8')
    const body = installed.slice(installed.indexOf('\n') + 1)
    assert.match(body, /Show\n    BaseType == "Orb of Alchemy"\n    SetFontSize 44/)
    assert.equal(body.includes('GemLevel = 14'), gem, name)
    assert.equal(body.includes('BaseType == "Orb of Transmutation"'), name === 'China quote guard', name)
    return { name, bytes: Buffer.byteLength(body), sha256: hash(body) }
  })
  assert.equal(results[0].sha256, results[1].sha256, 'same scope shares the normalized quote')
  assert.notEqual(results[0].sha256, results[2].sha256, 'another league uses its own gem quote')
  assert.notEqual(results[0].sha256, results[3].sha256, 'another realm uses its own currency quote')
  const cacheDir = join(root, 'SuperPoE2 NSH Preview', 'live-filter-quotes')
  const scopes = readdirSync(cacheDir).map(file => {
    const quote: CurrencyMarketSnapshot = JSON.parse(readFileSync(join(cacheDir, file), 'utf8'))
    assert.equal(file, `${quote.realm}.${hash(quote.leagueId!)}.v1.json`)
    return `${quote.realm}:${quote.leagueId}`
  }).sort()
  assert.deepEqual(scopes, ['cn:Fixture League', 'global:Fixture League', 'global:Other Fixture'])
  assert.deepEqual(files(), JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(readdirSync(game).sort(), ['Installed.filter', ...expected.map(({ name }) => `${name}.filter`)].sort())
  put(join(root, 'live-filter-provider-verification.json'), JSON.stringify({ scopes, results }, null, 2))
  console.log('PASS scoped provider results, exact same-scope body and untouched Electron files:', JSON.stringify({ scopes, results }))
} else if (mode.startsWith('refresh-')) {
  await changeQuote(mode.slice('refresh-'.length))
} else if (mode === 'verify-refresh') {
  const cache = quotePath('global')
  const original = JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')) as ReturnType<typeof files>
  const lastQuote = JSON.parse(readFileSync(join(root, 'last-quote.json'), 'utf8'))
  assert.deepEqual(files(), original.map(file => file.path === cache ? lastQuote : file))
  let managementHeader: Buffer | undefined
  const results = ['priced', 'first', 'second'].map(name => {
    const snapshot = readFileSync(join(root, `nsh-${name}.filter`))
    const headerEnd = snapshot.indexOf(0x0a) + 1
    const header = snapshot.subarray(0, headerEnd)
    assert.match(header.toString(), /^# SuperPoE2 NSH managed filter [0-9a-f]{32}\n$/)
    managementHeader ??= header
    assert.deepEqual(header, managementHeader)
    const expected = readFileSync(join(root, `electron-${name}.filter`))
    assert.deepEqual(snapshot.subarray(headerEnd), expected)
    return { name, bytes: expected.length, sha256: hash(expected) }
  })
  assert.deepEqual(readdirSync(game), ['Installed.filter'])
  put(join(root, 'live-filter-refresh-verification.json'), JSON.stringify(results, null, 2))
  console.log('PASS refreshed bodies match Electron exactly, ownership survives refresh, source files unchanged:', JSON.stringify(results))
} else if (mode === 'verify-install') {
  const snapshot = readFileSync(join(root, 'nsh-installed.filter'))
  const headerEnd = snapshot.indexOf(0x0a) + 1
  assert.match(snapshot.subarray(0, headerEnd).toString(), /^# SuperPoE2 NSH managed filter [0-9a-f]{32}\n$/)
  assert.deepEqual(snapshot.subarray(headerEnd), readFileSync(join(root, 'electron-priced.filter')))
  assert.deepEqual(files(), JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(readdirSync(game), ['Installed.filter'])
  assert.deepEqual(readdirSync(dirname(collision)), ['Parity prices.filter'])
  assert.deepEqual(readdirSync(dirname(other)), ['Parity prices.filter'])
  console.log(`PASS managed filter contains the exact ${snapshot.length - headerEnd}-byte preview (SHA-256 ${hash(snapshot.subarray(headerEnd))}); other files and directories unchanged`)
} else if (mode === 'verify' || mode === 'verify-draft') {
  const comparisons = mode === 'verify-draft' ? [['priced', 'priced'], ['edited', 'edited'], ['discarded', 'priced']]
    : [['priced', 'priced'], ['legacy', 'legacy']]
  const results = comparisons.map(([name, reference]) => {
    const expected = readFileSync(join(root, `electron-${reference}.filter`))
    assert.deepEqual(readFileSync(join(root, `nsh-${name}.filter`)), expected, `${name}: NSH and Electron filter bytes`)
    return { plan: name, bytes: expected.length, sha256: hash(expected) }
  })
  assert.deepEqual(files(), JSON.parse(readFileSync(join(root, 'source-fingerprints.json'), 'utf8')))
  assert.deepEqual(readdirSync(game), ['Installed.filter'])
  console.log('PASS NSH vs Electron byte-for-byte; original profiles, quotes, base and installed filter unchanged:', JSON.stringify(results))
} else {
  throw new Error('Pass a filter fixture prepare or verify mode and an isolated directory')
}
