import { Icon } from './WorkbenchShell'
import { cleanup, computed, effect, signal, Text, View } from 'nsh'
import { matchesEquipmentLibrarySearch, normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { EquipmentArchiveVisibility } from './EquipmentArchive'
import { EquipmentGrid } from './EquipmentGrid'
import { marketText } from './marketTranslation'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import { equipmentFolderPath, type EquipmentLocation, type LocalEquipmentScope } from './equipmentLocation'
import { createEquipmentSearchIndex, marketSearchCollection, type EquipmentSearch, type EquipmentSearchCollection } from './equipmentSearch'
import { CustomEquipmentActions, readLocalEquipmentHint, readLocalEquipmentLibrary, type EquipmentLibrary } from './LocalEquipmentPage'
import { favoritePrice, readMarketFavoriteHint, readMarketFavorites, type MarketFavorites } from './MarketFavoriteLibrary'

interface OverviewCard {
  id: string; name: string; baseType: string; archived: boolean; folderId: string | null
  label: string; status: string; price?: string; location: EquipmentLocation
}

export function EquipmentOverview(props: {
  search: EquipmentSearch
  initialSearch?: { root: EquipmentLocation['source']; query: string }
  t: Translate; locked: boolean; realm: MarketRealm; onRealmChange: (realm: MarketRealm) => void
  onCustom: (action: 'add' | 'catalog') => void
  onLocate: (location: EquipmentLocation) => void; onPin: (target: EquipmentDetailTarget) => void
}) {
  const { t } = props
  const local = signal<Record<LocalEquipmentScope, EquipmentLibrary | null> | null>(null)
  const market = signal<MarketFavorites | null>(null)
  const marketFailed = signal(false)
  const visibleMarket = computed(() => market()?.realm === props.realm ? market() : null)
  const showArchived = signal(false)
  const search = props.search
  const sourceFilter = signal<EquipmentLocation['source'] | undefined>(undefined)
  const query = computed(() => normalizeEquipmentLibraryQuery(search()))
  const searchStarted = signal(!!query())
  effect(() => {
    const initial = props.initialSearch
    sourceFilter.set(initial?.root)
    if (initial) searchStarted.set(true)
  })
  const selectedId = signal<string | null>(null)
  let mounted = true
  cleanup(() => { mounted = false })

  void Promise.all([
    readLocalEquipmentLibrary('build').catch(() => null),
    readLocalEquipmentLibrary('custom').catch(() => null),
  ]).then(([build, custom]) => { if (mounted) local.set({ build, custom }) })

  effect(() => {
    const realm = props.realm
    let current = true
    cleanup(() => { current = false })
    market.set(null)
    marketFailed.set(false)
    void readMarketFavorites(realm).then(result => {
      if (current) market.set(result)
    }).catch(() => { if (current) marketFailed.set(true) })
  })

  function localIndex(root: LocalEquipmentScope) {
    const collection = computed((): EquipmentSearchCollection | null => {
      const library = local()?.[root]
      return library ? { scope: { root }, ...library } : null
    })
    return createEquipmentSearchIndex(searchStarted, collection, t)
  }

  const buildIndex = localIndex('build'), customIndex = localIndex('custom')
  const marketCollection = computed((): EquipmentSearchCollection | null => {
    const library = visibleMarket()
    return library ? marketSearchCollection(library) : null
  })
  const marketIndex = createEquipmentSearchIndex(searchStarted, marketCollection, t)
  const searching = () => !!query() && ((!!local()?.build && buildIndex() === undefined)
    || (!!local()?.custom && customIndex() === undefined) || (!!visibleMarket() && marketIndex() === undefined))
  const searchFailed = () => !!query() && (buildIndex() === null || customIndex() === null || marketIndex() === null)

  function sourceLabel(location: EquipmentLocation) {
    if (location.source === 'build') return t('equipment.build')
    if (location.source === 'custom') return t('reference.category.custom')
    return location.realm === 'cn' ? t('common.chinaFavorites')
      : t('common.globalFavorites')
  }

  function tile(item: Pick<OverviewCard, 'name' | 'baseType' | 'archived' | 'folderId'>, location: EquipmentLocation): OverviewCard {
    const source = sourceLabel(location)
    const name = item.name || item.baseType
    const archived = item.archived ? t('common.archivedSuffix') : ''
    const id = location.source === 'market' ? `market:${location.realm}:${location.id}` : `${location.source}:${location.id}`
    return { ...item, id, name, location, label: `${source}: ${marketText(t, name)}${archived}`, status: source }
  }

  const cards = computed(() => {
    const libraries = local(), favorites = visibleMarket()
    const term = query()
    const scopes = term ? { build: buildIndex(), custom: customIndex(), market: marketIndex() } : null
    return [
      ...(libraries?.build?.items ?? []).map(item => tile(item, { source: 'build', id: item.id })),
      ...(favorites?.items.map(item => {
        const card = tile(item, { source: 'market', realm: favorites.realm, id: item.listingId })
        const foil = item.foil ? ' · ' + t('market.uniquefoil') : ''
        return { ...card, label: card.label + foil, status: card.status + foil, price: favoritePrice(t, item) }
      }) ?? []),
      ...(libraries?.custom?.items ?? []).map(item => tile(item, { source: 'custom', id: item.id })),
    ].filter(card => {
      if (sourceFilter() && card.location.source !== sourceFilter()) return false
      if (!showArchived() && card.archived) return false
      if (!scopes) return true
      const { source, id } = card.location
      const values = scopes[source]?.get(id)
      return values !== undefined && matchesEquipmentLibrarySearch(values, term)
    })
  })

  const selected = computed(() => cards().find(card => card.id === selectedId()))
  const pathLabel = computed(() => {
    const card = selected()
    if (!card) return null
    const { location, folderId } = card
    const library = location.source === 'market' ? visibleMarket() : local()?.[location.source]
    const folders = library && equipmentFolderPath(library.folders, folderId)
    return folders ? [sourceLabel(location), ...folders.map(folder => folder.name)].join(' / ') : null
  })
  const loading = () => local() === null || (!visibleMarket() && !marketFailed())
  const failed = () => marketFailed() || (local() !== null && (!local()?.build || !local()?.custom))

  function selectRealm(realm: MarketRealm) {
    if (realm === props.realm || props.locked) return
    selectedId.set(null)
    props.onRealmChange(realm)
  }

  function changeSearch(value: string) {
    if (props.locked) return
    search.set(value.slice(0, 200))
    if (query()) searchStarted.set(true)
    if (!selected()) selectedId.set(null)
  }

  function toggleArchived() {
    showArchived.set(!showArchived())
    if (!selected()) selectedId.set(null)
  }

  function readHint(location: EquipmentLocation) {
    return location.source === 'market' ? readMarketFavoriteHint(t, location.realm, location.id)
      : readLocalEquipmentHint(t, location.source, location.id)
  }

  return <View style={{ flex: 1, minHeight: 0, gap: 8, padding: 14, backgroundColor: '#101010', borderWidth: 1, borderColor: '#262626', borderRadius: 16 }}>
    <View style={{ ...row, borderBottomWidth: 1, borderColor: '#262626', paddingBottom: 10 }}>
      <Icon name="Archive" size={18} />
      <Text style={{ fontSize: 17, color: '#f1f1f1' }}>{t('equipment.allEquipmentOverview')}</Text>
      <Text style={{ fontSize: 12, color: '#bababa' }}>{String(cards().length)}</Text>
      <CustomEquipmentActions t={t} disabled={props.locked} onChoose={props.onCustom} />
    </View>
    <View style={row}>
      <Caption value={t('equipment.marketFavoritesRealm')} />
      <Action label={t('common.chinaRealm')} selected={props.realm === 'cn'}
        disabled={props.locked} onPress={() => selectRealm('cn')} />
      <Action label={t('common.globalRealm')} selected={props.realm === 'global'}
        disabled={props.locked} onPress={() => selectRealm('global')} />
      <EquipmentArchiveVisibility t={t} shown={showArchived()} locked={props.locked} onToggle={toggleArchived} />
    </View>
    <View style={row}>
      <If when={sourceFilter()}>
        <Action label={t('equipment.searchAllSources')} onPress={() => sourceFilter.set(undefined)} />
      </If>
      <Field label={t('equipment.searchEquipmentByNameBaseTypeOrModifier')}
        value={search()} disabled={props.locked} onChange={changeSearch} />
      <Action label={t('equipment.clearEquipmentSearch')}
        disabled={props.locked || !search()} onPress={() => changeSearch('')} />
    </View>
    <If when={loading()}><Caption value={t('equipment.loadingEquipmentProgress')} /></If>
    <If when={failed()}><Caption value={t('equipment.couldNotReadEveryEquipmentSource')} /></If>
    <If when={searching()}><Caption value={t('common.searchingEquipmentProgress')} /></If>
    <If when={searchFailed()}><Caption value={t('equipment.couldNotSearchEveryEquipmentSource')} /></If>
    <If when={!loading() && !failed() && !searching() && !searchFailed() && !cards().length}>
      <View style={{ alignItems: 'center', justifyContent: 'center', gap: 12, flex: 1 }}>
        <Icon name={query() ? 'Search' : 'Archive'} size={34} />
        <Caption value={query() ? t('equipment.noEquipmentMatchesThisSearch')
        : t('equipment.noEquipmentToDisplay')} />
        <If when={!query()}><Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('equipment.saveEquipmentFromABuildOrMarketplaceOrPaste')}</Text></If>
      </View>
    </If>
    <If when={selected()}>
      <View style={row}>
        <Caption value={t('equipment.sourceFolderLabel') + (pathLabel() ?? '—')} />
        <Action label={t('equipment.showInSourceFolder')}
          disabled={props.locked || !pathLabel()} onPress={() => {
            const card = selected()
            if (card && !props.locked && pathLabel()) props.onLocate(card.location)
          }} />
      </View>
    </If>
    <If when={cards().length}><EquipmentGrid t={t} label={t('equipment.allEquipmentGrid')}
      items={cards()} selectedId={selected()?.id} locked={props.locked} onSelect={selectedId.set}
      readHint={async id => {
        const location = cards().find(card => card.id === id)?.location
        if (!location) throw new Error('Equipment is no longer in the overview')
        return readHint(location)
      }} onPin={target => {
        const location = cards().find(card => card.id === target.id)?.location
        if (location) props.onPin({ ...target, read: () => readHint(location) })
      }} /></If>
  </View>
}
