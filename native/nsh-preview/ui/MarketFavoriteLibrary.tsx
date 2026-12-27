import { BuildEquipmentTryOn, type TrialContext } from './BuildEquipmentTryOn'
import { cleanup, computed, effect, host, List, signal, Text, View, type ListRef } from 'nsh'
import { matchesEquipmentLibrarySearch, normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import { createEquipmentSearchIndex, marketSearchCollection, type EquipmentSearch } from './equipmentSearch'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { favoriteTiers } from './marketFilterScope'
import { FolderOrder } from './FolderOrder'
import { EquipmentGrid } from './EquipmentGrid'
import { createEquipmentDrag } from './EquipmentDrag'
import { equipmentDragSelection } from './EquipmentDragModel'
import { moveEquipmentSequentially, selectEquipment } from './EquipmentSelection'
import { EquipmentTagActions, EquipmentTagEditor } from './EquipmentTags'
import { EquipmentNoteAction, EquipmentNoteEditor } from './EquipmentNotes'
import { EquipmentMoveAction, EquipmentMoveControls } from './EquipmentMove'
import { EquipmentDeleteAction, EquipmentDeleteConfirmation } from './EquipmentDeletion'
import { EquipmentArchiveAction, EquipmentArchiveVisibility } from './EquipmentArchive'
import { EquipmentOpenSourceAction } from './EquipmentOpenSource'
import { EquipmentOriginalText, EquipmentOriginalTextAction } from './EquipmentOriginalText'
import { EquipmentSimilarSearchAction, type EquipmentSimilarDraft } from './EquipmentSimilarSearch'
import { equipmentFolderPath, type EquipmentFolder as Folder } from './equipmentLocation'
import { canMoveMarketFolder, MAX_MARKET_FOLDER_DEPTH, visibleMarketFolders } from './MarketShortcutModel'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import type { EquipmentHint } from './EquipmentTooltip'

interface Favorite { listingId: string; name: string; baseType: string; normalized: boolean; foil: boolean; archived: boolean; canOpenSource: boolean; tags: string[]; folderId: string | null; price: { amount: number; currency: string } | null }
export interface FavoriteDetail {
  realm: MarketRealm; listingId: string; league: string; rarity: string; itemLevel: number | null; quality: number | null
  raw: string | null; implicitMods: string[]; explicitMods: string[]; tags: string[]; note: string; price: Favorite['price']
  baseType: string; explicitTiers?: { index: number; rank?: number; statId?: string; kind?: 'prefix' | 'suffix' }[]
  folderId: string | null; archived: boolean
}
type MoveDraft = ({ kind: 'favorite'; item: Favorite; ids: string[] } | { kind: 'folder'; folder: Folder }) & { destination: Folder[] }
type DeleteTarget = { kind: 'favorite'; item: Favorite } | { kind: 'folder'; folder: Folder }
type FolderRow = ReturnType<typeof visibleMarketFolders>[number]
export interface MarketFavorites { realm: MarketRealm; folders: Folder[]; items: Favorite[] }
export interface MarketFavoriteSourceTarget { realm: MarketRealm; listingId: string }

export async function readMarketFavorites(realm: MarketRealm): Promise<MarketFavorites> {
  const result = await host.call<MarketFavorites>('equipment.market.list', { realm })
  if (result.realm !== realm) throw new Error('Wrong marketplace realm')
  return result
}

async function readMarketFavoriteDetail(realm: MarketRealm, listingId: string): Promise<FavoriteDetail> {
  const item = await host.call<FavoriteDetail>('equipment.market.read', { realm, listingId })
  if (item.realm !== realm || item.listingId !== listingId) throw new Error('Favorite detail did not match the item')
  return item
}

export function favoritePrice({ price }: Pick<Favorite, 'price'>) {
  return price ? price.amount + ' ' + price.currency : undefined
}

export async function readMarketFavoriteHint(t: Translate, realm: MarketRealm, listingId: string): Promise<EquipmentHint> {
  const item = await readMarketFavoriteDetail(realm, listingId)
  const sources = [
    item.realm === 'cn' ? t('Source: China marketplace', '来源：国服集市', '來源：國服市集', '출처: 중국 거래소')
      : t('Source: Global marketplace', '来源：国际服集市', '來源：國際服市集', '출처: 글로벌 거래소'),
    t('League: ', '赛季：', '賽季：', '리그: ') + item.league,
    t('Listing: ', '挂单：', '刊登：', '매물: ') + listingId,
  ]
  const price = favoritePrice(item)
  if (price) sources.push(t('Saved price: ', '已保存价格：', '已儲存價格：', '저장된 가격: ') + price)
  const affixTiers = favoriteTiers(item).flatMap(({ text, tier, affixKind: kind }) => {
    const rank = tier?.rank
    if (!text || rank == null || !Number.isInteger(rank) || rank < 1 || rank > 99) return []
    const affix = kind === 'prefix' ? t('Prefix', '前缀', '前綴', '접두')
      : kind === 'suffix' ? t('Suffix', '后缀', '後綴', '접미') : ''
    return [text + ' · ' + (affix ? affix + ' ' : '') + 'T' + rank]
  })
  const snapshot = [
    ...(item.itemLevel !== null ? [t('Item level: ', '物品等级：', '物品等級：', '아이템 레벨: ') + item.itemLevel] : []),
    ...(item.quality !== null ? [t('Quality: ', '品质：', '品質：', '퀄리티: ') + item.quality + '%'] : []),
    ...(item.implicitMods.length ? [t('Implicit modifiers', '固定词缀', '固定詞綴', '고정 속성'), ...item.implicitMods] : []),
    ...(item.explicitMods.length ? [t('Explicit modifiers', '显性词缀', '顯性詞綴', '명시 속성'), ...item.explicitMods] : []),
  ].join('\n')
  return { rarity: item.rarity, text: item.raw ?? snapshot, sources, tags: item.tags, note: item.note, affixTiers,
    ...(item.raw === null ? { snapshot: {
      itemLevel: item.itemLevel?.toString(), quality: item.quality === null ? undefined : item.quality + '%',
      modifiers: [
        ...item.implicitMods.map((text) => ({ text, tags: [], group: 'implicit' as const })),
        ...item.explicitMods.map((text) => ({ text, tags: [], group: 'explicit' as const })),
      ],
    } } : {}),
  }
}

export function MarketFavoriteLibrary(props: {
  search?: EquipmentSearch
  t: Translate; library: MarketFavorites; locked: boolean; workbench?: boolean; initialListingId?: string
  priceUnavailable?: boolean; onPriceCheck?: (id: string) => void
  onFavoriteDeleted?: (realm: MarketRealm, id: string) => void
  onOpenSource?: (target: MarketFavoriteSourceTarget) => void
  onFindSimilar?: (draft: EquipmentSimilarDraft) => void
  trial?: Omit<TrialContext, 'locked'>
  onPrice?: (draft: EquipmentSimilarDraft) => void
  onPin?: (target: EquipmentDetailTarget) => void
  onWriting?: (writing: boolean) => void
}) {
  const { t, library } = props
  const initialFavorite = library.items.find(item => item.listingId === props.initialListingId)
  const initialPath = initialFavorite && equipmentFolderPath(library.folders, initialFavorite.folderId)
  const folders = signal(library.folders)
  const items = signal(library.items)
  const path = signal<Folder[]>(initialPath ?? [])
  const expanded = signal(new Set((initialPath ?? []).slice(0, -1).map(folder => folder.id)))
  const folderRows = computed(() => visibleMarketFolders(folders(), expanded()))
  const move = signal<MoveDraft | null>(null)
  const movingFolder = () => move()?.kind === 'folder'
  const movingFavorite = () => {
    const pending = move()
    return pending?.kind === 'favorite' ? pending.item : undefined
  }
  const movingFavoriteCount = () => {
    const pending = move()
    return pending?.kind === 'favorite' ? pending.ids.length : 0
  }
  const favoriteMoved = signal(false)
  const visiblePath = () => move()?.destination ?? path()
  const children = computed(() => folders().filter((folder) => folder.parentId === visiblePath().at(-1)?.id))
  const here = () => path().at(-1)?.id ?? null
  const destinationId = () => move()?.destination.at(-1)?.id ?? null
  const draft = signal<{ mode: 'create' | 'rename'; id: string; name: string } | null>(null)
  const metadataDraft = signal<{ kind: 'tags' | 'note'; item: Favorite; text: string } | null>(null)
  const editingNote = () => metadataDraft()?.kind === 'note'
  const noteLoadFailed = signal(false)
  const deleting = signal<DeleteTarget | null>(null)
  const favoriteToDelete = () => {
    const target = deleting()
    return target?.kind === 'favorite' ? target.item : undefined
  }
  const ordering = signal(false)
  const orderLoadFailed = signal(false)
  const showArchived = signal(!!initialPath && initialFavorite?.archived === true)
  const archiveFailed = signal(false)
  const renaming = () => draft()?.mode === 'rename'
  const saving = signal(false)
  const saveFailed = signal(false)
  const browsingLocked = () => props.locked || saving() || !!draft() || !!metadataDraft() || !!deleting() || ordering()
  const canMoveHere = () => {
    const pending = move()
    if (!pending || browsingLocked()) return false
    if (pending.kind === 'favorite') return destinationId() !== pending.item.folderId
    return destinationId() !== (pending.folder.parentId ?? null)
      && canMoveMarketFolder(folders(), pending.folder.id, destinationId())
  }
  const canSaveFolder = () => {
    const name = draft()?.name.trim()
    return !props.locked && !saving() && !!name
      && (renaming() ? name !== path().at(-1)?.name : path().length < MAX_MARKET_FOLDER_DEPTH)
  }
  const search = props.search ?? signal('')
  const query = computed(() => normalizeEquipmentLibraryQuery(search()))
  const searchStarted = signal(!!query())
  const searchCollection = computed(() => marketSearchCollection({ realm: library.realm, items: items(), folders: folders() }))
  const searchIndex = createEquipmentSearchIndex(searchStarted, searchCollection)
  const folderItems = computed(() => items().filter(({ folderId }) => folderId === here()))
  const visibleFolderItems = computed(() => showArchived() ? folderItems() : folderItems().filter(({ archived }) => !archived))
  const matchingFavorites = computed(() => {
    const text = query()
    if (!text) return visibleFolderItems()
    const index = searchIndex()
    return visibleFolderItems().filter(item => matchesEquipmentLibrarySearch(index?.get(item.listingId) ?? [], text))
  })
  const selectedId = signal<string | null>(initialPath ? initialFavorite?.listingId ?? null : null)
  const selectedIds = signal<string[]>(initialPath && initialFavorite ? [initialFavorite.listingId] : [])
  const originalItemId = signal<string | null>(null)
  const selected = computed(() => matchingFavorites().find(({ listingId }) => listingId === selectedId()))
  const showingOriginal = () => originalItemId() !== null && originalItemId() === selected()?.listingId
  const similarFailed = signal(false)
  let similarRequest = 0
  cleanup(() => { similarRequest += 1 })
  function selectFavorite(id: string | null) {
    similarRequest += 1
    similarFailed.set(false)
    originalItemId.set(null)
    selectedId.set(id)
  }
  function clearHiddenSelection() {
    if (query() && !searchIndex()) return
    const visible = new Set(matchingFavorites().map(item => item.listingId))
    const remaining = selectedIds().filter(id => visible.has(id))
    if (remaining.length !== selectedIds().length) selectedIds.set(remaining)
    if (selectedId() && !selected()) selectFavorite(remaining.at(-1) ?? null)
  }
  effect(() => { if (query() && searchIndex()) clearHiddenSelection() })
  function toggleArchivedVisibility() {
    if (browsingLocked() || move()) return
    showArchived.set(!showArchived())
    clearHiddenSelection()
  }
  function changeSearch(text: string) {
    if (browsingLocked()) return
    search.set(text)
    if (query()) searchStarted.set(true)
    clearHiddenSelection()
  }
  const favoriteName = (item: Favorite) => item.name || item.baseType
  const foilLabel = t('Foil Unique', '闪光传奇', '閃金傳奇', '포일 고유')
  const favoriteStatus = (item: Favorite) => {
    const status = item.normalized ? t('PoB item', 'PoB 装备', 'PoB 裝備', 'PoB 장비')
      : t('Awaiting PoB conversion', '待 PoB 转换', '待 PoB 轉換', 'PoB 변환 대기')
    return item.foil ? `${foilLabel} · ${status}` : status
  }
  const gridItems = computed(() => matchingFavorites().map((item) => {
    const name = favoriteName(item) + (item.archived ? t(' (archived)', '（已归档）', '（已歸檔）', ' (보관됨)') : '')
    return {
      id: item.listingId, name, baseType: item.baseType, archived: item.archived,
      label: t('Favorite card: ', '收藏卡片：', '收藏卡片：', '즐겨찾기 카드: ') + name + (item.foil ? ` · ${foilLabel}` : ''),
      status: favoriteStatus(item), price: favoritePrice(item),
    }
  }))

  const readDetail = (listingId: string) => readMarketFavoriteDetail(library.realm, listingId)

  async function openEquipmentSearch(mode: 'similar' | 'price') {
    const item = selected()
    if (!item?.normalized || browsingLocked() || move()) return
    const request = ++similarRequest
    similarFailed.set(false)
    try {
      const detail = await readDetail(item.listingId)
      if (request !== similarRequest || selected()?.listingId !== item.listingId || browsingLocked() || move()) return
      if (!detail.raw || !detail.league) throw new Error('Favorite search draft unavailable')
      const draft = { realm: detail.realm, league: detail.league, text: detail.raw }
      if (mode === 'price') props.onPrice?.(draft)
      else props.onFindSimilar?.(draft)
    } catch {
      if (request === similarRequest) similarFailed.set(true)
    }
  }

  const editTagsLabel = t('Edit favorite tags', '编辑收藏标签', '編輯收藏標籤', '즐겨찾기 태그 편집')
  const editNoteLabel = t('Edit favorite note', '编辑收藏备注', '編輯收藏備註', '즐겨찾기 메모 편집')
  const archiveLabel = (item: Favorite) => item.archived
    ? t('Unarchive favorite', '取消归档收藏', '取消歸檔收藏', '즐겨찾기 보관 해제')
    : t('Archive favorite', '归档收藏', '歸檔收藏', '즐겨찾기 보관')
  const deleteName = () => {
    const target = deleting()
    return target?.kind === 'favorite' ? favoriteName(target.item) : target?.folder.name
  }

  function browse(next: Folder[]) {
    const pending = move()
    if (pending) move.set({ ...pending, destination: next })
    else {
      selectFavorite(null)
      selectedIds.set([])
      path.set(next)
    }
    saveFailed.set(false)
    favoriteMoved.set(false)
    orderLoadFailed.set(false)
    archiveFailed.set(false)
    noteLoadFailed.set(false)
  }

  function toggleFolder(id: string) {
    if (browsingLocked()) return
    const next = new Set(expanded())
    if (next.has(id)) next.delete(id)
    else next.add(id)
    expanded.set(next)
  }

  function startFavoriteMove(item: Favorite) {
    if (browsingLocked() || move()) return
    favoriteMoved.set(false)
    saveFailed.set(false)
    const ids = props.workbench && selectedIds().includes(item.listingId) ? [...selectedIds()] : [item.listingId]
    move.set({ kind: 'favorite', item, ids, destination: path() })
  }

  function cancelMove() {
    move.set(null)
    saveFailed.set(false)
  }

  async function toggleFavoriteArchive(item: Favorite) {
    if (browsingLocked() || move()) return
    saving.set(true)
    props.onWriting?.(true)
    favoriteMoved.set(false)
    archiveFailed.set(false)
    try {
      const archived = await host.call('equipment.market.setArchived', {
        realm: library.realm, listingId: item.listingId, archived: !item.archived,
      }, { timeout: 0 }) as boolean
      items.set(items().map((entry) => entry.listingId === item.listingId ? { ...entry, archived } : entry))
      clearHiddenSelection()
    } catch { archiveFailed.set(true) } finally {
      saving.set(false)
      props.onWriting?.(false)
    }
  }

  async function editNote(item: Favorite) {
    if (browsingLocked() || move()) return
    saving.set(true)
    saveFailed.set(false)
    noteLoadFailed.set(false)
    try {
      const text = await host.call('equipment.market.readNote', { realm: library.realm, listingId: item.listingId }) as string
      metadataDraft.set({ kind: 'note', item, text })
    } catch { noteLoadFailed.set(true) } finally { saving.set(false) }
  }

  function editTags(item: Favorite) {
    if (browsingLocked() || move()) return
    saveFailed.set(false)
    metadataDraft.set({ kind: 'tags', item, text: item.tags.join('\n') })
  }

  function changeMetadata(text: string) {
    const pending = metadataDraft()
    if (!pending || props.locked || saving()) return
    metadataDraft.set({ ...pending, text })
    saveFailed.set(false)
  }

  function cancelMetadata() {
    metadataDraft.set(null)
    saveFailed.set(false)
  }

  async function saveMetadata() {
    const pending = metadataDraft()
    if (!pending || props.locked || saving()) return
    saving.set(true)
    props.onWriting?.(true)
    saveFailed.set(false)
    try {
      const target = { realm: library.realm, listingId: pending.item.listingId }
      if (pending.kind === 'note') {
        await host.call('equipment.market.saveNote', { ...target, note: pending.text }, { timeout: 0 })
        if (searchStarted()) items.set([...items()])
      } else {
        const tags = await host.call('equipment.market.saveTags', {
          ...target, tags: pending.text.split(/\r\n?|\n/),
        }, { timeout: 0 }) as string[]
        items.set(items().map((item) => item.listingId === target.listingId ? { ...item, tags } : item))
      }
      metadataDraft.set(null)
    } catch { saveFailed.set(true) } finally {
      saving.set(false)
      props.onWriting?.(false)
    }
  }

  async function saveFolder() {
    const pending = draft()
    if (!pending || !canSaveFolder()) return
    saving.set(true)
    props.onWriting?.(true)
    saveFailed.set(false)
    try {
      const input = { realm: library.realm, id: pending.id, name: pending.name.trim() }
      if (pending.mode === 'rename') {
        const updated = await host.call('equipment.market.renameFolder', input, { timeout: 0 }) as Folder[]
        const renamed = updated.find(({ id }) => id === pending.id)
        if (!renamed) throw new Error('Renamed folder is missing from the library')
        folders.set(updated)
        path.set(path().map((folder) => folder.id === renamed.id ? renamed : folder))
      } else {
        const folder = await host.call('equipment.market.createFolder', { ...input, parentId: here() }, { timeout: 0 }) as Folder
        if (!folders().some(({ id }) => id === folder.id)) folders.set([...folders(), folder])
        if (here()) expanded.set(new Set([...expanded(), here()!]))
      }
      draft.set(null)
    } catch { saveFailed.set(true) } finally {
      saving.set(false)
      props.onWriting?.(false)
    }
  }

  async function moveHere(stayInSource = false) {
    const pending = move()
    if (!pending || !canMoveHere()) return
    const target = { realm: library.realm, folderId: destinationId() }
    saving.set(true)
    props.onWriting?.(true)
    saveFailed.set(false)
    try {
      if (pending.kind === 'folder') {
        const updated = await host.call('equipment.market.moveFolder', { realm: library.realm, id: pending.folder.id, target }, { timeout: 0 }) as Folder[]
        const moved = updated.find(({ id }) => id === pending.folder.id)
        if (!moved) throw new Error('Moved folder is missing from the library')
        folders.set(updated)
        expanded.set(new Set([...expanded(), ...pending.destination.map(folder => folder.id)]))
        path.set([...pending.destination, moved])
      } else {
        await moveEquipmentSequentially(pending.ids, listingId => host.call<string | null>('equipment.market.moveFavorite', { realm: library.realm, listingId, target }, { timeout: 0 }), (listingId, saved) => {
          items.set(items().map((item) => item.listingId === listingId ? { ...item, folderId: saved } : item))
          const current = move()
          if (current?.kind === 'favorite') {
            const remaining = current.ids.filter(id => id !== listingId)
            selectedIds.set(remaining)
            if (selectedId() === listingId) selectFavorite(remaining.at(-1) ?? null)
            if (remaining.length) {
              const next = items().find(item => item.listingId === remaining[0])
              if (next) move.set({ ...current, item: next, ids: remaining })
            }
          }
        })
        if (stayInSource) {
          selectedIds.set([])
          selectFavorite(null)
        } else {
          path.set(pending.destination)
          selectedIds.set(pending.ids.length === 1 ? pending.ids : [])
          selectFavorite(pending.ids.length === 1 ? pending.ids[0] : null)
        }
        if (props.workbench) favoriteMoved.set(true)
      }
      move.set(null)
    } catch { saveFailed.set(true) } finally {
      saving.set(false)
      props.onWriting?.(false)
    }
  }

  let folderList: ListRef | undefined
  const drag = createEquipmentDrag({
    enabled: id => !!props.workbench && !browsingLocked() && !move()
      && matchingFavorites().some(item => item.listingId === id) && (path().length > 0 || folderRows().length > 0),
    targetKeys: () => [
      ...(path().length ? ['root', 'parent'] : []),
      ...folderRows().map(({ folder }) => 'folder:' + folder.id),
    ],
    targetClip: key => key.startsWith('folder:') ? folderList ?? null : undefined,
    onDrop: (id, key) => {
      if (!props.workbench || browsingLocked() || move()) return
      const item = matchingFavorites().find(entry => entry.listingId === id)
      if (!item) return
      const targetId = key === 'root' ? null : key === 'parent' ? path().at(-2)?.id ?? null
        : key.startsWith('folder:') ? key.slice(7) : undefined
      if (targetId === undefined || targetId === item.folderId) return
      const destination = equipmentFolderPath(folders(), targetId)
      if (!destination) return
      const ids = equipmentDragSelection(id, selectedIds(), matchingFavorites().map(entry => entry.listingId))
      if (!ids.length) return
      selectedIds.set(ids)
      favoriteMoved.set(false)
      saveFailed.set(false)
      move.set({ kind: 'favorite', item, ids, destination })
      void moveHere(true)
    },
  })

  function startFavoriteDeletion(item: Favorite) {
    if (browsingLocked() || move()) return
    favoriteMoved.set(false)
    saveFailed.set(false)
    deleting.set({ kind: 'favorite', item })
  }

  function cancelDeletion() {
    deleting.set(null)
    saveFailed.set(false)
  }

  async function confirmDelete() {
    const target = deleting()
    if (!target || props.locked || saving()) return
    saving.set(true)
    props.onWriting?.(true)
    saveFailed.set(false)
    try {
      if (target.kind === 'favorite') {
        const listingId = target.item.listingId
        await host.call('equipment.market.deleteFavorite', { realm: library.realm, listingId }, { timeout: 0 })
        items.set(items().filter((item) => item.listingId !== listingId))
        clearHiddenSelection()
        props.onFavoriteDeleted?.(library.realm, listingId)
      } else {
        const id = target.folder.id
        const updated = await host.call('equipment.market.deleteFolder', { realm: library.realm, id }, { timeout: 0 }) as {
          folders: Folder[]; parentId: string | null
        }
        folders.set(updated.folders)
        items.set(items().map((item) => item.folderId === id ? { ...item, folderId: updated.parentId } : item))
        path.set(path().slice(0, -1))
      }
      deleting.set(null)
    } catch { saveFailed.set(true) } finally {
      saving.set(false)
      props.onWriting?.(false)
    }
  }

  async function startFolderOrder() {
    if (browsingLocked() || move() || children().length < 2) return
    saving.set(true)
    orderLoadFailed.set(false)
    try {
      const updated = await host.call('equipment.market.listFolders', { realm: library.realm }, { timeout: 0 }) as Folder[]
      folders.set(updated)
      ordering.set(children().length > 1)
    } catch { orderLoadFailed.set(true) } finally { saving.set(false) }
  }

  async function saveFolderOrder(beforeIds: string[], orderedIds: string[]): Promise<boolean> {
    if (!ordering() || props.locked || saving()) return false
    saving.set(true)
    props.onWriting?.(true)
    try {
      const updated = await host.call('equipment.market.reorderFolders', {
        realm: library.realm, target: { realm: library.realm, folderId: here() }, beforeIds, orderedIds,
      }, { timeout: 0 }) as Folder[]
      folders.set(updated)
      ordering.set(false)
      return true
    } catch { return false } finally {
      saving.set(false)
      props.onWriting?.(false)
    }
  }

  return <View style={props.workbench ? { gap: 6, flex: 1, minHeight: 0 } : { gap: 6 }}>
    <If when={props.initialListingId && !initialPath}>
      <Caption value={t('Could not locate this favorite in its source folder.', '无法在来源目录定位该收藏。', '無法在來源目錄定位該收藏。', '출처 폴더에서 이 즐겨찾기를 찾을 수 없습니다.')} />
    </If>
    <View style={row}>
      <If when={visiblePath().length > 0}>
        <Action label={t('Market favorites root', '集市收藏根目录', '市集收藏根目錄', '거래소 즐겨찾기 루트')}
          disabled={browsingLocked()} selected={drag.hover() === 'root'} buttonRef={ref => drag.register('root', ref)} onPress={() => browse([])} />
        <Action label={t('Up one folder', '返回上一级', '回到上一層', '상위 폴더')}
          disabled={browsingLocked()} selected={drag.hover() === 'parent'} buttonRef={ref => drag.register('parent', ref)}
          onPress={() => browse(visiblePath().slice(0, -1))} />
        <Caption value={visiblePath().map(({ name }) => name).join(' / ')} />
      </If>
      <If when={!draft() && !move() && !deleting() && !ordering()}>
        <Action label={t('New favorite folder', '新建收藏目录', '新增收藏目錄', '새 즐겨찾기 폴더')}
          disabled={browsingLocked() || path().length >= MAX_MARKET_FOLDER_DEPTH} onPress={() => { saveFailed.set(false); draft.set({ mode: 'create', id: crypto.randomUUID(), name: '' }) }} />
        <If when={props.workbench}>
          <EquipmentArchiveVisibility t={t} shown={showArchived()} locked={browsingLocked()} onToggle={toggleArchivedVisibility} />
        </If>
        <If when={!props.workbench}>
          <Action label={showArchived() ? t('Hide archived favorites', '隐藏归档收藏', '隱藏歸檔收藏', '보관된 즐겨찾기 숨기기')
            : t('Show archived favorites', '显示归档收藏', '顯示歸檔收藏', '보관된 즐겨찾기 표시')}
            disabled={browsingLocked()} selected={showArchived()} onPress={toggleArchivedVisibility} />
        </If>
        <If when={children().length > 1}>
          <Action label={t('Reorder folders…', '调整目录顺序…', '調整目錄順序…', '폴더 순서 바꾸기…')}
            disabled={browsingLocked()} onPress={() => void startFolderOrder()} />
          <If when={orderLoadFailed()}><Caption value={t('Could not load the folder order.', '无法读取目录顺序。', '無法讀取目錄順序。', '폴더 순서를 읽을 수 없습니다.')} /></If>
        </If>
        <If when={here() !== null}>
          <Action label={t('Rename favorite folder', '重命名收藏目录', '重新命名收藏目錄', '즐겨찾기 폴더 이름 바꾸기')}
            disabled={browsingLocked()} onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              saveFailed.set(false)
              draft.set({ mode: 'rename', id: folder.id, name: folder.name })
            }} />
          <Action label={t('Delete favorite folder', '删除收藏目录', '刪除收藏目錄', '즐겨찾기 폴더 삭제')}
            disabled={browsingLocked()} onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              saveFailed.set(false)
              deleting.set({ kind: 'folder', folder })
            }} />
          <Action label={t('Move favorite folder', '移动收藏目录', '移動收藏目錄', '즐겨찾기 폴더 이동')}
            disabled={browsingLocked()} onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              saveFailed.set(false)
              move.set({ kind: 'folder', folder, destination: path().slice(0, -1) })
            }} />
        </If>
      </If>
    </View>
    <If when={archiveFailed()}><Caption value={t('Could not change the favorite archive status.', '无法更改收藏归档状态。', '無法變更收藏歸檔狀態。', '즐겨찾기의 보관 상태를 변경할 수 없습니다.')} /></If>
    <If when={favoriteMoved()}><Caption value={t('Equipment moved.', '装备已移动。', '裝備已移動。', '장비를 이동했습니다.')} /></If>
    <If when={noteLoadFailed()}><Caption value={t('Could not read the favorite note.', '无法读取收藏备注。', '無法讀取收藏備註。', '즐겨찾기 메모를 읽을 수 없습니다.')} /></If>
    <If when={props.workbench && metadataDraft()?.kind === 'tags'}>
      <EquipmentTagEditor t={t} name={favoriteName(metadataDraft()!.item)} text={metadataDraft()?.text ?? ''}
        locked={props.locked || saving()} failed={saveFailed()} onChange={changeMetadata}
        onSave={() => void saveMetadata()} onCancel={cancelMetadata} />
    </If>
    <If when={props.workbench && metadataDraft()?.kind === 'note'}>
      <EquipmentNoteEditor t={t} name={favoriteName(metadataDraft()!.item)} text={metadataDraft()?.text ?? ''}
        locked={props.locked || saving()} failed={saveFailed()} onChange={changeMetadata}
        onSave={() => void saveMetadata()} onCancel={cancelMetadata} />
    </If>
    <If when={!props.workbench && metadataDraft()}>
      <Caption value={(editingNote() ? t('Editing note: ', '编辑备注：', '編輯備註：', '메모 편집: ')
        : t('Editing tags: ', '编辑标签：', '編輯標籤：', '태그 편집: ')) + favoriteName(metadataDraft()!.item)} />
      <Caption value={editingNote() ? t('Up to 4,000 characters. Save an empty note to remove it.', '最多 4,000 个字符。清空并保存可移除备注。', '最多 4,000 個字元。清空並儲存可移除備註。', '최대 4,000자입니다. 비워 두고 저장하면 메모가 삭제됩니다.')
        : t('One tag per line, up to 32 tags of 64 characters each.', '每行一个标签，最多 32 个，每个最多 64 个字符。', '每行一個標籤，最多 32 個，每個最多 64 個字元。', '한 줄에 태그 하나를 입력하세요. 최대 32개, 각 64자까지 가능합니다.')} />
      <Field label={editingNote() ? t('Favorite note', '收藏备注', '收藏備註', '즐겨찾기 메모')
        : t('Favorite tags, one per line', '收藏标签，每行一个', '收藏標籤，每行一個', '즐겨찾기 태그, 한 줄에 하나')}
        value={metadataDraft()?.text ?? ''} disabled={props.locked || saving()} multiline autoFocus onChange={changeMetadata} />
      <View style={row}>
        <Action label={editingNote() ? t('Save favorite note', '保存收藏备注', '儲存收藏備註', '즐겨찾기 메모 저장')
          : t('Save favorite tags', '保存收藏标签', '儲存收藏標籤', '즐겨찾기 태그 저장')}
          disabled={props.locked || saving()} onPress={() => void saveMetadata()} />
        <Action label={editingNote() ? t('Cancel note editing', '取消编辑备注', '取消編輯備註', '메모 편집 취소')
          : t('Cancel tag editing', '取消编辑标签', '取消編輯標籤', '태그 편집 취소')}
          disabled={saving()} onPress={cancelMetadata} />
      </View>
      <If when={saveFailed()}><Caption value={editingNote() ? t('Could not save the favorite note.', '无法保存收藏备注。', '無法儲存收藏備註。', '즐겨찾기 메모를 저장할 수 없습니다.')
        : t('Could not save favorite tags.', '无法保存收藏标签。', '無法儲存收藏標籤。', '즐겨찾기 태그를 저장할 수 없습니다.')} /></If>
    </If>
    <If when={draft() !== null}>
      <View style={row}>
        <Field label={t('Favorite folder name', '收藏目录名称', '收藏目錄名稱', '즐겨찾기 폴더 이름')}
          value={draft()?.name ?? ''} onChange={(name) => { const current = draft(); if (current) draft.set({ ...current, name }) }}
          onSubmit={() => void saveFolder()} disabled={props.locked || saving()} />
        <Action label={renaming() ? t('Save favorite folder name', '保存收藏目录名称', '儲存收藏目錄名稱', '즐겨찾기 폴더 이름 저장')
          : t('Create favorite folder', '创建收藏目录', '建立收藏目錄', '즐겨찾기 폴더 만들기')}
          disabled={!canSaveFolder()} onPress={() => void saveFolder()} />
        <Action label={renaming() ? t('Cancel folder rename', '取消重命名目录', '取消重新命名目錄', '폴더 이름 바꾸기 취소')
          : t('Cancel folder creation', '取消新建目录', '取消新增目錄', '폴더 만들기 취소')}
          disabled={saving()} onPress={() => { draft.set(null); saveFailed.set(false) }} />
      </View>
      <If when={saveFailed()}><Caption value={renaming()
        ? t('Could not rename the favorite folder.', '无法重命名收藏目录。', '無法重新命名收藏目錄。', '즐겨찾기 폴더 이름을 바꿀 수 없습니다.')
        : t('Could not create the favorite folder.', '无法创建收藏目录。', '無法建立收藏目錄。', '즐겨찾기 폴더를 만들 수 없습니다.')} /></If>
    </If>
    <If when={props.workbench && favoriteToDelete()}>
      <EquipmentDeleteConfirmation t={t} scope={library.realm} name={favoriteName(favoriteToDelete()!)}
        locked={props.locked || saving()} failed={saveFailed()} onConfirm={() => void confirmDelete()} onCancel={cancelDeletion} />
    </If>
    <If when={deleting() && (!props.workbench || deleting()?.kind === 'folder')}>
      <Caption value={(favoriteToDelete() ? t('Delete favorite: ', '删除收藏：', '刪除收藏：', '즐겨찾기 삭제: ')
        : t('Delete favorite folder: ', '删除收藏目录：', '刪除收藏目錄：', '즐겨찾기 폴더 삭제: ')) + deleteName()} />
      <Caption value={favoriteToDelete()
        ? t('This removes the saved entry from this realm. This cannot be undone.', '这将从本区移除所选收藏，无法撤销。', '這將從本區移除所選收藏，無法復原。', '현재 서버에서 즐겨찾기를 삭제합니다. 되돌릴 수 없습니다.')
        : t('Direct subfolders and favorites will move up one level.', '直属子目录和收藏将移到上一级。', '直屬子目錄和收藏將移到上一層。', '바로 아래 폴더와 즐겨찾기는 한 단계 위로 이동합니다.')} />
      <View style={row}>
        <Action label={favoriteToDelete() ? t('Confirm favorite deletion', '确认删除收藏', '確認刪除收藏', '즐겨찾기 삭제 확인')
          : t('Confirm favorite folder deletion', '确认删除收藏目录', '確認刪除收藏目錄', '즐겨찾기 폴더 삭제 확인')}
          disabled={props.locked || saving()} onPress={() => void confirmDelete()} />
        <Action label={favoriteToDelete() ? t('Cancel favorite deletion', '取消删除收藏', '取消刪除收藏', '즐겨찾기 삭제 취소')
          : t('Cancel favorite folder deletion', '取消删除收藏目录', '取消刪除收藏目錄', '즐겨찾기 폴더 삭제 취소')}
          disabled={saving()} onPress={cancelDeletion} />
      </View>
      <If when={saveFailed()}><Caption value={favoriteToDelete()
        ? t('Could not delete the favorite.', '无法删除收藏。', '無法刪除收藏。', '즐겨찾기를 삭제할 수 없습니다.')
        : t('Could not delete the favorite folder.', '无法删除收藏目录。', '無法刪除收藏目錄。', '즐겨찾기 폴더를 삭제할 수 없습니다.')} /></If>
    </If>
    <If when={props.workbench && movingFavorite()}>
      <Caption value={t('Choose a destination in this realm.', '选择本区服的目标目录。', '選擇本區服的目標目錄。', '현재 서버에서 대상 폴더를 선택하세요.')} />
      <If when={movingFavoriteCount() > 1}><Caption value={t('Equipment remaining to move: ', '待移动装备：', '待移動裝備：', '이동할 장비: ') + movingFavoriteCount()} /></If>
      <EquipmentMoveControls t={t} name={favoriteName(movingFavorite()!)} canMove={canMoveHere()}
        locked={props.locked || saving()} onConfirm={() => void moveHere()} onCancel={cancelMove} />
      <If when={saveFailed()}><Caption value={t('Move interrupted; completed items remain moved. Retry the remaining items.', '移动中断；已成功移动的装备不会回退，请重试剩余装备。', '移動中斷；已成功移動的裝備不會回退，請重試剩餘裝備。', '이동이 중단되었습니다. 이동된 장비는 유지되며 나머지를 다시 시도하세요.')} /></If>
    </If>
    <If when={move() && (!props.workbench || movingFolder())}>
      <View style={row}>
        <Caption value={t('Choose a destination in this realm.', '选择本区服的目标目录。', '選擇本區服的目標目錄。', '현재 서버에서 대상 폴더를 선택하세요.')} />
        <Action label={movingFolder() ? t('Move folder here', '将目录移到此处', '將目錄移到這裡', '폴더를 여기로 이동')
          : t('Move favorite here', '将收藏移到此处', '將收藏移到這裡', '즐겨찾기를 여기로 이동')}
          disabled={!canMoveHere()} onPress={() => void moveHere()} />
        <Action label={movingFolder() ? t('Cancel favorite folder move', '取消移动收藏目录', '取消移動收藏目錄', '즐겨찾기 폴더 이동 취소')
          : t('Cancel favorite move', '取消移动收藏', '取消移動收藏', '즐겨찾기 이동 취소')}
          disabled={saving()} onPress={cancelMove} />
      </View>
      <If when={saveFailed()}><Caption value={movingFolder()
        ? t('Could not move the favorite folder.', '无法移动收藏目录。', '無法移動收藏目錄。', '즐겨찾기 폴더를 이동할 수 없습니다.')
        : t('Could not move the favorite.', '无法移动收藏。', '無法移動收藏。', '즐겨찾기를 이동할 수 없습니다.')} /></If>
    </If>
    <If when={ordering()}>
      <FolderOrder t={t} folders={children()} locked={props.locked || saving()} onSave={saveFolderOrder} onCancel={() => ordering.set(false)} />
    </If>
    <If when={!ordering() && folderRows().length > 0}>
      <List each={folderRows()} ref={view => { folderList = view }} keyExtractor={(entry: FolderRow) => entry.folder.id} estimatedItemSize={42}
        onScroll={() => drag.measure()}
        style={{ height: Math.min(folderRows().length, 5) * 42 }}>
        {(entry: () => FolderRow) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: Math.min(entry().path.length - 1, 8) * 14 }}>
          <If when={entry().hasChildren} else={<View style={{ width: 34 }} />}>
            <Action label={expanded().has(entry().folder.id) ? '▾' : '▸'}
              accessibilityLabel={(expanded().has(entry().folder.id)
                ? t('Collapse folder: ', '折叠目录：', '摺疊目錄：', '폴더 접기: ')
                : t('Expand folder: ', '展开目录：', '展開目錄：', '폴더 펼치기: ')) + entry().folder.name}
              disabled={browsingLocked()} onPress={() => toggleFolder(entry().folder.id)} />
          </If>
          <View role="button" ref={ref => drag.registerDynamic(ref, () => 'folder:' + entry().folder.id)}
            accessibilityLabel={t('Open favorite folder: ', '打开收藏目录：', '開啟收藏目錄：', '즐겨찾기 폴더 열기: ') + entry().folder.name}
            accessibilityState={{ selected: visiblePath().at(-1)?.id === entry().folder.id, disabled: browsingLocked() }} focusable={!browsingLocked()}
            onPress={(event?: { clickCount: number }) => {
              if (browsingLocked()) return
              if (visiblePath().at(-1)?.id !== entry().folder.id) browse(entry().path)
              if (event?.clickCount === 2 && entry().hasChildren) toggleFolder(entry().folder.id)
            }}
            focusVisibleStyle={{ outlineWidth: 1, outlineColor: '#f1f1f1' }}
            style={{ flex: 1, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderRadius: 8, borderColor: '#333333', backgroundColor: visiblePath().at(-1)?.id === entry().folder.id || drag.hover() === 'folder:' + entry().folder.id ? '#292929' : '#161616' }}>
            <Text style={{ color: '#d2d2d2', fontSize: 13 }}>{entry().folder.name}</Text>
          </View>
        </View>}
      </List>
    </If>
    <If when={!ordering() && !move() && here() !== null && !children().length && !folderItems().length}>
      <Caption value={t('This favorite folder is empty.', '此收藏目录为空。', '此收藏目錄為空。', '이 즐겨찾기 폴더는 비어 있습니다.')} />
    </If>
    <If when={!ordering() && !move() && !metadataDraft()}>
      <If when={here() === null || folderItems().length > 0}><View style={row}>
        <Field label={t('Search favorites by name, base type, modifier, tag, or note', '按名称、底材、词缀、标签或备注搜索收藏', '依名稱、底材、詞綴、標籤或備註搜尋收藏', '이름, 베이스, 속성, 태그 또는 메모로 즐겨찾기 검색')}
          value={search()} onChange={changeSearch} disabled={browsingLocked()} />
        <Action label={t('Clear favorite search', '清除收藏搜索', '清除收藏搜尋', '즐겨찾기 검색 지우기')}
          disabled={browsingLocked() || !search()} onPress={() => changeSearch('')} />
      </View></If>
      <If when={!matchingFavorites().length}>
        <If when={folderItems().length > 0 && !visibleFolderItems().length}>
          <Caption value={t('No unarchived favorites in this folder.', '当前目录没有未归档收藏。', '目前目錄沒有未歸檔收藏。', '이 폴더에 보관되지 않은 즐겨찾기가 없습니다.')} />
        </If>
        <If when={query() && searchIndex() === undefined}><Caption value={t('Searching equipment…', '正在搜索装备…', '正在搜尋裝備…', '장비를 검색하는 중…')} /></If>
        <If when={query() && searchIndex() === null}>
          <Caption value={t('Could not search favorites.', '无法搜索收藏。', '無法搜尋收藏。', '즐겨찾기를 검색할 수 없습니다.')} />
          <Action label={t('Retry search', '重试搜索', '重試搜尋', '검색 다시 시도')} disabled={browsingLocked()} onPress={() => items.set([...items()])} />
        </If>
        <If when={query() && searchIndex() && visibleFolderItems().length > 0}>
          <Caption value={here() === null
            ? t('No matching market favorites in this realm.', '本区根目录没有匹配的集市收藏。', '本區根目錄沒有符合的市集收藏。', '이 서버의 루트에 일치하는 거래소 즐겨찾기가 없습니다.')
            : t('No matching favorites in this folder.', '当前目录没有匹配的收藏。', '目前目錄沒有符合的收藏。', '이 폴더에 일치하는 즐겨찾기가 없습니다.')} />
        </If>
        <If when={here() === null && !folderItems().length}>
          <Caption value={items().length
            ? t('No market favorites at the root.', '根目录没有集市收藏。', '根目錄沒有市集收藏。', '루트에 거래소 즐겨찾기가 없습니다.')
            : t('No saved market listings in this realm.', '本区没有已收藏的挂单。', '本區沒有已收藏的刊登項目。', '이 서버에 저장된 매물이 없습니다.')} />
        </If>
      </If>
      <If when={props.workbench && gridItems().length > 0}>
        <Caption value={t('Ctrl-click to select multiple; Shift-click selects a range.', '按住 Ctrl 点击多选，按住 Shift 点击选择连续范围。', '按住 Ctrl 點擊多選，按住 Shift 點擊選擇連續範圍。', 'Ctrl을 누르고 클릭해 여러 항목을, Shift를 누르고 클릭해 범위를 선택하세요.')} />
        <If when={children().length > 0 || path().length > 0}>
          <Caption value={t('Drag the card handle onto a folder, the root or the parent folder.', '拖动卡片右上角手柄到目录、根目录或上级目录。', '拖曳卡片右上角手柄到目錄、根目錄或上層目錄。', '카드 손잡이를 폴더, 루트 또는 상위 폴더로 끄세요.')} />
        </If>
        <If when={selectedIds().length > 1}><Caption value={t('Selected equipment: ', '已选择装备：', '已選擇裝備：', '선택한 장비: ') + selectedIds().length} /></If>
        <View style={{ height: selected() ? 190 : undefined, flex: selected() ? undefined : 1, minHeight: 100 }}>
          <EquipmentGrid t={t} label={t('Market favorites grid', '集市收藏网格', '市集收藏網格', '거래소 즐겨찾기 그리드')}
            items={gridItems()} cardRole="group" selectedId={selected()?.listingId} selectedIds={selectedIds()} revealId={props.initialListingId} locked={browsingLocked()}
            readHint={(id) => readMarketFavoriteHint(t, library.realm, id)} onPin={props.onPin} drag={drag}
            onSelect={(id, modifiers) => {
              if (browsingLocked()) return
              favoriteMoved.set(false)
              const next = selectEquipment(matchingFavorites().map(item => item.listingId), selectedIds(), selectedId(), id, modifiers)
              selectedIds.set(next)
              selectFavorite(next.includes(id) ? id : next.at(-1) ?? null)
            }} />
        </View>
        <If when={selected()}>
          <View style={row}>
            <If when={selected()?.canOpenSource && !!props.onOpenSource}>
              <EquipmentOpenSourceAction t={t} name={library.realm === 'cn'
                ? t('China marketplace', '国服集市', '國服市集', '중국 거래소')
                : t('Global marketplace', '国际服集市', '國際服市集', '글로벌 거래소')}
                locked={browsingLocked()} onOpen={() => {
                  const item = selected()
                  if (item?.canOpenSource && !browsingLocked()) props.onOpenSource?.({ realm: library.realm, listingId: item.listingId })
                }} />
            </If>
            <EquipmentMoveAction t={t} locked={browsingLocked()} onStart={() => {
              const item = selected()
              if (item) startFavoriteMove(item)
            }} />
            <EquipmentTagActions t={t} tags={selected()?.tags ?? []} locked={browsingLocked()} onEdit={() => {
              const item = selected()
              if (item) editTags(item)
            }} />
            <EquipmentNoteAction t={t} locked={browsingLocked()} onEdit={() => {
              const item = selected()
              if (item) void editNote(item)
            }} />
            <EquipmentOriginalTextAction t={t} locked={browsingLocked()} onOpen={() => {
              if (!browsingLocked()) originalItemId.set(selected()?.listingId ?? null)
            }} />
            <If when={!!props.onFindSimilar}>
              <EquipmentSimilarSearchAction t={t} locked={browsingLocked() || !selected()?.normalized} onOpen={() => void openEquipmentSearch('similar')} />
            </If>
            <If when={!!props.onPrice}>
              <Action label={t('Price check', '查价', '查價', '가격 확인')} disabled={browsingLocked() || !selected()?.normalized}
                onPress={() => void openEquipmentSearch('price')} />
            </If>
            <EquipmentArchiveAction t={t} archived={selected()?.archived ?? false} locked={browsingLocked()} onToggle={() => {
              const item = selected()
              if (item) void toggleFavoriteArchive(item)
            }} />
            <EquipmentDeleteAction t={t} locked={browsingLocked()} onStart={() => {
              const item = selected()
              if (item) startFavoriteDeletion(item)
            }} />
          </View>
          <If when={props.trial && selected()?.normalized && !selected()?.archived}>
            <BuildEquipmentTryOn t={t} raw={selected()?.listingId ?? ''} read={async id => (await readDetail(id)).raw}
              session={props.trial!.session} revision={props.trial!.revision} buildName={props.trial!.buildName}
              onApply={target => props.trial?.onApply(target) ?? false} locked={browsingLocked()} />
          </If>
          <If when={similarFailed()}><Caption value={t('Could not read equipment for market or price search.', '无法读取用于集市搜索或查价的装备。', '無法讀取用於市集搜尋或查價的裝備。', '거래소 검색 또는 가격 확인에 사용할 장비를 읽을 수 없습니다.')} /></If>
        </If>
        <If when={showingOriginal()}>
          <EquipmentOriginalText t={t} id={originalItemId() ?? ''} name={selected()?.name || selected()?.baseType || ''}
            read={async (id) => (await readDetail(id)).raw} onClose={() => originalItemId.set(null)} />
        </If>
      </If>
      <If when={!props.workbench && matchingFavorites().length > 0}>
        <List each={matchingFavorites()} keyExtractor={(item: Favorite) => item.listingId} estimatedItemSize={42} style={{ height: 128 }}>
          {(item: () => Favorite) => <View style={row}>
            <Caption value={favoriteName(item())} />
            <If when={item().archived}><Caption value={t('Archived favorite', '已归档收藏', '已歸檔收藏', '보관된 즐겨찾기')} /></If>
            <Caption value={favoriteStatus(item())} />
            <If when={!!item().price}><Caption value={favoritePrice(item()) ?? ''} /></If>
            <If when={item().normalized && !!props.onPriceCheck}>
              <Action label={t('Price check this item', '查价此装备', '查價此裝備', '이 장비 가격 확인')}
                disabled={props.priceUnavailable || browsingLocked()} onPress={() => props.onPriceCheck?.(item().listingId)} />
            </If>
            <Action label={t('Move favorite', '移动收藏', '移動收藏', '즐겨찾기 이동')}
              accessibilityLabel={t('Move favorite: ', '移动收藏：', '移動收藏：', '즐겨찾기 이동: ') + favoriteName(item())}
              disabled={browsingLocked() || !folders().length} onPress={() => startFavoriteMove(item())} />
            <Action label={archiveLabel(item())} accessibilityLabel={archiveLabel(item()) + ': ' + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => void toggleFavoriteArchive(item())} />
            <Action label={t('Tags…', '标签…', '標籤…', '태그…')} accessibilityLabel={editTagsLabel + ': ' + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => editTags(item())} />
            <Action label={t('Note…', '备注…', '備註…', '메모…')} accessibilityLabel={editNoteLabel + ': ' + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => void editNote(item())} />
            <Action label={t('Delete saved favorite', '删除已收藏', '刪除已收藏', '저장된 즐겨찾기 삭제')}
              accessibilityLabel={t('Delete saved favorite: ', '删除已收藏：', '刪除已收藏：', '저장된 즐겨찾기 삭제: ') + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => startFavoriteDeletion(item())} />
          </View>}
        </List>
      </If>
    </If>
  </View>
}
