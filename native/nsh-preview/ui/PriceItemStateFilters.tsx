import { Text, View } from 'nsh'
import type { TradeFilterBoolean, TradeXiletradeFilters } from '@/types/market'
import type { Translate } from './editors'
import { Action, Caption, row } from './controls'

const labels = {
  mirrored: ['Mirrored', '镜像', '鏡像', '복제'],
  corrupted: ['Corrupted', '腐化', '腐化', '타락'],
  twiceCorrupted: ['Twice corrupted', '双重腐化', '雙重腐化', '이중 타락'],
  identified: ['Identified', '已鉴定', '已鑑定', '감정됨'],
  fractured: ['Fractured', '分裂', '分裂', '분열'],
  crafted: ['Crafted', '打造', '製作', '제작'],
  mutated: ['Mutated', '变异', '變異', '변이'],
  desecrated: ['Desecrated', '亵渎', '褻瀆', '모독'],
  veiled: ['Unrevealed', '未揭示', '未揭示', '미공개'],
  sanctified: ['Sanctified', '圣化', '聖化', '성화'],
} as const

type ItemState = keyof typeof labels
export type PriceItemStates = Pick<NonNullable<TradeXiletradeFilters['misc']>, ItemState>

export function PriceItemStateFilters(props: {
  t: Translate; states: PriceItemStates; locked: boolean; onChange: (states: PriceItemStates) => void;
}) {
  const { t } = props
  const keys = Object.keys(labels) as ItemState[]
  const options = [
    { value: undefined, label: () => t('Any', '不限', '不限', '모두') },
    { value: 'true', label: () => t('Yes', '是', '是', '예') },
    { value: 'false', label: () => t('No', '否', '否', '아니오') },
  ] as const

  function change(key: ItemState, value?: TradeFilterBoolean) {
    const states = { ...props.states }
    if (value === undefined) delete states[key]
    else states[key] = value
    props.onChange(states)
  }

  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('Item states', '装备状态', '裝備狀態', '아이템 상태')}</Text>
    <View style={row}>
      {keys.map(key => <View style={{ ...row, minWidth: 240, flexGrow: 1, paddingVertical: 3, borderBottomWidth: 1, borderColor: '#333329' }}>
        <View style={{ minWidth: 88, flexGrow: 1 }}><Caption value={t(...labels[key])} /></View>
        {options.map(({ value, label }) => <Action label={label()} accessibilityLabel={`${t(...labels[key])} · ${label()}`}
          onPress={() => change(key, value)} disabled={props.locked} selected={props.states[key] === value} />)}
      </View>)}
    </View>
    <View style={row}>
      <Action label={t('Clear item state filters', '清空装备状态筛选', '清除裝備狀態篩選', '아이템 상태 필터 지우기')}
        disabled={props.locked || !Object.keys(props.states).length} onPress={() => props.onChange({})} />
    </View>
  </View>
}
