import type { FilterEffects, FilterPlan, FilterPlanItem, FilterPlanRule, FilterPriceUnit } from '../types/filterPlan.js'

/** 与参考项目一致的四个默认价格档：按来源物品继承基础过滤器的显示特效。 */
const tiers = [
  { id: 'default-exalted', name: '崇高石价格档', unit: 'exalted', max: 'chaos', source: 'Currency:exalted' },
  { id: 'default-chaos', name: '混沌石价格档', unit: 'chaos', max: 'annulment', source: 'Currency:chaos' },
  { id: 'default-annulment', name: '剥离石价格档', unit: 'annulment', max: 'divine', source: 'Currency:annul' },
  { id: 'default-divine', name: '神圣石价格档', unit: 'divine', max: undefined, source: 'Currency:divine' },
] as const

export function createFilterRule(id: string, name: string): FilterPlanRule {
  return { id, name, enabled: true, hidden: false, items: { enabled: false, ids: [] }, price: { enabled: false }, drop: {}, effects: {} }
}

/** 新建方案的默认规则：四个价格档，每档匹配整个通货目录，样式跟随对应货币在基础过滤器里的特效。 */
export function defaultFilterPlan(catalog?: readonly FilterPlanItem[]): FilterPlan {
  const selected = (catalog ?? [])
    .filter((item) => item.gemLevel === undefined && !item.ambiguous && !item.members)
    .map((item) => item.id)
  return {
    rules: tiers.map((tier) => ({
      ...createFilterRule(tier.id, tier.name),
      items: { enabled: selected.length > 0, ids: [...selected] },
      price: {
        enabled: true,
        min: { value: 1, unit: tier.unit },
        ...(tier.max !== undefined ? { max: { value: 1, unit: tier.max as FilterPriceUnit } } : {}),
      },
      inheritFrom: tier.source,
    })),
    excluded: [], standalone: false,
  }
}

/** 旧版默认方案的四个固定特效（英文规则名、无物品选择、写死样式）。用于识别并升级存量默认方案。 */
const legacyStyles: FilterEffects[] = [
  { beam: { color: 'White' }, icon: { size: 1, color: 'Yellow', shape: 'Circle' }, fontSize: 42, text: [0, 0, 0, 255], border: [0, 0, 0, 255], background: [245, 139, 87, 255], sound: { id: 2, volume: 300 } },
  { beam: { color: 'Yellow' }, icon: { size: 1, color: 'Yellow', shape: 'Circle' }, fontSize: 42, text: [0, 0, 0, 255], border: [0, 0, 0, 255], background: [245, 105, 90, 255], sound: { id: 2, volume: 300 } },
  { beam: { color: 'Red' }, icon: { size: 0, color: 'Red', shape: 'Circle' }, fontSize: 45, text: [255, 255, 255, 255], border: [255, 255, 255, 255], background: [245, 105, 90, 255], sound: { id: 1, volume: 300 } },
  { beam: { color: 'Red' }, icon: { size: 0, color: 'Red', shape: 'Star' }, fontSize: 45, text: [255, 0, 0, 255], border: [255, 0, 0, 255], background: [255, 255, 255, 255], sound: { id: 6, volume: 300 } },
]

const legacyUnits = ['exalted', 'chaos', 'annulment', 'divine'] as const
const legacyNames = ['Exalted', 'Chaos', 'Annulment', 'Divine'] as const

/** 判断一个已保存的方案是不是未被改动过的旧版默认方案（只在完全一致时返回 true）。 */
export function isLegacyDefaultPlan(plan: FilterPlan | undefined): boolean {
  if (!plan || plan.rules.length !== 4) return false
  return plan.rules.every((rule, index) =>
    rule.id === `tier-${legacyUnits[index]}` &&
    rule.name === legacyNames[index] &&
    rule.enabled && !rule.hidden &&
    !rule.items.enabled && rule.items.ids.length === 0 &&
    rule.price.enabled && rule.price.min?.value === 1 && rule.price.min?.unit === legacyUnits[index] &&
    (index < 3 ? rule.price.max?.value === 1 && rule.price.max?.unit === legacyUnits[index + 1] : rule.price.max === undefined) &&
    rule.inheritFrom === undefined && Object.keys(rule.drop).length === 0 && rule.rarity === undefined &&
    JSON.stringify(rule.effects) === JSON.stringify(legacyStyles[index]))
}
