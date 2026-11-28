import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Pencil, Radar, RefreshCw, Search, Timer } from 'lucide-react'
import { useFilterLabel, formatTime, countdownText } from './i18n'
import { isDirty, useLiveFilterStore } from './store'
import type { FilterShellScope } from './store'
import { Badge, Button, Kbd, StatusDot, useNow } from './shared/ui'
import { InspectorDock } from './shared/Inspector'
import { ManagerGlobalSettingsDialog, ManagerInspector } from './manager/ManagerInspector'
import { EditorInspector } from './editor/EditorInspector'
import { SchemeLibrary } from './manager/SchemeLibrary'
import { EditorWorkspace } from './editor/EditorWorkspace'
import { SchemeDialogs } from './manager/SchemeDialogs'
import { ItemPickerDialog } from './shared/ItemPickerDialog'
import { PreviewDialog } from './shared/PreviewDialog'
import { CommandPalette } from './shared/CommandPalette'
import { ToastHost } from './shared/Toast'

function ViewContext() {
  const l = useFilterLabel()
  const view = useLiveFilterStore((state) => state.view)
  const state = useLiveFilterStore((state) => state.state)
  const draft = useLiveFilterStore((state) => state.draft)
  const editingId = useLiveFilterStore((state) => state.editingId)
  const requestLeaveEditor = useLiveFilterStore((state) => state.requestLeaveEditor)
  const store = useLiveFilterStore()
  const busy = useLiveFilterStore((state) => state.busy)
  const [renaming, setRenaming] = useState(false)
  const nameRef = useRef('')
  const skipBlur = useRef(false)
  const name = editingId ? state?.library.plans.find((plan) => plan.id === editingId)?.name ?? state?.planName : undefined
  if (view === 'manager') {
    const paused = state?.library.paused ?? false
    const active = (state?.library.plans ?? []).filter((plan) => plan.installed)
    const scanning = state?.library.scanning ?? false
    const refreshing = (state?.library.plans ?? []).filter((plan) => plan.refreshing).length
    return <div className="fl-topbar-context">
      <h1 className="fl-topbar-title">{l('Live filter plan library', '实时过滤器方案库', '即時過濾器方案庫')}</h1>
      {scanning && <Badge tone="gold"><RefreshCw className="fl-scan-spin" />{refreshing > 0
        ? l(`Refreshing ${refreshing} plan(s)…`, `正在刷新 ${refreshing} 个方案…`, `正在重新整理 ${refreshing} 個方案…`)
        : l('Scanning…', '扫描中…', '掃描中…')}</Badge>}
      {paused
        ? <Badge tone="ember"><StatusDot tone="ember" />{l('Auto refresh paused', '自动刷新已暂停', '自動重新整理已暫停')}</Badge>
        : active.length > 0
          ? <Badge tone="sage"><StatusDot tone="sage" />{l(`Auto refresh running · ${active.length} plan(s)`, `自动刷新运行中 · ${active.length} 个方案`, `自動重新整理運作中 · ${active.length} 個方案`)}</Badge>
          : null}
      <ManagerGlobalSettingsDialog />
    </div>
  }
  const dirty = isDirty(draft, state?.plan)
  const startRename = () => { nameRef.current = name ?? ''; skipBlur.current = false; setRenaming(true) }
  const commitName = () => {
    if (skipBlur.current) { skipBlur.current = false; return }
    setRenaming(false)
    const value = nameRef.current.trim()
    if (!editingId || busy || !value || value === name) return
    void store.renameScheme(editingId, value)
  }
  const cancelRename = () => { skipBlur.current = true; setRenaming(false) }
  return <div className="fl-topbar-context">
    <Button variant="ghost" size="sm" className="fl-topbar-back" onClick={requestLeaveEditor}>
      <ArrowLeft />{l('Library', '方案库', '方案庫')}
    </Button>
    <span className="fl-topbar-sep" aria-hidden="true" />
    {editingId && renaming
      ? <input className="fl-input fl-topbar-rename" defaultValue={name} maxLength={80} aria-label={l('Plan name', '方案名称', '方案名稱')} autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => { nameRef.current = event.target.value }}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); commitName() }
            else if (event.key === 'Escape') cancelRename()
          }} />
      : <button type="button" className="fl-topbar-name fl-topbar-name-button" disabled={!editingId}
          title={editingId ? `${name ?? ''} · ${l('Click to rename', '点击重命名', '點擊重新命名')}` : undefined} onClick={startRename}>
          {name ?? l('New plan', '新方案', '新方案')}
          {editingId && <Pencil className="fl-topbar-name-edit" aria-hidden="true" />}
        </button>}
    {!editingId
      ? <Badge tone="muted"><StatusDot tone="muted" />{l('New plan', '新方案', '新方案')}</Badge>
      : dirty
        ? <Badge tone="gold"><StatusDot tone="gold" />{l('Unsaved', '未保存', '未儲存')}</Badge>
        : <Badge tone="muted"><StatusDot tone="sage" />{l('Saved', '已保存', '已儲存')}</Badge>}
  </div>
}

function ManagerStatus() {
  const l = useFilterLabel()
  const state = useLiveFilterStore((state) => state.state)
  const plans = state?.library.plans ?? []
  const installed = plans.filter((plan) => plan.installed).length
  const paused = state?.library.paused
  const scanning = state?.library.scanning ?? false
  const refreshing = plans.filter((plan) => plan.refreshing).length
  const now = useNow()
  const nextScanAt = state?.library.nextScanAt
  const scanLeft = nextScanAt ? Math.max(0, Math.round((Date.parse(nextScanAt) - now) / 1000)) : undefined
  const nextRefreshAt = plans.reduce<number | undefined>((earliest, plan) => {
    if (!plan.nextRefreshAt) return earliest
    const at = Date.parse(plan.nextRefreshAt)
    if (!Number.isFinite(at)) return earliest
    return earliest === undefined ? at : Math.min(earliest, at)
  }, undefined)
  const refreshLeft = nextRefreshAt === undefined ? undefined : Math.max(0, nextRefreshAt - now)
  return <span className="fl-status-text">
    {l(`${plans.length} plans`, `${plans.length} 个方案`, `${plans.length} 個方案`)}
    {' · '}{l(`Installed ${installed}`, `已安装 ${installed}`, `已安裝 ${installed}`)}
    {' · '}{l(`Refresh every ${state?.library.intervalMinutes ?? 60} min`, `刷新间隔 ${state?.library.intervalMinutes ?? 60} 分钟`, `重新整理間隔 ${state?.library.intervalMinutes ?? 60} 分鐘`)}
    {paused
      ? l(' · auto refresh paused', ' · 自动刷新已暂停', ' · 自動重新整理已暫停')
      : <>
        <span className="fl-status-sep" aria-hidden="true" />
        <span className={`fl-status-scan ${scanning ? 'fl-status-scan-active' : ''}`}>
          <Radar className={scanning ? 'fl-scan-spin' : 'fl-scan-idle'} aria-hidden="true" />
          {scanning
            ? refreshing > 0
              ? l(`Refreshing ${refreshing} plan(s)…`, `正在刷新 ${refreshing} 个方案…`, `正在重新整理 ${refreshing} 個方案…`)
              : l('Scanning…', '正在扫描…', '正在掃描…')
            : scanLeft !== undefined
              ? l(`Next scan in ${scanLeft}s`, `下次扫描 ${scanLeft} 秒后`, `下次掃描 ${scanLeft} 秒後`)
              : ''}
        </span>
        {refreshLeft !== undefined && refreshLeft > 0 && <>
          <span className="fl-status-sep" aria-hidden="true" />
          <span className="fl-status-scan fl-status-refresh" title={l('Next auto refresh', '下次自动刷新', '下次自動重新整理')}>
            <Timer className="fl-scan-idle" aria-hidden="true" />
            {l('Next refresh', '下次刷新', '下次重新整理')} {countdownText(refreshLeft, l)}
          </span>
        </>}
      </>}
  </span>
}

function EditorStatus() {
  const l = useFilterLabel()
  const scope = useLiveFilterStore((state) => state.scope)
  const usable = Boolean(scope?.quoteAt)
  return <span className="fl-status-text">
    <StatusDot tone={usable ? 'sage' : 'muted'} />
    {usable
      ? `${l('Quotes', '行情', '行情')} · ${formatTime(scope?.quoteAt)}`
      : l('No usable quotes', '暂无可用行情', '暫無可用行情')}
  </span>
}

function ShortcutHints() {
  const l = useFilterLabel()
  const view = useLiveFilterStore((state) => state.view)
  if (view !== 'editor') return null
  return <div className="fl-status-hints">
    <span><Kbd>↑</Kbd><Kbd>↓</Kbd>{l('Switch rule', '切换规则', '切換規則')}</span>
    <span><Kbd>Ctrl</Kbd><Kbd>S</Kbd>{l('Save', '保存', '儲存')}</span>
    <span><Kbd>Ctrl</Kbd><Kbd>↵</Kbd>{l('Preview', '预览', '預覽')}</span>
  </div>
}

export function FilterShell({ scope }: { scope: FilterShellScope }) {
  const l = useFilterLabel()
  const view = useLiveFilterStore((state) => state.view)
  const setPaletteOpen = useLiveFilterStore((state) => state.setPaletteOpen)
  const realm = scope.realm

  useEffect(() => {
    const store = useLiveFilterStore
    store.getState().init(scope)
    return () => store.getState().dispose()
    // Re-init only when the realm/league actually changes; callbacks are kept fresh below.
  }, [scope.realm, scope.leagueId])

  useEffect(() => {
    useLiveFilterStore.setState({ scope })
  }, [scope])

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const store = useLiveFilterStore.getState()
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        store.setPaletteOpen(!store.paletteOpen)
        return
      }
      if (event.key === 'Escape' && store.paletteOpen) {
        store.setPaletteOpen(false)
        return
      }
      if (store.view !== 'editor' || store.dialog || store.picker || store.previewOpen) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        store.requestSave()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault()
        void store.generatePreview()
        return
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const rules = store.draft?.rules ?? []
        if (rules.length < 2) return
        const index = rules.findIndex((rule) => rule.id === store.activeRuleId)
        const next = event.key === 'ArrowUp' ? index - 1 : index + 1
        if (next < 0 || next >= rules.length) return
        event.preventDefault()
        store.setActiveRuleId(rules[next].id)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return <div className="fl-frame">
    <header className="fl-topbar">
      <ViewContext />
      <div className="fl-topbar-actions">
        <span className="fl-topbar-realm" title={l('Server follows the market settings', '区服沿用行情设置', '伺服器沿用行情設定')}>
          POE2 · {realm === 'cn' ? 'CN' : 'GLOBAL'}
        </span>
        <Button variant="ghost" size="sm" aria-label={l('Command palette', '命令面板', '命令面板')} onClick={() => setPaletteOpen(true)}>
          <Search /><span className="fl-topbar-search-label">{l('Search', '搜索', '搜尋')}</span><Kbd>Ctrl K</Kbd>
        </Button>
      </div>
    </header>
    <div className="fl-body">
      <main className="fl-main" tabIndex={-1}>
        {view === 'manager' ? <SchemeLibrary /> : <EditorWorkspace />}
      </main>
      <InspectorDock>{view === 'manager' ? <ManagerInspector /> : <EditorInspector />}</InspectorDock>
    </div>
    <footer className="fl-statusbar">
      {view === 'manager' ? <ManagerStatus /> : <EditorStatus />}
      <ShortcutHints />
    </footer>
    <SchemeDialogs />
    <ItemPickerDialog />
    <PreviewDialog />
    <CommandPalette />
    <ToastHost />
  </div>
}
