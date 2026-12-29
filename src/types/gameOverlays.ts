export const gameOverlayClickFeatures = {
  'map-radar': { label: '地图雷达', toggleLabel: '开启或关闭雷达' },
  'map-timer': { label: '地图计时器', toggleLabel: '显示或隐藏计时窗' },
  'equipment-calculator': { label: '装备计算器', toggleLabel: '开启或关闭装备计算器' },
  'macros': { label: '按键精灵', toggleLabel: '开启或关闭按键精灵' },
} as const

export const gameOverlayActionFeatures = {
  'market-enhancement': { label: '集市增强', actionLabel: '打开集市增强' },
  'reference-browser': { label: '资料参考', actionLabel: '打开资料参考浮层' },
} as const

export type GameOverlayClickFeatureId = keyof typeof gameOverlayClickFeatures
export type GameOverlayActionFeatureId = keyof typeof gameOverlayActionFeatures
export type GameOverlayFeatureId = GameOverlayClickFeatureId | GameOverlayActionFeatureId
export type GameOverlayClickAction = 'settings' | 'toggle'
export type GameOverlayClickActions = Record<GameOverlayClickFeatureId, GameOverlayClickAction>
export type GameOverlayToolbarVisibility = Record<GameOverlayFeatureId, boolean>

export const toolbarOrder: readonly GameOverlayFeatureId[] = ['map-radar', 'map-timer', 'market-enhancement', 'reference-browser', 'macros', 'equipment-calculator']
export const toolbarGlowInset = 8
export const toolbarWidth = (count: number) => 76 + 2 * toolbarGlowInset + count * 29

export const defaultGameOverlayToolbarVisibility: Readonly<GameOverlayToolbarVisibility> = {
  'map-radar': true,
  'map-timer': true,
  'equipment-calculator': true,
  'macros': true,
  'market-enhancement': true,
  'reference-browser': true,
}

export const defaultGameOverlayClickActions: Readonly<GameOverlayClickActions> = {
  'map-radar': 'settings',
  'map-timer': 'toggle',
  'equipment-calculator': 'toggle',
  'macros': 'settings',
}

export function isGameOverlayClickAction(value: unknown): value is GameOverlayClickAction {
  return value === 'settings' || value === 'toggle'
}
