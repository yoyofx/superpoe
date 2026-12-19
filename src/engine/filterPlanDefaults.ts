import type { FilterEffects, FilterPlan, FilterPlanItem, FilterPlanRule, FilterPriceUnit } from '../types/filterPlan.js'

/** 四个默认价格档固定使用对应货币的经典显示特效，不随基础过滤器变化。 */
const tiers = [
  { id: 'default-exalted', name: '崇高石价格档', unit: 'exalted', max: 'chaos' },
  { id: 'default-chaos', name: '混沌石价格档', unit: 'chaos', max: 'annulment' },
  { id: 'default-annulment', name: '剥离石价格档', unit: 'annulment', max: 'divine' },
  { id: 'default-divine', name: '神圣石价格档', unit: 'divine', max: undefined },
] as const

export function createFilterRule(id: string, name: string): FilterPlanRule {
  return { id, name, enabled: true, hidden: false, items: { enabled: false, ids: [] }, price: { enabled: false }, drop: {}, effects: {} }
}

/** 新建方案的默认规则：四个价格档，每档匹配整个通货目录并使用固定特效。 */
export function defaultFilterPlan(catalog?: readonly FilterPlanItem[]): FilterPlan {
  const selected = (catalog ?? [])
    .filter((item) => item.gemLevel === undefined && !item.ambiguous && !item.members)
    .map((item) => item.id)
  return {
    rules: tiers.map((tier, index) => ({
      ...createFilterRule(tier.id, tier.name),
      items: { enabled: selected.length > 0, ids: [...selected] },
      syncItemsWithCatalog: true,
      price: {
        enabled: true,
        min: { value: 1, unit: tier.unit },
        ...(tier.max !== undefined ? { max: { value: 1, unit: tier.max as FilterPriceUnit } } : {}),
      },
      effects: JSON.parse(JSON.stringify(defaultEffects[index])) as FilterEffects,
    })),
    excluded: [], standalone: false,
  }
}

function sameIds(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index])
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function isUntouchedDefaultRule(rule: FilterPlanRule, index: number, catalog: readonly FilterPlanItem[]) {
  const expected = defaultFilterPlan(catalog).rules[index]
  if (!expected || !rule.items.enabled || !rule.items.ids.length) return false
  return stableJson({ ...rule, items: undefined, syncItemsWithCatalog: undefined })
    === stableJson({ ...expected, items: undefined, syncItemsWithCatalog: undefined })
}

/** 同步默认规则与当前过滤目录；用户手动改过的物品选择只会清理失效 ID，不会重新扩成全目录。 */
export function syncFilterPlanCatalog(plan: FilterPlan, catalog: readonly FilterPlanItem[]): FilterPlan {
  const catalogIds = new Set(catalog.map((item) => item.id))
  const defaultIds = (catalog ?? [])
    .filter((item) => item.gemLevel === undefined && !item.ambiguous && !item.members)
    .map((item) => item.id)
  let changed = false
  const rules = plan.rules.map((rule, index) => {
    if (rule.syncItemsWithCatalog) {
      if (!defaultIds.length || (rule.items.enabled && sameIds(rule.items.ids, defaultIds))) return rule
      changed = true
      return { ...rule, items: { enabled: defaultIds.length > 0, ids: [...defaultIds] } }
    }
    const validIds = catalogIds.size ? rule.items.ids.filter((id) => catalogIds.has(id)) : rule.items.ids
    const pruned = validIds.length !== rule.items.ids.length
    const migrated = catalogIds.size > 0 && sameIds(validIds, defaultIds) && isUntouchedDefaultRule(rule, index, catalog)
    if (!pruned && !migrated) return rule
    changed = true
    return {
      ...rule,
      items: { enabled: (validIds.length > 0 && rule.items.enabled) || migrated, ids: validIds },
      ...(migrated ? { syncItemsWithCatalog: true } : {}),
    }
  })
  const excluded = catalogIds.size ? plan.excluded.filter((id) => catalogIds.has(id)) : plan.excluded
  if (excluded.length !== plan.excluded.length) changed = true
  return changed ? { ...plan, rules, excluded } : plan
}

/** 旧版默认方案的四个固定特效（英文规则名、无物品选择、写死样式）。用于识别并升级存量默认方案。 */
const defaultEffects: FilterEffects[] = [
  { beam: { color: 'White' }, icon: { size: 1, color: 'Yellow', shape: 'Circle' }, fontSize: 42, text: [0, 0, 0, 255], border: [0, 0, 0, 255], background: [245, 139, 87, 255], sound: { id: 2, volume: 300 } },
  { beam: { color: 'Yellow' }, icon: { size: 1, color: 'Yellow', shape: 'Circle' }, fontSize: 42, text: [0, 0, 0, 255], border: [0, 0, 0, 255], background: [245, 105, 90, 255], sound: { id: 2, volume: 300 } },
  { beam: { color: 'Red' }, icon: { size: 0, color: 'Red', shape: 'Circle' }, fontSize: 45, text: [255, 255, 255, 255], border: [255, 255, 255, 255], background: [245, 105, 90, 255], sound: { id: 1, volume: 300 } },
  { beam: { color: 'Red' }, icon: { size: 0, color: 'Red', shape: 'Star' }, fontSize: 45, text: [255, 0, 0, 255], border: [255, 0, 0, 255], background: [255, 255, 255, 255], sound: { id: 6, volume: 300 } },
]

const legacyUnits = ['exalted', 'chaos', 'annulment', 'divine'] as const
const legacyNames = ['Exalted', 'Chaos', 'Annulment', 'Divine'] as const

/** 判断一个已保存的方案是不是未被改动过的旧版默认方案（只在完全一致时返回 true）。 */
export function isLegacyDefaultPlan(plan: FilterPlan | undefined): boolean {
  if (!plan || !Array.isArray(plan.rules) || plan.rules.length !== 4) return false
  return plan.rules.every((rule, index) =>
    rule.id === `tier-${legacyUnits[index]}` &&
    rule.name === legacyNames[index] &&
    rule.enabled && !rule.hidden &&
    !rule.items.enabled && rule.items.ids.length === 0 &&
    rule.price.enabled && rule.price.min?.value === 1 && rule.price.min?.unit === legacyUnits[index] &&
    (index < 3 ? rule.price.max?.value === 1 && rule.price.max?.unit === legacyUnits[index + 1] : rule.price.max === undefined) &&
    Object.keys(rule.drop).length === 0 && rule.rarity === undefined &&
    JSON.stringify(rule.effects) === JSON.stringify(defaultEffects[index]))
}
