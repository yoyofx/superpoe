import { Scroll, signal, Text, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption } from './controls'
import type { Translate } from './editors'

export interface FindBetterQuery {
  query: {
    filters: { trade_filters?: { disabled: boolean; filters: { price?: { max?: number; option?: string } } }; type_filters?: { filters: { category?: { option: string }; rarity?: { option: string } } } }
    stats: [{ filters: { id: string; value: { weight: number } }[]; value?: { min?: number } }, ...unknown[]]
  }
}

export function FindBetterWeights(props: { t: Translate }) {
  return <Caption value={props.t('PoB2 search weights: Full DPS × 1, Effective Hit Pool × 0.5.',
    'PoB2 搜索权重：总 DPS × 1，有效生命池 × 0.5。', 'PoB2 搜尋權重：總 DPS × 1，有效生命池 × 0.5。', 'PoB2 검색 가중치: 총 DPS × 1, 유효 생명력 × 0.5.')} />
}

export function FindBetterQueryPreview(props: { t: Translate; body: FindBetterQuery; realm: MarketRealm }) {
  const { t } = props
  const showModifiers = signal(false)
  const price = () => props.body.query.filters.trade_filters?.filters.price
  const group = () => props.body.query.stats[0]
  const type = () => props.body.query.filters.type_filters?.filters
  return <View style={{ gap: 6, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{props.realm === 'cn'
      ? t('Weighted draft: China', '加权草稿：国服', '加權草稿：國服', '가중치 초안: 중국 서버')
      : t('Weighted draft: Global', '加权草稿：国际服', '加權草稿：國際服', '가중치 초안: 글로벌 서버')}</Text>
    <If when={price()?.max || price()?.option}>
      <Caption value={t('Price filter: ', '价格筛选：', '價格篩選：', '가격 필터: ') + (price()?.max ? '≤ ' + price()?.max : '') + ' ' + (price()?.option ?? '')} />
    </If>
    <If when={type()?.category?.option}>
      <Caption value={t('Trade category: ', '交易类别：', '交易類別：', '거래 유형: ') + type()?.category?.option} />
    </If>
    <If when={type()?.rarity?.option}>
      <Caption value={t('Trade rarity: ', '交易稀有度：', '交易稀有度：', '거래 희귀도: ') + type()?.rarity?.option} />
    </If>
    <Caption value={t('Weighted modifiers: ', '加权词缀：', '加權詞綴：', '가중 속성: ') + group().filters.length} />
    <If when={group().value?.min !== undefined}>
      <Caption value={t('Minimum weighted score: ', '最低加权分：', '最低加權分：', '최소 가중 점수: ') + group().value?.min?.toFixed(4)} />
    </If>
    <Caption value={t('Sort: weighted score, highest first.', '排序：加权分从高到低。', '排序：加權分從高到低。', '정렬: 가중 점수가 높은 순서.')} />
    <Action label={t('View modifier weights', '查看词缀权重', '查看詞綴權重', '속성 가중치 보기')}
      selected={showModifiers()} onPress={() => showModifiers.set(!showModifiers())} />
    <If when={showModifiers()}>
      <Scroll style={{ height: 108, borderWidth: 1, borderColor: '#36362b', backgroundColor: '#0f110e' }}>
        <View style={{ gap: 3, padding: 7 }}>
          {group().filters.map(filter => <Caption value={filter.id + ' · ' + filter.value.weight} />)}
        </View>
      </Scroll>
    </If>
  </View>
}
