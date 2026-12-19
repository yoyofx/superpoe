import { Icon } from './WorkbenchShell'
import { cleanup, computed, effect, signal, Text, View } from 'nsh'
import { matchesEquipmentLibrarySearch, normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { EquipmentArchiveVisibility } from './EquipmentArchive'
import { EquipmentGrid } from './EquipmentGrid'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import { equipmentFolderPath, type EquipmentLocation, type LocalEquipmentScope } from './equipmentLocation'
import { createEquipmentSearchIndex, type EquipmentSearchCollection } from './equipmentSearch'
import { CustomEquipmentActions, readLocalEquipmentHint, readLocalEquipmentLibrary, type EquipmentLibrary } from './LocalEquipmentPage'
import { favoritePrice, readMarketFavoriteHint, readMarketFavorites, type MarketFavorites } from './MarketFavoriteLibrary'

interface OverviewCard {
  id: string; name: string; baseType: string; archived: boolean; folderId: string | null
  label: string; status: string; price?: string; location: EquipmentLocation
}

export function EquipmentOverview(props: {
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
  const search = signal('')
  const sourceFilter = signal<EquipmentLocation['source'] | undefined>(undefined)
  const query = computed(() => normalizeEquipmentLibraryQuery(search()))
  const searchStarted = signal(false)
  effect(() => {
    const initial = props.initialSearch
    sourceFilter.set(initial?.root)
    if (initial) { search.set(initial.query); searchStarted.set(true) }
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
    return createEquipmentSearchIndex(searchStarted, collection)
  }

  const buildIndex = localIndex('build'), customIndex = localIndex('custom')
  const marketCollection = computed((): EquipmentSearchCollection | null => {
    const library = visibleMarket()
    return library ? { scope: { root: 'market', realm: library.realm }, folders: library.folders,
      items: library.items.map(item => ({ ...item, id: item.listingId })) } : null
  })
  const marketIndex = createEquipmentSearchIndex(searchStarted, marketCollection)
  const searching = () => !!query() && ((!!local()?.build && buildIndex() === undefined)
    || (!!local()?.custom && customIndex() === undefined) || (!!visibleMarket() && marketIndex() === undefined))
  const searchFailed = () => !!query() && (buildIndex() === null || customIndex() === null || marketIndex() === null)

  function sourceLabel(location: EquipmentLocation) {
    if (location.source === 'build') return t('Build', '构筑', '構築', '빌드')
    if (location.source === 'custom') return t('Custom', '自定义', '自訂', '사용자 지정')
    return location.realm === 'cn' ? t('China favorites', '国服收藏', '國服收藏', '중국 즐겨찾기')
      : t('Global favorites', '国际服收藏', '國際服收藏', '글로벌 즐겨찾기')
  }

  function tile(item: Pick<OverviewCard, 'name' | 'baseType' | 'archived' | 'folderId'>, location: EquipmentLocation): OverviewCard {
    const source = sourceLabel(location)
    const name = (item.name || item.baseType) + (item.archived ? t(' (archived)', '（已归档）', '（已歸檔）', ' (보관됨)') : '')
    const id = location.source === 'market' ? `market:${location.realm}:${location.id}` : `${location.source}:${location.id}`
    return { ...item, id, name, location, label: `${source}: ${name}`, status: source }
  }

  const cards = computed(() => {
    const libraries = local(), favorites = visibleMarket()
    const term = query()
    const scopes = term ? { build: buildIndex(), custom: customIndex(), market: marketIndex() } : null
    return [
      ...(libraries?.build?.items ?? []).map(item => tile(item, { source: 'build', id: item.id })),
      ...(favorites?.items.map(item => {
        const card = tile(item, { source: 'market', realm: favorites.realm, id: item.listingId })
        const foil = item.foil ? ' · ' + t('Foil Unique', '闪光传奇', '閃金傳奇', '포일 고유') : ''
        return { ...card, label: card.label + foil, status: card.status + foil, price: favoritePrice(item) }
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
      <Text style={{ fontSize: 17, color: '#f1f1f1' }}>{t('All equipment overview', '全部装备总览', '全部裝備總覽', '모든 장비 한눈에 보기')}</Text>
      <Text style={{ fontSize: 12, color: '#bababa' }}>{String(cards().length)}</Text>
      <CustomEquipmentActions t={t} disabled={props.locked} onChoose={props.onCustom} />
    </View>
    <View style={row}>
      <Caption value={t('Market favorites realm:', '集市收藏区服：', '市集收藏區服：', '거래소 즐겨찾기 서버:')} />
      <Action label={t('China realm', '国服', '國服', '중국 서버')} selected={props.realm === 'cn'}
        disabled={props.locked} onPress={() => selectRealm('cn')} />
      <Action label={t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={props.realm === 'global'}
        disabled={props.locked} onPress={() => selectRealm('global')} />
      <EquipmentArchiveVisibility t={t} shown={showArchived()} locked={props.locked} onToggle={toggleArchived} />
    </View>
    <View style={row}>
      <If when={sourceFilter()}>
        <Action label={t('Search all sources', '搜索全部来源', '搜尋全部來源', '모든 출처 검색')} onPress={() => sourceFilter.set(undefined)} />
      </If>
      <Field label={t('Search equipment by name, base type, or modifier', '按名称、底材或词缀搜索装备', '依名稱、底材或詞綴搜尋裝備', '이름, 베이스 유형 또는 속성으로 장비 검색')}
        value={search()} disabled={props.locked} onChange={changeSearch} />
      <Action label={t('Clear equipment search', '清除装备搜索', '清除裝備搜尋', '장비 검색 지우기')}
        disabled={props.locked || !search()} onPress={() => changeSearch('')} />
    </View>
    <If when={loading()}><Caption value={t('Loading equipment…', '正在读取装备…', '正在讀取裝備…', '장비를 읽는 중…')} /></If>
    <If when={failed()}><Caption value={t('Could not read every equipment source.', '部分来源的装备无法读取。', '部分來源的裝備無法讀取。', '일부 출처의 장비를 읽을 수 없습니다.')} /></If>
    <If when={searching()}><Caption value={t('Searching equipment…', '正在搜索装备…', '正在搜尋裝備…', '장비를 검색하는 중…')} /></If>
    <If when={searchFailed()}><Caption value={t('Could not search every equipment source.', '部分来源的装备无法搜索。', '部分來源的裝備無法搜尋。', '일부 출처의 장비를 검색할 수 없습니다.')} /></If>
    <If when={!loading() && !failed() && !searching() && !searchFailed() && !cards().length}>
      <View style={{ alignItems: 'center', justifyContent: 'center', gap: 12, flex: 1 }}>
        <Icon name={query() ? 'Search' : 'Archive'} size={34} />
        <Caption value={query() ? t('No equipment matches this search.', '没有匹配搜索的装备。', '沒有符合搜尋的裝備。', '검색과 일치하는 장비가 없습니다.')
        : t('No equipment to display.', '没有可显示的装备。', '沒有可顯示的裝備。', '표시할 장비가 없습니다.')} />
        <If when={!query()}><Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('Save equipment from a build or marketplace, or paste item text in Custom items.',
          '从构筑或集市收藏装备，或在「自定义来源」粘贴装备文本。', '從構築或市集收藏裝備，或在「自訂來源」貼上裝備文字。', '빌드나 거래소에서 장비를 저장하거나 사용자 지정 출처에 아이템 문구를 붙여 넣으세요.')}</Text></If>
      </View>
    </If>
    <If when={selected()}>
      <View style={row}>
        <Caption value={t('Source folder: ', '来源目录：', '來源目錄：', '출처 폴더: ') + (pathLabel() ?? '—')} />
        <Action label={t('Show in source folder', '定位到来源目录', '定位到來源目錄', '출처 폴더에서 보기')}
          disabled={props.locked || !pathLabel()} onPress={() => {
            const card = selected()
            if (card && !props.locked && pathLabel()) props.onLocate(card.location)
          }} />
      </View>
    </If>
    <If when={cards().length}><EquipmentGrid t={t} label={t('All equipment grid', '全部装备网格', '全部裝備網格', '모든 장비 그리드')}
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
