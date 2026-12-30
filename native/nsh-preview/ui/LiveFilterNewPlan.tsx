import { cleanup, computed, effect, Scroll, signal, View, type ViewRef } from 'nsh'
import { validateFilterPlan } from '@/engine/filterPlanConfig'
import { defaultFilterPlan } from '@/engine/filterPlanDefaults'
import type { Language } from '@/i18n/translationLoader'
import type { FilterPlan, FilterPlanItem } from '@/types/filterPlan'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { compileFilterPreview, createLiveFilterEditorQuote, filterWriteBlockers, freshFilterQuote, pickFilterBase, readCachedFilterQuote, readFilterCatalog, type FilterBaseFile, type FilterPreviewResult } from './liveFilterInputs'
import { syncNativeFilterPlan } from './liveFilterCatalog'
import { createLiveFilterBaseSection, LiveFilterBaseHeader } from './LiveFilterBaseHeader'
import { LiveFilterBasePicker } from './LiveFilterBasePicker'
import { createLiveFilterPalette, LiveFilterCommandButton, type LiveFilterCommand } from './LiveFilterCommandPalette'
import { bindLiveFilterEditorShortcuts } from './LiveFilterEditorShortcuts'
import { LiveFilterInspector, type LiveFilterInspectorState } from './LiveFilterInspector'
import { LiveFilterPlanGuide } from './LiveFilterPlanGuide'
import { createLiveFilterPreviewView, LiveFilterPreviewView } from './LiveFilterPreview'
import { LiveFilterRuleEditor } from './LiveFilterRuleEditor'
import { LiveFilterSkippedItemsEditor, LiveFilterSkippedSummary } from './LiveFilterItemPicker'
import { LiveFilterEditorStatusBar } from './LiveFilterStatusBar'
import { NeverSinkPicker } from './NeverSinkPicker'

export function LiveFilterNewPlan(props: {
  t: Translate; realm: MarketRealm; language: Language; initialLeague: string; catalog: FilterPlanItem[]; locked: boolean;
  inspector: LiveFilterInspectorState;
  quoteRevision: () => number;
  run: (action: () => Promise<void>) => Promise<void>;
  copyText: (text: string, isCurrent: () => boolean) => Promise<boolean>;
  save: (name: string, league: string, plan: FilterPlan, base: FilterBaseFile) => Promise<void>;
  onCancel: () => void;
  onPickerChange: (open: boolean) => void; rulesHelpOpen: boolean; onRulesHelpChange: (open: boolean) => void;
}) {
  const { t } = props
  const name = signal('')
  const league = signal(props.initialLeague)
  const base = signal<FilterBaseFile | null>(null)
  const initialPlan = defaultFilterPlan(props.catalog)
  const catalog = signal(props.catalog)
  const draft = signal(initialPlan)
  const hasPresetRules = computed(() => JSON.stringify(draft().rules) === JSON.stringify(syncNativeFilterPlan(initialPlan, catalog()).rules))
  const basePicker = signal<'folder' | 'neversink' | null>(null)
  const editingSkipped = signal(false)
  const guideOpen = signal(true)
  let editorBody: ViewRef | undefined
  const confirmSave = signal(false)
  const preview = signal<FilterPreviewResult | null>(null)
  const copyResult = signal<'copied' | 'failed' | null>(null)
  const previewView = createLiveFilterPreviewView()
  const pickingItems = signal(false)
  const editorReady = () => !pickingItems() && !editingSkipped() && !props.locked && !basePicker() && !confirmSave() && !preview() && !props.rulesHelpOpen
  effect(() => { props.onPickerChange(pickingItems() || editingSkipped() || !!basePicker()) })
  const previewInputs = computed(() => {
    const selectedBase = base(), scope = { realm: props.realm, league: league().trim() }
    return editorReady() && selectedBase && scope.league ? { selectedBase, scope } : null
  })
  const palette = createLiveFilterPalette(editorReady)
  const baseSection = createLiveFilterBaseSection(t)
  const canSave = () => !props.locked && !basePicker() && !!name().trim() && !!league().trim() && !!base()
  const editorShortcuts = () => editorReady() && !palette.open()
  const editorQuote = createLiveFilterEditorQuote(() => ({ realm: props.realm, league: league().trim() }), props.quoteRevision)
  effect(() => {
    const quote = editorQuote()
    catalog.set(props.catalog)
    let active = true
    void readFilterCatalog(props.language, quote).then(items => {
      if (!active) return
      catalog.set(items)
      draft.set(syncNativeFilterPlan(draft(), items))
    }).catch(error => { if (active) void props.run(async () => { throw error }) })
    cleanup(() => { active = false })
  })
  bindLiveFilterEditorShortcuts(editorShortcuts, requestSave, generate)
  const saveTitle = () => t('liveFilter.saveNewNshFilterPlan')
  const previewTitle = () => t('liveFilter.newFilterPlanPreview')
  const commands = computed((): LiveFilterCommand[] => {
    const group = t('liveFilter.plan')
    const entries: LiveFilterCommand[] = []
    if (canSave()) entries.push({ id: 'save', label: t('liveFilter.savePlan'), group, run: requestSave })
    if (previewInputs()) entries.push({ id: 'preview', label: t('liveFilter.generatePreview'), group, run: generate })
    entries.push({ id: 'cancel', label: t('liveFilter.cancelNewFilterPlan'), group, run: props.onCancel })
    entries.push(baseSection.command())
    if (base()) entries.push({ id: 'skipped', group: t('toolbar.edit'),
      label: editingSkipped() ? t('liveFilter.doneEditingSkippedItems')
        : t('liveFilter.editSkippedItems'),
      run: () => editingSkipped.set(!editingSkipped()) })
    return entries
  })
  let mounted = true
  cleanup(() => { mounted = false; props.onPickerChange(false) })

  function chooseBase() {
    void props.run(async () => {
      const file = await pickFilterBase()
      if (mounted && file) usePickedBase(file)
    })
  }

  function usePickedBase(file: FilterBaseFile) {
    base.set(file)
    closeBasePicker()
  }

  function closeBasePicker() {
    basePicker.set(null)
  }

  function openBasePicker(source: 'folder' | 'neversink') {
    if (!editorReady()) return
    basePicker.set(source)
  }

  function reviewRules() {
    if (!editorReady()) return
    editingSkipped.set(false)
    editorBody?.reveal({ animated: false })
  }

  function save() {
    const selectedBase = base()
    if (!selectedBase || !canSave()) return
    void props.run(() => props.save(name(), league().trim(), draft(), selectedBase))
  }

  function requestSave() {
    if (editorReady() && canSave()) confirmSave.set(true)
  }

  function generate() {
    const inputs = previewInputs()
    if (!inputs) return
    const { selectedBase, scope } = inputs
    const value = draft()
    void props.run(async () => {
      const plan = validateFilterPlan(value)
      const quote = await readCachedFilterQuote(scope.realm, scope.league)
      const items = await readFilterCatalog(props.language, freshFilterQuote(quote, scope.realm, scope.league))
      const { result } = compileFilterPreview(plan, items, scope, { base: selectedBase.text, baseName: selectedBase.name, quote }, t)
      if (!mounted) return
      previewView.reset()
      copyResult.set(null)
      preview.set(result)
    })
  }

  function copyPreview() {
    const current = preview()
    if (!current || current.planPreview.unsafe.length) return
    void props.run(async () => {
      copyResult.set(null)
      const isCurrent = () => mounted && preview() === current
      const copied = await props.copyText(current.planPreview.text, isCurrent)
      if (isCurrent()) copyResult.set(copied ? 'copied' : 'failed')
    })
  }

  return <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
    <If when={confirmSave()}>
      <Dialog open role="alertdialog" accessibilityLabel={saveTitle()} animation="none" closeOnBackdropPress={false}
        onOpenChange={({ open }) => { if (!open) confirmSave.set(false) }} backdropStyle={{ backgroundColor: '#030504b8' }}
        style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 480, padding: 16, gap: 8, borderRadius: 6, borderWidth: 1, borderColor: '#5c5138', backgroundColor: '#151713' }}>
          <Caption value={saveTitle()} />
          <Caption value={`${name().trim()} · ${league().trim()}`} />
          <View style={row}>
            <Action label={t('liveFilter.cancelSavingNewPlan')}
              onPress={() => confirmSave.set(false)} />
            <Action label={t('liveFilter.saveNewNshPlan')}
              disabled={!canSave()} onPress={() => { confirmSave.set(false); save() }} />
          </View>
        </View>
      </Dialog>
    </If>
    <If when={preview()}>
      <Dialog open role="dialog" accessibilityLabel={previewTitle()} animation="none"
        onOpenChange={({ open }) => { if (!open) preview.set(null) }} backdropStyle={{ backgroundColor: '#030504b8' }}
        style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 780, height: '85%', padding: 16, gap: 8, borderRadius: 6, borderWidth: 1, borderColor: '#5c5138', backgroundColor: '#151713' }}>
          <View style={row}>
            <Caption value={previewTitle()} />
            <Action label={t('liveFilter.copyFilterPreview')}
              disabled={props.locked || !!preview()?.planPreview.unsafe.length} onPress={copyPreview} />
            <Action label={t('liveFilter.closePreview')} onPress={() => preview.set(null)} />
          </View>
          <If when={copyResult() === 'copied'}>
            <Caption value={t('liveFilter.filterPreviewCopied')} />
          </If>
          <If when={copyResult() === 'failed'}>
            <Caption value={t('liveFilter.couldNotCopyTheFilterPreview')} color="#ffac98" />
          </If>
          <LiveFilterPreviewView view={previewView} preview={preview()!} blockers={filterWriteBlockers(preview()!.planPreview)} league={league().trim()} t={t} />
        </View>
      </Dialog>
    </If>
    <Caption value={props.realm === 'cn' ? t('liveFilter.newFilterPlanChinaRealm')
      : t('liveFilter.newFilterPlanGlobalRealm')} />
    <View style={row}>
      <LiveFilterCommandButton palette={palette} t={t} />
      <Field label={t('liveFilter.newPlanName')} value={name()} onChange={name.set} disabled={props.locked} autoFocus />
      <Field label={t('liveFilter.planLeague')} value={league()} onChange={league.set} disabled={props.locked} />
      <Action label={t('liveFilter.generateFilterPreview')}
        disabled={!previewInputs()} onPress={generate} />
      <Action label={t('liveFilter.saveNewFilterPlan')} onPress={requestSave}
        disabled={!editorReady() || !canSave()} />
      <Action label={t('liveFilter.cancelNewFilterPlan')} onPress={props.onCancel} disabled={props.locked} />
    </View>
    <View style={{ flex: 1, minHeight: 0, gap: 12, flexDirection: 'row', position: 'relative' }}
      onLayout={({ bounds }) => props.inspector.setViewportWidth(bounds.size.width)}>
      <Scroll style={{ flex: 1, minHeight: 0, minWidth: 0 }} contentStyle={{ flexGrow: 1, gap: 8 }}>
        <LiveFilterPlanGuide t={t} baseName={base()?.name} hasPresetRules={hasPresetRules()} ruleCount={draft().rules.length}
          expanded={guideOpen()} onToggle={() => guideOpen.set(!guideOpen())}
          enabled={editorReady()} canSave={editorReady() && canSave()}
          onNeverSink={() => openBasePicker('neversink')} onScan={() => openBasePicker('folder')}
          onReviewRules={reviewRules} onSave={requestSave} />
        <View style={row}>
          <LiveFilterBaseHeader section={baseSection} baseName={base()?.name} skippedCount={base() ? draft().excluded.length : undefined}
            disabled={props.locked || !!basePicker()} t={t} />
          <If when={baseSection.open()}>
            <Action label={t('liveFilter.chooseBaseFilterProgress')}
              disabled={props.locked || !!basePicker()} onPress={chooseBase} />
            <Action label={t('liveFilter.scanPreferredFilterFolder')}
              disabled={props.locked || !!basePicker()} onPress={() => openBasePicker('folder')} />
            <Action label={t('liveFilter.downloadNeverSinkBase')}
              disabled={props.locked || !!basePicker()} onPress={() => openBasePicker('neversink')} />
            <If when={base()}>
              <Action label={t('liveFilter.clearBaseFilter')}
                disabled={props.locked || !!basePicker()} onPress={() => { base.set(null); editingSkipped.set(false) }} />
              <Action label={t('liveFilter.editSkippedItems')}
                disabled={props.locked || !!basePicker() || editingSkipped()} onPress={() => editingSkipped.set(true)} />
            </If>
          </If>
        </View>
        <If when={baseSection.open() && base()}>
          <LiveFilterSkippedSummary ids={draft().excluded} catalog={catalog()} t={t} locked={props.locked || !!basePicker()}
            onClear={() => draft.set({ ...draft(), excluded: [] })} />
        </If>
        <View ref={view => { editorBody = view }} style={{ flex: 1, minHeight: 400, gap: 8 }}>
          <If when={basePicker() === 'folder'}>
            <LiveFilterBasePicker t={t} locked={props.locked} onClose={closeBasePicker} onUse={usePickedBase} />
          </If>
          <If when={basePicker() === 'neversink'}>
            <NeverSinkPicker t={t} locked={props.locked} onClose={closeBasePicker} onUse={usePickedBase} />
          </If>
          <If when={editingSkipped()}>
            <LiveFilterSkippedItemsEditor ids={draft().excluded} catalog={catalog()} t={t} locked={props.locked}
              onChange={excluded => draft.set({ ...draft(), excluded })} onClose={() => editingSkipped.set(false)} />
          </If>
          <LiveFilterRuleEditor rules={draft().rules} catalog={catalog()} quote={editorQuote()} base={base()?.text ?? null} t={t}
            locked={props.locked} onChange={rules => draft.set({ ...draft(), rules })} palette={palette} commands={commands()}
            onPickerChange={pickingItems.set} rulesHelpOpen={props.rulesHelpOpen} onRulesHelpChange={props.onRulesHelpChange} />
        </View>
      </Scroll>
      <If when={props.inspector.open()}>
        <LiveFilterInspector inspector={props.inspector} t={t} name={name() || t('liveFilter.newPlan')}
          league={league().trim()} baseName={base()?.name} draft={draft()} />
      </If>
    </View>
    <LiveFilterEditorStatusBar quoteAt={editorQuote()?.fetchedAt} t={t} save={editorShortcuts() && canSave()}
      preview={editorShortcuts() && !!previewInputs()} switchRule={editorShortcuts() && !editingSkipped() && draft().rules.length > 1} />
  </View>
}
