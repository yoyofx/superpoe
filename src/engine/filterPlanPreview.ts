import type { CurrencyMarketSnapshot } from '../types/currencyMarket.js'
import type { FilterBaselineInspection, FilterPlan, FilterPlanItem, FilterPlanRule } from '../types/filterPlan.js'
import { compileFilterPlan } from './filterPlan.js'
import { filterPlanMarket, planNeedsPrices } from './filterPlanConfig.js'

type LegacyRule = FilterPlanRule & { inheritFrom?: unknown }
export const FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED = '当前安装流程不支持复制自定义音效依赖。'

export function hasInheritedFilterEffects(plan: FilterPlan): boolean {
  return Array.isArray(plan.rules) && plan.rules.some((rule: LegacyRule) => typeof rule.inheritFrom === 'string')
}

/** Freeze legacy inherited styles once, preserving explicit effects when the original base is unavailable. */
export function freezeInheritedFilterEffects(plan: FilterPlan, styles?: FilterBaselineInspection['styles']): FilterPlan {
  const rules = plan.rules.map((rule: LegacyRule): FilterPlanRule => {
    if (typeof rule.inheritFrom !== 'string') return rule
    const inherited = styles?.[rule.inheritFrom]
    const effects = inherited && !inherited.warning && inherited.effects && Object.keys(inherited.effects).length
      ? inherited.effects
      : rule.effects
    const { inheritFrom: _inheritFrom, ...rest } = rule
    return { ...rest, effects }
  })
  return { ...plan, rules }
}

export function validateLiveFilterBase(text: string): string {
  if (text.includes('\0') || !/^\s*(?:Show|Hide|Minimal)(?:\s|$)/im.test(text)) throw new Error('文件没有有效的过滤器区块。')
  if (/^\s*(?:Import|CustomAlertSound(?:Optional)?)\b/im.test(text)) {
    throw new Error('此基础过滤器含 Import 或自定义音效，生成的文件无法保证相对路径有效。请选择不依赖外部文件的版本。')
  }
  return text
}

export function generateLiveFilterPreview(plan: FilterPlan, catalog: FilterPlanItem[], base?: string, snapshot?: CurrencyMarketSnapshot) {
  const market = filterPlanMarket(catalog, snapshot)
  const planPreview = compileFilterPlan({ plan, catalog, base, ...market })
  if (planNeedsPrices(plan) && !market.prices.size) planPreview.unsafe.push('此赛季没有能安全匹配到过滤器目录的有效报价。')
  if (planPreview.sounds.length) planPreview.unsafe.push(FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED)
  return { planPreview, matched: market.prices.size, quotedAt: snapshot?.fetchedAt }
}
