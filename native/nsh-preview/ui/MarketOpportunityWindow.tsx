import { cleanup, effect, host, List, signal, Text, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import type { MarketRealm, MonitorTaskPriority } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { targetActive, type LiveListing, type LiveState } from './MarketLivePanel'
import { createAlertPreferences, createChimePlayer } from './MarketAlertSound'

const windowId = 'market-opportunities'
const quietMs = 10_000
const seenMs = 24 * 60 * 60 * 1000
const maxSeenPerRealm = 5000
const maxVisible = 6

export type QueueCommand = (realm: MarketRealm, name: 'live-stop' | 'live-complete' | 'visit-live-opportunity',
  args: { realm: MarketRealm; targetId: string; opportunityId?: string }) => boolean

interface TargetHit {
  label: string
  opportunityId?: string
  visit?: string | null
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
  let send: QueueCommand | undefined
  const selected = signal('')
  const target = signal('')
  const warning = signal('')
  const counts = signal({ cn: 0, global: 0 })
  const player = createChimePlayer()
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
    player.stop()
    clearTimeout(previewExpiry)
    presented = []
    rows.set([])
    selected.set('')
    target.set('')
    warning.set('')
    Window.get(windowId)?.close()
  }

  function dismiss() {
    if (presented.length) dismissed = true
    close()
  }

  const current = () => rows().find(item => item.key === selected()) ?? rows()[0]
  const hit = () => current()?.hits.find(entry => entry.targetId === target()) ?? current()?.hits[0]
  function choose(item: Opportunity) {
    selected.set(item.key)
    target.set('')
    warning.set('')
    clearTimeout(expiry)
  }
  function skip() {
    const key = current()?.key
    presented = presented.filter(entry => entry.key !== key)
    if (!presented.length) return close()
    rows.set(rankVisible(presented))
    choose(rows()[0])
  }
  function act(action: Parameters<QueueCommand>[1]) {
    const item = current()
    const match = hit()
    if (!item || !match || (action === 'visit-live-opportunity' && !match.opportunityId)) return
    choose(item)
    target.set(match.targetId)
    const sent = send?.(item.realm, action, { realm: item.realm, targetId: match.targetId,
      ...(action === 'visit-live-opportunity' ? { opportunityId: match.opportunityId } : {}) })
    if (!sent) warning.set(t('Target unavailable or busy.', '目标不可用或正在处理。', '目標無法使用或正在處理。', '대상을 사용할 수 없거나 처리 중입니다.'))
  }
  function OpportunityWindow() {
    const win = currentWindow()
    effect(() => win.set({ title: title() }))
    win.on('closePress', dismiss)
    return <View style={{ flex: 1, minHeight: 0, backgroundColor: '#10110d', borderWidth: 1, borderColor: '#665438', gap: 8, padding: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 7, borderBottomWidth: 1, borderColor: '#514433' }}>
        <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('Market opportunities', '集市机会', '市集機會', '거래 기회')}</Text>
        <Caption color="#b5a584" value={t('Verified new listings', '已核验的新挂单', '已核驗的新刊登', '확인된 새 매물') + ': ' + rows().length} />
      </View>
      <If when={!rows().length} else={<List each={rows()} keyExtractor={(item: Opportunity) => item.key} estimatedItemSize={52} style={{ flex: 1, minHeight: 0 }}>
        {(item: () => Opportunity) => <View style={{ gap: 3, paddingHorizontal: 8, paddingVertical: 6, marginBottom: 4, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#1a1b15' }}>
          <Action onPress={() => choose(item())} selected={item().key === current()?.key} label={
            (item().realm === 'cn' ? t('China', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌'))
              + ' · ' + item().hits[0].listing.name + ' · ' + item().hits[0].listing.amount + ' ' + item().hits[0].listing.currency
              + (item().hits.length > 1 ? ' · ' + t(`Matched targets: ${item().hits.length}`, `命中 ${item().hits.length} 个目标`,
                `命中 ${item().hits.length} 個目標`, `일치한 목표: ${item().hits.length}개`) : '')
          } />
        </View>}
      </List>}>
        <View style={{ flex: 1, gap: 6, padding: 10, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#1a1b15' }}>
          <Caption color="#b9ad91" value={t('Overlay preview · Sample listing', '浮窗预览 · 示例挂单', '浮窗預覽 · 範例刊登', '오버레이 미리보기 · 예시 매물')} />
          <Text style={{ color: '#e6d5b2', fontSize: 14 }}>{t('Amethyst Ring · 1 exalted', '紫晶戒指 · 1 崇高石', '紫晶戒指 · 1 崇高石', '자수정 반지 · 엑잘티드 오브 1개')}</Text>
        </View>
      </If>
      <If when={!!current()}>
        <View style={row}>
          <Caption value={current()?.hits[0].listing.name ?? ''} />
          <Action label={t('Previous', '上一件', '上一件', '이전')} onPress={() => choose(rows()[(rows().indexOf(current()!) + rows().length - 1) % rows().length])} />
          <Action label={t('Next', '下一件', '下一件', '다음')} onPress={() => choose(rows()[(rows().indexOf(current()!) + 1) % rows().length])} />
          <Action label={t('Skip listing', '跳过挂单', '略過刊登', '매물 건너뛰기')} onPress={skip} />
        </View>
        <View style={row}>
          {current()?.hits.map(entry => <Action label={entry.label} selected={entry.targetId === hit()?.targetId}
            onPress={() => { choose(current()!); target.set(entry.targetId) }} />)}
        </View>
        <View style={row}>
          <Action label={t('Visit hideout', '尝试前往藏身处', '嘗試前往藏身處', '은신처 방문')} disabled={!hit()?.opportunityId} onPress={() => act('visit-live-opportunity')} />
          <Action label={t('Pause target', '暂停目标', '暫停目標', '목표 중지')} onPress={() => act('live-stop')} />
          <Action label={t('Complete target', '完成目标', '完成目標', '목표 완료')} onPress={() => act('live-complete')} />
        </View>
        <If when={!!warning() || !!hit()?.visit}><Caption value={warning() || (hit()?.visit === 'sent'
          ? t('Request sent', '请求已发送', '請求已送出', '요청 전송됨') : hit()?.visit === 'pending'
          ? t('Pending confirmation', '等待确认', '等待確認', '확인 대기') : t('Unavailable', '无法核验', '無法核實', '사용 불가'))} /></If>
      </If>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <Caption color="#9f947d" value={t('Availability may change.', '可用状态可能变化。', '可用狀態可能變化。', '이용 가능 상태는 바뀔 수 있습니다.')} />
        <Action label={t('Dismiss opportunities', '关闭机会提醒', '關閉機會提醒', '기회 알림 닫기')} onPress={dismiss} />
      </View>
    </View>
  }

  function openWindow() {
    if (Window.get(windowId)) return
    Window.open(() => <OpportunityWindow />, {
      id: windowId, kind: 'panel', level: 'floating', parent: 'main', title: title(),
      defaultSize: { width: 510, height: 442 }, resizable: true, closeOnPress: false, activate: false,
    })
  }

  // Preview never enters the listing, deduplication or announcement queues. Real hits take priority.
  let previewExpiry: ReturnType<typeof setTimeout> | undefined
  function preview() {
    if (presented.length) return
    clearTimeout(previewExpiry)
    openWindow()
    previewExpiry = setTimeout(close, quietMs)
  }

  const preferences = createAlertPreferences(next => {
    if (!next.soundEnabled || !next.volume) player.stop()
    if (next.overlayEnabled && !next.doNotDisturb) return
    pending = []
    clearTimeout(batch)
    batch = undefined
    clearTimeout(expiry)
    alertSession++
    announced = false
    if (presented.length) close()
  })
  const suppressed = () => {
    const settings = preferences.current()
    return settings && (!settings.overlayEnabled || settings.doNotDisturb)
  }

  async function showBatch() {
    batch = undefined
    checking = true
    let allowed = false
    try {
      await preferences.load()
      allowed = !suppressed() && await host.call('market.opportunitiesAllowed') === true
    } catch { /* Require both settings and foreground permission for automatic alerts. */ }
    checking = false
    const updates = pending
    pending = []
    if (!alive || !allowed || suppressed() || dismissed || !updates.length) return
    clearTimeout(previewExpiry)
    presented = [...presented, ...updates]
    const visible = rankVisible(presented)
    rows.set(visible)
    openWindow()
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
      const settings = preferences.current()!
      if (!settings.soundEnabled || !settings.volume) return
      const session = alertSession
      const current = () => alive && !dismissed && alertSession === session && !!Window.get(windowId)
        && preferences.current() === settings
        && rows().some(item => item.hits.some(({ listing }) => listing.batchId && batchIds.includes(listing.batchId)))
      void host.call('market.opportunitiesAllowed', 'sound').then(granted => {
        if (granted === true && current()) return player.play(settings.soundId, settings.volume, current)
      }).catch(() => { /* A sound failure does not affect monitoring. */ })
    }
  }

  cleanup(() => {
    alive = false
    clearTimeout(previewExpiry)
    clearTimeout(batch)
    clearTimeout(expiry)
  })

  function receive(state: LiveState) {
    counts.set({ ...counts(), [state.realm]: state.targets.filter(targetActive).length })
    const current = new Map<string, TargetHit[]>()
    for (const target of state.targets.filter(targetActive)) {
      for (const listing of target.rows) {
        const record = target.opportunities.find(entry => entry.listing.id === listing.id && entry.batchId === listing.batchId)
        const hit = { targetId: target.id, label: target.label || target.id.slice(0, 6), priority: target.priority, listing,
          opportunityId: record?.canVisit ? record.id : undefined, visit: record?.visit }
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
    if (!fresh.length || suppressed()) return
    if (now - lastArrival >= quietMs) {
      dismissed = false
      announced = false
      alertSession++
    }
    lastArrival = now
    clearTimeout(expiry)
    if (!selected()) expiry = setTimeout(() => { if (presented.length) close() }, quietMs)
    if (dismissed) return
    pending = [...pending, ...fresh]
    if (!checking && batch === undefined) batch = setTimeout(() => void showBatch(), 250)
  }
  function connect(handler: QueueCommand) {
    send = handler
    return () => { if (send === handler) send = undefined }
  }
  return { receive, preferences, preview, connect, activeCount: () => counts().cn + counts().global, pendingCount: () => rows().length }
}
