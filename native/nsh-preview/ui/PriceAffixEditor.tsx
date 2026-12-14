import { computed, List, Text, View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { selectedPriceAffixes, type PriceAffixReview, type PriceAffixSelection } from './priceAffixes'
import { Command } from './WorkbenchShell'

type Choice = PriceAffixReview['filters'][number]

export function PriceAffixEditor(props: {
  review: PriceAffixReview; t: Translate; locked: boolean; submitDisabled?: boolean;
  onChange: (filters: Choice[]) => void; onSubmit: (selections: PriceAffixSelection[]) => void;
}) {
  const { t } = props
  const selections = computed(() => selectedPriceAffixes(props.review.filters))
  const minLabel = () => t('Minimum', '最小值', '最小值', '최솟값')
  const maxLabel = () => t('Maximum', '最大值', '最大值', '최댓값')
  function observedLabel({ observed, unit }: Choice) {
    if (observed === null) return t('Fixed option', '固定选项', '固定選項', '고정 선택지')
    if (unit === 'coldSurges') return t(`Current Cold Surges: ${observed}`, `当前冰霜涌动次数：${observed}`, `目前冰冷波動次數：${observed}`, `현재 냉기 쇄도 횟수: ${observed}`)
    if (unit === 'attackPhysicalMinimum') return t(`Current minimum added physical damage: ${observed}`, `当前附加物理伤害下限：${observed}`, `目前附加物理傷害下限：${observed}`, `현재 추가 물리 피해 최솟값: ${observed}`)
    if (unit === 'physicalThornsMinimum') return t(`Current minimum physical Thorns damage: ${observed}`, `当前物理荆棘伤害下限：${observed}`, `目前物理荊棘傷害下限：${observed}`, `현재 물리 가시 피해 최솟값: ${observed}`)
    if (unit === 'attackChaosMinimum') return t(`Current minimum added chaos damage: ${observed}`, `当前附加混沌伤害下限：${observed}`, `目前附加混沌傷害下限：${observed}`, `현재 추가 카오스 피해 최솟값: ${observed}`)
    if (unit === 'attackFireMinimum') return t(`Current minimum added fire damage: ${observed}`, `当前附加火焰伤害下限：${observed}`, `目前附加火焰傷害下限：${observed}`, `현재 추가 화염 피해 최솟값: ${observed}`)
    if (unit === 'attackColdMinimum') return t(`Current minimum added cold damage: ${observed}`, `当前附加冰霜伤害下限：${observed}`, `目前附加冰冷傷害下限：${observed}`, `현재 추가 냉기 피해 최솟값: ${observed}`)
    if (unit === 'attackLightningMinimum') return t(`Current minimum added lightning damage: ${observed}`, `当前附加闪电伤害下限：${observed}`, `目前附加閃電傷害下限：${observed}`, `현재 추가 번개 피해 최솟값: ${observed}`)
    if (unit === 'localLightningMinimum') return t(`Current minimum added lightning damage (weapon): ${observed}`, `当前武器附加闪电伤害下限：${observed}`, `目前武器附加閃電傷害下限：${observed}`, `현재 무기 추가 번개 피해 최솟값: ${observed}`)
    if (unit === 'localColdMinimum') return t(`Current minimum added cold damage (weapon): ${observed}`, `当前武器附加冰霜伤害下限：${observed}`, `目前武器附加冰冷傷害下限：${observed}`, `현재 무기 추가 냉기 피해 최솟값: ${observed}`)
    if (unit === 'localFireMinimum') return t(`Current minimum added fire damage (weapon): ${observed}`, `当前武器附加火焰伤害下限：${observed}`, `目前武器附加火焰傷害下限：${observed}`, `현재 무기 추가 화염 피해 최솟값: ${observed}`)
    if (unit === 'localPhysicalMinimum') return t(`Current minimum added physical damage (weapon): ${observed}`, `当前武器附加物理伤害下限：${observed}`, `目前武器附加物理傷害下限：${observed}`, `현재 무기 추가 물리 피해 최솟값: ${observed}`)
    if (unit === 'localAttackSpeed') return t(`Current local attack speed increase: ${observed}%`, `当前武器本地攻击速度提高：${observed}%`, `目前武器本地攻擊速度提高：${observed}%`, `현재 무기 공격 속도 증가: ${observed}%`)
    if (unit === 'globalAttackSpeed') return t(`Current global attack speed increase: ${observed}%`, `当前全局攻击速度提高：${observed}%`, `目前全域攻擊速度提高：${observed}%`, `현재 전역 공격 속도 증가: ${observed}%`)
    if (unit === 'localAccuracy') return t(`Current local accuracy: ${observed}`, `当前武器本地命中值：${observed}`, `目前武器本地命中值：${observed}`, `현재 무기 정확도: ${observed}`)
    if (unit === 'globalAccuracy') return t(`Current global accuracy: ${observed}`, `当前全局命中值：${observed}`, `目前全域命中值：${observed}`, `현재 전역 정확도: ${observed}`)
    if (unit === 'localEvasion') return t(`Current local evasion rating increase: ${observed}%`, `当前护甲本地闪避值提高：${observed}%`, `目前護甲本地閃避值提高：${observed}%`, `현재 방어구 회피 증가: ${observed}%`)
    if (unit === 'globalEvasion') return t(`Current global evasion rating increase: ${observed}%`, `当前全局闪避值提高：${observed}%`, `目前全域閃避值提高：${observed}%`, `현재 전역 회피 증가: ${observed}%`)
    if (unit === 'localFlatEvasion') return t(`Current local flat evasion rating: ${observed}`, `当前护甲本地附加闪避值：${observed}`, `目前護甲本地附加閃避值：${observed}`, `현재 방어구 추가 회피: ${observed}`)
    if (unit === 'globalFlatEvasion') return t(`Current global flat evasion rating: ${observed}`, `当前全局附加闪避值：${observed}`, `目前全域附加閃避值：${observed}`, `현재 전역 추가 회피: ${observed}`)
    if (unit === 'localArmour') return t(`Current local armour increase: ${observed}%`, `当前本地护甲提高：${observed}%`, `目前本地護甲提高：${observed}%`, `현재 장비 방어도 증가: ${observed}%`)
    if (unit === 'globalArmour') return t(`Current global armour increase: ${observed}%`, `当前全局护甲提高：${observed}%`, `目前全域護甲提高：${observed}%`, `현재 전역 방어도 증가: ${observed}%`)
    if (unit === 'localFlatArmour') return t(`Current local flat armour: ${observed}`, `当前本地附加护甲：${observed}`, `目前本地附加護甲：${observed}`, `현재 장비 추가 방어도: ${observed}`)
    if (unit === 'globalFlatArmour') return t(`Current global flat armour: ${observed}`, `当前全局附加护甲：${observed}`, `目前全域附加護甲：${observed}`, `현재 전역 추가 방어도: ${observed}`)
    if (unit === 'localEnergyShield') return t(`Current local energy shield increase: ${observed}%`, `当前本地能量护盾提高：${observed}%`, `目前本地能量護盾提高：${observed}%`, `현재 장비 에너지 보호막 증가: ${observed}%`)
    if (unit === 'globalEnergyShield') return t(`Current global energy shield increase: ${observed}%`, `当前全局能量护盾上限提高：${observed}%`, `目前全域最大能量護盾提高：${observed}%`, `현재 전역 최대 에너지 보호막 증가: ${observed}%`)
    if (unit === 'localFlatEnergyShield') return t(`Current local flat energy shield: ${observed}`, `当前本地附加能量护盾：${observed}`, `目前本地附加能量護盾：${observed}`, `현재 장비 추가 에너지 보호막: ${observed}`)
    if (unit === 'globalFlatEnergyShield') return t(`Current global flat energy shield: ${observed}`, `当前全局附加能量护盾上限：${observed}`, `目前全域附加最大能量護盾：${observed}`, `현재 전역 추가 최대 에너지 보호막: ${observed}`)
    if (unit === 'localBlockChance') return t(`Current local block chance increase: ${observed}%`, `当前盾牌本地格挡几率提高：${observed}%`, `目前盾牌本地格擋機率提高：${observed}%`, `현재 방패 막기 확률 증가: ${observed}%`)
    if (unit === 'globalBlockChance') return t(`Current global block chance increase: ${observed}%`, `当前全局格挡几率提高：${observed}%`, `目前全域格擋機率提高：${observed}%`, `현재 전역 막기 확률 증가: ${observed}%`)
    if (unit === 'addedBlockChance') return t(`Current added block chance: ${observed}%`, `当前附加格挡几率：${observed}%`, `目前附加格擋機率：${observed}%`, `현재 추가 막기 확률: ${observed}%`)
    if (unit === 'maximumBlockChance') return t(`Current added maximum block chance: ${observed}%`, `当前附加格挡几率上限：${observed}%`, `目前附加最大格擋機率：${observed}%`, `현재 추가 최대 막기 확률: ${observed}%`)
    if (unit === 'localPoisonChance') return t(`Current local chance to Poison on Hit: ${observed}%`, `当前此武器击中时中毒几率：${observed}%`, `目前此武器擊中時造成中毒的機率：${observed}%`, `현재 이 무기의 명중 시 중독 확률: ${observed}%`)
    if (unit === 'globalPoisonChance') return t(`Current global chance to Poison on Hit: ${observed}%`, `当前全局击中时中毒几率：${observed}%`, `目前全域擊中時造成中毒的機率：${observed}%`, `현재 전역 명중 시 중독 확률: ${observed}%`)
    if (unit === 'flaskDuration') return t(`Current flask duration increase: ${observed}%`, `当前药剂持续时间提高：${observed}%`, `目前藥劑持續時間增加：${observed}%`, `현재 플라스크 지속시간 증가: ${observed}%`)
    if (unit === 'charmDuration') return t(`Current charm duration increase: ${observed}%`, `当前咒符持续时间提高：${observed}%`, `目前護符持續時間增加：${observed}%`, `현재 호신부 지속시간 증가: ${observed}%`)
    if (unit === 'beltCharmSlots') return t(`Current added belt charm slots: ${observed}`, `当前腰带额外咒符栏位：${observed}`, `目前腰帶額外護符欄位：${observed}`, `현재 허리띠 추가 호신부 슬롯: ${observed}`)
    if (unit === 'globalCharmSlots') return t(`Current added global charm slots: ${observed}`, `当前全局额外咒符栏位：${observed}`, `目前全域額外護符欄位：${observed}`, `현재 전역 추가 호신부 슬롯: ${observed}`)
    if (unit === 'experienceGain') return t(`Current experience gain increase: ${observed}%`, `当前获得的经验值提高：${observed}%`, `目前獲得的經驗增加：${observed}%`, `현재 경험치 획득 증가: ${observed}%`)
    if (unit === 'manaOnKill') return t(`Current Mana recovered on Kill: ${observed}%`, `当前击败敌人时恢复魔力：${observed}%`, `目前擊殺時恢復魔力：${observed}%`, `현재 처치 시 마나 회복: ${observed}%`)
    return unit === 'seconds'
      ? t(`Current duration: ${observed} s`, `当前持续时间：${observed} 秒`, `目前持續時間：${observed} 秒`, `현재 지속시간: ${observed}초`)
      : t(`Current roll: ${observed}`, `当前值：${observed}`, `目前值：${observed}`, `현재 수치: ${observed}`)
  }
  function update(id: string, patch: Partial<Pick<Choice, 'selected' | 'min' | 'max'>>) {
    props.onChange(props.review.filters.map(filter => filter.id === id ? { ...filter, ...patch } : filter))
  }
  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <View style={{ ...row, justifyContent: 'space-between' }}>
      <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('Review affixes', '确认词缀', '確認詞綴', '속성 확인')}</Text>
      <Caption color="#a99d85" value={t('Omitted affixes', '未加入的词缀', '未加入的詞綴', '제외된 속성') + ': ' + props.review.omitted} />
    </View>
    <If when={props.review.filters.length > 0}
      else={<Caption value={t('No unambiguous affixes were found.', '没有可明确匹配的词缀。', '沒有可明確匹配的詞綴。', '명확하게 일치하는 속성이 없습니다.')} />}>
      <List each={props.review.filters} keyExtractor={(filter: Choice) => filter.id} estimatedItemSize={104}
        style={{ height: Math.min(104 * props.review.filters.length, 280) }}>
        {(filter: () => Choice) => <View style={{ gap: 6, padding: 8, marginBottom: 5, borderWidth: 1, borderColor: filter().selected ? '#786642' : '#3d3b30', backgroundColor: '#10120f' }}>
          <View style={row}>
            <Action label={filter().selected ? t('Included', '已选', '已選', '포함됨') : t('Excluded', '未选', '未選', '제외됨')}
              accessibilityLabel={`${filter().selected ? t('Exclude', '取消选择', '取消選取', '제외') : t('Include', '选择', '選取', '포함')} ${filter().text}`}
              selected={filter().selected} disabled={props.locked} onPress={() => update(filter().id, { selected: !filter().selected })} />
            <View style={{ flex: 1, minWidth: 100 }}>
              <Caption value={`${filter().text} · ${observedLabel(filter())}`} />
            </View>
          </View>
          <If when={filter().observed !== null}>
            <View style={row}>
              <Field label={`${minLabel()} · ${filter().text}`} placeholder={minLabel()} value={filter().min}
                disabled={props.locked || !filter().selected} onChange={min => update(filter().id, { min })} />
              <Field label={`${maxLabel()} · ${filter().text}`} placeholder={maxLabel()} value={filter().max}
                disabled={props.locked || !filter().selected} onChange={max => update(filter().id, { max })} />
            </View>
          </If>
        </View>}
      </List>
      <If when={selections() === null}>
        <Caption value={t('Use valid numbers with minimum no greater than maximum.', '请输入有效数值，且最小值不能大于最大值。', '請輸入有效數值，且最小值不可大於最大值。', '유효한 숫자를 입력하고 최솟값을 최댓값 이하로 설정하세요.')} />
      </If>
      <Command icon="Search" primary label={t('Search with reviewed affixes', '按已确认词缀查询', '按已確認詞綴查詢', '확인한 속성으로 검색')}
        disabled={props.locked || props.submitDisabled || !selections()?.length} onPress={() => {
          const chosen = selections()
          if (chosen?.length) props.onSubmit(chosen)
        }} />
    </If>
  </View>
}
