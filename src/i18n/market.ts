import { uiMessage, type Language, type UiTranslator } from './uiLocale.js'
import { coreMessages } from './messages/core.js'
import { commonMessages } from './messages/common.js'
import { marketMessages } from './messages/market.js'

// The isolated trade preload only needs the filter and shared messages.
export const marketFilterMessages = { ...coreMessages, ...commonMessages, ...marketMessages }
export type MarketMessageKey = keyof typeof marketFilterMessages
export type MarketTranslate = UiTranslator<MarketMessageKey>

export function marketFilterText(language: Language, key: MarketMessageKey, params?: Record<string, string | number>) {
  return uiMessage(marketFilterMessages[key], language, params)
}

export function marketFilterTitleKey(field: string | undefined, source: string) {
  if (field === 'stats') return 'market.addStats'
  if (field === 'status') return 'market.tradeStatus'
  if (source === 'Condition' || source.startsWith('condition:sp-')) return 'market.condition'
}

export const marketStatGroups: ReadonlyMap<string, MarketMessageKey> = new Map([
  ['explicit', 'market.group.explicit'],
  ['implicit', 'market.group.implicit'],
  ['pseudo', 'market.group.pseudo'],
  ['fractured', 'market.group.fractured'],
  ['crafted', 'market.group.crafted'],
  ['enchant', 'market.group.enchant'],
  ['rune', 'market.group.rune'],
  ['augment', 'market.group.augment'],
  ['desecrated', 'market.group.desecrated'],
  ['sanctum', 'market.group.sanctum'],
  ['skill', 'market.group.skill'],
])

export const marketItemRarities: Readonly<Record<string, MarketMessageKey>> = {
  base: 'market.baseType',
  unique: 'market.uniqueItem',
  normal: 'node.type.normal',
  magic: 'market.magic',
  rare: 'market.rare',
}
