import { cleanup, computed, effect, host, List, Scroll, signal, View, type ListRef } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { EquipmentFavoriteSource, PobImportSource } from '@/types/market'
import type { Translate } from './editors'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { prepareCustomItem } from './customItem'
import { UniqueCatalogDialog } from './UniqueCatalogDialog'
import { saveVerifiedUniqueEntry, uniqueCatalogEntries, uniquePobRaw } from './uniqueCatalog'
import { BuildEquipmentTryOn } from './BuildEquipmentTryOn'
import { FolderOrder } from './FolderOrder'
import { EquipmentGrid } from './EquipmentGrid'
import { createEquipmentDrag } from './EquipmentDrag'
import { equipmentDragSelection } from './EquipmentDragModel'
import { moveEquipmentSequentially, selectEquipment, type EquipmentSelectionModifiers } from './EquipmentSelection'
import { EquipmentTagActions, EquipmentTagEditor } from './EquipmentTags'
import { EquipmentNoteAction, EquipmentNoteEditor } from './EquipmentNotes'
import { EquipmentMoveAction, EquipmentMoveControls } from './EquipmentMove'
import { EquipmentDeleteAction, EquipmentDeleteConfirmation } from './EquipmentDeletion'
import { EquipmentArchiveAction, EquipmentArchiveVisibility } from './EquipmentArchive'
import { EquipmentOpenSourceAction } from './EquipmentOpenSource'
import { EquipmentOriginalText, EquipmentOriginalTextAction } from './EquipmentOriginalText'
import { EquipmentSimilarSearchAction } from './EquipmentSimilarSearch'
import { equipmentFolderPath, type EquipmentFolder, type LocalEquipmentScope } from './equipmentLocation'
import { createEquipmentSearchIndex, type EquipmentSearch, type EquipmentSearchCollection } from './equipmentSearch'
import { filterLocalEquipment } from './equipmentSearchModel'
import { normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import type { EquipmentHint } from './EquipmentTooltip'
import type { EquipmentTrialTarget } from './equipmentTrial'

interface EquipmentSummary { id: string; name: string; baseType: string; rarity: string; folderId: string | null; archived: boolean }
export interface EquipmentLibrary { items: EquipmentSummary[]; folders: EquipmentFolder[] }
type BuildReference = Pick<PobImportSource, 'kind' | 'buildId' | 'pobItemId'>
  | Pick<EquipmentFavoriteSource, 'kind' | 'buildId' | 'equipmentSetId' | 'itemId' | 'slotName'>
interface BuildSourceDetail { reference: BuildReference; buildName: string | null }
export interface EquipmentDetail { summary: EquipmentSummary; raw: string; fingerprint?: string; tags: string[]; note: string; sources: BuildSourceDetail[] }
type CustomEquipmentPreview = Pick<EquipmentDetail, 'summary' | 'raw'>
interface CustomEquipmentDraft { id: string; raw: string; expectedFingerprint?: string; preview: CustomEquipmentPreview | null }
interface CustomEquipmentSave { status: 'saved' | 'existing' | 'updated' | 'unchanged'; detail: EquipmentDetail; library: EquipmentLibrary }
type DeleteCandidate = { kind: 'folder'; target: EquipmentFolder } | { kind: 'item'; target: EquipmentSummary }
  | { kind: 'source'; target: EquipmentSummary; source: BuildSourceDetail }

export function readLocalEquipmentLibrary(scope: LocalEquipmentScope) {
  return host.call<EquipmentLibrary>('equipment.' + scope + '.list')
}

function sourceBuildLabel(t: Translate, { reference, buildName }: BuildSourceDetail) {
  return t('Source build: ', '来源构筑：', '來源構築：', '출처 빌드: ')
    + (buildName ?? t('not in this library', '不在当前构筑库', '不在目前構築庫', '이 라이브러리에 없음')) + ' (' + reference.buildId + ')'
}

function sourceReferenceLabel(t: Translate, reference: BuildReference) {
  return reference.kind === 'pob-import'
    ? t('PoB item ID: ', 'PoB 物品 ID：', 'PoB 物品 ID：', 'PoB 아이템 ID: ') + reference.pobItemId
    : t('Equipment set / item / slot: ', '装备组／物品／槽位：', '裝備組／物品／欄位：', '장비 세트 / 아이템 / 슬롯: ')
      + reference.equipmentSetId + ' / ' + reference.itemId + (reference.slotName ? ' / ' + reference.slotName : '')
}

async function readDetail(scope: LocalEquipmentScope, id: string): Promise<EquipmentDetail> {
  const result = await host.call<EquipmentDetail>('equipment.' + scope + '.read', { id })
  if (result.summary.id !== id) throw new Error('Equipment detail did not match the item')
  return result
}

export async function readLocalEquipmentHint(t: Translate, scope: LocalEquipmentScope, id: string): Promise<EquipmentHint> {
  const item = await readDetail(scope, id)
  const sources = scope === 'custom' ? [t('Source: Manual', '来源：手动', '來源：手動', '출처: 수동')]
    : item.sources.flatMap((source) => [sourceBuildLabel(t, source), sourceReferenceLabel(t, source.reference)])
  return { rarity: item.summary.rarity, text: item.raw, sources, tags: item.tags, note: item.note }
}

export function CustomEquipmentActions(props: { t: Translate; disabled: boolean; onChoose: (action: 'add' | 'catalog') => void }) {
  const { t } = props
  return <View style={row}>
    <Action label={t('Add custom equipment…', '新增自定义装备…', '新增自訂裝備…', '사용자 지정 장비 추가…')}
      disabled={props.disabled} onPress={() => props.onChoose('add')} />
    <Action label={t('Unique catalog…', '暗金补录…', '暗金補錄…', '고유 장비 자료…')}
      disabled={props.disabled} onPress={() => props.onChoose('catalog')} />
  </View>
}

export function LocalEquipmentPage(props: {
  search: EquipmentSearch
  initialAction?: 'add' | 'catalog'; onActionHandled?: () => void
  t: Translate; locked: boolean; scope: LocalEquipmentScope; initialItemId?: string; session?: ActiveBuildSession | null; revision?: number; buildName?: string
  onOpenBuild?: (id: string) => void; onApplyTrial?: (target: EquipmentTrialTarget) => boolean; onWriting?: (writing: boolean) => void
  onPin: (target: EquipmentDetailTarget) => void; onFindSimilar: (text: string) => void; onPrice?: (text: string) => void
}) {
  const { t, scope } = props
  const library = signal<EquipmentLibrary>({ items: [], folders: [] })
  const path = signal<EquipmentFolder[]>([])
  const moveDraft = signal<{ kind: 'item' | 'folder'; destination: EquipmentFolder[]; ids?: string[] } | null>(null)
  const selectedIds = signal<string[]>([])
  const movePath = () => moveDraft()?.destination ?? null
  const movingFolder = () => moveDraft()?.kind === 'folder' ? path().at(-1) : undefined
  const folderDraft = signal<{ mode: 'create' | 'rename'; id: string; name: string } | null>(null)
  const renamingFolder = () => folderDraft()?.mode === 'rename'
  const folderError = signal(false)
  const orderingFolders = signal(false)
  const deleteCandidate = signal<DeleteCandidate | null>(null)
  const itemToDelete = () => {
    const candidate = deleteCandidate()
    return candidate?.kind === 'item' ? candidate.target : undefined
  }
  const sourceToRemove = computed(() => {
    const candidate = deleteCandidate()
    return candidate?.kind === 'source' ? candidate : null
  })
  const deleteError = signal(false)
  const showArchived = signal(false)
  const archiveError = signal(false)
  const search = props.search
  const query = computed(() => normalizeEquipmentLibraryQuery(search()))
  const searchStarted = signal(!!query())
  const searchCollection = computed((): EquipmentSearchCollection => ({ scope: { root: scope }, ...library() }))
  const searchIndex = createEquipmentSearchIndex(searchStarted, searchCollection)
  const searching = () => !!query() && searchIndex() === undefined
  const searchFailed = () => !!query() && searchIndex() === null
  const visiblePath = () => movePath() ?? path()
  const folderId = () => visiblePath().at(-1)?.id
  const childFolders = computed(() => library().folders.filter(({ parentId }) => parentId === folderId()))
  const folderItems = computed(() => {
    const currentFolder = folderId() ?? null
    return library().items.filter(({ folderId }) => (folderId ?? null) === currentFolder)
  })
  const matchingItems = computed(() => filterLocalEquipment(
    library().items, folderId() ?? null, showArchived(), query(), searchIndex(),
  ))
  const openFolder = (name: string) => t('Open folder: ', '打开目录：', '開啟目錄：', '폴더 열기: ') + name
  const gridItems = computed(() => movePath() ? [] : matchingItems().map(({ id, name, baseType, archived }) => ({
    id, baseType, archived,
    name: (name || baseType) + (archived ? t(' (archived)', '（已归档）', '（已歸檔）', ' (보관됨)') : ''),
  })))
  const detail = signal<EquipmentDetail | null>(null)
  const originalItemId = signal<string | null>(null)
  const showingOriginal = () => originalItemId() !== null && originalItemId() === detail()?.summary.id
  const customDraft = signal<CustomEquipmentDraft | null>(null)
  const editingCustom = () => !!customDraft()?.expectedFingerprint
  const customStatus = signal<CustomEquipmentSave['status'] | null>(null)
  const customError = signal('')
  const uniqueCatalogOpen = signal(false)
  const uniqueCatalogError = signal('')
  const metadataDraft = signal<{ kind: 'tags' | 'note'; text: string } | null>(null)
  const metadataError = signal(false)
  const loading = signal(true)
  const error = signal(false)
  const moveStatus = signal<'moved' | 'folder-moved' | 'failed' | null>(null)
  const busy = () => loading() || props.locked
  const browsingLocked = () => busy() || !!folderDraft() || !!deleteCandidate() || !!metadataDraft() || !!customDraft() || orderingFolders() || uniqueCatalogOpen()
  const canRemoveSource = () => scope === 'build' && (detail()?.sources.length ?? 0) > 1
  const folderMoveLoops = () => {
    const folder = movingFolder()
    return !!folder && (movePath()?.some(({ id }) => id === folder.id) ?? false)
  }
  const canMoveHere = () => {
    const draft = moveDraft()
    if (!draft || browsingLocked() || folderMoveLoops()) return false
    const folder = movingFolder()
    const previous = draft.kind === 'folder' ? folder && (folder.parentId ?? null)
      : library().items.find(item => item.id === draft.ids?.[0])?.folderId
    return previous !== undefined && previous !== (folderId() ?? null)
  }

  let mounted = true
  cleanup(() => { mounted = false })
  async function load() {
    const id = props.initialItemId
    try {
      const next = await readLocalEquipmentLibrary(scope)
      if (!mounted) return
      library.set(next)
      if (!id) return
      if (!next.items.some(item => item.id === id)) throw new Error('Equipment is no longer in this library')
      const selected = await readDetail(scope, id)
      if (!mounted) return
      const folderPath = equipmentFolderPath(next.folders, selected.summary.folderId)
      if (!folderPath) throw new Error('Could not locate the equipment folder')
      updateSummary(selected.summary)
      path.set(folderPath)
      showArchived.set(selected.summary.archived)
      detail.set(selected)
      selectedIds.set([id])
    } catch { if (mounted) error.set(true) }
    finally { if (mounted) loading.set(false) }
  }
  void load()
  function chooseCustom(action: 'add' | 'catalog') {
    if (action === 'catalog') startUniqueCatalog()
    else startCustomEquipment()
  }
  effect(() => {
    const action = props.initialAction
    if (!action || scope !== 'custom' || browsingLocked()) return
    props.onActionHandled?.()
    if (!error()) chooseCustom(action)
  })

  function syncVisibleSelection() {
    if (query() && searchIndex() == null) return
    const visible = new Set(matchingItems().map(item => item.id))
    const current = selectedIds()
    const remaining = current.filter(id => visible.has(id))
    if (remaining.length !== current.length) selectedIds.set(remaining)
    const selectedId = detail()?.summary.id
    if (selectedId && !visible.has(selectedId)) detail.set(null)
  }

  effect(() => {
    if (!query() || movePath() || searchIndex() == null) return
    syncVisibleSelection()
  })

  function changeSearch(value: string) {
    if (browsingLocked() || movePath()) return
    search.set(value)
    if (query()) searchStarted.set(true)
    syncVisibleSelection()
  }

  async function open(id: string) {
    if (browsingLocked()) return
    loading.set(true)
    error.set(false)
    archiveError.set(false)
    moveStatus.set(null)
    originalItemId.set(null)
    detail.set(null)
    try {
      const selected = await readDetail(scope, id)
      if (mounted) detail.set(selected)
    } catch { if (mounted) error.set(true) }
    finally { if (mounted) loading.set(false) }
  }

  function selectGridItem(id: string, modifiers: EquipmentSelectionModifiers) {
    if (browsingLocked() || movePath()) return
    const next = selectEquipment(matchingItems().map(item => item.id), selectedIds(), detail()?.summary.id ?? null, id, modifiers)
    selectedIds.set(next)
    const focus = next.includes(id) ? id : next.at(-1)
    if (!focus) { detail.set(null); return }
    if (focus !== detail()?.summary.id) void open(focus)
  }

  function navigate(next: EquipmentFolder[]) {
    moveStatus.set(null)
    archiveError.set(false)
    customStatus.set(null)
    const draft = moveDraft()
    if (draft) {
      moveDraft.set({ ...draft, destination: next })
      return
    }
    originalItemId.set(null)
    detail.set(null)
    selectedIds.set([])
    path.set(next)
  }

  function cancelMove() {
    moveDraft.set(null)
    moveStatus.set(null)
    const focus = selectedIds().at(-1)
    if (focus && focus !== detail()?.summary.id) void open(focus)
  }

  function startMove(kind: 'item' | 'folder') {
    if (browsingLocked() || moveDraft()) return
    moveStatus.set(null)
    const ids = kind === 'item' ? selectedIds().filter(id => matchingItems().some(item => item.id === id)) : undefined
    if (kind === 'item' && !ids?.length) return
    moveDraft.set({ kind, destination: kind === 'folder' ? path().slice(0, -1) : path(), ids })
  }

  async function write(operation: () => Promise<void>) {
    loading.set(true)
    props.onWriting?.(true)
    try { await operation() } finally {
      loading.set(false)
      props.onWriting?.(false)
    }
  }

  function startCustomEquipment() {
    if (scope !== 'custom' || browsingLocked()) return
    customError.set('')
    customStatus.set(null)
    customDraft.set({ id: crypto.randomUUID(), raw: '', preview: null })
  }

  function startUniqueCatalog() {
    if (scope !== 'custom' || browsingLocked() || movePath()) return
    uniqueCatalogError.set('')
    customStatus.set(null)
    uniqueCatalogOpen.set(true)
  }

  async function addUniqueEquipment(id: string) {
    if (scope !== 'custom' || !uniqueCatalogOpen() || busy()) return
    const entry = uniqueCatalogEntries.find(item => item.id === id)
    const raw = entry && uniquePobRaw(entry)
    if (!entry || !raw) return
    const destination = folderId() ?? null
    const itemId = crypto.randomUUID()
    uniqueCatalogError.set('')
    try {
      await write(async () => {
        const saved = await saveVerifiedUniqueEntry(entry,
          raw => host.call<CustomEquipmentPreview>('equipment.custom.preview', { id: itemId, raw }, { timeout: 0 }),
          raw => host.call<CustomEquipmentSave>('equipment.custom.save', {
            id: itemId, raw, target: { root: 'custom', folderId: destination },
          }, { timeout: 0 }))
        library.set(saved.library)
        const summary = saved.detail.summary
        const visible = summary.folderId === destination && (!summary.archived || showArchived())
        detail.set(visible ? saved.detail : null)
        selectedIds.set(visible ? [summary.id] : [])
        customStatus.set(saved.status)
        uniqueCatalogOpen.set(false)
      })
    } catch (error) {
      uniqueCatalogError.set(t('Could not import equipment: ', '无法导入装备：', '無法匯入裝備：', '장비를 가져올 수 없습니다: ')
        + (error instanceof Error ? error.message : String(error)))
    }
  }

  function startCustomEdit() {
    const selected = detail()
    if (scope !== 'custom' || !selected?.fingerprint || browsingLocked()) return
    customError.set('')
    customStatus.set(null)
    customDraft.set({ id: selected.summary.id, raw: selected.raw, expectedFingerprint: selected.fingerprint, preview: null })
  }

  function changeCustomText(raw: string) {
    const draft = customDraft()
    if (!draft || busy()) return
    customError.set('')
    customDraft.set({ ...draft, raw, preview: null })
  }

  async function previewCustomEquipment() {
    const draft = customDraft()
    if (!draft || !draft.raw.trim() || busy()) return
    customError.set('')
    try {
      await write(async () => {
        const item = await prepareCustomItem(draft.raw, path => host.call<string | null>('build.plannerAsset', { path }))
        const preview = await host.call('equipment.custom.preview', { id: draft.id, ...item }, { timeout: 0 }) as CustomEquipmentPreview
        customDraft.set({ ...draft, preview })
      })
    } catch (error) {
      customDraft.set({ ...draft, preview: null })
      customError.set(error instanceof Error ? error.message : String(error))
    }
  }

  async function saveCustomEquipment() {
    const draft = customDraft()
    if (!draft?.preview || busy()) return
    const destination = folderId() ?? null
    const { id, expectedFingerprint, preview } = draft
    customError.set('')
    try {
      await write(async () => {
        const command = expectedFingerprint ? 'equipment.custom.update' : 'equipment.custom.save'
        const input = expectedFingerprint ? { id, raw: preview.raw, expectedFingerprint }
          : { id, raw: preview.raw, target: { root: 'custom', folderId: destination } }
        const saved = await host.call(command, input, { timeout: 0 }) as CustomEquipmentSave
        library.set(saved.library)
        const summary = saved.detail.summary
        const visible = summary.folderId === destination && (!summary.archived || showArchived())
        detail.set(visible ? saved.detail : null)
        selectedIds.set(visible ? [summary.id] : [])
        customDraft.set(null)
        customStatus.set(saved.status)
      })
    } catch (error) {
      customError.set(error instanceof Error ? error.message : String(error))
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
    syncVisibleSelection()
    if (!show && detail()?.summary.archived) detail.set(null)
  }

  async function toggleItemArchive() {
    const selected = detail()
    if (browsingLocked() || movePath() || !selected) return
    archiveError.set(false)
    try {
      await write(async () => {
        const summary = await host.call('equipment.' + scope + '.setArchived', {
          id: selected.summary.id, archived: !selected.summary.archived,
        }, { timeout: 0 }) as EquipmentSummary
        updateSummary(summary)
        detail.set(summary.archived && !showArchived() ? null : { ...selected, summary })
        syncVisibleSelection()
      })
    } catch { archiveError.set(true) }
  }

  function editMetadata(kind: 'tags' | 'note') {
    const selected = detail()
    if (!selected || browsingLocked() || movePath()) return
    metadataError.set(false)
    metadataDraft.set({ kind, text: kind === 'note' ? selected.note : selected.tags.join('\n') })
  }

  function changeMetadata(text: string) {
    const draft = metadataDraft()
    if (!draft || busy()) return
    metadataDraft.set({ ...draft, text })
    metadataError.set(false)
  }

  async function saveMetadata() {
    const selected = detail()
    const draft = metadataDraft()
    if (busy() || !selected || !draft) return
    metadataError.set(false)
    try {
      await write(async () => {
        const id = selected.summary.id
        if (draft.kind === 'note') {
          const note = await host.call('equipment.' + scope + '.saveNote', { id, note: draft.text }, { timeout: 0 }) as string
          detail.set({ ...selected, note })
        } else {
          const tags = await host.call('equipment.' + scope + '.saveTags', { id, tags: draft.text.split(/\r\n?|\n/) }, { timeout: 0 }) as string[]
          detail.set({ ...selected, tags })
        }
        metadataDraft.set(null)
        if (searchStarted()) library.set({ ...library() })
      })
    } catch { metadataError.set(true) }
  }

  async function saveFolder() {
    const draft = folderDraft()
    const name = draft?.name.trim()
    if (busy() || movePath() || !draft || !name) return
    const parentId = folderId() ?? null
    folderError.set(false)
    try {
      await write(async () => {
        const folder = (draft.mode === 'rename'
          ? await host.call('equipment.' + scope + '.renameFolder', { id: draft.id, name }, { timeout: 0 })
          : await host.call('equipment.' + scope + '.createFolder', { id: draft.id, name, parentId }, { timeout: 0 })) as EquipmentFolder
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
    if (browsingLocked() || movePath()) return
    // The host supplies the displayed order, including ties in imported sortOrder values.
    loading.set(true)
    error.set(false)
    await load()
    if (!error() && childFolders().length > 1) orderingFolders.set(true)
  }

  async function saveFolderOrder(beforeIds: string[], orderedIds: string[]): Promise<boolean> {
    if (busy() || !orderingFolders() || movePath()) return false
    try {
      await write(async () => {
        const updated = await host.call('equipment.' + scope + '.reorderFolders', {
          target: { root: scope, folderId: folderId() ?? null }, beforeIds, orderedIds,
        }, { timeout: 0 }) as EquipmentLibrary
        library.set(updated)
        orderingFolders.set(false)
      })
      return true
    } catch { return false }
  }

  function startItemDeletion() {
    const item = detail()?.summary
    if (!item || browsingLocked() || movePath()) return
    deleteError.set(false)
    deleteCandidate.set({ kind: 'item', target: item })
  }

  async function confirmDeletion() {
    const candidate = deleteCandidate()
    if (busy() || !candidate || (candidate.kind === 'source' && scope !== 'build')) return
    const selected = detail()
    const id = candidate.target.id
    const currentId = candidate.kind === 'folder' ? folderId() : selected?.summary.id
    if (id !== currentId) return
    deleteError.set(false)
    try {
      await write(async () => {
        if (candidate.kind === 'item') {
          await host.call('equipment.' + scope + '.deleteItem', { id }, { timeout: 0 })
          const current = library()
          library.set({ ...current, items: current.items.filter((item) => item.id !== id) })
          detail.set(null)
          selectedIds.set(selectedIds().filter(entry => entry !== id))
          moveStatus.set(null)
          archiveError.set(false)
        } else if (candidate.kind === 'folder') {
          const updated = await host.call('equipment.' + scope + '.deleteFolder', { id }, { timeout: 0 }) as EquipmentLibrary
          library.set(updated)
          navigate(path().slice(0, -1))
        } else {
          const sources = await host.call('equipment.build.removeSource', { id, reference: candidate.source.reference }, { timeout: 0 }) as BuildSourceDetail[]
          detail.set({ ...selected, sources })
        }
        deleteCandidate.set(null)
      })
    } catch { deleteError.set(true) }
  }

  function sourceRemovalLabel() {
    const candidate = sourceToRemove()
    return candidate ? sourceBuildLabel(t, candidate.source) + ' · ' + sourceReferenceLabel(t, candidate.source.reference) : ''
  }

  async function moveHere(stayInSource = false) {
    const selected = detail()
    const folder = movingFolder()
    const destination = movePath()
    const targetId = folderId() ?? null
    if (!destination || !canMoveHere()) return
    const target = { root: scope, folderId: targetId }
    moveStatus.set(null)
    try {
      await write(async () => {
        if (folder) {
          const updated = await host.call('equipment.' + scope + '.moveFolder', { id: folder.id, target }, { timeout: 0 }) as EquipmentLibrary
          const moved = updated.folders.find(({ id }) => id === folder.id)
          if (!moved) throw new Error('Moved folder is missing from the library')
          library.set(updated)
          detail.set(null)
          path.set([...destination, moved])
          moveStatus.set('folder-moved')
        } else {
          const ids = [...(moveDraft()?.ids ?? [])]
          if (!ids.length) throw new Error('No equipment remains to move')
          await moveEquipmentSequentially(ids, id => host.call<EquipmentSummary>('equipment.' + scope + '.move', { id, target }, { timeout: 0 }), (id, updated) => {
            updateSummary(updated)
            const remaining = (moveDraft()?.ids ?? []).filter(entry => entry !== id)
            const current = moveDraft()
            if (current) moveDraft.set({ ...current, ids: remaining })
            selectedIds.set(remaining)
            if (selected && id === selected.summary.id) detail.set({ ...selected, summary: updated })
          })
          if (stayInSource) {
            detail.set(null)
            selectedIds.set([])
          } else {
            path.set(destination)
            if (ids.length > 1) detail.set(null)
            else selectedIds.set(ids)
          }
          moveStatus.set('moved')
        }
        moveDraft.set(null)
      })
    } catch {
      if (detail() && !selectedIds().includes(detail()!.summary.id)) detail.set(null)
      moveStatus.set('failed')
    }
  }

  let folderList: ListRef | undefined
  const drag = createEquipmentDrag({
    enabled: id => !browsingLocked() && !moveDraft() && matchingItems().some(item => item.id === id)
      && (path().length > 0 || childFolders().length > 0),
    targetKeys: () => [
      ...(path().length ? ['root', 'parent'] : []),
      ...childFolders().map(folder => 'folder:' + folder.id),
    ],
    targetClip: key => key.startsWith('folder:') ? folderList ?? null : undefined,
    onDrop: (id, key) => {
      if (browsingLocked() || moveDraft()) return
      const item = matchingItems().find(entry => entry.id === id)
      if (!item) return
      const targetId = key === 'root' ? null : key === 'parent' ? path().at(-2)?.id ?? null
        : key.startsWith('folder:') ? key.slice(7) : undefined
      if (targetId === undefined || targetId === (item.folderId ?? null)) return
      const destination = equipmentFolderPath(library().folders, targetId)
      if (!destination) return
      const ids = equipmentDragSelection(id, selectedIds(), matchingItems().map(entry => entry.id))
      if (!ids.length) return
      selectedIds.set(ids)
      moveStatus.set(null)
      moveDraft.set({ kind: 'item', destination, ids })
      void moveHere(true)
    },
  })

  return <View style={{ flex: 1, gap: scope === 'build' ? 6 : 10, padding: 14, backgroundColor: '#101010', borderWidth: 1, borderColor: '#262626', borderRadius: 16 }}>
    <View style={row}>
      <Caption value={scope === 'custom' ? t('Custom PoB equipment', '自定义 PoB 装备', '自訂 PoB 裝備', '사용자 지정 PoB 장비')
        : t('Equipment from builds', '构筑来源装备', '構築來源裝備', '빌드 출처 장비')} />
      <If when={scope === 'custom' && !movePath()}>
        <CustomEquipmentActions t={t} disabled={browsingLocked()} onChoose={chooseCustom} />
      </If>
      <If when={!movePath()}>
        <Field label={t('Search this folder by name, base type, modifier, tag, or note', '按名称、底材、词缀、标签或备注搜索当前目录', '依名稱、底材、詞綴、標籤或備註搜尋目前目錄', '이 폴더에서 이름, 베이스, 속성, 태그 또는 메모로 검색')}
          value={search()} onChange={changeSearch} disabled={browsingLocked()} />
        <Action label={t('Clear equipment search', '清除装备搜索', '清除裝備搜尋', '장비 검색 지우기')}
          disabled={browsingLocked() || !search()} onPress={() => changeSearch('')} />
      </If>
      <If when={!movePath()}>
        <EquipmentArchiveVisibility t={t} shown={showArchived()} locked={browsingLocked()} onToggle={toggleArchivedVisibility} />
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
    <If when={searching()}><Caption value={t('Searching equipment…', '正在搜索装备…', '正在搜尋裝備…', '장비를 검색하는 중…')} /></If>
    <If when={searchFailed()}><View style={row}>
      <Caption value={t('Could not search this equipment library.', '无法搜索此装备库。', '無法搜尋此裝備庫。', '이 장비 보관함을 검색할 수 없습니다.')} />
      <Action label={t('Retry search', '重试搜索', '重試搜尋', '검색 다시 시도')} disabled={browsingLocked()} onPress={() => library.set({ ...library() })} />
    </View></If>
    <If when={customStatus() === 'saved'}><Caption value={t('Custom equipment added.', '自定义装备已新增。', '自訂裝備已新增。', '사용자 지정 장비를 추가했습니다.')} /></If>
    <If when={customStatus() === 'existing'}><Caption value={t('This custom equipment already exists. Kept the existing entry.', '此自定义装备已存在，已保留原条目。', '此自訂裝備已存在，已保留原項目。', '이미 있는 사용자 지정 장비입니다. 기존 항목을 유지했습니다.')} /></If>
    <If when={customStatus() === 'updated'}><Caption value={t('Custom equipment updated.', '自定义装备已更新。', '自訂裝備已更新。', '사용자 지정 장비를 업데이트했습니다.')} /></If>
    <If when={customStatus() === 'unchanged'}><Caption value={t('Custom equipment unchanged.', '自定义装备未变更。', '自訂裝備未變更。', '사용자 지정 장비가 변경되지 않았습니다.')} /></If>
    <If when={archiveError()}><Caption value={t('Could not change the archive status.', '无法更改归档状态。', '無法變更歸檔狀態。', '보관 상태를 변경할 수 없습니다.')} /></If>
    <If when={moveStatus() === 'failed'}><Caption value={movingFolder() ? t('Could not move the folder.', '无法移动目录。', '無法移動目錄。', '폴더를 이동할 수 없습니다.')
      : t('Move interrupted; completed items remain moved. Retry the remaining items.', '移动中断；已成功移动的装备不会回退，请重试剩余装备。', '移動中斷；已成功移動的裝備不會回退，請重試剩餘裝備。', '이동이 중단되었습니다. 이동된 장비는 유지되며 나머지를 다시 시도하세요.')} /></If>
    <If when={moveStatus() === 'moved'}><Caption value={t('Equipment moved.', '装备已移动。', '裝備已移動。', '장비를 이동했습니다.')} /></If>
    <If when={moveStatus() === 'folder-moved'}><Caption value={t('Folder moved.', '目录已移动。', '目錄已移動。', '폴더를 이동했습니다.')} /></If>
    <If when={movePath()}><Caption value={movingFolder() ? t('Move folder: ', '移动目录：', '移動目錄：', '폴더 이동: ') + movingFolder()?.name
      : scope === 'custom' ? t('Choose a destination in the custom equipment library', '请选择自定义装备库内的目标目录', '請選擇自訂裝備庫內的目標目錄', '사용자 지정 장비 보관함에서 대상 폴더 선택')
        : t('Choose a destination in the build equipment library', '请选择构筑装备库内的目标目录', '請選擇構築裝備庫內的目標目錄', '빌드 장비 보관함 내에서 대상 폴더 선택')} /></If>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <Action label={scope === 'custom' ? t('Custom equipment root', '自定义装备根目录', '自訂裝備根目錄', '사용자 지정 장비 루트')
        : t('Build equipment root', '构筑装备根目录', '構築裝備根目錄', '빌드 장비 루트')}
        disabled={browsingLocked() || !folderId()} selected={drag.hover() === 'root'} buttonRef={ref => drag.register('root', ref)}
        onPress={() => navigate([])} />
      <Action label={t('Up one folder', '返回上级目录', '返回上層目錄', '상위 폴더')}
        disabled={browsingLocked() || !folderId()} selected={drag.hover() === 'parent'} buttonRef={ref => drag.register('parent', ref)}
        onPress={() => navigate(visiblePath().slice(0, -1))} />
      <If when={!movePath() && !folderDraft() && !deleteCandidate() && !metadataDraft() && !orderingFolders()}>
        <Action label={t('New folder…', '新建目录…', '新增目錄…', '새 폴더…')} disabled={browsingLocked()}
          onPress={() => { folderError.set(false); folderDraft.set({ mode: 'create', id: crypto.randomUUID(), name: '' }) }} />
        <If when={folderId()}>
          <Action label={t('Rename folder…', '重命名目录…', '重新命名目錄…', '폴더 이름 바꾸기…')} disabled={browsingLocked()}
            onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              folderError.set(false)
              folderDraft.set({ mode: 'rename', id: folder.id, name: folder.name })
            }} />
          <Action label={t('Delete folder…', '删除目录…', '刪除目錄…', '폴더 삭제…')} disabled={browsingLocked()}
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
    <If when={itemToDelete()}>
      <EquipmentDeleteConfirmation t={t} name={itemToDelete()?.name || itemToDelete()?.baseType || ''} scope={scope}
        locked={busy()} failed={deleteError()} onConfirm={() => void confirmDeletion()} onCancel={() => deleteCandidate.set(null)} />
    </If>
    <If when={deleteCandidate()?.kind === 'folder'}>
      <Caption value={t('Delete folder: ', '删除目录：', '刪除目錄：', '폴더 삭제: ') + deleteCandidate()?.target.name} />
      <Caption value={t('Direct subfolders and equipment assigned to this folder will move up one level.', '本目录内的装备及直接子目录将移到上一级。', '本目錄內的裝備及直接子目錄將移到上一層。', '이 폴더의 장비와 바로 아래 하위 폴더는 한 단계 위로 이동합니다.')} />
      <View style={row}>
        <Action label={t('Confirm folder deletion', '确认删除目录', '確認刪除目錄', '폴더 삭제 확인')}
          disabled={busy()} onPress={() => void confirmDeletion()} />
        <Action label={t('Cancel folder deletion', '取消删除目录', '取消刪除目錄', '폴더 삭제 취소')}
          disabled={busy()} onPress={() => deleteCandidate.set(null)} />
      </View>
      <If when={deleteError()}>
        <Caption value={t('Could not delete folder.', '无法删除目录。', '無法刪除目錄。', '폴더를 삭제할 수 없습니다.')} />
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
    <If when={!customDraft() && !orderingFolders() && !movePath() && !loading() && !error() && !searching() && !searchFailed() && !matchingItems().length && (query() || !childFolders().length)}>
      <Caption value={query() ? t('No matching equipment in this folder.', '当前目录没有匹配的装备。', '目前目錄沒有符合的裝備。', '이 폴더에 일치하는 장비가 없습니다.')
        : folderItems().length ? t('No unarchived equipment in this folder.', '当前目录没有未归档装备。', '目前目錄沒有未歸檔裝備。', '이 폴더에 보관되지 않은 장비가 없습니다.') : folderId()
        ? t('This folder is empty.', '此目录为空。', '此目錄為空。', '이 폴더는 비어 있습니다.')
        : scope === 'build' ? t('No equipment from builds. Restore a backup to add items.', '暂无构筑来源装备，可通过恢复备份导入。', '尚無構築來源裝備，可透過還原備份匯入。', '빌드 출처 장비가 없습니다. 백업에서 복원하세요.')
        : t('No custom equipment. Paste game or PoB item text or restore a backup.', '暂无自定义装备，可粘贴游戏或 PoB 装备文本新增或恢复备份。', '尚無自訂裝備，可貼上遊戲或 PoB 裝備文字新增或還原備份。', '사용자 지정 장비가 없습니다. 게임 또는 PoB 장비 문구를 붙여넣거나 백업에서 복원하세요.')} />
    </If>
    <If when={!customDraft() && !orderingFolders() && (childFolders().length > 0 || gridItems().length > 0)}>
      <If when={!movePath() && gridItems().length > 0}><Caption value={t('Ctrl-click to select multiple; Shift-click selects a range.', '按住 Ctrl 点击多选，按住 Shift 点击选择连续范围。', '按住 Ctrl 點擊多選，按住 Shift 點擊選擇連續範圍。', 'Ctrl을 누르고 클릭해 여러 항목을, Shift를 누르고 클릭해 범위를 선택하세요.')} /></If>
      <If when={!movePath() && gridItems().length > 0 && (childFolders().length > 0 || path().length > 0)}>
        <Caption value={t('Drag the card handle onto a folder, the root or the parent folder.', '拖动卡片右上角手柄到目录、根目录或上级目录。', '拖曳卡片右上角手柄到目錄、根目錄或上層目錄。', '카드 손잡이를 폴더, 루트 또는 상위 폴더로 끄세요.')} />
      </If>
      <If when={!movePath() && selectedIds().length > 1}><Caption value={t('Selected equipment: ', '已选择装备：', '已選擇裝備：', '선택한 장비: ') + selectedIds().length} /></If>
      <View style={{ flex: detail() ? undefined : 1, height: detail() ? 190 : undefined, minHeight: 100, flexDirection: 'row', gap: 8 }}>
        <If when={childFolders().length > 0}>
          <List each={childFolders()} ref={view => { folderList = view }} keyExtractor={(folder: EquipmentFolder) => folder.id} estimatedItemSize={36}
            onScroll={() => drag.measure()}
            style={gridItems().length ? { width: 232 } : { flex: 1 }}>
            {(folder: () => EquipmentFolder) => <Action label={openFolder(folder().name)} disabled={browsingLocked()}
              selected={drag.hover() === 'folder:' + folder().id} buttonRef={ref => drag.registerDynamic(ref, () => 'folder:' + folder().id)}
              onPress={() => navigate([...visiblePath(), folder()])} />}
          </List>
        </If>
        <If when={gridItems().length > 0}>
          <EquipmentGrid t={t} label={t('Equipment grid', '装备网格', '裝備網格', '장비 그리드')} items={gridItems()} readHint={(id) => readLocalEquipmentHint(t, scope, id)}
            selectedId={detail()?.summary.id} selectedIds={selectedIds()} revealId={props.initialItemId} locked={browsingLocked()} onSelect={selectGridItem} onPin={props.onPin} drag={drag} />
        </If>
      </View>
    </If>
    <If when={uniqueCatalogOpen()}>
      <UniqueCatalogDialog t={t} locked={busy()} error={uniqueCatalogError()} onClose={() => uniqueCatalogOpen.set(false)}
        onSelect={() => uniqueCatalogError.set('')} onAdd={id => void addUniqueEquipment(id)} />
    </If>
    <If when={customDraft() !== null}>
      <Caption value={editingCustom()
        ? t('Edit the PoB item text, then preview and save your changes.', '编辑 PoB 装备文本，预览后保存更改。', '編輯 PoB 裝備文字，預覽後儲存變更。', 'PoB 장비 문구를 편집하고 미리 본 뒤 변경 사항을 저장하세요.')
        : t('Paste game or PoB item text and preview it before saving to this folder.', '粘贴游戏或 PoB 装备文本，预览后保存到当前目录。', '貼上遊戲或 PoB 裝備文字，預覽後儲存到目前資料夾。', '게임 또는 PoB 장비 문구를 붙여넣고 미리 본 뒤 현재 폴더에 저장하세요.')} />
      <View>
        <Field label={t('Game / PoB item text', '游戏 / PoB 装备文本', '遊戲 / PoB 裝備文字', '게임 / PoB 장비 문구')} value={customDraft()!.raw}
          onChange={changeCustomText} disabled={busy()} multiline autoFocus />
      </View>
      <View style={row}>
        <Action label={t('Preview custom equipment', '预览自定义装备', '預覽自訂裝備', '사용자 지정 장비 미리 보기')}
          disabled={busy() || !customDraft()!.raw.trim()} onPress={() => void previewCustomEquipment()} />
        <Action label={editingCustom()
          ? t('Save equipment changes', '保存装备更改', '儲存裝備變更', '장비 변경 사항 저장')
          : t('Save custom equipment', '保存自定义装备', '儲存自訂裝備', '사용자 지정 장비 저장')}
          disabled={busy() || !customDraft()!.preview} onPress={() => void saveCustomEquipment()} />
        <Action label={editingCustom()
          ? t('Cancel equipment editing', '取消编辑装备', '取消編輯裝備', '장비 편집 취소')
          : t('Cancel custom equipment', '取消新增自定义装备', '取消新增自訂裝備', '사용자 지정 장비 추가 취소')}
          disabled={busy()} onPress={() => { customDraft.set(null); customError.set('') }} />
      </View>
      <If when={customError()}>
        <Caption value={(editingCustom()
          ? t('Could not edit equipment: ', '无法编辑装备：', '無法編輯裝備：', '장비를 편집할 수 없습니다: ')
          : t('Could not import equipment: ', '无法导入装备：', '無法匯入裝備：', '장비를 가져올 수 없습니다: ')) + customError()} />
      </If>
      <If when={customDraft()!.preview !== null}>
        <Caption value={t('PoB preview: ', 'PoB 预览：', 'PoB 預覽：', 'PoB 미리 보기: ')
          + (customDraft()!.preview!.summary.name || customDraft()!.preview!.summary.baseType)} />
        <Scroll style={{ flex: 1 }}><Caption value={customDraft()!.preview!.raw} /></Scroll>
      </If>
    </If>
    <If when={orderingFolders()}>
      <FolderOrder t={t} folders={childFolders()} locked={busy()} onSave={saveFolderOrder} onCancel={() => orderingFolders.set(false)} />
    </If>
    <If when={movePath()}>
      <If when={(moveDraft()?.ids?.length ?? 0) > 1}><Caption value={t('Equipment remaining to move: ', '待移动装备：', '待移動裝備：', '이동할 장비: ') + moveDraft()!.ids!.length} /></If>
      <If when={folderMoveLoops()}><Caption value={t('A folder cannot be moved into itself or one of its subfolders.', '不能将目录移入自身或任何下级目录。', '不能將目錄移入自身或任何下層目錄。', '폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.')} /></If>
      <EquipmentMoveControls t={t} name={moveDraft()?.kind === 'item' ? detail()?.summary.name || detail()?.summary.baseType : undefined}
        canMove={canMoveHere()} locked={busy()} onConfirm={() => void moveHere()} onCancel={cancelMove} />
    </If>
    <If when={metadataDraft()?.kind === 'tags'}>
      <EquipmentTagEditor t={t} name={detail()?.summary.name || detail()?.summary.baseType || ''}
        text={metadataDraft()?.text ?? ''} locked={busy()} failed={metadataError()}
        onChange={changeMetadata} onSave={() => void saveMetadata()} onCancel={() => metadataDraft.set(null)} />
    </If>
    <If when={metadataDraft()?.kind === 'note'}>
      <EquipmentNoteEditor t={t} name={detail()?.summary.name || detail()?.summary.baseType || ''}
        text={metadataDraft()?.text ?? ''} locked={busy()} failed={metadataError()}
        onChange={changeMetadata} onSave={() => void saveMetadata()} onCancel={() => metadataDraft.set(null)} />
    </If>
    <If when={detail() !== null && !customDraft() && !movePath() && !metadataDraft() && !orderingFolders()}>
      <Caption value={detail()?.summary.baseType + ' · ' + detail()?.summary.rarity} />
      <View style={row}>
        <EquipmentMoveAction t={t} locked={browsingLocked()} onStart={() => startMove('item')} />
        <If when={scope === 'custom'}>
          <Action label={t('Edit PoB item text…', '编辑 PoB 装备文本…', '編輯 PoB 裝備文字…', 'PoB 장비 문구 편집…')}
            disabled={browsingLocked() || !detail()?.fingerprint} onPress={startCustomEdit} />
        </If>
        <EquipmentTagActions t={t} tags={detail()?.tags ?? []} locked={browsingLocked()} onEdit={() => editMetadata('tags')} />
        <EquipmentNoteAction t={t} locked={browsingLocked()} onEdit={() => editMetadata('note')} />
        <EquipmentSimilarSearchAction t={t} locked={browsingLocked() || !detail()?.raw} onOpen={() => {
          const text = detail()?.raw
          if (text && !browsingLocked()) props.onFindSimilar(text)
        }} />
        <If when={!!props.onPrice}>
          <Action label={t('Price check', '查价', '查價', '가격 확인')} disabled={browsingLocked() || !detail()?.raw}
            onPress={() => { const text = detail()?.raw; if (text && !browsingLocked()) props.onPrice?.(text) }} />
        </If>
        <EquipmentOriginalTextAction t={t} locked={browsingLocked()} onOpen={() => {
          if (!browsingLocked()) originalItemId.set(detail()?.summary.id ?? null)
        }} />
        <EquipmentArchiveAction t={t} archived={detail()?.summary.archived ?? false} locked={browsingLocked()}
          onToggle={() => void toggleItemArchive()} />
        <EquipmentDeleteAction t={t} locked={browsingLocked()} onStart={startItemDeletion} />
      </View>
      <If when={!!props.onApplyTrial}>
        <If when={!detail()?.summary.archived}>
          <BuildEquipmentTryOn t={t} raw={detail()?.raw ?? ''} session={props.session ?? null} revision={props.revision ?? 0}
            buildName={props.buildName ?? ''} locked={browsingLocked()} onApply={(target) => props.onApplyTrial?.(target) ?? false} />
        </If>
      </If>
      <If when={showingOriginal()}>
        <EquipmentOriginalText t={t} id={originalItemId() ?? ''} name={detail()?.summary.name || detail()?.summary.baseType || ''}
          read={async (id) => {
            const selected = detail()
            return selected?.summary.id === id ? selected.raw : null
          }} onClose={() => originalItemId.set(null)} />
      </If>
      <If when={!showingOriginal()}><Scroll style={{ flex: 1 }}><View style={{ gap: 6 }}>
        <If when={scope === 'custom'}><Caption value={t('Source: Manual', '来源：手动', '來源：手動', '출처: 수동')} /></If>
        <If when={detail()?.note}>
          <Caption value={t('Equipment note', '装备备注', '裝備備註', '장비 메모')} />
          <Caption value={detail()?.note ?? ''} />
        </If>
        <Caption value={t('PoB item text', 'PoB 装备原文', 'PoB 裝備原文', 'PoB 장비 원문')} />
        <Caption value={detail()?.raw ?? ''} />
        {(detail()?.sources ?? []).map((source) => <View style={{ gap: 4 }}>
          <Caption value={sourceBuildLabel(t, source)} />
          <Caption value={sourceReferenceLabel(t, source.reference)} />
          <View style={row}>
            {source.buildName !== null && !!props.onOpenBuild && <EquipmentOpenSourceAction t={t} name={source.buildName}
              locked={browsingLocked()} onOpen={() => props.onOpenBuild?.(source.reference.buildId)} />}
            <If when={canRemoveSource()} else={<Caption value={t('Keep at least one source.', '请至少保留一条来源。', '請至少保留一條來源。', '출처를 하나 이상 유지하세요.')} />}>
              <Action label={t('Remove source: ', '移除来源：', '移除來源：', '출처 제거: ') + sourceReferenceLabel(t, source.reference)} disabled={browsingLocked()}
                onPress={() => {
                  const item = detail()?.summary
                  if (!item || !canRemoveSource() || browsingLocked()) return
                  deleteError.set(false)
                  deleteCandidate.set({ kind: 'source', target: item, source })
                }} />
            </If>
          </View>
        </View>)}
      </View></Scroll></If>
    </If>
  </View>
}
