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
import { createUiTranslator, LANGUAGE_NAMES } from '@/i18n/uiLocale'
import { desktopMessages } from '@/i18n/desktop'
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
import { createTimerWindow, type TimerMode } from './TimerWindow'
import { ConfigEditor, importedConfig } from './ConfigEditor'
import { EquipmentEditor, type FavoriteSlotSelection } from './editors'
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
type PriceClipboardEvent = { state: string; text?: string; localized?: boolean; clipboard?: 'restored' | 'owner-unknown' | 'kept'; accelerator?: string }

function App() {
  const win = currentWindow()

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
  const language = computed(() => settings().language)
  const t = createUiTranslator(desktopMessages, language)
  const filterRefresh = createLiveFilterRefresh(t)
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
      updateNotice.set(t('app.couldNotReadTheAutomaticUpdateInterval'))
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

  const indicatorRealm = () => atCenter() ? settings().defaultRealm : null
  const gameLaunch = __SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ ? createGameLaunch(t, indicatorRealm) : null
  const buildVersions = computed(() => [...new Set(library().map(entry => entry.search?.version).filter((version): version is string => !!version))]
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })))
  const allVersionsLabel = () => t('app.allVersions')
  const versionFilterLabel = () => t('app.filterBuildsByTreeVersion')
  const versionLabel = (version: string) => version ? version.replace('_', '.') : allVersionsLabel()
  const displayedBuilds = computed(() => {
    const query = buildSearch().trim().toLowerCase()
    const version = buildTreeVersion()
    return library().filter(entry => {
      if (version && entry.search?.version !== version) return false
      if (!query) return true
      const realmLabel = entry.realm === 'cn'
        ? t('common.tencentCn')
        : t('common.global')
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
  function ReferenceWindow() {
    const overlay = currentWindow()
    effect(() => overlay.set({ title: t('common.referenceCenter') }))
    return <View style={{ flex: 1, backgroundColor: '#0c0c0c', opacity: (openOverlays?.referenceOpacity() ?? 100) / 100 }}>
      <View desktop={{ windowDrag: true }} style={{ ...row, padding: 8 }}>
        <Icon name="BookOpen" />
        <Caption value={t('common.referenceCenter')} />
        <View style={{ flexGrow: 1 }} />
        <If when={openOverlays}>
          <OverlayOpacity t={t} value={openOverlays!.referenceOpacity()} save={openOverlays!.saveReferenceOpacity} />
        </If>
        <Command compact icon="X" label={t('app.closeReferenceOverlay')}
          onPress={() => overlay.close()} />
      </View>
      <ReferencePage t={t} locked={assistantLocked()} importLink={() => {
        overlay.close()
        showMain()
        showImport(true)
      }} />
    </View>
  }
  function showReference() {
    const existing = Window.get(referenceId)
    if (existing) { existing.show(); existing.focus(); return }
    Window.open(ReferenceWindow, {
      id: referenceId, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true, transparent: true, taskbar: false,
      title: t('common.referenceCenter'),
      defaultSize: { width: 1160, height: 760 }, minSize: { width: 720, height: 520 }, restoreBounds: true,
    })
  }
  const timerWindow = createTimerWindow(t, timerMode, showTimer)
  const openOverlays = __SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ ? createOverlays(
    t, showTimer, timerMode, showMarketplace, showReference, showMain, { session: () => current()?.session, revision, language },
    {
      priceKey: priceHotkeyName, priceEnabled: () => priceHotkey?.status() === 'available',
      priceSettings: () => { showMain(); settingsTab.set('general'); settingsOpen.set(true) },
      timerSettings: () => timerWindow.open('settings'),
      referenceCenter: () => { showMain(); navigate('reference') },
      showMacros: () => { showMain(); navigate('macros') },
    },
  ) : undefined
  const OverlaysPage = openOverlays?.page
  function showTimer(mode: TimerMode, hide = false) {
    void fileAction(async () => {
      timerWindow.commitPress()
      if ((mode === 'campaign') !== (timerMode() === 'campaign')) {
        await host.call('campaignTimer.setTracking', mode === 'campaign')
        if (mode === 'campaign') previousTimerMode = timerMode()
      }
      timerMode.set(mode)
      if (hide) Window.get('system-clock')?.close()
      else timerWindow.open('dial')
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
          ? t('app.chineseItemLoadedReviewAffixesOrSearchByBase')
          : t('app.itemLoadedFromTheClipboard'))
      } else {
        message.set(item.state === 'clipboard-changed'
          ? t('app.theClipboardChangedTryAgain')
          : item.state === 'clipboard-busy'
          ? t('app.clipboardBusy')
          : t('app.theClipboardDoesNotContainSupportedItemText'))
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
      message.set(t('app.clipboardReady', { key }))
    })
  }

  function reportClipboardFailure(state: string, key = priceHotkeyName()) {
    clipboardFallback.set(['clipboard-owner-unknown', 'clipboard-changed', 'clipboard-unsaved', 'hotkey-permission', 'permission-mismatch', 'copy-timeout', 'copy-not-sent'].includes(state)
      || (!__SUPERPOE_NSH_WINDOWS__ && state === 'hotkey-unavailable'))
    const text: Record<string, string> = {
      'clipboard-unsaved': __SUPERPOE_NSH_WINDOWS__
        ? t('app.clipboardBackupFailed', { key })
        : t('app.macosClipboardRestoreUnavailable', { key }),
      'clipboard-busy': t('app.clipboardBusyRetryShortcut', { key }),
      'clipboard-unstable-before-copy': t('app.theClipboardKeptChangingBeforeTheCopyNoInput'),
      'clipboard-owner-unknown': t('app.windowsDidNotIdentifyTheClipboardWriterAfter'),
      'clipboard-changed': __SUPERPOE_NSH_WINDOWS__
        ? t('app.afterCtrlPlusCTheClipboardWriterWasNotThe')
        : t('app.theForegroundGameOrClipboardChangedThe'),
      'clipboard-restore-failed': t('app.windowsCouldNotFullyRestoreTheClipboard'),
      'permission-mismatch': t('app.poe2IsRunningAsAdministratorRunTheGameAnd'),
      'copy-timeout': t('app.itemNotCopied', { key }),
      'copy-not-sent': t('app.couldNotSendTheCopyKeyToTheForegroundPoE2Window'),
      'no-equipment-text': t('app.noSupportedEquipmentTextWasCopied'),
      'hotkey-unavailable': t('app.theGamePriceCheckHotkeyIsUnavailable'),
      'hotkey-permission': t('app.macosInputPermissions', { key }),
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
          message.set(t('app.finishBeforeCopy', { key }))
          return
        }
        if (!__SUPERPOE_NSH_WINDOWS__) showMarketplace()
        openClipboardDraft(event.text, true)
        message.set(event.clipboard === 'kept'
          ? t('app.itemLoadedTheClipboardNowContainsTheCopied')
          : event.clipboard === 'owner-unknown'
          ? t('app.itemLoadedWindowsDidNotIdentifyTheClipboard')
          : event.localized
          ? t('app.chineseItemTextWasLoadedAndTheClipboard')
          : t('app.gameItemCopiedPreviousClipboardRestored'))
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
      timerWindow.open('dial')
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
      updateNotice.set(t('app.enterAWholeNumberFrom0To1440Minutes'))
      return
    }
    void fileAction(async () => {
      const saved = await host.call<number>('previewUpdate.saveInterval', { intervalMinutes: minutes })
      updateInterval.set(saved)
      updateNotice.set('')
    })
  }

  function updateIntervalLabel() {
    const minutes = updateInterval()
    return minutes ? t('settings.updateInterval', { minutes }) : t('app.automaticUpdateChecksAreOff')
  }

  function updateChannelName(channel: UpdateChannel) {
    return channel === 'release' ? t('app.release') : t('app.development')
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
      if (manual && !version) updateNotice.set(t('app.nshPreviewIsUpToDate'))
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
    if (updateAction() === 'check') return t('app.checkingProgress')
    if (updateAction()) return t('app.updatingProgress')
    if (offeredUpdate()) return t('app.updateAvailable') + ' ' + offeredUpdate()
    if (updateResult() === 'latest') return t('app.latestVersion')
    if (updateResult() === 'failed') return t('app.checkFailedTryAgain')
    return updateStatus()?.enabled ? t('common.checkForUpdates') : t('app.updates')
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
          ? t('app.administratorRestartCancelled')
          : t('app.alreadyRunningAsAdministrator'))
      } catch { message.set(t('app.couldNotRestartAsAdministrator')) }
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
        const draft = importDraft(preview, current(), choice === 'replace', t('app.copySuffix'))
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
      const build = fromPobCode(code(), t('app.importedBuild'), importRealm())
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
        converted = { code: result.code, name: t('app.importedWeGameBuild'), sourceUrl: result.shareUrl }
      } else {
        const result = await host.call('build.importPoeNinja', { url }, options) as PoeNinjaImportResponse
        converted = { code: result.code, name: result.suggestedName, sourceUrl: result.sourceUrl }
      }
      let build: OpenBuild
      try {
        build = fromRemotePob(converted.code, converted.name, source, converted.sourceUrl)
        if (autoImport()) build.autoUpdate = await initialSync(converted.code)
      } catch {
        throw new Error(t('app.invalidPobBuild', { provider }))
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
    saveToast.set(t('app.buildSaved'))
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
        message.set(t('app.buildRemovedFromThePreviewLibrary'))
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
        message.set(t('app.exportedSpoeCopy'))
      }
    })
  }

  function saveBuildBackup() {
    void fileAction(async () => {
      const snapshot = await host.call('backup.snapshot') as BuildBackupSnapshot
      const content = await exportBuildBackup(snapshot)
      if (await host.call('backup.export', { content, name: buildBackupFileName() }, { timeout: 0 })) {
        message.set(t('app.backupSaved'))
      }
    })
  }

  function backupRejected() {
    message.set(t('app.backupRejectedExistingDataWasNotChanged'))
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
      const builds = t('app.restore.builds', { added, kept })
      const equipment = addedEquipment + keptEquipment === 0 ? '' : ' ' + t('app.restore.equipment', { addedEquipment, keptEquipment })
      const targets = addedLiveTargets + keptLiveTargets === 0 ? '' : ' ' + t('app.restore.liveTargets', { addedLiveTargets, keptLiveTargets })
      const skippedTargets = skippedLiveTargets === 0 ? '' : ' ' + t('app.restore.unsupportedTargets', { skippedLiveTargets })
      const marketFolders = addedMarketFolders + keptMarketFolders === 0 ? '' : ' ' + t('app.restore.marketFolders', { addedMarketFolders, keptMarketFolders })
      const marketSearches = addedMarketSearches + keptMarketSearches + skippedMarketSearches === 0 ? '' : ' ' + t('app.restore.marketSearches', { addedMarketSearches, keptMarketSearches, skippedMarketSearches })
      const searchFolders = addedMarketSearchFolders + skippedMarketSearchFolders === 0 ? '' : ' ' + t('app.restore.searchFolders', { addedMarketSearchFolders, skippedMarketSearchFolders })
      const skippedMonitoring = skippedElectronMonitoring ? ' ' + t('app.electronLiveTargetsWereNotImported') : ''
      const skipped = skippedElectronEquipment ? ' ' + t('app.electronEquipmentWasNotImported') : ''
      const buildEquipment = addedBuildEquipment + keptBuildEquipment === 0 ? '' : ' ' + t('app.restore.buildEquipment', { addedBuildEquipment, keptBuildEquipment })
      const buildFolders = addedBuildFolders + keptBuildFolders + skippedBuildFolders === 0 ? '' : ' ' + t('app.restore.buildFolders', { addedBuildFolders, keptBuildFolders, skippedBuildFolders })
      const resetBuildMemberships = resetBuildFolderMemberships === 0 ? '' : ' ' + t('app.restore.orphanBuildEquipment', { resetBuildFolderMemberships })
      const custom = addedCustomEquipment + keptCustomEquipment === 0 ? '' : ' ' + t('app.restore.customEquipment', { addedCustomEquipment, keptCustomEquipment })
      const folders = addedCustomFolders + keptCustomFolders + skippedCustomFolders === 0 ? '' : ' ' + t('app.restore.customFolders', { addedCustomFolders, keptCustomFolders, skippedCustomFolders })
      const resetMemberships = resetCustomFolderMemberships === 0 ? '' : ' ' + t('app.restore.orphanCustomEquipment', { resetCustomFolderMemberships })
      const skippedEntries = skippedEquipment === 0 ? '' : ' ' + t('app.restore.skippedEquipment', { skippedEquipment })
      const omittedMetadata = omittedEquipmentMetadata ? ' ' + t('app.someEquipmentOrganizationOrSourceDetailsWere') : ''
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
    message.set(t('app.slotReplacedSaveTheBuildToKeepTheChange'))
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
        ? t('app.slotEquipmentSavedToTheBuildLibrary')
        : result.status === 'source-added'
          ? t('app.slotSourceAddedToTheExistingEquipmentEntry')
          : t('app.thisSlotEquipmentIsAlreadyFavorited')
      message.set(text + (result.archived ? ' ' + t('app.theEntryIsArchived') : ''))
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
  const saveLabel = () => t('app.saveBuild')
  const unsavedLabel = () => t('app.thisBuildHasUnsavedChanges')
  const deleteLabel = () => t('app.deleteBuild')
  const passiveCount = signal<number | undefined>(undefined)
  const uiScaleLabel = () => t('app.interfaceScale')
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
          <Text style={{ color: '#e3ac8c', fontSize: 13, numberOfLines: 2 }}>{t('app.calculationUnavailableLabel') + calcError()}</Text>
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
  const moreFileLabel = () => t('app.moreBuildFileActions')
  function AssistantButton() {
    return <Command compact icon="Bot" label={t('common.poe2Assistant')} primary={agentOpen()} onPress={() => agentOpen.set(!agentOpen())} />
  }
  const editorName = () => name().trim() || t('app.untitledBuild')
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
          <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{t('app.buildCenter') + '  ·  ' + library().length}</Text>
          <If when={viewportWidth() >= 1320}><Text style={{ color: '#929292', fontSize: 12 }}>{t('app.manageLocalBuildsSearchAndFilterOrOpenTheEditor')}</Text></If>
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
        <Command icon="Globe2" label={buildRealm() === 'cn' ? t('common.cn') : t('common.global')}
          accessibilityLabel={buildRealm() === 'cn' ? t('app.buildRealmChina')
            : t('app.buildRealmGlobal')}
          disabled={assistantLocked()} onPress={switchBuildRealm} />
        <Text style={{ color: dirty() ? '#e8b75d' : '#89ac86', fontSize: 11 }}>{!dirty()
          ? t('common.saved') : current()?.savedVersion
            ? t('app.modified') : t('app.unsavedDraft')}</Text>
        <Command icon="Save" primary={dirty()} compact={viewportWidth() < 1180} label={saveLabel()} onPress={() => void save()}
          disabled={assistantLocked() || !dirty() || !name().trim()} />
        <Command icon="FileOutput" label={t('toolbar.export')} disabled={assistantLocked()} onPress={() => {
          try { message.set(''); exportPlanner.set(false); exportCode.set(object()!.toCode()) } catch (error) { reportError(error) }
        }} />
        <Command label="⋮" accessibilityLabel={moreFileLabel()} onPress={() => fileMenuOpen.set(true)} disabled={assistantLocked()} />
      </If>
      <If when={!editing() && !atCenter() && !macroEditor()}>
        <Command icon="ArrowLeft" disabled={assistantLocked()} onPress={goBack}
          label={previousWorkspace() === 'build' ? t('app.backToEditor')
            : previousWorkspace() === 'center' ? t('common.backToBuildCenter')
              : t('common.backToPreviousPage')} />
      </If>
      <If when={workspace() === 'macros'}>
        <If when={!!macroEditor()}><Command compact icon="ArrowLeft" label={t('app.backToKeySprites')} onPress={() => macroEditor()?.back()} /></If>
        <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{macroEditor()
          ? t('common.editKeySprite')
          : t('common.keySprites')}</Text>
      </If>
      <If when={workspace() === 'overlays'}>
        <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{t('app.gameOverlays')}</Text>
        <Command icon="SlidersHorizontal" label={t('app.advancedSettings')} onPress={() => openOverlays?.()} />
      </If>
      <If when={current() && !editing()}>
        <Button accessibilityLabel={editorName()} onPress={() => navigate('build')} disabled={assistantLocked()}
          style={{ maxWidth: '36%', paddingHorizontal: 8, paddingVertical: 6 }} focusVisibleStyle={focusRing}>
          <Text style={{ color: '#f1f1f1', fontSize: 14, numberOfLines: 1 }}>{(dirty() ? '● ' : '') + editorName()}</Text>
        </Button>
      </If>
      <If when={current()}>
        <Command compact icon="X" label={t('app.closeBuild')}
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
        label={openOverlays.enabled() ? t('app.turnOffGameOverlays')
          : t('app.turnOnGameOverlays')}
        disabled={openOverlays.busy() || assistantLocked() || modal() || !!updateAction() || savingUiScale()}
        onPress={() => void openOverlays.toggle(message.set)} />}
      <Command compact icon="Timer" primary={!!Window.get('system-clock')} disabled={busy() || !!pending()}
        label={Window.get('system-clock') ? t('app.hideTimer') : t('app.showTimer')}
        onPress={() => Window.get('system-clock') ? Window.get('system-clock')?.close() : showTimer(timerMode())} />
      <If when={atCenter() || editing()}>
        <Link href={KOOK_INVITATION} openWith="system" accessibilityLabel="KOOK" style={{ padding: 6 }}><Icon name="Headphones" /></Link>
      </If>
      <If when={editing()}><AssistantButton /></If>
      <Command compact icon="Settings" label={t('app.appSettings')} primary={settingsOpen()}
        disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => { if (updateAction() !== 'test') { settingsTab.set('general'); settingsOpen.set(true) } }} />
      <If when={atCenter() || editing()}>
        <Command compact icon="Info" label={t('app.help')} disabled={assistantLocked()} onPress={() => navigate('about')} />
      </If>
      <If when={atCenter()}>
        <Command icon="BookOpen" label={t('app.importFromNinja')}
          accessibilityLabel={t('common.importFromLink')} disabled={assistantLocked()} onPress={() => navigate('reference', true)} />
        <Command icon="FileInput" label={t('common.importBuild')} disabled={assistantLocked()} onPress={() => showImport(false)} />
        <If when={__SUPERPOE_NSH_TREE__}><Command icon="Plus" primary label={t('common.newBuild')}
          disabled={assistantLocked()} onPress={() => newBuildOpen.set(true)} /></If>
      </If>
    </View>
    <If when={workspaceTabs()}><Navigation tabs t={t} active={workspace()} compact={false} hasBuild={!!current()}
      locked={assistantLocked()} go={navigate} overlays={!!openOverlays} /></If>
    <If when={settingsOpen()}>
      <Dialog open role="dialog" accessibilityLabel={t('app.globalSettings')} animation="none"
        closeOnBackdropPress={false} closeOnEscape={!settingsLocked()} onOpenChange={({ open }) => { if (!open) closeSettings() }}
        backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 620, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
          <SettingsTabs t={t} current={settingsTab()} select={settingsTab.set} disabled={settingsLocked()} close={closeSettings} />
          <Scroll style={{ flexShrink: 1 }}>
            <If when={settingsTab() === 'general'}>
              <If when={priceHotkey}>
                <SettingsSection icon="Search" title={t('common.priceChecker')}>
                  <PriceHotkeySettingsRow t={t} hotkey={priceHotkey!} locked={assistantLocked()} />
                </SettingsSection>
              </If>
              <SettingsSection icon="Globe2" title={t('app.interfaceLanguage')}>
                {Object.entries(LANGUAGE_NAMES).map(([id, label]) => <Action label={label} selected={language() === id}
                  disabled={assistantLocked()} onPress={() => changeSettings({ language: id as Language })} />)}
              </SettingsSection>
              <SettingsSection icon="SlidersHorizontal" title={t('app.display')}>
                <Caption value={`${uiScaleLabel()}: ${interfaceScalePercent() ?? DEFAULT_UI_SCALE_PERCENT}%`} />
                <Slider accessibilityLabel={uiScaleLabel()} value={interfaceScalePercent() ?? DEFAULT_UI_SCALE_PERCENT}
                  min={MIN_UI_SCALE_PERCENT} max={MAX_UI_SCALE_PERCENT} step={UI_SCALE_STEP_PERCENT}
                  disabled={uiScaleLocked()} onChangeEnd={({ value }) => changeUiScale(value)}
                  style={{ width: 234 }} trackStyle={{ height: 26, justifyContent: 'center' }}
                  indicatorStyle={{ height: 6, backgroundColor: '#333333', borderRadius: 3 }}
                  rangeStyle={{ backgroundColor: '#bababa', borderRadius: 3 }}
                  thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#f1f1f1' }} />
              </SettingsSection>
              <SettingsSection icon="LayoutDashboard" title={t('app.buildDefaults')}>
                <Caption value={settings().defaultRealm === 'cn'
                  ? t('app.defaultRealmChina')
                  : t('app.defaultRealmGlobal')} />
                <Action label={t('app.defaultChina')} selected={settings().defaultRealm === 'cn'}
                  disabled={assistantLocked()} onPress={() => changeSettings({ defaultRealm: 'cn' })} />
                <Action label={t('app.defaultGlobal')} selected={settings().defaultRealm === 'global'}
                  disabled={assistantLocked()} onPress={() => changeSettings({ defaultRealm: 'global' })} />
                <Action label={settings().confirmUnsavedExit
                  ? t('app.exitConfirmationOn')
                  : t('app.exitConfirmationOff')}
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
              <SettingsSection icon="Sparkles" title={t('app.quickQuestionShortcut')}>
                <AgentShortcutSettingsRow t={t} shortcut={shortcut} />
              </SettingsSection>
              <SettingsSection icon="Bot" title={t('app.modelConnection')}>
                <AgentModelConnection close={closeSettings} settings={conversation.modelSettings} disabled={conversation.busy()} t={t} />
              </SettingsSection>
            </If>
            <If when={settingsTab() === 'maintenance'}>
              <SettingsSection icon="Archive" title={t('app.dataBackup')}>
                <Action label={t('app.exportBackupProgress')}
                  onPress={saveBuildBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
                <Action label={t('app.restoreBackupProgress')}
                  onPress={chooseBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
              </SettingsSection>
              <SettingsSection icon="Info" title={t('app.privacy')}>
                <Caption value={t('app.nshPreviewDoesNotSendAnonymousUsage')} />
              </SettingsSection>
              <SettingsSection icon="NotebookText" title={t('app.logsDiagnostics')}>
                <Action label={t('app.exportDiagnosticLog')}
                  disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => void fileAction(async () => {
                    if (await host.call('diagnostics.export', null, { timeout: 0 })) {
                      message.set(t('app.diagnosticLogExported'))
                    }
                   })} />
                <If when={__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__}>
                  <Action label={t('app.openLogFolder')} disabled={assistantLocked()} onPress={() => void fileAction(async () => {
                    try {
                      const folder = await host.call<string>('desktop.openLogs')
                      message.set(t('app.diagnosticLogLabel') + folder + '\\latest.json')
                    } catch { message.set(t('app.cannotOpenLogFolder')) }
                  })} />
                  <Action label={t('app.desktopAbout')} disabled={assistantLocked() || !!updateAction() || savingUiScale()} onPress={() => desktopOpen.set('settings')} />
                </If>
              </SettingsSection>
              <SettingsSection icon="RefreshCw" title={t('app.autoUpdate')}>
                <If when={updateStatus()}>
                  <View style={row}>
                    <Caption value={t('app.nshPreview') + ' ' + updateStatus()?.version} />
                    <If when={updateStatus()?.channels?.length}>
                      <Caption value={updateStatus()?.channel
                        ? t('app.updateChannelLabel') + updateChannelName(updateStatus()!.channel!)
                        : t('app.selectAnUpdateChannel')} />
                      {updateStatus()?.channels?.map(channel => <Action
                        label={channel === 'release' ? t('app.releaseChannel') : t('app.developmentChannel')}
                        selected={updateStatus()?.channel === channel} disabled={!!updateAction() || busy() || marketBusy() || !!pending() || !!pendingBackup()}
                        onPress={() => void changeUpdateChannel(channel)} />)}
                      <If when={!updateStatus()?.enabled && updateStatus()?.channel}>
                        <Caption value={t('app.theSelectedChannelIsNotConfiguredInThisPackage')} />
                      </If>
                    </If>
                    <If when={updateNotice()}><Caption value={updateNotice()} /></If>
                    <If when={updateStatus()?.enabled}>
                      <If when={updateInterval() !== null}>
                        <EditField label={t('app.updateIntervalMinutes0Off')}
                          value={String(updateInterval())} applyLabel={t('app.applyUpdateInterval')}
                          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} apply={changeUpdateInterval} />
                        <Caption value={updateIntervalLabel()} />
                      </If>
                      <Action label={t('app.checkPreviewUpdates')}
                        disabled={!!updateAction() || busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => void checkPreviewUpdate(true)} />
                      <If when={__SUPERPOE_NSH_WINDOWS__ && updateStatus()?.channel && updateStatus()?.channels?.length}>
                        <UpdateDownloadTest t={t} channel={updateStatus()!.channel!} channels={updateStatus()!.channels!}
                          disabled={assistantLocked() || !!updateAction()} setBusy={active => updateAction.set(active ? 'test' : null)} />
                      </If>
                      <If when={offeredUpdate()}>
                        <Caption value={t('app.updateAvailableLabel') + ' ' + offeredUpdate()} />
                        <Action label={t('app.installUpdateAndClose')}
                          disabled={!!updateAction() || busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={installPreviewUpdate} />
                      </If>
                    </If>
                  </View>
                </If>
              </SettingsSection>
            </If>
          </Scroll>
          <View style={{ ...row, justifyContent: 'flex-end', padding: 10 }}>
            <Command primary label={t('common.done')} disabled={settingsLocked()} onPress={closeSettings} />
          </View>
          <If when={pendingBackup()}>
            <View style={{ ...row, padding: 8, backgroundColor: '#302114' }}>
              <Caption value={t('app.mergeBuildsEquipmentReferenceSitesAndPaused')} />
              <Action label={t('app.confirmBackupRestore')} disabled={busy() || marketBusy()} onPress={restoreBackup} />
              <Action label={t('app.cancelBackupRestore')} onPress={() => pendingBackup.set(null)} />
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
            <Command compact icon="X" label={t('app.closeMenu')} onPress={() => fileMenuOpen.set(false)} />
          </View>
          <Command icon="FileInput" label={t('common.importBuild')} disabled={assistantLocked()} onPress={() => { fileMenuOpen.set(false); showImport(false) }} />
          <Command icon="FolderOpen" label={t('common.openSpoeProgress')} disabled={assistantLocked()} onPress={() => { fileMenuOpen.set(false); importFile() }} />
          <Command icon="FileOutput" label={t('app.saveBuildCopySpoeProgress')}
            onPress={() => { fileMenuOpen.set(false); exportFile() }} disabled={assistantLocked() || !name().trim()} />
          <Command icon="Copy" label={t('app.copyPoBCode')} disabled={assistantLocked()}
            onPress={() => { fileMenuOpen.set(false); void fileAction(async () => {
              if (await Clipboard.writeText(object()!.toCode()) === 'failed') throw new Error('Clipboard write failed')
              message.set(t('app.copiedPoBCode'))
            }) }} />
          <If when={savedRevision() !== null}>
            <Command icon="Trash2" label={t('common.deleteBuildProgress')} disabled={assistantLocked()}
              onPress={() => { fileMenuOpen.set(false); if (!assistantLocked()) pendingDelete.set({ id: current()!.session.buildId!, name: name(), fileRevision: current()!.fileRevision }) }} />
          </If>
        </Scroll>
      </Dialog>
    </If>
    <Dialog open={leaveOpen()} role="alertdialog" animation="none" closeOnEscape onOpenChange={({ open }) => leaveOpen.set(open)}
      backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ maxWidth: 480, padding: 20, gap: 14, backgroundColor: '#101010', borderWidth: 1, borderColor: '#86523a' }}>
        <Caption value={t('app.leaveTheEditorUnsavedChangesStayInThisOpenBuild')} />
        <View style={row}>
          <Action label={t('app.keepEditing')} onPress={() => leaveOpen.set(false)} />
          <Action label={t('app.leaveEditor')} onPress={() => { leaveOpen.set(false); navigate('center') }} />
        </View>
      </View>
    </Dialog>
    <If when={!!exportCode() && editing()}>
      <Dialog open role="dialog" accessibilityLabel={t('app.exportBuild')} animation="none" closeOnEscape={!busy()}
        closeOnBackdropPress={!busy()} onOpenChange={({ open }) => { if (!open && !busy()) exportCode.set('') }}
        backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 700, maxHeight: '100%', padding: 16, gap: 12, borderRadius: 18, overflow: 'hidden', backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }}>
          <View style={row}>
            <Text style={{ flex: 1, color: '#f1f1f1', fontSize: 16 }}>{t('app.exportBuild')}</Text>
            <If when={passiveCount() !== undefined}><Caption value={String(passiveCount()) + t('app.nodesSuffix')} /></If>
            <Command compact icon="X" label={t('app.closeExport')} disabled={busy()} onPress={() => exportCode.set('')} />
          </View>
          <View style={row}>
            <Command label={t('build.pobCode')} primary={!exportPlanner()} disabled={busy()} onPress={() => exportPlanner.set(false)} />
            <If when={__SUPERPOE_NSH_TREE__}>
              <Command label={t('common.gamePlanner')} primary={exportPlanner()} disabled={busy()} onPress={() => exportPlanner.set(true)} />
            </If>
          </View>
          <If when={!exportPlanner()}>
            <Scroll style={{ height: 168, backgroundColor: '#070707' }} contentStyle={{ padding: 8 }}><Text style={{ color: '#d2d2d2', fontSize: 12 }}>{exportCode()}</Text></Scroll>
            <View style={row}>
              <Action label={t('app.copyCode')} disabled={busy()} onPress={() => void fileAction(async () => {
                if (await Clipboard.writeText(exportCode()) === 'failed') throw new Error('Clipboard write failed')
                exportCode.set('')
              })} />
              <Action label={t('app.saveTextProgress')} disabled={busy()} onPress={() => void fileAction(async () => {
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
        <Action label={t('app.discardChanges')} disabled={busy()}
          onPress={() => { const next = pending(); pending.set(null); next?.run() }} />
        <Action label={t('common.cancel')} disabled={busy()} onPress={() => pending.set(null)}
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
      <Dialog open role="dialog" accessibilityLabel={t('common.importBuild')} animation="none"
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
        <Caption value={t('app.removeThisBuildFromThePreviewLibrary')} />
        <Caption value={pendingDelete()?.name ?? ''} />
        <Caption value={t('app.thisActionCannotBeUndone')} />
        <If when={deletingCurrent() && dirty()}>
          <Caption value={t('app.unsavedChangesToThisBuildWillBeDiscarded')} />
        </If>
        <View style={row}>
          <Action label={t('common.cancelDeletion')} disabled={busy()}
            onPress={() => pendingDelete.set(null)} buttonRef={(button) => { cancelDeleteButton = button }} />
          <Action label={t('app.confirmDeleteBuild')}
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
            <Text style={{ fontSize: 15, color: '#d2d2d2', paddingHorizontal: 12, paddingVertical: 10 }}>{t('common.equipmentLibrary')}</Text>
          </If>
          {([
            ['all', 'Archive', t('app.allEquipment')],
            ['build', 'Swords', t('app.fromBuilds')],
            ['market', 'Store', t('app.marketFavorites')],
            ['custom', 'FolderOpen', t('app.customItems')],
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
          <View role="adjustable" focusable captureKeys={['left', 'right']} accessibilityLabel={t('app.librarySidebarWidth')}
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
        <Caption value={(settings().defaultRealm === 'cn' ? t('common.chinaRealm') : t('common.globalRealm')) + ' · ' + LANGUAGE_NAMES[language()]} />
        <Command icon="ChartNoAxesCombined" label={t('common.quotes')} primary={!filterSelected()} onPress={() => filterSelected.set(false)} />
        <Command icon="ListFilter" label={t('app.liveFilter')} primary={filterSelected()} onPress={() => { filterMounted.set(true); filterSelected.set(true) }} />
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
            <Dialog open role="dialog" accessibilityLabel={t('common.characterStats')} animation="none" closeOnEscape
              onOpenChange={({ open }) => statsOpen.set(open)} backdropStyle={{ backgroundColor: '#000000aa' }}
              style={{ flex: 1, padding: 18, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: '100%', maxWidth: 900, height: '85%', maxHeight: 560, borderRadius: 18, overflow: 'hidden', backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }}>
                <View style={{ ...row, justifyContent: 'flex-end', padding: 8 }}>
                  <If when={calcError()}><Caption value={calcError()} color="#e3ac8c" /></If>
                  <Command compact icon="X" label={t('common.closeStats')} onPress={() => statsOpen.set(false)} />
                </View>
                <StatsPage t={t} locked={assistantLocked()} result={result()} calculating={calculating()} calculate={() => void calculate()} />
              </View>
            </Dialog>
          </If>
          <If when={(page() === 'damage' || page() === 'investment') && !hasPassives()}>
            <View style={{ padding: 30, alignItems: 'center' }}>
              <Caption value={t('app.allocatePassivesOrImportABuildWithAnActive')} />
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
            <Dialog open role="dialog" accessibilityLabel={t('app.sourceUpdatePreview')} animation="none"
              closeOnBackdropPress={false} closeOnEscape={!assistantLocked()} onOpenChange={({ open }) => { if (!open) closeSource() }}
              backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 18, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: '100%', maxWidth: 940, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }}>
                <View style={{ ...row, padding: 12, borderBottomWidth: 1, borderColor: '#403b30' }}>
                  <Text style={{ flex: 1, fontSize: 17, color: '#f1f1f1', numberOfLines: 1 }}>{editorName()}</Text>
                  <Command icon="X" compact label={t('app.closeSourceUpdate')} disabled={assistantLocked()} onPress={closeSource} />
                </View>
                <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
                  <If when={savedRevision() !== null && activeEntry()}>
                    <View style={row}>
                      <Action label={activeEntry()?.sync?.enabled ? t('common.disableAutoUpdate')
                        : t('common.autoUpdateEvery5Min')}
                        disabled={assistantLocked()} selected={!!activeEntry()?.sync?.enabled} onPress={() => sync.change(activeEntry()!, 'toggle')} />
                      <If when={activeEntry()?.sync?.lastCheckedAt}><Caption value={t('app.checkedLabel') + new Date(activeEntry()!.sync!.lastCheckedAt!).toLocaleString()} /></If>
                    </View>
                    <Caption value={t('app.updatesApplyAfterClosingThisBuildRestoreThe')} />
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
      <Action label={t('app.loadItemFromCurrentClipboard')}
        disabled={busy() || marketBusy() || !!pending()} onPress={loadCurrentClipboard} />
    </If>
    <If when={__SUPERPOE_NSH_MARKET__ && clipboardReplacementAvailable()}>
      <Action label={t('app.allowClipboardReplacement', { shortcut: priceHotkeyName() })}
        disabled={busy() || marketBusy() || !!pending()} onPress={allowNextClipboardReplacement} />
    </If>
    <If when={__SUPERPOE_NSH_WINDOWS__ && priceHotkey?.status() === 'hotkey-in-use'}>
      <Caption value={t('app.shortcutInUse', { shortcut: priceHotkeyName() })} />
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
