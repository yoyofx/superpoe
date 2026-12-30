import { View } from 'nsh'
import type { TradeEvidence } from './agentTrade'
import { Caption } from './controls'
import type { Translate } from '@/i18n/desktop'
import { localizeMarketCategory } from '@/engine/marketCategoryTranslation'
import { marketText } from './marketTranslation'

export function AgentTradeEvidence(props: { evidence: TradeEvidence; t: Translate }) {
  const { t } = props
  const evidence = () => props.evidence
  const realm = () => evidence().realm === 'cn' ? t('common.china') : t('common.global')
  return <View style={{ gap: 4 }}>
    <Caption value={t('agent.officialTradeSample') + ' · ' + realm() + ' · ' + evidence().league + ' · '
      + evidence().item.split(' · ').map(part => localizeMarketCategory(part, marketText(t, part), t.language())).join(' · ')} />
    <Caption value={t('agent.verifiedQuotes') + ': ' + evidence().fetched + '/' + evidence().total + ' · ' + evidence().fetchedAt} />
    {evidence().affixCount > 0 && <Caption value={t('common.affixFilters') + ': ' + evidence().affixCount} />}
    {evidence().prices.map(({ currency, min, max, count }) => <Caption value={marketText(t, currency) + ': ' + min + '–' + max + ' (n=' + count + ')'} />)}
    {evidence().total === 0 && <Caption value={t('agent.noMatchingListingsNoPriceEvidence')} />}
  </View>
}
