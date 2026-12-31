import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, LoaderCircle, XCircle } from 'lucide-react'
import { getActiveBuildSession, useTreeStore } from '@/store/treeStore'
import { Toolbar } from '@/components/Toolbar'
import type { WorkspaceView } from '@/components/Toolbar'
import type { AnalysisPage } from '@/components/AttributeAnalysisPage'
import { useTranslation } from '@/i18n/useTranslation'
import { writePersistedImportedBuild } from '@/engine/buildPersistence'
import { BuildCenter } from '@/components/BuildCenter'
import { BuildUpdateDialog } from '@/components/BuildUpdateDialog'
import { AboutPage } from '@/components/AboutPage'
import { CommunityPage } from '@/components/CommunityPage'
import { ReferencePage } from '@/components/ReferencePage'
import { GameOverlaysPage } from '@/components/overlays/GameOverlaysPage'
import { CampaignStatisticsPage } from '@/components/story/CampaignStatisticsPage'
import { EquipmentLibraryPage } from '@/components/EquipmentLibraryPage'
import { MacroPage } from '@/components/MacroPage'
import { ControllerCoopPage } from '@/components/ControllerCoopPage'
import { NewBuildDialog, type NewBuildInput } from '@/components/NewBuildDialog'
import { UnifiedImportDialog, type ImportConfirmation } from '@/components/UnifiedImportDialog'
import { importPobBuildCode } from '@/engine/importPobBuildCode'
import { normalizePobBuildCodeResult } from '@/engine/pobItemCompatibility'
import { canCheckBuildUpdate, createImportedBuildAutoUpdate, fetchBuildUpdate, startBuildAutoUpdates } from '@/engine/buildAutoUpdate'
import { loadReferenceAutoUpdate } from '@/engine/referenceSites'
import type { SavedBuild } from '@/types/tree'
import type { ReferencePoeNinjaImportResult, ReferenceSiteId } from '@/types/reference'
import { NativeBuildOpenDialog } from '@/components/NativeBuildOpenDialog'
import {
  createSuperPoeBuildFile,
  parseSuperPoeBuildFile,
  sanitizeSuperPoeBuildFileName,
  type ParsedSuperPoeBuildFile,
} from '@/engine/superPoeBuildFile'
import { encodeBuildCode, encodeXmlToCode, getEncodeClassPayload } from '@/engine/buildCode'
import { compareBuildCodes, type BuildUpdateDiff, type BuildUpdateSection } from '@/engine/buildDiff'
import { mergeBuildUpdateCode } from '@/engine/buildUpdateMerge'
import { SUPERPOE_PACKAGE_VERSION } from '@/engine/appVersion'
import {useWorkspaceEnabled} from '@/agent/workspaceFlag'
import { AgentSettingsDialog } from '@/agent/AgentSettingsPane'
import { GlobalSettingsDialog } from '@/components/GlobalSettingsDialog'
import { loadAppSettings, saveAppSettings, type AppSettings } from '@/engine/appSettings'
import {
  applyRendererStorage,
  buildBackupFileName,
  collectRendererStorage,
  createSuperPoeBackup,
  parseSuperPoeBackup,
  type BackupStorageKey,
} from '@/engine/superPoeBackup'
import { AppUpdateControl } from '@/components/AppUpdateControl'
import type { MarketWorkspaceView } from '@/components/market/MarketShell'
import type { MarketMonitoringSnapshot } from '@/types/market'
import { getLocalizedNodeSearchName, type Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'
import { AuthGate, useAuth } from '@/components/AuthGate'
import { AUTH_ENABLED } from '@/engine/authConfig'
import { configureAnalytics, trackAnalytics } from '@/engine/analytics'
import { AgentWorkspace } from '@/agent/AgentWorkspace'
import { GlobalNavigationProvider, type GlobalNavigationTarget } from '@/components/GlobalNavigation'
import type { AgentAction, AgentBuildSnapshot, AgentTask } from '@/types/agent'
import { parseEquipmentObject } from '@/engine/equipment'
import { getRenderTreePoint, getSelectedAscendancyProjection } from '@/engine/treeRenderShared'

const KnowledgeWorkspace = lazy(() => import('@/knowledge/KnowledgeWorkspace'))
const TreePixiCanvas = lazy(() => import('@/components/TreePixiCanvas').then((module) => ({ default: module.TreePixiCanvas })))
const NodeTooltip = lazy(() => import('@/components/NodeTooltip').then((module) => ({ default: module.NodeTooltip })))
const JewelSocketPanel = lazy(() => import('@/components/JewelSocketPanel').then((module) => ({ default: module.JewelSocketPanel })))
const EquipmentPanel = lazy(() => import('@/components/EquipmentPanel').then((module) => ({ default: module.EquipmentPanel })))
const SkillsWorkspace = lazy(() => import('@/components/SkillsWorkspace').then((module) => ({ default: module.SkillsWorkspace })))
const AttributeAnalysisPage = lazy(() => import('@/components/AttributeAnalysisPage').then((module) => ({ default: module.AttributeAnalysisPage })))
const MarketShell = lazy(() => import('@/components/market/MarketShell').then((module) => ({ default: module.MarketShell })))
const CurrencyMarketPage = lazy(() => import('@/components/market/currency/CurrencyMarketPage').then((module) => ({ default: module.CurrencyMarketPage })))

function WorkspaceLoading({ language, error }: { language: Language; error?: string | null }) {
  return <section className={`workspace-loading${error ? ' error' : ''}`} role="status">
    {error ? <AlertTriangle /> : <LoaderCircle />}
    <strong>{error ? uiText(language, 'Passive tree data failed to load', '天赋树数据加载失败', '天賦樹資料載入失敗', '패시브 트리 데이터를 불러오지 못했습니다') : uiText(language, 'Preparing build editor', '正在准备构筑编辑器', '正在準備構築編輯器', '빌드 편집기 준비 중')}</strong>
    {error && <small>{error}</small>}
  </section>
}

function AuthenticatedWorkspace() {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const { session, requestLogin } = useAuth()
  const [deskRequest,requestDesk]=useState(0)
  const workspaceEnabled=useWorkspaceEnabled()
  const deskMemory=useMemo(()=>({views:new Map<string,import('./agent/DeskChat').DeskView>(),references:new Map<string,import('./knowledge/catalog').EntityRef[]>(),drafts:new Map<string,string>(),pins:new Map<string,AgentBuildSnapshot>(),labs:new Map<string,import('./agent/Lab').LabDraft>()}),[session?.user.id,workspaceEnabled])
  const [agentNavigation, setAgentNavigation] = useState<{ action: AgentAction }>()
  const agentBuildContext = useRef<{ session: ReturnType<typeof getActiveBuildSession>; signature: string; id: string } | null>(null)
  const agentUpdateBaseline = useRef<{ session: ReturnType<typeof getActiveBuildSession>; xml: string } | null>(null)
  const agentWeaponSet = useTreeStore((state) => state.activeWeaponSet)
  const hashLoadedRef = useRef(false)
  const cleanSignatureRef = useRef('')
  type AppScreen = GlobalNavigationTarget
  const [{ screen, history, hasOpenBuild }, setNavigation] = useState<{
    screen: AppScreen
    history: AppScreen[]
    hasOpenBuild: boolean
  }>({ screen: 'center', history: [], hasOpenBuild: false })
  const setScreen = useCallback((next: AppScreen) => {
    setNavigation(current => {
      if (next === current.screen) return current
      if (next === 'center') return { screen: next, history: [], hasOpenBuild: false }
      return { screen: next, history: [...current.history, current.screen], hasOpenBuild: next === 'editor' || current.hasOpenBuild }
    })
  }, [])
  useEffect(()=>{
    if(workspaceEnabled)return
    setNavigation(current=>{
      const history=current.history.filter(t=>t!=='ai-workbench')
      if(current.screen!=='ai-workbench'&&history.length===current.history.length)return current
      return {...current,history,screen:current.screen==='ai-workbench'?(history.pop()??'center'):current.screen}
    })
  },[workspaceEnabled,screen])
  const [windowBorderless, setWindowBorderless] = useState(false)
  const updateWindowBorderless = useCallback(async (borderless: boolean) => {
    const bridge = window.pob2Desktop
    if (!bridge?.setWindowBorderless) return
    try {
      setWindowBorderless(await bridge.setWindowBorderless(borderless))
    } catch (error) {
      console.warn('[Window] Could not change borderless mode', error)
    }
  }, [])
  const restoreWindowFrame = useCallback(() => { void updateWindowBorderless(false) }, [updateWindowBorderless])
  useEffect(() => {
    const bridge = window.pob2Desktop
    if (!bridge?.getWindowBorderless) return
    let active = true
    void bridge.getWindowBorderless().then(value => {
      if (active) setWindowBorderless(value)
    }).catch(() => {})
    const stop = bridge.onWindowBorderlessChanged(value => setWindowBorderless(value))
    return () => { active = false; stop() }
  }, [])
  useEffect(() => {
    if (windowBorderless && screen !== 'trade') void updateWindowBorderless(false)
  }, [screen, updateWindowBorderless, windowBorderless])
  const goBack = useCallback(() => {
    setNavigation(current => {
      const previous = current.history[current.history.length - 1] ?? 'center'
      return { screen: previous, history: current.history.slice(0, -1), hasOpenBuild: previous !== 'center' && current.hasOpenBuild }
    })
  }, [])
  const openCampaignStats = useCallback(() => setScreen('campaign-stats'), [setScreen])
  const [updateControlAnchor, setUpdateControlAnchor] = useState<HTMLDivElement | null>(null)
  const [activeView, setActiveView] = useState<WorkspaceView>('equipment')
  const [analysisPage, setAnalysisPage] = useState<AnalysisPage>('structure')
  const [marketWorkspace, setMarketWorkspace] = useState<MarketWorkspaceView>('market')
  const [referenceOpenRequest, setReferenceOpenRequest] = useState<{ site: ReferenceSiteId | null; id: number }>({ site: null, id: 0 })
  const [monitoring, setMonitoring] = useState<MarketMonitoringSnapshot | null>(null)
  const [buildName, setBuildName] = useState(l('Untitled build', '未命名构筑', '未命名構築', '이름 없는 빌드'))
  const [activeBuildId, setActiveBuildId] = useState<string | null>(null)
  const [equipmentPanelKey, setEquipmentPanelKey] = useState(0)
  const [buildSource, setBuildSource] = useState<SavedBuild['source']>('local')
  const [buildSourceUrl, setBuildSourceUrl] = useState<string | null>(null)
  const disableAutoUpdateOnSave = useRef(false)
  const [saveStatus, setSaveStatus] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved')
  const [saveNotice, setSaveNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [newBuildOpen, setNewBuildOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [nativeBuildCandidate, setNativeBuildCandidate] = useState<{ parsed: ParsedSuperPoeBuildFile; filePath?: string } | null>(null)
  const [nativeBuildBusy, setNativeBuildBusy] = useState(false)
  const [nativeBuildError, setNativeBuildError] = useState<string | null>(null)
  const [buildUpdateTarget, setBuildUpdateTarget] = useState<SavedBuild | null>(null)
  const [buildUpdateCode, setBuildUpdateCode] = useState<string | null>(null)
  const [buildUpdateDiff, setBuildUpdateDiff] = useState<BuildUpdateDiff | null>(null)
  const [buildUpdateSections, setBuildUpdateSections] = useState<BuildUpdateSection[]>([])
  const [buildUpdateChecking, setBuildUpdateChecking] = useState(false)
  const [buildUpdateBusy, setBuildUpdateBusy] = useState(false)
  const [buildUpdateError, setBuildUpdateError] = useState<string | null>(null)
  const buildUpdateRequestRef = useRef(0)
  const autoUpdateRunner = useRef<ReturnType<typeof startBuildAutoUpdates> | null>(null)
  const protectedBuildIds = useRef(new Set<string>())
  const openingBuildIds = useRef(new Set<string>())
  const [autoUpdateProgress, setAutoUpdateProgress] = useState({
    checkingId: null as string | null,
    writeFailures: new Map<string, string>() as ReadonlyMap<string, string>,
  })
  useLayoutEffect(() => {
    protectedBuildIds.current = new Set<string>()
    if (hasOpenBuild && activeBuildId) {
      protectedBuildIds.current.add(activeBuildId)
      openingBuildIds.current.delete(activeBuildId)
    }
    if (buildUpdateTarget) protectedBuildIds.current.add(buildUpdateTarget.id)
    autoUpdateRunner.current?.wake()
  }, [hasOpenBuild, activeBuildId, buildUpdateTarget])
  useEffect(() => {
    if (!window.pob2Desktop) return
    const runner = startBuildAutoUpdates((id) => protectedBuildIds.current.has(id) || openingBuildIds.current.has(id), setAutoUpdateProgress)
    autoUpdateRunner.current = runner
    return () => {
      runner.dispose()
      autoUpdateRunner.current = null
    }
  }, [])
  const [settingsOpen, setSettingsOpen] = useState<boolean | 'agent'>(false)
  const [timerVisible, setTimerVisible] = useState<boolean | null>(null)
  const [gameLaunching, setGameLaunching] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [backupNotice, setBackupNotice] = useState<string | null>(null)
  const [diagnosticBusy, setDiagnosticBusy] = useState(false)
  const [diagnosticNotice, setDiagnosticNotice] = useState<string | null>(null)
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [appSettings, setAppSettings] = useState(loadAppSettings)
  const { treeData, error, loadTreeData, loadSavedBuilds } = useTreeStore()
  const allocatedNodes = useTreeStore((s) => s.allocatedNodes)
  const nodeWeaponSets = useTreeStore((s) => s.nodeWeaponSets)
  const nodeAttributeSelections = useTreeStore((s) => s.nodeAttributeSelections)
  const treeVersion = useTreeStore((s) => s.treeVersion)
  const importedBuildCode = useTreeStore((s) => s.importedBuildCode)
  const pobBuildRevision = useTreeStore((s) => s.pobBuildRevision)
  const getActivePobCode = useTreeStore((s) => s.getActivePobCode)
  const selectedClassId = useTreeStore((s) => s.selectedClassId)
  const selectedAscendancyId = useTreeStore((s) => s.selectedAscendancyId)
  const encodeToHash = useTreeStore((s) => s.encodeToHash)
  const loadFromHash = useTreeStore((s) => s.loadFromHash)
  const treeLoaded = !!treeData
  const saveBuild = useTreeStore((s) => s.saveBuild)
  const savedBuilds = useTreeStore((s) => s.savedBuilds)
  const loadBuild = useTreeStore((s) => s.loadBuild)
  const clearAllocatedNodes = useTreeStore((s) => s.clearAllocatedNodes)
  const selectClass = useTreeStore((s) => s.selectClass)
  const selectAscendancy = useTreeStore((s) => s.selectAscendancy)
  const setTreeVersion = useTreeStore((s) => s.setTreeVersion)
  const buildRealm = useTreeStore((s) => s.buildRealm)
  const setBuildRealm = useTreeStore((s) => s.setBuildRealm)
  const calculationProfiles = useTreeStore((s) => s.calculationProfiles)
  const activeCalculationProfileId = useTreeStore((s) => s.activeCalculationProfileId)
  const analyticsViewRef = useRef('')
  useEffect(() => {
    const event = screen === 'center'
      ? 'view_center'
      : screen === 'editor'
        ? activeView === 'equipment' ? 'view_editor_equipment'
          : activeView === 'skills' ? 'view_editor_skills'
            : activeView === 'passive' ? 'view_editor_passive' : 'view_editor_analysis'
        : screen === 'library' ? 'view_equipment_library'
          : screen === 'reference' ? 'view_reference'
          : screen === 'community' ? 'view_voice_community'
          : screen === 'trade' ? marketWorkspace === 'monitoring' ? 'view_market_monitoring' : 'view_trade_center'
            : null
    if (event && analyticsViewRef.current !== event) {
      analyticsViewRef.current = event
      trackAnalytics(event)
    }
  }, [activeView, marketWorkspace, screen])

  const activePobCode = useMemo(() => {
    return getActivePobCode() || ''
  }, [getActivePobCode, importedBuildCode, pobBuildRevision])

  const buildSignature = useMemo(() => JSON.stringify({
    nodes: [...allocatedNodes].sort(),
    nodeWeaponSets,
    nodeAttributeSelections,
    treeVersion,
    selectedClassId,
    selectedAscendancyId,
    buildRealm,
    calculationProfiles,
    activeCalculationProfileId,
    pobCode: activePobCode,
  }), [allocatedNodes, nodeWeaponSets, nodeAttributeSelections, treeVersion, selectedClassId, selectedAscendancyId, buildRealm, calculationProfiles, activeCalculationProfileId, activePobCode])

  useEffect(() => {
    loadSavedBuilds()
    let active = true
    const initializeHeavyData = () => {
      if (!active) return
      void loadTreeData()
      void import('@/engine/pobLuaClient').then(({ initPobLuaEngine }) => initPobLuaEngine()).catch(() => {
        // Calculation surfaces report runtime errors when the user needs them.
      })
    }
    const idleId = window.requestIdleCallback
      ? window.requestIdleCallback(initializeHeavyData, { timeout: 600 })
      : window.setTimeout(initializeHeavyData, 32)
    return () => {
      active = false
      if (window.cancelIdleCallback && typeof idleId === 'number') window.cancelIdleCallback(idleId)
      else window.clearTimeout(idleId)
    }
  }, [loadTreeData, loadSavedBuilds])

  useEffect(() => {
    const factor = appSettings.uiScalePercent / 100
    if (window.pob2Desktop?.setUiScale) {
      document.documentElement.style.removeProperty('zoom')
      void window.pob2Desktop.setUiScale(factor)
        .then(() => window.dispatchEvent(new Event('resize')))
        .catch(() => {
          document.documentElement.style.setProperty('zoom', String(factor))
          window.dispatchEvent(new Event('resize'))
        })
      return
    }
    document.documentElement.style.setProperty('zoom', String(factor))
    window.dispatchEvent(new Event('resize'))
  }, [appSettings.uiScalePercent])

  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.superpoe-app')
    if (!root) return
    let activeButton: HTMLButtonElement | null = null

    const clearButtonPointer = (button: HTMLButtonElement | null) => {
      button?.style.removeProperty('--button-pointer-x')
      button?.style.removeProperty('--button-pointer-y')
      button?.style.removeProperty('--button-glass-opacity')
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return
      const button = event.target.closest('button')
      if (!(button instanceof HTMLButtonElement) || !root.contains(button)) return
      if (button.matches('.paper-doll-slot, .paper-doll-weapon-set-control')) {
        clearButtonPointer(activeButton)
        activeButton = null
        return
      }
      if (activeButton !== button) {
        clearButtonPointer(activeButton)
        activeButton = button
      }
      const rect = button.getBoundingClientRect()
      button.style.setProperty('--button-pointer-x', `${event.clientX - rect.left}px`)
      button.style.setProperty('--button-pointer-y', `${event.clientY - rect.top}px`)
      button.style.setProperty('--button-glass-opacity', '1')
    }

    const handlePointerOut = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return
      const button = event.target.closest('button')
      if (!(button instanceof HTMLButtonElement)) return
      if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) return
      clearButtonPointer(button)
      if (activeButton === button) activeButton = null
    }

    root.addEventListener('pointermove', handlePointerMove, { passive: true })
    root.addEventListener('pointerout', handlePointerOut, { passive: true })
    return () => {
      root.removeEventListener('pointermove', handlePointerMove)
      root.removeEventListener('pointerout', handlePointerOut)
      clearButtonPointer(activeButton)
    }
  }, [])

  useEffect(() => {
    void window.pob2Desktop?.setAppContext({
      defaultRealm: appSettings.defaultRealm,
      language: lang,
      priceCheckEnabled: appSettings.priceCheckEnabled,
      priceCheckHotkey: appSettings.priceCheckHotkey,
      gameDirectory: appSettings.gameDirectories[appSettings.defaultRealm],
    })
  }, [appSettings.defaultRealm, appSettings.gameDirectories, appSettings.priceCheckEnabled, appSettings.priceCheckHotkey, lang])

  useEffect(() => {
    const bridge = window.pob2Market
    if (!bridge) return
    let active = true
    void bridge.getMonitoring().then((snapshot) => { if (active) setMonitoring(snapshot) }).catch(() => {})
    const offChanged = bridge.onMonitoringChanged((snapshot) => { if (active) setMonitoring(snapshot) })
    return () => { active = false; offChanged() }
  }, [])

  useEffect(() => {
    const bridge = window.pob2Market
    if (!bridge) return
    return bridge.onOpenMonitoring(() => {
      requestLogin(() => {
        setMarketWorkspace('monitoring')
        setScreen('trade')
      })
    })
  }, [requestLogin, setScreen])

  useEffect(() => {
    const bridge = window.pob2Market
    if (!bridge?.onOpenTradeCenter) return
    return bridge.onOpenTradeCenter(options => {
      requestLogin(() => {
        setMarketWorkspace('market')
        setScreen('trade')
        if (options?.borderless) void updateWindowBorderless(true)
      })
    })
  }, [requestLogin, setScreen, updateWindowBorderless])

  useEffect(() => {
    if (screen !== 'trade' || marketWorkspace !== 'market') {
      void window.pob2Market?.deactivate().catch(() => {})
    }
  }, [marketWorkspace, screen])

  useEffect(() => {
    if (screen !== 'community') {
      void window.pob2Community?.deactivate().catch(() => {})
    }
  }, [screen])

  useEffect(() => {
    const openEquipment = () => setActiveView('equipment')
    window.addEventListener('open-equipment-panel', openEquipment)
    return () => window.removeEventListener('open-equipment-panel', openEquipment)
  }, [])

  useEffect(() => window.pob2CampaignStats?.onOpenRequested(openCampaignStats), [openCampaignStats])

  const openGameOverlays = useCallback(() => setScreen('game-overlays'), [setScreen])
  const [coopShortcut, setCoopShortcut] = useState(0)
  useEffect(() => {
    if (screen !== 'controller-coop') setCoopShortcut(0)
  }, [screen])
  const openControllerCoop = useCallback(() => {
    setCoopShortcut(value => value + 1)
    setScreen('controller-coop')
  }, [setScreen])
  const openMacros = useCallback(() => setScreen('macros'), [setScreen])

  useEffect(() => window.pob2GameOverlays?.onOpenRequested?.(openGameOverlays), [openGameOverlays])
  useEffect(() => window.pob2GameOverlays?.onOpenControllerCoopRequested?.(openControllerCoop), [openControllerCoop])
  useEffect(() => window.pob2GameOverlays?.onOpenMacrosRequested?.(openMacros), [openMacros])

  useEffect(() => {
    if (!AUTH_ENABLED || session) return
    if (screen === 'library' || screen === 'trade') setScreen('center')
    if (activeView === 'analysis') setActiveView('equipment')
  }, [activeView, screen, session])

  useEffect(() => {
    const openMarket = () => {
      requestLogin(() => {
        setMarketWorkspace('market')
        setScreen('trade')
      })
    }
    window.addEventListener('open-market-panel', openMarket)
    return () => window.removeEventListener('open-market-panel', openMarket)
  }, [requestLogin])

  // Load from URL hash on tree ready
  useEffect(() => {
    if (treeLoaded && window.location.hash) {
      const hash = window.location.hash.slice(1)
      if (hash) {
        void Promise.resolve(loadFromHash(hash)).finally(() => {
          hashLoadedRef.current = true
        })
      } else {
        hashLoadedRef.current = true
      }
    } else if (treeLoaded) {
      hashLoadedRef.current = true
    }
  }, [treeLoaded, loadFromHash])

  // Update URL hash when allocations change (debounced)
  useEffect(() => {
    if (!treeLoaded || !hashLoadedRef.current) return
    const timer = setTimeout(() => {
      const hash = encodeToHash()
      const current = window.location.hash.slice(1)
      if (hash !== current) {
        if (hash) {
          window.history.replaceState(null, '', '#' + hash)
        } else if (current) {
          window.history.replaceState(null, '', window.location.pathname)
        }
      }
      if (importedBuildCode) writePersistedImportedBuild(localStorage, hash, importedBuildCode)
    }, 500)
    return () => clearTimeout(timer)
  }, [
    allocatedNodes,
    nodeWeaponSets,
    nodeAttributeSelections,
    treeVersion,
    selectedClassId,
    selectedAscendancyId,
    treeLoaded,
    encodeToHash,
    importedBuildCode,
  ])

  useEffect(() => {
    if (screen !== 'editor' || !cleanSignatureRef.current) return
    setSaveStatus(buildSignature === cleanSignatureRef.current ? 'saved' : 'dirty')
  }, [buildSignature, screen])

  useEffect(() => {
    if (!saveNotice) return
    const timer = window.setTimeout(() => setSaveNotice(null), 2500)
    return () => window.clearTimeout(timer)
  }, [saveNotice])

  const markClean = useCallback(() => {
    const state = useTreeStore.getState()
    cleanSignatureRef.current = JSON.stringify({
      nodes: [...state.allocatedNodes].sort(),
      nodeWeaponSets: state.nodeWeaponSets,
      nodeAttributeSelections: state.nodeAttributeSelections,
      treeVersion: state.treeVersion,
      selectedClassId: state.selectedClassId,
      selectedAscendancyId: state.selectedAscendancyId,
      buildRealm: state.buildRealm,
      calculationProfiles: state.calculationProfiles,
      activeCalculationProfileId: state.activeCalculationProfileId,
      pobCode: state.getActivePobCode() || '',
    })
    setSaveStatus('saved')
  }, [])

  const enterEditor = useCallback((name: string, id: string | null = null, source: SavedBuild['source'] = 'local', sourceUrl: string | null = null) => {
    disableAutoUpdateOnSave.current = false
    setBuildName(name)
    setActiveBuildId(id)
    setBuildSource(source)
    setBuildSourceUrl(sourceUrl)
    setActiveView('equipment')
    setScreen('editor')
    window.setTimeout(markClean, 0)
  }, [markClean])

  const handleOpenBuild = useCallback(async (build: SavedBuild) => {
    if (!protectedBuildIds.current.has(build.id)) openingBuildIds.current.add(build.id)
    try {
      await loadBuild(build.id)
      trackAnalytics('build_open')
      enterEditor(build.name, build.id, build.source || (build.importedBuildCode ? 'pob' : 'local'), build.sourceUrl || null)
    } catch (error) {
      openingBuildIds.current.delete(build.id)
      throw error
    }
  }, [enterEditor, loadBuild])

  const handleCheckBuildUpdate = useCallback(async (build: SavedBuild, requestedSections: BuildUpdateSection[] = [], agentBaselineXml?: string) => {
    if (!canCheckBuildUpdate(build)) return
    const requestId = ++buildUpdateRequestRef.current
    agentUpdateBaseline.current = agentBaselineXml ? { session: getActiveBuildSession(), xml: agentBaselineXml } : null
    setBuildUpdateTarget(build)
    setBuildUpdateCode(null)
    setBuildUpdateDiff(null)
    setBuildUpdateSections([])
    setBuildUpdateError(null)
    setBuildUpdateChecking(true)
    try {
      const result = await fetchBuildUpdate(build)
      if (requestId !== buildUpdateRequestRef.current) return
      const previousCompatibility = build.importedBuildCode
        ? normalizePobBuildCodeResult(build.importedBuildCode)
        : { changed: false, matchedRules: [] as string[] }
      const diff = compareBuildCodes(build.importedBuildCode || '', result.code)
      const compatibilityMigration = previousCompatibility.changed
      const updateDiff = compatibilityMigration && !diff.hasChanges
        ? {
          ...diff,
          other: { ...diff.other, changed: diff.other.changed + 1 },
          total: diff.total + 1,
          hasChanges: true,
        }
        : diff
      if (!updateDiff.hasChanges) {
        setBuildUpdateTarget(null)
        setBuildUpdateSections([])
        setSaveNotice({ type: 'success', message: l('Build is already up to date', '构筑已是最新版本', '構築已是最新版本', '빌드가 최신 버전입니다') })
        return
      }
      setBuildUpdateCode(result.code)
      setBuildUpdateDiff(updateDiff)
      setBuildUpdateSections(requestedSections.filter((section) => {
        const bucket = updateDiff[section]
        return bucket.added + bucket.removed + bucket.changed > 0
      }))
    } catch (reason) {
      if (requestId !== buildUpdateRequestRef.current) return
      setBuildUpdateTarget(null)
      setBuildUpdateDiff(null)
      setBuildUpdateSections([])
      setSaveNotice({ type: 'error', message: reason instanceof Error ? reason.message : String(reason) })
    } finally {
      if (requestId === buildUpdateRequestRef.current) setBuildUpdateChecking(false)
    }
  }, [lang])

  const cancelBuildUpdate = useCallback(() => {
    if (buildUpdateBusy) return
    buildUpdateRequestRef.current += 1
    setBuildUpdateTarget(null)
    setBuildUpdateCode(null)
    setBuildUpdateDiff(null)
    setBuildUpdateSections([])
    setBuildUpdateError(null)
    setBuildUpdateChecking(false)
  }, [buildUpdateBusy])

  const handleConfirmBuildUpdate = useCallback(async () => {
    const target = buildUpdateTarget
    if (!target || !buildUpdateCode || !buildUpdateSections.length || buildUpdateBusy) return
    const baseline = agentUpdateBaseline.current
    if (baseline && (baseline.session !== getActiveBuildSession() || baseline.xml !== useTreeStore.getState().getActivePobXml())) {
      setBuildUpdateError(l('The build changed. Open a new update preview.', '构筑已变化，请重新打开更新预览。', '構築已變更，請重新開啟更新預覽。', '빌드가 변경되었습니다. 업데이트 미리보기를 다시 여세요.'))
      return
    }
    setBuildUpdateBusy(true)
    setBuildUpdateError(null)
    try {
      const mergedCode = mergeBuildUpdateCode(
        target.importedBuildCode || '',
        buildUpdateCode,
        new Set(buildUpdateSections),
      )
      await importPobBuildCode(mergedCode)
      setEquipmentPanelKey((value) => value + 1)
      setBuildRealm(target.realm)
      const now = new Date().toISOString()
      const savedId = saveBuild(target.name, target.id, target.source, target.sourceUrl, {
        description: target.description,
        tags: target.tags,
        createdAt: target.createdAt,
        updatedAt: now,
        lastOpenedAt: now,
      })
      disableAutoUpdateOnSave.current = false
      setBuildName(target.name)
      setActiveBuildId(savedId)
      setBuildSource(target.source || 'local')
      setBuildSourceUrl(target.sourceUrl || null)
      setBuildUpdateTarget(null)
      setBuildUpdateCode(null)
      setBuildUpdateDiff(null)
      setBuildUpdateSections([])
      setActiveView('equipment')
      setScreen('editor')
      window.setTimeout(markClean, 0)
      setSaveNotice({ type: 'success', message: l('Build updated', '构筑已更新', '構築已更新', '빌드 업데이트됨') })
    } catch (reason) {
      setBuildUpdateError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBuildUpdateBusy(false)
    }
  }, [buildUpdateCode, buildUpdateSections, buildUpdateTarget, buildUpdateBusy, lang, markClean, saveBuild, setBuildRealm])

  const handleCreateBuild = useCallback(async (input: NewBuildInput) => {
    if (input.treeVersion !== useTreeStore.getState().treeVersion) await setTreeVersion(input.treeVersion)
    selectClass(input.classId)
    if (input.ascendancyId) selectAscendancy(input.ascendancyId)
    else useTreeStore.setState({ selectedAscendancyId: '' })
    clearAllocatedNodes()
    setBuildRealm(input.realm)
    setNewBuildOpen(false)
    trackAnalytics('build_create')
    enterEditor(input.name, null, 'local')
  }, [clearAllocatedNodes, enterEditor, selectAscendancy, selectClass, setBuildRealm, setTreeVersion])

  const handleImportConfirmation = useCallback(async (confirmation: ImportConfirmation) => {
    const code = confirmation.kind === 'pob' ? confirmation.value : confirmation.code
    if (!code) throw new Error('Missing converted PoB code')
    const sourceUrl = confirmation.sourceUrl || null
    const autoUpdate = confirmation.autoUpdate && sourceUrl && confirmation.kind !== 'pob'
      ? await createImportedBuildAutoUpdate(code)
      : undefined
    const isNew = confirmation.mode === 'new' || screen === 'center'
    const name = isNew ? confirmation.suggestedName : buildName
    const id = isNew ? null : activeBuildId
    await importPobBuildCode(code)
    setBuildRealm(confirmation.realm)
    const savedId = autoUpdate ? saveBuild(name, id, confirmation.kind, sourceUrl, { autoUpdate }) : id
    disableAutoUpdateOnSave.current = confirmation.autoUpdate === false && !isNew
    setEquipmentPanelKey((value) => value + 1)
    setBuildName(name)
    setActiveBuildId(savedId)
    setBuildSource(confirmation.kind)
    setBuildSourceUrl(sourceUrl)
    setActiveView('equipment')
    setScreen('editor')
    trackAnalytics('build_import')
    window.setTimeout(markClean, 0)
  }, [activeBuildId, buildName, markClean, saveBuild, screen, setBuildRealm])

  const handleReferencePoeNinjaImport = useCallback(async (result: ReferencePoeNinjaImportResult, autoUpdate: boolean) => {
    await handleImportConfirmation({
      kind: 'poe-ninja',
      mode: 'new',
      value: result.sourceUrl,
      code: result.code,
      suggestedName: result.suggestedName,
      realm: 'global',
      sourceUrl: result.sourceUrl,
      autoUpdate,
    })
  }, [handleImportConfirmation])

  useEffect(() => {
    const bridge = window.pob2Reference
    if (!bridge) return
    return bridge.onPoeNinjaImport((event) => {
      if (event.status !== 'success') return
      void handleReferencePoeNinjaImport(event.result, loadReferenceAutoUpdate()).catch((error: unknown) => {
        console.error('[Reference] Ninja build import failed', error)
        setSaveNotice({
          type: 'error',
          message: `${uiText(lang, 'Unable to import Ninja build', '导入忍者网构筑失败', '匯入忍者網構築失敗', '닌자 빌드를 가져오지 못했습니다')} · ${error instanceof Error ? error.message : String(error)}`,
        })
      })
    })
  }, [handleReferencePoeNinjaImport, lang])

  const handleSave = useCallback(() => {
    setSaveStatus('saving')
    try {
      const autoUpdate = disableAutoUpdateOnSave.current ? { enabled: false } : undefined
      const savedId = saveBuild(buildName.trim() || l('Untitled build', '未命名构筑', '未命名構築', '이름 없는 빌드'), activeBuildId, buildSource, buildSourceUrl, { autoUpdate })
      disableAutoUpdateOnSave.current = false
      setActiveBuildId(savedId)
      markClean()
      trackAnalytics('build_save')
      setSaveNotice({ type: 'success', message: l('Build saved', '构筑已保存', '構築已儲存', '빌드 저장됨') })
    } catch {
      setSaveStatus('error')
      setSaveNotice({ type: 'error', message: l('Save failed. Check local storage availability.', '保存失败，请检查本地存储空间', '儲存失敗，請檢查本機儲存空間', '저장 실패. 로컬 저장 공간을 확인하세요.') })
    }
  }, [activeBuildId, buildName, buildSource, buildSourceUrl, lang, markClean, saveBuild])

  const createCurrentNativeBuildFile = useCallback(async (id: string, timestamp: string, revision: number) => {
      const state = useTreeStore.getState()
      const existing = state.savedBuilds.find((build) => build.id === id)
      const baseCode = state.getActivePobCode()
      const activeXml = state.getActivePobXml()
      const classPayload = getEncodeClassPayload(state.treeData || undefined, state.selectedClassId, state.selectedAscendancyId)
      const encoded = baseCode && activeXml
        ? { code: baseCode, xml: activeXml }
        : encodeBuildCode({
          nodes: [...state.allocatedNodes],
          nodeWeaponSets: state.nodeWeaponSets,
          nodeAttributeSelections: state.nodeAttributeSelections,
          treeVersion: state.treeVersion,
          useSecondWeaponSet: state.activeWeaponSet === 2,
          ...classPayload,
        })
    return createSuperPoeBuildFile({
      id,
      name: buildName.trim() || l('Untitled build', '未命名构筑', '未命名構築', '이름 없는 빌드'),
      description: existing?.description,
      tags: existing?.tags,
      realm: state.buildRealm,
      source: buildSource,
      sourceUrl: buildSourceUrl,
      createdAt: existing?.createdAt || timestamp,
      updatedAt: timestamp,
      lastOpenedAt: timestamp,
      code: encoded.code,
      xml: encoded.xml,
      revision,
      appVersion: SUPERPOE_PACKAGE_VERSION,
      channel: import.meta.env.DEV ? 'dev' : 'release',
      platform: /Mac/i.test(navigator.platform) ? 'darwin' : 'win32',
    })
  }, [buildName, buildSource, buildSourceUrl, lang])

  const handleSaveCopy = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge?.saveBuildFileCopy) {
      setSaveNotice({ type: 'error', message: l('Saving build files is available only in the desktop app.', '保存构筑文件仅在桌面版可用', '儲存構築檔案僅限桌面版使用', '빌드 파일 저장은 데스크톱 앱에서만 사용할 수 있습니다.') })
      return
    }
    const previousStatus = saveStatus
    setSaveStatus('saving')
    try {
      const state = useTreeStore.getState()
      const id = activeBuildId || globalThis.crypto.randomUUID()
      const existing = state.savedBuilds.find((build) => build.id === id)
      const timestamp = new Date().toISOString()
      const revision = (existing?.nativeRevision || 0) + 1
      const content = await createCurrentNativeBuildFile(id, timestamp, revision)
      const result = await bridge.saveBuildFileCopy({ content, fileName: sanitizeSuperPoeBuildFileName(buildName) })
      if (result.canceled) {
        setSaveStatus(previousStatus)
        return
      }
      const savedId = saveBuild(buildName.trim() || l('Untitled build', '未命名构筑', '未命名構築', '이름 없는 빌드'), id, buildSource, buildSourceUrl, {
        description: existing?.description,
        tags: existing?.tags,
        createdAt: existing?.createdAt || timestamp,
        updatedAt: timestamp,
        lastOpenedAt: timestamp,
        nativeRevision: revision,
        autoUpdate: disableAutoUpdateOnSave.current ? { enabled: false } : undefined,
      })
      disableAutoUpdateOnSave.current = false
      setActiveBuildId(savedId)
      markClean()
      trackAnalytics('build_export')
      setSaveNotice({ type: 'success', message: l(`Build copy saved to ${result.filePath}`, `构筑副本已保存到 ${result.filePath}`, `構築副本已儲存至 ${result.filePath}`, `빌드 복사본이 ${result.filePath}에 저장됨`) })
    } catch (reason) {
      setSaveStatus('error')
      setSaveNotice({ type: 'error', message: reason instanceof Error ? reason.message : String(reason) })
    }
  }, [activeBuildId, buildName, buildSource, buildSourceUrl, createCurrentNativeBuildFile, lang, markClean, saveBuild, saveStatus])

  const presentNativeBuildFile = useCallback(async (result: { canceled: boolean; filePath?: string; content?: string; error?: string }) => {
    if (result.canceled) return
    try {
      if (result.error) throw new Error(result.error)
      if (!result.content) throw new Error('The selected build file is empty')
      const parsed = await parseSuperPoeBuildFile(result.content)
      setNativeBuildError(null)
      setNativeBuildCandidate({ parsed, filePath: result.filePath })
    } catch (reason) {
      setSaveNotice({ type: 'error', message: reason instanceof Error ? reason.message : String(reason) })
    }
  }, [])

  const handleOpenNativeBuildFile = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge?.openBuildFile) {
      setSaveNotice({ type: 'error', message: l('Opening builds is available only in the desktop app.', '打开构筑仅在桌面版可用', '開啟構築僅限桌面版使用', '빌드 열기는 데스크톱 앱에서만 사용할 수 있습니다.') })
      return
    }
    try {
      await presentNativeBuildFile(await bridge.openBuildFile())
    } catch (reason) {
      setSaveNotice({ type: 'error', message: reason instanceof Error ? reason.message : String(reason) })
    }
  }, [lang, presentNativeBuildFile])

  useEffect(() => window.pob2Desktop?.onOpenBuildFile?.((result) => { void presentNativeBuildFile(result) }), [presentNativeBuildFile])

  const acceptNativeBuildFile = useCallback(async (mode: 'copy' | 'replace') => {
    if (!nativeBuildCandidate) return
    setNativeBuildBusy(true)
    setNativeBuildError(null)
    try {
      const record = nativeBuildCandidate.parsed.envelope.data
      const conflict = savedBuilds.some((build) => build.id === record.id)
      await importPobBuildCode(record.pob.code, { allowEmptyTree: true })
      setBuildRealm(record.metadata.realm)
      const copy = mode === 'copy' && conflict
      const name = copy ? l(`${record.metadata.name} Copy`, `${record.metadata.name} 副本`, `${record.metadata.name} 副本`, `${record.metadata.name} 복사본`) : record.metadata.name
      const targetId = copy ? null : record.id
      const savedId = saveBuild(name, targetId, record.metadata.source, record.metadata.sourceUrl || null, {
        description: record.metadata.description,
        tags: record.metadata.tags,
        createdAt: record.metadata.createdAt,
        updatedAt: record.metadata.updatedAt,
        lastOpenedAt: new Date().toISOString(),
        nativeRevision: nativeBuildCandidate.parsed.envelope.revision,
      })
      setNativeBuildCandidate(null)
      enterEditor(name, savedId, record.metadata.source, record.metadata.sourceUrl || null)
      setSaveNotice({ type: 'success', message: l('Build file added to the library', '构筑文件已加入构筑库', '構築檔案已加入構築庫', '빌드 파일이 라이브러리에 추가됨') })
    } catch (reason) {
      setNativeBuildError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setNativeBuildBusy(false)
    }
  }, [enterEditor, lang, nativeBuildCandidate, saveBuild, savedBuilds, setBuildRealm])

  const openExistingNativeBuild = useCallback(async () => {
    if (!nativeBuildCandidate) return
    const existing = savedBuilds.find((build) => build.id === nativeBuildCandidate.parsed.envelope.data.id)
    if (!existing) return
    setNativeBuildBusy(true)
    try {
      await handleOpenBuild(existing)
      setNativeBuildCandidate(null)
    } catch (reason) {
      setNativeBuildError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setNativeBuildBusy(false)
    }
  }, [handleOpenBuild, nativeBuildCandidate, savedBuilds])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 'o') {
        event.preventDefault()
        void handleOpenNativeBuildFile()
      } else if (key === 's' && event.shiftKey && screen === 'editor') {
        event.preventDefault()
        void handleSaveCopy()
      } else if (key === 's' && screen === 'editor') {
        event.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [handleOpenNativeBuildFile, handleSave, handleSaveCopy, screen])

  const handleBuildNameChange = useCallback((name: string) => {
    setBuildName(name)
    setSaveStatus('dirty')
  }, [])

  const handleBackupExport = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge) {
      setBackupNotice(l('Backups require the desktop app', '备份功能需要桌面版应用', '備份功能需要桌面版應用程式', '백업은 데스크톱 앱에서만 지원됩니다'))
      return
    }
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      const currentHash = encodeToHash()
      const rendererStorage = collectRendererStorage()
      const currentCode = getActivePobCode() || ''
      if (currentCode) {
        rendererStorage['pob2-imported-build' as BackupStorageKey] = JSON.stringify({ hash: currentHash, code: currentCode })
      }
      const content = await createSuperPoeBackup({
        main: await bridge.collectBackupData(),
        appVersion: SUPERPOE_PACKAGE_VERSION,
        channel: appSettings.updateChannel,
        platform: /Macintosh|Mac OS X/i.test(navigator.userAgent) ? 'darwin' : 'win32',
        rendererStorage,
        urlHash: currentHash,
      })
      const result = await bridge.saveBackupFile({ content, fileName: buildBackupFileName() })
      if (!result.canceled) setBackupNotice(l('Backup saved', '备份已保存', '備份已儲存', '백업이 저장되었습니다'))
    } catch (error) {
      console.error('[Backup] export failed', error)
      setBackupNotice(l('Backup failed', '备份失败', '備份失敗', '백업 실패'))
    } finally {
      setBackupBusy(false)
    }
  }, [appSettings.updateChannel, encodeToHash, getActivePobCode, l])

  const handleBackupImport = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge) {
      setBackupNotice(l('Backups require the desktop app', '备份功能需要桌面版应用', '備份功能需要桌面版應用程式', '백업은 데스크톱 앱에서만 지원됩니다'))
      return
    }
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      const result = await bridge.openBackupFile()
      if (result.canceled || !result.content) return
      const backup = await parseSuperPoeBackup(result.content)
      const writtenAt = new Date(backup.writtenAt).toLocaleString()
      const confirmed = window.confirm(l(
        `Restore this backup from ${writtenAt}? Current local data and settings will be replaced.`,
        `确定恢复 ${writtenAt} 的备份吗？当前本地数据和设置将被替换。`,
        `確定要恢復 ${writtenAt} 的備份嗎？目前本機資料與設定將被取代。`,
        `이 백업(${writtenAt})을 복원할까요? 현재 로컬 데이터와 설정이 교체됩니다.`,
      ))
      if (!confirmed) return
      await bridge.restoreBackupData(backup.data.main)
      applyRendererStorage(backup.data.rendererStorage)
      const nextUrl = `${window.location.pathname}${window.location.search}${backup.data.urlHash ? `#${backup.data.urlHash}` : ''}`
      window.history.replaceState(null, '', nextUrl)
      setBackupNotice(l('Backup restored; restarting...', '备份已恢复，正在重启...', '備份已恢復，正在重新啟動...', '백업 복원 완료. 다시 시작하는 중...'))
      window.setTimeout(() => window.location.reload(), 500)
    } catch (error) {
      console.error('[Backup] import failed', error)
      setBackupNotice(l('Backup restore failed', '恢复备份失败', '恢復備份失敗', '백업 복원 실패'))
    } finally {
      setBackupBusy(false)
    }
  }, [l])

  const handleDiagnosticExport = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge?.exportDiagnosticLog) {
      setDiagnosticNotice(l('Diagnostic logs require the desktop app', '诊断日志需要桌面版应用', '診斷記錄需要桌面版應用程式', '진단 로그는 데스크톱 앱에서만 지원됩니다'))
      return
    }
    setDiagnosticBusy(true)
    setDiagnosticNotice(null)
    try {
      const result = await bridge.exportDiagnosticLog()
      if (!result.canceled) {
        const fileName = result.filePath?.split(/[\\/]/).pop()
        setDiagnosticNotice(fileName
          ? l(`Diagnostic log exported: ${fileName}`, `诊断日志已导出：${fileName}`, `診斷記錄已匯出：${fileName}`, `진단 로그를 내보냈습니다: ${fileName}`)
          : l('Diagnostic log exported', '诊断日志已导出', '診斷記錄已匯出', '진단 로그를 내보냈습니다'))
      }
    } catch (error) {
      console.error('[Diagnostics] export failed', error)
      setDiagnosticNotice(l('Diagnostic log export failed', '诊断日志导出失败', '診斷記錄匯出失敗', '진단 로그 내보내기 실패'))
    } finally {
      setDiagnosticBusy(false)
    }
  }, [l])

  const handleDiagnosticOpenDirectory = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge?.openDiagnosticLogDirectory) {
      setDiagnosticNotice(l('Diagnostic logs require the desktop app', '诊断日志需要桌面版应用', '診斷記錄需要桌面版應用程式', '진단 로그는 데스크톱 앱에서만 지원됩니다'))
      return
    }
    try {
      await bridge.openDiagnosticLogDirectory()
    } catch (error) {
      console.error('[Diagnostics] open directory failed', error)
      setDiagnosticNotice(l('Unable to open the diagnostic log folder', '无法打开诊断日志目录', '無法開啟診斷記錄資料夾', '진단 로그 폴더를 열 수 없습니다'))
    }
  }, [l])

  const handleSettingsChange = useCallback((settings: AppSettings) => {
    setAppSettings(settings)
    saveAppSettings(settings)
    configureAnalytics(settings.analyticsEnabled)
  }, [])

  const handleLaunchGame = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge?.launchGame) {
      setSaveNotice({ type: 'error', message: l('Quick launch is available only in the desktop app.', '快捷启动仅在桌面版可用', '快捷啟動僅限桌面版使用', '빠른 실행은 데스크톱 앱에서만 사용할 수 있습니다.') })
      return
    }
    if (gameLaunching || appSettings.defaultRealm !== 'global') return
    const realm = 'global' as const
    setGameLaunching(true)
    try {
      const result = await bridge.launchGame({
        realm,
        directory: appSettings.gameDirectories[realm] || undefined,
        language: lang,
      })
      if (result.directory && result.directory !== appSettings.gameDirectories[realm]) {
        handleSettingsChange({
          ...appSettings,
          gameDirectories: { ...appSettings.gameDirectories, [realm]: result.directory },
        })
      }
      if (result.status === 'started') {
        setSaveNotice({
          type: 'success',
          message: result.languageArgument === 'zh-TW'
            ? l('Global game launched with Traditional Chinese UI', '已启动国际服（繁体中文界面）', '已啟動國際服（繁體中文介面）', '중국어(번체) UI로 글로벌 게임을 실행했습니다')
            : l('Global game launched', '已启动国际服', '已啟動國際服', '글로벌 게임을 실행했습니다'),
        })
      } else if (result.status === 'running') {
        setSaveNotice({ type: 'success', message: l('Game is already running', '游戏已在运行', '遊戲已在執行', '게임이 이미 실행 중입니다') })
      } else if (result.status === 'not-found') {
        setSaveNotice({ type: 'error', message: l('Game directory not found. Choose it in Global Settings.', '未找到游戏目录，请在全局设置中配置', '找不到遊戲目錄，請在全域設定中設定', '게임 폴더를 찾지 못했습니다. 전역 설정에서 선택하세요.') })
      } else if (result.status === 'unsupported') {
        setSaveNotice({ type: 'error', message: l('Quick launch is supported on Windows only', '快捷启动目前仅支持 Windows', '快捷啟動目前僅支援 Windows', '빠른 실행은 Windows에서만 지원됩니다') })
      } else {
        setSaveNotice({ type: 'error', message: `${l('Unable to launch the game', '启动游戏失败', '啟動遊戲失敗', '게임을 실행하지 못했습니다')}${result.error ? `: ${result.error}` : ''}` })
      }
    } catch (error) {
      console.error('[Game] quick launch failed', error)
      setSaveNotice({ type: 'error', message: l('Unable to launch the game', '启动游戏失败', '啟動遊戲失敗', '게임을 실행하지 못했습니다') })
    } finally {
      setGameLaunching(false)
    }
  }, [appSettings, gameLaunching, handleSettingsChange, l, lang])

  const requestHome = useCallback(() => {
    if (saveStatus === 'dirty' && appSettings.confirmUnsavedExit) setLeaveConfirmOpen(true)
    else setScreen('center')
  }, [appSettings.confirmUnsavedExit, saveStatus])

  const nativeBuildConflict = nativeBuildCandidate
    ? savedBuilds.find((build) => build.id === nativeBuildCandidate.parsed.envelope.data.id)
    : undefined
  const handleViewChange = useCallback((view: WorkspaceView) => {
    if (view === 'analysis') {
      requestLogin(() => setActiveView(view))
      return
    }
    setActiveView(view)
  }, [requestLogin])
  const openBuildChat = workspaceEnabled ? () => {
    requestDesk(value => value + 1)
    setScreen('ai-workbench')
  } : undefined
  const startBuildChat = async () => {
    if (!openBuildChat) return
    // Preserve local-only work when the main process looks for an unused conversation.
    const retained = new Set(deskMemory.pins.keys())
    for (const [id, refs] of deskMemory.references) if (refs.length) retained.add(id)
    for (const [id, draft] of deskMemory.drafts) if (draft.trim()) retained.add(id)
    for (const [id, view] of deskMemory.views) {
      if (view.local || view.equipment?.items.length || view.equipment?.comparisonCode || view.objects.length) retained.add(id)
      if (view.pure) retained.add(id)
    }
    try {
      await window.pob2Agent?.newConversation([...retained])
      openBuildChat()
    } catch {
      setSaveNotice({type: 'error', message: l('Could not start a chat', '新建对话失败，请重试', '無法新增對話，請重試', '새 대화를 시작할 수 없습니다')})
    }
  }
  const openLibrary = useCallback(() => {
    requestLogin(() => setScreen('library'))
  }, [requestLogin, setScreen])
  const openTradeCenter = useCallback(() => {
    requestLogin(() => {
      setMarketWorkspace('market')
      setScreen('trade')
    })
  }, [requestLogin, setScreen])
  const openCommunity = useCallback(() => setScreen('community'), [setScreen])
  const openReference = useCallback((site?: ReferenceSiteId) => {
    setReferenceOpenRequest(current => ({ site: site ?? null, id: current.id + 1 }))
    setScreen('reference')
  }, [setScreen])
  useEffect(() => window.pob2Reference?.onOpenRequested?.(() => openReference()), [openReference])
  const handleGlobalNavigation = useCallback((target: GlobalNavigationTarget) => {
    if (target === 'center') {
      requestHome()
      return
    }
    if (target === 'editor') {
      if (hasOpenBuild) setScreen('editor')
      return
    }
    if (target === 'reference') {
      openReference()
      return
    }
    if (target === 'library') {
      openLibrary()
      return
    }
    if (target === 'trade') {
      openTradeCenter()
      return
    }
    if (target === 'community') {
      openCommunity()
      return
    }
    if (target === 'campaign-stats') {
      openCampaignStats()
      return
    }
    if (target === 'currency') {
      setScreen('currency')
      return
    }
    if (target === 'game-overlays') {
      openGameOverlays()
      return
    }
    if (target === 'macros') {
      openMacros()
      return
    }
    setScreen(target)
  }, [hasOpenBuild, openCampaignStats, openCommunity, openGameOverlays, openLibrary, openMacros, openReference, openTradeCenter, requestHome, setScreen])
  useEffect(() => {
    const bridge = window.pob2Desktop
    if (!bridge?.getTimerVisibility || !bridge.onTimerVisibilityChanged) return
    let active = true
    const unsubscribe = bridge.onTimerVisibilityChanged(visible => {
      if (active) setTimerVisible(visible)
    })
    void bridge.getTimerVisibility().then(visible => {
      if (active) setTimerVisible(visible)
    }).catch(() => {
      if (active) setTimerVisible(null)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  const openTimer = useCallback(async () => {
    const bridge = window.pob2Desktop
    if (!bridge?.getTimerVisibility || !bridge.setTimerVisibility) {
      setSaveNotice({ type: 'error', message: l('The map timer requires the desktop app.', '地图计时器需要桌面版应用。', '地圖計時器需要桌面版應用程式。', '지도 타이머는 데스크톱 앱이 필요합니다.') })
      return
    }
    try {
      const current = timerVisible ?? await bridge.getTimerVisibility()
      const next = await bridge.setTimerVisibility(!current, 'map')
      setTimerVisible(next)
    } catch (error) {
      console.error('[Timer] toggle failed', error)
      setSaveNotice({ type: 'error', message: l('Unable to toggle the map timer. Restart the desktop app and try again.', '无法切换地图计时器，请重启桌面应用后重试。', '無法切換地圖計時器，請重新啟動桌面應用程式後再試。', '지도 타이머를 전환할 수 없습니다. 데스크톱 앱을 다시 시작한 후 시도하세요.') })
    }
  }, [l, timerVisible])
  useEffect(() => {
    window.addEventListener('open-community-panel', openCommunity)
    return () => window.removeEventListener('open-community-panel', openCommunity)
  }, [openCommunity])
  const workspaceModalOpen = Boolean(settingsOpen) || importOpen || newBuildOpen || leaveConfirmOpen || Boolean(nativeBuildCandidate)
  const agentSlots = useMemo(() => {
    if (!hasOpenBuild) return []
    const session = getActiveBuildSession()
    const equipment = session ? parseEquipmentObject(session.object) : null
    const itemSet = equipment?.itemSets.find(({ id }) => id === equipment.activeItemSetId) ?? equipment?.itemSets[0]
    if (!itemSet) return []
    const toAgentSlot = ({ name, itemId }: { name: string; itemId: string }) => {
      const item = equipment?.itemsById[itemId]
      return { name, itemId, itemName: item?.name ?? '', raw: item?.raw ?? '', itemSetId: itemSet.id }
    }
    const slots = itemSet.slots.filter(({ name, active }) => {
      if (/^Weapon [12](?: Swap)?$/i.test(name)) return / Swap$/i.test(name) === (agentWeaponSet === 2)
      return active
    }).map(toAgentSlot)
    const sockets = session?.object.getTreeState().jewelSockets ?? {}
    for (const nodeId of allocatedNodes) {
      const node = treeData?.nodes[nodeId]
      if (!(node?.isJewelSocket || node?.type === 'JewelSocket' || node?.type === 'Socket') && !sockets[nodeId]) continue
      const name = `Jewel ${nodeId}`
      if (!slots.some((slot) => slot.name === name)) slots.push(toAgentSlot({ name, itemId: sockets[nodeId] ?? '0' }))
    }
    return slots
  // Revision invalidates the active session's serialized item set.
  }, [hasOpenBuild, activeBuildId, pobBuildRevision, agentWeaponSet, treeData, allocatedNodes])
  const agentSlotNames = useMemo(() => agentSlots.map(({ name }) => name), [agentSlots])
  const getAgentBuildSnapshot = (includeNodes = true): AgentBuildSnapshot | undefined => {
    if (!hasOpenBuild) return
    const state = useTreeStore.getState()
    const xml = state.getActivePobXml()
    if (!xml) return
    const profile = state.calculationProfiles.find(({ id }) => id === state.activeCalculationProfileId) ?? state.calculationProfiles[0]
    const session = getActiveBuildSession()
    const signature = JSON.stringify([state.pobBuildRevision, state.activeWeaponSet, profile?.id, profile?.values])
    if (agentBuildContext.current?.session !== session || agentBuildContext.current.signature !== signature) {
      agentBuildContext.current = { session, signature, id: globalThis.crypto.randomUUID() }
    }
    // The assistant searches node names and does not need translated tooltips.
    const nodes = includeNodes && state.treeData ? Object.values(state.treeData.nodes).filter((node) => node.name).map((node) => {
      const id = String(node.id)
      return { id, name: getLocalizedNodeSearchName(node, lang) || node.name, englishName: node.name, allocated: state.allocatedNodes.has(id) }
    }) : undefined
    return {
      name: buildName, buildId: activeBuildId ?? undefined, xml, revision: state.pobBuildRevision, weaponSet: state.activeWeaponSet,
      profileName: profile?.name, configOverrides: profile?.values ?? {}, contextId: agentBuildContext.current.id,
      unsavedChanges: saveStatus !== 'saved', slots: agentSlots, nodes, canUpdate: Boolean(activeBuildId && buildSourceUrl && (buildSource === 'wegame' || buildSource === 'poe-ninja')),
    }
  }
  const openAgentAction = async (action: AgentAction, task: AgentTask): Promise<boolean> => {
    if (action.kind === 'library') {
      setAgentNavigation({ action })
      openLibrary()
      return true
    }
    const current = getAgentBuildSnapshot(false)
    if (!current || !task.build?.contextId || current.contextId !== task.build.contextId) return false
    if (action.kind === 'update') {
      const build = useTreeStore.getState().savedBuilds.find(({ id }) => id === activeBuildId)
      if (!current.canUpdate || !build || buildUpdateTarget) return false
      await handleCheckBuildUpdate({ ...build, importedBuildCode: encodeXmlToCode(current.xml) }, action.sections, current.xml)
      return true
    }
    if (action.kind === 'price-check' || action.kind === 'find-better') {
      const slot = current.slots?.find(({ name, raw }) => name === action.slotName && raw)
      const bridge = action.kind === 'find-better' ? window.superpoeFindBetter : window.superpoePriceCheck
      if (!slot || !bridge) return false
      await bridge.open({
        source: { kind: 'raw', raw: slot.raw }, mode: action.kind,
        ...(action.maxPrice !== undefined ? { initialPrice: { max: action.maxPrice, currency: action.currency || 'divine' } } : {}),
        ...(action.kind === 'find-better' ? { slotName: slot.name, buildContext: {
          xml: current.xml, slotName: slot.name, buildRevision: current.revision, activeItemSetId: slot.itemSetId,
          activeWeaponSet: current.weaponSet, buildItemId: slot.itemId, configOverrides: current.configOverrides,
        } } : {}),
      })
      return true
    }
    const jewelNode = action.kind === 'equipment' ? /^Jewel (\d+)$/.exec(action.slotName)?.[1] : undefined
    if (action.kind === 'passive' || jewelNode) {
      const state = useTreeStore.getState()
      const nodeId = action.kind === 'passive' ? action.nodeId : jewelNode!
      const node = state.treeData?.nodes[nodeId]
      if (!node || !state.treeData) return false
      const projection = getSelectedAscendancyProjection(state.treeData, state.selectedClassId, state.selectedAscendancyId)
      const [x, y] = getRenderTreePoint(node, projection)
      state.setSelectedNode(nodeId)
      state.setOffset(-x, -y)
      setActiveView('passive')
    } else if (action.kind === 'analysis') {
      setAnalysisPage(action.page)
      handleViewChange('analysis')
    } else if (action.kind === 'skill') setActiveView('skills')
    else if (action.kind === 'equipment') setActiveView('equipment')
    setAgentNavigation({ action })
    setScreen('editor')
    return true
  }

  return (
    <GlobalNavigationProvider active={screen} canOpenEditor={hasOpenBuild} onNavigate={handleGlobalNavigation}>
    <AgentWorkspace labs={deskMemory.labs} owner={session?.user.id} continueInDesk={openBuildChat} buildName={hasOpenBuild ? buildName : undefined} comparisonSlots={agentSlotNames} getBuildSnapshot={getAgentBuildSnapshot} onOpenSettings={() => setSettingsOpen('agent')} onAction={openAgentAction}>
    <div className={`superpoe-app${windowBorderless ? ' window-borderless' : ''}${screen !== 'center' && screen !== 'trade' ? ' workbench-page-screen' : ''}${screen === 'editor' ? ' build-editor-screen' : ''}${screen === 'library' ? ' library-screen' : ''}`}>
      {screen === 'center'
        ? <BuildCenter updateControlRef={setUpdateControlAnchor} onCreate={() => setNewBuildOpen(true)} onOpenFile={() => void handleOpenNativeBuildFile()} onImportFromNinja={() => openReference('ninja')} onImport={() => setImportOpen(true)} onOpen={(build) => void handleOpenBuild(build)} onCheckForUpdate={(build) => void handleCheckBuildUpdate(build)} autoUpdateProgress={autoUpdateProgress} onAutoUpdateError={(message) => setSaveNotice({ type: 'error', message })} onTradeCenter={openTradeCenter} onCurrencyMarket={() => setScreen('currency')} onCampaignStats={openCampaignStats} onGameOverlays={openGameOverlays} onMacros={openMacros} onCommunity={openCommunity} onLibrary={openLibrary} onReference={() => openReference()} onAbout={() => setScreen('about')} monitoring={monitoring} onSettings={() => setSettingsOpen(true)} onTimer={openTimer} timerVisible={timerVisible} gameRealm={appSettings.defaultRealm} gameLaunching={gameLaunching} onLaunchGame={() => void handleLaunchGame()} />
        : workspaceEnabled && screen === 'ai-workbench'
          ? <Suspense fallback={<WorkspaceLoading language={lang} />}><KnowledgeWorkspace key={session?.user.id||'local'} desk={{ owner:session?.user.id,memory:deskMemory,request:deskRequest,openMarket:()=>requestLogin(()=>{requestDesk(v=>v+1);setMarketWorkspace('market');setScreen('trade')}),openSource:(entryId,sourceKey)=>requestLogin(()=>{
            void window.pob2Market?.openLibrarySource(entryId,sourceKey).then(r=>{
              if(r.kind!=='market-favorite')return
              requestDesk(v=>v+1)
              setMarketWorkspace('market')
              setScreen('trade')
            },()=>window.alert('原商品链接已失效，请刷新收藏后重试。'))
          }),snapshot: getAgentBuildSnapshot, buildName: hasOpenBuild ? buildName : undefined, onAction: openAgentAction }} onAgentSettings={() => setSettingsOpen('agent')} onBack={goBack} onSettings={() => setSettingsOpen(true)} onCommunity={openCommunity} /></Suspense>
        : screen === 'currency'
          ? <Suspense fallback={<WorkspaceLoading language={lang} />}><CurrencyMarketPage onBack={goBack} onSettings={() => setSettingsOpen(true)} realm={appSettings.defaultRealm} onCenter={() => setScreen('center')} onLibrary={openLibrary} onTradeCenter={openTradeCenter} onCurrencyMarket={() => {}} onCampaignStats={openCampaignStats} onGameOverlays={openGameOverlays} onMacros={openMacros} onCommunity={openCommunity} onReference={() => openReference()} onAbout={() => setScreen('about')} /></Suspense>
        : screen === 'campaign-stats'
          ? <CampaignStatisticsPage onSettings={() => setSettingsOpen(true)} onBack={goBack} onCenter={() => setScreen('center')} onLibrary={openLibrary} onTradeCenter={openTradeCenter} onCurrencyMarket={() => setScreen('currency')} onCampaignStats={() => {}} onGameOverlays={openGameOverlays} onMacros={openMacros} onCommunity={openCommunity} onReference={() => openReference()} onAbout={() => setScreen('about')} />
        : screen === 'game-overlays'
          ? <GameOverlaysPage onControllerCoop={openControllerCoop} onBack={goBack} onSettings={() => setSettingsOpen(true)} priceCheckEnabled={appSettings.priceCheckEnabled} priceCheckHotkey={appSettings.priceCheckHotkey} onCenter={() => setScreen('center')} onLibrary={openLibrary} onTradeCenter={openTradeCenter} onCurrencyMarket={() => setScreen('currency')} onCampaignStats={openCampaignStats} onGameOverlays={openGameOverlays} onMacros={openMacros} onCommunity={openCommunity} onReference={() => openReference()} onAbout={() => setScreen('about')} />
        : screen === 'macros'
          ? <MacroPage onBack={goBack} onSettings={() => setSettingsOpen(true)} onCommunity={openCommunity} />
        : screen === 'controller-coop'
          ? <ControllerCoopPage shortcut={coopShortcut} onBack={goBack} onSettings={() => setSettingsOpen(true)} onCommunity={openCommunity} />
        : screen === 'reference'
          ? <ReferencePage suspended={workspaceModalOpen} initialSite={referenceOpenRequest.site} openRequestId={referenceOpenRequest.id} onBack={goBack} onSettings={() => setSettingsOpen(true)} onCommunity={openCommunity} />
        : screen === 'about' || screen === 'changelog'
          ? <AboutPage view={screen} onBack={goBack} onSettings={() => setSettingsOpen(true)} onCenter={() => setScreen('center')} onLibrary={openLibrary} onTradeCenter={openTradeCenter} onCurrencyMarket={() => setScreen('currency')} onCampaignStats={openCampaignStats} onGameOverlays={openGameOverlays} onMacros={openMacros} onCommunity={openCommunity} onReference={() => openReference()} onAbout={() => setScreen('about')} />
        : screen === 'library'
          ? <EquipmentLibraryPage realm={appSettings.defaultRealm} hasOpenBuild={hasOpenBuild} agentFilter={agentNavigation?.action.kind === 'library' ? agentNavigation.action : undefined} onBack={() => { setAgentNavigation(undefined); goBack() }} onSettings={() => setSettingsOpen(true)} onCommunity={openCommunity} />
        : screen === 'community'
          ? <CommunityPage suspended={workspaceModalOpen} onBack={goBack} onSettings={() => setSettingsOpen(true)} onCenter={() => setScreen('center')} onLibrary={openLibrary} onTradeCenter={openTradeCenter} onCurrencyMarket={() => setScreen('currency')} onCampaignStats={openCampaignStats} onGameOverlays={openGameOverlays} onReference={() => openReference()} onAbout={() => setScreen('about')} />
        : screen === 'trade'
          ? <Suspense fallback={<WorkspaceLoading language={lang} />}><MarketShell realm={appSettings.defaultRealm} suspended={workspaceModalOpen} view={marketWorkspace} onViewChange={setMarketWorkspace} monitoring={monitoring} onBack={goBack} onLibrary={openLibrary} onSettings={() => setSettingsOpen(true)} onCommunity={openCommunity} onRestoreWindowFrame={windowBorderless ? restoreWindowFrame : undefined} /></Suspense>
          : <>
      <Toolbar onBuildChat={workspaceEnabled ? startBuildChat : undefined} activeView={activeView} onViewChange={handleViewChange} onTradeCenter={openTradeCenter} onCommunity={openCommunity} monitoring={monitoring} buildName={buildName} buildSource={buildSource} buildSourceUrl={buildSourceUrl} onBuildNameChange={handleBuildNameChange} saveStatus={saveStatus} onBack={goBack} onLibrary={openLibrary} onImport={() => setImportOpen(true)} onSave={handleSave} onSaveCopy={() => void handleSaveCopy()} onSettings={() => setSettingsOpen(true)} onTimer={openTimer} />
      <main className="workspace-view">
        {!treeData ? <WorkspaceLoading language={lang} error={error} /> : <Suspense fallback={<WorkspaceLoading language={lang} />}>
        {activeView === 'passive' && (
          <section className="passive-workspace">
            <TreePixiCanvas />
            <NodeTooltip />
            <JewelSocketPanel />
          </section>
        )}
        {activeView === 'equipment' && <EquipmentPanel key={equipmentPanelKey} buildId={activeBuildId} realm={appSettings.defaultRealm} agentFocus={agentNavigation?.action.kind === 'equipment' ? agentNavigation.action : undefined} />}
        {activeView === 'skills' && <SkillsWorkspace agentFocus={agentNavigation?.action.kind === 'skill' ? agentNavigation.action : undefined} />}
        {activeView === 'analysis' && <AttributeAnalysisPage page={analysisPage} onPageChange={setAnalysisPage} onOpenSkills={() => setActiveView('skills')} />}
        </Suspense>}
      </main>
      </>}
      <NewBuildDialog open={newBuildOpen} defaultRealm={appSettings.defaultRealm} onClose={() => setNewBuildOpen(false)} onCreate={(input) => void handleCreateBuild(input)} />
      <UnifiedImportDialog open={importOpen} hasCurrentBuild={screen === 'editor'} defaultRealm={appSettings.defaultRealm} onClose={() => setImportOpen(false)} onConfirm={handleImportConfirmation} />
      {settingsOpen === 'agent' && <AgentSettingsDialog onClose={() => setSettingsOpen(false)} />}
      <GlobalSettingsDialog
        open={settingsOpen === true}
        settings={appSettings}
        onChange={handleSettingsChange}
        onClose={() => setSettingsOpen(false)}
        gameLaunching={gameLaunching}
        onLaunchGame={() => void handleLaunchGame()}
        backupBusy={backupBusy}
        backupNotice={backupNotice}
        onBackupExport={() => void handleBackupExport()}
        onBackupImport={() => void handleBackupImport()}
        diagnosticBusy={diagnosticBusy}
        diagnosticNotice={diagnosticNotice}
        onDiagnosticExport={() => void handleDiagnosticExport()}
        onDiagnosticOpenDirectory={() => void handleDiagnosticOpenDirectory()}
      />
      <AppUpdateControl settings={appSettings} controlAnchor={updateControlAnchor} />
      {buildUpdateTarget && <BuildUpdateDialog
        build={buildUpdateTarget}
        checking={buildUpdateChecking}
        busy={buildUpdateBusy}
        error={buildUpdateError}
        diff={buildUpdateDiff}
        selectedSections={buildUpdateSections}
        onSelectionChange={setBuildUpdateSections}
        onCancel={cancelBuildUpdate}
        onConfirm={() => void handleConfirmBuildUpdate()}
      />}
      {nativeBuildCandidate && <NativeBuildOpenDialog
        parsed={nativeBuildCandidate.parsed}
        filePath={nativeBuildCandidate.filePath}
        existingBuild={nativeBuildConflict}
        hasUnsavedChanges={screen === 'editor' && saveStatus === 'dirty'}
        busy={nativeBuildBusy}
        error={nativeBuildError}
        onCancel={() => { setNativeBuildCandidate(null); setNativeBuildError(null) }}
        onOpenExisting={() => void openExistingNativeBuild()}
        onOpenCopy={() => void acceptNativeBuildFile('copy')}
        onReplace={() => void acceptNativeBuildFile('replace')}
      />}
      {leaveConfirmOpen && <div className="modal-backdrop"><section className="confirm-dialog" role="alertdialog" aria-modal="true"><AlertTriangle /><h2>{l('Leave current build?', '离开当前构筑？', '離開目前構築？', '현재 빌드에서 나갈까요?')}</h2><p>{l('This build has unsaved changes. The draft remains locally, but it will not appear as a named build.', '当前构筑有未保存修改。离开后仍会保留自动草稿，但不会出现在命名构筑列表中。', '目前構築有未儲存的修改。離開後仍會保留自動草稿，但不會出現在命名構築清單中。', '이 빌드에 저장하지 않은 변경 사항이 있습니다. 초안은 로컬에 유지되지만 이름이 지정된 빌드 목록에는 표시되지 않습니다.')}</p><footer><button className="secondary-command" onClick={() => setLeaveConfirmOpen(false)}>{l('Keep editing', '继续编辑', '繼續編輯', '계속 편집')}</button><button className="primary-command" onClick={() => { setLeaveConfirmOpen(false); setScreen('center') }}>{l('Leave', '离开', '離開', '나가기')}</button></footer></section></div>}
      {saveNotice && <div className={`save-notice ${saveNotice.type}`} role="status" aria-live="polite">
        {saveNotice.type === 'success' ? <CheckCircle2 /> : <XCircle />}
        <span>{saveNotice.message}</span>
      </div>}
    </div>
    </AgentWorkspace>
    </GlobalNavigationProvider>
  )
}

export default function App() {
  const analyticsEnabled = useMemo(() => loadAppSettings().analyticsEnabled, [])
  const analyticsStartedRef = useRef(false)
  useEffect(() => {
    configureAnalytics(analyticsEnabled)
    if (!analyticsStartedRef.current) {
      analyticsStartedRef.current = true
      trackAnalytics('app_start')
    }
  }, [analyticsEnabled])
  return <AuthGate><AuthenticatedWorkspace /></AuthGate>
}
