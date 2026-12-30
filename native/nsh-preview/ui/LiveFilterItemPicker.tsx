import { computed, List, Scroll, signal, Text, View, type JSX } from 'nsh'
import { Button, Checkbox } from 'nsh/base'
import { buildFilterItemTree, filterItemMeta, filterItemName, itemCategoryLabel, toggleFilterItems } from '@/components/market/currency/filter/shared/itemPickerCatalog'
import { itemLabelOf } from '@/components/market/currency/filter/shared/effects'
import type { FilterPlanItem } from '@/types/filterPlan'
import { Action, Caption, Field, row } from './controls'
import { CurrencyArt } from './CurrencyArt'
import { focusRing } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'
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
  const language = t.language
  const allCategories = () => t('liveFilter.allCategories')

  const scopes = computed(() => {
    const result: ItemScope[] = [{ key: '', name: allCategories(), path: allCategories(), ids: props.catalog.map(item => item.id) }]
    for (const category of buildFilterItemTree(props.catalog)) {
      const name = itemCategoryLabel(language(), category.key)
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
    return { id: item.id, name: item.name, label: filterItemName(item), meta: filterItemMeta(item, itemCategoryLabel(language(), item.category)),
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
      <Action label={t('liveFilter.selectedItemsOnly')} selected={selectedOnly()}
        onPress={() => selectedOnly.set(!selectedOnly())} />
      <Caption value={t('liveFilter.selectedItemsLabel') + props.ids.length} />
      <Action label={t('liveFilter.clearSelection')}
        disabled={props.locked || !props.ids.length} onPress={() => props.onChange([])} />
    </View>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
      <List each={visibleScopes()} keyExtractor={(scope: ItemScope) => scope.key} estimatedItemSize={38}
        accessibilityLabel={t('liveFilter.itemCatalog')}
        style={{ width: 254, maxWidth: '100%', height: 230 }}>
        {(scope: () => ItemScope) => {
          const count = computed(() => countSelected(scope().ids))
          const checked = () => count() > 0 && count() === scope().ids.length
          const open = () => !collapsed().has(scope().key)
          return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: scope().parent ? 12 : 0 }}>
            <If when={scope().hasChildren}>
              <Action label={open() ? '▾' : '▸'} accessibilityLabel={(open()
                ? t('liveFilter.collapsePrefix') : t('liveFilter.expandPrefix')) + scope().path}
                onPress={() => toggleExpanded(scope().key)} />
            </If>
            <Checkbox accessibilityLabel={t('liveFilter.selectPrefix') + scope().path} checked={checked()}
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
        <Field label={t('liveFilter.searchFilterItems')} value={search()}
          onChange={search.set} disabled={props.locked} />
        <If when={!selectedOnly()}>
          <View style={row}>
            <Caption value={`${active().path}: ${inCategory()} / ${active().ids.length}`} />
            <Action label={t('liveFilter.selectAllInCategory')}
              disabled={props.locked || inCategory() === active().ids.length} onPress={() => toggle(active().ids, true)} />
            <Action label={t('liveFilter.deselectInCategory')}
              disabled={props.locked || !inCategory()} onPress={() => toggle(active().ids, false)} />
          </View>
        </If>
        <If when={items().length === 0}>
          <Caption value={selectedOnly() && !search().trim()
            ? t('liveFilter.selectedItemsAppearHere')
            : t('liveFilter.noMatchingFilterItems')} />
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
      <Caption value={t('liveFilter.skippedItems') + ` · ${props.ids.length}`} />
      <If when={props.ids.length > 0}>
        <Action label={t('liveFilter.clearList')} disabled={props.locked} onPress={props.onClear} />
      </If>
    </View>
    <Caption value={t('liveFilter.itemsOnThisListKeepTheBaseFilterRulesAndEffects')} />
    <If when={props.ids.length > 0}>
      <View style={{ ...row, gap: 4 }}>
        {props.ids.slice(0, 12).map(id => <Text style={{ color: '#e2c991', fontSize: 12, paddingHorizontal: 6, paddingVertical: 3,
          borderWidth: 1, borderColor: '#5b4e35', backgroundColor: '#262218' }}>{itemLabelOf(props.catalog, id)}</Text>)}
        <If when={props.ids.length > 12}><Caption value={t('liveFilter.moreItems', { count: props.ids.length - 12 })} /></If>
      </View>
    </If>
  </View>
}

export function LiveFilterSkippedItemsEditor(props: {
  ids: readonly string[]; catalog: FilterPlanItem[]; onChange: (ids: string[]) => void; onClose: () => void;
  t: Translate; locked: boolean;
}) {
  const { t } = props
  return <LiveFilterPickerDialog title={t('liveFilter.editSkippedItems')} onClose={props.onClose} wide>
    <View style={row}>
      <Caption value={t('liveFilter.skippedItems')} />
      <Action label={t('liveFilter.doneEditingSkippedItems')}
        disabled={props.locked} onPress={props.onClose} />
    </View>
    <Caption value={t('liveFilter.itemsOnThisListKeepTheBaseFilterRulesAndEffects')} />
    <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 8 }}>
      <LiveFilterItemPicker ids={props.ids} catalog={props.catalog} onChange={props.onChange} t={t} locked={props.locked} />
    </Scroll>
  </LiveFilterPickerDialog>
}
