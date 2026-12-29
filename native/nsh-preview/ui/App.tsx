import { AgentModelConnection } from './AgentModelConnection'
import { SettingsSection, SettingsTabs, type SettingsTab } from './SettingsLayout'
import { AboutPage, Changelog } from './AboutPage'
import { ControllerCoopPage } from './ControllerCoopPage'
import { Command, focusRing, Icon, KOOK_INVITATION, Navigation, type Workspace } from './WorkbenchShell'
import { MacroPage } from './MacroPage'
import { BuildProfile, EditorTabs, type Page } from './EditorToolbar'
import { SkillEditor } from './SkillEditor'
import { StatsPage } from './EquipmentSummary'
import { BuildCenter, BuildSource } from './BuildCenter'
import { LocalEquipmentPage } from './LocalEquipmentPage'
import { createEquipmentDetailWindow } from './EquipmentDetailWindow'
import { EquipmentOverview } from './EquipmentOverview'
import type { EquipmentLocation } from './equipmentLocation'
import { parseEquipmentObject } from '@/engine/equipment'
import { applyEquipmentTrial, type EquipmentTrialTarget } from './equipmentTrial'
import { currentTradeQuote, tradeEvidence, type TradeEvidence } from './agentTrade'
import type { Poe2dbImportResponse } from '@/engine/poe2dbImport'
import type { PoeNinjaImportResponse } from '@/engine/poeNinjaImport'
import { cleanup, keymap, Clipboard, computed, effect, host, List, mount, Scroll, signal, Text, View, type ViewRef, type JSX } from 'nsh'
import { Button, Link, Slider } from 'nsh/base'
import { Application, currentWindow, Window } from 'nsh/desktop'
import { onMacBuildOpen } from './macosBuildOpen'
import type { PobBuildChange, PobBuildCommand } from '@/engine/pobBuildObject'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { TreeClassCatalog } from '@/engine/treeClassResolution'
import type { SuperPoeBuildRecord } from '@/engine/superPoeBuildFile'
import { sanitizeSuperPoeBuildFileName } from '@/engine/superPoeBuildFile'
import { buildBackupFileName } from '@/engine/superPoeBackup'
import { uiText } from '@/i18n/uiLocale'
import { translateClassName } from '@/i18n/classNames'
import { DEFAULT_UI_SCALE_PERCENT, MAX_UI_SCALE_PERCENT, MIN_UI_SCALE_PERCENT, normalizeUiScalePercent, UI_SCALE_STEP_PERCENT } from '@/engine/appSettings'
import type { Language } from '@/i18n/translationLoader'
import type { CalcResult, CalculationConfigOption } from '@/types/calc'
import { DEFAULT_PRICE_CHECK_HOTKEY, type MarketRealm } from '@/types/market'
import type { BuildRealm } from '@/types/tree'
import { Action, Caption, EditField, OverlayOpacity, row } from './controls'
import { InterfaceDialog as Dialog, InterfaceViewport, interfaceScale, interfaceScalePercent } from './interfaceScale'
import { AgentPanel } from './AgentPanel'
import type { AgentAction } from '@/types/agent'
import { prepareAgentTradeDraft } from './AgentSlotTradeDraft'
import type { AgentFindBetterDraft, AgentPriceDraft, AgentSlotTradeContext } from './AgentSlotTradeDraft'
import { createAgentConversation } from './AgentQuestions'
import { closeAgentQuickWindow, openAgentQuickWindow } from './AgentQuickWindow'
import { AgentShortcutSettingsRow, createAgentShortcut } from './AgentShortcut'
import { PriceHotkeySettingsRow, createPriceHotkey } from './PriceHotkey'
import { DamageReport } from './DamageReport'
import { getImportedCalculationMode } from '@/engine/calculationConfig'
import { CurrencyPage } from './CurrencyPage'
import { LiveFilterPage } from './LiveFilterPage'
import { createLiveFilterRefresh } from './LiveFilterRefresh'
import { InvestmentPage } from './InvestmentPage'
import { PlannerPage } from './PlannerPage'
import { BuildSourceUpdatePage, type BuildUpdateTarget } from './BuildSourceUpdatePage'
import { MarketPage } from './MarketPage'
import { MarketEquipmentFavorites } from './MarketEquipmentFavorites'
import type { MarketFavoriteSourceTarget } from './MarketFavoriteLibrary'
import type { EquipmentSimilarDraft } from './EquipmentSimilarSearch'
import type { FindBetterDraft } from './FindBetterPanel'
import { NewBuildDialog } from './NewBuildDialog'
import { createMarketOpportunities } from './MarketOpportunityWindow'
import { ReferencePage } from './ReferencePage'
import { CampaignStatistics } from './CampaignStatistics'
import { TreePage } from './TreePage'
import { createOverlays } from './GameOverlays'
import { UpdateDownloadTest } from './UpdateDownloadTest'
import { openTimerWindow, type TimerMode } from './TimerWindow'
import { ConfigEditor, importedConfig } from './ConfigEditor'
import { EquipmentEditor, type FavoriteSlotSelection, type Translate } from './editors'
import { createGameLaunch, DesktopSettings, GameIndicator } from './DesktopSettings'
import { BuildImportDialog, BuildImportForm, type ImportChoice } from './BuildImportDialog'
import { initialSync } from './buildSync'
import { createBuildSync } from './autoUpdate'
import { createLocalBuild, describeImport, importDraft, savedVersion, type ImportPreview, fromLibrary, fromPobCode, fromRemotePob, fromSpoe, serializeBuild, type LibraryEntry, type OpenBuild } from './builds'
import { matchesCharacterName, readBuildSearchDetails, type BuildSearchDetails } from './buildLibrarySearch'
import { exportBuildBackup, readBuildBackup, type BuildBackupRestore, type BuildBackupSnapshot, type PreviewSettings } from './buildBackup'

declare const __SUPERPOE_NSH_WINDOWS__: boolean
declare const __SUPERPOE_NSH_TREE__: boolean
declare const __SUPERPOE_NSH_MARKET__: boolean
type UpdateChannel = 'release' | 'dev'
interface PreviewUpdateStatus {
  version: string
  enabled: boolean
  channel?: UpdateChannel | null
  channels?: UpdateChannel[]
}
const languages = { 'zh-rCN': '简体中文', en: 'English', 'zh-rTW': '繁體中文', 'ko-KR': '한국어' } as const
type PriceClipboardEvent = { state: string; text?: string; localized?: boolean; clipboard?: 'restored' | 'owner-unknown' | 'kept'; accelerator?: string }

function App() {
  const win = currentWindow()

  const filterRefresh = createLiveFilterRefresh()
  const library = signal<LibraryEntry[]>([])
  const buildSearch = signal('')
  const buildTreeVersion = signal('')
  const versionPickerOpen = signal(false)
  const buildIndexStatus = signal<'ready' | 'loading' | 'unavailable'>('ready')
  const treeClasses = new Map<string, Promise<TreeClassCatalog | undefined>>()
  let buildIndexRequest = 0
  const viewportWidth = signal(1100)
  const sideBySide = signal(false)
  const settings = signal<PreviewSettings>({ language: 'zh-rCN', defaultRealm: 'global', confirmUnsavedExit: true })
  const language = () => settings().language
  const settingsOpen = signal(false)
  const settingsTab = signal<SettingsTab>('general')
  const desktopBusy = signal(false)
  const settingsLocked = () => desktopBusy() || !!pendingBackup() || updateAction() === 'test'
  const closeSettings = () => { if (!settingsLocked()) settingsOpen.set(false) }
  const desktopOpen = signal<false | 'settings' | 'launch'>(false)
  const savingUiScale = signal(false)
  const agentOpen = signal(false)
  const agentQuestionsOpen = signal(true)
  const quickQuestionOpen = signal(false)
  const customEntry = signal<'add' | 'catalog' | undefined>(undefined)
  const agentSearch = signal<Extract<AgentAction, { kind: 'library' }> | undefined>(undefined)
  const agentNodeFocus = signal<{ id: string } | undefined>(undefined)
  const agentSlotFocus = signal<{ id: string } | undefined>(undefined)
  const agentSkillFocus = signal<{ id: string } | undefined>(undefined)
  const updateStatus = signal<PreviewUpdateStatus | null>(null)
  effect(() => win.set({ title: 'SuperPoE2 · NSH ' + (updateStatus()?.version ?? 'Preview') }))
  const updateInterval = signal<number | null>(null)
  const updateNotice = signal('')
  const updateAction = signal<'check' | 'install' | 'channel' | 'test' | null>(null)
  const updateResult = signal<'latest' | 'failed' | null>(null)
  const offeredUpdate = signal<string | null>(null)
  let updateTimer: ReturnType<typeof setTimeout> | undefined
  let updateClosed = false
  cleanup(() => {
    updateClosed = true
    clearTimeout(updateTimer)
  })
  void host.call<PreviewUpdateStatus>('previewUpdate.status').then(async status => {
    if (updateClosed) return
    updateStatus.set(status)
    if (!status.enabled && !status.channels?.length) return
    try {
      const minutes = await host.call<number>('previewUpdate.readInterval')
      if (!updateClosed) updateInterval.set(minutes)
    } catch {
      if (updateClosed) return
      updateInterval.set(0)
      updateNotice.set(t('Could not read the automatic update interval.', '无法读取自动更新检查间隔。', '無法讀取自動更新檢查間隔。', '자동 업데이트 확인 간격을 읽을 수 없습니다.'))
    }
  }).catch(() => {})
  effect(() => {
    const enabled = updateStatus()?.enabled
    const interval = updateInterval()
    const action = updateAction()
    clearTimeout(updateTimer)
    if (enabled && interval && !action) updateTimer = setTimeout(() => void checkPreviewUpdate(false), interval * 60_000)
  })
  const pendingBackup = signal<BuildBackupRestore | null>(null)
  const newBuildOpen = signal(false)
  const timerMode = signal<TimerMode>('map')
  let previousTimerMode: TimerMode = 'map'
  const current = signal<OpenBuild | null>(null)
  const name = signal('')
  const buildRealm = signal<BuildRealm>('global')
  const code = signal('')
  const importRealmOverride = signal<BuildRealm | null>(null)
  const importRealm = () => importRealmOverride() ?? settings().defaultRealm
  const workspace = signal<Workspace>('center')
  const macroEditing = signal(false)
  const macroEditor = signal<{ back: () => void } | null>(null)
  // Auxiliary screens return to their caller, independently of the marketplace browser's history.
  const returnPath = signal<Workspace[]>([])
  const previousWorkspace = () => returnPath().at(-1) ?? 'center'
  function visitWorkspace(next: Workspace) {
    const from = workspace()
    if (from === next || macroEditing()) return
    const path = from === 'center' || from === 'build' ? [] : returnPath()
    const earlier = path.indexOf(next)
    returnPath.set(earlier < 0 ? [...path, from] : path.slice(0, earlier))
    workspace.set(next)
  }
  function goBack() {
    if (assistantLocked()) return
    const next = previousWorkspace()
    returnPath.set(returnPath().slice(0, -1))
    workspace.set(next === 'build' && !current() ? 'center' : next)
  }
  const filterMounted = signal(false)
  const filterSelected = signal(false)
  const currencyLeague = signal<{realm: MarketRealm; league: string} | null>(null)
  const currencyActive = () => workspace() === 'currency'
  effect(() => { if (!currencyActive()) { filterMounted.set(false); filterSelected.set(false) } })
  const importMode = signal<'code' | 'wegame' | 'link' | null>(null)
  const autoImport = signal(false)
  const ninjaUrl = signal('')
  const wegameUrl = signal('')
  const page = signal<Page>('equipment')
  const editing = () => workspace() === 'build' && !!current()
  const atCenter = () => workspace() === 'center' || (workspace() === 'build' && !current())
  const workspaceTabs = () => ['market', 'reference', 'equipmentLibrary'].includes(workspace())
  const equipmentSource = signal<EquipmentLocation['source'] | 'all'>('all')
  const equipmentSearch = signal('')
  const equipmentRailWidth = signal(158)
  let railDrag: {id: number; x: number; width: number} | undefined
  const resizeRail = (width: number) => equipmentRailWidth.set(Math.max(138, Math.min(320, Math.round(width))))
  const equipmentLocation = signal<EquipmentLocation | null>(null)
  const equipmentRealmOverride = signal<MarketRealm | null>(null)
  const equipmentRealm = () => equipmentRealmOverride() ?? settings().defaultRealm
  const trading = signal(false)
  function startTrade() {
    if (__SUPERPOE_NSH_WINDOWS__) trading.set(true)
    else visitWorkspace('market')
  }
  function showMain() {
    if (minimized()) win.restore()
    win.focus()
  }
  function showMarketplace() {
    visitWorkspace('market')
    showMain()
  }
  const marketLiveRunning = signal(false)
  const marketRealm = signal<MarketRealm>('global')
  const marketFavoriteSource = signal<MarketFavoriteSourceTarget | null>(null)
  const similarDraft = signal<EquipmentSimilarDraft | null>(null)
  const agentPriceDraft = signal<AgentPriceDraft | null>(null)
  const findBetterDraft = signal<FindBetterDraft | null>(null)
  effect(() => {
    if (workspace() === 'market' || trading()) return
    marketFavoriteSource.set(null)
    similarDraft.set(null)
    agentPriceDraft.set(null)
    if (findBetterDraft()?.prepared) findBetterDraft.set(null)
  })
  const marketQuote = signal<TradeEvidence | undefined>(undefined)
  function selectMarketRealm(next: MarketRealm) {
    if (next !== marketRealm()) {
      marketQuote.set(undefined)
      marketFavoriteSource.set(null)
      similarDraft.set(null)
      agentPriceDraft.set(null)
      if (findBetterDraft()?.prepared) findBetterDraft.set(null)
    }
    marketRealm.set(next)
  }
  function openMarketFavoriteSource(target: MarketFavoriteSourceTarget) {
    if (workspace() !== 'equipmentLibrary' || assistantLocked()) return
    selectMarketRealm(target.realm)
    marketFavoriteSource.set(target)
    visitWorkspace('market')
  }
  function openSimilarSearch(draft: EquipmentSimilarDraft) {
    if (workspace() !== 'equipmentLibrary' || assistantLocked()) return
    selectMarketRealm(draft.realm)
    startTrade()
    similarDraft.set(draft)
  }
  function openLibraryPrice(draft: EquipmentSimilarDraft) {
    openSimilarSearch({ ...draft, similar: false })
  }
  function openLocalPrice(text: string) {
    openLibraryPrice({ realm: settings().defaultRealm, league: '', text })
  }
  function openLocalSimilarSearch(text: string) {
    openSimilarSearch({ realm: settings().defaultRealm, league: '', text })
  }
  const hotkeyDraft = signal<string | null>(null)
  const clipboardFallback = signal(false)
  const clipboardReplacementAvailable = signal(false)
  const marketBusy = signal(false)
  const minimized = signal(false)
  const revision = signal(0)
  const savedRevision = signal<number | null>(null)
  const busy = signal(false)
  const message = signal('')
  const saveToast = signal('')
  let saveTimeout: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(saveTimeout))
  const priceHotkey = __SUPERPOE_NSH_MARKET__ ? createPriceHotkey(state => {
    if (!message()) reportClipboardFailure(state)
  }, () => clipboardReplacementAvailable.set(false)) : undefined
  const priceHotkeyName = () => priceHotkey?.accelerator() ?? DEFAULT_PRICE_CHECK_HOTKEY
  const pending = signal<{ run: () => void } | null>(null)
  const pendingImport = signal<ImportPreview | null>(null)
  cleanup(() => { pendingImport()?.incoming.session.dispose() })
  const pendingDelete = signal<Pick<LibraryEntry, 'id' | 'name' | 'fileRevision'> | null>(null)
  const deletingCurrent = () => !!pendingDelete() && pendingDelete()?.id === current()?.session.buildId
  let cancelPendingButton: ViewRef | undefined
  let cancelDeleteButton: ViewRef | undefined
  const result = signal<CalcResult | null>(null)
  const calcError = signal('')
  const calculating = signal(false)
  const configOptions = signal<CalculationConfigOption[]>([])
  let request = 0

  const t: Translate = (en, cn, tw, ko) => uiText(language(), en, cn, tw, ko)
  const indicatorRealm = () => atCenter() ? settings().defaultRealm : null
  const gameLaunch = __SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ ? createGameLaunch(t, indicatorRealm) : null
  const buildVersions = computed(() => [...new Set(library().map(entry => entry.search?.version).filter((version): version is string => !!version))]
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })))
  const allVersionsLabel = () => t('All versions', '全部版本', '全部版本', '모든 버전')
  const versionFilterLabel = () => t('Filter builds by tree version', '按天赋树版本筛选构筑', '按天賦樹版本篩選構築', '패시브 트리 버전으로 빌드 필터링')
  const versionLabel = (version: string) => version ? version.replace('_', '.') : allVersionsLabel()
  const displayedBuilds = computed(() => {
    const query = buildSearch().trim().toLowerCase()
    const version = buildTreeVersion()
    return library().filter(entry => {
      if (version && entry.search?.version !== version) return false
      if (!query) return true
      const realmLabel = entry.realm === 'cn'
        ? t('Tencent CN', '腾讯服（国服）', '騰訊服（中國服）', 'Tencent 중국')
        : t('Global', '国际服', '國際服', '글로벌')
      return [entry.name, ...(Array.isArray(entry.tags) ? entry.tags : []), entry.realm && realmLabel]
        .some(value => typeof value === 'string' && value.toLowerCase().includes(query))
        || matchesCharacterName(entry.search?.names ?? [], query, value => translateClassName(value, language()))
    })
  })
  const workspaceLocked = () => desktopBusy() || busy() || marketBusy() || !!pending() || !!pendingBackup() || !!pendingImport() || !!pendingDelete() || versionPickerOpen()
  const assistantLocked = () => macroEditing() || workspaceLocked()
  const conversation = createAgentConversation({ t, language, revision, buildName: name,
    session: () => current()?.session ?? null, disabled: assistantLocked,
    realm: () => current() ? buildRealm() : marketRealm(), canUpdate: () => !!remoteBuild(), openAction: openReplyAction,
    currentTrade: () => currentTradeQuote(marketQuote(), current() ? buildRealm() : marketRealm()),
    visible: () => (agentOpen() && agentQuestionsOpen()) || quickQuestionOpen(),
  })
  const shortcut = createAgentShortcut(() => {
    quickQuestionOpen.set(true)
    openAgentQuickWindow({ conversation, t, buildName: () => current() ? name() : '',
      continueInAssistant: () => { agentOpen.set(true); agentQuestionsOpen.set(true); win.focus() },
      closed: () => quickQuestionOpen.set(false),
    })
  })
  const liveOpportunities = createMarketOpportunities(t)
  const object = () => current()?.session.object
  function currentTreeVersion() {
    try { return object()?.getTreeState().treeVersion } catch { return undefined }
  }
  const remoteBuild = computed(() => {
    const build = current()
    const source = build?.metadata.source
    const sourceUrl = build?.metadata.sourceUrl
    return build && sourceUrl && (source === 'wegame' || source === 'poe-ninja') ? { session: build.session, source, sourceUrl } : null
  })
  const sourceOpen = signal(false)
  const fileMenuOpen = signal(false)
  const statsOpen = signal(false)
  const exportPlanner = signal(false)
  const exportCode = signal('')
  const closeSource = () => { sourceOpen.set(false); sourcePreviewRequest.set(null) }
  const sourcePreviewRequest = signal<BuildUpdateTarget | null>(null)
  effect(() => {
    const target = sourcePreviewRequest()
    if (!target) return
    const build = remoteBuild()
    if (workspace() !== 'build' || !sourceOpen() || revision() !== target.revision
      || build?.session !== target.session || build.source !== target.source || build.sourceUrl !== target.sourceUrl) {
      sourcePreviewRequest.set(null)
    }
  })

  async function openReplyAction(action: AgentAction, valid: () => boolean) {
    if (!agentOpen() || !valid()) return
    if (action.kind === 'library') {
      equipmentRealmOverride.set(conversation.realm())
      openEquipmentLibrary('all', action)
      agentOpen.set(false)
      return
    }
    const session = current()?.session
    if (!session) return
    if (action.kind === 'update') return openAgentUpdatePreview(action.sections)
    if (action.kind === 'price-check' || action.kind === 'find-better') {
      const draft = await prepareAgentTradeDraft({ session, revision: revision(), realm: buildRealm() }, { ...action, kind: action.kind })
      if (!valid()) return
      if ('prepared' in draft) openAgentFindBetter(draft)
      else openAgentPriceCheck(draft)
      return
    }
    if (action.kind === 'skill') {
      agentSkillFocus.set(action.groupId ? { id: action.groupId } : undefined)
      page.set('skills')
    } else if (action.kind === 'analysis') {
      page.set(action.page === 'structure' ? 'damage' : 'investment')
    } else if (action.kind === 'passive') {
      agentNodeFocus.set({ id: action.nodeId })
      page.set('tree')
    } else {
      agentSlotFocus.set({ id: action.slotName })
      page.set('equipment')
    }
    workspace.set('build')
    agentOpen.set(false)
  }

  function openAgentUpdatePreview(sections?: BuildUpdateTarget['sections']) {
    const build = remoteBuild()
    if (!agentOpen() || !build || assistantLocked()) return
    sourceOpen.set(true)
    workspace.set('build')
    sourcePreviewRequest.set({ ...build, revision: revision(), sections })
    agentOpen.set(false)
  }
  const dirty = computed(() => {
    const build = current()
    return !!build && (savedRevision() !== revision() || name().trim() !== build.metadata.name || buildRealm() !== build.metadata.realm)
  })
  const reportError = (error: unknown) => message.set(error instanceof Error ? error.message : String(error))
  const pinEquipment = createEquipmentDetailWindow(t, reportError, language)


  const referenceId = 'reference-overlay'
  cleanup(() => Window.get(referenceId)?.close())
  function showReference() {
    const existing = Window.get(referenceId)
    if (existing) { existing.show(); existing.focus(); return }
    Window.open(() => <View style={{ flex: 1, backgroundColor: '#0c0c0c', opacity: (openOverlays?.referenceOpacity() ?? 100) / 100 }}>
      <View desktop={{ windowDrag: true }} style={{ ...row, padding: 8 }}>
        <Icon name="BookOpen" />
        <Caption value={t('Reference center', '资料中心', '資料中心', '참고 자료 센터')} />
        <View style={{ flexGrow: 1 }} />
        <If when={openOverlays}>
          <OverlayOpacity t={t} value={openOverlays!.referenceOpacity()} save={openOverlays!.saveReferenceOpacity} />
        </If>
        <Command compact icon="X" label={t('Close reference overlay', '关闭资料浮窗', '關閉資料浮窗', '참고 오버레이 닫기')}
          onPress={() => Window.get(referenceId)?.close()} />
      </View>
      <ReferencePage t={t} locked={assistantLocked()} importLink={() => {
        Window.get(referenceId)?.close()
        showMain()
        showImport(true)
      }} />
    </View>, {
      id: referenceId, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true, transparent: true, taskbar: false,
      title: t('Reference center', '资料中心', '資料中心', '참고 자료 센터'),
      defaultSize: { width: 1160, height: 760 }, minSize: { width: 720, height: 520 }, restoreBounds: true,
    })
  }
  const openOverlays = __SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ ? createOverlays(
    t, showTimer, timerMode, showMarketplace, showReference, showMain, { session: () => current()?.session, revision, language },
    {
      priceKey: priceHotkeyName, priceEnabled: () => priceHotkey?.status() === 'available',
      priceSettings: () => { showMain(); settingsTab.set('general'); settingsOpen.set(true) },
      referenceCenter: () => { showMain(); navigate('reference') },
      showMacros: () => { showMain(); navigate('macros') },
    },
  ) : undefined
  const OverlaysPage = openOverlays?.page
  function showTimer(mode: TimerMode, hide = false) {
    void fileAction(async () => {
      if ((mode === 'campaign') !== (timerMode() === 'campaign')) {
        await host.call('campaignTimer.setTracking', mode === 'campaign')
        if (mode === 'campaign') previousTimerMode = timerMode()
      }
      timerMode.set(mode)
      if (hide) Window.get('system-clock')?.close()
      else openTimerWindow(t, timerMode, showTimer)
    })
  }

  async function refreshLibrary() {
    const entries = await host.call('build.list') as LibraryEntry[]
    const previous = new Map(library().map(entry => [entry.id, entry]))
    for (const entry of entries) {
      const cached = previous.get(entry.id)
      if (entry.contentHash && cached?.contentHash === entry.contentHash) entry.search = cached.search
    }
    library.set(entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
    void indexBuilds(entries.filter(entry => entry.search === undefined), ++buildIndexRequest)
  }

  const sync = createBuildSync({
    entries: library, current, locked: assistantLocked, setCurrent: current.set, refresh: refreshLibrary, error: reportError,
    async write(action) {
      busy.set(true)
      try { await action() } finally { busy.set(false) }
    },
  })
  const activeEntry = computed(() => library().find(entry => entry.id === current()?.session.buildId))

  function loadClassCatalog(version: string) {
    if (!__SUPERPOE_NSH_TREE__ || !version) return Promise.resolve(undefined)
    const cached = treeClasses.get(version)
    if (cached) return cached
    const request: Promise<TreeClassCatalog | undefined> = host.call<TreeClassCatalog['classes']>('tree.classes', { version })
      .then(classes => ({ classes }), () => undefined)
    treeClasses.set(version, request)
    return request
  }

  async function indexBuilds(entries: LibraryEntry[], request: number) {
    buildIndexStatus.set(entries.length ? 'loading' : 'ready')
    try {
      for (let start = 0; start < entries.length;) {
        const ids = entries.slice(start, start + 32).map(entry => entry.id)
        const batch = await host.call<{ id: string; code: string | null; contentHash: string | null }[]>('build.indexBatch', { ids })
        if (request !== buildIndexRequest) return
        if (!batch.length) throw new Error('Empty build index response')
        const indexed = new Map<string, { search: BuildSearchDetails | null; contentHash: string | null }>()
        // Cached class lookups resolve in the same JS turn. Yield between expensive XML parses.
        let sliceStart = Date.now()
        for (const { id, code, contentHash } of batch) {
          if (Date.now() - sliceStart >= 50) {
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            if (request !== buildIndexRequest) return
            sliceStart = Date.now()
          }
          const search = await readBuildSearchDetails(code, loadClassCatalog)
          if (request !== buildIndexRequest) return
          indexed.set(id, { search, contentHash })
        }
        library.set(library().map(entry => {
          const match = indexed.get(entry.id)
          return match && match.contentHash === entry.contentHash ? { ...entry, search: match.search } : entry
        }))
        start += batch.length
      }
      buildIndexStatus.set('ready')
      clearUnusedVersion()
    } catch {
      if (request === buildIndexRequest) buildIndexStatus.set('unavailable')
    }
  }

  function clearUnusedVersion() {
    const version = buildTreeVersion()
    if (version && buildIndexStatus() === 'ready' && !buildVersions().includes(version)) buildTreeVersion.set('')
  }

  async function fileAction(action: () => Promise<void>) {
    if (busy()) return
    busy.set(true)
    message.set('')
    try { await action() } catch (error) { reportError(error) } finally { busy.set(false) }
  }

  function safeTransition(run: () => void, confirm = true) {
    if (busy() || marketBusy() || pending() || pendingImport() || pendingDelete() || versionPickerOpen()) return
    if (confirm && dirty()) pending.set({ run })
    else run()
  }

  cleanup(win.on('closePress', () => {
    if (savingUiScale()) return
    if (macroEditing()) {
      macroEditor()?.back()
      return
    }
    if (statsOpen()) { statsOpen.set(false); return }
    if (sourceOpen()) { if (!assistantLocked()) closeSource(); return }
    if (fileMenuOpen()) { fileMenuOpen.set(false); return }
    if (leaveOpen()) { leaveOpen.set(false); return }
    if (exportCode()) { if (!busy()) exportCode.set(''); return }
    if (pendingImport()) { cancelImport(); return }
    if (importMode()) { if (!busy()) importMode.set(null); return }
    if (settingsOpen()) { closeSettings(); return }
    newBuildOpen.set(false)
    versionPickerOpen.set(false)
    if (!busy()) pendingDelete.set(null)
    safeTransition(() => {
      closeAgentQuickWindow()
      win.close()
    }, settings().confirmUnsavedExit)
  }))
  cleanup(win.on('modeChange', ({ minimized: value }) => minimized.set(value)))

  const capturedFromGame = signal(false)
  function openClipboardDraft(text: string, fromGame = false) {
    capturedFromGame.set(fromGame)
    startTrade()
    hotkeyDraft.set(text)
    clipboardFallback.set(false)
  }

  function loadCurrentClipboard() {
    if (marketBusy() || pending()) return
    void fileAction(async () => {
      const item = await host.call('price.readClipboard') as PriceClipboardEvent
      if (item.state === 'captured' && item.text) {
        openClipboardDraft(item.text)
        message.set(item.localized
          ? t('Chinese item loaded. Review affixes or search by base.', '已从剪贴板填入中文装备。可识别并选择词缀，或直接查底材价格。', '已從剪貼簿填入中文裝備。可識別並選取詞綴，或直接查基底價格。', '중국어 장비를 채웠습니다. 속성을 확인하거나 베이스로 검색하세요.')
          : t('Item loaded from the clipboard.', '已从剪贴板填入装备。', '已從剪貼簿填入裝備。', '클립보드에서 장비를 불러왔습니다.'))
      } else {
        message.set(item.state === 'clipboard-changed'
          ? t('The clipboard changed. Try again.', '剪贴板已变化，请重试。', '剪貼簿已變更，請重試。', '클립보드가 변경되었습니다. 다시 시도하세요.')
          : item.state === 'clipboard-busy'
          ? t('The clipboard is busy. Try again.', '剪贴板正忙，请重试。', '剪貼簿忙碌，請重試。', '클립보드가 사용 중입니다. 다시 시도하세요.')
          : t('The clipboard does not contain supported item text.', '剪贴板里没有受支持的装备文本。', '剪貼簿裡沒有受支援的裝備文字。', '클립보드에 지원되는 장비 텍스트가 없습니다.'))
      }
    })
  }

  function allowNextClipboardReplacement() {
    if (marketBusy() || pending()) return
    void fileAction(async () => {
      await host.call('price.allowNextClipboardReplacement')
      clipboardReplacementAvailable.set(false)
      clipboardFallback.set(false)
      const key = priceHotkeyName()
      message.set(t(`Ready. Return to PoE2 and press ${key} once. The game may replace the current clipboard.`, `已允许一次。回到游戏悬停装备并按 ${key}；游戏可能覆盖当前剪贴板。`, `已允許一次。回到遊戲懸停裝備並按 ${key}；遊戲可能覆蓋目前剪貼簿。`, `한 번 허용했습니다. 게임에서 장비에 마우스를 올리고 ${key}를 누르세요. 현재 클립보드가 교체될 수 있습니다.`))
    })
  }

  function reportClipboardFailure(state: string, key = priceHotkeyName()) {
    clipboardFallback.set(['clipboard-owner-unknown', 'clipboard-changed', 'clipboard-unsaved', 'hotkey-permission', 'permission-mismatch', 'copy-timeout', 'copy-not-sent'].includes(state)
      || (!__SUPERPOE_NSH_WINDOWS__ && state === 'hotkey-unavailable'))
    const text: Record<string, string> = {
      'clipboard-unsaved': __SUPERPOE_NSH_WINDOWS__
        ? t(`The current clipboard could not be backed up. To try ${key} again, allow one replacement below.`, `无法备份当前剪贴板，未发送复制键。可在下方允许覆盖一次，再试 ${key}。`, `無法備份目前剪貼簿，未傳送複製鍵。可在下方允許覆蓋一次，再試 ${key}。`, `현재 클립보드를 백업하지 못해 복사 입력을 보내지 않았습니다. 아래에서 교체를 한 번 허용한 뒤 ${key}를 다시 누르세요.`)
        : t(`macOS cannot identify the clipboard writer for a safe restore. No copy key was sent. Allow one replacement to use ${key}.`, `macOS 无法核验剪贴板写入方以安全恢复，未发送复制键。允许覆盖一次后可再按 ${key}。`, `macOS 無法核驗剪貼簿寫入方以安全還原，未傳送複製鍵。允許覆蓋一次後可再按 ${key}。`, `macOS에서는 안전한 복원을 위해 클립보드 작성자를 확인할 수 없어 복사 키를 보내지 않았습니다. 한 번 교체를 허용한 뒤 ${key}를 누르세요.`),
      'clipboard-busy': t(`The clipboard is busy. Try ${key} again.`, `剪贴板正忙，请重按 ${key}。`, `剪貼簿忙碌，請重按 ${key}。`, `클립보드가 사용 중입니다. ${key}를 다시 누르세요.`),
      'clipboard-unstable-before-copy': t('The clipboard kept changing before the copy. No input was sent.', '复制前剪贴板持续变化，未发送复制键。', '複製前剪貼簿持續變動，未傳送複製鍵。', '복사 전에 클립보드가 계속 변경되어 복사 입력을 보내지 않았습니다.'),
      'clipboard-owner-unknown': t('Windows did not identify the clipboard writer after Ctrl+C. The new contents were kept.', '发送复制键后，Windows 未能提供剪贴板写入方，已保留新内容。', '傳送複製鍵後，Windows 未能提供剪貼簿寫入方，已保留新內容。', 'Ctrl+C 전송 후 Windows가 클립보드 작성자를 식별하지 못해 새 내용이 유지되었습니다.'),
      'clipboard-changed': __SUPERPOE_NSH_WINDOWS__
        ? t('After Ctrl+C, the clipboard writer was not the foreground game. The new contents were kept.', '发送复制键后，剪贴板写入方不是前台游戏进程，已保留新内容。', '傳送複製鍵後，剪貼簿寫入方不是前景遊戲程序，已保留新內容。', 'Ctrl+C 전송 후 클립보드 작성자가 앞의 게임 프로세스가 아니어서 새 내용이 유지되었습니다.')
        : t('The foreground game or clipboard changed. The current clipboard was kept.', '前台游戏或剪贴板发生变化，已保留当前剪贴板。', '前景遊戲或剪貼簿已變更，目前內容已保留。', '앞에 있는 게임이나 클립보드가 변경되었습니다. 현재 클립보드를 유지했습니다.'),
      'clipboard-restore-failed': t('Windows could not fully restore the clipboard.', 'Windows 未能完整恢复剪贴板。', 'Windows 未能完整還原剪貼簿。', 'Windows가 클립보드를 완전히 복원하지 못했습니다.'),
      'permission-mismatch': t('PoE2 is running as administrator. Run the game and launcher normally, or restart NSH as administrator in Desktop & about.', 'PoE2 正以管理员身份运行。请以普通权限启动游戏和启动器，或在「桌面与关于」中以管理员身份重启 NSH。', 'PoE2 正以系統管理員身分執行。請以一般權限啟動遊戲和啟動器，或在「桌面與關於」中以系統管理員身分重新啟動 NSH。', 'PoE2가 관리자 권한으로 실행 중입니다. 게임과 런처를 일반 권한으로 실행하거나 데스크톱 및 정보에서 NSH를 관리자 권한으로 다시 시작하세요.'),
      'copy-timeout': t(`PoE2 did not copy an item. Hover over equipment and press ${key} again.`, `游戏未复制物品。请将鼠标悬停在装备上，再按 ${key}。`, `遊戲未複製物品。請將滑鼠停在裝備上，再按 ${key}。`, `아이템이 복사되지 않았습니다. 장비에 마우스를 올리고 ${key}를 다시 누르세요.`),
      'copy-not-sent': t('Could not send the copy key to the foreground PoE2 window.', '未能向前台 PoE2 窗口发送复制键。', '未能向前景 PoE2 視窗傳送複製鍵。', '앞에 있는 PoE2 창에 복사 키를 보내지 못했습니다.'),
      'no-equipment-text': t('No supported equipment text was copied.', '没有复制到受支持的装备文本。', '沒有複製到受支援的裝備文字。', '지원되는 장비 텍스트가 복사되지 않았습니다.'),
      'hotkey-unavailable': t('The game price-check hotkey is unavailable.', '游戏内查价热键不可用。', '遊戲內查價熱鍵無法使用。', '게임에서 가격 확인 단축키를 사용할 수 없습니다.'),
      'hotkey-permission': t(`Grant Input Monitoring and Accessibility in macOS Privacy & Security, then reopen the preview to use ${key}.`, `在 macOS「隐私与安全性」中授予输入监控和辅助功能权限，再重开预览使用 ${key}。`, `在 macOS「隱私權與安全性」中授予輸入監控和輔助使用權限，再重開預覽使用 ${key}。`, `macOS 개인정보 보호 및 보안에서 입력 모니터링과 손쉬운 사용을 허용한 다음 미리보기를 다시 열어 ${key}를 사용하세요.`),
    }
    if (text[state]) message.set(text[state])
  }

  if (__SUPERPOE_NSH_MARKET__) {
    cleanup(host.on('priceHotkey', (value) => {
      const event = value as PriceClipboardEvent
      clipboardReplacementAvailable.set(event.state === 'clipboard-unsaved')
      if (event.state === 'captured' && event.text) {
        if (busy() || marketBusy() || pending() || pendingImport() || pendingDelete() || versionPickerOpen()) {
          const key = priceHotkeyName()
          message.set(t(`Finish the current operation, then press ${key} again.`, `请先完成当前操作，再按 ${key}。`, `請先完成目前操作，再按 ${key}。`, `현재 작업을 마친 후 ${key}를 다시 누르세요.`))
          return
        }
        if (!__SUPERPOE_NSH_WINDOWS__) showMarketplace()
        openClipboardDraft(event.text, true)
        message.set(event.clipboard === 'kept'
          ? t('Item loaded. The clipboard now contains the copied equipment.', '已填入装备。剪贴板保留新复制的装备。', '已填入裝備。剪貼簿保留新複製的裝備。', '장비를 채웠습니다. 복사된 장비가 클립보드에 남아 있습니다.')
          : event.clipboard === 'owner-unknown'
          ? t('Item loaded. Windows did not identify the clipboard writer, so the copied item remains on the clipboard.', '已填入装备。Windows 未能核验写入方，剪贴板保留复制出的装备。', '已填入裝備。Windows 未能核驗寫入方，剪貼簿保留複製出的裝備。', '장비를 채웠습니다. Windows가 작성자를 확인하지 못해 복사된 장비가 클립보드에 남아 있습니다.')
          : event.localized
          ? t('Chinese item text was loaded and the clipboard restored. Review affixes or search by base.', '已填入中文装备，原剪贴板已恢复。可识别并选择词缀，或直接查底材价格。', '已填入中文裝備，原剪貼簿已還原。可識別並選取詞綴，或直接查基底價格。', '중국어 장비를 채우고 클립보드를 복원했습니다. 속성을 확인하거나 베이스로 검색하세요.')
          : t('Game item copied. Previous clipboard restored.', '已复制游戏装备，原剪贴板已恢复。', '已複製遊戲裝備，原剪貼簿已還原。', '게임 장비를 복사하고 이전 클립보드가 복원되었습니다.'))
        if (!__SUPERPOE_NSH_WINDOWS__) showMarketplace()
        return
      }
      reportClipboardFailure(event.state, event.accelerator)
    }))
  }
  cleanup(() => { buildIndexRequest += 1; current()?.session.dispose() })
  void fileAction(async () => {
    await refreshLibrary()
    const saved = await host.call('settings.read') as PreviewSettings
    settings.set(saved)
    selectMarketRealm(saved.defaultRealm)
    if (await host.call<boolean>('campaignTimer.tracking')) {
      timerMode.set('campaign')
      openTimerWindow(t, timerMode, showTimer)
    }
  })
  void host.call<number>('settings.readUiScale').then(interfaceScalePercent.set, error => {
    interfaceScalePercent.set(DEFAULT_UI_SCALE_PERCENT)
    reportError(error)
  })

  {
    const launchPath = signal<string | null>(null)
    let launchRequest = 0
    let launchClosed = false
    async function receiveLaunch(launch?: { args: string[]; cwd: string }) {
      if (launch && !launch.args.some(arg => !arg.startsWith('-') && arg.toLowerCase().endsWith('.spoe'))) return
      const request = ++launchRequest
      try {
        const path = await host.call<string | null>('build.launchPath', launch)
        if (path && !launchClosed && request === launchRequest) launchPath.set(path)
      } catch (error) {
        if (!launchClosed && request === launchRequest) reportError(error)
      }
    }
    if (__SUPERPOE_NSH_WINDOWS__) {
      void receiveLaunch()
      cleanup(Application.on('secondInstance', launch => { void receiveLaunch(launch) }))
    } else {
      cleanup(onMacBuildOpen(path => launchPath.set(path)))
    }
    cleanup(() => { launchClosed = true })
    effect(() => {
      const path = launchPath()
      if (!path || assistantLocked() || newBuildOpen()) return
      // Let an existing transition finish before clearing or replacing its dialog.
      void Promise.resolve().then(() => {
        if (launchClosed || launchPath() !== path || assistantLocked() || newBuildOpen()) return
        launchPath.set(null)
        if (minimized()) win.restore()
        win.focus()
        safeTransition(() => void fileAction(async () => {
          await importSpoe(await host.call<string>('build.readLaunch', path))
          settingsOpen.set(false)
        }))
      })
    })
  }

  function changeSettings(patch: Partial<PreviewSettings>) {
    void fileAction(async () => {
      const saved = await host.call('settings.change', patch) as PreviewSettings
      settings.set(saved)
      if (patch.defaultRealm !== undefined) selectMarketRealm(saved.defaultRealm)
    })
  }

  const uiScaleLocked = () => desktopBusy() || interfaceScalePercent() === null || savingUiScale() || busy() || marketBusy() || !!pending() || !!pendingBackup()
  function changeUiScale(value: number | [number, number]) {
    if (typeof value !== 'number' || uiScaleLocked()) return
    const uiScalePercent = normalizeUiScalePercent(value)
    if (uiScalePercent === interfaceScalePercent()) return
    savingUiScale.set(true)
    void host.call<number>('settings.saveUiScale', { uiScalePercent })
      .then(interfaceScalePercent.set, reportError)
      .finally(() => savingUiScale.set(false))
  }

  function changeUpdateInterval(input: string) {
    const value = input.trim()
    const minutes = Number(value)
    if (!/^\d+$/.test(value) || minutes > 1440) {
      updateNotice.set(t('Enter a whole number from 0 to 1440 minutes.', '请输入 0–1440 的整数分钟数。', '請輸入 0–1440 的整數分鐘數。', '0~1440 사이의 정수(분)를 입력하세요.'))
      return
    }
    void fileAction(async () => {
      const saved = await host.call<number>('previewUpdate.saveInterval', { intervalMinutes: minutes })
      updateInterval.set(saved)
      updateNotice.set('')
    })
  }

  function updateChannelName(channel: UpdateChannel) {
    return channel === 'release' ? t('Release', '发行', '發行', '릴리스') : t('Development', '开发', '開發', '개발')
  }

  async function changeUpdateChannel(channel: UpdateChannel) {
    const status = updateStatus()
    if (updateClosed || updateAction() || status?.channel === channel || !status?.channels?.includes(channel)) return
    updateAction.set('channel')
    try {
      const next = await host.call<PreviewUpdateStatus>('previewUpdate.changeChannel', { channel })
      if (updateClosed) return
      offeredUpdate.set(null)
      updateResult.set(null)
      updateNotice.set('')
      updateStatus.set(next)
    } catch (error) {
      if (!updateClosed) updateNotice.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (!updateClosed) updateAction.set(null)
    }
  }

  async function checkPreviewUpdate(manual: boolean) {
    if (updateClosed || updateAction() || !updateStatus()?.enabled) return
    updateAction.set('check')
    updateResult.set(null)
    updateNotice.set('')
    try {
      const version = await host.call<string | null>('previewUpdate.check', null, { timeout: 0 })
      if (updateClosed) return
      offeredUpdate.set(version)
      if (!version) updateResult.set('latest')
      if (manual && !version) updateNotice.set(t('NSH Preview is up to date.', 'NSH 预览版已是最新。', 'NSH 預覽版已是最新。', '최신 NSH 프리뷰입니다.'))
    } catch (error) {
      if (!updateClosed) {
        updateResult.set('failed')
        updateNotice.set(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (!updateClosed) updateAction.set(null)
    }
  }

  function updateLabel() {
    if (updateAction() === 'check') return t('Checking…', '检查中…', '檢查中…', '확인 중…')
    if (updateAction()) return t('Updating…', '更新中…', '更新中…', '업데이트 중…')
    if (offeredUpdate()) return t('Update available', '发现新版本', '發現新版本', '업데이트 가능') + ' ' + offeredUpdate()
    if (updateResult() === 'latest') return t('Latest version', '最新版本', '最新版本', '최신 버전')
    if (updateResult() === 'failed') return t('Check failed. Try again.', '检查失败，请重试', '檢查失敗，請重試', '확인 실패. 다시 시도하세요')
    return updateStatus()?.enabled ? t('Check for updates', '检查更新', '檢查更新', '업데이트 확인') : t('Updates', '软件更新', '軟體更新', '업데이트')
  }
  function openUpdates() {
    if (!updateStatus()?.enabled || offeredUpdate()) { settingsTab.set('maintenance'); settingsOpen.set(true) }
    else void checkPreviewUpdate(true)
  }

  function restartAsAdmin() {
    if (assistantLocked() || updateAction() || savingUiScale()) return
    desktopOpen.set(false)
    closeSettings()
    safeTransition(() => void fileAction(async () => {
      try {
        const result = await host.call<string>('desktop.restartAdmin', null, { timeout: 0 })
        if (result === 'started') { closeAgentQuickWindow(); win.close() }
        else message.set(result === 'cancelled'
          ? t('Administrator restart cancelled.', '已取消管理员重启。', '已取消系統管理員重新啟動。', '관리자 권한 다시 시작이 취소되었습니다.')
          : t('Already running as administrator.', '已使用管理员权限运行。', '已使用系統管理員權限執行。', '이미 관리자 권한으로 실행 중입니다.'))
      } catch { message.set(t('Could not restart as administrator.', '无法以管理员身份重启。', '無法以系統管理員身分重新啟動。', '관리자 권한으로 다시 시작할 수 없습니다.')) }
    }))
  }

  function installPreviewUpdate() {
    const version = offeredUpdate()
    const channel = updateStatus()?.channel
    safeTransition(() => {
      if (updateAction() || !version || offeredUpdate() !== version || updateStatus()?.channel !== channel) return
      void fileAction(async () => {
        updateAction.set('install')
        offeredUpdate.set(null)
        try {
          await host.call('previewUpdate.install', null, { timeout: 0 })
          win.close()
        } finally { updateAction.set(null) }
      })
    })
  }

  function clearCalculation() {
    request += 1
    result.set(null)
    calcError.set('')
    calculating.set(false)
  }

  function activate(build: OpenBuild | null, saved: boolean) {
    if (build && !saved) build.metadata = { ...build.metadata, lastOpenedAt: new Date().toISOString() }
    closeSource()
    statsOpen.set(false)
    exportCode.set('')
    fileMenuOpen.set(false)
    current()?.session.dispose()
    clearCalculation()
    configOptions.set([])
    importMode.set(null)
    if (build) importedConfig(build.session.object)
    current.set(build)
    returnPath.set([])
    workspace.set(build ? 'build' : 'center')
    agentSkillFocus.set(undefined)
    agentSlotFocus.set(undefined)
    agentNodeFocus.set(undefined)
    revision.set(build?.session.revision ?? 0)
    savedRevision.set(saved ? revision() : null)
    name.set(build?.metadata.name ?? '')
    buildRealm.set(build?.metadata.realm ?? settings().defaultRealm)
    findBetterDraft.set(null)
    agentPriceDraft.set(null)
    page.set('equipment')
    code.set('')
    importRealmOverride.set(null)
  }

  async function previewImport(incoming: OpenBuild, conflict?: LibraryEntry) {
    try {
      pendingImport.set(await describeImport(incoming, conflict, loadClassCatalog))
    } catch (error) {
      incoming.session.dispose()
      throw error
    }
  }

  function cancelImport() {
    if (busy()) return
    const preview = pendingImport()
    pendingImport.set(null)
    preview?.incoming.session.dispose()
  }

  function chooseImport(choice: ImportChoice) {
    const preview = pendingImport()
    if (!preview || busy() || marketBusy()) return
    void fileAction(async () => {
      const { incoming, conflict } = preview
      if (choice === 'existing') {
        if (!conflict) return
        await openLibraryBuild(conflict.id)
      } else {
        const draft = importDraft(preview, current(), choice === 'replace', t(' Copy', ' 副本', ' 副本', ' 복사본'))
        activate(draft, false)
        if (!conflict && incoming.metadata.source === 'wegame') wegameUrl.set('')
        if (!conflict && incoming.metadata.source === 'poe-ninja') ninjaUrl.set('')
      }
      pendingImport.set(null)
      if (current()?.session !== incoming.session) incoming.session.dispose()
      if (choice !== 'existing' && incoming.autoUpdate?.enabled) await persistCurrent()
    })
  }

  function importCode() {
    safeTransition(() => void fileAction(async () => {
      const build = fromPobCode(code(), t('Imported build', '导入构筑', '匯入構築', '가져온 빌드'), importRealm())
      await previewImport(build)
    }))
  }

  function importRemoteBuild(source: 'poe-ninja' | 'wegame') {
    const field = source === 'wegame' ? wegameUrl : ninjaUrl
    const url = field().trim()
    const provider = source === 'wegame' ? 'PoE2DB' : 'poe.ninja'
    safeTransition(() => void fileAction(async () => {
      const options = { timeout: 0 }
      let converted: { code: string; name: string; sourceUrl: string }
      if (source === 'wegame') {
        const result = await host.call('build.importWeGame', { url }, options) as Poe2dbImportResponse & { shareUrl: string }
        converted = { code: result.code, name: t('Imported WeGame build', '导入的 WeGame 构筑', '匯入的 WeGame 構築', '가져온 WeGame 빌드'), sourceUrl: result.shareUrl }
      } else {
        const result = await host.call('build.importPoeNinja', { url }, options) as PoeNinjaImportResponse
        converted = { code: result.code, name: result.suggestedName, sourceUrl: result.sourceUrl }
      }
      let build: OpenBuild
      try {
        build = fromRemotePob(converted.code, converted.name, source, converted.sourceUrl)
        if (autoImport()) build.autoUpdate = await initialSync(converted.code)
      } catch {
        throw new Error(t(provider + ' returned an invalid PoB build.', provider + ' 返回了无效的 PoB 构筑。', provider + ' 傳回了無效的 PoB 構築。', provider + '에서 잘못된 PoB 빌드를 반환했습니다.'))
      }
      await previewImport(build)
    }))
  }

  async function importSpoe(text: string) {
    await refreshLibrary()
    const incoming = await fromSpoe(text)
    const conflict = library().find(entry => entry.id === incoming.session.buildId)
    if (conflict) await previewImport(incoming, conflict)
    else activate(incoming, false)
  }

  function importFile() {
    safeTransition(() => void fileAction(async () => {
      const text = await host.call('build.pick', undefined, { timeout: 0 }) as string | null
      if (text !== null) await importSpoe(text)
    }))
  }

  function open(id: string) {
    if (id === current()?.session.buildId && savedRevision() !== null) { workspace.set('build'); return }
    safeTransition(() => void fileAction(() => openLibraryBuild(id)))
  }

  async function openLibraryBuild(id: string) {
    const record = await host.call('build.open', { id }) as SuperPoeBuildRecord & { fileRevision: number }
    const build = fromLibrary(record)
    try {
      const lastOpenedAt = await host.call('build.markOpened', { id }) as string
      build.metadata = { ...build.metadata, lastOpenedAt }
      library.set(library().map(entry => entry.id === id ? { ...entry, lastOpenedAt } : entry))
    } catch (error) {
      build.session.dispose()
      throw error
    }
    activate(build, true)
  }

  async function persistCurrent() {
    const build = current()
    if (!build) return
    const { record } = await serializeBuild(build, name(), buildRealm())
    await host.call('build.save', { record, expected: build.savedVersion ?? null }, { timeout: 0 })
    current.set({ ...build, metadata: record.metadata, fileRevision: record.fileRevision, savedVersion: savedVersion(record) })
    savedRevision.set(build.session.revision)
    name.set(record.metadata.name)
    await refreshLibrary()
    saveToast.set(t('Build saved', '构筑已保存', '構築已儲存', '빌드가 저장되었습니다'))
    clearTimeout(saveTimeout)
    saveTimeout = setTimeout(() => saveToast.set(''), 2500)
  }

  async function save(): Promise<boolean> {
    let saved = false
    await fileAction(async () => {
      if (!current()) return
      await persistCurrent()
      saved = true
    })
    return saved
  }

  function checkFromLibrary(entry: LibraryEntry) {
    const preview = () => {
      const build = remoteBuild()
      if (!build || build.session.buildId !== entry.id) return
      workspace.set('build')
      sourceOpen.set(true)
      sourcePreviewRequest.set({ ...build, revision: revision() })
    }
    if (current()?.session.buildId === entry.id) return preview()
    safeTransition(() => void fileAction(async () => { await openLibraryBuild(entry.id); preview() }))
  }

  function confirmDeleteBuild() {
    const build = pendingDelete()
    if (!build || busy() || marketBusy()) return
    const id = build.id
    void fileAction(async () => {
      try {
        await host.call('build.delete', { id, fileRevision: build.fileRevision }, { timeout: 0 })
        if (current()?.session.buildId === id) activate(null, false)
        library.set(library().filter(entry => entry.id !== id))
        clearUnusedVersion()
        message.set(t('Build removed from the preview library.', '已从预览构筑库删除该构筑。', '已從預覽構築庫刪除該構築。', '프리뷰 빌드 라이브러리에서 빌드를 삭제했습니다.'))
      } finally {
        pendingDelete.set(null)
      }
    })
  }

  function exportFile() {
    void fileAction(async () => {
      const build = current()
      if (!build) return
      const { record, content } = await serializeBuild(build, name(), buildRealm())
      const nameOnDisk = sanitizeSuperPoeBuildFileName(record.metadata.name)
      if (await host.call('build.export', { content, name: nameOnDisk }, { timeout: 0 })) {
        message.set(t('Exported .spoe copy.', '已导出 .spoe 副本。', '已匯出 .spoe 副本。', '.spoe 사본을 내보냈습니다.'))
      }
    })
  }

  function saveBuildBackup() {
    void fileAction(async () => {
      const snapshot = await host.call('backup.snapshot') as BuildBackupSnapshot
      const content = await exportBuildBackup(snapshot)
      if (await host.call('backup.export', { content, name: buildBackupFileName() }, { timeout: 0 })) {
        message.set(t('Backup saved.', '备份已保存。', '備份已儲存。', '백업을 저장했습니다.'))
      }
    })
  }

  function backupRejected() {
    message.set(t('Backup rejected. Existing data was not changed.', '备份无效或不受支持，现有数据未更改。', '備份無效或不受支援，現有資料未變更。', '백업이 잘못되었거나 지원되지 않아 기존 데이터를 변경하지 않았습니다.'))
  }

  function chooseBackup() {
    void fileAction(async () => {
      const text = await host.call('backup.pick', undefined, { timeout: 0 }) as string | null
      if (text === null) return
      try { pendingBackup.set(await readBuildBackup(text)) } catch { backupRejected() }
    })
  }

  function restoreBackup() {
    const backup = pendingBackup()
    if (!backup || busy()) return
    pendingBackup.set(null)
    void fileAction(async () => {
      const { skippedElectronEquipment, skippedElectronMonitoring, ...data } = backup
      let result: { addedBuilds: number; addedEquipment: number; keptEquipment: number; addedBuildEquipment: number; keptBuildEquipment: number;
        addedMarketFolders: number; keptMarketFolders: number;
        addedMarketSearches: number; keptMarketSearches: number; skippedMarketSearches: number;
        addedMarketSearchFolders: number; skippedMarketSearchFolders: number;
        addedBuildFolders: number; keptBuildFolders: number; skippedBuildFolders: number; resetBuildFolderMemberships: number;
        addedCustomEquipment: number; keptCustomEquipment: number; addedCustomFolders: number; keptCustomFolders: number; skippedCustomFolders: number; resetCustomFolderMemberships: number; skippedEquipment: number; omittedEquipmentMetadata: boolean; addedLiveTargets: number; keptLiveTargets: number; skippedLiveTargets: number }
      try { result = await host.call('backup.restore', data, { timeout: 0 }) as typeof result }
      catch { backupRejected(); return }
      workspace.set('center')
      await refreshLibrary()
      const saved = await host.call('settings.read') as PreviewSettings
      settings.set(saved)
      if (backup.settings.defaultRealm !== undefined) selectMarketRealm(saved.defaultRealm)
      const { addedBuilds: added, addedEquipment, keptEquipment, addedMarketFolders, keptMarketFolders, addedBuildEquipment, keptBuildEquipment,
        addedMarketSearches, keptMarketSearches, skippedMarketSearches,
        addedMarketSearchFolders, skippedMarketSearchFolders,
        addedBuildFolders, keptBuildFolders, skippedBuildFolders, resetBuildFolderMemberships,
        addedCustomEquipment, keptCustomEquipment, addedCustomFolders, keptCustomFolders, skippedCustomFolders, resetCustomFolderMemberships, skippedEquipment, omittedEquipmentMetadata, addedLiveTargets, keptLiveTargets, skippedLiveTargets } = result
      const kept = backup.builds.length - added
      const builds = t(
        `Restored ${added} builds; kept ${kept} existing.`, `恢复 ${added} 份构筑，保留 ${kept} 份同 ID 的现有构筑。`,
        `還原 ${added} 份構築，保留 ${kept} 份同 ID 的現有構築。`, `빌드 ${added}개 복원, 기존 ${kept}개 유지.`,
      )
      const equipment = addedEquipment + keptEquipment === 0 ? '' : ' ' + t(
        `Equipment: restored ${addedEquipment}; kept ${keptEquipment}.`, `装备：恢复 ${addedEquipment} 条，保留 ${keptEquipment} 条。`,
        `裝備：還原 ${addedEquipment} 條，保留 ${keptEquipment} 條。`, `장비: ${addedEquipment}개 복원, ${keptEquipment}개 유지.`,
      )
      const targets = addedLiveTargets + keptLiveTargets === 0 ? '' : ' ' + t(
        `Live targets: restored ${addedLiveTargets} paused; kept ${keptLiveTargets}.`, `实时监控：恢复 ${addedLiveTargets} 个停用目标，保留 ${keptLiveTargets} 个。`,
        `即時監控：還原 ${addedLiveTargets} 個停用目標，保留 ${keptLiveTargets} 個。`, `실시간 목표: 일시 정지로 ${addedLiveTargets}개 복원, ${keptLiveTargets}개 유지.`,
      )
      const skippedTargets = skippedLiveTargets === 0 ? '' : ' ' + t(
        `Skipped ${skippedLiveTargets} unsupported or duplicate Live targets.`, `跳过 ${skippedLiveTargets} 个无法恢复或重复的实时监控目标。`,
        `略過 ${skippedLiveTargets} 個無法還原或重複的即時監控目標。`, `복원할 수 없거나 중복된 실시간 목표 ${skippedLiveTargets}개를 건너뛰었습니다.`,
      )
      const marketFolders = addedMarketFolders + keptMarketFolders === 0 ? '' : ' ' + t(
        `Market folders: restored ${addedMarketFolders}; kept ${keptMarketFolders}.`, `集市目录：恢复 ${addedMarketFolders} 个，保留 ${keptMarketFolders} 个。`,
        `市集目錄：還原 ${addedMarketFolders} 個，保留 ${keptMarketFolders} 個。`, `거래소 폴더: ${addedMarketFolders}개 복원, ${keptMarketFolders}개 유지.`,
      )
      const marketSearches = addedMarketSearches + keptMarketSearches + skippedMarketSearches === 0 ? '' : ' ' + t(
        `Market searches: restored ${addedMarketSearches}; kept ${keptMarketSearches}; skipped ${skippedMarketSearches}.`,
        `集市搜索：恢复 ${addedMarketSearches} 条，保留 ${keptMarketSearches} 条，跳过 ${skippedMarketSearches} 条。`,
        `市集搜尋：還原 ${addedMarketSearches} 筆，保留 ${keptMarketSearches} 筆，略過 ${skippedMarketSearches} 筆。`,
        `거래소 검색: ${addedMarketSearches}개 복원, ${keptMarketSearches}개 유지, ${skippedMarketSearches}개 건너뜀.`,
      )
      const searchFolders = addedMarketSearchFolders + skippedMarketSearchFolders === 0 ? '' : ' ' + t(
        `Search folders: restored ${addedMarketSearchFolders}; skipped ${skippedMarketSearchFolders}.`,
        `搜索目录：恢复 ${addedMarketSearchFolders} 个，跳过 ${skippedMarketSearchFolders} 个。`,
        `搜尋資料夾：還原 ${addedMarketSearchFolders} 個，略過 ${skippedMarketSearchFolders} 個。`,
        `검색 폴더: ${addedMarketSearchFolders}개 복원, ${skippedMarketSearchFolders}개 건너뜀.`,
      )
      const skippedMonitoring = skippedElectronMonitoring ? ' ' + t('Electron Live targets were not imported.', '未导入 Electron 实时监控目标。', '未匯入 Electron 即時監控目標。', 'Electron 실시간 목표를 가져오지 않았습니다.') : ''
      const skipped = skippedElectronEquipment ? ' ' + t('Electron equipment was not imported.', '未导入 Electron 装备。', '未匯入 Electron 裝備。', 'Electron 장비는 가져오지 않았습니다.') : ''
      const buildEquipment = addedBuildEquipment + keptBuildEquipment === 0 ? '' : ' ' + t(
        `Build equipment: restored ${addedBuildEquipment}; kept ${keptBuildEquipment}.`,
        `构筑装备：恢复 ${addedBuildEquipment} 条，保留 ${keptBuildEquipment} 条。`,
        `構築裝備：還原 ${addedBuildEquipment} 筆，保留 ${keptBuildEquipment} 筆。`,
        `빌드 장비: ${addedBuildEquipment}개 복원, ${keptBuildEquipment}개 유지.`,
      )
      const buildFolders = addedBuildFolders + keptBuildFolders + skippedBuildFolders === 0 ? '' : ' ' + t(
        `Build folders: restored ${addedBuildFolders}; kept ${keptBuildFolders}; skipped ${skippedBuildFolders}.`,
        `构筑目录：恢复 ${addedBuildFolders} 个，保留 ${keptBuildFolders} 个，跳过 ${skippedBuildFolders} 个。`,
        `構築目錄：還原 ${addedBuildFolders} 個，保留 ${keptBuildFolders} 個，略過 ${skippedBuildFolders} 個。`,
        `빌드 폴더: ${addedBuildFolders}개 복원, ${keptBuildFolders}개 유지, ${skippedBuildFolders}개 건너뜀.`,
      )
      const resetBuildMemberships = resetBuildFolderMemberships === 0 ? '' : ' ' + t(
        `Build equipment restored at the root due to unavailable folders: ${resetBuildFolderMemberships}.`,
        `有 ${resetBuildFolderMemberships} 件构筑装备的目录不可用，已恢复到根目录。`,
        `有 ${resetBuildFolderMemberships} 件構築裝備的目錄無法使用，已還原至根目錄。`,
        `폴더가 없어 루트에 복원한 빌드 장비: ${resetBuildFolderMemberships}개.`,
      )
      const custom = addedCustomEquipment + keptCustomEquipment === 0 ? '' : ' ' + t(
        `Custom equipment: restored ${addedCustomEquipment}; kept ${keptCustomEquipment}.`,
        `自定义装备：恢复 ${addedCustomEquipment} 条，保留 ${keptCustomEquipment} 条。`,
        `自訂裝備：還原 ${addedCustomEquipment} 筆，保留 ${keptCustomEquipment} 筆。`,
        `사용자 지정 장비: ${addedCustomEquipment}개 복원, ${keptCustomEquipment}개 유지.`,
      )
      const folders = addedCustomFolders + keptCustomFolders + skippedCustomFolders === 0 ? '' : ' ' + t(
        `Custom folders: restored ${addedCustomFolders}; kept ${keptCustomFolders}; skipped ${skippedCustomFolders}.`,
        `自定义目录：恢复 ${addedCustomFolders} 个，保留 ${keptCustomFolders} 个，跳过 ${skippedCustomFolders} 个。`,
        `自訂目錄：還原 ${addedCustomFolders} 個，保留 ${keptCustomFolders} 個，略過 ${skippedCustomFolders} 個。`,
        `사용자 지정 폴더: ${addedCustomFolders}개 복원, ${keptCustomFolders}개 유지, ${skippedCustomFolders}개 건너뜀.`,
      )
      const resetMemberships = resetCustomFolderMemberships === 0 ? '' : ' ' + t(
        `Restored ${resetCustomFolderMemberships} items at the root because their folders were unavailable.`,
        `有 ${resetCustomFolderMemberships} 件装备的目录不可用，已恢复到根目录。`,
        `有 ${resetCustomFolderMemberships} 件裝備的目錄無法使用，已還原至根目錄。`,
        `폴더가 없어 장비 ${resetCustomFolderMemberships}개를 루트에 복원했습니다.`,
      )
      const skippedEntries = skippedEquipment === 0 ? '' : ' ' + t(
        `Skipped ${skippedEquipment} unsupported equipment entries.`, `跳过 ${skippedEquipment} 条不受支持的装备记录。`,
        `略過 ${skippedEquipment} 筆不支援的裝備記錄。`, `지원되지 않는 장비 ${skippedEquipment}개를 건너뛰었습니다.`,
      )
      const omittedMetadata = omittedEquipmentMetadata ? ' ' + t(
        'Some equipment organization or source details were not imported.', '部分装备分类或来源详情未导入。',
        '部分裝備分類或來源詳細資料未匯入。', '일부 장비 분류 또는 출처 세부 정보를 가져오지 않았습니다.',
      ) : ''
      message.set(builds + equipment + marketFolders + marketSearches + searchFolders + buildEquipment + buildFolders + resetBuildMemberships + custom + folders + resetMemberships + targets + skippedTargets + skipped + skippedEntries + omittedMetadata + skippedMonitoring)
    })
  }

  function apply(command: PobBuildCommand): boolean {
    return commit((session) => session.apply(command), command.type === 'set-attribute-selector' && command.name === 'activeConfigSet')
  }

  function applyTrial(target: EquipmentTrialTarget): boolean {
    const fromLibrary = workspace() === 'equipmentLibrary' && ['build', 'market', 'custom'].includes(equipmentSource())
    const fromSlot = workspace() === 'build' && page() === 'equipment'
    if ((!fromLibrary && !fromSlot) || assistantLocked()) return false
    if (!commit((session) => applyEquipmentTrial(session, target))) return false
    page.set('equipment')
    workspace.set('build')
    message.set(t('Slot replaced. Save the build to keep the change.', '已替换槽位。请保存构筑以保留更改。',
      '已替換欄位。請儲存構築以保留變更。', '슬롯을 교체했습니다. 변경을 유지하려면 빌드를 저장하세요.'))
    return true
  }

  function openEquipmentLibrary(destination: EquipmentLocation | EquipmentLocation['source'] | 'all', search?: Extract<AgentAction, { kind: 'library' }>) {
    customEntry.set(undefined)
    if (search || workspace() !== 'equipmentLibrary') equipmentSearch.set(search?.query ?? '')
    agentSearch.set(search)
    equipmentLocation.set(typeof destination === 'string' ? null : destination)
    if (typeof destination !== 'string' && destination.source === 'market') equipmentRealmOverride.set(destination.realm)
    equipmentSource.set(typeof destination === 'string' ? destination : destination.source)
    visitWorkspace('equipmentLibrary')
  }

  function changeEquipmentRealm(realm: MarketRealm) {
    if (realm === equipmentRealm()) return
    equipmentLocation.set(null)
    equipmentRealmOverride.set(realm)
  }

  function favoriteEquipment({ raw, equipmentSetId, itemId, slotName }: FavoriteSlotSelection) {
    const buildId = current()?.session.buildId
    if (!buildId || workspace() !== 'build' || page() !== 'equipment' || marketBusy() || pending() || pendingBackup()) return
    void fileAction(async () => {
      const result = await host.call('equipment.build.favoriteSlot', {
        id: crypto.randomUUID(), raw, source: { kind: 'equipment-favorite', buildId, equipmentSetId, itemId, slotName },
      }, { timeout: 0 }) as { status: 'saved' | 'source-added' | 'unchanged'; archived: boolean }
      const text = result.status === 'saved'
        ? t('Slot equipment saved to the build library.', '槽位装备已收藏到构筑装备库。', '欄位裝備已收藏到構築裝備庫。', '슬롯 장비를 빌드 장비 보관함에 저장했습니다.')
        : result.status === 'source-added'
          ? t('Slot source added to the existing equipment entry.', '已将槽位来源加入现有装备条目。', '已將欄位來源加入現有裝備條目。', '기존 장비 항목에 슬롯 출처를 추가했습니다.')
          : t('This slot equipment is already favorited.', '已收藏此槽位装备。', '已收藏此欄位裝備。', '이미 즐겨찾기에 추가한 슬롯 장비입니다.')
      message.set(text + (result.archived ? ' ' + t('The entry is archived.', '该条目处于归档状态。', '此條目已歸檔。', '이 항목은 보관되었습니다.') : ''))
    })
  }

  function checkSlotPrice({ slotName, itemId, equipmentSetId, raw }: FavoriteSlotSelection) {
    const session = current()?.session
    if (!session || workspace() !== 'build' || page() !== 'equipment' || assistantLocked()) return
    const equipment = parseEquipmentObject(session.object)
    const set = equipment?.itemSets.find(entry => entry.id === equipment.activeItemSetId)
    const item = equipment?.itemsById[itemId]
    if (!item || set?.id !== equipmentSetId || !set.slots.some(slot => slot.name === slotName && slot.itemId === itemId)
      || session.object.getItemRaw(itemId) !== raw) return
    openSlotPriceCheck({ session, revision: revision(), realm: buildRealm(), slot: slotName,
      itemName: item.name, baseType: item.baseType, rarity: item.rarity.toUpperCase(), text: item.raw })
  }

  function findBetter({ slotName, itemId }: FavoriteSlotSelection) {
    const session = current()?.session
    if (!session || workspace() !== 'build' || page() !== 'equipment' || assistantLocked()) return
    selectMarketRealm(buildRealm())
    startTrade()
    findBetterDraft.set({ session, revision: revision(), buildName: name(), slotName, itemId })
  }

  function switchBuildRealm() {
    if (!current() || assistantLocked()) return
    buildRealm.set(buildRealm() === 'cn' ? 'global' : 'cn')
    // Realm is file metadata, so a realm edit does not advance the PoB revision.
    agentPriceDraft.set(null)
    findBetterDraft.set(null)
    message.set('')
  }

  const canOpenAgentTradeDraft = (draft: AgentSlotTradeContext) => agentOpen() && !assistantLocked()
    && current()?.session === draft.session && revision() === draft.revision && buildRealm() === draft.realm

  function openAgentPriceCheck(draft: AgentPriceDraft) {
    if (!canOpenAgentTradeDraft(draft)) return
    openSlotPriceCheck(draft)
    agentOpen.set(false)
  }

  function openSlotPriceCheck(draft: AgentPriceDraft) {
    selectMarketRealm(draft.realm)
    findBetterDraft.set(null)
    startTrade()
    agentPriceDraft.set(draft)
  }

  function openAgentFindBetter(draft: AgentFindBetterDraft) {
    const realm = draft.prepared.realm
    if (!canOpenAgentTradeDraft({ session: draft.session, revision: draft.revision, realm })) return
    selectMarketRealm(realm)
    startTrade()
    findBetterDraft.set({ ...draft, buildName: name() })
    agentOpen.set(false)
  }

  function commit(edit: (session: ActiveBuildSession) => PobBuildChange, resetConfig = false): boolean {
    if (busy() || pending()) return false
    const session = current()?.session
    if (!session) return false
    try {
      const change = edit(session)
      if (change.changed) {
        clearCalculation()
        if (resetConfig) configOptions.set([])
        revision.set(change.revision)
        message.set('')
        return true
      }
    } catch (error) { reportError(error) }
    return false
  }

  async function calculate(restart = false) {
    const build = current()
    if (!build || calculating()) return
    const snapshot = build.session.object.snapshot()
    const id = ++request
    const matches = () => id === request && current()?.session === build.session && revision() === snapshot.revision
    calculating.set(true)
    calcError.set('')
    result.set(null)
    try {
      const stats = await host.call('build.calculate', { xml: snapshot.xml, restart, calcMode: getImportedCalculationMode(snapshot.xml) }, { timeout: 0 }) as CalcResult
      if (matches()) {
        result.set(stats)
        configOptions.set((stats.CalculationConfig?.options || []).map(({ value: _value, ...option }) => option))
      }
    } catch (error) {
      if (matches()) calcError.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (matches()) calculating.set(false)
    }
  }

  const hasPassives = computed(() => {
    revision()
    try { return !!object()?.getTreeState().nodes.length } catch { return false }
  })
  effect(() => {
    if (editing() && page() === 'damage' && hasPassives() && !busy() && !pending() && !calculating() && !result() && !calcError()) {
      void calculate()
    }
  })
  const saveLabel = () => t('Save build', '保存构筑', '儲存構築', '빌드 저장')
  const unsavedLabel = () => t('This build has unsaved changes.', '当前构筑有未保存的更改。', '目前構築有未儲存的變更。', '저장하지 않은 변경 사항이 있습니다.')
  const deleteLabel = () => t('Delete build?', '删除构筑？', '刪除構築？', '빌드를 삭제할까요?')
  const passiveCount = signal<number | undefined>(undefined)
  const uiScaleLabel = () => t('Interface scale', '界面缩放', '介面縮放', '인터페이스 배율')
  function showImport(link: boolean) {
    if (assistantLocked()) return
    message.set('')
    autoImport.set(false)
    importMode.set(link ? 'link' : 'code')
  }
  let browseBuilds = false
  function navigate(next: Workspace, buildsOnly = false) {
    if (assistantLocked()) return
    if (next === 'reference') browseBuilds = buildsOnly
    importMode.set(null)
    if (next === 'equipmentLibrary') openEquipmentLibrary('all')
    else visitWorkspace(next)
  }
  const leaveOpen = signal(false)
  const modal = () => statsOpen() || sourceOpen() || fileMenuOpen() || leaveOpen() || !!exportCode() || newBuildOpen() || settingsOpen() || !!desktopOpen() || !!importMode()
  const backToCenter = () => {
    if (dirty() && settings().confirmUnsavedExit) leaveOpen.set(true)
    else navigate('center')
  }
  effect(() => {
    if (!win.state()?.focused || assistantLocked() || modal() || (!editing() && !atCenter())) return
    keymap.bind('mod+o', importFile, { when: 'always' })
    if (!editing()) return
    keymap.bind('mod+s', () => { if (name().trim() && dirty()) void save() }, { when: 'always' })
    keymap.bind('mod+shift+s', () => { if (name().trim()) exportFile() }, { when: 'always' })
  })
  function EditorHeader(props: { tools?: () => JSX.Element }) {
    return <View>
      <EditorTabs tools={props.tools} sourceUpdate={() => sourceOpen.set(true)} stats={() => statsOpen.set(true)} tree={__SUPERPOE_NSH_TREE__} passiveCount={passiveCount()} activeCount={liveOpportunities.activeCount()} pendingCount={liveOpportunities.pendingCount()} t={t} page={page()} select={page.set} remote={!!remoteBuild()} locked={assistantLocked()}
        calculating={calculating()} error={calcError()} calculate={restart => { statsOpen.set(true); void calculate(restart) }}
        market={__SUPERPOE_NSH_MARKET__ ? () => navigate('market') : undefined}
        library={__SUPERPOE_NSH_MARKET__ ? () => navigate('equipmentLibrary') : undefined} />
      <If when={calcError()}>
        <View style={{ padding: 6, backgroundColor: '#2a1710' }} tooltip={calcError()}>
          <Text style={{ color: '#e3ac8c', fontSize: 13, numberOfLines: 2 }}>{t('Calculation unavailable: ', '计算不可用：', '計算無法使用：', '계산할 수 없음: ') + calcError()}</Text>
        </View>
      </If>
    </View>
  }
  function ImportForm() {
    function update<T>(write: (value: T) => void, value: T) {
      cancelImport()
      message.set('')
      write(value)
    }
    return <BuildImportForm t={t} mode={importMode()!} wide={viewportWidth() > 980} hasPreview={!!pendingImport()} message={message()}
      locked={busy() || marketBusy() || !!pending()} setMode={value => update(importMode.set, value)}
      realm={importRealm()} setRealm={value => update(importRealmOverride.set, value)}
      code={code()} setCode={value => update(code.set, value)}
      wegameUrl={wegameUrl()} setWegameUrl={value => update(wegameUrl.set, value)}
      ninjaUrl={ninjaUrl()} setNinjaUrl={value => update(ninjaUrl.set, value)}
      autoUpdate={autoImport()} setAutoUpdate={value => update(autoImport.set, value)}
      cancel={() => update(importMode.set, null)} pickFile={() => { cancelImport(); importFile() }}
      importCode={() => { cancelImport(); importCode() }} importRemote={source => { cancelImport(); importRemoteBuild(source) }} />
  }
  const moreFileLabel = () => t('More build file actions', '更多构筑文件操作', '更多構築檔案操作', '더 많은 빌드 파일 작업')
  function AssistantButton() {
    return <Command compact icon="Bot" label={t('PoE2 Assistant', 'PoE2 助手', 'PoE2 助手', 'PoE2 도우미')} primary={agentOpen()} onPress={() => agentOpen.set(!agentOpen())} />
  }
  const editorName = () => name().trim() || t('Untitled build', '未命名构筑', '未命名構築', '이름 없는 빌드')
  return <InterfaceViewport style={{ backgroundColor: '#020202' }}>
    <View style={{ flex: 1, flexDirection: sideBySide() ? 'row' : 'column' }} onLayout={({ bounds }) => sideBySide.set(bounds.size.width > 1200)}>
    <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: 'row' }} onLayout={({ bounds }) => viewportWidth.set(bounds.size.width)}>
    <If when={!editing() && !workspaceTabs() && workspace() !== 'macros'}><Navigation t={t} active={atCenter() ? 'center' : workspace()} version={updateStatus()?.version ?? 'Preview'}
      compact={viewportWidth() < 930} locked={assistantLocked()} go={navigate} overlays={!!openOverlays} /></If>
    <View style={{ flex: 1, minWidth: 0, paddingHorizontal: atCenter() || editing() ? 0 : 10, paddingBottom: atCenter() || editing() ? 0 : 10, gap: atCenter() || editing() ? 0 : 8 }}>
    <View style={{ ...row, justifyContent: 'flex-end', paddingVertical: 8, paddingHorizontal: 12, gap: 6,
      backgroundColor: '#0d0d0d', borderWidth: 1, borderColor: '#262626', borderRadius: 18, marginTop: 8, marginHorizontal: atCenter() || editing() ? 10 : 0 }}>
      <If when={atCenter()}>
        <Icon name="LayoutDashboard" size={22} />
        <View style={{ gap: 4 }}>
          <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{t('Build center', '构筑中心', '構築中心', '빌드 센터') + '  ·  ' + library().length}</Text>
          <If when={viewportWidth() >= 1320}><Text style={{ color: '#929292', fontSize: 12 }}>{t('Manage local builds, search and filter, or open the editor.', '管理本地构筑，搜索筛选并进入编辑器。', '管理本機構築、搜尋篩選並進入編輯器。', '로컬 빌드를 관리하고 검색하거나 편집기를 엽니다.')}</Text></If>
        </View>
      </If>
      <If when={workspaceTabs()}>
        <Icon name="logo" size={30} />
        <Text style={{ color: '#f1f1f1', fontSize: 16, fontWeight: 600 }}>SuperPoE2</Text>
      </If>
      <If when={!atCenter() && !workspaceTabs()}>
        <Navigation menu t={t} active={workspace()} compact={viewportWidth() < 1200} locked={assistantLocked()} hasBuild={!!current()}
          go={page => page === 'center' && editing() ? backToCenter() : navigate(page)} overlays={!!openOverlays} />
      </If>
      <If when={editing()}>
        <BuildProfile onPassiveCount={passiveCount.set} t={t} language={language()} name={name()} title={editorName()} object={object()!} revision={revision()} loadCatalog={loadClassCatalog}
          locked={assistantLocked()} rename={name.set} toCenter={previousWorkspace() === 'center'}
          home={() => previousWorkspace() === 'center' ? backToCenter() : goBack()} width={viewportWidth()} version={updateStatus()?.version ?? 'Preview'} />
        <If when={activeEntry()}><BuildSource entry={activeEntry()!} sync={sync} t={t} /></If>
        <Command icon="Globe2" label={buildRealm() === 'cn' ? t('CN', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌')}
          accessibilityLabel={buildRealm() === 'cn' ? t('Build realm: China ⇄', '构筑区服：国服 ⇄', '構築區服：國服 ⇄', '빌드 서버: 중국 ⇄')
            : t('Build realm: Global ⇄', '构筑区服：国际服 ⇄', '構築區服：國際服 ⇄', '빌드 서버: 글로벌 ⇄')}
          disabled={assistantLocked()} onPress={switchBuildRealm} />
        <Text style={{ color: dirty() ? '#e8b75d' : '#89ac86', fontSize: 11 }}>{!dirty()
          ? t('Saved', '已保存', '已儲存', '저장됨') : current()?.savedVersion
            ? t('Modified', '已修改', '已修改', '수정됨') : t('Unsaved draft', '未保存草稿', '未儲存草稿', '저장 안 된 초안')}</Text>
        <Command icon="Save" primary={dirty()} compact={viewportWidth() < 1180} label={saveLabel()} onPress={() => void save()}
          disabled={assistantLocked() || !dirty() || !name().trim()} />
        <Command icon="FileOutput" label={t('Export', '导出', '匯出', '내보내기')} disabled={assistantLocked()} onPress={() => {
          try { message.set(''); exportPlanner.set(false); exportCode.set(object()!.toCode()) } catch (error) { reportError(error) }
        }} />
        <Command label="⋮" accessibilityLabel={moreFileLabel()} onPress={() => fileMenuOpen.set(true)} disabled={assistantLocked()} />
      </If>
      <If when={!editing() && !atCenter() && !macroEditor()}>
        <Command icon="ArrowLeft" disabled={assistantLocked()} onPress={goBack}
          label={previousWorkspace() === 'build' ? t('Back to editor', '返回编辑器', '返回編輯器', '편집기로 돌아가기')
            : previousWorkspace() === 'center' ? t('Back to build center', '返回构筑中心', '返回構築中心', '빌드 센터로 돌아가기')
              : t('Back to previous page', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')} />
      </If>
      <If when={workspace() === 'macros'}>
        <If when={!!macroEditor()}><Command compact icon="ArrowLeft" label={t('Back to key sprites', '返回按键精灵', '返回按鍵精靈', '키 스프라이트로 돌아가기')} onPress={() => macroEditor()?.back()} /></If>
        <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{macroEditor()
          ? t('Edit Key Sprite', '编辑按键精灵', '編輯按鍵精靈', '키 스프라이트 편집')
          : t('Key Sprites', '按键精灵', '按鍵精靈', '키 스프라이트')}</Text>
      </If>
      <If when={workspace() === 'overlays'}>
        <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{t('Game overlays', '游戏浮层', '遊戲浮層', '게임 오버레이')}</Text>
        <Command icon="SlidersHorizontal" label={t('Advanced settings', '高级设置', '進階設定', '고급 설정')} onPress={() => openOverlays?.()} />
      </If>
      <If when={current() && !editing()}>
        <Button accessibilityLabel={editorName()} onPress={() => navigate('build')} disabled={assistantLocked()}
          style={{ maxWidth: '36%', paddingHorizontal: 8, paddingVertical: 6 }} focusVisibleStyle={focusRing}>
          <Text style={{ color: '#f1f1f1', fontSize: 14, numberOfLines: 1 }}>{(dirty() ? '● ' : '') + editorName()}</Text>
        </Button>
      </If>
      <If when={current()}>
        <Command compact icon="X" label={t('Close build', '关闭构筑', '關閉構築', '빌드 닫기')}
          disabled={assistantLocked()} onPress={() => safeTransition(() => activate(null, true))} />
      </If>
      <If when={atCenter() || editing()}>
        <Command icon="RefreshCw" label={updateLabel()} compact={editing() && !offeredUpdate() && !updateAction() && !updateResult()}
          primary={!!offeredUpdate()} disabled={assistantLocked() || !!updateAction()} onPress={openUpdates} />
      </If>
      <If when={!editing()}><View style={{ flexGrow: 1 }} /><AssistantButton /></If>
      {__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ && <GameIndicator t={t} realm={indicatorRealm()} game={gameLaunch!}
        locked={assistantLocked() || modal() || !!updateAction() || savingUiScale()} report={message.set}
        configure={() => desktopOpen.set('launch')} />}
      {openOverlays && <Command compact icon="Layers" primary={openOverlays.enabled()}
        label={openOverlays.enabled() ? t('Turn off game overlays', '关闭游戏浮层', '關閉遊戲浮層', '게임 오버레이 끄기')
          : t('Turn on game overlays', '开启游戏浮层', '開啟遊戲浮層', '게임 오버레이 켜기')}
        disabled={openOverlays.busy() || assistantLocked() || modal() || !!updateAction() || savingUiScale()}
        onPress={() => void openOverlays.toggle(message.set)} />}
      <Command compact icon="Timer" primary={!!Window.get('system-clock')} disabled={busy() || !!pending()}
        label={Window.get('system-clock') ? t('Hide timer', '隐藏计时器', '隱藏計時器', '타이머 숨기기') : t('Show map timer', '显示地图计时器', '顯示地圖計時器', '지도 타이머 표시')}
        onPress={() => Window.get('system-clock') ? Window.get('system-clock')?.close() : showTimer('map')} />
      <If when={atCenter() || editing()}>
        <Link href={KOOK_INVITATION} openWith="system" accessibilityLabel="KOOK" style={{ padding: 6 }}><Icon name="Headphones" /></Link>
      </If>
      <If when={editing()}><AssistantButton /></If>
      <Command compact icon="Settings" label={t('App settings', '应用设置', '應用設定', '앱 설정')} primary={settingsOpen()}
        disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => { if (updateAction() !== 'test') { settingsTab.set('general'); settingsOpen.set(true) } }} />
      <If when={atCenter() || editing()}>
        <Command compact icon="Info" label={t('Help', '帮助', '說明', '도움말')} disabled={assistantLocked()} onPress={() => navigate('about')} />
      </If>
      <If when={atCenter()}>
        <Command icon="BookOpen" label={t('Import from Ninja', '从忍者网导入', '從忍者網匯入', '닌자에서 가져오기')}
          accessibilityLabel={t('Import from link', '从忍者网导入', '從忍者網匯入', '링크에서 가져오기')} disabled={assistantLocked()} onPress={() => navigate('reference', true)} />
        <Command icon="FileInput" label={t('Import build', '导入构筑', '匯入構築', '빌드 가져오기')} disabled={assistantLocked()} onPress={() => showImport(false)} />
        <If when={__SUPERPOE_NSH_TREE__}><Command icon="Plus" primary label={t('New build', '新建构筑', '新增構築', '새 빌드')}
          disabled={assistantLocked()} onPress={() => newBuildOpen.set(true)} /></If>
      </If>
    </View>
    <If when={workspaceTabs()}><Navigation tabs t={t} active={workspace()} compact={false} hasBuild={!!current()}
      locked={assistantLocked()} go={navigate} overlays={!!openOverlays} /></If>
    <If when={settingsOpen()}>
      <Dialog open role="dialog" accessibilityLabel={t('Global settings', '全局设置', '全域設定', '전역 설정')} animation="none"
        closeOnBackdropPress={false} closeOnEscape={!settingsLocked()} onOpenChange={({ open }) => { if (!open) closeSettings() }}
        backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 620, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
          <SettingsTabs t={t} current={settingsTab()} select={settingsTab.set} disabled={settingsLocked()} close={closeSettings} />
          <Scroll style={{ flexShrink: 1 }}>
            <If when={settingsTab() === 'general'}>
              <If when={priceHotkey}>
                <SettingsSection icon="Search" title={t('Price checker', '查价器', '查價器', '가격 확인')}>
                  <PriceHotkeySettingsRow t={t} hotkey={priceHotkey!} locked={assistantLocked()} />
                </SettingsSection>
              </If>
              <SettingsSection icon="Globe2" title={t('Interface language', '界面语言', '介面語言', '인터페이스 언어')}>
                {Object.entries(languages).map(([id, label]) => <Action label={label} selected={language() === id}
                  disabled={assistantLocked()} onPress={() => changeSettings({ language: id as Language })} />)}
              </SettingsSection>
              <SettingsSection icon="SlidersHorizontal" title={t('Display', '界面显示', '介面顯示', '화면 표시')}>
                <Caption value={`${uiScaleLabel()}: ${interfaceScalePercent() ?? DEFAULT_UI_SCALE_PERCENT}%`} />
                <Slider accessibilityLabel={uiScaleLabel()} value={interfaceScalePercent() ?? DEFAULT_UI_SCALE_PERCENT}
                  min={MIN_UI_SCALE_PERCENT} max={MAX_UI_SCALE_PERCENT} step={UI_SCALE_STEP_PERCENT}
                  disabled={uiScaleLocked()} onChangeEnd={({ value }) => changeUiScale(value)}
                  style={{ width: 234 }} trackStyle={{ height: 26, justifyContent: 'center' }}
                  indicatorStyle={{ height: 6, backgroundColor: '#333333', borderRadius: 3 }}
                  rangeStyle={{ backgroundColor: '#bababa', borderRadius: 3 }}
                  thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#f1f1f1' }} />
              </SettingsSection>
              <SettingsSection icon="LayoutDashboard" title={t('Build defaults', '构筑默认值', '構築預設值', '빌드 기본값')}>
                <Caption value={settings().defaultRealm === 'cn'
                  ? t('Default realm: China', '默认区服：国服', '預設區服：國服', '기본 서버: 중국')
                  : t('Default realm: Global', '默认区服：国际服', '預設區服：國際服', '기본 서버: 글로벌')} />
                <Action label={t('Default: China', '默认国服', '預設國服', '기본: 중국')} selected={settings().defaultRealm === 'cn'}
                  disabled={assistantLocked()} onPress={() => changeSettings({ defaultRealm: 'cn' })} />
                <Action label={t('Default: Global', '默认国际服', '預設國際服', '기본: 글로벌')} selected={settings().defaultRealm === 'global'}
                  disabled={assistantLocked()} onPress={() => changeSettings({ defaultRealm: 'global' })} />
                <Action label={settings().confirmUnsavedExit
                  ? t('Exit confirmation: On', '退出确认：开启', '離開確認：開啟', '종료 확인: 켜짐')
                  : t('Exit confirmation: Off', '退出确认：关闭', '離開確認：關閉', '종료 확인: 꺼짐')}
                  disabled={assistantLocked()}
                  onPress={() => changeSettings({ confirmUnsavedExit: !settings().confirmUnsavedExit })} />
              </SettingsSection>
              <If when={__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__}>
                <DesktopSettings embedded t={t} game={gameLaunch!} realm={settings().defaultRealm} version={updateStatus()?.version ?? ''}
                  locked={assistantLocked() || !!updateAction() || savingUiScale()} onBusyChange={desktopBusy.set}
                  close={closeSettings} restart={restartAsAdmin} />
              </If>
            </If>
            <If when={settingsTab() === 'agent'}>
              <SettingsSection icon="Sparkles" title={t('Quick question shortcut', '快捷提问热键', '快速提問快捷鍵', '빠른 질문 단축키')}>
                <AgentShortcutSettingsRow t={t} shortcut={shortcut} />
              </SettingsSection>
              <SettingsSection icon="Bot" title={t('Model connection', '模型连接', '模型連線', '모델 연결')}>
                <AgentModelConnection close={closeSettings} settings={conversation.modelSettings} disabled={conversation.busy()} t={t} />
              </SettingsSection>
            </If>
            <If when={settingsTab() === 'maintenance'}>
              <SettingsSection icon="Archive" title={t('Data backup', '数据备份', '資料備份', '데이터 백업')}>
                <Action label={t('Export backup…', '导出备份…', '匯出備份…', '백업 내보내기…')}
                  onPress={saveBuildBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
                <Action label={t('Restore backup…', '恢复备份…', '還原備份…', '백업 복원…')}
                  onPress={chooseBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
              </SettingsSection>
              <SettingsSection icon="Info" title={t('Privacy', '隐私', '隱私', '개인정보')}>
                <Caption value={t('NSH Preview does not send anonymous usage statistics. Diagnostic exports stay on this device.',
                  'NSH 预览版不上传匿名使用统计，导出的诊断日志仅保存在本机。', 'NSH 預覽版不上傳匿名使用統計，匯出的診斷記錄僅儲存在本機。',
                  'NSH 프리뷰는 익명 사용 통계를 전송하지 않습니다. 내보낸 진단 로그는 이 기기에만 저장됩니다.')} />
              </SettingsSection>
              <SettingsSection icon="NotebookText" title={t('Logs & diagnostics', '日志与诊断', '記錄與診斷', '로그 및 진단')}>
                <Action label={t('Export diagnostic log', '导出诊断日志', '匯出診斷記錄', '진단 로그 내보내기')}
                  disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => void fileAction(async () => {
                    if (await host.call('diagnostics.export', null, { timeout: 0 })) {
                      message.set(t('Diagnostic log exported.', '已导出诊断日志。', '已匯出診斷記錄。', '진단 로그를 내보냈습니다.'))
                    }
                   })} />
                <If when={__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__}>
                  <Action label={t('Open log folder', '打开日志目录', '開啟日誌目錄', '로그 폴더 열기')} disabled={assistantLocked()} onPress={() => void fileAction(async () => {
                    try {
                      const folder = await host.call<string>('desktop.openLogs')
                      message.set(t('Diagnostic log: ', '诊断日志：', '診斷日誌：', '진단 로그: ') + folder + '\\latest.json')
                    } catch { message.set(t('Cannot open log folder.', '无法打开日志目录。', '無法開啟日誌目錄。', '로그 폴더를 열 수 없습니다.')) }
                  })} />
                  <Action label={t('Desktop & about', '桌面与关于', '桌面與關於', '데스크톱 및 정보')} disabled={assistantLocked() || !!updateAction() || savingUiScale()} onPress={() => desktopOpen.set('settings')} />
                </If>
              </SettingsSection>
              <SettingsSection icon="RefreshCw" title={t('Auto update', '自动更新', '自動更新', '자동 업데이트')}>
                <If when={updateStatus()}>
                  <View style={row}>
                    <Caption value={t('NSH Preview', 'NSH 预览版', 'NSH 預覽版', 'NSH 프리뷰') + ' ' + updateStatus()?.version} />
                    <If when={updateStatus()?.channels?.length}>
                      <Caption value={updateStatus()?.channel
                        ? t('Update channel: ', '更新通道：', '更新通道：', '업데이트 채널: ') + updateChannelName(updateStatus()!.channel!)
                        : t('Select an update channel.', '请选择更新通道。', '請選擇更新通道。', '업데이트 채널을 선택하세요.')} />
                      {updateStatus()?.channels?.map(channel => <Action
                        label={channel === 'release' ? t('Release channel', '发行通道', '發行通道', '릴리스 채널') : t('Development channel', '开发通道', '開發通道', '개발 채널')}
                        selected={updateStatus()?.channel === channel} disabled={!!updateAction() || busy() || marketBusy() || !!pending() || !!pendingBackup()}
                        onPress={() => void changeUpdateChannel(channel)} />)}
                      <If when={!updateStatus()?.enabled && updateStatus()?.channel}>
                        <Caption value={t('The selected channel is not configured in this package.', '当前通道未在此预览包中配置。', '目前通道未在此預覽包中設定。', '이 패키지에 선택한 채널이 설정되지 않았습니다.')} />
                      </If>
                    </If>
                    <If when={updateNotice()}><Caption value={updateNotice()} /></If>
                    <If when={updateStatus()?.enabled}>
                      <If when={updateInterval() !== null}>
                        <EditField label={t('Update interval (minutes, 0 = off)', '更新检查间隔（分钟，0 为关闭）', '更新檢查間隔（分鐘，0 為關閉）', '업데이트 간격 (분, 0 = 끄기)')}
                          value={String(updateInterval())} applyLabel={t('Apply update interval', '保存检查间隔', '儲存檢查間隔', '업데이트 간격 적용')}
                          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} apply={changeUpdateInterval} />
                        <Caption value={updateInterval()
                          ? t('Automatic update checks every ', '自动检查间隔（分钟）：', '自動檢查間隔（分鐘）：', '자동 확인 간격 (분): ') + updateInterval() + t(' min', '', '', '')
                          : t('Automatic update checks are off.', '自动更新检查已关闭。', '自動更新檢查已關閉。', '자동 업데이트 확인이 꺼져 있습니다.')} />
                      </If>
                      <Action label={t('Check preview updates', '检查预览版更新', '檢查預覽版更新', '프리뷰 업데이트 확인')}
                        disabled={!!updateAction() || busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => void checkPreviewUpdate(true)} />
                      <If when={__SUPERPOE_NSH_WINDOWS__ && updateStatus()?.channel && updateStatus()?.channels?.length}>
                        <UpdateDownloadTest t={t} channel={updateStatus()!.channel!} channels={updateStatus()!.channels!}
                          disabled={assistantLocked() || !!updateAction()} setBusy={active => updateAction.set(active ? 'test' : null)} />
                      </If>
                      <If when={offeredUpdate()}>
                        <Caption value={t('Update available:', '可用更新：', '可用更新：', '업데이트:') + ' ' + offeredUpdate()} />
                        <Action label={t('Install update and close', '安装更新并关闭', '安裝更新並關閉', '업데이트 설치 후 닫기')}
                          disabled={!!updateAction() || busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={installPreviewUpdate} />
                      </If>
                    </If>
                  </View>
                </If>
              </SettingsSection>
            </If>
          </Scroll>
          <View style={{ ...row, justifyContent: 'flex-end', padding: 10 }}>
            <Command primary label={t('Done', '完成', '完成', '완료')} disabled={settingsLocked()} onPress={closeSettings} />
          </View>
          <If when={pendingBackup()}>
            <View style={{ ...row, padding: 8, backgroundColor: '#302114' }}>
              <Caption value={t('Merge builds, equipment, reference sites and paused Live targets, and apply backup settings?', '合并构筑、装备、资料站和停用的购买目标，并应用备份包含的设置？', '合併構築、裝備、資料站與停用的購買目標，並套用備份設定？', '빌드, 장비, 참고 사이트와 일시 정지된 실시간 목표를 합치고 백업 설정을 적용할까요?')} />
              <Action label={t('Confirm backup restore', '确认恢复备份', '確認還原備份', '백업 복원 확인')} disabled={busy() || marketBusy()} onPress={restoreBackup} />
              <Action label={t('Cancel backup restore', '取消恢复备份', '取消還原備份', '백업 복원 취소')} onPress={() => pendingBackup.set(null)} />
            </View>
          </If>

          <If when={message()}><View style={{ padding: 10 }}><Caption value={message()} /></View></If>
        </View>
      </Dialog>
    </If>
    <If when={desktopOpen()}>
      <DesktopSettings t={t} game={gameLaunch!} forLaunch={desktopOpen() === 'launch'} realm={settings().defaultRealm} version={updateStatus()?.version ?? ''}
        locked={assistantLocked() || !!updateAction() || savingUiScale()} close={() => desktopOpen.set(false)} restart={restartAsAdmin} />
    </If>
    <If when={fileMenuOpen() && editing()}>
      <Dialog open role="dialog" accessibilityLabel={moreFileLabel()} animation="none" closeOnEscape closeOnBackdropPress
        onOpenChange={({ open }) => fileMenuOpen.set(open)} backdropStyle={{ backgroundColor: '#00000066' }}
        style={{ flex: 1, paddingTop: 64, paddingHorizontal: 16, alignItems: 'flex-end' }}>
        <Scroll style={{ width: 310, maxHeight: '100%', flexShrink: 1, backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }} contentStyle={{ padding: 12, gap: 6 }}>
          <View style={row}>
            <Text style={{ flex: 1, color: '#ddceaa', fontSize: 14 }}>{moreFileLabel()}</Text>
            <Command compact icon="X" label={t('Close menu', '关闭菜单', '關閉選單', '메뉴 닫기')} onPress={() => fileMenuOpen.set(false)} />
          </View>
          <Command icon="FileInput" label={t('Import build', '导入构筑', '匯入構築', '빌드 가져오기')} disabled={assistantLocked()} onPress={() => { fileMenuOpen.set(false); showImport(false) }} />
          <Command icon="FolderOpen" label={t('Open .spoe…', '打开 .spoe…', '開啟 .spoe…', '.spoe 열기…')} disabled={assistantLocked()} onPress={() => { fileMenuOpen.set(false); importFile() }} />
          <Command icon="FileOutput" label={t('Save build copy (.spoe)…', '保存构筑副本 (.spoe)…', '儲存構築副本 (.spoe)…', '빌드 복사본 저장 (.spoe)…')}
            onPress={() => { fileMenuOpen.set(false); exportFile() }} disabled={assistantLocked() || !name().trim()} />
          <Command icon="Copy" label={t('Copy PoB Code', '复制 PoB Code', '複製 PoB Code', 'PoB Code 복사')} disabled={assistantLocked()}
            onPress={() => { fileMenuOpen.set(false); void fileAction(async () => {
              if (await Clipboard.writeText(object()!.toCode()) === 'failed') throw new Error('Clipboard write failed')
              message.set(t('Copied PoB Code.', '已复制 PoB Code。', '已複製 PoB Code。', 'PoB Code를 복사했습니다.'))
            }) }} />
          <If when={savedRevision() !== null}>
            <Command icon="Trash2" label={t('Delete build…', '删除构筑…', '刪除構築…', '빌드 삭제…')} disabled={assistantLocked()}
              onPress={() => { fileMenuOpen.set(false); if (!assistantLocked()) pendingDelete.set({ id: current()!.session.buildId!, name: name(), fileRevision: current()!.fileRevision }) }} />
          </If>
        </Scroll>
      </Dialog>
    </If>
    <Dialog open={leaveOpen()} role="alertdialog" animation="none" closeOnEscape onOpenChange={({ open }) => leaveOpen.set(open)}
      backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ maxWidth: 480, padding: 20, gap: 14, backgroundColor: '#101010', borderWidth: 1, borderColor: '#86523a' }}>
        <Caption value={t('Leave the editor? Unsaved changes stay in this open build.', '离开编辑器？未保存的更改将保留在当前打开的构筑中。', '離開編輯器？未儲存的變更將保留在目前開啟的構築中。', '편집기를 나갈까요? 저장하지 않은 변경 사항은 현재 빌드에 남습니다.')} />
        <View style={row}>
          <Action label={t('Keep editing', '继续编辑', '繼續編輯', '계속 편집')} onPress={() => leaveOpen.set(false)} />
          <Action label={t('Leave editor', '离开', '離開', '나가기')} onPress={() => { leaveOpen.set(false); navigate('center') }} />
        </View>
      </View>
    </Dialog>
    <If when={!!exportCode() && editing()}>
      <Dialog open role="dialog" accessibilityLabel={t('Export build', '导出构筑', '匯出構築', '빌드 내보내기')} animation="none" closeOnEscape={!busy()}
        closeOnBackdropPress={!busy()} onOpenChange={({ open }) => { if (!open && !busy()) exportCode.set('') }}
        backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 700, maxHeight: '100%', padding: 16, gap: 12, borderRadius: 18, overflow: 'hidden', backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }}>
          <View style={row}>
            <Text style={{ flex: 1, color: '#f1f1f1', fontSize: 16 }}>{t('Export build', '导出构筑', '匯出構築', '빌드 내보내기')}</Text>
            <If when={passiveCount() !== undefined}><Caption value={String(passiveCount()) + t(' nodes', ' 个节点', ' 個節點', ' 노드')} /></If>
            <Command compact icon="X" label={t('Close export', '关闭导出', '關閉匯出', '내보내기 닫기')} disabled={busy()} onPress={() => exportCode.set('')} />
          </View>
          <View style={row}>
            <Command label="PoB Code" primary={!exportPlanner()} disabled={busy()} onPress={() => exportPlanner.set(false)} />
            <If when={__SUPERPOE_NSH_TREE__}>
              <Command label={t('Game Planner', '游戏规划器', '遊戲規劃器', '게임 플래너')} primary={exportPlanner()} disabled={busy()} onPress={() => exportPlanner.set(true)} />
            </If>
          </View>
          <If when={!exportPlanner()}>
            <Scroll style={{ height: 168, backgroundColor: '#070707' }} contentStyle={{ padding: 8 }}><Text style={{ color: '#d2d2d2', fontSize: 12 }}>{exportCode()}</Text></Scroll>
            <View style={row}>
              <Action label={t('Copy code', '复制代码', '複製代碼', '코드 복사')} disabled={busy()} onPress={() => void fileAction(async () => {
                if (await Clipboard.writeText(exportCode()) === 'failed') throw new Error('Clipboard write failed')
                exportCode.set('')
              })} />
              <Action label={t('Save text…', '另存为 .txt…', '另存為 .txt…', '텍스트로 저장…')} disabled={busy()} onPress={() => void fileAction(async () => {
                const filename = sanitizeSuperPoeBuildFileName(editorName()).replace(/\.spoe$/i, '.txt')
                if (await host.call('build.export', { content: exportCode(), name: filename, format: 'txt' }, { timeout: 0 })) exportCode.set('')
              })} />
            </View>
          </If>
          <If when={__SUPERPOE_NSH_TREE__ && exportPlanner()}>
            <Scroll style={{ flexShrink: 1 }} contentStyle={{ alignItems: 'center' }}>
              <PlannerPage session={current()!.session} revision={revision()} name={name()} sourceUrl={current()?.metadata.sourceUrl}
                language={language()} locked={assistantLocked()} t={t} runFileAction={fileAction} />
            </Scroll>
          </If>
          <If when={message()}><Caption value={message()} /></If>
        </View>
      </Dialog>
    </If>
    <Dialog open={!!pending()} role="alertdialog" accessibilityLabel={unsavedLabel()} animation="none"
      closeOnBackdropPress={false} closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open) pending.set(null) }}
      onOpen={() => { if (win.state().focused) cancelPendingButton?.focus() }}
      backdropStyle={{ backgroundColor: '#000000bb' }}
      style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: '100%', maxWidth: 480, padding: 20, gap: 16, backgroundColor: '#101010', borderWidth: 1, borderColor: '#685638' }}>
        <Text style={{ fontSize: 17, color: '#e2c488' }}>{unsavedLabel()}</Text>
        <Caption value={editorName()} />
        <View style={{ ...row, justifyContent: 'flex-end' }}>
        <Action label={saveLabel()} disabled={busy()} onPress={async () => {
          const next = pending()
          if (next && await save()) { pending.set(null); next.run() }
        }} />
        <Action label={t('Discard changes', '放弃更改', '捨棄變更', '변경 사항 버리기')} disabled={busy()}
          onPress={() => { const next = pending(); pending.set(null); next?.run() }} />
        <Action label={t('Cancel', '取消', '取消', '취소')} disabled={busy()} onPress={() => pending.set(null)}
          buttonRef={(button) => { cancelPendingButton = button }} />
        </View>
      </View>
    </Dialog>
    <Dialog open={versionPickerOpen()} role="dialog" accessibilityLabel={versionFilterLabel()} animation="none"
      onOpenChange={({ open }) => versionPickerOpen.set(open)} backdropStyle={{ backgroundColor: '#040708bb' }}
      style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 280, gap: 8, padding: 14, backgroundColor: '#101010', borderColor: '#333333', borderWidth: 1 }}>
        <Caption value={versionFilterLabel()} color="#f1f1f1" />
        <List each={['', ...buildVersions()]} keyExtractor={(version: string) => version || 'all-versions'} estimatedItemSize={40}
          style={{ height: Math.min(200, 40 * (buildVersions().length + 1)) }}>
          {(version: () => string) => <Command label={versionLabel(version())} primary={buildTreeVersion() === version()}
            onPress={() => { buildTreeVersion.set(version()); versionPickerOpen.set(false) }} />}
        </List>
      </View>
    </Dialog>
    <If when={importMode() && !pendingImport() && !pending()}>
      <Dialog open role="dialog" accessibilityLabel={t('Import build', '导入构筑', '匯入構築', '빌드 가져오기')} animation="none"
        closeOnEscape={!busy()} closeOnBackdropPress={false} onOpenChange={({ open }) => { if (!open && !busy()) importMode.set(null) }}
        backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <Scroll style={{ width: '100%', maxWidth: viewportWidth() > 980 ? 1180 : 590, maxHeight: '100%', flexShrink: 1 }}><ImportForm /></Scroll>
      </Dialog>
    </If>
    <If when={pendingImport()}>
      <BuildImportDialog input={importMode() && viewportWidth() > 980 ? ImportForm : undefined} preview={pendingImport()!} currentName={current()?.metadata.name} t={t} language={language()}
        locked={busy() || marketBusy()} cancel={cancelImport} choose={chooseImport} />
    </If>
    <Dialog open={!!pendingDelete()} role="alertdialog" accessibilityLabel={deleteLabel()} animation="none"
      closeOnBackdropPress={false} closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open) pendingDelete.set(null) }}
      onOpen={() => { if (win.state().focused) cancelDeleteButton?.focus() }}
      backdropStyle={{ backgroundColor: '#000000bb' }}
      style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: '100%', maxWidth: 460, padding: 20, gap: 12, backgroundColor: '#101010', borderColor: '#86523a', borderWidth: 1 }}>
        <Text style={{ color: '#e9ac82', fontSize: 17 }}>{deleteLabel()}</Text>
        <Caption value={t('Remove this build from the preview library:', '从预览构筑库删除以下构筑：', '從預覽構築庫刪除以下構築：', '프리뷰 빌드 라이브러리에서 삭제:')} />
        <Caption value={pendingDelete()?.name ?? ''} />
        <Caption value={t('This action cannot be undone.', '此操作无法撤销。', '此操作無法復原。', '이 작업은 되돌릴 수 없습니다.')} />
        <If when={deletingCurrent() && dirty()}>
          <Caption value={t('Unsaved changes to this build will be discarded.', '此构筑未保存的更改也将丢失。', '此構築未儲存的變更也將捨棄。', '이 빌드의 저장하지 않은 변경 사항도 버려집니다.')} />
        </If>
        <View style={row}>
          <Action label={t('Cancel deletion', '取消删除', '取消刪除', '삭제 취소')} disabled={busy()}
            onPress={() => pendingDelete.set(null)} buttonRef={(button) => { cancelDeleteButton = button }} />
          <Action label={t('Confirm delete build', '确认删除构筑', '確認刪除構築', '빌드 삭제 확인')}
            disabled={busy() || marketBusy()} onPress={confirmDeleteBuild} />
        </View>
      </View>
    </Dialog>
    <If when={__SUPERPOE_NSH_TREE__ && newBuildOpen()}>
      <NewBuildDialog t={t} language={language()} defaultVersion={currentTreeVersion()} defaultRealm={settings().defaultRealm} locked={assistantLocked()}
        onCancel={() => newBuildOpen.set(false)} onCreate={(tree, input) => {
          if (assistantLocked()) return
          newBuildOpen.set(false)
          safeTransition(() => void fileAction(async () => {
            activate(createLocalBuild(tree, input), false)
          }))
        }} />
    </If>
    <If when={workspace() === 'market' || marketLiveRunning() || trading()}>
      <MarketPage visible={workspace() === 'market'} minimized={minimized()} trading={trading()} showMarketplace={showMarketplace}
        onTrading={active => { trading.set(active); if (!active) findBetterDraft.set(null) }}
        hidden={modal() || busy() || !!pending() || !!pendingImport() || !!pendingDelete() || versionPickerOpen()} onBusy={marketBusy.set} t={t}
        language={language()} findBetterDraft={findBetterDraft()} session={current()?.session ?? null} revision={revision()} buildRealm={buildRealm()}
        favoriteSource={marketFavoriteSource()} onFavoriteSourceUsed={() => marketFavoriteSource.set(null)}
        similarDraft={similarDraft()} onSimilarDraftUsed={() => similarDraft.set(null)}
        agentPriceDraft={agentPriceDraft()} onAgentPriceDraftUsed={() => agentPriceDraft.set(null)}
        onLiveRunning={marketLiveRunning.set}
        onLiveState={liveOpportunities.receive} connectQueue={liveOpportunities.connect} alerts={liveOpportunities}
        realm={marketRealm()} onRealmChange={selectMarketRealm} onPriceResult={(result) => marketQuote.set(result ? tradeEvidence(result) : undefined)} capturedFromGame={capturedFromGame()} capturedText={hotkeyDraft()} onCaptureUsed={() => hotkeyDraft.set(null)} />
    </If>
    <If when={__SUPERPOE_NSH_MARKET__ && workspace() === 'equipmentLibrary'}>
      <View style={{ flex: 1, flexDirection: 'row', gap: 10 }}>
        <View style={{ width: viewportWidth() < 780 ? 48 : equipmentRailWidth(), gap: 4, paddingVertical: 8, backgroundColor: '#101010', borderWidth: 1, borderColor: '#262626' }}>
          <If when={viewportWidth() >= 780}>
            <Text style={{ fontSize: 15, color: '#d2d2d2', paddingHorizontal: 12, paddingVertical: 10 }}>{t('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리')}</Text>
          </If>
          {([
            ['all', 'Archive', t('All equipment', '全部装备', '全部裝備', '모든 장비')],
            ['build', 'Swords', t('From builds', '构筑来源', '構築來源', '빌드 출처')],
            ['market', 'Store', t('Market favorites', '集市收藏', '市集收藏', '거래소 즐겨찾기')],
            ['custom', 'FolderOpen', t('Custom items', '自定义来源', '自訂來源', '사용자 지정 출처')],
          ] as const).map(([source, icon, label]) => <View tooltip={label}>
            <Button accessibilityLabel={label} selected={equipmentSource() === source} disabled={assistantLocked()}
              onPress={() => openEquipmentLibrary(source)} focusVisibleStyle={focusRing} hoverStyle={{ backgroundColor: '#242219' }}
              style={{ flexDirection: 'row', gap: 9, paddingHorizontal: 12, height: 38, alignItems: 'center', borderLeftWidth: 2,
                borderColor: equipmentSource() === source ? '#c4a060' : 'transparent', backgroundColor: equipmentSource() === source ? '#292929' : 'transparent' }}>
              <Icon name={icon} /><If when={viewportWidth() >= 780}><Text style={{ color: equipmentSource() === source ? '#e2ca94' : '#ada691', fontSize: 13 }}>{label}</Text></If>
            </Button>
          </View>)}
        </View>
        <If when={viewportWidth() >= 780}>
          <View role="adjustable" focusable captureKeys={['left', 'right']} accessibilityLabel={t('Library sidebar width', '仓库分类栏宽度', '倉庫分類欄寬度', '보관함 사이드바 너비')}
            accessibilityValue={{ min: 138, max: 320, now: equipmentRailWidth() }} style={{ width: 7, cursor: 'col-resize', backgroundColor: '#202020' }}
            hoverStyle={{ backgroundColor: '#626262' }} onKeyDown={({ key }) => { if (key === 'ArrowLeft' || key === 'ArrowRight') resizeRail(equipmentRailWidth() + (key === 'ArrowLeft' ? -12 : 12)) }}
            onStartShouldSetResponder={event => { railDrag = { id: event.identifier, x: event.pageX, width: equipmentRailWidth() }; return true }}
            onResponderMove={event => { if (railDrag?.id === event.identifier) resizeRail(railDrag.width + (event.pageX - railDrag.x) / interfaceScale()) }}
            onResponderRelease={() => { railDrag = undefined }} onResponderTerminate={() => { railDrag = undefined }} />
        </If>
        <View style={{ flex: 1, minWidth: 0 }}>
          <If when={equipmentSource() === 'all'}>
            <EquipmentOverview search={equipmentSearch} initialSearch={agentSearch()} t={t} realm={equipmentRealm()} onRealmChange={changeEquipmentRealm}
              onCustom={action => { openEquipmentLibrary('custom'); customEntry.set(action) }}
              locked={assistantLocked()} onLocate={openEquipmentLibrary} onPin={pinEquipment} />
          </If>
          <If when={equipmentSource() === 'build'}>
            <LocalEquipmentPage scope="build" search={equipmentSearch} t={t} locked={assistantLocked()} onOpenBuild={open} onApplyTrial={applyTrial}
              initialItemId={equipmentLocation()?.id} session={current()?.session ?? null} revision={revision()} buildName={name()}
              onWriting={busy.set} onPin={pinEquipment} onPrice={openLocalPrice} onFindSimilar={openLocalSimilarSearch} />
          </If>
          <If when={equipmentSource() === 'custom'}>
            <LocalEquipmentPage scope="custom" search={equipmentSearch} initialAction={customEntry()} onActionHandled={() => customEntry.set(undefined)} t={t} locked={assistantLocked()} initialItemId={equipmentLocation()?.id}
              session={current()?.session ?? null} revision={revision()} buildName={name()} onApplyTrial={applyTrial}
              onWriting={busy.set} onPin={pinEquipment} onPrice={openLocalPrice} onFindSimilar={openLocalSimilarSearch} />
          </If>
          <If when={equipmentSource() === 'market'}>
            <MarketEquipmentFavorites search={equipmentSearch} t={t} realm={equipmentRealm()} onRealmChange={changeEquipmentRealm} initialListingId={equipmentLocation()?.id}
              locked={assistantLocked()} onPin={pinEquipment}
              trial={{ session: current()?.session ?? null, revision: revision(), buildName: name(), onApply: applyTrial }}
              onWriting={busy.set} onOpenSource={openMarketFavoriteSource} onPrice={openLibraryPrice} onFindSimilar={openSimilarSearch} />
          </If>
        </View>
      </View>
    </If>
    <If when={workspace() === 'controller-coop'}><ControllerCoopPage t={t} /></If>
    <If when={workspace() === 'changelog'}><Changelog t={t} /></If>
    <If when={workspace() === 'about'}><AboutPage t={t} version={updateStatus()?.version ?? 'Preview'} /></If>
    <If when={workspace() === 'reference'}><ReferencePage t={t} locked={assistantLocked()} initialCategory={browseBuilds ? 'builds' : 'all'}
      importLink={() => showImport(true)} openOverlay={showReference} /></If>
    <If when={workspace() === 'overlays' && !!OverlaysPage}><OverlaysPage /></If>
    {__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ && <If when={workspace() === 'macros'}>
      <MacroPage t={t} locked={workspaceLocked()} onEditing={macroEditing.set} onEditor={macroEditor.set} />
    </If>}
    <If when={workspace() === 'campaign'}>
      <CampaignStatistics t={t} enabled={timerMode() === 'campaign'} locked={assistantLocked()} showTimer={() => showTimer('campaign')}
        toggle={() => timerMode() === 'campaign' ? showTimer(previousTimerMode, true) : showTimer('campaign')} />
    </If>
    <If when={currencyActive()}>
      <View style={row}>
        <Caption value={(settings().defaultRealm === 'cn' ? t('China realm', '国服', '國服', '중국 서버') : t('Global realm', '国际服', '國際服', '글로벌 서버')) + ' · ' + languages[language()]} />
        <Command icon="ChartNoAxesCombined" label={t('Quotes', '行情', '行情', '시세')} primary={!filterSelected()} onPress={() => filterSelected.set(false)} />
        <Command icon="ListFilter" label={t('Live filter', '实时过滤器', '即時過濾器', '실시간 필터')} primary={filterSelected()} onPress={() => { filterMounted.set(true); filterSelected.set(true) }} />
      </View>
      <View style={!filterSelected() ? { flex: 1, minHeight: 0 } : { height: 0, overflow: 'hidden', pointerEvents: 'none' }}>
        <CurrencyPage t={t} realm={settings().defaultRealm} onLeague={currencyLeague.set} />
      </View>
      <If when={filterMounted()}>
        <View style={filterSelected() ? { flex: 1, minHeight: 0 } : { height: 0, overflow: 'hidden', pointerEvents: 'none' }}>
          <LiveFilterPage t={t} realm={settings().defaultRealm} language={language()}
            league={currencyLeague()?.realm === settings().defaultRealm ? currencyLeague()?.league : undefined}
            locked={!filterSelected() || assistantLocked() || modal()} refresh={filterRefresh} />
        </View>
      </If>
    </If>
    <If when={atCenter()}>
      <BuildCenter t={t} language={language()} locked={assistantLocked()} entries={library()} filtered={displayedBuilds()} activeId={current()?.session.buildId}
        sync={sync} search={buildSearch()} onSearch={buildSearch.set} version={buildTreeVersion()} versionLabel={versionLabel(buildTreeVersion())}
        filterLabel={versionFilterLabel()} canFilter={!!buildTreeVersion() || buildVersions().length > 0} chooseVersion={() => versionPickerOpen.set(true)}
        indexStatus={buildIndexStatus()} remove={pendingDelete.set} check={checkFromLibrary} open={open} pick={importFile}
        importBuild={link => link ? navigate('reference', true) : showImport(false)} market={() => navigate('market')} />
    </If>
    <If when={editing()}>
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: '#020202' }}>
          <If when={page() !== 'tree'}><EditorHeader /></If>
          <If when={page() === 'equipment'}>
            <EquipmentEditor focusSlot={agentSlotFocus()} object={object()!} revision={revision()} apply={apply} reject={reportError} t={t} locked={assistantLocked()}
              result={result()} calculating={calculating()} calculate={() => void calculate()}
              replacement={__SUPERPOE_NSH_MARKET__ ? { session: current()!.session, realm: buildRealm(), name: name(), onApply: applyTrial } : undefined}
              onPrice={__SUPERPOE_NSH_MARKET__ ? checkSlotPrice : undefined}
              onFindBetter={__SUPERPOE_NSH_MARKET__ ? findBetter : undefined}
              onFavorite={__SUPERPOE_NSH_MARKET__ ? favoriteEquipment : undefined} />
          </If>
          <If when={page() === 'skills'}>
            <SkillEditor session={current()!.session} language={language()} buildName={name()} object={object()!} revision={revision()} focusGroup={agentSkillFocus()} apply={apply} t={t} locked={busy() || !!pending()} />
          </If>
          <If when={page() === 'config'}>
            <ConfigEditor object={object()!} revision={revision()} apply={apply} reject={reportError} t={t} locked={busy() || !!pending()} options={configOptions()} restore={(xml) => commit((session) => session.restoreXml(xml))} />
          </If>
          <If when={statsOpen()}>
            <Dialog open role="dialog" accessibilityLabel={t('Character stats', '人物属性', '人物屬性', '캐릭터 능력치')} animation="none" closeOnEscape
              onOpenChange={({ open }) => statsOpen.set(open)} backdropStyle={{ backgroundColor: '#000000aa' }}
              style={{ flex: 1, padding: 18, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: '100%', maxWidth: 900, height: '85%', maxHeight: 560, borderRadius: 18, overflow: 'hidden', backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }}>
                <View style={{ ...row, justifyContent: 'flex-end', padding: 8 }}>
                  <If when={calcError()}><Caption value={calcError()} color="#e3ac8c" /></If>
                  <Command compact icon="X" label={t('Close stats', '关闭属性', '關閉屬性', '능력치 닫기')} onPress={() => statsOpen.set(false)} />
                </View>
                <StatsPage t={t} locked={assistantLocked()} result={result()} calculating={calculating()} calculate={() => void calculate()} />
              </View>
            </Dialog>
          </If>
          <If when={(page() === 'damage' || page() === 'investment') && !hasPassives()}>
            <View style={{ padding: 30, alignItems: 'center' }}>
              <Caption value={t('Allocate passives or import a build with an active passive tree to start analysis.',
                '请先分配天赋，或导入已分配天赋的构筑，再开始分析。', '請先配置天賦，或匯入已配置天賦的構築，再開始分析。',
                '패시브를 할당하거나 활성 패시브 트리가 있는 빌드를 가져오면 분석을 시작할 수 있습니다.')} />
            </View>
          </If>
          <If when={page() === 'damage' && hasPassives()}><DamageReport result={result()} session={current()!.session} revision={revision()}
            buildName={name()} locked={busy() || !!pending() || calculating()} language={language()} t={t} /></If>
          <If when={page() === 'investment' && hasPassives()}>
            <InvestmentPage session={current()!.session} revision={revision()} buildName={name()} locked={busy() || !!pending()} t={t} />
          </If>
          <If when={__SUPERPOE_NSH_TREE__ && page() === 'tree'}>
            <TreePage header={EditorHeader} realm={__SUPERPOE_NSH_MARKET__ ? buildRealm() : undefined} buildName={editorName()}
              result={result()} calculating={calculating()} calculate={() => void calculate()} locked={assistantLocked()}
              focusNode={agentNodeFocus()} session={current()!.session} revision={revision()} language={language()}
              hidden={modal() || busy() || !!pending() || !!pendingImport() || !!pendingDelete() || versionPickerOpen() || minimized()} apply={apply}
              restore={(xml) => commit((session) => session.restoreXml(xml))} reject={reportError} t={t} />
          </If>
          <If when={sourceOpen() && remoteBuild()}>
            <Dialog open role="dialog" accessibilityLabel={t('Source update preview', '来源更新预览', '來源更新預覽', '원본 업데이트 미리 보기')} animation="none"
              closeOnBackdropPress={false} closeOnEscape={!assistantLocked()} onOpenChange={({ open }) => { if (!open) closeSource() }}
              backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 18, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: '100%', maxWidth: 940, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }}>
                <View style={{ ...row, padding: 12, borderBottomWidth: 1, borderColor: '#403b30' }}>
                  <Text style={{ flex: 1, fontSize: 17, color: '#f1f1f1', numberOfLines: 1 }}>{editorName()}</Text>
                  <Command icon="X" compact label={t('Close source update', '关闭来源更新', '關閉來源更新', '원본 업데이트 닫기')} disabled={assistantLocked()} onPress={closeSource} />
                </View>
                <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
                  <If when={savedRevision() !== null && activeEntry()}>
                    <View style={row}>
                      <Action label={activeEntry()?.sync?.enabled ? t('Disable auto-update', '关闭自动更新', '關閉自動更新', '자동 업데이트 끄기')
                        : t('Auto-update every 5 min', '每 5 分钟自动更新', '每 5 分鐘自動更新', '5분마다 자동 업데이트')}
                        disabled={assistantLocked()} selected={!!activeEntry()?.sync?.enabled} onPress={() => sync.change(activeEntry()!, 'toggle')} />
                      <If when={activeEntry()?.sync?.lastCheckedAt}><Caption value={t('Checked: ', '上次检查：', '上次檢查：', '확인: ') + new Date(activeEntry()!.sync!.lastCheckedAt!).toLocaleString()} /></If>
                    </View>
                    <Caption value={t('Updates apply after closing this build. Restore the previous version from the library.', '关闭构筑后才会应用更新，可在构筑库还原上一次版本。', '關閉構築後才會套用更新，可在構築庫還原上一個版本。', '닫은 후 적용됩니다. 라이브러리에서 이전 버전을 복원할 수 있습니다.')} />
                  </If>
                  <BuildSourceUpdatePage session={remoteBuild()!.session} source={remoteBuild()!.source} sourceUrl={remoteBuild()!.sourceUrl}
                    previewRequest={sourcePreviewRequest()} onPreviewRequestUsed={() => sourcePreviewRequest.set(null)}
                    revision={revision()} locked={assistantLocked()} t={t} apply={(session, expectedRevision, xml) => {
                      if (session !== current()?.session || session.revision !== expectedRevision) return false
                      return commit(active => active.restoreXml(xml), true)
                    }} />
                </Scroll>
              </View>
            </Dialog>
          </If>
      </View>
    </If>
    <If when={__SUPERPOE_NSH_MARKET__ && clipboardFallback()}>
      <Action label={t('Load item from current clipboard', '从当前剪贴板载入装备', '從目前剪貼簿載入裝備', '현재 클립보드에서 장비 불러오기')}
        disabled={busy() || marketBusy() || !!pending()} onPress={loadCurrentClipboard} />
    </If>
    <If when={__SUPERPOE_NSH_MARKET__ && clipboardReplacementAvailable()}>
      <Action label={t(`Allow next ${priceHotkeyName()} to replace clipboard`, `允许下次 ${priceHotkeyName()} 覆盖剪贴板`, `允許下次 ${priceHotkeyName()} 覆蓋剪貼簿`, `다음 ${priceHotkeyName()}에 클립보드 교체 허용`)}
        disabled={busy() || marketBusy() || !!pending()} onPress={allowNextClipboardReplacement} />
    </If>
    <If when={__SUPERPOE_NSH_WINDOWS__ && priceHotkey?.status() === 'hotkey-in-use'}>
      <Caption value={t(`${priceHotkeyName()} is already in use.`, `${priceHotkeyName()} 已被占用。`, `${priceHotkeyName()} 已被占用。`, `${priceHotkeyName()}가 이미 사용 중입니다.`)} />
    </If>
    <If when={saveToast()}><View style={{ position: 'absolute', right: 18, top: 60, padding: 12, backgroundColor: '#19281e', borderWidth: 1, borderColor: '#688352', pointerEvents: 'none' }}>
      <Caption value={saveToast()} color="#c9dfb5" />
    </View></If>
    <If when={message()}><View style={{ paddingHorizontal: 14, paddingVertical: 6 }}><Caption value={message()} color="#f1f1f1" /></View></If>
    </View>
    </View>
    <AgentPanel sideBySide={sideBySide()} settings={() => { settingsTab.set('agent'); settingsOpen.set(true) }} open={agentOpen()} session={current()?.session ?? null} revision={revision()} buildName={name()} t={t} conversation={conversation}
      tradeRealm={buildRealm()} openPriceCheck={openAgentPriceCheck} openFindBetter={openAgentFindBetter}
      canPreviewUpdate={!!remoteBuild()} openUpdatePreview={() => openAgentUpdatePreview()}
      questionsOpen={agentQuestionsOpen()} toggleQuestions={() => agentQuestionsOpen.set(!agentQuestionsOpen())}
      locked={assistantLocked()} close={() => agentOpen.set(false)}
      openEquipment={() => { workspace.set('build'); page.set('equipment'); agentOpen.set(false) }}
      openSkills={(groupId) => {
        agentSkillFocus.set(groupId ? { id: groupId } : undefined)
        workspace.set('build'); page.set('skills'); agentOpen.set(false)
      }} />
    </View>
  </InterfaceViewport>
}

mount(App)
