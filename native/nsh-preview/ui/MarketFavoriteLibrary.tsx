import { BuildEquipmentTryOn, type TrialContext } from './BuildEquipmentTryOn'
import { cleanup, computed, effect, host, List, signal, Text, View, type ListRef } from 'nsh'
import { matchesEquipmentLibrarySearch, normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import { createEquipmentSearchIndex, marketSearchCollection, type EquipmentSearch } from './equipmentSearch'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { favoriteTiers } from './marketFilterScope'
import { marketModifier, marketPrice, marketText } from './marketTranslation'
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

export function favoritePrice(t: Translate, { price }: Pick<Favorite, 'price'>) {
  return price ? marketPrice(t, price) : undefined
}

export async function readMarketFavoriteHint(t: Translate, realm: MarketRealm, listingId: string): Promise<EquipmentHint> {
  const item = await readMarketFavoriteDetail(realm, listingId)
  const sources = [
    item.realm === 'cn' ? t('marketplace.sourceChinaMarketplace')
      : t('marketplace.sourceGlobalMarketplace'),
    t('common.leagueLabel') + item.league,
    t('marketplace.listingLabel') + listingId,
  ]
  const price = favoritePrice(t, item)
  if (price) sources.push(t('marketplace.savedPriceLabel') + price)
  const affixTiers = favoriteTiers(item).flatMap(({ text, tier, affixKind: kind }) => {
    const rank = tier?.rank
    if (!text || rank == null || !Number.isInteger(rank) || rank < 1 || rank > 99) return []
    const affix = kind === 'prefix' ? t('common.prefix')
      : kind === 'suffix' ? t('common.suffix') : ''
    return [marketModifier(t, text) + ' · ' + (affix ? affix + ' ' : '') + 'T' + rank]
  })
  const text = item.raw ?? [
    ...(item.itemLevel !== null ? [t('common.itemLevelLabel') + item.itemLevel] : []),
    ...(item.quality !== null ? [t('common.qualityLabel') + item.quality + '%'] : []),
    ...(item.implicitMods.length ? [t('common.implicitModifiers'), ...item.implicitMods.map(text => marketModifier(t, text))] : []),
    ...(item.explicitMods.length ? [t('common.explicitModifiers'), ...item.explicitMods.map(text => marketModifier(t, text))] : []),
  ].join('\n')
  return { rarity: item.rarity, text, sources, tags: item.tags, note: item.note, affixTiers,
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
  const searchIndex = createEquipmentSearchIndex(searchStarted, searchCollection, t)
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
  const favoriteName = (item: Favorite) => marketText(t, item.name || item.baseType)
  const favoriteStatus = (item: Favorite) => {
    const status = item.normalized ? t('marketplace.pobItem')
      : t('marketplace.awaitingPoBConversion')
    return item.foil ? `${t('market.uniquefoil')} · ${status}` : status
  }
  const gridItems = computed(() => matchingFavorites().map((item) => {
    const archived = item.archived ? t('common.archivedSuffix') : ''
    return {
      id: item.listingId, name: item.name || item.baseType, baseType: item.baseType, archived: item.archived,
      label: t('marketplace.favoriteCardLabel') + favoriteName(item) + archived + (item.foil ? ` · ${t('market.uniquefoil')}` : ''),
      status: favoriteStatus(item), price: favoritePrice(t, item),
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

  const archiveLabel = (item: Favorite) => item.archived
    ? t('marketplace.unarchiveFavorite')
    : t('marketplace.archiveFavorite')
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
      <Caption value={t('marketplace.couldNotLocateThisFavoriteInItsSourceFolder')} />
    </If>
    <View style={row}>
      <If when={visiblePath().length > 0}>
        <Action label={t('marketplace.marketFavoritesRoot')}
          disabled={browsingLocked()} selected={drag.hover() === 'root'} buttonRef={ref => drag.register('root', ref)} onPress={() => browse([])} />
        <Action label={t('marketplace.upOneFolder')}
          disabled={browsingLocked()} selected={drag.hover() === 'parent'} buttonRef={ref => drag.register('parent', ref)}
          onPress={() => browse(visiblePath().slice(0, -1))} />
        <Caption value={visiblePath().map(({ name }) => name).join(' / ')} />
      </If>
      <If when={!draft() && !move() && !deleting() && !ordering()}>
        <Action label={t('marketplace.newFavoriteFolder')}
          disabled={browsingLocked() || path().length >= MAX_MARKET_FOLDER_DEPTH} onPress={() => { saveFailed.set(false); draft.set({ mode: 'create', id: crypto.randomUUID(), name: '' }) }} />
        <If when={props.workbench}>
          <EquipmentArchiveVisibility t={t} shown={showArchived()} locked={browsingLocked()} onToggle={toggleArchivedVisibility} />
        </If>
        <If when={!props.workbench}>
          <Action label={showArchived() ? t('marketplace.hideArchivedFavorites')
            : t('marketplace.showArchivedFavorites')}
            disabled={browsingLocked()} selected={showArchived()} onPress={toggleArchivedVisibility} />
        </If>
        <If when={children().length > 1}>
          <Action label={t('common.reorderFoldersProgress')}
            disabled={browsingLocked()} onPress={() => void startFolderOrder()} />
          <If when={orderLoadFailed()}><Caption value={t('marketplace.couldNotLoadTheFolderOrder')} /></If>
        </If>
        <If when={here() !== null}>
          <Action label={t('marketplace.renameFavoriteFolder')}
            disabled={browsingLocked()} onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              saveFailed.set(false)
              draft.set({ mode: 'rename', id: folder.id, name: folder.name })
            }} />
          <Action label={t('marketplace.deleteFavoriteFolder')}
            disabled={browsingLocked()} onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              saveFailed.set(false)
              deleting.set({ kind: 'folder', folder })
            }} />
          <Action label={t('marketplace.moveFavoriteFolder')}
            disabled={browsingLocked()} onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              saveFailed.set(false)
              move.set({ kind: 'folder', folder, destination: path().slice(0, -1) })
            }} />
        </If>
      </If>
    </View>
    <If when={archiveFailed()}><Caption value={t('marketplace.couldNotChangeTheFavoriteArchiveStatus')} /></If>
    <If when={favoriteMoved()}><Caption value={t('common.equipmentMoved')} /></If>
    <If when={noteLoadFailed()}><Caption value={t('marketplace.couldNotReadTheFavoriteNote')} /></If>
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
      <Caption value={(editingNote() ? t('common.editingNoteLabel')
        : t('common.editingTagsLabel')) + favoriteName(metadataDraft()!.item)} />
      <Caption value={editingNote() ? t('common.upTo4000CharactersSaveAnEmptyNoteToRemoveIt')
        : t('common.oneTagPerLineUpTo32TagsOf64CharactersEach')} />
      <Field label={editingNote() ? t('marketplace.favoriteNote')
        : t('marketplace.favoriteTagsOnePerLine')}
        value={metadataDraft()?.text ?? ''} disabled={props.locked || saving()} multiline autoFocus onChange={changeMetadata} />
      <View style={row}>
        <Action label={editingNote() ? t('marketplace.saveFavoriteNote')
          : t('marketplace.saveFavoriteTags')}
          disabled={props.locked || saving()} onPress={() => void saveMetadata()} />
        <Action label={editingNote() ? t('common.cancelNoteEditing')
          : t('common.cancelTagEditing')}
          disabled={saving()} onPress={cancelMetadata} />
      </View>
      <If when={saveFailed()}><Caption value={editingNote() ? t('marketplace.couldNotSaveTheFavoriteNote')
        : t('marketplace.couldNotSaveFavoriteTags')} /></If>
    </If>
    <If when={draft() !== null}>
      <View style={row}>
        <Field label={t('marketplace.favoriteFolderName')}
          value={draft()?.name ?? ''} onChange={(name) => { const current = draft(); if (current) draft.set({ ...current, name }) }}
          onSubmit={() => void saveFolder()} disabled={props.locked || saving()} />
        <Action label={renaming() ? t('marketplace.saveFavoriteFolderName')
          : t('marketplace.createFavoriteFolder')}
          disabled={!canSaveFolder()} onPress={() => void saveFolder()} />
        <Action label={renaming() ? t('marketplace.cancelFolderRename')
          : t('common.cancelFolderCreation')}
          disabled={saving()} onPress={() => { draft.set(null); saveFailed.set(false) }} />
      </View>
      <If when={saveFailed()}><Caption value={renaming()
        ? t('marketplace.couldNotRenameTheFavoriteFolder')
        : t('marketplace.couldNotCreateTheFavoriteFolder')} /></If>
    </If>
    <If when={props.workbench && favoriteToDelete()}>
      <EquipmentDeleteConfirmation t={t} scope={library.realm} name={favoriteName(favoriteToDelete()!)}
        locked={props.locked || saving()} failed={saveFailed()} onConfirm={() => void confirmDelete()} onCancel={cancelDeletion} />
    </If>
    <If when={deleting() && (!props.workbench || deleting()?.kind === 'folder')}>
      <Caption value={(favoriteToDelete() ? t('marketplace.deleteFavoriteLabel')
        : t('marketplace.deleteFavoriteFolderLabel')) + deleteName()} />
      <Caption value={favoriteToDelete()
        ? t('marketplace.thisRemovesTheSavedEntryFromThisRealmThis')
        : t('marketplace.directSubfoldersAndFavoritesWillMoveUpOneLevel')} />
      <View style={row}>
        <Action label={favoriteToDelete() ? t('marketplace.confirmFavoriteDeletion')
          : t('marketplace.confirmFavoriteFolderDeletion')}
          disabled={props.locked || saving()} onPress={() => void confirmDelete()} />
        <Action label={favoriteToDelete() ? t('marketplace.cancelFavoriteDeletion')
          : t('marketplace.cancelFavoriteFolderDeletion')}
          disabled={saving()} onPress={cancelDeletion} />
      </View>
      <If when={saveFailed()}><Caption value={favoriteToDelete()
        ? t('marketplace.couldNotDeleteTheFavorite')
        : t('marketplace.couldNotDeleteTheFavoriteFolder')} /></If>
    </If>
    <If when={props.workbench && movingFavorite()}>
      <Caption value={t('marketplace.chooseADestinationInThisRealm')} />
      <If when={movingFavoriteCount() > 1}><Caption value={t('common.equipmentRemainingToMoveLabel') + movingFavoriteCount()} /></If>
      <EquipmentMoveControls t={t} name={favoriteName(movingFavorite()!)} canMove={canMoveHere()}
        locked={props.locked || saving()} onConfirm={() => void moveHere()} onCancel={cancelMove} />
      <If when={saveFailed()}><Caption value={t('common.moveInterruptedCompletedItemsRemainMoved')} /></If>
    </If>
    <If when={move() && (!props.workbench || movingFolder())}>
      <View style={row}>
        <Caption value={t('marketplace.chooseADestinationInThisRealm')} />
        <Action label={movingFolder() ? t('marketplace.moveFolderHere')
          : t('marketplace.moveFavoriteHere')}
          disabled={!canMoveHere()} onPress={() => void moveHere()} />
        <Action label={movingFolder() ? t('marketplace.cancelFavoriteFolderMove')
          : t('marketplace.cancelFavoriteMove')}
          disabled={saving()} onPress={cancelMove} />
      </View>
      <If when={saveFailed()}><Caption value={movingFolder()
        ? t('marketplace.couldNotMoveTheFavoriteFolder')
        : t('marketplace.couldNotMoveTheFavorite')} /></If>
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
                ? t('marketplace.collapseFolderLabel')
                : t('marketplace.expandFolderLabel')) + entry().folder.name}
              disabled={browsingLocked()} onPress={() => toggleFolder(entry().folder.id)} />
          </If>
          <View role="button" ref={ref => drag.registerDynamic(ref, () => 'folder:' + entry().folder.id)}
            accessibilityLabel={t('marketplace.openFavoriteFolderLabel') + entry().folder.name}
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
      <Caption value={t('marketplace.thisFavoriteFolderIsEmpty')} />
    </If>
    <If when={!ordering() && !move() && !metadataDraft()}>
      <If when={here() === null || folderItems().length > 0}><View style={row}>
        <Field label={t('marketplace.searchFavoritesByNameBaseTypeModifierTagOrNote')}
          value={search()} onChange={changeSearch} disabled={browsingLocked()} />
        <Action label={t('marketplace.clearFavoriteSearch')}
          disabled={browsingLocked() || !search()} onPress={() => changeSearch('')} />
      </View></If>
      <If when={!matchingFavorites().length}>
        <If when={folderItems().length > 0 && !visibleFolderItems().length}>
          <Caption value={t('marketplace.noUnarchivedFavoritesInThisFolder')} />
        </If>
        <If when={query() && searchIndex() === undefined}><Caption value={t('common.searchingEquipmentProgress')} /></If>
        <If when={query() && searchIndex() === null}>
          <Caption value={t('marketplace.couldNotSearchFavorites')} />
          <Action label={t('common.retrySearch')} disabled={browsingLocked()} onPress={() => items.set([...items()])} />
        </If>
        <If when={query() && searchIndex() && visibleFolderItems().length > 0}>
          <Caption value={here() === null
            ? t('marketplace.noMatchingMarketFavoritesInThisRealm')
            : t('marketplace.noMatchingFavoritesInThisFolder')} />
        </If>
        <If when={here() === null && !folderItems().length}>
          <Caption value={items().length
            ? t('marketplace.noMarketFavoritesAtTheRoot')
            : t('marketplace.noSavedMarketListingsInThisRealm')} />
        </If>
      </If>
      <If when={props.workbench && gridItems().length > 0}>
        <Caption value={t('common.ctrlClickToSelectMultipleShiftClickSelectsARange')} />
        <If when={children().length > 0 || path().length > 0}>
          <Caption value={t('common.dragTheCardHandleOntoAFolderTheRootOrThe')} />
        </If>
        <If when={selectedIds().length > 1}><Caption value={t('common.selectedEquipmentLabel') + selectedIds().length} /></If>
        <View style={{ height: selected() ? 190 : undefined, flex: selected() ? undefined : 1, minHeight: 100 }}>
          <EquipmentGrid t={t} label={t('marketplace.marketFavoritesGrid')}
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
                ? t('marketplace.chinaMarketplace')
                : t('marketplace.globalMarketplace')}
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
              <Action label={t('common.priceCheck')} disabled={browsingLocked() || !selected()?.normalized}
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
          <If when={similarFailed()}><Caption value={t('marketplace.couldNotReadEquipmentForMarketOrPriceSearch')} /></If>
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
            <If when={item().archived}><Caption value={t('marketplace.archivedFavorite')} /></If>
            <Caption value={favoriteStatus(item())} />
            <If when={!!item().price}><Caption value={favoritePrice(t, item()) ?? ''} /></If>
            <If when={item().normalized && !!props.onPriceCheck}>
              <Action label={t('marketplace.priceCheckThisItem')}
                disabled={props.priceUnavailable || browsingLocked()} onPress={() => props.onPriceCheck?.(item().listingId)} />
            </If>
            <Action label={t('marketplace.moveFavorite')}
              accessibilityLabel={t('marketplace.moveFavoriteLabel') + favoriteName(item())}
              disabled={browsingLocked() || !folders().length} onPress={() => startFavoriteMove(item())} />
            <Action label={archiveLabel(item())} accessibilityLabel={archiveLabel(item()) + ': ' + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => void toggleFavoriteArchive(item())} />
            <Action label={t('marketplace.tagsProgress')} accessibilityLabel={t('marketplace.editFavoriteTags') + ': ' + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => editTags(item())} />
            <Action label={t('marketplace.noteProgress')} accessibilityLabel={t('marketplace.editFavoriteNote') + ': ' + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => void editNote(item())} />
            <Action label={t('marketplace.deleteSavedFavorite')}
              accessibilityLabel={t('marketplace.deleteSavedFavoriteLabel') + favoriteName(item())}
              disabled={browsingLocked()} onPress={() => startFavoriteDeletion(item())} />
          </View>}
        </List>
      </If>
    </If>
  </View>
}
