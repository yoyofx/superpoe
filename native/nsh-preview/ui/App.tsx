import { LocalEquipmentPage } from './LocalEquipmentPage'
import { createEquipmentDetailWindow } from './EquipmentDetailWindow'
import { EquipmentOverview } from './EquipmentOverview'
import type { EquipmentLocation } from './equipmentLocation'
import { parseEquipmentObject } from '@/engine/equipment'
import { applyEquipmentTrial, type EquipmentTrialTarget } from './equipmentTrial'
import { currentTradeQuote, tradeEvidence, type TradeEvidence } from './agentTrade'
import type { Poe2dbImportResponse } from '@/engine/poe2dbImport'
import type { PoeNinjaImportResponse } from '@/engine/poeNinjaImport'
import { cleanup, Clipboard, computed, effect, host, List, mount, signal, Text, View, type ViewRef } from 'nsh'
import { Slider } from 'nsh/base'
import { Application, currentWindow } from 'nsh/desktop'
import { onMacBuildOpen } from './macosBuildOpen'
import type { PobBuildChange, PobBuildCommand } from '@/engine/pobBuildObject'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { TreeClassCatalog } from '@/engine/treeClassResolution'
import type { SuperPoeBuildRecord } from '@/engine/superPoeBuildFile'
import { sanitizeSuperPoeBuildFileName } from '@/engine/superPoeBuildFile'
import { buildBackupFileName } from '@/engine/superPoeBackup'
import { uiText } from '@/i18n/uiLocale'
import { DEFAULT_UI_SCALE_PERCENT, MAX_UI_SCALE_PERCENT, MIN_UI_SCALE_PERCENT, normalizeUiScalePercent, UI_SCALE_STEP_PERCENT } from '@/engine/appSettings'
import type { Language } from '@/i18n/translationLoader'
import type { CalcResult, CalculationConfigOption } from '@/types/calc'
import type { MarketRealm } from '@/types/market'
import type { BuildRealm } from '@/types/tree'
import { Action, Caption, EditField, Field, row } from './controls'
import { InterfaceDialog as Dialog, InterfaceViewport, interfaceScalePercent } from './interfaceScale'
import { AgentPanel } from './AgentPanel'
import type { AgentAction } from '@/types/agent'
import { prepareAgentTradeDraft } from './AgentSlotTradeDraft'
import type { AgentFindBetterDraft, AgentPriceDraft, AgentSlotTradeContext } from './AgentSlotTradeDraft'
import { createAgentConversation } from './AgentQuestions'
import { closeAgentQuickWindow, openAgentQuickWindow } from './AgentQuickWindow'
import { AgentShortcutSettingsRow, createAgentShortcut } from './AgentShortcut'
import { PriceHotkeySettingsRow, createPriceHotkey } from './PriceHotkey'
import { DamageReport } from './DamageReport'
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
import { StoryGuidePage } from './StoryGuidePage'
import { TreePage } from './TreePage'
import { createOverlays } from './GameOverlays'
import { UpdateDownloadTest } from './UpdateDownloadTest'
import { openTimerWindow, type TimerMode } from './TimerWindow'
import { ConfigEditor, EquipmentEditor, SkillEditor, type FavoriteSlotSelection, type Translate } from './editors'
import { DesktopSettings, GameIndicator } from './DesktopSettings'
import { BuildImportDialog, type ImportChoice } from './BuildImportDialog'
import { initialSync } from './buildSync'
import { createBuildSync } from './autoUpdate'
import { createLocalBuild, describeImport, importDraft, savedVersion, type ImportPreview, fromLibrary, fromPobCode, fromRemotePob, fromSpoe, serializeBuild, type LibraryEntry, type OpenBuild } from './builds'
import { readBuildSearchDetails, type BuildSearchDetails } from './buildLibrarySearch'
import { exportBuildBackup, readBuildBackup, type BuildBackupRestore, type BuildBackupSnapshot, type PreviewSettings } from './buildBackup'

declare const __SUPERPOE_NSH_WINDOWS__: boolean
declare const __SUPERPOE_NSH_TREE__: boolean
declare const __SUPERPOE_NSH_MARKET__: boolean
type Page = 'equipment' | 'skills' | 'config' | 'stats' | 'damage' | 'investment' | 'tree' | 'planner' | 'sourceUpdate'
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
  win.set({ title: 'SuperPoE2 · NSH Preview' })
  const filterRefresh = createLiveFilterRefresh()
  const library = signal<LibraryEntry[]>([])
  const buildSearch = signal('')
  const buildTreeVersion = signal('')
  const versionPickerOpen = signal(false)
  const buildIndexStatus = signal<'ready' | 'loading' | 'unavailable'>('ready')
  const treeClasses = new Map<string, Promise<TreeClassCatalog | undefined>>()
  let buildIndexRequest = 0
  const showRecentBuilds = signal(false)
  const settings = signal<PreviewSettings>({ language: 'zh-rCN', defaultRealm: 'global', confirmUnsavedExit: true })
  const language = () => settings().language
  const settingsOpen = signal(false)
  const desktopOpen = signal(false)
  const savingUiScale = signal(false)
  const agentOpen = signal(false)
  const agentQuestionsOpen = signal(false)
  const quickQuestionOpen = signal(false)
  const agentSearch = signal<Extract<AgentAction, { kind: 'library' }> | undefined>(undefined)
  const agentNodeFocus = signal<{ id: string } | undefined>(undefined)
  const agentSlotFocus = signal<{ id: string } | undefined>(undefined)
  const agentSkillFocus = signal<{ id: string } | undefined>(undefined)
  const updateStatus = signal<PreviewUpdateStatus | null>(null)
  const updateInterval = signal<number | null>(null)
  const updateNotice = signal('')
  const updateAction = signal<'check' | 'install' | 'channel' | 'test' | null>(null)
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
  const current = signal<OpenBuild | null>(null)
  const name = signal('')
  const buildRealm = signal<BuildRealm>('global')
  const code = signal('')
  const importRealmOverride = signal<BuildRealm | null>(null)
  const importRealm = () => importRealmOverride() ?? settings().defaultRealm
  const linkImportsOpen = signal(false)
  const autoImport = signal(false)
  const ninjaUrl = signal('')
  const wegameUrl = signal('')
  const page = signal<Page>('equipment')
  const workspace = signal<'build' | 'market' | 'reference' | 'currency' | 'liveFilter' | 'equipmentLibrary' | 'story'>('build')
  const equipmentSource = signal<EquipmentLocation['source'] | 'all'>('all')
  const equipmentLocation = signal<EquipmentLocation | null>(null)
  const equipmentRealmOverride = signal<MarketRealm | null>(null)
  const equipmentRealm = () => equipmentRealmOverride() ?? settings().defaultRealm
  const marketLiveRunning = signal(false)
  const marketRealm = signal<MarketRealm>('global')
  const marketFavoriteSource = signal<MarketFavoriteSourceTarget | null>(null)
  const similarDraft = signal<EquipmentSimilarDraft | null>(null)
  const agentPriceDraft = signal<AgentPriceDraft | null>(null)
  const findBetterDraft = signal<FindBetterDraft | null>(null)
  effect(() => {
    if (workspace() === 'market') return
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
    workspace.set('market')
  }
  function openSimilarSearch(draft: EquipmentSimilarDraft) {
    if (workspace() !== 'equipmentLibrary' || assistantLocked()) return
    selectMarketRealm(draft.realm)
    similarDraft.set(draft)
    workspace.set('market')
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
  const priceHotkey = __SUPERPOE_NSH_MARKET__ ? createPriceHotkey(state => {
    if (!message()) reportClipboardFailure(state)
  }, () => clipboardReplacementAvailable.set(false)) : undefined
  const priceHotkeyName = () => priceHotkey?.accelerator() ?? 'Ctrl+D'
  const pending = signal<{ run: () => void } | null>(null)
  const pendingImport = signal<ImportPreview | null>(null)
  cleanup(() => { pendingImport()?.incoming.session.dispose() })
  const pendingDelete = signal<OpenBuild | null>(null)
  let cancelPendingButton: ViewRef | undefined
  let cancelDeleteButton: ViewRef | undefined
  const result = signal<CalcResult | null>(null)
  const calcError = signal('')
  const calculating = signal(false)
  const configOptions = signal<CalculationConfigOption[]>([])
  let request = 0

  const t: Translate = (en, cn, tw, ko) => uiText(language(), en, cn, tw, ko)
  const buildVersions = computed(() => [...new Set(library().map(entry => entry.search?.version).filter((version): version is string => !!version))]
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })))
  const allVersionsLabel = () => t('All versions', '全部版本', '全部版本', '모든 버전')
  const versionFilterLabel = () => t('Filter builds by tree version', '按天赋树版本筛选构筑', '按天賦樹版本篩選構築', '패시브 트리 버전으로 빌드 필터링')
  const versionLabel = (version: string) => version ? version.replace('_', '.') : allVersionsLabel()
  const displayedBuilds = computed(() => {
    const query = buildSearch().trim().toLowerCase()
    const version = buildTreeVersion()
    const entries = library().filter(entry => {
      if (version && entry.search?.version !== version) return false
      if (!query) return true
      const realmLabel = entry.realm === 'cn'
        ? t('Tencent CN', '腾讯服（国服）', '騰訊服（中國服）', 'Tencent 중국')
        : t('Global', '国际服', '國際服', '글로벌')
      return [entry.name, ...(Array.isArray(entry.tags) ? entry.tags : []), entry.realm && realmLabel, ...(entry.search?.names ?? [])]
        .some(value => typeof value === 'string' && value.toLowerCase().includes(query))
    })
    if (!showRecentBuilds()) return entries
    const openedAt = (entry: LibraryEntry) => Date.parse(entry.lastOpenedAt ?? '') || Date.parse(entry.updatedAt) || 0
    return entries.sort((a, b) => openedAt(b) - openedAt(a))
  })
  const assistantLocked = () => busy() || marketBusy() || !!pending() || !!pendingBackup() || !!pendingImport() || !!pendingDelete() || versionPickerOpen()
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
  const remoteBuild = computed(() => {
    const build = current()
    const source = build?.metadata.source
    const sourceUrl = build?.metadata.sourceUrl
    return build && sourceUrl && (source === 'wegame' || source === 'poe-ninja') ? { session: build.session, source, sourceUrl } : null
  })
  const sourcePreviewRequest = signal<BuildUpdateTarget | null>(null)
  effect(() => {
    const target = sourcePreviewRequest()
    if (!target) return
    const build = remoteBuild()
    if (workspace() !== 'build' || page() !== 'sourceUpdate' || revision() !== target.revision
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
    page.set('sourceUpdate')
    workspace.set('build')
    sourcePreviewRequest.set({ ...build, revision: revision(), sections })
    agentOpen.set(false)
  }
  const dirty = computed(() => {
    const build = current()
    return !!build && (savedRevision() !== revision() || name().trim() !== build.metadata.name || buildRealm() !== build.metadata.realm)
  })
  const reportError = (error: unknown) => message.set(error instanceof Error ? error.message : String(error))
  const pinEquipment = createEquipmentDetailWindow(t, reportError)


  const openOverlays = __SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ ? createOverlays(t, showTimer, timerMode) : undefined
  function showTimer(mode: TimerMode) {
    void fileAction(async () => {
      if (timerMode() === 'campaign' && mode !== 'campaign') await host.call('campaignTimer.action', 'pause')
      timerMode.set(mode)
      openTimerWindow(t, timerMode)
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
        for (const { id, code, contentHash } of batch) {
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
    if (pendingImport()) { cancelImport(); return }
    newBuildOpen.set(false)
    versionPickerOpen.set(false)
    if (!busy()) pendingDelete.set(null)
    safeTransition(() => {
      closeAgentQuickWindow()
      win.close()
    }, settings().confirmUnsavedExit)
  }))
  cleanup(win.on('modeChange', ({ minimized: value }) => minimized.set(value)))

  function openClipboardDraft(text: string) {
    hotkeyDraft.set(text)
    workspace.set('market')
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
    clipboardFallback.set(['clipboard-owner-unknown', 'clipboard-changed', 'clipboard-unsaved', 'hotkey-permission'].includes(state)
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
        openClipboardDraft(event.text)
        message.set(event.clipboard === 'kept'
          ? t('Item loaded. The clipboard now contains the copied equipment.', '已填入装备。剪贴板保留新复制的装备。', '已填入裝備。剪貼簿保留新複製的裝備。', '장비를 채웠습니다. 복사된 장비가 클립보드에 남아 있습니다.')
          : event.clipboard === 'owner-unknown'
          ? t('Item loaded. Windows did not identify the clipboard writer, so the copied item remains on the clipboard.', '已填入装备。Windows 未能核验写入方，剪贴板保留复制出的装备。', '已填入裝備。Windows 未能核驗寫入方，剪貼簿保留複製出的裝備。', '장비를 채웠습니다. Windows가 작성자를 확인하지 못해 복사된 장비가 클립보드에 남아 있습니다.')
          : event.localized
          ? t('Chinese item text was loaded and the clipboard restored. Review affixes or search by base.', '已填入中文装备，原剪贴板已恢复。可识别并选择词缀，或直接查底材价格。', '已填入中文裝備，原剪貼簿已還原。可識別並選取詞綴，或直接查基底價格。', '중국어 장비를 채우고 클립보드를 복원했습니다. 속성을 확인하거나 베이스로 검색하세요.')
          : t('Game item copied. Previous clipboard restored.', '已复制游戏装备，原剪贴板已恢复。', '已複製遊戲裝備，原剪貼簿已還原。', '게임 장비를 복사하고 이전 클립보드가 복원되었습니다.'))
        if (minimized()) win.restore()
        win.focus()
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
          workspace.set('build')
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

  const uiScaleLocked = () => interfaceScalePercent() === null || savingUiScale() || busy() || marketBusy() || !!pending() || !!pendingBackup()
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
    offeredUpdate.set(null)
    updateNotice.set('')
    try {
      const version = await host.call<string | null>('previewUpdate.check', null, { timeout: 0 })
      if (updateClosed) return
      offeredUpdate.set(version)
      if (manual && !version) updateNotice.set(t('NSH Preview is up to date.', 'NSH 预览版已是最新。', 'NSH 預覽版已是最新。', '최신 NSH 프리뷰입니다.'))
    } catch (error) {
      if (!updateClosed) updateNotice.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (!updateClosed) updateAction.set(null)
    }
  }

  function restartAsAdmin() {
    if (assistantLocked() || updateAction() || savingUiScale()) return
    desktopOpen.set(false)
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
    current()?.session.dispose()
    clearCalculation()
    configOptions.set([])
    current.set(build)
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
        workspace.set('build')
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
      autoImport.set(false)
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
    workspace.set('build')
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
    message.set(t('Saved to the preview library.', '已保存到预览构筑库。', '已儲存至預覽構築庫。', '미리보기 빌드 라이브러리에 저장했습니다.'))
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

  function confirmDeleteBuild() {
    const build = pendingDelete()
    if (!build || build !== current() || busy() || marketBusy()) return
    const id = build.session.buildId!
    void fileAction(async () => {
      try {
        await host.call('build.delete', { id, fileRevision: build.fileRevision }, { timeout: 0 })
        activate(null, false)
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
      workspace.set('build')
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
    const fromLibrary = workspace() === 'equipmentLibrary' && equipmentSource() === 'build'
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
    agentSearch.set(search)
    equipmentLocation.set(typeof destination === 'string' ? null : destination)
    if (typeof destination !== 'string' && destination.source === 'market') equipmentRealmOverride.set(destination.realm)
    equipmentSource.set(typeof destination === 'string' ? destination : destination.source)
    workspace.set('equipmentLibrary')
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
    findBetterDraft.set({ session, revision: revision(), buildName: name(), slotName, itemId })
    workspace.set('market')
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
    agentPriceDraft.set(draft)
    workspace.set('market')
  }

  function openAgentFindBetter(draft: AgentFindBetterDraft) {
    const realm = draft.prepared.realm
    if (!canOpenAgentTradeDraft({ session: draft.session, revision: draft.revision, realm })) return
    selectMarketRealm(realm)
    workspace.set('market')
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
      const stats = await host.call('build.calculate', { xml: snapshot.xml, restart }, { timeout: 0 }) as CalcResult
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

  const saveLabel = () => t('Save build', '保存构筑', '儲存構築', '빌드 저장')
  const unsavedLabel = () => t('This build has unsaved changes.', '当前构筑有未保存的更改。', '目前構築有未儲存的變更。', '저장하지 않은 변경 사항이 있습니다.')
  const deleteLabel = () => t('Delete build?', '删除构筑？', '刪除構築？', '빌드를 삭제할까요?')
  const tabs: [Page, () => string][] = [
    ['equipment', () => t('Equipment', '装备', '裝備', '장비')],
    ['skills', () => t('Skills', '技能', '技能', '스킬')],
    ['config', () => t('Configuration', '配置', '設定', '설정')],
    ['stats', () => t('Stats', '属性', '屬性', '능력치')],
    ['damage', () => t('Damage structure', '伤害结构', '傷害結構', '피해 구조')],
    ['investment', () => t('Attribute gains', '属性收益', '屬性收益', '속성 수익')],
  ]
  if (__SUPERPOE_NSH_TREE__) tabs.push(['tree', () => t('Passive tree', '天赋树', '天賦樹', '패시브 트리')],
    ['planner', () => t('Game Planner', '游戏规划器', '遊戲規劃器', '게임 플래너')])
  const stats: [keyof CalcResult, () => string][] = [
    ['Life', () => t('Life', '生命', '生命', '생명력')],
    ['Mana', () => t('Mana', '魔力', '魔力', '마나')],
    ['EnergyShield', () => t('Energy Shield', '能量护盾', '能量護盾', '에너지 보호막')],
    ['Str', () => t('Strength', '力量', '力量', '힘')],
    ['Dex', () => t('Dexterity', '敏捷', '敏捷', '민첩')],
    ['Int', () => t('Intelligence', '智慧', '智慧', '지능')],
    ['TotalDPS', () => t('Main skill DPS', '主技能 DPS', '主技能 DPS', '주 스킬 DPS')],
    ['FullDPS', () => t('Full DPS', '总 DPS', '總 DPS', '전체 DPS')],
    ['AllDPS', () => t('All enabled skills DPS', '启用技能合计 DPS', '啟用技能合計 DPS', '활성 스킬 합계 DPS')],
  ]

  const uiScaleLabel = () => t('Interface scale', '界面缩放', '介面縮放', '인터페이스 배율')
  return <InterfaceViewport style={{ padding: 16, gap: 10, backgroundColor: '#101822' }}>
    <View style={row}>
      <Text style={{ color: '#f0f5ff', fontSize: 21, fontWeight: '700', flexGrow: 1 }}>
        {t('SuperPoE2 · Offline Build Preview', 'SuperPoE2 · 离线构筑预览', 'SuperPoE2 · 離線構築預覽', 'SuperPoE2 · 오프라인 빌드 미리보기')}
      </Text>
      {__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ && <GameIndicator t={t} />}
      {Object.entries(languages).map(([id, label]) => <Action label={label} selected={language() === id} disabled={busy() || marketBusy() || !!pending()}
        onPress={() => changeSettings({ language: id as Language })} />)}
      <Action label={t('Build workspace', '构筑中心', '構築中心', '빌드 작업 공간')} selected={workspace() === 'build'}
        disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('build')} />
      <If when={__SUPERPOE_NSH_MARKET__}>
        <Action label={t('Official marketplace', '官方集市', '官方市集', '공식 거래소')} selected={workspace() === 'market'}
          disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('market')} />
        <Action label={t('Equipment workbench', '装备工作台', '裝備工作台', '장비 작업대')} selected={workspace() === 'equipmentLibrary'}
          disabled={assistantLocked()} onPress={() => openEquipmentLibrary('all')} />
        <Action label={t('Custom equipment', '自定义装备', '自訂裝備', '사용자 지정 장비')} selected={workspace() === 'equipmentLibrary' && equipmentSource() === 'custom'}
          disabled={assistantLocked()} onPress={() => openEquipmentLibrary('custom')} />
        <Action label={t('Build equipment library', '构筑装备库', '構築裝備庫', '빌드 장비 보관함')} selected={workspace() === 'equipmentLibrary' && equipmentSource() === 'build'}
          disabled={assistantLocked()} onPress={() => openEquipmentLibrary('build')} />
      </If>
      <Action label={t('Reference resources', '参考资料', '參考資料', '참고 자료')} selected={workspace() === 'reference'}
        disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('reference')} />
      <Action label={t('Currency market', '通货行情', '通貨行情', '통화 시세')} selected={workspace() === 'currency'}
        disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('currency')} />
      <Action label={t('Live filter', '实时过滤器', '即時過濾器', '실시간 필터')} selected={workspace() === 'liveFilter'}
        disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => workspace.set('liveFilter')} />
    </View>
    <View style={row}>
      <Action label={t('PoE2 Assistant', 'PoE2 助手', 'PoE2 助手', 'PoE2 도우미')} selected={agentOpen()}
        onPress={() => agentOpen.set(!agentOpen())} />
      <Action label={t('App settings', '应用设置', '應用設定', '앱 설정')} selected={settingsOpen()}
        disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => { if (updateAction() !== 'test') settingsOpen.set(!settingsOpen()) }} />
      <Action label={t('Story guide', '剧情指引', '劇情指引', '스토리 가이드')} selected={workspace() === 'story'}
        disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => workspace.set('story')} />
      <If when={!!openOverlays}>
        <Action label={t('Game overlays', '游戏悬浮层', '遊戲懸浮層', '게임 오버레이')} disabled={assistantLocked()} onPress={() => openOverlays?.()} />
      </If>
      <Action label={t('System clock', '系统时间', '系統時間', '시스템 시계')}
        disabled={busy() || !!pending()} onPress={() => showTimer('clock')} />
      <Action label={t('Map timer', '异界地图计时', '異界地圖計時', '지도 타이머')}
        disabled={busy() || !!pending()} onPress={() => showTimer('map')} />
      <Action label={t('Campaign timer', '故事开荒计时', '故事開荒計時', '캠페인 타이머')}
        disabled={busy() || !!pending()} onPress={() => showTimer('campaign')} />
    </View>
    <If when={settingsOpen()}>
      <View style={{ ...row, padding: 8, backgroundColor: '#192536' }}>
        <Caption value={settings().defaultRealm === 'cn'
          ? t('Default realm: China', '默认区服：国服', '預設區服：國服', '기본 서버: 중국')
          : t('Default realm: Global', '默认区服：国际服', '預設區服：國際服', '기본 서버: 글로벌')} />
        <Action label={t('Default: China', '默认国服', '預設國服', '기본: 중국')} selected={settings().defaultRealm === 'cn'}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => changeSettings({ defaultRealm: 'cn' })} />
        <Action label={t('Default: Global', '默认国际服', '預設國際服', '기본: 글로벌')} selected={settings().defaultRealm === 'global'}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => changeSettings({ defaultRealm: 'global' })} />
        <Action label={settings().confirmUnsavedExit
          ? t('Exit confirmation: On', '退出确认：开启', '離開確認：開啟', '종료 확인: 켜짐')
          : t('Exit confirmation: Off', '退出确认：关闭', '離開確認：關閉', '종료 확인: 꺼짐')}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()}
          onPress={() => changeSettings({ confirmUnsavedExit: !settings().confirmUnsavedExit })} />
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
          <Action label={t('Desktop & about', '桌面与关于', '桌面與關於', '데스크톱 및 정보')} disabled={assistantLocked() || !!updateAction() || savingUiScale()} onPress={() => desktopOpen.set(true)} />
        </If>
        <Caption value={`${uiScaleLabel()}: ${interfaceScalePercent() ?? DEFAULT_UI_SCALE_PERCENT}%`} />
        <Slider accessibilityLabel={uiScaleLabel()} value={interfaceScalePercent() ?? DEFAULT_UI_SCALE_PERCENT}
          min={MIN_UI_SCALE_PERCENT} max={MAX_UI_SCALE_PERCENT} step={UI_SCALE_STEP_PERCENT}
          disabled={uiScaleLocked()} onChangeEnd={({ value }) => changeUiScale(value)}
          style={{ width: 160 }} trackStyle={{ height: 26, justifyContent: 'center' }}
          indicatorStyle={{ height: 6, backgroundColor: '#495c75', borderRadius: 3 }}
          rangeStyle={{ backgroundColor: '#65a6ef', borderRadius: 3 }}
          thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#f0f5ff' }} />
      </View>
    </If>
    <If when={settingsOpen()}>
      <AgentShortcutSettingsRow t={t} shortcut={shortcut} />
      {priceHotkey && <PriceHotkeySettingsRow t={t} hotkey={priceHotkey} locked={assistantLocked()} />}
    </If>
    <If when={settingsOpen() && updateStatus()}>
      <View style={{ ...row, padding: 8, backgroundColor: '#192536' }}>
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
    <If when={pendingBackup()}>
      <View style={{ ...row, padding: 8, backgroundColor: '#192536' }}>
        <Caption value={t('Merge builds, equipment, reference sites and paused Live targets, and apply backup settings?', '合并构筑、装备、资料站和停用的购买目标，并应用备份包含的设置？', '合併構築、裝備、資料站與停用的購買目標，並套用備份設定？', '빌드, 장비, 참고 사이트와 일시 정지된 실시간 목표를 합치고 백업 설정을 적용할까요?')} />
        <Action label={t('Confirm backup restore', '确认恢复备份', '確認還原備份', '백업 복원 확인')} disabled={busy() || marketBusy()} onPress={restoreBackup} />
        <Action label={t('Cancel backup restore', '取消恢复备份', '取消還原備份', '백업 복원 취소')} onPress={() => pendingBackup.set(null)} />
      </View>
    </If>
    <If when={desktopOpen()}>
      <DesktopSettings t={t} realm={settings().defaultRealm} version={updateStatus()?.version ?? ''}
        locked={assistantLocked() || !!updateAction() || savingUiScale()} close={() => desktopOpen.set(false)} restart={restartAsAdmin} />
    </If>
    <Dialog open={!!pending()} role="alertdialog" accessibilityLabel={unsavedLabel()} animation="none"
      closeOnBackdropPress={false} closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open) pending.set(null) }}
      onOpen={() => { if (win.state().focused) cancelPendingButton?.focus() }}
      backdropStyle={{ backgroundColor: '#101822aa' }}
      style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ ...row, padding: 10, backgroundColor: '#653b22', borderRadius: 6 }}>
        <Caption value={unsavedLabel()} />
        <Action label={saveLabel()} disabled={busy()} onPress={async () => {
          const next = pending()
          if (next && await save()) { pending.set(null); next.run() }
        }} />
        <Action label={t('Discard changes', '放弃更改', '捨棄變更', '변경 사항 버리기')} disabled={busy()}
          onPress={() => { const next = pending(); pending.set(null); next?.run() }} />
        <Action label={t('Cancel', '取消', '取消', '취소')} disabled={busy()} onPress={() => pending.set(null)}
          buttonRef={(button) => { cancelPendingButton = button }} />
      </View>
    </Dialog>
    <Dialog open={versionPickerOpen()} role="dialog" accessibilityLabel={versionFilterLabel()} animation="none"
      onOpenChange={({ open }) => versionPickerOpen.set(open)} backdropStyle={{ backgroundColor: '#101822aa' }}
      style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 280, gap: 8, padding: 14, backgroundColor: '#192536', borderRadius: 6 }}>
        <Caption value={versionFilterLabel()} />
        <List each={['', ...buildVersions()]} keyExtractor={(version: string) => version || 'all-versions'} estimatedItemSize={40}
          style={{ height: Math.min(200, 40 * (buildVersions().length + 1)) }}>
          {(version: () => string) => <Action label={versionLabel(version())} selected={buildTreeVersion() === version()}
            onPress={() => { buildTreeVersion.set(version()); versionPickerOpen.set(false) }} />}
        </List>
      </View>
    </Dialog>
    <If when={pendingImport()}>
      <BuildImportDialog preview={pendingImport()!} currentName={current()?.metadata.name} t={t}
        locked={busy() || marketBusy()} cancel={cancelImport} choose={chooseImport} />
    </If>
    <Dialog open={!!pendingDelete()} role="alertdialog" accessibilityLabel={deleteLabel()} animation="none"
      closeOnBackdropPress={false} closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open) pendingDelete.set(null) }}
      onOpen={() => { if (win.state().focused) cancelDeleteButton?.focus() }}
      backdropStyle={{ backgroundColor: '#101822aa' }}
      style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ maxWidth: 460, padding: 14, gap: 8, backgroundColor: '#653b22', borderRadius: 6 }}>
        <Caption value={t('Remove this build from the preview library:', '从预览构筑库删除以下构筑：', '從預覽構築庫刪除以下構築：', '프리뷰 빌드 라이브러리에서 삭제:')} />
        <Caption value={pendingDelete()?.metadata.name ?? ''} />
        <Caption value={t('This action cannot be undone.', '此操作无法撤销。', '此操作無法復原。', '이 작업은 되돌릴 수 없습니다.')} />
        <If when={dirty()}>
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
      <NewBuildDialog t={t} defaultRealm={settings().defaultRealm} locked={assistantLocked()}
        onCancel={() => newBuildOpen.set(false)} onCreate={(tree, input) => {
          if (assistantLocked()) return
          newBuildOpen.set(false)
          safeTransition(() => void fileAction(async () => {
            activate(createLocalBuild(tree, input), false)
            workspace.set('build')
          }))
        }} />
    </If>
    <AgentPanel open={agentOpen()} session={current()?.session ?? null} revision={revision()} buildName={name()} t={t} conversation={conversation}
      tradeRealm={buildRealm()} openPriceCheck={openAgentPriceCheck} openFindBetter={openAgentFindBetter}
      canPreviewUpdate={!!remoteBuild()} openUpdatePreview={() => openAgentUpdatePreview()}
      questionsOpen={agentQuestionsOpen()} toggleQuestions={() => agentQuestionsOpen.set(!agentQuestionsOpen())}
      locked={assistantLocked()} close={() => agentOpen.set(false)}
      openEquipment={() => { workspace.set('build'); page.set('equipment'); agentOpen.set(false) }}
      openSkills={(groupId) => {
        agentSkillFocus.set(groupId ? { id: groupId } : undefined)
        workspace.set('build'); page.set('skills'); agentOpen.set(false)
      }} />
    <If when={workspace() === 'market' || marketLiveRunning()}>
      <MarketPage visible={workspace() === 'market'} hidden={busy() || !!pending() || !!pendingImport() || minimized()} onBusy={marketBusy.set} t={t}
        language={language()} findBetterDraft={findBetterDraft()} session={current()?.session ?? null} revision={revision()} buildRealm={buildRealm()}
        favoriteSource={marketFavoriteSource()} onFavoriteSourceUsed={() => marketFavoriteSource.set(null)}
        similarDraft={similarDraft()} onSimilarDraftUsed={() => similarDraft.set(null)}
        agentPriceDraft={agentPriceDraft()} onAgentPriceDraftUsed={() => agentPriceDraft.set(null)}
        onLiveRunning={marketLiveRunning.set}
        onLiveState={liveOpportunities.receive} alerts={liveOpportunities}
        realm={marketRealm()} onRealmChange={selectMarketRealm} onPriceResult={(result) => marketQuote.set(result ? tradeEvidence(result) : undefined)} capturedText={hotkeyDraft()} onCaptureUsed={() => hotkeyDraft.set(null)} />
    </If>
    <If when={__SUPERPOE_NSH_MARKET__ && workspace() === 'equipmentLibrary'}>
      <View style={{ flex: 1, flexDirection: 'row', gap: 10 }}>
        <View style={{ width: 154, gap: 8 }}>
          <Action label={t('All equipment', '全部装备', '全部裝備', '모든 장비')} selected={equipmentSource() === 'all'}
            disabled={assistantLocked()} onPress={() => openEquipmentLibrary('all')} />
          <Action label={t('From builds', '构筑来源', '構築來源', '빌드 출처')} selected={equipmentSource() === 'build'}
            disabled={assistantLocked()} onPress={() => openEquipmentLibrary('build')} />
          <Action label={t('Market favorites', '集市收藏', '市集收藏', '거래소 즐겨찾기')} selected={equipmentSource() === 'market'}
            disabled={assistantLocked()} onPress={() => openEquipmentLibrary('market')} />
          <Action label={t('Custom items', '自定义来源', '自訂來源', '사용자 지정 출처')} selected={equipmentSource() === 'custom'}
            disabled={assistantLocked()} onPress={() => openEquipmentLibrary('custom')} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <If when={equipmentSource() === 'all'}>
            <EquipmentOverview initialSearch={agentSearch()} t={t} realm={equipmentRealm()} onRealmChange={changeEquipmentRealm}
              locked={assistantLocked()} onLocate={openEquipmentLibrary} onPin={pinEquipment} />
          </If>
          <If when={equipmentSource() === 'build'}>
            <LocalEquipmentPage scope="build" t={t} locked={assistantLocked()} onOpenBuild={open} onApplyTrial={applyTrial}
              initialItemId={equipmentLocation()?.id} session={current()?.session ?? null} revision={revision()} buildName={name()}
              onWriting={busy.set} onPin={pinEquipment} onFindSimilar={openLocalSimilarSearch} />
          </If>
          <If when={equipmentSource() === 'custom'}>
            <LocalEquipmentPage scope="custom" t={t} locked={assistantLocked()} initialItemId={equipmentLocation()?.id}
              onWriting={busy.set} onPin={pinEquipment} onFindSimilar={openLocalSimilarSearch} />
          </If>
          <If when={equipmentSource() === 'market'}>
            <MarketEquipmentFavorites t={t} realm={equipmentRealm()} onRealmChange={changeEquipmentRealm} initialListingId={equipmentLocation()?.id}
              locked={assistantLocked()} onPin={pinEquipment}
              onWriting={busy.set} onOpenSource={openMarketFavoriteSource} onFindSimilar={openSimilarSearch} />
          </If>
        </View>
      </View>
    </If>
    <If when={workspace() === 'reference'}><ReferencePage t={t} locked={assistantLocked()} importLink={() => { linkImportsOpen.set(true); workspace.set('build') }} /></If>
    <If when={workspace() === 'story'}>
      <StoryGuidePage openOverlays={openOverlays} t={t} realm={settings().defaultRealm} locked={busy() || marketBusy() || !!pending() || !!pendingBackup()} runFileAction={fileAction} />
    </If>
    <If when={workspace() === 'currency'}><CurrencyPage t={t} realm={marketRealm()} onRealmChange={selectMarketRealm} /></If>
    <If when={workspace() === 'liveFilter'}>
      <LiveFilterPage t={t} realm={marketRealm()} language={language()} onRealmChange={selectMarketRealm}
        locked={busy() || marketBusy() || !!pending() || !!pendingBackup()} refresh={filterRefresh} />
    </If>
    <If when={workspace() === 'build'}>
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 14 }}>
      <View style={{ width: 250, gap: 8, padding: 10, backgroundColor: '#192536', borderRadius: 6 }}>
        <Caption value={t('BUILD LIBRARY', '构筑库', '構築庫', '빌드 라이브러리')} />
        <List each={displayedBuilds()} keyExtractor={(entry: LibraryEntry) => entry.id} estimatedItemSize={40} style={{ flex: 1, minHeight: 0 }}
          header={<View style={{ gap: 8, paddingBottom: 8 }}>
            <View style={row}>
              <If when={__SUPERPOE_NSH_TREE__}>
                <Action label={t('New build…', '新建构筑…', '新增構築…', '새 빌드…')}
                  onPress={() => newBuildOpen.set(true)} disabled={assistantLocked()} />
              </If>
              <Action label={t('Open .spoe…', '打开 .spoe…', '開啟 .spoe…', '.spoe 열기…')}
                onPress={importFile} disabled={busy() || !!pending()} />
            </View>
            <Action label={t('Export backup…', '导出备份…', '匯出備份…', '백업 내보내기…')}
              onPress={saveBuildBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
            <Action label={t('Restore backup…', '恢复备份…', '還原備份…', '백업 복원…')}
              onPress={chooseBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
            <View style={row}><Field label="PoB Code" value={code()} onChange={code.set} multiline minHeight={92} disabled={busy() || !!pending()} /></View>
            <Action label={importRealm() === 'cn'
              ? t('PoB realm: China ⇄', 'PoB 导入区服：国服 ⇄', 'PoB 匯入區服：國服 ⇄', 'PoB 서버: 중국 ⇄')
              : t('PoB realm: Global ⇄', 'PoB 导入区服：国际服 ⇄', 'PoB 匯入區服：國際服 ⇄', 'PoB 서버: 글로벌 ⇄')}
              disabled={assistantLocked()} onPress={() => importRealmOverride.set(importRealm() === 'cn' ? 'global' : 'cn')} />
            <Action label={t('Import PoB Code', '导入 PoB Code', '匯入 PoB Code', 'PoB Code 가져오기')}
              onPress={importCode} disabled={busy() || !!pending() || !code().trim()} />
            <Action label={t('Import from link', '从链接导入', '從連結匯入', '링크에서 가져오기')}
              selected={linkImportsOpen()} onPress={() => linkImportsOpen.set(!linkImportsOpen())} />
            <If when={linkImportsOpen()}>
              <Action label={t('Auto-update every 5 min', '每 5 分钟自动更新', '每 5 分鐘自動更新', '5분마다 자동 업데이트')}
                selected={autoImport()} disabled={assistantLocked()} onPress={() => autoImport.set(!autoImport())} />
              <View style={row}>
                <Field label={t('poe.ninja character link', 'poe.ninja 角色链接', 'poe.ninja 角色連結', 'poe.ninja 캐릭터 링크')}
                  value={ninjaUrl()} onChange={ninjaUrl.set} disabled={busy() || !!pending()} />
              </View>
              <Action label={t('Import poe.ninja character', '导入 poe.ninja 角色', '匯入 poe.ninja 角色', 'poe.ninja 캐릭터 가져오기')}
                onPress={() => importRemoteBuild('poe-ninja')} disabled={busy() || !!pending() || !ninjaUrl().trim()} />
              <View style={row}>
                <Field label={t('WeGame share link', 'WeGame 分享链接', 'WeGame 分享連結', 'WeGame 공유 링크')}
                  value={wegameUrl()} onChange={wegameUrl.set} disabled={busy() || !!pending()} />
              </View>
              <Action label={t('Import WeGame build', '导入 WeGame 构筑', '匯入 WeGame 構築', 'WeGame 빌드 가져오기')}
                onPress={() => importRemoteBuild('wegame')} disabled={busy() || !!pending() || !wegameUrl().trim()} />
            </If>
            <View style={{ ...row, flexWrap: 'nowrap' }}>
              <Field label={t('Search builds', '搜索构筑', '搜尋構築', '빌드 검색')} value={buildSearch()} onChange={buildSearch.set} />
              <Action label={versionLabel(buildTreeVersion())} accessibilityLabel={versionFilterLabel()} selected={!!buildTreeVersion()}
                disabled={assistantLocked() || (!buildTreeVersion() && buildVersions().length === 0)} onPress={() => versionPickerOpen.set(true)} />
            </View>
            <View style={row}>
              <Action label={t('All builds', '全部构筑', '全部構築', '모든 빌드')} selected={!showRecentBuilds()} onPress={() => showRecentBuilds.set(false)} />
              <Action label={t('Recently opened', '最近打开', '最近開啟', '최근 열어본 빌드')} selected={showRecentBuilds()} onPress={() => showRecentBuilds.set(true)} />
            </View>
            <If when={(buildSearch().trim() || buildTreeVersion()) && displayedBuilds().length === 0}>
              <Caption value={buildIndexStatus() === 'loading'
                ? t('Reading saved build details…', '正在读取已保存的构筑信息…', '正在讀取已儲存的構築資訊…', '저장된 빌드 정보 읽는 중…')
                : buildIndexStatus() === 'unavailable'
                  ? t('Some build details could not be read.', '部分构筑信息无法读取。', '部分構築資訊無法讀取。', '일부 빌드 정보를 읽지 못했습니다.')
                  : t('No matching builds.', '没有匹配的构筑。', '沒有符合的構築。', '일치하는 빌드가 없습니다.')} />
            </If>
          </View>}>
          {(entry: () => LibraryEntry) => <View style={{ gap: 3, paddingBottom: 4 }}>
            <Action label={entry().name} selected={entry().id === current()?.session.buildId}
              onPress={() => open(entry().id)} disabled={busy() || !!pending()} />
            <If when={entry().sourceUrl && (entry().source === 'wegame' || entry().source === 'poe-ninja')}>
              <Caption value={(entry().source === 'wegame' ? 'WeGame' : 'poe.ninja') + (sync.checking() === entry().id ? ' · …'
                : entry().sync?.pending ? t(' · Pending', ' · 待应用', ' · 待套用', ' · 대기 중')
                : entry().sync?.enabled ? t(' · Auto', ' · 自动更新', ' · 自動更新', ' · 자동') : '')} />
              <If when={sync.failure(entry())}><Caption value={sync.failure(entry()) ?? ''} color="#f6b984" /></If>
              <If when={entry().sync?.backup && entry().id !== current()?.session.buildId}>
                <Action label={t('Restore previous build', '还原更新前构筑', '還原更新前構築', '이전 빌드 복원')}
                  disabled={assistantLocked()} onPress={() => sync.change(entry(), 'restore')} />
              </If>
            </If>
          </View>}
        </List>
      </View>
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, gap: 10, padding: 12, backgroundColor: '#192536', borderRadius: 6 }}>
        <If when={object()} else={<Caption value={__SUPERPOE_NSH_TREE__
          ? t('Create or open a build to begin.', '新建或打开构筑开始。', '新增或開啟構築開始。', '빌드를 만들거나 열어 시작하세요.')
          : t('Open a build or paste a PoB Code to begin.', '打开构筑或粘贴 PoB Code 开始。', '開啟構築或貼上 PoB Code 開始。', '빌드를 열거나 PoB Code를 붙여 넣으세요.')} />}>
          <View style={row}>
            <Field label={t('Build name', '构筑名称', '構築名稱', '빌드 이름')} value={name()} onChange={name.set} disabled={busy() || !!pending()} />
            <Action label={buildRealm() === 'cn'
              ? t('Build realm: China ⇄', '构筑区服：国服 ⇄', '構築區服：國服 ⇄', '빌드 서버: 중국 ⇄')
              : t('Build realm: Global ⇄', '构筑区服：国际服 ⇄', '構築區服：國際服 ⇄', '빌드 서버: 글로벌 ⇄')}
              disabled={assistantLocked()} onPress={switchBuildRealm} />
            <Caption value={dirty() ? t('Unsaved', '未保存', '未儲存', '저장 안 됨') : t('Saved', '已保存', '已儲存', '저장됨')} />
            <Action label={saveLabel()} onPress={() => void save()} disabled={busy() || !!pending() || !dirty() || !name().trim()} />
            <Action label={t('Export .spoe…', '导出 .spoe…', '匯出 .spoe…', '.spoe 내보내기…')} onPress={exportFile} disabled={busy() || !!pending() || !name().trim()} />
            <Action label={t('Copy PoB Code', '复制 PoB Code', '複製 PoB Code', 'PoB Code 복사')} disabled={busy() || !!pending()}
              onPress={() => void fileAction(async () => {
                if (await Clipboard.writeText(object()!.toCode()) === 'failed') throw new Error('Clipboard write failed')
                message.set(t('Copied PoB Code.', '已复制 PoB Code。', '已複製 PoB Code。', 'PoB Code를 복사했습니다.'))
              })} />
            <If when={savedRevision() !== null}>
              <Action label={t('Delete build…', '删除构筑…', '刪除構築…', '빌드 삭제…')} disabled={assistantLocked()}
                onPress={() => { if (!assistantLocked()) pendingDelete.set(current()) }} />
            </If>
          </View>
          <View style={row}>
            {tabs.map(([id, label]) => <Action label={label()} onPress={() => page.set(id)} selected={page() === id} />)}
            <If when={remoteBuild()}>
              <Action label={t('Source update', '来源更新', '來源更新', '원본 업데이트')} selected={page() === 'sourceUpdate'} onPress={() => page.set('sourceUpdate')} />
            </If>
            <Action label={calculating() ? t('Calculating…', '计算中…', '計算中…', '계산 중…') : t('Calculate', '计算', '計算', '계산')}
              disabled={calculating() || busy() || !!pending()} onPress={() => { page.set('stats'); void calculate() }} />
            <If when={calcError()}>
              <Action label={t('Restart calculation', '重启计算', '重新啟動計算', '계산 다시 시작')}
                disabled={calculating() || busy() || !!pending()} onPress={() => { page.set('stats'); void calculate(true) }} />
            </If>
          </View>
          <If when={calcError()}>
            <Caption value={t('Calculation unavailable: ', '计算不可用：', '計算無法使用：', '계산할 수 없음: ') + calcError()} />
          </If>
          <If when={page() === 'equipment'}>
            <EquipmentEditor focusSlot={agentSlotFocus()} object={object()!} revision={revision()} apply={apply} reject={reportError} t={t} locked={assistantLocked()}
              result={result()} calculating={calculating()} calculate={() => void calculate()}
              replacement={__SUPERPOE_NSH_MARKET__ ? { session: current()!.session, realm: buildRealm(), name: name(), onApply: applyTrial } : undefined}
              onPrice={__SUPERPOE_NSH_MARKET__ ? checkSlotPrice : undefined}
              onFindBetter={__SUPERPOE_NSH_MARKET__ ? findBetter : undefined}
              onFavorite={__SUPERPOE_NSH_MARKET__ ? favoriteEquipment : undefined} />
          </If>
          <If when={page() === 'skills'}>
            <SkillEditor object={object()!} revision={revision()} focusGroup={agentSkillFocus()} apply={apply} t={t} locked={busy() || !!pending()} />
          </If>
          <If when={page() === 'config'}>
            <ConfigEditor object={object()!} revision={revision()} apply={apply} reject={reportError} t={t} locked={busy() || !!pending()} options={configOptions()} />
          </If>
          <If when={page() === 'stats'}>
            <If when={result()} else={<Caption value={t('No result for the current build revision.', '当前构筑版本暂无计算结果。', '目前構築版本暫無計算結果。', '현재 빌드 버전의 결과가 없습니다.')} />}>
              {stats.map(([key, label]) => <Caption value={label() + ': ' + (result()?.[key] ?? '—')} />)}
            </If>
          </If>
          <If when={page() === 'damage'}><DamageReport result={result()} session={current()!.session} revision={revision()}
            buildName={name()} locked={busy() || !!pending() || calculating()} language={language()} t={t} /></If>
          <If when={page() === 'investment'}>
            <InvestmentPage session={current()!.session} revision={revision()} buildName={name()} locked={busy() || !!pending()} t={t} />
          </If>
          <If when={__SUPERPOE_NSH_TREE__ && page() === 'tree'}>
            <TreePage focusNode={agentNodeFocus()} session={current()!.session} revision={revision()} language={language()}
              hidden={busy() || !!pending() || !!pendingImport() || !!pendingDelete() || versionPickerOpen() || minimized()} apply={apply}
              restore={(xml) => commit((session) => session.restoreXml(xml))} reject={reportError} t={t} />
          </If>
          <If when={__SUPERPOE_NSH_TREE__ && page() === 'planner'}>
            <PlannerPage session={current()!.session} revision={revision()} name={name()} sourceUrl={current()?.metadata.sourceUrl}
              language={language()} locked={assistantLocked()} t={t} runFileAction={fileAction} />
          </If>
          <If when={page() === 'sourceUpdate' && remoteBuild()}>
            <Caption value={remoteBuild()?.sourceUrl ?? ''} />
            <If when={savedRevision() !== null && activeEntry()}>
              <View style={row}>
                <Action label={activeEntry()?.sync?.enabled ? t('Disable auto-update', '关闭自动更新', '關閉自動更新', '자동 업데이트 끄기')
                  : t('Auto-update every 5 min', '每 5 分钟自动更新', '每 5 分鐘自動更新', '5분마다 자동 업데이트')}
                  disabled={assistantLocked()} selected={!!activeEntry()?.sync?.enabled} onPress={() => sync.change(activeEntry()!, 'toggle')} />
                <Action label={t('Close build', '关闭构筑', '關閉構築', '빌드 닫기')}
                  disabled={assistantLocked()} onPress={() => safeTransition(() => activate(null, true))} />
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
          </If>
        </If>
      </View>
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
    <Caption value={message() || (__SUPERPOE_NSH_WINDOWS__ ? 'Windows x64 · NSH 0.7.2' : 'macOS arm64 · NSH 0.7.2')} />
  </InterfaceViewport>
}

mount(App)
