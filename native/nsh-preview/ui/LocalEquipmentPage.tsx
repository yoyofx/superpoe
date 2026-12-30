import { cleanup, computed, effect, host, List, Scroll, signal, View, type ListRef } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { EquipmentFavoriteSource, PobImportSource } from '@/types/market'
import type { Translate } from '@/i18n/desktop'
import { marketText } from './marketTranslation'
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
  return t('equipment.sourceBuildLabel')
    + (buildName ?? t('equipment.notInThisLibrary')) + ' (' + reference.buildId + ')'
}

function sourceReferenceLabel(t: Translate, reference: BuildReference) {
  return reference.kind === 'pob-import'
    ? t('equipment.pobItemIdLabel') + reference.pobItemId
    : t('equipment.equipmentSetItemSlotLabel')
      + reference.equipmentSetId + ' / ' + reference.itemId + (reference.slotName ? ' / ' + reference.slotName : '')
}

async function readDetail(scope: LocalEquipmentScope, id: string): Promise<EquipmentDetail> {
  const result = await host.call<EquipmentDetail>('equipment.' + scope + '.read', { id })
  if (result.summary.id !== id) throw new Error('Equipment detail did not match the item')
  return result
}

export async function readLocalEquipmentHint(t: Translate, scope: LocalEquipmentScope, id: string): Promise<EquipmentHint> {
  const item = await readDetail(scope, id)
  const sources = scope === 'custom' ? [t('equipment.sourceManual')]
    : item.sources.flatMap((source) => [sourceBuildLabel(t, source), sourceReferenceLabel(t, source.reference)])
  return { rarity: item.summary.rarity, text: item.raw, sources, tags: item.tags, note: item.note }
}

export function CustomEquipmentActions(props: { t: Translate; disabled: boolean; onChoose: (action: 'add' | 'catalog') => void }) {
  const { t } = props
  return <View style={row}>
    <Action label={t('equipment.addCustomEquipmentProgress')}
      disabled={props.disabled} onPress={() => props.onChoose('add')} />
    <Action label={t('equipment.uniqueCatalogProgress')}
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
  const searchIndex = createEquipmentSearchIndex(searchStarted, searchCollection, t)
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
  const openFolder = (name: string) => t('equipment.openFolderLabel') + name
  const gridItems = computed(() => movePath() ? [] : matchingItems().map(({ id, name, baseType, archived }) => ({
    id, baseType, archived, name: name || baseType,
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
      uniqueCatalogError.set(t('equipment.couldNotImportEquipmentLabel')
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
      <Caption value={scope === 'custom' ? t('equipment.customPoBEquipment')
        : t('equipment.equipmentFromBuilds')} />
      <If when={scope === 'custom' && !movePath()}>
        <CustomEquipmentActions t={t} disabled={browsingLocked()} onChoose={chooseCustom} />
      </If>
      <If when={!movePath()}>
        <Field label={t('equipment.searchThisFolderByNameBaseTypeModifierTagOrNote')}
          value={search()} onChange={changeSearch} disabled={browsingLocked()} />
        <Action label={t('equipment.clearEquipmentSearch')}
          disabled={browsingLocked() || !search()} onPress={() => changeSearch('')} />
      </If>
      <If when={!movePath()}>
        <EquipmentArchiveVisibility t={t} shown={showArchived()} locked={browsingLocked()} onToggle={toggleArchivedVisibility} />
        <If when={folderId()}>
          <Action label={t('equipment.moveFolderProgress')} disabled={browsingLocked()} onPress={() => startMove('folder')} />
        </If>
        <If when={!orderingFolders() && childFolders().length > 1}>
          <Action label={t('common.reorderFoldersProgress')}
            disabled={browsingLocked()} onPress={() => void startFolderOrder()} />
        </If>
      </If>
    </View>
    <If when={error()}><Caption value={t('equipment.couldNotReadEquipment')} /></If>
    <If when={searching()}><Caption value={t('common.searchingEquipmentProgress')} /></If>
    <If when={searchFailed()}><View style={row}>
      <Caption value={t('equipment.couldNotSearchThisEquipmentLibrary')} />
      <Action label={t('common.retrySearch')} disabled={browsingLocked()} onPress={() => library.set({ ...library() })} />
    </View></If>
    <If when={customStatus() === 'saved'}><Caption value={t('equipment.customEquipmentAdded')} /></If>
    <If when={customStatus() === 'existing'}><Caption value={t('equipment.thisCustomEquipmentAlreadyExistsKeptThe')} /></If>
    <If when={customStatus() === 'updated'}><Caption value={t('equipment.customEquipmentUpdated')} /></If>
    <If when={customStatus() === 'unchanged'}><Caption value={t('equipment.customEquipmentUnchanged')} /></If>
    <If when={archiveError()}><Caption value={t('equipment.couldNotChangeTheArchiveStatus')} /></If>
    <If when={moveStatus() === 'failed'}><Caption value={movingFolder() ? t('equipment.couldNotMoveTheFolder')
      : t('common.moveInterruptedCompletedItemsRemainMoved')} /></If>
    <If when={moveStatus() === 'moved'}><Caption value={t('common.equipmentMoved')} /></If>
    <If when={moveStatus() === 'folder-moved'}><Caption value={t('equipment.folderMoved')} /></If>
    <If when={movePath()}><Caption value={movingFolder() ? t('equipment.moveFolderLabel') + movingFolder()?.name
      : scope === 'custom' ? t('equipment.chooseADestinationInTheCustomEquipmentLibrary')
        : t('equipment.chooseADestinationInTheBuildEquipmentLibrary')} /></If>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <Action label={scope === 'custom' ? t('equipment.customEquipmentRoot')
        : t('equipment.buildEquipmentRoot')}
        disabled={browsingLocked() || !folderId()} selected={drag.hover() === 'root'} buttonRef={ref => drag.register('root', ref)}
        onPress={() => navigate([])} />
      <Action label={t('equipment.upOneFolder')}
        disabled={browsingLocked() || !folderId()} selected={drag.hover() === 'parent'} buttonRef={ref => drag.register('parent', ref)}
        onPress={() => navigate(visiblePath().slice(0, -1))} />
      <If when={!movePath() && !folderDraft() && !deleteCandidate() && !metadataDraft() && !orderingFolders()}>
        <Action label={t('equipment.newFolderProgress')} disabled={browsingLocked()}
          onPress={() => { folderError.set(false); folderDraft.set({ mode: 'create', id: crypto.randomUUID(), name: '' }) }} />
        <If when={folderId()}>
          <Action label={t('equipment.renameFolderProgress')} disabled={browsingLocked()}
            onPress={() => {
              const folder = path().at(-1)
              if (!folder) return
              folderError.set(false)
              folderDraft.set({ mode: 'rename', id: folder.id, name: folder.name })
            }} />
          <Action label={t('equipment.deleteFolderProgress')} disabled={browsingLocked()}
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
        <Field label={t('equipment.folderName')} value={folderDraft()?.name ?? ''}
          onChange={(name) => {
            const draft = folderDraft()
            if (draft) folderDraft.set({ ...draft, name })
            folderError.set(false)
          }} onSubmit={() => void saveFolder()} disabled={busy()} autoFocus />
        <Action label={renamingFolder() ? t('equipment.saveFolderName')
          : t('equipment.createFolder')} onPress={() => void saveFolder()}
          disabled={busy() || !folderDraft()?.name.trim()} />
        <Action label={renamingFolder() ? t('equipment.cancelFolderRename')
          : t('common.cancelFolderCreation')}
          disabled={busy()} onPress={() => folderDraft.set(null)} />
      </View>
      <If when={folderError()}>
        <Caption value={renamingFolder()
          ? t('equipment.couldNotRenameFolderCheckTheNameAndRetry')
          : t('equipment.couldNotCreateFolderCheckTheNameAndRetry')} />
      </If>
    </If>
    <If when={itemToDelete()}>
      <EquipmentDeleteConfirmation t={t} name={itemToDelete()?.name || itemToDelete()?.baseType || ''} scope={scope}
        locked={busy()} failed={deleteError()} onConfirm={() => void confirmDeletion()} onCancel={() => deleteCandidate.set(null)} />
    </If>
    <If when={deleteCandidate()?.kind === 'folder'}>
      <Caption value={t('equipment.deleteFolderLabel') + deleteCandidate()?.target.name} />
      <Caption value={t('equipment.directSubfoldersAndEquipmentAssignedToThis')} />
      <View style={row}>
        <Action label={t('equipment.confirmFolderDeletion')}
          disabled={busy()} onPress={() => void confirmDeletion()} />
        <Action label={t('equipment.cancelFolderDeletion')}
          disabled={busy()} onPress={() => deleteCandidate.set(null)} />
      </View>
      <If when={deleteError()}>
        <Caption value={t('equipment.couldNotDeleteFolder')} />
      </If>
    </If>
    <If when={sourceToRemove()}>
      <Caption value={t('equipment.removeSourceFromLabel')
        + (sourceToRemove()?.target.name || sourceToRemove()?.target.baseType || '')} />
      <Caption value={sourceRemovalLabel()} />
      <Caption value={t('equipment.onlyThisSourceIsRemovedTheEquipmentAnd')} />
      <View style={row}>
        <Action label={t('equipment.confirmSourceRemoval')}
          disabled={busy()} onPress={() => void confirmDeletion()} />
        <Action label={t('equipment.cancelSourceRemoval')}
          disabled={busy()} onPress={() => deleteCandidate.set(null)} />
      </View>
      <If when={deleteError()}><Caption value={t('equipment.couldNotRemoveTheSource')} /></If>
    </If>
    <If when={!customDraft() && !orderingFolders() && !movePath() && !loading() && !error() && !searching() && !searchFailed() && !matchingItems().length && (query() || !childFolders().length)}>
      <Caption value={query() ? t('equipment.noMatchingEquipmentInThisFolder')
        : folderItems().length ? t('equipment.noUnarchivedEquipmentInThisFolder') : folderId()
        ? t('equipment.thisFolderIsEmpty')
        : scope === 'build' ? t('equipment.noEquipmentFromBuildsRestoreABackupToAddItems')
        : t('equipment.noCustomEquipmentPasteGameOrPoBItemTextOr')} />
    </If>
    <If when={!customDraft() && !orderingFolders() && (childFolders().length > 0 || gridItems().length > 0)}>
      <If when={!movePath() && gridItems().length > 0}><Caption value={t('common.ctrlClickToSelectMultipleShiftClickSelectsARange')} /></If>
      <If when={!movePath() && gridItems().length > 0 && (childFolders().length > 0 || path().length > 0)}>
        <Caption value={t('common.dragTheCardHandleOntoAFolderTheRootOrThe')} />
      </If>
      <If when={!movePath() && selectedIds().length > 1}><Caption value={t('common.selectedEquipmentLabel') + selectedIds().length} /></If>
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
          <EquipmentGrid t={t} label={t('equipment.equipmentGrid')} items={gridItems()} readHint={(id) => readLocalEquipmentHint(t, scope, id)}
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
        ? t('equipment.editThePoBItemTextThenPreviewAndSaveYourChanges')
        : t('equipment.pasteGameOrPoBItemTextAndPreviewItBefore')} />
      <View>
        <Field label={t('equipment.gamePoBItemText')} value={customDraft()!.raw}
          onChange={changeCustomText} disabled={busy()} multiline autoFocus />
      </View>
      <View style={row}>
        <Action label={t('equipment.previewCustomEquipment')}
          disabled={busy() || !customDraft()!.raw.trim()} onPress={() => void previewCustomEquipment()} />
        <Action label={editingCustom()
          ? t('equipment.saveEquipmentChanges')
          : t('equipment.saveCustomEquipment')}
          disabled={busy() || !customDraft()!.preview} onPress={() => void saveCustomEquipment()} />
        <Action label={editingCustom()
          ? t('equipment.cancelEquipmentEditing')
          : t('equipment.cancelCustomEquipment')}
          disabled={busy()} onPress={() => { customDraft.set(null); customError.set('') }} />
      </View>
      <If when={customError()}>
        <Caption value={(editingCustom()
          ? t('equipment.couldNotEditEquipmentLabel')
          : t('equipment.couldNotImportEquipmentLabel')) + customError()} />
      </If>
      <If when={customDraft()!.preview !== null}>
        <Caption value={t('equipment.pobPreviewLabel')
          + (customDraft()!.preview!.summary.name || customDraft()!.preview!.summary.baseType)} />
        <Scroll style={{ flex: 1 }}><Caption value={customDraft()!.preview!.raw} /></Scroll>
      </If>
    </If>
    <If when={orderingFolders()}>
      <FolderOrder t={t} folders={childFolders()} locked={busy()} onSave={saveFolderOrder} onCancel={() => orderingFolders.set(false)} />
    </If>
    <If when={movePath()}>
      <If when={(moveDraft()?.ids?.length ?? 0) > 1}><Caption value={t('common.equipmentRemainingToMoveLabel') + moveDraft()!.ids!.length} /></If>
      <If when={folderMoveLoops()}><Caption value={t('equipment.aFolderCannotBeMovedIntoItselfOrOneOfIts')} /></If>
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
      <Caption value={marketText(t, detail()?.summary.baseType) + ' · ' + marketText(t, detail()?.summary.rarity)} />
      <View style={row}>
        <EquipmentMoveAction t={t} locked={browsingLocked()} onStart={() => startMove('item')} />
        <If when={scope === 'custom'}>
          <Action label={t('equipment.editPoBItemTextProgress')}
            disabled={browsingLocked() || !detail()?.fingerprint} onPress={startCustomEdit} />
        </If>
        <EquipmentTagActions t={t} tags={detail()?.tags ?? []} locked={browsingLocked()} onEdit={() => editMetadata('tags')} />
        <EquipmentNoteAction t={t} locked={browsingLocked()} onEdit={() => editMetadata('note')} />
        <EquipmentSimilarSearchAction t={t} locked={browsingLocked() || !detail()?.raw} onOpen={() => {
          const text = detail()?.raw
          if (text && !browsingLocked()) props.onFindSimilar(text)
        }} />
        <If when={!!props.onPrice}>
          <Action label={t('common.priceCheck')} disabled={browsingLocked() || !detail()?.raw}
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
        <If when={scope === 'custom'}><Caption value={t('equipment.sourceManual')} /></If>
        <If when={detail()?.note}>
          <Caption value={t('equipment.equipmentNote')} />
          <Caption value={detail()?.note ?? ''} />
        </If>
        <Caption value={t('equipment.originalPobItemText')} />
        <Caption value={detail()?.raw ?? ''} />
        {(detail()?.sources ?? []).map((source) => <View style={{ gap: 4 }}>
          <Caption value={sourceBuildLabel(t, source)} />
          <Caption value={sourceReferenceLabel(t, source.reference)} />
          <View style={row}>
            {source.buildName !== null && !!props.onOpenBuild && <EquipmentOpenSourceAction t={t} name={source.buildName}
              locked={browsingLocked()} onOpen={() => props.onOpenBuild?.(source.reference.buildId)} />}
            <If when={canRemoveSource()} else={<Caption value={t('equipment.keepAtLeastOneSource')} />}>
              <Action label={t('equipment.removeSourceLabel') + sourceReferenceLabel(t, source.reference)} disabled={browsingLocked()}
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
