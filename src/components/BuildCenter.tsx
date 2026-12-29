import { useEffect, useMemo, useState, type MouseEvent, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { ChartNoAxesCombined } from 'lucide-react'
import { AlertTriangle, Archive, BarChart3, BellRing, BookOpen, ChevronLeft, ChevronRight, CircleHelp, Clock3, FileInput, FileText, FolderOpen, Gamepad2, Headphones, Info, Keyboard, LayoutDashboard, Layers, ListFilter, MoreVertical, Plus, RefreshCw, RotateCcw, Search, Settings, Store, Trash2 } from 'lucide-react'
import { BuildSource } from '@/components/BuildSource'
import { useGlobalNavigation } from '@/components/GlobalNavigation'
import { TreeAssetImage } from '@/components/TreeAssetImage'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { useTranslation } from '@/i18n/useTranslation'
import { useTreeStore } from '@/store/treeStore'
import type { SavedBuild, TreeConstants } from '@/types/tree'
import { buildRealmLabel } from '@/engine/buildRealm'
import { canCheckBuildUpdate, restoreBuildBeforeAutoUpdate, setBuildAutoUpdate, type BuildAutoUpdateProgress } from '@/engine/buildAutoUpdate'
import { getBuildCharacterLevel } from '@/engine/buildCode'
import { getTreeAssetSprite, loadTreeAssetIndex, loadTreeClassCatalog, type TreeAssetSprite } from '@/engine/treeAssetIndex'
import type { SpriteIndex } from '@/engine/spriteLoader'
import { SUPERPOE_NAME, SUPERPOE_VERSION_LABEL } from '@/engine/appVersion'
import { GameRuntimeIndicator } from '@/components/GameRuntimeIndicator'
import { GameOverlaysCommand } from '@/components/overlays/GameOverlaysCommand'
import { MAX_ACTIVE_PURCHASE_TARGETS, type MarketMonitoringSnapshot } from '@/types/market'
import { formatUiDate, uiText } from '@/i18n/uiLocale'
import { AccountStatus } from '@/components/AuthGate'
import { AgentLauncher } from '@/agent/AgentWorkspace'

interface BuildCenterProps {
  updateControlRef: Ref<HTMLDivElement>
  onCreate: () => void
  onOpenFile: () => void
  onImportFromNinja: () => void
  onImport: () => void
  onOpen: (build: SavedBuild) => void
  onCheckForUpdate: (build: SavedBuild) => void
  autoUpdateProgress: BuildAutoUpdateProgress
  onAutoUpdateError: (message: string) => void
  onTradeCenter: () => void
  onCurrencyMarket: () => void
  onCampaignStats: () => void
  onGameOverlays: () => void
  onMacros: () => void
  onCommunity: () => void
  onLibrary: () => void
  onReference: () => void
  onAbout: () => void
  monitoring?: MarketMonitoringSnapshot | null
  onSettings: () => void
  onTimer: () => void
  timerVisible: boolean | null
  gameRealm: 'cn' | 'global'
  gameLaunching: boolean
  onLaunchGame: () => void
}

export type BuildCenterNavPage = 'center' | 'library' | 'reference' | 'about' | 'changelog' | 'community' | 'campaign-stats' | 'currency' | 'game-overlays' | 'controller-coop' | 'macros'

interface BuildCenterNavProps {
  active: BuildCenterNavPage
  showBrand?: boolean
  onCenter: () => void
  onLibrary: () => void
  onTradeCenter: () => void
  onCurrencyMarket: () => void
  onCampaignStats: () => void
  onGameOverlays: () => void
  onMacros: () => void
  onCommunity: () => void
  onReference: () => void
  onAbout: () => void
}

const BUILDS_PER_PAGE = 8
const ROW_MENU_WIDTH = 150
const ROW_MENU_UPDATE_WIDTH = 240
const ROW_MENU_HEIGHT = 64
const ROW_MENU_UPDATE_HEIGHT = 165
// New-build creation is temporarily hidden until its end-to-end flow is ready.
const NEW_BUILD_ENTRY_VISIBLE = false

function findBuildAssetSprite(
  indexes: Record<string, SpriteIndex>,
  assetName: string | undefined,
  preferredVersions: Array<string | undefined>,
): TreeAssetSprite | null {
  const visited = new Set<SpriteIndex>()
  for (const version of preferredVersions) {
    const index = version ? indexes[version] : undefined
    if (!index || visited.has(index)) continue
    visited.add(index)
    const sprite = getTreeAssetSprite(index, assetName)
    if (sprite) return sprite
  }
  for (const index of Object.values(indexes)) {
    if (visited.has(index)) continue
    const sprite = getTreeAssetSprite(index, assetName)
    if (sprite) return sprite
  }
  return null
}

interface RowMenuState {
  buildId: string
  left: number
  top: number
}

export function BuildCenterNav({ active, showBrand = true, onCenter, onLibrary, onTradeCenter, onCurrencyMarket, onCampaignStats, onGameOverlays, onMacros, onCommunity, onReference, onAbout }: BuildCenterNavProps) {
  const { lang } = useTranslation()
  const navigation = useGlobalNavigation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  return (
    <aside className="build-center-nav" aria-label={l('Build center navigation', '构筑中心导航', '構築中心導覽', '빌드 센터 탐색')}>
      {showBrand && <div className={`build-center-nav-brand${active === 'center' ? ' build-center-nav-brand-home' : ''}`}>
        <img src="/assets/ui/superpoe2-logo.png" alt="" />
        <div className="build-center-nav-brand-info">
          <strong>{SUPERPOE_NAME}</strong>
          <div className="build-center-nav-brand-meta">
            <small title={SUPERPOE_VERSION_LABEL}>{SUPERPOE_VERSION_LABEL}</small>
            {active === 'center' && <a
              className="build-center-nav-website"
              href="https://superpoe2.vip"
              target="_blank"
              rel="noopener noreferrer"
              title={l('Open official website', '打开官网', '開啟官網', '공식 웹사이트 열기')}
            >
              superpoe2.vip <span aria-hidden="true">↗</span>
            </a>}
          </div>
        </div>
      </div>}
      <nav className="build-center-nav-list">
        <button className={active === 'center' ? 'active' : ''} aria-current={active === 'center' ? 'page' : undefined} onClick={onCenter}>
          <span className="build-center-nav-main"><LayoutDashboard aria-hidden="true" /><span>{l('Build center', '构筑中心', '構築中心', '빌드 센터')}</span><span className="build-center-nav-tooltip" role="tooltip">{l('Manage local builds, search and filter them, and enter the build workspace.', '管理本地构筑、搜索筛选构筑，并进入构筑编辑工作区', '管理本機構築、搜尋篩選構築，並進入構築編輯工作區', '로컬 빌드를 관리하고 검색·필터링하며 빌드 작업 공간으로 이동합니다.')}</span></span>
        </button>
        <button className={active === 'library' ? 'active' : ''} aria-current={active === 'library' ? 'page' : undefined} onClick={onLibrary}>
          <span className="build-center-nav-main"><Archive aria-hidden="true" /><span>{l('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리')}</span><span className="build-center-nav-tooltip" role="tooltip">{l('Organize market favorites, PoB imports, and custom items.', '集中管理市场收藏、PoB 导入和自定义装备', '集中管理市集收藏、PoB 匯入與自訂裝備', '거래소 즐겨찾기, PoB 가져오기 및 사용자 지정 장비를 관리합니다.')}</span></span>
        </button>
        <button onClick={onTradeCenter}>
          <span className="build-center-nav-main"><Store aria-hidden="true" /><span>{l('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화')}</span><span className="build-center-nav-tooltip" role="tooltip">{l('Search equipment, save results, and monitor listings.', '搜索装备、收藏市场结果并实时监控', '搜尋裝備、收藏市集結果並即時監控', '장비를 검색하고 결과를 저장하며 매물을 모니터링합니다.')}</span></span>
        </button>
        <button className={active === 'currency' ? 'active' : ''} aria-current={active === 'currency' ? 'page' : undefined} onClick={onCurrencyMarket}>
          <span className="build-center-nav-main"><ChartNoAxesCombined aria-hidden="true" /><span>{l('Currency market', '通货行情', '通貨行情', '화폐 시세')}</span>
            <span className="build-center-nav-tooltip" role="tooltip">{l('Check currency prices and manage live loot filters.', '查看通货价格，管理实时过滤器', '查看通貨價格，管理即時篩選器', '화폐 시세를 확인하고 실시간 아이템 필터를 관리합니다.')}</span>
          </span>
        </button>
        <button className={active === 'campaign-stats' ? 'active' : ''} aria-current={active === 'campaign-stats' ? 'page' : undefined} onClick={onCampaignStats}>
          <span className="build-center-nav-main"><BarChart3 aria-hidden="true" /><span>{l('Campaign statistics', '竞速统计', '競速統計', '캠페인 통계')}</span>
            <span className="build-center-nav-tooltip" role="tooltip">{l('Review chapter times and completed run history.', '查看各章节用时、历史成绩和总用时统计', '查看各章節用時、歷史成績與總用時統計', '각 막의 소요 시간과 완료 기록을 확인합니다.')}</span>
          </span>
        </button>
        <button className={active === 'game-overlays' ? 'active' : ''} aria-current={active === 'game-overlays' ? 'page' : undefined} onClick={onGameOverlays}>
          <span className="build-center-nav-main"><Layers aria-hidden="true" /><span>{l('In-Game Overlays', '游戏浮层', '遊戲浮層', '게임 오버레이')}</span>
            <span className="build-center-nav-tooltip" role="tooltip">{l('Configure and preview the in-game map radar and map timer.', '设置并预览游戏内的地图雷达和地图计时器', '設定並預覽遊戲內的地圖雷達和地圖計時器', '게임 내 지도 레이더와 지도 타이머를 설정하고 미리 봅니다.')}</span>
          </span>
        </button>
        {navigation && <button type="button" className={active === 'controller-coop' ? 'active' : ''} aria-current={active === 'controller-coop' ? 'page' : undefined} onClick={() => navigation.onNavigate('controller-coop')}>
          <span className="build-center-nav-main"><Gamepad2 aria-hidden="true" /><span>{l('Controller Co-op', '手柄双开', '手柄雙開', '컨트롤러 협동')}</span></span>
        </button>}
        {window.pob2Macros && <button className={active === 'macros' ? 'active' : ''} aria-current={active === 'macros' ? 'page' : undefined} onClick={onMacros}>
          <span className="build-center-nav-main"><Keyboard aria-hidden="true" /><span>{l('Key Sprites', '按键精灵', '按鍵精靈', '키 스프라이트')}</span><span className="build-center-nav-tooltip" role="tooltip">{l('Record and run keyboard or controller sequences.', '录制并执行键盘或手柄操作序列。', '錄製並執行鍵盤或手柄操作序列。', '키보드 또는 컨트롤러 순서를 녹화하고 실행합니다.')}</span></span>
        </button>}
        <div className="build-center-nav-divider" role="separator" aria-hidden="true" />
        <button className={[active === 'community' ? 'active' : '', 'community-nav-entry'].filter(Boolean).join(' ')} aria-current={active === 'community' ? 'page' : undefined} onClick={onCommunity}>
          <span className="build-center-nav-main"><Headphones aria-hidden="true" /><span>{l('Voice community', '语音社区', '語音社群', '음성 커뮤니티')}</span><span className="build-center-nav-tooltip" role="tooltip">{l('Join the KOOK voice community without leaving SuperPoE.', '在不离开 SuperPoE 的情况下加入 KOOK 语音社区', '不離開 SuperPoE 即可加入 KOOK 語音社群', 'SuperPoE를 떠나지 않고 KOOK 음성 커뮤니티에 참여합니다.')}</span></span>
        </button>
        <button className={active === 'reference' ? 'active' : ''} aria-current={active === 'reference' ? 'page' : undefined} onClick={onReference}>
          <span className="build-center-nav-main"><BookOpen aria-hidden="true" /><span>{l('Reference', '资料参考', '資料參考', '참고 자료')}</span><span className="build-center-nav-tooltip" role="tooltip">{l('Browse external build references and PoE2 game data.', '浏览外部构筑参考和 PoE2 游戏资料', '瀏覽外部構築參考與 PoE2 遊戲資料', '외부 빌드 참고 자료와 PoE2 게임 데이터를 확인합니다.')}</span></span>
        </button>
        {navigation && <button type="button" className={active === 'changelog' ? 'active' : ''} aria-current={active === 'changelog' ? 'page' : undefined} onClick={() => navigation.onNavigate('changelog')}>
          <span className="build-center-nav-main"><FileText aria-hidden="true" /><span>{l('Release Notes', '更新说明', '更新說明', '업데이트 내역')}</span></span>
        </button>}
        <button className={active === 'about' ? 'active' : ''} aria-current={active === 'about' ? 'page' : undefined} onClick={onAbout}>
          <span className="build-center-nav-main"><Info aria-hidden="true" /><span>{l('About', '关于', '關於', '정보')}</span><span className="build-center-nav-tooltip" role="tooltip">{l('View app version, data sources, and project information.', '查看应用版本、数据来源和项目信息', '查看應用程式版本、資料來源與專案資訊', '앱 버전, 데이터 출처 및 프로젝트 정보를 확인합니다.')}</span></span>
        </button>
      </nav>
      <section className="build-center-sponsor" aria-label={l('Support SuperPoE2', '支持 SuperPoE2', '支援 SuperPoE2', 'SuperPoE2 후원')}>
        <img src="/assets/ui/superpoe-sponsor-qr.png" alt={l('SuperPoE2 sponsor QR code', 'SuperPoE2 赞助二维码', 'SuperPoE2 贊助 QR Code', 'SuperPoE2 후원 QR 코드')} />
        <p>{l('Your support keeps SuperPoE2 running long term.', '你的支持是我长期运营 SuperPoE2 的动力。', '你的支持是我長期營運 SuperPoE2 的動力。', '여러분의 응원이 SuperPoE2를 오래 운영하는 힘이 됩니다.')}</p>
      </section>
    </aside>
  )
}

function formatUpdatedAt(value: string, lang: Language): string {
  if (Number.isNaN(new Date(value).getTime())) return '-'
  return formatUiDate(value, lang, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function BuildAutoUpdateStatus({ build, progress, lang }: { build: SavedBuild; progress: BuildAutoUpdateProgress; lang: Language }) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const settings = build.autoUpdate
  if (!settings?.enabled) {
    return <span className="build-sync-status">{l('Auto-update off', '自动更新已关闭', '自動更新已關閉', '자동 업데이트 꺼짐')}</span>
  }
  const error = progress.writeFailures.get(build.id) || settings.lastError
  let text = l('Auto-update on', '自动更新已开启', '自動更新已開啟', '자동 업데이트 켜짐')
  let tone = 'active'
  const checking = progress.checkingId === build.id
  if (checking) {
    text = l('Checking…', '正在检查…', '正在檢查…', '확인 중…')
  } else if (error) {
    text = l('Sync failed · retrying later', '同步失败，稍后重试', '同步失敗，稍後重試', '동기화 실패 · 나중에 재시도')
    tone = 'error'
  } else if (settings.pending) {
    text = l('Applies when editing ends', '退出编辑后自动应用', '退出編輯後自動套用', '편집 종료 후 자동 적용')
    tone = 'pending'
  } else if (settings.lastCheckedAt) {
    const applied = settings.lastAppliedAt && Date.parse(settings.lastAppliedAt) >= Date.parse(settings.lastCheckedAt)
    text = applied
      ? l('Synced', '已同步', '已同步', '동기화 완료')
      : l('No new update', '暂无更新', '暫無更新', '새 업데이트 없음')
  }
  const checkedAt = settings.lastCheckedAt && formatUpdatedAt(settings.lastCheckedAt, lang)
  const appliedAt = settings.lastAppliedAt && formatUpdatedAt(settings.lastAppliedAt, lang)
  const details = [
    text,
    checkedAt && `${l('Last checked', '上次检查', '上次檢查', '마지막 확인')} ${checkedAt}`,
    appliedAt && `${l('Last synced', '上次同步', '上次同步', '마지막 동기화')} ${appliedAt}`,
    error,
  ].filter(Boolean).join('\n')
  return (
    <span className={`build-sync-status ${tone}`} title={details}>
      {text}
      {checkedAt && !checking && !error && !settings.pending && (
        <> · <time dateTime={settings.lastCheckedAt}>{l('Checked', '已检查', '已檢查', '확인됨')} {checkedAt}</time></>
      )}
    </span>
  )
}

export function BuildCenter({ updateControlRef, onCreate, onOpenFile, onImportFromNinja, onImport, onOpen, onCheckForUpdate, autoUpdateProgress, onAutoUpdateError, onTradeCenter, onCurrencyMarket, onCampaignStats, onGameOverlays, onMacros, onCommunity, onLibrary, onReference, onAbout, monitoring, onSettings, onTimer, timerVisible, gameRealm, gameLaunching, onLaunchGame }: BuildCenterProps) {
  const { lang } = useTranslation()
  const treeData = useTreeStore((state) => state.treeData)
  const treeVersion = useTreeStore((state) => state.treeVersion)
  const savedBuilds = useTreeStore((state) => state.savedBuilds)
  const deleteBuild = useTreeStore((state) => state.deleteBuild)
  const [query, setQuery] = useState('')
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SavedBuild | null>(null)
  const [page, setPage] = useState(1)
  const [versionFilter, setVersionFilter] = useState('all')
  const [assetIndexes, setAssetIndexes] = useState<Record<string, SpriteIndex>>({})
  const [classCatalogs, setClassCatalogs] = useState<Record<string, TreeConstants['classes']>>({})
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)

  const sortedBuilds = useMemo(() => [...savedBuilds].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [savedBuilds])
  const builds = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return sortedBuilds
    return sortedBuilds.filter((build) => {
      const classes = classCatalogs[build.treeVersion]
        || (treeData?.version.version === build.treeVersion ? treeData.constants.classes : undefined)
      const cls = classes?.[build.selectedClassId]
      const asc = cls?.ascendancies.find((item) => (item.id || item.name) === build.selectedAscendancyId)
      return [build.name, cls?.name, cls?.displayName, asc?.name, asc?.displayName,
        cls && translateClassName(cls.displayName || cls.name, lang),
        asc && translateClassName(asc.displayName || asc.name, lang), buildRealmLabel(build.realm, lang)]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(normalized))
    })
  }, [query, sortedBuilds, treeData, classCatalogs, lang])
  const buildVersions = useMemo(() => [...new Set(savedBuilds.map((build) => build.treeVersion).filter(Boolean))]
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })), [savedBuilds])
  const filteredBuilds = useMemo(() => versionFilter === 'all'
    ? builds
    : builds.filter((build) => build.treeVersion === versionFilter), [builds, versionFilter])
  const pageCount = Math.max(1, Math.ceil(filteredBuilds.length / BUILDS_PER_PAGE))
  const currentPage = Math.min(page, pageCount)
  const pageStart = (currentPage - 1) * BUILDS_PER_PAGE
  const pagedBuilds = filteredBuilds.slice(pageStart, pageStart + BUILDS_PER_PAGE)

  useEffect(() => {
    setPage(1)
  }, [query, versionFilter])

  useEffect(() => {
    if (versionFilter !== 'all' && !buildVersions.includes(versionFilter)) setVersionFilter('all')
  }, [buildVersions, versionFilter])

  useEffect(() => {
    const versions = [...new Set([treeVersion, ...savedBuilds.map((build) => build.treeVersion)].filter(Boolean))]
    let active = true
    void Promise.all(versions.map(async (version) => [version, await loadTreeAssetIndex(version)] as const))
      .then((entries) => {
        if (active) setAssetIndexes(Object.fromEntries(entries))
      })
    return () => { active = false }
  }, [savedBuilds, treeVersion])

  useEffect(() => {
    const versions = [...new Set(savedBuilds.map((build) => build.treeVersion).filter(Boolean))]
    let active = true
    void Promise.all(versions.map(async (version) => [version, treeData?.version.version === version
      ? treeData.constants.classes : await loadTreeClassCatalog(version)] as const))
      .then((entries) => {
        if (!active) return
        const catalogs: Record<string, TreeConstants['classes']> = {}
        for (const [version, classes] of entries) {
          if (classes) catalogs[version] = classes
        }
        setClassCatalogs(catalogs)
      })
    return () => { active = false }
  }, [savedBuilds, treeData])

  useEffect(() => {
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  useEffect(() => {
    if (!rowMenu) return
    const closeMenu = (event?: Event) => {
      if (event?.target instanceof Element && event.target.closest('.row-menu, [data-build-menu-trigger]')) return
      setRowMenu(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRowMenu(null)
    }
    document.addEventListener('pointerdown', closeMenu)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [rowMenu])

  useEffect(() => {
    setRowMenu(null)
  }, [currentPage, query, versionFilter])

  const toggleRowMenu = (buildId: string, button: HTMLButtonElement) => {
    if (rowMenu?.buildId === buildId) {
      setRowMenu(null)
      return
    }
    const build = savedBuilds.find((item) => item.id === buildId)
    const rect = button.getBoundingClientRect()
    const supportsAutoUpdate = build && canCheckBuildUpdate(build) && window.pob2Desktop
    const width = supportsAutoUpdate ? ROW_MENU_UPDATE_WIDTH : ROW_MENU_WIDTH
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))
    const menuHeight = supportsAutoUpdate
      ? ROW_MENU_UPDATE_HEIGHT + (build.autoUpdate?.backup ? 27 : 0)
      : ROW_MENU_HEIGHT + (build && canCheckBuildUpdate(build) ? 27 : 0)
    const top = rect.bottom + menuHeight + 8 <= window.innerHeight
      ? rect.bottom + 4
      : Math.max(8, rect.top - menuHeight - 4)
    setRowMenu({ buildId, left, top })
  }

  const buildClass = (build: SavedBuild) => {
    const classes = classCatalogs[build.treeVersion]
      || (treeData?.version.version === build.treeVersion ? treeData.constants.classes : undefined)
    const cls = classes?.[build.selectedClassId]
    const asc = cls?.ascendancies.find((item) => (item.id || item.name) === build.selectedAscendancyId)
    const imageName = asc?.background?.image || cls?.background?.image
    return {
      name: cls ? translateClassName(cls.displayName || cls.name, lang) : build.selectedClassId,
      ascendancy: asc ? translateClassName(asc.displayName || asc.name, lang) : '',
      imageSprite: findBuildAssetSprite(assetIndexes, imageName, [build.treeVersion, treeVersion]),
    }
  }

  const openBuildFromRow = (event: MouseEvent<HTMLTableRowElement>, build: SavedBuild) => {
    const target = event.target
    if (!(target instanceof Element) || target.closest('button, a, input, select, textarea, label, [role="dialog"], [data-build-row-ignore]')) return
    onOpen(build)
  }

  const armedCount = monitoring?.purchaseTargets.filter((target) => target.status === 'armed').length || 0
  const pendingCount = monitoring?.targets.reduce((total, target) => total + target.pendingOpportunityCount, 0) || 0
  const isActivelyMonitoring = armedCount > 0 && !monitoring?.globalPaused

  return (
    <div className="build-center build-center-home">
      <BuildCenterNav active="center" onCenter={() => {}} onLibrary={onLibrary} onTradeCenter={onTradeCenter} onCurrencyMarket={onCurrencyMarket} onCampaignStats={onCampaignStats} onGameOverlays={onGameOverlays} onMacros={onMacros} onCommunity={onCommunity} onReference={onReference} onAbout={onAbout} />
      <header className="center-app-bar">
        <div className="center-hero">
          <span className="center-hero-mark" aria-hidden="true">
            <LayoutDashboard />
          </span>
          <div className="center-hero-copy">
            <div className="center-hero-title">
              <h1>{l('Build center', '构筑中心', '構築中心', '빌드 센터')}</h1>
              <span className={`center-hero-count${savedBuilds.length ? '' : ' quiet'}`}><i aria-hidden="true" />{l(`${savedBuilds.length} builds`, `${savedBuilds.length} 个构筑`, `${savedBuilds.length} 個構築`, `빌드 ${savedBuilds.length}개`)}</span>
              <div className="center-update-slot" ref={updateControlRef} />
            </div>
            <p>{l('Manage local builds, search and filter them, and enter the build workspace.', '管理本地构筑、搜索筛选构筑，并进入构筑编辑工作区', '管理本機構築、搜尋篩選構築，並進入構築編輯工作區', '로컬 빌드를 관리하고 검색·필터링하며 빌드 작업 공간으로 이동합니다.')}</p>
          </div>
        </div>
        <div className="center-actions">
          <AgentLauncher />
          <GameRuntimeIndicator realm={gameRealm} launching={gameLaunching} onLaunch={gameRealm === 'global' ? onLaunchGame : undefined} />
          <GameOverlaysCommand />
          <button type="button" className={`icon-command${timerVisible ? ' active' : ''}`} onClick={onTimer} title={timerVisible ? l('Close map timer', '关闭地图计时器', '關閉地圖計時器', '지도 타이머 닫기') : l('Open map timer', '打开地图计时器', '開啟地圖計時器', '지도 타이머 열기')} aria-label={timerVisible ? l('Close map timer', '关闭地图计时器', '關閉地圖計時器', '지도 타이머 닫기') : l('Open map timer', '打开地图计时器', '開啟地圖計時器', '지도 타이머 열기')} aria-pressed={timerVisible === true}><Clock3 /></button>
          <button type="button" className="icon-command toolbar-community-button" onClick={onCommunity} title={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')} aria-label={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')}><Headphones /></button>
          <button type="button" className="icon-command" onClick={onSettings} title={l('Global settings', '全局设置', '全域設定', '전역 설정')} aria-label={l('Global settings', '全局设置', '全域設定', '전역 설정')}><Settings /></button>
          <button type="button" className="icon-command" onClick={onAbout} title={l('Help and about', '帮助与关于', '說明與關於', '도움말 및 정보')} aria-label={l('Help and about', '帮助与关于', '說明與關於', '도움말 및 정보')}><CircleHelp /></button>
          <AccountStatus />
        </div>
        <div className="center-command-row">
          <div><button className="secondary-command" onClick={onImportFromNinja} title={l('Open Ninja in Reference, enter a character build page, then click “导入到 SuperPoE” at the top right.', '打开资料参考中的忍者网，进入角色构筑页后点击网页右上角的「导入到 SuperPoE」', '開啟資料參考中的忍者網，進入角色構築頁後點擊網頁右上角的「导入到 SuperPoE」', '참고 자료에서 닌자를 열고 캐릭터 빌드 페이지로 이동한 뒤 오른쪽 위의 “导入到 SuperPoE”를 클릭하세요.')}><BookOpen /><span>{l('Import from Ninja', '从忍者网导入', '從忍者網匯入', '닌자에서 가져오기')}</span></button><button className="secondary-command" onClick={onImport}><FileInput /><span>{l('Import build', '导入构筑', '匯入構築', '빌드 가져오기')}</span></button>{NEW_BUILD_ENTRY_VISIBLE && <button className="primary-command" onClick={onCreate}><Plus /><span>{l('New build', '新建构筑', '新增構築', '새 빌드')}</span></button>}</div>
        </div>
      </header>

      <main className="build-center-content">
        {savedBuilds.length === 0 ? (
          <section className="center-empty-state">
            <span className="empty-build-mark" aria-hidden="true"><img src="/assets/ui/superpoe2-logo.png" alt="" /></span>
            <h2>{l('No local builds yet', '还没有本地构筑', '尚無本機構築', '로컬 빌드가 없습니다')}</h2>
            <p className="center-empty-description">{NEW_BUILD_ENTRY_VISIBLE
              ? l('Start from scratch, import a PoB code, or open Ninja to import a character build.', '从零新建构筑、导入 PoB 代码，或打开忍者网导入角色构筑。', '從零新增構築、匯入 PoB 代碼，或開啟忍者網匯入角色構築。', '처음부터 빌드를 만들거나 PoB 코드를 가져오거나 닌자에서 캐릭터 빌드를 가져와 시작하세요.')
              : l('Import a PoB code, or open Ninja to import a character build.', '导入 PoB 代码，或打开忍者网导入角色构筑。', '匯入 PoB 代碼，或開啟忍者網匯入角色構築。', 'PoB 코드를 가져오거나 닌자에서 캐릭터 빌드를 가져와 시작하세요.')}</p>
            <div className="center-empty-starters">
              {NEW_BUILD_ENTRY_VISIBLE && <button type="button" className="center-empty-starter primary-starter" onClick={onCreate}>
                <span className="center-empty-starter-icon" aria-hidden="true"><Plus /></span>
                <span className="center-empty-starter-copy">
                  <strong>{l('New build', '新建构筑', '新增構築', '새 빌드')}</strong>
                  <small>{l('Configure passives and equipment from scratch.', '从零开始配置天赋与装备', '從零開始配置天賦與裝備', '처음부터 패시브와 장비를 구성합니다.')}</small>
                </span>
              </button>}
              <button type="button" className="center-empty-starter" onClick={onImport}>
                <span className="center-empty-starter-icon" aria-hidden="true"><FileInput /></span>
                <span className="center-empty-starter-copy">
                  <strong>{l('Import build', '导入构筑', '匯入構築', '빌드 가져오기')}</strong>
                  <small>{l('Paste a PoB code or open a local build file.', '粘贴 PoB 代码或打开本地构筑文件', '貼上 PoB 代碼或開啟本機構築檔案', 'PoB 코드를 붙여넣거나 로컬 빌드 파일을 엽니다.')}</small>
                </span>
              </button>
              <button type="button" className="center-empty-starter" onClick={onImportFromNinja}>
                <span className="center-empty-starter-icon" aria-hidden="true"><BookOpen /></span>
                <span className="center-empty-starter-copy">
                  <strong>{l('Import from Ninja', '从忍者网导入', '從忍者網匯入', '닌자에서 가져오기')}</strong>
                  <small>{l('Open a character build page, then click the import button at the top right.', '进入角色构筑页后，点击网页右上角的导入按钮', '進入角色構築頁後，點擊網頁右上角的匯入按鈕', '캐릭터 빌드 페이지에서 오른쪽 위의 가져오기 버튼을 클릭하세요.')}</small>
                </span>
              </button>
            </div>
            <div className="center-empty-links">
              <button type="button" className="center-empty-link" onClick={onOpenFile}><FolderOpen />{l('Open build file', '打开构筑文件', '開啟構築檔案', '빌드 파일 열기')}</button>
              <button type="button" className="center-empty-link" onClick={onTradeCenter}><Store />{l('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화')}</button>
            </div>
          </section>
        ) : (
          <section className="build-table-section" id="build-table-section">
            <div className="center-section-title"><h2>{l('My builds', '我的构筑', '我的構築', '내 빌드')}</h2><span>{filteredBuilds.length}</span><label className="build-list-search"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={l('Search builds, classes, or ascendancies', '搜索构筑、职业或升华', '搜尋構築、職業或昇華', '빌드, 클래스 또는 전직 검색')} /></label><label className="build-version-filter"><ListFilter /><select value={versionFilter} onChange={(event) => setVersionFilter(event.target.value)} aria-label={l('Filter builds by version', '按版本筛选构筑', '依版本篩選構築', '버전별 빌드 필터')}><option value="all">{l('All versions', '全部版本', '所有版本', '모든 버전')}</option>{buildVersions.map((version) => <option key={version} value={version}>{version.replace('_', '.')}</option>)}</select></label></div>
            <div className="build-table-wrap">
              <div className="build-table-viewport">
                <table className="build-table">
                  <thead><tr><th>{l('Build', '构筑名', '構築名稱', '빌드')}</th><th>{l('Class / Ascendancy', '职业 / 升华', '職業 / 昇華', '클래스 / 전직')}</th><th>{l('Version', '版本', '版本', '버전')}</th><th>{l('Passives', '天赋点数', '天賦點數', '패시브')}</th><th>{l('Modified', '修改时间', '修改時間', '수정일')}</th><th>{l('Source', '来源', '來源', '출처')}</th><th aria-label={l('Actions', '操作', '操作', '작업')} /></tr></thead>
                  <tbody>{pagedBuilds.map((build) => {
                    const info = buildClass(build)
                    const characterLevel = build.characterLevel || getBuildCharacterLevel(build.importedBuildCode) || 1
                    return <tr key={build.id} onClick={(event) => openBuildFromRow(event, build)}>
                      <td><div className="build-name-cell"><span><TreeAssetImage sprite={info.imageSprite} alt="" decoding="async" fallback={info.name.slice(0, 1)} /></span><strong>{build.name}</strong><em className={`realm-tag ${build.realm}`}>{buildRealmLabel(build.realm, lang)}</em></div></td>
                      <td><strong>Lv.{characterLevel} · {info.name}</strong><small>{info.ascendancy || l('No ascendancy', '未选择升华', '未選擇昇華', '전직 선택 안 함')}</small></td>
                      <td>{build.treeVersion.replace('_', '.')}</td>
                      <td>{build.allocatedNodes.length}</td>
                      <td>{formatUpdatedAt(build.updatedAt, lang)}</td>
                      <td>
                        <div className="build-source-cell">
                          <BuildSource source={build.source || (build.importedBuildCode ? 'pob' : 'local')} sourceUrl={build.sourceUrl} />
                          {window.pob2Desktop && canCheckBuildUpdate(build) && <BuildAutoUpdateStatus build={build} progress={autoUpdateProgress} lang={lang} />}
                        </div>
                      </td>
                      <td className="build-row-actions"><button className="icon-command compact" data-build-menu-trigger onClick={(event) => toggleRowMenu(build.id, event.currentTarget)} aria-expanded={rowMenu?.buildId === build.id} aria-label={l('More actions', '更多操作', '更多操作', '추가 작업')}><MoreVertical /></button></td>
                    </tr>
                  })}</tbody>
                </table>
                {filteredBuilds.length === 0 && <div className="table-empty">{l('No matching builds', '没有匹配的构筑', '沒有符合的構築', '일치하는 빌드가 없습니다')}</div>}
              </div>
              <footer className="build-pagination">
                <span>{filteredBuilds.length === 0 ? '0' : `${pageStart + 1}-${Math.min(pageStart + BUILDS_PER_PAGE, filteredBuilds.length)}`} / {filteredBuilds.length}</span>
                <div>
                  <button className="icon-command compact" disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} title={l('Previous page', '上一页', '上一頁', '이전 페이지')} aria-label={l('Previous page', '上一页', '上一頁', '이전 페이지')}><ChevronLeft /></button>
                  <span>{currentPage} / {pageCount}</span>
                  <button className="icon-command compact" disabled={currentPage >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))} title={l('Next page', '下一页', '下一頁', '다음 페이지')} aria-label={l('Next page', '下一页', '下一頁', '다음 페이지')}><ChevronRight /></button>
                </div>
              </footer>
            </div>
          </section>
        )}
      </main>
      {rowMenu && (() => {
        const build = savedBuilds.find((item) => item.id === rowMenu.buildId)
        if (!build) return null
        const canRefresh = canCheckBuildUpdate(build)
        const supportsAutoUpdate = canRefresh && Boolean(window.pob2Desktop)
        const enabled = Boolean(build.autoUpdate?.enabled)
        const runUpdateAction = (action: () => void) => {
          try { action() }
          catch (error) { onAutoUpdateError(error instanceof Error ? error.message : String(error)) }
        }
        return createPortal(
          <div className={`row-menu row-menu-build${supportsAutoUpdate ? ' row-menu-build-sync' : ''}`} style={{ left: rowMenu.left, top: rowMenu.top }} role="menu">
            <button role="menuitem" onClick={() => { setRowMenu(null); onOpen(build) }}>{l('Open', '打开', '開啟', '열기')}</button>
            {supportsAutoUpdate && (
              <div className="build-sync-menu-control" role="presentation">
                <button type="button" role="menuitemcheckbox" aria-checked={enabled} aria-describedby="build-sync-menu-description"
                  onClick={() => runUpdateAction(() => setBuildAutoUpdate(build.id, !enabled))}>
                  {l('Auto-update', '自动更新', '自動更新', '자동 업데이트')}
                  <span className="build-sync-switch" aria-hidden="true"><span /></span>
                </button>
                <p id="build-sync-menu-description">
                  {l('Apply source updates automatically and keep the previous version.', '自动应用来源更新，更新前保留上一版。', '自動套用來源更新，更新前保留上一版。', '출처의 업데이트를 자동 적용하고 이전 버전을 보관합니다.')}
                </p>
              </div>
            )}
            {canRefresh && <button role="menuitem" onClick={() => { setRowMenu(null); onCheckForUpdate(build) }}><RefreshCw />{l('Check for updates', '检查更新', '檢查更新', '업데이트 확인')}</button>}
            {supportsAutoUpdate && build.autoUpdate?.backup && (
              <button role="menuitem" onClick={() => {
                setRowMenu(null)
                runUpdateAction(() => restoreBuildBeforeAutoUpdate(build.id))
              }}><RotateCcw />{l('Restore previous version', '恢复上一版', '還原上一版', '이전 버전 복원')}</button>
            )}
            <button role="menuitem" className="danger" onClick={() => { setRowMenu(null); setDeleteTarget(build) }}><Trash2 />{l('Delete', '删除', '刪除', '삭제')}</button>
          </div>,
          document.body,
        )
      })()}
      {deleteTarget && createPortal(
        <div className="modal-backdrop" role="presentation">
          <section className="confirm-dialog build-delete-confirm" role="alertdialog" aria-modal="true" aria-labelledby="delete-build-title">
            <AlertTriangle />
            <h2 id="delete-build-title">{l('Delete build?', '删除构筑？', '刪除構築？', '빌드를 삭제할까요?')}</h2>
            <p>{l(`Delete "${deleteTarget.name}"? This action cannot be undone.`, `确定要删除“${deleteTarget.name}”吗？此操作不能撤销。`, `確定要刪除「${deleteTarget.name}」嗎？此操作無法復原。`, `“${deleteTarget.name}” 빌드를 삭제할까요? 이 작업은 취소할 수 없습니다.`)}</p>
            <footer>
              <button className="secondary-command" onClick={() => setDeleteTarget(null)}>{l('Cancel', '取消', '取消', '취소')}</button>
              <button className="primary-command danger-command" onClick={() => { deleteBuild(deleteTarget.id); setDeleteTarget(null) }}><Trash2 />{l('Delete', '确认删除', '確認刪除', '삭제')}</button>
            </footer>
          </section>
        </div>,
        document.body,
      )}
    </div>
  )
}
