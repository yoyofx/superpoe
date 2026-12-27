import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import { currentWindow } from 'nsh/desktop'
import { Action, Caption, dateLabel, row } from './controls'
import type { Translate } from './editors'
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
      case 'running': return t('Running', '计时中', '計時中', '진행 중')
      case 'paused': return t('Paused', '已暂停', '已暫停', '일시 정지')
      case 'finished': return t('Completed', '已完成', '已完成', '완료')
      case 'unavailable': return t('Unavailable', '不可用', '不可用', '사용 불가')
      default: return t('Not started', '尚未开始', '尚未開始', '시작 전')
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

  return <Scroll accessibilityLabel={t('Campaign statistics', '竞速统计', '競速統計', '캠페인 통계')}
    style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 16, padding: 20 }}>
    <View style={{ ...row, justifyContent: 'space-between' }}>
      <View style={{ gap: 4 }}><Text style={{ color: '#999999', fontSize: 10 }}>CAMPAIGN RECORDS</Text>
        <Text style={{ color: '#f1f1f1', fontSize: 23, fontWeight: 600 }}>{t('Campaign statistics', '竞速统计', '競速統計', '캠페인 통계')}</Text>
        <Caption value={t('Every completed run is a reference for the next.', '每次完成，都是下一次出发的参照。', '每次完成，都是下一次出發的參照。', '완료한 기록은 다음 도전의 기준입니다.')} />
      </View>
      <Action label={t('Refresh records', '刷新成绩', '重新整理成績', '기록 새로고침')} disabled={loading()} onPress={() => void refresh()} />
    </View>
    <View style={{ ...row, padding: 12, borderRadius: 12, backgroundColor: '#161616' }}>
      <Action label={props.enabled ? t('Disable racing', '关闭竞速', '關閉競速', '경주 끄기') : t('Enable racing', '开启竞速', '開啟競速', '경주 켜기')}
        selected={props.enabled} disabled={props.locked} onPress={props.toggle} />
      <Caption value={!props.enabled ? t('Log tracking paused', '已暂停日志追踪', '已暫停日誌追蹤', '로그 추적 일시 정지')
        : logSource() === 'unconfigured' ? t('Choose Client.txt to track chapters', '请选择 Client.txt 以跟踪章节', '請選擇 Client.txt 以追蹤章節', '장 추적을 위해 Client.txt를 선택하세요')
          : logSource() === 'unavailable' ? t('Client.txt is unavailable', '无法读取 Client.txt', '無法讀取 Client.txt', 'Client.txt를 읽을 수 없습니다')
            : t('Log tracking enabled', '已开启日志追踪', '已開啟日誌追蹤', '로그 추적 켜짐')} />
      <ChooseClientLog t={t} locked={props.locked} />
      <Action label={t('Show campaign timer', '打开开荒计时器', '開啟開荒計時器', '캠페인 타이머 열기')} disabled={props.locked} onPress={props.showTimer} />
    </View>
    <If when={error()}><Caption value={error()} color="#f0a792" /></If>
    <If when={loading()}><Caption value={t('Reading campaign records…', '正在读取竞速成绩…', '正在讀取競速成績…', '캠페인 기록을 읽는 중…')} /></If>
    <If when={timer()}>
      <View style={{ ...row, padding: 12, borderWidth: 1, borderColor: '#303030', backgroundColor: '#141414' }}>
        <Caption value={t('Current timer · ', '当前计时 · ', '目前計時 · ', '현재 타이머 · ') + phase()} />
        <If when={(timer()?.chapter ?? 0) > 0}><Caption value={chapterNames()[(timer()?.chapter ?? 1) - 1] ?? ''} /></If>
        <Text style={{ color: '#f1f1f1', fontSize: 16 }}>{duration((timer()?.seconds ?? 0) * 1000)}</Text>
        <Text style={{ color: '#999999', fontSize: 11 }}>{t('Active runs are excluded · refreshes every 5 seconds', '进行中的计时不计入成绩汇总 · 每 5 秒更新', '進行中的計時不計入成績彙總 · 每 5 秒更新', '진행 중인 기록 제외 · 5초마다 갱신')}</Text>
      </View>
    </If>
    <View style={{ ...row, gap: 0, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#333333' }}>
      {stat(t('Completed runs', '完成记录', '完成記錄', '완료 기록'), String(runs().length), t('Completed runs only', '仅统计已完成记录', '僅統計已完成記錄', '완료한 기록만 포함'))}
      {stat(t('Total time', '累计完成用时', '累計完成用時', '총 완료 시간'), duration(total()), t('All completed runs', '所有已完成记录', '所有已完成記錄', '모든 완료 기록'))}
      {stat(t('Full route best', '全章节最快', '全章節最快', '전체 경로 최고'), duration(best()), t('All six segments recorded', '六个章节均有计时', '六個章節均有計時', '여섯 구간 모두 기록'))}
      {stat(t('Full route average', '全章节平均', '全章節平均', '전체 경로 평균'), duration(average()), String(fullRuns().length) + t(' full runs', ' 场全章节', ' 場全章節', '개 전체 기록'))}
    </View>
    <Text style={{ color: '#dddddd', fontSize: 16 }}>{t('Chapter times', '章节用时', '章節用時', '장별 시간')}</Text>
    <View style={{ gap: 1, borderRadius: 12, overflow: 'hidden', backgroundColor: '#333333' }}>
      <View style={{ ...row, padding: 9, backgroundColor: '#171717' }}>
        {[t('Chapter', '章节', '章節', '장'), t('Best', '最快', '最快', '최고'), t('Average', '平均', '平均', '평균'), t('Latest', '最近一次', '最近一次', '최근'), t('Count', '记录数', '記錄數', '기록 수')].map(label => <Text style={{ flex: 1, color: '#aaaaaa', fontSize: 12 }}>{label}</Text>)}
      </View>
      {chapterStats().map(item => <View style={{ ...row, padding: 9, backgroundColor: '#111111' }}>
        {[item.name, duration(item.best), duration(item.average), duration(item.latest), String(item.count || '—')].map(value => <Text style={{ flex: 1, color: '#d2d2d2', fontSize: 12 }}>{value}</Text>)}
      </View>)}
    </View>
    <Text style={{ color: '#dddddd', fontSize: 16 }}>{t('Run history', '历史成绩', '歷史成績', '기록 내역')}</Text>
    <If when={!runs().length && !loading()}><Caption value={t('No completed runs yet.', '还没有完成记录。', '還沒有完成記錄。', '아직 완료한 기록이 없습니다.')} /></If>
    {visible().map(run => <View style={{ gap: 8, padding: 10, borderWidth: 1, borderRadius: 12, borderColor: '#333333', backgroundColor: '#111111' }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <View style={{ gap: 3 }}>
          <Caption value={t('Completed at ', '完成于 ', '完成於 ', '완료 시간 ') + dateLabel(run.completedAt, true)} />
          <Caption value={t('Run #', '记录 #', '記錄 #', '기록 #') + run.id} />
        </View>
        <Text style={{ color: fullRun(run) && run.totalElapsedMs === best() ? '#7ed6ab' : '#f1f1f1', fontSize: 14 }}>{duration(run.totalElapsedMs)}</Text>
        <Caption value={fullRun(run)
          ? t('Full route', '全章节', '全章節', '전체 경로') : t('Partial route', '部分章节', '部分章節', '일부 경로')} />
        <Action label={expanded() === run.id ? t('Collapse details', '收起章节明细', '收起章節明細', '구간 접기') : t('Expand details', '展开章节明细', '展開章節明細', '구간 펼치기')}
          accessibilityLabel={(expanded() === run.id ? t('Collapse run ', '收起记录 ', '收起記錄 ', '기록 접기 ') : t('Expand run ', '展开记录 ', '展開記錄 ', '기록 펼치기 ')) + run.id}
          onPress={() => expanded.set(expanded() === run.id ? null : run.id)} />
      </View>
      <If when={expanded() === run.id}><View style={row}>{chapterNames().map((name, index) => <Caption value={name + ' · ' + duration(run.segments[index] || null)} />)}
        <If when={run.legacyInterludeMs != null}><Caption value={t('Legacy interlude', '旧版幕间', '舊版幕間', '이전 막간') + ' · ' + duration(run.legacyInterludeMs)} /></If>
      </View>
        <Caption value={t('Started at ', '开始于 ', '開始於 ', '시작 시간 ') + dateLabel(run.startedAt, true)} />
      </If>
    </View>)}
    <If when={pageCount() > 1}><View style={row}>
      <Caption value={`${page() + 1} / ${pageCount()}`} />
      <Action label={t('Previous page', '上一页', '上一頁', '이전 페이지')} disabled={page() <= 0} onPress={() => { page.set(page() - 1); expanded.set(null) }} />
      <Action label={t('Next page', '下一页', '下一頁', '다음 페이지')} disabled={page() + 1 >= pageCount()} onPress={() => { page.set(page() + 1); expanded.set(null) }} />
    </View></If>
  </Scroll>
}
