import { Scroll, signal, Text, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption } from './controls'
import type { Translate } from '@/i18n/desktop'
import { localizeMarketCategory } from '@/engine/marketCategoryTranslation'
import { marketStat, marketText } from './marketTranslation'

export interface FindBetterQuery {
  query: {
    filters: { trade_filters?: { disabled: boolean; filters: { price?: { max?: number; option?: string } } }; type_filters?: { filters: { category?: { option: string }; rarity?: { option: string } } } }
    stats: [{ filters: { id: string; value: { weight: number } }[]; value?: { min?: number } }, ...unknown[]]
  }
}

export function FindBetterWeights(props: { t: Translate }) {
  return <Caption value={props.t('findBetter.pob2SearchWeightsFullDps1EffectiveHitPool05')} />
}

export function FindBetterQueryPreview(props: { t: Translate; body: FindBetterQuery; realm: MarketRealm }) {
  const { t } = props
  const showModifiers = signal(false)
  const price = () => props.body.query.filters.trade_filters?.filters.price
  const group = () => props.body.query.stats[0]
  const type = () => props.body.query.filters.type_filters?.filters
  const category = () => type()?.category?.option ?? ''
  return <View style={{ gap: 6, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{props.realm === 'cn'
      ? t('findBetter.weightedDraftChina')
      : t('findBetter.weightedDraftGlobal')}</Text>
    <If when={price()?.max || price()?.option}>
      <Caption value={t('findBetter.priceFilterLabel') + (price()?.max ? '≤ ' + price()?.max : '') + ' ' + marketText(t, price()?.option)} />
    </If>
    <If when={category()}>
      <Caption value={t('findBetter.tradeCategoryLabel') + localizeMarketCategory(category(), category(), t.language())} />
    </If>
    <If when={type()?.rarity?.option}>
      <Caption value={t('findBetter.tradeRarityLabel') + marketText(t, type()?.rarity?.option)} />
    </If>
    <Caption value={t('findBetter.weightedModifiersLabel') + group().filters.length} />
    <If when={group().value?.min !== undefined}>
      <Caption value={t('findBetter.minimumWeightedScoreLabel') + group().value?.min?.toFixed(4)} />
    </If>
    <Caption value={t('findBetter.sortWeightedScoreHighestFirst')} />
    <Action label={t('findBetter.viewModifierWeights')}
      selected={showModifiers()} onPress={() => showModifiers.set(!showModifiers())} />
    <If when={showModifiers()}>
      <Scroll style={{ height: 108, borderWidth: 1, borderColor: '#36362b', backgroundColor: '#0f110e' }}>
        <View style={{ gap: 3, padding: 7 }}>
          {group().filters.map(filter => <Caption value={marketStat(t, filter.id) + ' · ' + filter.value.weight} />)}
        </View>
      </Scroll>
    </If>
  </View>
}
