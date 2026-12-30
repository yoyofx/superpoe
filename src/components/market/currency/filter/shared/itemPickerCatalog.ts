import { FILTER_CATEGORY_ORDER } from '@/engine/liveFilter'
import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'
import type { FilterPlanItem } from '@/types/filterPlan'

type ItemCategory = typeof FILTER_CATEGORY_ORDER[number] | 'UncutGems'

export function itemCategoryLabel(language: Language, category: string): string {
  return messages[`filterShared.category.${category as ItemCategory}`]?.[language] ?? category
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
