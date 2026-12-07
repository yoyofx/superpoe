import { cleanup, computed, host, List, signal, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { FolderOrder } from './FolderOrder'

interface SearchFolder { id: string; name: string; parentId?: string }
interface FolderPath { id: string; path: string; ancestors: string[] }
export interface SavedSearchSummary { id: string; searchCode: string; league: string; label: string; folderId: string | null; hasConditions: boolean; sortOrder: number | null }
export interface SavedSearchLibrary { realm: MarketRealm; searches: SavedSearchSummary[]; folders: SearchFolder[] }
type MoveDraft = { kind: 'search'; search: SavedSearchSummary } | { kind: 'folder'; folder: SearchFolder }
type OrderDraft = { kind: 'folders' | 'searches'; folderId: string | null; items: Array<{ id: string; name: string }> }

const searchKey = (search: SavedSearchSummary) => JSON.stringify([search.league, search.id])

export function savedSearchLabel(search: SavedSearchSummary, t: Translate) {
  const label = search.hasConditions ? search.label || t('Search', '搜索', '搜尋', '검색') : t('Code only', '仅搜索码', '僅搜尋碼', '코드만 저장됨')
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
}) {
  const { t } = props
  const folder = signal<string | null | undefined>(undefined)
  const name = signal('')
  const renaming = signal<SearchFolder | null>(null)
  const deleting = signal<SearchFolder | null>(null)
  const newName = signal('')
  const moving = signal<MoveDraft | null>(null)
  const ordering = signal<OrderDraft | null>(null)
  const movingFolder = () => moving()?.kind === 'folder'
  const saving = signal(false)
  const error = signal('')
  const locked = () => props.locked || saving()
  const editingFolder = () => !!renaming() || !!deleting() || !!ordering()
  const nameLabel = t('Search folder name', '搜索目录名称', '搜尋資料夾名稱', '검색 폴더 이름')
  const newNameLabel = t('New search folder name', '新搜索目录名称', '新搜尋資料夾名稱', '새 검색 폴더 이름')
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

  return <View style={{ gap: 6 }}>
    <If when={!moving() && !editingFolder()}>
      <View style={row}>
        <Field label={nameLabel} value={name()} onChange={name.set} onSubmit={create} disabled={locked()} />
        <Action label={selectedFolder()
          ? t('Create child search folder', '新建搜索子目录', '新增搜尋子資料夾', '검색 하위 폴더 만들기')
          : t('Create search folder', '新建搜索目录', '新增搜尋資料夾', '검색 폴더 만들기')}
          disabled={locked() || !name().trim()} onPress={create} />
        <Action label={t('All searches', '所有搜索', '所有搜尋', '모든 검색')}
          disabled={locked()} selected={folder() === undefined} onPress={() => folder.set(undefined)} />
        <Action label={t('Unfiled searches', '未分组搜索', '未分類搜尋', '분류되지 않은 검색')}
          disabled={locked()} selected={folder() === null} onPress={() => folder.set(null)} />
        <If when={folder() !== undefined && visible().length > 1}>
          <Action label={t('Reorder saved searches…', '调整搜索卡片顺序…', '調整搜尋卡片順序…', '저장한 검색 순서 바꾸기…')}
            disabled={locked()} onPress={startCardOrder} />
        </If>
        <If when={children().length > 1}>
          <Action label={t('Reorder search folders…', '调整搜索目录顺序…', '調整搜尋資料夾順序…', '검색 폴더 순서 바꾸기…')}
            disabled={locked()} onPress={startFolderOrder} />
        </If>
        <If when={selectedFolder()}>
          <Action label={t('Rename search folder', '重命名搜索目录', '重新命名搜尋資料夾', '검색 폴더 이름 바꾸기')}
            disabled={locked()} onPress={startRename} />
          <Action label={t('Move search folder…', '移动搜索目录…', '移動搜尋資料夾…', '검색 폴더 이동…')}
            disabled={locked()} onPress={startFolderMove} />
          <Action label={t('Delete search folder…', '删除搜索目录…', '刪除搜尋資料夾…', '검색 폴더 삭제…')}
            disabled={locked()} onPress={startDelete} />
        </If>
      </View>
    </If>
    <If when={ordering()}>
      <FolderOrder t={t} folders={ordering()!.items} kind={ordering()!.kind} locked={locked()} onSave={saveOrder}
        onCancel={() => { ordering.set(null); error.set('') }} />
    </If>
    <If when={renaming()}>
      <View style={row}>
        <Field label={newNameLabel} value={newName()} onChange={newName.set} onSubmit={rename} disabled={locked()} />
        <Action label={t('Save search folder name', '保存搜索目录名称', '儲存搜尋資料夾名稱', '검색 폴더 이름 저장')}
          disabled={!canRename()} onPress={rename} />
        <Action label={t('Cancel search folder rename', '取消重命名搜索目录', '取消重新命名搜尋資料夾', '검색 폴더 이름 변경 취소')}
          disabled={locked()} onPress={() => { renaming.set(null); error.set('') }} />
      </View>
    </If>
    <If when={deleting()}>
      <Caption value={t('Delete this folder and move its searches to Unfiled searches?', '删除此目录并将其中的搜索移回未分组？', '刪除此資料夾並將其中的搜尋移回未分類？', '이 폴더를 삭제하고 검색을 미분류로 이동할까요?')} />
      <If when={deletingHasChildren()}>
        <Caption value={t('Child folders move up one level.', '子目录将移到上一级。', '子資料夾將移到上一層。', '하위 폴더는 한 단계 위로 이동합니다.')} />
      </If>
      <View style={row}>
        <Caption value={deleting()?.name ?? ''} />
        <Action label={t('Confirm search folder deletion', '确认删除搜索目录', '確認刪除搜尋資料夾', '검색 폴더 삭제 확인')}
          disabled={locked()} onPress={deleteFolder} />
        <Action label={t('Cancel search folder deletion', '取消删除搜索目录', '取消刪除搜尋資料夾', '검색 폴더 삭제 취소')}
          disabled={locked()} onPress={() => { deleting.set(null); error.set('') }} />
      </View>
    </If>
    <If when={moving()}>
      <If when={movingFolder()}>
        <Caption value={t('A folder cannot be moved into itself or a descendant.', '目录不能移入自身或其后代。', '資料夾無法移入自身或其下層資料夾。', '폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.')} />
      </If>
      <View style={row}>
        <Caption value={movingLabel()} />
        <Action label={movingFolder() ? t('Move folder to root', '将目录移至根级', '將資料夾移至根層', '폴더를 최상위로 이동')
          : t('Move to unfiled', '移至未分组', '移至未分類', '미분류로 이동')}
          disabled={locked() || !canMoveTo(null)} onPress={() => move(null)} />
        <Action label={movingFolder() ? t('Cancel folder move', '取消移动目录', '取消移動資料夾', '폴더 이동 취소')
          : t('Cancel search move', '取消移动搜索', '取消移動搜尋', '검색 이동 취소')}
          disabled={locked()} onPress={() => { moving.set(null); error.set('') }} />
      </View>
    </If>
    <If when={!ordering() && props.library.folders.length}>
      <List each={paths()} keyExtractor={(item: FolderPath) => item.id} estimatedItemSize={38} style={{ height: Math.min(paths().length, 3) * 38 }}>
        {(item: () => FolderPath) => <Action label={movingFolder()
          ? t(`Move folder to ${item().path}`, `将目录移至 ${item().path}`, `將資料夾移至 ${item().path}`, `폴더를 ${item().path}(으)로 이동`)
          : moving() ? t(`Move to ${item().path}`, `移至 ${item().path}`, `移至 ${item().path}`, `${item().path}(으)로 이동`)
          : t(`Search folder: ${item().path}`, `搜索目录：${item().path}`, `搜尋資料夾：${item().path}`, `검색 폴더: ${item().path}`)}
          disabled={locked() || editingFolder() || (!!moving() && !canMoveTo(item()))} selected={folder() === item().id && !moving()}
          onPress={() => { if (moving()) move(item()); else folder.set(item().id) }} />}
      </List>
    </If>
    <If when={error()}><Caption value={error()} /></If>
    <If when={!moving() && !ordering() && !visible().length}>
      <Caption value={t('No saved searches in this view.', '此视图没有已保存搜索。', '此檢視沒有已儲存搜尋。', '이 보기에 저장된 검색이 없습니다.')} />
    </If>
    <If when={!moving() && !ordering() && visible().length}>
      <List each={visible()} keyExtractor={searchKey} estimatedItemSize={42} style={{ height: 128 }}>
        {(item: () => SavedSearchSummary) => <View style={row}>
          <Action label={savedSearchLabel(item(), t)} disabled={locked() || editingFolder() || props.restoreUnavailable} onPress={() => props.onRestore(props.library.realm, item())} />
          <Action label={t('Move search…', '移动搜索…', '移動搜尋…', '검색 이동…')}
            accessibilityLabel={t(`Move search: ${savedSearchLabel(item(), t)}`, `移动搜索：${savedSearchLabel(item(), t)}`, `移動搜尋：${savedSearchLabel(item(), t)}`, `검색 이동: ${savedSearchLabel(item(), t)}`)}
            disabled={locked() || editingFolder() || !props.library.folders.length} onPress={() => { moving.set({ kind: 'search', search: item() }); error.set('') }} />
          <Action label={t('Refresh search code', '刷新搜索码', '重新產生搜尋碼', '검색 코드 갱신')}
            accessibilityLabel={t(`Refresh search code: ${savedSearchLabel(item(), t)}`, `刷新搜索码：${savedSearchLabel(item(), t)}`, `重新產生搜尋碼：${savedSearchLabel(item(), t)}`, `검색 코드 갱신: ${savedSearchLabel(item(), t)}`)}
            disabled={locked() || editingFolder() || props.restoreUnavailable} onPress={() => props.onRefreshCode(props.library.realm, item())} />
        </View>}
      </List>
    </If>
  </View>
}
