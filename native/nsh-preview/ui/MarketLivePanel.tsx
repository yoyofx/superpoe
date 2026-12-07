import { List, signal, View } from 'nsh'
import type { MarketRealm, MonitorTaskPriority } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { MarketAlertSound } from './MarketAlertSound'

declare const __SUPERPOE_NSH_WINDOWS__: boolean

export interface LiveListing { id: string; name: string; amount: number; currency: string; batchId?: string | null; detectedAt?: number | null }
export interface LiveOpportunity {
  id: string; batchId: string; sequence: number; detectedAt: number; verifiedAt: number; listing: LiveListing;
  canVisit: boolean; visit: 'pending' | 'sent' | 'unavailable' | null;
}
interface LiveBatch { id: string; sequence: number; detectedAt: number; listingCount: number }
type RateLimitStatus = { source: 'search' | 'fetch'; code: 429 } | { source: 'websocket'; code: 1013 }
export interface LiveTargetState {
  id: string
  label: string
  phase: string
  priority: MonitorTaskPriority
  rateLimit?: RateLimitStatus | null
  league: string
  rows: LiveListing[]
  batches: LiveBatch[]
  opportunities: LiveOpportunity[]
  batchError: boolean
}
export interface LiveState { realm: MarketRealm; targets: LiveTargetState[]; notice: string | null }

const rateLimitSources = { search: 'Search HTTP', fetch: 'Fetch HTTP', websocket: 'WebSocket' }

function liveLabel(phase: string | undefined, t: Translate): string {
  switch (phase) {
    case 'paused': return t('Live target paused', '购买目标已暂停', '購買目標已暫停', '구매 목표 일시 정지')
    case 'connecting': return t('Connecting Live…', '正在连接 Live…', '正在連線 Live…', '실시간 연결 중…')
    case 'connected': return t('Live monitoring active', '正在监控新挂单', '正在監控新刊登', '새 매물 감시 중')
    case 'reconnecting': return t('Waiting to reconnect Live…', '等待重新连接 Live…', '等待重新連線 Live…', '재연결 대기 중…')
    case 'no-saved-search': return t('Save a search in this realm first.', '请先在本区保存搜索。', '請先在本區儲存搜尋。', '현재 서버에서 검색을 먼저 저장하세요.')
    case 'target-save-failed': return t('Purchase target could not be saved.', '无法保存购买目标。', '無法儲存購買目標。', '구매 목표를 저장할 수 없습니다.')
    case 'target-priority-failed': return t('Could not update this Live target’s priority.', '无法更新此购买目标的优先级。', '無法更新此購買目標的優先順序。', '이 구매 목표의 우선순위를 갱신할 수 없습니다.')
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

export function MarketLivePanel(props: { t: Translate; state: LiveState | null; unavailable: boolean;
  command: (name: string, args?: { realm: MarketRealm; targetId: string; priority?: MonitorTaskPriority }) => void; chooseSearch: () => void }) {
  const { t } = props
  const selected = signal('')
  const targets = () => props.state?.targets ?? []
  const target = () => targets().find(item => item.id === selected()) ?? targets()[0]
  const active = () => targetActive(target())
  const priorities = () => [
    { value: 'high', label: t('High', '高', '高', '높음') },
    { value: 'normal', label: t('Normal', '普通', '普通', '보통') },
    { value: 'low', label: t('Low', '低', '低', '낮음') },
  ] as const
  const label = (item: LiveTargetState) => `${item.label || t('Search', '搜索', '搜尋', '검색')} · ${item.league} · ${item.id.slice(0, 6)}`
  function control(name: 'live-start' | 'live-stop') {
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
  const batchLabel = (batch: LiveBatch) => t(
    `Batch ${batch.sequence}: ${batch.listingCount} verified`, `批次 ${batch.sequence}：已核验 ${batch.listingCount} 条`,
    `批次 ${batch.sequence}：已核實 ${batch.listingCount} 筆`, `배치 ${batch.sequence}: ${batch.listingCount}개 확인`,
  )
  return <View style={{ gap: 5 }}>
    <View style={row}>
      <Action label={t('Use saved search for Live target', '用已保存搜索创建购买目标', '用已儲存搜尋建立購買目標', '저장한 검색으로 구매 목표 만들기')}
        disabled={props.unavailable} onPress={() => props.command('live-create')} />
      <Action label={t('Choose a saved search for Live', '选择已保存的搜索', '選擇已儲存搜尋', '저장된 검색 선택')}
        disabled={props.unavailable} onPress={props.chooseSearch} />
      <If when={__SUPERPOE_NSH_WINDOWS__}>
        <Action label={t('Live sound settings', 'Live 提示音设置', 'Live 提示音設定', '실시간 알림음 설정')}
          selected={soundSettings()} onPress={() => soundSettings.set(!soundSettings())} />
      </If>
    </View>
    <If when={soundSettings()}><MarketAlertSound t={t} /></If>
    <If when={targets().length > 1}>
      <List each={targets()} keyExtractor={(item: LiveTargetState) => item.id} estimatedItemSize={38} style={{ height: 84 }}>
        {(item: () => LiveTargetState) => <View style={row}>
          <Action label={label(item())} accessibilityLabel={t('Select Live target', '选择购买目标', '選擇購買目標', '구매 목표 선택') + ': ' + label(item())}
            selected={target()?.id === item().id} onPress={() => selected.set(item().id)} />
          <Caption value={liveLabel(item().phase, t)} />
        </View>}
      </List>
    </If>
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
        disabled={props.unavailable || active() || !target()} onPress={() => control('live-start')} />
      <Action label={t('Stop Live', '停止监控', '停止監控', '감시 중지')}
        disabled={!active()} onPress={() => control('live-stop')} />
      <Caption value={target() ? label(target()!) : ''} />
    </View>
    <Caption value={liveLabel(target()?.phase, t)} />
    <If when={props.state?.notice}><Caption value={liveLabel(props.state?.notice ?? undefined, t)} /></If>
    <If when={rateLimitLabel()}><Caption value={rateLimitLabel()} /></If>
    <If when={target()?.batchError}>
      <Caption value={t('Could not read or save this target’s Live batches.', '无法读取或保存此目标的监控批次。', '無法讀取或儲存此目標的監控批次。', '이 목표의 실시간 배치를 읽거나 저장할 수 없습니다.')} />
    </If>
    <If when={!!target()?.batches.length}>
      <Caption value={t('Recent Live batches', '最近监控批次', '最近監控批次', '최근 실시간 배치')} />
      <List each={target()?.batches ?? []} keyExtractor={(batch: LiveBatch) => batch.id} estimatedItemSize={24} style={{ height: 54 }}>
        {(batch: () => LiveBatch) => <View style={row}>
          <Caption value={batchLabel(batch())} />
          <Caption value={new Date(batch().detectedAt).toLocaleTimeString()} />
        </View>}
      </List>
    </If>
    <If when={!!target()?.rows.length}>
      <Caption value={t('Verified new listings', '已核验的新挂单', '已核驗的新刊登', '확인된 새 매물') + ': ' + target()?.rows.length} />
      <List each={target()?.rows ?? []} keyExtractor={(item: LiveListing) => item.id} estimatedItemSize={23} style={{ height: 74 }}>
        {(item: () => LiveListing) => <Caption value={item().name + ' · ' + item().amount + ' ' + item().currency} />}
      </List>
    </If>
  </View>
}
