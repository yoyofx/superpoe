import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import { currentWindow } from 'nsh/desktop'
import { Action, Caption, dateLabel, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { campaignChapters, ChooseClientLog } from './TimerWindow'

interface CampaignRun {
  id: number
  status: 'completed'
  startedAt: number
  completedAt: number | null
  totalElapsedMs: number
  legacyInterludeMs?: number | null
  segments: Array<number | null>
}

interface CampaignTimer {
  phase: 'idle' | 'running' | 'paused' | 'finished' | 'unavailable'
  chapter: number
  seconds: number
}

function duration(milliseconds: number | null | undefined) {
  if (milliseconds == null) return '—'
  const seconds = Math.floor(milliseconds / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':')
}

export function CampaignStatistics(props: { t: Translate; enabled: boolean; locked: boolean; toggle: () => void; showTimer: () => void }) {
  const { t } = props
  const runs = signal<CampaignRun[]>([])
  const timer = signal<CampaignTimer | null>(null)
  const logSource = signal('')
  const loading = signal(true)
  const error = signal('')
  const page = signal(0)
  const expanded = signal<number | null>(null)
  const chapters = campaignChapters(t)
  const chapterNames = () => chapters.map(name => name())
  const fullRun = (run: CampaignRun) => run.segments.length === chapters.length && run.segments.every(value => value != null && value > 0)
  const fullRuns = computed(() => runs().filter(fullRun))
  const total = computed(() => runs().reduce((sum, run) => sum + run.totalElapsedMs, 0))
  const best = computed(() => fullRuns().length ? Math.min(...fullRuns().map(run => run.totalElapsedMs)) : null)
  const average = computed(() => fullRuns().length ? Math.round(fullRuns().reduce((sum, run) => sum + run.totalElapsedMs, 0) / fullRuns().length) : null)
  const pageCount = computed(() => Math.max(1, Math.ceil(runs().length / 20)))
  const visible = computed(() => runs().slice(page() * 20, (page() + 1) * 20))
  const chapterStats = computed(() => chapterNames().map((name, index) => {
    const values = runs().map(run => run.segments[index]).filter((value): value is number => value != null && value > 0)
    return { name, count: values.length, best: values.length ? Math.min(...values) : null,
      average: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null,
      latest: values[0] ?? null }
  }))
  const phase = () => {
    switch (timer()?.phase) {
      case 'running': return t('timer.running')
      case 'paused': return t('timer.paused')
      case 'finished': return t('timer.completed')
      case 'unavailable': return t('timer.unavailable')
      default: return t('timer.notStarted')
    }
  }
  let active = true
  let pending = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  async function refresh() {
    if (pending) return
    pending = true
    try {
      const [history, current, log] = await Promise.all([
        host.call<CampaignRun[]>('campaignTimer.completedRuns'), host.call<CampaignTimer>('campaignTimer.read'),
        host.call<{ source: string }>('mapTimer.read'),
      ])
      if (active) {
        runs.set(history.filter(run => run.status === 'completed'))
        timer.set(current)
        logSource.set(log.source)
        error.set('')
      }
    } catch (cause) {
      if (active) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      pending = false
      if (active) {
        loading.set(false)
        if (timeout !== undefined) clearTimeout(timeout)
        timeout = setTimeout(() => void refresh(), 5000)
      }
    }
  }
  cleanup(() => { active = false; if (timeout !== undefined) clearTimeout(timeout) })
  void refresh()
  const window = currentWindow()
  const focused = computed(() => window.state()?.focused)
  effect(() => { if (focused()) void refresh() })
  const stat = (label: string, value: string, note: string) => <View style={{ flexGrow: 1, minWidth: 150, gap: 6,
    padding: 16, borderRightWidth: 1, borderColor: '#333333', backgroundColor: '#111111' }}>
    <Caption value={label} color="#bbbbbb" /><Text style={{ color: '#f1f1f1', fontSize: 23 }}>{value}</Text>
    <Text style={{ color: '#999999', fontSize: 11 }}>{note}</Text>
  </View>

  return <Scroll accessibilityLabel={t('common.campaignStatistics')}
    style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 16, padding: 20 }}>
    <View style={{ ...row, justifyContent: 'space-between' }}>
      <View style={{ gap: 4 }}><Text style={{ color: '#999999', fontSize: 10 }}>{t('timer.campaignRecords')}</Text>
        <Text style={{ color: '#f1f1f1', fontSize: 23, fontWeight: 600 }}>{t('common.campaignStatistics')}</Text>
        <Caption value={t('timer.everyCompletedRunIsAReferenceForTheNext')} />
      </View>
      <Action label={t('timer.refreshRecords')} disabled={loading()} onPress={() => void refresh()} />
    </View>
    <View style={{ ...row, padding: 12, borderRadius: 12, backgroundColor: '#161616' }}>
      <Action label={props.enabled ? t('timer.disableRacing') : t('timer.enableRacing')}
        selected={props.enabled} disabled={props.locked} onPress={props.toggle} />
      <Caption value={!props.enabled ? t('timer.chapterTrackingPaused')
        : logSource() === 'unconfigured' ? t('timer.chooseClientTxtToTrackChapters')
          : logSource() === 'unavailable' ? t('timer.clientTxtIsUnavailable')
            : t('timer.chapterTrackingEnabled')} />
      <ChooseClientLog t={t} locked={props.locked} />
      <Action label={t('timer.showCampaignTimer')} disabled={props.locked} onPress={props.showTimer} />
    </View>
    <If when={error()}><Caption value={error()} color="#f0a792" /></If>
    <If when={loading()}><Caption value={t('timer.readingCampaignRecordsProgress')} /></If>
    <If when={timer()}>
      <View style={{ ...row, padding: 12, borderWidth: 1, borderColor: '#303030', backgroundColor: '#141414' }}>
        <Caption value={t('timer.currentTimerPrefix') + phase()} />
        <If when={(timer()?.chapter ?? 0) > 0}><Caption value={chapterNames()[(timer()?.chapter ?? 1) - 1] ?? ''} /></If>
        <Text style={{ color: '#f1f1f1', fontSize: 16 }}>{duration((timer()?.seconds ?? 0) * 1000)}</Text>
        <Text style={{ color: '#999999', fontSize: 11 }}>{t('timer.activeRunsAreExcludedRefreshesEvery5Seconds')}</Text>
      </View>
    </If>
    <View style={{ ...row, gap: 0, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#333333' }}>
      {stat(t('timer.completedRuns'), String(runs().length), t('timer.completedRunsOnly'))}
      {stat(t('timer.completedTime'), duration(total()), t('timer.allCompletedRuns'))}
      {stat(t('timer.fullRouteBest'), duration(best()), t('timer.allSixSegmentsRecorded'))}
      {stat(t('timer.fullRouteAverage'), duration(average()), String(fullRuns().length) + t('timer.fullRunsSuffix'))}
    </View>
    <Text style={{ color: '#dddddd', fontSize: 16 }}>{t('timer.chapterTimes')}</Text>
    <View style={{ gap: 1, borderRadius: 12, overflow: 'hidden', backgroundColor: '#333333' }}>
      <View style={{ ...row, padding: 9, backgroundColor: '#171717' }}>
        {[t('timer.chapter'), t('timer.best'), t('timer.average'), t('timer.latest'), t('timer.count')].map(label => <Text style={{ flex: 1, color: '#aaaaaa', fontSize: 12 }}>{label}</Text>)}
      </View>
      {chapterStats().map(item => <View style={{ ...row, padding: 9, backgroundColor: '#111111' }}>
        {[item.name, duration(item.best), duration(item.average), duration(item.latest), String(item.count || '—')].map(value => <Text style={{ flex: 1, color: '#d2d2d2', fontSize: 12 }}>{value}</Text>)}
      </View>)}
    </View>
    <Text style={{ color: '#dddddd', fontSize: 16 }}>{t('timer.runHistory')}</Text>
    <If when={!runs().length && !loading()}><Caption value={t('timer.noCompletedRunsYet')} /></If>
    {visible().map(run => <View style={{ gap: 8, padding: 10, borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#111111' }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <View style={{ gap: 3 }}>
          <Caption value={t('timer.completedAtPrefix') + dateLabel(run.completedAt, true)} />
          <Caption value={t('timer.runNumber') + run.id} />
        </View>
        <Text style={{ color: fullRun(run) && run.totalElapsedMs === best() ? '#7ed6ab' : '#f1f1f1', fontSize: 14 }}>{duration(run.totalElapsedMs)}</Text>
        <Caption value={fullRun(run)
          ? t('timer.fullRoute') : t('timer.partialRoute')} />
        <Action label={expanded() === run.id ? t('timer.collapseDetails') : t('timer.expandDetails')}
          accessibilityLabel={(expanded() === run.id ? t('timer.collapseRunPrefix') : t('timer.expandRunPrefix')) + run.id}
          onPress={() => expanded.set(expanded() === run.id ? null : run.id)} />
      </View>
      <If when={expanded() === run.id}><View style={row}>{chapterNames().map((name, index) => <Caption value={name + ' · ' + duration(run.segments[index] || null)} />)}
        <If when={run.legacyInterludeMs != null}><Caption value={t('timer.legacyInterlude') + ' · ' + duration(run.legacyInterludeMs)} /></If>
      </View>
        <Caption value={t('timer.startedAtPrefix') + dateLabel(run.startedAt, true)} />
      </If>
    </View>)}
    <If when={pageCount() > 1}><View style={row}>
      <Caption value={`${page() + 1} / ${pageCount()}`} />
      <Action label={t('common.previousPage')} disabled={page() <= 0} onPress={() => { page.set(page() - 1); expanded.set(null) }} />
      <Action label={t('common.nextPage')} disabled={page() + 1 >= pageCount()} onPress={() => { page.set(page() + 1); expanded.set(null) }} />
    </View></If>
  </Scroll>
}
