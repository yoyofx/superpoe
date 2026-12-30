import { Text, View } from 'nsh'
import type { TradeIndexedOption, TradeXiletradeFilters } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'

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
    { value: undefined, label: () => t('price.anyTime') },
    { value: '1day', label: () => t('price.lastDay') },
    { value: '3days', label: () => t('price.last3Days') },
    { value: '1week', label: () => t('price.lastWeek') },
    { value: '2weeks', label: () => t('price.last2Weeks') },
  ] as const
  const change = (patch: Partial<PriceTradeFilterDraft>) => props.onChange({ ...props.draft, ...patch })

  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('price.priceAndListingTime')}</Text>
    <View style={row}>
      <Field label={t('price.minimumPrice')} value={props.draft.min}
        disabled={props.locked} onChange={min => change({ min })} />
      <Field label={t('common.maximumPrice')} value={props.draft.max}
        disabled={props.locked} onChange={max => change({ max })} />
      <Field label={t('price.priceCurrency')}
        placeholder={t('price.chaosExaltedDivine')}
        value={props.draft.currency} disabled={props.locked} onChange={currency => change({ currency })} />
    </View>
    <View style={row}>
      <Caption value={t('price.listingTime')} />
      {periods.map(({ value, label }) => <Action label={label()} disabled={props.locked} selected={props.draft.indexed === value}
        onPress={() => change({ indexed: value })} />)}
    </View>
    <View style={row}>
      <Action label={t('price.clearPriceAndListingTimeFilters')}
        disabled={props.locked || !Object.values(props.draft).some(Boolean)} onPress={() => props.onChange(emptyPriceTradeFilterDraft)} />
    </View>
  </View>
}
