import { Text, View } from 'nsh'
import type { TradeIndexedOption, TradeXiletradeFilters } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

export interface PriceTradeFilterDraft {
  min: string; max: string; currency: string; indexed?: TradeIndexedOption;
}

export const emptyPriceTradeFilterDraft: PriceTradeFilterDraft = { min: '', max: '', currency: '' }

export function readPriceTradeFilters(draft: PriceTradeFilterDraft): NonNullable<TradeXiletradeFilters['trade']> | null {
  const min = draft.min.trim() ? Number(draft.min) : undefined
  const max = draft.max.trim() ? Number(draft.max) : undefined
  const currency = draft.currency.trim()
  if ((min !== undefined && (!Number.isFinite(min) || min < 0))
    || (max !== undefined && (!Number.isFinite(max) || max < 0))
    || (min !== undefined && max !== undefined && min > max)
    || (currency && !/^[a-zA-Z0-9_-]{1,64}$/.test(currency))) return null
  return {
    ...(min !== undefined || max !== undefined || currency ? { price: { min, max, currency: currency || undefined } } : {}),
    ...(draft.indexed ? { indexed: draft.indexed } : {}),
  }
}

export function PriceTradeFilterEditor(props: {
  t: Translate; draft: PriceTradeFilterDraft; locked: boolean; onChange: (draft: PriceTradeFilterDraft) => void;
}) {
  const { t } = props
  const periods = [
    { value: undefined, label: () => t('Any time', '不限时间', '不限時間', '제한 없음') },
    { value: '1day', label: () => t('Last day', '最近 1 天', '最近 1 天', '최근 1일') },
    { value: '3days', label: () => t('Last 3 days', '最近 3 天', '最近 3 天', '최근 3일') },
    { value: '1week', label: () => t('Last week', '最近 1 周', '最近 1 週', '최근 1주') },
    { value: '2weeks', label: () => t('Last 2 weeks', '最近 2 周', '最近 2 週', '최근 2주') },
  ] as const
  const change = (patch: Partial<PriceTradeFilterDraft>) => props.onChange({ ...props.draft, ...patch })

  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('Price and listing time', '价格与上架时间', '價格與上架時間', '가격 및 등록 기간')}</Text>
    <View style={row}>
      <Field label={t('Minimum price', '最低价格', '最低價格', '최소 가격')} value={props.draft.min}
        disabled={props.locked} onChange={min => change({ min })} />
      <Field label={t('Maximum price', '最高价格', '最高價格', '최대 가격')} value={props.draft.max}
        disabled={props.locked} onChange={max => change({ max })} />
      <Field label={t('Price currency', '计价货币', '計價貨幣', '가격 화폐')} placeholder="chaos / exalted / divine"
        value={props.draft.currency} disabled={props.locked} onChange={currency => change({ currency })} />
    </View>
    <View style={row}>
      <Caption value={t('Listing time', '上架时间', '上架時間', '등록 기간')} />
      {periods.map(({ value, label }) => <Action label={label()} disabled={props.locked} selected={props.draft.indexed === value}
        onPress={() => change({ indexed: value })} />)}
    </View>
    <View style={row}>
      <Action label={t('Clear price and listing time filters', '清空价格与上架时间筛选', '清除價格與上架時間篩選', '가격과 등록 기간 필터 지우기')}
        disabled={props.locked || !Object.values(props.draft).some(Boolean)} onPress={() => props.onChange(emptyPriceTradeFilterDraft)} />
    </View>
  </View>
}
