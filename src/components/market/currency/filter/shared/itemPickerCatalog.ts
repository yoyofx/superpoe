import { FILTER_CATEGORY_ORDER } from '@/engine/liveFilter'
import type { FilterPlanItem } from '@/types/filterPlan'

export const ITEM_CATEGORY_LABELS: Record<string, [string, string, string, string]> = {
  Currency: ['Currency', '通货', '通貨', '화폐'],
  Fragments: ['Fragments', '碎片', '碎片', '조각'],
  Verisium: ['Verisium', '维金', '維金', '베리시움'],
  Runes: ['Runes', '符文', '符文', '룬'],
  Expedition: ['Expedition', '探险', '探險', '탐험'],
  Vaal: ['Vaal', '瓦尔', '瓦爾', '바알'],
  Delirium: ['Delirium', '梦魇', '夢魘', '환영'],
  Breach: ['Breach', '裂隙', '裂隙', '균열'],
  Ritual: ['Ritual', '祭坛', '祭壇', '의식'],
  Abyss: ['Abyss', '深渊', '深淵', '심연'],
  Essences: ['Essences', '精华', '精華', '에센스'],
  LineageSupportGems: ['Lineage Support Gems', '血脉辅助宝石', '血脈輔助寶石', '계승자 보조 젬'],
  UncutGems: ['Uncut Gems', '未切割宝石', '未切割寶石', '미가공 젬'],
}

export interface FilterItemNode { key: string; name: string; items: FilterPlanItem[]; children: FilterItemNode[] }

export function filterItemName(item: FilterPlanItem): string {
  return `${item.localName || item.name}${item.gemLevel !== undefined ? ` · Lv.${item.gemLevel}` : ''}`
}

export function filterItemMeta(item: FilterPlanItem, categoryName: string): string {
  return [categoryName, item.localSubgroup || item.subgroup, item.localName && item.name !== item.localName && item.name]
    .filter(Boolean).join(' · ')
}

export function buildFilterItemTree(catalog: readonly FilterPlanItem[]): FilterItemNode[] {
  const byCategory = new Map<string, FilterPlanItem[]>()
  for (const item of catalog) {
    if (!byCategory.has(item.category)) byCategory.set(item.category, [])
    byCategory.get(item.category)!.push(item)
  }
  const ordered: readonly string[] = [...FILTER_CATEGORY_ORDER, 'UncutGems']
  const categories = [...ordered.filter(key => byCategory.has(key)), ...[...byCategory.keys()].filter(key => !ordered.includes(key)).sort()]
  return categories.map(key => {
    const entries = byCategory.get(key)!
    const subgroups = [...new Set(entries.map(entry => entry.subgroup).filter((name): name is string => Boolean(name)))]
    return {
      key,
      name: key,
      items: entries.filter(entry => !entry.subgroup),
      children: subgroups.map(subgroup => ({
        key: `${key}/${subgroup}`,
        name: entries.find(entry => entry.subgroup === subgroup && entry.localSubgroup)?.localSubgroup ?? subgroup,
        items: entries.filter(entry => entry.subgroup === subgroup),
        children: [],
      })),
    }
  })
}

export function toggleFilterItems(ids: readonly string[], scope: readonly string[], checked: boolean): string[] {
  const next = new Set(ids)
  for (const id of scope) {
    if (checked) next.add(id)
    else next.delete(id)
  }
  return [...next]
}
