import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { Coins, Filter, RefreshCw } from 'lucide-react'
import { BuildCenterNav } from '@/components/BuildCenter'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { LANGUAGE_OPTIONS } from '@/i18n/translationLoader'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import type { CurrencyMarketLeague, CurrencyMarketState } from '@/types/currencyMarket'
import type { MarketRealm } from '@/types/market'
import { CurrencyMarketWorkspace } from './CurrencyMarketWorkspace'
import { FilterShell } from './filter/Shell'

type Tab = 'quotes' | 'filter'
type Props = Omit<ComponentProps<typeof BuildCenterNav>, 'active' | 'showBrand'> & {
  realm: MarketRealm
  onBack: () => void
  onSettings: () => void
}
type LeagueCatalog = { realm: MarketRealm } & (
  | { status: 'loaded'; leagues: CurrencyMarketLeague[] }
  | { status: 'failed'; error: string }
)

export function CurrencyMarketPage({ realm, onBack, onSettings, ...nav }: Props) {
  const { lang } = useTranslation()
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const [tab, setTab] = useState<Tab>('quotes')
  const [catalog, setCatalog] = useState<LeagueCatalog>()
  const [retry, setRetry] = useState(0)
  const [selection, setSelection] = useState<Record<string, string>>({})
  const [openedFilter, setOpenedFilter] = useState(false)
  const bridge = window.pob2CurrencyMarket
  // A live renderer can be newer than the preload and main process in dev.
  const marketBridge = bridge && typeof bridge.listLeagues === 'function' && typeof bridge.peek === 'function' ? bridge : undefined
  const key = `currency-market:league:${realm}`
  const current = catalog?.realm === realm ? catalog : undefined
  const leagues = current?.status === 'loaded' ? current.leagues : []
  const league = selection[key] ?? localStorage.getItem(key) ?? localStorage.getItem(`${key}:quotes`) ?? localStorage.getItem(`${key}:filter`) ?? ''
  const missingLeague = league && !leagues.some(({ id }) => id === league)
  const leagueId = league ? (missingLeague ? undefined : league) : leagues.find(({ isDefault }) => isDefault)?.id
  const selectLeague = (id: string) => {
    setSelection((prev) => ({ ...prev, [key]: id }))
    localStorage.setItem(key, id)
  }

  useEffect(() => {
    if (!marketBridge) return
    let active = true
    void marketBridge.listLeagues(realm).then((leagues) => {
      if (active) setCatalog({ realm, status: 'loaded', leagues })
    }).catch((error: unknown) => {
      if (active) setCatalog({ realm, status: 'failed', error: error instanceof Error ? error.message : String(error) })
    })
    return () => { active = false }
  }, [marketBridge, realm, retry])

  const incompatible = !marketBridge || (current?.status === 'failed' && /No handler registered/i.test(current.error))
  const catalogMessage = incompatible
    ? l('Open or restart SuperPoE2 Desktop to load league selection and quotes.', '请打开或完整重启 SuperPoE2 桌面端，加载赛季选择和报价接口。', '請開啟或完整重啟 SuperPoE2 桌面端，載入賽季選擇與報價介面。', '리그 선택과 시세를 불러오려면 SuperPoE2 데스크톱 앱을 열거나 다시 시작하세요.')
    : !current
      ? l('Loading leagues…', '正在载入赛季…', '正在載入賽季…', '리그 불러오는 중…')
      : current.status === 'failed'
        ? l('Could not load leagues from the quote provider.', '未能从报价源载入赛季列表。', '未能從報價來源載入賽季清單。', '시세 제공처의 리그 목록을 불러오지 못했습니다.')
        : !leagues.length
          ? l('The quote provider did not list any leagues for this realm.', '报价源没有返回该区服的赛季。', '報價來源沒有傳回此伺服器的賽季。', '시세 제공처가 이 서버의 리그를 반환하지 않았습니다.')
          : l('Select a league listed by the quote provider.', '请选择报价源列出的具体赛季。', '請選擇報價來源列出的具體賽季。', '시세 제공처 목록에서 리그를 선택하세요.')

  const controls = <>
          <div className="currency-market-page-tabs" aria-label={l('Workspace', '工作台', '工作台', '작업 공간')}>
            <button type="button" aria-pressed={tab === 'quotes'} onClick={() => setTab('quotes')}><Coins size={15} />{l('Market', '行情', '行情', '시세')}</button>
            <button type="button" aria-pressed={tab === 'filter'} onClick={() => { setOpenedFilter(true); setTab('filter') }}><Filter size={15} />{l('Live filter', '实时过滤器', '即時篩選器', '실시간 필터')}</button>
          </div>
          <label className="currency-market-league currency-market-static-group" title={l('Change in global settings', '在全局设置中修改', '在全域設定中修改', '전역 설정에서 변경')}>
            {l('Realm', '区服', '區服', '서버')}
            <span className="currency-market-static">{realm === 'cn' ? l('China', '国服', '國服', '중국 서버') : l('International', '国际服', '國際服', '국제 서버')}</span>
          </label>
          <label className="currency-market-league currency-market-static-group" title={l('Change in global settings', '在全局设置中修改', '在全域設定中修改', '전역 설정에서 변경')}>
            {l('Language', '语言', '語言', '언어')}
            <span className="currency-market-static">{LANGUAGE_OPTIONS.find((option) => option.value === lang)?.label ?? lang}</span>
          </label>
          <label className="currency-market-league">{l('League', '赛季', '賽季', '리그')}
            <select value={league} disabled={incompatible || !leagues.length} onChange={(event) => {
              selectLeague(event.target.value)
            }}>
              <option value="">{l('Provider default', '报价源默认', '報價來源預設', '시세 제공처 기본값')}{!league && leagueId ? ` · ${leagueId}` : ''}</option>
              {missingLeague && <option value={league} disabled>{league}{current?.status === 'loaded' ? l(' (not listed)', '（报价源未列出）', '（報價來源未列出）', ' (제공 목록에 없음)') : ''}</option>}
              {leagues.map(({ id }) => <option key={id} value={id}>{id}</option>)}
            </select>
          </label>
          {!incompatible && current && !leagues.length && <button type="button" onClick={() => { setCatalog(undefined); setRetry((value) => value + 1) }}>{l('Retry leagues', '重试赛季列表', '重試賽季清單', '리그 목록 재시도')}</button>}
  </>

  return (
    <>
      <WorkbenchPageHeader title={l('Currency market', '通货行情', '通貨行情', '화폐 시세')}
        onBack={onBack} onSettings={onSettings} onCommunity={nav.onCommunity} />
      <div className="build-center currency-market-page">
        <BuildCenterNav {...nav} active="currency" showBrand={false} />
      <main className="build-center-content currency-market-content">
        {marketBridge
          ? <SharedQuotes
              key={leagueId ? JSON.stringify([realm, leagueId]) : JSON.stringify([realm, 'pending'])}
              bridge={marketBridge}
              {...{ realm, leagueId, tab, openedFilter, controls, selectLeague }}
              status={leagueId ? undefined : catalogMessage}
              pending={!current}
              onRetryLeagues={() => { setCatalog(undefined); setRetry((value) => value + 1) }}
            />
          : <>
            <div className="currency-market-page-toolbar">{controls}</div>
            <div className="currency-market-empty" role="status">
              <strong>{catalogMessage}</strong>
              {!incompatible && current?.status === 'failed' && <small>{current.error}</small>}
            </div>
          </>}
      </main>
      </div>
    </>
  )
}

function SharedQuotes({ realm, leagueId, tab, openedFilter, controls, selectLeague, bridge, status, pending, onRetryLeagues }: { realm: MarketRealm; leagueId?: string; tab: Tab; openedFilter: boolean; controls: ReactNode; selectLeague: (leagueId: string) => void; bridge: NonNullable<Window['pob2CurrencyMarket']>; status?: string; pending?: boolean; onRetryLeagues?: () => void }) {
  const { lang } = useTranslation()
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const [state, setState] = useState<CurrencyMarketState>()
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string>()
  const [expiredSnapshot, setExpiredSnapshot] = useState<CurrencyMarketState['snapshot']>()

  useEffect(() => {
    if (!leagueId) return
    let active = true
    let receivedUpdate = false
    const unsubscribe = bridge.onChanged((next) => {
      if (!active || next.snapshot.realm !== realm || next.snapshot.leagueId !== leagueId) return
      receivedUpdate = true
      setState(next)
      setError(undefined)
    })
    // 进入页面即按当前赛季拉取行情：缓存过期时后台刷新并推送，否则直接用缓存。
    void bridge.get(realm, false, leagueId).then((next) => {
      if (active && !receivedUpdate) setState(next)
    }).catch((cause: unknown) => {
      if (active && !receivedUpdate) setError(cause instanceof Error ? cause.message : String(cause))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false; unsubscribe?.() }
  }, [bridge, realm, leagueId])

  const snapshot = state?.snapshot
  useEffect(() => {
    if (!snapshot || state.cacheStatus !== 'fresh') return
    const timer = window.setTimeout(() => setExpiredSnapshot(snapshot), Math.max(0, Date.parse(snapshot.expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [snapshot, state?.cacheStatus])

  const refresh = async () => {
    if (!leagueId || loading || refreshing) return
    setRefreshing(true)
    setError(undefined)
    try { setState(await bridge.get(realm, true, leagueId)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setRefreshing(false) }
  }
  const displayState = state?.cacheStatus === 'fresh' && (error || expiredSnapshot === state.snapshot || !(Date.now() < Date.parse(state.snapshot.expiresAt)))
    ? { ...state, cacheStatus: 'stale' as const }
    : state
  const quoteAt = !!leagueId && !loading && !refreshing && !error && displayState?.cacheStatus === 'fresh' ? displayState.snapshot.fetchedAt : undefined
  const quoteLoading = leagueId ? loading || refreshing : !!pending

  return <>
    <div className="currency-market-page-toolbar">
      {controls}
      <button className="currency-market-refresh" type="button" disabled={quoteLoading} onClick={() => { void refresh() }}>
        <RefreshCw size={14} aria-hidden="true" className={refreshing ? 'spinning' : undefined} /> {refreshing ? l('Refreshing…', '正在刷新…', '正在重新整理…', '새로 고치는 중…') : l('Refresh market', '刷新行情', '重新整理行情', '시세 새로 고침')}
      </button>
      {snapshot && <span className={`currency-market-quote-time${displayState?.cacheStatus === 'stale' ? ' stale' : ''}`}
        title={displayState?.cacheStatus === 'stale' ? l('Stale quotes', '报价已失效', '報價已失效', '만료된 시세') : undefined}>
        {l('Latest quote time', '最新报价时间', '最新報價時間', '최신 시세 시간')}：{new Date(snapshot.fetchedAt).toLocaleString()}
      </span>}
    </div>
    <div className="currency-market-quote-status" role="status">
      {(error || displayState?.error) && <span>{error || displayState?.error}</span>}
      {!leagueId && !pending && status && <span>{status}</span>}
      {leagueId && !snapshot && !error && !loading && !refreshing && <span>{l('Refresh the market to load this league’s quotes.', '请先刷新行情，获取当前赛季的报价。', '請先重新整理行情，取得目前賽季的報價。', '현재 리그의 시세를 먼저 새로 고치세요.')}</span>}
    </div>
    <div className="currency-market-page-panel" hidden={tab !== 'quotes'}>
      <CurrencyMarketWorkspace
        state={displayState}
        loading={quoteLoading}
        loadingMessage={!leagueId ? status : undefined}
        emptyMessage={!leagueId && !pending ? status : undefined}
        emptyAction={!leagueId && !pending && onRetryLeagues
          ? <button type="button" className="currency-market-retry" onClick={onRetryLeagues}>{l('Retry', '重试', '重試', '다시 시도')}</button>
          : undefined}
      />
    </div>
    {openedFilter && leagueId && <div className="currency-market-page-panel" hidden={tab !== 'filter'}>
      <FilterShell scope={{ realm, leagueId, quoteAt, snapshot: quoteAt ? snapshot : undefined, onLeagueChange: selectLeague, onRefreshQuotes: refresh }} />
    </div>}
  </>
}
