import { View } from 'nsh'
import type { TradeEvidence } from './agentTrade'
import { Caption } from './controls'
import type { Translate } from './editors'

export function AgentTradeEvidence(props: { evidence: TradeEvidence; t: Translate }) {
  const { t } = props
  const evidence = () => props.evidence
  const realm = () => evidence().realm === 'cn' ? t('China', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌')
  const heading = t('Official trade sample', '官方集市样本', '官方市集樣本', '공식 거래소 표본')
  const sample = t('Verified quotes', '已核验报价', '已核實報價', '확인된 가격')
  return <View style={{ gap: 4 }}>
    <Caption value={heading + ' · ' + realm() + ' · ' + evidence().league + ' · ' + evidence().item} />
    <Caption value={sample + ': ' + evidence().fetched + '/' + evidence().total + ' · ' + evidence().fetchedAt} />
    {evidence().affixCount > 0 && <Caption value={t('Affix filters', '词缀筛选数', '詞綴篩選數', '속성 필터') + ': ' + evidence().affixCount} />}
    {evidence().prices.map(({ currency, min, max, count }) => <Caption value={currency + ': ' + min + '–' + max + ' (n=' + count + ')'} />)}
    {evidence().total === 0 && <Caption value={t('No matching listings; no price evidence.', '无匹配挂单，无法给出报价。', '無符合的刊登，無法提供報價。', '일치하는 매물이 없어 가격 근거가 없습니다.')} />}
  </View>
}
