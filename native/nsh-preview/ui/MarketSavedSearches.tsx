import { cleanup, computed, host, List, signal, Text, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { FolderOrder } from './FolderOrder'

interface SearchFolder { id: string; name: string; parentId?: string }
interface FolderPath { id: string; path: string; ancestors: string[] }
export interface SavedSearchSummary {
  id: string; searchCode: string; league: string; label: string; folderId: string | null; hasConditions: boolean; sortOrder: number | null;
  name: string | null; note: string | null; revision: string;
}
export interface SavedSearchLibrary { realm: MarketRealm; searches: SavedSearchSummary[]; folders: SearchFolder[] }
type MoveDraft = { kind: 'search'; search: SavedSearchSummary } | { kind: 'folder'; folder: SearchFolder }
type OrderDraft = { kind: 'folders' | 'searches'; folderId: string | null; items: Array<{ id: string; name: string }> }
type SearchEdit = { search: SavedSearchSummary; realm: MarketRealm; confirmation: 'delete' | 'replace' | null }

const searchKey = (search: SavedSearchSummary) => JSON.stringify([search.league, search.id])

export function savedSearchLabel(search: SavedSearchSummary, t: Translate) {
  const codeOnly = t('marketplace.codeOnly')
  const label = search.hasConditions ? search.name || search.label || t('common.search')
    : search.name ? `${search.name} · ${codeOnly}` : codeOnly
  return `${label} · ${search.league} · ${search.searchCode.slice(0, 12)}`
}

function folderPaths(folders: SearchFolder[], parentId?: string, parentPath = '', ancestors: string[] = []): FolderPath[] {
  return folders.filter(folder => folder.parentId === parentId).flatMap(folder => {
    const path = parentPath ? `${parentPath} / ${folder.name}` : folder.name
    return [{ id: folder.id, path, ancestors }, ...folderPaths(folders, folder.id, path, [...ancestors, folder.id])]
  })
}

export function MarketSavedSearches(props: {
  t: Translate; library: SavedSearchLibrary; locked: boolean; restoreUnavailable: boolean;
  onUpdated: (library: SavedSearchLibrary) => void; onRestore: (realm: MarketRealm, search: SavedSearchSummary) => void;
  onRefreshCode: (realm: MarketRealm, search: SavedSearchSummary) => void;
  onReplace: (realm: MarketRealm, search: SavedSearchSummary) => void;
}) {
  const { t } = props
  const folder = signal<string | null | undefined>(undefined)
  const name = signal('')
  const renaming = signal<SearchFolder | null>(null)
  const deleting = signal<SearchFolder | null>(null)
  const newName = signal('')
  const moving = signal<MoveDraft | null>(null)
  const ordering = signal<OrderDraft | null>(null)
  const searchEdit = signal<SearchEdit | null>(null)
  const searchName = signal('')
  const searchNote = signal('')
  const movingFolder = () => moving()?.kind === 'folder'
  const saving = signal(false)
  const error = signal('')
  const locked = () => props.locked || saving()
  const editingFolder = () => !!renaming() || !!deleting() || !!ordering()
  const originalName = (search: SavedSearchSummary) => search.name || search.label
    || `${t('common.search')} ${search.searchCode.slice(0, 12)}`
  const canSaveSearch = () => {
    const target = searchEdit()
    const title = searchName().trim(), note = searchNote().trim()
    return !!target && !target.confirmation && !locked() && !!title && title.length <= 160 && note.length <= 4_000
      && (title !== originalName(target.search) || note !== (target.search.note ?? ''))
  }
  const selectedFolder = computed(() => props.library.folders.find(item => item.id === folder()))
  const children = computed(() => props.library.folders.filter(item => item.parentId === selectedFolder()?.id))
  const paths = computed(() => folderPaths(props.library.folders))
  const deletingHasChildren = () => props.library.folders.some(item => item.parentId === deleting()?.id)
  const canRename = () => !!renaming() && !locked() && !!newName().trim() && newName().trim() !== renaming()?.name
  const visible = computed(() => {
    const current = folder()
    if (current === undefined) return props.library.searches
    return props.library.searches.filter(search => search.folderId === current)
      .sort((left, right) => (left.sortOrder ?? 255) - (right.sortOrder ?? 255))
  })
  let mounted = true
  cleanup(() => { mounted = false })

  async function update(command: string, data: object) {
    if (locked()) return false
    const realm = props.library.realm
    saving.set(true)
    error.set('')
    try {
      const next = await host.call<SavedSearchLibrary>(command, { ...data, realm })
      if (!mounted || props.library.realm !== realm || next.realm !== realm) return false
      props.onUpdated(next)
      if (command === 'market.searches.createFolder') name.set('')
      if (command === 'market.searches.renameFolder') renaming.set(null)
      if (command === 'market.searches.reorderFolders' || command === 'market.searches.reorderCards') ordering.set(null)
      if (command === 'market.searches.deleteFolder') {
        folder.set(null)
        deleting.set(null)
      }
      moving.set(null)
      return true
    } catch (cause) {
      if (mounted) error.set(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      if (mounted) saving.set(false)
    }
  }

  function create() {
    if (name().trim()) void update('market.searches.createFolder', { name: name(), parentId: selectedFolder()?.id ?? null })
  }

  function canMoveTo(destination: FolderPath | null) {
    const pending = moving()
    const id = destination?.id ?? null
    if (pending?.kind === 'search') return id !== pending.search.folderId
    if (pending?.kind === 'folder') {
      return id !== (pending.folder.parentId ?? null) && id !== pending.folder.id && !destination?.ancestors.includes(pending.folder.id)
    }
    return false
  }

  function move(destination: FolderPath | null) {
    const pending = moving()
    if (!pending || !canMoveTo(destination)) return
    const id = destination?.id ?? null
    if (pending.kind === 'folder') void update('market.searches.moveFolder', { folderId: pending.folder.id, parentId: id })
    else void update('market.searches.move', { id: pending.search.id, league: pending.search.league, folderId: id })
  }

  function movingLabel() {
    const pending = moving()
    if (!pending) return ''
    return pending.kind === 'folder'
      ? paths().find(item => item.id === pending.folder.id)?.path ?? pending.folder.name
      : savedSearchLabel(pending.search, t)
  }

  function startFolderMove() {
    const selected = selectedFolder()
    if (!selected || locked()) return
    moving.set({ kind: 'folder', folder: selected })
    error.set('')
  }

  function startRename() {
    const selected = selectedFolder()
    if (!selected || locked()) return
    newName.set(selected.name)
    renaming.set(selected)
    error.set('')
  }

  function rename() {
    const selected = renaming()
    if (selected && canRename()) void update('market.searches.renameFolder', { folderId: selected.id, name: newName() })
  }

  function startDelete() {
    const selected = selectedFolder()
    if (!selected || locked()) return
    deleting.set(selected)
    error.set('')
  }

  function deleteFolder() {
    const selected = deleting()
    if (selected) void update('market.searches.deleteFolder', { folderId: selected.id })
  }

  function startFolderOrder() {
    if (locked() || children().length < 2) return
    error.set('')
    ordering.set({ kind: 'folders', folderId: selectedFolder()?.id ?? null, items: children() })
  }

  function startCardOrder() {
    const folderId = folder()
    if (locked() || folderId === undefined || visible().length < 2) return
    error.set('')
    ordering.set({ kind: 'searches', folderId, items: visible().map(search => ({ id: searchKey(search), name: savedSearchLabel(search, t) })) })
  }

  function saveOrder(beforeIds: string[], orderedIds: string[]) {
    const draft = ordering()
    if (!draft) return Promise.resolve(false)
    if (draft.kind === 'folders') return update('market.searches.reorderFolders', { parentId: draft.folderId, beforeIds, orderedIds })
    return update('market.searches.reorderCards', { folderId: draft.folderId,
      beforeIds: beforeIds.map(key => JSON.parse(key)), orderedIds: orderedIds.map(key => JSON.parse(key)) })
  }

  function openSearchEditor(search: SavedSearchSummary) {
    if (locked() || editingFolder()) return
    searchName.set(originalName(search))
    searchNote.set(search.note ?? '')
    error.set('')
    searchEdit.set({ search, realm: props.library.realm, confirmation: null })
  }

  function confirmSearchChange(confirmation: SearchEdit['confirmation']) {
    const draft = searchEdit()
    if (!draft || locked()) return
    error.set('')
    searchEdit.set({ ...draft, confirmation })
  }

  function closeSearchEditor() {
    searchEdit.set(null)
    error.set('')
  }

  async function commitSearchChange() {
    const draft = searchEdit()
    if (!draft || locked() || draft.realm !== props.library.realm) return
    if (draft.confirmation === 'replace') {
      if (props.restoreUnavailable) return
      props.onReplace(draft.realm, draft.search)
      closeSearchEditor()
      return
    }
    const { league, id, revision } = draft.search
    const target = { league, id, revision }
    const done = draft.confirmation === 'delete' ? await update('market.searches.delete', target)
      : canSaveSearch() && await update('market.searches.edit', { ...target, name: searchName(), note: searchNote() })
    if (done) closeSearchEditor()
  }

  return <View style={{ gap: 10 }}>
    <View style={{ gap: 3 }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('marketplace.savedSearches')}</Text>
      <Caption color="#a79a80" value={t('marketplace.searchesInThisView', { count: visible().length })} />
    </View>
    <If when={!moving() && !editingFolder() && !searchEdit()}>
      <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#181914' }}>
        <View style={row}>
          <Field label={t('marketplace.searchFolderName')} value={name()} onChange={name.set} onSubmit={create} disabled={locked()} />
          <Action label={selectedFolder()
            ? t('marketplace.createChildSearchFolder')
            : t('marketplace.createSearchFolder')}
            disabled={locked() || !name().trim()} onPress={create} />
        </View>
        <View style={row}>
          <Action label={t('marketplace.allSearches')}
            disabled={locked()} selected={folder() === undefined} onPress={() => folder.set(undefined)} />
          <Action label={t('marketplace.unfiledSearches')}
            disabled={locked()} selected={folder() === null} onPress={() => folder.set(null)} />
        </View>
        <View style={row}>
          <If when={folder() !== undefined && visible().length > 1}>
            <Action label={t('marketplace.reorderSavedSearchesProgress')}
              disabled={locked()} onPress={startCardOrder} />
          </If>
          <If when={children().length > 1}>
            <Action label={t('marketplace.reorderSearchFoldersProgress')}
              disabled={locked()} onPress={startFolderOrder} />
          </If>
          <If when={selectedFolder()}>
            <Action label={t('marketplace.renameSearchFolder')}
              disabled={locked()} onPress={startRename} />
            <Action label={t('marketplace.moveSearchFolderProgress')}
              disabled={locked()} onPress={startFolderMove} />
            <Action label={t('marketplace.deleteSearchFolderProgress')}
              disabled={locked()} onPress={startDelete} />
          </If>
        </View>
      </View>
    </If>
    <If when={ordering()}>
      <FolderOrder t={t} folders={ordering()!.items} kind={ordering()!.kind} locked={locked()} onSave={saveOrder}
        onCancel={() => { ordering.set(null); error.set('') }} />
    </If>
    <If when={renaming()}>
      <View style={row}>
        <Field label={t('marketplace.newSearchFolderName')} value={newName()} onChange={newName.set} onSubmit={rename} disabled={locked()} />
        <Action label={t('marketplace.saveSearchFolderName')}
          disabled={!canRename()} onPress={rename} />
        <Action label={t('marketplace.cancelSearchFolderRename')}
          disabled={locked()} onPress={() => { renaming.set(null); error.set('') }} />
      </View>
    </If>
    <If when={deleting()}>
      <Caption value={t('marketplace.deleteThisFolderAndMoveItsSearchesToUnfiled')} />
      <If when={deletingHasChildren()}>
        <Caption value={t('marketplace.childFoldersMoveUpOneLevel')} />
      </If>
      <View style={row}>
        <Caption value={deleting()?.name ?? ''} />
        <Action label={t('marketplace.confirmSearchFolderDeletion')}
          disabled={locked()} onPress={deleteFolder} />
        <Action label={t('marketplace.cancelSearchFolderDeletion')}
          disabled={locked()} onPress={() => { deleting.set(null); error.set('') }} />
      </View>
    </If>
    <If when={moving()}>
      <If when={movingFolder()}>
        <Caption value={t('marketplace.aFolderCannotBeMovedIntoItselfOrADescendant')} />
      </If>
      <View style={row}>
        <Caption value={movingLabel()} />
        <Action label={movingFolder() ? t('marketplace.moveFolderToRoot')
          : t('marketplace.moveToUnfiled')}
          disabled={locked() || !canMoveTo(null)} onPress={() => move(null)} />
        <Action label={movingFolder() ? t('marketplace.cancelFolderMove')
          : t('marketplace.cancelSearchMove')}
          disabled={locked()} onPress={() => { moving.set(null); error.set('') }} />
      </View>
    </If>
    <If when={!ordering() && !searchEdit() && props.library.folders.length}>
      <List each={paths()} keyExtractor={(item: FolderPath) => item.id} estimatedItemSize={38} style={{ height: Math.min(paths().length, 3) * 38 }}>
        {(item: () => FolderPath) => <Action label={movingFolder()
          ? t('marketplace.moveFolderTo', { path: item().path })
          : moving() ? t('marketplace.moveTo', { path: item().path })
          : t('marketplace.searchFolder', { path: item().path })}
          disabled={locked() || editingFolder() || (!!moving() && !canMoveTo(item()))} selected={folder() === item().id && !moving()}
          onPress={() => { if (moving()) move(item()); else folder.set(item().id) }} />}
      </List>
    </If>
    <If when={searchEdit()}>
      <Caption value={savedSearchLabel(searchEdit()!.search, t)} />
      <If when={!searchEdit()?.confirmation}>
        <Field label={t('marketplace.savedSearchName')}
          value={searchName()} disabled={locked()} onChange={searchName.set} onSubmit={() => void commitSearchChange()} autoFocus />
        <Field label={t('marketplace.savedSearchNote')}
          value={searchNote()} disabled={locked()} onChange={searchNote.set} multiline minHeight={64} />
        <Caption value={t('marketplace.nameUpTo160CharactersNoteUpTo4000Characters')} />
        <View style={row}>
          <Action label={t('marketplace.saveSearchDetails')}
            disabled={!canSaveSearch()} onPress={() => void commitSearchChange()} />
          <Action label={t('marketplace.updateFromCurrentSearchProgress')}
            disabled={locked() || props.restoreUnavailable} onPress={() => confirmSearchChange('replace')} />
          <Action label={t('marketplace.deleteSavedSearchProgress')}
            disabled={locked()} onPress={() => confirmSearchChange('delete')} />
          <Action label={t('marketplace.cancelSearchEditing')}
            disabled={locked()} onPress={closeSearchEditor} />
        </View>
      </If>
      <If when={searchEdit()?.confirmation}>
        <Caption value={searchEdit()?.confirmation === 'delete'
          ? t('marketplace.deleteThisSavedSearchExistingLiveTargetsAnd')
          : t('marketplace.useTheCurrentResultFromThisRealmIfOnlyIts')} />
        <View style={row}>
          <Action label={searchEdit()?.confirmation === 'delete'
            ? t('marketplace.confirmSavedSearchDeletion')
            : t('marketplace.confirmSearchReplacement')}
            disabled={locked() || (searchEdit()?.confirmation === 'replace' && props.restoreUnavailable)} onPress={() => void commitSearchChange()} />
          <Action label={t('marketplace.cancelSearchChange')}
            disabled={locked()} onPress={() => confirmSearchChange(null)} />
        </View>
      </If>
    </If>
    <If when={error()}><Caption value={error()} /></If>
    <If when={!moving() && !ordering() && !searchEdit() && !visible().length}>
      <Caption value={t('marketplace.noSavedSearchesInThisView')} />
    </If>
    <If when={!moving() && !ordering() && !searchEdit() && visible().length}>
      <List each={visible()} keyExtractor={searchKey} estimatedItemSize={132} style={{ height: 260 }}>
        {(item: () => SavedSearchSummary) => <View style={{ gap: 7, padding: 9, marginBottom: 6, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#191a15' }}>
          <Action label={savedSearchLabel(item(), t)} disabled={locked() || editingFolder() || props.restoreUnavailable} onPress={() => props.onRestore(props.library.realm, item())} />
          <If when={item().note}>
            <Caption color="#a79a80" value={item().note!.split('\n')[0].slice(0, 90)} />
          </If>
          <View style={row}>
            <Action label={t('marketplace.moveSearchProgress')}
              accessibilityLabel={t('marketplace.moveSearch', { label: savedSearchLabel(item(), t) })}
              disabled={locked() || editingFolder() || !props.library.folders.length} onPress={() => { moving.set({ kind: 'search', search: item() }); error.set('') }} />
            <Action label={t('marketplace.refreshSearchCode')}
              accessibilityLabel={t('marketplace.refreshSearchCodeFor', { label: savedSearchLabel(item(), t) })}
              disabled={locked() || editingFolder() || props.restoreUnavailable || !item().hasConditions} onPress={() => props.onRefreshCode(props.library.realm, item())} />
            <Action label={t('marketplace.manageSearchProgress')}
              accessibilityLabel={t('marketplace.manageSearchLabel') + savedSearchLabel(item(), t)}
              disabled={locked() || editingFolder()} onPress={() => openSearchEditor(item())} />
          </View>
        </View>}
      </List>
    </If>
  </View>
}
