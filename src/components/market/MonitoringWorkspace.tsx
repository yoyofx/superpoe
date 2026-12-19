import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, BadgePercent, BellRing, CheckCircle2, CirclePause, CirclePlay, Clock3, Copy, ExternalLink, Gem,
  Moon, PanelTop, Play, Radio, ShieldCheck, SlidersHorizontal, Trash2, TriangleAlert, Volume2,
} from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { marketLiveUrl } from '@/engine/marketLiveEndpoint'
import { translateGameText, type Language } from '@/i18n/translationLoader'
import { formatUiDate, uiText, type UiMessage } from '@/i18n/uiLocale'
import { MAX_ACTIVE_PURCHASE_TARGETS, type MarketMonitoringSnapshot, type MarketOpportunity, type MarketSoundId, type MonitorLogEntry, type PurchaseTarget } from '@/types/market'

const soundOptions: Array<{ id: MarketSoundId; label: UiMessage }> = [
  { id: 'chime-rise', label: { en: 'Rising chime', 'zh-rCN': '升调铃声', 'zh-rTW': '升調鈴聲', 'ko-KR': '상승 차임' } },
  { id: 'double-beep', label: { en: 'Double beep', 'zh-rCN': '双音提示', 'zh-rTW': '雙音提示', 'ko-KR': '이중 신호음' } },
  { id: 'bell', label: { en: 'Bright bell', 'zh-rCN': '清脆钟声', 'zh-rTW': '清脆鐘聲', 'ko-KR': '밝은 벨' } },
  { id: 'digital', label: { en: 'Digital', 'zh-rCN': '数字提示', 'zh-rTW': '數位提示', 'ko-KR': '디지털' } },
  { id: 'alert', label: { en: 'Alert', 'zh-rCN': '警示提示', 'zh-rTW': '警示提示', 'ko-KR': '경고' } },
  { id: 'soft', label: { en: 'Soft', 'zh-rCN': '柔和提示', 'zh-rTW': '柔和提示', 'ko-KR': '부드러운 알림' } },
  { id: 'triple', label: { en: 'Triple tone', 'zh-rCN': '三连提示', 'zh-rTW': '三連提示', 'ko-KR': '삼중 신호음' } },
  { id: 'low-pulse', label: { en: 'Low pulse', 'zh-rCN': '低沉脉冲', 'zh-rTW': '低沉脈衝', 'ko-KR': '낮은 펄스' } },
  { id: 'bright', label: { en: 'Bright tone', 'zh-rCN': '高音提示', 'zh-rTW': '高音提示', 'ko-KR': '밝은 신호음' } },
  { id: 'warble', label: { en: 'Warble', 'zh-rCN': '起伏提示', 'zh-rTW': '起伏提示', 'ko-KR': '워블' } },
]

export function MonitoringWorkspace({ initialTargetId }: { initialTargetId?: string }) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const bridge = window.pob2Market
  const [snapshot, setSnapshot] = useState<MarketMonitoringSnapshot | null>(null)
  const [selectedTargetId, setSelectedTargetId] = useState(initialTargetId || 'all')
  const [selectedOpportunityId, setSelectedOpportunityId] = useState<string>()
  const [message, setMessage] = useState<string>()

  useEffect(() => {
    let active = true
    void bridge?.getMonitoring().then((value) => { if (active) setSnapshot(value) })
    const off = bridge?.onMonitoringChanged((value) => { if (active) setSnapshot(value) })
    return () => { active = false; off?.() }
  }, [bridge])

  const opportunities = useMemo(() => (snapshot?.opportunities || []).filter((item) => selectedTargetId === 'all' || item.targetId === selectedTargetId), [selectedTargetId, snapshot])
  const selected = opportunities.find((item) => item.id === selectedOpportunityId) || opportunities[0]
  const run = async (work: () => Promise<unknown>, success: string) => {
    try { await work(); setMessage(success) } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
  }
  const previewOverlay = async () => {
    setMessage(undefined)
    try { await bridge!.previewOpportunityOverlay() } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
  }
  if (!snapshot) return <section className="monitoring-workspace loading"><BellRing /><span>{l('Loading monitoring', '正在读取实时监控', '正在讀取即時監控', '모니터링 불러오는 중')}</span></section>

  const runtime = new Map(snapshot.targets.map((item) => [item.targetId, item]))
  const armedTargets = snapshot.purchaseTargets.filter((target) => target.status === 'armed')
  const armed = armedTargets.length
  const selectedMonitorTarget = snapshot.purchaseTargets.find((target) => target.id === selectedTargetId)
  const selectedRuntime = selectedMonitorTarget ? runtime.get(selectedMonitorTarget.id) : undefined
  const selectedWssUrl = selectedMonitorTarget
    ? marketLiveUrl(selectedMonitorTarget.search)
    : undefined
  const authenticated = armedTargets.filter((target) => isAuthenticated(runtime.get(target.id))).length
  const connectionErrors = armedTargets.filter((target) => hasConnectionError(runtime.get(target.id))).length
  const selectedTargetArmed = selectedMonitorTarget?.status === 'armed'
  const wssActive = selectedMonitorTarget ? selectedTargetArmed : armed > 0
  const wssHasError = selectedMonitorTarget ? Boolean(selectedTargetArmed && hasConnectionError(selectedRuntime)) : connectionErrors > 0
  const wssVerified = selectedMonitorTarget ? isAuthenticated(selectedRuntime) : authenticated === armed && armed > 0
  const frameCount = armedTargets.reduce((count, target) => count + (runtime.get(target.id)?.frameCount || 0), 0)
  const lastFrameAt = armedTargets.map((target) => runtime.get(target.id)?.lastFrameAt)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0]
  const displayedFrameCount = selectedMonitorTarget ? selectedRuntime?.frameCount || 0 : frameCount
  const displayedLastFrameAt = selectedMonitorTarget ? selectedRuntime?.lastFrameAt : lastFrameAt

  return <section className="monitoring-workspace">
    <header className="monitoring-toolbar">
      <div className="monitoring-heading">
        <span><Radio />{l('TRADE WATCH', '集市监视', '市集監視', '거래 모니터')}</span>
        <div className="monitoring-title-row">
          <strong>{l('Live monitoring', '实时监控', '即時監控', '실시간 모니터링')}</strong>
        </div>
      </div>
      <div className="monitoring-purpose-banner" role="note"><BadgePercent /><span>{l(
        'Monitor your market criteria to catch matching listings early and find bargains; check price and status, then decide whether to visit the hideout.',
        '监听你设置的集市条件，尽早发现匹配的新挂单，助你捡漏；查看价格与状态后，由你决定是否前往藏身处。',
        '監聽你設定的市集條件，儘早發現符合的新掛單，助你撿漏；查看價格與狀態後，由你決定是否前往藏身處。',
        '설정한 거래소 조건을 계속 추적해 새 매물을 빠르게 찾아 득템 기회를 잡으세요. 가격과 상태를 확인한 뒤 은신처 방문 여부를 직접 결정할 수 있습니다.',
      )}</span></div>
      <div className="monitoring-overview" aria-label={l('Monitoring overview', '监控概览', '監控概覽', '모니터링 개요')}>
        <div className="monitor-overview-stat"><ShieldCheck /><span><strong>{authenticated}<i>/{armed}</i></strong><small>{l('Authenticated', '鉴权通过', '驗證通過', '인증 완료')}</small></span></div>
        <div className="monitor-overview-stat"><Activity /><span><strong>{frameCount}</strong><small>{l('Frames received', '已收协议消息', '已收協定訊息', '수신 프레임')}</small></span></div>
        <div className={`monitor-overview-stat${connectionErrors ? ' has-error' : ''}`}><TriangleAlert /><span><strong>{connectionErrors}</strong><small>{l('Connection errors', '连接错误', '連線錯誤', '연결 오류')}</small></span></div>
      </div>
      <div className="monitoring-reminder-controls" role="group" aria-label={l('Reminder controls', '提醒设置', '提醒設定', '알림 설정')}>
        <div className="monitoring-reminder-row">
          <label className="monitoring-inline-toggle" title={l('Game overlay', '游戏内浮窗', '遊戲內浮窗', '게임 오버레이')}><input type="checkbox" checked={snapshot.settings.overlayEnabled} onChange={() => void bridge?.updateMonitorSettings({ overlayEnabled: !snapshot.settings.overlayEnabled })} /><span><BellRing />{l('Overlay', '浮窗', '浮窗', '오버레이')}</span></label>
          <label className="monitoring-inline-toggle" title={l('Do not disturb', '勿扰模式', '勿擾模式', '방해 금지')}><input type="checkbox" checked={snapshot.settings.doNotDisturb} onChange={() => void bridge?.updateMonitorSettings({ doNotDisturb: !snapshot.settings.doNotDisturb })} /><span><Moon />{l('DND', '勿扰', '勿擾', '방해 금지')}</span></label>
          <label className="monitoring-inline-sound"><span>{l('Sound', '提示音', '提示音', '알림음')}</span><select value={snapshot.settings.soundId} onChange={(event) => void bridge?.updateMonitorSettings({ soundId: event.target.value as MarketSoundId })}>{soundOptions.map((option) => <option key={option.id} value={option.id}>{option.label[lang]}</option>)}</select></label>
        </div>
        <div className="monitoring-reminder-row">
          <div className="monitoring-inline-volume"><button className={snapshot.settings.soundEnabled ? 'active' : ''} aria-pressed={snapshot.settings.soundEnabled} aria-label={snapshot.settings.soundEnabled ? l('Disable sound', '关闭提示音', '關閉提示音', '알림음 끄기') : l('Enable sound', '开启提示音', '開啟提示音', '알림음 켜기')} onClick={() => void bridge?.updateMonitorSettings({ soundEnabled: !snapshot.settings.soundEnabled })}><Volume2 /></button><input aria-label={l('Sound volume', '提示音量', '提示音量', '알림음 볼륨')} type="range" min="0" max="1" step="0.05" value={snapshot.settings.soundVolume} onChange={(event) => void bridge?.updateMonitorSettings({ soundVolume: Number(event.target.value) })} /><button onClick={() => void bridge?.previewMonitorSound()} title={l('Preview sound', '试听提示音', '試聽提示音', '알림음 미리 듣기')} aria-label={l('Preview sound', '试听提示音', '試聽提示音', '알림음 미리 듣기')}><Play /></button></div>
          <button className="monitoring-overlay-preview" onClick={() => void previewOverlay()} title={l('Preview the in-game overlay', '预览游戏内浮窗', '預覽遊戲內浮窗', '게임 오버레이 미리 보기')} aria-label={l('Preview overlay', '预览浮窗', '預覽浮窗', '오버레이 미리 보기')}><PanelTop /><span>{l('Preview overlay', '预览浮窗', '預覽浮窗', '오버레이 미리 보기')}</span></button>
        </div>
      </div>
    </header>
    {message && <div className="monitoring-notice" role="status">{message}</div>}
    <section className={`monitoring-wss-panel${wssActive ? ' has-active' : ''}${displayedFrameCount > 0 ? ' has-frames' : ''}${selectedMonitorTarget ? ' has-selected-target' : ''}${wssHasError ? ' has-error' : wssVerified ? ' is-verified' : ''}`}>
      <div className="wss-overview">
        <div className="wss-overview-identity">
          <span className="wss-panel-mark"><Radio /></span>
          <span className="wss-panel-heading"><strong>{l('WSS subscription', 'WSS 订阅链路', 'WSS 訂閱鏈路', 'WSS 구독')}</strong><small>{selectedMonitorTarget ? selectedMonitorTarget.name : l('Live state from each WebSocket connection', '状态来自各监控项的实时 WebSocket 事件', '狀態來自各監控項的即時 WebSocket 事件', '각 WebSocket 연결의 실시간 상태')}</small></span>
        </div>
        <div className="wss-overview-state">
          <span className={`wss-summary-state${selectedRuntime ? ` ${runtimeTone(selectedRuntime, selectedMonitorTarget!.status)}` : ''}`}>{selectedMonitorTarget
            ? runtimeLabel(selectedRuntime, selectedMonitorTarget.status, lang)
            : connectionErrors
            ? l(`${connectionErrors} connection errors`, `${connectionErrors} 项连接错误`, `${connectionErrors} 項連線錯誤`, `연결 오류 ${connectionErrors}개`)
            : armed === 0 ? l('No active subscriptions', '没有启用中的订阅', '沒有啟用中的訂閱', '활성 구독 없음')
              : l(`${authenticated}/${armed} authenticated`, `${authenticated}/${armed} 项鉴权通过`, `${authenticated}/${armed} 項驗證通過`, `${authenticated}/${armed} 인증 완료`)}</span>
          {selectedRuntime && selectedMonitorTarget && <span className="wss-selected-meta">{transportLabel(selectedRuntime, selectedMonitorTarget.status, lang)} · {authenticationLabel(selectedRuntime, selectedMonitorTarget.status, lang)}</span>}
        </div>
        <div className="wss-overview-telemetry">
          <span className="wss-summary-frames"><Activity />{displayedFrameCount}<small>{l('frames', '条消息', '則訊息', '프레임')}</small></span>
          <span className="wss-summary-last">{displayedLastFrameAt ? `${l('Last frame', '最近收帧', '最近收幀', '마지막 프레임')} ${formatUiDate(displayedLastFrameAt, lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : l('No frames received yet', '尚未收到协议消息', '尚未收到協定訊息', '아직 프레임을 받지 못함')}</span>
          {selectedMonitorTarget && selectedWssUrl && <button className="wss-copy-address" onClick={async () => {
            try { await navigator.clipboard.writeText(selectedWssUrl); setMessage(l('WSS address copied', 'WSS 地址已复制', 'WSS 位址已複製', 'WSS 주소 복사됨')) }
            catch { setMessage(l('Could not copy WSS address', '无法复制 WSS 地址', '無法複製 WSS 位址', 'WSS 주소를 복사할 수 없음')) }
          }} title={l('Copy WSS address', '复制 WSS 地址', '複製 WSS 位址', 'WSS 주소 복사')} aria-label={l('Copy WSS address', '复制 WSS 地址', '複製 WSS 位址', 'WSS 주소 복사')}><Copy /></button>}
        </div>
      </div>
    </section>
    <div className="monitoring-layout">
      <aside className="target-pane">
        <header>
          <button className={`target-pane-all-filter${selectedTargetId === 'all' ? ' selected' : ''}${snapshot.opportunities.length ? ' has-opportunities' : ''}`} onClick={() => setSelectedTargetId('all')} aria-pressed={selectedTargetId === 'all'}>
            <span className="target-pane-wave" aria-hidden="true"><BellRing /><i /><i /></span>
            <strong>{l('Monitoring targets', '监控项', '監控項', '모니터링 항목')}</strong>
            <small>{l(`All opportunities · ${snapshot.opportunities.length} items`, `全部机会 · ${snapshot.opportunities.length} 个机会`, `所有機會 · ${snapshot.opportunities.length} 個機會`, `모든 기회 · ${snapshot.opportunities.length}개 기회`)}</small>
            <span className="target-pane-active-count">{l(`${armed}/${MAX_ACTIVE_PURCHASE_TARGETS} active`, `${armed}/${MAX_ACTIVE_PURCHASE_TARGETS} 启用`, `${armed}/${MAX_ACTIVE_PURCHASE_TARGETS} 啟用`, `${armed}/${MAX_ACTIVE_PURCHASE_TARGETS} 활성`)}</span>
          </button>
        </header>
        <div className="target-pane-list">
          {snapshot.purchaseTargets.map((target) => <TargetRow key={target.id} target={target} runtime={runtime.get(target.id)} pending={runtime.get(target.id)?.pendingOpportunityCount || 0} selected={selectedTargetId === target.id} language={lang} onSelect={() => setSelectedTargetId(target.id)} onRun={run} />)}
          {!snapshot.purchaseTargets.length && <div className="target-pane-empty"><BellRing /><p>{l('Add a search from the market to begin monitoring.', '从集市添加搜索条件以开始监控。', '從市集新增搜尋條件以開始監控。', '거래소에서 검색을 추가해 모니터링을 시작하세요.')}</p></div>}
        </div>
      </aside>
      <section className="opportunity-center">
        <header><span><strong>{l('Recent opportunities', '最新机会', '最新機會', '최근 기회')}</strong><small>{l('New listings from your live searches', '来自实时搜索的新挂单', '來自即時搜尋的新掛單', '실시간 검색의 새 매물')}</small></span><em>{opportunities.length}</em></header>
        <div className="opportunity-layout">
          <div className="opportunity-list">
            {opportunities.map((item) => <button key={item.id} className={`status-${item.status}${selected?.id === item.id ? ' selected' : ''}`} onClick={() => setSelectedOpportunityId(item.id)}>
              <span className="opportunity-item-art">{item.item?.iconUrl && <img src={item.item.iconUrl} alt="" loading="lazy" />}<Gem /></span>
              <span className="opportunity-item-copy"><strong>{localizeItem(item.item?.name || item.item?.baseType, lang) || l('Fetching listing', '正在获取挂单', '正在取得掛單', '매물 가져오는 중')}</strong><small>{targetName(snapshot.purchaseTargets, item.targetId, lang)} · {formatUiDate(item.detectedAt, lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small></span>
              <span className="opportunity-item-meta"><strong>{item.item?.price || l('No price', '未标价', '未標價', '가격 없음')}</strong><small className={`status-${item.status}`}>{statusLabel(item.status, lang)}</small></span>
            </button>)}
            {!opportunities.length && <div className="opportunity-empty"><Clock3 /><strong>{snapshot.globalPaused ? l('Monitoring paused', '实时监控已暂停', '即時監控已暫停', '모니터링 일시 중지됨') : l('Waiting for Live listings', '等待新的 Live 挂单', '等待新的 Live 掛單', '새 Live 매물 대기 중')}</strong><small>{l('No matching listings have arrived', '暂时没有收到符合条件的新挂单', '暫時沒有收到符合條件的新掛單', '조건에 맞는 새 매물이 아직 없습니다')}</small></div>}
          </div>
          <OpportunityDetail opportunity={selected} target={snapshot.purchaseTargets.find((target) => target.id === selected?.targetId)} language={lang} onAttempt={(id) => void run(async () => {
            const result = await bridge!.attemptMonitorOpportunity(id)
            if (result !== 'attempted') throw new Error(result === 'game-offline' ? l('The game is not online', '游戏未在线，请登录角色后再试', '遊戲未在線，請登入角色後再試', '게임이 온라인 상태가 아닙니다') : result === 'unavailable' ? l('The listing may be unavailable', '挂单可能已经失效', '掛單可能已失效', '매물을 사용할 수 없을 수 있습니다') : result === 'login-required' ? l('Trade login is required', '交易站登录已失效，请重新登录', '交易站登入已失效，請重新登入', '거래소 로그인이 필요합니다') : result === 'rate-limited' ? l('Too many requests; try again shortly', '请求过于频繁，请稍后重试', '請求過於頻繁，請稍後重試', '요청이 너무 많습니다. 잠시 후 다시 시도하세요') : l('Request failed', '请求失败，请检查登录状态', '請求失敗，請檢查登入狀態', '요청 실패'))
          }, l('Hideout request sent', '已发送藏身处请求，不代表购买成功', '已傳送藏身處請求，不代表購買成功', '은신처 요청을 보냈습니다'))}/>
        </div>
      </section>
      <aside className="monitoring-status-pane">
        <header className="monitoring-status-terminal-header">
          <span><i />{l('Live protocol terminal', '实时协议终端', '即時協定終端', '실시간 프로토콜 터미널')}</span>
          {!selectedMonitorTarget && <small className="monitoring-status-terminal-hint"><Radio /><span>{snapshot.purchaseTargets.length
            ? l('ALL TARGETS', '全部监控项', '所有監控項', '전체 모니터링 항목')
            : l('NO TARGETS', '暂无监控项', '尚無監控項', '모니터링 항목 없음')}</span></small>}
          <small className="monitoring-status-terminal-protocol">WSS</small>
        </header>
        {selectedMonitorTarget
          ? <WssTargetStatus target={selectedMonitorTarget} runtime={selectedRuntime} language={lang} onCopy={async (url) => {
            try { await navigator.clipboard.writeText(url); setMessage(l('WSS address copied', 'WSS 地址已复制', 'WSS 位址已複製', 'WSS 주소 복사됨')) }
            catch { setMessage(l('Could not copy WSS address', '无法复制 WSS 地址', '無法複製 WSS 位址', 'WSS 주소를 복사할 수 없음')) }
          }} />
          : <WssAllTargetsLog runtimeTargets={snapshot.targets} purchaseTargets={snapshot.purchaseTargets} language={lang} />}
      </aside>
    </div>
  </section>
}

function WssAllTargetsLog({ runtimeTargets, purchaseTargets, language }: { runtimeTargets: MarketMonitoringSnapshot['targets']; purchaseTargets: PurchaseTarget[]; language: Language }) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  const logContainer = useRef<HTMLDivElement>(null)
  const targetNames = new Map(purchaseTargets.map((target) => [target.id, target.name]))
  const logs = runtimeTargets.flatMap((runtime) => (runtime.logs || []).map((entry) => ({ targetId: runtime.targetId, entry })))
    .sort((left, right) => Date.parse(left.entry.at) - Date.parse(right.entry.at))
    .slice(-80)
  const latestLogId = logs[logs.length - 1]?.entry.id
  useEffect(() => {
    const container = logContainer.current
    if (container) container.scrollTop = container.scrollHeight
  }, [latestLogId])
  return <div className="wss-all-targets">
    <div className={`wss-terminal-log${logs.length ? '' : ' is-empty'}`} ref={logContainer} role="log" aria-live="polite" aria-relevant="additions">
      {!purchaseTargets.length
        ? <div className="wss-terminal-log-empty">{l('SYSTEM: No monitoring targets configured.', '系统：尚未添加监控项。', '系統：尚未新增監控項。', 'SYSTEM: 모니터링 항목이 없습니다.')}</div>
        : !logs.length
          ? <div className="wss-terminal-log-empty">{l('SYSTEM: Waiting for WebSocket events...', '系统：等待 WebSocket 事件…', '系統：等待 WebSocket 事件…', 'SYSTEM: WebSocket 이벤트 대기 중...')}</div>
          : logs.map(({ targetId, entry }) => <div className={`wss-terminal-log-line ${entry.level}`} key={`${targetId}:${entry.id}`}>
            <time>{formatUiDate(entry.at, language, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
            <span>{entry.level.toUpperCase()}</span>
            <code>[{targetNames.get(targetId) || targetId.slice(0, 8)}] {formatMonitorLog(entry)}</code>
          </div>)}
    </div>
  </div>
}

function WssTargetStatus({ target, runtime, language, onCopy }: { target: PurchaseTarget; runtime?: MarketMonitoringSnapshot['targets'][number]; language: Language; onCopy: (url: string) => void }) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  const logContainer = useRef<HTMLDivElement>(null)
  const logs = runtime?.logs || []
  const latestLogId = logs[logs.length - 1]?.id
  const url = marketLiveUrl(target.search)
  const tone = runtimeTone(runtime, target.status)
  useEffect(() => {
    const container = logContainer.current
    if (container) container.scrollTop = container.scrollHeight
  }, [latestLogId])
  return <article className={`wss-target-card ${tone}`}>
    <header><span className="wss-target-title"><strong><span className="wss-terminal-key">{l('TARGET', '目标', '目標', '대상')}:</span> {target.name}</strong><small><span className="wss-terminal-key">{l('LEAGUE', '赛季', '賽季', '리그')}:</span> {target.search.realm === 'cn' ? l('China realm', '国服', '國服', '중국 서버') : 'Global'} · {target.search.leagueId}</small></span><span className="wss-state-label"><span className="wss-terminal-key">{l('STATE', '状态', '狀態', '상태')}:</span> {runtimeLabel(runtime, target.status, language)}</span></header>
    <div className="wss-endpoint"><small className="wss-endpoint-label">{l('Endpoint', '订阅地址', '訂閱位址', '엔드포인트')}</small><code title={url}>{url}</code><button onClick={() => onCopy(url)} title={l('Copy WSS address', '复制 WSS 地址', '複製 WSS 位址', 'WSS 주소 복사')} aria-label={l('Copy WSS address', '复制 WSS 地址', '複製 WSS 位址', 'WSS 주소 복사')}><Copy /></button></div>
    <div className={`wss-terminal-log${logs.length ? '' : ' is-empty'}`} ref={logContainer} role="log" aria-live="polite" aria-relevant="additions">
      {!logs.length && <div className="wss-terminal-log-empty">{l('Waiting for WebSocket events...', '等待 WebSocket 事件…', '等待 WebSocket 事件…', 'WebSocket 이벤트 대기 중...')}</div>}
      {logs.map((entry) => <div className={`wss-terminal-log-line ${entry.level}`} key={entry.id}>
        <time>{formatUiDate(entry.at, language, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
        <span>{entry.level.toUpperCase()}</span>
        <code>{formatMonitorLog(entry)}</code>
      </div>)}
    </div>
  </article>
}

function formatMonitorLog(entry: MonitorLogEntry): string {
  if (entry.event === 'state') {
    return [
      entry.connectionStatus && `connection=${entry.connectionStatus}`,
      entry.transportStatus && `transport=${entry.transportStatus}`,
      entry.authenticationStatus && `auth=${entry.authenticationStatus}`,
      entry.retryAttempt ? `retry=${entry.retryAttempt}` : undefined,
      entry.closeCode != null ? `close=${entry.closeCode}` : undefined,
      entry.errorCode ? `error=${entry.errorCode}` : undefined,
    ].filter(Boolean).join(' ')
  }
  if (entry.event === 'parse-error') {
    return `frame rejected reason=${entry.parseError || 'parse-error'} payload=${entry.payloadLength ?? '?'} chars`
  }
  const fields = [
    `payload=${entry.payloadLength ?? '?'} chars`,
    entry.messageKeys?.length ? `keys=[${entry.messageKeys.join(',')}]` : undefined,
    entry.auth != null ? `auth=${entry.auth}` : undefined,
    entry.count != null ? `count=${entry.count}` : undefined,
    entry.resultType && `result=${entry.resultType}${entry.resultLength != null ? `[${entry.resultLength}]` : ''}`,
    `listings=${entry.listingCount || 0}`,
    `tokens=${entry.tokenCount || 0}`,
  ].filter(Boolean)
  return `message ${fields.join(' ')}`
}

function TargetRow({ target, runtime, pending, selected, language, onSelect, onRun }: { target: PurchaseTarget; runtime?: MarketMonitoringSnapshot['targets'][number]; pending: number; selected: boolean; language: Language; onSelect: () => void; onRun: (work: () => Promise<unknown>, success: string) => Promise<void> }) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  const bridge = window.pob2Market!
  return <article className={`target-row${selected ? ' selected' : ''}`} onClick={onSelect}>
    <button className="target-row-main" type="button" aria-pressed={selected}>
      <i className={`connection-${runtimeTone(runtime, target.status)}`} /><span><strong title={target.name}>{target.name}</strong><small>{target.search.leagueId} · {runtimeLabel(runtime, target.status, language)}</small></span><em>{pending}</em>
    </button>
    <footer>
      {target.status === 'armed' ? <button onClick={(event) => { event.stopPropagation(); void onRun(() => bridge.setMonitorTarget(target.id, 'paused'), l('Target paused', '目标已暂停', '目標已暫停', '대상 일시 중지됨')) }} title={l('Pause', '暂停', '暫停', '일시 중지')}><CirclePause /></button> : target.status !== 'completed' ? <button onClick={(event) => { event.stopPropagation(); void onRun(() => bridge.setMonitorTarget(target.id, 'armed'), l('Target resumed', '目标已恢复', '目標已恢復', '대상 재개됨')) }} title={l('Resume', '恢复', '恢復', '재개')}><CirclePlay /></button> : null}
      <details className="target-priority" onClick={(event) => event.stopPropagation()}>
        <summary title={l('Opportunity priority', '机会排序优先级', '機會排序優先級', '기회 우선순위')} aria-label={l('Opportunity priority', '机会排序优先级', '機會排序優先級', '기회 우선순위')}><SlidersHorizontal /></summary>
        <label>{l('Opportunity order', '机会排序', '機會排序', '기회 순서')}<select value={target.priority} onChange={(event) => void onRun(() => bridge.setMonitorPriority(target.id, event.target.value as PurchaseTarget['priority']), l('Priority updated', '优先级已更新', '優先級已更新', '우선순위 업데이트됨'))}><option value="high">{l('High', '优先', '優先', '높음')}</option><option value="normal">{l('Normal', '普通', '普通', '보통')}</option><option value="low">{l('Low', '靠后', '靠後', '낮음')}</option></select></label>
      </details>
      {target.status !== 'completed' && <button onClick={(event) => { event.stopPropagation(); void onRun(() => bridge.setMonitorTarget(target.id, 'completed'), l('Target completed', '目标已完成', '目標已完成', '목표 완료')) }} title={l('Complete', '完成目标', '完成目標', '완료')}><CheckCircle2 /></button>}
      <button className="danger" onClick={(event) => { event.stopPropagation(); if (window.confirm(l('Delete this purchase target?', '删除此购买目标？', '刪除此購買目標？', '이 구매 대상을 삭제할까요?'))) void onRun(() => bridge.deleteMonitorTarget(target.id), l('Target deleted', '购买目标已删除', '購買目標已刪除', '대상 삭제됨')) }} title={l('Delete target', '删除目标', '刪除目標', '대상 삭제')}><Trash2 /></button>
    </footer>
  </article>
}

function OpportunityDetail({ opportunity, target, language, onAttempt }: { opportunity?: MarketOpportunity; target?: PurchaseTarget; language: Language; onAttempt: (id: string) => void }) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (opportunity?.status !== 'expired') return
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [opportunity?.id, opportunity?.status])
  if (!opportunity) return <div className="opportunity-detail empty"><BellRing /><span>{l('Select an item to inspect it', '选择一件装备查看完整词缀', '選擇一件裝備查看完整詞綴', '아이템을 선택하여 전체 속성을 확인하세요')}</span></div>
  const item = opportunity.item
  const itemName = localizeItem(item?.name || item?.baseType, language)
  const baseType = localizeItem(item?.baseType, language)
  const showBaseType = Boolean(baseType && baseType !== itemName)
  const canAttempt = ['actionable', 'expired'].includes(opportunity.status)
  const expiredAge = opportunity.status === 'expired' ? elapsedLabel(opportunity.detectedAt, now, language) : undefined
  return <article className={`opportunity-detail status-${opportunity.status}`}>
    <header className="opportunity-item-heading">
      <div className="opportunity-item-title-line">
        <strong>{itemName || l('Fetching listing', '正在获取挂单', '正在取得掛單', '매물 가져오는 중')}</strong>
        <em className="opportunity-detail-price">{item?.price || l('No price', '未标价', '未標價', '가격 없음')}</em>
      </div>
      <div className="opportunity-item-subtitle-line">
        {showBaseType && <small>{baseType}</small>}
        <div className="opportunity-item-metadata">{item?.itemLevel != null && <span>{l('Item level', '物品等级', '物品等級', '아이템 레벨')} <b>{item.itemLevel}</b></span>}{item?.quality != null && <span>{l('Quality', '品质', '品質', '퀄리티')} <b>{item.quality}%</b></span>}{item?.sockets && <span>{l('Sockets', '插槽', '插槽', '홈')} <b>{item.sockets}</b></span>}{item?.corrupted && <span className="corrupted">{l('Corrupted', '已腐化', '已汙染', '타락')}</span>}</div>
      </div>
      {item?.properties?.length ? <div className="opportunity-item-properties">{item.properties.map((property) => <span key={`${property.key}-${property.values.join('|')}`}><label>{translateGameText(property.key, language)}</label><b>{property.values.map((value) => translateGameText(value, language)).join(' · ')}</b></span>)}</div> : null}
      {item?.requirements?.length ? <div className="opportunity-item-requirements"><label>{l('Requires', '需求', '需求', '요구 사항')}:</label>{item.requirements.map((requirement) => <span key={`${requirement.key}-${requirement.values.join('|')}`}>{translateGameText(requirement.key, language)} <b>{requirement.values.map((value) => translateGameText(value, language)).join(' · ')}</b></span>)}</div> : null}
    </header>
    <div className="opportunity-modifiers">{item?.modifiers?.filter((modifier) => modifier.group !== 'rune' && !modifier.sourceTags.includes('rune')).map((modifier) => {
      const affixLabel = modifier.affixKind === 'prefix' ? l('Prefix', '前缀', '前綴', '접두어')
        : modifier.affixKind === 'suffix' ? l('Suffix', '后缀', '後綴', '접미어')
          : modifier.group === 'implicit' ? l('Implicit', '基底词缀', '基底詞綴', '고정 속성')
            : modifier.group === 'enchant' ? l('Enchant', '附魔', '附魔', '인챈트')
              : modifier.group === 'rune' ? l('Rune', '符文', '符文', '룬') : l('Modifier', '词缀', '詞綴', '속성')
      const tierLabel = modifier.tier?.rank != null ? `T${modifier.tier.rank}` : modifier.tier?.name
      return <div className={`opportunity-modifier-row ${modifier.affixKind || modifier.group}`} key={modifier.id}>
        <em><span>{affixLabel}</span>{tierLabel && <b>{tierLabel}</b>}</em>
        <span className="opportunity-modifier-text">{translateGameText(modifier.original.displayText, language)}</span>
      </div>
    })}</div>
    <footer><div className="opportunity-footer-meta"><span>{target ? `${target.name} · ` : ''}{statusLabel(opportunity.status, language)} · {formatUiDate(opportunity.detectedAt, language, { dateStyle: 'short', timeStyle: 'short' })}</span>{expiredAge && <small className="opportunity-expired-warning"><Clock3 />{l(`Detected ${expiredAge} ago · listing may be unavailable`, `已等待 ${expiredAge}，挂单可能已失效`, `已等待 ${expiredAge}，掛單可能已失效`, `${expiredAge} 전 발견 · 매물이 이미 없을 수 있습니다`)}</small>}</div><button disabled={!canAttempt} onClick={() => onAttempt(opportunity.id)} title={expiredAge ? l('This opportunity is over two minutes old. You can still try to visit the seller.', '这条机会已超过两分钟，仍可尝试前往卖家藏身处。', '這筆機會已超過兩分鐘，仍可嘗試前往賣家藏身處。', '2분 이상 지난 기회입니다. 판매자 은신처 방문을 시도할 수 있습니다.') : l('Revalidate and try to visit the seller', '重新校验挂单并尝试前往卖家藏身处', '重新驗證掛單並嘗試前往賣家藏身處', '매물을 다시 확인하고 판매자의 은신처 방문 시도')}><ExternalLink />{expiredAge ? l('Try anyway', '仍然尝试', '仍要嘗試', '계속 시도') : l('Visit hideout', '前往藏身处', '前往藏身處', '은신처 방문')}</button></footer>
  </article>
}

function isAuthenticated(runtime?: MarketMonitoringSnapshot['targets'][number]) {
  return runtime?.transportStatus === 'open' && runtime.authenticationStatus === 'authenticated' && runtime.connectionStatus === 'connected'
}

function hasConnectionError(runtime?: MarketMonitoringSnapshot['targets'][number]) {
  return runtime?.transportStatus === 'error' || Boolean(runtime?.lastErrorCode) || ['error', 'auth-required', 'invalid-search'].includes(runtime?.connectionStatus || '')
}

function runtimeTone(runtime: MarketMonitoringSnapshot['targets'][number] | undefined, targetStatus: PurchaseTarget['status']) {
  if (targetStatus !== 'armed') return targetStatus === 'completed' ? 'stopped' : 'paused'
  if (hasConnectionError(runtime)) return 'error'
  if (isAuthenticated(runtime)) return 'connected'
  if (runtime?.connectionStatus === 'reconnecting') return 'reconnecting'
  if (runtime?.transportStatus === 'connecting' || runtime?.transportStatus === 'open') return 'connecting'
  return 'unknown'
}

function runtimeLabel(runtime: MarketMonitoringSnapshot['targets'][number] | undefined, targetStatus: PurchaseTarget['status'], language: Language) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  if (targetStatus === 'completed') return l('Completed', '已完成', '已完成', '완료됨')
  if (targetStatus === 'paused') return l('Paused', '已暂停', '已暫停', '일시 중지됨')
  if (!runtime) return l('State not synced', '状态同步中', '狀態同步中', '상태 동기화 중')
  if (runtime.lastErrorCode === 'http-401') return l('Trade site denied access (401)', '官方交易站拒绝授权（401）', '官方交易站拒絕授權（401）', '공식 거래소 인증 거부 (401)')
  if (runtime.connectionStatus === 'auth-required' || runtime.authenticationStatus === 'rejected') return l('Authentication rejected', '鉴权失败', '驗證失敗', '인증 거부됨')
  if (runtime.transportStatus === 'error' || runtime.connectionStatus === 'error') return l('Protocol error', '协议错误', '協定錯誤', '프로토콜 오류')
  if (runtime.connectionStatus === 'invalid-search') return l('Invalid search', '搜索无效', '搜尋無效', '검색 오류')
  if (runtime.lastErrorCode && ['connecting', 'reconnecting'].includes(runtime.connectionStatus)) return l('Connection error · retrying', '连接出错 · 正在重连', '連線錯誤 · 正在重連', '연결 오류 · 재연결 중')
  if (runtime.connectionStatus === 'reconnecting' && runtime.transportStatus === 'closed') return l('Waiting to reconnect', '连接已关闭，等待重连', '連線已關閉，等待重連', '재연결 대기 중')
  if (runtime.transportStatus === 'connecting') return l('WebSocket connecting', 'WebSocket 握手中', 'WebSocket 握手中', 'WebSocket 연결 중')
  if (runtime.transportStatus === 'open' && runtime.authenticationStatus === 'pending') return l('Waiting for authentication', '等待鉴权响应', '等待驗證回應', '인증 응답 대기 중')
  if (isAuthenticated(runtime)) return l('Authenticated', '鉴权通过', '驗證通過', '인증 완료')
  if (runtime.connectionStatus === 'disabled' || runtime.transportStatus === 'closed') return l('Socket closed', '协议连接已关闭', '協定連線已關閉', '소켓 닫힘')
  return l('State not synced', '状态同步中', '狀態同步中', '상태 동기화 중')
}

function transportLabel(runtime: MarketMonitoringSnapshot['targets'][number] | undefined, targetStatus: PurchaseTarget['status'], language: Language) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  if (targetStatus !== 'armed') return l('Closed', '已关闭', '已關閉', '닫힘')
  if (!runtime) return l('Awaiting state', '等待状态', '等待狀態', '상태 대기 중')
  if (runtime.transportStatus === 'error') return l('Error event received', '收到协议错误事件', '收到協定錯誤事件', '프로토콜 오류 이벤트 수신')
  if (runtime.transportStatus === 'connecting') return l('Handshake in progress', '正在建立连接', '正在建立連線', '핸드셰이크 진행 중')
  if (runtime.transportStatus === 'open') return l('WebSocket open', 'WebSocket 已打开', 'WebSocket 已開啟', 'WebSocket 열림')
  return runtime.connectionStatus === 'reconnecting' ? l('Closed · retry pending', '已关闭 · 等待重连', '已關閉 · 等待重連', '닫힘 · 재시도 대기') : l('WebSocket closed', 'WebSocket 已关闭', 'WebSocket 已關閉', 'WebSocket 닫힘')
}

function authenticationLabel(runtime: MarketMonitoringSnapshot['targets'][number] | undefined, targetStatus: PurchaseTarget['status'], language: Language) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  if (targetStatus !== 'armed') return l('Not active', '未启用', '未啟用', '비활성')
  if (!runtime || runtime.authenticationStatus === 'unknown') return l('No confirmation', '尚无鉴权确认', '尚無驗證確認', '인증 확인 없음')
  if (runtime.authenticationStatus === 'pending') return l('Awaiting server response', '等待服务器响应', '等待伺服器回應', '서버 응답 대기 중')
  return runtime.authenticationStatus === 'authenticated' ? l('Confirmed by server', '服务器已确认', '伺服器已確認', '서버에서 확인됨') : l('Rejected by server', '服务器拒绝', '伺服器拒絕', '서버에서 거부됨')
}

function localizeItem(value: string | undefined, language: Language) { return value ? translateGameText(value, language) : '' }
function elapsedLabel(detectedAt: string, now: number, language: Language) {
  const seconds = Math.max(0, Math.floor((now - Date.parse(detectedAt)) / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  if (hours) return uiText(language, `${hours}h ${minutes}m`, `${hours} 小时 ${minutes} 分钟`, `${hours} 小時 ${minutes} 分鐘`, `${hours}시간 ${minutes}분`)
  return uiText(language, `${minutes}m ${remainder}s`, `${minutes} 分 ${remainder} 秒`, `${minutes} 分 ${remainder} 秒`, `${minutes}분 ${remainder}초`)
}
function targetName(targets: PurchaseTarget[], id: string, language: Language) { const target = targets.find((item) => item.id === id); return target ? target.name : uiText(language, 'Purchase target', '购买目标', '購買目標', '구매 대상') }
function statusLabel(status: string, language: Language) { return status === 'actionable' ? uiText(language, 'Actionable', '可尝试', '可嘗試', '시도 가능') : status === 'attempted' ? uiText(language, 'Attempted', '已尝试', '已嘗試', '시도됨') : status === 'skipped' ? uiText(language, 'Skipped', '已跳过', '已略過', '건너뜀') : status === 'expired' ? uiText(language, 'Expired', '已过期', '已過期', '만료됨') : status === 'unavailable' ? uiText(language, 'Unavailable', '已失效', '已失效', '사용 불가') : status === 'error' ? uiText(language, 'Error', '校验失败', '驗證失敗', '오류') : uiText(language, 'Processing', '处理中', '處理中', '처리 중') }
