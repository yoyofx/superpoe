export const gameOverlayFeatures = {
  'map-radar': { label: '地图雷达', toggleLabel: '开启或关闭雷达' },
  'map-timer': { label: '地图计时器', toggleLabel: '显示或隐藏计时窗' },
} as const

export type GameOverlayFeatureId = keyof typeof gameOverlayFeatures
export type GameOverlayClickAction = 'settings' | 'toggle'
export type GameOverlayClickActions = Record<GameOverlayFeatureId, GameOverlayClickAction>

export const defaultGameOverlayClickActions: Readonly<GameOverlayClickActions> = {
  'map-radar': 'settings',
  'map-timer': 'toggle',
}

export function isGameOverlayClickAction(value: unknown): value is GameOverlayClickAction {
  return value === 'settings' || value === 'toggle'
}
