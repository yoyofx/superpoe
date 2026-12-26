import legacyBases from './filterLegacyBases.json' with { type: 'json' }
import type { FilterCatalogLocale } from './filterCatalogSupplement.js'
import type { FilterPlanItem } from '../types/filterPlan.js'
import type { LiveFilterItem } from '../types/liveFilter.js'

// Xiletrade 提供交易目录，客户端 BaseItemTypes 白名单决定哪些名称可以进入生成的过滤器。
export const FILTER_CATEGORY_ORDER = ['Currency', 'Fragments', 'Verisium', 'Runes', 'Expedition', 'Vaal', 'Delirium', 'Breach', 'Ritual', 'Abyss', 'Essences', 'LineageSupportGems'] as const
export const FILTER_EXCLUDED_CATEGORIES = new Set<string>(['UncutGems', 'Waystones', 'Misc'])

type ExchangeGroup = { id: string; entries: { id: string; text: string; image?: string }[] }
function groups(data: unknown): ExchangeGroup[] {
  return (data as { result: ExchangeGroup[] }).result
}

export function buildFilterCatalog(
  english: unknown,
  localized: unknown,
  allowedBaseTypes?: ReadonlySet<string>,
): LiveFilterItem[] {
  const aliases = new Map(groups(localized).flatMap((group) => group.entries.map((entry) => [`${group.id}:${entry.id}`, entry.text] as const)))
  // 交易站列表里的 sep 行是子分组标签（如 Soul Cores / Catalysts），不是物品。
  // 用它恢复二级目录，并用本地化文件中相同位置的 sep 行做子分组名翻译。
  const sectionLabels = (group: ExchangeGroup | undefined) => (group?.entries ?? [])
    .filter((entry) => entry.id === 'sep' && entry.text.trim())
    .map((entry) => entry.text)
  const build = (group: ExchangeGroup): LiveFilterItem[] => {
    const labels = sectionLabels(group)
    const localLabels = sectionLabels(groups(localized).find((candidate) => candidate.id === group.id))
    const out: LiveFilterItem[] = []
    let section = -1
    for (const entry of group.entries) {
      if (entry.id === 'sep') { if (entry.text.trim()) section++ ; continue }
      if (!/^[a-z0-9][\p{L}\p{N}-]*$/iu.test(entry.id)) continue
      if (!entry.text.trim() || !/^[^"\\\x00-\x1f]+$/.test(entry.text)) continue
      if (allowedBaseTypes && !allowedBaseTypes.has(entry.text)) continue
      const subgroup = section >= 0 ? labels[section] : undefined
      out.push({
        id: `${group.id}:${entry.id}`,
        name: entry.text,
        localName: aliases.get(`${group.id}:${entry.id}`),
        category: group.id,
        ...(subgroup ? { subgroup, localSubgroup: section >= 0 ? localLabels[section] : undefined } : {}),
        ...(entry.image ? { icon: entry.image } : {}),
      })
    }
    return out
  }
  const all = groups(english).flatMap(build)
  const counts = new Map<string, number>()
  for (const item of all) counts.set(nameKey(item.name), (counts.get(nameKey(item.name)) ?? 0) + 1)
  return all.filter((item) => !FILTER_EXCLUDED_CATEGORIES.has(item.category) && counts.get(nameKey(item.name)) === 1)
}

const UNCUT_GEM_BASES = { skill: 'Uncut Skill Gem', spirit: 'Uncut Spirit Gem', support: 'Uncut Support Gem' } as const
const UNCUT_GEM_LEVELS = { skill: 20, spirit: 20, support: 5 } as const

/**
 * 实时过滤器方案目录：在交易所目录上追加逐级未切割宝石。
 * 每个等级是独立物品，输出 BaseType + GemLevel，供方案编译器使用。
 */
export function buildFilterPlanCatalog(
  english: unknown,
  localized: unknown,
  allowedBaseTypes?: ReadonlySet<string>,
  locale: FilterCatalogLocale = 'en',
): FilterPlanItem[] {
  const base = buildFilterCatalog(english, localized, allowedBaseTypes)
  // Keep saved filter IDs from the pre-0.28 exchange catalog while the game still accepts their bases.
  if (allowedBaseTypes) {
    const names = new Set(base.map(item => nameKey(item.name)))
    const ids = new Set(base.map(item => item.id))
    for (const item of legacyBases) {
      if (!allowedBaseTypes.has(item.en) || ids.has(item.id) || names.has(nameKey(item.en))) continue
      base.push({ id: item.id, category: item.id.split(':')[0], name: item.en, localName: item[locale] })
    }
  }
  const localNames = new Map(groups(localized).flatMap((group) => group.id === 'UncutGems'
    ? group.entries.map((entry) => [entry.id, entry.text] as const) : []))
  const gems: FilterPlanItem[] = []
  for (const [kind, maxLevel] of Object.entries(UNCUT_GEM_LEVELS) as [keyof typeof UNCUT_GEM_LEVELS, number][]) {
    for (let level = 1; level <= maxLevel; level++) {
      const id = `uncut-${kind}-gem-${level}`
      gems.push({
        id,
        category: 'UncutGems',
        name: `${UNCUT_GEM_BASES[kind]} (Level ${level})`,
        ...(localNames.get(id) ? { localName: localNames.get(id) } : {}),
        base: UNCUT_GEM_BASES[kind],
        gemLevel: level,
        marketId: id,
        priceable: true,
        drop: [],
      })
    }
  }
  return [...base, ...gems]
}

const nameKey = (name: string) => name.normalize('NFC').trim().toLowerCase().replace(/’/g, "'")
