import { computed, List, Scroll, signal, Text, View, type JSX } from 'nsh'
import { Button, Checkbox } from 'nsh/base'
import { buildFilterItemTree, filterItemMeta, filterItemName, ITEM_CATEGORY_LABELS, toggleFilterItems } from '@/components/market/currency/filter/shared/itemPickerCatalog'
import { itemLabelOf } from '@/components/market/currency/filter/shared/effects'
import type { FilterPlanItem } from '@/types/filterPlan'
import { Action, Caption, Field, row } from './controls'
import { CurrencyArt } from './CurrencyArt'
import { focusRing } from './WorkbenchShell'
import type { Translate } from './editors'
import { LiveFilterPickerDialog } from './LiveFilterPickerDialog'

interface ItemScope {
  key: string
  name: string
  path: string
  ids: string[]
  parent?: string
  hasChildren?: boolean
}

interface ItemChoice { id: string; label: string; search: string; meta?: string; name?: string }

export function LiveFilterItemPicker(props: {
  ids: readonly string[]; catalog: FilterPlanItem[]; onChange: (ids: string[]) => void; t: Translate; locked: boolean;
  children?: JSX.Element;
}) {
  const { t } = props
  const search = signal('')
  const selectedOnly = signal(false)
  const activeKey = signal('')
  const collapsed = signal(new Set<string>())
  const selected = computed(() => new Set(props.ids))
  const allCategories = () => t('All categories', '全部分类', '所有分類', '모든 분류')

  const scopes = computed(() => {
    const result: ItemScope[] = [{ key: '', name: allCategories(), path: allCategories(), ids: props.catalog.map(item => item.id) }]
    for (const category of buildFilterItemTree(props.catalog)) {
      const labels = ITEM_CATEGORY_LABELS[category.key]
      const name = labels ? t(...labels) : category.name
      const ids = [category, ...category.children].flatMap(node => node.items.map(item => item.id))
      result.push({ key: category.key, name, path: name, ids, hasChildren: category.children.length > 0 })
      for (const child of category.children) {
        result.push({ key: child.key, name: child.name, path: `${name} / ${child.name}`,
          ids: child.items.map(item => item.id), parent: category.key })
      }
    }
    return result
  })
  const visibleScopes = computed(() => scopes().filter(scope => !scope.parent || !collapsed().has(scope.parent)))
  const active = computed(() => scopes().find(scope => scope.key === activeKey()) ?? scopes()[0])
  const countSelected = (ids: readonly string[]) => ids.filter(id => selected().has(id)).length
  const inCategory = computed(() => countSelected(active().ids))

  const catalogChoices = computed(() => props.catalog.map(item => {
    const labels = ITEM_CATEGORY_LABELS[item.category]
    return { id: item.id, name: item.name, label: filterItemName(item), meta: filterItemMeta(item, labels ? t(...labels) : item.category),
      search: `${item.id} ${item.name} ${item.localName ?? ''}`.toLocaleLowerCase() }
  }))
  const knownIds = computed(() => new Set(props.catalog.map(item => item.id)))
  const items = computed(() => {
    const term = search().trim().toLocaleLowerCase()
    const onlySelected = selectedOnly()
    const scopeIds = term || onlySelected || !active().key ? null : new Set(active().ids)
    const unknown = props.ids.filter(id => !knownIds().has(id)).map(id => ({ id, label: id, search: id.toLocaleLowerCase() }))
    return [...catalogChoices(), ...unknown].filter(item => (!scopeIds || scopeIds.has(item.id))
      && (!onlySelected || selected().has(item.id)) && item.search.includes(term))
  })

  function toggle(ids: readonly string[], checked: boolean) {
    if (!props.locked) props.onChange(toggleFilterItems(props.ids, ids, checked))
  }
  function toggleExpanded(key: string) {
    const next = new Set(collapsed())
    if (next.has(key)) next.delete(key)
    else next.add(key)
    collapsed.set(next)
  }

  return <View style={{ gap: 6 }}>
    <View style={row}>
      {props.children}
      <Action label={t('Selected items only', '只看已选物品', '只看已選物品', '선택한 아이템만')} selected={selectedOnly()}
        onPress={() => selectedOnly.set(!selectedOnly())} />
      <Caption value={t('Selected items: ', '已选物品：', '已選物品：', '선택한 아이템: ') + props.ids.length} />
      <Action label={t('Clear selection', '清空选择', '清空選擇', '선택 지우기')}
        disabled={props.locked || !props.ids.length} onPress={() => props.onChange([])} />
    </View>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
      <List each={visibleScopes()} keyExtractor={(scope: ItemScope) => scope.key} estimatedItemSize={38}
        accessibilityLabel={t('Item catalog', '物品目录', '物品目錄', '아이템 목록')}
        style={{ width: 254, maxWidth: '100%', height: 230 }}>
        {(scope: () => ItemScope) => {
          const count = computed(() => countSelected(scope().ids))
          const checked = () => count() > 0 && count() === scope().ids.length
          const open = () => !collapsed().has(scope().key)
          return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: scope().parent ? 12 : 0 }}>
            <If when={scope().hasChildren}>
              <Action label={open() ? '▾' : '▸'} accessibilityLabel={(open()
                ? t('Collapse ', '收起', '收起', '접기: ') : t('Expand ', '展开', '展開', '펼치기: ')) + scope().path}
                onPress={() => toggleExpanded(scope().key)} />
            </If>
            <Checkbox accessibilityLabel={t('Select ', '选择', '選擇', '선택: ') + scope().path} checked={checked()}
              indeterminate={count() > 0 && !checked()} disabled={props.locked || !scope().ids.length}
              onChange={({ checked }) => toggle(scope().ids, checked)}
              style={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 4, borderWidth: 1,
                borderColor: count() > 0 ? '#806a3c' : '#57523f', backgroundColor: checked() ? '#2a2519' : count() > 0 ? '#191b16' : '#121310' }}>
              <Text style={{ color: '#e0c37a', fontSize: 14 }}>{checked() ? '✓' : count() > 0 ? '−' : ''}</Text>
            </Checkbox>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Action label={`${scope().name} · ${count()}/${scope().ids.length}`}
                accessibilityLabel={`${scope().path} · ${count()}/${scope().ids.length}`}
                selected={active().key === scope().key} onPress={() => activeKey.set(scope().key)} />
            </View>
          </View>
        }}
      </List>
      <View style={{ flexGrow: 1, flexBasis: 300, minWidth: 0, gap: 6 }}>
        <Field label={t('Search filter items', '搜索过滤器物品', '搜尋過濾器物品', '필터 아이템 검색')} value={search()}
          onChange={search.set} disabled={props.locked} />
        <If when={!selectedOnly()}>
          <View style={row}>
            <Caption value={`${active().path}: ${inCategory()} / ${active().ids.length}`} />
            <Action label={t('Select all in category', '全选本类', '全選本類', '이 분류 모두 선택')}
              disabled={props.locked || inCategory() === active().ids.length} onPress={() => toggle(active().ids, true)} />
            <Action label={t('Deselect in category', '取消本类所选', '取消本類所選', '이 분류 선택 해제')}
              disabled={props.locked || !inCategory()} onPress={() => toggle(active().ids, false)} />
          </View>
        </If>
        <If when={items().length === 0}>
          <Caption value={selectedOnly() && !search().trim()
            ? t('Selected items appear here', '选中的物品显示在这里', '選中的物品顯示在這裡', '선택한 아이템이 여기에 표시됩니다')
            : t('No matching filter items', '没有匹配的过滤器物品', '沒有符合的過濾器物品', '일치하는 필터 아이템이 없습니다')} />
        </If>
        <List each={items()} keyExtractor={(item: ItemChoice) => item.id} estimatedItemSize={50} style={{ height: 200 }}>
          {(item: () => ItemChoice) => {
            const checked = () => selected().has(item().id)
            return <Button accessibilityLabel={`${item().label} · ${item().id}`} selected={checked()} disabled={props.locked}
              focusVisibleStyle={focusRing} hoverStyle={{ borderColor: '#626262' }} onPress={() => toggle([item().id], !checked())}
              style={{ flexDirection: 'row', alignItems: 'center', height: 50, gap: 8, paddingHorizontal: 8, borderRadius: 6,
                borderWidth: 1, borderColor: checked() ? '#806a3c' : '#333333', backgroundColor: checked() ? '#2a2519' : '#161616' }}>
              <If when={item().name}><CurrencyArt id={item().id} name={item().name!} size={28} /></If>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ color: '#f1f1f1', fontSize: 13, numberOfLines: 1 }}>{item().label}</Text>
                <If when={item().meta}><Text style={{ color: '#aaaaaa', fontSize: 11, numberOfLines: 1 }}>{item().meta}</Text></If>
              </View>
              <If when={checked()}><Text style={{ color: '#e0c37a' }}>{selectedOnly() ? '×' : '✓'}</Text></If>
            </Button>
          }}
        </List>
      </View>
    </View>
  </View>
}

export function LiveFilterSkippedSummary(props: {
  ids: readonly string[]; catalog: FilterPlanItem[]; onClear: () => void; t: Translate; locked: boolean;
}) {
  const { t } = props
  return <View style={{ padding: 8, gap: 6, borderWidth: 1, borderColor: '#494032', backgroundColor: '#191b16' }}>
    <View style={row}>
      <Caption value={t('Skipped items', '跳过物品', '跳過物品', '건너뛴 아이템') + ` · ${props.ids.length}`} />
      <If when={props.ids.length > 0}>
        <Action label={t('Clear list', '清空名单', '清空名單', '목록 지우기')} disabled={props.locked} onPress={props.onClear} />
      </If>
    </View>
    <Caption value={t('Items on this list keep the base filter’s rules and effects.', '名单中的物品沿用基础过滤器的规则和特效。',
      '名單中的物品沿用基礎篩選器的規則和特效。', '이 목록의 아이템에는 기본 필터의 규칙과 효과가 적용됩니다.')} />
    <If when={props.ids.length > 0}>
      <View style={{ ...row, gap: 4 }}>
        {props.ids.slice(0, 12).map(id => <Text style={{ color: '#e2c991', fontSize: 12, paddingHorizontal: 6, paddingVertical: 3,
          borderWidth: 1, borderColor: '#5b4e35', backgroundColor: '#262218' }}>{itemLabelOf(props.catalog, id)}</Text>)}
        <If when={props.ids.length > 12}><Caption value={t(`${props.ids.length - 12} more`, `另有 ${props.ids.length - 12} 项`,
          `另有 ${props.ids.length - 12} 項`, `그 외 ${props.ids.length - 12}개`)} /></If>
      </View>
    </If>
  </View>
}

export function LiveFilterSkippedItemsEditor(props: {
  ids: readonly string[]; catalog: FilterPlanItem[]; onChange: (ids: string[]) => void; onClose: () => void;
  t: Translate; locked: boolean;
}) {
  const { t } = props
  return <LiveFilterPickerDialog title={t('Edit skipped items', '编辑跳过物品', '編輯跳過物品', '건너뛸 아이템 편집')} onClose={props.onClose} wide>
    <View style={row}>
      <Caption value={t('Skipped items', '跳过物品', '跳過物品', '건너뛴 아이템')} />
      <Action label={t('Done editing skipped items', '完成名单编辑', '完成名單編輯', '목록 편집 완료')}
        disabled={props.locked} onPress={props.onClose} />
    </View>
    <Caption value={t('Items on this list keep the base filter’s rules and effects.', '名单中的物品沿用基础过滤器的规则和特效。',
      '名單中的物品沿用基礎篩選器的規則和特效。', '이 목록의 아이템에는 기본 필터의 규칙과 효과가 적용됩니다.')} />
    <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 8 }}>
      <LiveFilterItemPicker ids={props.ids} catalog={props.catalog} onChange={props.onChange} t={t} locked={props.locked} />
    </Scroll>
  </LiveFilterPickerDialog>
}
