import { LANGUAGE_NAMES } from '@/i18n/uiLocale'
import { computed, List, Scroll, signal, Text, View } from 'nsh'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { EquipmentArt } from './EquipmentGrid'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { indexUniqueCatalog, searchUniqueCatalog, uniqueCard, uniqueCatalogEntries, uniqueModifierGroups, uniquePobRaw, type UniqueCatalogEntry } from './uniqueCatalog'

const searchIndex = indexUniqueCatalog(uniqueCatalogEntries)

export function UniqueCatalogDialog(props: {
  t: Translate; locked: boolean; error: string; onClose: () => void; onAdd: (id: string) => void; onSelect: () => void
}) {
  const { t } = props
  const query = signal('')
  const selectedId = signal<string | null>(null)
  const locale = signal<'en' | 'zhCN'>(t.language().startsWith('zh-') ? 'zhCN' : 'en')
  const matches = computed(() => searchUniqueCatalog(searchIndex, query()))
  const selected = computed(() => matches().find(entry => entry.id === selectedId()) ?? matches()[0])
  const groupLabel = (group: typeof uniqueModifierGroups[number]) => ({
    implicit: t('common.implicitModifiers'),
    explicit: t('equipment.explicitModifiers'),
    mutated: t('equipment.mutationOptions'),
  })[group]
  return <Dialog open role="dialog" accessibilityLabel={t('equipment.uniqueCatalog')} animation="none" closeOnBackdropPress={false}
    closeOnEscape={!props.locked} onOpenChange={({ open }) => { if (!open && !props.locked) props.onClose() }}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 1000, height: 630, maxHeight: '100%', gap: 10, padding: 16,
      borderWidth: 1, borderRadius: 18, borderColor: '#303030', backgroundColor: '#101010' }}>
      <View style={row}>
        <Caption value={'PoE2DB · ' + t('equipment.uniqueCatalog')} />
        <View style={{ flexGrow: 1 }} />
        <Action label={t('common.close')} disabled={props.locked} onPress={props.onClose} />
      </View>
      <View style={row}>
        <Field label={t('equipment.searchNamesBasesOrModifiers')} value={query()} onChange={value => { query.set(value); props.onSelect() }} disabled={props.locked} autoFocus />
        <Action label={LANGUAGE_NAMES['zh-rCN']} selected={locale() === 'zhCN'} disabled={props.locked} onPress={() => locale.set('zhCN')} />
        <Action label={LANGUAGE_NAMES.en} selected={locale() === 'en'} disabled={props.locked} onPress={() => locale.set('en')} />
      </View>
      <If when={selected()} else={<Caption value={t('equipment.noMatchingItems')} />}>
        <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 12 }}>
          <List each={matches()} keyExtractor={(entry: UniqueCatalogEntry) => entry.id} estimatedItemSize={62}
            accessibilityLabel={t('equipment.results')} style={{ width: 270, maxWidth: '42%' }}>
            {(entry: () => UniqueCatalogEntry) => <View style={{ ...row, flexWrap: 'nowrap', paddingBottom: 4 }}>
              <EquipmentArt name={entry().en.name} baseType={entry().en.base} size={44} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Action label={uniqueCard(entry(), locale()).name + ' · ' + uniqueCard(entry(), locale()).base}
                  selected={selected()?.id === entry().id} disabled={props.locked}
                  onPress={() => { selectedId.set(entry().id); props.onSelect() }} />
              </View>
            </View>}
          </List>
          <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ gap: 8 }}>
            <View style={row}>
              <EquipmentArt name={selected()!.en.name} baseType={selected()!.en.base} size={68} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: '#f1f1f1', fontSize: 18 }}>{uniqueCard(selected()!, locale()).name}</Text>
                <Caption value={uniqueCard(selected()!, locale()).base} />
              </View>
            </View>
            {uniqueCard(selected()!, locale()).requirements.map(line => <Caption value={line} />)}
            {uniqueModifierGroups.map(group => <If when={uniqueCard(selected()!, locale()).modifiers[group].length > 0}>
              <View style={{ gap: 4, paddingTop: 6, borderTopWidth: 1, borderColor: '#262626' }}>
                <Caption value={groupLabel(group)} color="#bababa" />
                {uniqueCard(selected()!, locale()).modifiers[group].map(line => <Caption value={line} />)}
              </View>
            </If>)}
          </Scroll>
        </View>
      </If>
      <View style={row}>
        <If when={props.error}><Caption value={props.error} color="#ffac98" /></If>
        <If when={selected() && !uniquePobRaw(selected()!)}><Caption value={t('equipment.viewOnlyRequiresPoBSupport')} /></If>
        <View style={{ flexGrow: 1 }} />
        <If when={selected() && !!uniquePobRaw(selected()!)}>
          <Action label={t('equipment.addToLibrary')}
            disabled={props.locked} onPress={() => { const item = selected(); if (item && uniquePobRaw(item)) props.onAdd(item.id) }} />
        </If>
      </View>
    </View>
  </Dialog>
}
