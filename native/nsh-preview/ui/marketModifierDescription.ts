import named from '../../../public/data/poe2db-named-modifiers.json'
import passives from '../../../public/data/poe2-passive-modifiers.json'
import { findMarketNamedStatDescription } from '@/engine/marketNamedStats'
import { marketNamedStatDescriptionsForLanguage, marketNamedStatLocale } from '@/engine/marketNamedStatsClient'
import { findMarketPassiveStatDescription } from '@/engine/marketPassiveStats'
import type { Language } from '@/i18n/translationLoader'

const descriptions = new Map<Language, Record<string, string>>()

export function marketModifierDescription(language: Language, ...values: (string | undefined)[]) {
  let index = descriptions.get(language)
  if (!index) {
    index = marketNamedStatDescriptionsForLanguage(named, language)
    descriptions.set(language, index)
  }
  return findMarketNamedStatDescription(index, values)
    ?? findMarketPassiveStatDescription(passives, marketNamedStatLocale(language), values)
}
