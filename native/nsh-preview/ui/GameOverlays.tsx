import { Button, Slider } from 'nsh/base'
import { cleanup, computed, effect, host, Image, Scroll, signal, Text, View } from 'nsh'
import { currentWindow, GlobalShortcut, Window } from 'nsh/desktop'
import assets from '@shell-assets'
import { defaultGameRadarIconLayers, gameRadarIconLayers } from '@/types/gameRadarIcons'
import { defaultGameRadarMarkerScale, defaultGameRadarOutlineOpacity, gameRadarOutlineOpacity, gameRadarMarkerScale, type GameRadarLogEntry, type GameRadarTarget } from '@/types/gameRadar'
import { defaultGameOverlayClickActions, defaultGameOverlayToolbarVisibility, toolbarOrder, toolbarWidth, type GameOverlayFeatureId } from '@/types/gameOverlays'
import type { MacroState } from '@/types/macro'
import { calculatorId, openCalculator, type CalculatorContext } from './EquipmentCalculator'
import { Icon, panel } from './WorkbenchShell'
import { Action, Caption, row } from './controls'
import type { DesktopMessageKey, Translate } from '@/i18n/desktop'
import { bindToolbarLabels } from './toolbarLabels'
import type { TimerMode } from './TimerWindow'

const defaults = {
  enabled: false, radar: false, calculatorOpacity: 100, referenceOpacity: 100, multiRoute: true, showOutline: true, markerScale: defaultGameRadarMarkerScale,
  iconLayers: defaultGameRadarIconLayers, outlineOpacity: defaultGameRadarOutlineOpacity,
  routeMode: 'walk', routeTarget: '', radarAction: defaultGameOverlayClickActions['map-radar'],
  timerAction: defaultGameOverlayClickActions['map-timer'], calculatorAction: defaultGameOverlayClickActions['equipment-calculator'],
  macrosAction: defaultGameOverlayClickActions.macros, toolbarVisibility: defaultGameOverlayToolbarVisibility,
}
const id = 'game-overlays'
const shortcut = 'Ctrl+Shift+F9'

function ToolbarPreviewButton(props: { label: string; image: string; left: number; selected?: boolean; onPress: () => void }) {
  return <Button accessibilityLabel={props.label} tooltip={props.label} selected={props.selected} onPress={props.onPress}
    style={{ position: 'absolute', left: props.left, top: 11, width: 28, height: 28, padding: 0,
      alignItems: 'center', justifyContent: 'center', borderRadius: 5, backgroundColor: '#00000000' }}
    hoverStyle={{ backgroundColor: '#503f2494' }} focusVisibleStyle={{ outlineWidth: 1, outlineColor: '#f1f1f1' }}>
    <Image src={props.image} style={{ width: 28, height: 28, objectFit: 'contain', pointerEvents: 'none' }} />
  </Button>
}

interface OverlayTools {
  priceKey: () => string
  priceEnabled: () => boolean
  priceSettings: () => void
  timerSettings: () => void
  referenceCenter: () => void
  showMacros: () => void
}

export function createOverlays(t: Translate, showTimer: (mode: TimerMode) => void, mode: () => TimerMode, showMarketplace: () => void, showReference: () => void,
  showMain: () => void, calculator: CalculatorContext, tools: OverlayTools) {
  const settings = signal(defaults)
  const showCalculator = () => openCalculator(t, calculator, () => settings().calculatorOpacity,
    calculatorOpacity => void change({ calculatorOpacity }))
  cleanup(() => Window.get(calculatorId)?.close())
  const busy = signal(true)
  const error = signal('')
  const saveFailed = signal(false)
  const errorMessage = () => error() || (saveFailed() ? t('overlay.appliedForThisSessionOnlyCouldNotSavePreferences') : '')
  const phase = signal('off')
  const macrosEnabled = signal(false)
  const accessFailure = signal('')
  const accessHints: Partial<Record<string, () => string>> = {
    'game-elevated': () => t('overlay.theGameIsRunningAsAdministratorButNshIsNotIn'),
    'process-denied': () => t('overlay.windowsDeniedAccessTryRestartAsAdministrator'),
    'process-blocked': () => t('overlay.windowsDeniedAccessEvenThoughNshIsRunningAs'),
    'process-access': () => t('overlay.couldNotOpenTheGameProcessCheckThatTheGameIs'),
    'game-path': () => t('overlay.couldNotDetermineTheGameExecutablePath'),
    'game-module': () => t('overlay.couldNotLocateTheMainGameModuleWaitForThe'),
    'game-file': () => t('overlay.couldNotReadTheGameExecutableCheckTheGame'),
  }
  const accessHint = () => accessHints[accessFailure()]?.() ?? ''
  const targets = signal<GameRadarTarget[]>([])
  const logs = signal<GameRadarLogEntry[]>([])
  cleanup(host.on('radarLog', value => logs.set([...(value as GameRadarLogEntry[]).reverse(), ...logs()].slice(0, 200))))
  const registered = signal(false)
  let closed = false
  let restoreTimer = false
  let macroRevision = 0
  function updateMacros(state: MacroState) {
    const enabled = state.globalEnabled
    if (closed || enabled === macrosEnabled()) return
    macrosEnabled.set(enabled)
    void host.call('overlays.macrosEnabled', enabled).catch(reason => error.set(String(reason)))
  }
  cleanup(host.on('macroState', value => {
    macroRevision++
    updateMacros(value as MacroState)
  }))
  async function toggleMacros() {
    const revision = macroRevision
    try {
      const state = await host.call<MacroState & { error?: string }>('macros.command', { action: 'toggleGlobalEnabled' })
      if (revision === macroRevision) updateMacros(state)
      if (state.error) error.set(state.error)
    } catch (reason) { error.set(String(reason)) }
  }
  cleanup(() => { closed = true; if (registered()) GlobalShortcut.unregister(shortcut) })
  bindToolbarLabels(t, reason => error.set(String(reason)))
  void host.call<Partial<typeof defaults>>('overlays.read').then(values => {
    if (!closed) settings.set({ ...defaults, ...values })
  }).catch(reason => error.set(String(reason))).finally(() => busy.set(false))
  async function change(patch: Partial<typeof defaults>) {
    if (busy() || closed) return
    const next = { ...settings(), ...patch }
    busy.set(true)
    error.set('')
    saveFailed.set(false)
    try {
      const saved = await host.call<boolean>('overlays.change', next)
      if (closed) return
      const wasEnabled = settings().enabled
      if (next.radar && !settings().radar) logs.set([])
      settings.set(next)
      saveFailed.set(!saved)
      if (wasEnabled && !next.enabled) {
        Window.get('reference-overlay')?.close()
        Window.get(calculatorId)?.close()
        const timer = Window.get('system-clock')
        restoreTimer = !!timer
        timer?.close()
      } else if (!wasEnabled && next.enabled && restoreTimer) {
        restoreTimer = false
        if (!Window.get('system-clock')) showTimer(mode())
      }
      if (next.enabled && !registered()) {
        const ok = await GlobalShortcut.register(shortcut, () => {
          if (closed || !settings().enabled) return
          const panel = Window.get(id)
          if (panel) panel.close()
          else open()
        })
        if (ok && (closed || !settings().enabled)) GlobalShortcut.unregister(shortcut)
        else registered.set(ok)
      } else if (!next.enabled && registered()) {
        GlobalShortcut.unregister(shortcut)
        registered.set(false)
      }
    } catch (reason) { error.set(String(reason)) }
    finally { busy.set(false) }
  }
  function toggleTimer() {
    const timer = Window.get('system-clock')
    if (timer) timer.close()
    else showTimer(mode())
  }
  function click(kind: string) {
    const s = settings()
    if (!s.enabled || closed) return
    if (kind === 'radar' && s.radarAction === 'toggle') void change({ radar: !s.radar })
    else if (kind === 'timer') {
      if (s.timerAction === 'toggle') toggleTimer()
      else tools.timerSettings()
    }
    else if (kind === 'main') showMain()
    else if (kind === 'macros') {
      if (s.macrosAction === 'toggle') void toggleMacros()
      else tools.showMacros()
    }
    else if (kind === 'calculator') {
      const window = Window.get(calculatorId)
      if (s.calculatorAction === 'settings') open()
      else if (window) window.close()
      else showCalculator()
    }
    else if (kind === 'market') showMarketplace()
    else if (kind === 'reference') showReference()
    else open()
  }
  cleanup(host.on('overlayClick', value => click(String(value))))
  cleanup(host.on('overlayStatus', value => {
    const data = value as { phase: string; targets: GameRadarTarget[] | null }
    const hint = accessHints[data.phase]
    phase.set(hint ? 'process-access' : data.phase)
    // Opening the panel moves focus away from the game; keep the last failure visible.
    if (data.phase !== 'waiting-focus' && data.phase !== 'connecting') accessFailure.set(hint ? data.phase : '')
    targets.set(data.targets ?? [])
    if (data.phase === 'overlay') {
      settings.set({ ...settings(), enabled: false, radar: false })
      if (registered()) GlobalShortcut.unregister(shortcut)
      registered.set(false)
    }
  }))
  function open() {
    const existing = Window.get(id)
    if (existing) { existing.show(); existing.focus(); return }
    Window.open(() => {
      const win = currentWindow()
      effect(() => win.set({ title: t('overlay.gameOverlays') }))
      return page()
    }, {
      id, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true,
      title: t('overlay.gameOverlays'),
      defaultSize: { width: 560, height: 580 }, minSize: { width: 420, height: 340 }, restoreBounds: true,
    })
  }
  function page() {
    return <OverlayPanel t={t} tools={tools} macrosEnabled={macrosEnabled} logs={logs} settings={settings} busy={busy} error={errorMessage} phase={phase} accessHint={accessHint} targets={targets}
      change={change} registered={registered} showTimer={showTimer} toggleTimer={toggleTimer} showMarketplace={showMarketplace} showReference={showReference} showCalculator={showCalculator} />
  }
  return Object.assign(open, {
    page, busy, enabled: () => settings().enabled,
    referenceOpacity: () => settings().referenceOpacity,
    saveReferenceOpacity: (referenceOpacity: number) => void change({ referenceOpacity }),
    async toggle(report: (message: string) => void) {
      if (busy() || closed) return
      await change({ enabled: !settings().enabled })
      if (!closed && errorMessage()) report(errorMessage())
    },
  })
}

const phaseLabels: Partial<Record<string, DesktopMessageKey>> = {
  off: 'common.off', 'waiting-game': 'overlay.waitingForGame', 'waiting-focus': 'overlay.waitingForFocus',
  connecting: 'overlay.connectingProgress', connected: 'common.connected', 'process-access': 'overlay.connectionFailed',
  'game-version': 'overlay.unsupportedClient', 'game-read': 'overlay.readFailed', overlay: 'overlay.overlayFailed',
}
const layerLabels = { entities: 'overlay.entities', mechanics: 'overlay.mechanics', boss: 'overlay.bossArenas' } as const

function OverlayPanel(props: {
  tools: OverlayTools
  macrosEnabled: () => boolean
  t: Translate; settings: () => typeof defaults; busy: () => boolean; error: () => string; phase: () => string; accessHint: () => string
  logs: () => GameRadarLogEntry[]; targets: () => GameRadarTarget[]; change: (patch: Partial<typeof defaults>) => Promise<void>; registered: () => boolean
  showTimer: (mode: TimerMode) => void; toggleTimer: () => void; showMarketplace: () => void; showReference: () => void; showCalculator: () => void
}) {
  const { t, settings: s, busy, change } = props
  const phaseLabel = () => {
    const phase = props.phase()
    if (phase !== 'overlay' && (!s().enabled || !s().radar)) return t('common.off')
    const key = phaseLabels[phase]
    return key ? t(key) : phase
  }
  const { min, max, step } = gameRadarMarkerScale
  const action = (key: 'radarAction' | 'timerAction' | 'calculatorAction' | 'macrosAction') => <Action disabled={busy()} label={s()[key] === 'settings'
    ? t('overlay.clickSettings') : t('overlay.clickToggle')}
    onPress={() => void change({ [key]: s()[key] === 'settings' ? 'toggle' : 'settings' })} />
  const showLog = signal(false)
  const preview = signal(false)
  const previewRadar = signal(true)
  const previewTimer = signal(true)
  const previewMacros = signal<boolean | null>(null)
  const previewCalculator = signal(true)
  const visible = (id: GameOverlayFeatureId) => s().toolbarVisibility[id]
  const visibleEntries = computed(() => toolbarOrder.filter(visible))
  const previewWidth = () => toolbarWidth(visibleEntries().length)
  const previewLeft = (id: GameOverlayFeatureId) => 42 + 29 * visibleEntries().indexOf(id)
  const columns = signal(1)
  const radarSettings = signal(false)
  const heading = (icon: string, title: string, id?: GameOverlayFeatureId) => <View style={row}><Icon name={icon} size={18} />
    <Text style={{ color: '#f1f1f1', fontSize: 16, fontWeight: 600 }}>{title}</Text>
    {id && <Action selected={visible(id)} disabled={busy()} accessibilityLabel={t('overlay.showInToolbarLabel') + title}
      label={visible(id) ? t('overlay.shownInToolbar') : t('overlay.hiddenFromToolbar')}
      onPress={() => void change({ toolbarVisibility: { ...s().toolbarVisibility, [id]: !visible(id) } })} />}
  </View>
  const toolCard = () => ({ ...panel, flexGrow: 1, flexBasis: (['100%', '48%', '32%'] as const)[columns() - 1],
    minWidth: 0, minHeight: columns() === 1 ? 0 : 215, gap: 12, padding: 16 })
  function previewClick(kind: 'radar' | 'timer' | 'macros' | 'calculator') {
    if (s()[`${kind}Action` as const] === 'toggle') {
      if (kind === 'radar') previewRadar.set(!previewRadar())
      else if (kind === 'timer') previewTimer.set(!previewTimer())
      else if (kind === 'macros') previewMacros.set(!(previewMacros() ?? props.macrosEnabled()))
      else previewCalculator.set(!previewCalculator())
    } else {
      preview.set(false)
      if (kind === 'timer') props.tools.timerSettings()
      if (kind === 'macros') props.tools.showMacros()
    }
  }
  const selected = (target: GameRadarTarget) => s().routeTarget === target.id
  return <Scroll style={{ flex: 1 }} contentStyle={{ padding: 14, gap: 12 }}
    onLayout={({ bounds }) => columns.set(bounds.size.width >= 1070 ? 3 : bounds.size.width >= 740 ? 2 : 1)}>
    <View style={{ ...panel, gap: 10, padding: 14 }}>
      {heading('Layers', t('overlay.overlayToolbar'))}
      <Caption value={t('overlay.visibleOnlyOverForegroundPoE2ClickTheLogoTo')} />
      <Caption value={t('overlay.altPlusEOpensTheRadialMenuInGameEscOrABlank')} />
      <Caption color="#d6ac79" value={t('overlay.someOverlaysReadTheGameProcessEnableWithCare')} />
      <View style={row}>
        <Action label={s().enabled ? t('overlay.disableOverlays') : t('overlay.enableOverlays')}
          selected={s().enabled} disabled={busy()} onPress={() => void change({ enabled: !s().enabled })} />
        <Action label={t('common.preview')} selected={preview()} onPress={() => { previewMacros.set(null); preview.set(!preview()) }} />
        <Caption value={shortcut + (s().enabled && !props.registered() ? t('overlay.unavailableSuffix') : '')} />
      </View>
    </View>
    <If when={preview()}><View style={{ ...panel, minHeight: 200, padding: 14, gap: 12 }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <Caption value={t('overlay.overlayTestExampleMap')} />
        <Action label={t('overlay.endTest')} onPress={() => preview.set(false)} />
      </View>
      <View role="group" accessibilityLabel={t('overlay.overlayToolbarPreview')}
        style={{ position: 'relative', width: previewWidth(), height: 50 }}>
        <Image src={assets[`toolbarBase${visibleEntries().length}`]} style={{ width: previewWidth(), height: 50, objectFit: 'contain', pointerEvents: 'none' }} />
        <If when={visible('map-radar')}><ToolbarPreviewButton left={previewLeft('map-radar')} label={t('overlay.radar')} selected={previewRadar()}
          image={previewRadar() ? assets.toolbarRadarActive : assets.toolbarRadarOff} onPress={() => previewClick('radar')} /></If>
        <If when={visible('map-timer')}><ToolbarPreviewButton left={previewLeft('map-timer')} label={t('overlay.timerPreview')} selected={previewTimer()}
          image={previewTimer() ? assets.toolbarTimerActive : assets.toolbarTimerOff} onPress={() => previewClick('timer')} /></If>
        <If when={visible('market-enhancement')}><ToolbarPreviewButton left={previewLeft('market-enhancement')} label={t('overlay.marketplace')}
          image={assets.toolbarMarket} onPress={props.showMarketplace} /></If>
        <If when={visible('reference-browser')}><ToolbarPreviewButton left={previewLeft('reference-browser')} label={t('overlay.referenceOverlay')}
          image={assets.toolbarReference} onPress={props.showReference} /></If>
        <If when={visible('macros')}><ToolbarPreviewButton left={previewLeft('macros')} label={t('overlay.keySpritesPreview')}
          selected={previewMacros() ?? props.macrosEnabled()} image={(previewMacros() ?? props.macrosEnabled()) ? assets.toolbarMacrosActive : assets.toolbarMacrosOff}
          onPress={() => previewClick('macros')} /></If>
        <If when={visible('equipment-calculator')}><ToolbarPreviewButton left={previewLeft('equipment-calculator')} label={t('common.equipmentCalculator')}
          image={previewCalculator() ? assets.toolbarCalculatorActive : assets.toolbarCalculatorOff} onPress={() => previewClick('calculator')} /></If>
        <ToolbarPreviewButton left={previewWidth() - 48} label={t('overlay.overlaySettings')}
          image={assets.toolbarSettings} onPress={() => preview.set(false)} />
      </View>
      <View style={{ ...row, flex: 1, justifyContent: 'space-around' }}>
        <If when={previewRadar()}><View style={{ padding: 12, minWidth: 180, minHeight: 90, alignItems: 'center', justifyContent: 'center',
          borderWidth: s().showOutline ? 1 : 0, borderColor: '#8ba28d', gap: 5 }}>
          <Text style={{ color: '#f1c77a', fontSize: 16 * s().markerScale / 100 }}>{'◆ ' + t('overlay.exampleExit')}</Text>
          <If when={s().routeMode === 'walk'}><Caption value={s().multiRoute ? '╱  ·  ·  ◆  ·  ·  ╲' : '◆  ·  ·  ·  ╱'} color="#a7edac" /></If>
          <Text style={{ color: '#9bb8cd', fontSize: 14 * s().markerScale / 100 }}>{'◇ ' + t('overlay.checkpoint')}</Text>
        </View></If>
        <If when={previewTimer()}><View style={{ width: 115, height: 80, borderWidth: 2, borderColor: '#a48951', borderRadius: 40,
          alignItems: 'center', justifyContent: 'center', backgroundColor: '#17160f' }}>
          <Text style={{ color: '#a48951', fontSize: 11 }}>{t('overlay.mapTiming')}</Text>
          <Text style={{ color: '#f4d999', fontSize: 20, fontWeight: '700' }}>00:03:42</Text>
        </View></If>
      </View>
    </View></If>
    <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{t('overlay.overlayCompanionTools')}</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 12 }}>
      <View style={toolCard()}>
        {heading('Layers', t('overlay.mapRadar'), 'map-radar')}
        <View style={row}>
          <Action label={t('overlay.mapRadar')} disabled={!s().enabled || busy()} selected={s().enabled && s().radar} onPress={() => void change({ radar: !s().radar })} />
          <Caption value={phaseLabel()} />
          {action('radarAction')}
        </View>
        <If when={!!props.accessHint()}><Caption color="#ffb992" value={props.accessHint()} /></If>
        <Caption value={t('overlay.readsTheGameClientOnlyWhenRadarIsOnMarkers')} />
        <View style={row}>
          <Action label={t('overlay.radarSettings')} selected={radarSettings()} onPress={() => radarSettings.set(!radarSettings())} />
          <Action label={t('overlay.radarLog')} selected={showLog()} onPress={() => showLog.set(!showLog())} />
        </View>
        <If when={radarSettings()}>
          <View style={row}>
            <Action label={t('overlay.outline')} selected={s().showOutline} disabled={busy()} onPress={() => void change({ showOutline: !s().showOutline })} />
            <Action label={t('overlay.walkRoute')} selected={s().routeMode === 'walk'} disabled={busy()} onPress={() => void change({ routeMode: s().routeMode === 'walk' ? 'off' : 'walk' })} />
            <Action label={t('overlay.multipleRoutes')} selected={s().multiRoute} disabled={busy() || s().routeMode === 'off'} onPress={() => void change({ multiRoute: !s().multiRoute })} />
          </View>
          <View style={row}>
            {gameRadarIconLayers.map(layer => <Action label={t(layerLabels[layer])} selected={s().iconLayers[layer]} disabled={busy()}
              onPress={() => void change({ iconLayers: { ...s().iconLayers, [layer]: !s().iconLayers[layer] } })} />)}
          </View>
          <If when={s().showOutline}><View style={row}>
            <Caption value={t('overlay.outlineOpacity') + ` ${s().outlineOpacity}%`} />
            <Slider accessibilityLabel={t('overlay.outlineOpacity')} value={s().outlineOpacity}
              min={gameRadarOutlineOpacity.min} max={gameRadarOutlineOpacity.max} step={gameRadarOutlineOpacity.step}
              disabled={busy()} onChangeEnd={({ value }) => void change({ outlineOpacity: value })}
              style={{ width: 150 }} trackStyle={{ height: 26, justifyContent: 'center' }}
              indicatorStyle={{ height: 6, backgroundColor: '#333333', borderRadius: 3 }}
              rangeStyle={{ backgroundColor: '#bababa', borderRadius: 3 }}
              thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#f1f1f1' }} />
            <Action label={`${defaultGameRadarOutlineOpacity}%`} disabled={busy()} onPress={() => void change({ outlineOpacity: defaultGameRadarOutlineOpacity })} />
          </View></If>
          <View style={row}>
            <Caption value={t('overlay.markerSize') + ` ${s().markerScale}%`} />
            <Slider accessibilityLabel={t('overlay.markerSize')} value={s().markerScale}
              min={min} max={max} step={step} disabled={busy()} onChangeEnd={({ value }) => void change({ markerScale: value })}
              style={{ width: 150 }} trackStyle={{ height: 26, justifyContent: 'center' }}
              indicatorStyle={{ height: 6, backgroundColor: '#333333', borderRadius: 3 }}
              rangeStyle={{ backgroundColor: '#bababa', borderRadius: 3 }}
              thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#f1f1f1' }} />
            <Action label="−" disabled={busy() || s().markerScale <= min} onPress={() => void change({ markerScale: s().markerScale - step })} />
            <Action label="+" disabled={busy() || s().markerScale >= max} onPress={() => void change({ markerScale: s().markerScale + step })} />
            <Action label="100%" disabled={busy()} onPress={() => void change({ markerScale: 100 })} />
          </View>
        </If>
        <If when={showLog()}><Scroll style={{ height: 140 }} contentStyle={{ gap: 4 }}>
          <If when={!props.logs().length}><Caption value={t('overlay.noEventsYet')} /></If>
          {props.logs().map(entry => <Caption value={`${entry.time.slice(11, 19)} UTC · ${entry.level} · ${entry.event} ${entry.data ? JSON.stringify(entry.data) : ''}`} />)}
        </Scroll></If>
        <If when={s().routeMode === 'walk' && (radarSettings() || props.targets().length)}><View style={row}>
          <Action label={t('overlay.autoTarget')} selected={!props.targets().some(selected)} disabled={busy()} onPress={() => void change({ routeTarget: '' })} />
          {props.targets().map(target => <Action label={target.label + (target.estimated ? ' ≈' : '')} selected={selected(target)} disabled={busy()} onPress={() => void change({ routeTarget: target.id })} />)}
        </View></If>
      </View>
      <View style={toolCard()}>
        {heading('Timer', t('overlay.mapTimer'), 'map-timer')}
        <Caption value={t('overlay.showTheTimerOrOpenATimerMode')} />
        <View style={row}>
          <Action label={t('overlay.showHideTimer')} disabled={!s().enabled} onPress={props.toggleTimer} />
          {action('timerAction')}
          <Action label={t('common.timerSettings')} onPress={props.tools.timerSettings} />
        </View>
        <View style={row}>
          <Action label={t('overlay.map')} onPress={() => props.showTimer('map')} />
          <Action label={t('overlay.campaign')} onPress={() => props.showTimer('campaign')} />
          <Action label={t('overlay.clock')} onPress={() => props.showTimer('clock')} />
        </View>
      </View>
      <View style={toolCard()}>
        {heading('Search', t('common.priceChecker'))}
        <Caption value={t('overlay.useTheGlobalShortcutWhileHoveringOverAnItemInGame')} />
        <Caption value={(props.tools.priceEnabled() ? t('overlay.enabledShortcut')
          : t('overlay.shortcutUnavailable')) + ' · ' + props.tools.priceKey()} />
        <View style={row}><Action label={t('overlay.managePriceSettings')} onPress={props.tools.priceSettings} /></View>
      </View>
      <View style={toolCard()}>
        {heading('Calculator', t('common.equipmentCalculator'), 'equipment-calculator')}
        <Caption value={t('overlay.listenForItemsCopiedWithCtrlPlusCAndCompare')} />
        <View style={row}><Action label={t('overlay.openCalculator')} disabled={busy()} onPress={props.showCalculator} />
          {action('calculatorAction')}
        </View>
      </View>
      <View style={toolCard()}>
        {heading('Keyboard', t('common.keySprites'), 'macros')}
        <Caption value={t('overlay.recordKeyboardOrControllerActionsAnd')} />
        <Caption value={props.macrosEnabled() ? t('common.keySpritesEnabled') : t('common.keySpritesDisabled')} />
        <View style={row}>
          <Action label={t('overlay.openKeySprites')} onPress={props.tools.showMacros} />
          {action('macrosAction')}
        </View>
      </View>
      <View style={toolCard()}>
        {heading('Store', t('common.marketplaceEnhancements'), 'market-enhancement')}
        <Caption value={t('overlay.searchListingsInspectGearAndManageLiveSearches')} />
        <View style={row}><Action label={t('overlay.openMarketplace')} onPress={props.showMarketplace} /></View>
      </View>
      <View style={toolCard()}>
        {heading('BookOpen', t('common.reference'), 'reference-browser')}
        <Caption value={t('overlay.browseSavedSitesFromAPinnedOverlayOrTheFull')} />
        <View style={row}>
          <Action label={t('overlay.openReferenceOverlay')} onPress={props.showReference} />
          <Action label={t('common.referenceCenter')} onPress={props.tools.referenceCenter} />
        </View>
      </View>
    </View>
    <If when={props.error()}><Caption color="#ffb992" value={props.error()} /></If>
  </Scroll>
}
