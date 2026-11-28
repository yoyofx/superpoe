import { AlertTriangle, Eye, EyeOff, Save, X } from 'lucide-react'
import { EffectSummary, LootScene } from '../shared/LootScene'
import { isDirty, quoteTooOldForSave, ruleEffectsPending, shownRuleEffects, useLiveFilterStore } from '../store'
import { useFilterLabel } from '../i18n'
import { itemLabelOf } from '../shared/effects'
import { SoundPreviewButton } from '../shared/SoundPreview'
import { Alert, Badge, Button, EmptyState, StatusDot } from '../shared/ui'

function scrollToModule(id: string) {
  document.getElementById(`fl-module-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function Summary() {
  const l = useFilterLabel()
  const state = useLiveFilterStore((state) => state.state)
  const draft = useLiveFilterStore((state) => state.draft)
  const editingNew = useLiveFilterStore((state) => state.editingNew)
  const draftBasePath = useLiveFilterStore((state) => state.draftBasePath)
  const rules = draft?.rules ?? []
  const baseName = (editingNew ? draftBasePath : state?.basePath)?.split(/[\\/]/).pop()
  const rows: Array<{ label: string; value: string; warning?: boolean; jump: () => void }> = [
    { label: l('Base filter', '基础过滤器', '基礎篩選器'), value: baseName ?? l('Custom rules only', '仅自定义规则', '僅自訂規則'), jump: () => scrollToModule('base') },
    { label: l('Custom rules', '自定义规则', '自訂規則'), value: l(`${rules.length} rules · ${rules.filter((rule) => rule.enabled).length} enabled`, `${rules.length} 条 · 启用 ${rules.filter((rule) => rule.enabled).length}`, `${rules.length} 條 · 啟用 ${rules.filter((rule) => rule.enabled).length}`), jump: () => scrollToModule('rules') },
    { label: l('Hide rules', '隐藏规则', '隱藏規則'), value: `${rules.filter((rule) => rule.enabled && rule.hidden).length} ${l('rules', '条', '條')}`, jump: () => scrollToModule('rules') },
  ]
  if ((editingNew ? draftBasePath : state?.basePath)) rows.push({ label: l('Skipped items', '跳过物品', '跳過物品'), value: `${draft?.excluded.length ?? 0} ${l('items', '项', '項')}`, jump: () => scrollToModule('base') })
  return <section className="fl-inspector-summary">
    <h3>{l('Config summary', '配置摘要', '配置摘要')}</h3>
    <ul>{rows.map((row) => <li key={row.label}><button type="button" onClick={row.jump}><span>{row.label}</span><strong className={row.warning ? 'fl-text-ember' : ''} title={row.value}>{row.value}</strong></button></li>)}</ul>
  </section>
}

export function EditorInspector() {
  const l = useFilterLabel()
  const store = useLiveFilterStore()
  const draft = useLiveFilterStore((state) => state.draft)
  const editingNew = useLiveFilterStore((state) => state.editingNew)
  const draftBasePath = useLiveFilterStore((state) => state.draftBasePath)
  const baseInspection = useLiveFilterStore((state) => state.baseInspection)
  const hasBase = !!(editingNew ? draftBasePath : store.state?.basePath)
  const customFile = useLiveFilterStore((state) => state.customSounds[store.activeRuleId ?? ''])
  const rules = draft?.rules ?? []
  const active = rules.find((rule) => rule.id === store.activeRuleId) ?? rules[0]
  const dirty = isDirty(draft, useLiveFilterStore.getState().state?.plan)
  const shown = active ? shownRuleEffects(active, baseInspection) : {}
  const awaiting = ruleEffectsPending(active, { basePath: editingNew ? draftBasePath : store.state?.basePath, baseInspection, baseInspectionBusy: store.baseInspectionBusy, baseInspectionError: store.baseInspectionError })
  const sourceId = active?.inheritFrom
  const sourceStyle = sourceId ? baseInspection?.styles[sourceId] : undefined
  const previewBase = sourceId && (!sourceStyle || sourceStyle.warning) ? undefined : hasBase
  return <div className="fl-editor-inspector">
    <div className="fl-inspector-content">
      <section className="fl-inspector-preview">
        <div className="fl-inspector-section-head">
          <h3>{l('Live preview', '实时预览', '即時預覽')}</h3>
          {active && <SoundPreviewButton sound={shown.sound} file={customFile} />}
        </div>
        {active
          ? <>
              {sourceId && <p className="fl-preview-source">{l('Effect source', '特效来源', '特效來源')} · {itemLabelOf(useLiveFilterStore.getState().catalog, sourceId)}</p>}
              {awaiting
                ? <p className="fl-muted" role="status">{l('Reading base filter effects…', '正在读取基础过滤器特效…', '正在讀取基礎篩選器特效…')}</p>
                : <>
                    <LootScene rule={active} effects={shown} />
                    <EffectSummary effects={shown} inheritBase={!!previewBase} />
                  </>}
              <ul className="fl-preview-flags">
                {active.hidden && <li className="fl-text-ember"><EyeOff />{l('Hides matching items', '隐藏命中的物品', '隱藏命中的物品')}</li>}
                {!active.enabled && <li className="fl-muted">{l('Rule disabled', '规则已停用', '規則已停用')}</li>}
              </ul>
            </>
          : <EmptyState compact title={l('No rules yet', '还没有规则', '還沒有規則')} description={l('Add a rule to preview its drop effect here.', '新增一条规则后，这里会显示它在游戏里的掉落效果。', '新增一條規則後，這裡會顯示它在遊戲裡的掉落效果。')} />}
      </section>
      <Summary />
      {store.error && <Alert tone="ember">{store.error}</Alert>}
    </div>
    <footer className="fl-inspector-foot">
      <div className="fl-dirty-line">{dirty ? <Badge tone="gold"><StatusDot tone="gold" />{l('Unsaved', '未保存', '未儲存')}</Badge> : <Badge><StatusDot tone="sage" />{l('Saved', '已保存', '已儲存')}</Badge>}</div>
      <Button variant="primary" size="lg" disabled={!!store.busy} onClick={() => store.requestSave()}>
        <Save />{store.busy ? l('Saving…', '保存中…', '儲存中…') : l('Save plan', '保存方案', '儲存方案')}
        {quoteTooOldForSave(useLiveFilterStore((state) => state.scope), useLiveFilterStore((state) => state.draft)) && (
          <span className="fl-icon-gold" title={l(
            'Quotes are over 45 minutes old. Saving keeps the plan but does not update the in-game filter; refresh quotes first.',
            '行情缓存已超过 45 分钟。保存会保留方案，但不会更新游戏过滤器；请先刷新行情。',
            '行情快取已超過 45 分鐘。儲存會保留方案，但不會更新遊戲篩選器；請先重新整理行情。',
          )}><AlertTriangle aria-label={l('Stale quotes warning', '行情过期警告', '行情過期警告')} /></span>
        )}
      </Button>
      <div className="fl-inspector-foot-grid">
        <Button disabled={!!store.busy} onClick={() => void store.generatePreview()}><Eye />{l('Preview', '预览', '預覽')}</Button>
        <Button disabled={!!store.busy} onClick={() => store.requestLeaveEditor()}><X />{l('Cancel', '取消', '取消')}</Button>
      </div>
    </footer>
  </div>
}
