import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Download, FileSearch, Info, Save, Sparkles } from 'lucide-react'
import { planNeedsPrices } from '@/engine/filterPlanConfig'
import { useFilterLabel } from '../i18n'
import { baseFileLabel } from '../shared/neversink'
import { Badge, Button, IconButton } from '../shared/ui'
import { isDirty, quoteTooOldForSave, useLiveFilterStore } from '../store'

function scrollToModule(id: 'base' | 'rules') {
  const store = useLiveFilterStore.getState()
  if (id === 'base') store.setBaseFilterOpen(true)
  requestAnimationFrame(() => document.getElementById(`fl-module-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

export function EditorGuide() {
  const l = useFilterLabel()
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
    ? l('First, choose a base filter', '第一步：先选一个基础过滤器', '第一步：先選一個基礎篩選器')
    : !saved
      ? l('Get this plan into the game', '把这个方案用起来', '讓這個方案開始運作')
      : dirty
        ? l('Save your changes before installing', '先保存修改，再安装到游戏', '先儲存修改，再安裝到遊戲')
        : l('One step left: install the plan', '还差一步：安装到游戏', '還差一步：安裝到遊戲')
  const description = !hasBase
    ? l(
      'The base filter handles the fallback rules. Your custom rules only use their own conditions and effects. NeverSink is the recommended starting point.',
      '基础过滤器负责普通物品的兜底显示；自定义规则只使用自己的条件和特效。新手推荐使用 NeverSink。',
      '基礎篩選器負責一般物品的兜底顯示；自訂規則只使用自己的條件和特效。新手推薦使用 NeverSink。',
    )
    : !saved
      ? l(
        'Your price tiers are ready. Review them if needed, save the plan, then install it.',
        '价格档已经预置好。按需检查后保存方案，再安装到游戏。',
        '價格檔已經預設好。按需檢查後儲存方案，再安裝到遊戲。',
      )
      : dirty
        ? l(
          'Installing uses the saved version. Save first so your latest edits are not missed.',
          '安装使用的是已保存版本。先保存，避免最新修改没有写进过滤器。',
          '安裝使用的是已儲存版本。先儲存，避免最新修改沒有寫進篩選器。',
        )
        : l(
          'Install writes the filter into the game folder. Then choose it once in the in-game filter settings.',
          '安装会把过滤器写入游戏目录，之后在游戏内过滤器设置中选中它。',
          '安裝會把篩選器寫入遊戲資料夾，之後在遊戲內篩選器設定中選取它。',
        )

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
  const saveLabel = saved ? l('Save changes', '保存修改', '儲存修改') : l('Save plan', '保存方案', '儲存方案')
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
      <IconButton label={collapsed ? l('Expand getting started guide', '展开使用引导', '展開使用引導') : l('Collapse getting started guide', '收起使用引导', '收起使用引導')} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
        {collapsed ? <ChevronDown /> : <ChevronUp />}
      </IconButton>
    </header>
    {!collapsed && <>
      <ol className="fl-editor-guide-steps">
        <li className={`fl-editor-guide-step${hasBase ? ' is-done' : ' is-active'}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">{hasBase ? <Check /> : 1}</span>
            <h3>{l('Base filter', '基础过滤器', '基礎篩選器')}</h3>
            {hasBase && <Badge tone="sage">{l('Ready', '已就绪', '已就緒')}</Badge>}
          </div>
          <p>{hasBase
            ? l('The plan will build on top of this filter.', '方案会在这个过滤器的基础上生成。', '方案會在這個篩選器的基礎上產生。')
            : l('Required. NeverSink is the recommended choice for a new plan.', '必选。新方案推荐使用 NeverSink。', '必選。新方案推薦使用 NeverSink。')}</p>
          {hasBase
            ? <span className="fl-editor-guide-value" title={baseName}>{baseName ?? l('Custom rules only', '仅自定义规则', '僅自訂規則')}</span>
            : <div className="fl-editor-guide-actions">
              <Button size="sm" variant="primary" onClick={openNeverSink}><Download />{l('NeverSink', 'NeverSink', 'NeverSink')}</Button>
              <Button size="sm" onClick={openScan}><FileSearch />{l('In-game filter', '游戏内过滤器', '遊戲內篩選器')}</Button>
            </div>}
        </li>
        <li className={`fl-editor-guide-step${rules > 0 ? ' is-ready' : ' is-active'}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">2</span>
            <h3>{l('Rules and effects', '规则与特效', '規則與特效')}</h3>
            {rules > 0 && <Badge>{l('Preset', '已预置', '已預設')}</Badge>}
          </div>
          <p>{rules > 0
            ? l(
              'The default rules already cover every currency. In most cases, you only need to adjust the price ranges.',
              '默认规则已包含所有通货，通常只需要调整价格区间。',
              '預設規則已包含所有通貨，通常只需要調整價格區間。',
            )
            : l('A rule means “when these conditions match, show/hide and apply these effects.” Add at least one so the filter knows what to process.', '规则就是“条件命中 → 显示/隐藏 + 特效”。至少新增一条，让过滤器知道要处理什么。', '規則就是「條件命中 → 顯示/隱藏 + 特效」。至少新增一條，讓篩選器知道要處理什麼。')}</p>
          <div className="fl-editor-guide-actions">
            <Button size="sm" onClick={() => scrollToModule('rules')}>{l('Review rules', '查看规则', '查看規則')}</Button>
          </div>
        </li>
        <li className={`fl-editor-guide-step${savedAndClean ? ' is-done' : hasBase ? ' is-active' : ''}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">{savedAndClean ? <Check /> : 3}</span>
            <h3>{l('Save the plan', '保存方案', '儲存方案')}</h3>
            {savedAndClean && <Badge tone="sage">{l('Saved', '已保存', '已儲存')}</Badge>}
          </div>
          <p>{savedAndClean
            ? l('The latest version is ready to install.', '最新版本已经可以安装。', '最新版本已經可以安裝。')
            : l('A plan must be saved before it can be written to the game folder.', '方案必须先保存，才能写入游戏过滤器目录。', '方案必須先儲存，才能寫入遊戲篩選器目錄。')}</p>
          {!savedAndClean && <div className="fl-editor-guide-actions">
            <Button size="sm" variant={hasBase ? 'primary' : 'default'} onClick={() => useLiveFilterStore.getState().requestSave()}><Save />{saveLabel}</Button>
          </div>}
        </li>
        <li className={`fl-editor-guide-step${savedAndClean ? ' is-active' : ''}`}>
          <div className="fl-editor-guide-step-head">
            <span className="fl-editor-guide-no">4</span>
            <h3>{l('Install to the game', '安装到游戏', '安裝到遊戲')}</h3>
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
