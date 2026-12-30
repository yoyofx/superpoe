import { Text, View } from 'nsh'
import type { TradeFilterBoolean, TradeXiletradeFilters } from '@/types/market'
import type { Translate } from '@/i18n/desktop'
import { Action, Caption, row } from './controls'

const labels = {
  mirrored: 'price.item.mirrored',
  corrupted: 'price.item.corrupted',
  twiceCorrupted: 'price.item.twiceCorrupted',
  identified: 'price.item.identified',
  fractured: 'price.item.fractured',
  crafted: 'price.item.crafted',
  mutated: 'market.mutated',
  desecrated: 'price.item.desecrated',
  veiled: 'price.item.veiled',
  sanctified: 'price.item.sanctified',
} as const

type ItemState = keyof typeof labels
export type PriceItemStates = Pick<NonNullable<TradeXiletradeFilters['misc']>, ItemState>

export function PriceItemStateFilters(props: {
  t: Translate; states: PriceItemStates; locked: boolean; onChange: (states: PriceItemStates) => void;
}) {
  const { t } = props
  const keys = Object.keys(labels) as ItemState[]
  const options = [
    { value: undefined, label: () => t('price.any') },
    { value: 'true', label: () => t('price.yes') },
    { value: 'false', label: () => t('price.no') },
  ] as const

  function change(key: ItemState, value?: TradeFilterBoolean) {
    const states = { ...props.states }
    if (value === undefined) delete states[key]
    else states[key] = value
    props.onChange(states)
  }

  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('price.itemStates')}</Text>
    <View style={row}>
      {keys.map(key => <View style={{ ...row, minWidth: 240, flexGrow: 1, paddingVertical: 3, borderBottomWidth: 1, borderColor: '#333329' }}>
        <View style={{ minWidth: 88, flexGrow: 1 }}><Caption value={t(labels[key])} /></View>
        {options.map(({ value, label }) => <Action label={label()} accessibilityLabel={`${t(labels[key])} · ${label()}`}
          onPress={() => change(key, value)} disabled={props.locked} selected={props.states[key] === value} />)}
      </View>)}
    </View>
    <View style={row}>
      <Action label={t('price.clearItemStateFilters')}
        disabled={props.locked || !Object.keys(props.states).length} onPress={() => props.onChange({})} />
    </View>
  </View>
}
