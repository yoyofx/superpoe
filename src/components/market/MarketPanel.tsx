import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { Archive, ArrowLeft, ArrowRight, ChevronLeft, Eraser, ExternalLink, Globe2, Home, Info, Library, LoaderCircle, LogIn, RefreshCw, Square, Store } from 'lucide-react'
import type { BuildRealm } from '@/types/tree'
import { MAX_MONITOR_NAME_LENGTH, type LibraryTreeScope, type MarketBounds, type MarketNavigationCommand, type MarketPageCommand, type MarketPageListingSummary, type MarketViewState } from '@/types/market'
import { useTranslation } from '@/i18n/useTranslation'
import { EquipmentLibraryPanel } from '@/components/market/EquipmentLibraryPanel'
import { MarketFilterPanel } from '@/components/market/MarketFilterPanel'
import { uiText } from '@/i18n/uiLocale'
import { loadAppSettings } from '@/engine/appSettings'
import { parseEquipmentXml } from '@/engine/equipment'
import { MARKET_AFFIX_TIER_PALETTE } from '@/engine/marketAffixTierPalette'
import { useTreeStore } from '@/store/treeStore'
import type { BuildContextSnapshot } from '@/equipmentDifference'

export type MarketShortcutTab = 'market' | LibraryTreeScope

interface MarketPanelProps {
  realm: BuildRealm
  suspended?: boolean
  onMonitorCreated: (id: string) => void
}

const EMPTY_STATE: MarketViewState = {
  realm: 'global',
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  sessionStatus: 'unknown',
}

function getBounds(element: HTMLElement): MarketBounds | null {
  const rect = element.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return null
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

function displayOrigin(url: string, fallback: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return fallback
  }
}

export function MarketPanel({ realm, suspended = false, onMonitorCreated }: MarketPanelProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const hostRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const activatedRef = useRef(false)
  const entryFocusPendingRef = useRef(true)
  const resizingRef = useRef(false)
  const [activated, setActivated] = useState(false)
  const [state, setState] = useState<MarketViewState>({ ...EMPTY_STATE, realm })
  const [bridgeError, setBridgeError] = useState<string | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(true)
  const [libraryWidthPercent, setLibraryWidthPercent] = useState(30)
  const [libraryTab, setLibraryTab] = useState<MarketShortcutTab>('market')
  const [pageListings, setPageListings] = useState<MarketPageListingSummary[]>([])
  const [marketCommand, setMarketCommand] = useState<MarketPageCommand | null>(null)
  const [filterOpen, setFilterOpen] = useState(true)
  const [legendOpen, setLegendOpen] = useState(false)
  const importedBuildCode = useTreeStore((store) => store.importedBuildCode)
  const pobBuildRevision = useTreeStore((store) => store.pobBuildRevision)
  const activeWeaponSet = useTreeStore((store) => store.activeWeaponSet)
  const activeCalculationProfileId = useTreeStore((store) => store.activeCalculationProfileId)
  const calculationProfiles = useTreeStore((store) => store.calculationProfiles)
  const getActivePobXml = useTreeStore((store) => store.getActivePobXml)
  const activePobXml = useMemo(() => getActivePobXml() || '', [getActivePobXml, importedBuildCode, pobBuildRevision])
  const activeEquipment = useMemo(() => activePobXml ? parseEquipmentXml(activePobXml) : null, [activePobXml])
  const activeCalculationOverrides = useMemo(() => {
    const profile = calculationProfiles.find((candidate) => candidate.id === activeCalculationProfileId)
    return profile?.values && Object.keys(profile.values).length ? { ...profile.values } : undefined
  }, [activeCalculationProfileId, calculationProfiles])
  const equipmentDifferenceContext = useMemo<BuildContextSnapshot | null>(() => {
    if (!activePobXml || !activeEquipment?.activeItemSetId) return null
    return {
      xml: activePobXml,
      buildRevision: pobBuildRevision,
      activeItemSetId: activeEquipment.activeItemSetId,
      activeWeaponSet,
      ...(activeCalculationOverrides ? { configOverrides: activeCalculationOverrides } : {}),
    }
  }, [activeCalculationOverrides, activeEquipment?.activeItemSetId, activePobXml, activeWeaponSet, pobBuildRevision])
  const viewSuspended = suspended
  const bridge = window.pob2Market
  const realmLabel = realm === 'cn' ? l('Tencent CN', '腾讯服', '騰訊服', 'Tencent 중국') : l('Global', '国际服', '國際服', '글로벌')
  const officialHost = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
  const legendLabel = l('Affix legend', '词缀图例', '詞綴圖例', '속성 범례')
  const filterPageError = (state.realm === realm ? state.error : undefined)
    || (!activated ? bridgeError ?? undefined : undefined)
  const filterPagePending = viewSuspended || (!filterPageError && (
    !activated || state.realm !== realm || !state.url || state.loading
  ))
  const [addingMonitor, setAddingMonitor] = useState(false)
  const addingMonitorRef = useRef(false)
  const [monitorName, setMonitorName] = useState<string | null>(null)
  const [monitorError, setMonitorError] = useState<string | null>(null)
  const monitorDialogRef = useRef<HTMLDialogElement>(null)
  const monitorDialogOpen = monitorName !== null
  const [browserResetOpen, setBrowserResetOpen] = useState(false)
  const [browserResetPending, setBrowserResetPending] = useState(false)
  const [browserResetError, setBrowserResetError] = useState<string | null>(null)
  const [browserResetClearCredentials, setBrowserResetClearCredentials] = useState(false)
  const browserResetDialogRef = useRef<HTMLDialogElement>(null)
  const browserDialogOpen = monitorDialogOpen || browserResetOpen

  useEffect(() => {
    if (!browserDialogOpen || !bridge) return
    const dialog = browserResetOpen ? browserResetDialogRef.current : monitorDialogRef.current
    dialog?.showModal()
    void bridge.setDialogOpen(true).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (browserResetOpen) setBrowserResetError(message)
      else setMonitorError(message)
    })
    return () => {
      dialog?.close()
      void bridge.setDialogOpen(false).catch(() => {})
    }
  }, [bridge, browserDialogOpen, browserResetOpen])

  const applyBounds = useCallback(async (activate: boolean) => {
    const target = hostRef.current
    if (!bridge || viewSuspended || !target) return
    const bounds = getBounds(target)
    if (!bounds) return
    try {
      if (activate || !activatedRef.current) {
        await bridge.activate(bounds)
        activatedRef.current = true
        setActivated(true)
      } else {
        await bridge.setBounds(bounds)
      }
      setBridgeError(null)
    } catch (error: unknown) {
      setBridgeError(error instanceof Error ? error.message : String(error))
    }
  }, [bridge, viewSuspended])

  useEffect(() => {
    if (!bridge) return
    const unsubscribe = bridge.onStateChanged((nextState) => setState(nextState))
    return unsubscribe
  }, [bridge])

  useEffect(() => bridge?.onSidebarRequest((scope) => {
    setLibraryTab(scope)
    setLibraryOpen(true)
  }), [bridge])

  useEffect(() => {
    if (!bridge) return
    const unsubscribe = bridge.onPageListings((payload) => {
      if (payload.realm === realm) setPageListings(payload.listings)
    })
    return unsubscribe
  }, [bridge, realm])

  useEffect(() => {
    setPageListings([])
  }, [realm])

  useEffect(() => {
    setLibraryOpen(true)
    setFilterOpen(true)
  }, [realm])

  useEffect(() => bridge?.onTryOnRequest((entry) => {
    setLibraryOpen(true)
    if (!window.pob2Desktop?.openEquipmentTryOn) {
      setBridgeError(l('The try-on window is unavailable in this environment.', '当前环境无法打开试穿窗口。', '目前環境無法開啟試穿視窗。', '이 환경에서는 시험 착용 창을 열 수 없습니다.'))
      return
    }
    void window.pob2Desktop.openEquipmentTryOn({
      entry,
      context: equipmentDifferenceContext,
      language: lang,
    }).catch((error: unknown) => setBridgeError(error instanceof Error ? error.message : String(error)))
  }), [bridge, equipmentDifferenceContext, lang])

  useEffect(() => {
    if (!bridge) return
    let active = true
    const sync = async () => {
      try {
        const saved = loadAppSettings()
        await window.pob2Desktop?.setAppContext({
          defaultRealm: realm,
          language: lang,
          priceCheckEnabled: saved.priceCheckEnabled,
          priceCheckHotkey: saved.priceCheckHotkey,
          gameDirectory: saved.gameDirectories[realm],
        })
        if (active && !viewSuspended) {
          await applyBounds(true)
        }
      } catch (error: unknown) {
        if (active) setBridgeError(error instanceof Error ? error.message : String(error))
      }
    }
    if (viewSuspended) {
      activatedRef.current = false
      setActivated(false)
      void bridge.deactivate()
    } else {
      void sync()
    }
    return () => { active = false }
  }, [applyBounds, bridge, lang, realm, viewSuspended])

  useEffect(() => {
    if (!bridge || viewSuspended || browserDialogOpen || state.loading || !/\/trade2\/search(?:\/|$)/.test(state.url)) return
    const timer = window.setTimeout(() => {
      if (!entryFocusPendingRef.current) return
      entryFocusPendingRef.current = false
      void bridge.focusSearch()
    }, 350)
    return () => window.clearTimeout(timer)
  }, [bridge, browserDialogOpen, state.loading, state.url, viewSuspended])

  useEffect(() => {
    if (!bridge || viewSuspended || !hostRef.current) return
    const observer = new ResizeObserver(() => void applyBounds(false))
    observer.observe(hostRef.current)
    const update = () => void applyBounds(false)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [applyBounds, bridge, viewSuspended])

  useEffect(() => () => {
    activatedRef.current = false
    void bridge?.deactivate()
  }, [bridge])

  const navigate = useCallback((command: MarketNavigationCommand) => {
    void bridge?.navigate(command).catch((error: unknown) => {
      setBridgeError(error instanceof Error ? error.message : String(error))
    })
  }, [bridge])

  const runMarketCommand = useCallback(async (command: MarketPageCommand) => {
    if (!bridge || marketCommand || addingMonitorRef.current) return
    setMarketCommand(command)
    try {
      await bridge.marketPageCommand(command)
      setBridgeError(null)
    } catch (error: unknown) {
      setBridgeError(error instanceof Error ? error.message : String(error))
    } finally {
      setMarketCommand(null)
    }
  }, [bridge, marketCommand])

  const openMonitorDialog = () => {
    if (!bridge || filterPagePending || filterPageError || marketCommand || monitorDialogOpen) return
    setMonitorError(null)
    setMonitorName('')
  }

  const closeMonitorDialog = () => {
    if (!addingMonitorRef.current) setMonitorName(null)
  }

  const submitMonitor = async () => {
    const name = monitorName?.trim()
    if (!bridge || !name || addingMonitorRef.current) return
    addingMonitorRef.current = true
    setAddingMonitor(true)
    setMonitorError(null)
    try {
      const target = await bridge.monitorCurrentSearch(name)
      setMonitorName(null)
      onMonitorCreated(target.id)
    } catch (error: unknown) {
      setMonitorError(error instanceof Error ? error.message : String(error))
    } finally {
      addingMonitorRef.current = false
      setAddingMonitor(false)
    }
  }

  const openBrowserResetDialog = () => {
    if (!bridge || browserResetOpen) return
    setBrowserResetError(null)
    setBrowserResetPending(false)
    setBrowserResetClearCredentials(false)
    setBrowserResetOpen(true)
  }

  const closeBrowserResetDialog = () => {
    if (!browserResetPending) setBrowserResetOpen(false)
  }

  const submitBrowserReset = async () => {
    if (!bridge || browserResetPending) return
    setBrowserResetPending(true)
    setBrowserResetError(null)
    try {
      await bridge.resetBrowserState({
        realm: state.realm === realm ? state.realm : realm,
        clearCredentials: browserResetClearCredentials,
      })
    } catch (error: unknown) {
      setBrowserResetPending(false)
      setBrowserResetError(error instanceof Error ? error.message : String(error))
    }
  }

  const openFilter = useCallback(() => {
    setLibraryOpen(true)
    setFilterOpen(true)
    void bridge?.closeFilterOverlays().catch(() => {})
  }, [bridge])

  const searchFromFilter = useCallback(() => {
    setFilterOpen(false)
    void runMarketCommand('search')
  }, [runMarketCommand])

  const focusPageListing = useCallback((listingId: string) => {
    void bridge?.focusPageListing(listingId)
  }, [bridge])

  const resizeLibrary = useCallback((clientX: number) => {
    const rect = contentRef.current?.getBoundingClientRect()
    if (!rect?.width) return
    const nextWidth = ((rect.right - clientX) / rect.width) * 100
    setLibraryWidthPercent(Math.min(75, Math.max(30, nextWidth)))
  }, [])

  const startLibraryResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    resizingRef.current = true
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeLibrary(event.clientX)
  }

  const moveLibraryResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (resizingRef.current) resizeLibrary(event.clientX)
  }

  const stopLibraryResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    resizingRef.current = false
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const statusLabel = useMemo(() => {
    if (state.sessionStatus === 'valid') return l('Signed in', '已登录', '已登入', '로그인됨')
    if (state.sessionStatus === 'anonymous') return l('Signed out', '未登录', '未登入', '로그아웃됨')
    return l('Checking session', '检查登录状态', '檢查登入狀態', '세션 확인 중')
  }, [lang, state.sessionStatus])

  return <section className="market-workspace">
    <header className="market-toolbar">
      <div className="market-navigation">
        <button className="icon-command compact" disabled={!bridge || !state.canGoBack} onClick={() => navigate('back')} title={l('Back', '后退', '上一頁', '뒤로')} aria-label={l('Back', '后退', '上一頁', '뒤로')}><ArrowLeft /></button>
        <button className="icon-command compact" disabled={!bridge || !state.canGoForward} onClick={() => navigate('forward')} title={l('Forward', '前进', '下一頁', '앞으로')} aria-label={l('Forward', '前进', '下一頁', '앞으로')}><ArrowRight /></button>
        <button className="icon-command compact" disabled={!bridge} onClick={() => navigate(state.loading ? 'stop' : 'reload')} title={state.loading ? l('Stop', '停止加载', '停止載入', '중지') : l('Reload', '刷新', '重新載入', '새로 고침')} aria-label={state.loading ? l('Stop', '停止加载', '停止載入', '중지') : l('Reload', '刷新', '重新載入', '새로 고침')}>{state.loading ? <Square /> : <RefreshCw />}</button>
        <button className="icon-command compact" disabled={!bridge} onClick={() => navigate('home')} title={l('Market home', '集市首页', '市集首頁', '거래소 홈')} aria-label={l('Market home', '集市首页', '市集首頁', '거래소 홈')}><Home /></button>
      </div>


      <div className="market-location" title={state.title || state.url || officialHost}>
        {state.loading ? <LoaderCircle className="market-loading-icon" /> : <Globe2 />}
        <span>{displayOrigin(state.url, officialHost)}</span>
        {state.title && <small>{state.title}</small>}
      </div>

      <span className={`market-realm ${realm}`}>{realmLabel}</span>
      <span className={`market-session ${state.sessionStatus}`}><i />{statusLabel}</span>
      {state.sessionStatus !== 'valid' && <button className="secondary-command market-login" disabled={!bridge} onClick={() => void bridge?.login()}><LogIn />{l('Sign in', '登录', '登入', '로그인')}</button>}
      <button
        type="button"
        className="icon-command compact market-reset-state"
        disabled={!bridge || browserDialogOpen}
        onClick={openBrowserResetDialog}
        title={l('Clear market browser state', '清除集市浏览器状态', '清除市集瀏覽器狀態', '거래소 브라우저 상태 지우기')}
        aria-label={l('Clear market browser state', '清除集市浏览器状态', '清除市集瀏覽器狀態', '거래소 브라우저 상태 지우기')}
      ><Eraser aria-hidden="true" /></button>
      <button
        type="button"
        className={`icon-command compact${legendOpen ? ' active' : ''}`}
        aria-expanded={legendOpen}
        aria-controls="market-affix-legend"
        title={legendLabel}
        aria-label={legendLabel}
        onClick={() => setLegendOpen((open) => !open)}
      ><Info aria-hidden="true" /></button>
      <button className={`icon-command compact${libraryOpen ? ' active' : ''}`} disabled={!bridge} onClick={() => {
        if (libraryOpen) setFilterOpen(false)
        setLibraryOpen((open) => !open)
      }} title={l('Favorites sidebar', '收藏侧栏', '收藏側欄', '즐겨찾기 사이드바')} aria-label={l('Favorites sidebar', '收藏侧栏', '收藏側欄', '즐겨찾기 사이드바')} aria-pressed={libraryOpen}><Library /></button>
      <button className="icon-command compact" disabled={!bridge || !state.url} onClick={() => void bridge?.openExternal()} title={l('Open in browser', '在系统浏览器打开', '在系統瀏覽器開啟', '브라우저에서 열기')} aria-label={l('Open in browser', '在系统浏览器打开', '在系統瀏覽器開啟', '브라우저에서 열기')}><ExternalLink /></button>
    </header>

    <div className="market-affix-legend" id="market-affix-legend" hidden={!legendOpen} role="region" aria-label={legendLabel}>
      <strong>{legendLabel}</strong>
      <div className="market-affix-legend-tiers">
        {MARKET_AFFIX_TIER_PALETTE.map(({ color, background, border }, tier) => (
          <span className="market-affix-legend-badge" key={tier} style={{ color, backgroundColor: background, borderColor: border }}>
            T{tier}{tier === MARKET_AFFIX_TIER_PALETTE.length - 1 ? '+' : ''}
          </span>
        ))}
      </div>
      <div className="market-affix-legend-example">
        <span className="market-affix-legend-badge" style={{
          color: MARKET_AFFIX_TIER_PALETTE[4].color,
          backgroundColor: MARKET_AFFIX_TIER_PALETTE[4].background,
          borderColor: MARKET_AFFIX_TIER_PALETTE[4].border,
        }}>{l('Prefix', '前缀', '前綴', '접두')} T4 T5</span>
        <span style={{ color: MARKET_AFFIX_TIER_PALETTE[4].color }}>[57—66]</span>
        <span style={{ color: MARKET_AFFIX_TIER_PALETTE[5].color }}>[159—178]</span>
      </div>
      <span>{l(
        'Roll ranges follow the order of the tiers in the badge.',
        '数值范围从左到右对应徽章里的各个等级。',
        '數值範圍從左到右對應徽章裡的各個等級。',
        '수치 범위는 배지의 등급 순서대로 표시됩니다.',
      )}</span>
    </div>

    <div
      className={`market-content${libraryOpen ? ' library-open' : ' library-collapsed'}`}
      ref={contentRef}
      style={{ '--market-library-width': `${libraryWidthPercent}%` } as CSSProperties}
    >
    <div className="market-browser-host" ref={hostRef}>
      {!bridge && <div className="market-browser-fallback">
        <Store />
        <h2>{l('The market browser is available in the desktop app', '集市浏览器仅在桌面版可用', '市集瀏覽器僅限桌面版使用', '거래소 브라우저는 데스크톱 앱에서 사용할 수 있습니다')}</h2>
        <p>{l('The Electron desktop app loads the official trade site here.', 'Electron 桌面版会在这里加载当前服务器的官方交易网站。', 'Electron 桌面版會在此載入目前伺服器的官方交易網站。', 'Electron 데스크톱 앱은 여기에 현재 리전의 공식 거래 사이트를 불러옵니다.')}</p>
      </div>}
      {(bridgeError || state.error) && <div className="market-browser-error" role="alert">
        <strong>{l('Official market failed to load', '官方集市加载失败', '官方市集載入失敗', '공식 거래소를 불러오지 못했습니다')}</strong>
        <span>{bridgeError || state.error}</span>
        <button className="secondary-command" onClick={() => navigate('reload')}><RefreshCw />{l('Retry', '重试', '重試', '다시 시도')}</button>
      </div>}
    </div>
    {libraryOpen
      ? <>
        <div
          className="market-splitter"
          role="separator"
          aria-label={l('Resize market and library', '调整集市与仓库宽度', '調整市集與倉庫寬度', '거래소 및 라이브러리 크기 조절')}
          aria-orientation="vertical"
          aria-valuemin={30}
          aria-valuemax={75}
          aria-valuenow={Math.round(libraryWidthPercent)}
          tabIndex={0}
          onPointerDown={startLibraryResize}
          onPointerMove={moveLibraryResize}
          onPointerUp={stopLibraryResize}
          onPointerCancel={stopLibraryResize}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            setLibraryWidthPercent((current) => Math.min(75, Math.max(30, current + (event.key === 'ArrowLeft' ? 2 : -2))))
          }}
        />
        <EquipmentLibraryPanel realm={realm} language={lang} currentSearch={state.currentSearch} currentPageListings={pageListings}
          marketCommand={marketCommand} onMarketCommand={runMarketCommand}
          onMonitor={openMonitorDialog} onMonitorCreated={onMonitorCreated}
          canMonitor={Boolean(bridge && !filterPagePending && !filterPageError && !marketCommand)} addingMonitor={addingMonitor}
          onOpenFilter={openFilter} onFocusPageListing={focusPageListing} activeTab={libraryTab}
          onTabChange={(tab) => {
            setLibraryTab(tab)
            if (tab !== 'market') setFilterOpen(false)
          }} onClose={() => setLibraryOpen(false)}
          headerTitle={l('Market shortcuts', '集市快捷栏', '市集快捷欄', '거래소 바로 가기')}
          filterPanel={libraryTab === 'market' && filterOpen ? <MarketFilterPanel key={realm} realm={realm} language={lang} pagePending={filterPagePending} pageError={filterPageError}
            onClose={() => setFilterOpen(false)} onSearch={searchFromFilter} onMonitor={openMonitorDialog}
            addingMonitor={addingMonitor} /> : undefined} />
      </>
      : <button className="trade-helper-rail" onClick={() => setLibraryOpen(true)} title={l('Open market shortcuts', '打开集市快捷栏', '開啟市集快捷欄', '거래소 바로 가기 열기')} aria-label={l('Open market shortcuts', '打开集市快捷栏', '開啟市集快捷欄', '거래소 바로 가기 열기')}><Archive /><strong>{l('Market shortcuts', '集市快捷栏', '市集快捷欄', '거래소 바로 가기')}</strong><ChevronLeft /></button>}
    </div>
    {monitorName !== null && <dialog
      ref={monitorDialogRef}
      className="market-monitor-dialog"
      aria-labelledby="market-monitor-title"
      onCancel={(event) => { event.preventDefault(); closeMonitorDialog() }}
    >
      <form className="trade-helper-search-dialog" onSubmit={(event) => { event.preventDefault(); void submitMonitor() }}>
        <header><strong id="market-monitor-title">{l('Add live monitor', '添加实时监控', '新增即時監控', '실시간 모니터링 추가')}</strong></header>
        <div className="trade-helper-search-dialog-body">
          <label>
            <span>{l('Monitor name', '监控名称', '監控名稱', '모니터링 이름')}</span>
            <input autoFocus required maxLength={MAX_MONITOR_NAME_LENGTH} value={monitorName}
              disabled={addingMonitor} onChange={(event) => setMonitorName(event.target.value)} />
          </label>
          {monitorError && <div className="trade-helper-message error" role="alert">{monitorError}</div>}
        </div>
        <footer>
          <button type="button" onClick={closeMonitorDialog} disabled={addingMonitor}>{l('Cancel', '取消', '取消', '취소')}</button>
          <button className="primary" type="submit" disabled={!monitorName.trim() || addingMonitor}>
            {addingMonitor && <LoaderCircle className="market-loading-icon" />}
            {l('Confirm', '确认', '確認', '확인')}
          </button>
        </footer>
      </form>
    </dialog>}
    {browserResetOpen && <dialog
      ref={browserResetDialogRef}
      className="market-monitor-dialog market-reset-dialog"
      aria-labelledby="market-reset-title"
      onCancel={(event) => { event.preventDefault(); closeBrowserResetDialog() }}
    >
      <form className="trade-helper-search-dialog" onSubmit={(event) => { event.preventDefault(); void submitBrowserReset() }}>
        <header><strong id="market-reset-title">{l('Clear market browser state', '清除集市浏览器状态', '清除市集瀏覽器狀態', '거래소 브라우저 상태 지우기')}</strong></header>
        <div className="trade-helper-search-dialog-body market-reset-dialog-body">
          <fieldset className="market-reset-mode" disabled={browserResetPending}>
            <legend>{l('Clear scope', '清除范围', '清除範圍', '지우기 범위')}</legend>
            <label className={!browserResetClearCredentials ? 'selected' : ''}>
              <input
                type="radio"
                name="market-reset-scope"
                checked={!browserResetClearCredentials}
                onChange={() => setBrowserResetClearCredentials(false)}
              />
              <span>
                <strong>{l('Partial clear', '部分清除', '部分清除', '부분 삭제')}</strong>
                <small>{l('Clear browser state and keep the saved encrypted login.', '清除浏览器状态，保留加密登录凭证。', '清除瀏覽器狀態，保留加密登入憑證。', '브라우저 상태만 지우고 암호화된 로그인 정보는 유지합니다.')}</small>
              </span>
            </label>
            <label className={browserResetClearCredentials ? 'selected all' : 'all'}>
              <input
                type="radio"
                name="market-reset-scope"
                checked={browserResetClearCredentials}
                onChange={() => setBrowserResetClearCredentials(true)}
              />
              <span>
                <strong>{l('Full clear', '全部清除', '全部清除', '전체 삭제')}</strong>
                <small>{l('Also remove the current realm credential. You must sign in again.', '同时删除当前区服的加密登录凭证，重启后需要重新登录。', '同時刪除目前區服的加密登入憑證，重新啟動後需要重新登入。', '현재 서버의 암호화된 로그인 정보도 삭제하며 다시 로그인해야 합니다.')}</small>
              </span>
            </label>
          </fieldset>
          <div className="market-reset-warning">
            <Eraser aria-hidden="true" />
            <span>{browserResetClearCredentials
              ? l(
                `This clears all ${realmLabel} market browser state and the encrypted login credential.`,
                `将清除${realmLabel}集市浏览器的全部状态和加密登录凭证。`,
                `將清除${realmLabel}市集瀏覽器的全部狀態和加密登入憑證。`,
                `${realmLabel} 거래소 브라우저의 모든 상태와 암호화된 로그인 정보를 지웁니다.`,
              )
              : l(
                `This clears the ${realmLabel} market browser cache, cookies, site storage, IndexedDB, and Cloudflare verification state.`,
                `将清除${realmLabel}集市浏览器的缓存、Cookie、站点存储、IndexedDB 和 Cloudflare 验证状态。`,
                `將清除${realmLabel}市集瀏覽器的快取、Cookie、網站儲存、IndexedDB 和 Cloudflare 驗證狀態。`,
                `${realmLabel} 거래소 브라우저의 캐시, 쿠키, 사이트 저장소, IndexedDB 및 Cloudflare 확인 상태를 지웁니다.`,
              )}</span>
          </div>
          <ul>
            <li>{l('Only the current realm is cleared.', '只清除当前区服。', '只清除目前區服。', '현재 서버만 지웁니다.')}</li>
            <li>{browserResetClearCredentials
              ? l('The encrypted login credential is removed.', '加密登录凭证会一并删除。', '加密登入憑證會一併刪除。', '암호화된 로그인 정보도 삭제됩니다.')
              : l('The encrypted login credential is kept.', '加密登录凭证会保留。', '加密登入憑證會保留。', '암호화된 로그인 정보는 유지됩니다.')}</li>
            <li>{l('Saved favorites, searches, and app settings are kept.', '收藏、搜索和应用设置会保留。', '收藏、搜尋和應用程式設定會保留。', '즐겨찾기, 검색 및 앱 설정은 유지됩니다.')}</li>
            <li>{l('The app will restart automatically after confirmation.', '确认后应用会自动重启。', '確認後應用程式會自動重新啟動。', '확인 후 앱이 자동으로 다시 시작됩니다.')}</li>
          </ul>
          {browserResetError && <div className="trade-helper-message error" role="alert">{browserResetError}</div>}
        </div>
        <footer>
          <button type="button" onClick={closeBrowserResetDialog} disabled={browserResetPending}>{l('Cancel', '取消', '取消', '취소')}</button>
          <button className="danger" type="submit" disabled={browserResetPending}>
            {browserResetPending && <LoaderCircle className="market-loading-icon" />}
            {browserResetPending
              ? l('Clearing and restarting', '正在清除并重启', '正在清除並重新啟動', '지우고 다시 시작하는 중')
              : browserResetClearCredentials
                ? l('Clear everything and restart', '全部清除并重启', '全部清除並重新啟動', '모두 지우고 다시 시작')
                : l('Clear browser state and restart', '部分清除并重启', '部分清除並重新啟動', '브라우저 상태를 지우고 다시 시작')}
          </button>
        </footer>
      </form>
    </dialog>}
  </section>
}
