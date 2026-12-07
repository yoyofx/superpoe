import { computed, List, View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { selectedPriceAffixes, type PriceAffixReview, type PriceAffixSelection } from './priceAffixes'

type Choice = PriceAffixReview['filters'][number]

export function PriceAffixEditor(props: {
  review: PriceAffixReview; t: Translate; locked: boolean; submitDisabled?: boolean;
  onChange: (filters: Choice[]) => void; onSubmit: (selections: PriceAffixSelection[]) => void;
}) {
  const { t } = props
  const selections = computed(() => selectedPriceAffixes(props.review.filters))
  const minLabel = () => t('Minimum', '最小值', '最小值', '최솟값')
  const maxLabel = () => t('Maximum', '最大值', '最大值', '최댓값')
  function update(id: string, patch: Partial<Pick<Choice, 'selected' | 'min' | 'max'>>) {
    props.onChange(props.review.filters.map(filter => filter.id === id ? { ...filter, ...patch } : filter))
  }
  return <View style={{ gap: 5 }}>
    <Caption value={t('Omitted affixes', '未加入的词缀', '未加入的詞綴', '제외된 속성') + ': ' + props.review.omitted} />
    <If when={props.review.filters.length > 0}
      else={<Caption value={t('No unambiguous numeric affixes were found.', '没有可明确匹配的数值词缀。', '沒有可明確匹配的數值詞綴。', '명확하게 일치하는 수치 속성이 없습니다.')} />}>
      <List each={props.review.filters} keyExtractor={(filter: Choice) => filter.id} estimatedItemSize={47}
        style={{ height: Math.min(47 * props.review.filters.length, 194) }}>
        {(filter: () => Choice) => <View style={row}>
          <Action label={filter().selected ? t('Included', '已选', '已選', '포함됨') : t('Excluded', '未选', '未選', '제외됨')}
            accessibilityLabel={`${filter().selected ? t('Exclude', '取消选择', '取消選取', '제외') : t('Include', '选择', '選取', '포함')} ${filter().text}`}
            selected={filter().selected} disabled={props.locked} onPress={() => update(filter().id, { selected: !filter().selected })} />
          <View style={{ flex: 2 }}>
            <Caption value={`${filter().text} · ${t('Current roll: ', '当前值：', '目前值：', '현재 수치: ')}${filter().observed}`} />
          </View>
          <Field label={`${minLabel()} · ${filter().text}`} placeholder={minLabel()} value={filter().min}
            disabled={props.locked || !filter().selected} onChange={min => update(filter().id, { min })} />
          <Field label={`${maxLabel()} · ${filter().text}`} placeholder={maxLabel()} value={filter().max}
            disabled={props.locked || !filter().selected} onChange={max => update(filter().id, { max })} />
        </View>}
      </List>
      <If when={selections() === null}>
        <Caption value={t('Use valid numbers with minimum no greater than maximum.', '请输入有效数值，且最小值不能大于最大值。', '請輸入有效數值，且最小值不可大於最大值。', '유효한 숫자를 입력하고 최솟값을 최댓값 이하로 설정하세요.')} />
      </If>
      <Action label={t('Search with reviewed affixes', '按已确认词缀查询', '按已確認詞綴查詢', '확인한 속성으로 검색')}
        disabled={props.locked || props.submitDisabled || !selections()?.length} onPress={() => {
          const chosen = selections()
          if (chosen?.length) props.onSubmit(chosen)
        }} />
    </If>
  </View>
}
