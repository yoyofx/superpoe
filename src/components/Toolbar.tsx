import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BuildSource } from '@/components/BuildSource'
import type { SavedBuild } from '@/types/tree'
import {
  Archive,
  BarChart3,
  Check,
  ChevronDown,
  CircleHelp,
  BellRing,
  ArrowLeft,
  Clock3,
  FileInput,
  FileOutput,
  Files,
  Globe2,
  Headphones,
  LockKeyhole,
  MoreVertical,
  Redo2,
  Save,
  Search,
  Settings,
  Sparkles,
  Store,
  Swords,
  Undo2,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { ExportPanel } from '@/components/ExportPanel'
import { TreeAssetImage } from '@/components/TreeAssetImage'
import { getBuildCharacterLevel } from '@/engine/buildCode'
import { getTreeAssetSprite, loadTreeAssetIndex } from '@/engine/treeAssetIndex'
import type { SpriteIndex } from '@/engine/spriteLoader'
import { translateGameText } from '@/i18n/translationLoader'
import { useTranslation } from '@/i18n/useTranslation'
import { buildRealmLabel } from '@/engine/buildRealm'
import { SUPERPOE_NAME, SUPERPOE_VERSION_LABEL } from '@/engine/appVersion'
import { GameRuntimeIndicator } from '@/components/GameRuntimeIndicator'
import { GameOverlaysCommand } from '@/components/overlays/GameOverlaysCommand'
import { MAX_ACTIVE_PURCHASE_TARGETS, type MarketMonitoringSnapshot } from '@/types/market'
import { uiText } from '@/i18n/uiLocale'
import { AccountStatus } from '@/components/AuthGate'
import { AskAbout,AgentLauncher,CaptureButton } from '@/agent/AgentWorkspace'
import { GlobalNavigation } from '@/components/GlobalNavigation'
import {
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  useTreeStore,
} from '@/store/treeStore'

export type WorkspaceView = 'passive' | 'equipment' | 'skills' | 'analysis'
type ToolbarMenu = 'file' | 'export' | null

interface ToolbarProps {
  activeView: WorkspaceView
  onViewChange: (view: WorkspaceView) => void
  onBuildChat?: () => void
  onTradeCenter: () => void
  onCommunity: () => void
  monitoring?: MarketMonitoringSnapshot | null
  buildName: string
  buildSource: SavedBuild['source']
  buildSourceUrl?: string | null
  onBuildNameChange: (name: string) => void
  saveStatus: 'saved' | 'dirty' | 'saving' | 'error'
  onBack: () => void
  onLibrary: () => void
  onImport: () => void
  onSave: () => void
  onSaveCopy: () => void
  onSettings: () => void
  onTimer: () => void
}

const VIEW_ICONS = {
  equipment: Swords,
  passive: Workflow,
  skills: Sparkles,
  analysis: BarChart3,
}

const VIEW_ORDER: WorkspaceView[] = ['equipment', 'skills', 'passive', 'analysis']

function TreeZoomControls() {
  const { t } = useTranslation()
  const zoom = useTreeStore((state) => state.zoom)
  const treeData = useTreeStore((state) => state.treeData)
  const setZoom = useTreeStore((state) => state.setZoom)

  const handleZoomFit = useCallback(() => {
    if (!treeData) return
    const constants = treeData.constants
    const treeWidth = constants.max_x - constants.min_x
    const treeHeight = constants.max_y - constants.min_y
    const viewportWidth = Math.max(1, window.innerWidth - 520)
    const viewportHeight = Math.max(1, window.innerHeight - 94)
    const fitZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min(viewportWidth / treeWidth, viewportHeight / treeHeight) * 0.94))
    useTreeStore.setState({
      zoom: fitZoom,
      offsetX: -(constants.min_x + constants.max_x) / 2,
      offsetY: -(constants.min_y + constants.max_y) / 2,
    })
  }, [treeData])

  const resetZoom = useCallback(() => {
    if (!treeData) return
    const constants = treeData.constants
    useTreeStore.setState({
      zoom: DEFAULT_ZOOM,
      offsetX: -(constants.min_x + constants.max_x) / 2,
      offsetY: -(constants.min_y + constants.max_y) / 2,
    })
  }, [treeData])

  return (
    <div className="zoom-control">
      <button onClick={() => setZoom(Math.max(MIN_ZOOM, zoom / 1.3))} title={t('toolbar.zoomOut')} aria-label={t('toolbar.zoomOut')}><ZoomOut /></button>
      <button onClick={resetZoom} title={t('toolbar.zoomReset')}>{Math.round(zoom * 100)}%</button>
      <button onClick={handleZoomFit} title={t('toolbar.zoomFit')}>{t('toolbar.fit')}</button>
      <button onClick={() => setZoom(Math.min(MAX_ZOOM, zoom * 1.3))} title={t('toolbar.zoomIn')} aria-label={t('toolbar.zoomIn')}><ZoomIn /></button>
    </div>
  )
}

export function Toolbar({ onBuildChat, activeView, onViewChange, onTradeCenter, onCommunity, monitoring, buildName, buildSource, buildSourceUrl, onBuildNameChange, saveStatus, onBack, onLibrary, onImport, onSave, onSaveCopy, onSettings, onTimer }: ToolbarProps) {
  const { t, lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const selectedNode = useTreeStore(s=>s.selectedNodeId?s.treeData?.nodes[s.selectedNodeId]:undefined)
  const treeVersion = useTreeStore((state) => state.treeVersion)
  const selectedClassId = useTreeStore((state) => state.selectedClassId)
  const selectedAscendancyId = useTreeStore((state) => state.selectedAscendancyId)
  const searchQuery = useTreeStore((state) => state.searchQuery)
  const searchMatchCount = useTreeStore((state) => state.searchMatchCount)
  const allocatedNodes = useTreeStore((state) => state.allocatedNodes)
  const treeEditMode = useTreeStore((state) => state.treeEditMode)
  const weaponSetMode = useTreeStore((state) => state.weaponSetMode)
  const undoStack = useTreeStore((state) => state.undoStack)
  const redoStack = useTreeStore((state) => state.redoStack)
  const treeData = useTreeStore((state) => state.treeData)
  const buildRealm = useTreeStore((state) => state.buildRealm)
  const pobBuildRevision = useTreeStore((state) => state.pobBuildRevision)
  const getActivePobCode = useTreeStore((state) => state.getActivePobCode)
  const setBuildRealm = useTreeStore((state) => state.setBuildRealm)
  const selectClass = useTreeStore((state) => state.selectClass)
  const selectAscendancy = useTreeStore((state) => state.selectAscendancy)
  const setTreeEditMode = useTreeStore((state) => state.setTreeEditMode)
  const setWeaponSetMode = useTreeStore((state) => state.setWeaponSetMode)
  const setSearchQuery = useTreeStore((state) => state.setSearchQuery)
  const performSearch = useTreeStore((state) => state.performSearch)
  const undo = useTreeStore((state) => state.undo)
  const redo = useTreeStore((state) => state.redo)

  const [activeMenu, setActiveMenu] = useState<ToolbarMenu>(null)
  const [realmMenuOpen, setRealmMenuOpen] = useState(false)
  const realmPickerRef = useRef<HTMLDivElement>(null)
  const fileMenuRef = useRef<HTMLDivElement>(null)
  const filePopoverRef = useRef<HTMLDivElement>(null)

  const [assetIndex, setAssetIndex] = useState<SpriteIndex>({})

  useEffect(() => {
    let active = true
    setAssetIndex({})
    void loadTreeAssetIndex(treeVersion).then((index) => {
      if (active) setAssetIndex(index)
    })
    return () => { active = false }
  }, [treeVersion])

  useEffect(() => {
    const timer = window.setTimeout(() => performSearch(searchQuery), 180)
    return () => window.clearTimeout(timer)
  }, [performSearch, searchQuery])

  useEffect(() => {
    if (!realmMenuOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!realmPickerRef.current?.contains(event.target as Node)) setRealmMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRealmMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [realmMenuOpen])

  useEffect(() => {
    if (!activeMenu) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (!fileMenuRef.current?.contains(target) && !filePopoverRef.current?.contains(target)) setActiveMenu(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveMenu(null)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [activeMenu])

  const classEntries = Object.entries(treeData?.constants?.classes || {})
  const currentClass = treeData?.constants?.classes?.[selectedClassId]
  const ascendancies = currentClass?.ascendancies || []
  const currentAscendancy = ascendancies.find((asc) => (asc.id || asc.name) === selectedAscendancyId)
  const className = currentClass ? translateGameText(currentClass.displayName || currentClass.name, lang) : 'Character'
  const ascendancyName = currentAscendancy
    ? translateGameText(currentAscendancy.displayName || currentAscendancy.name, lang)
    : ''
  const characterImageSprite = getTreeAssetSprite(
    assetIndex,
    currentAscendancy?.background?.image || currentClass?.background?.image,
  )
  const characterLevel = useMemo(() => {
    const code = getActivePobCode()
    if (!code) return '1'
    return String(getBuildCharacterLevel(code) || '--')
  }, [getActivePobCode, pobBuildRevision])
  const viewLabels = useMemo(() => ({
    passive: uiText(lang, 'Passive', '天赋', '天賦', '패시브'),
    equipment: uiText(lang, 'Equipment', '装备', '裝備', '장비'),
    skills: uiText(lang, 'Skills', '技能', '技能', '스킬'),
    analysis: uiText(lang, 'Analysis', '分析', '分析', '분석'),
  }), [lang])
  const saveLabels = {
    saved: l('Saved', '已保存', '已儲存', '저장됨'),
    dirty: l('Save changes', '保存修改', '儲存修改', '변경 사항 저장'),
    saving: l('Saving', '正在保存', '正在儲存', '저장 중'),
    error: l('Retry save', '重试保存', '重試儲存', '저장 재시도'),
  }
  const saveTitles = {
    saved: l('Save build', '保存构筑', '儲存構築', '빌드 저장'),
    dirty: l('Save unsaved changes', '保存未保存的修改', '儲存未儲存的修改', '저장하지 않은 변경 사항 저장'),
    saving: l('Saving build', '正在保存构筑', '正在儲存構築', '빌드 저장 중'),
    error: l('Save failed; click to retry', '保存失败，点击重试', '儲存失敗，點擊重試', '저장 실패, 클릭하여 재시도'),
  }

  const toggleMenu = (menu: Exclude<ToolbarMenu, null>) => {
    setActiveMenu((current) => current === menu ? null : menu)
  }
  const armedCount = monitoring?.purchaseTargets.filter((target) => target.status === 'armed').length || 0
  const pendingCount = monitoring?.targets.reduce((total, target) => total + target.pendingOpportunityCount, 0) || 0
  const isActivelyMonitoring = armedCount > 0 && !monitoring?.globalPaused

  return (
    <header className="workbench-header">
      <div className="app-command-bar">
        <div className="app-brand" aria-label={SUPERPOE_NAME}>
          <img className="app-brand-logo" src="/assets/ui/superpoe2-logo.png" alt="" />
          <span><strong>{SUPERPOE_NAME}</strong><small>{SUPERPOE_VERSION_LABEL}</small></span>
        </div>

        <div className="current-build">
          <GlobalNavigation />
          <button className="icon-command compact back-command" onClick={onBack} title={l('Go back', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')} aria-label={l('Go back', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')}><ArrowLeft /></button>
          <span className="current-build-profile">
            <span className="class-emblem">
              <TreeAssetImage sprite={characterImageSprite} alt="" decoding="async" fallback={className.slice(0, 1)} />
            </span>
            <span className="current-build-copy">
              <span className="current-build-name-row">
                <input
                  className="current-build-name"
                  value={buildName}
                  maxLength={80}
                  onChange={(event) => onBuildNameChange(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
                  aria-label={l('Build name', '构筑名称', '構築名稱', '빌드 이름')}
                  title={l('Rename build', '修改构筑名称', '重新命名構築', '빌드 이름 변경')}
                />
                <BuildSource source={buildSource} sourceUrl={buildSourceUrl} />
              </span>
              <small>Lv.{characterLevel} · {className}{ascendancyName ? ` · ${ascendancyName}` : ''}</small>
            </span>
            <span className="character-summary-tooltip" role="tooltip">
              <strong>{l('Character details', '人物基本信息', '角色基本資訊', '캐릭터 정보')}</strong>
              <span><i>{l('Level', '等级', '等級', '레벨')}</i><b>{characterLevel}</b></span>
              <span><i>{l('Class', '职业', '職業', '클래스')}</i><b>{className}</b></span>
              <span><i>{l('Ascendancy', '升华', '昇華', '전직')}</i><b>{ascendancyName || l('Not selected', '未选择', '未選擇', '선택 안 함')}</b></span>
              <span><i>{l('Realm', '服务器', '伺服器', '리전')}</i><b>{buildRealmLabel(buildRealm, lang)}</b></span>
              <span><i>{l('Tree version', '天赋版本', '天賦版本', '트리 버전')}</i><b>{treeVersion.replace('_', '.')}</b></span>
              <span><i>{l('Allocated passives', '已分配天赋', '已配置天賦', '할당된 패시브')}</i><b>{allocatedNodes.size}</b></span>
            </span>
          </span>
        </div>

        <div className="command-actions">
          <div className={`build-context-control ${buildRealm}`}>
            <span className="version-indicator" title={l('Build version is fixed', '构筑版本已确定', '構築版本已確定', '빌드 버전이 고정되었습니다')} aria-label={`${t('toolbar.version')} ${treeVersion.replace('_', '.')}`}>
              <LockKeyhole />
              <span>{treeVersion.replace('_', '.')}</span>
            </span>
            <div className="build-status-control">
              <div className="build-realm-picker" ref={realmPickerRef}>
                <button
                  type="button"
                  className="build-realm-trigger"
                  onClick={() => setRealmMenuOpen((open) => !open)}
                  aria-label={l('Game realm', '游戏服务器', '遊戲伺服器', '게임 리전')}
                  aria-haspopup="listbox"
                  aria-expanded={realmMenuOpen}
                  title={l('Change this build realm', '修改当前构筑的游戏服务器', '修改目前構築的遊戲伺服器', '현재 빌드의 게임 리전 변경')}
                >
                  <Globe2 aria-hidden="true" />
                  <span>{buildRealmLabel(buildRealm, lang)}</span>
                  <ChevronDown aria-hidden="true" />
                </button>
                {realmMenuOpen && <div className="build-realm-menu" role="listbox" aria-label={l('Game realm', '游戏服务器', '遊戲伺服器', '게임 리전')}>
                  {(['cn', 'global'] as const).map((realm) => <button
                    key={realm}
                    type="button"
                    role="option"
                    aria-selected={buildRealm === realm}
                    className={buildRealm === realm ? 'active' : ''}
                    onClick={() => { setBuildRealm(realm); setRealmMenuOpen(false) }}
                  >
                    <span>{buildRealmLabel(realm, lang)}</span>
                    {buildRealm === realm && <Check aria-hidden="true" />}
                  </button>)}
                </div>}
              </div>
            <button
              type="button"
              className={`save-state save-state-button ${saveStatus}`}
              onClick={() => { setActiveMenu(null); onSave() }}
              disabled={saveStatus === 'saving'}
              title={saveTitles[saveStatus]}
              aria-label={saveTitles[saveStatus]}
            >
              <Save />
              <i />
              <span>{saveLabels[saveStatus]}</span>
            </button>
            </div>
          </div>
          <div className="toolbar-file-group" ref={fileMenuRef}>
            <button className="primary-command toolbar-export-command" onClick={() => toggleMenu('export')} title={t('toolbar.exportTitle')} aria-label={l('Export build', '导出构筑', '匯出構築', '빌드 내보내기')} aria-expanded={activeMenu === 'export'}><FileOutput /><span>{l('Export', '导出', '匯出', '내보내기')}</span></button>
            <button className="icon-command toolbar-file-more" onClick={() => toggleMenu('file')} title={l('More build file actions', '更多构筑文件操作', '更多構築檔案操作', '더 많은 빌드 파일 작업')} aria-label={l('More build file actions', '更多构筑文件操作', '更多構築檔案操作', '더 많은 빌드 파일 작업')} aria-expanded={activeMenu === 'file'}><MoreVertical /></button>
          </div>
          <GameRuntimeIndicator />
          <GameOverlaysCommand />
          <button className="icon-command" onClick={onTimer} title={l('Open map timer', '打开地图计时器', '開啟地圖計時器', '지도 타이머 열기')} aria-label={l('Open map timer', '打开地图计时器', '開啟地圖計時器', '지도 타이머 열기')}><Clock3 /></button>
          <button className="icon-command toolbar-community-button" onClick={onCommunity} title={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')} aria-label={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')}><Headphones /></button>
          {activeView==='equipment'&&<CaptureButton image={{kind:'equipment'}}/>}
          {activeView==='passive'&&<CaptureButton image={{kind:'tree',nodes:selectedNode?[String(selectedNode.id)]:[]}}/>}
          {activeView==='passive'&&selectedNode&&<AskAbout subject={l('Passive','天赋','天賦','패시브')+' '+selectedNode.id+' · '+selectedNode.name}/>}
          <AgentLauncher />
          <button className="icon-command" onClick={() => { setActiveMenu(null); onSettings() }} title={l('Global settings', '全局设置', '全域設定', '전역 설정')} aria-label={l('Global settings', '全局设置', '全域設定', '전역 설정')}><Settings /></button>
          <AccountStatus />
        </div>
      </div>

      <div className="workspace-tabs-bar">
        <nav className="workspace-tabs" aria-label={l('Build workspace', '构筑编辑页面', '構築編輯頁面', '빌드 작업 공간')}>
          {VIEW_ORDER.map((view) => {
            const Icon = VIEW_ICONS[view]
            const count = view === 'passive' ? allocatedNodes.size : null
            return (
              <button key={view} className={activeView === view ? 'active' : ''} onClick={() => onViewChange(view)} aria-label={viewLabels[view]} title={viewLabels[view]}>
                <Icon /> <span>{viewLabels[view]}</span>{count != null && <small>{count}</small>}
              </button>
            )
          })}
          <i className="workspace-tabs-divider" aria-hidden="true" />
          {onBuildChat && (
            <button
              type="button"
              className="workspace-global-entry build-chat-entry"
              title={l('Open AI chat', '进入智能对话', '進入智慧對話', 'AI 대화 열기') + ' · ' + buildName}
              onClick={onBuildChat}
            >
              <Sparkles aria-hidden="true" />
              <span>{l('AI Workspace', 'AI 工作台', 'AI 工作台', 'AI 작업 공간')}</span>
            </button>
          )}
          <button className={`workspace-global-entry monitoring-entry${isActivelyMonitoring ? ' is-monitoring' : ''}`} onClick={onTradeCenter} aria-label={l('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화')} title={l('Open Marketplace Enhancements', '打开集市增强', '開啟市集增強', '거래소 강화 열기')}>
            <Store /><span>{l('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화')}</span>{isActivelyMonitoring && <span className="monitoring-tab-icon" aria-hidden="true"><BellRing /></span>}{monitoring && <small className="monitoring-tab-count">{armedCount}/{MAX_ACTIVE_PURCHASE_TARGETS}</small>}{pendingCount > 0 && <small className="monitoring-tab-alert">{pendingCount}</small>}
          </button>
          <button className="workspace-global-entry library-entry" onClick={onLibrary} aria-label={l('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리')} title={l('Open equipment library', '打开装备仓库', '開啟裝備倉庫', '장비 라이브러리 열기')}>
            <Archive /><span>{l('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리')}</span>
          </button>
        </nav>

        <div className="context-tools">
          {activeView === 'passive' && <>
            <label className="node-search">
              <Search />
              <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && performSearch(searchQuery)} placeholder={t('toolbar.search')} />
              {searchQuery && <span>{searchMatchCount}</span>}
            </label>
            <select className="context-select" value={selectedClassId} onChange={(event) => selectClass(event.target.value)} aria-label={t('toolbar.class')}>
              {classEntries.map(([id, cls]) => <option key={id} value={id}>{translateGameText(cls.displayName || cls.name, lang)}</option>)}
            </select>
            {ascendancies.length > 0 && <select className="context-select" value={selectedAscendancyId} onChange={(event) => selectAscendancy(event.target.value)} aria-label={t('toolbar.ascendancy')}>
              {ascendancies.map((asc) => <option key={asc.id || asc.name} value={asc.id || asc.name}>{translateGameText(asc.displayName || asc.name, lang)}</option>)}
            </select>}
            <div className="mode-control" aria-label={t('toolbar.weaponSet')}>
              <button className={treeEditMode ? 'active edit' : ''} onClick={() => setTreeEditMode(!treeEditMode)}>{t('toolbar.edit')}</button>
              <button disabled={!treeEditMode} className={treeEditMode && weaponSetMode === 0 ? 'active' : ''} onClick={() => setWeaponSetMode(0)}>{t('toolbar.both')}</button>
              <button disabled={!treeEditMode} className={treeEditMode && weaponSetMode === 1 ? 'active weapon-one' : ''} onClick={() => setWeaponSetMode(1)}>I</button>
              <button disabled={!treeEditMode} className={treeEditMode && weaponSetMode === 2 ? 'active weapon-two' : ''} onClick={() => setWeaponSetMode(2)}>II</button>
            </div>
            <button className="icon-command compact" disabled={!undoStack.length} onClick={undo} title={l('Undo', '撤销', '復原', '실행 취소')} aria-label={l('Undo', '撤销', '復原', '실행 취소')}><Undo2 /></button>
            <button className="icon-command compact" disabled={!redoStack.length} onClick={redo} title={l('Redo', '重做', '重做', '다시 실행')} aria-label={l('Redo', '重做', '重做', '다시 실행')}><Redo2 /></button>
            <TreeZoomControls />
          </>}

          <span className="toolbar-spacer" />
          <button className="icon-command compact" title={l('Help', '帮助', '說明', '도움말')} aria-label={l('Help', '帮助', '說明', '도움말')}><CircleHelp /></button>
        </div>
      </div>

      {activeMenu && <div className="command-popover" ref={filePopoverRef}>
        {activeMenu === 'export' && <ExportPanel embedded buildName={buildName} sourceUrl={buildSourceUrl} />}
        {activeMenu === 'file' && <div className="native-file-menu" role="menu">
          <button role="menuitem" onClick={() => { setActiveMenu(null); onImport() }}><FileInput /><span><strong>{l('Import build', '导入构筑', '匯入構築', '빌드 가져오기')}</strong><small>{l('Open a PoB Code or build file', '打开 PoB Code 或构筑文件', '開啟 PoB Code 或構築檔案', 'PoB Code 또는 빌드 파일 열기')}</small></span></button>
          <button role="menuitem" onClick={() => { setActiveMenu(null); onSaveCopy() }} disabled={saveStatus === 'saving'}><Files /><span><strong>{l('Save build copy', '保存构筑副本', '儲存構築副本', '빌드 복사본 저장')}</strong><small>{l('Create a portable .spoe native file', '创建可传输的 .spoe 原生文件', '建立可攜式 .spoe 原生檔案', '이동 가능한 .spoe 기본 파일 생성')}</small></span></button>
        </div>}
      </div>}
    </header>
  )
}
