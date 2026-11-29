import { useMemo, useState } from 'react'
import { ArrowRight, ChevronDown, ChevronRight, Copy, Download, FileCheck, FilePen, ListFilter, MoreHorizontal, PackageOpen, PackageSearch, Pencil, Plus, RefreshCw, SearchX, Share2, Sparkles, Trash2 } from 'lucide-react'
import { useFilterLabel, formatTime, countdownText, elapsedText } from '../i18n'
import { baseFileLabel } from '../shared/neversink'
import { libraryPlans, useLiveFilterStore } from '../store'
import type { LiveFilterLibraryPlan } from '@/types/liveFilter'
import { Badge, Button, EmptyState, IconButton, SearchInput, StatusDot, DropdownMenu, useNow, type UiTone } from '../shared/ui'

function schemeTone(plan: LiveFilterLibraryPlan): UiTone {
  if (plan.refreshing) return 'gold'
  if (plan.lastError) return 'ember'
  if (plan.installed) return 'sage'
  return 'muted'
}

function LibraryPurpose() {
  const l = useFilterLabel()
  const steps = [
    [RefreshCw, l('Fetch latest quotes', '获取最新行情', '取得最新行情'), l('Read current prices on the refresh interval.', '按刷新间隔读取当前报价。', '依重新整理間隔讀取目前報價。')],
    [ListFilter, l('Apply your rules', '套用你的规则', '套用你的規則'), l('Price tiers and conditions decide how items appear.', '价格档和条件决定物品怎么显示。', '價格檔和條件決定物品怎麼顯示。')],
    [FileCheck, l('Write back to the game', '自动写回游戏', '自動寫回遊戲'), l('Regenerate the .filter and keep it updated after install.', '重新生成 .filter，安装后持续自动更新。', '重新產生 .filter，安裝後持續自動更新。')],
  ] as const
  return <section className="fl-library-purpose" aria-labelledby="fl-library-purpose-title">
    <div className="fl-library-purpose-head">
      <span className="fl-library-purpose-mark" aria-hidden="true"><Sparkles /></span>
      <div className="fl-library-purpose-copy">
        <span className="fl-library-purpose-eyebrow">{l('Why live filters', '为什么需要实时过滤器', '為什麼需要即時篩選器')}</span>
        <h2 id="fl-library-purpose-title">{l('Market prices change. The in-game .filter does not.', '行情会变，游戏里的 .filter 不会自己变。', '行情會變，遊戲裡的 .filter 不會自己變。')}</h2>
        <p>{l(
          'The game cannot read market prices, so a normal filter is just a fixed item list. This module reprices items with the latest quotes, applies your show/hide rules and effects, then writes a game-ready filter. Install once and it keeps updating.',
          '游戏过滤器读不到行情，普通过滤器只是一份静态名单。这里会按最新报价重新分档，套用你设置的显示、隐藏和特效，再写回游戏；安装一次后自动更新，不用每次手动改文件。',
          '遊戲篩選器讀不到行情，一般篩選器只是一份靜態名單。這裡會依最新報價重新分檔，套用你設定的顯示、隱藏和特效，再寫回遊戲；安裝一次後自動更新，不必每次手動改檔案。',
        )}</p>
      </div>
    </div>
    <ol className="fl-library-purpose-flow">
      {steps.map(([Icon, title, description], index) => <li key={title} className="fl-library-purpose-part">
        {index > 0 && <ArrowRight className="fl-library-purpose-arrow" aria-hidden="true" />}
        <div className="fl-library-purpose-step">
          <span aria-hidden="true"><Icon /></span>
          <strong>{title}</strong>
          <small>{description}</small>
        </div>
      </li>)}
    </ol>
  </section>
}

export function SchemeRow({ plan, selected, currentLeague, now }: { plan: LiveFilterLibraryPlan; selected: boolean; currentLeague: string; now: number }) {
  const l = useFilterLabel()
  const store = useLiveFilterStore()
  const openSchemeDetail = useLiveFilterStore((state) => state.openSchemeDetail)
  const setDialog = useLiveFilterStore((state) => state.setDialog)
  const tone = schemeTone(plan)
  const baseName = baseFileLabel(plan.base)
  const refreshedAgo = plan.refreshedAt ? elapsedText(now - Date.parse(plan.refreshedAt), l) : undefined
  const refreshMeta = !plan.installed
    ? ''
    : plan.refreshedAt
      ? `${l('File updated', '文件更新', '檔案更新')} ${formatTime(plan.refreshedAt)}${refreshedAgo ? ` · ${refreshedAgo}` : ''}`
      : l('Not updated yet', '尚未更新', '尚未更新')
  const nextRefreshMs = plan.nextRefreshAt ? Date.parse(plan.nextRefreshAt) - now : undefined
  const meta = [
    ...(plan.refreshing ? [l('Refreshing…', '刷新中…', '重新整理中…')] : []),
    l(`${plan.ruleCount} rules`, `${plan.ruleCount} 条规则`, `${plan.ruleCount} 條規則`),
    baseName ?? l('custom rules only', '仅自定义规则', '僅自訂規則'),
    ...(plan.lastError ? [l('refresh failed', '刷新失败', '重新整理失敗')] : []),
    refreshMeta,
    ...(nextRefreshMs !== undefined && nextRefreshMs > 0 ? [`${l('next refresh', '下次刷新', '下次重新整理')} ${countdownText(nextRefreshMs, l)}`] : []),
  ].filter(Boolean).join(' · ')
  const toneLabel = { sage: l('Installed, running', '已安装，运行正常', '已安裝，運作正常'), ember: l('Needs attention', '需要处理', '需要處理'), muted: l('Not installed', '未安装', '未安裝'), gold: l('Dirty', '未保存', '未儲存') } as const

  return <li className={`fl-scheme ${selected ? 'fl-scheme-selected' : ''}`}>
    <div className="fl-scheme-main">
      <span title={plan.refreshing ? l('Refreshing…', '刷新中…', '重新整理中…') : toneLabel[tone]} className={`fl-scheme-dot${plan.refreshing ? ' fl-scheme-dot-busy' : ''}`}><StatusDot tone={tone} /></span>
      <button type="button" aria-pressed={selected} className="fl-scheme-name" onClick={() => void openSchemeDetail(plan.id)} title={plan.lastError ?? `${l('View plan', '查看方案', '查看方案')} ${plan.name}`}>
        <span className="fl-scheme-title">
          <strong>{plan.name}</strong>
          {plan.refreshing && <span className="fl-scheme-refreshing"><RefreshCw aria-hidden="true" />{l('Refreshing', '刷新中', '重新整理中')}</span>}
          <Badge tone={plan.installed ? 'sage' : 'muted'}>{plan.installed ? l('Installed', '已安装', '已安裝') : l('Not installed', '未安装', '未安裝')}</Badge>
          {plan.leagueId !== currentLeague && <Badge>{plan.leagueId}</Badge>}
        </span>
        <span className="fl-scheme-meta" title={meta}>{meta}</span>
      </button>
      <div className="fl-scheme-actions">
        <Button size="sm" onClick={() => void store.openDraft(plan.id)}><FilePen />{l('Edit', '编辑', '編輯')}</Button>
        {plan.installed
          ? <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'uninstall', planId: plan.id })}>{l('Uninstall', '卸载', '卸載')}</Button>
          : <Button size="sm" variant="primary" onClick={() => void store.installScheme(plan.id)}>{l('Install', '安装到游戏', '安裝到遊戲')}</Button>}
        <DropdownMenu label={`${l('More actions for plan', '方案的更多操作', '方案的更多操作')} ${plan.name}`} trigger={<IconButton label={l('More actions', '更多操作', '更多操作')}><MoreHorizontal /></IconButton>} items={[
          { label: l('Rename', '重命名', '重新命名'), icon: <Pencil />, onSelect: () => setDialog({ kind: 'rename', planId: plan.id }) },
          { label: l('Duplicate', '复制', '複製'), icon: <Copy />, onSelect: () => void store.copyScheme(plan.id) },
          { label: l('Share code', '分享码', '分享碼'), icon: <Share2 />, onSelect: () => void store.shareScheme(plan.id) },
          { label: l('Download ZIP', '下载 ZIP', '下載 ZIP'), icon: <Download />, onSelect: () => void store.downloadZip(plan.id) },
          ...(plan.installed ? [{ label: l('Regenerate', '重新生成', '重新產生'), icon: <RefreshCw />, onSelect: () => void store.regenerateScheme(plan.id) }] : []),
          { label: l('Delete', '删除', '刪除'), icon: <Trash2 />, danger: true, onSelect: () => setDialog({ kind: 'remove', planId: plan.id }) },
        ]} />
      </div>
    </div>
  </li>
}

export function SchemeLibrary() {
  const l = useFilterLabel()
  const state = useLiveFilterStore((state) => state.state)
  const loading = useLiveFilterStore((state) => state.loading)
  const error = useLiveFilterStore((state) => state.error)
  const scope = useLiveFilterStore((state) => state.scope)
  const openDraft = useLiveFilterStore((state) => state.openDraft)
  const setDialog = useLiveFilterStore((state) => state.setDialog)
  const selectedSchemeId = useLiveFilterStore((state) => state.selectedSchemeId)
  const now = useNow()
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())

  const groups = useMemo(() => {
    const byLeague = new Map<string, LiveFilterLibraryPlan[]>()
    const search = query.trim().toLocaleLowerCase()
    for (const plan of libraryPlans(state)) {
      if (search && !plan.name.toLocaleLowerCase().includes(search)) continue
      const list = byLeague.get(plan.leagueId)
      if (list) list.push(plan)
      else byLeague.set(plan.leagueId, [plan])
    }
    return [...byLeague].sort((a, b) => a[0].localeCompare(b[0]))
  }, [state, query])

  const toggle = (league: string) => setCollapsed((current) => {
    const next = new Set(current)
    if (next.has(league)) next.delete(league)
    else next.add(league)
    return next
  })

  return <div className="fl-library">
    <LibraryPurpose />
    <div className="fl-library-toolbar">
      <Button variant="primary" onClick={() => void openDraft(null)}><Plus />{l('New plan', '新建方案', '新建方案')}</Button>
      <Button onClick={() => setDialog({ kind: 'import' })}><PackageOpen />{l('Import share code', '导入分享码', '匯入分享碼')}</Button>
      <SearchInput className="fl-library-search" value={query} onChange={setQuery} ariaLabel={l('Search plans', '搜索方案', '搜尋方案')} placeholder={l('Search plans', '搜索方案', '搜尋方案')} />
    </div>
    {error && <p className="fl-error" role="alert">{error}</p>}
    <section className="fl-library-list">
      {loading && <EmptyState icon={<RefreshCw />} title={l('Loading library…', '正在读取方案库…', '正在讀取方案庫…')} />}
      {!loading && libraryPlans(state).length === 0 && <EmptyState icon={<PackageSearch />} title={l('No plans yet', '还没有方案', '還沒有方案')} description={l('Create one, or paste a share code to import.', '新建一个方案，或粘贴分享码导入。', '新增一個方案，或貼上分享碼匯入。')} action={<Button variant="primary" onClick={() => void openDraft(null)}><Plus />{l('New plan', '新建方案', '新建方案')}</Button>} />}
      {!loading && libraryPlans(state).length > 0 && groups.length === 0 && <EmptyState compact icon={<SearchX />} title={l('No matching plans', '没有匹配的方案', '沒有符合的方案')} description={l('Try another keyword.', '换一个关键词试试。', '換一個關鍵字試試。')} />}
      {groups.map(([league, plans]) => {
        const open = !collapsed.has(league)
        return <section key={league} className="fl-league-group" aria-label={league || l('Undecided league', '待选赛季', '待選賽季')}>
          <div className="fl-league-head">
            <button type="button" aria-expanded={open} onClick={() => toggle(league)}>{open ? <ChevronDown /> : <ChevronRight />}<span>{league || l('Undecided league', '待选赛季', '待選賽季')}</span><em>{plans.length}</em></button>
            {league === scope?.leagueId && <IconButton label={l(`Refresh ${league} quotes`, `刷新 ${league} 行情`, `重新整理 ${league} 行情`)} onClick={() => scope?.onRefreshQuotes?.()}><RefreshCw /></IconButton>}
          </div>
          {open && <ul className="fl-scheme-list">{plans.map((plan) => <SchemeRow key={plan.id} plan={plan} selected={plan.id === selectedSchemeId} currentLeague={scope?.leagueId ?? ''} now={now} />)}</ul>}
        </section>
      })}
    </section>
  </div>
}
