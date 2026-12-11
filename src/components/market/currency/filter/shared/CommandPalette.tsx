import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Eye, FilePen, Layers, ListX, PackageOpen, PackageSearch, Plus, RefreshCw, Save, Search, Sparkles } from 'lucide-react'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Kbd } from './ui'

interface Command { id: string; label: string; group: string; icon: typeof Save; keywords?: string; run: () => void }

export function CommandPalette() {
  const open = useLiveFilterStore((state) => state.paletteOpen)
  const setOpen = useLiveFilterStore((state) => state.setPaletteOpen)
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const l = useFilterLabel()
  const store = useLiveFilterStore()

  useEffect(() => {
    if (open) {
      setQuery('')
      window.setTimeout(() => inputRef.current?.focus(), 10)
    }
  }, [open])

  const commands = (() => {
    const base: Command[] = []
    const library = store.state?.library
    if (store.view === 'manager') {
      base.push({ id: 'new', label: l('New plan', '新建方案', '新建方案'), group: l('Plan', '方案', '方案'), icon: Plus, run: () => void store.openDraft(null) })
      base.push({ id: 'import', label: l('Import share code', '导入分享码', '匯入分享碼'), group: l('Plan', '方案', '方案'), icon: PackageOpen, run: () => store.setDialog({ kind: 'import' }) })
      base.push({ id: 'refresh', label: l('Refresh quotes', '刷新行情', '重新整理行情'), group: l('Market', '行情', '行情'), icon: RefreshCw, run: () => store.scope?.onRefreshQuotes?.() })
      for (const plan of library?.plans ?? []) {
        base.push({ id: `open-${plan.id}`, label: `${l('Open plan', '打开方案', '開啟方案')}：${plan.name}`, keywords: plan.leagueId, group: l('Open plan', '打开方案', '開啟方案'), icon: FilePen, run: () => void store.openDraft(plan.id) })
      }
    } else {
      base.push({ id: 'save', label: l('Save plan', '保存方案', '儲存方案'), group: l('Plan', '方案', '方案'), icon: Save, run: () => store.requestSave() })
      base.push({ id: 'preview', label: l('Generate preview', '生成预览', '產生預覽'), group: l('Plan', '方案', '方案'), icon: Eye, run: () => void store.generatePreview() })
      base.push({ id: 'back', label: l('Back to library', '返回方案库', '返回方案庫'), group: l('Plan', '方案', '方案'), icon: ArrowLeft, run: () => store.requestLeaveEditor() })
      base.push({ id: 'base', label: store.baseFilterOpen ? l('Collapse base filter', '收起基础过滤器', '收起基礎篩選器') : l('Expand base filter', '展开基础过滤器', '展開基礎篩選器'), group: l('Edit', '编辑', '編輯'), icon: Layers, run: () => store.setBaseFilterOpen(!store.baseFilterOpen) })
      base.push({ id: 'skipped', label: l('Edit skipped items', '编辑跳过物品', '編輯跳過物品'), group: l('Edit', '编辑', '編輯'), icon: ListX, run: () => store.setPicker({ kind: 'excluded' }) })
      base.push({ id: 'add-rule', label: l('Add rule', '新增规则', '新增規則'), group: l('Rules', '规则', '規則'), icon: Plus, run: () => store.addRule() })
      if (store.activeRuleId) {
        base.push({ id: 'pick', label: l('Pick items for current rule', '为当前规则选择物品', '為目前規則選擇物品'), group: l('Rules', '规则', '規則'), icon: PackageSearch, run: () => store.setPicker({ kind: 'rule-items', ruleId: store.activeRuleId! }) })
      }
      for (const rule of store.draft?.rules ?? []) {
        base.push({ id: `goto-${rule.id}`, label: `${l('Jump to rule', '跳转到规则', '跳至規則')}：${rule.name}`, keywords: `${rule.enabled ? '启用' : '停用'} ${rule.hidden ? '隐藏' : '显示'}`, group: l('Jump to rule', '跳转到规则', '跳至規則'), icon: Sparkles, run: () => { useLiveFilterStore.setState({ activeRuleId: rule.id }) } })
      }
    }
    return base
  })()

  if (!open) return null
  const needle = query.trim().toLocaleLowerCase()
  const groups = new Map<string, Command[]>()
  for (const command of commands) {
    if (needle && !`${command.label} ${command.keywords ?? ''}`.toLocaleLowerCase().includes(needle)) continue
    const list = groups.get(command.group)
    if (list) list.push(command)
    else groups.set(command.group, [command])
  }

  return <div className="fl-overlay" role="dialog" aria-modal="true" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}>
    <div className="fl-palette">
      <div className="fl-palette-input"><Search /><input ref={inputRef} value={query} placeholder={l('Type a command, or search plans and rules…', '输入命令，或搜索方案与规则…', '輸入命令，或搜尋方案與規則…')} onChange={(event) => setQuery(event.target.value)} /><Kbd>Ctrl K</Kbd></div>
      <div className="fl-palette-list">
        {groups.size === 0 && <p className="fl-palette-empty">{l('No matching commands', '没有匹配的命令', '沒有符合的命令')}</p>}
        {[...groups].map(([group, items]) => (
          <section key={group}>
            <h3>{group}</h3>
            {items.map((command) => <button key={command.id} type="button" onClick={() => { setOpen(false); command.run() }}><command.icon /><span>{command.label}</span></button>)}
          </section>
        ))}
      </div>
    </div>
  </div>
}
