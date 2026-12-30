import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'
import { uiMessage } from '@/i18n/uiLocale'
import type { FilterPlanRule, FilterPriceBound, FilterPriceUnit } from '@/types/filterPlan'
import { ruleMatchConditions } from './ruleMatchConditions'

export const filterDropFields = [
  ['stackSize', 'liveFilter.stackSize'],
  ['itemLevel', 'market.itemLevel'],
  ['sockets', 'liveFilter.sockets'],
  ['unidentifiedTier', 'liveFilter.unidentifiedTier'],
] as const

export function filterPriceUnitLabel(unit: FilterPriceUnit, language: Language, full = false) {
  return full ? messages[`filterShared.unit.${unit}.full`][language] : messages[`filterShared.unit.${unit}`][language]
}

function priceText(point: FilterPriceBound, language: Language, full: boolean) {
  return `${point.value} ${filterPriceUnitLabel(point.unit, language, full)}`
}

function describeConditions(rule: FilterPlanRule, language: Language, mode: 'row' | 'purpose') {
  const { itemOn, priceOn } = ruleMatchConditions(rule)
  const full = mode === 'purpose'
  const join = full ? messages['filterShared.rule.and'][language] : ' '
  const parts: string[] = []
  if (itemOn) {
    const key = full ? 'filterShared.rule.selected' : 'filterShared.rule.itemCount'
    parts.push(uiMessage(messages[key], language, { count: rule.items.ids.length }))
  }
  if (priceOn) {
    const { min, max } = rule.price
    const bounds = [min && `≥ ${priceText(min, language, full)}`, max && `< ${priceText(max, language, full)}`].filter(Boolean)
    const key = full ? 'filterShared.rule.priceCondition' : 'filterShared.rule.price'
    parts.push(uiMessage(messages[key], language, { bounds: bounds.join(join) }))
  }
  let requiresItems = false
  for (const [key] of filterDropFields) {
    const condition = rule.drop[key]
    if (!condition?.enabled) continue
    requiresItems = true
    if (condition.clauses.length) {
      const clauses = condition.clauses.map(({ op, value }) => `${op} ${value}`).join(join)
      parts.push(uiMessage(messages[`filterShared.drop.${key}`], language, { clauses }))
    }
  }
  if (rule.rarity?.enabled) {
    requiresItems = true
    const rarity = messages[`filterShared.rarity.${rule.rarity.value}`][language]
    parts.push(full ? uiMessage(messages['filterShared.rule.rarity'], language, { rarity }) : rarity)
  }
  return { parts, missingItems: requiresItems && !itemOn }
}

export function ruleSummary(rule: FilterPlanRule, language: Language) {
  const { parts } = describeConditions(rule, language, 'row')
  if (!parts.length) parts.push(messages['filterShared.rule.chooseConditions'][language])
  const action = !rule.enabled ? 'filterShared.rule.disabled' : rule.hidden ? 'filterShared.rule.hide' : 'filterShared.rule.show'
  return [messages[action][language], ...parts].join(' · ')
}

export function rulePurpose(rule: FilterPlanRule, language: Language) {
  if (!rule.enabled) return messages['filterShared.rule.disabledPurpose'][language]
  const { parts, missingItems } = describeConditions(rule, language, 'purpose')
  if (missingItems) return messages['filterShared.rule.missingItems'][language]
  if (!parts.length) return messages['filterShared.rule.noConditions'][language]
  const key = rule.hidden ? 'filterShared.rule.hidePurpose' : 'filterShared.rule.showPurpose'
  return uiMessage(messages[key], language, { conditions: parts.join(messages['filterShared.rule.separator'][language]) })
}
