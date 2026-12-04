import { List, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

export interface LiveListing { id: string; name: string; amount: number; currency: string }
type RateLimitStatus = { source: 'search' | 'fetch'; code: 429 } | { source: 'websocket'; code: 1013 }
export interface LiveState {
  realm: MarketRealm
  phase: string
  rateLimit?: RateLimitStatus | null
  league: string | null
  rows: LiveListing[]
}

const rateLimitSources = { search: 'Search HTTP', fetch: 'Fetch HTTP', websocket: 'WebSocket' }

function liveLabel(phase: string | undefined, t: Translate): string {
  switch (phase) {
    case 'paused': return t('Live target paused', '购买目标已暂停', '購買目標已暫停', '구매 목표 일시 정지')
    case 'connecting': return t('Connecting Live…', '正在连接 Live…', '正在連線 Live…', '실시간 연결 중…')
    case 'connected': return t('Live monitoring active', '正在监控新挂单', '正在監控新刊登', '새 매물 감시 중')
    case 'reconnecting': return t('Waiting to reconnect Live…', '等待重新连接 Live…', '等待重新連線 Live…', '재연결 대기 중…')
    case 'no-saved-search': return t('Save a search in this realm first.', '请先在本区保存搜索。', '請先在本區儲存搜尋。', '현재 서버에서 검색을 먼저 저장하세요.')
    case 'target-save-failed': return t('Purchase target could not be saved.', '无法保存购买目标。', '無法儲存購買目標。', '구매 목표를 저장할 수 없습니다.')
    case 'page-unavailable': return t('Open this realm’s marketplace page before starting Live.', '请打开本区集市页再启动监控。', '請開啟本區市集頁再啟動監控。', '감시를 시작하기 전에 현재 서버 거래소를 여세요.')
    case 'auth-required': return t('Sign in to this realm before starting Live.', '请先登录本区官网账户。', '請先登入本區官網帳號。', '먼저 현재 서버에 로그인하세요.')
    case 'invalid-search': return t('The official search is invalid. Save an updated search.', '官网搜索已失效，请保存更新后的搜索。', '官網搜尋已失效，請儲存更新的搜尋。', '공식 검색이 유효하지 않습니다. 새 검색을 저장하세요.')
    case 'fetch-failed': return t('Could not verify new listings. Live stopped.', '无法核验新挂单，监控已停止。', '無法核驗新刊登，監控已停止。', '새 매물을 확인할 수 없어 감시를 중지했습니다.')
    case 'rate-limited': return t('The marketplace limited this connection. Live stopped.', '官网限制了连接，监控已停止。', '官網限制了連線，監控已停止。', '거래소가 연결을 제한하여 감시를 중지했습니다.')
    case 'connection-failed': return t('Live connection ended. Check the page and try again.', 'Live 连接已结束，请检查官网页面后重试。', 'Live 連線已結束，請檢查官網頁面後重試。', '연결이 종료되었습니다. 거래소 페이지를 확인하세요.')
    default: return t('No Live target in this realm.', '本区暂无购买目标。', '本區暫無購買目標。', '현재 서버에 구매 목표가 없습니다.')
  }
}

export function liveActive(state: LiveState | null | undefined): boolean {
  return state?.phase === 'connecting' || state?.phase === 'connected' || state?.phase === 'reconnecting'
}

export function MarketLivePanel(props: { t: Translate; state: LiveState | null; unavailable: boolean; command: (name: string) => void }) {
  const { t } = props
  const active = () => liveActive(props.state)
  const rateLimitLabel = () => {
    const rateLimit = props.state?.rateLimit
    return rateLimit ? `${rateLimitSources[rateLimit.source]} ${rateLimit.code}` : ''
  }
  return <View style={{ gap: 5 }}>
    <View style={row}>
      <Action label={t('Use saved search for Live target', '用已保存搜索创建购买目标', '用已儲存搜尋建立購買目標', '저장한 검색으로 구매 목표 만들기')}
        disabled={props.unavailable || active()} onPress={() => props.command('live-create')} />
      <Action label={t('Start Live', '开始监控', '開始監控', '감시 시작')}
        disabled={props.unavailable || active() || !props.state?.league} onPress={() => props.command('live-start')} />
      <Action label={t('Stop Live', '停止监控', '停止監控', '감시 중지')}
        disabled={!active()} onPress={() => props.command('live-stop')} />
      <Caption value={props.state?.league ?? ''} />
    </View>
    <Caption value={liveLabel(props.state?.phase, t)} />
    <If when={rateLimitLabel()}><Caption value={rateLimitLabel()} /></If>
    <If when={!!props.state?.rows.length}>
      <Caption value={t('Verified new listings', '已核验的新挂单', '已核驗的新刊登', '확인된 새 매물') + ': ' + props.state?.rows.length} />
      <List each={props.state?.rows ?? []} keyExtractor={(item: LiveListing) => item.id} estimatedItemSize={23} style={{ height: 74 }}>
        {(item: () => LiveListing) => <Caption value={item().name + ' · ' + item().amount + ' ' + item().currency} />}
      </List>
    </If>
  </View>
}
