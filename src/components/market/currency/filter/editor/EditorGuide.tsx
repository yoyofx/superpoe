import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Download, FileSearch, Info, Save, Sparkles } from 'lucide-react'
import { planNeedsPrices } from '@/engine/filterPlanConfig'
import { useFilterLabel } from '../i18n'
import { baseFileLabel } from '../shared/neversink'
import { newPlanGuideContent } from '../shared/newPlanGuide'
import { Badge, Button, IconButton } from '../shared/ui'
import { isDirty, quoteTooOldForSave, useLiveFilterStore } from '../store'

function scrollToModule(id: 'base' | 'rules') {
  const store = useLiveFilterStore.getState()
  if (id === 'base') store.setBaseFilterOpen(true)
  requestAnimationFrame(() => document.getElementById(`fl-module-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

export function EditorGuide() {
  const l = useFilterLabel()
  const guide = newPlanGuideContent(l.language())
  const editingNew = useLiveFilterStore((state) => state.editingNew)
  const editingId = useLiveFilterStore((state) => state.editingId)
  const draft = useLiveFilterStore((state) => state.draft)
  const state = useLiveFilterStore((state) => state.state)
  const draftBasePath = useLiveFilterStore((state) => state.draftBasePath)
  const scope = useLiveFilterStore((state) => state.scope)
  const [collapsed, setCollapsed] = useState(() => !editingNew)

  useEffect(() => {
    if (editingNew) setCollapsed(false)
  }, [editingNew])

  const installed = !editingNew && Boolean(state?.installedPath)
  if (!draft || installed) return null

  const basePath = editingNew ? draftBasePath : state?.basePath
  const hasBase = Boolean(basePath) || draft.standalone
  const saved = !editingNew && Boolean(editingId)
  const dirty = saved ? isDirty(draft, state?.plan) : true
  const savedAndClean = saved && !dirty
  const staleQuotes = savedAndClean && planNeedsPrices(draft) && quoteTooOldForSave(scope, draft)
  const baseName = baseFileLabel(basePath)
  const rules = draft.rules.length

  const title = !hasBase
    ? guide.chooseBase.title
    : !saved
      ? guide.review.title
      : dirty
        ? guide.saved.needsSave.title
        : guide.saved.nextInstall.title
  const description = !hasBase
    ? guide.chooseBase.description
    : !saved
      ? guide.review.description
      : dirty
        ? guide.saved.needsSave.description
        : guide.saved.nextInstall.description

  const openNeverSink = () => {
    const store = useLiveFilterStore.getState()
    store.setBasePicker({ kind: 'neversink' })
    void store.listNeverSink()
  }
  const openScan = () => {
    const store = useLiveFilterStore.getState()
    store.setBasePicker({ kind: 'scan' })
    void store.scanBaseFilters()
  }
  const saveLabel = saved ? guide.saved.saveChanges : l('Save plan', '保存方案', '儲存方案')
  const installDisabledReason = !hasBase
    ? l('Choose a base filter first', '先选择基础过滤器', '先選擇基礎篩選器')
    : !savedAndClean
      ? l('Save the plan first', '请先保存方案', '請先儲存方案')
      : staleQuotes
        ? l('Refresh quotes first', '请先刷新行情', '請先重新整理行情')
        : undefined

  return <section className="fl-editor-guide" aria-labelledby="fl-editor-guide-title">
    <header className={`fl-editor-guide-head${collapsed ? ' fl-editor-guide-collapsed' : ''}`}>
      <span className="fl-editor-guide-mark" aria-hidden="true"><Sparkles /></span>
      <div className="fl-editor-guide-copy">
        <h2 id="fl-editor-guide-title">{title}</h2>
        <p>{description}</p>
      </div>
      <IconButton label={collapsed ? guide.expand : guide.collapse} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
        {collapsed ? <ChevronDown /> : <ChevronUp />}
      </IconButton>
    </header>
    {!collapsed && <>
      <ol className="fl-editor-guide-steps">
        <li className={`fl-editor-guide-step${hasBase ? ' is-done' : ' is-active'}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">{hasBase ? <Check /> : 1}</span>
            <h3>{guide.base.title}</h3>
            {hasBase && <Badge tone="sage">{guide.base.ready}</Badge>}
          </div>
          <p>{hasBase ? guide.base.chosen : guide.base.required}</p>
          {hasBase
            ? <span className="fl-editor-guide-value" title={baseName}>{baseName ?? l('Custom rules only', '仅自定义规则', '僅自訂規則')}</span>
            : <div className="fl-editor-guide-actions">
              <Button size="sm" variant="primary" onClick={openNeverSink}><Download />{l('NeverSink', 'NeverSink', 'NeverSink')}</Button>
              <Button size="sm" onClick={openScan}><FileSearch />{guide.base.scan}</Button>
            </div>}
        </li>
        <li className={`fl-editor-guide-step${rules > 0 ? ' is-ready' : ' is-active'}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">2</span>
            <h3>{guide.rules.title}</h3>
            {rules > 0 && <Badge>{guide.rules.preset}</Badge>}
          </div>
          <p>{rules > 0 ? guide.rules.presetDescription : guide.rules.emptyDescription}</p>
          <div className="fl-editor-guide-actions">
            <Button size="sm" onClick={() => scrollToModule('rules')}>{guide.rules.review}</Button>
          </div>
        </li>
        <li className={`fl-editor-guide-step${savedAndClean ? ' is-done' : hasBase ? ' is-active' : ''}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">{savedAndClean ? <Check /> : 3}</span>
            <h3>{guide.save.title}</h3>
            {savedAndClean && <Badge tone="sage">{guide.saved.badge}</Badge>}
          </div>
          <p>{savedAndClean
            ? guide.saved.savedDescription
            : guide.save.description}</p>
          {!savedAndClean && <div className="fl-editor-guide-actions">
            <Button size="sm" variant={hasBase ? 'primary' : 'default'} onClick={() => useLiveFilterStore.getState().requestSave()}><Save />{saveLabel}</Button>
          </div>}
        </li>
        <li className={`fl-editor-guide-step${savedAndClean ? ' is-active' : ''}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">4</span>
            <h3>{guide.install}</h3>
          </div>
          <p>{l(
            'Writes the filter file, then select it once in the in-game filter settings. Installed plans update automatically.',
            '写入过滤器文件，再在游戏内过滤器设置中选中一次。已安装方案之后会自动更新。',
            '寫入篩選器檔案，再在遊戲內篩選器設定中選取一次。已安裝方案之後會自動更新。',
          )}</p>
          <div className="fl-editor-guide-actions">
            <Button size="sm" variant="primary" disabled={Boolean(installDisabledReason)} title={installDisabledReason} onClick={() => void useLiveFilterStore.getState().installCurrent()}>
              {l('Install to game', '安装到游戏', '安裝到遊戲')}
            </Button>
          </div>
        </li>
      </ol>
      <div className="fl-editor-guide-foot">
        <Info aria-hidden="true" />
        <span>{l(
          'Installing only writes the file. Select this filter once in the game; after that, price changes are regenerated automatically.',
          '安装只负责写入文件，还需要在游戏内选中一次同名过滤器；之后行情变化会自动重新生成。',
          '安裝只負責寫入檔案，還需要在遊戲內選取一次同名篩選器；之後行情變化會自動重新產生。',
        )}</span>
      </div>
      {staleQuotes && <div className="fl-editor-guide-warning" role="status">
        <span>{l(
          'Installing needs fresh quotes. The current cache is missing or over 45 minutes old.',
          '安装需要最新行情。当前行情缓存为空或已超过 45 分钟。',
          '安裝需要最新行情。目前行情快取為空或已超過 45 分鐘。',
        )}</span>
        <Button size="sm" onClick={() => scope?.onRefreshQuotes?.()}>{l('Refresh quotes', '刷新行情', '重新整理行情')}</Button>
      </div>}
    </>}
  </section>
}
