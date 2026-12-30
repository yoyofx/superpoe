import { computed, List, signal, Text, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { marketListing } from './marketTranslation'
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
  const hitLabel = (hit: Hit) => t('marketplace.targetBatch', { target: hit.target, sequence: hit.opportunity.sequence })
  const matches = (count: number) => t('marketplace.matchedTargets', { count })
  function visitLabel(opportunity: LiveOpportunity) {
    switch (opportunity.visit) {
      case 'sent': return t('marketplace.hideoutRequestSent')
      case 'unavailable': return t('marketplace.listingNoLongerVerifiable')
      case 'pending': return t('marketplace.requestPendingOrUnconfirmed')
      default: return t('marketplace.thisRecordHasNoOriginalSearchCode')
    }
  }
  return <View style={{ gap: 10 }}>
    <View style={{ gap: 3 }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('marketplace.previouslyVerifiedListings')}</Text>
      <Caption color="#a79a80" value={t('marketplace.listingsAreGroupedByItemAvailabilityCanChange')} />
    </View>
    <If when={[...targets(), ...deletedTargets()].some(target => target.batchError)}>
      <Caption value={t('marketplace.someLiveRecordsCouldNotBeLoaded')} />
    </If>
    <If when={!history().length}>
      <Caption value={t('marketplace.noRecentVerifiedOpportunitiesInThisRealm')} />
    </If>
    <If when={history().length > 0}>
      <List each={history()} keyExtractor={(card: HistoryCard) => card.listingId} estimatedItemSize={66} style={{ height: 150 }}>
        {(card: () => HistoryCard) => <View style={{ ...row, padding: 8, marginBottom: 5, borderWidth: 1, borderColor: selectedId() === card().listingId ? '#967846' : '#403b2e', backgroundColor: '#191a15' }}>
          <Action label={marketListing(t, card().hits[0].opportunity.listing)}
            accessibilityLabel={t('marketplace.viewOpportunity', { id: card().listingId })}
            selected={selectedId() === card().listingId} onPress={() => selectedId.set(card().listingId)} />
          <Caption color="#a79a80" value={matches(targetCount(card()))} />
        </View>}
      </List>
    </If>
    <If when={selected()}>
      <Text style={{ color: '#dfc995', fontSize: 14 }}>{t('marketplace.verifiedMatches')}</Text>
      <List each={selected()?.hits ?? []} keyExtractor={(hit: Hit) => `${hit.targetId}:${hit.opportunity.batchId}`}
        estimatedItemSize={96} style={{ height: 200 }}>
        {(hit: () => Hit) => <View style={{ gap: 5, padding: 8, marginBottom: 5, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#181914' }}>
          <View style={row}>
            <Caption value={hitLabel(hit())} />
            <If when={hit().deleted}><Caption value={t('marketplace.targetDeleted')} /></If>
            <If when={!hit().deleted && hit().opportunity.canVisit}>
              <Action label={t('marketplace.attemptToVisitHideout')}
                accessibilityLabel={t('marketplace.attemptToVisitHideoutBatch', { target: hit().target, sequence: hit().opportunity.sequence })}
                disabled={props.unavailable} onPress={() => props.onVisit(hit().targetId, hit().opportunity.id)} />
            </If>
            <If when={!hit().opportunity.canVisit && (!hit().deleted || !!hit().opportunity.visit)}><Caption value={visitLabel(hit().opportunity)} /></If>
          </View>
          <Caption value={`${hit().league} · ${marketListing(t, hit().opportunity.listing)} · ${new Date(hit().opportunity.verifiedAt).toLocaleString()}`} />
        </View>}
      </List>
    </If>
  </View>
}
