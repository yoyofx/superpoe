import { supplementCatalogFromMarket, supplementLineageSupports, type LineageSupportCatalogEntry } from '@/engine/filterCatalogSupplement'
import { syncFilterPlanCatalog } from '@/engine/filterPlanDefaults'
import { buildFilterPlanCatalog } from '@/engine/liveFilter'
import type { Language } from '@/i18n/translationLoader'
import type { CurrencyMarketSnapshot } from '@/types/currencyMarket'
import type { FilterPlan, FilterPlanItem, FilterPlanRule } from '@/types/filterPlan'

export interface FilterCatalogData {
  english: string
  localized: string | null
  baseTypes: string[]
  lineage: LineageSupportCatalogEntry[]
}

export function buildNativeFilterCatalog(data: FilterCatalogData, language: Language, quote?: CurrencyMarketSnapshot) {
  if (!Array.isArray(data.baseTypes) || !data.baseTypes.length || data.baseTypes.some(name => typeof name !== 'string')) {
    throw new Error('Missing filter base item types')
  }
  const allowed = new Set(data.baseTypes)
  const english = JSON.parse(data.english.replace(/^\uFEFF/, ''))
  const localized = data.localized ? JSON.parse(data.localized.replace(/^\uFEFF/, '')) : english
  const base = buildFilterPlanCatalog(english, localized, allowed, language)
  return supplementCatalogFromMarket(supplementLineageSupports(base, data.lineage, allowed, language), quote, allowed, language)
}

export function syncNativeFilterPlan(plan: FilterPlan, catalog: readonly FilterPlanItem[]): FilterPlan {
  const synced = syncFilterPlanCatalog(plan, catalog)
  if (synced === plan) return plan
  return { ...plan, rules: synced.rules.map((rule, index) =>
    plan.rules[index].syncItemsWithCatalog || rule.syncItemsWithCatalog ? rule : plan.rules[index]) }
}

export function updateNativeFilterRule(rule: FilterPlanRule, patch: Partial<FilterPlanRule>): FilterPlanRule {
  return { ...rule, ...patch, ...(patch.items ? { syncItemsWithCatalog: undefined } : {}) }
}
