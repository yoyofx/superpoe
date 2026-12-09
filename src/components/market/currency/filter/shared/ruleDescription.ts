import type { FilterPlanRule, FilterPriceBound, FilterPriceUnit } from '@/types/filterPlan'
import { ruleMatchConditions } from './ruleMatchConditions'

type RuleLabel = (en: string, cn: string, tw: string, ko: string) => string

const priceUnits = {
  exalted: ['Exalted', '崇高石', '崇高石', '엑잘티드'],
  divine: ['Divine', '神圣石', '神聖石', '신성한'],
  chaos: ['Chaos', '混沌石', '混沌石', '카오스'],
  annulment: ['Annulment', '剥离石', '剝離石', '소멸'],
} as const

const dropLabels = {
  stackSize: ['Stack size', '堆叠数量', '堆疊數量', '중첩 수량'],
  itemLevel: ['Item level', '物品等级', '物品等級', '아이템 레벨'],
  sockets: ['Sockets', '插槽数', '插槽數', '홈 수'],
  unidentifiedTier: ['Unidentified tier', '未鉴定阶级', '未鑑定階級', '미확인 등급'],
} as const

const rarities = {
  Normal: ['Normal', '普通', '普通', '일반'],
  Magic: ['Magic', '魔法', '魔法', '마법'],
  Rare: ['Rare', '稀有', '稀有', '희귀'],
  Unique: ['Unique', '传奇', '傳奇', '고유'],
} as const

export function filterPriceUnitLabel(unit: FilterPriceUnit, label: RuleLabel, full = false) {
  const [en, cn, tw, ko] = priceUnits[unit]
  return label(full ? `${en} Orb` : en, cn, tw, full ? `${ko} 오브` : ko)
}

function priceText(point: FilterPriceBound, label: RuleLabel, full: boolean) {
  return `${point.value} ${filterPriceUnitLabel(point.unit, label, full)}`
}

function describeConditions(rule: FilterPlanRule, label: RuleLabel, mode: 'row' | 'purpose') {
  const { itemOn, priceOn } = ruleMatchConditions(rule)
  const full = mode === 'purpose'
  const join = full ? label(' and ', ' 且 ', ' 且 ', ' 및 ') : ' '
  const parts: string[] = []
  if (itemOn) {
    const count = rule.items.ids.length
    parts.push(full
      ? label(`one of the ${count} selected items`, `属于已选的 ${count} 项物品`, `屬於已選的 ${count} 項物品`, `선택한 아이템 ${count}개 중 하나`)
      : label(`${count} items`, `${count} 项物品`, `${count} 項物品`, `아이템 ${count}개`))
  }
  if (priceOn) {
    const { min, max } = rule.price
    const bounds = [min && `≥ ${priceText(min, label, full)}`, max && `< ${priceText(max, label, full)}`].filter(Boolean)
    parts.push(`${label(full ? 'item price' : 'Item price', '单件价格', '單件價格', '아이템 가격')} ${bounds.join(join)}`)
  }
  let requiresItems = false
  for (const key of Object.keys(dropLabels) as (keyof typeof dropLabels)[]) {
    const condition = rule.drop[key]
    if (!condition?.enabled) continue
    requiresItems = true
    if (condition.clauses.length) {
      const [en, cn, tw, ko] = dropLabels[key]
      const clauses = condition.clauses.map(({ op, value }) => `${op} ${value}`).join(join)
      parts.push(`${label(en, cn, tw, ko)} ${clauses}`)
    }
  }
  if (rule.rarity?.enabled) {
    requiresItems = true
    const [en, cn, tw, ko] = rarities[rule.rarity.value]
    parts.push(full ? label(`${en} rarity`, `稀有度为${cn}`, `稀有度為${tw}`, `${ko} 희귀도`) : label(en, cn, tw, ko))
  }
  return { parts, missingItems: requiresItems && !itemOn }
}

export function ruleSummary(rule: FilterPlanRule, label: RuleLabel) {
  const { parts } = describeConditions(rule, label, 'row')
  if (!parts.length) parts.push(label('Choose match conditions', '选择匹配条件', '選擇符合條件', '일치 조건 선택'))
  const action = !rule.enabled ? label('Disabled', '已停用', '已停用', '비활성')
    : rule.hidden ? label('Hide', '隐藏', '隱藏', '숨김') : label('Show', '显示', '顯示', '표시')
  return [action, ...parts].join(' · ')
}

export function rulePurpose(rule: FilterPlanRule, label: RuleLabel) {
  if (!rule.enabled) return label(
    'This rule is disabled. It does not match anything and is left out of generated filters.',
    '这条规则已停用，不会参与匹配，也不会写入生成的过滤器。',
    '這條規則已停用，不會參與符合，也不會寫入產生的篩選器。',
    '이 규칙은 비활성 상태이므로 아무 아이템과도 일치하지 않으며 생성된 필터에 포함되지 않습니다.',
  )
  const { parts, missingItems } = describeConditions(rule, label, 'purpose')
  if (missingItems) return label(
    'Drop and rarity conditions only apply to selected items. Enable the item condition and choose items first, or this rule will not be written to the generated filter.',
    '掉落和稀有度条件只对已选物品生效。请先启用物品条件并选择物品，否则这条规则不会写入生成的过滤器。',
    '掉落和稀有度條件只對已選物品生效。請先啟用物品條件並選擇物品，否則這條規則不會寫入產生的篩選器。',
    '드롭 및 희귀도 조건은 선택한 아이템에만 적용됩니다. 아이템 조건을 켜고 아이템을 선택해야 이 규칙이 생성된 필터에 포함됩니다.',
  )
  if (!parts.length) return label(
    'No match conditions are enabled, so this rule cannot catch any item. Choose items or enable a price bound under “Match conditions”.',
    '还没有启用匹配条件，因此不会命中任何物品。请在「匹配条件」中选择物品或启用价格区间。',
    '還沒有啟用符合條件，因此不會命中任何物品。請在「符合條件」中選擇物品或啟用價格區間。',
    '켜진 일치 조건이 없어 일치하는 아이템이 없습니다. 일치 조건에서 아이템을 선택하거나 가격 범위를 켜세요.',
  )
  const [en, cn, tw, ko] = rule.hidden
    ? ['hide it and apply this rule’s effects', '隐藏物品并套用本规则的特效', '隱藏物品並套用本規則的特效', '아이템을 숨기고 이 규칙의 효과를 적용합니다']
    : ['show it and apply this rule’s effects', '显示物品并套用本规则的特效', '顯示物品並套用本規則的特效', '아이템을 표시하고 이 규칙의 효과를 적용합니다']
  return label(
    `When all these conditions match: ${parts.join('; ')} — ${en}. The first matching rule wins.`,
    `当物品${parts.join('，且')}时，${cn}。从上到下，首条命中规则生效。`,
    `當物品${parts.join('，且')}時，${tw}。從上到下，首條符合規則生效。`,
    `${parts.join(', ')} 조건을 모두 충족하면 ${ko}. 위에서부터 처음 일치하는 규칙이 적용됩니다.`,
  )
}
