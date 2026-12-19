import { InterfaceDialog as Dialog } from './interfaceScale'
import { cleanup, Clipboard, computed, effect, host, List, Scroll, signal, Text, View } from 'nsh'
import { Button, Menu, MenuItem } from 'nsh/base'
import { isFilterPlanDirty, planNeedsPrices, validateFilterPlan } from '@/engine/filterPlanConfig'
import { validateLiveFilterBase } from '@/engine/filterPlanPreview'
import { bytesToBase64, decodeFilterShareCode, encodeFilterShareCode } from '@/engine/filterShareCode'
import { buildFilterPlanZip, validateFilterSoundDestinations } from '@/engine/filterZip'
import type { Language } from '@/i18n/translationLoader'
import type { FilterPlan, FilterPlanItem } from '@/types/filterPlan'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, EditField, Field, row } from './controls'
import type { Translate } from './editors'
import { createLiveFilterBaseSection, LiveFilterBaseHeader } from './LiveFilterBaseHeader'
import { LiveFilterBasePicker } from './LiveFilterBasePicker'
import { createLiveFilterPalette, LiveFilterCommandButton, LiveFilterCommandPalette, type LiveFilterCommand } from './LiveFilterCommandPalette'
import { bindLiveFilterEditorShortcuts } from './LiveFilterEditorShortcuts'
import { createLiveFilterInspector, LiveFilterInspector, LiveFilterInspectorToggle } from './LiveFilterInspector'
import { LiveFilterLibraryPurpose } from './LiveFilterLibraryPurpose'
import { LiveFilterNewPlan } from './LiveFilterNewPlan'
import { LiveFilterPlanGuide, type PlanInstallBlocker } from './LiveFilterPlanGuide'
import { LiveFilterPlanRowStatus } from './LiveFilterPlanRowStatus'
import { createLiveFilterPreviewView, LiveFilterPreviewView } from './LiveFilterPreview'
import { LiveFilterRuleEditor } from './LiveFilterRuleEditor'
import { LiveFilterSkippedItemsEditor, LiveFilterSkippedSummary } from './LiveFilterItemPicker'
import { LiveFilterEditorStatusBar, LiveFilterLibraryStatusBar, LiveFilterScanCountdown } from './LiveFilterStatusBar'
import { NeverSinkPicker } from './NeverSinkPicker'
import { compileFilterPreview, createLiveFilterEditorQuote, filterWriteBlockers, freshFilterQuote, pickFilterBase, readFilterCatalog, readFilterPlan, type FilterBaseFile, type FilterInputs, type FilterPreviewResult } from './liveFilterInputs'
import { refreshPlanFilterQuote } from './liveFilterQuotes'
import type { createLiveFilterRefresh, FilterRefreshSettings } from './LiveFilterRefresh'

const planMenuItemStyle = { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 4 }
const planMenuItemActiveStyle = { backgroundColor: '#393122' }

interface PlanSummary { index: number; key: string; realm: MarketRealm; league: string; name: string; baseName: string | null; local: boolean; standalone: boolean }
interface Library { revision: number; plans: PlanSummary[]; selectedIndex: number | null }
interface PlanLibraryRow {
  key: string;
  label: string;
  accessibilityLabel?: string;
  plan: PlanSummary | null;
  onPress: () => void;
}
type DraftScope = { realm: MarketRealm } & ({ index: number } | { league: string })
type DraftDestination = { name: string } | { update: true }
interface FilterDraft { plan: PlanSummary; saved: FilterPlan; value: FilterPlan; catalog: FilterPlanItem[]; base: FilterBaseFile | null }
type DraftEditor = 'rules' | 'skipped'
interface Preview { revision: number; plan: PlanSummary; language: Language; rules: FilterPlan | null; result: FilterPreviewResult; fingerprint: string; priced: boolean }
interface Installation { id: string; path: string; name: string; planKey: string | null; refreshRealm: MarketRealm | null }
type InstalledAction = 'uninstall' | 'regenerate'
interface Confirmation { planKey?: string | null; id: string; path: string; kind: 'install' | InstalledAction; sounds: string[] }
interface PendingFileChange extends Confirmation { candidate?: Preview; uninstallPlan?: PlanSummary }

async function readInputs(plan: PlanSummary, revision: number, language: Language) {
  const input = await host.call<FilterInputs>('liveFilter.inputs', { index: plan.index, realm: plan.realm, revision })
  const catalog = await readFilterCatalog(language, freshFilterQuote(input.quote, plan.realm, plan.league))
  return { input, catalog }
}

export function LiveFilterPage(props: {
  t: Translate; realm: MarketRealm; language: Language; locked: boolean;
  league?: string; refresh: ReturnType<typeof createLiveFilterRefresh>;
}) {
  const { t } = props
  const library = signal<Library | null>(null)
  const selected = signal<number | null>(null)
  const search = signal('')
  const workspaceWidth = signal(0)
  const collapsedLeagues = signal<Record<MarketRealm, ReadonlySet<string>>>({ cn: new Set(), global: new Set() })
  const override = signal<{ plan: PlanSummary; file: FilterBaseFile } | null>(null)
  const basePicker = signal<{ plan: PlanSummary; source: 'folder' | 'neversink' } | null>(null)
  const filterDraft = signal<FilterDraft | null>(null)
  const editor = signal<DraftEditor | null>(null)
  const savedGuideOpen = signal(false)
  const rulesHelpOpen = signal(false)
  const itemPickerOpen = signal(false)
  const previewOpen = signal(false)
  const overlayOpen = () => rulesHelpOpen() || itemPickerOpen() || previewOpen() || editor() === 'skipped' || !!basePicker()
  const draft = signal<Preview | null>(null)
  const previewView = createLiveFilterPreviewView()
  const regenerationView = createLiveFilterPreviewView()
  const installations = signal<Installation[] | null>(null)
  const managing = signal<{ plan: PlanSummary; action: InstalledAction } | { plan?: undefined; action?: undefined } | null>(null)
  const confirmation = signal<PendingFileChange | null>(null)
  const deleteCandidate = signal<PlanSummary | null>(null)
  const removeFiles = signal(false)
  const renameCandidate = signal<PlanSummary | null>(null)
  const clearBaseCandidate = signal<PlanSummary | null>(null)
  const renameName = signal('')
  const notice = signal('')
  const copied = signal(false)
  const importOpen = signal(false)
  const importCode = signal('')
  const importName = signal('')
  const importLeague = signal('')
  const newPlan = signal<{ realm: MarketRealm; initialLeague: string; catalog: FilterPlanItem[] } | null>(null)
  const saveMode = signal<'copy' | 'update' | null>(null)
  const saveName = signal('')
  const updatingDraft = () => saveMode() === 'update'
  const working = signal(false)
  const error = signal('')
  const showDirectorySettings = signal(false)
  const filterDirectory = signal<string | null>(null)
  const refreshSettings = props.refresh.settings
  const showRefreshSettings = signal(false)
  const refreshPaused = () => refreshSettings()?.paused[props.realm] === true
  const scanState = () => props.refresh.scanState[props.realm]()
  const pausedLabel = () => t('Automatic refresh paused for this realm.', '该区服的自动刷新已暂停。', '該區服的自動重新整理已暫停。', '해당 서버의 자동 새로고침이 일시 중지되었습니다.')
  const locked = () => props.locked || working()
  const hasPendingAction = () => !!confirmation() || !!deleteCandidate() || !!renameCandidate() || !!clearBaseCandidate()
    || importOpen() || !!saveMode() || !!newPlan()
  const navigationLocked = () => locked() || hasPendingAction()
  let mounted = true
  cleanup(() => {
    mounted = false
    const pending = confirmation()
    if (pending) void cancelConfirmation(pending).catch(() => {})
  })
  const plans = computed(() => library()?.plans.filter(plan => plan.realm === props.realm) ?? [])
  const installedPlans = computed(() => {
    const keys = new Set(plans().map(plan => plan.key))
    return installations()?.filter(entry => entry.planKey !== null && keys.has(entry.planKey)) ?? []
  })
  const installationsByPlan = computed(() => {
    const groups = new Map<string, Installation[]>()
    for (const entry of installedPlans()) {
      const key = entry.planKey!
      const group = groups.get(key)
      if (group) group.push(entry)
      else groups.set(key, [entry])
    }
    return groups
  })
  const deletionFiles = computed(() => installationsByPlan().get(deleteCandidate()?.key ?? '') ?? [])
  const managedInstallations = computed(() => {
    const target = managing()?.plan
    return target ? installationsByPlan().get(target.key) ?? [] : installations() ?? []
  })
  const installedCount = computed(() => installations() && library() ? installationsByPlan().size : null)
  const plan = computed(() => plans().find(item => item.index === selected()) ?? plans()[0])
  const matchingPlans = computed(() => {
    const query = search().trim().toLocaleLowerCase()
    const realmPlans = plans()
    return query ? realmPlans.filter(item => item.name.toLocaleLowerCase().includes(query)) : realmPlans
  })
  const selectedPlanHidden = computed(() => {
    const current = plan()
    return !!current && (collapsedLeagues()[props.realm].has(current.league) || !matchingPlans().includes(current))
  })
  const planRows = computed(() => {
    const realm = props.realm
    const collapsed = collapsedLeagues()[realm]
    const groups = new Map<string, PlanSummary[]>()
    for (const item of matchingPlans()) {
      const group = groups.get(item.league)
      if (group) group.push(item)
      else groups.set(item.league, [item])
    }

    const rows: PlanLibraryRow[] = []
    for (const [league, group] of [...groups].sort(([left], [right]) => left.localeCompare(right))) {
      const closed = collapsed.has(league)
      const heading = `${league} (${group.length})`
      rows.push({
        key: `league:${realm}:${league}`,
        label: `${closed ? '▸' : '▾'} ${heading}`,
        accessibilityLabel: closed
          ? t(`Expand ${heading}`, `展开 ${heading}`, `展開 ${heading}`, `${heading} 펼치기`)
          : t(`Collapse ${heading}`, `折叠 ${heading}`, `摺疊 ${heading}`, `${heading} 접기`),
        plan: null,
        onPress: () => toggleLeague(realm, league),
      })
      if (closed) continue
      for (const item of group) {
        rows.push({
          key: `plan:${item.key}`,
          label: `${item.name} · ${item.league}`,
          plan: item,
          onPress: () => selectPlan(item.index),
        })
      }
    }
    return rows
  })
  const activeBasePicker = computed(() => {
    const picker = basePicker()
    return picker?.plan === plan() ? picker : null
  })
  const pickingBase = () => !!activeBasePicker()
  const edited = computed(() => {
    const value = filterDraft()
    return value && value.plan === plan() ? value : null
  })
  const editingRules = () => (editor() === 'rules' || editor() === 'skipped') && edited()
  const palette = createLiveFilterPalette(() => !!library() && !navigationLocked() && !pickingBase() && !managing() && !overlayOpen())
  const editorScope = computed(() => editor() && !newPlan() && !managing() ? edited()?.plan : undefined)
  const editorQuote = createLiveFilterEditorQuote(editorScope, props.refresh.quoteRevision)
  const refreshEstimate = signal<{ realm: MarketRealm; entries: Installation[]; settings: FilterRefreshSettings; deadlines: ReadonlyMap<string, number> } | null>(null)
  const refreshSchedule = computed(() => {
    const estimate = refreshEstimate()
    return estimate?.realm === props.realm && estimate.settings === refreshSettings() && estimate.entries === installedPlans()
      ? estimate.deadlines : null
  })
  const nextRefreshAt = computed(() => {
    const schedule = refreshSchedule()
    return schedule?.size ? Math.min(...schedule.values()) : null
  })
  const deadlinesByPlan = computed(() => {
    const schedule = refreshSchedule()
    const deadlines = new Map<string, number>()
    if (!schedule) return deadlines
    for (const entry of installedPlans()) {
      const at = schedule.get(entry.id)
      const key = entry.planKey!
      if (at !== undefined) deadlines.set(key, Math.min(deadlines.get(key) ?? Infinity, at))
    }
    return deadlines
  })
  effect(() => {
    const realm = props.realm, settings = refreshSettings(), entries = installedPlans()
    const ids = new Set(entries.filter(entry => entry.refreshRealm === realm).map(entry => entry.id))
    if (newPlan() || editorScope() || !settings || settings.paused[realm] || !ids.size) {
      refreshEstimate.set(null)
      return
    }
    if (scanState()?.nextAt === null) return
    props.refresh.quoteRevision()
    let active = true
    cleanup(() => { active = false })
    void props.refresh.readRefreshSchedule(realm, ids).then(deadlines => {
      if (active) refreshEstimate.set({ realm, entries, settings, deadlines })
    }).catch(() => {
      if (active) refreshEstimate.set(null)
    })
  })
  const editorShortcuts = () => !!editorScope() && !navigationLocked() && !pickingBase() && !palette.open() && !overlayOpen()
  bindLiveFilterEditorShortcuts(editorShortcuts, requestDraftSave, generate)
  const inspectorAvailable = () => !!newPlan() || (!managing() && !hasPendingAction() && !!library())
  const inspector = createLiveFilterInspector(() => !props.locked && inspectorAvailable() && !palette.open() && !overlayOpen())
  const showingPlanLibrary = computed(() => !!library() && !managing() && !hasPendingAction() && !editorScope())
  const rowTime = signal(Date.now())
  effect(() => {
    if (!showingPlanLibrary()) return
    rowTime.set(Date.now())
    const timer = setInterval(() => rowTime.set(Date.now()), 1000)
    cleanup(() => clearInterval(timer))
  })
  const rowRefreshStatus = computed(() => {
    const active = props.refresh.refreshing(), status = props.refresh.status(), paused = refreshPaused()
    return new Map([...installationsByPlan()].map(([key, entries]) => {
      const failure = entries.map(entry => status[entry.id]).find(outcome => outcome && 'error' in outcome)
      return [key, {
        refreshing: !paused && entries.some(entry => active.has(entry.id)),
        paused: paused && entries.some(entry => entry.refreshRealm === props.realm),
        error: failure && 'error' in failure ? failure.error : undefined,
      }]
    }))
  })
  const fileUpdate = signal<{ realm: MarketRealm; revision: number; entries: Installation[]; times: Record<string, number | null> } | null>(null)
  const fileUpdatedTimes = computed(() => {
    const update = fileUpdate()
    return update?.realm === props.realm && update.revision === library()?.revision && update.entries === installedPlans()
      ? update.times : null
  })
  effect(() => {
    const realm = props.realm, revision = library()?.revision, entries = installedPlans()
    if (!showingPlanLibrary() || revision === undefined || !entries.length) {
      fileUpdate.set(null)
      return
    }
    if (scanState()?.nextAt === null) return
    const installed = installationsByPlan()
    const indices = new Set<number>()
    for (const row of planRows()) {
      if (row.plan && installed.has(row.plan.key)) indices.add(row.plan.index)
    }
    const selected = plan()
    if (inspector.open() && selected && installed.has(selected.key)) indices.add(selected.index)
    if (!indices.size) return

    let active = true
    cleanup(() => { active = false })
    void host.call<Record<string, number | null>>('liveFilter.planFileUpdatedTimes', { indices: [...indices], realm, revision })
      .then(times => {
        if (active) fileUpdate.set({ realm, revision, entries, times })
      }).catch(() => {
        if (active) fileUpdate.set(null)
      })
  })
  const baseSection = createLiveFilterBaseSection(t)
  const replacement = computed(() => {
    const value = override()
    return value && value.plan === plan() ? value.file : null
  })
  const editorBase = () => replacement() ?? edited()?.base ?? null
  const canEditSkipped = () => {
    const current = edited(), summary = plan()
    return current ? !current.value.standalone && !!editorBase()
      : !!summary && !summary.standalone && !!(replacement() ?? summary.baseName)
  }
  const preview = computed(() => {
    const value = draft()
    return value && value.plan === plan() && value.revision === library()?.revision && value.language === props.language
      && value.rules === (edited()?.value ?? null) ? value.result : null
  })
  effect(() => { if (!preview()) previewOpen.set(false) })
  const previewBlockers = computed(() => {
    const result = preview()?.planPreview
    return result ? filterWriteBlockers(result) : []
  })
  const installable = () => !!preview() && !previewBlockers().length && !edited() && !replacement()
  const hasRowInstall = (target: PlanSummary) => installations() !== null && !installationsByPlan().has(target.key)
  const savedGuideTarget = () => {
    const target = editorScope()
    return target?.local && !pickingBase() && hasRowInstall(target) ? target : undefined
  }
  const savedGuideDirty = computed(() => {
    const current = edited()
    return !!current && (!!replacement() || (current.value !== current.saved && isFilterPlanDirty(current.value, current.saved)))
  })
  function savedGuideInstallBlocker(): PlanInstallBlocker | undefined {
    const current = edited()
    if (!current) return
    if (savedGuideDirty()) return 'unsaved'
    if (!current.saved.standalone && !current.base) return 'base'
    if (planNeedsPrices(current.saved) && !freshFilterQuote(editorQuote(), current.plan.realm, current.plan.league)) return 'quotes'
  }
  const rowInstallLocked = (target: PlanSummary) => navigationLocked() || pickingBase()
    || (plan() === target && (!!edited() || !!replacement()))
  const fileChangePlan = () => confirmation()?.candidate?.plan ?? confirmation()?.uninstallPlan
  const regenerationPreview = () => confirmation()?.kind === 'regenerate' ? confirmation()?.candidate : undefined
  const regeneratingPath = () => managing()?.action === 'regenerate'
  const planScopeLabel = (target: PlanSummary) => `${target.name} · ${target.realm === 'cn'
    ? t('China realm', '国服', '國服', '중국 서버') : t('Global realm', '国际服', '國際服', '글로벌 서버')} · ${target.league}`

  const commands = computed((): LiveFilterCommand[] => {
    const group = t('Plan', '方案', '方案', '계획')
    if (editor() && edited()) {
      const editGroup = t('Edit', '编辑', '編輯', '편집')
      const entries: LiveFilterCommand[] = [
        { id: 'save', label: t('Save plan', '保存方案', '儲存方案', '계획 저장'), group, run: requestDraftSave },
        { id: 'preview', label: t('Generate preview', '生成预览', '產生預覽', '미리보기 생성'), group, run: generate },
        { id: 'back', label: t('Back to library', '返回方案库', '返回方案庫', '계획 목록으로'), group, run: () => editor.set(null) },
        baseSection.command(),
      ]
      if (editor() !== 'rules') entries.push({ id: 'rules', label: t('Edit rules', '编辑规则', '編輯規則', '규칙 편집'), group: editGroup, run: () => editDraft('rules') })
      if (editor() !== 'skipped' && canEditSkipped()) entries.push({ id: 'skipped', label: t('Edit skipped items', '编辑跳过物品', '編輯跳過物品', '건너뛸 아이템 편집'), group: editGroup, run: () => editDraft('skipped') })
      return entries
    }

    const openPlan = t('Open plan', '打开方案', '開啟方案', '계획 열기')
    const current = plan()
    const entries: LiveFilterCommand[] = [
      { id: 'new', label: t('New plan', '新建方案', '新建方案', '새 계획'), group, run: openNewPlan },
      { id: 'import', label: t('Import share code', '导入分享码', '匯入分享碼', '공유 코드 가져오기'), group, run: openShareImport },
    ]
    if (current) entries.push({ id: 'refresh', label: t('Refresh quotes', '刷新行情', '重新整理行情', '시세 새로 고침'),
      group: t('Market', '行情', '行情', '시세'), detail: current.league, run: refreshQuotes })
    return entries.concat(plans().map(item => ({ id: `open-${item.index}`, label: `${openPlan}：${item.name}`, group: openPlan,
      keywords: item.league, detail: item.league, run: () => openPlanEditor(item) })))
  })

  function resetPreview() {
    previewOpen.set(false)
    draft.set(null)
    previewView.reset()
    copied.set(false)
  }

  function resetSelection() {
    selected.set(null)
    if (managing()?.plan) managing.set(null)
    override.set(null)
    basePicker.set(null)
    newPlan.set(null)
    deleteCandidate.set(null)
    renameCandidate.set(null)
    clearBaseCandidate.set(null)
    discardDraft()
  }

  function discardDraft() {
    filterDraft.set(null)
    editor.set(null)
    savedGuideOpen.set(false)
    saveMode.set(null)
    error.set('')
    resetPreview()
  }

  async function run(action: () => Promise<void>) {
    if (locked()) return
    working.set(true)
    error.set('')
    notice.set('')
    try { await action() } catch (cause) {
      if (mounted) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (mounted) working.set(false)
    }
  }

  async function readLibrary(pick: boolean) {
    const next = await host.call<Library | null>('liveFilter.library', { pick }, { timeout: 0 })
    if (!mounted || !next) return
    resetSelection()
    library.set(next)
    await readInstallations()
  }

  function toggleDirectorySettings() {
    const open = !showDirectorySettings()
    showDirectorySettings.set(open)
    if (open) void run(async () => {
      const folder = await host.call<string | null>('liveFilter.readDirectory')
      if (mounted) filterDirectory.set(folder)
    })
  }

  function updateFilterDirectory(choose: boolean) {
    void run(async () => {
      const folder = await host.call<string | null>(choose ? 'liveFilter.chooseDirectory' : 'liveFilter.resetDirectory', {}, { timeout: 0 })
      if (mounted && (!choose || folder !== null)) filterDirectory.set(folder)
    })
  }

  let loadingStarted = false
  effect(() => {
    if (loadingStarted || locked()) return
    loadingStarted = true
    void run(() => readLibrary(false))
  })

  function toggleRefreshPause() {
    const realm = props.realm
    const paused = !refreshPaused()
    void run(() => props.refresh.setPaused(realm, paused))
  }

  function refreshQuotes() {
    const current = plan(), revision = library()?.revision
    if (!current || revision === undefined) return
    const active = () => mounted && plan() === current && library()?.revision === revision
    const { index, realm, league } = current
    void run(async () => {
      await refreshPlanFilterQuote({ index, realm, league, revision }, active)
      props.refresh.quotesChanged()
      if (active()) notice.set(`${t('Quotes refreshed', '行情已刷新', '行情已更新', '시세 새로 고침 완료')} · ${league}`)
    })
  }

  function applyRefreshInterval(value: string) {
    void run(async () => {
      const minutes = Number(value)
      if (!/^\d+$/.test(value.trim()) || minutes < 1 || minutes > 1440) {
        throw new Error(t('Enter a whole number from 1 to 1440 minutes.', '请输入 1 到 1440 之间的整数分钟。', '請輸入 1 到 1440 之間的整數分鐘。', '1~1440 사이의 정수 분을 입력하세요.'))
      }
      await props.refresh.setInterval(minutes)
    })
  }

  function toggleLeague(realm: MarketRealm, league: string) {
    const current = collapsedLeagues()
    const next = new Set(current[realm])
    if (!next.delete(league)) next.add(league)
    collapsedLeagues.set({ ...current, [realm]: next })
  }

  function selectPlan(index: number) {
    if (locked() || index === plan()?.index) return
    resetSelection()
    selected.set(index)
  }

  function usePreviewBase(current: PlanSummary, base: FilterBaseFile) {
    if (!mounted || plan() !== current) return
    override.set({ plan: current, file: base })
    resetPreview()
  }

  function pickBase() {
    const current = plan()
    if (!current) return
    void run(async () => {
      const base = await pickFilterBase()
      if (base) usePreviewBase(current, base)
    })
  }

  function restoreSavedBase() {
    override.set(null)
    if (editor() === 'skipped' && !canEditSkipped()) editor.set(null)
    resetPreview()
  }

  function openBaseClear() {
    const current = plan()
    if (!current?.local || !current.baseName || navigationLocked() || pickingBase()) return
    error.set('')
    notice.set('')
    clearBaseCandidate.set(current)
  }

  function confirmBaseClear() {
    const target = clearBaseCandidate(), revision = library()?.revision
    if (!target || plan() !== target || revision === undefined) return
    void run(async () => {
      const next = await host.call<Library>('liveFilter.clearBase', { index: target.index, realm: target.realm, revision }, { timeout: 0 })
      if (!mounted) return
      const currentDraft = edited()
      if (currentDraft) filterDraft.set({ ...currentDraft, base: null })
      restoreSavedBase()
      keepSelectedPlan(next, target, revision)
      clearBaseCandidate.set(null)
      notice.set(t('Saved base filter cleared.', '已清除基础过滤器。', '已清除基礎過濾器。', '저장된 기본 필터를 지웠습니다.'))
    })
  }

  function openBasePicker(source: 'folder' | 'neversink') {
    const current = plan()
    if (current) basePicker.set({ plan: current, source })
  }

  function usePickedBase(base: FilterBaseFile) {
    const picker = activeBasePicker()
    if (picker) usePreviewBase(picker.plan, base)
    basePicker.set(null)
  }

  function openNewPlan() {
    const realm = props.realm, initialLeague = props.league || plan()?.league || '', language = props.language
    void run(async () => {
      const catalog = await readFilterCatalog(language)
      if (mounted && props.realm === realm) newPlan.set({ realm, initialLeague, catalog })
    })
  }

  function openPlanEditor(target: PlanSummary) {
    if (!showingPlanLibrary() || navigationLocked() || pickingBase() || !plans().includes(target)) return
    selectPlan(target.index)
    editDraft('rules', target)
  }

  function openRowInstallPreview(target: PlanSummary) {
    if (!showingPlanLibrary() || rowInstallLocked(target) || !hasRowInstall(target) || !plans().includes(target)) return
    selectPlan(target.index)
    generatePreview(target)
  }

  function openGuideInstallPreview() {
    const target = savedGuideTarget()
    if (!target || navigationLocked() || savedGuideInstallBlocker()) return
    // The draft is clean; hand off to the library's preview of the saved plan.
    discardDraft()
    openRowInstallPreview(target)
  }

  function editDraft(section: DraftEditor, current = plan()) {
    const revision = library()?.revision
    if (locked() || !current || revision === undefined) return
    if (section === 'skipped' && !canEditSkipped()) return
    if (edited()?.plan === current) {
      editor.set(section)
      return
    }
    const language = props.language
    void run(async () => {
      const { input, catalog } = await readInputs(current, revision, language)
      if (!mounted || plan() !== current || library()?.revision !== revision) return
      const base = input.base !== null && current.baseName ? { name: current.baseName, text: input.base } : null
      const value = readFilterPlan(input, catalog)
      if (section === 'skipped') {
        if (value.standalone) throw new Error(t('This plan uses custom rules only.', '此方案仅使用自定义规则。', '此方案僅使用自訂規則。', '이 계획은 사용자 규칙만 사용합니다.'))
        if (!replacement() && !base) throw new Error(input.baseError ?? t('Choose a base filter first.', '请先选择基础过滤器。', '請先選擇基礎篩選器。', '기본 필터를 먼저 선택하세요.'))
      }
      savedGuideOpen.set(false)
      filterDraft.set({ plan: current, saved: value, value, catalog, base })
      resetPreview()
      editor.set(section)
    })
  }

  function changeDraft(patch: Partial<Pick<FilterPlan, 'rules' | 'excluded'>>) {
    const current = edited()
    if (locked() || !current) return
    filterDraft.set({ ...current, value: { ...current.value, ...patch } })
    error.set('')
    resetPreview()
  }

  function openDraftSave(mode: 'copy' | 'update') {
    const current = edited()
    if (!current || navigationLocked() || pickingBase() || (mode === 'update' && !current.plan.local)) return
    saveName.set('')
    error.set('')
    notice.set('')
    saveMode.set(mode)
  }

  function requestDraftSave() {
    const current = edited()
    if (current) openDraftSave(current.plan.local ? 'update' : 'copy')
  }

  function saveDraft() {
    const current = edited()
    if (!current || !saveMode()) return
    const destination: DraftDestination = updatingDraft() ? { update: true } : { name: saveName() }
    void run(() => persistDraft({ index: current.plan.index, realm: current.plan.realm }, current.value, editorBase(), destination))
  }

  async function persistDraft(scope: DraftScope, value: FilterPlan, picked: FilterBaseFile | null, destination: DraftDestination) {
    const revision = library()?.revision
    if (revision === undefined) return
    const plan = validateFilterPlan(value)
    const base = plan.standalone ? null : picked
    const updating = 'update' in destination
    if (!updating && !plan.standalone && !base) {
      throw new Error(t('Choose a base filter before saving this draft.', '请先选择基础过滤器再保存草稿。', '請先選擇基礎過濾器再儲存草稿。', '초안을 저장하기 전에 기본 필터를 선택하세요.'))
    }
    if (base) validateLiveFilterBase(base.text)
    const request = { ...scope, revision, plan, base }
    const next = updating
      ? await host.call<Library>('liveFilter.updateDraft', request, { timeout: 0 })
      : await host.call<Library>('liveFilter.saveDraft', { ...request, name: destination.name.trim() }, { timeout: 0 })
    if (!mounted) return
    resetSelection()
    library.set(next)
    selected.set(next.selectedIndex)
    notice.set(updating
      ? t('NSH filter plan updated.', '已更新 NSH 过滤器方案。', '已更新 NSH 過濾器方案。', 'NSH 필터 계획을 업데이트했습니다.')
      : 'index' in scope
        ? t('Filter draft saved as an NSH plan.', '草稿已另存到 NSH 方案库。', '草稿已另存到 NSH 方案庫。', '초안을 NSH 계획으로 저장했습니다.')
        : t('New NSH filter plan saved.', '已保存新的 NSH 过滤器方案。', '已儲存新的 NSH 過濾器方案。', '새 NSH 필터 계획을 저장했습니다.'))
  }

  function openPlanRename(target = plan()) {
    if (!target?.local || navigationLocked() || pickingBase() || !plans().includes(target)) return
    error.set('')
    notice.set('')
    renameName.set(target.name)
    renameCandidate.set(target)
  }

  function confirmPlanRename() {
    const target = renameCandidate(), current = plan(), revision = library()?.revision, name = renameName().trim()
    if (!current || !target || !plans().includes(target) || revision === undefined || !name || name === target.name) return
    void run(async () => {
      const next = await host.call<Library>('liveFilter.renamePlan', { index: target.index, realm: target.realm, revision, name }, { timeout: 0 })
      if (!mounted) return
      keepSelectedPlan(next, current, revision)
      renameCandidate.set(null)
      notice.set(t('NSH filter plan renamed.', '已重命名 NSH 过滤器方案。', '已重新命名 NSH 過濾器方案。', 'NSH 필터 계획 이름을 변경했습니다.'))
    })
  }

  function duplicatePlan(target = plan()) {
    const current = plan(), revision = library()?.revision, language = props.language
    if (!current || !target?.local || revision === undefined || navigationLocked() || pickingBase() || !plans().includes(target)) return
    void run(async () => {
      const copy = await host.call<{ library: Library; name: string }>('liveFilter.duplicatePlan', {
        index: target.index, realm: target.realm, revision, language,
      }, { timeout: 0 })
      if (!mounted) return
      keepSelectedPlan(copy.library, current, revision)
      notice.set(t('NSH filter plan copied: ', '已复制 NSH 方案：', '已複製 NSH 方案：', 'NSH 필터 계획 복사 완료: ') + copy.name)
    })
  }

  function keepSelectedPlan(next: Library, current: PlanSummary, revision: number) {
    const updated = next.plans.find(item => item.key === current.key)
    if (updated) {
      const currentDraft = edited(), currentBase = replacement(), currentPreview = draft()
      if (currentDraft) filterDraft.set({ ...currentDraft, plan: updated })
      if (currentBase) override.set({ plan: updated, file: currentBase })
      if (currentPreview?.plan === current && currentPreview.revision === revision) {
        draft.set({ ...currentPreview, plan: updated, revision: next.revision })
      }
    }
    library.set(next)
    selected.set(updated?.index ?? next.selectedIndex)
  }

  function openPlanDeletion(target = plan()) {
    if (!target?.local || navigationLocked() || pickingBase() || !plans().includes(target)) return
    error.set('')
    notice.set('')
    removeFiles.set(false)
    deleteCandidate.set(target)
  }

  function confirmPlanDeletion() {
    const target = deleteCandidate(), current = plan(), revision = library()?.revision
    if (!target?.local || !current || !plans().includes(target) || revision === undefined) return
    void run(async () => {
      if (removeFiles()) {
        const entries = deletionFiles()
        for (const entry of entries) {
          const pending = await host.call<Confirmation>('liveFilter.prepareUninstall', { id: entry.id })
          try {
            if (!mounted || deleteCandidate() !== target || props.realm !== target.realm || library()?.revision !== revision) return
            if (pending.kind !== 'uninstall' || pending.path !== entry.path || pending.planKey !== target.key) {
              throw new Error(t('The installation changed. Select it again.', '安装记录已变化，请重新选择。', '安裝記錄已變更，請重新選取。', '설치 기록이 변경되었습니다. 다시 선택하세요.'))
            }
            const records = await host.call<Installation[]>('liveFilter.confirm', { id: pending.id })
            if (!mounted) return
            installations.set(records)
          } finally { await cancelConfirmation(pending).catch(() => {}) }
        }
        if (!mounted || deleteCandidate() !== target || props.realm !== target.realm || library()?.revision !== revision) return
      }
      const next = await host.call<Library>('liveFilter.deletePlan', { index: target.index, realm: target.realm, revision }, { timeout: 0 })
      if (!mounted) return
      if (target === current) {
        resetSelection()
        library.set(next)
      } else {
        keepSelectedPlan(next, current, revision)
        deleteCandidate.set(null)
      }
      notice.set(t('NSH filter plan deleted.', '已删除 NSH 过滤器方案。', '已刪除 NSH 過濾器方案。', 'NSH 필터 계획을 삭제했습니다.'))
    })
  }

  async function compile(current: PlanSummary, revision: number, language: Language, rules: FilterPlan | null,
    options: { picked?: FilterBaseFile | null; pricedQuotesOnly?: boolean } = {}) {
    const { input, catalog } = await readInputs(current, revision, language)
    const validated = rules ? validateFilterPlan(rules) : readFilterPlan(input, catalog)
    const compiled = compileFilterPreview(validated, catalog, current, {
      base: options.picked?.text ?? input.base, baseName: options.picked?.name ?? current.baseName,
      baseError: input.baseError, quote: input.quote, pricedQuotesOnly: options.pricedQuotesOnly,
    }, t)
    return { ...compiled, fingerprint: input.fingerprint }
  }

  function generate() {
    const current = plan()
    if (current) generatePreview(current)
  }

  function generatePreview(current: PlanSummary) {
    const revision = library()?.revision, language = props.language
    if (navigationLocked() || pickingBase() || plan() !== current || revision === undefined) return
    const picked = editorBase()
    const rules = edited()?.value ?? null
    resetPreview()
    void run(async () => {
      const compiled = await compile(current, revision, language, rules, { picked })
      if (!mounted || plan() !== current || library()?.revision !== revision) return
      draft.set({ revision, plan: current, language, rules, ...compiled })
      previewOpen.set(true)
    })
  }

  async function copyText(text: string, isCurrent = () => mounted) {
    // Windows can temporarily refuse a write while another process has the clipboard open.
    for (let attempt = 0; attempt < 8; attempt++) {
      if (attempt) await new Promise<void>(resolve => { setTimeout(resolve, 25) })
      if (!mounted || !isCurrent()) return false
      if (await Clipboard.writeText(text) !== 'failed') return true
    }
    return false
  }

  function copy() {
    void run(async () => {
      const value = preview()?.planPreview
      if (!value || value.unsafe.length) return
      if (!await copyText(value.text)) throw new Error('Clipboard write failed')
      if (mounted) copied.set(true)
    })
  }

  function copyPlanShareCode(target = plan()) {
    const revision = library()?.revision, language = props.language
    if (!target || revision === undefined || navigationLocked() || pickingBase() || !plans().includes(target)) return
    void run(async () => {
      const { input, catalog } = await readInputs(target, revision, language)
      if (!mounted || library()?.revision !== revision || !plans().includes(target)) return
      const code = encodeFilterShareCode(target.name, readFilterPlan(input, catalog))
      if (!await copyText(code)) {
        throw new Error(t('Could not copy the share code.', '无法复制分享码。', '無法複製分享碼。', '공유 코드를 복사할 수 없습니다.'))
      }
      if (mounted) notice.set(t('Share code copied.', '分享码已复制。', '分享碼已複製。', '공유 코드를 복사했습니다.'))
    })
  }

  function exportZip(target = plan()) {
    const revision = library()?.revision, language = props.language
    if (!target || revision === undefined || navigationLocked() || pickingBase() || !plans().includes(target)) return
    void run(async () => {
      const { result } = await compile(target, revision, language, null, { pricedQuotesOnly: true })
      if (!mounted || library()?.revision !== revision || !plans().includes(target)) return
      const { sounds, text } = result.planPreview
      const blockers = filterWriteBlockers(result.planPreview)
      if (blockers.length) throw new Error(blockers.join('\n'))
      validateFilterSoundDestinations(target.name, sounds)
      const archive = bytesToBase64(buildFilterPlanZip(target.name, text))
      const saved = await host.call<boolean>('liveFilter.exportZip', { index: target.index, realm: target.realm, revision, archive, sounds }, { timeout: 0 })
      if (saved && mounted) notice.set(t('Filter ZIP saved.', '已保存过滤器 ZIP。', '已儲存過濾器 ZIP。', '필터 ZIP을 저장했습니다.'))
    })
  }

  function openShareImport() {
    importCode.set('')
    importName.set('')
    importLeague.set(plan()?.league ?? '')
    error.set('')
    notice.set('')
    importOpen.set(true)
  }

  function importShare() {
    const revision = library()?.revision, realm = props.realm
    if (revision === undefined) return
    void run(async () => {
      const { name, plan: imported } = decodeFilterShareCode(importCode())
      const next = await host.call<Library>('liveFilter.importShare', {
        revision, realm, name: importName().trim() || name, league: importLeague().trim(), plan: imported,
      })
      if (!mounted) return
      resetSelection()
      library.set(next)
      selected.set(next.selectedIndex)
      importOpen.set(false)
      importCode.set('')
      notice.set(t('Filter plan imported into NSH.', '已导入到 NSH 方案库。', '已匯入 NSH 方案庫。', 'NSH에 필터 계획을 가져왔습니다.'))
    })
  }

  async function readInstallations() {
    try {
      const records = await host.call<Installation[]>('liveFilter.listInstallations')
      if (mounted) installations.set(records)
    } catch (cause) {
      if (mounted) installations.set(null)
      throw cause
    }
  }

  function showInstalled() {
    void run(async () => {
      await readInstallations()
      if (!mounted) return
      basePicker.set(null)
      managing.set({})
    })
  }

  function refreshLabel(item: Installation) {
    if (item.refreshRealm && refreshSettings()?.paused[item.refreshRealm]) {
      return pausedLabel()
    }
    const state = props.refresh.status()[item.id]
    if (!state) return ''
    if ('error' in state) return `${t('Refresh skipped: ', '跳过自动刷新：', '略過自動更新：', '자동 갱신 건너뜀: ')}${state.error}`
    return `${t('Last quote applied: ', '最近应用报价：', '最近套用報價：', '마지막 적용 시세: ')}${state.updatedAt}`
  }

  const cancelConfirmation = (pending: Confirmation) => host.call('liveFilter.cancel', { id: pending.id })

  function savedPreviewArgs(candidate: Preview) {
    const { index, realm, league } = candidate.plan
    return { index, realm, league, revision: candidate.revision, fingerprint: candidate.fingerprint,
      quotedAt: candidate.priced ? candidate.result.quotedAt : undefined }
  }

  function prepareInstall() {
    const candidate = draft()
    if (!candidate || !installable()) return
    void run(async () => {
      validateFilterSoundDestinations(candidate.plan.name, candidate.result.planPreview.sounds)
      const pending = await host.call<Confirmation | null>('liveFilter.prepareInstall', {
        ...savedPreviewArgs(candidate), text: candidate.result.planPreview.text,
      }, { timeout: 0 })
      if (!pending) return
      if (!mounted || !installable() || draft() !== candidate) await cancelConfirmation(pending)
      else confirmation.set({ ...pending, candidate })
    })
  }

  function openRowFileChange(target: PlanSummary, action: InstalledAction) {
    if (!showingPlanLibrary() || navigationLocked() || pickingBase() || !plans().includes(target)) return
    const entries = installationsByPlan().get(target.key)
    if (!entries?.length) return
    if (entries.length > 1) managing.set({ plan: target, action })
    else if (action === 'regenerate') prepareRegeneration(entries[0], target)
    else prepareUninstall(entries[0], target)
  }

  function prepareRegeneration(entry: Installation, target: PlanSummary) {
    const revision = library()?.revision, language = props.language
    const active = () => mounted && plans().includes(target) && entry.planKey === target.key
      && library()?.revision === revision && props.language === language
    if (navigationLocked() || revision === undefined || !active()) return
    void run(async () => {
      const compiled = await compile(target, revision, language, null, { pricedQuotesOnly: true })
      if (!active()) return
      const blockers = filterWriteBlockers(compiled.result.planPreview)
      if (blockers.length) throw new Error(blockers.join('\n'))
      const candidate = { plan: target, revision, language, rules: null, ...compiled }
      const pending = await host.call<Confirmation>('liveFilter.prepareRegenerate', {
        ...savedPreviewArgs(candidate), id: entry.id, text: candidate.result.planPreview.text,
      })
      if (!active()) {
        await cancelConfirmation(pending)
        return
      }
      if (pending.kind !== 'regenerate' || pending.path !== entry.path) {
        await cancelConfirmation(pending)
        throw new Error(t('The installation changed. Select it again.', '安装记录已变化，请重新选择。', '安裝記錄已變更，請重新選擇。', '설치 기록이 변경되었습니다. 다시 선택하세요.'))
      }
      regenerationView.reset()
      confirmation.set({ ...pending, candidate })
    })
  }

  function prepareUninstall(entry: Installation, target?: PlanSummary) {
    const active = () => !target || (plans().includes(target) && entry.planKey === target.key)
    if (navigationLocked() || !active()) return
    void run(async () => {
      const pending = await host.call<Confirmation>('liveFilter.prepareUninstall', { id: entry.id })
      if (!mounted || !active()) {
        await cancelConfirmation(pending)
        return
      }
      if (pending.kind !== 'uninstall' || pending.path !== entry.path || (target && pending.planKey !== target.key)) {
        await cancelConfirmation(pending)
        throw new Error(t('The installation changed. Select it again.', '安装记录已变化，请重新选择。', '安裝記錄已變更，請重新選擇。', '설치 기록이 변경되었습니다. 다시 선택하세요.'))
      }
      confirmation.set({ ...pending, uninstallPlan: target })
    })
  }

  function cancelFileChange() {
    const pending = confirmation()
    if (!pending) return
    void run(async () => {
      await cancelConfirmation(pending)
      if (mounted) confirmation.set(null)
    })
  }

  function confirmFileChange() {
    const pending = confirmation()
    if (!pending) return
    void run(async () => {
      try {
        if (pending.uninstallPlan && !plans().includes(pending.uninstallPlan)) return
        const regenerating = pending.kind === 'regenerate'
        if (pending.kind !== 'uninstall') {
          const candidate = pending.candidate
          const active = () => candidate && plans().includes(candidate.plan) && library()?.revision === candidate.revision
            && props.language === candidate.language && (regenerating || (draft() === candidate && installable()))
          const current = candidate && active() ? await compile(candidate.plan, candidate.revision, candidate.language, null, { pricedQuotesOnly: regenerating }) : null
          if (!mounted) return
          if (!candidate || !current || !active() || filterWriteBlockers(current.result.planPreview).length
            || current.fingerprint !== candidate.fingerprint || current.result.planPreview.text !== candidate.result.planPreview.text
            || current.result.quotedAt !== candidate.result.quotedAt) {
            if (regenerating) {
              throw new Error(t('The preview changed. Regenerate it before updating.', '预览已变化，请重新生成后再更新。', '預覽已變更，請重新產生後再更新。', '미리보기가 변경되었습니다. 다시 생성한 후 업데이트하세요.'))
            }
            resetPreview()
            throw new Error(t('The preview changed. Generate it again before installing.', '预览已变化，请重新生成后再安装。', '預覽已變更，請重新產生後再安裝。', '미리보기가 변경되었습니다. 다시 생성한 후 설치하세요.'))
          }
        }
        const records = await host.call<Installation[]>('liveFilter.confirm', { id: pending.id,
          regeneration: regenerating && pending.candidate ? savedPreviewArgs(pending.candidate) : undefined })
        if (!mounted) return
        installations.set(records)
        const target = pending.candidate?.plan ?? pending.uninstallPlan
        if (target && managing()?.plan === target) managing.set(null)
        notice.set(pending.kind === 'install'
          ? t('Filter installed. Select it in the game’s filter settings.', '过滤器已安装，请在游戏的过滤器设置中选中它。', '過濾器已安裝，請在遊戲的過濾器設定中選取它。', '필터가 설치되었습니다. 게임의 필터 설정에서 선택하세요.')
          : regenerating ? t('Filter regenerated.', '过滤器已重新生成。', '過濾器已重新產生。', '필터를 다시 생성했습니다.')
            : t('Filter uninstalled.', '过滤器已卸载。', '過濾器已解除安裝。', '필터를 제거했습니다.'))
      } finally {
        if (mounted) confirmation.set(null)
        await cancelConfirmation(pending).catch(() => {})
      }
    })
  }

  function SavedPlanGuide(guide: { onReviewRules: () => void }) {
    return <If when={savedGuideTarget()}>
      <LiveFilterPlanGuide t={t} baseName={editorBase()?.name} standalone={edited()?.value.standalone}
        hasPresetRules={false} ruleCount={edited()?.value.rules.length ?? 0}
        enabled={!navigationLocked()} canSave={!navigationLocked() && savedGuideDirty()}
        expanded={savedGuideOpen()} onToggle={() => savedGuideOpen.set(!savedGuideOpen())}
        onNeverSink={() => openBasePicker('neversink')} onScan={() => openBasePicker('folder')}
        onReviewRules={guide.onReviewRules} onSave={requestDraftSave}
        saved={{ dirty: savedGuideDirty(), installBlocker: savedGuideInstallBlocker(),
          onInstall: openGuideInstallPreview, onRefreshQuotes: refreshQuotes }} />
    </If>
  }

  function PlanOverview() {
    return <>
      <If when={!plan()}><Caption value={t('No filter plans found for this realm.', '本区没有过滤器方案。', '本區沒有過濾器方案。', '이 서버에 필터 계획이 없습니다.')} /></If>
      <If when={plan()}>
        <If when={selectedPlanHidden()}>
          <Caption value={t('Selected plan: ', '当前方案：', '目前方案：', '선택된 계획: ') + `${plan()?.name} · ${plan()?.league}`} />
        </If>
        <If when={plan()?.local}><Caption value={t('Saved in NSH.', '已保存在 NSH。', '已儲存在 NSH。', 'NSH에 저장되었습니다.')} /></If>
        <View style={row}>
          <LiveFilterBaseHeader section={baseSection} baseName={replacement()?.name ?? plan()?.baseName}
            skippedCount={canEditSkipped() ? edited()?.value.excluded.length : undefined} disabled={locked() || pickingBase()} t={t} />
        </View>
        <View style={row}>
          <If when={baseSection.open()}>
            <Action label={t('Choose base .filter…', '选择基础 .filter…', '選擇基礎 .filter…', '기본 .filter 선택…')} disabled={locked() || pickingBase()} onPress={pickBase} />
            <Action label={t('Scan preferred filter folder', '扫描首选过滤器目录', '掃描偏好過濾器目錄', '기본 필터 폴더 검색')}
              disabled={locked() || pickingBase()} onPress={() => openBasePicker('folder')} />
            <Action label={t('Download NeverSink base', '下载 NeverSink 底滤', '下載 NeverSink 底濾', 'NeverSink 기본 필터 다운로드')}
              disabled={locked() || pickingBase()} onPress={() => openBasePicker('neversink')} />
            <If when={replacement()}>
              <Action label={t('Use saved base', '使用已保存的底滤', '使用已儲存的底濾', '저장된 기본 필터 사용')} disabled={locked() || pickingBase()} onPress={restoreSavedBase} />
            </If>
            <If when={plan()?.local && plan()?.baseName}>
              <Action label={t('Clear base filter…', '清除基础过滤器…', '清除基礎過濾器…', '기본 필터 지우기…')}
                disabled={locked() || pickingBase()} onPress={openBaseClear} />
            </If>
            <If when={canEditSkipped()}>
              <Action label={t('Edit skipped items', '编辑跳过物品', '編輯跳過物品', '건너뛸 아이템 편집')}
                disabled={locked() || pickingBase() || editor() === 'skipped'} onPress={() => editDraft('skipped')} />
            </If>
          </If>
          <Action label={t('Edit rules', '编辑规则', '編輯規則', '규칙 편집')} disabled={locked() || pickingBase() || editor() === 'rules'} onPress={() => editDraft('rules')} />
          <If when={edited()}>
            <Action label={t('Discard rule draft', '取消规则草稿', '取消規則草稿', '규칙 초안 취소')} disabled={locked() || pickingBase()} onPress={discardDraft} />
          </If>
          <Action label={t('Generate filter preview', '生成过滤器预览', '產生過濾器預覽', '필터 미리보기 생성')} disabled={locked() || pickingBase()} onPress={generate} />
        </View>
        <If when={baseSection.open() && canEditSkipped() && edited()}>
          <LiveFilterSkippedSummary ids={edited()!.value.excluded} catalog={edited()!.catalog} t={t} locked={locked() || pickingBase()}
            onClear={() => changeDraft({ excluded: [] })} />
        </If>
      </If>
    </>
  }

  return <View style={{ flex: 1, minHeight: 0, gap: 8, padding: 12, backgroundColor: '#11130f', borderWidth: 1, borderColor: '#443d30' }}>
    <Text style={{ color: '#e7d5ad', fontSize: 18, fontWeight: 600 }}>
      {t('Filter plans · local drafts and preview', '过滤器方案 · 本地草稿与预览', '過濾器方案 · 本機草稿與預覽', '필터 계획 · 로컬 초안 및 미리보기')}
    </Text>
    <If when={palette.open() && !editingRules()}>
      <LiveFilterCommandPalette palette={palette} commands={commands()} t={t} />
    </If>
    <Scroll style={{ flexShrink: 1, maxHeight: 112 }}>
      <View style={{ ...row, padding: 8, borderWidth: 1, borderColor: '#413c30', backgroundColor: '#191a15' }}>
        <If when={!newPlan()}><LiveFilterCommandButton palette={palette} t={t} /></If>
        <If when={inspectorAvailable()}><LiveFilterInspectorToggle inspector={inspector} t={t} /></If>
        <Action label={t('Reload filter plans', '重新读取方案', '重新讀取方案', '필터 계획 다시 읽기')} disabled={navigationLocked()} onPress={() => void run(() => readLibrary(false))} />
        <Action label={t('Open profiles.json…', '打开 profiles.json…', '開啟 profiles.json…', 'profiles.json 열기…')} disabled={navigationLocked()} onPress={() => void run(() => readLibrary(true))} />
        <Action label={t('Manage installed filters', '管理已安装过滤器', '管理已安裝過濾器', '설치된 필터 관리')}
          disabled={navigationLocked()} selected={!!managing() && !managing()?.plan}
          onPress={() => managing() && !managing()?.plan ? managing.set(null) : showInstalled()} />
        <Action label={t('Filter folder settings', '过滤器目录设置', '過濾器目錄設定', '필터 폴더 설정')}
          disabled={navigationLocked()} selected={showDirectorySettings()} onPress={toggleDirectorySettings} />
        <If when={refreshSettings()}>
          <Action label={t('Refresh settings', '自动刷新设置', '自動重新整理設定', '자동 새로고침 설정')}
            selected={showRefreshSettings()} disabled={navigationLocked()} onPress={() => showRefreshSettings.set(!showRefreshSettings())} />
          <Action label={refreshPaused()
            ? t('Resume automatic refresh', '恢复本区自动刷新', '恢復本區自動重新整理', '이 서버의 자동 새로고침 재개')
            : t('Pause automatic refresh', '暂停本区自动刷新', '暫停本區自動重新整理', '이 서버의 자동 새로고침 일시 중지')}
            disabled={navigationLocked()} onPress={toggleRefreshPause} />
        </If>
      </View>
    </Scroll>
    <If when={showDirectorySettings() && !hasPendingAction()}>
      <View style={row}>
        <Caption value={t('Preferred filter folder (both realms)', '过滤器首选目录（两区共用）', '過濾器偏好目錄（兩區共用）', '기본 필터 폴더 (두 서버 공통)')} />
        <Caption value={filterDirectory() ?? t('No preferred filter folder.', '未设置首选过滤器目录。', '未設定偏好過濾器目錄。', '기본 필터 폴더가 설정되지 않았습니다.')} />
        <Action label={t('Choose filter folder…', '选择过滤器目录…', '選擇過濾器目錄…', '필터 폴더 선택…')}
          disabled={navigationLocked()} onPress={() => updateFilterDirectory(true)} />
        <Action label={t('Restore default filter folder', '恢复默认过滤器目录', '恢復預設過濾器目錄', '기본 필터 폴더 복원')}
          disabled={navigationLocked()} onPress={() => updateFilterDirectory(false)} />
      </View>
    </If>
    <If when={showRefreshSettings() && refreshSettings() && !hasPendingAction()}>
      <View style={row}>
        <EditField label={t('Global refresh interval (minutes)', '全局刷新间隔（分钟）', '全域重新整理間隔（分鐘）', '전역 새로고침 간격 (분)')}
          applyLabel={t('Apply refresh interval', '应用刷新间隔', '套用重新整理間隔', '새로고침 간격 적용')}
          value={String(refreshSettings()?.intervalMinutes ?? '')} apply={applyRefreshInterval} disabled={navigationLocked()} />
        <Caption value={t(`Refresh every ${refreshSettings()?.intervalMinutes} minutes (both realms)`, `两区刷新间隔：${refreshSettings()?.intervalMinutes} 分钟`,
          `兩區重新整理間隔：${refreshSettings()?.intervalMinutes} 分鐘`, `두 서버 새로고침 간격: ${refreshSettings()?.intervalMinutes}분`)} />
        <If when={refreshPaused()}><Caption value={pausedLabel()} /></If>
        <If when={!refreshPaused() && scanState()?.nextAt === null}>
          <Caption value={t('Scanning installed filters…', '正在扫描已安装的过滤器…', '正在掃描已安裝的過濾器…', '설치된 필터를 검사하는 중…')} />
        </If>
        <If when={!refreshPaused() && scanState()?.nextAt != null}>
          <LiveFilterScanCountdown nextAt={scanState()!.nextAt!} t={t} />
        </If>
      </View>
    </If>
    <If when={props.refresh.settingsError()}><Caption value={props.refresh.settingsError()} /></If>
    <If when={error()}><Caption value={error()} /></If>
    <If when={notice()}><Caption value={notice()} /></If>
    <If when={clearBaseCandidate()}>
      <View style={{ gap: 8 }}>
        <Caption value={t('Clear the saved base filter?', '清除已保存的底滤？', '清除已儲存的底濾？', '저장된 기본 필터를 지울까요?')} />
        <Caption value={planScopeLabel(clearBaseCandidate()!)} />
        <Caption value={t('Saved base: ', '已保存的底滤：', '已儲存的底濾：', '저장된 기본 필터: ') + clearBaseCandidate()?.baseName} />
        <Caption value={t('Choose another base to preview this plan again. Existing installations stay in place.',
          '再次预览此方案前需要选择底滤。现有安装保留在原路径。', '再次預覽此方案前需要選擇底濾。現有安裝保留在原路徑。',
          '이 계획을 다시 미리 보려면 기본 필터를 고르세요. 기존 설치는 그대로 유지됩니다.')} />
        <View style={row}>
          <Action label={t('Confirm clear base filter', '确认清除底滤', '確認清除底濾', '기본 필터 지우기 확인')}
            disabled={locked()} onPress={confirmBaseClear} />
          <Action label={t('Cancel clearing base filter', '取消清除底滤', '取消清除底濾', '기본 필터 지우기 취소')}
            disabled={locked()} onPress={() => { clearBaseCandidate.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={renameCandidate()}>
      <View style={{ gap: 8 }}>
        <Caption value={t('Rename NSH filter plan', '重命名 NSH 过滤器方案', '重新命名 NSH 過濾器方案', 'NSH 필터 계획 이름 변경') + ` · ${renameCandidate()?.name} · ${renameCandidate()?.league}`} />
        <Caption value={renameCandidate()?.realm === 'cn' ? t('Target realm: China', '目标区服：国服', '目標伺服器：國服', '대상 서버: 중국')
          : t('Target realm: Global', '目标区服：国际服', '目標伺服器：國際服', '대상 서버: 글로벌')} />
        <Caption value={t('Installed filters keep their current filenames.', '已安装的过滤器保留原文件名。', '已安裝的過濾器保留原檔名。', '설치된 필터는 기존 파일 이름을 유지합니다.')} />
        <Field label={t('New plan name', '新方案名称', '新方案名稱', '새 계획 이름')} value={renameName()} onChange={renameName.set}
          onSubmit={confirmPlanRename} autoFocus disabled={locked()} />
        <View style={row}>
          <Action label={t('Save plan name', '保存方案名称', '儲存方案名稱', '계획 이름 저장')}
            disabled={locked() || !renameName().trim() || renameName().trim() === renameCandidate()?.name} onPress={confirmPlanRename} />
          <Action label={t('Cancel plan rename', '取消重命名', '取消重新命名', '이름 변경 취소')}
            disabled={locked()} onPress={() => { renameCandidate.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={deleteCandidate()}>
      <View style={{ gap: 8 }}>
        <Caption value={t('Delete from NSH plan library: ', '从 NSH 方案库删除：', '從 NSH 方案庫刪除：', 'NSH 보관함에서 삭제: ') + deleteCandidate()?.name} />
        <Caption value={(deleteCandidate()?.realm === 'cn' ? t('China realm', '国服', '國服', '중국 서버')
          : t('Global realm', '国际服', '國際服', '글로벌 서버')) + ` · ${deleteCandidate()?.league}`} />
        <If when={deletionFiles().length > 0}>
          <Action label={t('Also uninstall the following game files', '同时卸载以下游戏过滤器文件', '同時解除安裝以下遊戲過濾器檔案', '다음 게임 필터 파일도 제거')}
            selected={removeFiles()} disabled={locked()} onPress={() => removeFiles.set(!removeFiles())} />
          {deletionFiles().map(entry => <Caption value={entry.path} color={removeFiles() ? '#f2a47a' : '#ada795'} />)}
        </If>
        <If when={!removeFiles()}><Caption value={t('Only the saved plan is removed. Installed filters stay in the game folder and in Manage installed filters.',
          '只删除已保存的方案。已安装的过滤器保留在游戏目录中，仍可在「管理已安装过滤器」中操作。',
          '只刪除已儲存的方案。已安裝的過濾器保留在遊戲目錄中，仍可在「管理已安裝過濾器」中操作。',
          '저장된 계획만 삭제됩니다. 설치된 필터는 게임 폴더와 설치된 필터 관리에 유지됩니다.')} /></If>
        <View style={row}>
          <Action label={t('Confirm plan deletion', '确认删除方案', '確認刪除方案', '계획 삭제 확인')} disabled={locked()} onPress={confirmPlanDeletion} />
          <Action label={t('Cancel plan deletion', '取消删除方案', '取消刪除方案', '계획 삭제 취소')}
            disabled={locked()} onPress={() => { deleteCandidate.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={newPlan()}>
      <LiveFilterNewPlan t={t} language={props.language} realm={newPlan()!.realm} initialLeague={newPlan()!.initialLeague} catalog={newPlan()!.catalog}
        locked={locked()} inspector={inspector} quoteRevision={props.refresh.quoteRevision} run={run} copyText={copyText}
        onCancel={() => { newPlan.set(null); error.set('') }}
        onPickerChange={itemPickerOpen.set} rulesHelpOpen={rulesHelpOpen()} onRulesHelpChange={rulesHelpOpen.set}
        save={(name, league, value, base) => persistDraft({ realm: newPlan()!.realm, league }, value, base, { name })} />
    </If>
    <If when={saveMode() && edited()}>
      <View style={{ gap: 8 }}>
        <If when={updatingDraft()}>
          <Caption value={t('Update NSH filter plan', '更新 NSH 过滤器方案', '更新 NSH 過濾器方案', 'NSH 필터 계획 업데이트') + ` · ${edited()?.plan.name} · ${edited()?.plan.league}`} />
          <Caption value={t('Save changes to the plan. Install the updated version separately to use it in the game.',
            '修改保存到方案库。在游戏中使用新版本需要另行安装。', '修改儲存到方案庫。在遊戲中使用新版本需要另行安裝。',
            '계획에 변경 사항을 저장합니다. 게임에서 새 버전을 쓰려면 별도로 설치하세요.')} />
        </If>
        <If when={!updatingDraft()}>
          <Caption value={t('Save a new plan in NSH', '在 NSH 中另存新方案', '在 NSH 中另存新方案', 'NSH에 새 계획 저장') + ` · ${edited()?.plan.league}`} />
          <Field label={t('New plan name', '新方案名称', '新方案名稱', '새 계획 이름')} value={saveName()} onChange={saveName.set} disabled={locked()} />
        </If>
        <View style={row}>
          <Action label={updatingDraft() ? t('Save plan changes', '保存方案修改', '儲存方案修改', '계획 변경 사항 저장')
            : t('Save NSH plan', '保存 NSH 方案', '儲存 NSH 方案', 'NSH 계획 저장')}
            disabled={locked() || (!updatingDraft() && !saveName().trim())} onPress={saveDraft} />
          <Action label={updatingDraft() ? t('Cancel saving changes', '取消保存修改', '取消儲存修改', '변경 사항 저장 취소')
            : t('Cancel saving draft', '取消另存草稿', '取消另存草稿', '초안 저장 취소')}
            disabled={locked()} onPress={() => { saveMode.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={importOpen()}>
      <View style={{ gap: 8 }}>
        <Caption value={props.realm === 'cn' ? t('Import into China realm', '导入到国服', '匯入國服', '중국 서버에 가져오기')
          : t('Import into Global realm', '导入到国际服', '匯入國際服', '글로벌 서버에 가져오기')} />
        <Field label={t('POE2F share code', 'POE2F 分享码', 'POE2F 分享碼', 'POE2F 공유 코드')} value={importCode()}
          onChange={importCode.set} multiline disabled={locked()} />
        <View style={row}>
          <Field label={t('Target league', '目标赛季', '目標賽季', '대상 리그')} value={importLeague()} onChange={importLeague.set} disabled={locked()} />
          <Field label={t('Import name (optional)', '导入名称（可选）', '匯入名稱（選填）', '가져올 이름 (선택)')}
            value={importName()} onChange={importName.set} disabled={locked()} />
        </View>
        <View style={row}>
          <Action label={t('Import plan', '导入方案', '匯入方案', '계획 가져오기')} onPress={importShare}
            disabled={locked() || !importCode().trim() || !importLeague().trim()} />
          <Action label={t('Cancel share import', '取消分享码导入', '取消分享碼匯入', '공유 코드 가져오기 취소')}
            disabled={locked()} onPress={() => { importOpen.set(false); importCode.set(''); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={confirmation()}>
      <View style={{ gap: 8, flex: regenerationPreview() ? 1 : undefined, minHeight: 0 }}>
        <Caption value={confirmation()?.kind === 'install' ? t('Install the preview at this path?', '将预览安装到这个路径？', '將預覽安裝到這個路徑？', '이 경로에 미리보기를 설치할까요?')
          : regenerationPreview() ? t('Replace this NSH filter with the preview?', '用预览更新这个 NSH 过滤器？', '用預覽更新這個 NSH 過濾器？', '이 NSH 필터를 미리보기로 교체할까요?')
            : t('Uninstall this NSH filter?', '卸载这个 NSH 过滤器？', '解除安裝這個 NSH 過濾器？', '이 NSH 필터를 제거할까요?')} />
        <If when={fileChangePlan()}>
          <Caption value={planScopeLabel(fileChangePlan()!)} />
        </If>
        <Caption value={confirmation()?.path ?? ''} />
        {(confirmation()?.sounds ?? []).map(sound => <Caption value={sound} />)}
        <View style={row}>
          <Action label={confirmation()?.kind === 'install' ? t('Confirm filter install', '确认安装过滤器', '確認安裝過濾器', '필터 설치 확인')
            : regenerationPreview() ? t('Confirm filter regeneration', '确认重新生成过滤器', '確認重新產生過濾器', '필터 다시 생성 확인')
              : t('Confirm filter uninstall', '确认卸载过滤器', '確認解除安裝過濾器', '필터 제거 확인')} disabled={locked()} onPress={confirmFileChange} />
          <Action label={t('Cancel filter file change', '取消过滤器文件操作', '取消過濾器檔案操作', '필터 파일 변경 취소')} disabled={locked()} onPress={cancelFileChange} />
        </View>
        <If when={regenerationPreview()}>
          <LiveFilterPreviewView view={regenerationView} preview={regenerationPreview()!.result} blockers={[]}
            league={regenerationPreview()!.plan.league} t={t} />
        </If>
      </View>
    </If>
    <If when={managing() && !confirmation()}>
      <If when={managing()?.plan}>
        <Caption value={planScopeLabel(managing()!.plan!)} />
        <Caption value={regeneratingPath()
          ? t('Choose the installation to regenerate.', '选择要重新生成的安装路径。', '選擇要重新產生的安裝路徑。', '다시 생성할 설치 경로를 선택하세요.')
          : t('Choose the installation to uninstall.', '选择要卸载的安装路径。', '選擇要解除安裝的安裝路徑。', '제거할 설치 경로를 선택하세요.')} />
        <Action label={t('Back to library', '返回方案库', '返回方案庫', '계획 목록으로')} disabled={locked()} onPress={() => managing.set(null)} />
      </If>
      <If when={!managedInstallations().length}>
        <Caption value={t('No filters installed by NSH.', '没有 NSH 安装的过滤器。', '沒有 NSH 安裝的過濾器。', 'NSH에서 설치한 필터가 없습니다.')} />
      </If>
      <List each={managedInstallations()} keyExtractor={(item: Installation) => item.id} estimatedItemSize={66} style={{ flex: 1 }}>
        {(item: () => Installation) => {
          const action = () => regeneratingPath() ? t('Regenerate', '重新生成', '重新產生', '다시 생성') : t('Uninstall', '卸载', '解除安裝', '제거')
          return <View style={{ gap: 4 }}>
            <View style={row}>
              <Caption value={item().path} />
              <Action label={`${action()} ${item().name}`} accessibilityLabel={`${action()} ${item().path}`} disabled={locked()} onPress={() => {
                const target = managing()?.plan
                if (regeneratingPath() && target) prepareRegeneration(item(), target)
                else prepareUninstall(item(), target)
              }} />
            </View>
            <If when={refreshLabel(item())}><Caption value={refreshLabel(item())} /></If>
          </View>
        }}
      </List>
    </If>
    <If when={!managing() && !hasPendingAction() && library()}>
      <View style={{ flex: 1, minHeight: 0, gap: 12, flexDirection: 'row', position: 'relative' }}
        onLayout={({ bounds }) => { workspaceWidth.set(bounds.size.width); inspector.setViewportWidth(bounds.size.width) }}>
        <View style={{ width: workspaceWidth() > 0 && workspaceWidth() < 700 ? Math.max(120, Math.floor(workspaceWidth() * 0.34)) : 260,
          flexShrink: 0, minHeight: 0, gap: 8, padding: 8, borderWidth: 1, borderColor: '#413c30', backgroundColor: '#171914' }}>
          <Text style={{ color: '#d8c394', fontSize: 14, fontWeight: 600 }}>
            {t('Plan library', '方案库', '方案庫', '계획 라이브러리')}
          </Text>
          <Action label={t('New filter plan…', '新建过滤器方案…', '新建過濾器方案…', '새 필터 계획…')}
            disabled={locked() || pickingBase()} onPress={openNewPlan} />
          <View style={row}>
            <Field label={t('Search plans by name', '按名称搜索方案', '依名稱搜尋方案', '이름으로 계획 검색')}
              value={search()} onChange={search.set} disabled={locked()} />
            <Action label={t('Clear', '清除', '清除', '지우기')}
              accessibilityLabel={t('Clear plan search', '清除方案搜索', '清除方案搜尋', '계획 검색 지우기')}
              disabled={locked() || !search()} onPress={() => search.set('')} />
          </View>
          <If when={plans().length > 0 && matchingPlans().length === 0}>
            <Caption value={t('No matching plans', '没有匹配的方案', '沒有符合的方案', '일치하는 계획이 없습니다')} />
          </If>
          <List each={planRows()} keyExtractor={(item: PlanLibraryRow) => item.key} estimatedItemSize={showingPlanLibrary() ? 78 : 38} style={{ flex: 1, minHeight: 64 }}>
            {(item: () => PlanLibraryRow) => {
              const key = () => item().plan?.key ?? ''
              const refresh = () => rowRefreshStatus().get(key())
              return <View style={{ paddingLeft: item().plan ? 8 : 0, paddingBottom: 6 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 4 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Action label={item().label} accessibilityLabel={item().accessibilityLabel} selected={plan()?.index === item().plan?.index && !!item().plan}
                      disabled={locked()} onPress={() => item().onPress()} />
                  </View>
                  <If when={showingPlanLibrary() && item().plan}>
                    <View style={{ gap: 4 }}>
                      <View style={{ flexDirection: 'row', gap: 4 }}>
                        <Action label={t('Edit', '编辑', '編輯', '편집')}
                          accessibilityLabel={t(`Edit plan: ${item().label}`, `编辑方案：${item().label}`, `編輯方案：${item().label}`, `계획 편집: ${item().label}`)}
                          disabled={navigationLocked() || pickingBase()} onPress={() => {
                            const target = item().plan
                            if (target) openPlanEditor(target)
                          }} />
                        <Menu align="end" offset={4} popupStyle={{ backgroundColor: '#211f18', borderRadius: 2, padding: 4 }}
                          trigger={<Button accessibilityLabel={t(`More actions for plan: ${item().label}`, `方案的更多操作：${item().label}`,
                            `方案的更多操作：${item().label}`, `계획 추가 작업: ${item().label}`)} disabled={navigationLocked() || pickingBase()}
                            style={{ paddingHorizontal: 8, paddingVertical: 7, borderRadius: 2, borderWidth: 1, borderColor: '#484234', backgroundColor: '#151713' }}>
                            <Text style={{ color: '#cec4ae', fontSize: 14 }}>⋯</Text>
                          </Button>}>
                          <If when={item().plan?.local}>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) openPlanRename(target)
                              }}>
                              <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('Rename', '重命名', '重新命名', '이름 변경')}</Text>
                            </MenuItem>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) duplicatePlan(target)
                              }}>
                              <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('Duplicate', '复制', '複製', '복사')}</Text>
                            </MenuItem>
                          </If>
                          <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                            onSelect={() => {
                              const target = item().plan
                              if (target) copyPlanShareCode(target)
                            }}>
                            <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('Share code', '分享码', '分享碼', '공유 코드')}</Text>
                          </MenuItem>
                          <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                            onSelect={() => {
                              const target = item().plan
                              if (target) exportZip(target)
                            }}>
                            <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('Download ZIP', '下载 ZIP', '下載 ZIP', 'ZIP 다운로드')}</Text>
                          </MenuItem>
                          <If when={installationsByPlan().has(key())}>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) openRowFileChange(target, 'regenerate')
                              }}>
                              <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('Regenerate', '重新生成', '重新產生', '다시 생성')}</Text>
                            </MenuItem>
                          </If>
                          <If when={item().plan?.local}>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) openPlanDeletion(target)
                              }}>
                              <Text style={{ color: '#ffac98', fontSize: 14 }}>{t('Delete', '删除', '刪除', '삭제')}</Text>
                            </MenuItem>
                          </If>
                        </Menu>
                      </View>
                      <If when={item().plan && hasRowInstall(item().plan!)}>
                        <Action label={t('Install…', '安装…', '安裝…', '설치…')}
                          accessibilityLabel={t(`Install plan: ${item().label}`, `安装方案：${item().label}`, `安裝方案：${item().label}`, `계획 설치: ${item().label}`)}
                          disabled={rowInstallLocked(item().plan!)} onPress={() => {
                            const target = item().plan
                            if (target) openRowInstallPreview(target)
                          }} />
                      </If>
                      <If when={installationsByPlan().has(key())}>
                        <Action label={t('Uninstall…', '卸载…', '解除安裝…', '제거…')}
                          accessibilityLabel={t(`Uninstall plan: ${item().label}`, `卸载方案：${item().label}`, `解除安裝方案：${item().label}`, `계획 제거: ${item().label}`)}
                          disabled={navigationLocked() || pickingBase()} onPress={() => {
                            const target = item().plan
                            if (target) openRowFileChange(target, 'uninstall')
                          }} />
                      </If>
                    </View>
                  </If>
                </View>
                <If when={showingPlanLibrary() && installations() !== null && item().plan}>
                  <LiveFilterPlanRowStatus t={t} planLabel={item().label} installed={installationsByPlan().has(key())}
                    paused={refresh()?.paused === true} refreshing={refresh()?.refreshing === true} error={refresh()?.error}
                    fileUpdatedAt={fileUpdatedTimes()?.[key()]} nextRefreshAt={deadlinesByPlan().get(key())} now={rowTime()} />
                </If>
              </View>
            }}
          </List>
          <Scroll style={{ flexShrink: 1, maxHeight: 148 }} contentStyle={{ gap: 6, paddingTop: 6 }}>
            <If when={plan()}>
              <Action label={t('Copy saved plan share code', '复制已保存方案分享码', '複製已儲存方案分享碼', '저장된 계획 공유 코드 복사')}
                disabled={locked() || pickingBase()} onPress={() => copyPlanShareCode()} />
              <Action label={t('Export saved plan ZIP', '导出已保存方案 ZIP', '匯出已儲存方案 ZIP', '저장된 계획 ZIP 내보내기')}
                disabled={locked() || pickingBase()} onPress={() => exportZip()} />
            </If>
            <Action label={t('Import share code', '导入分享码', '匯入分享碼', '공유 코드 가져오기')}
              disabled={locked() || pickingBase()} onPress={openShareImport} />
            <If when={plan()?.local}>
              <Action label={t('Rename NSH plan…', '重命名 NSH 方案…', '重新命名 NSH 方案…', 'NSH 계획 이름 변경…')}
                disabled={locked() || pickingBase()} onPress={() => openPlanRename()} />
              <Action label={t('Duplicate NSH plan', '复制 NSH 方案', '複製 NSH 方案', 'NSH 계획 복사')}
                disabled={locked() || pickingBase()} onPress={() => duplicatePlan()} />
              <Action label={t('Delete NSH plan…', '删除 NSH 方案…', '刪除 NSH 方案…', 'NSH 계획 삭제…')}
                disabled={locked() || pickingBase()} onPress={() => openPlanDeletion()} />
            </If>
            <If when={edited()}>
              <If when={edited()?.plan.local}>
                <Action label={t('Save plan changes…', '保存方案修改…', '儲存方案修改…', '계획 변경 사항 저장…')}
                  disabled={locked() || pickingBase()} onPress={() => openDraftSave('update')} />
              </If>
              <Action label={t('Save draft as NSH plan…', '将草稿另存为 NSH 方案…', '將草稿另存為 NSH 方案…', '초안을 NSH 계획으로 저장…')}
                disabled={locked() || pickingBase()} onPress={() => openDraftSave('copy')} />
            </If>
          </Scroll>
        </View>
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, gap: 8 }}>
          <If when={showingPlanLibrary() && !pickingBase() && !preview()} else={<PlanOverview />}>
            <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ flexGrow: 1, gap: 8 }}>
              <LiveFilterLibraryPurpose t={t} />
              <PlanOverview />
            </Scroll>
          </If>
          <If when={plan()}>
            <If when={activeBasePicker()?.source === 'folder'}>
              <LiveFilterBasePicker t={t} locked={locked()} onClose={() => basePicker.set(null)} onUse={usePickedBase} />
            </If>
            <If when={activeBasePicker()?.source === 'neversink'}>
              <NeverSinkPicker t={t} language={props.language} locked={locked()} onClose={() => basePicker.set(null)} onUse={usePickedBase} />
            </If>
            <If when={edited()}>
              <Caption value={t('Rule draft in memory. Switching plans or reloading discards it.', '规则草稿仅存在内存，切换方案或重新读取会丢弃。', '規則草稿僅存在記憶體，切換方案或重新讀取會捨棄。', '규칙 초안은 메모리에만 보관되며 계획 전환이나 다시 읽기 시 사라집니다.')} />
            </If>
            <If when={editingRules()}>
              <LiveFilterRuleEditor rules={edited()!.value.rules} catalog={edited()!.catalog}
                quote={editorQuote()} base={editorBase()?.text ?? null}
                onChange={rules => changeDraft({ rules })} t={t} locked={locked()} palette={palette} commands={commands()}
                renderGuide={review => <SavedPlanGuide onReviewRules={review} />}
                onPickerChange={itemPickerOpen.set} rulesHelpOpen={rulesHelpOpen()} onRulesHelpChange={rulesHelpOpen.set} />
            </If>
            <If when={editor() === 'skipped' && edited()}>
              <LiveFilterSkippedItemsEditor ids={edited()!.value.excluded} catalog={edited()!.catalog} t={t} locked={locked()}
                onChange={excluded => changeDraft({ excluded })} onClose={() => editor.set('rules')} />
            </If>
            <If when={previewOpen() && !props.locked && preview()}>
              <Dialog open role="dialog" animation="none" accessibilityLabel={t('Filter preview', '过滤器预览', '過濾器預覽', '필터 미리보기')}
                onOpenChange={({ open }) => { if (!open && !locked()) resetPreview() }} backdropStyle={{ backgroundColor: '#030504b8' }}
                style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: '100%', maxWidth: 940, height: '88%', padding: 16, gap: 8, borderWidth: 1, borderColor: '#5c5138', backgroundColor: '#151713' }}>
              <Action label={t('Close preview', '关闭预览', '關閉預覽', '미리보기 닫기')} disabled={locked()} onPress={resetPreview} />
              <If when={error()}><Caption value={error()} color="#ffac98" /></If>
              <View style={row}>
                <Caption value={t('Matched quotes: ', '匹配报价：', '匹配報價：', '일치하는 시세: ') + preview()?.matched} />
                <Action label={t('Copy filter preview', '复制生成文本', '複製產生的文字', '생성한 필터 복사')}
                  disabled={locked() || !!preview()?.planPreview.unsafe.length} onPress={copy} />
                <Action label={t('Choose folder and install…', '选择文件夹并安装…', '選擇資料夾並安裝…', '폴더 선택 및 설치…')}
                  disabled={locked() || !installable()} onPress={prepareInstall} />
              </View>
              <If when={preview()?.planPreview.sounds.length}>
                <Caption value={t('Installation asks for the referenced audio files. Price refresh keeps these files unchanged.', '安装时需选择指令引用的音效文件。行情刷新不会修改这些文件。', '安裝時需選擇指令引用的音效檔案。行情更新不會修改這些檔案。', '설치할 때 참조된 소리 파일을 선택합니다. 시세 갱신은 이 파일들을 수정하지 않습니다.')} />
              </If>
              <If when={edited() || replacement()}>
                <Caption value={t('Installation uses a preview of the saved plan and its saved base.', '安装使用已保存方案及其已保存底滤的预览。', '安裝使用已儲存方案及其已儲存底濾的預覽。', '설치는 저장된 계획과 기본 필터의 미리보기를 사용합니다.')} />
              </If>
              <If when={copied()}><Caption value={t('Filter preview copied.', '已复制过滤器预览。', '已複製過濾器預覽。', '필터 미리보기를 복사했습니다.')} /></If>
              <LiveFilterPreviewView view={previewView} preview={preview()!} blockers={previewBlockers()} league={draft()!.plan.league} t={t} />
              </View>
              </Dialog>
            </If>
          </If>
        </View>
        <If when={inspector.open()}>
          <LiveFilterInspector inspector={inspector} t={t} name={plan()?.name} league={plan()?.league}
            baseName={replacement()?.name ?? plan()?.baseName} draft={edited()?.value}
            installation={editorScope() ? undefined : {
              fileUpdatedAt: fileUpdatedTimes()?.[plan()?.key ?? ''] ?? null,
              nextRefreshAt: deadlinesByPlan().get(plan()?.key ?? '') ?? null,
            }} />
        </If>
      </View>
    </If>
    <If when={!newPlan()}>
      <If when={editorScope()} else={<LiveFilterLibraryStatusBar count={plans().length} installed={installedCount()} realm={props.realm}
        settings={refreshSettings()} scan={scanState()} nextRefreshAt={nextRefreshAt()} t={t} />}>
        <LiveFilterEditorStatusBar quoteAt={editorQuote()?.fetchedAt} t={t} save={editorShortcuts()} preview={editorShortcuts()}
          switchRule={editorShortcuts() && editor() === 'rules' && (edited()?.value.rules.length ?? 0) > 1} />
      </If>
    </If>
  </View>
}
