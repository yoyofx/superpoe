import { Text, View } from 'nsh'
import type { TradeFilterRarity } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'

const fields = {
  itemLevel: 'market.itemLevel',
  quality: 'price.item.quality',
  requiredLevel: 'price.item.requiredLevel',
  armour: 'stats.armour',
  energyShield: 'price.item.energyShield',
  evasion: 'stats.evasion',
  runicWard: 'price.item.runicWard',
  damagePerSecond: 'stats.totalDps',
  elementalDps: 'price.item.elementalDps',
  physicalDps: 'price.item.physicalDps',
  runeSockets: 'price.item.runeSockets',
} as const
const rarities = {
  auto: 'price.item.auto',
  any: 'price.item.any',
  nonunique: 'market.nonunique',
  normal: 'node.type.normal', magic: 'market.magic',
  rare: 'market.rare', unique: 'price.item.unique',
  uniquefoil: 'market.uniquefoil',
} as const

type Key = keyof typeof fields
type Bounds = { min?: string; max?: string }
export interface PriceItemDraft {
  matchBase: boolean; rarity: TradeFilterRarity | 'auto'; ranges: Partial<Record<Key, Bounds>>;
}
export const emptyPriceItemDraft: PriceItemDraft = { matchBase: true, rarity: 'auto', ranges: {} }

export function readPriceItemFilters(draft: PriceItemDraft) {
  const ranges: Partial<Record<Key, { min?: number; max?: number }>> = {}
  for (const key of Object.keys(fields) as Key[]) {
    const bounds = draft.ranges[key]
    if (!bounds) continue
    const min = bounds.min?.trim() ? Number(bounds.min) : undefined
    const max = bounds.max?.trim() ? Number(bounds.max) : undefined
    if ((min !== undefined && (!Number.isFinite(min) || min < 0))
      || (max !== undefined && (!Number.isFinite(max) || max < 0))
      || (min !== undefined && max !== undefined && min > max)) return null
    if (min !== undefined || max !== undefined) ranges[key] = { min, max }
  }
  const rarity = draft.rarity === 'auto' ? undefined : draft.rarity
  return { ranges, rarity, matchBase: draft.matchBase }
}

export function PriceItemFilterEditor(props: {
  t: Translate; draft: PriceItemDraft; locked: boolean; onChange: (draft: PriceItemDraft) => void;
}) {
  const { t } = props
  const change = (patch: Partial<PriceItemDraft>) => props.onChange({ ...props.draft, ...patch })
  const edit = (key: Key, patch: Bounds) => change({ ranges: { ...props.draft.ranges,
    [key]: { ...props.draft.ranges[key], ...patch } } })
  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('common.itemFilters')}</Text>
    <View style={row}>
      <Action label={props.draft.matchBase ? t('price.matchBaseOn')
        : t('price.matchBaseOff')}
        selected={props.draft.matchBase} disabled={props.locked} onPress={() => change({ matchBase: !props.draft.matchBase })} />
    </View>
    <View style={row}>
      <Caption color="#a99d85" value={t('price.rarity')} />
      {(Object.keys(rarities) as Array<keyof typeof rarities>).map(key =>
        <Action label={t(rarities[key])} disabled={props.locked} selected={props.draft.rarity === key} onPress={() => change({ rarity: key })} />)}
    </View>
    <Text style={{ color: '#b9ad91', fontSize: 12 }}>{t('price.propertyRanges')}</Text>
    <View style={{ gap: 4 }}>
      {(Object.keys(fields) as Key[]).map(key => <View style={{ ...row, padding: 5, borderBottomWidth: 1, borderColor: '#333329' }}>
        <View style={{ minWidth: 108, flexGrow: 1 }}><Caption value={t(fields[key])} /></View>
        <View style={{ ...row, flexGrow: 2, minWidth: 190 }}>
          <Field label={`${t(fields[key])} · ${t('price.rangeMinimum')}`}
            placeholder={t('price.min')} disabled={props.locked}
            value={props.draft.ranges[key]?.min ?? ''} onChange={min => edit(key, { min })} />
          <Field label={`${t(fields[key])} · ${t('price.rangeMaximum')}`}
            placeholder={t('price.max')} disabled={props.locked}
            value={props.draft.ranges[key]?.max ?? ''} onChange={max => edit(key, { max })} />
        </View>
      </View>)}
    </View>
    <Action label={t('price.resetItemFilters')}
      disabled={props.locked} onPress={() => props.onChange(emptyPriceItemDraft)} />
    <If when={!props.draft.matchBase}>
      <Caption value={t('price.searchWithinTheItemCategoryMandatoryBases')} />
    </If>
  </View>
}
