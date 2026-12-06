import { cleanup, effect, host, List, Scroll, signal, Text, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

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

  return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 3, backgroundColor: '#101822' }}>
    <Text style={{ color: '#b9c9da', fontSize: 13 }}>
      {props.t('Local system time', '本地系统时间', '本機系統時間', '로컬 시스템 시간')}
    </Text>
    <Text style={{ color: '#f0f5ff', fontSize: 37, fontWeight: '700' }}>{text()}</Text>
  </View>
}

export type TimerMode = 'clock' | 'map' | 'campaign'

interface MapSnapshot {
  source: 'ready' | 'unconfigured' | 'unavailable'
  phase: 'idle' | 'running' | 'finished'
  area: string | null
  seconds: number
}

function formatElapsed(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':')
}

function campaignChapters(t: Translate) {
  return [
    () => t('Act 1', '第一章', '第一章', '1장'),
    () => t('Act 2', '第二章', '第二章', '2장'),
    () => t('Act 3', '第三章', '第三章', '3장'),
    () => t('Act 4', '第四章', '第四章', '4장'),
    () => t('Interlude', '幕间', '幕間', '막간'),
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
      case 'unconfigured': return t('Choose a PoE2 Client.txt log to start.', '请先选择 PoE2 的 Client.txt 日志。', '請先選擇 PoE2 的 Client.txt 日誌。', 'PoE2 Client.txt 로그를 선택하세요.')
      case 'ready': return t('Watching Client.txt', '正在监听 Client.txt', '正在監聽 Client.txt', 'Client.txt 감시 중')
      default: return t('Client.txt is temporarily unavailable.', '暂时无法读取 Client.txt。', '暫時無法讀取 Client.txt。', '일시적으로 Client.txt를 읽을 수 없습니다.')
    }
  }

  function phase() {
    switch (state()?.phase) {
      case 'running': return t('In map', '地图计时中', '地圖計時中', '지도 진행 중')
      case 'finished': return t('Map visit finished', '已离开地图', '已離開地圖', '지도 체류 종료')
      default: return t('Waiting for map entry', '等待进入地图', '等待進入地圖', '지도 입장 대기 중')
    }
  }

  return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 4, padding: 8, backgroundColor: '#101822' }}>
    <Caption value={phase()} />
    <Text style={{ color: '#f0f5ff', fontSize: 32, fontWeight: '700' }}>{formatElapsed(state()?.seconds ?? 0)}</Text>
    <Caption value={state()?.area ?? ''} />
    <Caption value={status()} />
    <ChooseClientLog t={t} />
  </View>
}

export function ChooseClientLog(props: { t: Translate; locked?: boolean; command?: 'storyGuide.pickLog' }) {
  const { t } = props
  const choosing = signal(false)
  const error = signal('')
  async function chooseLog() {
    if (choosing() || props.locked) return
    choosing.set(true)
    error.set('')
    try {
      await host.call(props.command ?? 'mapTimer.pick', null, { timeout: 0 })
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
  return <View style={{ flex: 1, alignItems: 'center', gap: 4, padding: 8, backgroundColor: '#101822' }}>
    <Caption value={phaseLabel()} />
    <Text style={{ color: '#f0f5ff', fontSize: 30, fontWeight: '700' }}>{formatElapsed(snapshot()?.seconds ?? 0)}</Text>
    <Caption value={chapter()} />
    <View style={row}>
      {chapters.map((name, index) => <Caption value={name() + ': ' + (snapshot()?.segments[index] == null ? '—' : formatElapsed(snapshot()!.segments[index]!))} />)}
    </View>
    <View style={row}>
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
    <View style={row}>
      <ChooseClientLog t={t} />
      <Action label={t('Campaign history', '开荒历史', '開荒歷史', '캠페인 기록')} disabled={busy()} onPress={props.openHistory} />
    </View>
    <If when={error() || snapshot()?.error}><Caption value={error() || snapshot()?.error || ''} /></If>
  </View>
}

interface ImportedRun {
  id: number
  status: 'completed' | 'paused' | 'running'
  totalElapsedMs: number
  segments: Array<number | null>
}

function preciseElapsed(ms: number) {
  return `${formatElapsed(Math.floor(ms / 1000))}.${String(ms % 1000).padStart(3, '0')}`
}

function CampaignHistory(props: { t: Translate; back: () => void }) {
  const { t } = props
  const runs = signal<ImportedRun[]>([])
  const selectedId = signal<number | null>(null)
  const loading = signal(true)
  const confirming = signal(false)
  const notice = signal('')
  const chapters = campaignChapters(t)
  const selected = () => runs().find(run => run.id === selectedId())
  let active = true
  cleanup(() => { active = false })

  async function getHistory(importing: boolean) {
    try {
      const entries = importing
        ? await host.call('campaignHistory.import', null, { timeout: 0 }) as ImportedRun[] | null
        : await host.call('campaignHistory.read') as ImportedRun[]
      if (!active || !entries) return
      runs.set(entries)
      selectedId.set(entries[0]?.id ?? null)
      if (importing) notice.set(t('Campaign history imported.', '开荒历史已导入。', '開荒歷史已匯入。', '캠페인 기록을 가져왔습니다.'))
    } catch (error) {
      if (active) notice.set(t('Campaign history: ', '开荒历史：', '開荒歷史：', '캠페인 기록: ') + (error instanceof Error ? error.message : String(error)))
    } finally {
      if (active) loading.set(false)
    }
  }
  void getHistory(false)

  function importHistory() {
    confirming.set(false)
    loading.set(true)
    notice.set('')
    void getHistory(true)
  }

  function statusLabel() {
    switch (selected()?.status) {
      case 'completed': return t('Completed', '已完成', '已完成', '완료')
      case 'paused': return t('Paused', '已暂停', '已暫停', '일시 정지')
      case 'running': return t('Running at last checkpoint', '检查点时仍在计时', '檢查點時仍在計時', '마지막 저장 시 진행 중')
      default: return ''
    }
  }

  return <View style={{ flex: 1, gap: 6, padding: 8, backgroundColor: '#101822' }}>
    <View style={row}>
      <Action label={t('Back to timer', '返回计时', '返回計時', '타이머로 돌아가기')} disabled={loading()} onPress={props.back} />
      <Action label={t('Import campaign.sqlite…', '导入 campaign.sqlite…', '匯入 campaign.sqlite…', 'campaign.sqlite 가져오기…')}
        disabled={loading() || confirming()} onPress={() => confirming.set(true)} />
    </View>
    <If when={notice()}><Caption value={notice()} /></If>
    <If when={confirming()} else={<>
      <If when={!runs().length && !loading()}>
        <Caption value={t('No imported campaign history.', '没有已导入的开荒历史。', '沒有已匯入的開荒歷史。', '가져온 캠페인 기록이 없습니다.')} />
      </If>
      <If when={runs().length > 0}>
        <View style={{ flex: 1, flexDirection: 'row', gap: 12 }}>
          <List each={runs()} keyExtractor={(run: ImportedRun) => String(run.id)} estimatedItemSize={36} style={{ width: 106 }}>
            {(run: () => ImportedRun) => <View style={{ paddingBottom: 4 }}>
              <Action label={`${t('Run', '轮次', '輪次', '기록')} #${run().id}`} selected={run().id === selectedId()}
                onPress={() => selectedId.set(run().id)} />
            </View>}
          </List>
          <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ gap: 3 }}>
            <If when={selected()}>
              <Text style={{ fontSize: 16, color: '#f0f5ff', fontWeight: '700' }}>{statusLabel()}</Text>
              <Caption value={`${t('Total', '总耗时', '總耗時', '전체 시간')}: ${preciseElapsed(selected()!.totalElapsedMs)}`} />
              {chapters.map((name, index) => <Caption value={name() + ': ' + (selected()!.segments[index] == null ? '—' : preciseElapsed(selected()!.segments[index]!))} />)}
            </If>
          </Scroll>
        </View>
      </If>
    </>}>
      <Caption value={t('Close Electron before selecting the database. This replaces the imported history.', '请先关闭 Electron。导入会替换已导入的历史。', '請先關閉 Electron。匯入會取代已匯入的歷史。', '먼저 Electron을 닫으세요. 가져온 기록을 교체합니다.')} />
      <View style={row}>
        <Action label={t('Confirm history import', '确认导入开荒历史', '確認匯入開荒歷史', '캠페인 기록 가져오기 확인')} onPress={importHistory} />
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

function TimerWindow(props: { t: Translate; mode: () => TimerMode }) {
  const win = currentWindow()
  const history = signal(false)
  effect(() => {
    const mode = props.mode()
    win.set({ title: timerTitle(props.t, mode) })
    if (mode !== 'campaign') history.set(false)
  })
  return <If when={props.mode() === 'campaign'} else={
    <If when={props.mode() === 'map'} else={<SystemClock t={props.t} />}><MapTimer t={props.t} /></If>
  }>
    <If when={history()} else={<CampaignTimer t={props.t} openHistory={() => history.set(true)} />}>
      <CampaignHistory t={props.t} back={() => history.set(false)} />
    </If>
  </If>
}

export function openTimerWindow(t: Translate, mode: () => TimerMode) {
  const id = 'system-clock'
  const existing = Window.get(id)
  if (existing) {
    existing.show()
    return
  }
  Window.open(() => <TimerWindow t={t} mode={mode} />, {
    id, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true,
    title: timerTitle(t, mode()),
    defaultSize: { width: 385, height: 266 },
    minSize: { width: 340, height: 244 },
    restoreBounds: true,
    activate: false,
  })
}
