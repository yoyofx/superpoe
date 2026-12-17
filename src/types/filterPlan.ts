import type { LiveFilterItem } from './liveFilter.js'

export type FilterPriceUnit = 'exalted' | 'divine' | 'chaos' | 'annulment'
export type FilterPriceBound = { value: number; unit: FilterPriceUnit }
export type FilterDropOperator = '>=' | '>' | '=' | '<' | '<='
export type FilterDropCondition = { enabled: boolean; clauses: { op: FilterDropOperator; value: number }[] }
export type FilterDropKey = 'stackSize' | 'itemLevel' | 'sockets' | 'unidentifiedTier'
export type FilterRarity = 'Normal' | 'Magic' | 'Rare' | 'Unique'
export type FilterColor = [number, number, number, number?]
export type FilterSound = { id: number; volume: number; positional?: boolean } | { file: string; optional?: boolean; fallback?: { id: number; volume: number; positional?: boolean } }
export interface FilterEffects {
  beam?: { color: string; temporary?: boolean }
  icon?: { size: number; color: string; shape: string }
  fontSize?: number
  text?: FilterColor
  border?: FilterColor
  background?: FilterColor
  sound?: FilterSound
}

/** 从基础过滤器解析出的一套完整特效预设；sourceItemIds 仅用于说明预设来源。 */
export interface FilterEffectPreset extends FilterEffects {
  id: string
  sourceItemIds?: string[]
}

export interface FilterInheritedStyle {
  effects?: FilterEffects
  actions: string[]
  warning?: string
}

/** 基础过滤器特效检查结果：按目录物品的样式 + 去重后的特效预设。 */
export interface FilterBaselineInspection {
  styles: Record<string, FilterInheritedStyle>
  presets: FilterEffectPreset[]
}

export interface FilterPlanItem extends LiveFilterItem {
  base?: string
  class?: string
  gemLevel?: number
  rarity?: FilterRarity | 'NonUnique'
  marketId?: string
  priceable?: boolean
  ambiguous?: boolean
  currencyProbe?: boolean
  members?: string[]
  drop?: FilterDropKey[]
}

export interface FilterPlanRule {
  id: string
  name: string
  enabled: boolean
  hidden: boolean
  items: { enabled: boolean; ids: string[] }
  syncItemsWithCatalog?: boolean
  price: { enabled: boolean; min?: FilterPriceBound; max?: FilterPriceBound }
  drop: Partial<Record<FilterDropKey, FilterDropCondition>>
  rarity?: { enabled: boolean; value: FilterRarity }
  effects: FilterEffects
}

export interface FilterPlan {
  rules: FilterPlanRule[]
  excluded: string[]
  standalone: boolean
}

export interface FilterPlanPreview {
  text: string
  fileName: string
  applied: { id: string; name: string; count: number }[]
  covered: string[]
  warnings: string[]
  unsafe: string[]
  sounds: string[]
}
