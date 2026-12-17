import { create } from 'zustand'
import { createFilterRule, defaultFilterPlan } from '@/engine/filterPlanDefaults'
import { planNeedsPrices, validateFilterPlan } from '@/engine/filterPlanConfig'
import { encodeFilterShareCode } from '@/engine/filterShareCode'
import { fallbackNeverSinkCatalog, type NeverSinkAsset, type NeverSinkCatalog } from '@/engine/neverSinkCatalog'
import { baseFileLabel, parseNeverSinkTier } from './shared/neversink'
import type { CurrencyMarketSnapshot } from '@/types/currencyMarket'
import type { FilterBaselineInspection, FilterEffects, FilterPlan, FilterPlanItem, FilterPlanPreview, FilterPlanRule } from '@/types/filterPlan'
import type { LiveFilterDirectoryDetection, LiveFilterLibraryPlan, LiveFilterOperation, LiveFilterPeekPlan, LiveFilterState, ScannedBaseFilter } from '@/types/liveFilter'
import type { MarketRealm } from '@/types/market'

export type FilterView = 'manager' | 'editor'
export type BasePicker = { kind: 'scan' } | { kind: 'neversink' } | { kind: 'file' } | undefined
export type ItemPickerTarget = { kind: 'rule-items'; ruleId: string } | { kind: 'excluded' }
/** 保存时允许复用的行情缓存最大年龄（与自动刷新的复用窗口一致）。 */
export const SAVE_QUOTE_MAX_AGE_MS = 45 * 60_000
export type DialogState =
  | { kind: 'rename'; planId: string }
  | { kind: 'remove'; planId: string }
  | { kind: 'uninstall'; planId: string }
  | { kind: 'import' }
  | { kind: 'share'; planId: string }
  | { kind: 'save-name' }
  | { kind: 'discard' }
export interface FilterToast { tone: 'sage' | 'ember' | 'gold'; text: string }

/** 价格方案的行情缓存是否过旧：保存时不会更新游戏过滤器文件，应先刷新行情。 */
export function quoteTooOldForSave(scope?: FilterShellScope, draft?: FilterPlan): boolean {
  if (!draft || !planNeedsPrices(draft)) return false
  const fetchedAt = scope?.snapshot?.fetchedAt ? Date.parse(scope.snapshot.fetchedAt) : Number.NaN
  if (!Number.isFinite(fetchedAt)) return true
  return Date.now() - fetchedAt > SAVE_QUOTE_MAX_AGE_MS
}

export interface FilterShellScope {
  realm: MarketRealm
  leagueId: string
  quoteAt?: string
  /** 当前赛季的有效行情快照（供价格端点换算与反转检测）。 */
  snapshot?: CurrencyMarketSnapshot
  onLeagueChange?: (leagueId: string) => void
  onRefreshQuotes?: () => void
}

interface LiveFilterStoreState {
  scope?: FilterShellScope
  bridge?: NonNullable<Window['pob2LiveFilter']>
  loading: boolean
  error?: string
  state?: LiveFilterState
  catalog: FilterPlanItem[]
  baseInspection?: FilterBaselineInspection
  baseInspectionBusy: boolean
  baseInspectionError?: string
  presetGalleryOpen: boolean
  /** 尚未落盘的试听文件（自定义音效上传），按规则 id 索引。 */
  customSounds: Record<string, File>
  view: FilterView
  draft?: FilterPlan
  /** 新建（未保存）方案的基础过滤器路径，保存方案时随方案落盘。 */
  draftBasePath?: string
  editingId?: string
  editingNew: boolean
  activeRuleId?: string
  selectedSchemeId?: string
  schemeDetail?: LiveFilterPeekPlan
  baseFilterOpen: boolean
  picker?: ItemPickerTarget
  basePicker?: BasePicker
  scanBusy: boolean
  scanError?: string
  scanResults?: ScannedBaseFilter[]
  neversinkBusy: boolean
  neversinkDownloadBusy?: string
  neversinkLoaded: boolean
  neversinkError?: string
  neversink?: NeverSinkCatalog
  paletteOpen: boolean
  inspectorWidth: number
  dialog?: DialogState
  dialogValue: string
  dialogName: string
  removeFile: boolean
  previewOpen: boolean
  previewBusy: boolean
  previewError?: string
  preview?: FilterPlanPreview
  previewMeta?: { fileName?: string; quoteAt?: string; baseName?: string; matched?: number }
  toast?: FilterToast
  busy?: string
  init: (scope: FilterShellScope) => void
  dispose: () => void
  reload: () => Promise<void>
  refreshBaseInspection: () => Promise<void>
  setPresetGalleryOpen: (open: boolean) => void
  setRuleSound: (ruleId: string, file?: File) => void
  setToast: (toast?: FilterToast) => void
  openDraft: (planId: string | null) => Promise<void>
  requestLeaveEditor: () => void
  leaveEditor: () => void
  openSchemeDetail: (planId: string) => Promise<void>
  installScheme: (planId: string) => Promise<void>
  regenerateScheme: (planId: string) => Promise<void>
  copyScheme: (planId: string) => Promise<void>
  renameScheme: (planId: string, name: string) => Promise<boolean>
  deleteScheme: (planId: string, removeFile: boolean) => Promise<void>
  uninstallScheme: (planId: string) => Promise<void>
  shareScheme: (planId: string) => Promise<void>
  downloadZip: (planId: string) => Promise<void>
  importShare: (name: string, plan: FilterPlan) => Promise<void>
  saveDraft: () => Promise<void>
  requestSave: () => void
  generatePreview: () => Promise<void>
  installCurrent: () => Promise<void>
  setDraft: (patch: Partial<FilterPlan>) => void
  updateRule: (ruleId: string, patch: Partial<FilterPlanRule>) => void
  removeRule: (ruleId: string) => void
  moveRule: (ruleId: string, delta: number) => void
  addRule: () => void
  setExcluded: (ids: string[]) => void
  pickBaseFile: () => Promise<void>
  scanBaseFilters: () => Promise<void>
  setBasePath: (path: string) => Promise<void>
  clearBase: () => Promise<void>
  listNeverSink: (force?: boolean) => Promise<void>
  downloadNeverSink: (asset: NeverSinkAsset) => Promise<void>
  updateSettings: (intervalMinutes: number, paused: boolean) => Promise<void>
  saveDirectory: (directory: string | null) => Promise<void>
  pickDirectory: () => Promise<void>
  detectDirectory: () => Promise<void>
  directoryDetection?: LiveFilterDirectoryDetection
  directoryDetecting: boolean
  directoryDetectionError?: string
  setSelectedSchemeId: (id?: string) => void
  setActiveRuleId: (id?: string) => void
  setBaseFilterOpen: (open: boolean) => void
  setDialog: (dialog?: DialogState) => void
  setPicker: (picker?: ItemPickerTarget) => void
  setBasePicker: (picker?: BasePicker) => void
  setPreviewOpen: (open: boolean) => void
  setPaletteOpen: (open: boolean) => void
  setInspectorWidth: (width: number) => void
}

const intentKey = 'currency-market:filter-intent'

function readIntent(): { realm: string; leagueId: string; planId: string } | undefined {
  try {
    const raw = localStorage.getItem(intentKey)
    if (!raw) return undefined
    const value = JSON.parse(raw) as { realm?: unknown; leagueId?: unknown; planId?: unknown }
    if (typeof value.realm === 'string' && typeof value.leagueId === 'string' && typeof value.planId === 'string') {
      return { realm: value.realm, leagueId: value.leagueId, planId: value.planId }
    }
  } catch { /* ignore */ }
  return undefined
}

function clearIntent() { try { localStorage.removeItem(intentKey) } catch { /* ignore */ } }

const empty = { rules: [], excluded: [], standalone: false } satisfies FilterPlan

export const useLiveFilterStore = create<LiveFilterStoreState>()((set, get) => {
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  let alive = 0

  async function withBusy<T>(busy: string, work: () => Promise<T>): Promise<T | undefined> {
    if (get().busy) return undefined
    set({ busy, error: undefined })
    try { return await work() }
    catch (cause) {
      set({ error: cause instanceof Error ? cause.message : String(cause) })
      return undefined
    } finally { set({ busy: undefined }) }
  }

  function requireState() {
    const { state, scope, bridge } = get()
    if (!state || !scope || !bridge) throw new Error('过滤器服务不可用。')
    return { state, scope, bridge }
  }

  async function manage(planId: string, op: LiveFilterOperation, value?: string | boolean | { planId?: string; enabled: boolean }) {
    const { scope, bridge } = get()
    if (!scope || !bridge) throw new Error('过滤器服务不可用。')
    const next = await bridge.manage(scope.realm, planId, op, value)
    await get().reload()
    return next
  }

  return {
    loading: false,
    catalog: [],
    baseInspectionBusy: false,
    directoryDetecting: false,
    presetGalleryOpen: false,
    customSounds: {},
    view: 'manager',
    editingNew: false,
    baseFilterOpen: true,
    scanBusy: false,
    neversinkBusy: false,
    neversinkLoaded: false,
    paletteOpen: false,
    inspectorWidth: 330,
    dialogValue: '',
    dialogName: '',
    removeFile: false,
    previewOpen: false,
    previewBusy: false,

    init(scope) {
      const token = ++alive
      const bridge = window.pob2LiveFilter
      set({ scope, bridge, view: 'manager', draft: undefined, draftBasePath: undefined, editingId: undefined, editingNew: false, activeRuleId: undefined, selectedSchemeId: undefined, schemeDetail: undefined, dialog: undefined, picker: undefined, basePicker: undefined, previewOpen: false, toast: undefined, busy: undefined, error: undefined, loading: !!bridge, directoryDetection: undefined, directoryDetectionError: undefined, directoryDetecting: false })
      if (!bridge || !scope.leagueId) return
      const intent = readIntent()
      void bridge.get(scope.realm, scope.leagueId).then(({ state, catalog }) => {
        if (token !== alive) return
        set({ state, catalog, loading: false })
        void get().refreshBaseInspection()
        if (intent && intent.realm === scope.realm && intent.leagueId === scope.leagueId) {
          clearIntent()
          const plan = state.library.plans.find((row) => row.id === intent.planId)
          if (plan) void get().openDraft(intent.planId)
        }
      }).catch((cause: unknown) => {
        if (token !== alive) return
        set({ loading: false, error: cause instanceof Error ? cause.message : String(cause) })
      })
      const off = bridge.onChanged((next) => {
        if (token !== alive || next.realm !== scope.realm || next.leagueId !== scope.leagueId) return
        set((current) => {
          if (!current.state) return current
          const samePlan = next.planId === current.state.planId
          const merged: LiveFilterState = samePlan ? next : { ...current.state, library: next.library }
          return { state: merged }
        })
      })
      const offMarket = window.pob2CurrencyMarket?.onChanged(() => {
        if (token !== alive) return
        void bridge.get(scope.realm, scope.leagueId).then(({ state, catalog }) => {
          if (token !== alive) return
          set((current) => {
            if (!current.state) return { catalog }
            const samePlan = state.planId === current.state.planId
            return { catalog, state: samePlan ? state : { ...current.state, library: state.library } }
          })
        }).catch(() => {})
      })
      const stop = () => { alive += 1; off(); offMarket?.() }
      set({ dispose: stop })
    },

    dispose() { /* replaced by init */ },

    async reload() {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      const { state, catalog } = await bridge.get(scope.realm, scope.leagueId)
      set({ state, catalog })
      await get().refreshBaseInspection()
    },

    async refreshBaseInspection() {
      const { scope, bridge, state } = get()
      if (!scope || !bridge) return
      if (get().editingNew) {
        const draftBase = get().draftBasePath
        if (!draftBase) {
          set({ baseInspection: undefined, baseInspectionBusy: false, baseInspectionError: undefined })
          return
        }
        set({ baseInspectionBusy: true, baseInspectionError: undefined })
        try {
          const inspection = await bridge.run(scope.realm, scope.leagueId, 'inspect-base', draftBase, state!.planId)
          if (inspection && 'styles' in inspection) set({ baseInspection: inspection })
        } catch (cause) {
          set({ baseInspection: undefined, baseInspectionError: cause instanceof Error ? cause.message : String(cause) })
        } finally {
          set({ baseInspectionBusy: false })
        }
        return
      }
      if (!state?.basePath) {
        set({ baseInspection: undefined, baseInspectionBusy: false, baseInspectionError: undefined })
        return
      }
      set({ baseInspectionBusy: true, baseInspectionError: undefined })
      try {
        const inspection = await bridge.run(scope.realm, scope.leagueId, 'inspect-base', undefined, state.planId)
        if (inspection && 'styles' in inspection) set({ baseInspection: inspection })
      } catch (cause) {
        set({ baseInspection: undefined, baseInspectionError: cause instanceof Error ? cause.message : String(cause) })
      } finally {
        set({ baseInspectionBusy: false })
      }
    },

    setPresetGalleryOpen(presetGalleryOpen) { set({ presetGalleryOpen }) },

    setRuleSound(ruleId, file) {
      set((current) => {
        const customSounds = { ...current.customSounds }
        if (file) customSounds[ruleId] = file
        else delete customSounds[ruleId]
        const rule = current.draft?.rules.find((entry) => entry.id === ruleId)
        if (!current.draft || !rule) return { customSounds }
        const effects = rule.effects
        const sound = file ? { file: file.name.replace(/[^a-zA-Z0-9._-]/g, '_'), optional: effects.sound && 'file' in effects.sound ? effects.sound.optional : false } : effects.sound
        const nextEffects: FilterEffects = { ...effects, ...(sound ? { sound } : { sound: undefined }) }
        if (!sound) delete nextEffects.sound
        const draft = { ...current.draft, rules: current.draft.rules.map((entry) => entry.id === ruleId ? { ...entry, effects: nextEffects } : entry) }
        return { customSounds, draft }
      })
    },

    setToast(toast) {
      if (toastTimer) clearTimeout(toastTimer)
      set({ toast })
      if (toast) toastTimer = setTimeout(() => set({ toast: undefined }), 4200)
    },

    async openDraft(planId) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      if (planId) {
        const plan = get().state?.library.plans.find((row) => row.id === planId)
        if (!plan) throw new Error('找不到该方案。')
        if (plan.leagueId !== scope.leagueId) {
          try { localStorage.setItem(intentKey, JSON.stringify({ realm: scope.realm, leagueId: plan.leagueId, planId })) } catch { /* ignore */ }
          scope.onLeagueChange?.(plan.leagueId)
          return
        }
        const ok = await withBusy('select-plan', () => bridge.run(scope.realm, scope.leagueId, 'select-plan', planId, get().state!.planId))
        if (ok === undefined) return
        const fresh = await bridge.get(scope.realm, scope.leagueId)
        const draft = fresh.state.plan ? structuredClone(fresh.state.plan) : defaultFilterPlan(fresh.catalog)
        set({ state: fresh.state, catalog: fresh.catalog, view: 'editor', editingId: planId, editingNew: false, draftBasePath: undefined, draft, activeRuleId: draft.rules[0]?.id, customSounds: {} })
        void get().refreshBaseInspection()
      } else {
        const draft = defaultFilterPlan(get().catalog)
        set({ view: 'editor', editingId: undefined, editingNew: true, draftBasePath: undefined, draft, activeRuleId: draft.rules[0]?.id, baseFilterOpen: true, customSounds: {}, baseInspection: undefined, baseInspectionError: undefined })
      }
    },

    requestLeaveEditor() {
      if (!isDirty(get().draft, get().state?.plan)) { get().leaveEditor(); return }
      set({ dialog: { kind: 'discard' } })
    },

    leaveEditor() {
      set({ view: 'manager', draft: undefined, draftBasePath: undefined, editingId: undefined, editingNew: false, activeRuleId: undefined, dialog: undefined, picker: undefined, basePicker: undefined, previewOpen: false })
    },

    async openSchemeDetail(planId) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      set({ selectedSchemeId: planId, schemeDetail: undefined })
      try {
        const detail = await bridge.run(scope.realm, scope.leagueId, 'peek-plan', planId, get().state!.planId)
        set({ schemeDetail: detail })
      } catch (cause) {
        set({ error: cause instanceof Error ? cause.message : String(cause) })
      }
    },

    async installScheme(planId) {
      const { scope } = get()
      const plan = get().state?.library.plans.find((row) => row.id === planId)
      if (!plan) return
      // 方案库里的方案没有未保存草稿，直接按已保存方案判断是否需要行情。
      const needsQuote = get().draft && planId === get().state?.planId ? planNeedsPrices(get().draft!) : plan.needsPrices
      // 跨赛季方案使用其所属赛季的最新报价，避免把当前赛季的报价时间传给其它赛季。
      const value = needsQuote && plan.leagueId === scope?.leagueId && scope?.quoteAt ? scope.quoteAt : undefined
      const ok = await withBusy('install', () => manage(planId, plan.installed ? 'refresh' : 'install', value))
      if (ok?.error) get().setToast({ tone: 'ember', text: ok.error })
      else if (ok) get().setToast({ tone: 'sage', text: '已写入游戏过滤器目录。请在游戏内选择该过滤器。' })
      else get().setToast({ tone: 'ember', text: get().error ?? '安装失败。' })
    },

    async regenerateScheme(planId) { await get().installScheme(planId) },

    async copyScheme(planId) {
      const plan = get().state?.library.plans.find((row) => row.id === planId)
      if (!plan) return
      const name = `${plan.name} 副本`
      await withBusy('duplicate-plan', () => manage(planId, 'duplicate-plan', name))
      get().setToast({ tone: 'sage', text: '已复制方案。' })
    },

    async renameScheme(planId, name) {
      const ok = await withBusy('rename-plan', () => manage(planId, 'rename-plan', name.trim()))
      if (!ok) {
        get().setToast({ tone: 'ember', text: get().error ?? '重命名失败。' })
        return false
      }
      set({ dialog: undefined, dialogValue: '' })
      get().setToast({ tone: 'sage', text: '已重命名。' })
      return true
    },

    async deleteScheme(planId, removeFile) {
      await withBusy('delete-plan', () => manage(planId, 'delete-plan', removeFile))
      set({ dialog: undefined, selectedSchemeId: undefined, schemeDetail: undefined })
      get().setToast({ tone: 'sage', text: '已删除方案。' })
    },

    async uninstallScheme(planId) {
      await withBusy('uninstall', () => manage(planId, 'uninstall'))
      set({ dialog: undefined })
      get().setToast({ tone: 'sage', text: '已卸载生成的过滤器文件。' })
    },

    async shareScheme(planId) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      try {
        const detail = await bridge.run(scope.realm, scope.leagueId, 'peek-plan', planId, get().state!.planId)
        if (!detail.plan) throw new Error('该方案没有可分享的内容。')
        const code = encodeFilterShareCode(detail.name, detail.plan)
        set({ dialog: { kind: 'share', planId }, dialogValue: code })
      } catch (cause) {
        get().setToast({ tone: 'ember', text: cause instanceof Error ? cause.message : String(cause) })
      }
    },

    async downloadZip(planId) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      const detail = await bridge.run(scope.realm, scope.leagueId, 'peek-plan', planId, get().state!.planId)
      const plan = detail.plan
      if (!plan) throw new Error('该方案没有可下载的内容。')
      const { buildZip } = await import('@/engine/filterZip')
      const needsQuote = planNeedsPrices(plan)
      const result = await withBusy('preview-plan', () => bridge.run(scope.realm, scope.leagueId, 'preview-plan', { plan, quoteAt: needsQuote ? scope.quoteAt : undefined }, get().state!.planId))
      if (!result || !result.planPreview) throw new Error(result?.error ?? '无法生成过滤器内容。')
      const bytes = buildZip([{ name: `${detail.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || '方案'}.filter`, data: new TextEncoder().encode(result.planPreview.text) }])
      downloadBytes(bytes, `${detail.name}.zip`)
      get().setToast({ tone: 'sage', text: '已生成 ZIP 下载。' })
    },

    async importShare(name, plan) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      const ok = await withBusy('create-plan', async () => {
        const created = await bridge.run(scope.realm, scope.leagueId, 'create-plan', name || '导入方案', get().state!.planId)
        if (!created || !('realm' in created)) return undefined
        const saved = await bridge.run(scope.realm, scope.leagueId, 'save-plan', plan, created.planId)
        if (!saved || !('realm' in saved)) throw new Error('导入失败，未能保存方案内容。')
        await get().reload()
        set({ dialog: undefined, dialogValue: '', dialogName: '' })
        get().setToast({ tone: 'sage', text: '已导入方案。' })
        return saved
      })
      void ok
    },

    async saveDraft() {
      const { scope, bridge, draft } = get()
      if (!scope || !bridge || !draft) return
      const normalized = validateFilterPlan(draft)
      if (!get().editingId) {
        const ok = await withBusy('create-plan', async () => {
          const created = await bridge.run(scope.realm, scope.leagueId, 'create-plan', { name: get().dialogName.trim() || '新方案', basePath: get().draftBasePath }, get().state!.planId)
          if (!created || !('realm' in created)) return undefined
          const saved = await bridge.run(scope.realm, scope.leagueId, 'save-plan', normalized, created.planId)
          if (!saved || !('realm' in saved)) throw new Error('保存失败。')
          await get().reload()
          set({ view: 'editor', editingId: created.planId, editingNew: false, draftBasePath: undefined, draft: normalized, dialog: undefined, dialogName: '' })
          get().setToast({ tone: 'sage', text: '已保存方案。下一步：安装到游戏。' })
          return saved
        })
        void ok
        return
      }
      const saved = await withBusy('save-plan', () => bridge.run(scope.realm, scope.leagueId, 'save-plan', normalized, get().editingId!))
      if (!saved || !('realm' in saved)) return
      set({ state: saved, draft: normalized })
      if (!saved.installedPath) {
        get().setToast({ tone: 'sage', text: '已保存方案。' })
        return
      }
      if (planNeedsPrices(normalized) && quoteTooOldForSave(scope, normalized)) {
        get().setToast({ tone: 'gold', text: '方案已保存。行情缓存已超过 45 分钟，未更新游戏过滤器；请刷新行情后再保存一次。' })
        return
      }
      const refreshValue = planNeedsPrices(normalized)
        ? { quoteAt: scope.snapshot!.fetchedAt, allowRecentQuote: true }
        : undefined
      const regenerated = await withBusy('refresh', () => bridge.run(scope.realm, scope.leagueId, 'refresh', refreshValue, get().editingId!))
      if (!regenerated || !('realm' in regenerated)) {
        get().setToast({ tone: 'ember', text: `方案已保存，但更新游戏过滤器文件失败：${get().error ?? '未知错误'}` })
        return
      }
      set({ state: regenerated })
      get().setToast({ tone: 'sage', text: '已保存方案，并更新了游戏过滤器文件。' })
    },

    requestSave() {
      if (!get().editingId) set({ dialog: { kind: 'save-name' } })
      else void get().saveDraft()
    },

    async generatePreview() {
      const { scope, bridge, draft } = get()
      if (!scope || !bridge || !draft) return
      set({ previewOpen: true, previewBusy: true, previewError: undefined, preview: undefined })
      try {
        const plan = validateFilterPlan(draft)
        const needsQuote = planNeedsPrices(plan)
        const at = needsQuote ? scope.quoteAt : undefined
        const result = await bridge.run(scope.realm, scope.leagueId, 'preview-plan', { plan, quoteAt: at, ...(get().editingNew ? { basePath: get().draftBasePath ?? null } : {}) }, get().state!.planId)
        if (result && 'realm' in result) {
          set({
            state: result, preview: result.planPreview, previewMeta: {
              fileName: result.planPreview?.fileName, quoteAt: at, baseName: baseFileLabel(result.basePath), matched: result.matched,
            }, previewError: result.error,
          })
        }
      } catch (cause) {
        set({ previewError: cause instanceof Error ? cause.message : String(cause) })
      } finally {
        set({ previewBusy: false })
      }
    },

    async installCurrent() {
      const { scope, draft, state } = get()
      if (!scope || !draft) return
      if (get().editingNew) throw new Error('请先保存方案，再安装到游戏。')
      const plan = validateFilterPlan(draft)
      const needsQuote = planNeedsPrices(plan)
      const at = needsQuote ? scope.quoteAt : undefined
      const op = state?.installedPath ? 'refresh' : 'install'
      const ok = await withBusy(op, () => get().bridge!.run(scope.realm, scope.leagueId, op, at, state!.planId))
      if (ok && 'realm' in ok) {
        set({ state: ok, draft: plan })
        get().setToast(ok.error
          ? { tone: 'ember', text: ok.error }
          : { tone: 'sage', text: '已安装到游戏过滤器目录。请在游戏内选择该过滤器。' })
      }
    },

    setDraft(patch) { set((current) => current.draft ? { draft: { ...current.draft, ...patch } } : current) },

    updateRule(ruleId, patch) {
      set((current) => {
        if (!current.draft) return current
        return { draft: { ...current.draft, rules: current.draft.rules.map((rule) => {
          if (rule.id !== ruleId) return rule
          if (!patch.items) return { ...rule, ...patch }
          const { syncItemsWithCatalog: _syncItemsWithCatalog, ...manual } = rule
          return { ...manual, ...patch }
        }) } }
      })
    },

    removeRule(ruleId) {
      set((current) => {
        if (!current.draft) return current
        const rules = current.draft.rules.filter((rule) => rule.id !== ruleId)
        return { draft: { ...current.draft, rules }, activeRuleId: current.activeRuleId === ruleId ? rules[0]?.id : current.activeRuleId }
      })
    },

    moveRule(ruleId, delta) {
      set((current) => {
        if (!current.draft) return current
        const rules = [...current.draft.rules]
        const index = rules.findIndex((rule) => rule.id === ruleId)
        const next = index + delta
        if (index < 0 || next < 0 || next >= rules.length) return current
        ;[rules[index], rules[next]] = [rules[next], rules[index]]
        return { draft: { ...current.draft, rules } }
      })
    },

    addRule() {
      set((current) => {
        if (!current.draft || current.draft.rules.length >= 500) return current
        const rule = createFilterRule(crypto.randomUUID(), `规则 ${current.draft.rules.length + 1}`)
        return { draft: { ...current.draft, rules: [...current.draft.rules, rule] }, activeRuleId: rule.id }
      })
    },

    setExcluded(ids) { get().setDraft({ excluded: ids }) },

    async pickBaseFile() {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      if (get().editingNew) {
        const path = await withBusy('base', () => bridge.run(scope.realm, scope.leagueId, 'pick-base-file', undefined, get().state!.planId))
        if (path) void get().setBasePath(path)
        return
      }
      const next = await withBusy('base', () => bridge.run(scope.realm, scope.leagueId, 'base', undefined, get().state!.planId))
      if (next && 'realm' in next) set({ state: next })
    },

    async scanBaseFilters() {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      set({ scanBusy: true, scanError: undefined })
      try {
        const result = await bridge.run(scope.realm, scope.leagueId, 'scan-base-filters', undefined, get().state!.planId)
        if (Array.isArray(result)) set({ scanResults: result })
      } catch (cause) {
        set({ scanError: cause instanceof Error ? cause.message : String(cause) })
      } finally { set({ scanBusy: false }) }
    },

    async setBasePath(path) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      if (get().editingNew) {
        set({ draftBasePath: path, basePicker: undefined })
        get().setToast({ tone: 'sage', text: '已选择基础过滤器，保存方案时生效。' })
        void get().refreshBaseInspection()
        return
      }
      const next = await withBusy('set-base', () => bridge.run(scope.realm, scope.leagueId, 'set-base', path, get().state!.planId))
      if (next && 'realm' in next) {
        set({ state: next, basePicker: undefined })
        get().setToast({ tone: 'sage', text: '已设置基础过滤器。' })
        void get().refreshBaseInspection()
      }
    },

    async clearBase() {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      if (get().editingNew) {
        set({ draftBasePath: undefined, baseInspection: undefined, baseInspectionError: undefined })
        get().setToast({ tone: 'sage', text: '已移除待保存的基础过滤器。' })
        return
      }
      const next = await withBusy('clear-base', () => bridge.run(scope.realm, scope.leagueId, 'clear-base', undefined, get().state!.planId))
      if (next && 'realm' in next) {
        set({ state: next })
        get().setToast({ tone: 'sage', text: '已清除基础过滤器。' })
        void get().refreshBaseInspection()
      }
    },

    async listNeverSink(force = false) {
      const { bridge, neversinkBusy, neversinkLoaded } = get()
      if (!bridge || neversinkBusy || (!force && neversinkLoaded)) return
      set({
        neversinkBusy: true,
        neversinkError: undefined,
        neversink: get().neversink ?? fallbackNeverSinkCatalog(),
      })
      try { set({ neversink: await bridge.neversinkList(force), neversinkLoaded: true }) }
      catch (cause) {
        set({
          neversink: get().neversink ?? fallbackNeverSinkCatalog(),
          neversinkLoaded: true,
          neversinkError: cause instanceof Error ? cause.message : String(cause),
        })
      }
      finally { set({ neversinkBusy: false }) }
    },

    async downloadNeverSink(asset) {
      const { bridge, neversinkDownloadBusy } = get()
      if (!bridge || neversinkDownloadBusy) return
      set({ neversinkDownloadBusy: asset.url, neversinkError: undefined })
      try {
        const currentBase = get().editingNew ? get().draftBasePath : get().state?.basePath
        const currentName = currentBase?.split(/[\\/]/).pop()
        const updating = currentName !== undefined && parseNeverSinkTier(asset.name) !== undefined && parseNeverSinkTier(asset.name) === parseNeverSinkTier(currentName)
        const { path } = await bridge.neversinkDownload({ url: asset.url, tag: get().neversink?.tag ?? 'main' })
        await get().setBasePath(path)
        set({ basePicker: undefined })
        get().setToast({ tone: 'sage', text: get().editingNew ? `已下载 ${asset.name}，保存方案时生效。` : updating ? `已更新 ${asset.name}。` : `已下载并应用 ${asset.name}。` })
      } catch (cause) {
        set({ neversinkError: cause instanceof Error ? cause.message : String(cause) })
      } finally { set({ neversinkDownloadBusy: undefined }) }
    },

    async updateSettings(intervalMinutes, paused) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      const next = await withBusy('set-settings', () => bridge.run(scope.realm, scope.leagueId, 'set-settings', { intervalMinutes, paused }, get().state!.planId))
      if (next && 'realm' in next) set({ state: next })
      get().setToast({ tone: 'sage', text: '已应用自动刷新设置。' })
    },

    async saveDirectory(directory) {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      const next = await withBusy(directory ? 'set-filter-directory' : 'clear-filter-directory', () => bridge.run(scope.realm, scope.leagueId, directory ? 'set-filter-directory' : 'clear-filter-directory', directory, get().state!.planId))
      if (next && 'realm' in next) set({ state: next })
    },

    async pickDirectory() {
      const { scope, bridge } = get()
      if (!scope || !bridge) return
      const next = await withBusy('pick-filter-directory', () => bridge.run(scope.realm, scope.leagueId, 'pick-filter-directory' as LiveFilterOperation, undefined, get().state!.planId))
      if (next && 'realm' in next) set({ state: next })
    },

    async detectDirectory() {
      const { scope, bridge, directoryDetecting } = get()
      if (!scope || !bridge || directoryDetecting) return
      set({ directoryDetecting: true, directoryDetectionError: undefined })
      try { set({ directoryDetection: await bridge.detectDirectory(scope.realm) }) }
      catch (cause) { set({ directoryDetectionError: cause instanceof Error ? cause.message : String(cause) }) }
      finally { set({ directoryDetecting: false }) }
    },

    setSelectedSchemeId(id) { set({ selectedSchemeId: id }) },
    setActiveRuleId(id) { set({ activeRuleId: id }) },
    setBaseFilterOpen(open) { set({ baseFilterOpen: open }) },
    setDialog(dialog) { set({ dialog, dialogValue: dialog?.kind === 'rename' ? '' : get().dialogValue, removeFile: false }) },
    setPicker(picker) { set({ picker }) },
    setBasePicker(picker) { set({ basePicker: picker, scanError: undefined, neversinkError: undefined }) },
    setPreviewOpen(open) { set({ previewOpen: open, previewError: undefined }) },
    setPaletteOpen(open) { set({ paletteOpen: open }) },
    setInspectorWidth(width) { set({ inspectorWidth: Math.min(460, Math.max(280, width)) }) },
  }
})

export function isDirty(draft?: FilterPlan, saved?: FilterPlan): boolean {
  if (!draft) return false
  if (!saved) return JSON.stringify(draft) !== JSON.stringify(empty)
  try { return JSON.stringify(validateFilterPlan(draft)) !== JSON.stringify(validateFilterPlan(saved)) }
  catch { return true }
}

export function libraryPlans(state?: LiveFilterState): LiveFilterLibraryPlan[] {
  return state?.library.plans ?? []
}

function downloadBytes(bytes: Uint8Array, name: string) {
  const blob = new Blob([bytes], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}
