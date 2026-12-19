import { cleanup, computed, effect, host, List, Scroll, signal, Text, View, type ViewRef } from 'nsh'
import { currentWindow, Menu, Window } from 'nsh/desktop'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { formatMapFaceElapsed, isLegacyTimerPanelSize, mapFaceDefaultSize, mapFaceDiameter, resizeMapFace, timerPanelDefaultSize, type TimerFaceSize } from './timerMapFace'

declare const __SUPERPOE_NSH_WINDOWS__: boolean
declare const __SUPERPOE_NSH_MARKET__: boolean

function SystemClock(props: { t: Translate }) {
  const text = signal('--:--:--')
  let timer: ReturnType<typeof setTimeout> | undefined
  let active = true

  async function refresh() {
    let delay = 1000
    try {
      const sample = await host.call('clock.read') as { text: string; nextTickMs: number }
      if (!active) return
      text.set(sample.text)
      delay = sample.nextTickMs
    } catch {
      if (!active) return
      text.set('--:--:--')
    }
    timer = setTimeout(() => void refresh(), delay)
  }

  cleanup(() => {
    active = false
    if (timer !== undefined) clearTimeout(timer)
  })
  void refresh()

  return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 12, backgroundColor: '#11130f' }}>
    <View style={{ width: '100%', alignItems: 'center', gap: 8, padding: 18, borderWidth: 1, borderColor: '#5a4c35', backgroundColor: '#1a1913' }}>
      <Text style={{ color: '#b6a88b', fontSize: 13 }}>
        {props.t('Local system time', '本地系统时间', '本機系統時間', '로컬 시스템 시간')}
      </Text>
      <Text style={{ color: '#ebd39a', fontSize: 37, fontWeight: '700' }}>{text()}</Text>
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
  source: 'ready' | 'unconfigured' | 'unavailable' | 'paused'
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
    () => t('Act 1', '第一章', '第一章', '1장'),
    () => t('Act 2', '第二章', '第二章', '2장'),
    () => t('Act 3', '第三章', '第三章', '3장'),
    () => t('Act 4', '第四章', '第四章', '4장'),
    () => t('Act 5', '第五章', '第五章', '5장'),
    () => t('Act 6', '第六章', '第六章', '6장'),
  ]
}

function MapTimer(props: { t: Translate }) {
  const { t } = props
  const state = signal<MapSnapshot | null>(null)
  let active = true
  let timer: ReturnType<typeof setTimeout> | undefined

  async function refresh() {
    try {
      const sample = await host.call('mapTimer.read') as MapSnapshot
      if (active) state.set(sample)
    } catch {
      if (active) state.set(null)
    }
    if (active) timer = setTimeout(() => void refresh(), 350)
  }

  cleanup(() => {
    active = false
    if (timer !== undefined) clearTimeout(timer)
  })
  void refresh()

  function status() {
    switch (state()?.source) {
      case 'paused': return t('Log tracking paused', '已暂停日志追踪', '已暫停日誌追蹤', '로그 추적 일시 정지')
      case 'unconfigured': return t('Choose a PoE2 Client.txt log to start.', '请先选择 PoE2 的 Client.txt 日志。', '請先選擇 PoE2 的 Client.txt 日誌。', 'PoE2 Client.txt 로그를 선택하세요.')
      case 'ready': return t('Watching Client.txt', '正在监听 Client.txt', '正在監聽 Client.txt', 'Client.txt 감시 중')
      default: return t('Client.txt is temporarily unavailable.', '暂时无法读取 Client.txt。', '暫時無法讀取 Client.txt。', '일시적으로 Client.txt를 읽을 수 없습니다.')
    }
  }

  function phase() {
    switch (state()?.phase) {
      case 'paused': return t('Map timer paused', '地图计时已暂停', '地圖計時已暫停', '지도 타이머 일시 정지')
      case 'running': return t('In map', '地图计时中', '地圖計時中', '지도 진행 중')
      case 'finished': return t('Map visit finished', '已离开地图', '已離開地圖', '지도 체류 종료')
      default: return t('Waiting for map entry', '等待进入地图', '等待進入地圖', '지도 입장 대기 중')
    }
  }

  return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 7, padding: 10, backgroundColor: '#11130f' }}>
    <View style={{ width: '100%', alignItems: 'center', gap: 3, padding: 9, borderWidth: 1, borderColor: '#5a4c35', backgroundColor: '#1a1913' }}>
      <Caption value={phase()} color="#c5ae7d" />
      <Text style={{ color: '#ebd39a', fontSize: 32, fontWeight: '700' }}>{formatElapsed(state()?.seconds ?? 0)}</Text>
      <If when={state()?.area}><Caption value={state()?.area ?? ''} /></If>
    </View>
    <Caption value={status()} />
    <ChooseClientLog t={t} />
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
    <Action label={t('Choose Client.txt…', '选择 Client.txt…', '選擇 Client.txt…', 'Client.txt 선택…')}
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

function CampaignTimer(props: { t: Translate; openHistory: () => void }) {
  const { t } = props
  const snapshot = signal<CampaignSnapshot | null>(null)
  const busy = signal(false)
  const error = signal('')
  let active = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let version = 0

  async function refresh() {
    const current = version
    try {
      const sample = await host.call('campaignTimer.read') as CampaignSnapshot
      if (active && current === version && !busy()) snapshot.set(sample)
    } catch (cause) {
      if (active && current === version && !busy()) error.set(String(cause))
    }
    if (active) timer = setTimeout(() => void refresh(), 350)
  }

  async function act(action: 'start' | 'pause' | 'resume' | 'complete' | 'reset') {
    if (busy()) return
    version += 1
    busy.set(true)
    error.set('')
    try {
      const result = await host.call('campaignTimer.action', action) as CampaignSnapshot
      if (active) snapshot.set(result)
    } catch (cause) {
      if (active) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (active) busy.set(false)
    }
  }

  cleanup(() => {
    active = false
    if (timer !== undefined) clearTimeout(timer)
  })
  void refresh()

  const chapters = campaignChapters(t)
  const phase = () => snapshot()?.phase
  const activeRun = () => phase() === 'running' || phase() === 'paused'
  const phaseLabel = () => {
    switch (phase()) {
      case 'running': return t('Campaign running', '开荒计时中', '開荒計時中', '캠페인 진행 중')
      case 'paused': return t('Campaign paused', '开荒已暂停', '開荒已暫停', '캠페인 일시 정지')
      case 'finished': return t('Campaign completed', '开荒已完成', '開荒已完成', '캠페인 완료')
      default: return t('Campaign ready', '等待开始开荒', '等待開始開荒', '캠페인 준비')
    }
  }
  const chapter = () => {
    const label = chapters[(snapshot()?.chapter ?? 0) - 1]?.()
      ?? t('Unknown chapter', '尚未识别章节', '尚未識別章節', '알 수 없는 장')
    return t('Current chapter', '当前章节', '目前章節', '현재 장') + ': ' + label
  }
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: '#11130f' }}>
    <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: 10, gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3, padding: 8, borderLeftWidth: 2, borderLeftColor: '#b89a5f', backgroundColor: '#1d1c15' }}>
          <Text style={{ color: '#aa9e86', fontSize: 11 }}>{t('Total time', '总耗时', '總耗時', '총 시간')}</Text>
          <Text style={{ color: '#ebd39a', fontSize: 22, fontWeight: '700' }}>{formatElapsed(snapshot()?.seconds ?? 0)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3, padding: 8, borderLeftWidth: 2, borderLeftColor: '#66583f', backgroundColor: '#1d1c15' }}>
          <Text style={{ color: '#aa9e86', fontSize: 11 }}>{phaseLabel()}</Text>
          <Text style={{ color: '#ded2bb', fontSize: 13 }}>{chapter()}</Text>
        </View>
      </View>
      <Text style={{ color: '#c8b58d', fontSize: 13, fontWeight: 600 }}>{t('Campaign segments', '章节分段', '章節分段', '스토리 구간')}</Text>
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
        <Action label={t('Campaign history', '开荒历史', '開荒歷史', '캠페인 기록')} disabled={busy()} onPress={props.openHistory} />
      </View>
      <If when={error() || snapshot()?.error}><Caption value={error() || snapshot()?.error || ''} color="#ffb992" /></If>
    </Scroll>
    <View style={{ ...row, padding: 8, borderTopWidth: 1, borderColor: '#514936', backgroundColor: '#181914' }}>
      <If when={!activeRun()}>
        <Action label={t('Start campaign', '开始开荒', '開始開荒', '캠페인 시작')} disabled={!phase() || phase() === 'unavailable' || busy()} onPress={() => void act('start')} />
      </If>
      <If when={phase() === 'running'}>
        <Action label={t('Pause campaign', '暂停开荒', '暫停開荒', '캠페인 일시 정지')} disabled={busy()} onPress={() => void act('pause')} />
      </If>
      <If when={phase() === 'paused'}>
        <Action label={t('Resume campaign', '继续开荒', '繼續開荒', '캠페인 재개')} disabled={busy()} onPress={() => void act('resume')} />
      </If>
      <If when={activeRun()}>
        <Action label={t('Complete campaign', '完成开荒', '完成開荒', '캠페인 완료')} disabled={busy()} onPress={() => void act('complete')} />
        <Action label={t('Reset campaign', '重置开荒', '重置開荒', '캠페인 초기화')} disabled={busy()} onPress={() => void act('reset')} />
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
  const runLabel = (id: number) => `${t('Run', '轮次', '輪次', '기록')} #${id}`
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
      if (importing) notice.set(t('Campaign history imported.', '开荒历史已导入。', '開荒歷史已匯入。', '캠페인 기록을 가져왔습니다.'))
    } catch (error) {
      if (active) notice.set(t('Campaign history: ', '开荒历史：', '開荒歷史：', '캠페인 기록: ') + (error instanceof Error ? error.message : String(error)))
    } finally {
      if (active) loading.set(false)
    }
  }
  void getHistory('native')

  function statusLabel() {
    switch (selected()?.status) {
      case 'completed': return t('Completed', '已完成', '已完成', '완료')
      case 'paused': return t('Paused', '已暂停', '已暫停', '일시 정지')
      case 'running': return t('Running at last checkpoint', '检查点时仍在计时', '檢查點時仍在計時', '마지막 저장 시 진행 중')
      default: return ''
    }
  }

  return <View style={{ flex: 1, minHeight: 0, gap: 6, padding: 8, backgroundColor: '#11130f' }}>
    <View style={row}>
      <Action label={t('Back to timer', '返回计时', '返回計時', '타이머로 돌아가기')} disabled={loading()} onPress={props.back} />
      <Action label={t('Import campaign.sqlite…', '导入 campaign.sqlite…', '匯入 campaign.sqlite…', 'campaign.sqlite 가져오기…')}
        disabled={loading() || confirming()} onPress={() => confirming.set(true)} />
    </View>
    <If when={notice()}><Caption value={notice()} /></If>
    <If when={confirming()} else={<>
      <View style={row}>
        <Action label={t('Completed runs', '本机已完成轮次', '本機已完成輪次', '완료한 기록')}
          selected={source() === 'native'} disabled={loading()} onPress={() => { if (source() !== 'native') void getHistory('native') }} />
        <Action label={t('Imported history', '导入历史', '匯入歷史', '가져온 기록')}
          selected={source() === 'imported'} disabled={loading()} onPress={() => { if (source() !== 'imported') void getHistory('imported') }} />
        <Action label={t('Route stats', '全程统计', '全程統計', '전체 경로 통계')}
          selected={statsView() === 'route'} disabled={loading()} onPress={() => statsView.set(statsView() === 'route' ? null : 'route')} />
        <Action label={t('Chapter stats', '分章统计', '分章統計', '장별 통계')}
          selected={statsView() === 'chapters'} disabled={loading()} onPress={() => statsView.set(statsView() === 'chapters' ? null : 'chapters')} />
      </View>
      <If when={statsView() === 'route' && !loading()}>
        <View style={{ gap: 4 }}>
          <Caption value={`${t('Total completed time', '累计完成用时', '累計完成用時', '완료 누적 시간')}: ${formatElapsed(Math.floor(completedElapsed() / 1000))}`} />
          <Caption value={`${t('Full-route runs', '完整轮次', '完整輪次', '전체 경로 기록')}: ${routeStats().count}`} />
          <Caption value={`${t('Best full route', '全程最佳', '全程最佳', '전체 경로 최고 기록')}: ${preciseElapsed(routeStats().best)}`} />
          <Caption value={`${t('Average full route', '全程平均', '全程平均', '전체 경로 평균')}: ${preciseElapsed(routeStats().average)}`} />
          <Caption value={t('Total time includes all completed runs. Full-route stats require a time in all six chapters.',
            '累计用时包含所有已完成轮次。全程指标要求六段均有耗时。', '累計用時包含所有已完成輪次。全程指標要求六段均有耗時。',
            '누적 시간에는 모든 완료 기록이 포함됩니다. 전체 경로 통계에는 여섯 장의 기록이 모두 필요합니다.')} />
        </View>
      </If>
      <If when={statsView() === 'chapters' && !loading()}>
        <Scroll style={{ flex: 1 }} contentStyle={{ gap: 4 }}>
          <Caption value={t('Chapter: Best / Average / Latest / Samples', '章节：最佳／平均／最近／样本数',
            '章節：最佳／平均／最近／樣本數', '장: 최고 / 평균 / 최근 / 기록 수')} />
          {chapters.map((name, index) => {
            const values = () => chapterStats()[index]
            return <Caption value={`${name()}: ${preciseElapsed(values().best)} / ${preciseElapsed(values().average)} / ${preciseElapsed(values().latest)} / ${values().count || '—'}`} />
          })}
        </Scroll>
      </If>
      <If when={!statsView() && !runs().length && !loading()}>
        <Caption value={source() === 'native'
          ? t('No completed runs on this device.', '本机没有已完成的开荒轮次。', '本機沒有已完成的開荒輪次。', '이 기기에 완료한 기록이 없습니다.')
          : t('No imported campaign history.', '没有已导入的开荒历史。', '沒有已匯入的開荒歷史。', '가져온 캠페인 기록이 없습니다.')} />
      </If>
      <If when={!statsView() && runs().length > 0}>
        <If when={pageCount() > 1}>
          <View style={row}>
            <Action label={t('Previous page', '上一页', '上一頁', '이전 페이지')}
              disabled={loading() || page() === 0} onPress={() => goToPage(page() - 1)} />
            <Caption value={t('Page', '页码', '頁碼', '페이지') + `: ${page() + 1} / ${pageCount()}`} />
            <Action label={t('Next page', '下一页', '下一頁', '다음 페이지')}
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
                  <Action label={t('Set baseline', '设为基准', '設為基準', '기준으로 설정')}
                    disabled={loading() || selected()?.status !== 'completed' || selectedId() === baselineId()}
                    onPress={() => baselineId.set(selectedId())} />
                  <If when={baseline()}>
                    <Action label={t('Clear baseline', '清除基准', '清除基準', '기준 지우기')}
                      disabled={loading()} onPress={() => baselineId.set(null)} />
                  </If>
                </View>
              </If>
              <If when={baseline()}>
                <Caption value={`${t('Baseline', '基准', '基準', '기준')}: ${runLabel(baseline()!.id)}`} />
              </If>
              <If when={comparison()}>
                <Caption value={t('Selected / Baseline / Difference', '所选轮次 / 基准 / 差值', '所選輪次 / 基準 / 差值', '선택한 기록 / 기준 / 차이')} />
              </If>
              <Caption value={`${t('Total', '总耗时', '總耗時', '전체 시간')}: ${comparison()
                ? splitComparison(selected()!.totalElapsedMs, comparison()!.totalElapsedMs) : preciseElapsed(selected()!.totalElapsedMs)}`} />
              {chapters.map((name, index) => <Caption value={`${name()}: ${comparison()
                ? splitComparison(selected()!.segments[index], comparison()!.segments[index]) : preciseElapsed(selected()!.segments[index])}`} />)}
              <If when={selected()?.legacyInterludeMs != null}>
                <Caption value={t('Legacy interlude', '旧版幕间', '舊版幕間', '이전 막간') + ' · ' + preciseElapsed(selected()?.legacyInterludeMs)} />
              </If>
            </If>
          </Scroll>
        </View>
      </If>
    </>}>
      <Caption value={t('Close Electron before selecting the database. This replaces the imported history.', '请先关闭 Electron。导入会替换已导入的历史。', '請先關閉 Electron。匯入會取代已匯入的歷史。', '먼저 Electron을 닫으세요. 가져온 기록을 교체합니다.')} />
      <View style={row}>
        <Action label={t('Confirm history import', '确认导入开荒历史', '確認匯入開荒歷史', '캠페인 기록 가져오기 확인')}
          onPress={() => { confirming.set(false); void getHistory('imported', true) }} />
        <Action label={t('Cancel', '取消', '取消', '취소')} onPress={() => confirming.set(false)} />
      </View>
    </If>
  </View>
}

function timerTitle(t: Translate, mode: TimerMode) {
  if (mode === 'campaign') return t('SuperPoE2 · Campaign Timer', 'SuperPoE2 · 故事开荒计时', 'SuperPoE2 · 故事開荒計時', 'SuperPoE2 · 캠페인 타이머')
  return mode === 'map'
    ? t('SuperPoE2 · Map Timer', 'SuperPoE2 · 异界地图计时', 'SuperPoE2 · 異界地圖計時', 'SuperPoE2 · 지도 타이머')
    : t('SuperPoE2 · System Clock', 'SuperPoE2 · 系统时间', 'SuperPoE2 · 系統時間', 'SuperPoE2 · 시스템 시계')
}

function TimerWindow(props: { t: Translate; mode: () => TimerMode; setMode?: (mode: TimerMode) => void }) {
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
  const history = signal(false)
  const details = signal(false)
  const settingsOpen = signal(false)
  const appearance = signal<TimerAppearance>({ skin: 'obsidian', opacity: 100 })
  const appearanceBusy = signal(true)
  const appearanceError = signal('')
  const faceTime = signal('--:--:--')
  const faceStatus = signal('')
  const faceCampaign = signal<CampaignSnapshot | null>(null)
  const faceBusy = signal(false)
  const faceError = signal('')
  let active = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let resize: { x: number; y: number; width: number; height: number } | undefined

  void host.call<TimerAppearance>('timerAppearance.read').then(value => {
    if (active) appearance.set(value)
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

  async function refreshFace() {
    const mode = props.mode()
    try {
      if (mode === 'clock') {
        const sample = await host.call<{ text: string }>('clock.read')
        if (active && props.mode() === mode) { faceTime.set(sample.text); faceStatus.set('') }
      } else if (mode === 'map') {
        const sample = await host.call<MapSnapshot>('mapTimer.read')
        if (active && props.mode() === mode) {
          faceTime.set(formatMapFaceElapsed(sample.seconds))
          faceStatus.set(sample.source === 'paused' ? props.t('PAUSED', '已暂停', '已暫停', '일시 정지')
            : sample.phase === 'running' ? props.t('RUNNING', '计时中', '計時中', '진행 중')
            : sample.phase === 'finished' ? props.t('RECORDED', '已记录', '已記錄', '기록됨')
              : props.t('READY', '准备开始', '準備開始', '시작 준비'))
        }
      } else {
        const sample = await host.call<CampaignSnapshot>('campaignTimer.read')
        if (active && props.mode() === mode && !faceBusy()) {
          faceCampaign.set(sample)
          faceTime.set(formatElapsed(sample.seconds))
          faceStatus.set(campaignChapters(props.t)[sample.chapter - 1]?.() ?? '')
        }
      }
    } catch {
      if (active && props.mode() === mode) { faceTime.set('--:--:--'); faceStatus.set('') }
    }
    if (active) timer = setTimeout(() => void refreshFace(), 350)
  }
  cleanup(() => { active = false; if (timer !== undefined) clearTimeout(timer) })
  void refreshFace()

  async function campaignAction(action: 'start' | 'pause' | 'resume' | 'complete' | 'reset') {
    if (faceBusy()) return
    faceBusy.set(true)
    faceError.set('')
    try {
      const sample = await host.call<CampaignSnapshot>('campaignTimer.action', action)
      if (active && props.mode() === 'campaign') {
        faceCampaign.set(sample)
        faceTime.set(formatElapsed(sample.seconds))
        faceStatus.set(campaignChapters(props.t)[sample.chapter - 1]?.() ?? '')
      }
    } catch (reason) {
      if (active) faceError.set(String(reason))
    } finally {
      if (active) faceBusy.set(false)
    }
  }

  function chooseMode() {
    void Menu.popup([
      ...(['map', 'campaign', 'clock'] as TimerMode[]).map(mode => ({
        label: timerTitle(props.t, mode).replace('SuperPoE2 · ', ''),
        checked: props.mode() === mode,
        disabled: !props.setMode,
        onSelect: () => props.setMode?.(mode),
      })),
      { label: props.t('Details', '详情', '詳情', '상세'), onSelect: () => { details.set(true); settingsOpen.set(false); history.set(false) } },
      { label: props.t('Timer settings', '计时器设置', '計時器設定', '타이머 설정'), onSelect: () => { settingsOpen.set(true); details.set(false); history.set(false) } },
      ...(compactMap() ? [
        { label: props.t('Smaller dial', '缩小表盘', '縮小錶盤', '다이얼 축소'), onSelect: () => changeFaceSize(-20) },
        { label: props.t('Larger dial', '放大表盘', '放大錶盤', '다이얼 확대'), onSelect: () => changeFaceSize(20) },
      ] : []),
      { label: props.t('Close timer', '关闭计时器', '關閉計時器', '타이머 닫기'), onSelect: () => win.close() },
    ])
  }

  const skinLabel = (skin: TimerSkin) => {
    switch (skin) {
      case 'ember': return props.t('Ember Iron', '赤炼铸铁', '赤煉鑄鐵', '불꽃 강철')
      case 'frost': return props.t('Frost Silver', '霜银秘仪', '霜銀秘儀', '서리 은빛')
      case 'strip': return props.t('Obsidian Rail', '黑曜横轨', '黑曜橫軌', '흑요석 바')
      default: return props.t('Obsidian Gold', '黑曜流金', '黑曜流金', '흑요석 황금')
    }
  }
  const colors = () => timerSkins[appearance().skin] ?? timerSkins.obsidian
  const t = props.t
  const compactMap = () => props.mode() === 'map' && !details() && !settingsOpen()
  const faceSize = () => win.state()?.bounds.size ?? mapFaceDefaultSize
  const faceDiameter = () => mapFaceDiameter(faceSize())
  function changeFaceSize(delta: number) {
    win.setBounds({ size: resizeMapFace(faceSize(), delta) })
  }
  let wasCompact: boolean | undefined
  let compactSize: TimerFaceSize = mapFaceDefaultSize
  let panelSize: TimerFaceSize = timerPanelDefaultSize
  effect(() => {
    const nextCompact = compactMap()
    const bounds = win.state()?.bounds
    if (!bounds) return
    if (wasCompact === undefined) {
      wasCompact = nextCompact
      win.set({ minSize: nextCompact ? { width: 128, height: 128 } : { width: 240, height: 200 } })
      if (nextCompact && isLegacyTimerPanelSize(bounds.size)) {
        panelSize = bounds.size
        win.setBounds({ size: compactSize })
      } else if (!nextCompact && bounds.size.width <= mapFaceDefaultSize.width && bounds.size.height <= mapFaceDefaultSize.height) {
        compactSize = bounds.size
        win.setBounds({ size: panelSize })
      }
      return
    }
    if (wasCompact === nextCompact) return
    if (wasCompact) compactSize = bounds.size
    else panelSize = bounds.size
    wasCompact = nextCompact
    win.set({ minSize: nextCompact ? { width: 128, height: 128 } : { width: 240, height: 200 } })
    win.setBounds({ size: nextCompact ? compactSize : panelSize })
  })
  effect(() => {
    const mode = props.mode()
    win.set({ title: timerTitle(props.t, mode) })
    faceTime.set('--:--:--')
    faceStatus.set('')
    faceCampaign.set(null)
    if (mode !== 'campaign') history.set(false)
  })
  return <View style={{ flex: 1, opacity: appearance().opacity / 100, borderWidth: compactMap() ? 0 : 1,
    borderColor: colors().edge, backgroundColor: compactMap() ? '#00000000' : colors().background }}>
    <If when={compactMap()} else={<View style={{ flex: 1 }}>
    <View desktop={{ windowDrag: true }} style={{ ...row, flexWrap: 'nowrap', paddingHorizontal: 8, paddingVertical: 4, backgroundColor: colors().background }}>
      <Text style={{ flex: 1, color: colors().text, fontSize: 12 }}>{timerTitle(t, props.mode()).replace('SuperPoE2 · ', '')}</Text>
      <Action label="⋮" onPress={chooseMode} disabled={!props.setMode} />
      <Action label="⚙" onPress={() => { settingsOpen.set(!settingsOpen()); details.set(false); history.set(false) }} />
      <Action label="×" onPress={() => win.close()} />
    </View>
    <If when={settingsOpen()} else={<If when={details()} else={
      <View style={{ flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', padding: 8, gap: 5 }}
        onContextMenu={chooseMode} onPress={(event: { clickCount: number }) => { if (event.clickCount >= 2) details.set(true) }}>
        <View style={{ width: appearance().skin === 'strip' ? '100%' : props.mode() === 'campaign' ? 118 : 160,
          height: appearance().skin === 'strip' ? 78 : props.mode() === 'campaign' ? 118 : 160,
          borderRadius: appearance().skin === 'strip' ? 8 : 80, borderWidth: 3, borderColor: colors().edge,
          backgroundColor: colors().background, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <Text style={{ color: colors().edge, fontSize: 12 }}>{timerTitle(t, props.mode()).replace('SuperPoE2 · ', '')}</Text>
          <Text style={{ color: colors().text, fontSize: 26, fontWeight: '700' }}>{faceTime()}</Text>
          <Text style={{ color: colors().edge, fontSize: 11 }}>{faceStatus()}</Text>
        </View>
        <If when={props.mode() === 'campaign'} else={<Text style={{ color: colors().edge, fontSize: 11 }}>{t('Right-click: mode · Double-click: details', '右键切换模式 · 双击打开详情', '右鍵切換模式 · 雙擊開啟詳情', '우클릭: 모드 · 더블클릭: 상세')}</Text>}>
          <View style={{ ...row, justifyContent: 'center' }}>
            <Action label={faceCampaign()?.phase === 'running' ? t('Pause', '暂停', '暫停', '일시 정지') : faceCampaign()?.phase === 'paused' ? t('Resume', '继续', '繼續', '계속') : t('Start', '开始', '開始', '시작')}
              disabled={faceBusy() || !faceCampaign() || faceCampaign()?.phase === 'unavailable'}
              onPress={() => void campaignAction(faceCampaign()?.phase === 'running' ? 'pause' : faceCampaign()?.phase === 'paused' ? 'resume' : 'start')} />
            <Action label={t('Finish', '结束', '結束', '종료')} disabled={faceBusy() || !faceCampaign()?.seconds || faceCampaign()?.phase === 'finished'} onPress={() => void campaignAction('complete')} />
            <Action label={t('Reset', '重置', '重設', '초기화')} disabled={faceBusy() || !faceCampaign()?.seconds} onPress={() => void campaignAction('reset')} />
          </View>
          <If when={faceError()}><Caption value={faceError()} color="#ffb992" /></If>
        </If>
      </View>
    }>
      <If when={props.mode() === 'campaign'} else={
        <If when={props.mode() === 'map'} else={<SystemClock t={t} />}><MapTimer t={t} /></If>
      }>
        <If when={history()} else={<CampaignTimer t={t} openHistory={() => history.set(true)} />}>
          <CampaignHistory t={t} back={() => history.set(false)} />
        </If>
      </If>
    </If>}>
      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 10, gap: 8 }}>
        <Caption value={t('Timer skins', '计时器皮肤', '計時器皮膚', '타이머 스킨')} />
        <View style={row}>{(['obsidian', 'ember', 'frost', 'strip'] as TimerSkin[]).map(skin =>
          <Action label={skinLabel(skin)} selected={appearance().skin === skin} disabled={appearanceBusy()} onPress={() => void saveAppearance({ skin })} />)}</View>
        <View style={row}>
          <Caption value={t('Opacity', '不透明度', '不透明度', '불투명도') + ` ${appearance().opacity}%`} />
          <Action label="−" disabled={appearanceBusy() || appearance().opacity <= 30} onPress={() => void saveAppearance({ opacity: appearance().opacity - 5 })} />
          <Action label="+" disabled={appearanceBusy() || appearance().opacity >= 100} onPress={() => void saveAppearance({ opacity: appearance().opacity + 5 })} />
        </View>
        <If when={appearanceError()}><Caption color="#ffb992" value={appearanceError()} /></If>
      </Scroll>
    </If>
    <View style={{ ...row, justifyContent: 'space-between', paddingHorizontal: 6, paddingBottom: 4 }}>
      <Action label={details() ? t('Back to dial', '返回表盘', '返回錶盤', '다이얼로') : t('Details', '详情', '詳情', '상세')}
        onPress={() => { details.set(!details()); settingsOpen.set(false); history.set(false) }} />
      <View accessibilityLabel={t('Drag to resize timer', '拖动调整计时器大小', '拖曳調整計時器大小', '드래그하여 타이머 크기 조정')}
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
          <View desktop={{ windowDrag: false }} accessibilityLabel={t('Right-click to switch mode. Double-click to open details.',
            '右键切换模式，双击打开详情。', '右鍵切換模式，雙擊開啟詳情。', '오른쪽 클릭으로 모드 전환, 두 번 클릭으로 상세 열기')}
            onContextMenu={chooseMode} onPress={(event: { clickCount: number }) => { if (event.clickCount >= 2) details.set(true) }}
            style={{ width: '82%', height: '82%', borderRadius: faceDiameter() / 2, borderWidth: 1, borderColor: colors().edge,
              alignItems: 'center', justifyContent: 'center', gap: 1 }}>
            <Text style={{ color: colors().edge, fontSize: 9 }}>{t('MAP', '异界地图', '異界地圖', '지도')}</Text>
            <Text style={{ color: colors().text, fontSize: Math.min(26, Math.max(12, faceDiameter() * (faceTime().length > 5 ? 0.15 : 0.2))), fontWeight: '700' }}>{faceTime()}</Text>
            <Text style={{ color: colors().edge, fontSize: 9 }}>{faceStatus()}</Text>
          </View>
        </View>
      </View>
    </If>
  </View>
}

export function openTimerWindow(t: Translate, mode: () => TimerMode, setMode?: (mode: TimerMode) => void) {
  const id = 'system-clock'
  const existing = Window.get(id)
  if (existing) {
    existing.show()
    return
  }
  Window.open(() => <TimerWindow t={t} mode={mode} setMode={setMode} />, {
    id, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true,
    title: timerTitle(t, mode()),
    defaultSize: mode() === 'map' ? mapFaceDefaultSize : timerPanelDefaultSize,
    minSize: mode() === 'map' ? { width: 128, height: 128 } : { width: 240, height: 200 },
    restoreBounds: true,
    transparent: true,
    activate: false,
  })
}
