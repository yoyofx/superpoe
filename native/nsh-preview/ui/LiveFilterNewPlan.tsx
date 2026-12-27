import { cleanup, computed, effect, Scroll, signal, View, type ViewRef } from 'nsh'
import { validateFilterPlan } from '@/engine/filterPlanConfig'
import { defaultFilterPlan } from '@/engine/filterPlanDefaults'
import type { Language } from '@/i18n/translationLoader'
import type { FilterPlan, FilterPlanItem } from '@/types/filterPlan'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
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
  const saveTitle = () => t('Save new NSH filter plan?', '保存新的 NSH 过滤器方案？', '儲存新的 NSH 過濾器方案？', '새 NSH 필터 계획을 저장할까요?')
  const previewTitle = () => t('New filter plan preview', '新过滤器方案预览', '新過濾器方案預覽', '새 필터 계획 미리보기')
  const commands = computed((): LiveFilterCommand[] => {
    const group = t('Plan', '方案', '方案', '계획')
    const entries: LiveFilterCommand[] = []
    if (canSave()) entries.push({ id: 'save', label: t('Save plan', '保存方案', '儲存方案', '계획 저장'), group, run: requestSave })
    if (previewInputs()) entries.push({ id: 'preview', label: t('Generate preview', '生成预览', '產生預覽', '미리보기 생성'), group, run: generate })
    entries.push({ id: 'cancel', label: t('Cancel new filter plan', '取消新建方案', '取消新建方案', '새 계획 취소'), group, run: props.onCancel })
    entries.push(baseSection.command())
    if (base()) entries.push({ id: 'skipped', group: t('Edit', '编辑', '編輯', '편집'),
      label: editingSkipped() ? t('Done editing skipped items', '完成名单编辑', '完成名單編輯', '목록 편집 완료')
        : t('Edit skipped items', '编辑跳过物品', '編輯跳過物品', '건너뛸 아이템 편집'),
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
            <Action label={t('Cancel saving new plan', '取消保存新方案', '取消儲存新方案', '새 계획 저장 취소')}
              onPress={() => confirmSave.set(false)} />
            <Action label={t('Save new NSH plan', '保存新的 NSH 方案', '儲存新的 NSH 方案', '새 NSH 계획 저장')}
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
            <Action label={t('Copy filter preview', '复制生成文本', '複製產生的文字', '생성한 필터 복사')}
              disabled={props.locked || !!preview()?.planPreview.unsafe.length} onPress={copyPreview} />
            <Action label={t('Close preview', '关闭预览', '關閉預覽', '미리보기 닫기')} onPress={() => preview.set(null)} />
          </View>
          <If when={copyResult() === 'copied'}>
            <Caption value={t('Filter preview copied.', '已复制过滤器预览。', '已複製過濾器預覽。', '필터 미리보기를 복사했습니다.')} />
          </If>
          <If when={copyResult() === 'failed'}>
            <Caption value={t('Could not copy the filter preview.', '无法复制过滤器预览。', '無法複製過濾器預覽。', '필터 미리보기를 복사할 수 없습니다.')} color="#ffac98" />
          </If>
          <LiveFilterPreviewView view={previewView} preview={preview()!} blockers={filterWriteBlockers(preview()!.planPreview)} league={league().trim()} t={t} />
        </View>
      </Dialog>
    </If>
    <Caption value={props.realm === 'cn' ? t('New filter plan · China realm', '新建过滤器方案 · 国服', '新建過濾器方案 · 國服', '새 필터 계획 · 중국 서버')
      : t('New filter plan · Global realm', '新建过滤器方案 · 国际服', '新建過濾器方案 · 國際服', '새 필터 계획 · 글로벌 서버')} />
    <View style={row}>
      <LiveFilterCommandButton palette={palette} t={t} />
      <Field label={t('New plan name', '新方案名称', '新方案名稱', '새 계획 이름')} value={name()} onChange={name.set} disabled={props.locked} autoFocus />
      <Field label={t('Plan league', '方案赛季', '方案賽季', '계획 리그')} value={league()} onChange={league.set} disabled={props.locked} />
      <Action label={t('Generate filter preview', '生成过滤器预览', '產生過濾器預覽', '필터 미리보기 생성')}
        disabled={!previewInputs()} onPress={generate} />
      <Action label={t('Save new filter plan', '保存新过滤器方案', '儲存新過濾器方案', '새 필터 계획 저장')} onPress={requestSave}
        disabled={!editorReady() || !canSave()} />
      <Action label={t('Cancel new filter plan', '取消新建方案', '取消新建方案', '새 계획 취소')} onPress={props.onCancel} disabled={props.locked} />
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
            <Action label={t('Choose base .filter…', '选择基础 .filter…', '選擇基礎 .filter…', '기본 .filter 선택…')}
              disabled={props.locked || !!basePicker()} onPress={chooseBase} />
            <Action label={t('Scan preferred filter folder', '扫描首选过滤器目录', '掃描偏好過濾器目錄', '기본 필터 폴더 검색')}
              disabled={props.locked || !!basePicker()} onPress={() => openBasePicker('folder')} />
            <Action label={t('Download NeverSink base', '下载 NeverSink 底滤', '下載 NeverSink 底濾', 'NeverSink 기본 필터 다운로드')}
              disabled={props.locked || !!basePicker()} onPress={() => openBasePicker('neversink')} />
            <If when={base()}>
              <Action label={t('Clear base filter', '清除基础过滤器', '清除基礎過濾器', '기본 필터 지우기')}
                disabled={props.locked || !!basePicker()} onPress={() => { base.set(null); editingSkipped.set(false) }} />
              <Action label={t('Edit skipped items', '编辑跳过物品', '編輯跳過物品', '건너뛸 아이템 편집')}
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
            <NeverSinkPicker t={t} language={props.language} locked={props.locked} onClose={closeBasePicker} onUse={usePickedBase} />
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
        <LiveFilterInspector inspector={props.inspector} t={t} name={name() || t('New plan', '新方案', '新方案', '새 계획')}
          league={league().trim()} baseName={base()?.name} draft={draft()} />
      </If>
    </View>
    <LiveFilterEditorStatusBar quoteAt={editorQuote()?.fetchedAt} t={t} save={editorShortcuts() && canSave()}
      preview={editorShortcuts() && !!previewInputs()} switchRule={editorShortcuts() && !editingSkipped() && draft().rules.length > 1} />
  </View>
}
