import { cleanup, effect, host, List, signal, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import type { MarketRealm, MonitorTaskPriority } from '@/types/market'
import { Action, Caption } from './controls'
import type { Translate } from './editors'
import { targetActive, type LiveListing, type LiveState } from './MarketLivePanel'
import { playMarketChime } from './MarketAlertSound'

const windowId = 'market-opportunities'
const quietMs = 10_000
const seenMs = 24 * 60 * 60 * 1000
const maxSeenPerRealm = 5000
const maxVisible = 6

interface TargetHit {
  targetId: string
  priority: MonitorTaskPriority
  listing: LiveListing
}

interface Opportunity {
  key: string
  realm: MarketRealm
  listingId: string
  firstSeenAt: number
  hits: TargetHit[]
}

const priorityRank: Record<MonitorTaskPriority, number> = { high: 2, normal: 1, low: 0 }

function compareHits(left: TargetHit, right: TargetHit) {
  return priorityRank[right.priority] - priorityRank[left.priority]
    || (right.listing.detectedAt ?? 0) - (left.listing.detectedAt ?? 0)
}

function rankVisible(candidates: Opportunity[]) {
  const ranked = [...candidates].sort((left, right) => {
    const a = left.hits[0]
    const b = right.hits[0]
    return priorityRank[b.priority] - priorityRank[a.priority]
      || (b.listing.detectedAt ?? right.firstSeenAt) - (a.listing.detectedAt ?? left.firstSeenAt)
  })
  const selected = new Set<string>()
  const represented = new Set<string>()
  // Reserve one of the visible slots per leading target, then fill by rank.
  for (const item of ranked) {
    if (selected.size === maxVisible) break
    const { targetId } = item.hits[0]
    if (represented.has(targetId)) continue
    selected.add(item.key)
    represented.add(targetId)
  }
  for (const item of ranked) {
    if (selected.size === maxVisible) break
    selected.add(item.key)
  }
  return ranked.filter(item => selected.has(item.key))
}

export function createMarketOpportunities(t: Translate) {
  const rows = signal<Opportunity[]>([])
  const seen = { cn: new Map<string, number>(), global: new Map<string, number>() }
  const previous: Record<MarketRealm, Set<string>> = { cn: new Set(), global: new Set() }
  const announcedBatches = new Map<string, number>()
  let presented: Opportunity[] = []
  let pending: Opportunity[] = []
  let batch: ReturnType<typeof setTimeout> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  let alive = true
  let checking = false
  let dismissed = false
  let lastArrival = 0
  let alertSession = 0
  let announced = false
  const title = () => t('SuperPoE2 · Market Opportunities', 'SuperPoE2 · 集市机会', 'SuperPoE2 · 市集機會', 'SuperPoE2 · 거래 기회')

  function close() {
    presented = []
    rows.set([])
    Window.get(windowId)?.close()
  }

  function dismiss() {
    dismissed = true
    close()
  }

  function OpportunityWindow() {
    const win = currentWindow()
    effect(() => win.set({ title: title() }))
    win.on('closePress', dismiss)
    return <View style={{ flex: 1, backgroundColor: '#101822', gap: 6, padding: 12 }}>
      <Caption value={t('Verified new listings', '已核验的新挂单', '已核驗的新刊登', '확인된 새 매물') + ': ' + rows().length} />
      <List each={rows()} keyExtractor={(item: Opportunity) => item.key} estimatedItemSize={24} style={{ flex: 1 }}>
        {(item: () => Opportunity) => <Caption value={
          (item().realm === 'cn' ? t('China', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌'))
            + ' · ' + item().hits[0].listing.name + ' · ' + item().hits[0].listing.amount + ' ' + item().hits[0].listing.currency
            + (item().hits.length > 1 ? ' · ' + t(`Matched targets: ${item().hits.length}`, `命中 ${item().hits.length} 个目标`,
              `命中 ${item().hits.length} 個目標`, `일치한 목표: ${item().hits.length}개`) : '')
        } />}
      </List>
      <Action label={t('Dismiss opportunities', '关闭机会提醒', '關閉機會提醒', '기회 알림 닫기')} onPress={dismiss} />
    </View>
  }

  async function showBatch() {
    batch = undefined
    checking = true
    let allowed = false
    try { allowed = await host.call('market.opportunitiesAllowed') === true } catch { /* No native permission. */ }
    checking = false
    const updates = pending
    pending = []
    if (!alive || !allowed || dismissed || !updates.length) return
    presented = [...presented, ...updates]
    const visible = rankVisible(presented)
    rows.set(visible)
    if (!Window.get(windowId)) {
      Window.open(() => <OpportunityWindow />, {
        id: windowId, kind: 'panel', level: 'floating', parent: 'main', title: title(),
        defaultSize: { width: 440, height: 250 }, resizable: false, closeOnPress: false, activate: false,
      })
    }
    const now = Date.now()
    for (const [id, at] of announcedBatches) {
      if (now - at < seenMs) break
      announcedBatches.delete(id)
    }
    const visibleKeys = new Set(visible.map(item => item.key))
    const batchIds = updates.filter(item => visibleKeys.has(item.key))
      .flatMap(item => item.hits.flatMap(({ listing }) => listing.batchId ? [listing.batchId] : []))
    const firstForBatch = batchIds.some(id => !announcedBatches.has(id))
    for (const id of batchIds) if (!announcedBatches.has(id)) announcedBatches.set(id, now)
    for (const id of announcedBatches.keys()) {
      if (announcedBatches.size <= maxSeenPerRealm) break
      announcedBatches.delete(id)
    }
    if (!announced && firstForBatch) {
      announced = true
      const session = alertSession
      const current = () => alive && !dismissed && alertSession === session && !!Window.get(windowId)
        && rows().some(item => item.hits.some(({ listing }) => listing.batchId && batchIds.includes(listing.batchId)))
      void host.call<number>('market.alertVolume').then(volume => playMarketChime(volume, async () =>
        current() && await host.call('market.opportunitiesAllowed') === true && current(),
      )).catch(() => { /* A sound failure does not affect monitoring. */ })
    }
  }

  cleanup(() => {
    alive = false
    clearTimeout(batch)
    clearTimeout(expiry)
  })

  return (state: LiveState) => {
    const current = new Map<string, TargetHit[]>()
    for (const target of state.targets.filter(targetActive)) {
      for (const listing of target.rows) {
        const hit = { targetId: target.id, priority: target.priority, listing }
        const matches = current.get(listing.id)
        if (matches) matches.push(hit)
        else current.set(listing.id, [hit])
      }
    }
    for (const hits of current.values()) hits.sort(compareHits)
    const refresh = (candidates: Opportunity[]) => candidates.flatMap(item => {
      if (item.realm !== state.realm) return [item]
      const hits = current.get(item.listingId)
      return hits ? [{ ...item, hits }] : []
    })
    pending = refresh(pending)
    if (presented.length) {
      presented = refresh(presented)
      if (presented.length) rows.set(rankVisible(presented))
      else close()
    }
    const now = Date.now()
    const realmSeen = seen[state.realm]
    for (const [id, at] of realmSeen) {
      if (now - at < seenMs) break
      realmSeen.delete(id)
    }
    const fresh: Opportunity[] = []
    for (const [listingId, hits] of current) {
      if (previous[state.realm].has(listingId) || realmSeen.has(listingId)) continue
      realmSeen.set(listingId, now)
      fresh.push({ hits, listingId, firstSeenAt: now, realm: state.realm, key: state.realm + ':' + listingId })
    }
    previous[state.realm] = new Set(current.keys())
    for (const id of realmSeen.keys()) {
      if (realmSeen.size <= maxSeenPerRealm) break
      realmSeen.delete(id)
    }
    if (!fresh.length) return
    if (now - lastArrival >= quietMs) {
      dismissed = false
      announced = false
      alertSession++
    }
    lastArrival = now
    clearTimeout(expiry)
    expiry = setTimeout(close, quietMs)
    if (dismissed) return
    pending = [...pending, ...fresh]
    if (!checking && batch === undefined) batch = setTimeout(() => void showBatch(), 250)
  }
}
