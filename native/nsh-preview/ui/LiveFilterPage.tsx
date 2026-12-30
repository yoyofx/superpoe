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
import type { Translate } from '@/i18n/desktop'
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
interface FilterDraft { plan: PlanSummary; saved: FilterPlan; value: FilterPlan; language: Language; catalog: FilterPlanItem[]; base: FilterBaseFile | null }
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
  const pausedLabel = () => t('liveFilter.automaticRefreshPausedForThisRealm')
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
          ? t('liveFilter.expandSection', { heading })
          : t('liveFilter.collapseSection', { heading }),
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
  const catalogLanguage = computed(() => edited()?.language)
  effect(() => {
    const current = editorScope(), language = props.language
    if (!current || catalogLanguage() === language) return
    let active = true
    cleanup(() => { active = false })
    // Translate the catalog, not the selected IDs, rule names or unsaved edits.
    void readFilterCatalog(language, editorQuote()).then(catalog => {
      const draft = edited()
      if (active && draft?.plan === current) filterDraft.set({ ...draft, catalog, language })
    }).catch(reason => {
      if (active) error.set(reason instanceof Error ? reason.message : String(reason))
    })
  })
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
    ? t('common.chinaRealm') : t('common.globalRealm')} · ${target.league}`

  const commands = computed((): LiveFilterCommand[] => {
    const group = t('liveFilter.plan')
    if (editor() && edited()) {
      const editGroup = t('toolbar.edit')
      const entries: LiveFilterCommand[] = [
        { id: 'save', label: t('liveFilter.savePlan'), group, run: requestDraftSave },
        { id: 'preview', label: t('liveFilter.generatePreview'), group, run: generate },
        { id: 'back', label: t('liveFilter.backToLibrary'), group, run: () => editor.set(null) },
        baseSection.command(),
      ]
      if (editor() !== 'rules') entries.push({ id: 'rules', label: t('liveFilter.editRules'), group: editGroup, run: () => editDraft('rules') })
      if (editor() !== 'skipped' && canEditSkipped()) entries.push({ id: 'skipped', label: t('liveFilter.editSkippedItems'), group: editGroup, run: () => editDraft('skipped') })
      return entries
    }

    const openPlan = t('liveFilter.openPlan')
    const current = plan()
    const entries: LiveFilterCommand[] = [
      { id: 'new', label: t('liveFilter.createPlan'), group, run: openNewPlan },
      { id: 'import', label: t('liveFilter.importShareCode'), group, run: openShareImport },
    ]
    if (current) entries.push({ id: 'refresh', label: t('liveFilter.refreshQuotes'),
      group: t('liveFilter.market'), detail: current.league, run: refreshQuotes })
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
      if (active()) notice.set(`${t('liveFilter.quotesRefreshed')} · ${league}`)
    })
  }

  function applyRefreshInterval(value: string) {
    void run(async () => {
      const minutes = Number(value)
      if (!/^\d+$/.test(value.trim()) || minutes < 1 || minutes > 1440) {
        throw new Error(t('liveFilter.enterAWholeNumberFrom1To1440Minutes'))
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
      notice.set(t('liveFilter.savedBaseFilterCleared'))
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
        if (value.standalone) throw new Error(t('liveFilter.thisPlanUsesCustomRulesOnly'))
        if (!replacement() && !base) throw new Error(input.baseError ?? t('liveFilter.baseRequired'))
      }
      savedGuideOpen.set(false)
      filterDraft.set({ plan: current, saved: value, value, language, catalog, base })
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
      throw new Error(t('liveFilter.chooseABaseFilterBeforeSavingThisDraft'))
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
      ? t('liveFilter.nshFilterPlanUpdated')
      : 'index' in scope
        ? t('liveFilter.filterDraftSavedAsAnNshPlan')
        : t('liveFilter.newNshFilterPlanSaved'))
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
      notice.set(t('liveFilter.nshFilterPlanRenamed'))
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
      notice.set(t('liveFilter.nshFilterPlanCopiedLabel') + copy.name)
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
              throw new Error(t('liveFilter.installationChanged'))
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
      notice.set(t('liveFilter.nshFilterPlanDeleted'))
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
        throw new Error(t('liveFilter.couldNotCopyTheShareCode'))
      }
      if (mounted) notice.set(t('liveFilter.shareCodeCopied'))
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
      if (saved && mounted) notice.set(t('liveFilter.filterZipSaved'))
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
      notice.set(t('liveFilter.filterPlanImportedIntoNsh'))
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
    if ('error' in state) return `${t('liveFilter.refreshSkippedLabel')}${state.error}`
    return `${t('liveFilter.lastQuoteAppliedLabel')}${state.updatedAt}`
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
        throw new Error(t('liveFilter.installationChanged'))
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
        throw new Error(t('liveFilter.installationChanged'))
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
              throw new Error(t('liveFilter.thePreviewChangedRegenerateItBeforeUpdating'))
            }
            resetPreview()
            throw new Error(t('liveFilter.thePreviewChangedGenerateItAgainBeforeInstalling'))
          }
        }
        const records = await host.call<Installation[]>('liveFilter.confirm', { id: pending.id,
          regeneration: regenerating && pending.candidate ? savedPreviewArgs(pending.candidate) : undefined })
        if (!mounted) return
        installations.set(records)
        const target = pending.candidate?.plan ?? pending.uninstallPlan
        if (target && managing()?.plan === target) managing.set(null)
        notice.set(pending.kind === 'install'
          ? t('liveFilter.filterInstalledSelectItInTheGameFilterSettings')
          : regenerating ? t('liveFilter.filterRegenerated')
            : t('liveFilter.filterUninstalled'))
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
      <If when={!plan()}><Caption value={t('liveFilter.noFilterPlansFoundForThisRealm')} /></If>
      <If when={plan()}>
        <If when={selectedPlanHidden()}>
          <Caption value={t('liveFilter.selectedPlanLabel') + `${plan()?.name} · ${plan()?.league}`} />
        </If>
        <If when={plan()?.local}><Caption value={t('liveFilter.savedInNsh')} /></If>
        <View style={row}>
          <LiveFilterBaseHeader section={baseSection} baseName={replacement()?.name ?? plan()?.baseName}
            skippedCount={canEditSkipped() ? edited()?.value.excluded.length : undefined} disabled={locked() || pickingBase()} t={t} />
        </View>
        <View style={row}>
          <If when={baseSection.open()}>
            <Action label={t('liveFilter.chooseBaseFilterProgress')} disabled={locked() || pickingBase()} onPress={pickBase} />
            <Action label={t('liveFilter.scanPreferredFilterFolder')}
              disabled={locked() || pickingBase()} onPress={() => openBasePicker('folder')} />
            <Action label={t('liveFilter.downloadNeverSinkBase')}
              disabled={locked() || pickingBase()} onPress={() => openBasePicker('neversink')} />
            <If when={replacement()}>
              <Action label={t('liveFilter.useSavedBase')} disabled={locked() || pickingBase()} onPress={restoreSavedBase} />
            </If>
            <If when={plan()?.local && plan()?.baseName}>
              <Action label={t('liveFilter.clearBaseFilterProgress')}
                disabled={locked() || pickingBase()} onPress={openBaseClear} />
            </If>
            <If when={canEditSkipped()}>
              <Action label={t('liveFilter.editSkippedItems')}
                disabled={locked() || pickingBase() || editor() === 'skipped'} onPress={() => editDraft('skipped')} />
            </If>
          </If>
          <Action label={t('liveFilter.editRules')} disabled={locked() || pickingBase() || editor() === 'rules'} onPress={() => editDraft('rules')} />
          <If when={edited()}>
            <Action label={t('liveFilter.discardRuleDraft')} disabled={locked() || pickingBase()} onPress={discardDraft} />
          </If>
          <Action label={t('liveFilter.generateFilterPreview')} disabled={locked() || pickingBase()} onPress={generate} />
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
      {t('liveFilter.filterPlansLocalDraftsAndPreview')}
    </Text>
    <If when={palette.open() && !editingRules()}>
      <LiveFilterCommandPalette palette={palette} commands={commands()} t={t} />
    </If>
    <Scroll style={{ flexShrink: 1, maxHeight: 112 }}>
      <View style={{ ...row, padding: 8, borderWidth: 1, borderColor: '#413c30', backgroundColor: '#191a15' }}>
        <If when={!newPlan()}><LiveFilterCommandButton palette={palette} t={t} /></If>
        <If when={inspectorAvailable()}><LiveFilterInspectorToggle inspector={inspector} t={t} /></If>
        <Action label={t('liveFilter.reloadFilterPlans')} disabled={navigationLocked()} onPress={() => void run(() => readLibrary(false))} />
        <Action label={t('liveFilter.openProfilesJsonProgress')} disabled={navigationLocked()} onPress={() => void run(() => readLibrary(true))} />
        <Action label={t('liveFilter.manageInstalledFilters')}
          disabled={navigationLocked()} selected={!!managing() && !managing()?.plan}
          onPress={() => managing() && !managing()?.plan ? managing.set(null) : showInstalled()} />
        <Action label={t('liveFilter.filterFolderSettings')}
          disabled={navigationLocked()} selected={showDirectorySettings()} onPress={toggleDirectorySettings} />
        <If when={refreshSettings()}>
          <Action label={t('liveFilter.refreshSettings')}
            selected={showRefreshSettings()} disabled={navigationLocked()} onPress={() => showRefreshSettings.set(!showRefreshSettings())} />
          <Action label={refreshPaused()
            ? t('liveFilter.resumeAutomaticRefresh')
            : t('liveFilter.pauseAutomaticRefresh')}
            disabled={navigationLocked()} onPress={toggleRefreshPause} />
        </If>
      </View>
    </Scroll>
    <If when={showDirectorySettings() && !hasPendingAction()}>
      <View style={row}>
        <Caption value={t('liveFilter.preferredFilterFolderBothRealms')} />
        <Caption value={filterDirectory() ?? t('liveFilter.noPreferredFilterFolder')} />
        <Action label={t('liveFilter.chooseFilterFolderProgress')}
          disabled={navigationLocked()} onPress={() => updateFilterDirectory(true)} />
        <Action label={t('liveFilter.restoreDefaultFilterFolder')}
          disabled={navigationLocked()} onPress={() => updateFilterDirectory(false)} />
      </View>
    </If>
    <If when={showRefreshSettings() && refreshSettings() && !hasPendingAction()}>
      <View style={row}>
        <EditField label={t('liveFilter.globalRefreshIntervalMinutes')}
          applyLabel={t('liveFilter.applyRefreshInterval')}
          value={String(refreshSettings()?.intervalMinutes ?? '')} apply={applyRefreshInterval} disabled={navigationLocked()} />
        <Caption value={t('liveFilter.bothRealmsInterval', { minutes: refreshSettings()?.intervalMinutes ?? '' })} />
        <If when={refreshPaused()}><Caption value={pausedLabel()} /></If>
        <If when={!refreshPaused() && scanState()?.nextAt === null}>
          <Caption value={t('liveFilter.scanningInstalledFiltersProgress')} />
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
        <Caption value={t('liveFilter.clearTheSavedBaseFilter')} />
        <Caption value={planScopeLabel(clearBaseCandidate()!)} />
        <Caption value={t('liveFilter.savedBaseLabel') + clearBaseCandidate()?.baseName} />
        <Caption value={t('liveFilter.chooseAnotherBaseToPreviewThisPlanAgain')} />
        <View style={row}>
          <Action label={t('liveFilter.confirmClearBaseFilter')}
            disabled={locked()} onPress={confirmBaseClear} />
          <Action label={t('liveFilter.cancelClearingBaseFilter')}
            disabled={locked()} onPress={() => { clearBaseCandidate.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={renameCandidate()}>
      <View style={{ gap: 8 }}>
        <Caption value={t('liveFilter.renameNshFilterPlan') + ` · ${renameCandidate()?.name} · ${renameCandidate()?.league}`} />
        <Caption value={renameCandidate()?.realm === 'cn' ? t('liveFilter.targetRealmChina')
          : t('liveFilter.targetRealmGlobal')} />
        <Caption value={t('liveFilter.installedFiltersKeepTheirCurrentFilenames')} />
        <Field label={t('liveFilter.newPlanName')} value={renameName()} onChange={renameName.set}
          onSubmit={confirmPlanRename} autoFocus disabled={locked()} />
        <View style={row}>
          <Action label={t('liveFilter.savePlanName')}
            disabled={locked() || !renameName().trim() || renameName().trim() === renameCandidate()?.name} onPress={confirmPlanRename} />
          <Action label={t('liveFilter.cancelPlanRename')}
            disabled={locked()} onPress={() => { renameCandidate.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={deleteCandidate()}>
      <View style={{ gap: 8 }}>
        <Caption value={t('liveFilter.deleteFromNshPlanLibraryLabel') + deleteCandidate()?.name} />
        <Caption value={(deleteCandidate()?.realm === 'cn' ? t('common.chinaRealm')
          : t('common.globalRealm')) + ` · ${deleteCandidate()?.league}`} />
        <If when={deletionFiles().length > 0}>
          <Action label={t('liveFilter.alsoUninstallTheFollowingGameFiles')}
            selected={removeFiles()} disabled={locked()} onPress={() => removeFiles.set(!removeFiles())} />
          {deletionFiles().map(entry => <Caption value={entry.path} color={removeFiles() ? '#f2a47a' : '#ada795'} />)}
        </If>
        <If when={!removeFiles()}><Caption value={t('liveFilter.onlyTheSavedPlanIsRemovedInstalledFilters')} /></If>
        <View style={row}>
          <Action label={t('liveFilter.confirmPlanDeletion')} disabled={locked()} onPress={confirmPlanDeletion} />
          <Action label={t('liveFilter.cancelPlanDeletion')}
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
          <Caption value={t('liveFilter.updateNshFilterPlan') + ` · ${edited()?.plan.name} · ${edited()?.plan.league}`} />
          <Caption value={t('liveFilter.saveChangesToThePlanInstallTheUpdatedVersion')} />
        </If>
        <If when={!updatingDraft()}>
          <Caption value={t('liveFilter.saveANewPlanInNsh') + ` · ${edited()?.plan.league}`} />
          <Field label={t('liveFilter.newPlanName')} value={saveName()} onChange={saveName.set} disabled={locked()} />
        </If>
        <View style={row}>
          <Action label={updatingDraft() ? t('liveFilter.savePlanChanges')
            : t('liveFilter.saveNshPlan')}
            disabled={locked() || (!updatingDraft() && !saveName().trim())} onPress={saveDraft} />
          <Action label={updatingDraft() ? t('liveFilter.cancelSavingChanges')
            : t('liveFilter.cancelSavingDraft')}
            disabled={locked()} onPress={() => { saveMode.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={importOpen()}>
      <View style={{ gap: 8 }}>
        <Caption value={props.realm === 'cn' ? t('liveFilter.importIntoChinaRealm')
          : t('liveFilter.importIntoGlobalRealm')} />
        <Field label={t('liveFilter.poe2fShareCode')} value={importCode()}
          onChange={importCode.set} multiline disabled={locked()} />
        <View style={row}>
          <Field label={t('liveFilter.targetLeague')} value={importLeague()} onChange={importLeague.set} disabled={locked()} />
          <Field label={t('liveFilter.importNameOptional')}
            value={importName()} onChange={importName.set} disabled={locked()} />
        </View>
        <View style={row}>
          <Action label={t('liveFilter.importPlan')} onPress={importShare}
            disabled={locked() || !importCode().trim() || !importLeague().trim()} />
          <Action label={t('liveFilter.cancelShareImport')}
            disabled={locked()} onPress={() => { importOpen.set(false); importCode.set(''); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={confirmation()}>
      <View style={{ gap: 8, flex: regenerationPreview() ? 1 : undefined, minHeight: 0 }}>
        <Caption value={confirmation()?.kind === 'install' ? t('liveFilter.installThePreviewAtThisPath')
          : regenerationPreview() ? t('liveFilter.replaceThisNshFilterWithThePreview')
            : t('liveFilter.uninstallThisNshFilter')} />
        <If when={fileChangePlan()}>
          <Caption value={planScopeLabel(fileChangePlan()!)} />
        </If>
        <Caption value={confirmation()?.path ?? ''} />
        {(confirmation()?.sounds ?? []).map(sound => <Caption value={sound} />)}
        <View style={row}>
          <Action label={confirmation()?.kind === 'install' ? t('liveFilter.confirmFilterInstall')
            : regenerationPreview() ? t('liveFilter.confirmFilterRegeneration')
              : t('liveFilter.confirmFilterUninstall')} disabled={locked()} onPress={confirmFileChange} />
          <Action label={t('liveFilter.cancelFilterFileChange')} disabled={locked()} onPress={cancelFileChange} />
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
          ? t('liveFilter.chooseTheInstallationToRegenerate')
          : t('liveFilter.chooseTheInstallationToUninstall')} />
        <Action label={t('liveFilter.backToLibrary')} disabled={locked()} onPress={() => managing.set(null)} />
      </If>
      <If when={!managedInstallations().length}>
        <Caption value={t('liveFilter.noFiltersInstalledByNsh')} />
      </If>
      <List each={managedInstallations()} keyExtractor={(item: Installation) => item.id} estimatedItemSize={66} style={{ flex: 1 }}>
        {(item: () => Installation) => {
          const action = () => regeneratingPath() ? t('liveFilter.regenerate') : t('liveFilter.uninstall')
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
            {t('liveFilter.planLibrary')}
          </Text>
          <Action label={t('liveFilter.newFilterPlanProgress')}
            disabled={locked() || pickingBase()} onPress={openNewPlan} />
          <View style={row}>
            <Field label={t('liveFilter.searchPlansByName')}
              value={search()} onChange={search.set} disabled={locked()} />
            <Action label={t('common.clear')}
              accessibilityLabel={t('liveFilter.clearPlanSearch')}
              disabled={locked() || !search()} onPress={() => search.set('')} />
          </View>
          <If when={plans().length > 0 && matchingPlans().length === 0}>
            <Caption value={t('liveFilter.noMatchingPlans')} />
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
                        <Action label={t('toolbar.edit')}
                          accessibilityLabel={t('liveFilter.editPlan', { label: item().label })}
                          disabled={navigationLocked() || pickingBase()} onPress={() => {
                            const target = item().plan
                            if (target) openPlanEditor(target)
                          }} />
                        <Menu align="end" offset={4} popupStyle={{ backgroundColor: '#211f18', borderRadius: 2, padding: 4 }}
                          trigger={<Button accessibilityLabel={t('liveFilter.planActions', { label: item().label })} disabled={navigationLocked() || pickingBase()}
                            style={{ paddingHorizontal: 8, paddingVertical: 7, borderRadius: 2, borderWidth: 1, borderColor: '#484234', backgroundColor: '#151713' }}>
                            <Text style={{ color: '#cec4ae', fontSize: 14 }}>⋯</Text>
                          </Button>}>
                          <If when={item().plan?.local}>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) openPlanRename(target)
                              }}>
                              <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('common.rename')}</Text>
                            </MenuItem>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) duplicatePlan(target)
                              }}>
                              <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('liveFilter.duplicate')}</Text>
                            </MenuItem>
                          </If>
                          <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                            onSelect={() => {
                              const target = item().plan
                              if (target) copyPlanShareCode(target)
                            }}>
                            <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('liveFilter.shareCode')}</Text>
                          </MenuItem>
                          <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                            onSelect={() => {
                              const target = item().plan
                              if (target) exportZip(target)
                            }}>
                            <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('liveFilter.downloadZip')}</Text>
                          </MenuItem>
                          <If when={installationsByPlan().has(key())}>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) openRowFileChange(target, 'regenerate')
                              }}>
                              <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('liveFilter.regenerate')}</Text>
                            </MenuItem>
                          </If>
                          <If when={item().plan?.local}>
                            <MenuItem style={planMenuItemStyle} hoverStyle={planMenuItemActiveStyle} focusVisibleStyle={planMenuItemActiveStyle}
                              onSelect={() => {
                                const target = item().plan
                                if (target) openPlanDeletion(target)
                              }}>
                              <Text style={{ color: '#ffac98', fontSize: 14 }}>{t('common.delete')}</Text>
                            </MenuItem>
                          </If>
                        </Menu>
                      </View>
                      <If when={item().plan && hasRowInstall(item().plan!)}>
                        <Action label={t('liveFilter.installProgress')}
                          accessibilityLabel={t('liveFilter.installPlan', { label: item().label })}
                          disabled={rowInstallLocked(item().plan!)} onPress={() => {
                            const target = item().plan
                            if (target) openRowInstallPreview(target)
                          }} />
                      </If>
                      <If when={installationsByPlan().has(key())}>
                        <Action label={t('liveFilter.uninstallProgress')}
                          accessibilityLabel={t('liveFilter.uninstallPlan', { label: item().label })}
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
              <Action label={t('liveFilter.copySavedPlanShareCode')}
                disabled={locked() || pickingBase()} onPress={() => copyPlanShareCode()} />
              <Action label={t('liveFilter.exportSavedPlanZip')}
                disabled={locked() || pickingBase()} onPress={() => exportZip()} />
            </If>
            <Action label={t('liveFilter.importShareCode')}
              disabled={locked() || pickingBase()} onPress={openShareImport} />
            <If when={plan()?.local}>
              <Action label={t('liveFilter.renameNshPlanProgress')}
                disabled={locked() || pickingBase()} onPress={() => openPlanRename()} />
              <Action label={t('liveFilter.duplicateNshPlan')}
                disabled={locked() || pickingBase()} onPress={() => duplicatePlan()} />
              <Action label={t('liveFilter.deleteNshPlanProgress')}
                disabled={locked() || pickingBase()} onPress={() => openPlanDeletion()} />
            </If>
            <If when={edited()}>
              <If when={edited()?.plan.local}>
                <Action label={t('liveFilter.savePlanChangesProgress')}
                  disabled={locked() || pickingBase()} onPress={() => openDraftSave('update')} />
              </If>
              <Action label={t('liveFilter.saveDraftAsNshPlanProgress')}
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
              <NeverSinkPicker t={t} locked={locked()} onClose={() => basePicker.set(null)} onUse={usePickedBase} />
            </If>
            <If when={edited()}>
              <Caption value={t('liveFilter.ruleDraftInMemorySwitchingPlansOrReloading')} />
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
              <Dialog open role="dialog" animation="none" accessibilityLabel={t('liveFilter.filterPreview')}
                onOpenChange={({ open }) => { if (!open && !locked()) resetPreview() }} backdropStyle={{ backgroundColor: '#030504b8' }}
                style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: '100%', maxWidth: 940, height: '88%', padding: 16, gap: 8, borderWidth: 1, borderColor: '#5c5138', backgroundColor: '#151713' }}>
              <Action label={t('liveFilter.closePreview')} disabled={locked()} onPress={resetPreview} />
              <If when={error()}><Caption value={error()} color="#ffac98" /></If>
              <View style={row}>
                <Caption value={t('liveFilter.matchedQuotesLabel') + preview()?.matched} />
                <Action label={t('liveFilter.copyFilterPreview')}
                  disabled={locked() || !!preview()?.planPreview.unsafe.length} onPress={copy} />
                <Action label={t('liveFilter.chooseFolderAndInstallProgress')}
                  disabled={locked() || !installable()} onPress={prepareInstall} />
              </View>
              <If when={preview()?.planPreview.sounds.length}>
                <Caption value={t('liveFilter.installationAsksForTheReferencedAudioFiles')} />
              </If>
              <If when={edited() || replacement()}>
                <Caption value={t('liveFilter.installationUsesAPreviewOfTheSavedPlanAndIts')} />
              </If>
              <If when={copied()}><Caption value={t('liveFilter.filterPreviewCopied')} /></If>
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
