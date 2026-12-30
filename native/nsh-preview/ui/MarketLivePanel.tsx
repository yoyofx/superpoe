import { List, signal, Text, View } from 'nsh'
import type { MarketRealm, MonitorTaskPriority } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { marketListing } from './marketTranslation'
import { MarketAlertSound, type LiveAlerts } from './MarketAlertSound'

export interface LiveListing { id: string; name: string; amount: number; currency: string; batchId?: string | null; detectedAt?: number | null }
export interface LiveOpportunity {
  id: string; batchId: string; sequence: number; detectedAt: number; verifiedAt: number; listing: LiveListing;
  league?: string;
  canVisit: boolean; visit: 'pending' | 'sent' | 'unavailable' | null;
}
interface LiveBatch { id: string; sequence: number; detectedAt: number; listingCount: number }
type RateLimitStatus = { source: 'search' | 'fetch'; code: 429 } | { source: 'websocket'; code: 1013 }
type ChangedSource = { status: 'changed'; league: string; label: string; revision: string }
type LiveSource = ChangedSource | { status: 'unavailable' | 'missing' | 'code-only' }
type TargetSelection = { realm: MarketRealm; targetId: string; label: string }
type LiveDiagnosticCode = 'connecting' | 'open' | 'authenticated' | 'auth-rejected' | 'reconnecting' | 'fetch-complete' | 'fetch-failed' | 'stopped'
interface LiveDiagnostics {
  transport: 'closed' | 'connecting' | 'open'
  authentication: 'unknown' | 'pending' | 'authenticated' | 'rejected'
  frameCount: number
  lastFrameAt: number | null
  events: Array<{ code: LiveDiagnosticCode; at: number }>
}
export interface LiveTargetState {
  id: string
  label: string
  phase: string
  priority: MonitorTaskPriority
  rateLimit?: RateLimitStatus | null
  diagnostics?: LiveDiagnostics | null
  league: string
  historyLeague?: string
  source?: LiveSource | null
  syncing?: boolean
  rows: LiveListing[]
  batches: LiveBatch[]
  opportunities: LiveOpportunity[]
  batchError: boolean
}
export type LiveTargetHistory = Pick<LiveTargetState, 'id' | 'label' | 'league' | 'historyLeague' | 'opportunities' | 'batchError'>
export interface LiveState { realm: MarketRealm; targets: LiveTargetState[]; deletedTargets: LiveTargetHistory[]; notice: string | null }


function liveLabel(phase: string | undefined, t: Translate): string {
  switch (phase) {
    case 'paused': return t('marketplace.liveTargetPaused')
    case 'completed': return t('marketplace.liveTargetCompleted')
    case 'connecting': return t('marketplace.connectingLiveProgress')
    case 'connected': return t('marketplace.liveMonitoringActive')
    case 'reconnecting': return t('marketplace.waitingToReconnectLiveProgress')
    case 'no-saved-search': return t('marketplace.saveASearchInThisRealmFirst')
    case 'target-save-failed': return t('marketplace.purchaseTargetCouldNotBeSaved')
    case 'target-priority-failed': return t('marketplace.couldNotUpdateThisLiveTargetPriority')
    case 'target-complete-failed': return t('marketplace.couldNotCompleteThisLiveTarget')
    case 'target-delete-failed': return t('marketplace.couldNotDeleteThisPurchaseTarget')
    case 'target-synced': return t('marketplace.savedSearchConditionsSynced')
    case 'target-sync-failed': return t('marketplace.couldNotSyncTheSavedSearchOriginalConditions')
    case 'target-limit': return t('marketplace.atMostFiveLiveTargetsCanRunAtOnce')
    case 'page-unavailable': return t('marketplace.openThisRealmMarketplacePageBeforeStartingLive')
    case 'auth-required': return t('marketplace.signInToThisRealmBeforeStartingLive')
    case 'invalid-search': return t('marketplace.theOfficialSearchIsInvalidSaveAnUpdatedSearch')
    case 'fetch-failed': return t('marketplace.couldNotVerifyNewListingsLiveStopped')
    case 'rate-limited': return t('marketplace.theMarketplaceLimitedThisConnectionLiveStopped')
    case 'connection-failed': return t('marketplace.liveConnectionEndedCheckThePageAndTryAgain')
    default: return t('marketplace.noLiveTargetInThisRealm')
  }
}

export function targetActive(state: LiveTargetState | null | undefined): boolean {
  return state?.phase === 'connecting' || state?.phase === 'connected' || state?.phase === 'reconnecting'
}

export function liveActive(state: LiveState | null | undefined): boolean {
  return state?.targets.some(targetActive) ?? false
}

export function MarketLivePanel(props: { t: Translate; alerts: LiveAlerts; state: LiveState | null; unavailable: boolean;
  command: (name: string, args?: { realm: MarketRealm; targetId: string; priority?: MonitorTaskPriority; revision?: string }) => void; chooseSearch: () => void }) {
  const { t } = props
  const selected = signal('')
  const deleting = signal<TargetSelection | null>(null)
  const syncDraft = signal<(TargetSelection & { source: ChangedSource }) | null>(null)
  const targets = () => props.state?.targets ?? []
  const target = () => targets().find(item => item.id === selected()) ?? targets()[0]
  const active = () => targetActive(target())
  const completed = () => target()?.phase === 'completed'
  const source = () => target()?.source
  const changedSource = () => {
    const current = source()
    return current?.status === 'changed' ? current : null
  }
  const priorities = () => [
    { value: 'high', label: t('marketplace.high') },
    { value: 'normal', label: t('marketplace.normal') },
    { value: 'low', label: t('marketplace.low') },
  ] as const
  const label = (item: LiveTargetState) => `${item.label || t('common.search')} · ${item.league} · ${item.id.slice(0, 6)}`
  function selectTarget(id: string) {
    selected.set(id)
    deleting.set(null)
    syncDraft.set(null)
  }
  function requestDelete() {
    const current = target()
    if (current && props.state && !props.unavailable) {
      syncDraft.set(null)
      deleting.set({ realm: props.state.realm, targetId: current.id, label: label(current) })
    }
  }
  function confirmDelete() {
    const draft = deleting()
    if (!draft || props.unavailable || props.state?.realm !== draft.realm || target()?.id !== draft.targetId) return
    deleting.set(null)
    props.command('live-delete', { realm: draft.realm, targetId: draft.targetId })
  }
  function requestSync() {
    const current = target(), next = changedSource()
    if (!current || !next || !props.state || props.unavailable || current.syncing) return
    deleting.set(null)
    syncDraft.set({ realm: props.state.realm, targetId: current.id, label: label(current), source: next })
  }
  const canConfirmSync = (draft: TargetSelection & { source: ChangedSource }) => !props.unavailable
    && props.state?.realm === draft.realm && target()?.id === draft.targetId && !target()?.syncing
    && changedSource()?.revision === draft.source.revision
  function confirmSync() {
    const draft = syncDraft()
    if (!draft || !canConfirmSync(draft)) return
    syncDraft.set(null)
    props.command('live-sync', { realm: draft.realm, targetId: draft.targetId, revision: draft.source.revision })
  }
  function control(name: 'live-start' | 'live-stop' | 'live-complete') {
    const id = target()?.id
    if (id && props.state) props.command(name, { realm: props.state.realm, targetId: id })
  }
  function setPriority(priority: MonitorTaskPriority) {
    const current = target()
    if (current && props.state && current.priority !== priority) {
      props.command('live-set-priority', { realm: props.state.realm, targetId: current.id, priority })
    }
  }
  const rateLimitLabel = () => {
    const rateLimit = target()?.rateLimit
    return rateLimit ? `${rateLimit.source === 'search' ? t('marketplace.searchHttp') : rateLimit.source === 'fetch' ? t('marketplace.fetchHttp') : 'WebSocket'} ${rateLimit.code}` : ''
  }
  const soundSettings = signal(false)
  const showDiagnostics = signal(false)
  const diagnosticLabel = (code: LiveDiagnosticCode) => ({
    connecting: t('marketplace.connecting'),
    open: t('marketplace.socketOpen'),
    authenticated: t('marketplace.authenticationSucceeded'),
    'auth-rejected': t('marketplace.authenticationRejected'),
    reconnecting: t('marketplace.reconnecting'),
    'fetch-complete': t('marketplace.fetchComplete'),
    'fetch-failed': t('marketplace.fetchFailed'),
    stopped: t('marketplace.stopped'),
  })[code]
  const diagnosticsSummary = () => {
    const diagnostics = target()?.diagnostics
    if (!diagnostics) return t('marketplace.noConnectionDiagnosticsYet')
    const transport = { closed: t('marketplace.closed'), connecting: t('marketplace.connectingStatus'), open: t('marketplace.open') }[diagnostics.transport]
    const authentication = { unknown: t('marketplace.unknown'), pending: t('marketplace.pending'), authenticated: t('marketplace.authenticated'), rejected: t('marketplace.rejected') }[diagnostics.authentication]
    const last = diagnostics.lastFrameAt == null ? '—' : new Date(diagnostics.lastFrameAt).toLocaleTimeString()
    return t('marketplace.socketAuthFramesLast', { transport, authentication, frameCount: diagnostics.frameCount, last })
  }
  const batchLabel = (batch: LiveBatch) => t('marketplace.batchVerified', { sequence: batch.sequence, count: batch.listingCount })
  return <View style={{ gap: 10 }}>
    <View style={{ gap: 4 }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('marketplace.purchaseTargets')}</Text>
      <Caption color="#a79a80" value={t('marketplace.monitorSavedSearchesForNewlyVerifiedListings')} />
    </View>
    <View style={{ ...row, padding: 9, borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
      <Action label={t('marketplace.useSavedSearchForLiveTarget')}
        disabled={props.unavailable} onPress={() => props.command('live-create')} />
      <Action label={t('marketplace.chooseASavedSearchForLive')}
        disabled={props.unavailable} onPress={props.chooseSearch} />
      <Action label={t('marketplace.liveAlertSettings')}
        selected={soundSettings()} onPress={() => soundSettings.set(!soundSettings())} />
    </View>
    <If when={soundSettings()}><MarketAlertSound t={t} alerts={props.alerts} /></If>
    <If when={targets().length > 1}>
      <List each={targets()} keyExtractor={(item: LiveTargetState) => item.id} estimatedItemSize={58} style={{ height: Math.min(targets().length, 3) * 58 }}>
        {(item: () => LiveTargetState) => <View style={{ ...row, padding: 6, marginBottom: 4, borderWidth: 1, borderColor: target()?.id === item().id ? '#967846' : '#333333', backgroundColor: '#191a15' }}>
          <Action label={label(item())} accessibilityLabel={t('marketplace.selectLiveTarget') + ': ' + label(item())}
            selected={target()?.id === item().id} onPress={() => selectTarget(item().id)} />
          <Caption color={targetActive(item()) ? '#9fc497' : '#a79a80'} value={liveLabel(item().phase, t)} />
        </View>}
      </List>
    </If>
    <View style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#333333', backgroundColor: '#1a1b15' }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <Text style={{ color: '#dfc995', fontSize: 14 }}>{target() ? label(target()!) : t('marketplace.noTargetSelected')}</Text>
        <Caption color={active() ? '#9fc497' : '#b7aa91'} value={liveLabel(target()?.phase, t)} />
      </View>
      <If when={target()}>
        <View style={row}>
          <Caption value={t('marketplace.liveTargetPriority')} />
          {priorities().map(({ value, label }) => <Action label={label}
            accessibilityLabel={t('marketplace.setLivePriority', { label })}
            disabled={props.unavailable || target()?.priority === value} selected={target()?.priority === value} onPress={() => setPriority(value)} />)}
        </View>
      </If>
      <View style={row}>
        <Action label={t('marketplace.startLive')}
          disabled={props.unavailable || active() || completed() || !target()} onPress={() => control('live-start')} />
        <Action label={t('marketplace.stopLive')}
          disabled={!active()} onPress={() => control('live-stop')} />
        <Action label={t('marketplace.completeTarget')}
          disabled={props.unavailable || completed() || !target()} onPress={() => control('live-complete')} />
        <Action label={t('marketplace.deleteTargetProgress')}
          disabled={props.unavailable || !target() || !!deleting()} onPress={requestDelete} />
      </View>
    </View>
    <If when={deleting()}>
      <View style={{ gap: 5 }}>
        <Caption value={t('marketplace.deleteThisPurchaseTarget')} />
        <Caption value={deleting()?.label ?? ''} />
        <Caption value={t('marketplace.thisStopsMonitoringForTheSelectedTargetYour')} />
        <View style={row}>
          <Action label={t('marketplace.confirmDeleteTarget')}
            disabled={props.unavailable || props.state?.realm !== deleting()?.realm || target()?.id !== deleting()?.targetId}
            onPress={confirmDelete} />
          <Action label={t('marketplace.cancelTargetDeletion')}
            onPress={() => deleting.set(null)} />
        </View>
      </View>
    </If>
    <If when={target()}>
      <Action label={t('marketplace.connectionDiagnostics')}
        selected={showDiagnostics()} onPress={() => showDiagnostics.set(!showDiagnostics())} />
    </If>
    <If when={showDiagnostics() && target()}>
      <Caption value={diagnosticsSummary()} />
      {(target()?.diagnostics?.events ?? []).slice(-4).map(event =>
        <Caption value={`${new Date(event.at).toLocaleTimeString()} · ${diagnosticLabel(event.code)}`} />)}
    </If>
    <If when={props.state?.notice}><Caption value={liveLabel(props.state?.notice ?? undefined, t)} /></If>
    <If when={target()?.syncing}>
      <Caption value={t('marketplace.checkingTheNewLiveConnectionProgress')} />
    </If>
    <If when={changedSource() && !target()?.syncing}>
      <View style={row}>
        <Caption value={t('marketplace.theSavedSearchHasNewConditions')} />
        <Action label={t('marketplace.syncSavedSearchProgress')}
          disabled={props.unavailable || !!syncDraft()} onPress={requestSync} />
      </View>
    </If>
    <If when={source()?.status === 'code-only'}>
      <Caption value={t('marketplace.theSourceHasOnlyASearchCodeExistingLive')} />
    </If>
    <If when={source()?.status === 'missing' || source()?.status === 'unavailable'}>
      <Caption value={t('marketplace.theSourceSavedSearchIsUnavailableExisting')} />
    </If>
    <If when={syncDraft()}>
      <View style={{ gap: 5 }}>
        <Caption value={t('marketplace.useTheUpdatedConditionsForThisTarget')} />
        <Caption value={`${syncDraft()?.label ?? ''} → ${syncDraft()?.source.label || t('common.search')} · ${syncDraft()?.source.league ?? ''}`} />
        <Caption value={t('marketplace.aRunningTargetReconnectsPausedOrCompleted')} />
        <View style={row}>
          <Action label={t('marketplace.confirmSync')}
            disabled={!syncDraft() || !canConfirmSync(syncDraft()!)} onPress={confirmSync} />
          <Action label={t('marketplace.cancelSync')} onPress={() => syncDraft.set(null)} />
        </View>
      </View>
    </If>
    <If when={rateLimitLabel()}><Caption value={rateLimitLabel()} /></If>
    <If when={target()?.batchError}>
      <Caption value={t('marketplace.couldNotReadOrSaveThisTargetLiveBatches')} />
    </If>
    <If when={!!target()?.batches.length}>
      <Text style={{ color: '#dfc995', fontSize: 14 }}>{t('marketplace.recentLiveBatches')}</Text>
      <List each={target()?.batches ?? []} keyExtractor={(batch: LiveBatch) => batch.id} estimatedItemSize={38} style={{ height: 80 }}>
        {(batch: () => LiveBatch) => <View style={{ ...row, paddingHorizontal: 8, paddingVertical: 5, borderBottomWidth: 1, borderColor: '#36362b', backgroundColor: '#161616' }}>
          <Caption value={batchLabel(batch())} />
          <Caption color="#9e927c" value={new Date(batch().detectedAt).toLocaleTimeString()} />
        </View>}
      </List>
    </If>
    <If when={!!target()?.rows.length}>
      <Text style={{ color: '#dfc995', fontSize: 14 }}>{t('marketplace.verifiedNewListings') + ': ' + target()?.rows.length}</Text>
      <List each={target()?.rows ?? []} keyExtractor={(item: LiveListing) => item.id} estimatedItemSize={38} style={{ height: 118 }}>
        {(item: () => LiveListing) => <View style={{ paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: '#36362b', backgroundColor: '#161616' }}>
          <Caption value={marketListing(t, item())} />
        </View>}
      </List>
    </If>
  </View>
}
