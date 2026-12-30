import { cleanup, computed, effect, host, List, Scroll, signal, Text, View, type PressEvent, type ViewRef } from 'nsh'
import { currentWindow, Menu, Window } from 'nsh/desktop'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { formatMapFaceElapsed, isMapFaceSize, mapFaceDefaultSize, mapFaceDiameter, resizeMapFace, timerPanelDefaultSize, type TimerFaceSize } from './timerMapFace'

declare const __SUPERPOE_NSH_WINDOWS__: boolean
declare const __SUPERPOE_NSH_MARKET__: boolean

function SystemClock(props: { t: Translate; text: string }) {
  return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 12, backgroundColor: '#11130f' }}>
    <View style={{ width: '100%', alignItems: 'center', gap: 8, padding: 18, borderWidth: 1, borderColor: '#5a4c35', backgroundColor: '#1a1913' }}>
      <Text style={{ color: '#b6a88b', fontSize: 13 }}>
        {props.t('timer.localSystemTime')}
      </Text>
      <Text style={{ color: '#ebd39a', fontSize: 37, fontWeight: '700' }}>{props.text}</Text>
    </View>
  </View>
}

export type TimerMode = 'clock' | 'map' | 'campaign'
type TimerSkin = 'obsidian' | 'ember' | 'frost' | 'strip'
type TimerAppearance = { skin: TimerSkin; opacity: number }

const timerSkins: Record<TimerSkin, { background: string; edge: string; text: string }> = {
  obsidian: { background: '#17160f', edge: '#a48951', text: '#f4d999' },
  ember: { background: '#211410', edge: '#a95f3e', text: '#ffc69b' },
  frost: { background: '#101b22', edge: '#84a6b8', text: '#d8f0ff' },
  strip: { background: '#17160f', edge: '#a48951', text: '#f4d999' },
}

interface MapSnapshot {
  source: 'ready' | 'unconfigured' | 'unavailable'
  phase: 'idle' | 'running' | 'finished' | 'paused'
  area: string | null
  seconds: number
}

function formatElapsed(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':')
}

export function campaignChapters(t: Translate) {
  return [
    () => t('timer.act1'),
    () => t('timer.act2'),
    () => t('timer.act3'),
    () => t('timer.act4'),
    () => t('timer.act5'),
    () => t('timer.act6'),
  ]
}

function MapTimer(props: { t: Translate; state: () => MapSnapshot | null }) {
  const { t, state } = props
  function status() {
    switch (state()?.source) {
      case 'unconfigured': return t('timer.chooseClientTxtForAutomaticTiming')
      case 'ready': return t('timer.watchingClientTxt')
      default: return t('timer.clientTxtIsTemporarilyUnavailable')
    }
  }

  function phase() {
    switch (state()?.phase) {
      case 'paused': return t('timer.mapTimerPaused')
      case 'running': return state()?.area ? t('timer.inMap')
        : t('timer.manualTimerRunning')
      case 'finished': return t('timer.mapVisitFinished')
      default: return t('timer.waitingForMapEntry')
    }
  }

  return <View style={{ alignItems: 'center', gap: 7 }}>
    <View style={{ width: '100%', alignItems: 'center', gap: 3, padding: 9, borderWidth: 1, borderColor: '#5a4c35', backgroundColor: '#1a1913' }}>
      <Caption value={phase()} color="#c5ae7d" />
      <Text style={{ color: '#ebd39a', fontSize: 32, fontWeight: '700' }}>{formatElapsed(state()?.seconds ?? 0)}</Text>
      <If when={state()?.area}><Caption value={state()?.area ?? ''} /></If>
    </View>
    <Caption value={status()} />
  </View>
}

export function ChooseClientLog(props: { t: Translate; locked?: boolean }) {
  const { t } = props
  const choosing = signal(false)
  const error = signal('')
  async function chooseLog() {
    if (choosing() || props.locked) return
    choosing.set(true)
    error.set('')
    try {
      await host.call('mapTimer.pick', null, { timeout: 0 })
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      choosing.set(false)
    }
  }

  return <View style={{ alignItems: 'center' }}>
    <Action label={t('timer.chooseClientTxtProgress')}
      disabled={choosing() || !!props.locked} onPress={() => void chooseLog()} />
    <If when={error()}><Caption value={error()} /></If>
  </View>
}

interface CampaignSnapshot {
  phase: 'idle' | 'running' | 'paused' | 'finished' | 'unavailable'
  chapter: number
  seconds: number
  segments: Array<number | null>
  error: string | null
}

type TimerAction = 'start' | 'pause' | 'resume' | 'complete' | 'reset'

function CampaignTimer(props: {
  t: Translate; openHistory: () => void; snapshot: () => CampaignSnapshot | null
  busy: () => boolean; error: () => string; act: (action: TimerAction) => void
}) {
  const { t, snapshot, busy, error, act } = props
  const chapters = campaignChapters(t)
  const phase = () => snapshot()?.phase
  const activeRun = () => phase() === 'running' || phase() === 'paused'
  const phaseLabel = () => {
    switch (phase()) {
      case 'running': return t('timer.campaignRunning')
      case 'paused': return t('timer.campaignPaused')
      case 'finished': return t('timer.campaignCompleted')
      default: return t('timer.campaignReady')
    }
  }
  const chapter = () => {
    const label = chapters[(snapshot()?.chapter ?? 0) - 1]?.()
      ?? t('timer.unknownChapter')
    return t('timer.currentChapter') + ': ' + label
  }
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: '#11130f' }}>
    <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: 10, gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3, padding: 8, borderLeftWidth: 2, borderLeftColor: '#b89a5f', backgroundColor: '#1d1c15' }}>
          <Text style={{ color: '#aa9e86', fontSize: 11 }}>{t('timer.totalTime')}</Text>
          <Text style={{ color: '#ebd39a', fontSize: 22, fontWeight: '700' }}>{formatElapsed(snapshot()?.seconds ?? 0)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3, padding: 8, borderLeftWidth: 2, borderLeftColor: '#66583f', backgroundColor: '#1d1c15' }}>
          <Text style={{ color: '#aa9e86', fontSize: 11 }}>{phaseLabel()}</Text>
          <Text style={{ color: '#ded2bb', fontSize: 13 }}>{chapter()}</Text>
        </View>
      </View>
      <Text style={{ color: '#c8b58d', fontSize: 13, fontWeight: 600 }}>{t('timer.campaignSegments')}</Text>
      <View style={{ gap: 4 }}>
        {chapters.map((name, index) => <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
          minHeight: 26, paddingHorizontal: 9, borderWidth: 1,
          borderColor: snapshot()?.chapter === index + 1 ? '#806c45' : '#2c2c23',
          backgroundColor: snapshot()?.chapter === index + 1 ? '#2b261b' : '#191a15' }}>
          <Text style={{ color: snapshot()?.chapter === index + 1 ? '#e0c482' : '#c8bda7', fontSize: 13 }}>{name()}</Text>
          <Text style={{ color: snapshot()?.chapter === index + 1 ? '#e0c482' : '#a69b84', fontSize: 13 }}>
            {snapshot()?.segments[index] == null ? '—' : formatElapsed(snapshot()!.segments[index]!)}
          </Text>
        </View>)}
      </View>
      <View style={row}>
        <ChooseClientLog t={t} />
        <Action label={t('timer.campaignHistory')} disabled={busy()} onPress={props.openHistory} />
      </View>
      <If when={error() || snapshot()?.error}><Caption value={error() || snapshot()?.error || ''} color="#ffb992" /></If>
    </Scroll>
    <View style={{ ...row, padding: 8, borderTopWidth: 1, borderColor: '#514936', backgroundColor: '#181914' }}>
      <If when={!activeRun()}>
        <Action label={t('timer.startCampaign')} disabled={!phase() || phase() === 'unavailable' || busy()} onPress={() => void act('start')} />
      </If>
      <If when={phase() === 'running'}>
        <Action label={t('timer.pauseCampaign')} disabled={busy()} onPress={() => void act('pause')} />
      </If>
      <If when={phase() === 'paused'}>
        <Action label={t('timer.resumeCampaign')} disabled={busy()} onPress={() => void act('resume')} />
      </If>
      <If when={activeRun()}>
        <Action label={t('timer.completeCampaign')} disabled={busy()} onPress={() => void act('complete')} />
        <Action label={t('timer.resetCampaign')} disabled={busy()} onPress={() => void act('reset')} />
      </If>
    </View>
  </View>
}

interface HistoryRun {
  id: number
  status: 'completed' | 'paused' | 'running'
  totalElapsedMs: number
  legacyInterludeMs?: number | null
  segments: Array<number | null>
}

function preciseElapsed(ms: number | null | undefined) {
  if (ms == null) return '—'
  return `${formatElapsed(Math.floor(ms / 1000))}.${String(ms % 1000).padStart(3, '0')}`
}

function splitComparison(elapsed: number | null | undefined, baseline: number | null | undefined) {
  const delta = elapsed == null || baseline == null ? null : elapsed - baseline
  const difference = delta == null ? '—' : (delta > 0 ? '+' : delta < 0 ? '−' : '') + preciseElapsed(Math.abs(delta))
  return `${preciseElapsed(elapsed)} / ${preciseElapsed(baseline)} / ${difference}`
}

type HistorySource = 'native' | 'imported'
const HISTORY_PAGE_SIZE = 20

function CampaignHistory(props: { t: Translate; back: () => void }) {
  const { t } = props
  const source = signal<HistorySource>('native')
  const runs = signal<HistoryRun[]>([])
  const page = signal(0)
  const pageCount = computed(() => Math.ceil(runs().length / HISTORY_PAGE_SIZE))
  const pageRuns = computed(() => {
    const start = page() * HISTORY_PAGE_SIZE
    return runs().slice(start, start + HISTORY_PAGE_SIZE)
  })
  const selectedId = signal<number | null>(null)
  const baselineId = signal<number | null>(null)
  const loading = signal(true)
  const confirming = signal(false)
  const statsView = signal<'route' | 'chapters' | null>(null)
  const notice = signal('')
  const chapters = campaignChapters(t)
  const completedRuns = computed(() => runs().filter(run => run.status === 'completed'))
  const completedElapsed = computed(() => completedRuns().reduce((total, run) => total + run.totalElapsedMs, 0))
  const routeStats = computed(() => {
    let count = 0
    let sum = 0
    let best: number | null = null
    for (const run of completedRuns()) {
      if (run.segments.length !== chapters.length || !run.segments.every(ms => ms != null && ms > 0)) continue
      const elapsed = run.totalElapsedMs
      best = best === null ? elapsed : Math.min(best, elapsed)
      sum += elapsed
      count++
    }
    return { count, best, average: count ? Math.round(sum / count) : null }
  })
  const chapterStats = computed(() => chapters.map((_, index) => {
    let count = 0
    let sum = 0
    let best: number | null = null
    let latest: number | null = null
    let latestId = 0
    for (const run of completedRuns()) {
      const elapsed = run.segments[index]
      if (elapsed == null || elapsed <= 0) continue
      best = best === null ? elapsed : Math.min(best, elapsed)
      sum += elapsed
      count++
      if (run.id > latestId) {
        latestId = run.id
        latest = elapsed
      }
    }
    return { best, average: count ? Math.round(sum / count) : null, latest, count }
  }))
  const selected = () => runs().find(run => run.id === selectedId())
  const baseline = () => runs().find(run => run.id === baselineId())
  const comparison = () => selected()?.status === 'completed' && selectedId() !== baselineId() ? baseline() : undefined
  const runLabel = (id: number) => `${t('timer.run')} #${id}`
  let runList: ViewRef | undefined
  let active = true
  cleanup(() => { active = false })

  function goToPage(next: number) {
    if (loading() || next < 0 || next >= pageCount()) return
    page.set(next)
    selectedId.set(pageRuns()[0]?.id ?? null)
    runList?.scrollToIndex({ index: 0, animated: false })
  }

  async function getHistory(next: HistorySource, importing = false) {
    loading.set(true)
    notice.set('')
    try {
      const entries = importing
        ? await host.call('campaignHistory.import', null, { timeout: 0 }) as HistoryRun[] | null
        : await host.call(next === 'native' ? 'campaignTimer.completedRuns' : 'campaignHistory.read') as HistoryRun[]
      if (!active || !entries) return
      const resetScroll = !statsView() && runs().length > 0 && entries.length > 0
      source.set(next)
      page.set(0)
      runs.set(entries)
      selectedId.set(entries[0]?.id ?? null)
      baselineId.set(null)
      if (resetScroll) runList?.scrollToIndex({ index: 0, animated: false })
      if (importing) notice.set(t('timer.campaignHistoryImported'))
    } catch (error) {
      if (active) notice.set(t('timer.campaignHistoryLabel') + (error instanceof Error ? error.message : String(error)))
    } finally {
      if (active) loading.set(false)
    }
  }
  void getHistory('native')

  function statusLabel() {
    switch (selected()?.status) {
      case 'completed': return t('timer.completed')
      case 'paused': return t('timer.paused')
      case 'running': return t('timer.runningAtLastCheckpoint')
      default: return ''
    }
  }

  return <View style={{ flex: 1, minHeight: 0, gap: 6, padding: 8, backgroundColor: '#11130f' }}>
    <View style={row}>
      <Action label={t('timer.backToTimer')} disabled={loading()} onPress={props.back} />
      <Action label={t('timer.importCampaignSqliteProgress')}
        disabled={loading() || confirming()} onPress={() => confirming.set(true)} />
    </View>
    <If when={notice()}><Caption value={notice()} /></If>
    <If when={confirming()} else={<>
      <View style={row}>
        <Action label={t('timer.localCompletedRuns')}
          selected={source() === 'native'} disabled={loading()} onPress={() => { if (source() !== 'native') void getHistory('native') }} />
        <Action label={t('timer.importedHistory')}
          selected={source() === 'imported'} disabled={loading()} onPress={() => { if (source() !== 'imported') void getHistory('imported') }} />
        <Action label={t('timer.routeStats')}
          selected={statsView() === 'route'} disabled={loading()} onPress={() => statsView.set(statsView() === 'route' ? null : 'route')} />
        <Action label={t('timer.chapterStats')}
          selected={statsView() === 'chapters'} disabled={loading()} onPress={() => statsView.set(statsView() === 'chapters' ? null : 'chapters')} />
      </View>
      <If when={statsView() === 'route' && !loading()}>
        <View style={{ gap: 4 }}>
          <Caption value={`${t('timer.totalCompletedTime')}: ${formatElapsed(Math.floor(completedElapsed() / 1000))}`} />
          <Caption value={`${t('timer.fullRouteRuns')}: ${routeStats().count}`} />
          <Caption value={`${t('timer.bestFullRoute')}: ${preciseElapsed(routeStats().best)}`} />
          <Caption value={`${t('timer.averageFullRoute')}: ${preciseElapsed(routeStats().average)}`} />
          <Caption value={t('timer.totalTimeIncludesAllCompletedRunsFullRoute')} />
        </View>
      </If>
      <If when={statsView() === 'chapters' && !loading()}>
        <Scroll style={{ flex: 1 }} contentStyle={{ gap: 4 }}>
          <Caption value={t('timer.chapterBestAverageLatestSamples')} />
          {chapters.map((name, index) => {
            const values = () => chapterStats()[index]
            return <Caption value={`${name()}: ${preciseElapsed(values().best)} / ${preciseElapsed(values().average)} / ${preciseElapsed(values().latest)} / ${values().count || '—'}`} />
          })}
        </Scroll>
      </If>
      <If when={!statsView() && !runs().length && !loading()}>
        <Caption value={source() === 'native'
          ? t('timer.noCompletedRunsOnThisDevice')
          : t('timer.noImportedCampaignHistory')} />
      </If>
      <If when={!statsView() && runs().length > 0}>
        <If when={pageCount() > 1}>
          <View style={row}>
            <Action label={t('common.previousPage')}
              disabled={loading() || page() === 0} onPress={() => goToPage(page() - 1)} />
            <Caption value={t('timer.page') + `: ${page() + 1} / ${pageCount()}`} />
            <Action label={t('common.nextPage')}
              disabled={loading() || page() + 1 >= pageCount()} onPress={() => goToPage(page() + 1)} />
          </View>
        </If>
        <View style={{ flex: 1, flexDirection: 'row', gap: 12 }}>
          <List ref={list => { runList = list }} each={pageRuns()} keyExtractor={(run: HistoryRun) => String(run.id)} estimatedItemSize={36} style={{ width: 98 }}>
            {(run: () => HistoryRun) => <View style={{ paddingBottom: 4 }}>
              <Action label={runLabel(run().id)} selected={run().id === selectedId()}
                disabled={loading()} onPress={() => selectedId.set(run().id)} />
            </View>}
          </List>
          <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ gap: 3 }}>
            <If when={selected()}>
              <Text style={{ fontSize: 16, color: '#e7d5ad', fontWeight: '700' }}>{statusLabel()}</Text>
              <If when={completedRuns().length > 1}>
                <View style={row}>
                  <Action label={t('timer.setBaseline')}
                    disabled={loading() || selected()?.status !== 'completed' || selectedId() === baselineId()}
                    onPress={() => baselineId.set(selectedId())} />
                  <If when={baseline()}>
                    <Action label={t('timer.clearBaseline')}
                      disabled={loading()} onPress={() => baselineId.set(null)} />
                  </If>
                </View>
              </If>
              <If when={baseline()}>
                <Caption value={`${t('timer.baseline')}: ${runLabel(baseline()!.id)}`} />
              </If>
              <If when={comparison()}>
                <Caption value={t('timer.selectedBaselineDifference')} />
              </If>
              <Caption value={`${t('timer.total')}: ${comparison()
                ? splitComparison(selected()!.totalElapsedMs, comparison()!.totalElapsedMs) : preciseElapsed(selected()!.totalElapsedMs)}`} />
              {chapters.map((name, index) => <Caption value={`${name()}: ${comparison()
                ? splitComparison(selected()!.segments[index], comparison()!.segments[index]) : preciseElapsed(selected()!.segments[index])}`} />)}
              <If when={selected()?.legacyInterludeMs != null}>
                <Caption value={t('timer.legacyInterlude') + ' · ' + preciseElapsed(selected()?.legacyInterludeMs)} />
              </If>
            </If>
          </Scroll>
        </View>
      </If>
    </>}>
      <Caption value={t('timer.closeElectronBeforeSelectingTheDatabaseThis')} />
      <View style={row}>
        <Action label={t('timer.confirmHistoryImport')}
          onPress={() => { confirming.set(false); void getHistory('imported', true) }} />
        <Action label={t('common.cancel')} onPress={() => confirming.set(false)} />
      </View>
    </If>
  </View>
}

function timerTitle(t: Translate, mode: TimerMode) {
  if (mode === 'campaign') return t('timer.superPoE2CampaignTimer')
  return mode === 'map'
    ? t('timer.superPoE2MapTimer')
    : t('timer.superPoE2SystemClock')
}

type TimerPage = 'dial' | 'settings' | 'details' | 'history'

function TimerWindow(props: {
  t: Translate; mode: () => TimerMode; setMode: (mode: TimerMode) => void
  page: () => TimerPage; show: (page: TimerPage) => void
  sizes: { dial: TimerFaceSize; panel: TimerFaceSize }
  dial: { schedule: (delay: number, press: () => void) => void; commit: () => void; cancel: () => void }
}) {
  const win = currentWindow()
  if (__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__) {
    let visible: boolean | undefined
    const updateVisibility = (next: boolean) => {
      if (visible === next) return
      visible = next
      void host.call('overlays.timerVisible', next).catch(() => {})
    }
    effect(() => {
      const state = win.state()
      if (state) updateVisibility(state.visible)
    })
    cleanup(() => updateVisibility(false))
  }
  const { page, show, dial } = props
  const details = () => page() === 'details' || page() === 'history'
  const appearance = signal<TimerAppearance>({ skin: 'obsidian', opacity: 100 })
  const appearanceBusy = signal(true)
  const appearanceError = signal('')
  const clock = signal('--:--:--')
  const faceMap = signal<MapSnapshot | null>(null)
  const faceCampaign = signal<CampaignSnapshot | null>(null)
  const faceBusy = signal(false)
  const faceError = signal('')
  let active = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let resize: { x: number; y: number; width: number; height: number } | undefined

  let doubleClickMs = 500
  void host.call<{ appearance: TimerAppearance; doubleClickMs: number }>('timerAppearance.read').then(value => {
    if (!active) return
    doubleClickMs = value.doubleClickMs
    appearance.set(value.appearance)
  }).catch(reason => { if (active) appearanceError.set(String(reason)) })
    .finally(() => { if (active) appearanceBusy.set(false) })

  async function saveAppearance(patch: Partial<TimerAppearance>) {
    if (appearanceBusy()) return
    appearanceBusy.set(true)
    appearanceError.set('')
    try {
      const saved = await host.call<TimerAppearance>('timerAppearance.save', { ...appearance(), ...patch })
      if (active) appearance.set(saved)
    } catch (reason) {
      if (active) appearanceError.set(String(reason))
    } finally {
      if (active) appearanceBusy.set(false)
    }
  }

  // The dial and details share one snapshot. An older poll must not overwrite a click.
  let request = 0
  async function refresh(mode: TimerMode, action?: TimerAction, delayMs = 0) {
    const current = ++request
    clearTimeout(timer)
    let delay = 350
    const input = delayMs ? { action, delayMs } : action
    try {
      if (mode === 'clock') {
        const sample = await host.call<{ text: string; nextTickMs: number }>('clock.read')
        if (current === request) clock.set(sample.text)
        delay = sample.nextTickMs
      } else if (mode === 'map') {
        const sample = await host.call<MapSnapshot>(action ? 'mapTimer.action' : 'mapTimer.read', input)
        if (current === request) faceMap.set(sample)
      } else {
        const sample = await host.call<CampaignSnapshot>(action ? 'campaignTimer.action' : 'campaignTimer.read', input)
        if (current === request) faceCampaign.set(sample)
      }
    } catch (reason) {
      if (current !== request) return
      if (mode === 'clock') clock.set('--:--:--')
      else if (action) faceError.set(reason instanceof Error ? reason.message : String(reason))
      else if (mode === 'map') faceMap.set(null)
      else faceCampaign.set(null)
    } finally {
      if (current === request) {
        faceBusy.set(false)
        timer = setTimeout(() => void refresh(mode), delay)
      }
    }
  }
  cleanup(() => {
    dial.commit()
    active = false
    request++
    clearTimeout(timer)
  })

  const sample = () => props.mode() === 'campaign' ? faceCampaign() : faceMap()
  const faceTime = computed(() => {
    if (props.mode() === 'clock') return clock()
    const seconds = sample()?.seconds
    if (seconds === undefined) return '--:--:--'
    return props.mode() === 'map' ? formatMapFaceElapsed(seconds) : formatElapsed(seconds)
  })
  const chapters = campaignChapters(props.t)
  const faceStatus = computed(() => {
    if (props.mode() === 'clock') return ''
    const chapter = faceCampaign()?.chapter
    if (chapter) return chapters[chapter - 1]()
    switch (sample()?.phase) {
      case 'running': return props.t('timer.runningBadge')
      case 'paused': return props.t('timer.pausedBadge')
      case 'finished': return props.t('timer.recorded')
      case 'idle': return props.t('timer.start')
      default: return ''
    }
  })
  const primaryAction = () => {
    switch (sample()?.phase) {
      case 'running': return 'pause'
      case 'paused': return 'resume'
      case 'idle': case 'finished': return 'start'
    }
  }
  function act(action: TimerAction | undefined, delayMs = 0) {
    dial.cancel()
    if (!action || faceBusy()) return
    faceBusy.set(true)
    faceError.set('')
    void refresh(props.mode(), action, delayMs)
  }
  function pressDial(event: PressEvent) {
    if (event.clickCount >= 2) {
      dial.cancel()
      show('details')
      return
    }
    const action = primaryAction()
    if (!action || faceBusy()) return
    if (!event.clickCount) return act(action)
    // Decide single vs double on release, but charge time from the first click.
    const pressed = performance.now()
    dial.schedule(doubleClickMs, () => {
      if (primaryAction() === action) act(action, Math.round(performance.now() - pressed))
    })
  }

  function chooseMode() {
    dial.commit()
    void Menu.popup([
      ...(['map', 'campaign', 'clock'] as TimerMode[]).map(mode => ({
        label: timerTitle(props.t, mode).replace('SuperPoE2 · ', ''),
        checked: props.mode() === mode,
        onSelect: () => props.setMode(mode),
      })),
      { label: props.t('timer.details'), onSelect: () => show('details') },
      { label: props.t('common.timerSettings'), onSelect: () => show('settings') },
      ...(compactMap() ? [
        { label: props.t('timer.smallerDial'), onSelect: () => changeFaceSize(-20) },
        { label: props.t('timer.largerDial'), onSelect: () => changeFaceSize(20) },
      ] : []),
      { label: props.t('timer.closeTimer'), onSelect: () => win.close() },
    ])
  }

  const skinLabel = (skin: TimerSkin) => {
    switch (skin) {
      case 'ember': return props.t('timer.emberIron')
      case 'frost': return props.t('timer.frostSilver')
      case 'strip': return props.t('timer.obsidianRail')
      default: return props.t('timer.obsidianGold')
    }
  }
  const colors = () => timerSkins[appearance().skin] ?? timerSkins.obsidian
  const t = props.t
  const compactMap = () => props.mode() === 'map' && page() === 'dial'
  const faceSize = () => win.state()?.bounds.size ?? mapFaceDefaultSize
  const faceDiameter = () => mapFaceDiameter(faceSize())
  function changeFaceSize(delta: number) {
    win.setBounds({ size: resizeMapFace(faceSize(), delta) })
  }
  let layout: 'dial' | 'panel' | undefined
  effect(() => {
    const next = compactMap() ? 'dial' : 'panel'
    const size = win.state()?.bounds.size
    if (!size || layout === next) return
    const previous = layout ?? (isMapFaceSize(size) ? 'dial' : 'panel')
    props.sizes[previous] = size
    layout = next
    win.set({ minSize: next === 'dial' ? { width: 128, height: 128 } : { width: 240, height: 200 } })
    if (next !== previous) win.setBounds({ size: props.sizes[next] })
  })
  effect(() => win.set({ title: timerTitle(t, props.mode()) }))
  effect(() => {
    const mode = props.mode()
    clock.set('--:--:--')
    faceMap.set(null)
    faceCampaign.set(null)
    faceError.set('')
    faceBusy.set(false)
    void refresh(mode)
  })
  function QuickActions() {
    return <View style={{ ...row, justifyContent: 'center' }}>
      <Action label={primaryAction() === 'pause' ? t('timer.pause') : primaryAction() === 'resume' ? t('timer.resume') : t('common.start')}
        disabled={faceBusy() || !primaryAction()} onPress={() => act(primaryAction())} />
      <If when={props.mode() === 'campaign'} else={<ChooseClientLog t={t} />}>
        <Action label={t('timer.finish')} disabled={faceBusy() || !faceCampaign()?.seconds || faceCampaign()?.phase === 'finished'} onPress={() => act('complete')} />
      </If>
      <Action label={t('timer.reset')} disabled={faceBusy() || !primaryAction() || sample()?.phase === 'idle'} onPress={() => act('reset')} />
    </View>
  }
  return <View style={{ flex: 1, opacity: appearance().opacity / 100, borderWidth: compactMap() ? 0 : 1,
    borderColor: colors().edge, backgroundColor: compactMap() ? '#00000000' : colors().background }}>
    <If when={compactMap()} else={<View style={{ flex: 1 }}>
    <View desktop={{ windowDrag: true }} style={{ ...row, flexWrap: 'nowrap', paddingHorizontal: 8, paddingVertical: 4, backgroundColor: colors().background }}>
      <Text style={{ flex: 1, color: colors().text, fontSize: 12 }}>{timerTitle(t, props.mode()).replace('SuperPoE2 · ', '')}</Text>
      <Action label="⋮" onPress={chooseMode} />
      <Action label="⚙" onPress={() => show(page() === 'settings' ? 'dial' : 'settings')} />
      <Action label="×" onPress={() => win.close()} />
    </View>
    <If when={page() === 'settings'} else={<If when={details()} else={
      <View style={{ flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', padding: 8, gap: 5 }}
        onContextMenu={chooseMode}>
        <View role={props.mode() === 'campaign' ? 'button' : undefined} focusable={props.mode() === 'campaign'}
          accessibilityLabel={props.mode() === 'campaign' ? t('timer.campaignTimerDial') : undefined}
          onPressDown={dial.cancel} onPress={pressDial}
          style={{ width: appearance().skin === 'strip' ? '100%' : props.mode() === 'campaign' ? 118 : 160,
          height: appearance().skin === 'strip' ? 78 : props.mode() === 'campaign' ? 118 : 160,
          borderRadius: appearance().skin === 'strip' ? 8 : 80, borderWidth: 3, borderColor: colors().edge,
          backgroundColor: colors().background, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <Text style={{ color: colors().edge, fontSize: 12 }}>{timerTitle(t, props.mode()).replace('SuperPoE2 · ', '')}</Text>
          <Text style={{ color: colors().text, fontSize: 26, fontWeight: '700' }}>{faceTime()}</Text>
          <Text style={{ color: colors().edge, fontSize: 11 }}>{faceStatus()}</Text>
        </View>
        <If when={props.mode() === 'campaign'} else={<Text style={{ color: colors().edge, fontSize: 11 }}>{t('timer.rightClickModeDoubleClickDetails')}</Text>}>
          <QuickActions />
          <If when={faceError() || faceCampaign()?.error}><Caption value={faceError() || faceCampaign()?.error || ''} color="#ffb992" /></If>
        </If>
      </View>
    }>
      <If when={props.mode() === 'campaign'} else={
        <If when={props.mode() === 'map'} else={<SystemClock t={t} text={faceTime()} />}>
          <Scroll style={{ flex: 1 }} contentStyle={{ padding: 10, gap: 8, backgroundColor: '#11130f' }}>
            <MapTimer t={t} state={faceMap} />
            <QuickActions />
            <If when={faceError()}><Caption value={faceError()} color="#ffb992" /></If>
          </Scroll>
        </If>
      }>
        <If when={page() === 'history'} else={<CampaignTimer t={t} snapshot={faceCampaign} busy={faceBusy} error={faceError} act={act} openHistory={() => show('history')} />}>
          <CampaignHistory t={t} back={() => show('details')} />
        </If>
      </If>
    </If>}>
      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 10, gap: 8 }}>
        <Caption value={t('timer.timerSkins')} />
        <View style={row}>{(['obsidian', 'ember', 'frost', 'strip'] as TimerSkin[]).map(skin =>
          <Action label={skinLabel(skin)} selected={appearance().skin === skin} disabled={appearanceBusy()} onPress={() => void saveAppearance({ skin })} />)}</View>
        <View style={row}>
          <Caption value={t('timer.opacity') + ` ${appearance().opacity}%`} />
          <Action label="−" disabled={appearanceBusy() || appearance().opacity <= 30} onPress={() => void saveAppearance({ opacity: appearance().opacity - 5 })} />
          <Action label="+" disabled={appearanceBusy() || appearance().opacity >= 100} onPress={() => void saveAppearance({ opacity: appearance().opacity + 5 })} />
        </View>
        <If when={appearanceError()}><Caption color="#ffb992" value={appearanceError()} /></If>
      </Scroll>
    </If>
    <View style={{ ...row, justifyContent: 'space-between', paddingHorizontal: 6, paddingBottom: 4 }}>
      <Action label={details() ? t('timer.backToDial') : t('timer.details')}
        onPress={() => show(details() ? 'dial' : 'details')} />
      <View accessibilityLabel={t('timer.dragToResizeTimer')}
        onStartShouldSetResponder={() => true}
        onResponderGrant={event => { const bounds = win.state()?.bounds; if (bounds) resize = { x: event.pageX, y: event.pageY, width: bounds.size.width, height: bounds.size.height } }}
        onResponderMove={event => { if (resize) win.setBounds({ size: { width: Math.max(240, Math.min(800, resize.width + event.pageX - resize.x)), height: Math.max(200, Math.min(800, resize.height + event.pageY - resize.y)) } }) }}
        onResponderRelease={() => { resize = undefined }} onResponderTerminate={() => { resize = undefined }}
        style={{ paddingHorizontal: 10, paddingVertical: 6 }}><Text style={{ color: colors().edge, fontSize: 16 }}>◢</Text></View>
    </View>
    </View>}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <View desktop={{ windowDrag: true }} style={{ width: faceDiameter(),
          height: appearance().skin === 'strip' ? Math.max(48, faceDiameter() * 0.55) : faceDiameter(),
          borderRadius: faceDiameter() / 2, borderWidth: 3, borderColor: colors().edge,
          backgroundColor: colors().background, alignItems: 'center', justifyContent: 'center' }}>
          <View desktop={{ windowDrag: false }} role="button" focusable accessibilityLabel={t('timer.mapTimerDial')}
            onContextMenu={chooseMode} onPressDown={dial.cancel} onPress={pressDial}
            style={{ width: '82%', height: '82%', borderRadius: faceDiameter() / 2, borderWidth: 1, borderColor: colors().edge,
              alignItems: 'center', justifyContent: 'center', gap: 1 }}>
            <Text style={{ color: colors().edge, fontSize: 9 }}>{t('timer.map')}</Text>
            <Text style={{ color: colors().text, fontSize: Math.min(26, Math.max(12, faceDiameter() * (faceTime().length > 5 ? 0.15 : 0.2))), fontWeight: '700' }}>{faceTime()}</Text>
            <Text style={{ color: colors().edge, fontSize: 9 }}>{faceStatus()}</Text>
          </View>
        </View>
      </View>
    </If>
  </View>
}

export function createTimerWindow(t: Translate, mode: () => TimerMode, setMode: (mode: TimerMode) => void) {
  const id = 'system-clock'
  const page = signal<TimerPage>('dial')
  const sizes = { dial: mapFaceDefaultSize, panel: timerPanelDefaultSize }
  let pending: { timeout: ReturnType<typeof setTimeout>; press: () => void } | undefined
  function cancel() {
    if (!pending) return
    clearTimeout(pending.timeout)
    pending = undefined
  }
  function commitPress() {
    const press = pending?.press
    cancel()
    press?.()
  }
  const dial = {
    cancel, commit: commitPress,
    schedule(delay: number, press: () => void) {
      cancel()
      pending = { timeout: setTimeout(commitPress, delay), press }
    },
  }
  function show(next: TimerPage) {
    commitPress()
    page.set(next)
  }
  function open(next: 'settings' | 'dial') {
    show(next)
    const existing = Window.get(id)
    if (existing) {
      existing.show()
      return
    }
    const compact = mode() === 'map' && next === 'dial'
    Window.open(() => <TimerWindow t={t} mode={mode} setMode={setMode} page={page} show={show} dial={dial} sizes={sizes} />, {
      id, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true,
      title: timerTitle(t, mode()),
      defaultSize: compact ? sizes.dial : sizes.panel,
      // Read the restored dial before the panel minimum can stretch it into a rectangle.
      minSize: { width: 128, height: 128 },
      restoreBounds: true,
      transparent: true,
      activate: false,
    })
  }
  return { open, commitPress }
}
