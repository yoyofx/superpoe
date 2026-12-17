export type MarketFilterTab = 'items' | 'conditions' | 'stats'

export interface MarketFilterItemInfo {
  type: string
  name?: string
  unique?: boolean
  category?: string
  categoryLabel?: string
  equipment?: boolean
}

export interface MarketFilterOptionView {
  key: string
  value: string | number | null
  label: string
  description?: string
  source?: string
  group?: string
  disabled?: boolean
  rarity?: string
  aliases?: string[]
  affixes?: Array<'prefix' | 'suffix'>
  item?: MarketFilterItemInfo
}

export interface MarketFilterRangeView {
  token: string
  min: string
  max: string
  disabled?: boolean
}

export interface MarketFilterWeightView {
  token: string
  value: string
  disabled?: boolean
}

export interface MarketFilterTierView {
  id: string
  label: string
  min: string
  max: string
}

interface MarketFilterControlBase {
  token: string
  field: string
  tab: MarketFilterTab
  label: string
  group?: string
  groupToken?: string
  disabled?: boolean
}

export interface MarketFilterChoiceControlView extends MarketFilterControlBase {
  kind: 'choice'
  source: 'multiselect' | 'native'
  options: MarketFilterOptionView[]
  selected: string[]
  selectionLabel?: string
  multiple?: boolean
  range?: MarketFilterRangeView
}

export interface MarketFilterRangeControlView extends MarketFilterControlBase {
  kind: 'range'
  range: MarketFilterRangeView
}

export interface MarketFilterTextControlView extends MarketFilterControlBase {
  kind: 'text'
  value: string
  placeholder?: string
  inputMode?: 'text' | 'numeric'
}

export interface MarketFilterToggleControlView extends MarketFilterControlBase {
  kind: 'toggle'
  checked: boolean
}

export interface MarketFilterNativeSelectOptionView {
  value: string
  label: string
  disabled?: boolean
}

export interface MarketFilterSelectControlView extends MarketFilterControlBase {
  kind: 'select'
  value: string
  options: MarketFilterNativeSelectOptionView[]
  multiple?: boolean
}

export type MarketFilterControlView =
  | MarketFilterChoiceControlView
  | MarketFilterRangeControlView
  | MarketFilterTextControlView
  | MarketFilterToggleControlView
  | MarketFilterSelectControlView

export interface MarketFilterItemContext {
  category: string
  rarity: string
  categoryLabel?: string
  rarityLabel?: string
  item?: { type: string; name?: string; unique?: boolean }
  selectionLabel?: string
}

export interface MarketFilterScopeView {
  key: string
  kind: 'all' | 'category' | 'base' | 'unique' | 'unknown'
  complete: boolean
  ids?: string[]
}

export interface MarketFilterSelectedStatView {
  /** Stable row token; duplicate stat IDs are edited independently. */
  token: string
  id: string
  label: string
  description?: string
  total: number
  min: string
  max: string
  group?: string
  groupToken?: string
  groupType?: string
  disabled?: boolean
  outsideScope?: boolean
  range: MarketFilterRangeView
  tiers?: MarketFilterTierView[]
  weight?: MarketFilterWeightView
}

export type MarketFilterStatGroupType =
  | 'and' | 'not' | 'if' | 'count' | 'weight' | 'weight2' | 'crucible' | 'mercenary' | string

export interface MarketFilterStatGroupView {
  token: string
  type: MarketFilterStatGroupType
  label: string
  tip?: string
  disabled?: boolean
  collapsed?: boolean
  hasRange?: boolean
  hasWeight?: boolean
  min: string
  max: string
  removable?: boolean
  statTokens: string[]
}

export interface MarketFilterConditionGroupView {
  token: string
  label: string
  tab: MarketFilterTab
  disabled?: boolean
  collapsed?: boolean
  controlTokens: string[]
}

export interface MarketFilterView {
  url: string
  controls: MarketFilterControlView[]
  groups: MarketFilterConditionGroupView[]
  selectedStats: MarketFilterSelectedStatView[]
  statGroups: MarketFilterStatGroupView[]
  statGroupOptions: MarketFilterOptionView[]
  counts: { conditions: number; stats: number }
  statContext?: MarketFilterItemContext
  statScope?: MarketFilterScopeView
  statScopeLabel?: string
  statScopeComplete?: boolean
  instantBuyout?: boolean
}

export type MarketFilterMutation =
  | { action: 'select'; token: string; key: string }
  | { action: 'deselect'; token: string; key: string }
  | { action: 'stat-remove'; token: string }
  | { action: 'stat-toggle'; token: string }
  | { action: 'native-choice'; token: string }
  | { action: 'set-range'; token: string; min: string; max: string }
  | { action: 'set-weight'; token: string; value: string }
  | { action: 'set-text'; token: string; value: string }
  | { action: 'set-toggle'; token: string; checked: boolean }
  | { action: 'set-select'; token: string; value: string }
  | { action: 'group-toggle'; token: string }
  | { action: 'group-remove'; token: string }
  | { action: 'stat-group-add'; key: string }
  | { action: 'stat-group-operator'; token: string; key: string }
  | { action: 'stat-group-toggle'; token: string }
  | { action: 'stat-group-remove'; token: string }
  | { action: 'stat-group-range'; token: string; min: string; max: string }
  | { action: 'prune-stats'; statIds: string[] }
  | { action: 'ensure-instant-buyout' }
