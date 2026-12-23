import { hasClipboardRuneTag } from '../src/engine/clipboardRunes.js'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type {
  EquipmentLibraryEntry,
  EquipmentCollectionRoot,
  EquipmentLibraryFilter,
  EquipmentLibraryFolder,
  EquipmentLibraryFolderInput,
  EquipmentLibraryFolderPatch,
  EquipmentLibraryMetadataPatch,
  EquipmentLibraryMoveInput,
  EquipmentLibraryMoveResult,
  EquipmentLibrarySidebarSnapshot,
  EquipmentLibrarySource,
  CanonicalEquipmentItem,
  CanonicalItemView,
  LibraryItemSnapshot,
  LibraryTreeScope,
  MarketFavoriteState,
  MarketRealm,
  SavedMarketSearch,
  SavedMarketSearchRecordInput,
  SavedMarketSearchPatch,
} from '../src/types/market.js'
import type { NormalizedPobItem, PobItemBridge } from './pobItemBridge.js'
import { marketAffixToPobText, repairMarketPobRaw } from './marketPobAffix.js'
import { createSearchQuerySnapshot, parseOfficialSearchUrl, withSearchSnapshot } from './marketSearch.js'

interface EquipmentLibraryFile {
  schemaVersion: 3
  entries: PersistedEquipmentLibraryEntry[]
  unresolvedLegacyEntries?: unknown[]
  folders?: EquipmentLibraryFolder[]
  searches?: SavedMarketSearch[]
  selectedFolders?: Partial<Record<LibraryTreeScope, string>>
  updatedAt: string
}

type PersistedEquipmentLibraryEntry = Omit<EquipmentLibraryEntry, 'view'>

type V2EquipmentLibraryEntry = Omit<EquipmentLibraryEntry, 'schemaVersion' | 'collectionRoot' | 'view'> & {
  schemaVersion: 2
}

interface V2EquipmentLibraryFile {
  schemaVersion: 2
  entries: V2EquipmentLibraryEntry[]
  unresolvedLegacyEntries?: unknown[]
  folders?: Array<Omit<EquipmentLibraryFolder, 'collectionRoot'>>
  searches?: SavedMarketSearch[]
  selectedFolders?: Partial<Record<LibraryTreeScope, string>>
  updatedAt: string
}

interface LegacyEquipmentLibraryFile {
  schemaVersion: 1
  entries: LegacyEquipmentLibraryEntry[]
  folders?: EquipmentLibraryFolder[]
  searches?: SavedMarketSearch[]
  selectedFolders?: Partial<Record<LibraryTreeScope, string>>
}

type LegacyEquipmentLibraryEntry = Omit<EquipmentLibraryEntry, 'schemaVersion' | 'collectionRoot' | 'item' | 'view'> & {
  schemaVersion: 1
  item: LibraryItemSnapshot
}

export function collectionRootForSource(source: EquipmentLibrarySource): EquipmentCollectionRoot {
  if (source.kind === 'market-favorite') return 'market'
  if (source.kind === 'pob-import' || source.kind === 'equipment-favorite') return 'build'
  return 'custom'
}

function isCollectionRoot(value: unknown): value is EquipmentCollectionRoot {
  return value === 'market' || value === 'build' || value === 'custom'
}

const MAX_ENTRIES = 5_000
const MAX_TEXT = 100_000
const MAX_NOTE = 4_000
const MAX_TAGS = 32
const MAX_TAG_LENGTH = 64
const MAX_FOLDERS = 1_000
const MAX_MARKET_FOLDER_DEPTH = 3
const MAX_SEARCHES = 5_000

function librarySearchValues(entry: EquipmentLibraryEntry): string[] {
  const localizedViewValues = Object.values(entry.view.localized || {}).flatMap((localized) => [localized.name, localized.baseType])
  const localizedModifierValues = entry.view.modifiers.flatMap((modifier) => Object.values(modifier.localized || {}))
  const sourceDisplayValues = entry.sources.flatMap((source) => source.display
    ? [source.display.name, source.display.baseType, ...(source.display.modifiers || [])]
    : [])
  return [
    entry.view.name,
    entry.view.baseType,
    ...entry.view.modifiers.map((modifier) => modifier.text),
    ...localizedViewValues,
    ...localizedModifierValues,
    ...sourceDisplayValues,
    entry.folder,
    entry.note,
    ...entry.tags,
  ].filter((value): value is string => Boolean(value))
}

function normalizeText(value: string | undefined, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim()
  if (!normalized) return undefined
  return normalized.slice(0, maxLength)
}

function nextUpdatedAt(previous: string): string {
  const now = Date.now()
  const previousMs = Date.parse(previous)
  return new Date(Math.max(now, Number.isFinite(previousMs) ? previousMs + 1 : now)).toISOString()
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) return []
  return [...new Set(tags.map((tag) => normalizeText(tag, MAX_TAG_LENGTH)).filter((tag): tag is string => !!tag))].slice(0, MAX_TAGS)
}

export function fingerprintLibraryItem(item: CanonicalEquipmentItem): string {
  return createHash('sha256').update(item.raw.replace(/\r\n/g, '\n').trim()).digest('hex')
}

export function marketSourceKey(realm: MarketRealm, listingId: string): string {
  return `market:${realm}:${listingId}`
}

export function equipmentSourceKey(buildId: string, equipmentSetId: string, itemId: string): string {
  return `equipment:${buildId}:${equipmentSetId}:${itemId}`
}

export function pobSourceKey(buildId: string, pobItemId: string): string {
  return `pob:${buildId}:${pobItemId}`
}

function isLegacyLibraryItem(value: unknown): value is LibraryItemSnapshot {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<LibraryItemSnapshot>
  return typeof item.rarity === 'string'
    && typeof item.name === 'string'
    && typeof item.baseType === 'string'
    && Array.isArray(item.modifiers)
    && item.modifiers.length <= 128
}

function isLegacyLibraryEntry(value: unknown): value is LegacyEquipmentLibraryEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<LegacyEquipmentLibraryEntry>
  return entry.schemaVersion === 1
    && typeof entry.id === 'string'
    && typeof entry.fingerprint === 'string'
    && isLegacyLibraryItem(entry.item)
    && Array.isArray(entry.sources)
    && Array.isArray(entry.tags)
    && typeof entry.archived === 'boolean'
    && typeof entry.createdAt === 'string'
    && typeof entry.updatedAt === 'string'
}

function isCanonicalItem(value: unknown): value is CanonicalEquipmentItem {
  const item = value as Partial<CanonicalEquipmentItem> | null
  return !!item && item.format === 'pob2-item' && typeof item.raw === 'string' && item.raw.length > 0 && item.raw.length <= MAX_TEXT
}

function deriveItemView(item: CanonicalEquipmentItem): CanonicalItemView {
  const lines = item.raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const rarity = lines[0]?.replace(/^Rarity:\s*/i, '') || 'NORMAL'
  const metadata = /^(?:Unique ID|League|Unreleased|Crafted|Prefix|Suffix|Catalyst|CatalystQuality|Cluster Jewel|Talisman Tier|Item Level|Quality|Sockets|Rune|LevelReq|Radius|Limited to|Requires Class|Implicits):/i
  const title = lines[1] || 'Unknown item'
  const baseType = lines[2] && !metadata.test(lines[2]) ? lines[2] : title
  const value = (label: string) => Number(lines.find((line) => line.startsWith(label))?.slice(label.length).trim())
  const stat = (key: string, label: string) => {
    const raw = lines.find((line) => line.startsWith(label))?.slice(label.length).trim()
    return raw ? { key, values: [raw] } : undefined
  }
  const implicitAt = lines.findIndex((line) => /^Implicits:\s*\d+/i.test(line))
  const implicitCount = implicitAt >= 0 ? Number(lines[implicitAt].match(/\d+/)?.[0] || 0) : 0
  const modifierLines = implicitAt >= 0 ? lines.slice(implicitAt + 1).filter((line) => !/^(?:Mirrored|Sanctified|Twice Corrupted|Corrupted)$/i.test(line)) : []
  const supportByGroup = new Map<string, Array<{ text: string; supported: boolean }>>()
  for (const snapshot of Array.isArray(item.modifierSupport) ? item.modifierSupport : []) {
    const group = supportByGroup.get(snapshot.group) || []
    group.push({ text: snapshot.text, supported: snapshot.supported })
    supportByGroup.set(snapshot.group, group)
  }
  const supportCursor = new Map<string, number>()
  const supportFor = (group: string, text: string) => {
    const candidates = supportByGroup.get(group) || []
    const cursor = supportCursor.get(group) || 0
    const exactIndex = candidates.findIndex((candidate, index) => index >= cursor && candidate.text === text)
    const index = exactIndex >= 0 ? exactIndex : cursor
    supportCursor.set(group, index + 1)
    return candidates[index]
  }
  const properties = [
    stat('Armour', 'Armour:'),
    stat('Evasion', 'Evasion:'),
    stat('EnergyShield', 'Energy Shield:'),
    stat('Ward', 'Ward:'),
    stat('Spirit', 'Spirit:'),
    stat('CharmSlots', 'Charm Slots:'),
  ].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
  const requirements = [stat('Level', 'LevelReq:')].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
  const parserEvidence = item.parseEvidence?.modifiers || []
  const consumedEvidence = new Set<number>()
  const modifiers: CanonicalItemView['modifiers'] = modifierLines.map((rawLine, index) => {
    const tags = [...rawLine.matchAll(/\{([^}:,]+)(?::[^}]*)?\}/g)].map((match) => match[1].toLowerCase())
    if (hasClipboardRuneTag(rawLine)) tags.push('rune')
    const group = tags.includes('rune') ? 'rune' : tags.includes('enchant') ? 'enchant' : index < implicitCount ? 'implicit' : 'explicit'
    const text = rawLine.replace(/\{[^}]+\}/g, '').trim()
    const support = supportFor(group, text)
    const evidenceIndex = parserEvidence.findIndex((candidate, candidateIndex) => (
      !consumedEvidence.has(candidateIndex) && candidate.canonicalText === text && candidate.group === group
    ))
    const evidence = evidenceIndex >= 0 ? parserEvidence[evidenceIndex] : undefined
    if (evidenceIndex >= 0) consumedEvidence.add(evidenceIndex)
    return {
      id: `${group}-${index}`,
      displayOrder: index,
      group,
      sourceTags: evidence?.sourceTags || tags.filter((tag): tag is CanonicalItemView['modifiers'][number]['sourceTags'][number] => ['rune', 'enchant', 'implicit', 'explicit', 'fractured', 'crafted', 'desecrated', 'mutated', 'corrupted'].includes(tag)),
      text,
      ...(support ? { unsupported: !support.supported } : {}),
      ...(evidence ? { localized: { [evidence.original.locale]: evidence.original.displayText } } : {}),
      tradeStatIds: evidence?.queryStatId ? [evidence.queryStatId] : evidence?.candidateStatIds || [],
      ...(evidence?.currentValues[0] != null ? { tradeValue: evidence.currentValues[0] } : {}),
    }
  })
  if (Array.isArray(item.modifierSnapshots)) {
    modifiers.splice(0, modifiers.length, ...structuredClone(item.modifierSnapshots))
  }
  for (let index = 0; index < parserEvidence.length; index += 1) {
    if (consumedEvidence.has(index)) continue
    const evidence = parserEvidence[index]
    const projectedLines = evidence.canonicalText?.split('\n').map((line) => line.trim()).filter(Boolean) || []
    if (evidence.canonicalText && modifiers.some((modifier) => (
      modifier.text === evidence.canonicalText || projectedLines.includes(modifier.text)
    ))) continue
    modifiers.push({
      id: `unsupported-${evidence.displayOrder}`,
      displayOrder: modifiers.length,
      group: evidence.group,
      sourceTags: evidence.sourceTags,
      text: evidence.canonicalText || evidence.original.displayText,
      unsupported: true,
      localized: { [evidence.original.locale]: evidence.original.displayText },
      tradeStatIds: evidence.queryStatId ? [evidence.queryStatId] : evidence.candidateStatIds,
      ...(evidence.currentValues[0] != null ? { tradeValue: evidence.currentValues[0] } : {}),
    })
  }
  const sockets = lines.flatMap((line) => line.startsWith('Sockets:') ? [line.slice(8).trim()] : []).filter(Boolean).join(' ')
  return {
    rarity,
    name: title,
    baseType,
    ...(Number.isFinite(value('Item Level:')) ? { itemLevel: value('Item Level:') } : {}),
    ...(Number.isFinite(value('Quality:')) ? { quality: value('Quality:') } : {}),
    ...(sockets ? { sockets } : {}),
    ...(properties.length ? { properties } : {}),
    ...(requirements.length ? { requirements } : {}),
    normalizationKnown: Array.isArray(item.modifierSupport),
    corrupted: lines.some((line) => /^(?:Twice Corrupted|Corrupted)$/i.test(line)),
    identified: true,
    ...(item.tradeCategory ? { tradeCategory: item.tradeCategory } : {}),
    ...(item.itemClass ? { itemClass: item.itemClass } : {}),
    ...(item.itemClassOrigin ? { itemClassOrigin: item.itemClassOrigin } : {}),
    modifiers,
  }
}

function usableLocalizedText(value: string | undefined): string | undefined {
  if (!value || /(?:\?{2,}|\uFFFD)/u.test(value)) return undefined
  return value
}

function isPersistedLibraryEntry(value: unknown): value is PersistedEquipmentLibraryEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<PersistedEquipmentLibraryEntry>
  return entry.schemaVersion === 3 && typeof entry.id === 'string' && typeof entry.fingerprint === 'string'
    && isCanonicalItem(entry.item) && Array.isArray(entry.sources) && Array.isArray(entry.tags)
    && isCollectionRoot(entry.collectionRoot)
    && typeof entry.archived === 'boolean' && typeof entry.createdAt === 'string' && typeof entry.updatedAt === 'string'
}

function hydrateEntry(entry: PersistedEquipmentLibraryEntry): EquipmentLibraryEntry {
  const view = deriveItemView(entry.item)
  const displaySources = [...entry.sources].reverse().filter((source) => source.display)
  const iconDisplay = displaySources.find((source) => source.display?.iconUrl)?.display
  const localizedSource = displaySources.find((source) => source.display?.locale !== 'en' && source.display?.locale !== 'unknown')
  const localizedDisplay = localizedSource?.display
  if (iconDisplay?.iconUrl) view.iconUrl = iconDisplay.iconUrl
  if (localizedDisplay) {
    const { locale } = localizedDisplay
    const localizedName = usableLocalizedText(localizedDisplay.name)
    const localizedBaseType = usableLocalizedText(localizedDisplay.baseType)
    if (localizedName || localizedBaseType) {
      view.localized = {
        [locale]: {
          name: localizedName || view.name,
          baseType: localizedBaseType || view.baseType,
        },
      }
    }
    // Official display order can differ from PoB's rebuilt rune order.
    // Legacy entries without per-modifier translations can use their display
    // array when there are no rune rows to reorder.
    const aligned = localizedSource.kind !== 'market-favorite' || !view.modifiers.some((modifier) => (
      modifier.group === 'rune' || modifier.localized?.[locale]
    ))
    if (aligned && localizedDisplay.modifiers?.length === view.modifiers.length) {
      localizedDisplay.modifiers.forEach((text, index) => {
        const modifier = view.modifiers[index]
        const usable = usableLocalizedText(text)
        if (usable && usable !== modifier.text && !usableLocalizedText(modifier.localized?.[locale])) {
          modifier.localized = { ...modifier.localized, [locale]: usable }
        }
      })
    }
  }
  return { ...entry, view }
}

export class EquipmentLibraryRepository {
  private entries: EquipmentLibraryEntry[] = []
  private folders: EquipmentLibraryFolder[] = []
  private searches: SavedMarketSearch[] = []
  private selectedFolders: Partial<Record<LibraryTreeScope, string>> = {}
  private unresolvedLegacyEntries: unknown[] = []

  constructor(private readonly filePath: string, private readonly legacyFilePath?: string) {
    this.load()
  }

  list(filter: EquipmentLibraryFilter = {}): EquipmentLibraryEntry[] {
    const query = filter.query?.trim().toLocaleLowerCase()
    return this.entries
      .filter((entry) => filter.includeArchived || !entry.archived)
      .filter((entry) => !filter.realm || entry.sources.some((source) => 'realm' in source && source.realm === filter.realm))
      .filter((entry) => !filter.sourceKind || filter.sourceKind === 'all' || entry.sources.some((source) => source.kind === filter.sourceKind))
      .filter((entry) => !filter.collectionRoot || entry.collectionRoot === filter.collectionRoot)
      .filter((entry) => filter.folderId === undefined || entry.folderId === (filter.folderId || undefined))
      .filter((entry) => !query || [...librarySearchValues(entry), this.folderName(entry.folderId)]
        .some((value) => value?.toLocaleLowerCase().includes(query)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((entry) => structuredClone(entry))
  }

  get(id: string): EquipmentLibraryEntry | undefined {
    const entry = this.entries.find((candidate) => candidate.id === id)
    return entry ? structuredClone(entry) : undefined
  }

  upsert(
    normalized: NormalizedPobItem,
    source: EquipmentLibrarySource,
    target: { collectionRoot?: EquipmentCollectionRoot; folderId?: string } = {},
  ): EquipmentLibraryEntry {
    if (!isCanonicalItem(normalized.item)) throw new Error('Invalid canonical equipment item')
    normalized.item.modifierSnapshots = structuredClone(normalized.view.modifiers)
    const fingerprint = fingerprintLibraryItem(normalized.item)
    const now = new Date().toISOString()
    let entry = this.entries.find((candidate) => candidate.sources.some((existing) => existing.sourceKey === source.sourceKey))
    const collectionRoot = target.collectionRoot || collectionRootForSource(source)
    const selectedFolder = collectionRoot === 'market' && this.selectedFolders.items
      ? this.folders.find((folder) => folder.id === this.selectedFolders.items && folder.scope === 'items' && folder.collectionRoot === collectionRoot)
      : undefined
    const folderId = target.folderId || selectedFolder?.id
    if (folderId) this.requireFolder(folderId, 'items', collectionRoot)

    if (entry) {
      entry.item = structuredClone(normalized.item)
      entry.view = structuredClone(normalized.view)
      entry.fingerprint = fingerprint
      entry.collectionRoot = collectionRoot
      if (folderId) entry.folderId = folderId
      else {
        const currentFolderId = entry.folderId
        if (currentFolderId && this.folders.find((folder) => folder.id === currentFolderId)?.collectionRoot !== collectionRoot) entry.folderId = undefined
      }
      const sourceIndex = entry.sources.findIndex((existing) => existing.sourceKey === source.sourceKey)
      if (sourceIndex >= 0) entry.sources[sourceIndex] = structuredClone(source)
      else entry.sources.push(structuredClone(source))
      entry.updatedAt = now
    } else {
      if (this.entries.length >= MAX_ENTRIES) throw new Error('Equipment library limit reached')
      entry = {
        schemaVersion: 3,
        id: randomUUID(),
        fingerprint,
        item: structuredClone(normalized.item),
        view: structuredClone(normalized.view),
        sources: [structuredClone(source)],
        collectionRoot,
        ...(folderId ? { folderId } : {}),
        tags: [],
        archived: false,
        createdAt: now,
        updatedAt: now,
      }
      this.entries.push(entry)
    }

    this.save()
    return structuredClone(entry)
  }

  removeSource(sourceKey: string): { removedEntryId?: string; entry?: EquipmentLibraryEntry } {
    const entry = this.entries.find((candidate) => candidate.sources.some((source) => source.sourceKey === sourceKey))
    if (!entry) return {}
    entry.sources = entry.sources.filter((source) => source.sourceKey !== sourceKey)
    if (!entry.sources.length) {
      this.entries = this.entries.filter((candidate) => candidate.id !== entry.id)
      this.save()
      return { removedEntryId: entry.id }
    }
    entry.updatedAt = new Date().toISOString()
    this.save()
    return { entry: structuredClone(entry) }
  }

  delete(id: string): boolean {
    const before = this.entries.length
    this.entries = this.entries.filter((entry) => entry.id !== id)
    if (this.entries.length === before) return false
    this.save()
    return true
  }

  deleteMany(ids: string[]): number {
    const selectedIds = new Set(ids)
    if (!selectedIds.size) return 0
    const before = this.entries.length
    this.entries = this.entries.filter((entry) => !selectedIds.has(entry.id))
    const deleted = before - this.entries.length
    if (deleted) this.save()
    return deleted
  }

  updateMetadata(patch: EquipmentLibraryMetadataPatch): EquipmentLibraryEntry {
    const entry = this.entries.find((candidate) => candidate.id === patch.id)
    if (!entry) throw new Error('Equipment library entry not found')
    if (patch.collectionRoot) {
      if (patch.collectionRoot !== entry.collectionRoot) throw new Error('Equipment source root cannot be changed by metadata update')
      entry.collectionRoot = patch.collectionRoot
      if (entry.folderId && this.folders.find((folder) => folder.id === entry.folderId)?.collectionRoot !== patch.collectionRoot) entry.folderId = undefined
    }
    if ('folderId' in patch) {
      if (patch.folderId == null) entry.folderId = undefined
      else {
        this.requireFolder(patch.folderId, 'items', entry.collectionRoot)
        entry.folderId = patch.folderId
      }
      entry.folder = undefined
    }
    if ('folder' in patch) entry.folder = normalizeText(patch.folder, 120)
    if ('note' in patch) entry.note = normalizeText(patch.note, MAX_NOTE)
    if ('tags' in patch) entry.tags = normalizeTags(patch.tags)
    if (typeof patch.archived === 'boolean') entry.archived = patch.archived
    entry.updatedAt = new Date().toISOString()
    this.save()
    return structuredClone(entry)
  }

  moveEquipment(input: EquipmentLibraryMoveInput): EquipmentLibraryMoveResult {
    const entryIds = [...new Set(input.entryIds)]
    if (!entryIds.length) throw new Error('At least one equipment library entry is required')
    if (entryIds.length > MAX_ENTRIES) throw new Error('Too many equipment library entries')
    const entries = entryIds.map((id) => {
      const entry = this.entries.find((candidate) => candidate.id === id)
      if (!entry) throw new Error('Equipment library entry not found')
      return entry
    })
    const roots = new Set(entries.map((entry) => entry.collectionRoot))
    if (roots.size !== 1) throw new Error('Equipment from different source roots cannot be moved together')
    const collectionRoot = entries[0].collectionRoot
    if (input.targetFolderId) this.requireFolder(input.targetFolderId, 'items', collectionRoot)
    const targetFolderId = input.targetFolderId || undefined
    const changed = entries.some((entry) => entry.folderId !== targetFolderId)
    if (changed) {
      for (const entry of entries) {
        entry.folderId = targetFolderId
        entry.folder = undefined
        entry.updatedAt = nextUpdatedAt(entry.updatedAt)
      }
      this.save()
    }
    return { movedIds: entryIds, collectionRoot, ...(targetFolderId ? { targetFolderId } : {}) }
  }

  updateItem(id: string, normalized: NormalizedPobItem, options: { touchUpdatedAt?: boolean } = {}): EquipmentLibraryEntry {
    if (!isCanonicalItem(normalized.item)) throw new Error('Invalid canonical equipment item')
    normalized.item.modifierSnapshots = structuredClone(normalized.view.modifiers)
    const entry = this.entries.find((candidate) => candidate.id === id)
    if (!entry) throw new Error('Equipment library entry not found')
    entry.item = structuredClone(normalized.item)
    entry.view = structuredClone(normalized.view)
    entry.fingerprint = fingerprintLibraryItem(normalized.item)
    if (options.touchUpdatedAt !== false) entry.updatedAt = new Date().toISOString()
    this.save()
    return structuredClone(entry)
  }

  marketStates(realm: MarketRealm, listingIds: string[]): MarketFavoriteState[] {
    const active = new Set(this.entries.flatMap((entry) => entry.sources.flatMap((source) => (
      source.kind === 'market-favorite' && source.realm === realm ? [source.listingId] : []
    ))))
    return [...new Set(listingIds)].slice(0, 250).map((listingId) => ({ listingId, active: active.has(listingId) }))
  }

  count(): number {
    return this.entries.length
  }

  exportData(): unknown {
    const file: EquipmentLibraryFile = {
      schemaVersion: 3,
      entries: this.entries.map(({ view: _view, ...entry }) => entry),
      ...(this.unresolvedLegacyEntries.length ? { unresolvedLegacyEntries: this.unresolvedLegacyEntries } : {}),
      folders: this.folders,
      searches: this.searches,
      selectedFolders: this.selectedFolders,
      updatedAt: new Date().toISOString(),
    }
    return structuredClone(file)
  }

  restoreData(value: unknown): void {
    if (!value || typeof value !== 'object' || (value as { schemaVersion?: unknown }).schemaVersion !== 3
      || !Array.isArray((value as { entries?: unknown }).entries)) {
      throw new Error('Unsupported equipment library backup schema')
    }
    const previous = {
      entries: this.entries,
      folders: this.folders,
      searches: this.searches,
      selectedFolders: this.selectedFolders,
      unresolvedLegacyEntries: this.unresolvedLegacyEntries,
    }
    try {
      this.entries = []
      this.folders = []
      this.searches = []
      this.selectedFolders = {}
      this.unresolvedLegacyEntries = []
      this.loadPayload(value)
      this.save()
    } catch (error) {
      this.entries = previous.entries
      this.folders = previous.folders
      this.searches = previous.searches
      this.selectedFolders = previous.selectedFolders
      this.unresolvedLegacyEntries = previous.unresolvedLegacyEntries
      throw error
    }
  }

  sidebarSnapshot(): EquipmentLibrarySidebarSnapshot {
    return structuredClone({
      folders: [...this.folders].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt)),
      searches: [...this.searches].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt)),
      ...(this.selectedFolders.items ? { selectedItemFolderId: this.selectedFolders.items } : {}),
      ...(this.selectedFolders.searches ? { selectedSearchFolderId: this.selectedFolders.searches } : {}),
    })
  }

  createFolder(input: EquipmentLibraryFolderInput): EquipmentLibraryFolder {
    if (this.folders.length >= MAX_FOLDERS) throw new Error('Equipment library folder limit reached')
    const name = normalizeText(input.name, 120)
    if (!name) throw new Error('Folder name is required')
    if (input.scope !== 'items' && input.scope !== 'searches') throw new Error('Invalid folder scope')
    if (input.scope === 'items' && !isCollectionRoot(input.collectionRoot)) throw new Error('Equipment folder root is required')
    if (input.scope === 'searches' && input.collectionRoot) throw new Error('Search folders cannot use an equipment root')
    if (input.parentId) this.requireFolder(input.parentId, input.scope, input.collectionRoot)
    if (input.scope === 'items' && input.collectionRoot === 'market'
      && this.folderDepth(input.parentId) + 1 > MAX_MARKET_FOLDER_DEPTH) {
      throw new Error('Market favorite folders support up to three levels')
    }
    const now = new Date().toISOString()
    const folder: EquipmentLibraryFolder = {
      id: randomUUID(), scope: input.scope, name,
      ...(input.collectionRoot ? { collectionRoot: input.collectionRoot } : {}),
      ...(input.parentId ? { parentId: input.parentId } : {}),
      sortOrder: this.siblingFolders(input.scope, input.parentId, input.collectionRoot).length,
      expanded: true, createdAt: now, updatedAt: now,
    }
    this.folders.push(folder)
    if (input.scope === 'searches') this.selectedFolders.searches = folder.id
    this.save()
    return structuredClone(folder)
  }

  updateFolder(patch: EquipmentLibraryFolderPatch): EquipmentLibraryFolder {
    const folder = this.folders.find((candidate) => candidate.id === patch.id)
    if (!folder) throw new Error('Equipment library folder not found')
    const previousParentId = folder.parentId
    if ('name' in patch) {
      const name = normalizeText(patch.name, 120)
      if (!name) throw new Error('Folder name is required')
      folder.name = name
    }
    if ('parentId' in patch) {
      if (patch.parentId == null) folder.parentId = undefined
      else {
        const parent = this.requireFolder(patch.parentId, folder.scope, folder.collectionRoot)
        if (parent.id === folder.id || this.descendantFolderIds(folder.id).has(parent.id)) throw new Error('A folder cannot be moved into itself')
        if (folder.scope === 'items' && folder.collectionRoot === 'market'
          && this.folderDepth(parent.id) + this.folderSubtreeHeight(folder.id) > MAX_MARKET_FOLDER_DEPTH) {
          throw new Error('Market favorite folders support up to three levels')
        }
        folder.parentId = parent.id
      }
    }
    if ('beforeId' in patch || previousParentId !== folder.parentId) {
      this.placeFolder(folder, patch.beforeId)
      if (previousParentId !== folder.parentId) this.normalizeSiblingOrder(folder.scope, previousParentId, folder.collectionRoot)
    }
    if (typeof patch.expanded === 'boolean') folder.expanded = patch.expanded
    folder.updatedAt = new Date().toISOString()
    this.save()
    return structuredClone(folder)
  }

  deleteFolder(id: string): boolean {
    const folder = this.folders.find((candidate) => candidate.id === id)
    if (!folder) return false
    this.folders = this.folders.filter((candidate) => candidate.id !== id)
    for (const child of this.folders) {
      if (child.parentId === id) child.parentId = folder.parentId
    }
    for (const entry of this.entries) {
      if (entry.folderId === id) entry.folderId = folder.parentId
    }
    for (const search of this.searches) {
      if (search.folderId === id) search.folderId = folder.parentId
    }
    this.normalizeSearchOrder(id)
    this.normalizeSearchOrder(folder.parentId)
    if (this.selectedFolders[folder.scope] === id) {
      if (folder.parentId) this.selectedFolders[folder.scope] = folder.parentId
      else delete this.selectedFolders[folder.scope]
    }
    this.normalizeSiblingOrder(folder.scope, folder.parentId, folder.collectionRoot)
    this.save()
    return true
  }

  selectFolder(scope: LibraryTreeScope, folderId?: string): EquipmentLibrarySidebarSnapshot {
    if (scope !== 'items' && scope !== 'searches') throw new Error('Invalid folder scope')
    if (folderId) {
      this.requireFolder(folderId, scope)
      this.selectedFolders[scope] = folderId
    } else delete this.selectedFolders[scope]
    this.save()
    return this.sidebarSnapshot()
  }

  private findMatchingSearch(input: Pick<SavedMarketSearchRecordInput, 'realm' | 'leagueId' | 'searchCode' | 'querySnapshot'>): SavedMarketSearch | undefined {
    const candidates = this.searches.filter((search) => search.realm === input.realm && search.leagueId === input.leagueId)
    return candidates.find((search) => search.searchCode === input.searchCode)
      ?? (input.querySnapshot && candidates.find((search) => search.querySnapshot?.hash === input.querySnapshot?.hash))
  }

  saveSearch(input: SavedMarketSearchRecordInput): SavedMarketSearch {
    const name = normalizeText(input.name, 160) || 'Saved search'
    const note = normalizeText(input.note, MAX_NOTE)
    if (input.folderId) this.requireFolder(input.folderId, 'searches')
    const match = this.findMatchingSearch(input)
    const exact = match?.searchCode === input.searchCode ? match : undefined
    if (exact) {
      if (input.querySnapshot && (exact.querySnapshot?.hash !== input.querySnapshot.hash || exact.validity !== 'valid')) {
        exact.captureSource = input.captureSource
        exact.querySnapshot = structuredClone(input.querySnapshot)
        exact.validity = 'valid'
        exact.checkedAt = new Date().toISOString()
        exact.updatedAt = exact.checkedAt
        this.save()
      }
      return structuredClone(exact)
    }
    const sameQuery = match
    if (sameQuery) {
      Object.assign(sameQuery, {
        leagueId: input.leagueId,
        searchCode: input.searchCode,
        canonicalUrl: input.canonicalUrl,
        captureSource: input.captureSource,
        querySnapshot: structuredClone(input.querySnapshot),
        validity: 'valid' as const,
        checkedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      this.save()
      return structuredClone(sameQuery)
    }
    if (this.searches.length >= MAX_SEARCHES) throw new Error('Saved search limit reached')
    const now = new Date().toISOString()
    const folderId = input.folderId || this.selectedFolders.searches
    const search: SavedMarketSearch = {
      id: randomUUID(), realm: input.realm, leagueId: input.leagueId, searchCode: input.searchCode,
      canonicalUrl: input.canonicalUrl, captureSource: input.captureSource,
      ...(input.querySnapshot ? { querySnapshot: structuredClone(input.querySnapshot) } : {}),
      validity: 'valid', checkedAt: now, name,
      ...(note ? { note } : {}),
      ...(folderId ? { folderId } : {}),
      sortOrder: this.siblingSearches(folderId).length,
      monitorStatus: 'saved', monitorPriority: 'normal', monitorStatusChangedAt: now,
      createdAt: now, updatedAt: now,
    }
    this.searches.push(search)
    this.save()
    return structuredClone(search)
  }

  updateSearch(patch: SavedMarketSearchPatch): SavedMarketSearch {
    const search = this.searches.find((candidate) => candidate.id === patch.id)
    if (!search) throw new Error('Saved search not found')
    if ('name' in patch) search.name = normalizeText(patch.name, 160) || search.name
    if ('note' in patch) search.note = normalizeText(patch.note, MAX_NOTE)
    if ('folderId' in patch) {
      const previousFolderId = search.folderId
      if (patch.folderId == null) search.folderId = undefined
      else {
        this.requireFolder(patch.folderId, 'searches')
        search.folderId = patch.folderId
      }
      if (previousFolderId !== search.folderId) {
        this.placeSearch(search, patch.beforeId)
        this.normalizeSearchOrder(previousFolderId)
      } else if ('beforeId' in patch) this.placeSearch(search, patch.beforeId)
    } else if ('beforeId' in patch) {
      this.placeSearch(search, patch.beforeId)
    }
    if (patch.monitorStatus && ['saved', 'armed', 'paused', 'completed'].includes(patch.monitorStatus)) {
      if (patch.monitorStatus === 'armed' && (search.validity === 'invalid' || !search.leagueId || !search.searchCode)) {
        throw new Error('Invalid searches cannot be monitored')
      }
      if (search.monitorStatus !== patch.monitorStatus) search.monitorStatusChangedAt = new Date().toISOString()
      search.monitorStatus = patch.monitorStatus
    }
    if (patch.monitorPriority && ['high', 'normal', 'low'].includes(patch.monitorPriority)) search.monitorPriority = patch.monitorPriority
    search.updatedAt = nextUpdatedAt(search.updatedAt)
    this.save()
    return structuredClone(search)
  }

  replaceSearchReference(id: string, input: SavedMarketSearchRecordInput): SavedMarketSearch {
    const search = this.searches.find((candidate) => candidate.id === id)
    if (!search) throw new Error('Saved search not found')
    const duplicate = this.searches.find((candidate) => candidate.id !== id && candidate.realm === input.realm
      && candidate.leagueId === input.leagueId && candidate.searchCode === input.searchCode)
    if (duplicate) throw new Error('This search is already saved')
    const now = new Date().toISOString()
    Object.assign(search, {
      realm: input.realm,
      leagueId: input.leagueId,
      searchCode: input.searchCode,
      canonicalUrl: input.canonicalUrl,
      captureSource: input.captureSource,
      querySnapshot: input.querySnapshot ? structuredClone(input.querySnapshot) : undefined,
      validity: 'valid' as const,
      checkedAt: now,
      updatedAt: now,
    })
    this.save()
    return structuredClone(search)
  }

  getSearch(id: string): SavedMarketSearch | undefined {
    const search = this.searches.find((candidate) => candidate.id === id)
    return search ? structuredClone(search) : undefined
  }

  deleteSearch(id: string): boolean {
    const search = this.searches.find((candidate) => candidate.id === id)
    if (!search) return false
    const before = this.searches.length
    this.searches = this.searches.filter((candidate) => candidate.id !== id)
    if (before === this.searches.length) return false
    this.normalizeSearchOrder(search.folderId)
    this.save()
    return true
  }

  async migrateLegacy(bridge: PobItemBridge): Promise<{ migrated: number; unresolved: number }> {
    if (existsSync(this.filePath) || !this.legacyFilePath || !existsSync(this.legacyFilePath)) {
      return { migrated: 0, unresolved: this.unresolvedLegacyEntries.length }
    }
    const raw = readFileSync(this.legacyFilePath, 'utf8')
    if (raw.length > 50_000_000) throw new Error('Legacy equipment library file is too large')
    const legacy = JSON.parse(raw) as Partial<LegacyEquipmentLibraryFile>
    if (legacy.schemaVersion !== 1 || !Array.isArray(legacy.entries)) throw new Error('Unsupported legacy equipment library schema')
    this.folders = Array.isArray(legacy.folders) ? legacy.folders.filter((folder) => this.isV2Folder(folder)).slice(0, MAX_FOLDERS).map((folder) => (
      folder.scope === 'items' ? { ...folder, collectionRoot: 'market' as const } : folder
    )) : []
    this.searches = Array.isArray(legacy.searches) ? legacy.searches.flatMap((search) => this.normalizeLoadedSearch(search)).slice(0, MAX_SEARCHES) : []
    this.selectedFolders = legacy.selectedFolders && typeof legacy.selectedFolders === 'object' ? legacy.selectedFolders : {}
    let migrated = 0
    this.unresolvedLegacyEntries = []
    for (const candidate of legacy.entries.slice(0, MAX_ENTRIES)) {
      if (!isLegacyLibraryEntry(candidate) || !candidate.item.rawText?.trim()) {
        this.unresolvedLegacyEntries.push(candidate)
        continue
      }
      try {
        const normalized = await bridge.normalize(candidate.item.rawText, {
          itemClass: candidate.item.itemClass,
          itemClassOrigin: candidate.item.itemClassOrigin,
          tradeCategory: candidate.item.tradeCategory,
          rarity: candidate.item.rarity,
          name: candidate.item.name,
          baseType: candidate.item.baseType,
          identified: candidate.item.identified,
        })
        this.entries.push({
          ...candidate,
          schemaVersion: 3,
          collectionRoot: candidate.sources[0] ? collectionRootForSource(candidate.sources[0]) : 'custom',
          fingerprint: fingerprintLibraryItem(normalized.item),
          item: normalized.item,
          view: {
            ...normalized.view,
            ...(candidate.item.iconUrl ? { iconUrl: candidate.item.iconUrl } : {}),
            ...(candidate.item.localized ? { localized: candidate.item.localized } : {}),
          },
        })
        migrated += 1
      } catch {
        this.unresolvedLegacyEntries.push(candidate)
      }
    }
    this.migrateLegacyFolders()
    const migrationBackup = `${this.legacyFilePath}.migration-backup.json`
    if (!existsSync(migrationBackup)) copyFileSync(this.legacyFilePath, migrationBackup)
    this.save()
    return { migrated, unresolved: this.unresolvedLegacyEntries.length }
  }

  async migrateTradeData(bridge: PobItemBridge): Promise<{ migrated: number; unresolved: number }> {
    const targetVersion = bridge.tradeDataVersion
    if (!targetVersion) return { migrated: 0, unresolved: 0 }
    let migrated = 0
    let unresolved = 0
    for (let index = 0; index < this.entries.length; index += 1) {
      const entry = this.entries[index]
      const isMarketItem = entry.sources.some((source) => source.kind === 'market-favorite')
      const statIdForText = (text: string): string | undefined => {
        const matches = entry.view.modifiers.filter((modifier) => modifier.text === text)
        return matches.length === 1 && matches[0].tradeStatIds.length === 1 ? matches[0].tradeStatIds[0] : undefined
      }
      const raw = isMarketItem ? repairMarketPobRaw(entry.item.raw, statIdForText) : entry.item.raw
      const repaired = raw !== entry.item.raw
      if (!repaired && entry.item.tradeDataVersion === targetVersion) continue
      try {
        const normalized = await bridge.normalize(raw, {
          itemClass: entry.item.itemClass,
          itemClassOrigin: entry.item.itemClassOrigin,
          tradeCategory: entry.item.tradeCategory,
          rarity: entry.view.rarity,
          name: entry.view.name,
          baseType: entry.view.baseType,
          identified: entry.view.identified,
        })
        normalized.view.iconUrl = entry.view.iconUrl
        normalized.view.localized = entry.view.localized
        normalized.view.modifiers.forEach((modifier, modifierIndex) => {
          const previous = entry.view.modifiers[modifierIndex]
          if (!previous) return
          const previousText = repaired ? marketAffixToPobText(previous.text, statIdForText(previous.text)) : previous.text
          if (previous.group !== modifier.group || previousText !== modifier.text) return
          modifier.localized = previous.localized
          modifier.affixKind = previous.affixKind
          modifier.tier = previous.tier
          if (!modifier.tradeStatIds.length) modifier.tradeStatIds = previous.tradeStatIds
        })
        const item = {
          ...entry.item,
          ...normalized.item,
          modifierSnapshots: structuredClone(normalized.view.modifiers),
        }
        this.entries[index] = {
          ...entry,
          fingerprint: fingerprintLibraryItem(item),
          item,
          view: normalized.view,
        }
        migrated += 1
      } catch {
        unresolved += 1
      }
    }
    if (migrated) this.save()
    return { migrated, unresolved }
  }

  async repairCorruptedMarketTitles(
    bridge: PobItemBridge,
    translateCnItem: (value: string) => string | undefined,
  ): Promise<number> {
    let repaired = 0
    for (let index = 0; index < this.entries.length; index += 1) {
      const entry = this.entries[index]
      const lines = entry.item.raw.replace(/\r\n/g, '\n').split('\n')
      if (!/^Rarity:\s*(?:RARE|UNIQUE)$/i.test(lines[0] || '') || !/[?\ufffd]/.test(lines[1] || '') || !lines[2]) continue
      const display = [...entry.sources].reverse().find((source) => source.kind === 'market-favorite' && source.display?.locale === 'zh-CN')?.display
      const translatedName = display?.name ? translateCnItem(display.name) : undefined
      if (!translatedName || /[\u3400-\u9fff?\ufffd]/.test(translatedName)) continue
      lines[1] = translatedName
      try {
        const normalized = await bridge.normalize(lines.join('\n'), {
          itemClass: entry.item.itemClass,
          itemClassOrigin: entry.item.itemClassOrigin,
          tradeCategory: entry.item.tradeCategory,
          rarity: entry.view.rarity,
          name: entry.view.name,
          baseType: entry.view.baseType,
          identified: entry.view.identified,
        })
        const persisted = {
          ...entry,
          item: normalized.item,
          fingerprint: fingerprintLibraryItem(normalized.item),
          updatedAt: new Date().toISOString(),
        }
        this.entries[index] = hydrateEntry(persisted)
        repaired += 1
      } catch {
        // Leave the original entry intact if PoB does not accept the repaired title.
      }
    }
    if (repaired) this.save()
    return repaired
  }

  enrichManualPresentation(
    toChinese: (value: string) => string | undefined,
    statToChinese: (value: string) => string | undefined,
    resolveIcon: (rarity: string, name: string, baseType: string) => string | undefined,
  ): number {
    let enriched = 0
    for (let index = 0; index < this.entries.length; index += 1) {
      const entry = this.entries[index]
      const manualSources = entry.sources.filter((source) => source.kind === 'manual')
      if (!manualSources.length) continue
      const canonicalView = deriveItemView(entry.item)
      const original = entry.view.localized?.['zh-CN']
      const name = usableLocalizedText(original?.name) || usableLocalizedText(toChinese(canonicalView.name))
      const baseType = usableLocalizedText(original?.baseType) || usableLocalizedText(toChinese(canonicalView.baseType))
      const modifiers = canonicalView.modifiers.map((modifier) => (
        usableLocalizedText(modifier.localized?.['zh-CN']) || usableLocalizedText(statToChinese(modifier.text)) || modifier.text
      ))
      const hasLocalizedText = !!name || !!baseType || modifiers.some((text, modifierIndex) => text !== canonicalView.modifiers[modifierIndex].text)
      const iconUrl = resolveIcon(canonicalView.rarity, canonicalView.name, canonicalView.baseType)
      let changed = false
      for (const source of manualSources) {
        const display = {
          locale: hasLocalizedText ? 'zh-CN' as const : 'en' as const,
          name: name || canonicalView.name,
          baseType: baseType || canonicalView.baseType,
          ...(iconUrl ? { iconUrl } : {}),
          ...(hasLocalizedText ? { modifiers } : {}),
        }
        if (JSON.stringify(source.display) === JSON.stringify(display)) continue
        source.display = display
        source.updatedAt = new Date().toISOString()
        changed = true
      }
      if (changed) {
        this.entries[index] = hydrateEntry({ ...entry, updatedAt: new Date().toISOString() })
        enriched += 1
      }
    }
    if (enriched) this.save()
    return enriched
  }

  private load(): void {
    if (!existsSync(this.filePath)) return
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      if (raw.length > 50_000_000) throw new Error('Equipment library file is too large')
      const migrated = this.loadPayload(JSON.parse(raw))
      if (migrated) {
        const migrationBackup = `${this.filePath}.v2-migration-backup.json`
        if (!existsSync(migrationBackup)) copyFileSync(this.filePath, migrationBackup)
        this.save()
      }
    } catch {
      const backupPath = `${this.filePath}.backup.json`
      if (!existsSync(backupPath)) return
      try {
        this.loadPayload(JSON.parse(readFileSync(backupPath, 'utf8')))
      } catch {
        this.entries = []
      }
    }
  }

  private loadPayload(value: unknown): boolean {
    if (!value || typeof value !== 'object') throw new Error('Unsupported equipment library schema')
    const header = value as { schemaVersion?: unknown; entries?: unknown }
    if (!Array.isArray(header.entries)) throw new Error('Unsupported equipment library schema')
    if (header.schemaVersion === 2) {
      this.migrateV2(value as V2EquipmentLibraryFile)
      return true
    }
    if (header.schemaVersion !== 3) throw new Error('Unsupported equipment library schema')
    const parsed = value as EquipmentLibraryFile
    this.entries = parsed.entries.filter(isPersistedLibraryEntry).slice(0, MAX_ENTRIES).map(hydrateEntry)
    this.unresolvedLegacyEntries = Array.isArray(parsed.unresolvedLegacyEntries) ? parsed.unresolvedLegacyEntries.slice(0, MAX_ENTRIES) : []
    this.folders = Array.isArray(parsed.folders) ? parsed.folders.filter((folder): folder is EquipmentLibraryFolder => this.isFolder(folder)).slice(0, MAX_FOLDERS) : []
    this.searches = Array.isArray(parsed.searches) ? parsed.searches.flatMap((search) => this.normalizeLoadedSearch(search)).slice(0, MAX_SEARCHES) : []
    this.selectedFolders = parsed.selectedFolders && typeof parsed.selectedFolders === 'object' ? parsed.selectedFolders : {}
    this.migrateLegacyFolders()
    return false
  }

  private migrateV2(parsed: V2EquipmentLibraryFile): void {
    const oldFolders = Array.isArray(parsed.folders)
      ? parsed.folders.filter((value) => this.isV2Folder(value)).slice(0, MAX_FOLDERS)
      : []
    const searchFolders = oldFolders.filter((folder) => folder.scope === 'searches') as EquipmentLibraryFolder[]
    this.folders = searchFolders.map((folder) => ({ ...folder }))
    const itemFolders = oldFolders.filter((folder) => folder.scope === 'items')
    const folderMap = new Map<string, string>()
    const ensureFolder = (oldId: string, root: EquipmentCollectionRoot): string | undefined => {
      const key = `${root}:${oldId}`
      const existing = folderMap.get(key)
      if (existing) return existing
      const old = itemFolders.find((folder) => folder.id === oldId)
      if (!old || this.folders.length >= MAX_FOLDERS) return undefined
      const parentId = old.parentId ? ensureFolder(old.parentId, root) : undefined
      const id = randomUUID()
      this.folders.push({ ...old, id, collectionRoot: root, ...(parentId ? { parentId } : { parentId: undefined }) })
      folderMap.set(key, id)
      return id
    }

    // Item folders previously came from the market shortcut, so preserve empty folders there.
    for (const folder of itemFolders) ensureFolder(folder.id, 'market')

    this.entries = []
    for (const candidate of parsed.entries.slice(0, MAX_ENTRIES)) {
      if (!candidate || candidate.schemaVersion !== 2 || typeof candidate.id !== 'string'
        || typeof candidate.fingerprint !== 'string' || !isCanonicalItem(candidate.item)
        || !Array.isArray(candidate.sources) || !Array.isArray(candidate.tags)) continue
      const grouped = new Map<EquipmentCollectionRoot, EquipmentLibrarySource[]>()
      for (const source of candidate.sources) {
        const root = collectionRootForSource(source)
        grouped.set(root, [...(grouped.get(root) || []), source])
      }
      if (!grouped.size) grouped.set('custom', [])
      let first = true
      for (const [collectionRoot, sources] of grouped) {
        if (this.entries.length >= MAX_ENTRIES) break
        const folderId = candidate.folderId ? ensureFolder(candidate.folderId, collectionRoot) : undefined
        this.entries.push(hydrateEntry({
          ...candidate,
          schemaVersion: 3,
          id: first ? candidate.id : randomUUID(),
          sources: structuredClone(sources),
          collectionRoot,
          ...(folderId ? { folderId } : { folderId: undefined }),
        }))
        first = false
      }
    }
    this.unresolvedLegacyEntries = Array.isArray(parsed.unresolvedLegacyEntries) ? parsed.unresolvedLegacyEntries.slice(0, MAX_ENTRIES) : []
    this.searches = Array.isArray(parsed.searches) ? parsed.searches.flatMap((search) => this.normalizeLoadedSearch(search)).slice(0, MAX_SEARCHES) : []
    this.selectedFolders = parsed.selectedFolders && typeof parsed.selectedFolders === 'object'
      ? { ...(parsed.selectedFolders.searches ? { searches: parsed.selectedFolders.searches } : {}) }
      : {}
    this.migrateLegacyFolders()
  }

  private save(): void {
    const directory = path.dirname(this.filePath)
    mkdirSync(directory, { recursive: true })
    const temporaryPath = `${this.filePath}.tmp`
    const backupPath = `${this.filePath}.backup.json`
    const file: EquipmentLibraryFile = {
      schemaVersion: 3,
      entries: this.entries.map(({ view: _view, ...entry }) => entry),
      ...(this.unresolvedLegacyEntries.length ? { unresolvedLegacyEntries: this.unresolvedLegacyEntries } : {}),
      folders: this.folders,
      searches: this.searches,
      selectedFolders: this.selectedFolders,
      updatedAt: new Date().toISOString(),
    }
    const serialized = JSON.stringify(file, null, 2)
    if (serialized.length > MAX_TEXT * MAX_ENTRIES) throw new Error('Equipment library file is too large')
    if (existsSync(this.filePath)) copyFileSync(this.filePath, backupPath)
    writeFileSync(temporaryPath, serialized, { encoding: 'utf8', mode: 0o600, flush: true })
    renameSync(temporaryPath, this.filePath)
  }

  private folderName(id: string | undefined): string | undefined {
    return id ? this.folders.find((folder) => folder.id === id)?.name : undefined
  }

  private requireFolder(id: string, scope: LibraryTreeScope, collectionRoot?: EquipmentCollectionRoot): EquipmentLibraryFolder {
    const folder = this.folders.find((candidate) => candidate.id === id && candidate.scope === scope
      && (scope !== 'items' || !collectionRoot || candidate.collectionRoot === collectionRoot))
    if (!folder) throw new Error('Equipment library folder not found')
    return folder
  }

  private folderDepth(folderId: string | undefined): number {
    let depth = 0
    let currentId = folderId
    const visited = new Set<string>()
    while (currentId && !visited.has(currentId)) {
      visited.add(currentId)
      const folder = this.folders.find((candidate) => candidate.id === currentId)
      if (!folder) break
      depth += 1
      currentId = folder.parentId
    }
    return depth
  }

  private folderSubtreeHeight(folderId: string): number {
    const children = this.folders.filter((folder) => folder.parentId === folderId)
    return children.length ? 1 + Math.max(...children.map((child) => this.folderSubtreeHeight(child.id))) : 1
  }

  private descendantFolderIds(id: string): Set<string> {
    const result = new Set<string>()
    const visit = (parentId: string) => {
      for (const child of this.folders.filter((folder) => folder.parentId === parentId)) {
        if (result.has(child.id)) continue
        result.add(child.id)
        visit(child.id)
      }
    }
    visit(id)
    return result
  }

  private siblingFolders(scope: LibraryTreeScope, parentId?: string, collectionRoot?: EquipmentCollectionRoot): EquipmentLibraryFolder[] {
    return this.folders
      .filter((folder) => folder.scope === scope && folder.parentId === parentId
        && (scope !== 'items' || folder.collectionRoot === collectionRoot))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
  }

  private normalizeSiblingOrder(scope: LibraryTreeScope, parentId?: string, collectionRoot?: EquipmentCollectionRoot): void {
    this.siblingFolders(scope, parentId, collectionRoot).forEach((folder, index) => { folder.sortOrder = index })
  }

  private placeFolder(folder: EquipmentLibraryFolder, beforeId: string | null | undefined): void {
    const siblings = this.siblingFolders(folder.scope, folder.parentId, folder.collectionRoot).filter((candidate) => candidate.id !== folder.id)
    let index = siblings.length
    if (beforeId) {
      const before = this.requireFolder(beforeId, folder.scope, folder.collectionRoot)
      if (before.id === folder.id || before.parentId !== folder.parentId) throw new Error('Folder sort target must be a sibling')
      index = siblings.findIndex((candidate) => candidate.id === before.id)
      if (index < 0) throw new Error('Folder sort target not found')
    }
    siblings.splice(index, 0, folder)
    siblings.forEach((candidate, candidateIndex) => { candidate.sortOrder = candidateIndex })
  }

  private migrateLegacyFolders(): void {
    const byName = new Map(this.folders.filter((folder) => folder.scope === 'items' && !folder.parentId)
      .map((folder) => [`${folder.collectionRoot}:${folder.name}`, folder]))
    for (const entry of this.entries) {
      if (!entry.folder || entry.folderId) continue
      const key = `${entry.collectionRoot}:${entry.folder}`
      let folder = byName.get(key)
      if (!folder && this.folders.length < MAX_FOLDERS) {
        const now = new Date().toISOString()
        folder = { id: randomUUID(), scope: 'items', collectionRoot: entry.collectionRoot, name: entry.folder, sortOrder: this.siblingFolders('items', undefined, entry.collectionRoot).length, expanded: true, createdAt: now, updatedAt: now }
        this.folders.push(folder)
        byName.set(key, folder)
      }
      if (folder) entry.folderId = folder.id
      entry.folder = undefined
    }
    for (const scope of ['items', 'searches'] as const) {
      for (const folder of this.folders.filter((candidate) => candidate.scope === scope)) {
        if (!Number.isFinite(folder.sortOrder)) folder.sortOrder = Number.MAX_SAFE_INTEGER
      }
      for (const parentId of [undefined, ...this.folders.filter((folder) => folder.scope === scope).map((folder) => folder.id)]) {
        if (scope === 'items') {
          for (const root of ['market', 'build', 'custom'] as const) this.normalizeSiblingOrder(scope, parentId, root)
        } else this.normalizeSiblingOrder(scope, parentId)
      }
      if (this.selectedFolders[scope] && !this.folders.some((folder) => folder.id === this.selectedFolders[scope] && folder.scope === scope)) {
        delete this.selectedFolders[scope]
      }
    }
    for (const folderId of [undefined, ...this.folders.filter((folder) => folder.scope === 'searches').map((folder) => folder.id)]) {
      this.normalizeSearchOrder(folderId)
    }
  }

  private isFolder(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false
    const folder = value as Partial<EquipmentLibraryFolder>
    return typeof folder.id === 'string' && (folder.scope === 'items' || folder.scope === 'searches')
      && (folder.scope !== 'items' || isCollectionRoot(folder.collectionRoot))
      && typeof folder.name === 'string' && typeof folder.expanded === 'boolean'
  }

  private isV2Folder(value: unknown): value is Omit<EquipmentLibraryFolder, 'collectionRoot'> {
    if (!value || typeof value !== 'object') return false
    const folder = value as Partial<EquipmentLibraryFolder>
    return typeof folder.id === 'string' && (folder.scope === 'items' || folder.scope === 'searches')
      && typeof folder.name === 'string' && typeof folder.expanded === 'boolean'
  }

  private siblingSearches(folderId?: string): SavedMarketSearch[] {
    return this.searches
      .filter((search) => search.folderId === folderId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
  }

  private normalizeSearchOrder(folderId?: string): void {
    this.siblingSearches(folderId).forEach((search, index) => { search.sortOrder = index })
  }

  private placeSearch(search: SavedMarketSearch, beforeId: string | null | undefined): void {
    const siblings = this.siblingSearches(search.folderId).filter((candidate) => candidate.id !== search.id)
    let index = siblings.length
    if (beforeId) {
      const before = this.searches.find((candidate) => candidate.id === beforeId)
      if (!before || before.folderId !== search.folderId || before.id === search.id) throw new Error('Search sort target must be a sibling')
      index = siblings.findIndex((candidate) => candidate.id === before.id)
    }
    siblings.splice(index, 0, search)
    siblings.forEach((candidate, candidateIndex) => { candidate.sortOrder = candidateIndex })
  }

  private normalizeLoadedSearch(value: unknown): SavedMarketSearch[] {
    if (!value || typeof value !== 'object') return []
    const raw = value as Partial<SavedMarketSearch> & { url?: unknown }
    if (typeof raw.id !== 'string' || (raw.realm !== 'cn' && raw.realm !== 'global')
      || typeof raw.name !== 'string' || typeof raw.createdAt !== 'string' || typeof raw.updatedAt !== 'string') return []
    const sourceUrl = typeof raw.canonicalUrl === 'string' ? raw.canonicalUrl : typeof raw.url === 'string' ? raw.url : ''
    const parsed = parseOfficialSearchUrl(sourceUrl, raw.realm)
    let reference = parsed
    if (parsed && raw.querySnapshot && typeof raw.querySnapshot === 'object') {
      const snapshot = raw.querySnapshot as Partial<NonNullable<SavedMarketSearch['querySnapshot']>>
      if ((snapshot.source === 'official-page' || snapshot.source === 'superpoe-query') && typeof snapshot.capturedAt === 'string') {
        try { reference = withSearchSnapshot(parsed, createSearchQuerySnapshot(snapshot.body, snapshot.source, snapshot.capturedAt)) } catch { /* code-only fallback */ }
      }
    }
    const now = raw.monitorStatusChangedAt || raw.updatedAt
    return [{
      id: raw.id,
      realm: raw.realm,
      leagueId: reference?.leagueId || '',
      searchCode: reference?.searchCode || '',
      canonicalUrl: reference?.canonicalUrl || sourceUrl.slice(0, 2_048),
      captureSource: reference?.captureSource || 'code-only',
      ...(reference?.querySnapshot ? { querySnapshot: reference.querySnapshot } : {}),
      validity: reference ? (raw.validity === 'needs-refresh' ? 'needs-refresh' : 'valid') : 'invalid',
      ...(typeof raw.checkedAt === 'string' ? { checkedAt: raw.checkedAt } : {}),
      name: raw.name.slice(0, 160),
      ...(typeof raw.note === 'string' && raw.note.trim() ? { note: raw.note.slice(0, MAX_NOTE) } : {}),
      ...(typeof raw.folderId === 'string' ? { folderId: raw.folderId } : {}),
      sortOrder: Number.isFinite(raw.sortOrder) ? raw.sortOrder! : Number.MAX_SAFE_INTEGER,
      monitorStatus: raw.monitorStatus === 'armed' || raw.monitorStatus === 'paused' || raw.monitorStatus === 'completed' ? raw.monitorStatus : 'saved',
      monitorPriority: raw.monitorPriority === 'high' || raw.monitorPriority === 'low' ? raw.monitorPriority : 'normal',
      monitorStatusChangedAt: now,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    }]
  }
}
