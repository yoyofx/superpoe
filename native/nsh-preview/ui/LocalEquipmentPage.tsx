import { computed, host, List, Scroll, signal, View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { EquipmentFavoriteSource, PobImportSource } from '@/types/market'
import type { Translate } from './editors'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { BuildEquipmentTryOn } from './BuildEquipmentTryOn'
import { FolderOrder } from './FolderOrder'
import type { EquipmentTrialTarget } from './equipmentTrial'

interface EquipmentSummary { id: string; name: string; baseType: string; rarity: string; folderId: string | null; archived: boolean }
interface EquipmentFolder { id: string; name: string; parentId?: string }
interface EquipmentLibrary { items: EquipmentSummary[]; folders: EquipmentFolder[] }
type BuildReference = Pick<PobImportSource, 'kind' | 'buildId' | 'pobItemId'>
  | Pick<EquipmentFavoriteSource, 'kind' | 'buildId' | 'equipmentSetId' | 'itemId' | 'slotName'>
interface BuildSourceDetail { reference: BuildReference; buildName: string | null }
interface EquipmentDetail { summary: EquipmentSummary; raw: string; tags: string[]; note: string; sources: BuildSourceDetail[] }
type DeleteCandidate = { kind: 'folder'; target: EquipmentFolder } | { kind: 'item'; target: EquipmentSummary }
  | { kind: 'source'; target: EquipmentSummary; source: BuildSourceDetail }

export function LocalEquipmentPage(props: {
  t: Translate; locked: boolean; scope: 'custom' | 'build'; session?: ActiveBuildSession | null; revision?: number; buildName?: string
  onOpenBuild?: (id: string) => void; onApplyTrial?: (target: EquipmentTrialTarget) => boolean; onWriting?: (writing: boolean) => void
}) {
  const { t, scope } = props
  const library = signal<EquipmentLibrary>({ items: [], folders: [] })
  const path = signal<EquipmentFolder[]>([])
  const moveDraft = signal<{ kind: 'item' | 'folder'; destination: EquipmentFolder[] } | null>(null)
  const movePath = () => moveDraft()?.destination ?? null
  const movingFolder = () => moveDraft()?.kind === 'folder' ? path().at(-1) : undefined
  const folderDraft = signal<{ mode: 'create' | 'rename'; id: string; name: string } | null>(null)
  const renamingFolder = () => folderDraft()?.mode === 'rename'
  const folderError = signal(false)
  const orderingFolders = signal(false)
  const deleteCandidate = signal<DeleteCandidate | null>(null)
  const deletingItem = () => deleteCandidate()?.kind === 'item'
  const sourceToRemove = computed(() => {
    const candidate = deleteCandidate()
    return candidate?.kind === 'source' ? candidate : null
  })
  const deleteError = signal(false)
  const showArchived = signal(false)
  const archiveError = signal(false)
  const search = signal('')
  const query = computed(() => search().trim().toLocaleLowerCase())
  const visiblePath = () => movePath() ?? path()
  const folderId = () => visiblePath().at(-1)?.id
  const childFolders = computed(() => library().folders.filter(({ parentId }) => parentId === folderId()))
  const folderItems = computed(() => {
    const currentFolder = folderId() ?? null
    return library().items.filter(({ folderId }) => (folderId ?? null) === currentFolder)
  })
  const matchingItems = computed(() => {
    const text = query()
    const includeArchived = showArchived()
    return folderItems().filter(({ archived, name, baseType }) =>
      (includeArchived || !archived) && (!text || name.toLocaleLowerCase().includes(text) || baseType.toLocaleLowerCase().includes(text)))
  })
  const openFolder = (name: string) => t('Open folder: ', '打开目录：', '開啟目錄：', '폴더 열기: ') + name
  const entries = () => [
    ...childFolders().map((folder) => ({ kind: 'folder' as const, id: folder.id, label: openFolder(folder.name), folder })),
    ...(movePath() ? [] : matchingItems()
      .map((item) => ({ kind: 'item' as const, id: item.id, label: (item.name || item.baseType)
        + (item.archived ? t(' (archived)', '（已归档）', '（已歸檔）', ' (보관됨)') : '') }))),
  ]
  const detail = signal<EquipmentDetail | null>(null)
  const metadataDraft = signal<{ kind: 'tags' | 'note'; text: string } | null>(null)
  const editingNote = () => metadataDraft()?.kind === 'note'
  const metadataError = signal(false)
  const tagSummary = computed(() => (detail()?.tags ?? []).join(' · '))
  const loading = signal(true)
  const error = signal(false)
  const moveStatus = signal<'moved' | 'folder-moved' | 'failed' | null>(null)
  const busy = () => loading() || props.locked
  const browsingLocked = () => busy() || !!folderDraft() || !!deleteCandidate() || !!metadataDraft() || orderingFolders()
  const canRemoveSource = () => scope === 'build' && (detail()?.sources.length ?? 0) > 1
  const folderMoveLoops = () => {
    const folder = movingFolder()
    return !!folder && (movePath()?.some(({ id }) => id === folder.id) ?? false)
  }
  const canMoveHere = () => {
    const draft = moveDraft()
    if (!draft || browsingLocked() || folderMoveLoops()) return false
    const folder = movingFolder()
    const previous = draft.kind === 'folder' ? folder && (folder.parentId ?? null) : detail()?.summary.folderId
    return previous !== undefined && previous !== (folderId() ?? null)
  }

  async function load() {
    try { library.set(await host.call('equipment.' + scope + '.list') as EquipmentLibrary) }
    catch { error.set(true) }
    finally { loading.set(false) }
  }
  void load()

  function changeSearch(value: string) {
    if (browsingLocked() || movePath()) return
    search.set(value)
    const selectedId = detail()?.summary.id
    if (selectedId && !matchingItems().some(({ id }) => id === selectedId)) detail.set(null)
  }

  async function open(id: string) {
    if (browsingLocked()) return
    loading.set(true)
    error.set(false)
    archiveError.set(false)
    moveStatus.set(null)
    detail.set(null)
    try { detail.set(await host.call('equipment.' + scope + '.read', { id }) as EquipmentDetail) }
    catch { error.set(true) }
    finally { loading.set(false) }
  }

  function navigate(next: EquipmentFolder[]) {
    moveStatus.set(null)
    archiveError.set(false)
    const draft = moveDraft()
    if (draft) {
      moveDraft.set({ ...draft, destination: next })
      return
    }
    detail.set(null)
    path.set(next)
  }

  function cancelMove() {
    moveDraft.set(null)
    moveStatus.set(null)
  }

  function startMove(kind: 'item' | 'folder') {
    if (scope !== 'build' || browsingLocked() || moveDraft()) return
    moveStatus.set(null)
    moveDraft.set({ kind, destination: kind === 'folder' ? path().slice(0, -1) : path() })
  }

  async function write(operation: () => Promise<void>) {
    loading.set(true)
    props.onWriting?.(true)
    try { await operation() } finally {
      loading.set(false)
      props.onWriting?.(false)
    }
  }

  function updateSummary(updated: EquipmentSummary) {
    const current = library()
    library.set({ ...current, items: current.items.map((item) => item.id === updated.id ? updated : item) })
  }

  function toggleArchivedVisibility() {
    if (browsingLocked() || movePath()) return
    const show = !showArchived()
    showArchived.set(show)
    if (!show && detail()?.summary.archived) detail.set(null)
  }

  async function toggleItemArchive() {
    const selected = detail()
    if (scope !== 'build' || browsingLocked() || movePath() || !selected) return
    archiveError.set(false)
    try {
      await write(async () => {
        const summary = await host.call('equipment.build.setArchived', {
          id: selected.summary.id, archived: !selected.summary.archived,
        }, { timeout: 0 }) as EquipmentSummary
        updateSummary(summary)
        detail.set(summary.archived && !showArchived() ? null : { ...selected, summary })
      })
    } catch { archiveError.set(true) }
  }

  function editMetadata(kind: 'tags' | 'note') {
    const selected = detail()
    if (!selected || browsingLocked() || movePath()) return
    metadataError.set(false)
    metadataDraft.set({ kind, text: kind === 'note' ? selected.note : selected.tags.join('\n') })
  }

  async function saveMetadata() {
    const selected = detail()
    const draft = metadataDraft()
    if (scope !== 'build' || busy() || !selected || !draft) return
    metadataError.set(false)
    try {
      await write(async () => {
        const id = selected.summary.id
        if (draft.kind === 'note') {
          const note = await host.call('equipment.build.saveNote', { id, note: draft.text }, { timeout: 0 }) as string
          detail.set({ ...selected, note })
        } else {
          const tags = await host.call('equipment.build.saveTags', { id, tags: draft.text.split(/\r\n?|\n/) }, { timeout: 0 }) as string[]
          detail.set({ ...selected, tags })
        }
        metadataDraft.set(null)
      })
    } catch { metadataError.set(true) }
  }

  async function saveFolder() {
    const draft = folderDraft()
    const name = draft?.name.trim()
    if (scope !== 'build' || busy() || movePath() || !draft || !name) return
    const parentId = folderId() ?? null
    folderError.set(false)
    try {
      await write(async () => {
        const folder = (draft.mode === 'rename'
          ? await host.call('equipment.build.renameFolder', { id: draft.id, name }, { timeout: 0 })
          : await host.call('equipment.build.createFolder', { id: draft.id, name, parentId }, { timeout: 0 })) as EquipmentFolder
        const current = library()
        const folders = current.folders.some(({ id }) => id === folder.id)
          ? current.folders.map((entry) => entry.id === folder.id ? folder : entry)
          : [...current.folders, folder]
        library.set({ ...current, folders })
        if (draft.mode === 'rename') path.set(path().map((entry) => entry.id === folder.id ? folder : entry))
        folderDraft.set(null)
      })
    } catch { folderError.set(true) }
  }

  async function startFolderOrder() {
    if (scope !== 'build' || browsingLocked() || movePath()) return
    // The host supplies the displayed order, including ties in imported sortOrder values.
    loading.set(true)
    error.set(false)
    await load()
    if (!error() && childFolders().length > 1) orderingFolders.set(true)
  }

  async function saveFolderOrder(beforeIds: string[], orderedIds: string[]): Promise<boolean> {
    if (scope !== 'build' || busy() || !orderingFolders() || movePath()) return false
    try {
      await write(async () => {
        const updated = await host.call('equipment.build.reorderFolders', {
          target: { root: 'build', folderId: folderId() ?? null }, beforeIds, orderedIds,
        }, { timeout: 0 }) as EquipmentLibrary
        library.set(updated)
        orderingFolders.set(false)
      })
      return true
    } catch { return false }
  }

  async function confirmDeletion() {
    const candidate = deleteCandidate()
    if (scope !== 'build' || busy() || !candidate) return
    const selected = detail()
    const id = candidate.target.id
    const currentId = candidate.kind === 'folder' ? folderId() : selected?.summary.id
    if (id !== currentId) return
    deleteError.set(false)
    try {
      await write(async () => {
        if (candidate.kind === 'item') {
          await host.call('equipment.build.deleteItem', { id }, { timeout: 0 })
          const current = library()
          library.set({ ...current, items: current.items.filter((item) => item.id !== id) })
          detail.set(null)
          moveStatus.set(null)
          archiveError.set(false)
        } else if (candidate.kind === 'folder') {
          const updated = await host.call('equipment.build.deleteFolder', { id }, { timeout: 0 }) as EquipmentLibrary
          library.set(updated)
          navigate(path().slice(0, -1))
        } else if (selected) {
          const sources = await host.call('equipment.build.removeSource', { id, reference: candidate.source.reference }, { timeout: 0 }) as BuildSourceDetail[]
          detail.set({ ...selected, sources })
        }
        deleteCandidate.set(null)
      })
    } catch { deleteError.set(true) }
  }

  function sourceBuildLabel({ reference, buildName }: BuildSourceDetail) {
    return t('Source build: ', '来源构筑：', '來源構築：', '출처 빌드: ')
      + (buildName ?? t('not in this library', '不在当前构筑库', '不在目前構築庫', '이 라이브러리에 없음')) + ' (' + reference.buildId + ')'
  }

  function sourceReferenceLabel(reference: BuildReference) {
    return reference.kind === 'pob-import'
      ? t('PoB item ID: ', 'PoB 物品 ID：', 'PoB 物品 ID：', 'PoB 아이템 ID: ') + reference.pobItemId
      : t('Equipment set / item / slot: ', '装备组／物品／槽位：', '裝備組／物品／欄位：', '장비 세트 / 아이템 / 슬롯: ')
        + reference.equipmentSetId + ' / ' + reference.itemId + (reference.slotName ? ' / ' + reference.slotName : '')
  }

  function sourceRemovalLabel() {
    const candidate = sourceToRemove()
    return candidate ? sourceBuildLabel(candidate.source) + ' · ' + sourceReferenceLabel(candidate.source.reference) : ''
  }

  async function moveHere() {
    const selected = detail()
    const folder = movingFolder()
    const destination = movePath()
    const targetId = folderId() ?? null
    if (scope !== 'build' || !destination || !canMoveHere()) return
    const target = { root: 'build', folderId: targetId }
    moveStatus.set(null)
    try {
      await write(async () => {
        if (folder) {
          const updated = await host.call('equipment.build.moveFolder', { id: folder.id, target }, { timeout: 0 }) as EquipmentLibrary
          const moved = updated.folders.find(({ id }) => id === folder.id)
          if (!moved) throw new Error('Moved folder is missing from the library')
          library.set(updated)
          detail.set(null)
          path.set([...destination, moved])
          moveStatus.set('folder-moved')
        } else if (selected) {
          const updated = await host.call('equipment.build.move', { id: selected.summary.id, target }, { timeout: 0 }) as EquipmentSummary
          updateSummary(updated)
          detail.set({ ...selected, summary: updated })
          path.set(destination)
          moveStatus.set('moved')
        }
        moveDraft.set(null)
      })
    } catch { moveStatus.set('failed') }
  }

  return <View style={{ flex: 1, gap: scope === 'build' ? 6 : 10, padding: 14, backgroundColor: '#192536', borderRadius: 6 }}>
    <View style={row}>
      <Caption value={scope === 'custom' ? t('Custom PoB equipment', '自定义 PoB 装备', '自訂 PoB 裝備', '사용자 지정 PoB 장비')
        : t('Equipment from builds', '构筑来源装备', '構築來源裝備', '빌드 출처 장비')} />
      <If when={scope === 'build' && !movePath()}>
        <Field label={t('Search this folder by name or base type', '按名称或底材搜索当前目录', '依名稱或底材搜尋目前目錄', '이 폴더에서 이름 또는 베이스 유형으로 검색')}
          value={search()} onChange={changeSearch} disabled={browsingLocked()} />
        <Action label={t('Clear equipment search', '清除装备搜索', '清除裝備搜尋', '장비 검색 지우기')}
          disabled={browsingLocked() || !search()} onPress={() => changeSearch('')} />
        <Action label={showArchived() ? t('Hide archived equipment', '隐藏归档装备', '隱藏歸檔裝備', '보관된 장비 숨기기')
          : t('Show archived equipment', '显示归档装备', '顯示歸檔裝備', '보관된 장비 표시')}
          disabled={browsingLocked()} onPress={toggleArchivedVisibility} />
        <If when={folderId()}>
          <Action label={t('Move folder…', '移动目录…', '移動目錄…', '폴더 이동…')} disabled={browsingLocked()} onPress={() => startMove('folder')} />
        </If>
        <If when={!orderingFolders() && childFolders().length > 1}>
          <Action label={t('Reorder folders…', '调整目录顺序…', '調整目錄順序…', '폴더 순서 바꾸기…')}
            disabled={browsingLocked()} onPress={() => void startFolderOrder()} />
        </If>
      </If>
    </View>
    <If when={error()}><Caption value={t('Could not read equipment.', '无法读取装备。', '無法讀取裝備。', '장비를 읽을 수 없습니다.')} /></If>
    <If when={archiveError()}><Caption value={t('Could not change the archive status.', '无法更改归档状态。', '無法變更歸檔狀態。', '보관 상태를 변경할 수 없습니다.')} /></If>
    <If when={moveStatus() === 'failed'}><Caption value={movingFolder() ? t('Could not move the folder.', '无法移动目录。', '無法移動目錄。', '폴더를 이동할 수 없습니다.')
      : t('Could not move equipment to this folder.', '无法将装备移到此目录。', '無法將裝備移到此目錄。', '이 폴더로 장비를 이동할 수 없습니다.')} /></If>
    <If when={moveStatus() === 'moved'}><Caption value={t('Equipment moved.', '装备已移动。', '裝備已移動。', '장비를 이동했습니다.')} /></If>
    <If when={moveStatus() === 'folder-moved'}><Caption value={t('Folder moved.', '目录已移动。', '目錄已移動。', '폴더를 이동했습니다.')} /></If>
    <If when={movePath()}><Caption value={movingFolder() ? t('Move folder: ', '移动目录：', '移動目錄：', '폴더 이동: ') + movingFolder()?.name
      : t('Choose a destination in the build equipment library', '请选择构筑装备库内的目标目录', '請選擇構築裝備庫內的目標目錄', '빌드 장비 보관함 내에서 대상 폴더 선택')} /></If>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <Action label={scope === 'custom' ? t('Custom equipment root', '自定义装备根目录', '自訂裝備根目錄', '사용자 지정 장비 루트')
        : t('Build equipment root', '构筑装备根目录', '構築裝備根目錄', '빌드 장비 루트')}
        disabled={browsingLocked() || !folderId()} onPress={() => navigate([])} />
      <Action label={t('Up one folder', '返回上级目录', '返回上層目錄', '상위 폴더')}
        disabled={browsingLocked() || !folderId()} onPress={() => navigate(visiblePath().slice(0, -1))} />
      <If when={scope === 'build' && !movePath() && !folderDraft() && !deleteCandidate() && !metadataDraft() && !orderingFolders()}>
        <Action label={t('New folder…', '新建目录…', '新增目錄…', '새 폴더…')} disabled={busy()}
          onPress={() => { folderError.set(false); folderDraft.set({ mode: 'create', id: crypto.randomUUID(), name: '' }) }} />
        <If when={folderId()}>
          <Action label={t('Rename folder…', '重命名目录…', '重新命名目錄…', '폴더 이름 바꾸기…')} disabled={busy()}
            onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              folderError.set(false)
              folderDraft.set({ mode: 'rename', id: folder.id, name: folder.name })
            }} />
          <Action label={t('Delete folder…', '删除目录…', '刪除目錄…', '폴더 삭제…')} disabled={busy()}
            onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              deleteError.set(false)
              deleteCandidate.set({ kind: 'folder', target: folder })
            }} />
        </If>
      </If>
      <Caption value={visiblePath().map(({ name }) => name).join(' / ')} />
    </View>
    <If when={folderDraft()}>
      <View style={row}>
        <Field label={t('Folder name', '目录名称', '目錄名稱', '폴더 이름')} value={folderDraft()?.name ?? ''}
          onChange={(name) => {
            const draft = folderDraft()
            if (draft) folderDraft.set({ ...draft, name })
            folderError.set(false)
          }} onSubmit={() => void saveFolder()} disabled={busy()} autoFocus />
        <Action label={renamingFolder() ? t('Save folder name', '保存目录名称', '儲存目錄名稱', '폴더 이름 저장')
          : t('Create folder', '创建目录', '建立目錄', '폴더 만들기')} onPress={() => void saveFolder()}
          disabled={busy() || !folderDraft()?.name.trim()} />
        <Action label={renamingFolder() ? t('Cancel folder rename', '取消重命名', '取消重新命名', '이름 바꾸기 취소')
          : t('Cancel folder creation', '取消新建目录', '取消新增目錄', '폴더 만들기 취소')}
          disabled={busy()} onPress={() => folderDraft.set(null)} />
      </View>
      <If when={folderError()}>
        <Caption value={renamingFolder()
          ? t('Could not rename folder. Check the name and retry.', '无法重命名目录，请检查名称后重试。', '無法重新命名目錄，請確認名稱後重試。', '폴더 이름을 바꿀 수 없습니다. 이름을 확인한 후 다시 시도하세요.')
          : t('Could not create folder. Check the name and retry.', '无法创建目录，请检查名称后重试。', '無法建立目錄，請確認名稱後重試。', '폴더를 만들 수 없습니다. 이름을 확인한 후 다시 시도하세요.')} />
      </If>
    </If>
    <If when={deleteCandidate() && !sourceToRemove()}>
      <Caption value={(deletingItem() ? t('Delete from equipment library: ', '从装备库删除：', '從裝備庫刪除：', '장비 보관함에서 삭제: ')
        : t('Delete folder: ', '删除目录：', '刪除目錄：', '폴더 삭제: ')) + (deleteCandidate()?.target.name || detail()?.summary.baseType || '')} />
      <Caption value={deletingItem()
        ? t('This removes the library entry and its metadata. The original build is unchanged. This cannot be undone.', '将删除装备库条目及其附属数据。原构筑不变，此操作无法撤销。', '將刪除裝備庫條目及其附屬資料。原構築不變，此操作無法復原。', '보관함 항목과 관련 데이터가 삭제됩니다. 원본 빌드는 유지되며, 이 작업은 되돌릴 수 없습니다.')
        : t('Direct subfolders and equipment assigned to this folder will move up one level.', '本目录内的装备及直接子目录将移到上一级。', '本目錄內的裝備及直接子目錄將移到上一層。', '이 폴더의 장비와 바로 아래 하위 폴더는 한 단계 위로 이동합니다.')} />
      <View style={row}>
        <Action label={deletingItem() ? t('Confirm equipment deletion', '确认删除装备', '確認刪除裝備', '장비 삭제 확인')
          : t('Confirm folder deletion', '确认删除目录', '確認刪除目錄', '폴더 삭제 확인')}
          disabled={busy()} onPress={() => void confirmDeletion()} />
        <Action label={deletingItem() ? t('Cancel equipment deletion', '取消删除装备', '取消刪除裝備', '장비 삭제 취소')
          : t('Cancel folder deletion', '取消删除目录', '取消刪除目錄', '폴더 삭제 취소')}
          disabled={busy()} onPress={() => deleteCandidate.set(null)} />
      </View>
      <If when={deleteError()}>
        <Caption value={deletingItem() ? t('Could not delete equipment.', '无法删除装备。', '無法刪除裝備。', '장비를 삭제할 수 없습니다.')
          : t('Could not delete folder.', '无法删除目录。', '無法刪除目錄。', '폴더를 삭제할 수 없습니다.')} />
      </If>
    </If>
    <If when={sourceToRemove()}>
      <Caption value={t('Remove source from: ', '移除装备来源：', '移除裝備來源：', '장비 출처 제거: ')
        + (sourceToRemove()?.target.name || sourceToRemove()?.target.baseType || '')} />
      <Caption value={sourceRemovalLabel()} />
      <Caption value={t('Only this source is removed. The equipment and original build are kept.', '只移除此来源，装备和原构筑将保留。', '僅移除此來源，裝備與原構築會保留。', '이 출처만 제거합니다. 장비와 원본 빌드는 유지됩니다.')} />
      <View style={row}>
        <Action label={t('Confirm source removal', '确认移除来源', '確認移除來源', '출처 제거 확인')}
          disabled={busy()} onPress={() => void confirmDeletion()} />
        <Action label={t('Cancel source removal', '取消移除来源', '取消移除來源', '출처 제거 취소')}
          disabled={busy()} onPress={() => deleteCandidate.set(null)} />
      </View>
      <If when={deleteError()}><Caption value={t('Could not remove the source.', '无法移除该来源。', '無法移除該來源。', '출처를 제거할 수 없습니다.')} /></If>
    </If>
    <If when={!orderingFolders() && !movePath() && !loading() && !error() && (query() ? !matchingItems().length : !entries().length)}>
      <Caption value={query() ? t('No matching equipment in this folder.', '当前目录没有匹配的装备。', '目前目錄沒有符合的裝備。', '이 폴더에 일치하는 장비가 없습니다.')
        : folderItems().length ? t('No unarchived equipment in this folder.', '当前目录没有未归档装备。', '目前目錄沒有未歸檔裝備。', '이 폴더에 보관되지 않은 장비가 없습니다.') : folderId()
        ? t('This folder is empty.', '此目录为空。', '此目錄為空。', '이 폴더는 비어 있습니다.')
        : scope === 'build' ? t('No equipment from builds. Restore a backup to add items.', '暂无构筑来源装备，可通过恢复备份导入。', '尚無構築來源裝備，可透過還原備份匯入。', '빌드 출처 장비가 없습니다. 백업에서 복원하세요.')
        : t('No custom equipment. Restore a backup to add items.', '暂无自定义装备，可通过恢复备份导入。', '尚無自訂裝備，可透過還原備份匯入。', '사용자 지정 장비가 없습니다. 백업에서 복원하세요.')} />
    </If>
    <If when={!orderingFolders()}><List each={entries()} keyExtractor={(entry: ReturnType<typeof entries>[number]) => entry.kind + ':' + entry.id}
      estimatedItemSize={36} style={{ height: 170 }}>
      {(entry: () => ReturnType<typeof entries>[number]) => <Action label={entry().label}
        selected={entry().kind === 'item' && detail()?.summary.id === entry().id} disabled={browsingLocked()}
        onPress={() => {
          const selected = entry()
          if (selected.kind === 'folder') navigate([...visiblePath(), selected.folder])
          else void open(selected.id)
        }} />}
    </List></If>
    <If when={orderingFolders()}>
      <FolderOrder t={t} folders={childFolders()} locked={busy()} onSave={saveFolderOrder} onCancel={() => orderingFolders.set(false)} />
    </If>
    <If when={movePath()}>
      <If when={folderMoveLoops()}><Caption value={t('A folder cannot be moved into itself or one of its subfolders.', '不能将目录移入自身或任何下级目录。', '不能將目錄移入自身或任何下層目錄。', '폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.')} /></If>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Action label={t('Move here', '移动到此处', '移動到這裡', '여기로 이동')} onPress={() => void moveHere()}
          disabled={!canMoveHere()} />
        <Action label={t('Cancel move', '取消移动', '取消移動', '이동 취소')} disabled={busy()} onPress={cancelMove} />
      </View>
    </If>
    <If when={metadataDraft()}>
      <Caption value={editingNote() ? t('Up to 4,000 characters. Save an empty note to remove it.', '最多 4,000 个字符。清空并保存可移除备注。', '最多 4,000 個字元。清空並儲存可移除備註。', '최대 4,000자입니다. 비워 두고 저장하면 메모가 삭제됩니다.')
        : t('One tag per line, up to 32 tags of 64 characters each.', '每行一个标签，最多 32 个，每个最多 64 个字符。', '每行一個標籤，最多 32 個，每個最多 64 個字元。', '한 줄에 태그 하나를 입력하세요. 최대 32개, 각 64자까지 가능합니다.')} />
      <Field label={editingNote() ? t('Equipment note', '装备备注', '裝備備註', '장비 메모')
        : t('Equipment tags, one per line', '装备标签，每行一个', '裝備標籤，每行一個', '장비 태그, 한 줄에 하나')} value={metadataDraft()?.text ?? ''}
        onChange={(text) => {
          const draft = metadataDraft()
          if (!draft || busy()) return
          metadataDraft.set({ ...draft, text })
          metadataError.set(false)
        }} disabled={busy()} multiline autoFocus />
      <View style={row}>
        <Action label={editingNote() ? t('Save equipment note', '保存装备备注', '儲存裝備備註', '장비 메모 저장')
          : t('Save equipment tags', '保存装备标签', '儲存裝備標籤', '장비 태그 저장')} disabled={busy()} onPress={() => void saveMetadata()} />
        <Action label={editingNote() ? t('Cancel note editing', '取消编辑备注', '取消編輯備註', '메모 편집 취소')
          : t('Cancel tag editing', '取消编辑标签', '取消編輯標籤', '태그 편집 취소')} disabled={busy()} onPress={() => metadataDraft.set(null)} />
      </View>
      <If when={metadataError()}><Caption value={editingNote() ? t('Could not save equipment note.', '无法保存装备备注。', '無法儲存裝備備註。', '장비 메모를 저장할 수 없습니다.')
        : t('Could not save equipment tags.', '无法保存装备标签。', '無法儲存裝備標籤。', '장비 태그를 저장할 수 없습니다.')} /></If>
    </If>
    <If when={detail() !== null && !movePath() && !metadataDraft() && !orderingFolders()}>
      <Caption value={detail()?.summary.baseType + ' · ' + detail()?.summary.rarity} />
      <If when={scope === 'build'}>
        <View style={row}>
          <Action label={t('Move equipment…', '移动装备…', '移動裝備…', '장비 이동…')} disabled={browsingLocked()}
            onPress={() => startMove('item')} />
          <Action label={t('Edit equipment tags…', '编辑装备标签…', '編輯裝備標籤…', '장비 태그 편집…')} disabled={browsingLocked()}
            onPress={() => editMetadata('tags')} />
          <Action label={t('Edit equipment note…', '编辑装备备注…', '編輯裝備備註…', '장비 메모 편집…')} disabled={browsingLocked()}
            onPress={() => editMetadata('note')} />
          <Action label={detail()?.summary.archived ? t('Unarchive equipment', '取消归档装备', '取消歸檔裝備', '장비 보관 해제')
            : t('Archive equipment', '归档装备', '歸檔裝備', '장비 보관')} disabled={browsingLocked()} onPress={() => void toggleItemArchive()} />
          <Action label={t('Delete equipment…', '删除装备…', '刪除裝備…', '장비 삭제…')} disabled={browsingLocked()}
            onPress={() => {
              const item = detail()?.summary
              if (!item || browsingLocked()) return
              deleteError.set(false)
              deleteCandidate.set({ kind: 'item', target: item })
            }} />
          <If when={tagSummary()}>
            <Caption value={t('Tags: ', '标签：', '標籤：', '태그: ') + (tagSummary().length > 96 ? tagSummary().slice(0, 96) + '…' : tagSummary())} />
          </If>
        </View>
        <If when={!detail()?.summary.archived}>
          <BuildEquipmentTryOn t={t} raw={detail()?.raw ?? ''} session={props.session ?? null} revision={props.revision ?? 0}
            buildName={props.buildName ?? ''} locked={browsingLocked()} onApply={(target) => props.onApplyTrial?.(target) ?? false} />
        </If>
      </If>
      <Scroll style={{ flex: 1 }}><View style={{ gap: 6 }}>
        <If when={detail()?.note}>
          <Caption value={t('Equipment note', '装备备注', '裝備備註', '장비 메모')} />
          <Caption value={detail()?.note ?? ''} />
        </If>
        <Caption value={t('PoB item text', 'PoB 装备原文', 'PoB 裝備原文', 'PoB 장비 원문')} />
        <Caption value={detail()?.raw ?? ''} />
        {(detail()?.sources ?? []).map((source) => <View style={{ gap: 4 }}>
          <Caption value={sourceBuildLabel(source)} />
          <Caption value={sourceReferenceLabel(source.reference)} />
          <View style={row}>
            {source.buildName !== null && <Action label={t('Open source build: ', '打开来源构筑：', '開啟來源構築：', '출처 빌드 열기: ') + source.buildName}
              disabled={browsingLocked()} onPress={() => props.onOpenBuild?.(source.reference.buildId)} />}
            <If when={canRemoveSource()} else={<Caption value={t('Keep at least one source.', '请至少保留一条来源。', '請至少保留一條來源。', '출처를 하나 이상 유지하세요.')} />}>
              <Action label={t('Remove source: ', '移除来源：', '移除來源：', '출처 제거: ') + sourceReferenceLabel(source.reference)} disabled={browsingLocked()}
                onPress={() => {
                  const item = detail()?.summary
                  if (!item || !canRemoveSource() || browsingLocked()) return
                  deleteError.set(false)
                  deleteCandidate.set({ kind: 'source', target: item, source })
                }} />
            </If>
          </View>
        </View>)}
      </View></Scroll>
    </If>
  </View>
}
