import { cleanup, effect, host, List, signal, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import type { MarketRealm } from '@/types/market'
import { Action, Caption } from './controls'
import type { Translate } from './editors'
import { liveActive, type LiveListing, type LiveState } from './MarketLivePanel'

const windowId = 'market-opportunities'
const quietMs = 10_000
const seenMs = 24 * 60 * 60 * 1000
const maxSeenPerRealm = 5000
const maxVisible = 6

interface Opportunity extends LiveListing {
  key: string
  realm: MarketRealm
}

export function createMarketOpportunities(t: Translate) {
  const rows = signal<Opportunity[]>([])
  const seen = { cn: new Map<string, number>(), global: new Map<string, number>() }
  const previous: Record<MarketRealm, Set<string>> = { cn: new Set(), global: new Set() }
  let pending: Opportunity[] = []
  let batch: ReturnType<typeof setTimeout> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  let alive = true
  let checking = false
  let dismissed = false
  let lastArrival = 0
  const title = () => t('SuperPoE2 · Market Opportunities', 'SuperPoE2 · 集市机会', 'SuperPoE2 · 市集機會', 'SuperPoE2 · 거래 기회')

  function close() {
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
            + ' · ' + item().name + ' · ' + item().amount + ' ' + item().currency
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
    rows.set([...updates, ...rows()].slice(0, maxVisible))
    if (!Window.get(windowId)) {
      Window.open(() => <OpportunityWindow />, {
        id: windowId, kind: 'panel', level: 'floating', parent: 'main', title: title(),
        defaultSize: { width: 440, height: 250 }, resizable: false, closeOnPress: false, activate: false,
      })
    }
  }

  cleanup(() => {
    alive = false
    clearTimeout(batch)
    clearTimeout(expiry)
  })

  return (state: LiveState) => {
    if (!liveActive(state)) {
      previous[state.realm].clear()
      pending = pending.filter(item => item.realm !== state.realm)
      const remaining = rows().filter(item => item.realm !== state.realm)
      if (remaining.length) rows.set(remaining)
      else if (rows().length) close()
      return
    }
    const now = Date.now()
    const realmSeen = seen[state.realm]
    for (const [id, at] of realmSeen) {
      if (now - at < seenMs) break
      realmSeen.delete(id)
    }
    const fresh: Opportunity[] = []
    for (const item of state.rows) {
      if (previous[state.realm].has(item.id) || realmSeen.has(item.id)) continue
      realmSeen.set(item.id, now)
      fresh.push({ ...item, realm: state.realm, key: state.realm + ':' + item.id })
    }
    previous[state.realm] = new Set(state.rows.map(item => item.id))
    for (const id of realmSeen.keys()) {
      if (realmSeen.size <= maxSeenPerRealm) break
      realmSeen.delete(id)
    }
    if (!fresh.length) return
    if (now - lastArrival >= quietMs) dismissed = false
    lastArrival = now
    clearTimeout(expiry)
    expiry = setTimeout(close, quietMs)
    if (dismissed) return
    pending = [...fresh, ...pending].slice(0, maxVisible)
    if (!checking && batch === undefined) batch = setTimeout(() => void showBatch(), 250)
  }
}
