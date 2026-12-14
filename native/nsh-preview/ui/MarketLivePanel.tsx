import { List, signal, Text, View } from 'nsh'
import type { MarketRealm, MonitorTaskPriority } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { MarketAlertSound, type LiveAlerts } from './MarketAlertSound'

export interface LiveListing { id: string; name: string; amount: number; currency: string; batchId?: string | null; detectedAt?: number | null }
export interface LiveOpportunity {
  id: string; batchId: string; sequence: number; detectedAt: number; verifiedAt: number; listing: LiveListing;
  league?: string;
  canVisit: boolean; visit: 'pending' | 'sent' | 'unavailable' | null;
}
interface LiveBatch { id: string; sequence: number; detectedAt: number; listingCount: number }
type RateLimitStatus = { source: 'search' | 'fetch'; code: 429 } | { source: 'websocket'; code: 1013 }
type ChangedSource = { status: 'changed'; league: string; label: string; revision: string }
type LiveSource = ChangedSource | { status: 'unavailable' | 'missing' | 'code-only' }
type TargetSelection = { realm: MarketRealm; targetId: string; label: string }
type LiveDiagnosticCode = 'connecting' | 'open' | 'authenticated' | 'auth-rejected' | 'reconnecting' | 'fetch-complete' | 'fetch-failed' | 'stopped'
interface LiveDiagnostics {
  transport: 'closed' | 'connecting' | 'open'
  authentication: 'unknown' | 'pending' | 'authenticated' | 'rejected'
  frameCount: number
  lastFrameAt: number | null
  events: Array<{ code: LiveDiagnosticCode; at: number }>
}
export interface LiveTargetState {
  id: string
  label: string
  phase: string
  priority: MonitorTaskPriority
  rateLimit?: RateLimitStatus | null
  diagnostics?: LiveDiagnostics | null
  league: string
  historyLeague?: string
  source?: LiveSource | null
  syncing?: boolean
  rows: LiveListing[]
  batches: LiveBatch[]
  opportunities: LiveOpportunity[]
  batchError: boolean
}
export type LiveTargetHistory = Pick<LiveTargetState, 'id' | 'label' | 'league' | 'historyLeague' | 'opportunities' | 'batchError'>
export interface LiveState { realm: MarketRealm; targets: LiveTargetState[]; deletedTargets: LiveTargetHistory[]; notice: string | null }

const rateLimitSources = { search: 'Search HTTP', fetch: 'Fetch HTTP', websocket: 'WebSocket' }

function liveLabel(phase: string | undefined, t: Translate): string {
  switch (phase) {
    case 'paused': return t('Live target paused', '购买目标已暂停', '購買目標已暫停', '구매 목표 일시 정지')
    case 'completed': return t('Live target completed', '购买目标已完成', '購買目標已完成', '구매 목표 완료')
    case 'connecting': return t('Connecting Live…', '正在连接 Live…', '正在連線 Live…', '실시간 연결 중…')
    case 'connected': return t('Live monitoring active', '正在监控新挂单', '正在監控新刊登', '새 매물 감시 중')
    case 'reconnecting': return t('Waiting to reconnect Live…', '等待重新连接 Live…', '等待重新連線 Live…', '재연결 대기 중…')
    case 'no-saved-search': return t('Save a search in this realm first.', '请先在本区保存搜索。', '請先在本區儲存搜尋。', '현재 서버에서 검색을 먼저 저장하세요.')
    case 'target-save-failed': return t('Purchase target could not be saved.', '无法保存购买目标。', '無法儲存購買目標。', '구매 목표를 저장할 수 없습니다.')
    case 'target-priority-failed': return t('Could not update this Live target’s priority.', '无法更新此购买目标的优先级。', '無法更新此購買目標的優先順序。', '이 구매 목표의 우선순위를 갱신할 수 없습니다.')
    case 'target-complete-failed': return t('Could not complete this Live target.', '无法将此购买目标标记为完成。', '無法將此購買目標標記為完成。', '이 구매 목표를 완료 처리할 수 없습니다.')
    case 'target-delete-failed': return t('Could not delete this purchase target.', '无法删除此购买目标。', '無法刪除此購買目標。', '이 구매 목표를 삭제할 수 없습니다.')
    case 'target-synced': return t('Saved search conditions updated.', '已同步源搜索条件。', '已同步來源搜尋條件。', '저장된 검색 조건과 동기화했습니다.')
    case 'target-sync-failed': return t('Could not sync the saved search. Original conditions were kept.', '无法同步源搜索，已保留原条件。', '無法同步來源搜尋，已保留原條件。', '저장된 검색과 동기화할 수 없어 원래 조건을 유지했습니다.')
    case 'target-limit': return t('At most five Live targets can run at once.', '最多同时运行五个购买目标。', '最多同時執行五個購買目標。', '실시간 목표는 동시에 다섯 개까지 실행할 수 있습니다.')
    case 'page-unavailable': return t('Open this realm’s marketplace page before starting Live.', '请打开本区集市页再启动监控。', '請開啟本區市集頁再啟動監控。', '감시를 시작하기 전에 현재 서버 거래소를 여세요.')
    case 'auth-required': return t('Sign in to this realm before starting Live.', '请先登录本区官网账户。', '請先登入本區官網帳號。', '먼저 현재 서버에 로그인하세요.')
    case 'invalid-search': return t('The official search is invalid. Save an updated search.', '官网搜索已失效，请保存更新后的搜索。', '官網搜尋已失效，請儲存更新的搜尋。', '공식 검색이 유효하지 않습니다. 새 검색을 저장하세요.')
    case 'fetch-failed': return t('Could not verify new listings. Live stopped.', '无法核验新挂单，监控已停止。', '無法核驗新刊登，監控已停止。', '새 매물을 확인할 수 없어 감시를 중지했습니다.')
    case 'rate-limited': return t('The marketplace limited this connection. Live stopped.', '官网限制了连接，监控已停止。', '官網限制了連線，監控已停止。', '거래소가 연결을 제한하여 감시를 중지했습니다.')
    case 'connection-failed': return t('Live connection ended. Check the page and try again.', 'Live 连接已结束，请检查官网页面后重试。', 'Live 連線已結束，請檢查官網頁面後重試。', '연결이 종료되었습니다. 거래소 페이지를 확인하세요.')
    default: return t('No Live target in this realm.', '本区暂无购买目标。', '本區暫無購買目標。', '현재 서버에 구매 목표가 없습니다.')
  }
}

export function targetActive(state: LiveTargetState | null | undefined): boolean {
  return state?.phase === 'connecting' || state?.phase === 'connected' || state?.phase === 'reconnecting'
}

export function liveActive(state: LiveState | null | undefined): boolean {
  return state?.targets.some(targetActive) ?? false
}

export function MarketLivePanel(props: { t: Translate; alerts: LiveAlerts; state: LiveState | null; unavailable: boolean;
  command: (name: string, args?: { realm: MarketRealm; targetId: string; priority?: MonitorTaskPriority; revision?: string }) => void; chooseSearch: () => void }) {
  const { t } = props
  const selected = signal('')
  const deleting = signal<TargetSelection | null>(null)
  const syncDraft = signal<(TargetSelection & { source: ChangedSource }) | null>(null)
  const targets = () => props.state?.targets ?? []
  const target = () => targets().find(item => item.id === selected()) ?? targets()[0]
  const active = () => targetActive(target())
  const completed = () => target()?.phase === 'completed'
  const source = () => target()?.source
  const changedSource = () => {
    const current = source()
    return current?.status === 'changed' ? current : null
  }
  const priorities = () => [
    { value: 'high', label: t('High', '高', '高', '높음') },
    { value: 'normal', label: t('Normal', '普通', '普通', '보통') },
    { value: 'low', label: t('Low', '低', '低', '낮음') },
  ] as const
  const label = (item: LiveTargetState) => `${item.label || t('Search', '搜索', '搜尋', '검색')} · ${item.league} · ${item.id.slice(0, 6)}`
  function selectTarget(id: string) {
    selected.set(id)
    deleting.set(null)
    syncDraft.set(null)
  }
  function requestDelete() {
    const current = target()
    if (current && props.state && !props.unavailable) {
      syncDraft.set(null)
      deleting.set({ realm: props.state.realm, targetId: current.id, label: label(current) })
    }
  }
  function confirmDelete() {
    const draft = deleting()
    if (!draft || props.unavailable || props.state?.realm !== draft.realm || target()?.id !== draft.targetId) return
    deleting.set(null)
    props.command('live-delete', { realm: draft.realm, targetId: draft.targetId })
  }
  function requestSync() {
    const current = target(), next = changedSource()
    if (!current || !next || !props.state || props.unavailable || current.syncing) return
    deleting.set(null)
    syncDraft.set({ realm: props.state.realm, targetId: current.id, label: label(current), source: next })
  }
  const canConfirmSync = (draft: TargetSelection & { source: ChangedSource }) => !props.unavailable
    && props.state?.realm === draft.realm && target()?.id === draft.targetId && !target()?.syncing
    && changedSource()?.revision === draft.source.revision
  function confirmSync() {
    const draft = syncDraft()
    if (!draft || !canConfirmSync(draft)) return
    syncDraft.set(null)
    props.command('live-sync', { realm: draft.realm, targetId: draft.targetId, revision: draft.source.revision })
  }
  function control(name: 'live-start' | 'live-stop' | 'live-complete') {
    const id = target()?.id
    if (id && props.state) props.command(name, { realm: props.state.realm, targetId: id })
  }
  function setPriority(priority: MonitorTaskPriority) {
    const current = target()
    if (current && props.state && current.priority !== priority) {
      props.command('live-set-priority', { realm: props.state.realm, targetId: current.id, priority })
    }
  }
  const rateLimitLabel = () => {
    const rateLimit = target()?.rateLimit
    return rateLimit ? `${rateLimitSources[rateLimit.source]} ${rateLimit.code}` : ''
  }
  const soundSettings = signal(false)
  const showDiagnostics = signal(false)
  const diagnosticLabel = (code: LiveDiagnosticCode) => ({
    connecting: t('Connecting', '连接中', '連線中', '연결 중'),
    open: t('Socket open', '连接已打开', '連線已開啟', '소켓 연결됨'),
    authenticated: t('Authenticated', '认证成功', '認證成功', '인증 성공'),
    'auth-rejected': t('Authentication rejected', '认证被拒绝', '認證遭拒', '인증 거부됨'),
    reconnecting: t('Reconnecting', '准备重连', '準備重新連線', '재연결 중'),
    'fetch-complete': t('Fetch complete', '挂单读取完成', '刊登讀取完成', '매물 조회 완료'),
    'fetch-failed': t('Fetch failed', '挂单读取失败', '刊登讀取失敗', '매물 조회 실패'),
    stopped: t('Stopped', '已停止', '已停止', '중지됨'),
  })[code]
  const diagnosticsSummary = () => {
    const diagnostics = target()?.diagnostics
    if (!diagnostics) return t('No connection diagnostics yet.', '暂无连接诊断。', '暫無連線診斷。', '연결 진단 정보가 없습니다.')
    const transport = { closed: t('closed', '已关闭', '已關閉', '닫힘'), connecting: t('connecting', '连接中', '連線中', '연결 중'), open: t('open', '已打开', '已開啟', '열림') }[diagnostics.transport]
    const authentication = { unknown: t('unknown', '未知', '未知', '알 수 없음'), pending: t('pending', '等待中', '等待中', '대기 중'), authenticated: t('authenticated', '已认证', '已認證', '인증됨'), rejected: t('rejected', '被拒绝', '遭拒', '거부됨') }[diagnostics.authentication]
    const last = diagnostics.lastFrameAt == null ? '—' : new Date(diagnostics.lastFrameAt).toLocaleTimeString()
    return t(`Socket: ${transport} · Auth: ${authentication} · Frames: ${diagnostics.frameCount} · Last: ${last}`,
      `连接：${transport} · 认证：${authentication} · 消息数：${diagnostics.frameCount} · 最近：${last}`,
      `連線：${transport} · 認證：${authentication} · 訊息數：${diagnostics.frameCount} · 最近：${last}`,
      `소켓: ${transport} · 인증: ${authentication} · 메시지: ${diagnostics.frameCount} · 최근: ${last}`)
  }
  const batchLabel = (batch: LiveBatch) => t(
    `Batch ${batch.sequence}: ${batch.listingCount} verified`, `批次 ${batch.sequence}：已核验 ${batch.listingCount} 条`,
    `批次 ${batch.sequence}：已核實 ${batch.listingCount} 筆`, `배치 ${batch.sequence}: ${batch.listingCount}개 확인`,
  )
  return <View style={{ gap: 10 }}>
    <View style={{ gap: 4 }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('Purchase targets', '购买目标', '購買目標', '구매 목표')}</Text>
      <Caption color="#a79a80" value={t('Monitor saved searches for newly verified listings.', '监控已保存搜索，及时发现新核验的挂单。', '監控已儲存搜尋，及時發現新核實的刊登。', '저장된 검색에서 새로 확인된 매물을 감시합니다.')} />
    </View>
    <View style={{ ...row, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#181914' }}>
      <Action label={t('Use saved search for Live target', '用已保存搜索创建购买目标', '用已儲存搜尋建立購買目標', '저장한 검색으로 구매 목표 만들기')}
        disabled={props.unavailable} onPress={() => props.command('live-create')} />
      <Action label={t('Choose a saved search for Live', '选择已保存的搜索', '選擇已儲存搜尋', '저장된 검색 선택')}
        disabled={props.unavailable} onPress={props.chooseSearch} />
      <Action label={t('Live alert settings', 'Live 提醒设置', 'Live 提醒設定', '실시간 알림 설정')}
        selected={soundSettings()} onPress={() => soundSettings.set(!soundSettings())} />
    </View>
    <If when={soundSettings()}><MarketAlertSound t={t} alerts={props.alerts} /></If>
    <If when={targets().length > 1}>
      <List each={targets()} keyExtractor={(item: LiveTargetState) => item.id} estimatedItemSize={58} style={{ height: Math.min(targets().length, 3) * 58 }}>
        {(item: () => LiveTargetState) => <View style={{ ...row, padding: 6, marginBottom: 4, borderWidth: 1, borderColor: target()?.id === item().id ? '#967846' : '#403b2e', backgroundColor: '#191a15' }}>
          <Action label={label(item())} accessibilityLabel={t('Select Live target', '选择购买目标', '選擇購買目標', '구매 목표 선택') + ': ' + label(item())}
            selected={target()?.id === item().id} onPress={() => selectTarget(item().id)} />
          <Caption color={targetActive(item()) ? '#9fc497' : '#a79a80'} value={liveLabel(item().phase, t)} />
        </View>}
      </List>
    </If>
    <View style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#514433', backgroundColor: '#1a1b15' }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <Text style={{ color: '#dfc995', fontSize: 14 }}>{target() ? label(target()!) : t('No target selected', '未选择购买目标', '未選擇購買目標', '선택한 구매 목표가 없습니다')}</Text>
        <Caption color={active() ? '#9fc497' : '#b7aa91'} value={liveLabel(target()?.phase, t)} />
      </View>
      <If when={target()}>
        <View style={row}>
          <Caption value={t('Live target priority', '购买目标优先级', '購買目標優先順序', '구매 목표 우선순위')} />
          {priorities().map(({ value, label }) => <Action label={label}
            accessibilityLabel={t(`Set Live priority: ${label}`, `设置优先级：${label}`, `設定優先順序：${label}`, `우선순위 설정: ${label}`)}
            disabled={props.unavailable || target()?.priority === value} selected={target()?.priority === value} onPress={() => setPriority(value)} />)}
        </View>
      </If>
      <View style={row}>
        <Action label={t('Start Live', '开始监控', '開始監控', '감시 시작')}
          disabled={props.unavailable || active() || completed() || !target()} onPress={() => control('live-start')} />
        <Action label={t('Stop Live', '停止监控', '停止監控', '감시 중지')}
          disabled={!active()} onPress={() => control('live-stop')} />
        <Action label={t('Complete target', '完成目标', '完成目標', '목표 완료')}
          disabled={props.unavailable || completed() || !target()} onPress={() => control('live-complete')} />
        <Action label={t('Delete target…', '删除目标…', '刪除目標…', '목표 삭제…')}
          disabled={props.unavailable || !target() || !!deleting()} onPress={requestDelete} />
      </View>
    </View>
    <If when={deleting()}>
      <View style={{ gap: 5 }}>
        <Caption value={t('Delete this purchase target?', '删除这个购买目标？', '刪除這個購買目標？', '이 구매 목표를 삭제할까요?')} />
        <Caption value={deleting()?.label ?? ''} />
        <Caption value={t('This stops monitoring for the selected target. Your saved search and opportunity history will be kept.',
          '删除会停止监控该目标，并保留保存搜索和机会历史。', '刪除會停止監控該目標，並保留已儲存搜尋和機會歷史。',
          '선택한 목표의 감시가 중지됩니다. 저장된 검색과 기회 기록은 유지됩니다.')} />
        <View style={row}>
          <Action label={t('Confirm delete target', '确认删除目标', '確認刪除目標', '목표 삭제 확인')}
            disabled={props.unavailable || props.state?.realm !== deleting()?.realm || target()?.id !== deleting()?.targetId}
            onPress={confirmDelete} />
          <Action label={t('Cancel target deletion', '取消删除目标', '取消刪除目標', '목표 삭제 취소')}
            onPress={() => deleting.set(null)} />
        </View>
      </View>
    </If>
    <If when={target()}>
      <Action label={t('Connection diagnostics', '连接诊断', '連線診斷', '연결 진단')}
        selected={showDiagnostics()} onPress={() => showDiagnostics.set(!showDiagnostics())} />
    </If>
    <If when={showDiagnostics() && target()}>
      <Caption value={diagnosticsSummary()} />
      {(target()?.diagnostics?.events ?? []).slice(-4).map(event =>
        <Caption value={`${new Date(event.at).toLocaleTimeString()} · ${diagnosticLabel(event.code)}`} />)}
    </If>
    <If when={props.state?.notice}><Caption value={liveLabel(props.state?.notice ?? undefined, t)} /></If>
    <If when={target()?.syncing}>
      <Caption value={t('Checking the new Live connection…', '正在核验新条件的 Live 连接…', '正在核實新條件的 Live 連線…', '새 조건의 실시간 연결 확인 중…')} />
    </If>
    <If when={changedSource() && !target()?.syncing}>
      <View style={row}>
        <Caption value={t('The saved search has new conditions.', '源搜索条件已变化。', '來源搜尋條件已變更。', '저장된 검색 조건이 변경되었습니다.')} />
        <Action label={t('Sync saved search…', '同步源搜索…', '同步來源搜尋…', '저장된 검색 동기화…')}
          disabled={props.unavailable || !!syncDraft()} onPress={requestSync} />
      </View>
    </If>
    <If when={source()?.status === 'code-only'}>
      <Caption value={t('The source has only a search code. Existing Live conditions were kept.', '源搜索只有搜索码，已保留现有监控条件。', '來源搜尋只有搜尋碼，已保留現有監控條件。', '원본에 검색 코드만 있어 기존 감시 조건을 유지했습니다.')} />
    </If>
    <If when={source()?.status === 'missing' || source()?.status === 'unavailable'}>
      <Caption value={t('The source saved search is unavailable. Existing Live conditions were kept.', '源搜索不可用，已保留现有监控条件。', '來源搜尋無法使用，已保留現有監控條件。', '원본 검색을 사용할 수 없어 기존 감시 조건을 유지했습니다.')} />
    </If>
    <If when={syncDraft()}>
      <View style={{ gap: 5 }}>
        <Caption value={t('Use the updated conditions for this target?', '用新条件更新此购买目标？', '要用新條件更新此購買目標嗎？', '이 목표에 새 조건을 적용할까요?')} />
        <Caption value={`${syncDraft()?.label ?? ''} → ${syncDraft()?.source.label || t('Search', '搜索', '搜尋', '검색')} · ${syncDraft()?.source.league ?? ''}`} />
        <Caption value={t('A running target reconnects. Paused or completed targets stay stopped.', '运行中的目标会重新连接，暂停或已完成的目标不会启动。', '執行中的目標會重新連線，暫停或已完成的目標不會啟動。', '실행 중인 목표는 다시 연결되며 일시 정지 또는 완료된 목표는 시작되지 않습니다.')} />
        <View style={row}>
          <Action label={t('Confirm sync', '确认同步', '確認同步', '동기화 확인')}
            disabled={!syncDraft() || !canConfirmSync(syncDraft()!)} onPress={confirmSync} />
          <Action label={t('Cancel sync', '取消同步', '取消同步', '동기화 취소')} onPress={() => syncDraft.set(null)} />
        </View>
      </View>
    </If>
    <If when={rateLimitLabel()}><Caption value={rateLimitLabel()} /></If>
    <If when={target()?.batchError}>
      <Caption value={t('Could not read or save this target’s Live batches.', '无法读取或保存此目标的监控批次。', '無法讀取或儲存此目標的監控批次。', '이 목표의 실시간 배치를 읽거나 저장할 수 없습니다.')} />
    </If>
    <If when={!!target()?.batches.length}>
      <Text style={{ color: '#dfc995', fontSize: 14 }}>{t('Recent Live batches', '最近监控批次', '最近監控批次', '최근 실시간 배치')}</Text>
      <List each={target()?.batches ?? []} keyExtractor={(batch: LiveBatch) => batch.id} estimatedItemSize={38} style={{ height: 80 }}>
        {(batch: () => LiveBatch) => <View style={{ ...row, paddingHorizontal: 8, paddingVertical: 5, borderBottomWidth: 1, borderColor: '#36362b', backgroundColor: '#181914' }}>
          <Caption value={batchLabel(batch())} />
          <Caption color="#9e927c" value={new Date(batch().detectedAt).toLocaleTimeString()} />
        </View>}
      </List>
    </If>
    <If when={!!target()?.rows.length}>
      <Text style={{ color: '#dfc995', fontSize: 14 }}>{t('Verified new listings', '已核验的新挂单', '已核驗的新刊登', '확인된 새 매물') + ': ' + target()?.rows.length}</Text>
      <List each={target()?.rows ?? []} keyExtractor={(item: LiveListing) => item.id} estimatedItemSize={38} style={{ height: 118 }}>
        {(item: () => LiveListing) => <View style={{ paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: '#36362b', backgroundColor: '#181914' }}>
          <Caption value={item().name + ' · ' + item().amount + ' ' + item().currency} />
        </View>}
      </List>
    </If>
  </View>
}
