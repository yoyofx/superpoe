import { computed, List, signal, Text, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import type { LiveOpportunity, LiveState, LiveTargetHistory } from './MarketLivePanel'

interface Hit { targetId: string; target: string; league: string; deleted: boolean; opportunity: LiveOpportunity }
interface HistoryCard { listingId: string; hits: Hit[] }

export function MarketOpportunityHistory(props: { t: Translate; state: LiveState | null; unavailable: boolean;
  onVisit: (targetId: string, opportunityId: string) => void }) {
  const { t } = props
  const selectedId = signal('')
  const targets = () => props.state?.targets ?? []
  const deletedTargets = () => props.state?.deletedTargets ?? []
  const hitsFrom = (sources: LiveTargetHistory[], deleted: boolean): Hit[] => sources.flatMap(target => target.opportunities.map(opportunity => ({
    targetId: target.id, target: target.label || target.id.slice(0, 6), league: opportunity.league ?? target.historyLeague ?? target.league,
    deleted, opportunity,
  })))
  const history = computed(() => {
    const hits = [...hitsFrom(targets(), false), ...hitsFrom(deletedTargets(), true)]
    hits.sort((left, right) => right.opportunity.verifiedAt - left.opportunity.verifiedAt)
    const grouped = new Map<string, HistoryCard>()
    for (const hit of hits) {
      const listingId = hit.opportunity.listing.id
      const card = grouped.get(listingId)
      if (card) card.hits.push(hit)
      else if (grouped.size < 30) grouped.set(listingId, { listingId, hits: [hit] })
    }
    return [...grouped.values()]
  })
  const selected = () => history().find(card => card.listingId === selectedId())
  const targetCount = (card: HistoryCard) => new Set(card.hits.map(hit => hit.targetId)).size
  const summary = (opportunity: LiveOpportunity) => {
    const { name, amount, currency } = opportunity.listing
    return `${name} · ${amount} ${currency}`
  }
  const hitLabel = (hit: Hit) => t(
    `Target: ${hit.target} · Batch ${hit.opportunity.sequence}`,
    `目标：${hit.target} · 批次 ${hit.opportunity.sequence}`,
    `目標：${hit.target} · 批次 ${hit.opportunity.sequence}`,
    `목표: ${hit.target} · 배치 ${hit.opportunity.sequence}`,
  )
  const matches = (count: number) => t(`Matched targets: ${count}`, `命中 ${count} 个目标`, `命中 ${count} 個目標`, `일치한 목표: ${count}개`)
  function visitLabel(opportunity: LiveOpportunity) {
    switch (opportunity.visit) {
      case 'sent': return t('Hideout request sent.', '已发送藏身处请求。', '已送出藏身處請求。', '은신처 요청을 보냈습니다.')
      case 'unavailable': return t('Listing no longer verifiable.', '挂单已无法核验。', '刊登項目已無法核實。', '매물을 더 이상 확인할 수 없습니다.')
      case 'pending': return t('Request pending or unconfirmed.', '请求处理中或结果未确认。', '請求處理中或結果未確認。', '요청을 처리 중이거나 결과를 확인하지 못했습니다.')
      default: return t('This record has no original search code.', '此记录没有原查询码。', '此記錄沒有原查詢碼。', '이 기록에 원본 검색 코드가 없습니다.')
    }
  }
  return <View style={{ gap: 10 }}>
    <View style={{ gap: 3 }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('Previously verified listings', '此前已核验的挂单', '先前已核實的刊登項目', '이전에 확인된 매물')}</Text>
      <Caption color="#a79a80" value={t('Listings are grouped by item; availability can change.', '按挂单汇总；实际可用状态可能变化。', '依刊登項目彙整；實際可用狀態可能變化。', '매물별로 묶여 있으며 이용 가능 상태는 바뀔 수 있습니다.')} />
    </View>
    <If when={[...targets(), ...deletedTargets()].some(target => target.batchError)}>
      <Caption value={t('Some Live records could not be loaded.', '部分监控记录无法读取。', '部分監控記錄無法讀取。', '일부 실시간 기록을 불러오지 못했습니다.')} />
    </If>
    <If when={!history().length}>
      <Caption value={t('No recent verified opportunities in this realm.', '本区暂无近期已核验的机会。', '本區暫無近期已核實的機會。', '현재 서버에 최근 확인된 기회가 없습니다.')} />
    </If>
    <If when={history().length > 0}>
      <List each={history()} keyExtractor={(card: HistoryCard) => card.listingId} estimatedItemSize={66} style={{ height: 150 }}>
        {(card: () => HistoryCard) => <View style={{ ...row, padding: 8, marginBottom: 5, borderWidth: 1, borderColor: selectedId() === card().listingId ? '#967846' : '#403b2e', backgroundColor: '#191a15' }}>
          <Action label={summary(card().hits[0].opportunity)}
            accessibilityLabel={t(`View opportunity: ${card().listingId}`, `查看机会：${card().listingId}`, `查看機會：${card().listingId}`, `기회 보기: ${card().listingId}`)}
            selected={selectedId() === card().listingId} onPress={() => selectedId.set(card().listingId)} />
          <Caption color="#a79a80" value={matches(targetCount(card()))} />
        </View>}
      </List>
    </If>
    <If when={selected()}>
      <Text style={{ color: '#dfc995', fontSize: 14 }}>{t('Verified matches', '已核验的目标关系', '已核實的目標關係', '확인된 일치 기록')}</Text>
      <List each={selected()?.hits ?? []} keyExtractor={(hit: Hit) => `${hit.targetId}:${hit.opportunity.batchId}`}
        estimatedItemSize={96} style={{ height: 200 }}>
        {(hit: () => Hit) => <View style={{ gap: 5, padding: 8, marginBottom: 5, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#181914' }}>
          <View style={row}>
            <Caption value={hitLabel(hit())} />
            <If when={hit().deleted}><Caption value={t('Target deleted', '目标已删除', '目標已刪除', '삭제된 목표')} /></If>
            <If when={!hit().deleted && hit().opportunity.canVisit}>
              <Action label={t('Attempt to visit hideout', '尝试前往藏身处', '嘗試前往藏身處', '은신처 방문 시도')}
                accessibilityLabel={t(`Attempt to visit hideout: ${hit().target} · Batch ${hit().opportunity.sequence}`,
                  `尝试前往藏身处：${hit().target} · 批次 ${hit().opportunity.sequence}`,
                  `嘗試前往藏身處：${hit().target} · 批次 ${hit().opportunity.sequence}`,
                  `은신처 방문 시도: ${hit().target} · 배치 ${hit().opportunity.sequence}`)}
                disabled={props.unavailable} onPress={() => props.onVisit(hit().targetId, hit().opportunity.id)} />
            </If>
            <If when={!hit().opportunity.canVisit && (!hit().deleted || !!hit().opportunity.visit)}><Caption value={visitLabel(hit().opportunity)} /></If>
          </View>
          <Caption value={`${hit().league} · ${summary(hit().opportunity)} · ${new Date(hit().opportunity.verifiedAt).toLocaleString()}`} />
        </View>}
      </List>
    </If>
  </View>
}
