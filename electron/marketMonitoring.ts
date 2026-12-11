import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type {
  GameRuntimeState,
  MarketMonitorSettings,
  MarketMonitoringSnapshot,
  MarketOpportunity,
  MarketOpportunityAttemptResult,
  MarketRealm,
  MarketSearchReference,
  MonitorConnectionStatus,
  MonitorRuntimeState,
  MonitorTaskPriority,
  OpportunityBatch,
  PurchaseTarget,
  PurchaseTargetStatus,
  SavedMarketSearch,
  MarketSoundId,
  MarketDomListingRef,
  MonitorLogEntry,
} from '../src/types/market.js'
import { MAX_ACTIVE_PURCHASE_TARGETS } from '../src/types/market.js'
import { normalizeMarketListing } from './marketListing.js'
import { OfficialTradeRequestError } from './officialTradeRequestError.js'
import type { MarketViewManager } from './marketView.js'
import type { ClientLogger } from './clientLogger.js'

type ListingNormalizer = (payload: unknown, ref: MarketDomListingRef) =>
  ReturnType<typeof normalizeMarketListing> | Promise<ReturnType<typeof normalizeMarketListing>>

interface MonitoringFile {
  schemaVersion: 1 | 2 | 3
  purchaseTargets?: LegacyPurchaseTarget[]
  batches?: OpportunityBatch[]
  opportunities: MarketOpportunity[]
  settings: MarketMonitorSettings
  globalPaused: boolean
  updatedAt: string
}

type LegacyPurchaseTarget = Omit<PurchaseTarget, 'status'> & {
  status: PurchaseTargetStatus | 'saved'
  sourceSearchId?: string
  sourceSearchUpdatedAt?: string
  sourceSearchChanged?: boolean
}

interface BurstEntry {
  target: PurchaseTarget
  listingIds: Set<string>
  resultTokens: Set<string>
}

const DEFAULT_SETTINGS: MarketMonitorSettings = {
  overlayEnabled: true,
  soundEnabled: true,
  soundVolume: 0.7,
  soundId: 'chime-rise',
  doNotDisturb: false,
  overlayCorner: 'top-right',
}
const MAX_OPPORTUNITIES = 30
const MAX_MONITOR_LOG_ENTRIES = 80
const SOUND_IDS: readonly MarketSoundId[] = ['chime-rise', 'double-beep', 'bell', 'digital', 'alert', 'soft', 'triple', 'low-pulse', 'bright', 'warble']
const LIVE_ID = /^[A-Za-z0-9_-]{1,128}$/
const CONNECTION_STATUSES: MonitorConnectionStatus[] = ['disabled', 'connecting', 'connected', 'reconnecting', 'auth-required', 'invalid-search', 'error']
const TRANSPORT_STATUSES = ['closed', 'connecting', 'open', 'error'] as const
const AUTHENTICATION_STATUSES = ['unknown', 'pending', 'authenticated', 'rejected'] as const
const PRIORITY_SCORE: Record<MonitorTaskPriority, number> = { high: 3, normal: 2, low: 1 }

function appendMonitorLog(runtime: MonitorRuntimeState, entry: Omit<MonitorLogEntry, 'id'>): void {
  runtime.logs = [...(runtime.logs || []), { ...entry, id: randomUUID() }].slice(-MAX_MONITOR_LOG_ENTRIES)
}

function logErrorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof OfficialTradeRequestError) {
    return { name: error.name, message: error.message, status: error.status }
  }
  if (error instanceof Error) return { name: error.name, message: error.message }
  return { message: String(error) }
}

function liveUrl(target: PurchaseTarget): string {
  const host = target.search.realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
  return `wss://${host}/api/trade2/live/poe2/${encodeURIComponent(target.search.leagueId)}/${encodeURIComponent(target.search.searchCode)}`
}

function isOpportunity(value: unknown): value is MarketOpportunity {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<MarketOpportunity>
  return typeof item.id === 'string' && typeof item.searchId === 'string'
    && (item.realm === 'cn' || item.realm === 'global') && typeof item.leagueId === 'string'
    && typeof item.searchCode === 'string' && typeof item.listingId === 'string'
    && typeof item.status === 'string' && typeof item.detectedAt === 'string'
}

function isPurchaseTarget(value: unknown): value is LegacyPurchaseTarget {
  if (!value || typeof value !== 'object') return false
  const target = value as Partial<LegacyPurchaseTarget>
  const search = target.search
  return typeof target.id === 'string' && target.id.length <= 128
    && typeof target.name === 'string' && typeof target.createdAt === 'string' && typeof target.updatedAt === 'string'
    && (target.status === 'armed' || target.status === 'paused' || target.status === 'completed' || target.status === 'saved')
    && (target.priority === 'high' || target.priority === 'normal' || target.priority === 'low')
    && !!search && typeof search === 'object'
    && (search.realm === 'cn' || search.realm === 'global')
    && typeof search.leagueId === 'string' && typeof search.searchCode === 'string'
    && typeof search.canonicalUrl === 'string'
}

function searchReference(search: MarketSearchReference): MarketSearchReference {
  return {
    realm: search.realm, leagueId: search.leagueId, searchCode: search.searchCode,
    canonicalUrl: search.canonicalUrl, captureSource: search.captureSource,
    ...(search.querySnapshot ? { querySnapshot: structuredClone(search.querySnapshot) } : {}),
  }
}

function normalizeMonitorSettings(value: unknown): MarketMonitorSettings {
  const input = value && typeof value === 'object' ? value as Partial<MarketMonitorSettings> : {}
  return {
    overlayEnabled: typeof input.overlayEnabled === 'boolean' ? input.overlayEnabled : DEFAULT_SETTINGS.overlayEnabled,
    soundEnabled: typeof input.soundEnabled === 'boolean' ? input.soundEnabled : DEFAULT_SETTINGS.soundEnabled,
    soundVolume: typeof input.soundVolume === 'number' && Number.isFinite(input.soundVolume)
      ? Math.max(0, Math.min(1, input.soundVolume))
      : DEFAULT_SETTINGS.soundVolume,
    soundId: typeof input.soundId === 'string' && SOUND_IDS.includes(input.soundId as MarketSoundId)
      ? input.soundId as MarketSoundId
      : DEFAULT_SETTINGS.soundId,
    doNotDisturb: typeof input.doNotDisturb === 'boolean' ? input.doNotDisturb : DEFAULT_SETTINGS.doNotDisturb,
    overlayCorner: input.overlayCorner && ['top-right', 'top-left', 'bottom-right', 'bottom-left'].includes(input.overlayCorner)
      ? input.overlayCorner
      : DEFAULT_SETTINGS.overlayCorner,
  }
}

export class MarketMonitoringCoordinator {
  private runtime = new Map<string, MonitorRuntimeState>()
  private purchaseTargets: PurchaseTarget[] = []
  private batches: OpportunityBatch[] = []
  private opportunities: MarketOpportunity[] = []
  private settings: MarketMonitorSettings = { ...DEFAULT_SETTINGS }
  private globalPaused = false
  private game: GameRuntimeState = { status: 'unknown' }
  private burst = new Map<string, BurstEntry>()
  private burstTimer?: NodeJS.Timeout
  private expiryTimer?: NodeJS.Timeout
  private saveTimer?: NodeJS.Timeout
  private dedupe = new Map<string, number>()

  constructor(
    private readonly manager: MarketViewManager,
    private readonly filePath: string,
    private readonly callbacks: {
      changed: (snapshot: MarketMonitoringSnapshot) => void
      actionable: (opportunities: MarketOpportunity[]) => void
      normalizeListing?: ListingNormalizer
    },
    legacySearches?: () => readonly SavedMarketSearch[],
    private readonly logger?: ClientLogger,
  ) {
    this.load(legacySearches)
    this.enforceActiveTargetLimit()
  }

  start(): void {
    this.logger?.info('market-monitor', 'started', {
      targets: this.purchaseTargets.length,
      armedTargets: this.purchaseTargets.filter((target) => target.status === 'armed').length,
      globalPaused: this.globalPaused,
    })
    this.syncAll()
    this.expiryTimer = setInterval(() => this.expireOld(), 15_000)
    this.expiryTimer.unref()
    this.emitChanged()
  }

  dispose(): void {
    this.logger?.info('market-monitor', 'stopped', {
      targets: this.purchaseTargets.length,
      pendingOpportunities: this.opportunities.filter((opportunity) =>
        ['detected', 'fetching', 'actionable', 'error'].includes(opportunity.status)).length,
    })
    if (this.burstTimer) clearTimeout(this.burstTimer)
    if (this.expiryTimer) clearInterval(this.expiryTimer)
    if (this.saveTimer) clearTimeout(this.saveTimer)
    for (const realm of ['cn', 'global'] as const) this.manager.sendMonitorSync(realm, [])
    this.saveNow()
  }

  snapshot(): MarketMonitoringSnapshot {
    const pendingCounts = new Map<string, number>()
    for (const opportunity of this.opportunities) {
      if (['detected', 'fetching', 'actionable', 'error'].includes(opportunity.status)) {
        pendingCounts.set(opportunity.targetId, (pendingCounts.get(opportunity.targetId) || 0) + 1)
      }
    }
    return structuredClone({
      purchaseTargets: this.purchaseTargets,
      targets: this.purchaseTargets.map((target) => ({
        ...(this.runtime.get(target.id) || this.disabledRuntime(target.id)),
        pendingOpportunityCount: pendingCounts.get(target.id) || 0,
      })),
      batches: this.batches,
      opportunities: this.sortedOpportunities().slice(0, MAX_OPPORTUNITIES),
      game: this.game,
      settings: this.settings,
      globalPaused: this.globalPaused,
    })
  }

  exportData(): unknown {
    this.saveNow()
    const file: MonitoringFile = {
      schemaVersion: 3,
      purchaseTargets: this.purchaseTargets,
      batches: this.batches,
      opportunities: this.opportunities,
      settings: this.settings,
      globalPaused: this.globalPaused,
      updatedAt: new Date().toISOString(),
    }
    return structuredClone(file)
  }

  restoreData(value: unknown, legacySearches?: () => readonly SavedMarketSearch[]): void {
    if (!value || typeof value !== 'object') {
      throw new Error('Unsupported market monitoring backup schema')
    }
    const input = value as Partial<MonitoringFile>
    if (input.schemaVersion !== 1 && input.schemaVersion !== 2 && input.schemaVersion !== 3) {
      throw new Error('Unsupported market monitoring backup schema')
    }
    if (!Array.isArray(input.opportunities)
      || (input.schemaVersion !== 1 && (!Array.isArray(input.purchaseTargets) || !Array.isArray(input.batches)))) {
      throw new Error('Invalid market monitoring backup data')
    }
    const previous = {
      purchaseTargets: this.purchaseTargets,
      batches: this.batches,
      opportunities: this.opportunities,
      settings: this.settings,
      globalPaused: this.globalPaused,
    }
    try {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer)
        this.saveTimer = undefined
      }
      this.applyFile(input, legacySearches)
      this.runtime.clear()
      this.dedupe.clear()
      this.enforceActiveTargetLimit()
      this.saveNow()
      this.syncAll()
      this.emitChanged()
    } catch (error) {
      this.purchaseTargets = previous.purchaseTargets
      this.batches = previous.batches
      this.opportunities = previous.opportunities
      this.settings = previous.settings
      this.globalPaused = previous.globalPaused
      throw error
    }
  }

  setGameState(state: GameRuntimeState): void {
    this.game = structuredClone(state)
    this.emitChanged()
  }

  refreshTargets(): void {
    this.syncAll()
    this.emitChanged()
  }

  monitorSearch(input: MarketSearchReference & { name: string; note?: string }): PurchaseTarget {
    if (!input.leagueId || !input.searchCode) throw new Error('Invalid searches cannot be monitored')
    const candidates = this.purchaseTargets.filter((target) => target.status !== 'completed'
      && target.search.realm === input.realm && target.search.leagueId === input.leagueId)
    const hash = input.querySnapshot?.hash
    const existing = candidates.find((target) => target.search.searchCode === input.searchCode)
      ?? (hash ? candidates.find((target) => target.search.querySnapshot?.hash === hash) : undefined)
    if (existing?.status !== 'armed') this.assertActiveTargetCapacity()
    const search = searchReference(input)
    if (existing) {
      existing.name = input.name
      existing.search = search
      this.logger?.info('market-monitor', 'target-updated', {
        targetId: existing.id,
        realm: existing.search.realm,
        leagueId: existing.search.leagueId,
      })
      return this.setTarget(existing.id, 'armed')
    }
    const now = new Date().toISOString()
    const target: PurchaseTarget = {
      id: randomUUID(), name: input.name, note: input.note, status: 'armed', priority: 'normal',
      search, createdAt: now, updatedAt: now, statusChangedAt: now,
    }
    this.purchaseTargets.push(target)
    this.logger?.info('market-monitor', 'target-added', {
      targetId: target.id,
      realm: target.search.realm,
      leagueId: target.search.leagueId,
    })
    this.syncRealm(target.search.realm)
    this.scheduleSave()
    this.emitChanged()
    return structuredClone(target)
  }

  setTarget(targetId: string, status: PurchaseTargetStatus, priority?: MonitorTaskPriority): PurchaseTarget {
    const target = this.purchaseTargets.find((candidate) => candidate.id === targetId)
    if (!target) throw new Error('Purchase target was not found')
    if (status === 'armed' && target.status !== 'armed') this.assertActiveTargetCapacity()
    const now = new Date().toISOString()
    if (target.status !== status) target.statusChangedAt = now
    target.status = status
    if (priority) target.priority = priority
    target.updatedAt = now
    this.logger?.info('market-monitor', 'target-status-changed', {
      targetId: target.id,
      realm: target.search.realm,
      status,
      priority: target.priority,
    })
    if (status !== 'armed') this.runtime.set(target.id, this.disabledRuntime(target.id))
    this.syncRealm(target.search.realm)
    this.scheduleSave()
    this.emitChanged()
    return structuredClone(target)
  }

  setPriority(targetId: string, priority: MonitorTaskPriority): PurchaseTarget {
    const target = this.purchaseTargets.find((candidate) => candidate.id === targetId)
    if (!target) throw new Error('Purchase target was not found')
    target.priority = priority
    target.updatedAt = new Date().toISOString()
    this.scheduleSave()
    this.emitChanged()
    return structuredClone(target)
  }

  deleteTarget(targetId: string): boolean {
    const target = this.purchaseTargets.find((candidate) => candidate.id === targetId)
    if (!target) return false
    this.purchaseTargets = this.purchaseTargets.filter((candidate) => candidate.id !== targetId)
    this.runtime.delete(targetId)
    this.logger?.info('market-monitor', 'target-deleted', {
      targetId: target.id,
      realm: target.search.realm,
    })
    this.syncRealm(target.search.realm)
    this.scheduleSave()
    this.emitChanged()
    return true
  }

  setGlobalPaused(paused: boolean): void {
    this.globalPaused = paused
    this.logger?.info('market-monitor', paused ? 'paused' : 'resumed', {
      targets: this.purchaseTargets.filter((target) => target.status === 'armed').length,
    })
    this.syncAll()
    this.scheduleSave()
    this.emitChanged()
  }

  updateSettings(patch: Partial<MarketMonitorSettings>): void {
    if (typeof patch.overlayEnabled === 'boolean') this.settings.overlayEnabled = patch.overlayEnabled
    if (typeof patch.soundEnabled === 'boolean') this.settings.soundEnabled = patch.soundEnabled
    if (typeof patch.doNotDisturb === 'boolean') this.settings.doNotDisturb = patch.doNotDisturb
    if (typeof patch.soundVolume === 'number' && Number.isFinite(patch.soundVolume)) this.settings.soundVolume = Math.max(0, Math.min(1, patch.soundVolume))
    if (typeof patch.soundId === 'string' && SOUND_IDS.includes(patch.soundId as MarketSoundId)) this.settings.soundId = patch.soundId as MarketSoundId
    if (patch.overlayCorner && ['top-right', 'top-left', 'bottom-right', 'bottom-left'].includes(patch.overlayCorner)) this.settings.overlayCorner = patch.overlayCorner
    this.scheduleSave()
    this.emitChanged()
  }

  handlePreloadReady(realm: MarketRealm): void {
    this.logger?.info('market-monitor', 'preload-ready', { realm })
    this.syncRealm(realm)
  }

  handleRuntime(realm: MarketRealm, value: unknown): void {
    if (!value || typeof value !== 'object') return
    const input = value as Partial<MonitorRuntimeState>
    const target = this.purchaseTargets.find((candidate) => candidate.id === input.searchId)
    if (!target || target.search.realm !== realm || target.status !== 'armed' || !CONNECTION_STATUSES.includes(input.connectionStatus as MonitorConnectionStatus)) return
    const previous = this.runtime.get(target.id) || this.disabledRuntime(target.id)
    const runtime: MonitorRuntimeState = {
      ...previous,
      targetId: target.id,
      searchId: target.id,
      connectionStatus: input.connectionStatus as MonitorConnectionStatus,
      ...(TRANSPORT_STATUSES.includes(input.transportStatus as typeof TRANSPORT_STATUSES[number])
        ? { transportStatus: input.transportStatus as MonitorRuntimeState['transportStatus'] } : {}),
      ...(AUTHENTICATION_STATUSES.includes(input.authenticationStatus as typeof AUTHENTICATION_STATUSES[number])
        ? { authenticationStatus: input.authenticationStatus as MonitorRuntimeState['authenticationStatus'] } : {}),
      retryAttempt: Number.isInteger(input.retryAttempt) ? Math.max(0, Math.min(100, Number(input.retryAttempt))) : previous.retryAttempt,
      retryCount: Number.isInteger(input.retryCount) ? Math.max(previous.retryCount, Math.min(100_000, Number(input.retryCount))) : previous.retryCount,
      ...(typeof input.connectedAt === 'string' ? { connectedAt: input.connectedAt } : {}),
      nextRetryAt: typeof input.nextRetryAt === 'string' ? input.nextRetryAt : undefined,
      lastErrorCode: input.connectionStatus === 'connected' && input.authenticationStatus === 'authenticated'
        ? undefined
        : typeof input.lastErrorCode === 'string' ? input.lastErrorCode.slice(0, 100) : previous.lastErrorCode,
      lastErrorAt: input.connectionStatus === 'connected' && input.authenticationStatus === 'authenticated'
        ? undefined
        : typeof input.lastErrorAt === 'string' ? input.lastErrorAt : previous.lastErrorAt,
      ...(Number.isInteger(input.lastCloseCode) ? { lastCloseCode: Number(input.lastCloseCode) } : {}),
      ...(typeof input.lastCloseReason === 'string' ? { lastCloseReason: input.lastCloseReason.slice(0, 120) } : {}),
    }
    const stateChanged = runtime.connectionStatus !== previous.connectionStatus
      || runtime.transportStatus !== previous.transportStatus
      || runtime.authenticationStatus !== previous.authenticationStatus
      || runtime.retryCount !== previous.retryCount
      || Number.isInteger(input.lastCloseCode)
      || typeof input.lastErrorCode === 'string'
    if (stateChanged) {
      const logLevel = ['error', 'auth-required', 'invalid-search'].includes(runtime.connectionStatus) ? 'error'
        : runtime.connectionStatus === 'reconnecting' ? 'warn' : 'info'
      this.logger?.[logLevel]('market-monitor', 'connection-state', {
        targetId: target.id,
        realm,
        connectionStatus: runtime.connectionStatus,
        transportStatus: runtime.transportStatus,
        authenticationStatus: runtime.authenticationStatus,
        retryAttempt: runtime.retryAttempt,
        retryCount: runtime.retryCount,
        ...(runtime.lastErrorCode ? { errorCode: runtime.lastErrorCode } : {}),
        ...(runtime.lastCloseCode == null ? {} : { closeCode: runtime.lastCloseCode }),
      })
      appendMonitorLog(runtime, {
        at: typeof input.lastErrorAt === 'string' && Number.isFinite(Date.parse(input.lastErrorAt))
          ? input.lastErrorAt
          : typeof input.connectedAt === 'string' && Number.isFinite(Date.parse(input.connectedAt))
            ? input.connectedAt
            : new Date().toISOString(),
        level: ['error', 'auth-required', 'invalid-search'].includes(runtime.connectionStatus) ? 'error'
          : runtime.authenticationStatus === 'authenticated' ? 'success'
            : runtime.connectionStatus === 'reconnecting' ? 'warn' : 'info',
        event: 'state',
        connectionStatus: runtime.connectionStatus,
        transportStatus: runtime.transportStatus,
        authenticationStatus: runtime.authenticationStatus,
        retryAttempt: runtime.retryAttempt,
        ...(typeof input.lastErrorCode === 'string' ? { errorCode: input.lastErrorCode.slice(0, 100) } : {}),
        ...(Number.isInteger(input.lastCloseCode) ? { closeCode: Number(input.lastCloseCode) } : {}),
      })
    }
    this.runtime.set(target.id, runtime)
    this.emitChanged()
  }

  handleLiveFrame(realm: MarketRealm, value: unknown): void {
    if (!value || typeof value !== 'object') return
    const input = value as {
      searchId?: unknown
      receivedAt?: unknown
      parsed?: unknown
      listingCount?: unknown
      tokenCount?: unknown
      payloadLength?: unknown
      parseError?: unknown
      messageKeys?: unknown
      auth?: unknown
      count?: unknown
      resultType?: unknown
      resultLength?: unknown
    }
    const target = this.purchaseTargets.find((candidate) => candidate.id === input.searchId)
    if (!target || target.search.realm !== realm || target.status !== 'armed') return
    const runtime = this.runtime.get(target.id) || this.disabledRuntime(target.id)
    const receivedAt = typeof input.receivedAt === 'string' && Number.isFinite(Date.parse(input.receivedAt))
      ? input.receivedAt
      : new Date().toISOString()
    const parsed = input.parsed === true
    const listingCount = Number.isInteger(input.listingCount) ? Math.max(0, Math.min(500, Number(input.listingCount))) : 0
    const tokenCount = Number.isInteger(input.tokenCount) ? Math.max(0, Math.min(100, Number(input.tokenCount))) : 0
    const notificationCount = listingCount + tokenCount
    runtime.lastFrameAt = receivedAt
    runtime.frameCount += 1
    if (parsed) runtime.parsedFrameCount += 1
    else runtime.parseErrorCount += 1
    if (notificationCount > 0) {
      runtime.notificationFrameCount += 1
      runtime.notificationCount += notificationCount
      runtime.lastNotificationAt = receivedAt
    }
    const messageKeys = Array.isArray(input.messageKeys)
      ? input.messageKeys.filter((key): key is string => typeof key === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(key)).slice(0, 12)
      : undefined
    const resultType = ['array', 'string', 'object', 'other'].includes(String(input.resultType))
      ? input.resultType as MonitorLogEntry['resultType']
      : undefined
    appendMonitorLog(runtime, {
      at: receivedAt,
      level: parsed ? 'info' : 'error',
      event: parsed ? 'frame' : 'parse-error',
      ...(Number.isInteger(input.payloadLength) ? { payloadLength: Math.max(0, Math.min(1_000_000, Number(input.payloadLength))) } : {}),
      ...(['unsupported-frame', 'frame-too-large', 'invalid-json'].includes(String(input.parseError))
        ? { parseError: input.parseError as MonitorLogEntry['parseError'] } : {}),
      ...(messageKeys ? { messageKeys } : {}),
      ...(typeof input.auth === 'boolean' ? { auth: input.auth } : {}),
      ...(Number.isInteger(input.count) ? { count: Math.max(0, Math.min(1_000_000, Number(input.count))) } : {}),
      ...(resultType ? { resultType } : {}),
      ...(Number.isInteger(input.resultLength) ? { resultLength: Math.max(0, Math.min(1_000_000, Number(input.resultLength))) } : {}),
      listingCount,
      tokenCount,
    })
    if (!parsed) {
      this.logger?.warn('market-monitor', 'live-frame-parse-error', {
        targetId: target.id,
        realm,
        ...(Number.isInteger(input.payloadLength) ? { payloadLength: Number(input.payloadLength) } : {}),
        ...(typeof input.parseError === 'string' ? { parseError: input.parseError } : {}),
      })
    }
    this.runtime.set(target.id, runtime)
    this.emitChanged()
  }

  handleLiveResult(realm: MarketRealm, value: unknown): void {
    if (!value || typeof value !== 'object') return
    const input = value as { searchId?: unknown; listingIds?: unknown; resultTokens?: unknown }
    const target = this.purchaseTargets.find((candidate) => candidate.id === input.searchId)
    if (!target || target.search.realm !== realm || target.status !== 'armed' || this.globalPaused) return
    const ids = Array.isArray(input.listingIds) ? input.listingIds.filter((id): id is string => typeof id === 'string' && LIVE_ID.test(id)).slice(0, 500) : []
    const tokens = Array.isArray(input.resultTokens) ? input.resultTokens.filter((token): token is string => typeof token === 'string'
      && token.length <= 4_096 && /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/.test(token)).slice(0, 100) : []
    if (!ids.length && !tokens.length) return
    this.logger?.info('market-monitor', 'live-result-received', {
      targetId: target.id,
      realm,
      listingCount: ids.length,
      tokenCount: tokens.length,
    })
    const now = Date.now()
    this.pruneDedupe(now)
    const entry = this.burst.get(target.id) || { target, listingIds: new Set<string>(), resultTokens: new Set<string>() }
    for (const id of ids) {
      const key = `${realm}:${target.search.searchCode}:${id}`
      if (this.dedupe.has(key)) continue
      this.dedupe.set(key, now)
      entry.listingIds.add(id)
    }
    for (const token of tokens) {
      const tokenHash = createHash('sha256').update(token).digest('base64url')
      const key = `${realm}:${target.search.searchCode}:token:${tokenHash}`
      if (this.dedupe.has(key)) continue
      this.dedupe.set(key, now)
      entry.resultTokens.add(token)
    }
    if (!entry.listingIds.size && !entry.resultTokens.size) return
    this.burst.set(target.id, entry)
    if (!this.burstTimer) this.burstTimer = setTimeout(() => void this.flushBurst(), 250)
  }

  skipOpportunity(id: string): void {
    this.setOpportunityStatus(id, 'skipped')
  }

  async attemptOpportunity(id: string): Promise<MarketOpportunityAttemptResult> {
    const opportunity = this.opportunities.find((candidate) => candidate.id === id)
    const target = opportunity && this.purchaseTargets.find((candidate) => candidate.id === opportunity.targetId)
    if (!opportunity || !target || !['actionable', 'error', 'expired'].includes(opportunity.status)) return 'error'
    opportunity.status = 'attempting'
    this.emitChanged()
    const ref = { realm: opportunity.realm, listingId: opportunity.listingId, queryId: opportunity.searchCode, sourceUrl: target.search.canonicalUrl }
    try {
      const result = await this.manager.visitHideout(ref)
      if (!result.ok) {
        // A 400 means the game client is offline or the character is not in
        // a hideout. The listing is still retryable, so do not turn it into a
        // terminal validation error.
        opportunity.status = 'actionable'
        this.logger?.warn('market-monitor', 'visit-hideout-unavailable', {
          targetId: target.id,
          realm: opportunity.realm,
          listingId: opportunity.listingId,
        })
        this.scheduleSave()
        this.emitChanged()
        return 'game-offline'
      }
      opportunity.status = 'attempted'
      opportunity.attemptedAt = new Date().toISOString()
      this.logger?.info('market-monitor', 'visit-hideout-requested', {
        targetId: target.id,
        realm: opportunity.realm,
        listingId: opportunity.listingId,
      })
      this.scheduleSave()
      this.emitChanged()
      return 'attempted'
    } catch (error) {
      if (process.env.ELECTRON_RENDERER_URL) {
        const detail = error instanceof Error ? error.message : String(error)
        console.warn(`[Market monitor] visit hideout failed realm=${opportunity.realm} listing=${opportunity.listingId}: ${detail}`)
      }
      const message = error instanceof Error ? error.message.toLowerCase() : ''
      const unavailable = message.includes('hideout token') || message.includes('listing') && message.includes('not')
      const status = error instanceof OfficialTradeRequestError ? error.status : undefined
      const loginRequired = status === 401 || status === 403
      const rateLimited = status === 429
      const gone = status === 404 || status === 410
      opportunity.status = unavailable || gone ? 'unavailable' : 'error'
      this.logger?.warn('market-monitor', 'visit-hideout-failed', {
        targetId: target.id,
        realm: opportunity.realm,
        listingId: opportunity.listingId,
        resultingStatus: opportunity.status,
        error: logErrorDetails(error),
      })
      this.scheduleSave()
      this.emitChanged()
      if (unavailable || gone) return 'unavailable'
      if (loginRequired) return 'login-required'
      if (rateLimited) return 'rate-limited'
      return 'error'
    }
  }

  private syncAll(): void {
    for (const realm of ['cn', 'global'] as const) this.syncRealm(realm)
  }

  private syncRealm(realm: MarketRealm): void {
    const configs = this.globalPaused ? [] : this.purchaseTargets
      .filter((target) => target.search.realm === realm && target.status === 'armed')
      .slice(0, MAX_ACTIVE_PURCHASE_TARGETS)
      .map((target) => ({ searchId: target.id, realm, liveUrl: liveUrl(target) }))
    if (configs.length) this.manager.ensureMonitoringView(realm)
    this.manager.sendMonitorSync(realm, configs)
    const active = new Set(configs.map((config) => config.searchId))
    for (const target of this.purchaseTargets.filter((candidate) => candidate.search.realm === realm)) {
      if (!active.has(target.id)) this.runtime.set(target.id, this.disabledRuntime(target.id))
      else if (!this.runtime.has(target.id) || this.runtime.get(target.id)?.connectionStatus === 'disabled') {
        this.runtime.set(target.id, {
          ...this.disabledRuntime(target.id),
          connectionStatus: 'connecting', transportStatus: 'connecting', authenticationStatus: 'pending',
        })
      }
    }
  }

  private async flushBurst(): Promise<void> {
    this.burstTimer = undefined
    const entries = [...this.burst.values()]
    this.burst.clear()
    const detectedAt = new Date().toISOString()
    const created: MarketOpportunity[] = []
    const prefetchedPayloads = new Map<string, unknown>()
    this.logger?.info('market-monitor', 'opportunity-flush-started', {
      targets: entries.length,
      listingIds: entries.reduce((total, entry) => total + entry.listingIds.size, 0),
      resultTokens: entries.reduce((total, entry) => total + entry.resultTokens.size, 0),
    })
    for (const entry of entries) {
      const batchId = randomUUID()
      const batchOpportunityIds: string[] = []
      const addOpportunity = (listingId: string, prefetchedPayload?: unknown, alreadyReserved = false) => {
        const key = `${entry.target.search.realm}:${entry.target.search.searchCode}:${listingId}`
        if (!alreadyReserved) {
          if (this.dedupe.has(key)) return
          this.dedupe.set(key, Date.now())
        }
        const opportunity: MarketOpportunity = {
          id: randomUUID(), targetId: entry.target.id, batchId, searchId: entry.target.id,
          realm: entry.target.search.realm, leagueId: entry.target.search.leagueId, searchCode: entry.target.search.searchCode,
          listingId, status: 'detected', detectedAt,
        }
        this.opportunities.push(opportunity)
        created.push(opportunity)
        batchOpportunityIds.push(opportunity.id)
        if (prefetchedPayload) prefetchedPayloads.set(opportunity.id, prefetchedPayload)
      }
      for (const token of [...entry.resultTokens].slice(0, 100)) {
        try {
          const payload = await this.manager.fetchLiveResult(entry.target.search.realm, token, entry.target.search.searchCode)
          const root = payload && typeof payload === 'object' ? payload as { result?: unknown } : {}
          const results = Array.isArray(root.result) ? root.result : []
          for (const result of results.slice(0, 100)) {
            const listingId = result && typeof result === 'object' && typeof (result as { id?: unknown }).id === 'string'
              ? (result as { id: string }).id : ''
            if (LIVE_ID.test(listingId)) addOpportunity(listingId, payload)
          }
        } catch (error) {
          const runtime = this.runtime.get(entry.target.id) || this.disabledRuntime(entry.target.id)
          runtime.lastErrorCode = 'live-fetch-failed'
          this.runtime.set(entry.target.id, runtime)
          this.logger?.warn('market-monitor', 'live-result-fetch-failed', {
            targetId: entry.target.id,
            realm: entry.target.search.realm,
            error: logErrorDetails(error),
          })
        }
      }
      for (const listingId of [...entry.listingIds].slice(0, 100)) {
        addOpportunity(listingId, undefined, true)
      }
      if (batchOpportunityIds.length) this.batches.push({ id: batchId, targetId: entry.target.id, detectedAt, opportunityIds: batchOpportunityIds })
      const runtime = this.runtime.get(entry.target.id) || this.disabledRuntime(entry.target.id)
      runtime.lastOpportunityAt = detectedAt
      runtime.pendingOpportunityCount += batchOpportunityIds.length
      this.runtime.set(entry.target.id, runtime)
    }
    this.trimHistory()
    this.scheduleSave()
    this.emitChanged()

    const actionable: MarketOpportunity[] = []
    for (const entry of entries) {
      const candidates = created.filter((opportunity) => opportunity.targetId === entry.target.id).slice(0, 30)
      for (const candidate of candidates) candidate.status = 'fetching'
      this.emitChanged()
      const applyPayload = async (candidate: MarketOpportunity, payload: unknown) => {
        try {
          const normalized = await (this.callbacks.normalizeListing || ((value, ref) => normalizeMarketListing(value, ref)))(payload, {
            realm: candidate.realm, listingId: candidate.listingId, queryId: candidate.searchCode, sourceUrl: entry.target.search.canonicalUrl,
          })
          candidate.status = 'actionable'
          candidate.fetchedAt = new Date().toISOString()
          const preview = normalized.item.preview
          candidate.item = {
            name: preview.name, baseType: preview.baseType, rarity: preview.rarity,
            iconUrl: normalized.item.iconUrl, price: normalized.source.price?.display,
            itemLevel: preview.itemLevel, quality: preview.quality, sockets: preview.sockets,
            corrupted: preview.corrupted, identified: preview.identified,
            properties: preview.properties, requirements: preview.requirements,
            modifiers: preview.modifiers,
          }
          actionable.push(candidate)
        } catch (error) {
          candidate.status = 'unavailable'
          this.logger?.warn('market-monitor', 'listing-normalization-failed', {
            targetId: entry.target.id,
            realm: candidate.realm,
            listingId: candidate.listingId,
            error: logErrorDetails(error),
          })
          if (process.env.ELECTRON_RENDERER_URL) {
            const message = error instanceof Error ? error.message : String(error)
            console.warn(`[Market monitor] listing normalization failed realm=${candidate.realm} listing=${candidate.listingId}: ${message}`)
          }
        }
      }
      for (const candidate of candidates.filter((item) => prefetchedPayloads.has(item.id))) {
        await applyPayload(candidate, prefetchedPayloads.get(candidate.id))
      }
      const fetchCandidates = candidates.filter((item) => !prefetchedPayloads.has(item.id))
      for (let index = 0; index < fetchCandidates.length; index += 10) {
        const batch = fetchCandidates.slice(index, index + 10)
        try {
          const payload = await this.manager.fetchListings(entry.target.search.realm, batch.map((candidate) => candidate.listingId), entry.target.search.searchCode)
          for (const candidate of batch) await applyPayload(candidate, payload)
        } catch (error) {
          for (const candidate of batch) candidate.status = 'error'
          this.logger?.warn('market-monitor', 'listing-fetch-failed', {
            targetId: entry.target.id,
            realm: entry.target.search.realm,
            listingCount: batch.length,
            error: logErrorDetails(error),
          })
        }
        this.scheduleSave()
        this.emitChanged()
        if (actionable.length) this.callbacks.actionable(this.sortForAction(actionable))
      }
      if (!fetchCandidates.length && actionable.length) {
        this.scheduleSave()
        this.emitChanged()
        this.callbacks.actionable(this.sortForAction(actionable))
      }
    }
    this.logger?.info('market-monitor', 'opportunity-flush-finished', {
      created: created.length,
      actionable: actionable.length,
    })
  }

  private sortForAction(opportunities: MarketOpportunity[]): MarketOpportunity[] {
    const targets = new Map(this.purchaseTargets.map((target) => [target.id, target]))
    const sorted = [...opportunities].sort((left, right) => {
      const priority = PRIORITY_SCORE[targets.get(right.targetId)?.priority || 'normal'] - PRIORITY_SCORE[targets.get(left.targetId)?.priority || 'normal']
      return priority || right.detectedAt.localeCompare(left.detectedAt) || left.listingId.localeCompare(right.listingId)
    })
    const queues = new Map<string, MarketOpportunity[]>()
    for (const opportunity of sorted) {
      const queue = queues.get(opportunity.targetId) || []
      queue.push(opportunity)
      queues.set(opportunity.targetId, queue)
    }
    const targetOrder = [...queues.keys()].sort((left, right) => {
      const priority = PRIORITY_SCORE[targets.get(right)?.priority || 'normal'] - PRIORITY_SCORE[targets.get(left)?.priority || 'normal']
      return priority || left.localeCompare(right)
    })
    const result: MarketOpportunity[] = []
    while (result.length < sorted.length) {
      for (const searchId of targetOrder) {
        const next = queues.get(searchId)?.shift()
        if (next) result.push(next)
      }
    }
    return result
  }

  private sortedOpportunities(): MarketOpportunity[] {
    return [...this.opportunities].sort((left, right) => right.detectedAt.localeCompare(left.detectedAt))
  }

  private setOpportunityStatus(id: string, status: MarketOpportunity['status']): void {
    const opportunity = this.opportunities.find((candidate) => candidate.id === id)
    if (!opportunity) return
    for (const candidate of this.opportunities) {
      if (candidate.realm === opportunity.realm && candidate.listingId === opportunity.listingId) candidate.status = status
    }
    this.scheduleSave()
    this.emitChanged()
  }

  private expireOld(): void {
    const cutoff = Date.now() - 120_000
    let changed = false
    for (const opportunity of this.opportunities) {
      if (['detected', 'fetching', 'actionable', 'error'].includes(opportunity.status) && Date.parse(opportunity.detectedAt) < cutoff) {
        opportunity.status = 'expired'
        changed = true
      }
    }
    if (changed) {
      this.scheduleSave()
      this.emitChanged()
    }
  }

  private pruneDedupe(now: number): void {
    const cutoff = now - 86_400_000
    for (const [key, timestamp] of this.dedupe) if (timestamp < cutoff) this.dedupe.delete(key)
    while (this.dedupe.size > 5_000) this.dedupe.delete(this.dedupe.keys().next().value as string)
  }

  private trimHistory(): void {
    const cutoff = Date.now() - 86_400_000
    this.opportunities = this.sortedOpportunities().filter((opportunity) => Date.parse(opportunity.detectedAt) >= cutoff).slice(0, MAX_OPPORTUNITIES)
    const retained = new Set(this.opportunities.map((opportunity) => opportunity.id))
    this.batches = this.batches.map((batch) => ({ ...batch, opportunityIds: batch.opportunityIds.filter((id) => retained.has(id)) }))
      .filter((batch) => batch.opportunityIds.length).slice(-200)
  }

  private disabledRuntime(targetId: string): MonitorRuntimeState {
    return {
      targetId, searchId: targetId, connectionStatus: 'disabled', transportStatus: 'closed',
      authenticationStatus: 'unknown', retryAttempt: 0, retryCount: 0, frameCount: 0, parsedFrameCount: 0,
      parseErrorCount: 0, notificationFrameCount: 0, notificationCount: 0, pendingOpportunityCount: 0,
    }
  }

  private emitChanged(): void {
    this.callbacks.changed(this.snapshot())
  }

  private load(legacySearches?: () => readonly SavedMarketSearch[]): void {
    const loadFile = (candidatePath: string): boolean => {
      if (!existsSync(candidatePath)) return false
      try {
        const parsed = JSON.parse(readFileSync(candidatePath, 'utf8')) as Partial<MonitoringFile>
        if (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2 && parsed.schemaVersion !== 3) return false
        this.applyFile(parsed, legacySearches)
        if (parsed.schemaVersion !== 3 || candidatePath !== this.filePath) this.scheduleSave()
        return true
      } catch { return false }
    }
    if (!loadFile(this.filePath) && !loadFile(`${this.filePath}.backup.json`)
      && !existsSync(this.filePath) && !existsSync(`${this.filePath}.backup.json`)) {
      this.importLegacySearches(legacySearches?.() ?? [], [])
      if (this.purchaseTargets.length) this.scheduleSave()
    }
  }

  private applyFile(input: Partial<MonitoringFile>, legacySearches?: () => readonly SavedMarketSearch[]): void {
    const targets = Array.isArray(input.purchaseTargets) ? input.purchaseTargets.filter(isPurchaseTarget) : []
    this.purchaseTargets = targets.map(({ sourceSearchId, sourceSearchUpdatedAt, sourceSearchChanged, ...target }) => ({
      ...target,
      status: target.status === 'saved' ? 'paused' : target.status,
      search: searchReference(target.search),
    }))
    this.batches = Array.isArray(input.batches) ? structuredClone(input.batches.slice(0, 200)) : []
    this.opportunities = Array.isArray(input.opportunities)
      ? structuredClone(input.opportunities.filter(isOpportunity).slice(0, MAX_OPPORTUNITIES))
      : []
    this.settings = normalizeMonitorSettings(input.settings)
    this.globalPaused = input.globalPaused === true
    if (input.schemaVersion !== 3) this.migrateLegacyHistory()
    // Version 2 already stored the full target list, including intentional deletions.
    if (input.schemaVersion === 1) this.importLegacySearches(legacySearches?.() ?? [], targets)
    this.trimHistory()
  }

  private scheduleSave(): void {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined
      this.saveNow()
    }, 100)
  }

  private saveNow(): void {
    try {
      const directory = path.dirname(this.filePath)
      mkdirSync(directory, { recursive: true })
      const temporaryPath = `${this.filePath}.tmp`
      const backupPath = `${this.filePath}.backup.json`
      const file: MonitoringFile = {
        schemaVersion: 3, purchaseTargets: this.purchaseTargets, batches: this.batches,
        opportunities: this.opportunities, settings: this.settings,
        globalPaused: this.globalPaused, updatedAt: new Date().toISOString(),
      }
      if (existsSync(this.filePath)) copyFileSync(this.filePath, backupPath)
      writeFileSync(temporaryPath, JSON.stringify(file, null, 2), { encoding: 'utf8', mode: 0o600, flush: true })
      renameSync(temporaryPath, this.filePath)
    } catch { /* Persistence failure must not stop live monitoring. */ }
  }

  private migrateLegacyHistory(): void {
    for (const opportunity of this.opportunities) {
      if (!opportunity.targetId) opportunity.targetId = opportunity.searchId
      if (!opportunity.batchId) opportunity.batchId = `legacy:${opportunity.detectedAt}:${opportunity.targetId}`
      opportunity.searchId = opportunity.targetId
    }
    if (!this.batches.length) {
      const groups = new Map<string, OpportunityBatch>()
      for (const opportunity of this.opportunities) {
        const batch = groups.get(opportunity.batchId) || { id: opportunity.batchId, targetId: opportunity.targetId, detectedAt: opportunity.detectedAt, opportunityIds: [] }
        batch.opportunityIds.push(opportunity.id)
        groups.set(batch.id, batch)
      }
      this.batches = [...groups.values()]
    }
  }

  private importLegacySearches(searches: readonly SavedMarketSearch[], targets: readonly LegacyPurchaseTarget[]): void {
    const now = new Date().toISOString()
    const importedIds = new Set(targets.flatMap((target) => [target.id, target.sourceSearchId]))
    for (const search of searches) {
      if (search.monitorStatus === 'saved' || importedIds.has(search.id)) continue
      const status: PurchaseTargetStatus = search.monitorStatus === 'completed' ? 'completed' : search.monitorStatus === 'paused' ? 'paused' : 'armed'
      this.purchaseTargets.push({
        id: search.id,
        name: search.name, note: search.note, status, priority: search.monitorPriority,
        search: searchReference(search), createdAt: search.createdAt, updatedAt: search.updatedAt,
        statusChangedAt: search.monitorStatusChangedAt || now,
      })
    }
  }

  private assertActiveTargetCapacity(): void {
    if (this.purchaseTargets.filter((target) => target.status === 'armed').length >= MAX_ACTIVE_PURCHASE_TARGETS) {
      throw new Error(`At most ${MAX_ACTIVE_PURCHASE_TARGETS} purchase targets can be monitored at once`)
    }
  }

  private enforceActiveTargetLimit(): void {
    const armed = this.purchaseTargets.filter((target) => target.status === 'armed')
      .sort((left, right) => PRIORITY_SCORE[right.priority] - PRIORITY_SCORE[left.priority] || left.createdAt.localeCompare(right.createdAt))
    if (armed.length <= MAX_ACTIVE_PURCHASE_TARGETS) return
    const now = new Date().toISOString()
    for (const target of armed.slice(MAX_ACTIVE_PURCHASE_TARGETS)) {
      target.status = 'paused'
      target.statusChangedAt = now
      target.updatedAt = now
    }
    this.scheduleSave()
  }
}
