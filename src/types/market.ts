export type MarketRealm = 'cn' | 'global'

export interface MarketBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface MarketBrowserResetRequest {
  realm: MarketRealm
  clearCredentials: boolean
}

export type MarketNavigationCommand = 'back' | 'forward' | 'reload' | 'stop' | 'home'

export type MarketPageCommand = 'open-filter-drawer' | 'search' | 'clear'

export type MarketFilterPresentation = 'drawer'

export interface MarketFilterPickerState {
  open: boolean
  presentation: MarketFilterPresentation
  reason?: 'opened' | 'closed' | 'unavailable'
}

export type MarketSessionStatus = 'anonymous' | 'valid' | 'unknown'

export interface MarketViewState {
  realm: MarketRealm
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  sessionStatus: MarketSessionStatus
  currentSearch?: MarketSearchReference
  error?: string
}

export type MarketListingAffixGroupKind = 'implicit' | 'prefix' | 'suffix' | 'other'

export type MarketPageListingRarity = 'normal' | 'magic' | 'rare' | 'unique' | 'other'

export interface MarketPageAffixGroup {
  kind: MarketListingAffixGroupKind
  values: string[]
  tierRanks?: Array<number | null>
}

export interface MarketPageWeaponStats {
  totalDps: number
  physicalDps?: number
  elementalDps?: number
  chaosDps?: number
}

export interface MarketPageDefenseStats {
  armour?: number
  evasion?: number
  energyShield?: number
  runicWard?: number
  block?: number
  spirit?: number
}

export interface MarketPageListingSummary {
  realm: MarketRealm
  listingId: string
  queryId?: string
  name: string
  baseType?: string
  rarity?: MarketPageListingRarity
  iconUrl?: string
  weaponStats?: MarketPageWeaponStats
  defenseStats?: MarketPageDefenseStats
  price?: string
  priceAmount?: string
  priceCurrency?: string
  priceIconUrl?: string
  seller?: string
  affixes?: string[]
  affixGroups?: MarketPageAffixGroup[]
  summaryStats?: string[]
  detailLines?: string[]
  /** Structured item snapshot from the official listing API when available. */
  item?: CanonicalItemView
}

export type SavedSearchCaptureSource = 'official-page' | 'superpoe-query' | 'code-only'
export type SavedSearchValidity = 'unknown' | 'valid' | 'needs-refresh' | 'invalid'
export type MonitorTaskStatus = 'saved' | 'armed' | 'paused' | 'completed'
export type MonitorTaskPriority = 'high' | 'normal' | 'low'
export const MAX_ACTIVE_PURCHASE_TARGETS = 5

export interface SavedSearchQuerySnapshot {
  source: Exclude<SavedSearchCaptureSource, 'code-only'>
  body: unknown
  hash: string
  capturedAt: string
}

export interface MarketSearchReference {
  realm: MarketRealm
  leagueId: string
  searchCode: string
  canonicalUrl: string
  captureSource: SavedSearchCaptureSource
  querySnapshot?: SavedSearchQuerySnapshot
}

export type LibraryModifierGroup = 'enchant' | 'rune' | 'implicit' | 'explicit'
export type LibraryModifierSource = LibraryModifierGroup | 'fractured' | 'crafted' | 'desecrated' | 'unknown'
export type LibraryModifierTag = LibraryModifierSource | 'corrupted' | 'mutated'
export type LibraryTextLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ko-KR' | 'unknown'

export interface LibraryLocalizedText {
  lines: string[]
  displayText: string
}

export interface TradeStatResolutionSnapshot {
  realm: MarketRealm
  queryStatId?: string
  baseStatId?: string
  optionId?: string
  candidateStatIds: string[]
  /** All candidates are interchangeable for this modifier in the target catalog. */
  matchAnyCandidate?: boolean
  source: LibraryModifierSource
  catalogTemplate?: string
  valueMode: 'numeric' | 'presence' | 'fixed-option'
  valueTransform: 'identity' | 'negate'
  resolvedBy: 'official-listing' | 'exact-text' | 'multi-line' | 'cross-realm-id' | 'user-confirmed'
  catalogFetchedAt?: string
  catalogPayloadHash?: string
  status: 'resolved' | 'ambiguous' | 'unresolved' | 'stale'
}

export interface LibraryModifier {
  id: string
  displayOrder: number
  group: LibraryModifierGroup
  sourceTags: LibraryModifierTag[]
  /** True when PoB retained no parsed modifiers for this line. */
  unsupported?: boolean
  affixKind?: 'prefix' | 'suffix'
  original: {
    locale: LibraryTextLocale
    lines: string[]
    displayText: string
  }
  localized?: Partial<Record<LibraryTextLocale, LibraryLocalizedText>>
  valueMode: 'numeric' | 'presence' | 'fixed-option'
  currentValues: number[]
  tierRanges: Array<{ min: number; max: number }>
  tradeResolutions: TradeStatResolutionSnapshot[]
  tier?: {
    name?: string
    rank?: number
    level?: number
  }
}

export interface LibraryItemSnapshot {
  rarity: string
  name: string
  baseType: string
  itemLevel?: number
  quality?: number
  sockets?: string
  corrupted?: boolean
  identified?: boolean
  iconUrl?: string
  rawText?: string
  localized?: Partial<Record<LibraryTextLocale, { name: string; baseType: string }>>
  tradeCategory?: string
  /** Canonical PoE item class used for context-sensitive trade stat resolution. */
  itemClass?: string
  /** Stable Xiletrade ItemClassTwo id_origin used across localized item text. */
  itemClassOrigin?: string
  properties?: CanonicalItemDisplayStat[]
  requirements?: CanonicalItemDisplayStat[]
  modifiers: LibraryModifier[]
}

export interface CanonicalEquipmentItem {
  format: 'pob2-item'
  raw: string
  /** Stable Lua-normalized modifier projection used after repository restart. */
  modifierSnapshots?: CanonicalItemModifierView[]
  /** Lossless evidence captured when the item originated from game clipboard text. */
  parseEvidence?: ItemParseEvidence
  /** Per-modifier support captured by the existing PoB normalization pass. */
  modifierSupport?: CanonicalModifierSupportSnapshot[]
  /** PoB TradeQueryGenerator category captured during normalization. */
  tradeCategory?: string
  /** Canonical PoE item class captured by the source adapter. */
  itemClass?: string
  /** Stable Xiletrade ItemClassTwo id_origin captured by the source adapter. */
  itemClassOrigin?: string
  pobVersion?: string
  gameDataVersion?: string
  /** Versioned authority used to resolve persisted trade stat IDs. */
  tradeDataVersion?: string
}

export interface ParsedItemModifierEvidence {
  displayOrder: number
  affixKind?: 'prefix' | 'suffix'
  group: LibraryModifierGroup
  sourceTags: LibraryModifierTag[]
  original: LibraryLocalizedText & { locale: LibraryTextLocale }
  canonicalText?: string
  /** Numeric query value after excluding fixed literals and combining paired rolls. Null means no numeric filter. */
  tradeValue?: number | null
  currentValues: number[]
  tierRanges: Array<{ min: number; max: number }>
  queryStatId?: string
  candidateStatIds: string[]
  status: 'resolved' | 'ambiguous' | 'unresolved'
}

export interface ItemParseEvidence {
  parser: 'xiletrade-compatible'
  schemaVersion: 1
  upstreamCommit: string
  parsedAt: string
  locale: LibraryTextLocale
  originalText: string
  itemClass?: string
  modifiers: ParsedItemModifierEvidence[]
}

export interface CanonicalModifierSupportSnapshot {
  group: LibraryModifierGroup
  text: string
  supported: boolean
}

export interface CanonicalItemModifierView {
  id: string
  displayOrder: number
  group: LibraryModifierGroup
  sourceTags: LibraryModifierTag[]
  affixKind?: 'prefix' | 'suffix'
  tier?: {
    name?: string
    rank?: number
    level?: number
  }
  text: string
  /** True when PoB retained no parsed modifiers for this line. */
  unsupported?: boolean
  localized?: Partial<Record<LibraryTextLocale, string>>
  tradeStatIds: string[]
  tradeValue?: number
  tradeValueNegated?: boolean
}

export interface CanonicalItemDisplayStat {
  key: string
  values: string[]
}

export interface CanonicalItemView {
  rarity: string
  name: string
  baseType: string
  itemLevel?: number
  quality?: number
  sockets?: string
  corrupted?: boolean
  identified?: boolean
  iconUrl?: string
  localized?: Partial<Record<LibraryTextLocale, { name: string; baseType: string }>>
  tradeCategory?: string
  /** Canonical PoE item class used by the Xiletrade-compatible matcher. */
  itemClass?: string
  /** Stable Xiletrade ItemClassTwo id_origin used across localized item text. */
  itemClassOrigin?: string
  properties?: CanonicalItemDisplayStat[]
  requirements?: CanonicalItemDisplayStat[]
  /** False/undefined for legacy entries that predate support snapshots. */
  normalizationKnown?: boolean
  modifiers: CanonicalItemModifierView[]
}

export interface MarketPriceSnapshot {
  amount: number
  currency: string
  display: string
}

interface EquipmentLibrarySourceBase {
  sourceKey: string
  capturedAt: string
  updatedAt: string
  display?: {
    locale: LibraryTextLocale
    name: string
    baseType: string
    iconUrl?: string
    modifiers?: string[]
  }
}

export interface MarketFavoriteSource extends EquipmentLibrarySourceBase {
  kind: 'market-favorite'
  realm: MarketRealm
  /** Build slot used when this item was saved from Find Better. */
  slotName?: string
  /** PoB2 candidate augment behavior used by the Find Better result set. */
  runeBehavior?: FindBetterAugmentBehavior
  anointBehavior?: FindBetterAugmentBehavior
  leagueId?: string
  listingId: string
  queryId?: string
  sourceUrl: string
  state: 'available' | 'unavailable' | 'unknown'
  price: MarketPriceSnapshot | null
  indexedAt?: string
}

export interface PobImportSource extends EquipmentLibrarySourceBase {
  kind: 'pob-import'
  buildId: string
  pobItemId: string
}

export interface EquipmentFavoriteSource extends EquipmentLibrarySourceBase {
  kind: 'equipment-favorite'
  buildId: string
  equipmentSetId: string
  itemId: string
  slotName?: string
}

export interface PriceCheckSource extends EquipmentLibrarySourceBase {
  kind: 'price-check'
  realm: MarketRealm
  correlationId: string
}

export interface ManualSource extends EquipmentLibrarySourceBase {
  kind: 'manual'
}

export type EquipmentLibrarySource = MarketFavoriteSource | PobImportSource | EquipmentFavoriteSource | PriceCheckSource | ManualSource
export type EquipmentLibrarySourceKind = EquipmentLibrarySource['kind']
export type EquipmentCollectionRoot = 'market' | 'build' | 'custom'

export interface EquipmentLibraryEntry {
  schemaVersion: 3
  id: string
  fingerprint: string
  item: CanonicalEquipmentItem
  view: CanonicalItemView
  sources: EquipmentLibrarySource[]
  collectionRoot: EquipmentCollectionRoot
  folderId?: string
  folder?: string
  tags: string[]
  note?: string
  archived: boolean
  createdAt: string
  updatedAt: string
}

export interface EquipmentLibraryFilter {
  realm?: MarketRealm
  sourceKind?: EquipmentLibrarySourceKind | 'all'
  collectionRoot?: EquipmentCollectionRoot
  folderId?: string | null
  query?: string
  includeArchived?: boolean
  includeAffixTiers?: boolean
}

export interface EquipmentLibraryMetadataPatch {
  id: string
  collectionRoot?: EquipmentCollectionRoot
  folderId?: string | null
  folder?: string
  tags?: string[]
  note?: string
  archived?: boolean
}

export interface EquipmentLibraryMoveInput {
  entryIds: string[]
  targetFolderId?: string
}

export interface EquipmentLibraryMoveResult {
  movedIds: string[]
  collectionRoot: EquipmentCollectionRoot
  targetFolderId?: string
}

export type LibraryTreeScope = 'items' | 'searches'

export interface EquipmentLibraryFolder {
  id: string
  scope: LibraryTreeScope
  collectionRoot?: EquipmentCollectionRoot
  name: string
  parentId?: string
  sortOrder: number
  expanded: boolean
  createdAt: string
  updatedAt: string
}

export interface SavedMarketSearch {
  id: string
  realm: MarketRealm
  leagueId: string
  searchCode: string
  canonicalUrl: string
  captureSource: SavedSearchCaptureSource
  querySnapshot?: SavedSearchQuerySnapshot
  validity: SavedSearchValidity
  checkedAt?: string
  name: string
  note?: string
  folderId?: string
  sortOrder: number
  monitorStatus: MonitorTaskStatus
  monitorPriority: MonitorTaskPriority
  monitorStatusChangedAt: string
  createdAt: string
  updatedAt: string
}

export interface EquipmentLibrarySidebarSnapshot {
  folders: EquipmentLibraryFolder[]
  searches: SavedMarketSearch[]
  selectedItemFolderId?: string
  selectedSearchFolderId?: string
}

export interface EquipmentLibraryFolderInput {
  scope: LibraryTreeScope
  collectionRoot?: EquipmentCollectionRoot
  name: string
  parentId?: string
}

export interface EquipmentLibraryFolderPatch {
  id: string
  name?: string
  parentId?: string | null
  beforeId?: string | null
  expanded?: boolean
}

export interface SavedMarketSearchInput {
  name: string
  note?: string
  folderId?: string
}

export interface SavedMarketSearchRecordInput extends SavedMarketSearchInput, MarketSearchReference {}

export interface SavedMarketSearchPatch {
  id: string
  name?: string
  note?: string
  folderId?: string | null
  beforeId?: string | null
  monitorStatus?: MonitorTaskStatus
  monitorPriority?: MonitorTaskPriority
}

export const MAX_MONITOR_NAME_LENGTH = 160

export type PurchaseTargetStatus = 'armed' | 'paused' | 'completed'

export interface PurchaseTarget {
  id: string
  name: string
  note?: string
  status: PurchaseTargetStatus
  priority: MonitorTaskPriority
  search: MarketSearchReference
  createdAt: string
  updatedAt: string
  statusChangedAt: string
}

export type MonitorConnectionStatus = 'disabled' | 'connecting' | 'connected' | 'reconnecting' | 'auth-required' | 'invalid-search' | 'error'
export type MonitorTransportStatus = 'closed' | 'connecting' | 'open' | 'error'
export type MonitorAuthenticationStatus = 'unknown' | 'pending' | 'authenticated' | 'rejected'
export interface MonitorLogEntry {
  id: string
  at: string
  level: 'info' | 'success' | 'warn' | 'error'
  event: 'state' | 'frame' | 'parse-error'
  connectionStatus?: MonitorConnectionStatus
  transportStatus?: MonitorTransportStatus
  authenticationStatus?: MonitorAuthenticationStatus
  retryAttempt?: number
  errorCode?: string
  closeCode?: number
  payloadLength?: number
  parseError?: 'unsupported-frame' | 'frame-too-large' | 'invalid-json'
  messageKeys?: string[]
  auth?: boolean
  count?: number
  resultType?: 'array' | 'string' | 'object' | 'other'
  resultLength?: number
  listingCount?: number
  tokenCount?: number
}

export interface MonitorRuntimeState {
  targetId: string
  /** @deprecated Transport compatibility with the injected Live client. */
  searchId: string
  connectionStatus: MonitorConnectionStatus
  transportStatus: MonitorTransportStatus
  authenticationStatus: MonitorAuthenticationStatus
  connectedAt?: string
  retryAttempt: number
  retryCount: number
  nextRetryAt?: string
  lastErrorCode?: string
  lastErrorAt?: string
  lastCloseCode?: number
  lastCloseReason?: string
  lastFrameAt?: string
  frameCount: number
  parsedFrameCount: number
  parseErrorCount: number
  notificationFrameCount: number
  notificationCount: number
  lastNotificationAt?: string
  lastOpportunityAt?: string
  pendingOpportunityCount: number
  logs?: MonitorLogEntry[]
}

export type OpportunityStatus = 'detected' | 'fetching' | 'actionable' | 'attempting' | 'attempted' | 'skipped' | 'unavailable' | 'expired' | 'error'

export interface MarketOpportunityItemSummary {
  name: string
  baseType: string
  rarity?: string
  iconUrl?: string
  price?: string
  itemLevel?: number
  quality?: number
  sockets?: string
  corrupted?: boolean
  identified?: boolean
  properties?: CanonicalItemDisplayStat[]
  requirements?: CanonicalItemDisplayStat[]
  modifiers?: LibraryModifier[]
}

export interface OpportunityBatch {
  id: string
  targetId: string
  detectedAt: string
  opportunityIds: string[]
}

export interface MarketOpportunity {
  id: string
  targetId: string
  batchId: string
  /** @deprecated Kept when loading older opportunity history. */
  searchId: string
  realm: MarketRealm
  leagueId: string
  searchCode: string
  listingId: string
  status: OpportunityStatus
  detectedAt: string
  fetchedAt?: string
  attemptedAt?: string
  item?: MarketOpportunityItemSummary
}

export type GameRuntimeState =
  | { status: 'unknown'; checkedAt?: string }
  | { status: 'stopped'; checkedAt: string }
  | {
      status: 'background' | 'foreground'
      checkedAt: string
      clientRealm: MarketRealm | 'unknown'
      processName: string
      pid: number
      bounds?: MarketBounds
      elevated?: boolean
    }

export type MarketSoundId = 'chime-rise' | 'double-beep' | 'bell' | 'digital' | 'alert' | 'soft' | 'triple' | 'low-pulse' | 'bright' | 'warble'

export interface MarketMonitorSettings {
  overlayEnabled: boolean
  soundEnabled: boolean
  soundVolume: number
  soundId: MarketSoundId
  doNotDisturb: boolean
  overlayCorner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
}

export interface MarketMonitoringSnapshot {
  purchaseTargets: PurchaseTarget[]
  targets: MonitorRuntimeState[]
  batches: OpportunityBatch[]
  opportunities: MarketOpportunity[]
  game: GameRuntimeState
  settings: MarketMonitorSettings
  globalPaused: boolean
}

export interface OpportunityOverlayState {
  language: 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'
  searchName: string
  detectedCount: number
  actionableCount: number
  current?: MarketOpportunity
  alternatives: MarketOpportunity[]
  canVisitHideout: boolean
  matchedTargetCount?: number
  statusMessage?: string
}

export type MarketOpportunityAttemptResult = 'attempted' | 'game-offline' | 'unavailable' | 'login-required' | 'rate-limited' | 'error'

export interface MarketDomListingRef {
  realm: MarketRealm
  listingId: string
  queryId?: string
  sourceUrl: string
  /** Optional build slot carried by Find Better saves. */
  slotName?: string
  /** Optional PoB2 candidate augment behavior carried by Find Better saves. */
  runeBehavior?: FindBetterAugmentBehavior
  anointBehavior?: FindBetterAugmentBehavior
}

export type MarketVisitHideoutResult =
  | { ok: true }
  | { ok: false; reason: 'game-offline' }

export interface EquipmentLibraryItemInput {
  raw: string
  iconUrl?: string
  localized?: Partial<Record<LibraryTextLocale, { name: string; baseType: string }>>
  collectionRoot?: EquipmentCollectionRoot
  folderId?: string
  source: Omit<PobImportSource, 'sourceKey' | 'capturedAt' | 'updatedAt'> | Omit<EquipmentFavoriteSource, 'sourceKey' | 'capturedAt' | 'updatedAt'> | Omit<ManualSource, 'sourceKey' | 'capturedAt' | 'updatedAt'>
}

export interface MarketFavoriteState {
  listingId: string
  active: boolean
}

export interface TradeSearchRequest {
  entryId: string
  realm: MarketRealm
  leagueId: string
  criteria?: TradePriceCheckCriteria
}

export interface EquipmentTradeSearchRequest {
  raw: string
  realm: MarketRealm
  leagueId?: string
  criteria?: TradePriceCheckCriteria
}

export type TradeListedStatus = 'securable' | 'available' | 'online' | 'any'

/** Xiletrade's first listed-status option: instant buyout. */
export const XILETRADE_DEFAULT_LISTED_STATUS: TradeListedStatus = 'securable'

export type TradePriceCheckTarget =
  | { kind: 'library'; entryId: string }
  | { kind: 'raw'; raw: string }

export type PriceCheckMode = 'price-check' | 'find-better'

export interface TradePriceCheckPrepareRequest {
  realm: MarketRealm
  target: TradePriceCheckTarget
}

export interface TradePriceCheckModifier {
  id: string
  group: LibraryModifierGroup
  sourceTags?: LibraryModifierTag[]
  affixKind?: 'prefix' | 'suffix'
  lines: string[]
  localizedLines?: string[]
  searchable: boolean
  alternativeCount?: number
  valueMode: 'numeric' | 'presence' | 'fixed-option'
  currentValue?: number
}

export interface TradePriceCheckDraft {
  realm: MarketRealm
  rarity: string
  name: string
  baseType: string
  /** Initial rarity selection produced by the Xiletrade item-state rules. */
  xiletradeDefaultRarity?: TradeFilterRarity
  /** Canonical Xiletrade item identity used to select its default filters. */
  tradeCategory?: string
  itemClass?: string
  /** Canonical PoB text used to derive local weapon metrics in the checker. */
  rawText?: string
  localizedName?: string
  localizedBaseType?: string
  unique: boolean
  itemLevel?: number
  modifiers: TradePriceCheckModifier[]
}

export interface TradePriceCheckModifierCriteria {
  id: string
  min?: number
  max?: number
}

export type TradeFilterBoolean = 'true' | 'false'
export type TradeFilterRarity = 'any' | 'normal' | 'magic' | 'rare' | 'unique' | 'uniquefoil' | 'nonunique'
export type TradeIndexedOption = '1day' | '3days' | '1week' | '2weeks'

export interface TradeFilterRange {
  min?: number
  max?: number
}

/** Xiletrade's map-specific filters. They are only emitted for Waystones. */
export interface TradeMapFilters {
  itemRarity?: TradeFilterRange
  packSize?: TradeFilterRange
  rareMonsters?: TradeFilterRange
  magicMonsters?: TradeFilterRange
  bonus?: TradeFilterRange
  revives?: TradeFilterRange
}

/**
 * Xiletrade's regular item filters. The shape mirrors PoE Trade2's
 * `type_filters`, `req_filters`, `equipment_filters`, `misc_filters`, and
 * `trade_filters` objects so the renderer does not need to know API details.
 */
export interface TradeXiletradeFilters {
  rarity?: TradeFilterRarity
  itemLevel?: TradeFilterRange
  quality?: TradeFilterRange
  requiredLevel?: TradeFilterRange
  map?: TradeMapFilters
  equipment?: {
    armour?: TradeFilterRange
    energyShield?: TradeFilterRange
    evasion?: TradeFilterRange
    runicWard?: TradeFilterRange
    damagePerSecond?: TradeFilterRange
    elementalDps?: TradeFilterRange
    physicalDps?: TradeFilterRange
    runeSockets?: TradeFilterRange
  }
  misc?: {
    mirrored?: TradeFilterBoolean
    corrupted?: TradeFilterBoolean
    twiceCorrupted?: TradeFilterBoolean
    identified?: TradeFilterBoolean
    fractured?: TradeFilterBoolean
    crafted?: TradeFilterBoolean
    mutated?: TradeFilterBoolean
    desecrated?: TradeFilterBoolean
    veiled?: TradeFilterBoolean
    sanctified?: TradeFilterBoolean
    gemLevel?: TradeFilterRange
    gemSockets?: TradeFilterRange
    areaLevel?: TradeFilterRange
  }
  trade?: {
    price?: TradeFilterRange & { currency?: string }
    indexed?: TradeIndexedOption
  }
}

export type FindBetterSortMode = 'stat-value' | 'stat-value-price' | 'price' | 'weight'
export type FindBetterAugmentBehavior = 'copy-current' | 'keep' | 'remove'

export interface FindBetterStatWeight {
  stat: string
  label: string
  weightMult: number
  /** PoB2 applies a sign transform to metrics where lower is better. */
  lowerIsBetter?: boolean
}

/** PoB2 Trader's weighted-search options. Kept out of ordinary price checks. */
export interface FindBetterSearchOptions {
  sortBy: FindBetterSortMode
  statWeights: FindBetterStatWeight[]
  /** Maximum number of official trade result pages to retrieve (10 items per page, 1-10). */
  fetchPages?: number
  includeCorrupted: boolean
  includeMirrored: boolean
  runeBehavior: FindBetterAugmentBehavior
  anointBehavior: FindBetterAugmentBehavior
  jewelType?: 'base' | 'radius'
  maxPrice?: number
  maxPriceCurrency?: string
  maxLevel?: number
  sockets?: number
}

export interface TradePriceCheckCriteria {
  listedStatus: TradeListedStatus
  useBaseType: boolean
  itemLevelMin?: number
  itemLevelMax?: number
  modifiers: TradePriceCheckModifierCriteria[]
  /** Optional Xiletrade-compatible filters beyond the source item's mods. */
  xiletrade?: TradeXiletradeFilters
  findBetter?: FindBetterSearchOptions
}

export interface TradePriceCheckSearchRequest extends TradePriceCheckPrepareRequest {
  leagueId: string
  criteria: TradePriceCheckCriteria
  openInTradeCenter?: boolean
  previewListings?: boolean
}

export interface TradeLeague {
  id: string
  text: string
}

export interface TradeListingPreview {
  id: string
  name: string
  baseType: string
  price: MarketPriceSnapshot | null
  rarity?: MarketPageListingRarity
  iconUrl?: string
  weaponStats?: MarketPageWeaponStats
  defenseStats?: MarketPageDefenseStats
  summaryStats?: string[]
  detailLines?: string[]
  affixGroups?: MarketPageAffixGroup[]
  /** True when the official listing contains a short-lived hideout whisper token. */
  hideoutAvailable: boolean
}

export interface TradeSearchResult {
  /** Present when the listing preview was fetched successfully. */
  preview?: TradeListingPreview[]
  /** Main-process context used to request a hideout whisper for a preview listing. */
  priceCheckContextId?: string
  searchId: string
  url: string
  total: number
  resolvedModifierCount: number
  unresolvedModifierCount: number
}

export const DEFAULT_PRICE_CHECK_HOTKEY = 'Shift+Q'

export interface PriceCheckOpenRequest {
  source: TradePriceCheckTarget
  mode?: PriceCheckMode
  /** Equipped slot context used by the build-aware "find better" entry. */
  slotName?: string
  /** Current PoB build snapshot used to calculate build-aware trade weights. */
  buildContext?: {
    xml: string
    slotName: string
    buildRevision?: number
    activeItemSetId?: string
    activeWeaponSet?: 1 | 2
    /** Item currently occupying the requested slot when the dialog opened. */
    buildItemId?: string
    configOverrides?: Record<string, boolean | number | string>
  }
  initialLeagueId?: string
  initialPrice?: { max: number; currency: string }
  /** Non-blocking diagnostics produced while importing a localized game item. */
  captureWarnings?: string[]
}

export interface PriceCheckListingView {
  id: string
  price?: MarketPriceSnapshot
  seller: {
    accountName?: string
    status: 'online' | 'afk' | 'offline'
  }
  item: CanonicalItemView
  listedAt?: string
  whisper?: string
  hideoutAvailable: boolean
  /** Internal PoB text used for Find Better post-sorting. */
  raw?: string
  /** Build-aware score populated for Stat Value sorting. */
  tradeScore?: number
  /** Three decision values shown on a Find Better result card. */
  candidateMetrics?: {
    /** Local weapon DPS, independent of the rest of the build. */
    weaponDps?: number
    /** Displayed DPS metric after replacing the item. */
    dpsMetric?: 'FullDPS' | 'CombinedDPS'
    /** Final DPS change after replacing the item. */
    fullDpsDelta?: number
    fullDpsPercent?: number
    /** Final TotalEHP change after replacing the item. */
    totalEhpDelta?: number
    totalEhpPercent?: number
  }
}

export interface PriceCheckListingReference {
  realm: MarketRealm
  listingId: string
  queryId: string
  sourceUrl: string
  /** Build slot used to evaluate this listing, when the search is build-aware. */
  slotName?: string
  /** PoB2 candidate augment behavior used by the build-aware search. */
  runeBehavior?: FindBetterAugmentBehavior
  anointBehavior?: FindBetterAugmentBehavior
  /** Canonical PoB raw already used by the result card, when available. */
  candidateRaw?: string
}

export type PriceCheckCaptureErrorCode =
  | 'capture-unsupported'
  | 'game-not-running'
  | 'permission-mismatch'
  | 'copy-send-failed'
  | 'copy-timeout'

export interface PriceCheckContextState {
  listingsFetchedAt?: number
  generation: number
  realm: MarketRealm
  language: 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'
  mode: PriceCheckMode
  slotName?: string
  /** Build snapshot retained by the independent Find Better dialog for PoB difference previews. */
  buildContext?: PriceCheckOpenRequest['buildContext']
  /** Augment behavior used by the active Find Better result set. */
  findBetterComparison?: Pick<FindBetterSearchOptions, 'runeBehavior' | 'anointBehavior'>
  phase: 'idle' | 'parsing' | 'configuring' | 'searching' | 'fetching-page' | 'results' | 'error'
  draft?: TradePriceCheckDraft
  leagues: TradeLeague[]
  initialLeagueId?: string
  initialPrice?: PriceCheckOpenRequest['initialPrice']
  searchedLeagueId?: string
  search?: TradeSearchResult & { contextId: string; page: number; pageCount: number }
  listings: PriceCheckListingView[]
  error?: string
  errorCode?: PriceCheckCaptureErrorCode
  /** Localized item lines that were not safe to translate into PoB syntax. */
  captureWarnings?: string[]
}

export interface PriceCheckSettings {
  enabled: boolean
  hotkey: string
  alwaysOnTop: boolean
  registration: { registered: boolean; error?: string }
}
