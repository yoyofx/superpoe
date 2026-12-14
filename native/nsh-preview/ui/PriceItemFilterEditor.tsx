import { signal, Text, View } from 'nsh'
import type { TradeFilterRarity } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

const fields = {
  itemLevel: ['Item level', '物品等级', '物品等級', '아이템 레벨'],
  quality: ['Quality', '品质', '品質', '퀄리티'],
  requiredLevel: ['Required level', '需求等级', '需求等級', '요구 레벨'],
  armour: ['Armour', '护甲', '護甲', '방어도'],
  energyShield: ['Energy shield', '能量护盾', '能量護盾', '에너지 보호막'],
  evasion: ['Evasion', '闪避', '閃避', '회피'],
  runicWard: ['Runic ward', '符文守护', '符文守護', '룬 수호'],
  damagePerSecond: ['Total DPS', '总 DPS', '總 DPS', '총 DPS'],
  elementalDps: ['Elemental DPS', '元素 DPS', '元素 DPS', '원소 DPS'],
  physicalDps: ['Physical DPS', '物理 DPS', '物理 DPS', '물리 DPS'],
  runeSockets: ['Rune sockets', '符文插槽', '符文插槽', '룬 홈'],
} as const
const rarities = {
  auto: ['Detected rarity', '识别稀有度', '辨識稀有度', '감지된 희귀도'],
  any: ['Any rarity', '不限稀有度', '不限稀有度', '모든 희귀도'],
  nonunique: ['Non-unique', '非传奇', '非傳奇', '고유 제외'],
  normal: ['Normal', '普通', '普通', '일반'], magic: ['Magic', '魔法', '魔法', '마법'],
  rare: ['Rare', '稀有', '稀有', '희귀'], unique: ['Unique', '传奇', '傳奇', '고유'],
  uniquefoil: ['Foil Unique', '闪光传奇', '閃金傳奇', '포일 고유'],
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
  const translate = (labels: Readonly<Parameters<Translate>>) => t(...labels)
  const selected = signal<Key>('itemLevel')
  const change = (patch: Partial<PriceItemDraft>) => props.onChange({ ...props.draft, ...patch })
  const current = (): Key => selected()
  const edit = (patch: Bounds) => change({ ranges: { ...props.draft.ranges,
    [current()]: { ...props.draft.ranges[current()], ...patch } } })
  const label = (key: Key) => {
    const { min, max } = props.draft.ranges[key] ?? {}
    return translate(fields[key]) + (min?.trim() || max?.trim() ? `: ${min || '…'}–${max || '…'}` : '')
  }
  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('Item filters', '物品筛选', '物品篩選', '아이템 필터')}</Text>
    <View style={row}>
      <Action label={props.draft.matchBase ? t('Match base: On', '匹配底材：开', '匹配基底：開', '베이스 일치: 켜짐')
        : t('Match base: Off', '匹配底材：关', '匹配基底：關', '베이스 일치: 꺼짐')}
        selected={props.draft.matchBase} disabled={props.locked} onPress={() => change({ matchBase: !props.draft.matchBase })} />
    </View>
    <View style={row}>
      <Caption color="#a99d85" value={t('Rarity', '稀有度', '稀有度', '희귀도')} />
      {(Object.keys(rarities) as Array<keyof typeof rarities>).map(key =>
        <Action label={translate(rarities[key])} disabled={props.locked} selected={props.draft.rarity === key} onPress={() => change({ rarity: key })} />)}
    </View>
    <Text style={{ color: '#b9ad91', fontSize: 12 }}>{t('Property ranges', '属性范围', '屬性範圍', '속성 범위')}</Text>
    <View style={row}>
      {(Object.keys(fields) as Key[]).map(key => <Action label={label(key)} accessibilityLabel={translate(fields[key])}
        selected={selected() === key} disabled={props.locked} onPress={() => selected.set(key)} />)}
    </View>
    <View style={{ ...row, padding: 8, borderWidth: 1, borderColor: '#3d3b30', backgroundColor: '#10120f' }}>
      <Caption value={translate(fields[current()])} />
      <Field label={t('Range minimum', '范围下限', '範圍下限', '최솟값')} disabled={props.locked}
        value={props.draft.ranges[current()]?.min ?? ''} onChange={min => edit({ min })} />
      <Field label={t('Range maximum', '范围上限', '範圍上限', '최댓값')} disabled={props.locked}
        value={props.draft.ranges[current()]?.max ?? ''} onChange={max => edit({ max })} />
      <Action label={t('Reset item filters', '重置物品筛选', '重設物品篩選', '아이템 필터 초기화')}
        disabled={props.locked} onPress={() => props.onChange(emptyPriceItemDraft)} />
    </View>
    <If when={!props.draft.matchBase}>
      <Caption value={t('Search within the item category. Mandatory bases still apply.', '按物品类别搜索，强制匹配底材的物品除外。', '按物品類別搜尋，強制匹配基底的物品除外。', '아이템 분류로 검색합니다. 필수 베이스는 유지됩니다.')} />
    </If>
  </View>
}
