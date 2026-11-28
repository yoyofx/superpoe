import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Coins, Minus, SearchX, X } from 'lucide-react'
import { FILTER_CATEGORY_ORDER } from '@/engine/liveFilter'
import type { FilterPlan, FilterPlanItem } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore, type ItemPickerTarget } from '../store'
import { Button, SearchInput } from './ui'
import { ConfirmDialog } from './Dialog'

const itemName = (item: FilterPlanItem) => `${item.localName || item.name}${item.gemLevel !== undefined ? ` · Lv.${item.gemLevel}` : ''}`

/** 分组名翻译：与交易站目录保持一致。子分组名直接使用目录数据里按语言对齐的 sep 标签。 */
const CATEGORY_LABELS: Record<string, [string, string, string]> = {
  Currency: ['Currency', '通货', '通貨'],
  Fragments: ['Fragments', '碎片', '碎片'],
  Verisium: ['Verisium', '维金', '維金'],
  Runes: ['Runes', '符文', '符文'],
  Expedition: ['Expedition', '探险', '探險'],
  Vaal: ['Vaal', '瓦尔', '瓦爾'],
  Delirium: ['Delirium', '梦魇', '夢魘'],
  Breach: ['Breach', '裂隙', '裂隙'],
  Ritual: ['Ritual', '祭坛', '祭壇'],
  Abyss: ['Abyss', '深渊', '深淵'],
  Essences: ['Essences', '精华', '精華'],
  UncutGems: ['Uncut Gems', '未切割宝石', '未切割寶石'],
}

type CatalogNode = { key: string; name: string; items: FilterPlanItem[]; children: CatalogNode[] }

function applyToggle(ids: string[], add: string[], checked: boolean): string[] {
  const next = new Set(ids)
  for (const id of add) { if (checked) next.add(id); else next.delete(id) }
  return [...next]
}

export function ItemPickerDialog() {
  const picker = useLiveFilterStore((state) => state.picker)
  const draft = useLiveFilterStore((state) => state.draft)
  if (!picker || !draft) return null
  return <ItemPickerPanel picker={picker} draft={draft} />
}

function ItemPickerPanel({ picker, draft }: { picker: ItemPickerTarget; draft: FilterPlan }) {
  const setPicker = useLiveFilterStore((state) => state.setPicker)
  const catalog = useLiveFilterStore((state) => state.catalog)
  const updateRule = useLiveFilterStore((state) => state.updateRule)
  const setExcluded = useLiveFilterStore((state) => state.setExcluded)
  const l = useFilterLabel()
  const [query, setQuery] = useState('')
  const [path, setPath] = useState<string[]>([])
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(new Set())
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())

  const activeRule = picker.kind === 'rule-items' || picker.kind === 'effect-source' ? draft.rules.find((rule) => rule.id === picker.ruleId) : undefined
  const sourceCandidates = picker.kind === 'effect-source' && picker.itemIds?.length ? new Set(picker.itemIds) : undefined
  const ids = picker.kind === 'excluded' ? draft.excluded : activeRule ? (picker.kind === 'effect-source' ? (activeRule.inheritFrom ? [activeRule.inheritFrom] : []) : activeRule.items.ids) : []
  const singlePick = picker.kind === 'effect-source'
  const selected = useMemo(() => new Set(ids), [ids])

  const nodes = useMemo(() => {
    const byCategory = new Map<string, FilterPlanItem[]>()
    for (const item of catalog) {
      if (!byCategory.has(item.category)) byCategory.set(item.category, [])
      byCategory.get(item.category)!.push(item)
    }
    return [...FILTER_CATEGORY_ORDER, 'UncutGems'].filter((key) => byCategory.has(key)).map((key) => {
      const entries = byCategory.get(key)!
      const subgroups = [...new Set(entries.map((entry) => entry.subgroup).filter((name): name is string => Boolean(name)))]
      return {
        key,
        name: key,
        items: entries.filter((entry) => !entry.subgroup),
        children: subgroups.map((subgroup) => ({
          key: `${key}/${subgroup}`,
          name: entries.find((entry) => entry.subgroup === subgroup && entry.localSubgroup)?.localSubgroup ?? subgroup,
          items: entries.filter((entry) => entry.subgroup === subgroup),
          children: [],
        })),
      }
    })
  }, [catalog])
  const nodeByKey = useMemo(() => {
    const map = new Map<string, CatalogNode>()
    for (const node of nodes) { map.set(node.key, node); for (const child of node.children) map.set(child.key, child) }
    return map
  }, [nodes])

  useEffect(() => {
    setExpanded((current) => {
      const next = new Set(current)
      let changed = false
      for (const node of nodes) if (node.children.length && !next.has(node.key)) { next.add(node.key); changed = true }
      return changed ? next : current
    })
  }, [nodes])

  const current = path.length ? nodeByKey.get(path.join('/')) : undefined
  const subtree = (node?: CatalogNode) => (node ? [node, ...node.children] : nodes).flatMap((entry) => entry.items.map((item) => item.id))
  const scopeIds = subtree(current)
  const scope = useMemo(() => new Set(scopeIds), [scopeIds])
  const chosenInScope = scopeIds.filter((id) => selected.has(id)).length
  const nodeCounts = useMemo(() => {
    const map = new Map<string, { total: number; chosen: number }>()
    const nodeIds = (node: CatalogNode) => [node, ...node.children].flatMap((entry) => entry.items.map((item) => item.id))
    for (const node of nodes) {
      const all = nodeIds(node)
      map.set(node.key, { total: all.length, chosen: all.filter((id) => selected.has(id)).length })
      for (const child of node.children) {
        const childIds = child.items.map((item) => item.id)
        map.set(child.key, { total: childIds.length, chosen: childIds.filter((id) => selected.has(id)).length })
      }
    }
    return map
  }, [nodes, selected])

  const matching = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    return catalog.filter((item) => (!sourceCandidates || sourceCandidates.has(item.id)) && `${item.name} ${item.localName ?? ''} ${item.id}`.toLocaleLowerCase().includes(term))
  }, [catalog, query, sourceCandidates])
  const visible = selectedOnly ? matching.filter((item) => selected.has(item.id)) : query.trim() ? matching : catalog.filter((item) => scope.has(item.id))

  const title = singlePick
    ? l('Choose effect source item', '选择特效来源物品', '選擇特效來源物品')
    : picker.kind === 'excluded'
      ? l('Edit skipped items', '编辑跳过物品', '編輯跳過物品')
      : l('Choose items', '选择物品', '選擇物品')
  const description = singlePick
    ? sourceCandidates
      ? l('Choose one of the items that share this preset in the base filter.', '选择一个共享该特效预设的来源物品。', '選擇一個共享該特效預設的來源物品。')
      : l('The rule will inherit this item’s style from the base filter.', '这条规则将继承该物品在基础过滤器中的样式。', '這條規則將繼承該物品在基礎篩選器中的樣式。')
    : picker.kind === 'excluded'
      ? l('Items on this list keep the base filter’s rules and effects.', '名单中的物品沿用基础过滤器的规则和特效。', '名單中的物品沿用基礎篩選器的規則和特效。')
      : l('Select items the rule should match.', '选择这条规则要匹配的物品。', '選擇這條規則要符合的物品。')

  const categoryName = (key: string) => {
    const entry = CATEGORY_LABELS[key]
    return entry ? l(entry[0], entry[1], entry[2]) : key
  }
  const itemMeta = (item: FilterPlanItem) => [categoryName(item.category), item.localSubgroup || item.subgroup].filter(Boolean).join(' · ')
    + (item.localName && item.name !== item.localName ? ` · ${item.name}` : '')

  const setIds = (next: string[]) => {
    if (picker.kind === 'excluded') setExcluded(next)
    else if (picker.kind === 'rule-items' && activeRule) updateRule(activeRule.id, { items: { ...activeRule.items, ids: next, enabled: next.length ? activeRule.items.enabled : false } })
  }
  const toggle = (item: FilterPlanItem) => {
    if (singlePick) {
      if (activeRule) updateRule(activeRule.id, { inheritFrom: selected.has(item.id) ? undefined : item.id })
      setPicker(undefined)
      return
    }
    setIds(applyToggle(ids, [item.id], !selected.has(item.id)))
  }
  const toggleNode = (node: CatalogNode, checked: boolean) => setIds(applyToggle(ids, [node, ...node.children].flatMap((entry) => entry.items.map((item) => item.id)), checked))

  const renderRow = (node: CatalogNode, depth: number) => {
    const active = path.join('/') === node.key
    const stats = nodeCounts.get(node.key) ?? { total: 0, chosen: 0 }
    const open = node.children.length ? expanded.has(node.key) : false
    const checkboxState = stats.total === 0 ? 'none' : stats.chosen === stats.total ? 'on' : stats.chosen > 0 ? 'partial' : 'off'
    return (
      <div key={node.key}>
        <div className={active ? 'fl-picker-row fl-picker-row-active' : 'fl-picker-row'} style={{ paddingLeft: 8 + depth * 14 }}>
          <button type="button" className="fl-picker-chevron" aria-label={open ? l('Collapse', '收起', '收起') : l('Expand', '展开', '展開')} aria-expanded={open}
            disabled={!node.children.length} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(node.key)) next.delete(node.key); else next.add(node.key); return next })}>
            {node.children.length ? (open ? <ChevronDown /> : <ChevronRight />) : null}
          </button>
          {!singlePick && (
            <button type="button" className={`fl-picker-check fl-picker-check-${checkboxState}`} aria-pressed={checkboxState === 'on'}
              aria-label={l(`Select ${node.name}`, `选择 ${node.name}`, `選擇 ${node.name}`)} onClick={() => toggleNode(node, checkboxState !== 'on')}>
              {checkboxState === 'on' ? <Check /> : checkboxState === 'partial' ? <Minus /> : null}
            </button>
          )}
          <button type="button" className="fl-picker-node" aria-current={active ? 'location' : undefined} onClick={() => setPath([node.key])} title={node.name}>
            <span>{node.name}</span><em>{stats.chosen ? `${stats.chosen}/${stats.total}` : stats.total}</em>
          </button>
        </div>
        {open && node.children.map((child) => renderRow(child, depth + 1))}
      </div>
    )
  }

  return <ConfirmDialog
    open
    onClose={() => setPicker(undefined)}
    title={title}
    description={description}
    size="xl"
    footer={<>
      <span className="fl-dialog-count">{l(`Selected ${ids.length}`, `已选 ${ids.length} 项`, `已選 ${ids.length} 項`)}</span>
      {!singlePick && ids.length > 0 && <Button variant="ghost" onClick={() => setIds([])}>{l('Clear selection', '清空选择', '清空選擇')}</Button>}
      <Button variant="primary" onClick={() => setPicker(undefined)}>{l('Done', '完成', '完成')}</Button>
    </>}
  >
    <div className="fl-picker" onKeyDown={(event) => { if (event.key === 'Escape') setPicker(undefined) }}>
      <nav className="fl-picker-nav" aria-label={l('Item catalog', '物品目录', '物品目錄')}>
        <div className="fl-picker-row fl-picker-root" style={{ paddingLeft: 8 }}>
          <span className="fl-picker-chevron" />
          {!singlePick && (
            <button type="button" className={`fl-picker-check fl-picker-check-${catalog.length && ids.length === catalog.length ? 'on' : ids.length ? 'partial' : 'off'}`} aria-pressed={ids.length === catalog.length}
              aria-label={l('Select all categories', '选择全部分类', '選擇所有分類')} onClick={() => setIds(ids.length === catalog.length ? [] : catalog.map((item) => item.id))}>
              {ids.length === catalog.length ? <Check /> : ids.length ? <Minus /> : null}
            </button>
          )}
          <button type="button" className="fl-picker-node" aria-current={!path.length ? 'location' : undefined} onClick={() => setPath([])}>
            <span>{l('All categories', '全部分类', '所有分類')}</span><em>{catalog.length}</em>
          </button>
        </div>
        {nodes.map((node) => renderRow(node, 0))}
      </nav>
      <div className="fl-picker-main">
        <div className="fl-picker-tools">
          <SearchInput className="fl-picker-search" value={query} onChange={setQuery} ariaLabel={l('Search items', '搜索物品', '搜尋物品')} placeholder={l('Search Chinese or English item names', '搜索中文或英文物品名', '搜尋中文或英文物品名')} />
          {!singlePick && <Button variant={selectedOnly ? 'secondary' : 'ghost'} aria-pressed={selectedOnly} onClick={() => setSelectedOnly(!selectedOnly)}>{l(`Selected ${selected.size}`, `已选 ${selected.size} 项`, `已選 ${selected.size} 項`)}</Button>}
        </div>
        {!singlePick && !selectedOnly && (
          <div className="fl-picker-batch">
            <span>{l(`Selected ${chosenInScope} / ${scopeIds.length}`, `已选 ${chosenInScope} / ${scopeIds.length}`, `已選 ${chosenInScope} / ${scopeIds.length}`)}</span>
            <Button size="sm" variant="ghost" disabled={chosenInScope === scopeIds.length} onClick={() => setIds(applyToggle(ids, scopeIds, true))}>{l('Select all in category', '全选本类', '全選本類')}</Button>
            <Button size="sm" variant="ghost" disabled={!chosenInScope} onClick={() => setIds(applyToggle(ids, scopeIds, false))}>{l('Deselect in category', '取消所选', '取消所選')}</Button>
          </div>
        )}
        <div className="fl-picker-list" role="list">
          {visible.slice(0, 800).map((item) => {
            const checked = selected.has(item.id)
            const showImage = item.icon && !failedImages.has(item.id)
            return <button key={item.id} type="button" role="listitem" aria-pressed={checked} className={checked ? 'fl-picker-card-on' : ''} onClick={() => toggle(item)}>
              <span className="fl-picker-icon" aria-hidden="true">
                {showImage
                  ? <img src={`https://www.pathofexile.com${item.icon}`} alt="" loading="lazy" onError={() => setFailedImages((current) => new Set(current).add(item.id))} />
                  : <Coins />}
              </span>
              <span className="fl-picker-card-copy">
                <span className="fl-picker-card-name" title={itemName(item)}>{itemName(item)}</span>
                <span className="fl-picker-card-meta" title={itemMeta(item)}>{itemMeta(item)}</span>
              </span>
              <i>{checked ? (selectedOnly ? <X /> : <Check />) : null}</i>
            </button>
          })}
          {!visible.length && <div className="fl-empty fl-empty-compact"><SearchX /><strong>{selectedOnly && !query ? l('Selected items appear here', '选中的物品显示在这里', '選中的物品顯示在這裡') : l('Try another item name', '试试其他物品名称', '試試其他物品名稱')}</strong></div>}
          {visible.length > 800 && <p className="fl-picker-more">{l('Showing the first 800 results. Narrow the search to find another item.', '仅显示前 800 条结果，可缩小搜索范围查找其他物品。', '僅顯示前 800 筆結果，可縮小搜尋範圍尋找其他物品。')}</p>}
        </div>
      </div>
    </div>
  </ConfirmDialog>
}
